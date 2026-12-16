#!/usr/bin/env python3
"""Verify exact evidence, admin scope, hiding, restores, and session revocation."""
import argparse
import re
import subprocess
from urllib.request import Request
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account, upload, fixture_png, fetch


def key():
    return {"Idempotency-Key":str(uuid4())}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin",required=True)
    parser.add_argument("--project",required=True)
    parser.add_argument("--env-file",required=True)
    args=parser.parse_args()
    if not args.origin.startswith("http://localhost:") or not re.fullmatch(r"screport[0-9a-f]{10}",args.project):
        raise SystemExit("Use a disposable report project.")
    admin, reporter, author = [Client(args.origin) for _ in range(3)]
    admin_id, _, author_id = [make_account(x)["id"] for x in (admin,reporter,author)]
    subprocess.run(["docker","compose","--env-file",args.env_file,"-p",args.project,"exec","-T","postgres","psql","-X",
                    "-U","socialconnect","-d","socialconnect","-v","ON_ERROR_STOP=1","-v","admin="+admin_id],
                   input="UPDATE users SET role='admin' WHERE id=:'admin';",text=True,check=True)
    asset=upload(author,fixture_png(),purpose="post")["data"]
    post=author.call("/posts",201,method="POST",body={"audience":"public","body":"Reported fixture","mediaIds":[asset["id"]]},
        extra_headers=key())["data"]
    payload={"targetKind":"post","targetId":post["id"],"reason":"spam"}
    idem=key()
    report=reporter.call("/reports",201,method="POST",body=payload,extra_headers=idem)["data"]
    assert reporter.call("/reports",200,method="POST",body=payload,extra_headers=idem)["data"]["id"]==report["id"]
    reporter.call("/reports",409,method="POST",body=payload,extra_headers=key())
    assert "targetSnapshot" not in reporter.call("/reports/mine",200)["data"][0]
    path="/admin/reports/"+report["id"]
    reporter.call("/admin/reports", 403)
    assert admin.call("/admin/reports?status=open", 200)["data"][0]["id"] == report["id"]
    reporter.call(path,403)
    evidence=args.origin+"/api/v1"+path+"/media/"+asset["id"]
    fetch(reporter,Request(evidence),403)
    fetch(admin,Request(evidence),200)
    assert admin.call(path,200)["data"]["targetSnapshot"]["body"]=="Reported fixture"
    result=admin.call(path+"/resolve",200,method="POST",body={"action":"hide","reason":"Test hide"})["data"]
    assert result["targetState"]=="hidden" and result["allowedActions"]==["restore"] and len(result["audit"])==1
    reporter.call("/posts/"+post["id"],404)
    fetch(author,Request(args.origin+asset["url"]),404)
    fetch(admin,Request(evidence),200)
    admin.call(path+"/restore",200,method="POST",body={"reason":"Test restore"})
    reporter.call("/posts/"+post["id"],200)
    admin.call(path+"/restore",409,method="POST",body={"reason":"Stale replay"})
    personal=reporter.call("/reports",201,method="POST",body={"targetKind":"user","targetId":author_id,"reason":"spam"},extra_headers=key())["data"]
    user_path="/admin/reports/"+personal["id"]
    admin.call(user_path+"/resolve",200,method="POST",body={"action":"suspend","reason":"Suspend fixture"})
    author.call("/me",401)
    admin.call(user_path+"/restore",200,method="POST",body={"reason":"Restore fixture"})
    author.call("/me",401)
    print("PASS: report idempotency, scoped evidence, hidden post restore and revoked session after suspend/restore.")


if __name__=="__main__":
    main()

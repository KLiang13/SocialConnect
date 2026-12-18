#!/usr/bin/env python3
"""Verify exact evidence, admin scope, hiding, restores, and session revocation."""
import argparse
import re
import subprocess
from urllib.request import Request
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account, upload, fixture_png, fetch, check_ranges, check_denied_range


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
    admin_id, reporter_id, author_id = [make_account(x)["id"] for x in (admin,reporter,author)]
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
    check_ranges(admin, evidence)
    check_denied_range(reporter, evidence, expected=403)
    post_path = "/posts/" + post["id"]
    author.call(post_path, 200, method="PATCH", body={"version": 1, "body": "Updated after report"})
    assert admin.call(path,200)["data"]["targetSnapshot"]["body"]=="Reported fixture"
    result=admin.call(path+"/resolve",200,method="POST",body={"action":"hide","reason":"Test hide"})["data"]
    assert result["targetState"]=="hidden" and result["allowedActions"]==["restore"] and len(result["audit"])==1
    reporter.call("/posts/"+post["id"],404)
    fetch(author,Request(args.origin+asset["url"]),404)
    fetch(admin,Request(evidence),200)
    admin.call(path+"/restore",200,method="POST",body={"reason":"Test restore"})
    reporter.call("/posts/"+post["id"],200)
    admin.call(path+"/restore",409,method="POST",body={"reason":"Stale replay"})

    # A second report may hide the same target after report A restored it.
    second = reporter.call("/reports", 201, method="POST", body=payload, extra_headers=key())["data"]
    second_path = "/admin/reports/" + second["id"]
    result = admin.call(second_path + "/resolve", 200, method="POST",
                        body={"action": "hide", "reason": "Second hide"})["data"]
    history = admin.call(path, 200)["data"]["audit"] + result["audit"]
    sequences = [int(item["actionSeq"]) for item in history]
    assert len(sequences) == 3 and sequences == sorted(set(sequences))
    admin.call(path + "/restore", 409, method="POST", body={"reason": "Old report cannot restore"})
    reporter.call(post_path, 404)
    admin.call(second_path + "/restore", 200, method="POST", body={"reason": "Restore second hide"})
    author.call(post_path, 204, method="DELETE")
    admin.call(second_path + "/restore", 409, method="POST", body={"reason": "Cannot revive owner deletion"})
    reporter.call(post_path, 404)
    check_denied_range(author, args.origin + asset["url"])
    assert fetch(admin, Request(evidence), 200)[0] == fixture_png()
    print("PASS exact report hold preserved private bytes after owner deleted the original")
    group_id = author.call("/groups", 201, method="POST", body={
        "slug": "reported-archive", "name": "Reported archive fixture", "visibility": "public",
    }, extra_headers=key())["data"]["id"]
    group_path = "/groups/" + group_id
    group_report = reporter.call("/reports", 201, method="POST", body={
        "targetKind": "group", "targetId": group_id, "reason": "spam",
    }, extra_headers=key())["data"]
    group_admin = "/admin/reports/" + group_report["id"]
    admin.call(group_admin + "/resolve", 200, method="POST", body={"action": "hide", "reason": "Hide group"})
    admin.call(group_admin + "/restore", 200, method="POST", body={"reason": "Restore group"})
    author.call(group_path, 204, method="DELETE")
    admin.call(group_admin + "/restore", 409, method="POST", body={"reason": "Cannot revive owner's archive"})
    reporter.call(group_path, 404)
    print("PASS current report restoration cannot undo owner deletion or archive")

    reporter.call("/friends/requests/" + author_id, 201, method="POST")
    author.call("/friends/" + reporter_id, 200, method="PUT")
    chat_id = reporter.call("/conversations/direct", 201, method="POST", body={"peerId": author_id})["data"]["id"]
    chat = "/conversations/" + chat_id
    dm_asset = upload(author, fixture_png(), purpose="message")["data"]
    message = author.call(chat + "/messages", 201, method="POST", body={
        "clientMessageId": str(uuid4()), "body": "Reported direct message", "mediaId": dm_asset["id"],
    })["data"]
    dm_report = reporter.call("/reports", 201, method="POST", body={
        "targetKind": "message", "targetId": message["id"], "reason": "spam",
    }, extra_headers=key())["data"]
    dm_path = "/admin/reports/" + dm_report["id"]
    assert admin.call(dm_path, 200)["data"]["targetSnapshot"]["body"] == "Reported direct message"
    admin.call(chat, 404)
    admin.call(chat + "/messages", 404)
    fetch(admin, Request(args.origin + dm_asset["url"]), 404)
    fetch(admin, Request(args.origin + "/api/v1" + dm_path + "/media/" + dm_asset["id"]), 200)
    fetch(admin, Request(args.origin + "/api/v1" + path + "/media/" + dm_asset["id"]), 404)
    assert all("targetSnapshot" not in item for item in reporter.call("/reports/mine", 200)["data"])
    print("PASS immutable report snapshots and exact message evidence without administrator conversation access")

    admin.call(dm_path + "/resolve", 200, method="POST",
               body={"action": "dismiss", "reason": "Age retention fixture"})
    subprocess.run(
        ["docker", "compose", "--env-file", args.env_file, "-p", args.project, "exec", "-T", "postgres",
         "psql", "-X", "-U", "socialconnect", "-d", "socialconnect", "-v", "ON_ERROR_STOP=1",
         "-v", "report=" + dm_report["id"]],
        input="UPDATE reports SET created_at=now()-interval '92 days',closed_at=now()-interval '91 days' WHERE id=:'report';",
        text=True, check=True,
    )
    aged = admin.call(dm_path, 200)["data"]
    assert aged["targetSnapshot"] is None and aged["evidenceMedia"] == [] and len(aged["audit"]) == 1
    fetch(admin, Request(args.origin + "/api/v1" + dm_path + "/media/" + dm_asset["id"]), 404)
    print("PASS expired report evidence stays inaccessible while metadata and audit remain")

    personal=reporter.call("/reports",201,method="POST",body={"targetKind":"user","targetId":author_id,"reason":"spam"},extra_headers=key())["data"]
    user_path="/admin/reports/"+personal["id"]
    admin.call(user_path+"/resolve",200,method="POST",body={"action":"suspend","reason":"Suspend fixture"})
    author.call("/me",401)
    admin.call(user_path+"/restore",200,method="POST",body={"reason":"Restore fixture"})
    author.call("/me",401)
    print("PASS: report idempotency, scoped evidence, hidden post restore and revoked session after suspend/restore.")


if __name__=="__main__":
    main()

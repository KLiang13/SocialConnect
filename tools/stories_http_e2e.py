#!/usr/bin/env python3
"""Check the tray, private attachments and exact story view receipts."""
import argparse
import re
import subprocess
from urllib.request import Request
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account, upload, fixture_png, fetch, check_ranges, check_denied_range


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--env-file", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"scstory[0-9a-f]{10}", args.project) or not args.origin.startswith("http://localhost:"):
        raise SystemExit("Use a disposable scstory project and loopback.")
    a,b,c = [Client(args.origin) for _ in range(3)]
    aid,bid,_ = [make_account(client)["id"] for client in (a,b,c)]
    asset = upload(a,fixture_png(),purpose="story")["data"]
    key={"Idempotency-Key":str(uuid4())}
    payload={"body":"Friend story", "mediaId":asset["id"],"audience":"friends"}
    obj=a.call("/stories",201,method="POST",body=payload,extra_headers=key)["data"]
    path="/stories/"+obj["id"]
    assert a.call("/stories",200,method="POST",body=payload,extra_headers=key)["data"]["id"]==obj["id"]
    b.call(path,404)
    a.call("/friends/requests/"+bid,201,method="POST")
    b.call("/friends/"+aid,200,method="PUT")
    assert b.call("/stories/tray",200)["data"][0]["stories"][0]["id"]==obj["id"]
    assert "viewCount" not in b.call(path,200)["data"]
    b.call(path+"/viewers",404)
    for _ in range(2):
        b.call(path+"/view",204,method="PUT")
    a.call(path+"/view",204,method="PUT")
    assert a.call(path,200)["data"]["viewCount"]==1
    assert a.call(path+"/viewers",200)["data"][0]["id"]==bid
    assert b.call("/stories/tray",200)["data"][0]["allViewed"]
    url=args.origin+asset["url"]
    fetch(b,Request(url),200)
    check_ranges(b, url)
    fetch(c,Request(url),404)
    a.call("/blocks/"+bid,204,method="PUT")
    b.call(path,404)
    assert a.call(path,200)["data"]["viewCount"]==0
    check_denied_range(b, url)
    expire = ["docker","compose","--env-file",args.env_file,"-p",args.project,"exec","-T","postgres",
              "psql","-X","-U","socialconnect","-d","socialconnect","-v","ON_ERROR_STOP=1","-v","story="+obj["id"]]
    subprocess.run(expire,input="UPDATE stories SET created_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' WHERE id=:'story';",text=True,check=True)
    a.call(path,404)
    check_denied_range(a, url)
    a.call(path,204,method="DELETE")
    print("PASS: story ledger, tray, idempotent views, blocked media and expiry.")
    

if __name__=="__main__":
    main()

#!/usr/bin/env python3
"""Check group creation, role invariants and history boundaries."""
import argparse
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account


def key():
    return {"Idempotency-Key": str(uuid4())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback stack.")
    a,b,c,d = [Client(args.origin) for _ in range(4)]
    aid,bid,cid,did = [make_account(x)["id"] for x in (a,b,c,d)]
    for user,uid in ((b,bid),(c,cid),(d,did)):
        a.call("/friends/requests/"+uid,201,method="POST")
        user.call("/friends/"+aid,200,method="PUT")
    new = "/conversations/group"
    body = {"title":"Group fixture","memberIds":[bid,cid]}
    create_key = key()
    group = a.call(new,201,method="POST",body=body,extra_headers=create_key)["data"]
    assert a.call(new,200,method="POST",body={**body,"memberIds":[cid,bid]},extra_headers=create_key)["data"]["id"] == group["id"]
    path = "/conversations/" + group["id"]
    b.call(path+"/members",403,method="POST",body={"userId":did},extra_headers=key())
    a.call(path+"/members/"+aid,409,method="DELETE")
    a.call(path+"/members/"+aid,409,method="PATCH",body={"role":"member"})
    def send(who, value, status=201):
        return who.call(path+"/messages",status,method="POST",body={"body":value,"clientMessageId":str(uuid4())})
    send(a,"Before welcome")
    c.call("/blocks/"+did,204,method="PUT")
    a.call(path+"/members",403,method="POST",body={"userId":did},extra_headers=key())
    c.call("/blocks/"+did,204,method="DELETE")
    add_key=key()
    a.call(path+"/members",200,method="POST",body={"userId":did},extra_headers=add_key)
    a.call(path+"/members",200,method="POST",body={"userId":did},extra_headers=add_key)
    assert not d.call(path+"/messages",200)["data"]
    send(a,"Welcome")
    assert [m["seq"] for m in d.call(path+"/messages",200)["data"]] == ["2"]
    d.call(path+"/read",422,method="PUT",body={"seq":"3"})
    a.call(path+"/members/"+bid,200,method="PATCH",body={"role":"admin"})
    a.call(path+"/members/"+did,204,method="DELETE")
    d.call(path,404)
    send(a,"After removal")
    a.call(path+"/members",404,method="POST",body={"userId":did},extra_headers=add_key)
    a.call(path+"/members",200,method="POST",body={"userId":did},extra_headers=key())
    assert not d.call(path+"/messages",200)["data"]
    a.call(path+"/members/"+aid,204,method="DELETE")
    a.call(path,404)
    assert b.call(path,200)["data"]["myRole"] == "admin"
    print("PASS: group chat, pairwise block, admin invariant, member replay and rejoin boundaries.")


if __name__ == "__main__":
    main()

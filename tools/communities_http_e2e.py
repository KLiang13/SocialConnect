#!/usr/bin/env python3
"""Test P7 groups, scoped moderation media and Page actor isolation."""
import argparse
from urllib.request import Request
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account, upload, fixture_png, fetch, check_ranges, check_denied_range


def key():
    return {"Idempotency-Key": str(uuid4())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback stack.")
    a,b,c = [Client(args.origin) for _ in range(3)]
    aid,bid,cid = [make_account(x)["id"] for x in (a,b,c)]
    opts=key()
    body={"slug":"private-fixture","name":"Private Fixture","visibility":"private"}
    group=a.call("/groups",201,method="POST",body=body,extra_headers=opts)["data"]
    assert a.call("/groups",200,method="POST",body=body,extra_headers=opts)["data"]["id"]==group["id"]
    g="/groups/"+group["id"]
    assert a.call("/groups?mine=true", 200)["data"][0]["id"] == group["id"]
    b.call(g, 403, method="PATCH", body={"description": "Unauthorized edit"})
    assert a.call(g, 200, method="PATCH", body={"description": "Updated fixture"})["data"]["description"] == "Updated fixture"
    assert b.call(g,200)["data"]["membershipState"] is None
    b.call(g+"/members",403)
    b.call(g+"/posts",404)
    assert b.call(g+"/membership",200,method="PUT")["data"]["membershipState"]=="pending"
    assert a.call(g+"/members?state=pending",200)["data"][0]["user"]["id"]==bid
    assert a.call(g+"/requests/"+bid,200,method="PUT")["data"]["state"]=="active"
    assert a.call(g+"/members/"+bid,200,method="PATCH",body={"role":"moderator"})["data"]["role"]=="moderator"
    assert c.call(g+"/membership",200,method="PUT")["data"]["membershipState"]=="pending"
    b.call(g+"/requests/"+cid,204,method="DELETE")
    c.call(g+"/membership",200,method="PUT")
    b.call(g+"/requests/"+cid,200,method="PUT")
    c.call(g+"/bans/"+bid,403,method="PUT")
    asset=upload(c,fixture_png(),purpose="post")["data"]
    post=c.call("/posts",201,method="POST",body={"body":"Group fixture","audience":"group","groupId":group["id"],
        "mediaIds":[asset["id"]]},extra_headers=key())["data"]
    item=g+"/posts/"+post["id"]+"/hide"
    assert b.call(g+"/posts",200)["data"][0]["id"]==post["id"]
    b.call(item,204,method="PUT")
    assert not c.call(g+"/posts",200)["data"]
    mod_post = b.call(g+"/posts?moderation=true",200)["data"][0]
    assert mod_post["groupHidden"]
    assert mod_post["media"][0]["url"] == "/api/v1"+g+"/moderation/media/"+asset["id"]
    fetch(b,Request(args.origin+asset["url"]),404)
    scope=args.origin+"/api/v1"+g+"/moderation/media/"+asset["id"]
    fetch(b,Request(scope),200)
    check_ranges(b, scope)
    check_denied_range(c, scope)
    b.call(item,204,method="DELETE")
    assert c.call(g+"/posts",200)["data"][0]["id"]==post["id"]
    comments = "/posts/" + post["id"] + "/comments"
    comment = c.call(comments, 201, method="POST", body={"body": "Group comment"}, extra_headers=key())["data"]
    replies = "/comments/" + comment["id"] + "/replies"
    reply = c.call(comments, 201, method="POST", body={"body": "Group reply", "parentCommentId": comment["id"]}, extra_headers=key())["data"]
    c.call(comments + "?moderation=true", 404)
    hide = g + "/comments/" + comment["id"] + "/hide"
    b.call(hide, 204, method="PUT")
    assert c.call(comments, 200)["data"] == []
    review = b.call(comments + "?moderation=true", 200)["data"][0]
    assert review["id"] == comment["id"] and review["groupHidden"] and review["author"]["avatarMediaId"] is None
    assert b.call(replies + "?moderation=true", 200)["data"][0]["id"] == reply["id"]
    b.call(hide, 204, method="DELETE")
    assert c.call(comments, 200)["data"][0]["id"] == comment["id"]
    c.call(g + "/membership", 204, method="DELETE")
    check_denied_range(c, args.origin + asset["url"])
    c.call(g + "/membership", 200, method="PUT")
    b.call(g + "/requests/" + cid, 200, method="PUT")
    b.call(g+"/bans/"+cid,204,method="PUT")
    c.call(g,404)
    check_denied_range(c, args.origin + asset["url"])
    b.call(g+"/bans/"+cid,204,method="DELETE")
    assert c.call(g,200)["data"]["membershipState"] is None
    c.call("/posts/"+post["id"],204,method="DELETE")
    c.call(g + "/membership", 200, method="PUT")
    c.call(g + "/membership", 204, method="DELETE")
    assert c.call(g, 200)["data"]["membershipState"] is None
    a.call(g + "/members/" + bid, 204, method="DELETE")
    b.call(g + "/members", 403)
    a.call(g,204,method="DELETE")
    b.call(g,404)

    page_create={"slug":"page-fixture","name":"Page Fixture"}
    request=key()
    page=a.call("/pages",201,method="POST",body=page_create,extra_headers=request)["data"]
    assert a.call("/pages",200,method="POST",body=page_create,extra_headers=request)["data"]["id"]==page["id"]
    p="/pages/"+page["id"]
    assert a.call("/pages?mine=true", 200)["data"][0]["id"] == page["id"]
    assert a.call(p, 200, method="PATCH", body={"description": "Updated Page fixture"})["data"]["description"] == "Updated Page fixture"
    a.call(p+"/members",200,method="POST",body={"userId":bid,"role":"editor"},extra_headers=key())
    assert any(member["user"]["id"] == bid for member in a.call(p + "/members", 200)["data"])
    assert b.call(p,200)["data"]["myRole"]=="editor"
    b.call(p+"/members",403)
    b.call(p+"/members",403,method="POST",body={"userId":cid,"role":"admin"},extra_headers=key())
    c.call(p+"/follow",204,method="PUT")
    page_post=b.call("/posts",201,method="POST",body={"body":"Page fixture","audience":"public","pageId":page["id"]},extra_headers=key())["data"]
    assert page_post["actor"]=={"kind":"page","page":{"id":page["id"],"slug":"page-fixture","name":"Page Fixture"}}
    assert c.call("/feed?mode=latest",200)["data"][0]["id"]==page_post["id"]
    assert c.call(p + "/posts", 200)["data"][0]["id"] == page_post["id"]
    c.call(p + "/follow", 204, method="DELETE")
    assert not c.call("/feed?mode=latest", 200)["data"]
    a.call(p+"/members/"+bid,200,method="PATCH",body={"role":"admin"})
    a.call(p+"/members/"+aid,403,method="DELETE")
    a.call(p+"/members/"+bid,204,method="DELETE")
    b.call("/posts/"+page_post["id"],403,method="PATCH",body={"body":"Former editor","version":1})
    a.call(p,204,method="DELETE")
    c.call("/posts/"+page_post["id"],404)
    print("PASS: private group approvals, moderation scope, bans, Page actor and role revocation.")


if __name__=="__main__":
    main()

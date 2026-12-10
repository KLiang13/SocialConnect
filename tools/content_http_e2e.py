#!/usr/bin/env python3
"""Exercise P3 conversation and share rules on a disposable local stack."""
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
    a, b, c = [Client(args.origin) for _ in range(3)]
    author, friend, other = [make_account(client) for client in (a, b, c)]
    post = a.call("/posts", 201, method="POST", body={"body": "Content fixture", "audience": "public"}, extra_headers=key())["data"]
    path = "/posts/" + post["id"]
    comments = path + "/comments"
    root_key = key()
    root = b.call(comments, 201, method="POST", body={"body": "First root"}, extra_headers=root_key)["data"]
    assert b.call(comments, 200, method="POST", body={"body": "First root"}, extra_headers=root_key)["data"]["id"] == root["id"]
    b.call(comments, 409, method="POST", body={"body": "Different text"}, extra_headers=root_key)
    child = c.call(comments, 201, method="POST", body={"body": "One reply", "parentCommentId": root["id"]}, extra_headers=key())["data"]
    c.call(comments, 404, method="POST", body={"body": "Too deep", "parentCommentId": child["id"]}, extra_headers=key())
    root_path = "/comments/" + root["id"]
    child_path = "/comments/" + child["id"]
    assert len(a.call(root_path + "/replies", 200)["data"]) == 1
    assert a.call(comments, 200)["data"][0]["replyCount"] == 1
    a.call(root_path, 403, method="PATCH", body={"body": "Wrong author", "version": 1})
    new = b.call(root_path, 200, method="PATCH", body={"body": "Changed", "version": 1})["data"]
    assert new["version"] == 2
    b.call(root_path, 409, method="PATCH", body={"body": "Stale", "version": 1})
    a.call(root_path + "/reaction", 200, method="PUT", body={"kind": "love"})
    result = a.call(root_path + "/reaction", 200, method="PUT", body={"kind": "haha"})["data"]
    assert result["reactionCounts"]["love"] == 0 and result["reactionCounts"]["haha"] == 1
    assert a.call(root_path + "/reaction", 200, method="DELETE")["data"]["myReaction"] is None
    assert b.call(path + "/reaction", 200, method="PUT", body={"kind": "like"})["data"]["reactionCounts"]["like"] == 1
    b.call(path + "/reaction", 200, method="PUT", body={"kind": "love"})
    b.call(path + "/reaction", 200, method="DELETE")
    b.call(root_path, 204, method="DELETE")
    tombstone = a.call(comments, 200)["data"][0]
    assert tombstone["deleted"] and tombstone["body"] is None and tombstone["author"] is None
    assert a.call(root_path + "/replies", 200)["data"][0]["id"] == child["id"]
    a.call(comments, 404, method="POST", body={"body": "Cannot reply", "parentCommentId": root["id"]}, extra_headers=key())
    c.call(child_path, 204, method="DELETE")
    assert not a.call(comments, 200)["data"]
    a.call(root_path + "/replies", 404)

    share_input = {"audience": "public", "originalPostId": post["id"]}
    share = b.call("/posts", 201, method="POST", body=share_input, extra_headers=key())["data"]
    assert share["original"]["id"] == post["id"] and share["original"]["bodyExcerpt"] == "Content fixture"
    b.call("/posts", 422, method="POST", body={**share_input, "audience": "only_me"}, extra_headers=key())
    b.call("/posts", 404, method="POST", body={**share_input, "originalPostId": share["id"]}, extra_headers=key())
    a.call(path, 200, method="PATCH", body={"version": 1, "audience": "only_me"})
    a.call("/posts/" + share["id"], 404)
    b.call("/posts/" + share["id"], 404)
    assert a.call(path, 200)["data"]["shareCount"] == 0
    print("PASS: comments, one-level replies, tombstone, reaction switching and live share permission.")


if __name__ == "__main__":
    main()

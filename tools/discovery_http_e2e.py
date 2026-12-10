#!/usr/bin/env python3
"""Test P4 latest/ranked feed and live search policy on disposable Compose."""
import argparse
from urllib.parse import urlencode
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account


def create(client, text, audience="public"):
    return client.call("/posts", 201, method="POST", body={"body": text, "audience": audience},
                       extra_headers={"Idempotency-Key": str(uuid4())})["data"]["id"]


def url(path, **query):
    return path + "?" + urlencode(query)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback stack.")
    viewer, peer, stranger = [Client(args.origin) for _ in range(3)]
    current, followed, _ = [make_account(client) for client in (viewer, peer, stranger)]
    own = create(viewer, "discovery %_ fixture own")
    public = create(peer, "discovery %_ fixture followed")
    hidden = create(peer, "discovery %_ fixture private", "only_me")
    outside = create(stranger, "discovery %_ fixture unconnected")
    viewer.call("/follows/" + followed["id"], 204, method="PUT")
    latest = viewer.call("/feed?mode=latest", 200)["data"]
    assert [item["id"] for item in latest] == [public, own]
    ranked = viewer.call("/feed?limit=1", 200)
    assert ranked["data"][0]["id"] == public and ranked["page"]["hasMore"]
    cursor = ranked["page"]["nextCursor"]
    peer.call(url("/feed",limit=1,cursor=cursor), 400)
    latest = viewer.call("/feed?mode=latest&limit=1", 200)
    assert viewer.call(url("/feed",mode="latest",limit=1,cursor=latest["page"]["nextCursor"]), 200)["data"][0]["id"] == own
    post_search = viewer.call(url("/search",type="post",q="%_"), 200)["data"]
    ids = {hit["item"]["id"] for hit in post_search}
    assert {own, public, outside} == ids and hidden not in ids
    users = viewer.call(url("/search",q=followed["username"].upper()), 200)["data"]
    assert users[0]["item"]["id"] == followed["id"] and "email" not in users[0]["item"]
    assert viewer.call(url("/search",q=current["email"]), 200)["data"] == []
    assert viewer.call(url("/search",q="fixture",type="group"), 200)["data"] == []
    assert viewer.call(url("/search",q="fixture",type="page"), 200)["data"] == []
    snapshot = viewer.call(url("/search",type="post",q="discovery",limit=1), 200)
    first = snapshot["data"][0]["item"]["id"]
    next_cursor = snapshot["page"]["nextCursor"]
    viewer.call(url("/search",type="post",q="fixture",limit=1,cursor=next_cursor), 400)
    peer.call("/blocks/" + current["id"], 204, method="PUT")
    remaining = viewer.call(url("/feed",limit=1,cursor=cursor), 200)["data"]
    assert [item["id"] for item in remaining] == [own]
    next_data = viewer.call(url("/search",type="post",q="discovery",limit=1,cursor=next_cursor), 200)["data"]
    assert all(hit["item"]["id"] not in {first, public, hidden} for hit in next_data)
    print("PASS: latest and ranked feed, scoped cursors, literal search, privacy and live revocation.")


if __name__ == "__main__":
    main()

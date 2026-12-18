#!/usr/bin/env python3
"""Exercise P2 social graph through HTTP on a fresh local Compose project."""
import argparse
from urllib.parse import urlencode

from identity_http_e2e import Client
from profile_media_http_e2e import make_account


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback stack.")
    a, b, stranger, other = [Client(args.origin) for _ in range(4)]
    aid, bid, cid, did = [make_account(client)["id"] for client in (a, b, stranger, other)]
    suggestions = a.call("/friends/suggestions?limit=1", 200)
    assert len(suggestions["data"]) == 1 and suggestions["page"]["hasMore"]
    next_page = a.call("/friends/suggestions?" + urlencode({
        "limit": 1, "cursor": suggestions["page"]["nextCursor"]
    }), 200)
    assert next_page["data"][0]["id"] != suggestions["data"][0]["id"]

    req = "/friends/requests/"
    a.call(req + bid, 201, method="POST")
    a.call(req + bid, 200, method="POST")
    b.call(req + aid, 409, method="POST")
    assert a.call("/friends/requests?direction=outgoing", 200)["data"][0]["peer"]["id"] == bid
    assert b.call("/friends/requests", 200)["data"][0]["peer"]["id"] == aid
    a.call("/friends/" + bid, 403, method="PUT")
    b.call("/friends/" + aid, 200, method="PUT")
    b.call("/friends/" + aid, 200, method="PUT")
    assert a.call("/users/" + bid, 200)["data"]["relationship"] == {"state": "friend", "following": True}
    assert b.call("/users/" + aid, 200)["data"]["relationship"] == {"state": "friend", "following": True}
    assert [person["id"] for person in b.call("/users/" + aid + "/friends", 200)["data"]] == [bid]
    assert [person["id"] for person in a.call("/users/" + bid + "/friends", 200)["data"]] == [aid]
    stranger.call("/users/" + aid + "/friends", 404)
    a.call("/follows/" + bid, 204, method="DELETE")
    assert a.call("/users/" + bid, 200)["data"]["relationship"] == {"state": "friend", "following": False}

    a.call("/blocks/" + bid, 204, method="PUT")
    assert a.call("/blocks", 200)["data"] == [{
        k: v for k, v in make_block_profile(b).items() if k in ("id", "username", "displayName")
    }]
    b.call("/users/" + aid, 404)
    a.call("/blocks/" + bid, 204, method="DELETE")
    assert b.call("/users/" + aid, 200)["data"]["relationship"] == {"state": "none", "following": False}

    a.call(req + bid, 201, method="POST")
    b.call(req + aid, 204, method="DELETE")
    b.call("/friends/" + aid, 404, method="PUT")
    a.call(req + bid, 201, method="POST")
    a.call(req + bid, 204, method="DELETE")
    assert not b.call("/friends/requests", 200)["data"]
    a.call(req + cid, 201, method="POST")
    stranger.call("/friends/" + aid, 200, method="PUT")
    assert a.call("/users/" + cid, 200)["data"]["relationship"] == {"state": "friend", "following": True}
    assert stranger.call("/users/" + aid, 200)["data"]["relationship"] == {"state": "friend", "following": True}
    a.call("/friends/" + cid, 204, method="DELETE")
    assert a.call("/users/" + cid, 200)["data"]["relationship"] == {"state": "none", "following": False}
    assert stranger.call("/users/" + aid, 200)["data"]["relationship"] == {"state": "none", "following": False}
    assert did in {u["id"] for u in a.call("/friends/suggestions", 200)["data"]}
    print("PASS: P2 suggestions and cursors, friend requests, accept, cancel, unfriend, follow and block.")


def make_block_profile(client):
    return client.call("/me", 200)["data"]


if __name__ == "__main__":
    main()

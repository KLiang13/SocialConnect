#!/usr/bin/env python3
"""Exercise P5a inbox ownership, counters and live source revocation."""
import argparse
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback stack.")
    a, b = Client(args.origin), Client(args.origin)
    a_id, b_id = make_account(a)["id"], make_account(b)["id"]
    b.call("/friends/requests/" + a_id, 201, method="POST")
    incoming = a.call("/notifications?unread=true", 200)["data"]
    assert len(incoming) == 1 and incoming[0]["kind"] == "friend_request"
    assert a.call("/notifications/unread-count", 200)["data"]["count"] == 1
    b.call("/notifications/" + incoming[0]["id"] + "/read", 204, method="PUT")
    assert a.call("/notifications/unread-count", 200)["data"]["count"] == 1
    a.call("/friends/" + b_id, 200, method="PUT")
    assert a.call("/notifications/unread-count", 200)["data"]["count"] == 0
    assert b.call("/notifications?unread=true", 200)["data"][0]["kind"] == "friend_accept"
    b.call("/notifications/read-all", 204, method="PUT")
    assert b.call("/notifications/unread-count", 200)["data"]["count"] == 0
    post = a.call("/posts", 201, method="POST", body={"body":"Notice source","audience":"public"},
                  extra_headers={"Idempotency-Key":str(uuid4())})["data"]
    b.call("/posts/" + post["id"] + "/reaction", 200, method="PUT", body={"kind":"like"})
    liked = a.call("/notifications", 200)["data"]
    assert len(liked) == 1 and liked[0]["kind"] == "post_reaction"
    a.call("/notifications/" + liked[0]["id"] + "/read", 204, method="PUT")
    assert a.call("/notifications/unread-count", 200)["data"]["count"] == 0
    a.call("/posts/" + post["id"], 200, method="PATCH", body={"version":1,"audience":"only_me"})
    # The owner still sees their own original; the old reactor is already disconnected by the block below.
    a.call("/blocks/" + b_id, 204, method="PUT")
    assert not a.call("/notifications", 200)["data"]
    assert not b.call("/notifications", 200)["data"]
    print("PASS: inbox source occurrences, unread, individual/all mark and hidden actors.")


if __name__ == "__main__":
    main()

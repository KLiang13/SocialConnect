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
    b.call("/friends/requests/" + a_id, 204, method="DELETE")
    assert not a.call("/notifications", 200)["data"]
    b.call("/friends/requests/" + a_id, 201, method="POST")
    resent = a.call("/notifications?unread=true", 200)["data"]
    assert len(resent) == 1 and resent[0]["id"] != incoming[0]["id"]
    a.call("/friends/" + b_id, 200, method="PUT")
    assert a.call("/notifications/unread-count", 200)["data"]["count"] == 0
    accepted = b.call("/notifications?unread=true", 200)["data"][0]
    assert accepted["kind"] == "friend_accept"
    b.call("/friends/" + a_id, 204, method="DELETE")
    assert not b.call("/notifications", 200)["data"]
    b.call("/friends/requests/" + a_id, 201, method="POST")
    a.call("/friends/" + b_id, 200, method="PUT")
    accepted_again = b.call("/notifications?unread=true", 200)["data"]
    assert len(accepted_again) == 1 and accepted_again[0]["id"] != accepted["id"]
    b.call("/notifications/read-all", 204, method="PUT")
    assert b.call("/notifications/unread-count", 200)["data"]["count"] == 0
    post = a.call("/posts", 201, method="POST", body={"body":"Notice source","audience":"public"},
                  extra_headers={"Idempotency-Key":str(uuid4())})["data"]
    b.call("/posts/" + post["id"] + "/reaction", 200, method="PUT", body={"kind":"like"})
    liked = a.call("/notifications", 200)["data"]
    assert len(liked) == 1 and liked[0]["kind"] == "post_reaction"
    a.call("/notifications/" + liked[0]["id"] + "/read", 204, method="PUT")
    assert a.call("/notifications/unread-count", 200)["data"]["count"] == 0
    reaction = "/posts/" + post["id"] + "/reaction"
    b.call(reaction, 200, method="DELETE")
    assert not a.call("/notifications", 200)["data"]
    b.call(reaction, 200, method="PUT", body={"kind": "love"})
    reacted_again = a.call("/notifications?unread=true", 200)["data"]
    assert len(reacted_again) == 1 and reacted_again[0]["id"] != liked[0]["id"]

    group = a.call("/groups", 201, method="POST", body={
        "slug": "notice-occurrences", "name": "Notice occurrences", "visibility": "private",
    }, extra_headers={"Idempotency-Key": str(uuid4())})["data"]
    scope = "/groups/" + group["id"]

    def group_notice(client, kind):
        return [item for item in client.call("/notifications", 200)["data"]
                if item["kind"] == kind and item["groupId"] == group["id"]]

    b.call(scope + "/membership", 200, method="PUT")
    first_request, = group_notice(a, "group_request")
    a.call(scope + "/requests/" + b_id, 200, method="PUT")
    first_approval, = group_notice(b, "group_approve")
    b.call(scope + "/membership", 204, method="DELETE")
    assert not group_notice(b, "group_approve")
    b.call(scope + "/membership", 200, method="PUT")
    second_request, = group_notice(a, "group_request")
    assert second_request["id"] != first_request["id"]
    a.call(scope + "/requests/" + b_id, 200, method="PUT")
    second_approval, = group_notice(b, "group_approve")
    assert second_approval["id"] != first_approval["id"]

    group_post = a.call("/posts", 201, method="POST", body={
        "body": "Notice temporarily hidden", "audience": "group", "groupId": group["id"],
    }, extra_headers={"Idempotency-Key": str(uuid4())})["data"]
    b.call("/posts/" + group_post["id"] + "/reaction", 200, method="PUT", body={"kind": "like"})
    group_reaction, = [item for item in a.call("/notifications?unread=true", 200)["data"]
                       if item["postId"] == group_post["id"]]
    hide = scope + "/posts/" + group_post["id"] + "/hide"
    a.call(hide, 204, method="PUT")
    assert all(item["id"] != group_reaction["id"] for item in a.call("/notifications", 200)["data"])
    a.call("/notifications/read-all", 204, method="PUT")
    a.call(hide, 204, method="DELETE")
    assert any(item["id"] == group_reaction["id"] for item in a.call("/notifications?unread=true", 200)["data"])
    b.call(scope + "/membership", 204, method="DELETE")
    print("PASS fresh friend/reaction/group occurrences and mark-all restricted to visible sources")
    a.call("/posts/" + post["id"], 200, method="PATCH", body={"version":1,"audience":"only_me"})
    # The owner still sees their own original; the old reactor is already disconnected by the block below.
    a.call("/blocks/" + b_id, 204, method="PUT")
    assert not a.call("/notifications", 200)["data"]
    assert not b.call("/notifications", 200)["data"]
    print("PASS: inbox source occurrences, unread, individual/all mark and hidden actors.")


if __name__ == "__main__":
    main()

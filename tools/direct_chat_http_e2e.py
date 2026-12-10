#!/usr/bin/env python3
"""Exercise durable direct messages and revocation in an isolated local stack."""
import argparse
from urllib.parse import urlencode
from urllib.request import Request
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account, upload, fixture_png, fetch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback stack.")
    a, b, outsider = [Client(args.origin) for _ in range(3)]
    aid, bid, _ = [make_account(c)["id"] for c in (a, b, outsider)]
    create = "/conversations/direct"
    a.call(create, 403, method="POST", body={"peerId": bid})
    a.call("/friends/requests/" + bid, 201, method="POST")
    b.call("/friends/" + aid, 200, method="PUT")
    chat = a.call(create, 201, method="POST", body={"peerId": bid})["data"]
    assert b.call(create, 200, method="POST", body={"peerId": aid})["data"]["id"] == chat["id"]
    path = "/conversations/" + chat["id"]
    outsider.call(path, 404)
    asset = upload(a, fixture_png(), purpose="message")["data"]
    message_url = args.origin + asset["url"]
    payload = {"clientMessageId": str(uuid4()), "body": "Direct fixture", "mediaId": asset["id"]}
    msg = a.call(path + "/messages", 201, method="POST", body=payload)["data"]
    assert msg["seq"] == "1" and msg["media"]["id"] == asset["id"]
    assert a.call(path + "/messages", 200, method="POST", body=payload)["data"]["id"] == msg["id"]
    a.call(path + "/messages", 409, method="POST", body={**payload, "body": "Different"})
    reply = b.call(path + "/messages", 201, method="POST", body={
        "clientMessageId": str(uuid4()), "body": "Reply", "replyToSeq": "1",
    })["data"]
    assert reply["seq"] == "2" and reply["replyTo"]["id"] == msg["id"]
    assert b.call("/conversations", 200)["data"][0]["unreadCount"] == 1
    p2 = b.call(path + "/messages?limit=1", 200)
    assert p2["data"][0]["seq"] == "2"
    older = b.call(path + "/messages?" + urlencode({"limit": 1, "cursor": p2["page"]["nextCursor"]}), 200)
    assert older["data"][0]["seq"] == "1"
    assert [m["seq"] for m in b.call(path + "/messages?afterSeq=0", 200)["data"]] == ["1", "2"]
    b.call(path + "/read", 422, method="PUT", body={"seq":"3"})
    assert b.call(path + "/read", 200, method="PUT", body={"seq":"1"})["data"]["unreadCount"] == 0
    assert a.call(path + "/receipts", 200)["data"] == [{"userId": bid, "seq": "1"}]
    fetch(b, Request(message_url), 200)
    fetch(outsider, Request(message_url), 404)
    a.call("/friends/" + bid, 204, method="DELETE")
    assert not b.call(path, 200)["data"]["canSend"]
    b.call(path + "/messages", 403, method="POST", body={"clientMessageId": str(uuid4()), "body": "Denied"})
    a.call("/blocks/" + bid, 204, method="PUT")
    b.call(path, 404)
    b.call(path + "/messages", 404)
    fetch(b, Request(message_url), 404)
    assert not a.call("/conversations", 200)["data"]
    a.call("/blocks/" + bid, 204, method="DELETE")
    assert len(b.call(path + "/messages", 200)["data"]) == 2
    assert not b.call(path, 200)["data"]["canSend"]
    print("PASS: direct chat uniqueness, retry, reply, paging, receipts, private attachment and revocation.")


if __name__ == "__main__":
    main()

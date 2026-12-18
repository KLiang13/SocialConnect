"""Exercise the seeded users through a real private post and direct message."""

import argparse
import re
from uuid import uuid4

from identity_http_e2e import Client
from seed_demo import PASSWORD


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", action="store_true", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"http://localhost:[0-9]+", args.origin):
        parser.error("Use a disposable seeded loopback project")
    alice, bob = Client(args.origin), Client(args.origin)
    for username, client in (("alice", alice), ("bob", bob)):
        client.call("/auth/csrf", 200)
        client.call("/auth/login", 200, method="POST",
                    body={"email": username + "@example.test", "password": PASSWORD})
    bob_id = bob.call("/me", 200)["data"]["id"]
    post_id = alice.call("/posts", 201, method="POST",
                         body={"body": "Clean-room smoke fixture", "audience": "only_me"},
                         extra_headers={"Idempotency-Key": str(uuid4())})["data"]["id"]
    alice.call(f"/posts/{post_id}", 200)
    bob.call(f"/posts/{post_id}", 404)
    chat_id = alice.call("/conversations/direct", 200, method="POST", body={"peerId": bob_id})["data"]["id"]
    path = f"/conversations/{chat_id}/messages"
    message_id = alice.call(path, 201, method="POST", body={
        "body": "Clean-room direct message", "clientMessageId": str(uuid4()),
    })["data"]["id"]
    if not any(item["id"] == message_id for item in bob.call(path, 200)["data"]):
        raise SystemExit("Recipient did not receive the smoke message")
    print("PASS demo sign-in, private post, and direct message persisted on the fresh project")


if __name__ == "__main__":
    main()

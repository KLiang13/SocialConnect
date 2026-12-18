#!/usr/bin/env python3
"""Validate implemented personal post CRUD against a disposable local stack."""
import argparse
import uuid
from urllib.request import Request

from identity_http_e2e import Client
from profile_media_http_e2e import check_denied_range, fetch, fixture_png, make_account, upload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback stack.")
    owner, viewer = Client(args.origin), Client(args.origin)
    owner_id = make_account(owner)["id"]
    make_account(viewer)
    asset = upload(owner, fixture_png(), purpose="post")["data"]
    payload = {"body": "Fixture post", "audience": "public", "mediaIds": [asset["id"]]}
    headers = {"Idempotency-Key": str(uuid.uuid4())}
    post = owner.call("/posts", 201, method="POST", body=payload, extra_headers=headers)["data"]
    path = "/posts/" + post["id"]
    assert post["body"] == payload["body"] and post["media"][0]["id"] == asset["id"]
    assert owner.call("/posts", 200, method="POST", body=payload, extra_headers=headers)["data"]["id"] == post["id"]
    owner.call("/posts", 409, method="POST", body={**payload, "body": "Changed"}, extra_headers=headers)
    assert not viewer.call(path, 200)["data"]["permissions"]["canEdit"]
    assert [item["id"] for item in viewer.call(f"/users/{owner_id}/posts", 200)["data"]] == [post["id"]]
    viewer.call(path + "/save", 204, method="PUT")
    viewer.call(path + "/save", 204, method="PUT")
    assert [item["id"] for item in viewer.call("/saved", 200)["data"]] == [post["id"]]
    viewer.call(path, 403, method="PATCH", body={"version": 1, "body": "Unauthorized"})
    image = args.origin + asset["url"]
    fetch(viewer, Request(image), 200)
    edited = owner.call(path, 200, method="PATCH", body={"version": 1, "audience": "only_me"})["data"]
    assert edited["version"] == 2 and edited["audience"] == "only_me"
    assert owner.call(path, 409, method="PATCH", body={"version": 1, "body": "Stale"})["error"]["currentVersion"] == 2
    viewer.call(path, 404)
    assert viewer.call(f"/users/{owner_id}/posts", 200)["data"] == []
    assert viewer.call("/saved", 200)["data"] == []
    viewer.call(path + "/save", 404, method="PUT")
    viewer.call(path + "/save", 204, method="DELETE")
    check_denied_range(viewer, image)
    owner.call(path, 204, method="DELETE")
    owner.call(path, 204, method="DELETE")
    owner.call(path, 404)
    owner.call("/posts", 404, method="POST", body=payload, extra_headers=headers)
    fetch(owner, Request(image), 404)
    print("PASS: personal post CRUD, attached media, idempotent replay, version conflict and audience revocation.")


if __name__ == "__main__":
    main()

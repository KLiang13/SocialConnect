#!/usr/bin/env python3
"""Check P1 profile and private avatar boundaries on a disposable stack."""
import argparse
import json
import secrets
import struct
import zlib
from urllib.error import HTTPError
from urllib.request import Request

from identity_http_e2e import Client
from runtime_contract import observe


def fixture_png():
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(b"\x00\x01\x02\x03")) + chunk(b"IEND", b""))


def upload(client, raw, expected=201, purpose="avatar"):
    token = next(c.value for c in client.jar if c.name == "sc_csrf")
    boundary = secrets.token_hex(12)
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\n"
            f"{purpose}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"fixture.png\"\r\n"
            "Content-Type: image/png\r\n\r\n").encode() + raw + f"\r\n--{boundary}--\r\n".encode()
    req = Request(client.transport_origin + "/api/v1/media", method="POST", data=body, headers={
        "Content-Type": "multipart/form-data; boundary=" + boundary, "Origin": client.origin, "X-CSRF-Token": token,
    })
    return json.loads(fetch(client, req, expected)[0])


def fetch(client, req, expected):
    try:
        response = client.open(req)
    except HTTPError as error:
        response = error
    with response:
        payload = response.read()
        observe(req, response, payload, client.contract_log)
        if response.status != expected:
            raise SystemExit(f"{req.get_method()} {req.selector}: expected {expected}, got {response.status}")
        return payload, response.headers


def check_ranges(client, url):
    raw = fixture_png()
    part, headers = fetch(client, Request(url, headers={"Range": "bytes=0-0"}), 206)
    assert part == raw[:1] and headers["Content-Range"] == f"bytes 0-0/{len(raw)}"
    assert headers["Accept-Ranges"] == "bytes" and headers["Cache-Control"] == "private, no-store"
    _, headers = fetch(client, Request(url, headers={"Range": "bytes=0-1,4-5"}), 416)
    assert headers["Content-Range"] == f"bytes */{len(raw)}"


def check_denied_range(client, url, expected=404):
    for value in ("bytes=0-0", "bytes=0-1,4-5"):
        _, headers = fetch(client, Request(url, headers={"Range": value}), expected)
        assert headers.get("Content-Range") is None and headers.get("Accept-Ranges") is None


def make_account(client):
    user = "pf_" + secrets.token_hex(5)
    client.call("/auth/csrf", 200)
    return client.call("/auth/signup", 201, method="POST", body={
        "username": user, "email": user + "@example.invalid", "displayName": "Profile fixture",
        "password": "disposable-profile-password",
    })["data"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback stack.")
    owner, viewer = Client(args.origin), Client(args.origin)
    person = make_account(owner)
    visitor = make_account(viewer)
    profile = viewer.call("/users/lookup?username=" + person["username"], 200)["data"]
    assert profile["id"] == person["id"] and "email" not in profile and "role" not in profile
    assert viewer.call("/users/" + person["id"], 200)["data"] == profile
    upload(owner, b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", 415)
    raw = fixture_png()
    upload(owner, raw.ljust((10 << 20) + 1, b"\0"), 413)
    print("PASS rejected invalid image type and oversized PNG")
    media = upload(owner, raw)["data"]
    url = args.origin + media["url"]
    assert "objectKey" not in media and media["width"] == media["height"] == 1
    assert fetch(owner, Request(url), 200)[0] == raw
    fetch(viewer, Request(url), 404)
    viewer.call("/me", 422, method="PATCH", body={"avatarMediaId": media["id"]})
    updated = owner.call("/me", 200, method="PATCH", body={"avatarMediaId": media["id"], "bio": "Updated"})["data"]
    assert updated["avatarMediaId"] == media["id"] and updated["bio"] == "Updated"
    assert fetch(viewer, Request(url), 200)[0] == raw
    check_ranges(viewer, url)
    viewer.call("/follows/" + person["id"], 204, method="PUT")
    viewer.call("/follows/" + person["id"], 204, method="PUT")
    assert viewer.call("/users/" + person["id"], 200)["data"]["relationship"]["following"]
    owner.call("/blocks/" + visitor["id"], 204, method="PUT")
    viewer.call("/users/" + person["id"], 404)
    viewer.call("/follows/" + person["id"], 404, method="PUT")
    check_denied_range(viewer, url)
    owner.call("/blocks/" + visitor["id"], 204, method="DELETE")
    assert not viewer.call("/users/" + person["id"], 200)["data"]["relationship"]["following"]
    viewer.call("/follows/" + person["id"], 204, method="DELETE")
    owner.call("/me", 200, method="PATCH", body={"avatarMediaId": None})
    fetch(viewer, Request(url), 404)
    fetch(owner, Request(url), 404)
    owner.call("/me", 422, method="PATCH", body={"avatarMediaId": media["id"]})
    print("PASS: profile privacy, lookup, private draft, attach, byte range, follow, block, unblock, detach and no reuse.")


if __name__ == "__main__":
    main()

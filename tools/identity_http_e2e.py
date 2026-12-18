#!/usr/bin/env python3
"""Exercise the implemented P1 identity HTTP routes on a disposable stack."""
import argparse
import http.cookiejar
import json
import secrets
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener
from runtime_contract import observe


class Client:
    def __init__(self, origin, *, transport_origin=None, contract_log=None):
        self.origin = origin
        self.contract_log = contract_log
        # Compose publishes its test port on IPv4. Keep the browser Origin header intact.
        self.transport_origin = transport_origin or (
            "http://127.0.0.1:" + origin.removeprefix("http://localhost:")
            if origin.startswith("http://localhost:") else origin
        )
        self.jar = http.cookiejar.CookieJar()
        self.opener = build_opener(HTTPCookieProcessor(self.jar))

    def open(self, req):
        if req.full_url.startswith(self.origin + "/") and self.origin != self.transport_origin:
            req.full_url = self.transport_origin + req.full_url[len(self.origin):]
        return self.opener.open(req, timeout=10)

    def call(self, path, expected, *, body=None, method="GET", origin=None, extra_headers=None):
        status, payload = self.exchange(path, body=body, method=method, origin=origin, extra_headers=extra_headers)
        if status != expected:
            raise SystemExit(f"{method} {path}: expected {expected}, received {status}")
        return payload

    def exchange(self, path, *, body=None, method="GET", origin=None, extra_headers=None, discard_status=None):
        headers = dict(extra_headers or {})
        if method != "GET":
            headers["Origin"] = self.origin if origin is None else origin
            token = next((c.value for c in self.jar if c.name == "sc_csrf"), "")
            if token:
                headers["X-CSRF-Token"] = token
        data = None if body is None else json.dumps(body).encode()
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = Request(self.transport_origin + "/api/v1" + path, method=method, headers=headers, data=data)
        try:
            res = self.open(req)
        except HTTPError as error:
            res = error
        with res:
            if res.status == discard_status:
                return res.status, None
            payload = res.read()
            observe(req, res, payload, self.contract_log)
            return res.status, json.loads(payload) if payload else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not args.origin.startswith(("http://localhost:", "http://127.0.0.1:")):
        raise SystemExit("Use a disposable loopback Compose project.")
    suffix = secrets.token_hex(6)
    user = f"sc_{suffix}"
    account = {"email": f"{user}@example.invalid", "password": "disposable-password-123"}
    signup = {**account, "username": user, "displayName": "Disposable Fixture"}
    first, second = Client(args.origin), Client(args.origin)
    first.call("/me", 401)
    first.call("/auth/csrf", 200)
    first.call("/auth/signup", 403, method="POST", body=signup, origin="http://wrong.invalid")
    profile = first.call("/auth/signup", 201, method="POST", body=signup)["data"]
    if first.call("/me", 200)["data"] != profile or set(profile) != {
        "id", "username", "displayName", "avatarMediaId", "bio", "city", "coverMediaId",
        "createdAt", "email", "role", "status"
    }:
        raise SystemExit("Invalid self profile after signup.")
    second.call("/auth/csrf", 200)
    second.call("/auth/signup", 409, method="POST", body=signup)
    second.call("/auth/login", 401, method="POST", body={**account, "password": "invalid-password-123"})
    second.call("/auth/login", 200, method="POST", body=account)
    from urllib.parse import urlencode
    sessions = first.call("/auth/sessions?limit=1", 200)
    if not sessions["page"]["hasMore"] or len(sessions["data"]) != 1:
        raise SystemExit("Expected a paginated session list.")
    cursor = sessions["page"]["nextCursor"]
    second_page = first.call("/auth/sessions?" + urlencode({"limit": 1, "cursor": cursor}), 200)
    if len(second_page["data"]) != 1 or second_page["data"][0]["id"] == sessions["data"][0]["id"]:
        raise SystemExit("Session cursor did not advance.")
    first.call("/auth/sessions?" + urlencode({"limit": 1, "cursor": cursor + "a"}), 400)
    second.call("/auth/logout", 204, method="POST")
    second.call("/me", 401)
    first.call("/me", 200)
    second.call("/auth/csrf", 200)
    second.call("/auth/login", 200, method="POST", body=account)
    first.call("/auth/logout-all", 204, method="POST")
    first.call("/me", 401)
    second.call("/me", 401)
    first.call("/auth/csrf", 200)
    first.call("/auth/login", 200, method="POST", body=account)
    replacement = "new-disposable-password-456"
    first.call("/auth/password", 204, method="POST", body={"oldPassword": account["password"], "newPassword": replacement})
    first.call("/me", 401)
    first.call("/auth/csrf", 200)
    first.call("/auth/login", 200, method="POST", body={**account, "password": replacement})
    first.call("/me", 200)
    current = first.call("/auth/sessions", 200)["data"]
    if len(current) != 1 or not current[0]["isCurrent"]:
        raise SystemExit("Expected only the current session after password rotation.")
    first.call("/auth/sessions/" + current[0]["id"], 204, method="DELETE")
    first.call("/me", 401)
    first.call("/auth/csrf", 200)
    for _ in range(4):
        first.call("/auth/login", 401, method="POST", body={**account, "password": "invalid-password-123"})
    first.call("/auth/login", 429, method="POST", body={**account, "password": replacement})
    print("PASS: identity lifecycle and rate limit counting failed login attempts.")


if __name__ == "__main__":
    main()

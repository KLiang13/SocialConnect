"""Verify that every business endpoint denies requests without valid credentials."""

import argparse
import re
from urllib.parse import urlencode
from uuid import uuid4

from identity_http_e2e import Client
from runtime_contract import contract


def business_operations():
    api, _, _ = contract()
    for template, operations in api["paths"].items():
        if not template.startswith("/api/v1/"):
            continue
        endpoint = re.sub(r"\{[^{}]+\}", "00000000-0000-4000-8000-000000000001", template)
        for method, operation in operations.items():
            query = {
                parameter["name"]: "fixture"
                for parameter in operation.get("parameters", [])
                if parameter["in"] == "query" and parameter.get("required")
            }
            path = endpoint.removeprefix("/api/v1") + ("?" + urlencode(query) if query else "")
            yield method.upper(), template, operation, path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--disposable", required=True, action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"http://localhost:[0-9]+", args.origin):
        parser.error("Use a disposable loopback project")
    visitor = Client(args.origin)
    covered = 0
    failures = []
    for method, template, op, path in business_operations():
        headers = {"Origin": "http://wrong.invalid"} if path == "/auth/csrf" else {}
        if op.get("x-ledger"):
            headers["Idempotency-Key"] = str(uuid4())
        status, payload = visitor.exchange(path, method=method, extra_headers=headers)
        if status not in (401, 403, 404) or not isinstance(payload, dict) or set(payload) != {"error"}:
            failures.append(f"{method} {template}: expected a denial, received {status}")
        else:
            covered += 1
    for failure in failures:
        print(failure)
    if failures:
        raise SystemExit(1)
    print(f"PASS {covered} business operations denied requests without credentials or valid CSRF")


if __name__ == "__main__":
    main()

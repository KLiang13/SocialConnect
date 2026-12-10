#!/usr/bin/env python3
"""Check the foundation HTTP surface. This is not business E2E coverage."""
import argparse
import json
from urllib.error import HTTPError
from urllib.request import urlopen


def get(url):
    try:
        response = urlopen(url, timeout=5)
    except HTTPError as error:
        response = error
    with response:
        return response.status, response.read()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:3000")
    parser.add_argument("--backend", help="Use a separate backend URL for direct local checks.")
    parser.add_argument("--expect-ready", action="store_true")
    args = parser.parse_args()
    backend = (args.backend or args.base).rstrip("/")
    status, body = get(args.base.rstrip("/") + "/")
    if status != 200 or b"SocialConnect" not in body:
        raise SystemExit(f"Frontend smoke failed (HTTP {status})")
    status, body = get(backend + "/healthz")
    if status != 200 or json.loads(body).get("status") != "ok":
        raise SystemExit(f"Liveness smoke failed (HTTP {status})")
    status, body = get(backend + "/readyz")
    expected = (200, "ok") if args.expect_ready else (503, "unavailable")
    if (status, json.loads(body).get("status")) != expected:
        raise SystemExit(f"Readiness smoke failed (HTTP {status}, expected {expected[0]})")
    print("PASS: frontend, backend liveness and expected readiness response.")


if __name__ == "__main__":
    main()

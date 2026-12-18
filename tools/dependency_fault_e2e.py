"""Check live dependency failure and recovery in the suite's disposable stack."""

import json
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from urllib.parse import urlsplit
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import fetch, fixture_png, make_account, upload


def wait_health(origin, path, expected, component=None):
    deadline = time.monotonic() + 45
    last = None
    while time.monotonic() < deadline:
        try:
            try:
                response = urlopen(origin + path, timeout=4)
            except HTTPError as error:
                response = error
            with response:
                last = response.status
                if last == expected:
                    body = json.load(response)
                    status = "ok" if expected == 200 else "unavailable"
                    if body.get("status") == status and (
                        component is None or body.get("components", {}).get(component) == status
                    ):
                        return
        except (URLError, TimeoutError):
            pass
        time.sleep(1)
    raise TimeoutError(f"{path}: expected HTTP {expected} for {component}, last HTTP status {last}")


def verify_dependencies(origin, compose, log):
    port = urlsplit(origin).port
    client = Client(origin, transport_origin=f"http://127.0.0.1:{port}")
    account_id = make_account(client)["id"]
    original = fixture_png()
    asset = upload(client, original, purpose="post")["data"]
    media = origin + asset["url"]
    post_id = client.call("/posts", 201, method="POST",
                          body={"body": "Disposable backup fixture", "audience": "only_me", "mediaIds": [asset["id"]]},
                          extra_headers={"Idempotency-Key": str(uuid4())})["data"]["id"]
    for service in ("postgres", "redis", "minio"):
        compose("stop", service)
        wait_health(origin, "/readyz", 503, service)
        wait_health(origin, "/healthz", 200)
        if service in ("postgres", "minio"):
            body, headers = fetch(client, Request(media, headers={"Range": "bytes=0-0"}), 503)
            if headers.get("Content-Range") or json.loads(body)["error"]["code"] != "DEPENDENCY_UNAVAILABLE":
                raise RuntimeError("Outage exposed media or unexpected error")
            if upload(client, original, expected=503)["error"]["code"] != "DEPENDENCY_UNAVAILABLE":
                raise RuntimeError("Upload was not rejected during outage")
            if service == "postgres":
                client.call("/me", 503)
                client.call("/me", 503, method="PATCH", body={"bio": "Outage write"})
            print(f"PASS {service}: denied Range and upload during outage", file=log, flush=True)
        if service == "redis":
            client.call("/feed?mode=ranked", 503)
            client.call("/search?q=fixture", 503)
            client.call("/feed?mode=latest", 200)
            client.call("/posts", 503, method="POST",
                        body={"body": "Write attempted during Redis outage", "audience": "only_me"},
                        extra_headers={"Idempotency-Key": str(uuid4())})
        compose("start", service)
        wait_health(origin, "/readyz", 200, service)
        account = client.call("/me", 200)["data"]
        if account["id"] != account_id or account["bio"] == "Outage write":
            raise RuntimeError(f"Session or account changed after {service} restart")
        if fetch(client, Request(media), 200)[0] != original:
            raise RuntimeError(f"Private attachment changed after {service} restart")
        if service == "redis":
            posts = client.call(f"/users/{account_id}/posts", 200)["data"]
            if [post["id"] for post in posts] != [post_id]:
                raise RuntimeError("Redis outage left a partially committed post")
            print("PASS Redis outage: ranked feed, search and write failed closed; latest feed kept working",
                  file=log, flush=True)
        print(f"PASS {service}: readiness failed, liveness stayed healthy, session recovered", file=log, flush=True)

    for _ in range(2):
        compose("run", "--rm", "--no-deps", "migrate")
    compose("restart", "backend")
    wait_health(origin, "/readyz", 200)
    if client.call("/me", 200)["data"]["id"] != account_id:
        raise RuntimeError("Session or account changed after backend restart")
    if client.call(f"/posts/{post_id}", 200)["data"]["id"] != post_id:
        raise RuntimeError("Post did not survive the restart")
    if fetch(client, Request(media), 200)[0] != original:
        raise RuntimeError("Media did not survive backend restart")
    upload(client, original)
    print("PASS migration replay and backend restart preserved the session", file=log, flush=True)

    compose("exec", "-T", "postgres", "sh", "-ec", """
        pg_dump -U socialconnect -Fc -f /tmp/recovery.dump socialconnect
        createdb -U socialconnect -T template0 recovery_fixture
        pg_restore -U socialconnect --single-transaction -d recovery_fixture /tmp/recovery.dump
        restored=$(psql -X -U socialconnect -d recovery_fixture -At -v ON_ERROR_STOP=1 \
            -c "SELECT id FROM posts WHERE body = 'Disposable backup fixture' AND audience = 'only_me'")
        test "$restored" = "$1"
    """, "verify-backup", post_id)
    print("PASS PostgreSQL backup restored the expected private post into a separate database",
          file=log, flush=True)

"""Run synchronized concurrent HTTP mutations on a disposable Compose project."""

from concurrent.futures import ThreadPoolExecutor
from copy import copy
from threading import Barrier
from uuid import uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account


def concurrent_requests(client, path, payload, keys):
    gate = Barrier(len(keys), timeout=10)

    def invoke(key):
        peer = Client(client.origin)
        for cookie in client.jar:
            peer.jar.set_cookie(copy(cookie))
        gate.wait()
        return peer.exchange(path, body=payload, method="POST", extra_headers={"Idempotency-Key": key})

    with ThreadPoolExecutor(max_workers=len(keys)) as pool:
        return list(pool.map(invoke, keys))


def verify_concurrency(origin, log):
    author, reporter = Client(origin), Client(origin)
    author_id = make_account(author)["id"]
    make_account(reporter)

    post = {"audience": "public", "body": "Concurrent mutation fixture"}
    key = str(uuid4())
    responses = concurrent_requests(author, "/posts", post, [key] * 8)
    statuses = sorted(status for status, _ in responses)
    if statuses != [200] * 7 + [201]:
        raise RuntimeError(f"Expected one post creation and seven replays, received {statuses}")
    ids = {response["data"]["id"] for _, response in responses}
    posts = author.call(f"/users/{author_id}/posts", 200)["data"]
    if len(ids) != 1 or [item["id"] for item in posts] != list(ids):
        raise RuntimeError("Concurrent post retries created duplicate or inconsistent rows")
    print("PASS one committed post and seven replays for eight concurrent requests", file=log, flush=True)

    target_id = ids.pop()
    report = {"targetKind": "post", "targetId": target_id, "reason": "spam"}
    responses = concurrent_requests(reporter, "/reports", report, [str(uuid4()) for _ in range(8)])
    statuses = sorted(status for status, _ in responses)
    if statuses != [201] + [409] * 7:
        raise RuntimeError(f"Expected one report and seven duplicate conflicts, received {statuses}")
    report_id = next(response["data"]["id"] for status, response in responses if status == 201)
    reports = reporter.call("/reports/mine", 200)["data"]
    if [item["id"] for item in reports] != [report_id]:
        raise RuntimeError("Concurrent open reports created more than one visible row")
    print("PASS one open report and seven conflicts for eight distinct keys", file=log, flush=True)

"""Run synchronized concurrent HTTP mutations on a disposable Compose project."""

from concurrent.futures import ThreadPoolExecutor
from copy import copy
from threading import Barrier
from uuid import UUID, uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account


def concurrent_requests(client, path, payload, keys, discard_status=None):
    gate = Barrier(len(keys), timeout=10)

    def invoke(key):
        peer = Client(client.origin)
        for cookie in client.jar:
            peer.jar.set_cookie(copy(cookie))
        gate.wait()
        return peer.exchange(path, body=payload, method="POST", extra_headers={"Idempotency-Key": key},
                             discard_status=discard_status)

    with ThreadPoolExecutor(max_workers=len(keys)) as pool:
        return list(pool.map(invoke, keys))


def verify_concurrency(origin, log, compose):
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

    target_id = str(UUID(ids.pop()))
    comments = f"/posts/{target_id}/comments"
    comment_body = {"body": "Retry after response loss"}
    comment_key = str(uuid4())
    replies = concurrent_requests(reporter, comments, comment_body, [comment_key] * 8, discard_status=201)
    if sorted(status for status, _ in replies) != [200] * 7 + [201] or (201, None) not in replies:
        raise RuntimeError("Expected one discarded creation response and seven successful replays")
    headers = {"Idempotency-Key": comment_key}
    recovered = reporter.call(comments, 200, method="POST", body=comment_body, extra_headers=headers)["data"]
    comment_id = str(UUID(recovered["id"]))
    if {response["data"]["id"] for status, response in replies if status == 200} != {comment_id}:
        raise RuntimeError("Concurrent replays did not recover the same comment")
    notifications = author.call("/notifications", 200)["data"]
    if len(notifications) != 1 or notifications[0]["commentId"] != comment_id:
        raise RuntimeError("Replayed comment did not produce exactly one notification")
    notice_id = str(UUID(notifications[0]["id"]))
    rows = compose("exec", "-T", "postgres", "psql", "-XqAt", "-U", "socialconnect", "-d", "socialconnect",
                   "-v", "ON_ERROR_STOP=1", "-c", f"""
                       SELECT (SELECT count(*) FROM comments WHERE post_id='{target_id}') || '|' ||
                              (SELECT count(*) FROM idempotency_keys WHERE key='{comment_key}' AND result_id='{comment_id}') || '|' ||
                              (SELECT count(*) FROM outbox_events WHERE payload->>'notificationId'='{notice_id}')
                   """, capture=True).strip()
    if rows != "1|1|1":
        raise RuntimeError("Expected one comment row, ledger row, and outbox event after lost response")
    print("PASS response discarded after creation; retries share one comment, ledger and outbox event",
          file=log, flush=True)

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

    reporter.call(comments, 409, method="POST", body={"body": "Different request"}, extra_headers=headers)
    other = author.call("/posts", 201, method="POST", body=post,
                        extra_headers={"Idempotency-Key": str(uuid4())})["data"]["id"]
    reporter.call(f"/posts/{other}/comments", 409, method="POST", body=comment_body, extra_headers=headers)
    author.call(f"/posts/{target_id}", 200, method="PATCH", body={"version": 1, "audience": "only_me"})
    denied = reporter.call(comments, 404, method="POST", body=comment_body, extra_headers=headers)
    if set(denied) != {"error"}:
        raise RuntimeError("Replay after revocation returned a previously visible comment")
    print("PASS same-key mismatched body/path and an inaccessible original are denied", file=log, flush=True)

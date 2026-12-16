"""Check targeted retry and readiness recovery with one real notification event."""

from uuid import UUID, uuid4

from dependency_fault_e2e import wait_health
from identity_http_e2e import Client
from profile_media_http_e2e import make_account


def verify_outbox_recovery(origin, compose, retry, log):
    owner, reviewer = Client(origin), Client(origin)
    recipient = str(UUID(make_account(owner)["id"]))
    make_account(reviewer)
    post_id = owner.call("/posts", 201, method="POST",
                         body={"audience": "public", "body": "Outbox recovery fixture"},
                         extra_headers={"Idempotency-Key": str(uuid4())})["data"]["id"]
    reviewer.call(f"/posts/{post_id}/reaction", 200, method="PUT", body={"kind": "like"})
    notifications = owner.call("/notifications", 200)["data"]
    notification_id = str(UUID(notifications[0]["id"]))

    def sql(statement):
        return compose("exec", "-T", "postgres", "psql", "-XqAt", "-U", "socialconnect",
                       "-d", "socialconnect", "-v", "ON_ERROR_STOP=1", "-c", statement, capture=True).strip()

    compose("stop", "backend")
    event_id = str(UUID(sql(f"""
        UPDATE outbox_events SET attempts=10, delivered_at=NULL, last_error='fixture'
        WHERE recipient_id='{recipient}' AND kind='notification.changed'
        AND payload->>'notificationId'='{notification_id}'
        RETURNING id
    """)))
    compose("start", "backend")
    wait_health(origin, "/readyz", 503, "outbox")
    wait_health(origin, "/healthz", 200)
    retry(event_id)
    wait_health(origin, "/readyz", 200, "outbox")
    if sql(f"SELECT count(*) FROM outbox_events WHERE id='{event_id}' AND delivered_at IS NOT NULL") != "1":
        raise RuntimeError("Retried event was not delivered")
    if [item["id"] for item in owner.call("/notifications", 200)["data"]] != [notification_id]:
        raise RuntimeError("Retried event duplicated or removed the durable notification")
    print("PASS targeted dead-letter retry restored readiness without duplicating the notification",
          file=log, flush=True)

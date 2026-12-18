"""Inject ledger statement and COMMIT failures in a disposable database."""

from uuid import UUID, uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import fixture_png, make_account, upload


def verify_ledger_rollback(origin, compose, log):
    owner, writer = Client(origin), Client(origin)
    owner_id = str(UUID(make_account(owner)["id"]))
    writer_id = str(UUID(make_account(writer)["id"]))
    asset_id = str(UUID(upload(writer, fixture_png(), purpose="post")["data"]["id"]))
    target = owner.call("/posts", 201, method="POST", body={"body": "Rollback fixture", "audience": "public"},
                        extra_headers={"Idempotency-Key": str(uuid4())})["data"]
    post_id = str(UUID(target["id"]))
    before, deferred = str(uuid4()), str(uuid4())

    def sql(statement):
        return compose("exec", "-T", "postgres", "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
                       "-U", "socialconnect", "-d", "socialconnect", "-c", statement, capture=True).strip()

    sql(f"""
        CREATE FUNCTION sc_fixture_ledger_failure() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'synthetic ledger fault';
        END;
        $$;
        CREATE TRIGGER sc_fixture_ledger_before BEFORE INSERT ON idempotency_keys
            FOR EACH ROW WHEN (NEW.key='{before}'::uuid) EXECUTE FUNCTION sc_fixture_ledger_failure();
        CREATE CONSTRAINT TRIGGER sc_fixture_ledger_commit AFTER INSERT ON idempotency_keys
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.key='{deferred}'::uuid)
            EXECUTE FUNCTION sc_fixture_ledger_failure();
    """)
    post = {"audience": "public", "body": "Attachment rollback fixture", "mediaIds": [asset_id]}
    comments = f"/posts/{post_id}/comments"
    comment = {"body": "Commit rollback fixture"}
    try:
        writer.call("/posts", 503, method="POST", body=post, extra_headers={"Idempotency-Key": before})
        writer.call(comments, 503, method="POST", body=comment, extra_headers={"Idempotency-Key": deferred})
        state = sql(f"""
            SELECT (SELECT count(*) FROM posts WHERE author_user_id='{writer_id}') || '|' ||
                   (SELECT count(*) FROM comments WHERE post_id='{post_id}') || '|' ||
                   (SELECT count(*) FROM post_media WHERE media_id='{asset_id}') || '|' ||
                   (SELECT count(*) FROM media_assets WHERE id='{asset_id}' AND attached_at IS NULL) || '|' ||
                   (SELECT count(*) FROM idempotency_keys WHERE key IN ('{before}','{deferred}')) || '|' ||
                   (SELECT count(*) FROM notifications WHERE recipient_id='{owner_id}') || '|' ||
                   (SELECT count(*) FROM outbox_events WHERE recipient_id='{owner_id}')
        """)
        if state != "0|0|0|1|0|0|0":
            raise RuntimeError(f"Failed writes left partial rows (post, comment, binding, draft, ledger, notice, outbox): {state}")
    finally:
        sql("""
            DROP TRIGGER sc_fixture_ledger_before ON idempotency_keys;
            DROP TRIGGER sc_fixture_ledger_commit ON idempotency_keys;
            DROP FUNCTION sc_fixture_ledger_failure();
        """)
    created = writer.call("/posts", 201, method="POST", body=post,
                          extra_headers={"Idempotency-Key": before})["data"]
    if [item["id"] for item in created["media"]] != [asset_id]:
        raise RuntimeError("Rolled back attachment could not be retried")
    writer.call(comments, 201, method="POST", body=comment, extra_headers={"Idempotency-Key": deferred})
    print("PASS ledger INSERT and COMMIT failures rolled back content, attachment bindings, notifications and outbox",
          file=log, flush=True)

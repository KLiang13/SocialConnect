"""Verify pairwise block enforcement and the group chat cap under concurrency."""

from concurrent.futures import ThreadPoolExecutor
from copy import copy
from threading import Barrier
from uuid import UUID, uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import make_account


def verify_group_capacity(origin, compose, log):
    owner = Client(origin)
    owner_id = str(UUID(make_account(owner)["id"]))
    members = [str(uuid4()) for _ in range(20)]

    def sql(statement):
        return compose("exec", "-T", "postgres", "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
                       "-U", "socialconnect", "-d", "socialconnect", "-c", statement, capture=True).strip()

    ids = ",".join(f"'{member}'::uuid" for member in members)
    sql(f"""
        WITH seeds AS (
            INSERT INTO users (id,email,username,display_name,password_hash)
            SELECT id,'capacity'||n||'@example.invalid','capacity_'||n,'Capacity fixture '||n,'disabled-fixture'
            FROM unnest(ARRAY[{ids}]) WITH ORDINALITY u(id,n) RETURNING id
        )
        INSERT INTO friendships(user_low,user_high,requested_by,status,accepted_at)
        SELECT least('{owner_id}'::uuid,id),greatest('{owner_id}'::uuid,id),'{owner_id}','accepted',now()
        FROM seeds;
        INSERT INTO blocks(blocker_id,blocked_id) VALUES('{members[0]}','{members[1]}');
    """)
    owner.call("/conversations/group", 403, method="POST",
               body={"title": "Blocked invitees stay separate", "memberIds": members[:2]},
               extra_headers={"Idempotency-Key": str(uuid4())})
    if sql("SELECT count(*) FROM conversations") != "0":
        raise RuntimeError("Blocked pairing left a conversation")
    sql(f"DELETE FROM blocks WHERE blocker_id='{members[0]}' AND blocked_id='{members[1]}'")

    group = owner.call("/conversations/group", 201, method="POST",
                       body={"title": "Capacity fixture", "memberIds": members[:18]},
                       extra_headers={"Idempotency-Key": str(uuid4())})["data"]
    conversation = str(UUID(group["id"]))
    path = f"/conversations/{conversation}"
    gate = Barrier(2, timeout=10)

    def add(member):
        client = Client(origin)
        for cookie in owner.jar:
            client.jar.set_cookie(copy(cookie))
        key = str(uuid4())
        gate.wait()
        status, _ = client.exchange(path + "/members", method="POST", body={"userId": member},
                                    extra_headers={"Idempotency-Key": key})
        return status, key

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(add, members[18:]))
    if sorted(status for status, _ in outcomes) != [200, 409]:
        raise RuntimeError(f"Unexpected statuses while competing for the last slot: {outcomes}")
    first_key, second_key = (key for _, key in outcomes)
    state = sql(f"""
        SELECT (SELECT count(*) FROM conversation_members
                WHERE conversation_id='{conversation}' AND left_at IS NULL) || '|' ||
               (SELECT count(*) FROM idempotency_keys WHERE key IN ('{first_key}','{second_key}'))
    """)
    if state != "20|1":
        raise RuntimeError("Concurrent adds exceeded the structural limit or wrote an extra ledger row")
    print("PASS blocked invitee pairing and exactly one concurrent add into the final group chat slot",
          file=log, flush=True)

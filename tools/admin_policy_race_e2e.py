"""Verify admin and owner invariants under deterministic PostgreSQL lock ordering."""

from urllib.parse import urlsplit
from uuid import UUID, uuid4

from identity_http_e2e import Client
from policy_race_e2e import forced_order, sql_session
from profile_media_http_e2e import make_account


def key():
    return {"Idempotency-Key": str(uuid4())}


def race(gate, observer, first, second):
    return forced_order(gate, observer, [("ExclusiveLock", first), ("ExclusiveLock", second)])


def verify_admin_policy_race(origin, open_db, log):
    target = urlsplit(origin)
    if target.scheme != "http" or target.hostname not in {"localhost", "127.0.0.1"} or not target.port:
        raise ValueError("Admin race requires a fresh disposable loopback stack")

    owner, manager, member = [Client(origin) for _ in range(3)]
    owner_id, manager_id, member_id = [str(UUID(make_account(client)["id"])) for client in (owner, manager, member)]
    for client, peer in ((manager, manager_id), (member, member_id)):
        owner.call("/friends/requests/" + peer, 201, method="POST")
        client.call("/friends/" + owner_id, 200, method="PUT")
    chat_id = str(UUID(owner.call("/conversations/group", 201, method="POST", extra_headers=key(),
                                 body={"title": "Admin race chat", "memberIds": [manager_id, member_id]})["data"]["id"]))
    chat = "/conversations/" + chat_id
    owner_seat, manager_seat = (chat + "/members/" + uid for uid in (owner_id, manager_id))
    owner.call(manager_seat, 200, method="PATCH", body={"role": "admin"})

    with sql_session(open_db) as gate, sql_session(open_db) as observer:
        race(gate, observer,
             lambda: owner.call(owner_seat, 200, method="PATCH", body={"role": "member"}),
             lambda: manager.call(manager_seat, 409, method="PATCH", body={"role": "member"}))
        active_admins = observer.query(
            f"SELECT user_id FROM conversation_members WHERE conversation_id='{chat_id}' "
            "AND role='admin' AND left_at IS NULL"
        )
        if active_admins != [manager_id] or manager.call(chat, 200)["data"]["myRole"] != "admin":
            raise RuntimeError("Concurrent demotions did not preserve the structural chat administrator")
        print("PASS concurrent admin demotions preserved one active chat administrator", file=log, flush=True)

        group_id = str(UUID(owner.call("/groups", 201, method="POST", extra_headers=key(), body={
            "slug": "admin-race-" + uuid4().hex[:12], "name": "Admin race group", "visibility": "public",
        })["data"]["id"]))
        group = "/groups/" + group_id
        for client in (manager, member):
            client.call(group + "/membership", 200, method="PUT")
        owner.call(group + "/members/" + manager_id, 200, method="PATCH", body={"role": "admin"})
        # Separate sessions for the same user avoid sharing an HTTP cookie jar across threads.
        manager_other = Client(origin)
        for cookie in manager.jar:
            manager_other.jar.set_cookie(cookie)
        race(gate, observer,
             lambda: manager.call(group + "/members/" + owner_id, 403, method="PATCH", body={"role": "member"}),
             lambda: manager_other.call(group + "/bans/" + owner_id, 403, method="PUT"))
        race(gate, observer,
             lambda: owner.call(group + "/members/" + manager_id, 204, method="DELETE"),
             lambda: manager.call(group + "/bans/" + member_id, 403, method="PUT"))
        actual_roles = observer.query(
            f"SELECT user_id::text || '|' || role || '|' || state FROM group_members WHERE group_id='{group_id}'"
        )
        if set(actual_roles) != {f"{owner_id}|admin|active", f"{member_id}|member|active"}:
            raise RuntimeError("Concurrent owner/admin actions changed a protected role or let a revoked admin ban")
        print("PASS concurrent owner actions were denied and admin removal defeated the queued ban", file=log, flush=True)

        observer.query(f"UPDATE users SET role='admin' WHERE id IN ('{owner_id}','{manager_id}')")
        post = member.call("/posts", 201, method="POST", extra_headers=key(),
                           body={"audience": "public", "body": "Concurrent report fixture"})["data"]
        post_id = str(UUID(post["id"]))
        report = {"targetKind": "post", "targetId": post_id, "reason": "spam"}
        first, second = [str(UUID(client.call("/reports", 201, method="POST", extra_headers=key(),
                                             body=report)["data"]["id"])) for client in (owner, manager)]
        first_path, second_path = ("/admin/reports/" + item for item in (first, second))
        action = {"action": "hide", "reason": "Synthetic policy race"}
        race(gate, observer,
             lambda: owner.call(first_path + "/resolve", 200, method="POST", body=action),
             lambda: manager.call(second_path + "/resolve", 409, method="POST", body=action))
        manager.call(first_path + "/resolve", 409, method="POST", body=action)
        audit = observer.query(f"""
            SELECT r.id::text || '|' || r.status || '|' || count(a.id)
            FROM reports r LEFT JOIN moderation_actions a ON a.report_id=r.id
            WHERE r.target_post_id='{post_id}' GROUP BY r.id,r.status
        """)
        if set(audit) != {f"{first}|resolved|1", f"{second}|open|0"}:
            raise RuntimeError("Concurrent report resolution did not preserve one successful audit transition")
        member.call("/posts/" + post_id, 404)
        print("PASS concurrent reports and stale replay preserved one hide and one authoritative audit",
              file=log, flush=True)

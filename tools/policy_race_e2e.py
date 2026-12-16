"""Exercise both serial orders of the block/direct-message policy race."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from queue import Empty, Queue
from subprocess import TimeoutExpired
from threading import Thread
from time import monotonic, sleep
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from identity_http_e2e import Client
from profile_media_http_e2e import fixture_png, make_account, upload


class SQLSession:
    def __init__(self, process):
        self.process = process
        self.output = Queue()
        Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.process.stdout:
            self.output.put(line.rstrip())
        self.output.put(None)

    def query(self, sql, timeout=5):
        marker = "sc_barrier_" + uuid4().hex
        deadline = monotonic() + timeout
        self.process.stdin.write(f"{sql.rstrip(';')};\n\\echo {marker}\n")
        self.process.stdin.flush()
        lines = []
        while True:
            try:
                line = self.output.get(timeout=max(0, deadline - monotonic()))
            except Empty as error:
                raise TimeoutError("PostgreSQL barrier query timed out") from error
            if line is None:
                raise RuntimeError("PostgreSQL barrier disconnected: " + "\n".join(lines))
            if line == marker:
                return lines
            if line:
                lines.append(line)


@contextmanager
def sql_session(open_db):
    process = open_db()
    try:
        yield SQLSession(process)
    finally:
        try:
            process.stdin.close()
        except OSError:
            pass
        try:
            process.wait(timeout=5)
        except TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


def waiting_pid(observer, mode, holder, deadline, excludes=0):
    while remaining := deadline - monotonic():
        if remaining <= 0:
            break
        rows = observer.query(
            "SELECT l.pid FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE locktype='advisory' "
            "AND a.query LIKE '%request policy guard%' "
            "AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) "
            "AND classid=742601 AND objid=1 AND objsubid=2 AND NOT granted "
            f"AND l.pid<>{excludes} AND mode='{mode}' AND {holder}=ANY(pg_blocking_pids(l.pid))",
            timeout=remaining,
        )
        if len(rows) == 1:
            return int(rows[0])
        if rows:
            raise RuntimeError("Unexpected simultaneous policy waiters in isolated stack")
        sleep(min(max(0, deadline - monotonic()), 0.01))
    raise TimeoutError(f"{mode} request did not queue before the transaction lock timeout")


def forced_order(gate, observer, ordered):
    holder = int(gate.query("BEGIN; SELECT pg_advisory_xact_lock(742601,1); SELECT pg_backend_pid()")[-1])
    with ThreadPoolExecutor(max_workers=2) as pool:
        deadline = monotonic() + 1.65
        try:
            first_mode, first = ordered[0]
            second_mode, second = ordered[1]
            first_result = pool.submit(first)
            first_pid = waiting_pid(observer, first_mode, holder, deadline)
            second_result = pool.submit(second)
            waiting_pid(observer, second_mode, holder, deadline, excludes=first_pid)
        finally:
            gate.query("ROLLBACK")
        return first_result.result(), second_result.result()


def verify_post_races(author, viewer, gate, observer, log):
    for revoke in ("private", "delete"):
        for action in ("reaction", "comment", "share"):
            for write_first in (False, True):
                post = author.call("/posts", 201, method="POST",
                                   body={"audience": "public", "body": "Post race fixture"},
                                   extra_headers={"Idempotency-Key": str(uuid4())})["data"]
                post_id = str(UUID(post["id"]))
                path = f"/posts/{post_id}"

                def hide():
                    if revoke == "delete":
                        return author.call(path, 204, method="DELETE")
                    return author.call(path, 200, method="PATCH",
                                       body={"audience": "only_me", "version": post["version"]})

                def write():
                    if action == "reaction":
                        return viewer.call(path + "/reaction", 200 if write_first else 404,
                                           method="PUT", body={"kind": "like"})
                    endpoint = path + "/comments" if action == "comment" else "/posts"
                    payload = ({"body": "Post race fixture comment"} if action == "comment" else
                               {"audience": "public", "originalPostId": post_id})
                    return viewer.call(endpoint, 201 if write_first else 404, method="POST", body=payload,
                                       extra_headers={"Idempotency-Key": str(uuid4())})

                writes = ("ShareLock", write)
                hides = ("ExclusiveLock", hide)
                result, _ = forced_order(gate, observer, [writes, hides] if write_first else [hides, writes])
                table, column = {
                    "reaction": ("post_reactions", "post_id"),
                    "comment": ("comments", "post_id"),
                    "share": ("posts", "original_post_id"),
                }[action]
                rows = observer.query(f"SELECT count(*) FROM {table} WHERE {column}='{post_id}'")
                if rows != [str(int(write_first))]:
                    raise RuntimeError(f"Unexpected {action} rows after {revoke}, write_first={write_first}")
                viewer.call(path, 404)
                viewer.call(path + "/comments", 404)
                if write_first and action == "share":
                    viewer.call("/posts/" + result["data"]["id"], 404)
                print(f"PASS {action} versus {revoke}, write_first={write_first}", file=log, flush=True)


def verify_group_and_session_races(owner, member, profile, gate, observer, log):
    member_id = str(UUID(profile["id"]))
    for operation in ("ban", "remove"):
        for publish_first in (False, True):
            group = owner.call("/groups", 201, method="POST", body={
                "slug": f"policy-{operation}-{int(publish_first)}", "name": "Policy race group", "visibility": "public",
            }, extra_headers={"Idempotency-Key": str(uuid4())})["data"]
            group_id = str(UUID(group["id"]))
            path = f"/groups/{group_id}"
            member.call(path + "/membership", 200, method="PUT")
            asset_id = str(UUID(upload(member, fixture_png(), purpose="post")["data"]["id"]))

            def revoke():
                if operation == "ban":
                    return owner.call(f"{path}/bans/{member_id}", 204, method="PUT")
                return owner.call(f"{path}/members/{member_id}", 204, method="DELETE")

            def publish():
                denied = 404 if operation == "ban" else 403
                return member.call("/posts", 201 if publish_first else denied, method="POST", body={
                    "audience": "group", "body": "Group race fixture", "groupId": group_id, "mediaIds": [asset_id],
                }, extra_headers={"Idempotency-Key": str(uuid4())})

            writes = ("ShareLock", publish)
            revokes = ("ExclusiveLock", revoke)
            forced_order(gate, observer, [writes, revokes] if publish_first else [revokes, writes])
            rows = observer.query(f"""
                SELECT (SELECT count(*) FROM posts WHERE group_id='{group_id}') || '|' ||
                       (SELECT count(*) FROM post_media WHERE media_id='{asset_id}') || '|' ||
                       (SELECT count(*) FROM media_assets WHERE id='{asset_id}' AND attached_at IS NOT NULL)
            """)
            if rows != ["1|1|1" if publish_first else "0|0|0"]:
                raise RuntimeError(f"Partial group post or attachment after {operation}, publish_first={publish_first}")
            print(f"PASS group {operation} versus attachment publishing, publish_first={publish_first}",
                  file=log, flush=True)

    for update_first in (False, True):
        writing = Client(member.origin, transport_origin=member.transport_origin)
        writing.call("/auth/csrf", 200)
        writing.call("/auth/login", 200, method="POST", body={
            "email": profile["email"], "password": "disposable-profile-password",
        })
        session = next(row["id"] for row in writing.call("/auth/sessions", 200)["data"] if row["isCurrent"])
        previous = member.call("/me", 200)["data"]["bio"]
        bio = f"Session race changes {update_first}"
        updates = ("ExclusiveLock", lambda: writing.call("/me", 200 if update_first else 401,
                                                         method="PATCH", body={"bio": bio}))
        revokes = ("ExclusiveLock", lambda: member.call(f"/auth/sessions/{session}", 204, method="DELETE"))
        forced_order(gate, observer, [updates, revokes] if update_first else [revokes, updates])
        writing.call("/me", 401)
        if member.call("/me", 200)["data"]["bio"] != (bio if update_first else previous):
            raise RuntimeError(f"Unexpected persisted bio after session race, update_first={update_first}")
        print(f"PASS session revocation versus profile update, update_first={update_first}", file=log, flush=True)


def verify_policy_race(origin, open_db, log):
    parsed = urlsplit(origin)
    if parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1"} or not parsed.port:
        raise ValueError("Policy race requires a disposable loopback stack")
    transport = f"http://127.0.0.1:{parsed.port}"
    blocker = Client(origin, transport_origin=transport)
    sender = Client(origin, transport_origin=transport)
    blocker_id = str(UUID(make_account(blocker)["id"]))
    sender_id = str(UUID(make_account(sender)["id"]))
    visitor = Client(origin, transport_origin=transport)
    visitor_profile = make_account(visitor)

    def connect():
        sender.call(f"/friends/requests/{blocker_id}", 201, method="POST")
        blocker.call(f"/friends/{sender_id}", 200, method="PUT")

    connect()
    chat = sender.call("/conversations/direct", 201, method="POST", body={"peerId": blocker_id})["data"]
    chat_id = str(UUID(chat["id"]))
    path = f"/conversations/{chat_id}/messages"

    def block():
        return blocker.call(f"/blocks/{sender_id}", 204, method="PUT")

    def send(client_id, status):
        return sender.call(path, status, method="POST",
                           body={"clientMessageId": client_id, "body": "Policy race fixture"})

    refused = str(uuid4())
    accepted = str(uuid4())
    with sql_session(open_db) as gate, sql_session(open_db) as observer:
        forced_order(gate, observer, [("ExclusiveLock", block), ("ShareLock", lambda: send(refused, 404))])
        if observer.query(f"""
            SELECT (SELECT count(*) FROM messages WHERE conversation_id='{chat_id}') || '|' ||
                   (SELECT next_seq FROM conversations WHERE id='{chat_id}') || '|' ||
                   (SELECT count(*) FROM outbox_events WHERE kind='message.created'
                    AND payload->>'conversationId'='{chat_id}') || '|' ||
                   (SELECT count(*) FROM friendships WHERE user_low=least('{blocker_id}'::uuid,'{sender_id}'::uuid)
                    AND user_high=greatest('{blocker_id}'::uuid,'{sender_id}'::uuid)) || '|' ||
                   (SELECT count(*) FROM follows WHERE follower_id IN ('{blocker_id}','{sender_id}')
                    AND followed_id IN ('{blocker_id}','{sender_id}'))
        """) != ["0|1|0|0|0"]:
            raise RuntimeError("Block-first race left message state or a social relation")
        print("PASS block queued first: no message, sequence increment, outbox event or social relation remained",
              file=log, flush=True)

        blocker.call(f"/blocks/{sender_id}", 204, method="DELETE")
        connect()
        sent, _ = forced_order(gate, observer, [("ShareLock", lambda: send(accepted, 201)), ("ExclusiveLock", block)])
        seq = int(sent["data"]["seq"])
        if observer.query(f"""
            SELECT (SELECT count(*) FROM messages WHERE conversation_id='{chat_id}'
                    AND client_message_id='{accepted}' AND seq={seq}) || '|' ||
                   (SELECT count(*) FROM outbox_events WHERE kind='message.created'
                    AND payload->>'conversationId'='{chat_id}' AND payload->>'seq'='{seq}')
        """) != ["1|1"]:
            raise RuntimeError("Send-first race failed to commit exactly one message and outbox record")
        sender.call(path, 404)
        print("PASS send queued first: exactly one atomic message/outbox commit, then block hid the history",
              file=log, flush=True)
        verify_post_races(blocker, visitor, gate, observer, log)
        verify_group_and_session_races(blocker, visitor, visitor_profile, gate, observer, log)

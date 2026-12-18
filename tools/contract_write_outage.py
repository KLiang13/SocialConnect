"""Check the failure response of each valid write while PostgreSQL is stopped."""

from copy import copy
from uuid import uuid4

from contract_denials_e2e import business_operations
from dependency_fault_e2e import wait_health
from identity_http_e2e import Client
from profile_media_http_e2e import fixture_png, make_account, upload


ID = "00000000-0000-4000-8000-000000000001"
BODIES = {
    "Signup": {"email": "outage@example.invalid", "username": "outage", "displayName": "Outage fixture",
               "password": "disposable-profile-password"},
    "Login": {"email": "outage@example.invalid", "password": "disposable-profile-password"},
    "PasswordChange": {"oldPassword": "disposable-profile-password", "newPassword": "replacement-fixture-password"},
    "ProfilePatch": {"bio": "Outage fixture"},
    "PostCreate": {"audience": "public", "body": "Outage fixture"},
    "PostPatch": {"version": 1, "body": "Outage fixture"},
    "CommentCreate": {"body": "Outage fixture"},
    "CommentPatch": {"version": 1, "body": "Outage fixture"},
    "ReactionSet": {"kind": "like"},
    "StoryCreate": {"audience": "friends", "body": "Outage fixture"},
    "DirectCreate": {"peerId": ID},
    "GroupChatCreate": {"title": "Outage fixture", "memberIds": [ID, "00000000-0000-4000-8000-000000000002"]},
    "MessageCreate": {"clientMessageId": ID, "body": "Outage fixture"},
    "ReadCursor": {"seq": "1"},
    "ChatMember": {"userId": ID},
    "ChatRole": {"role": "member"},
    "GroupCreate": {"slug": "outage-fixture", "name": "Outage fixture", "visibility": "public"},
    "GroupPatch": {"name": "Outage fixture"},
    "GroupRole": {"role": "member"},
    "PageCreate": {"slug": "outage-fixture", "name": "Outage fixture"},
    "PagePatch": {"name": "Outage fixture"},
    "PageMember": {"userId": ID, "role": "editor"},
    "PageRole": {"role": "editor"},
    "ReportCreate": {"targetKind": "post", "targetId": ID, "reason": "spam"},
    "ReportResolve": {"action": "hide", "reason": "Outage fixture"},
    "Restore": {"reason": "Outage fixture"},
}


def verify_write_outage(origin, compose, outfile, log):
    active, anonymous = Client(origin), Client(origin)
    account = make_account(active)
    anonymous.call("/auth/csrf", 200)
    targets = [(method, template, op, path) for method, template, op, path in business_operations()
               if method != "GET"]
    failures = []
    compose("stop", "postgres")
    try:
        wait_health(origin, "/readyz", 503, "postgres")
        for method, template, op, path in targets:
            client = Client(origin, contract_log=outfile)
            source = anonymous if path in ("/auth/signup", "/auth/login") else active
            for cookie in source.jar:
                client.jar.set_cookie(copy(cookie))
            headers = {"Idempotency-Key": str(uuid4())} if op.get("x-ledger") else {}
            accepts = op.get("requestBody", {}).get("content", {})
            try:
                if "multipart/form-data" in accepts:
                    result = upload(client, fixture_png(), expected=503, purpose="post")
                    status = 503 if result["error"]["code"] == "DEPENDENCY_UNAVAILABLE" else 0
                else:
                    body = None
                    if "application/json" in accepts:
                        schema = accepts["application/json"]["schema"]["$ref"].rsplit("/", 1)[1]
                        body = BODIES[schema]
                        if schema == "Login":
                            body = {**body, "email": account["email"]}
                    status, result = client.exchange(path, method=method, body=body, extra_headers=headers)
                if status != 503 or set(result or {}) != {"error"} or result["error"]["code"] != "DEPENDENCY_UNAVAILABLE":
                    failures.append(f"{method} {template}: expected a dependency failure, received HTTP {status}")
            except (OSError, SystemExit) as error:
                failures.append(f"{method} {template}: {type(error).__name__}")
        for failure in failures:
            print(failure, file=log, flush=True)
        if failures:
            raise RuntimeError(f"{len(failures)} write endpoints failed database outage verification")
    finally:
        compose("start", "postgres")
        wait_health(origin, "/readyz", 200, "postgres")
    active.call("/me", 200)
    print(f"PASS {len(targets)} write endpoints returned 503 during PostgreSQL outage", file=log, flush=True)

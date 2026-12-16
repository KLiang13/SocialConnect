#!/usr/bin/env python3
"""Populate a fresh local Compose project with synthetic SocialConnect data."""
import argparse
import json
import re
import subprocess
from pathlib import Path
from urllib.request import Request
from uuid import UUID, uuid4, uuid5

from identity_http_e2e import Client
from profile_media_http_e2e import fetch, fixture_png, upload

ROOT = Path(__file__).resolve().parents[1]
NAMESPACE = UUID("86df2ebd-b5df-4d09-96e6-ef8ceac4c775")
PASSWORD = "SocialConnectDemo!2026"
PEOPLE = {
    "alice": "Lan Anh", "bob": "Minh Bảo", "carol": "Hà Chi",
    "david": "Đức Duy", "admin": "Quản trị viên demo",
}


def fixture_id(name):
    return str(uuid5(NAMESPACE, name))


def create(client, path, name, body):
    return client.call(path, 201, method="POST", body=body,
                       extra_headers={"Idempotency-Key": fixture_id(name)})["data"]


def upload_story_video(client):
    boundary = uuid4().hex
    token = next(cookie.value for cookie in client.jar if cookie.name == "sc_csrf")
    video = (ROOT / "tools" / "seed_demo.webm").read_bytes()
    fields = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nstory\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="demo.webm"\r\n'
        'Content-Type: video/webm\r\n\r\n'
    )
    body = fields.encode() + video + f"\r\n--{boundary}--\r\n".encode()
    request = Request(client.origin + "/api/v1/media", method="POST", data=body, headers={
        "Origin": client.origin, "X-CSRF-Token": token,
        "Content-Type": f"multipart/form-data; boundary={boundary}",
    })
    response, _ = fetch(client, request, 201)
    return json.loads(response)["data"]["id"]


def seed(origin, sql):
    clients = {name: Client(origin) for name in PEOPLE}
    manifest = {}
    users = {}
    for name, display_name in PEOPLE.items():
        client = clients[name]
        client.call("/auth/csrf", 200)
        users[name] = client.call("/auth/signup", 201, method="POST", body={
            "email": f"{name}@example.test", "username": name,
            "displayName": display_name, "password": PASSWORD,
        })["data"]["id"]
    a, b, c = (clients[name] for name in ("alice", "bob", "carol"))
    aid, bid, cid = (users[name] for name in ("alice", "bob", "carol"))
    for sender, receiver, sender_id, receiver_id in ((a, b, aid, bid), (b, c, bid, cid)):
        sender.call(f"/friends/requests/{receiver_id}", 201, method="POST")
        receiver.call(f"/friends/{sender_id}", 200, method="PUT")
    c.call(f"/follows/{aid}", 204, method="PUT")

    manifest["Gpriv"] = create(a, "/groups", "private-group", {
        "slug": "gpriv", "name": "Góc bạn thân", "visibility": "private",
    })["id"]
    manifest["Gpub"] = create(b, "/groups", "public-group", {
        "slug": "gpub", "name": "Câu lạc bộ cuối tuần", "visibility": "public",
    })["id"]
    private, public = manifest["Gpriv"], manifest["Gpub"]
    b.call(f"/groups/{private}/membership", 200, method="PUT")
    a.call(f"/groups/{private}/requests/{bid}", 200, method="PUT")
    c.call(f"/groups/{private}/membership", 200, method="PUT")
    a.call(f"/groups/{public}/membership", 200, method="PUT")
    page = manifest["P"] = create(a, "/pages", "page", {
        "slug": "trang-cong-dong", "name": "Bản tin cộng đồng",
    })["id"]
    a.call(
        f"/pages/{page}/members", 200, method="POST", body={"userId": bid, "role": "editor"},
        extra_headers={"Idempotency-Key": fixture_id("page-editor")},
    )
    c.call(f"/pages/{page}/follow", 204, method="PUT")

    photo = upload(a, fixture_png(), purpose="post")["data"]["id"]
    posts = [
        (a, "A-public", "Chào mọi người, cuối tuần này cùng đi dạo nhé!", "public", {"mediaIds": [photo]}),
        (a, "A-friends", "Hẹn nhóm bạn tối thứ Sáu.", "friends", {}),
        (a, "A-onlyme", "Ghi chú cho riêng mình.", "only_me", {}),
        (a, "Gpriv-post", "Chào các thành viên mới!", "group", {"groupId": private}),
        (b, "Gpub-post", "Lịch sinh hoạt cuối tuần đã có.", "group", {"groupId": public}),
        (b, "P-public", "Mời bạn ghé xem bản tin tháng này.", "public", {"pageId": page}),
    ]
    for client, name, body, audience, context in posts:
        manifest[name] = create(client, "/posts", name, {"body": body, "audience": audience, **context})["id"]
    post = f"/posts/{manifest['A-public']}"
    root = create(b, post + "/comments", "comment", {"body": "Mình tham gia nhé!"})["id"]
    create(a, post + "/comments", "reply", {"body": "Hẹn gặp bạn!", "parentCommentId": root})
    c.call(post + "/reaction", 200, method="PUT", body={"kind": "love"})
    c.call(post + "/save", 204, method="PUT")
    for audience in ("public", "friends"):
        source = manifest[f"A-{audience}"]
        create(b, "/posts", "share-" + audience, {"audience": audience, "originalPostId": source})
    manifest["active-story"] = create(a, "/stories", "active-story", {
        "audience": "public", "body": "Một buổi chiều ở công viên.",
        "mediaId": upload_story_video(a),
    })["id"]
    direct = a.call("/conversations/direct", 201, method="POST", body={"peerId": bid})["data"]["id"]
    group = create(b, "/conversations/group", "group-chat", {
        "title": "Hẹn cuối tuần", "memberIds": [aid, cid],
    })["id"]
    manifest.update({"direct-AB": direct, "group-ABC": group})
    for client, conversation, name, body in (
        (a, direct, "direct-message", "Bạn đến lúc mấy giờ?"),
        (c, group, "group-message", "Mình đến sau 15 phút nhé."),
    ):
        client.call(f"/conversations/{conversation}/messages", 201, method="POST",
                    body={"clientMessageId": fixture_id(name), "body": body})
    manifest["report"] = create(c, "/reports", "open-report", {
        "targetKind": "post", "targetId": manifest["A-public"], "reason": "other",
        "details": "Báo cáo mẫu để thử quy trình kiểm duyệt.",
    })["id"]
    for client in clients.values():
        client.call("/auth/logout", 204, method="POST")

    manifest["expired-story"] = fixture_id("expired-story")
    # IDs below come from UUID-validated API responses, never executable SQL input.
    sql(f"""
BEGIN;
SELECT pg_advisory_xact_lock(742601, 1);
UPDATE users SET role='admin' WHERE id='{UUID(users["admin"])}';
INSERT INTO stories (id, author_id, body, audience, created_at, expires_at)
VALUES ('{manifest["expired-story"]}', '{UUID(aid)}', 'Tin demo đã hết hạn.', 'public',
        now() - interval '48 hours', now() - interval '24 hours');
COMMIT;
""")
    print(json.dumps({"users": users, "objects": manifest}, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local", action="store_true", required=True)
    parser.add_argument("--project", help="Override Docker Compose's project selection.")
    args = parser.parse_args()
    if args.project and not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,62}", args.project):
        parser.error("Invalid Compose project name.")

    def docker(*command, input=None):
        return subprocess.run(["docker", *command], cwd=ROOT, input=input, capture_output=True,
                              text=True, encoding="utf-8", check=True, timeout=20).stdout.strip()

    compose = ("compose", "--project-name", args.project) if args.project else ("compose",)
    backend = docker(*compose, "ps", "-q", "backend")
    if not re.fullmatch(r"[a-f0-9]{12,64}", backend):
        raise SystemExit("Start the local development Compose project first.")
    address = docker(*compose, "port", "caddy", "3000")
    match = re.fullmatch(r"127\.0\.0\.1:(\d+)", address)
    if not match:
        raise SystemExit("Seed requires a development backend and loopback-only Caddy.")
    origin = f"http://localhost:{match[1]}"
    checks = ('{{range .Config.Env}}{{if or (eq . "APP_ENV=development") '
              f'(eq . "PUBLIC_ORIGIN={origin}")'
              '}}{{println .}}{{end}}{{end}}')
    settings = docker("inspect", "--format", checks, backend).splitlines()
    if set(settings) != {"APP_ENV=development", f"PUBLIC_ORIGIN={origin}"}:
        raise SystemExit("The development settings do not match the selected Compose project.")

    def sql(statement):
        return docker(*compose, "exec", "-T", "postgres", "psql", "-XqAt", "-U", "socialconnect",
                      "-d", "socialconnect", "-v", "ON_ERROR_STOP=1", input=statement)

    if sql(f"SELECT 1 FROM stories WHERE id='{fixture_id('expired-story')}';") == "1":
        print("Demo fixtures already installed. No data changed.")
        return
    if sql("SELECT count(*) FROM users;") != "0":
        raise SystemExit("Seed requires an empty user table. Use a fresh local Compose project.")
    seed(origin, sql)


if __name__ == "__main__":
    main()

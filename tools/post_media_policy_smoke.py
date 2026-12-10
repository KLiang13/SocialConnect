#!/usr/bin/env python3
"""Seed post rows inside a disposable test project and check media policy."""
import argparse
import re
import subprocess
from urllib.request import Request

from identity_http_e2e import Client
from profile_media_http_e2e import fetch, fixture_png, make_account, upload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--env-file", required=True)
    parser.add_argument("--project", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"scpost[0-9a-f]{10}", args.project) or not args.origin.startswith("http://localhost:"):
        raise SystemExit("A disposable scpost project and loopback origin are required.")
    base = ["docker", "compose", "--env-file", args.env_file, "-p", args.project,
            "exec", "-T", "postgres", "psql", "-X", "-U", "socialconnect", "-d", "socialconnect",
            "-v", "ON_ERROR_STOP=1", "-At"]
    owner, viewer = Client(args.origin), Client(args.origin)
    person, visitor = make_account(owner), make_account(viewer)
    asset = upload(owner, fixture_png(), purpose="post")["data"]
    params = ["-v", "owner=" + person["id"], "-v", "asset=" + asset["id"]]
    post_id = subprocess.run(base + params, input="""
WITH post AS (
    INSERT INTO posts(author_user_id,audience) VALUES (:'owner','only_me') RETURNING id
), attachment AS (
    INSERT INTO post_media(post_id,media_id,position) SELECT id,:'asset',0 FROM post
), mark AS (
    UPDATE media_assets SET attached_at=now() WHERE id=:'asset'
)
SELECT id FROM post;
""", text=True, capture_output=True, check=True).stdout.strip()
    url = args.origin + asset["url"]
    fetch(owner, Request(url), 200)
    fetch(viewer, Request(url), 404)
    subprocess.run(base + ["-v", "post=" + post_id], input=
                   "UPDATE posts SET audience='public' WHERE id=:'post';", text=True, check=True)
    fetch(viewer, Request(url), 200)
    owner.call("/blocks/" + visitor["id"], 204, method="PUT")
    fetch(viewer, Request(url), 404)
    owner.call("/blocks/" + visitor["id"], 204, method="DELETE")
    subprocess.run(base + ["-v", "post=" + post_id], input=
                   "UPDATE posts SET audience='friends' WHERE id=:'post';", text=True, check=True)
    fetch(viewer, Request(url), 404)
    owner.call("/friends/requests/" + visitor["id"], 201, method="POST")
    viewer.call("/friends/" + person["id"], 200, method="PUT")
    fetch(viewer, Request(url), 200)
    subprocess.run(base + ["-v", "post=" + post_id], input=
                   "UPDATE posts SET deleted_at=now() WHERE id=:'post';", text=True, check=True)
    fetch(viewer, Request(url), 404)
    fetch(owner, Request(url), 404)
    print("PASS: attached post media follows live audience, friendships, blocks and deletion.")


if __name__ == "__main__":
    main()

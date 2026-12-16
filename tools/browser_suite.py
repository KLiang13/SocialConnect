#!/usr/bin/env python3
"""Run browser or HTTP regressions using isolated Compose projects and synthetic accounts."""

import argparse
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen

from dependency_fault_e2e import verify_dependencies


ROOT = Path(__file__).resolve().parents[1]
CASES = {
    "identity-social": "identity_social_browser_e2e.cjs",
    "group-chat": "group_chat_browser_e2e.cjs",
    "stories": "stories_browser_e2e.cjs",
    "groups": "groups_browser_e2e.cjs",
    "pages": "pages_browser_e2e.cjs",
    "reports": "reports_browser_e2e.cjs",
}
HTTP_CASES = {
    "identity": "identity_http_e2e.py", "profile-media": "profile_media_http_e2e.py",
    "social-graph": "social_graph_http_e2e.py", "posts": "posts_http_e2e.py",
    "content": "content_http_e2e.py", "discovery": "discovery_http_e2e.py", "notices": "notices_http_e2e.py",
    "direct-chat": "direct_chat_http_e2e.py", "group-chat": "group_chat_http_e2e.py",
    "stories": "stories_http_e2e.py", "communities": "communities_http_e2e.py", "reports": "reports_http_e2e.py",
}
SUITES = {"browser": CASES, "http": HTTP_CASES, "fault": {"dependencies": None}}


def configuration():
    env = os.environ.copy()
    env.update({key: secrets.token_hex(24) for key in (
        "POSTGRES_PASSWORD", "MINIO_ACCESS_KEY", "MINIO_SECRET_KEY", "SESSION_HMAC_KEY",
    )})
    modules = str(ROOT / "frontend/node_modules")
    if env.get("NODE_PATH"):
        modules += os.pathsep + env["NODE_PATH"]
    env["NODE_PATH"] = modules
    return env


def run(command, *, env, log, stdin=None, check=True):
    log.write("$ " + " ".join(command) + "\n")
    log.flush()
    result = subprocess.run(
        command, cwd=ROOT, env=env, input=stdin, text=True,
        stdout=log, stderr=subprocess.STDOUT, timeout=20 * 60,
    )
    log.write(f"exit={result.returncode}\n")
    log.flush()
    if check:
        result.check_returncode()
    return result.returncode


def wait_ready(origin):
    deadline = time.monotonic() + 75
    while time.monotonic() < deadline:
        try:
            with urlopen(origin + "/readyz", timeout=3) as response:
                if response.status == 200:
                    return
        except (URLError, TimeoutError):
            pass
        time.sleep(2)
    raise TimeoutError("Disposable Compose stack did not become ready")


def scenario(name, project, build_project, output, suite):
    env = configuration()
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    env["SOCIALCONNECT_PORT"] = str(port)
    origin = f"http://localhost:{port}"
    compose = ["docker", "compose", "-p", project, "-f", "compose.yaml", "-f", "-"]
    override = (
        "services:\n"
        f"  backend:\n    image: {build_project}-backend:latest\n"
        f"  frontend:\n    image: {build_project}-frontend:latest\n"
    )
    if suite == "http":
        test = [sys.executable, str(ROOT / "tools" / HTTP_CASES[name]), "--origin", origin]
        if name in ("reports", "stories"):
            test.extend(["--project", project, "--env-file", ".env.example"])
        else:
            test.append("--disposable")
    elif suite == "browser":
        test = ["node", str(ROOT / "tools" / CASES[name]), origin]
        if name == "reports":
            test.append(project)
        test.append("--disposable")
    with (output / f"{name}.log").open("w", encoding="utf-8") as log:
        try:
            run(compose + ["up", "-d", "--no-build"], env=env, log=log, stdin=override)
            wait_ready(origin)
            if suite == "fault":
                def stack(*args):
                    run(compose + list(args), env=env, log=log, stdin=override)

                verify_dependencies(origin, stack, log)
            else:
                run(test, env=env, log=log)
        except (Exception, SystemExit):
            run(compose + ["logs", "--no-color", "--tail", "30"], env=env, log=log, stdin=override, check=False)
            raise
        finally:
            teardown = compose + ["down", "--volumes"]
            cleanup_status = run(teardown, env=env, log=log, stdin=override, check=False)
        if cleanup_status:
            raise subprocess.CalledProcessError(cleanup_status, teardown)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suite", choices=SUITES, default="browser")
    parser.add_argument("--only", action="append")
    args = parser.parse_args()
    cases = SUITES[args.suite]
    if any(name not in cases for name in args.only or ()):
        parser.error("--only must name one of: " + ", ".join(cases))
    nonce = secrets.token_hex(5)
    output = ROOT / "artifacts/verification" / f"{args.suite}-{nonce}"
    output.mkdir(parents=True)
    build_project = "scbuild" + nonce
    print(f"Evidence: {output.relative_to(ROOT)}", flush=True)
    with (output / "build.log").open("w", encoding="utf-8") as log:
        run(["docker", "compose", "-p", build_project, "build"], env=configuration(), log=log)
    failures = 0
    for name in args.only or cases:
        prefix = {"reports": "screport", "stories": "scstory"}.get(name, "sce2e")
        project = prefix + secrets.token_hex(5)
        try:
            scenario(name, project, build_project, output, args.suite)
            print(f"PASS {name}", flush=True)
        except (OSError, subprocess.SubprocessError, RuntimeError, SystemExit) as error:
            failures += 1
            print(f"FAIL {name}: {error}", flush=True)
    return int(failures != 0)


if __name__ == "__main__":
    raise SystemExit(main())

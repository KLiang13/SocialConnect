#!/usr/bin/env python3
"""Run browser or HTTP regressions using isolated Compose projects and synthetic accounts."""

import argparse
import csv
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from dependency_fault_e2e import verify_dependencies
from concurrency_e2e import verify_concurrency
from runtime_contract import contract, observe


ROOT = Path(__file__).resolve().parents[1]
CASES = {
    "offline-revocation": "offline_revocation_browser_e2e.cjs",
    "stale-access": "stale_access_browser_e2e.cjs",
    "account-switch": "account_switch_browser_e2e.cjs",
    "accessibility": "accessibility_browser_e2e.cjs",
    "populated": "populated_browser_e2e.cjs",
    "responsive": "responsive_browser_e2e.cjs",
    "identity-social": "identity_social_browser_e2e.cjs",
    "group-chat": "group_chat_browser_e2e.cjs",
    "stories": "stories_browser_e2e.cjs",
    "groups": "groups_browser_e2e.cjs",
    "pages": "pages_browser_e2e.cjs",
    "reports": "reports_browser_e2e.cjs",
    "theme": "theme_browser_e2e.cjs",
    "auth-forms": "auth_forms_browser_e2e.cjs",
    "settings": "settings_browser_e2e.cjs",
    "demo-seed": None,
    "shell": "shell_browser_e2e.cjs",
}
HTTP_CASES = {
    "identity": "identity_http_e2e.py", "profile-media": "profile_media_http_e2e.py",
    "social-graph": "social_graph_http_e2e.py", "posts": "posts_http_e2e.py",
    "content": "content_http_e2e.py", "discovery": "discovery_http_e2e.py", "notices": "notices_http_e2e.py",
    "direct-chat": "direct_chat_http_e2e.py", "group-chat": "group_chat_http_e2e.py",
    "stories": "stories_http_e2e.py", "communities": "communities_http_e2e.py", "reports": "reports_http_e2e.py",
}
SUITES = {
    "browser": CASES,
    "http": HTTP_CASES,
    "contract": {**HTTP_CASES, "denials": "contract_denials_e2e.py", "read-outage": None, "write-outage": None},
    "fault": {"dependencies": None, "concurrency": None, "policy-race": None, "admin-policy-race": None,
              "ledger-rollback": None, "group-capacity": None, "outbox-retry": None, "outbox-replay": None,
              "media-gc": None},
    "benchmark": {"http-latency": None, "ws-latency": None},
}


def configuration():
    env = os.environ.copy()
    env.pop("SOCIALCONNECT_CONTRACT_LOG", None)
    env.update({key: secrets.token_hex(24) for key in (
        "POSTGRES_PASSWORD", "MINIO_ACCESS_KEY", "MINIO_SECRET_KEY", "SESSION_HMAC_KEY",
    )})
    modules = str(ROOT / "frontend/node_modules")
    if env.get("NODE_PATH"):
        modules += os.pathsep + env["NODE_PATH"]
    env["NODE_PATH"] = modules
    return env


def run(command, *, env, log, stdin=None, check=True, capture=False):
    log.write("$ " + " ".join(command) + "\n")
    log.flush()
    result = subprocess.run(
        command, cwd=ROOT, env=env, input=stdin, text=True,
        stdout=subprocess.PIPE if capture else log, stderr=subprocess.STDOUT, timeout=20 * 60,
    )
    log.write(f"exit={result.returncode}\n")
    log.flush()
    if check:
        result.check_returncode()
    return result.stdout if capture else result.returncode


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
    compose_base = ["docker", "compose", "-p", project, "-f", "compose.yaml"]
    compose = compose_base + ["-f", "-"]
    override = (
        "services:\n"
        f"  backend:\n    image: {build_project}-backend:latest\n"
        f"  frontend:\n    image: {build_project}-frontend:latest\n"
    )
    if suite in ("http", "contract") and SUITES[suite][name]:
        test = [sys.executable, str(ROOT / "tools" / SUITES[suite][name]), "--origin", origin]
        if name in ("reports", "stories"):
            test.extend(["--project", project, "--env-file", ".env.example"])
        else:
            test.append("--disposable")
        if suite == "contract":
            env["SOCIALCONNECT_CONTRACT_LOG"] = str(output / f"{name}.jsonl")
    elif suite == "browser" and CASES[name]:
        test = ["node", str(ROOT / "tools" / CASES[name]), origin]
        if name == "reports":
            test.append(project)
        elif name in ("theme", "responsive", "populated"):
            test.append(str(output / f"{name}-screenshots"))
        test.append("--disposable")
    elif name == "ws-latency":
        test = ["node", str(ROOT / "tools/ws_benchmark.cjs"), origin, "--disposable"]
    elif name == "outbox-replay":
        test = ["node", str(ROOT / "tools/outbox_replay_browser_e2e.cjs"), origin, project, "--disposable"]
    with (output / f"{name}.log").open("w", encoding="utf-8") as log:
        try:
            run(compose + ["up", "-d", "--no-build"], env=env, log=log, stdin=override)
            wait_ready(origin)
            if suite == "contract":
                samples = output / f"{name}.jsonl"
                for path in ("/healthz", "/readyz"):
                    request = Request(origin + path)
                    with urlopen(request, timeout=5) as response:
                        observe(request, response, response.read(), samples)
            def stack(*args, capture=False):
                return run(compose + list(args), env=env, log=log, stdin=override, capture=capture)

            if name == "demo-seed":
                seed = [sys.executable, "tools/seed_demo.py", "--local", "--project", project]

                def counts():
                    # Count actual rows, not the planner's table statistics.
                    return stack("exec", "-T", "postgres", "psql", "-XqAt", "-U", "socialconnect",
                                 "-d", "socialconnect", "-v", "ON_ERROR_STOP=1", "-c", """
                        SELECT relname, (xpath('/row/n/text()', query_to_xml(
                            format('SELECT count(*) AS n FROM public.%I', relname),
                            false, true, '')))[1]::text
                        FROM pg_stat_user_tables WHERE schemaname='public' ORDER BY relname
                    """, capture=True).strip()

                run(seed, env=env, log=log)
                before = counts()
                run(seed, env=env, log=log)
                after = counts()
                if "users|5" not in before.splitlines() or before != after:
                    raise RuntimeError("Demo user count or second seed row count mismatch")
                print(before, "PASS identical table counts on seed rerun", sep="\n", file=log)
                run([sys.executable, "tools/demo_smoke.py", "--origin", origin, "--disposable"],
                    env=env, log=log)
            elif name == "dependencies":
                verify_dependencies(origin, stack, log)
            elif name == "concurrency":
                verify_concurrency(origin, log, stack)
            elif name == "ledger-rollback":
                from ledger_rollback_e2e import verify_ledger_rollback

                verify_ledger_rollback(origin, stack, log)
            elif name == "group-capacity":
                from group_capacity_e2e import verify_group_capacity

                verify_group_capacity(origin, stack, log)
            elif name == "read-outage":
                from contract_read_outage import verify_read_outage

                verify_read_outage(origin, stack, samples, log)
            elif name == "write-outage":
                from contract_write_outage import verify_write_outage

                verify_write_outage(origin, stack, samples, log)
            elif name == "outbox-retry":
                from outbox_recovery_e2e import verify_outbox_recovery

                def retry(event_id):
                    run([sys.executable, str(ROOT / "tools/retry_outbox.py"),
                         "--project", project, "--event-id", event_id], env=env, log=log)

                verify_outbox_recovery(origin, stack, retry, log)
            elif name == "media-gc":
                from media_gc_e2e import verify_media_gc

                verify_media_gc(run, project, env, log)
            elif name in ("policy-race", "admin-policy-race"):
                if name == "admin-policy-race":
                    from admin_policy_race_e2e import verify_admin_policy_race as verify
                else:
                    from policy_race_e2e import verify_policy_race as verify

                with TemporaryDirectory(dir=output) as temporary:
                    config = Path(temporary) / "compose.yaml"
                    config.write_text(override, encoding="utf-8")

                    def open_db():
                        command = compose_base + ["-f", str(config), "exec", "-T", "postgres", "psql",
                                                  "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "socialconnect",
                                                  "-d", "socialconnect"]
                        return subprocess.Popen(command, cwd=ROOT, env=env, stdin=subprocess.PIPE,
                                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                                text=True, encoding="utf-8")

                    verify(origin, open_db, log)
            elif name == "http-latency":
                from benchmark_e2e import verify_benchmark

                verify_benchmark(origin, stack, log)
            else:
                if suite == "browser" and name in ("populated", "accessibility"):
                    run([sys.executable, "tools/seed_demo.py", "--local", "--project", project], env=env, log=log)
                run(test, env=env, log=log)
        except (Exception, SystemExit):
            run(compose + ["logs", "--no-color", "--tail", "30"], env=env, log=log, stdin=override, check=False)
            raise
        finally:
            teardown = compose + ["down", "--volumes"]
            cleanup_status = run(teardown, env=env, log=log, stdin=override, check=False)
        if cleanup_status:
            raise subprocess.CalledProcessError(cleanup_status, teardown)


def summarize_contract(output, selected, strict_statuses=False):
    api, _, _ = contract()
    expected = {(method.upper(), path) for path, operations in api["paths"].items() for method in operations}
    seen = set()
    successful = set()
    status_classes = set()
    evidence_by_operation = {}
    violations = set()
    for evidence in output.glob("*.jsonl"):
        for line in evidence.read_text(encoding="utf-8").splitlines():
            sample = json.loads(line)
            operation = (sample["method"], sample["path"])
            seen.add(operation)
            evidence_by_operation.setdefault(operation, set()).add(evidence.name)
            if 200 <= sample["status"] < 300 and not sample["issues"]:
                successful.add(operation)
            if not sample["issues"]:
                status_classes.add((*operation, sample["status"] // 100))
            for issue in sample["issues"]:
                violations.add((evidence.stem, *operation, sample["status"], issue))
    for suite, method, path, status, issue in sorted(violations):
        print(f"FAIL OpenAPI {suite}: {method} {path} HTTP {status}: {issue}")
    missing = expected - seen
    print(f"OpenAPI: {len(expected & seen)}/{len(expected)} operations observed, "
          f"{len(expected & successful)} with conforming success, {len(violations)} distinct violations")
    if not selected:
        for method, path in sorted(missing):
            print(f"UNTESTED OpenAPI {method} {path}")
        for method, path in sorted((expected & seen) - successful):
            print(f"UNVERIFIED OpenAPI success {method} {path}")
    missing_classes = set()
    if strict_statuses:
        expected_classes = {
            (method.upper(), path, int(status) // 100)
            for path, operations in api["paths"].items()
            for method, operation in operations.items()
            for status in operation["responses"] if status.isdecimal()
        }
        missing_classes = expected_classes - status_classes
        print(f"OpenAPI status classes: {len(expected_classes & status_classes)}/{len(expected_classes)} conforming")
        for method, path, status_class in sorted(missing_classes):
            print(f"UNTESTED OpenAPI status class {method} {path} {status_class}xx")
        with (output / "route-coverage.tsv").open("w", newline="", encoding="utf-8") as evidence:
            writer = csv.writer(evidence, delimiter="\t")
            writer.writerow(("method", "path", "conforming_success", "missing_status_classes", "samples"))
            for method, path in sorted(expected):
                operation = (method, path)
                missing = sorted(str(code) + "xx" for verb, route, code in missing_classes
                                 if (verb, route) == operation)
                writer.writerow((method, path, "yes" if operation in successful else "no", ",".join(missing),
                                 ",".join(sorted(evidence_by_operation.get(operation, set())))))
    return bool(violations or not seen or missing_classes or ((expected - successful) and not selected))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suite", choices=SUITES, default="browser")
    parser.add_argument("--only", action="append")
    parser.add_argument("--strict-statuses", action="store_true")
    args = parser.parse_args()
    cases = SUITES[args.suite]
    if args.strict_statuses and (args.suite != "contract" or args.only):
        parser.error("--strict-statuses requires the full contract suite")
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
    contract_failed = args.suite == "contract" and summarize_contract(output, args.only, args.strict_statuses)
    return int(failures != 0 or contract_failed)


if __name__ == "__main__":
    raise SystemExit(main())

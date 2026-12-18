"""Run release commands from a committed source snapshot and new Compose volumes."""

import argparse
import io
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from dependency_fault_e2e import wait_health

ROOT = Path(__file__).resolve().parents[1]


def run(command, workspace, env, log_name):
    with log_name.open("w", encoding="utf-8") as log:
        print("$ " + " ".join(command), file=log, flush=True)
        try:
            status = subprocess.run(command, cwd=workspace, env=env, stdout=log,
                                    stderr=subprocess.STDOUT, timeout=30 * 60).returncode
        except (OSError, subprocess.TimeoutExpired) as error:
            print(f"{type(error).__name__}: {error}", file=log)
            status = 1
        print(f"exit={status}", file=log)
    print(f"{'PASS' if status == 0 else 'FAIL'} {log_name.stem}", flush=True)
    return status == 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD", help="Git commit or ref to export")
    args = parser.parse_args()
    if not shutil.which("make"):
        raise SystemExit("BLOCKED clean-room: GNU Make is required")
    commit = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", f"{args.ref}^{{commit}}"],
        cwd=ROOT, text=True
    ).strip()
    archive = subprocess.check_output(["git", "archive", "--format=zip", commit], cwd=ROOT)
    nonce = secrets.token_hex(6)
    evidence = ROOT / "artifacts/verification" / f"clean-room-{nonce}"
    evidence.mkdir(parents=True)
    (evidence / "commit.txt").write_text(commit + "\n", encoding="ascii")
    print(f"Evidence: {evidence.relative_to(ROOT)}", flush=True)

    env = os.environ.copy()
    for name in ("COMPOSE_FILE", "COMPOSE_ENV_FILES", "COMPOSE_PROFILES", "POSTGRES_PASSWORD",
                 "MINIO_ACCESS_KEY", "MINIO_SECRET_KEY", "SESSION_HMAC_KEY"):
        env.pop(name, None)
    env["COMPOSE_PROJECT_NAME"] = "scclean" + nonce
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        env["SOCIALCONNECT_PORT"] = str(reservation.getsockname()[1])
    env["PYTHON"] = '"' + Path(sys.executable).as_posix() + '"'

    with TemporaryDirectory(dir=evidence) as temporary:
        workspace = Path(temporary)
        with ZipFile(io.BytesIO(archive)) as snapshot:
            snapshot.extractall(workspace)
        make = ["make"]
        setup = run(make + ["setup"], workspace, env, evidence / "setup.log")
        if not setup:
            return 1
        results = []
        try:
            results.append(run(make + ["up"], workspace, env, evidence / "up.log"))
            if results[-1]:
                origin = f"http://127.0.0.1:{env['SOCIALCONNECT_PORT']}"
                try:
                    wait_health(origin, "/readyz", 200)
                    seeded = run(make + ["seed"], workspace, env, evidence / "seed.log")
                    results.append(seeded)
                    if seeded:
                        results.append(run(make + ["seed"], workspace, env, evidence / "seed-rerun.log"))
                        results.append(run([sys.executable, "tools/demo_smoke.py", "--disposable",
                                            "--origin", f"http://localhost:{env['SOCIALCONNECT_PORT']}"],
                                           workspace, env, evidence / "demo-smoke.log"))
                except TimeoutError as error:
                    (evidence / "readiness.log").write_text(str(error) + "\n", encoding="utf-8")
                    print("FAIL readiness", flush=True)
                    results.append(False)
            for target in ("verify", "e2e", "benchmark"):
                results.append(run(make + [target], workspace, env, evidence / f"{target}.log"))
        finally:
            results.append(run(["docker", "compose", "down", "--volumes"], workspace, env,
                               evidence / "teardown.log"))
            source = workspace / "artifacts/verification"
            if source.is_dir():
                shutil.copytree(source, evidence / "suite-evidence")
        return int(not all(results))


if __name__ == "__main__":
    raise SystemExit(main())

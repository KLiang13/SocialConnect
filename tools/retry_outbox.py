"""Retry a single dead-letter outbox event in an explicitly selected Compose project."""

import argparse
from pathlib import Path
import re
import subprocess
from uuid import UUID


ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--event-id", required=True, type=UUID)
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,62}", args.project):
        parser.error("Invalid Compose project name")
    result = subprocess.run(
        ["docker", "compose", "-p", args.project, "exec", "-T", "postgres", "psql", "-XqAt",
         "-U", "socialconnect", "-d", "socialconnect", "-v", "ON_ERROR_STOP=1",
         "-v", "event_id=" + str(args.event_id)],
        input="""
            UPDATE outbox_events
            SET attempts=0, available_at=now(), last_error=NULL
            WHERE id=:'event_id' AND delivered_at IS NULL AND attempts>=10
            RETURNING id;
        """,
        cwd=ROOT, capture_output=True, text=True, timeout=20,
    )
    if result.returncode:
        raise SystemExit(f"Outbox retry command failed with exit {result.returncode}")
    if result.stdout.strip() != str(args.event_id):
        raise SystemExit("The event is not an undelivered dead-letter event")
    print(f"Queued outbox event {args.event_id} for retry.")


if __name__ == "__main__":
    main()

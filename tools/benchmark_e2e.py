"""Measure list latency through the real HTTP routes on a disposable stack."""

from concurrent.futures import ThreadPoolExecutor
from copy import copy
from datetime import datetime, timezone
from math import ceil
import os
from pathlib import Path
import platform
from threading import Barrier
from time import perf_counter
from urllib.parse import urlsplit

from dependency_fault_e2e import wait_health
from identity_http_e2e import Client


CONVERSATION = "77b40000-0000-4000-8000-000000000001"
CLIENTS = 10
SAMPLES_PER_CLIENT = 10
LIMIT_MS = 500


def percentile95(samples):
    return sorted(samples)[ceil(0.95 * len(samples)) - 1]


def measure(name, path, count, clients, log):
    barrier = Barrier(CLIENTS, timeout=40)

    def run(client):
        samples, errors = [], []
        for index in range(SAMPLES_PER_CLIENT + 1):
            barrier.wait()
            start = perf_counter()
            try:
                response = client.call(path, 200)
                elapsed = (perf_counter() - start) * 1000
                if len(response["data"]) != count:
                    raise ValueError(f"expected {count} rows")
                if index:
                    samples.append(elapsed)
            except (Exception, SystemExit) as error:
                stage = "warmup" if not index else f"sample {index}"
                errors.append(f"{stage}: {error}")
        return samples, errors

    with ThreadPoolExecutor(max_workers=CLIENTS) as pool:
        results = list(pool.map(run, clients))
    samples = [sample for observed, _ in results for sample in observed]
    errors = [error for _, observed in results for error in observed]
    for error in errors:
        print(f"{name}: {error}", file=log, flush=True)
    p95 = percentile95(samples) if samples else float("inf")
    passed = not errors and len(samples) == CLIENTS * SAMPLES_PER_CLIENT and p95 <= LIMIT_MS
    print(f"{'PASS' if passed else 'FAIL'} {name}: n={len(samples)} errors={len(errors)} "
          f"p95={p95:.2f} ms ceiling={LIMIT_MS} ms", file=log, flush=True)
    return passed


def explain(origin, compose, client, checks, log):
    started = datetime.now(timezone.utc).isoformat()
    settings = {
        "session_preload_libraries": "'auto_explain'",
        "auto_explain.log_min_duration": "0",
        "auto_explain.log_analyze": "on",
        "auto_explain.log_buffers": "on",
        "auto_explain.log_parameter_max_length": "0",
    }

    def sql(statement):
        compose("exec", "-T", "postgres", "psql", "-X", "-v", "ON_ERROR_STOP=1",
                "-U", "socialconnect", "-d", "socialconnect", "-c", statement)

    try:
        sql("; ".join(f"ALTER DATABASE socialconnect SET {name} = {value}"
                      for name, value in settings.items()))
        compose("restart", "backend")
        wait_health(origin, "/readyz", 200)
        for name, path, count in checks:
            if len(client.call(path, 200)["data"]) != count:
                raise RuntimeError(f"Unexpected result during EXPLAIN tracing: {name}")
        plans = compose("logs", "--no-color", "--since", started, "postgres", capture=True)
        print(plans, file=log, flush=True)
        statements = [line.split("Query Text:", 1)[1].strip() for line in plans.splitlines()
                      if "Query Text:" in line]
        markers = {
            "latest feed": "SELECT p.id,p.created_at FROM posts",
            "ranked feed": "WITH eligible AS",
            "post search": "SELECT id FROM (SELECT p.id id,round",
            "chat history": "SELECT m.seq FROM",
        }
        missing = [name for name, marker in markers.items()
                   if not any(marker in statement for statement in statements)]
        if missing or "actual time=" not in plans:
            raise RuntimeError("Missing PostgreSQL EXPLAIN ANALYZE output: " + ", ".join(missing))
        print("PASS PostgreSQL EXPLAIN ANALYZE for live feed, search and chat queries",
              file=log, flush=True)
    finally:
        sql("; ".join(f"ALTER DATABASE socialconnect RESET {name}" for name in settings))
        compose("restart", "backend")
        wait_health(origin, "/readyz", 200)

def verify_benchmark(origin, compose, log):
    parsed = urlsplit(origin)
    if parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1"} or not parsed.port:
        raise ValueError("Benchmark requires a disposable loopback Compose origin")
    print(f"Host {platform.platform()}, logical CPUs={os.cpu_count()}; "
          "HTTP includes IPv4 loopback, response transfer and JSON parsing. "
          "Nearest-rank p95, one warmup per client per endpoint, 10 concurrent clients.",
          file=log, flush=True)
    clients = []
    for index in range(5):
        active = Client(origin, transport_origin=f"http://127.0.0.1:{parsed.port}")
        username = f"sc_bench_live_{index}"
        active.call("/auth/csrf", 200)
        active.call("/auth/signup", 201, method="POST", body={
            "email": f"{username}@example.invalid",
            "password": "local benchmark passphrase",
            "username": username,
            "displayName": f"Benchmark client {index}",
        })
        concurrent = Client(origin, transport_origin=active.transport_origin)
        for cookie in active.jar:
            concurrent.jar.set_cookie(copy(cookie))
        clients.extend((active, concurrent))
    fixture = Path(__file__).with_name("benchmark_fixture.sql").read_text(encoding="utf-8")
    compose("exec", "-T", "postgres", "psql", "-X", "-v", "ON_ERROR_STOP=1",
            "-U", "socialconnect", "-d", "socialconnect", "-c", fixture)
    checks = [
        ("latest feed", "/feed?mode=latest&limit=20", 20),
        ("ranked feed", "/feed?mode=ranked&limit=20", 20),
        ("post search", "/search?type=post&q=benchmark&limit=20", 20),
        ("chat history", f"/conversations/{CONVERSATION}/messages?limit=30", 30),
    ]
    results = [measure(name, path, count, clients, log) for name, path, count in checks]
    explain(origin, compose, clients[0], checks, log)
    if not all(results):
        raise RuntimeError("HTTP list benchmark did not meet every threshold")

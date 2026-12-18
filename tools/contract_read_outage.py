"""Verify authenticated reads fail safely when PostgreSQL is unavailable."""

from concurrent.futures import ThreadPoolExecutor
from copy import copy
from threading import Lock
from urllib.request import Request, urlopen
from urllib.error import HTTPError

from contract_denials_e2e import business_operations
from dependency_fault_e2e import wait_health
from identity_http_e2e import Client
from profile_media_http_e2e import make_account
from runtime_contract import observe


def verify_read_outage(origin, compose, outfile, log):
    authenticated = Client(origin)
    make_account(authenticated)
    targets = [(template, path) for method, template, op, path in business_operations()
               if method == "GET" and (op.get("security") or path == "/auth/csrf")]
    log_lock = Lock()
    compose("stop", "postgres")
    try:
        wait_health(origin, "/readyz", 503, "postgres")
        request = Request(origin + "/readyz")
        try:
            urlopen(request, timeout=5).close()
            raise RuntimeError("Readiness did not return 503")
        except HTTPError as error:
            with error:
                observe(request, error, error.read(), outfile)

        def verify(target):
            template, path = target
            visitor = Client(origin)
            for cookie in authenticated.jar:
                visitor.jar.set_cookie(copy(cookie))
            request = Request(visitor.transport_origin + "/api/v1" + path)
            try:
                response = visitor.open(request)
            except HTTPError as error:
                response = error
            except OSError as error:
                return f"{template}: {type(error).__name__}"
            with response:
                payload = response.read()
                with log_lock:
                    observe(request, response, payload, outfile)
                if response.status != 503:
                    return f"{template}: expected 503, received {response.status}"
            return None

        with ThreadPoolExecutor(max_workers=3) as pool:
            failures = [error for error in pool.map(verify, targets) if error]
        for line in failures:
            print(line, file=log, flush=True)
        if failures:
            raise RuntimeError(f"{len(failures)} authenticated reads failed database outage verification")
    finally:
        compose("start", "postgres")
        wait_health(origin, "/readyz", 200, "postgres")
    authenticated.call("/me", 200)
    print(f"PASS {len(targets)} authenticated read endpoints returned 503 during outage", file=log, flush=True)

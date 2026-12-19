# SocialConnect

SocialConnect is a social networking web application with user profiles, friendships, a feed, messaging, stories, groups, Pages, and content reporting. The application runs locally with Docker Compose. See [delivery progress](docs/PROGRESS.md) for verified workflows and open release gates.

## Run locally

Install Git, Docker with Compose v2, and Python 3.11 or later. Start Docker, then run these commands from the repository root:

```sh
python tools/setup_env.py
docker compose up -d --build
docker compose ps
```

Open [SocialConnect](http://localhost:3100) and register a local account. The setup script creates a local `.env` and preserves an existing one. Compose starts the database and object storage, applies versioned migrations, and exposes the application on loopback. [Readiness](http://localhost:3100/readyz) returns HTTP 200 when the application is ready. Set `SOCIALCONNECT_PORT` before starting Compose if port 3100 is occupied.

Run `docker compose logs --tail 100` to inspect startup failures. Use `docker compose down` to stop the application and retain its data.

To try the demo data, run `make seed` immediately after starting a fresh local Compose project, before registering an account. On a successful rerun the seed preserves the existing demo data. For a named Compose project, run `python tools/seed_demo.py --local --project <name>`.

| Account | Role in the demo |
| --- | --- |
| `alice@example.test` | Group and Page owner |
| `bob@example.test` | Alice's friend and Page editor |
| `carol@example.test` | Follower with a pending private group request |
| `david@example.test` | User outside Alice's network |
| `admin@example.test` | Moderator |

The local demo password is `SocialConnectDemo!2026`. Use it only with the synthetic demo accounts.

For a dead-letter outbox event, `python tools/retry_outbox.py --project <name> --event-id <uuid>` queues the specified undelivered event for another attempt after its failure cause has been corrected.

## Architecture

| Component | Responsibility |
| --- | --- |
| [Next.js and TypeScript](frontend/) | Browser UI |
| [Go](backend/) | HTTP API, authorization, WebSockets, and background processing |
| PostgreSQL | Application data and versioned schema |
| Redis | Rate limits and realtime coordination |
| MinIO | Private media storage |
| Caddy | Local HTTP entry point and reverse proxy |

See the [architecture](docs/04-ARCHITECTURE.md), [API](docs/05-API.md), [business rules](docs/02-BUSINESS-RULES.md), and [versioned contracts](contracts/).

## Verify changes

Source checks use GNU Make, Go, Node.js 22, and Python with `jsonschema` 4.x. Install the browser test dependencies from the repository root:

```sh
npm --prefix frontend ci
cd frontend
npx playwright install chromium
cd ..
```

| Command | Coverage |
| --- | --- |
| `make spec` | Specification, API contracts, generated file drift, and context checks |
| `make test` | Go unit tests |
| `make lint` | Go vet and frontend type checking |
| `make integration` | PostgreSQL smoke and isolated HTTP regressions |
| `make contract-observed` | OpenAPI checks and coverage for exchanges exercised by the HTTP regressions |
| `make contract` | OpenAPI conformance and declared response status-class coverage |
| `make e2e` | Playwright regressions against disposable Compose stacks |
| `make benchmark` | HTTP list and WebSocket delivery latency on disposable stacks |
| `make fault-dependencies` | Dependency outage and recovery, migration replay, backend restart, and PostgreSQL restore |
| `make fault-concurrency` | Concurrent post replay and duplicate report handling |
| `make fault-policy-race` | Block and message ordering with PostgreSQL synchronization |

Before `make e2e` or `python tools/browser_suite.py --only accessibility`, install the browser audit tool with `npm install --prefix artifacts/verification/a11y-tools --ignore-scripts --save-exact axe-core@4.10.3`. Repeat this after clearing verification artifacts.

Run a focused browser test with `python tools/browser_suite.py --only pages`, or a focused HTTP test with `python tools/browser_suite.py --suite http --only communities`. The runner logs results under `artifacts/verification/`.

The [acceptance specification](docs/08-ACCEPTANCE.md) defines the release criteria. `make verify` runs the configured checks and reports unresolved coverage. Run `python tools/clean_room.py --ref HEAD` to verify a committed snapshot in a fresh Compose project. Use `python tools/check_release.py` to check release evidence.

## Continue development

Read [AGENTS.md](AGENTS.md), [delivery progress](docs/PROGRESS.md), and the [implementation sequence](docs/09-IMPLEMENTATION.md). Use `python tools/context.py --list` to find the next slice, then `python tools/context.py --slice <ID> --view summary` for its scope. See the [toolchain](tools/TOOLCHAIN.md) for local setup and [MASTER_PROMPT.md](MASTER_PROMPT.md) for the coding workflow.

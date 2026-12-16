# SocialConnect

SocialConnect is a social networking web application with user profiles, friendships, a feed, messaging, stories, groups, Pages, and content reporting. The application runs locally with Docker Compose. See [delivery progress](docs/PROGRESS.md) for verified workflows and open release gates.

## Run locally

Install Git, Docker with Compose v2, and Python 3.11 or later. Start Docker, then run these commands from the repository root:

```sh
python tools/setup_env.py
docker compose up -d --build
docker compose ps
```

Open [SocialConnect](http://localhost:3000) and register a local account. The setup script creates a local `.env` and preserves an existing one. Compose starts the database and object storage, applies versioned migrations, and exposes the application on loopback. [Readiness](http://localhost:3000/readyz) returns HTTP 200 when the application is ready. Set `SOCIALCONNECT_PORT` before starting Compose if port 3000 is occupied.

Run `docker compose logs --tail 100` to inspect startup failures. Use `docker compose down` to stop the application and retain its data.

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
| `make e2e` | Playwright regressions against disposable Compose stacks |
| `make fault-dependencies` | Dependency outage and recovery, migration replay, backend restart, and PostgreSQL restore |

Run a focused browser test with `python tools/browser_suite.py --only pages`, or a focused HTTP test with `python tools/browser_suite.py --suite http --only communities`. The runner logs results under `artifacts/verification/`.

The [acceptance specification](docs/08-ACCEPTANCE.md) defines the release criteria. `make verify` runs the configured checks and fails until the full contract and fault targets are implemented. Benchmark and seed targets are also pending. Use `python tools/check_release.py` to check release evidence.

## Continue development

Read [AGENTS.md](AGENTS.md), [delivery progress](docs/PROGRESS.md), and the [implementation sequence](docs/09-IMPLEMENTATION.md). Use `python tools/context.py --list` to find the next slice, then `python tools/context.py --slice <ID> --view summary` for its scope. See the [toolchain](tools/TOOLCHAIN.md) for local setup and [MASTER_PROMPT.md](MASTER_PROMPT.md) for the coding workflow.

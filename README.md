# SocialConnect v3 — Token-optimized delivery kit

Facebook-inspired social web application specification + starter (Next.js/TypeScript + Go + PostgreSQL/Redis/private MinIO + Caddy). **Not a completed app.** All 14 features, 105 business routes, 28 domain tables, 44 UI groups, 28 risk scenarios and AC01–AC34 retained. This revision changes delivery, not the scope or the business rules.

## Start with Codex
1. Extract the ZIP into a **new** folder, open its `SocialConnect` root in Codex. For an existing implementation, merge consciously using Git; never blindly replace source or data.
2. Check Python 3.11+, Go, Node/npm, Docker Compose, Git, and GNU Make (Windows: WSL2 or equivalent). Run `python tools/preflight.py`, `make spec`. See `docs/13-DELIVERY-V3.md`. Optional MCP requires user-approved setup, not a build dependency.
3. Copy the one-shot block in `MASTER_PROMPT.md` into Codex. Start with a budget-conscious model, not necessarily the most expensive; leave the agent free to use targeted tests and checkpoints. Model availability/limits vary by account. No guarantee one session fits full scope.
4. `python tools/context.py --list` lists slices; `python tools/context.py --slice P1 --view summary` is the quick orientation. Use focused views or `--route GET /auth/csrf`. Read source only as needed; do not load every view at once.
5. If interrupted, use the resume block. `docs/PROGRESS.md` is the checkpoint; P0 remains incomplete until real infrastructure/Next build are tested.

## Starter commands (not full release yet)
- `make spec`: static spec/contract checks, context unit tests, migration/tokens drift and API route inventory checks. Install `jsonschema` 4.x in a trusted Python environment first if missing.
- `make test`: Go starter tests only; must expand as slices are implemented.
- `make setup`: generate `.env` locally (preserves existing file) and install via `npm ci` only when a lockfile exists. In P0 verify candidate dependency/image versions against registry/advisories, choose compatible exact versions, then generate and review `frontend/package-lock.json` (e.g. `cd frontend && npm install --package-lock-only`), before running setup.
- `make up`: Compose build/start after setup. Binds only to loopback, on port 3000 by default. If that port is occupied, set `SOCIALCONNECT_PORT` before starting Compose and browse to `http://localhost` on the chosen port. `make migrate` runs the versioned baseline; `make down` preserves volumes.
- `make integration/contract/fault/e2e/benchmark/seed/verify` are explicit fail-closed placeholders until implemented by Codex. A failure is not a passed feature. Read `docs/08-ACCEPTANCE.md` for command obligations.

## Source map
`docs/01-PRODUCT.md` scope; `02-BUSINESS-RULES.md` permissions and invariants; `03-DOMAIN-DATABASE.md` data grain; `04-ARCHITECTURE.md` stack; `05-API.md` semantics; `06-UI-UX.md` screens; `07-SECURITY-OPS.md` security; `08-ACCEPTANCE.md` required tests; `09-IMPLEMENTATION.md` phase DAG; `10-DECISIONS.md` ADR; `11-RELIABILITY.md` protocol; `12-AUDIT-V2.md` historical audit (not default context); `13-DELIVERY-V3.md` delivery instructions. SQL, OpenAPI and WS in `contracts/`; visual references in `design/` (feed and added profile/chat/community/settings/admin wireframes); tools and project skills are included. Precedence and context usage in 13. `tools/v3-validation.txt` lists actual packaging checks.

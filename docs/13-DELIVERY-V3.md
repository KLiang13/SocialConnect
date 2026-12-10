# 13 — Delivery v3: context engineering and starter

## Objective / precedence
Retain product scope and all original normative behavior, with no weakened release gate. Version 3 changes packaging, execution sequence, artifact generation and documentation inconsistencies; it is not a release. `01` scope; `02` business rules including BR12 + `11` correctness protocol; `07` security; `schema.sql` DDL and OpenAPI/WS machine contracts; `06` UI; `08` acceptance. If transport prose disagrees with machine contract, confirm business policy and record ADR/test before changing either. `09`, `AGENTS.md`, this file and `tools/slices.json` govern execution. `12` is historical, not default context. See `10` for decisions; don't re-decide the architecture without evidence.

## Progressive retrieval
Always read short README, AGENTS and PROGRESS; list slices. Example:
```
python tools/context.py --list
python tools/context.py --slice P3 --view summary
python tools/context.py --slice P3 --view rules
python tools/context.py --slice P3 --view schema
python tools/context.py --route POST /posts
python tools/context.py --slice P3 --view test
```
`--view api` returns one valid scoped OpenAPI with transitive refs/security schemes, compact JSON. `--view schema` is an excerpt, not migration (FK targets may be outside excerpt). `--view rules` includes cross-cutting permission/BR12; load `11` before protected mutations. `--view ui` lists relevant UI controls; open corresponding screen in `06`, reuse tokens/HTML. Additional static screen reference: `design/screens-reference.html` and `design/screen-blueprints.md`. `--view test` maps required assertions and risks; read fixture/negative assertions in `08`. `--phase P7` aggregates three slices if explicitly needed. P9 uses all canonical inventories via automated tests, not reading all contracts aloud. Slices own distinct endpoint implementations but shared routes/tests may need revisiting; no partial AC PASS. For a new task read only the relevant view. Don't combine all views automatically.

## Foundation reuse and generation
- `backend/`: minimal stdlib Go HTTP server with tested health handler and real injectable probe interface; P0 must wire actual dependency/worker readiness (503 until done). No business endpoints yet. `frontend/`: Next.js starter with clearly labeled incomplete status page, generated CSS tokens and strict TS config. It has not built here. Add required Tailwind/shadcn/TanStack, auth and real components in P0 onward, using verified versions. `api:generate` invokes openapi-typescript from the lockfile; never hand-maintain DTO duplicates.
- `tools/generate_starter.py --check` detects drift for generated migration, CSS and route inventory. Initial migration derives from canonical SQL, transaction owned by psql runner; applied version checksum mismatch must fail; later migrations are append-only. `sc_schema_migrations` is operational metadata, not a 29th business entity. If already applied, never regenerate migration 1; add next version and update generation/drift rules deliberately with ADR. `make schema-smoke` creates an isolated random Compose project, applies baseline twice, runs SQL constraint smoke and deletes only its test volumes. Requires actual Docker and local env.
- `compose.yaml`, Caddy, Dockerfiles, env generator, starter Makefile and static CI are checked in. Candidate images/deps must be verified against live registry and security advisories on your machine, then pin exact versions/digests and npm lock; no unverified production deployment. Docker unavailable and npm DNS failed here. `make setup` creates env without overwrite and requires verified npm lock. P0 must fill actual runtime setup/health/private bucket and required test commands. Explicit blocked Make targets fail, not placeholders that return success.
- For codegen: run `python tools/build_contracts.py` only on deliberate contract change; shared error response refs preserve behavior. `npm run api:generate` from frontend after verified installation. Keep generated files checked for drift; build/test tools consume full contracts, model gets only focused view.

## Slice budget and checkpoints
Use one task request but not a single huge context. Each slice inspect relevant files, implement, test, fix, record and continue. Prefer single lead agent; avoid repeated scans, long logs and unnecessary MCPs. If actual limit stops execution, resume from checkpoint with no re-scaffold. No token saving percentage promised; file bytes are not billed tokens and total quotas vary. Final release requires 08/11 commands and actual evidence of all routes/controls/risks/ACs; inventory checker is necessary, not sufficient.

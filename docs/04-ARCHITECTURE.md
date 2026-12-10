# 04 — Kiến trúc hệ thống

## Stack đã chọn
Next.js App Router + React + TypeScript strict + Tailwind + shadcn/ui + Lucide + TanStack Query (server state, cursor). Go HTTP router chi hoặc stdlib compatible; pgx/v5 pool; versioned SQL migrations với runner psql có khóa giao dịch và checksum (starter v3); chỉ thay công cụ nếu có ADR và giữ nguyên safety; SQL queries parameterized (sqlc tùy ích lợi, không ORM song song); Argon2id, WebSocket library duy trì tốt (chọn 1), S3-compatible SDK, Redis client. PostgreSQL 16+ (pin major/minor/image), Redis 7+, MinIO release pin + private bucket, Caddy reverse proxy, Compose v2. Chọn stable tương thích dựa trên official docs/Context7, pin lockfile, Go toolchain, images; không ghi latest vào runtime image. Không cần Vercel, Kafka, Elastic, Kubernetes, microservices, LLM. Node LTS tương thích Next. Các lựa chọn cụ thể version là nhiệm vụ P0 sau khi kiểm môi trường; không tự đoán phiên bản tương lai.

## Deployment và ranh giới
```text
Browser (http://localhost:3000) -> Caddy
  /api/v1/*, /ws, /healthz, /readyz -> backend Go:8080
  /* -> Next.js:3000 (internal)
Next server -> Go internal (SSR authorized reads, forward cookie only)
Go -> PostgreSQL + Redis + MinIO private bucket
Go internal workers -> outbox, GC, expiry/session cleanup
```
Only Caddy expose host port 3000 by default (bind 127.0.0.1); optional debug ports opt-in profile. Backend/MinIO/Postgres/Redis internal. Compose healthchecks, migrations one-shot service with backend depends_on success, idempotent bucket init/seed explicit, volumes DB/media; seed never on prod. Caddy routes `handle /api/v1/*` without path strip; upgrade WS. `/healthz` liveness no dependencies; `/readyz` readiness DB/Redis/MinIO connectivity plus outbox health degradation detail without secrets. Startup deterministic. Local HTTP cookie insecure flag only loopback dev; production TLS secure (not certified prod).

## Repository structure to implement
```text
backend/
  cmd/server/ cmd/migrate/ cmd/seed/
  internal/{auth,profile,social,content,feed,community,chat,stories,notify,moderation,media}/
  internal/{platform/httpx,platform/db,platform/redis,platform/storage,platform/realtime,policy}/
  migrations/ tests/
frontend/
  app/(auth)/ app/(app)/ app/(admin)/
  components/ui/ components/social/ features/ lib/api/ lib/auth/ lib/query/
  tests/e2e/
contracts/openapi.json
infra/Caddyfile
compose.yaml .env.example Makefile .github/workflows/ci.yml
artifacts/verification/
```
Feature modules group handlers/services/repos by domain, not forced interface for every function; dependency direction HTTP→application/service→domain/repository→infrastructure. Shared visibility policy owns canReadPost/Comment/Story/Message/Media etc, SQL predicate builders and single-object checks match. Cross-domain actions via explicit application transaction orchestrator; avoid cycles or a god service. Transaction passes same pgx Tx to repos; no nested autonomous commit. Go is only writer/business-rule implementation; Next route handlers only if strictly necessary for presentation, not duplicate backend. REST DTO mapping avoids raw database row serialization. Error codes central. No premature event bus abstraction. 

## Read/write, consistency, concurrency
- Mutation: auth -> parse/validate -> transaction acquire lock/check permission -> persist business rows + notifications + outbox -> commit -> return canonical response. Failure rollback. No external calls under DB locks except necessary storage binding metadata (upload happens first). Optimistic UI rollback on error then refetch. Use HTTP status not 200 with error.
- Read: list filter same SQL as detail, never post-filter after pagination in a way that skips authorized items or exposes counts. For complex share/blocked filters use CTE/EXISTS, parameterized; bounded batched enrichment. No global caching authenticated data (SSR `no-store`, client key by auth generation, clear on auth changes). Apply access invalidation/focus/polling in 11.
- Concurrency: deterministic pair lock, conversation lock, group/page locks, version conditional updates, unique constraints. Deadlock/serialization bounded retry and idempotency. Idempotency for authenticated create commands per BR12 and 11; message clientMessageId. Disable duplicate submit and never blindly retry non-idempotent commands. Friend/reaction/view/follow/save/read actions idempotent per BR.
- Outbox dispatch: single Go worker goroutine, poll ≤500ms, lock batch SKIP LOCKED, validate recipient access; publish notification/inbox invalidations to in-process hub; set delivered_at after attempted dispatch (offline OK, DB state recovered). If failure backoff max 60s, after 10 attempts flag operator and keep, no tight retry. Use idempotent event IDs; never promise exactly once. Redis for rate/presence/typing TTL; no WS event durable broker at one replica. WS authenticate same-origin cookie and Origin allowlist, session revalidate heartbeat + each privileged input, disconnect on revocation/expiry; max 5 connections per user, ping/pong 25s/60s timeout, bounded outbound queue, close slow consumer, no sensitive message body in event. Browser GET after event; events are invalidation only.

## Feed ranking (deterministic, non-ML)
Ranked mode picks at most 500 eligible candidate posts within 14 days, from candidate set BR03. Freeze `asOf` first page server timestamp; `created_at <= asOf`, use 500 newest eligible IDs by created_at DESC,id DESC from one consistent snapshot; compute live counts as of that database snapshot (no historical reconstruction); freeze ordered IDs in Redis. Score = `100/(1+ageHours/24) + 30*friend + 10*follow + 8*groupMember + 8*pageFollow + 4*ln(1+visibleReactionCount) + 6*ln(1+visibleCommentCount)`. Indicators 0/1: personal author accepted friend/follow; group/page weights based on membership/follow. Cap counts at 10,000. Sort score DESC, created_at DESC, id DESC. Avoid float cursor drift: quantize score to integer `round(score*1000)`. Use server-side short-lived snapshot of ordered post IDs in Redis only for ranked pagination (TTL 10 min, random token bound viewer + mode; not authoritative; cap 500, recheck live permission on each page, skip revoked/deleted, replenish until limit). On miss/expiry return 410 CURSOR_EXPIRED, UI restart feed. Latest mode stable keyset asOf + created_at/id, no snapshot required. Older than 14d accessible via latest/profile. No infinite fanout storage. Report score examples/test; do not claim Facebook algorithm. 

## Observability and environment
Structured JSON logs with request_id, route template, status, duration, no tokens/text/PII. Metrics (simple counters/timers/health) for error rate, p95, DB pool, outbox backlog, WS connections. `.env.example`: APP_ENV, PUBLIC_ORIGIN, DATABASE_URL, REDIS_URL, MINIO_ENDPOINT, MINIO_ACCESS_KEY/SECRET_KEY/BUCKET, SESSION_HMAC_KEY, seed admin opt-in; `.env` ignored; strong secrets generated local via documented command, no runtime default prod secrets. Docker memory and disk budget documented based on actual execution. Local backup/restore instructions for DB and media together, no destructive default. CI test with isolated real DB/Redis/MinIO, lint/vet/typecheck/build, E2E; do not automatically deploy/publish.

## Architecture baseline bổ sung
Policy guard, idempotency transaction, GC object lifecycle, report evidence retention and production-like test harness in `docs/11-RELIABILITY.md` are mandatory. For local deployment, one app replica and one DB with policy advisory locks; do not replace with distributed services. Build OpenAPI from supplied `contracts/openapi.json` (machine-readable baseline), not only a name list. `contracts/ws-events.json` fixes event shapes; `contracts/route-coverage.tsv` is exact acceptance trace. Do not add sensitive response fields when generating code. API base path same-origin, no Next.js direct storage URL. Use Caddy for WS upgrades and request header sanitation, Go for CSRF.

# Progress — v3 starter (implementation incomplete)

Status: implementation ongoing, release acceptance incomplete. Historical sections record earlier runtime evidence. Resumed from GitHub commit 9d9c463 on 2026-12-12.

| Slice | Status | Next task |
|---|---|---|
| P0 | FOUNDATION VERIFIED | Scoped object-store credentials and full release verification remain |
| P1 | CORE VERIFIED | All 14 handlers and core UI tested; extended media lifecycle and acceptance coverage remain |
| P2 | CORE VERIFIED | All 12 handlers and core UI tested; cross-tab and full race acceptance remain |
| P3 | CORE VERIFIED | Community publication and race coverage remain |
| P4 | CORE VERIFIED | Group/page discovery coverage remains |
| P5a | CORE VERIFIED | Complete access invalidation and session-boundary coverage |
| P5b | CORE VERIFIED | Direct workflow and live typing/online passed in two contexts on pinned Compose |
| P5c | CORE VERIFIED | Group browser workflow passed in three contexts on pinned Compose |
| P6 | CORE VERIFIED | Browser and real HTTP Stories checks passed on pinned Compose |
| P7a | CORE VERIFIED | Group directory, membership, publishing and private access tested on Compose |
| P7b | CORE VERIFIED | Group moderation HTTP and two-context approval/post controls passed |
| P7c | CORE VERIFIED | Page publishing, editor updates, role revocation and follow passed browser regression |
| P8 | CORE VERIFIED | Reports, scoped evidence, admin actions and restoration passed HTTP and browser regression |
| P9 | IN PROGRESS | Disposable HTTP, browser and dependency recovery runners available; release evidence and remaining gates open |

## Update after each slice
Keep this file concise. Record timestamp/commit; completed route/UI/AC IDs; commands and exit code with evidence paths; remaining FAIL/BLOCKED and exact next task. An AC spanning slices cannot PASS until all required assertions run. Never repeat completed work without regression reason. Preserve full evidence under artifacts/verification locally.

## Local checkpoint — 2026-12-10
- Verified v3 ZIP integrity and safe paths. Existing destination was empty on inspection.
- PASS (exit 0): `python3 tools/context.py --list`, `python3 tools/context.py --slice P0 --view summary`, `make spec PYTHON=python3` (105 business routes, 44 UI groups, 28 risk scenarios, 5 Context Builder tests).
- Preflight exit 0 as an inventory command. Node, npm, Go, Docker and Compose are missing from PATH.
- BLOCKED: `make test`, `npm run build` and `make migrate` could not start because Go, npm and Docker were missing respectively. `make schema-smoke` requires local environment setup and a disposable DB. `make e2e` exited at the starter placeholder. No runtime or acceptance test passed.
- Resume P0: make the toolchain and disposable infrastructure available, verify versions, generate and review the frontend lockfile, wire genuine dependency/worker readiness and private bucket initialization, then run local build/tests, baseline migration and SQL smoke. P1–P9 have not started.

## P0 follow-up — 2026-12-10
- Local toolchain provisioned in the Codex workspace under `work/toolchain`: Go 1.26.8, Node 22.24.0/npm 10.9.9, Docker Compose 2.40.3 CLI, PostgreSQL 18.7. System install requires interactive administrator authentication.
- PASS: `make test`, `go vet ./...`, `go build -buildvcs=false ./cmd/server` (starter). Re-ran `make spec` with 105 business routes and five passing Context Builder tests.
- Replaced the vulnerable Next.js 16.0.10 pin with 16.5.1 and locked npm dependencies. PASS: `npm ci`, `npm audit --omit=dev --audit-level=high` (zero findings), `npm run typecheck`, `npm run build`.
- PASS: initialized a fresh socket-only PostgreSQL 18.7 cluster, ran the checked-in migration script twice with its container mount path mapped to the local baseline file, and ran `psql -X -v ON_ERROR_STOP=1 -f contracts/schema-smoke.sql`. Repeat confirmed the checksum and smoke passed FK/UNIQUE/CHECK assertions. Shut down the test server. This does not verify the Compose PostgreSQL 16 image or AC01.
- PASS: Compose configuration parses. BLOCKED: Docker daemon unavailable; system package install needs sudo authentication. Compose runtime, real readiness/worker/bucket checks, integration and E2E remain unverified. P0 PARTIAL, P1–P9 NOT STARTED. Resume P0 with a working daemon, verify candidate images, wire genuine readiness and run the isolated Compose gates before P1.

## P0 HTTP checkpoint — 2026-12-10
- PASS: `python3 tools/http_smoke.py --base http://127.0.0.1:41300 --backend http://127.0.0.1:41808` against the actual Next.js standalone build and Go binary, both stopped after the check. Frontend returned 200, liveness returned 200 and readiness correctly returned 503 with dependencies unwired. This checks the HTTP foundation only.
- BLOCKED: Docker Engine socket exists, mode 660 root:docker, and the account is listed in docker, but the running Codex process has no docker group. Its `docker info` and `docker ps` get permission denied. Compose stack and business E2E were not run. P0 PARTIAL; P1–P9 NOT STARTED.
- Resume in a Codex process whose active groups include docker. Run the migration/schema smoke in a unique Compose project and run `python3 tools/http_smoke.py` through Caddy. Verify real dependency/worker readiness before marking P0 complete, then implement P1 and follow the Context Builder order.

## P0 Compose checkpoint — 2026-12-10
- Docker Engine 29.8.0 is accessible in this Codex login. Isolated Compose PostgreSQL 16.11 passed fresh baseline migration, repeat checksum verification and FK/UNIQUE/CHECK smoke. Test containers/network/volume were removed.
- PASS: Compose build of both frontend and backend. PASS: isolated Compose HTTP smoke through Caddy with frontend 200, liveness 200, and readiness 503 as expected with probes unwired. This smoke used only Caddy and the application containers. Test containers/network/volumes were removed.
- PASS: `make spec` from the project, including all 105 business API contracts and five Context Builder tests.
- Full Compose with the original file fails pulling the old MinIO Docker Hub image. The same tag is absent on Quay. A pinned upstream source build was attempted as a recovery path.
- `make e2e` still exits at the starter placeholder. P0 is PARTIAL; private bucket initialization, app dependency/worker readiness, and acceptance gates remain. P1–P9 have not started.

## P0 full Compose checkpoint — 2026-12-10
- Replaced the unavailable MinIO image with a local source build pinned to upstream commit 7aac2a2c5b7c (`infra/minio/Dockerfile`). Compose now waits for the MinIO health endpoint before starting the backend.
- PASS in a unique disposable project using the updated default Compose config and prebuilt application/MinIO images: `docker compose up -d --no-build --wait --wait-timeout 90`, repeat migration with matching checksum, FK/UNIQUE/CHECK schema smoke, and Caddy HTTP smoke. PostgreSQL, Redis and MinIO healthchecks passed. Removed the test containers, network and volumes.
- PASS: `make spec` (105 business API contracts and all five Context Builder unit tests).
- Application readiness still returns 503. Next: initialize a private bucket and wire authenticated storage, migration-aware DB, Redis and outbox worker checks into the backend readiness endpoint, then verify healthy and failure/recovery states. Business E2E is still unimplemented. P0 remains PARTIAL and P1–P9 remain NOT STARTED.

## P0 backend dependency readiness — 2026-12-10
- Backend creates the configured private MinIO bucket idempotently at startup. MinIO readiness uses a signed request to confirm the bucket has no anonymous access policy. Redis readiness uses PING, and PostgreSQL readiness queries the baseline migration record.
- PASS: backend Go unit tests, vet, local build and Compose image build with Go 1.26.8; repeat migration, SQL constraints and HTTP smoke in an isolated full Compose stack.
- PASS: all three dependency components returned ok together, then each independently changed to unavailable on container stop and returned to ok on restart. `/readyz` remains 503 because the outbox delivery worker is absent. No placeholder worker reports success.
- PASS: `make spec`, including 105 route contracts and five Context Builder tests. `make e2e` failed at the starter placeholder. Business routes, UI flows, worker delivery and E2E are not verified.
- P0 PARTIAL; P1–P9 NOT STARTED. Next: wire a real outbox worker with recipient policy validation and bounded retry, connect its actual health, verify ready 200 and failure recovery, then advance through the Context Builder slices and implement business E2E.

## P0 worker and P1 start — 2026-12-10
- Added a real PostgreSQL outbox polling loop with guard-first transactions, SKIP LOCKED, bounded retry, dead-letter retention and a heartbeat/backlog readiness check. Active recipient events have no registered delivery handler yet and retry without being marked delivered. Suspended recipient intents are discarded.
- PASS in an isolated Compose stack: readiness 200 with healthy dependencies and an idle worker, 503 when a retry reached the tenth attempt with the row retained, then 200 after the test dead-letter was removed and a suspended recipient intent discarded. Containers/volumes removed. Real event dispatch, recipient source policy and business E2E remain outstanding.
- Started P1 with GET /api/v1/auth/csrf, signed anonymous/session-bound tokens and session token digests. PASS Go tests and vet including anonymous token issuance, secure cookie, origin rejection, expiry and scope isolation. Live authenticated session lookup is not integration-tested yet. No other P1 business route or UI is complete.
- PASS: spec still covers 105 business API contracts. P1 in progress; P2–P9 not started. Resume P1 with guarded signup/login, session revocation, profile and media, and browser/DB coverage.

## P1 identity checkpoint — 2026-12-10
- Implemented nine P1 routes in total: CSRF, signup, login, logout, logout-all, password change, list sessions, revoke session and GET me. Credentials use Argon2id and signed CSRF; session tokens are stored only as digests. Auth mutations acquire the policy guard and recheck protected state in PostgreSQL. Caddy overwrites the client-IP header; Redis rate checks fail closed.
- Login currently applies its five-attempt window to all attempts, including successes. Align it with the failed-attempt policy and add threshold/recovery concurrency tests before accepting P1.
- Added real login and registration screens plus an account landing screen with logout. PASS: Go tests and vet; frontend typecheck and Docker frontend build; HTTP responses for login and registration pages. The native host's Next build failed parsing TypeScript --showConfig output; the clean Docker build passed. No browser interaction/visual acceptance claim.
- PASS through Caddy in an isolated full Compose stack: `tools/http_smoke.py --expect-ready`, `tools/identity_http_e2e.py --origin http://localhost:3000 --disposable` (CSRF rejection, signup, duplicate, invalid login, authenticated self, cursor paging and tamper rejection, logout, cross-session revocation and password rotation), repeated migration checksum and schema smoke. Test data and volumes removed. `make spec` retains all 105 business API contracts.
- P0 foundation readiness verified; active outbox domain dispatch remains outstanding with P5 realtime. P1 IN PROGRESS. Next: PATCH me, user profile/lookup, private media upload/read, settings flows and full P1 browser/negative coverage. P2–P9 not started; full release E2E gate still incomplete.

## P1 profile and private media checkpoint — 2026-12-10
- All 14 P1 API handlers are present. Added authenticated profile lookup/detail, guarded profile edits, private MinIO upload/read, avatar/cover attachment, detachment and single byte ranges. Added profile/settings screens. Corrected login Redis rate window so only failed credentials retain reservations.
- PASS in fresh Compose projects: Go test/vet and frontend build; identity HTTP flows and failed-login threshold; profile privacy, foreign draft rejection, attach/detach/no reuse, SVG rejection and byte ranges; browser E2E in two Chromium contexts for signup, profile editing and social navigation.
- Remaining acceptance coverage: scoped storage service credentials, media lifecycle/GC, broader video/content validation, cross-tab auth/cache invalidation, settings browser and accessibility matrix. P1 core implemented, release acceptance incomplete.

## P2 graph checkpoint — 2026-12-10
- Implemented all 12 P2 API handlers and wired profile/friends controls, with live policy, signed pagination, guard-first pair mutations and transactional friend notices.
- PASS: HTTP E2E for request duplication/reverse conflict, cancel/decline, accept/repeat, friend-list permission, suggestion pagination, unfriend, follow, directional block/unblock and revoked access to profile media. Six outbox intents processed in test DB. Browser E2E passed friend acceptance, block and unblock through two distinct browser contexts.
- WebSocket clients and cross-tab invalidation remain for P5. Full race and accessibility acceptance still open.

## P3 personal posts checkpoint — 2026-12-10
- Implemented live post/media visibility and personal create/view/edit/delete with atomic attachment binding, version check and idempotency ledger. PASS through Caddy and PostgreSQL/MinIO: private/public/friends/block/delete asset rules, create replay, key conflict, version conflict, and safe access revocation. Build/typecheck and 105-contract spec pass.
- P3 IN PROGRESS. Remaining: finish verifying lists and bookmarks, implement comments/replies, reactions, shares and content screens. P4–P9 NOT STARTED. Full release `make e2e` is still incomplete.

## P3 browser and list checkpoint — 2026-12-10
- PASS: explicit HTTP smoke of personal post list, audience filtering, bookmark set/remove, duplicate save and blocked access after audience revocation. Added real compose-backed UI for personal create/detail/edit/delete and saved posts.
- PASS on fresh PostgreSQL/Redis/MinIO Compose data: Chromium E2E using two separate contexts for signup, profile settings, friendship, block/unblock, publishing a personal post, bookmarking and disappearance from saved results after the audience is restricted. Frontend Docker build and 105-route spec passed. Test containers, networks and volumes removed.
- P1/P2 core workflows verified. P3 remains in progress; implement comments, replies, reactions and shares next, then do P4–P9 with the Context Builder. The full-product E2E command and release acceptance remain incomplete.

## P3 content checkpoint
- Implemented all 17 P3 handlers, including root/reply pagination, guarded create/edit/delete, visible tombstones, reactions and personal sharing. Content outbox rechecks the original visibility and occurrence.
- PASS HTTP E2E in disposable Compose: comment ledger replay/conflict, nested reply rejection, version conflict, reaction switch/removal, tombstone and only-me original revocation (including for the original author). Four content outbox intents processed. PASS Chromium controls for comments, reaction and share in two contexts. Community publication and moderation-mode comments remain tied to P7, with race and release acceptance outstanding.

## P4 discovery checkpoint
- Implemented both feed and search routes plus home feed and search UI. Latest uses signed keyset; ranked/search use capped ordered IDs in Redis and recheck live policies in PostgreSQL.
- PASS HTTP E2E: ranking order, latest keyset, viewer/filter cursor binding, literal wildcard characters, email privacy and live revocation. PASS Chromium latest feed and restricted search. Nonempty group/page search awaits P7 fixtures.

## P5a notifications checkpoint
- Implemented all four notification routes, current source reauthorization, signed list cursors, blocked-actor filtering and WebSocket authentication, heartbeat, bounded queues and generic policy invalidation.
- PASS HTTP inbox ownership, counts, read operations and revoked source. PASS Chromium live notification delivered without reloading. Complete auth/cache invalidation for all future screens and realtime commands remain outstanding.

## P5b direct messaging checkpoint
- Implemented all seven shared/direct handlers with canonical friendship creation, message retry, visible replies, cursor history, receipts, live private media and outbox reauthorization.
- PASS disposable Compose HTTP E2E: duplicate conversation, duplicate/mismatched message, unread/receipt validation, hidden private media, unfriend send denial, block/unblock history. Three direct outbox intents processed. Messaging UI, presence/typing and browser-specific messaging checks remain.

## P5c group messaging checkpoint
- Implemented all four group chat routes: canonical member-list ledger, pairwise relationship/blocks, manager changes and last-admin invariant. The shared inbox uses current membership and join boundary.
- PASS disposable Compose HTTP: group replay, invalid block pair, role permissions, removal/re-add, welcome boundary, and owner leave after another admin exists. P5b/P5c browser UI and typing/presence still outstanding.

## P6 Stories checkpoint
- Implemented all six Story handlers: audience-aware tray, create ledger, expiry, private attachment and idempotent view receipts.
- PASS disposable Compose HTTP: draft media attach, visibility, owner view list/count, one receipt per viewer, revoked access on block, and immediate expiry using an isolated DB-only clock fixture. Story UI/browser coverage remains outstanding.

## P5b frontend resume — 2026-12-12

- Added the inbox, conversation route, direct entry from a friend profile, history, text/media sends with stable retry ID, replies, and read receipts. Existing WebSocket events trigger revalidation. Added send/reply steps to the existing two-context Playwright runner.
- PASS (exit 0): locked npm ci, frontend typecheck and production build, browser runner syntax, static specification and JSON Schema checks, generated starter check and five Context Builder tests.
- BLOCKED: Docker Desktop Linux Engine pipe was unavailable. The new browser flow and runtime privacy/reconnect behavior were not verified in this checkout.
- Resume on a disposable Compose stack with node tools/identity_social_browser_e2e.cjs http://localhost:3000 --disposable. Verify send/reply/block before completing typing, presence and the remaining P5b controls.

## P5b realtime resume — 2026-12-12

- Restored Docker Desktop Linux Engine 28.5.1 and built the frontend and Go backend images for the isolated Compose project sc-v3-p5. No application data was deleted.
- Added authenticated WebSocket commands for typing and presence. Redis holds typing for 5 seconds and online activity for 60 seconds. PostgreSQL rechecks current membership, friendship, blocks and session visibility before emitting signals. The conversation UI subscribes and clears signals on access changes.
- PASS: go test ./... in Go 1.26.11 container, frontend TypeScript, Docker frontend production build and Playwright runner syntax. Go evidence: artifacts/verification/p5b-go.log.
- P5b remains IN PROGRESS. The two-context Playwright runner has assertions for online, typing, expiry, send/reply and revocation after block. The pinned MinIO source build was stopped when Windows C: approached exhaustion; attempted a disposable Compose run with the earlier local MinIO image as a runtime-only fallback. Exact pinned-image/browser verification remains pending.
- Resume by freeing space for Docker Desktop on C:, rebuilding sc-v3-p5, then running tools/identity_social_browser_e2e.cjs on localhost:3000 with two isolated browser contexts. Keep P5c and subsequent UI slices behind the P5b runtime gate.
- Final probe: localhost:3000/readyz timed out; C: had about 9 MB free. Playwright did not reach browser execution. No new runtime gate was marked PASS.

## Docker recovery and P5b/P5c — 2026-12-12

- Force-stopped and relaunched Docker Desktop after the stalled engine recovered disk space. Normalized shell/SQL checkout files to LF to fix Linux migration startup under Windows Git. Migration replay confirmed the original checksum and isolated SQL smoke passed. Added SOCIALCONNECT_PORT for tests when 3000 is occupied.
- A real browser regression exposed the cloned outbox decoder binding notificationId to the wrong JSON field. Corrected the decoder and confirmed the full two-context suite passed on a new isolated project with the existing MinIO image. Evidence: p5b-browser-clean.log and p5b-schema.log.
- The pinned MinIO image built successfully on retry. An older test volume from the fallback image was not writable by the pinned non-root process. Left the old volume intact and started a clean project for pinned-image regression.
- P5c now has group creation, permitted role changes, add/remove and leave controls. Scope is still P5c until its three-context group test passes.

## Verified P5b/P5c and Stories UI — 2026-12-12

- PASS on a fresh pinned Compose stack: p5b-browser-pinned.log (two Chromium contexts, direct send/reply, online, typing and revocation after block). Before that, a runtime regression caught incorrect notificationId decoding in the original outbox; the corrected decoder passed the same browser suite.
- PASS on a fresh pinned Compose stack: p5c-browser-retest.log (three contexts, group creation, last-admin controls, promotion, removal/re-add, join boundary and leave). Group member details now stay open across authorized realtime refresh.
- P6 adds the home story tray and composer plus the dedicated viewer, progress and pause, user-authorized media, view receipts, owner viewer list and delete. PASS: Docker build and p6-browser.log (friend audience, outsider denial, image, pause, view count and role restrictions, live revocation on delete).
- PASS: p6-http.log verified story ledger replay, tray, idempotent receipts, blocked media and expiry on a separate fresh Compose database.
- Next slice: P7a Groups. Run tools/context.py --slice P7a --view summary and check the existing backend and HTTP suite before implementing the remaining UI. Full release AC01–AC34 and P9 gates remain open.

## P7a Groups UI

- Added group discovery/mine, creation, membership, permitted post and member lists, and member text publishing. Added a two-context private group browser regression.
- TypeScript and Playwright runner syntax passed. Isolated pinned Compose stack sc-v3-p7a on port 33197 returned readiness 200. Continue from the P7a HTTP and browser evidence before P7b.

- PASS P7a: communities HTTP and two-context Playwright on sc-v3-p7a. Covered group create, private request/cancel, approval, member/post visibility and loss of access on leave.

## P7b group moderation

- Added group management UI for requests, roles, membership removal/bans, edit/archive, and post hide/restore with scoped attachment URLs. The updated two-context browser test passed the approval and post-hide/restore flow.
- Added the group-manager-only comment/reply moderation read path and its UI; group-hidden rows are visible to managers while removed or system-hidden rows remain excluded. Added HTTP assertions for non-manager denial, group-hidden root and reply review, and restore. Await the fresh combined regression.

- PASS P7b final HTTP on sc-v3-p7b-final: private approvals, role and ban revocation, scoped post media URLs, group-hidden comment and reply review, non-manager denial, and normal visibility restored after unhide. PASS browser approval and post hide/restore on the preceding fresh fixture.

## P7c Pages UI

- Added Page discovery/mine and details, create/edit/archive, follow, publish under Page identity, member roles and removal. Linked group/Page search results and Page actors to their detail pages. Added two-context Page role and actor privacy browser coverage.

- PASS P7c two-context Playwright for Page creation, editor publish/edit, actor privacy, role revocation and follow. See the Pages log under artifacts/verification/browser-2cfe351f55.

## P8 Reports and administration

- Added report submission for all seven supported kinds, reporter status, and the administrative queue, actions and audit history.
- PASS isolated reports HTTP and three-context Playwright. Verified report replay, reporter evidence denial, scoped moderator media, hide/restore and HTTP session revocation after suspension.

## P9 release verification checkpoint

- Added isolated Compose runners for make integration and make e2e. The focused Pages and Reports browser run passed.
- Release checker exited 1 with missing route, UI, acceptance and risk evidence ledgers. Full release acceptance remains open, including fault, benchmark and clean-room verification.
- Browser regression browser-e64251021f passed Identity/Social, Group Chat, Stories, Pages and Reports. Groups exposed a PostgreSQL socket-only startup probe and a moderation tab reset on live access refresh. Fixed the TCP health probe and preserved the selected tab while refetching authorized data. The fresh Groups rerun browser-fe48a3abd6 passed including cleanup.

## P9 dependency recovery

- Added `make fault-dependencies` for PostgreSQL, Redis and MinIO outage checks, liveness during outages, restart persistence, migration replay and PostgreSQL restore into a separate database on a disposable stack. The full fault gate stays open.
- The Redis outage test exposed a ranked feed and search mismatch for single-page results and an unbounded wait during an outage. Discovery now has a five-second request deadline. Ranked feed and search check Redis even when the first page has no next cursor. Latest feed remains PostgreSQL-only.
- PASS static spec, contract inventory and schema examples, generated-file drift, five context tests, and isolated PostgreSQL migration replay and constraint smoke.
- PASS Go unit tests and vet on the final source (`p9-go-test-vet-final.log`). PASS `python tools/browser_suite.py --suite fault` on a fresh Compose project including cleanup (`fault-97f91868a6`).
- PASS all 12 HTTP suites on isolated projects (`http-prebuilt-0f0ce9dab4`). The final discovery deadline was verified separately by the focused Discovery HTTP rerun (`p9-targeted-14b742921e/discovery.log`).
- PASS `go test -race ./...` on Linux in Docker (`p9-go-race.log`). Barrier-controlled database concurrency scenarios remain open.
- `make verify` aggregates the configured checks and retains the full contract and fault gates. Runtime OpenAPI coverage, full fault and race coverage, benchmark, demo seed, release ledgers and clean-room verification remain open.

## P9 runtime contracts, demo seed, and performance

- Pushed the dependency recovery checkpoint to `main` as `f247b7e`.
- Added runtime OpenAPI checks for observed HTTP exchanges. The initial run observed 101 of 105 business operations and found four response mismatches. Corrected group and Page directory projections and complete reaction keys in moderated comments. Added coverage of profile post lists and bookmark creation, listing and removal. Fresh posts, communities and discovery fixtures ran with zero observed contract violations (`contract-ff868f0c0b`).
- PASS all 107 OpenAPI operations including both health endpoints with conforming successful exchanges and no observed schema mismatches (`contract-d06af14be0`). The strict gate additionally requires each declared response status class per operation.
- PASS demo seed and unchanged data on rerun against an isolated Compose project, with successful demo logins and PNG/WebM fixtures (`p9-demo-seed.log`). If initial setup fails after writing accounts, use a fresh local project for another attempt.
- PASS eight concurrent retries of a post creation and eight competing reports (`fault-96dccf22f3/concurrency.log`).
- PASS 30 measured WebSocket receipts after warmup, p95 590 ms against a 2,000 ms limit (`benchmark-dcfce449e2/ws-latency.log`).
- PASS HTTP benchmark on IPv4 loopback after batching discovery reads and avoiding JIT overhead in discovery transactions. With 10 concurrent clients and 100 measured requests per route, p95 was 45.26 ms latest feed, 184.83 ms ranked feed, 60.51 ms search and 46.90 ms chat history (`benchmark-a51f9abdbb/http-latency.log`). Captured live PostgreSQL plans.
- PASS both PostgreSQL lock orders for block versus send and for reaction, comment and share versus post restriction or deletion (`fault-73897a7f11/policy-race.log`). Recorded R04 and R05 in the partial risk evidence ledger.
- PASS light/dark/system selection, persistence, cross-tab changes, and feed screenshots at 320, 390, 768, 1024 and 1440 pixels (`browser-d1e166fab8`). Broader UI action and accessibility verification remains open.
- PASS full implemented fault suite after separating HTTP request locks from background outbox locks (`fault-54e619549d`). Added R06 evidence for group attachment publication versus ban/removal and session revocation versus profile update. Added R25 evidence for a rejected Redis-dependent write, no partial post, and readiness recovery.
- Added a fresh committed-snapshot clean-room runner. Prepared checksum-verified portable GNU Make and Go for the Windows test session. Full OpenAPI status/header coverage, the remaining UI/risk/acceptance evidence, extended fault scenarios and clean-room verification remain required.

## P9 outage coverage and media retention

- PASS 105 OpenAPI route denials on disposable Compose (`contract-8349a4d242/denials.log`). PASS 39 authenticated reads and 66 writes returning 503 when PostgreSQL is stopped (`contract-1fb6a9f14e`). Added explicit required response headers for binary range responses and rate limits.
- PASS immutable reports and exact message-only evidence, stale restore denial after newer decisions, and denial after deletion, archive or expiry (`contract-3ff03b7e8f/reports.log`).
- PASS media tombstone retries after actual object storage denied deletion and exact report retention in PostgreSQL and MinIO (`fault-7cb39ab9e5/media-gc.log`). Added runtime GC and orphan scanning with bounded batches and a storage-write deadline. The extended scanner tests require a fresh run.
- Clean-room setup passed after fixing native Windows Make quoting (`clean-room-47ccf5731a3d/setup.log`). The subsequent build lost its Docker connection, and the Go vet subprocess failed to initialize. Retry clean-room sequentially after the current suites.
- PASS strict OpenAPI conformance across 107 operations and their declared response status classes (`contract-e1ff8edaee/route-coverage.tsv`). Recorded all 105 business-route entries in the local release evidence ledger. The broader UI, risk, and acceptance gates remain open.
- PASS R01–R03 and R07. Verified lost response and concurrent retry, inaccessible or mismatched replay, ledger rollback before insert and at commit, and concurrent admin and moderation invariants (`fault-5f25c2541c` and `fault-4f3861c18d`).
- PASS UI01 and UI02 in Playwright, including keyboard password visibility, both links, validation, duplicate signups, and valid/invalid login (`browser-30af81fd29/auth-forms.log`).
- PASS bounded media scanner, old orphan cleanup, exact report holds, retry after storage denied deletion, and worker shutdown against isolated PostgreSQL and MinIO (`fault-5f25c2541c/media-gc.log`). The attachment-versus-GC barrier and media-inclusive backup restore still require evidence.

## Paused checkpoint

- PASS UI03 home navigation, real search, keyboard account menu, and authenticated logout (`browser-9f9884262d/shell.log`).
- PASS AC04 friend-request transitions and reciprocal follows. PASS R14 evidence hold, R18 notification occurrences, and R20 the concurrent final group-chat slot (`contract-e444c52d82`, `fault-5f25c2541c/media-gc.log`, `fault-15a263c623/group-capacity.log`).
- Clean-room commit `1b17675` passed setup, Compose startup, initial seed, unchanged second seed, and the private post/direct message smoke (`clean-room-3ea339f65295`). The full verification run encountered Windows Docker subprocess errors and was stopped at the pause.
- R19 replay is a draft test. Its first launch failed because the script did not use the installed Chrome channel. It also needs to prove repeated raw delivery on an already-mounted browser page before restart. The expanded auth form rerun was stopped before results.
- P0–P8 have a verified foundation or core path. P9 and the release gate remain open. At this checkpoint the local evidence ledgers contain 105/105 business routes, 3/44 UI actions, 1/34 acceptance criteria, and 14/28 risk scenarios.

## P9 resumed from c442dac — 2026-12-19 local

- Rebuilt missing local evidence from disposable runs. Strict contract exit 0 (`contract-fe83224772`, 107/107 operations, 318/318 status classes). All nine selected fault cases exited 0 (`fault-dce6df5e5f`), including R19 repeated frames on the mounted inbox, interrupted acknowledgment, offline restart and database recovery.
- Earlier auth runs stalled reading the successful response across navigation. Fixed response observation and verified on fresh Chrome (`browser-00be6c217c`). Seed counts and demo smoke passed (`browser-f19d278525/demo-seed.log`), as did settings with two sessions (`browser-e3763dfc3b/settings.log`). Expanded social, community, profile-media and chat checks exited 0 (`browser-e1ef7fe878`, `browser-5c57aacbac`, `http-2929b96239`, `http-43c07e0c76`).
- Expanded outage test timed out on stopped MinIO (`fault-90ac7c3a42`). Bounded storage connection, response header and retry settings. Dependencies and media GC passed (`fault-56ede6da8e`), as did focused profile and report contract checks (`contract-021dcba338`). Spec, TypeScript, Docker Go vet and unit tests exited 0. Full strict contract preceded this transport change.
- `python tools/check_release.py` exit 1. Local ledgers record 105/105 routes, 15/44 UI, AC01–04 and 18/28 risks. See `artifacts/verification/REPORT.md` and `release-check.log`. Next test R08–R10 with delayed reads, account switch and missed revocation. R11–12, R22–24, R27–28, remaining UI/AC, full gates, benchmarks, committed clean-room rerun and independent review remain open.

## P9 responsive fixes on b0cb060

- Fixed empty-state overflow and duplicate headings, mobile search access, group navigation and excess empty story space. Chrome with PLAYWRIGHT_BROWSER_CHANNEL=chrome and python -X utf8 tools/browser_suite.py --only responsive exited 0 on disposable Compose (artifacts/verification/browser-53ee9338d6). Build and TypeScript passed. Verified five empty views at 320, 390, 640, 768 and 1366px, keyboard access to search, story form toggle and group tabs. Screenshots in responsive-screenshots.
- R24 remains open for populated states, dark mode, axe, zoom and complete action coverage.

## P9 populated mobile and dark mode on b0cb060

- Chrome --only populated reproduced long URL overflow (browser-f6e0d90fae), then isolated the remaining 328px inbox at 320px (browser-bf07e18c85). Fixed wrapping, absent profile counts, chat columns, unread indicator and attachment controls.
- PASS PLAYWRIGHT_BROWSER_CHANNEL=chrome python -X utf8 tools/browser_suite.py --only populated (browser-c6a9b59072, disposable demo seed). Five views at 320/390/768/1366px, light and dark. File chooser and removal checked at 320px without sending. See populated-screenshots. R24 remains open for keyboard, axe, zoom and wider action coverage.

## P9 keyboard and contrast on b0cb060

- Chrome --only accessibility (PLAYWRIGHT_BROWSER_CHANNEL=chrome, disposable demo seed) initially found 11 light-mode contrast failures on home and 3 on groups (browser-06f270f4f6). Adjusted low-emphasis text, bounded account menu height and closed the mobile drawer on navigation. PASS browser-819533711a, exit 0. Axe 4.10.3 WCAG 2.0/2.1 A/AA scans showed no violations on login, home, groups and dark home in the sampled states. See README for test dependency.
- Enter/Tab/Escape and focus return passed on four header dialogs. 640x360 CSS viewport models 1280x720 at 200% zoom. Native browser zoom, remaining views, manual checks and complete action inventory remain open for R24.

## P9 integration after teammate UI merge (71b4acd)

- Fast-forwarded the existing clone from `c442dac` to `71b4acd`; Git reported no merge conflicts and retained the earlier P9 commits. The updated UI left two Playwright scripts using selectors and layout assumptions from the old shell.
- Updated UI03 navigation coverage for desktop header search, mobile drawer, mobile search, account dialog, profile and logout. PASS Chrome on disposable Compose (`browser-241f51ba33/shell.log`).
- Updated UI01/UI02 selectors for the current form and home view. Localized the reusable password-visibility button and exposed its pressed state. PASS Chrome on disposable Compose (`browser-a162797cc1/auth-forms.log`).
- PASS responsive and populated Chrome regressions (`browser-373d6eada7`). Installed pinned axe-core in ignored local verification artifacts; PASS accessibility regression (`browser-43f35d909c/accessibility.log`). Independent diff review found no issues.
- Synced local frontend dependencies to the new lockfile with `npm ci`; TypeScript typecheck and `git diff --check` exited 0. The initial typecheck ran against stale local packages and is superseded by this clean rerun.
- `check_release.py` remains FAIL on this machine: 105/105 route entries, 3/44 UI entries, 1/34 AC entries, 14/28 risk entries, and missing release.json. These local ledgers are behind the prior documented P9 runs and do not indicate full release acceptance. Next: R08–R10 auth/WS stale-data tests, followed by the remaining P9 gates.

## P9 stale access and account switching

- Fixed feed generation handling: an access invalidation, focus/reconnect or foreground refresh removes protected posts before refetch and ignores responses from an earlier generation. Independent review rejected retaining hidden private text in the DOM during refresh; the final implementation clears it.
- Added cross-tab identity change broadcast on signup/login, logout, password rotation, current-session revocation and logout-all. The initiating tab ignores its own broadcast; other tabs navigate and discard mounted content. Fixed duplicate select IDs so an unlabeled native select retains its accessible `aria-label`.
- PASS R08 Chrome on three real browser tabs/contexts: a delayed pre-block friends-only feed response contained the marker, post-block refetch completed first, late response did not restore the post, and direct GET returned 404. Final rerun distinguished the held response with a test-only header (`browser-c4c0df8a25/stale-access.log`).
- PASS R10 Chrome with B offline during A's block: the old post was still visible while disconnected, then disappeared after reconnect/focus and direct GET returned 404 (`browser-576f7ff455/offline-revocation.log`). Both risk entries were recorded in the local ledger.
- PASS R09 Chrome identity switch, two-tab UI clearing, pending response, history/reload and direct old-post denial. A separate old-session WebSocket received `session.revoked`, closed, then received no frame after the new login (`browser-b9be00a5fa/account-switch.log`). Recorded R09 in the local risk ledger. AC27 still requires its full three-session acceptance run across other protected views.
- PASS follow-up shell, auth forms and accessibility browser regressions (`browser-c40eed331e`). TypeScript and JavaScript syntax checks exited 0. `check_release.py` still exits 1: 105/105 routes, 3/44 UI, 1/34 AC, 17/28 risks, missing release.json. Remaining P9 work includes R11–R13, R19 and R21–R28, UI/AC coverage, clean-room and final gates.

## P9 media race checkpoint before push

- PASS profile media, Story and group HTTP suites on disposable Compose (`http-4b5b17e532`). Expanded group ban to test guessed byte Ranges return 404 without size headers; PASS focused rerun (`http-1dc412736f/communities.log`). Composite R13 evidence is in `artifacts/verification/r13-media-access.md` and the local risk ledger.
- Added Go integration subtests for attach winning the policy-guard race against GC, and GC winning first with a durable tombstone, rejected later attachment and idempotent object removal after service restart. PASS disposable PostgreSQL/MinIO (`fault-11e993a161/media-gc.log`); independent Go review found no critical or high issue. R12 remains open because the losing attach path has only been exercised at SQL level, not through the handler. R11 remains open for a post-PutObject database failure combined with delete failure and quota recovery.
- `check_release.py` still exits 1 with 105/105 routes, 3/44 UI actions, 1/34 AC and 18/28 risk scenarios recorded locally. P9 and final release remain incomplete. Next: complete R11/R12, then remaining risks, UI/AC coverage, full gates, clean-room and final review.

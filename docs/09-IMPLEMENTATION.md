# 09 — Implementation DAG, execution plan and checkpoints

One command/prompt is an objective, not a guarantee that a finite agent run can fit every step. Finish highest priority vertical slices first, then all remaining phases. Do not defer core tests until P9. Dependencies P0→P1→P2→P3→P4→P5→P6→P7→P8→P9 (P6/P7 independent after P5 but default sequential; group/page visibility stubs must be explicit and disabled until P7, re-run earlier tests after P7). All schema migrations can be staged by phase; baseline DDL already defines all entities; never expose partial features as working. In P0 create final skeleton and schema migrations with baseline all tables acceptable, no seeded hidden features until needed.

| Phase | Build and evidence before moving on | Gates |
|---|---|---|
| P0 Foundation | Inventory repo/toolchain, ADR versions, check spec, Go/Next scaffolding, Compose Caddy DB Redis MinIO, health, baseline migrations, Makefile/CI, tokens+shell, validate supplied OpenAPI/WS JSON, generate client, contract tests, test harness/fixtures. App starts. | AC01 foundation subset, build, migration fresh |
| P1 Identity/media | Auth sessions CSRF, Argon2, rate limit, profile, storage/GC skeleton, actual UI signup/login/settings/profile, protected routes. | AC01–03 |
| P2 Social | Friendship/follow/block, pair lock, friend lists/suggestions, profile action/menu/settings. Policy negative tests. | AC04–05 subset |
| P3 Content | Posts/media attach/audience, comments/reactions, save/share, profile/posts/saved screens, version conflicts, visibility engine. | AC06–09, AC25/26 subset |
| P4 Feed/search | Candidate SQL, ranking snapshot cursor/latest, search, complete home feed base, batched counts, benchmark initial. | AC10–11 |
| P5 Realtime/inbox | Notifications + outbox worker, direct/group conversations and message/receipt/typing/presence; actual 2-browser integration, reconnect, revocation. | AC12–15, AC05/25/26/27/30/31 relevant |
| P6 Stories | Story lifecycle, media visibility, view receipts, tray/viewer, clock tests. | AC16 |
| P7 Communities | Groups/pages membership/roles/visibility/context, post/moderation, UI; integrate feed/search/notification; re-run cross-feature tests. | AC17–19, AC09–12 full |
| P8 Moderation | Reports admin, target scoped access, hide/suspend/restore, audit, UI; validate roles and no DM thread bypass. | AC20/28/29, AC06/18/25 full |
| P9 Harden/ship | End-to-end regression, accessibility, mobile/dark, benchmark, dependency checks, backup/restart, complete docs/evidence, final fix loop. | AC01–34 all |

## v3 slice execution
Use `tools/slices.json` as executable order (P0→P1→P2→P3→P4→P5a/P5b/P5c→P6→P7a/P7b/P7c→P8→P9; each has a phase, exact route selectors and dependencies). P5 notifications/direct/group chat and P7 groups/member moderation/pages split without scope reduction. Re-run earlier visibility/feed/search/chat checks when cross-domain rules change. Use `tools/context.py` views, not blanket document reads. Context excerpts are aids, never replace canonical rules. P0 starter exists; build/verify it rather than scaffold again. See `docs/13-DELIVERY-V3.md` for progressive context and checkpoints.

## Definition of done
Every route has real handler/service/repo, exact authz/validation/error/transaction/DTO, positive/negative integration and real typed UI where applicable. Each in-scope control works or is hidden when not authorized or not yet implemented. No SQL interpolation, N+1, weak authorization, TODO core, fake state or weakened assertion. Run targeted tests before progressing, record evidence. P9 independent review and clean-room full commands, route/UI/risk/AC evidence, build/contract/fault/e2e/benchmark/verify, all AC01–AC34 PASS and `check_release.py`. No release claim otherwise. Keep full runtime contract and required command semantics in 08 and 11.

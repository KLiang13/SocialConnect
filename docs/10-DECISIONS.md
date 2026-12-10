# 10 — Architecture / business decision records

Baseline choices made without further user clarification, to minimize ambiguity for one-run Codex. These are explicit proposed product decisions, not claims about Facebook's private implementation. A materially different decision requires ADR and synchronized business rules/DDL/API/UI/test updates.

| ADR | Decision | Reason / trade-off |
|---|---|---|
| ADR01 | Facebook-inspired v1, not exact service clone; exclude Marketplace/Reels/ads/calls/live | Avoid scope explosion, protect original branding; core social experience complete |
| ADR02 | Next + Go modular monolith, local Compose/Caddy | Clear backend source of truth, same-origin, no external paid services, WS persistent |
| ADR03 | PostgreSQL + Redis ephemeral/snapshot + MinIO private | Use relational invariants, transient presence/rate/short ranked snapshot, media separation; no Kafka/Elastic |
| ADR04 | Opaque DB-backed sessions instead of earlier suggested JWT + refresh | Revocation simplicity, same-origin app, no JWT rotation races; auth still secure when configured |
| ADR05 | Profile fields in users, relationships separate, no generic actor table | Same lifecycle for user/profile, directed vs undirected grain; Page actor via optional page_id and author audit |
| ADR06 | Friend pending/accepted in same pair row, decline/cancel delete; unfriend removes both follows; block destroys relationships | Canonical uniqueness, minimal model, explicit behavior; no friendship audit history required |
| ADR07 | Live authorization including original on shares, one-layer share only, no group share | Prevent audience widening and recursion/privilege leaks |
| ADR08 | One-level replies, separate reactions tables with actual FK; counts computed | Simpler UI/data integrity; no speculative generic target model |
| ADR09 | Chat REST writes + WS invalidation, one direct pair, sequence per conversation, active member join boundary | Idempotency, persistent ordering, no E2EE; offline catch-up |
| ADR10 | Group membership status/roles, page role membership vs followers; owner nontransferable, archive | MVP without governance workflows, permission scope explicit |
| ADR11 | Soft-delete and separate system/group hides; typed report targets and append audit | Restore only moderation, avoid polymorphic orphan and data leaks; no hard-delete self-service |
| ADR12 | Ranked deterministic formula with bounded Redis ID snapshot + latest | Testable modest scale, no claims of proprietary ML |
| ADR13 | Media streamed via auth Go, private storage; no direct bucket or presigned public link | Simpler secure per-read privacy at cost of bandwidth; local scale |
| ADR14 | VI default, original SC brand, no external imagery dependency, responsive/dark | Consistent user experience and offline local demo |
| ADR15 | All acceptance required, no fake PASS; P0–P5 priority if limits | One-prompt goal realistic, not guarantee one execution session |
| ADR24 | Tools Context7, shadcn, Playwright; optional Figma/GitHub; no MCP DB writes | Avoid duplicate tool stacks and privileges; actual shell/tests are ground truth |
| ADR25 | No verified email/reset, external providers, self-service account export/delete in v1 | Avoid dependencies; must not represent demo as production-ready |

## Remaining decisions Codex owns (not user blockers)
Exact compatible versions/Go router/migration library/WS library; test tooling; component implementation; SQL optimization based on EXPLAIN; dev env secret generation; CI platform config. Record choices + reason and test. Do not add external services or change core business policy for convenience.

## Audit decisions v2 (supersede conflicting v1 wording)
| ADR | Decision | Reason |
|---|---|---|
| ADR16 | Coarse shared/exclusive DB advisory policy guard; short tx | Correctness under cross-domain revocations on small scale; measure contention, no speculative microservices |
| ADR17 | 7d authenticated create idempotency ledger, message key separate | Prevent duplicate publish/retry after unknown commit; current authorization on replay; no sensitive response cache |
| ADR18 | Report immutable minimal snapshot and 90d closed evidence holds | Review survives edit/delete and exact report media; no whole thread, no raw bucket; privacy retention |
| ADR19 | Generic no-ID access.changed plus active 10s revalidation | Remove stale UI after rights changes; cannot retract delivered bytes |
| ADR20 | OpenAPI 3.1 + WS schema + exact route/UI/AC release coverage | Remove ambiguity and detect drift/dead controls rather than defer all spec to coding agent |
| ADR21 | Search snapshot limited 500, ranking latest 500/14d; visible cursor checks | Testable stable pagination with known scale cap; stale/new query re-search |
| ADR22 | CSRF on all unsafe requests, report/group-scoped media, strict receipts | Security boundaries explicit, no weaker path |
| ADR23 | No extra Facebook features in v2; harden current scope | Minimize runtime bugs and token budget, not arbitrary new modules |

## Audit decisions v3 (delivery only; scope unchanged)
| ADR | Decision | Reason |
|---|---|---|
| ADR26 | Progressive context by slice; canonical sources on demand | Avoid repeated full-document reads; cross-domain rules remain mandatory |
| ADR27 | Reuse identical error responses via OpenAPI components | Expanded HTTP contract unchanged |
| ADR28 | Checked-in minimal starter and generated migration, explicit incomplete status | Avoid repeated scaffolding; build/runtime evidence required |
| ADR29 | Split P5 and P7 into vertical slices, keep P0–P9 and every AC | Bounded work and recoverable checkpoints |

# 12 — Rà soát thiết kế SocialConnect, revision 2.0

## Scope and actual findings
Audit of the v1 design package (not an implemented app). Read business rules, SQL DDL, route manifest, API, UI, security, tests, phases, skills and toolchain. Preserve F01–F14; do not add Marketplace/Reels/calls/ads or external deployment. Goal: reduce specification ambiguities, prevent common integration and privacy bugs, make one Codex task more verifiable. Decisions are proposed baseline, not verified Facebook behavior.

| ID | Risk discovered in v1 | Remediation v2 | Verification target |
|---|---|---|---|
| A01 | POST retry after ambiguous commit could duplicate content, group or report | Durable scoped idempotency ledger + header, request hash, authorization on replay; message key retained | AC25, R01–03 |
| A02 | Pair locks alone did not serialize all cross-module policy changes against writes | Shared/exclusive advisory guard, stable resource lock order, authorization in tx, read snapshot cutoff | AC26, R04–07 |
| A03 | Revoked permission could leave stale browser/SSR cache or in-flight response | no-store, generation cancellation, generic invalidation, foreground revalidation + account/tab boundary | AC27, R08–10 |
| A04 | Media GC and attach/hold race; storage delete failure; unauthorized Range can leak file size | mark then delete, locks/age guard, retries, range authorization before metadata | AC28, R11–14 |
| A05 | Report could lose evidence after target edit/delete; no scoped media review | immutable minimal snapshot + report_media hold, report-bound access, retention and audit ordering | AC29, R14–17 |
| A06 | Old notification could reappear after cancel/recreate/leave/rejoin | Source occurrence UUID; dedupe and live check including exact occurrence | AC30, R18–19 |
| A07 | Chat invite pairwise block, membership races, receipt sequence gap and last-admin suspension ambiguous | exact pairwise check, join boundary, structural admin rule, visible receipt/cursor | AC31, R20–22 |
| A08 | API DTO, request/response fields, nullability/status and paths partly prose; generate API later risk | OpenAPI 3.1 JSON, 68 schemas, strict request DTO, WebSocket schema, exact 105-route map | AC32, R23 |
| A09 | Missing unread filter, group moderation media, report evidence media; blocked user summary leaked possible avatar | two scoped endpoints, query params, separate BlockedUser schema, UI actions linked to actual APIs | AC12/18/20/28/32 |
| A10 | No complete control-level checklist, risk dead buttons despite attractive reference | 44 UI action categories + real browser assertions; 320px and 200% zoom, axe, keyboard | AC22/32, R24 |
| A11 | No deterministic fault gates for dependency failure, uncertain launch environment | preflight, SQL smoke, real Compose/DB/storage/WS fault tests, health/readiness, isolated backup/restart | AC33, R25–27 |
| A12 | AC text alone could be reported PASS without per-route evidence | 34 ACs, 28 fault/race scenarios, release evidence inventory, clean-room full regression and independent review | AC34, R28 |
| A13 | Contradictions/unfinished decisions: report hide vs archive, Page author permissions, root tombstone, login CSRF, private group metadata and chat read clamp | resolved in BR12, exact action map, all unsafe CSRF, no illegal restoration, active membership/roles explicit | AC02/06/08/14/18/20 |
| A14 | DDL had missing same-post notification FK, permissive length/state/timestamp checks | add checks/FK/indexes, bounded evidence, monotonic audit sequence; new tables only justified by correctness | SQL smoke + AC25/28/29/30 |
| A15 | Reading giant generated OpenAPI and all phases at once wastes context; tool access not guaranteed | progressive phase reading, check tool readiness/fallback, checkpoint, optional MCP; no false PASS | P0/P9, AC34 |

## What was actually checked in this design environment
- Static checker checks inventory, 14 features, 34 acceptance groups, 10 phases, 105 business REST routes, 28 data tables and 3 local project skills; FK target names, basic SQL delimiter balance, data dictionary/ERD entity coverage, JSON/TOML.
- Contract checker checks exact 105 route manifest entries + 2 health routes, 68 schema definitions, 10 server WS events/2 client commands, exact route acceptance trace, known refs, operation ID uniqueness, path params, CSRF/idempotency headers, no body on 204, JSON Schema Draft 2020-12 grammar, sample positive/negative validation, deterministic regeneration. 44 UI categories and 28 risk scenarios are traceable. This is **not** HTTP runtime validation nor full third-party OpenAPI lint.
- Release checker intentionally fails without runtime evidence; verified by invoking it before implementation. Preflight detects Python/Git/Node/npm/Go; Docker/Compose missing in current preparation environment. See `tools/spec-check-result.txt` for actual output. SQL smoke authored, not executed here (PostgreSQL runtime unavailable). No full-stack code written or runtime app tested. Existing feed reference and screenshots from v1 remain unchanged (not re-rendered in v2). Figma MCP not required; project skills + selected Context7, shadcn, Playwright MCP, native CLI are planned; connection on user's Codex not yet verified.

## Remaining risks and explicit tradeoffs
- Correctness of actual Go/Next implementation, SQL migration execution, concurrency performance, all E2E and security scans must be proven by Codex. Tests cannot guarantee absence of bugs. Dependency and tool versions must be pinned based on real local compatibility; no forced unknown latest versions. One finite session can hit context or runtime limits; checkpoint recovery is fallback, not automatic infinite execution.
- Global shared/exclusive guard prioritizes correctness at small scale and can introduce contention; benchmark must pass. Bounded Redis snapshots/search cap 500, no infinite history in ranked/search; latest/profile routes cover older feed. No exact Facebook behavior/scale claim.
- Evidence capture/retention is design choice; real deployment requires privacy/legal review, verified backups, TLS, abuse monitoring and full operational security. No malware scanning, no public production deployment, no email verification/reset, E2EE, account deletion/export, calls or ads. Synthetic local demo only.
- User does not need to manually debug in the planned workflow; Codex must fix findings inside current run and rerun full regression until PASS or genuine blocker. Never hide blocker or skip assertions to claim complete.

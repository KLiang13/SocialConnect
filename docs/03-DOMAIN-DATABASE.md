# 03 — Domain và thiết kế PostgreSQL

## Phương pháp và grain
Function-first để phát hiện phạm vi F01–F14. Domain-first để chọn thực thể, vòng đời, tính độc lập và bất biến. Mọi row dưới có grain rõ ràng. `contracts/schema.sql` là DDL baseline PostgreSQL (không phải migration đã chạy). `design/erd.mmd` là sơ đồ tóm tắt. Dùng UUID surrogate cho đối tượng identity độc lập; khóa tổng hợp cho relationship; message dùng sequence per conversation và UUID để report. Không tạo bảng newsfeed, friend requests riêng, reaction counters, profile, suggestions, online status, settings nếu chưa có lifecycle riêng. Không dùng JSONB cho quan hệ nghiệp vụ; JSONB chỉ cho outbox payload kỹ thuật và immutable moderation evidence snapshot (không thay thế FK).

| Bảng | Grain / identity | Lifecycle/nguồn sự thật |
|---|---|---|
| users | 1 tài khoản và hồ sơ cơ bản | email/username unique; status/role, không split profile |
| sessions | 1 phiên đăng nhập | revoke/expiry; hash token |
| media_assets | 1 object upload | owner/purpose, bound once, delete/GC |
| friendships | 1 unordered user pair | pending → accepted hoặc delete; requester thuộc cặp |
| follows | 1 directed follow | insert/delete độc lập |
| blocks | 1 directed block | insert/delete; phủ định read |
| social_groups | 1 cộng đồng | owner, visibility, archive/hide |
| group_members | 1 user/group | pending/active/banned, role theo scope |
| pages | 1 page | owner, slug, archive/hide |
| page_members | 1 quản trị/editor per page | role, không global role |
| page_followers | 1 user/page follow | membership độc lập |
| posts | 1 publish/share | actor user/page, group context, audience, version, deletion/hide |
| post_media | 1 attachment slot per post | ordered, media unique |
| comments | 1 comment/reply | same-post parent FK, version, tombstone |
| post_reactions | 1 user/post reaction | switch kind cùng row |
| comment_reactions | 1 user/comment reaction | FK thật, không generic entity_id |
| saved_posts | 1 user/post bookmark | derived collection Saved |
| stories | 1 ephemeral publish | expires_at, media optional |
| story_views | 1 viewer/story view | unique, first timestamp |
| conversations | 1 direct pair hoặc group chat | direct pair unique, next_seq authoritative |
| conversation_members | 1 user/conversation membership | current join boundary, cursor; rejoin reset, history rows retained |
| messages | 1 message within conversation | per-conv sequence + UUID, retry key, sender membership FK |
| notifications | 1 recipient + logical event | durable read state, source FK, filter live |
| reports | 1 report to exact target | typed FKs, open dedupe, resolve/dismiss |
| report_media | 1 report-to-media evidence hold | FK both ends, expiry derived from report; no duplicate blob |
| idempotency_keys | 1 authenticated create command key per actor/operation | hashed canonical request and result id, technical replay ledger 7d; not business relation |
| moderation_actions | 1 audited admin decision | append-only, report references target |
| outbox_events | 1 delivery intent per recipient/event | transactional, retry, TTL; not business data |

## Constraints beyond DDL (must enforce via transaction + tests)
- I01 active session and unique normalized identity; profile media type/owner. Owner id cannot be changed by client.
- I02 lock user pair in stable UUID order on friendship/follow/block/direct-create. Block check both directions, no self; accept exactly pending receiver; insert both follows atomically; block atomically removes friendship/follows. Avoid deadlock: lock pair/users before other objects; retry bounded serialization/deadlock only for idempotent commands. Toàn bộ protocol khóa ở 11 ưu tiên áp dụng.
- I03 group creator owner/admin active; page creator owner/admin; only group owner archive; owner membership cannot delete/change; group ban applies all group accesses; role transitions lock group row. Page audit author not actor display. Suspension lock last active admin.
- I04 posts nonempty across body/post_media/original; limit attachments count/mime; root share not group/share/only_me; original visibility checked live; edit audience only for personal post; version optimistic lock; immutable context/author/source. Comment parent root and visible at insert, same-post composite FK; do not move parent or post. Comment tombstone retains body internally, never expose deleted text.
- I05 media asset lock on attach: purpose/owner, `attached_at IS NULL`, no `deleted_at`; purpose ensures no cross-table double-bind. Set attached_at once. For avatar/cover replacement, old binding disappears, set detached_at, but attached_at remains; never make detached asset readable as draft. GC rechecks binding status, content delete/expiry and retention; cleanup crash orphan objects only within dedicated private bucket with age guard.
- I06 Story view not owner; expires by DB/server clock. Read at expiration exact boundary denies. `expires_at` computed from created timestamp in same insert, use timestamptz + interval '24 hours'.
- I07 lock conversation row for create message, membership change, next_seq, read cursor cap. Membership group has at least one admin while nonempty; direct exactly pair; group active size 1–20 after creation; creation 3–20. Retain left member row because FK messages; rejoin resets joined_seq and last_read_seq, never exposes previous interval. Reply same conversation and earlier seq, target visible to sender. Idempotency compare payload BEFORE allocating sequence after permission check, return existing if equal and visible; otherwise 409. Block/membership check under stable relevant user locks and conversation lock; avoid ordering inversion (users first, then conversation). For group add, lock all active members in stable order or serializable retry and revalidate membership snapshot; document lock protocol.
- I08 Notifications created in same tx; event_key includes logical action id or transition occurrence (not static pair forever); source_occurrence_id exact match source UUID occurrence (reset on relevant transition); dedupe retry; actor not recipient; post/comment FK consistency; state/permission checked for list + before WS. Outbox worker uses SELECT FOR UPDATE SKIP LOCKED with bounded batch; no plaintext secrets or content in payload; delivered_at means dispatch attempted to hub, not client acknowledgment; client refetch. Avoid duplicate notifications; outbox can duplicate event IDs safely.
- I09 reports target exactly one typed FK; verify live access on create, dedupe only OPEN; lock report for resolution, lock target for moderation and restoration; enforce allowed action/target map. Audit append-only via app role (no update/delete routes, DB grants if separate migration/runtime role). Do not log content in audit. Restore does not override deletion/archive.

## Storage / data lifecycle
PostgreSQL: business truth and event outbox. Redis: rate-limiter atomic INCR/expiry or Lua, presence TTL, ephemeral typing/throttle; no Redis copy of audience, friendship, messages or sessions. Go hub is in-process, local single backend replica; scale-out not scope. MinIO private media only, no public object URL. UI localStorage for theme only, React Query cache per session clear on logout/switch; no authoritative business data client-side. Deleted content soft keeps FK; hidden/expired filtered everywhere. Session revoked/expired GC after 30d; notification 90d; delivered outbox 7d; outbox failure retain and surface health. Report metadata and moderation audit retained until operator policy; bounded target_snapshot + report_media hold until 90d after closure, redact/remove via job; idempotency ledger 7d. Legal retention/compliance not claimed.

## Query plan and concurrency
- Feed candidate UNION (own, followed, group active, followed page) with dedup IDs and permission policy integrated SQL; use cursor, cap ranked candidate window (04). Aggregate counts and actor summary in bounded batch not N+1; filter actors blocked/suspended before aggregates. No count leakage via total. Query plans from fixtures; avoid applying expensive regex on entire table.
- Search `lower(column) LIKE '%' || escaped_q || '%'` parameterized; pg_trgm GIN; 2–80 chars, literal escaping `%_\\`; sort quantized similarity DESC + id with cursor snapshot (11); no search over private inaccessible rows. Vietnamese accent-insensitive not v1; accent-sensitive Unicode lowercase collations verified.
- Comments root cursor then separate replies endpoint; FK same post; messages cursor by seq, conversation list latest visible message and unread per user via SQL lateral/batch. Scope membership in SQL. `EXPLAIN (ANALYZE, BUFFERS)` on feed/search/inbox with seeded workload; record evidence. Do not add cache because a query is theoretically slow: measure first.
- Write transactions at READ COMMITTED with explicit row locks/unique constraint and bounded conflict retry. Use conditional update `WHERE version=expected`. Data integrity in DB first, service invariants where aggregate/cross-row not expressible. Integration tests real Postgres concurrent transactions, not mocked repository only.

## I10–I13 sau audit
- I10 `idempotency_keys` là ledger kỹ thuật với grain actor+method/route-template (bao gồm normalized path IDs trong request hash)+UUID key. Bảo vệ retry trong cùng transaction; result_id là định danh opaque của resource đã tạo (hoặc member user id), không FK đa đích và không authoritative business relation. Re-read current authorized response; không lưu JSON response nhạy cảm. Xem 11.
- I11 Snapshot của report không phải nguồn sự thật nội dung hiện tại; immutable cho đến retention redaction. `report_media` là quan hệ thật với asset; khóa report/asset khi ghi evidence, hold chặn GC; không clone file. Runtime user không có update/delete `moderation_actions`. Audit `restore` giữ report gốc và actor; trạng thái hide/suspend mới nhất theo target + thứ tự transaction, timestamp + UUID tie không được quyết định thứ tự commit sai: serialize bằng guard và dùng `action_seq` monotonic. 
- I12 DB CHECK/FK/UNIQUE ở baseline chỉ là điều kiện biểu diễn được; constraints aggregate như post attachments, parent root, same owner media, direct exact pair, group owner & structural admin, source notification và report target snapshot do transaction service giữ. Không sửa SQL trực tiếp bypass service trong runtime; seed dùng service hoặc fixture asserts toàn invariants.
- I13 Tất cả mutation nhạy cảm quyền dùng shared/exclusive advisory policy guard ở 11; local scale ưu tiên correctness. Read nhiều query phải dùng snapshot nhất quán. Khi test fault injection, rollback không để partial post, friendship, message sequence, notification, ledger, report, audit, outbox.

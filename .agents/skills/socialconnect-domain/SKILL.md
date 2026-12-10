---
name: socialconnect-domain
description: Design or modify SocialConnect business rules, relational data model, PostgreSQL migrations, authorization, concurrency, queries and REST contracts. Use before creating or changing tables, relationships, handlers, permission policies, group/page membership, messages, feed or media access, and during cross-domain database reviews. Combine with actual PostgreSQL integration tests and official version-specific documentation; do not substitute schema guesses for the project specification.
---
# Focused workflow v3
1. Use `python tools/context.py --slice ID --view rules` and `--view schema`; retrieve exact routes with `--route METHOD /path`. Read relevant canonical sections in 02/03/11; never skip BR12 or guard/ledger protocol.
2. Identify grain/identity/lifecycle/invariants; check real FK/UNIQUE/CHECK/transactions. Central policy for list/detail/count/search/WS, negative Alice/Bob/Carol tests.
3. Test SQL on disposable PostgreSQL, guard locks and races with synchronized barriers. Query plans for feed/search/inbox. Update migration, contracts, tests and ADR together; regenerate artifacts deliberately. Record blockers, never infer PASS.

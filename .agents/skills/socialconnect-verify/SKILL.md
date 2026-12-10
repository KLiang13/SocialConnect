---
name: socialconnect-verify
description: Execute SocialConnect phase gates, integration and end-to-end tests, privacy and concurrency regression, dependency checks, release verification and checkpoint recovery. Use after each phase, when tests fail, before marking features done, and for final acceptance or resuming interrupted Codex work. Combine shell and real test infrastructure with Playwright; report observed evidence honestly and never weaken tests to claim completion.
---
# Focused workflow v3
1. Use `python tools/context.py --slice ID --view test` to map routes, AC and risk; check actual state in docs/PROGRESS.md.
2. Run focused real unit/integration/contract/E2E assertions with isolated fixtures. Batch related tests, preserve error logs and exit code. Fix root cause; do not skip/relax checks.
3. Update small checkpoint with next slice and real evidence. P9 executes all final commands, fault/race/benchmark, clean-room and release evidence inventory. FAIL/BLOCKED if unexecuted or failed; no fake PASS.

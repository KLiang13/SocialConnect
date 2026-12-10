# Tools v3 — use only when they reduce work

Native shell, Go, Node/npm, Python, Docker Compose, SQL and Playwright CLI are the baseline. Optional external MCP requires actual user approval/availability; never a runtime dependency. Project-local skills in `.agents/skills/` are already bundled. Load only the one relevant to the current change, not all three each turn.

| Tool | Trigger | Fallback |
|---|---|---|
| Context7 | Unfamiliar API or dependency/version, one focused lookup | Official docs, installed types and tests |
| shadcn | Missing UI primitive; inspect only needed registry entry | Official registry/CLI and existing components |
| Playwright | Focused browser debugging, real visual/interaction evidence | Playwright CLI; unavailable browser marks E2E BLOCKED |
| Figma/GitHub | Only an actual user-provided design/remote and explicit task | Local HTML, tokens, Git diff |

Use `tools/context.py` and exact route lookups first. Don't pipe huge source/logs/screenshots into the model. Use search and bounded test output, persist full logs as evidence. Use `npm ci` after P0 chooses audited compatible versions and records lockfile; no `@latest` runtime deps. Verify image versions/digests before use. Candidate versions in starter were **not** verified online. Never auto-enable broad permissions, arbitrary filesystem/SQL-write MCP, deploy, or expose secrets. No mandatory agent fan-out. Optional configuration sample `.codex/config.example.toml` is not active; replace `PINNED_VERSION` with a verified exact version before enabling.

### Optional upstream references (from v2; recheck as needed)
- Codex customization: https://learn.chatgpt.com/docs/customization/overview
- Codex MCP: https://learn.chatgpt.com/docs/extend/mcp?surface=cli
- Context7: https://github.com/upstash/context7
- shadcn MCP: https://ui.shadcn.com/docs/mcp
- Playwright MCP: https://github.com/microsoft/playwright-mcp
- Figma: https://developers.figma.com/docs/figma-mcp-server/

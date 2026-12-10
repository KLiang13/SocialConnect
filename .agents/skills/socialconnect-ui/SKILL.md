---
name: socialconnect-ui
description: Implement and review SocialConnect frontend pages, responsive shell, design system, shadcn components, interactive states, accessibility and dark mode. Use for Next.js React TSX, CSS, forms, feeds, chats, story viewers, community screens, and visual or interaction QA. Combine the project reference and shadcn registry with Playwright browser checks; connect UI to real typed backend APIs, never replace required flows with mock data.
---
# Focused workflow v3
1. Use `python tools/context.py --slice ID --view ui` and exact API routes; read design tokens/components already available. Open reference HTML or screenshot only for the relevant surface.
2. Reuse UI primitives; optional shadcn only when a missing component is needed. Typed real API, pending/error/empty, safe auth cache generation, retry keys, optimistic rollback. No fake flows.
3. Run focused Playwright/axe tests on real synthetic sessions, responsive/keyboard/dark/zoom; collect relevant screenshots and assertions. Reuse results; final full visual gate remains required.

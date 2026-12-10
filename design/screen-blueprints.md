# Screen blueprints — v3 visual reference index

This is a visual implementation aid, not a second business spec. Use `docs/06-UI-UX.md` and `contracts/ui-actions.tsv` for complete interactions and permissions; `tokens.json` governs style. Home: existing `feed-reference.html` and previews. Other core screens: `screens-reference.html`. All sample content in references is synthetic, never production UI or seeded state. Keep visual components reusable and don't build a separate design system per screen.

| Surface | Reusable structure | Visual references |
|---|---|---|
| Profile | Cover + overlapping avatar, ProfileHeader, TabList, two-column content with InfoCard and PostCard | #profile |
| Messenger | ConversationList + ChatPane + shared Avatar/Composer/StatePanel; single-pane mobile | #messenger |
| Groups/Pages | Same CommunityHeader + PostCard/TabList; role-dependent controls; reuse shared form/dialog | #community |
| Settings | SettingsNav + FormCard + SessionRow, vertical mobile, consistent destructive confirmation | #settings |
| Admin | Responsive queue Table/Card + detail/immutable evidence/AuditList; no unrelated context | #admin |

Do not convert decorative references into dead buttons: actual runtime controls are rendered only when their API and permissions work. For loading, empty, offline, errors, no access, dialogs and responsive/a11y, use docs/06 and UI42–44. No new workflow introduced by these references.

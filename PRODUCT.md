# PRODUCT.md — ai-chat

## Purpose
**ai-chat** is a local-first, messenger-style workspace for developers who run dozens of concurrent AI coding sessions (starting with Claude Code, extensible to Codex and opencode) across terminal tabs and repositories. It answers one question immediately on return: *which sessions are waiting on me right now?*

## Audience & Usage Scene
- **Primary user**: Developer returning from meetings or context switches, scanning the left project tree to jump directly into the most urgent session, answer a multiple-choice question, approve a tool call, or queue a follow-up reply.
- **Teammates**: May run the all-in-one Desktop App or connect from GitHub Pages to a local Server Package via Passkey auth.
- **AI agents**: Inspect sessions, manage to-dos, and open views via CLI/MCP without ever replying or approving on the user's behalf.

## Surface Mode & Design Direction
- **Web App (`web/`)**: **Operate** mode. Calm, crisp, familiar messenger layout with restrained neutral surfaces, high-contrast typography, semantic state accents only where attention/status demands action, and bilingual `zh-TW` / `en` copy strictly aligned with `GLOSSARY.md`.
- **GitHub Pages (`docs/`)**: **Persuade / Read** mode. Clear installer comparison (Desktop App vs Server Package), live screenshots/video, architecture, developer handbook, and test coverage report.

## Non-Negotiable UX Invariants
- Messenger conversation geometry: user messages on the right, AI/tool/system messages on the left.
- Independent, orthogonal marks for `attention`, `unread`, and `hibernated` (never occluding each other).
- Zero text distortion during sidebar collapse transitions.
- IME-safe keyboard handling across all shortcuts (`Escape`, `ArrowUp`, `ArrowDown`, `Enter`).
- Drafts and queued messages persist across browser refresh and server restart.

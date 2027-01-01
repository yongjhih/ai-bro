# AGENTS.md — ai-chat Operating Rules

## Product Identity
- **ai-chat** is a **messenger** for managing concurrent AI coding sessions (starting with Claude Code, extensible to Codex, opencode, etc.).
- Left sidebar: projects, pinned/todo/snoozed tree, unread indicators, last activity timestamp, and attention state.
- Main pane: conversation view with user messages on the right and AI/tool/system messages on the left, plus URL routing, back/forward history, search, quote-reply, pinning, timeline, and usage analytics.
- It is **not** a dashboard, terminal emulator, or code editor.

## Non-Negotiable Safety & Privacy Rules
1. **Read-only on `~/.claude`**: NEVER create, modify, rename, lock, or delete any file under `~/.claude`. All ai-chat mutable state lives under `~/.ai-chat` (or `AI_CHAT_HOME`).
2. **Data stays local**: Conversation content never leaves the machine except over explicitly approved localhost connections.
3. **Never send wrong**: Before and after injecting input into a terminal (iTerm2, PTY, etc.), inspect the live terminal screen. If the state is ambiguous, STOP and report to the user instead of typing blindly.
4. **AI agent boundaries**: AI agents using MCP/CLI may inspect sessions, manage todos, and open views, but may **never** submit replies or approve permission prompts on the user's behalf.
5. **Graceful degradation**: Jira, `gh`, and Docker are optional. Missing tools must cleanly disable only their respective feature.
6. **Zero runtime dependencies for server & CLI**: `bin/` and `src/` must use Node.js built-ins only (`node:*`). No `node_modules` required to run `ai-chat`.
7. **Single terminology**: Use only the canonical names in `GLOSSARY.md` across code, CLI, API, Web UI (zh-TW & en), MCP, and Docs. Renaming a session updates its `title` directly — never invent secondary codenames/aliases.

## Pitfalls Explicitly Avoided
- **Hibernation indicator**: Never replace or hide a session's `attention` or `unread` indicator with a hibernation ring/badge; render hibernation as a separate orthogonal indicator.
- **Sidebar collapse transition**: Never animate `transform: scaleX()` or width transitions that distort/squish text; animate layout/translate cleanly and verify intermediate frames in a real browser.
- **Detached server daemon**: When starting or restarting `ai-chat serve`, always spawn it fully detached (`detached: true`, stdio redirected to log files, `child.unref()`) so it outlives agent subshells. Ask the user before restarting **only** if a session is currently mid-turn (`running`).
- **IME composition safety**: All keyboard shortcuts (especially `Escape`, `ArrowUp`, `ArrowDown`, `Enter`) MUST ignore events during IME composition (`e.isComposing || e.keyCode === 229`) and immediately post-composition.
- **Clear installer comparison**: Always explain who should install the **Desktop App** vs the **Server Package**.

## Collaboration & Delivery Workflow
- **PR-first**: After initial `main` bootstrap, every change goes through a feature branch and Pull Request. Once CI checks pass, merge directly without asking.
- **Docs in sync**: Whenever a feature is added or changed, update the GitHub Pages site (`docs/`) in the same PR or immediately following.
- **Browser verification**: Inspect every UI change in a real browser before marking complete.
- **Secret scanning**: Run `gitleaks` via pre-commit hook and GitHub Actions CI on every commit and PR.

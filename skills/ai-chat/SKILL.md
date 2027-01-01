---
name: ai-chat
description: Inspect concurrent AI coding sessions (Claude Code, Codex, Antigravity, opencode), triage waiting/unread conversations, manage workspace to-dos, and open views in ai-chat via CLI or MCP.
---

# ai-chat Agent Skill

Use `ai-chat` when the user wants to check which AI coding sessions are waiting on them, search past transcripts, review token/cost usage, manage workspace to-dos, or jump to a specific conversation view.

## Non-Negotiable Safety Boundaries

1. **Never reply or approve on the user's behalf**: AI agents may inspect sessions, rename/organize to-dos, and open views (`ai-chat open <sessionId>` or MCP `open_view`), but must **never** submit conversation replies or approve permission prompts for the human user.
2. **Read-only on `~/.claude`, `~/.codex`, `~/.gemini`**: Never modify transcript directories directly. All `ai-chat` state lives under `~/.ai-chat`.
3. **Detached server restarts**: When restarting `ai-chat serve`, always use `ai-chat serve --restart` (which spawns a fully detached daemon and refuses to restart if sessions are mid-turn unless the user approves `--force`).

## Common CLI Commands

```bash
# Check which sessions are waiting for input or approval
ai-chat list --waiting

# Check unread sessions
ai-chat list --unread --json

# Inspect a session transcript tail
ai-chat show <sessionId> --tail 25

# Search across all sessions or a single session
ai-chat search "<query>" [--session <id>]

# Check token and USD cost usage (auto-detects subscription/API/cloud/gateway)
ai-chat usage [--session <id>]

# Add or complete a workspace to-do
ai-chat todo add "<title>" [--project <path>]
ai-chat todo list
ai-chat todo done <id>

# Open a session in the user's browser
ai-chat open <sessionId>

# Start MCP server (pure stdio or web-connected)
ai-chat mcp
ai-chat mcp --with-web
```

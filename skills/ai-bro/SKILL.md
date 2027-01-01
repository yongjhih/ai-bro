---
name: ai-bro
description: Inspect concurrent AI coding sessions (Claude Code, Codex, Antigravity, opencode), triage waiting/unread conversations, manage workspace to-dos, and open views in ai-bro via CLI or MCP.
---

# ai-bro Agent Skill

Use `ai-bro` when the user wants to check which AI coding sessions are waiting on them, search past transcripts, review token/cost usage, manage workspace to-dos, or jump to a specific conversation view.

## Non-Negotiable Safety Boundaries

1. **Never reply or approve on the user's behalf**: AI agents may inspect sessions, rename/organize to-dos, and open views (`ai-bro open <sessionId>` or MCP `open_view`), but must **never** submit conversation replies or approve permission prompts for the human user.
2. **Read-only on `~/.claude`, `~/.codex`, `~/.gemini`**: Never modify transcript directories directly. All `ai-bro` state lives under `~/.ai-bro`.
3. **Detached server restarts**: When restarting `ai-bro serve`, always use `ai-bro serve --restart` (which spawns a fully detached daemon and refuses to restart if sessions are mid-turn unless the user approves `--force`).

## Common CLI Commands

```bash
# Check which sessions are waiting for input or approval
ai-bro list --waiting

# Check unread sessions
ai-bro list --unread --json

# Inspect a session transcript tail
ai-bro show <sessionId> --tail 25

# Search across all sessions or a single session
ai-bro search "<query>" [--session <id>]

# Check token and USD cost usage (auto-detects subscription/API/cloud/gateway)
ai-bro usage [--session <id>]

# Add or complete a workspace to-do
ai-bro todo add "<title>" [--project <path>]
ai-bro todo list
ai-bro todo done <id>

# Open a session in the user's browser
ai-bro open <sessionId>

# Start MCP server (pure stdio or web-connected)
ai-bro mcp
ai-bro mcp --with-web
```

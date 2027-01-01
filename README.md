# ai-bro

[![Coverage](https://yongjhih.github.io/ai-bro/covpages/badge.svg)](https://yongjhih.github.io/ai-bro/covpages/)
[![MCP Pages: Connect](https://img.shields.io/badge/MCP%20Pages-Connect-238636?logo=github&logoColor=white)](https://yongjhih.github.io/ai-proxy/dashboard#add-url=https%3A%2F%2Fyongjhih.github.io%2Fai-bro%2Fmcp)

**ai-bro** is a local-first, messenger-style companion for managing dozens of concurrent AI coding sessions (**Claude Code**, **Antigravity (`agy`)**, **Codex**, and **opencode**) across macOS, Linux, and Windows.

- **Website & Live `/app`**: [https://yongjhih.github.io/ai-bro/](https://yongjhih.github.io/ai-bro/) · [Open `/app`](https://yongjhih.github.io/ai-bro/app/)
- **MCP Pages**: [https://yongjhih.github.io/ai-bro/mcp.html](https://yongjhih.github.io/ai-bro/mcp.html)
- **Test Coverage (`covpages`)**: [https://yongjhih.github.io/ai-bro/covpages/](https://yongjhih.github.io/ai-bro/covpages/)

## Supported AI Coding Tools (Strictly Read-Only on Transcripts)

| Tool / Adapter | Read-Only Source | Status, Timeline & Search | Billing / Usage | Reply & Control |
| --- | --- | --- | --- | --- |
| **Claude Code** (`claude-code`) | `~/.claude/projects`, `~/.claude/sessions` | Live iTerm2 / background / ended, `AskUserQuestion` options, approval detection | Auto-detects subscription / API key / Bedrock / Vertex / Foundry / Gateway | Screen-verified iTerm2 delivery, persistent queue, `claude --resume`, jump to tab, hibernate & wake |
| **Antigravity (`agy`)** (`agy`) | `~/.gemini/antigravity-cli/brain/*/transcript_full.jsonl` | Automatic discovery, project grouping, running / needs-input / idle classification, tool trace & search | Plan metadata & timeline | Unified Messenger view, rename, pin, snooze, to-dos & MCP inspection |
| **Codex** (`codex`) | `~/.codex/sessions/**/*.jsonl` | Session metadata, git branch, turns, search & timeline | Token counts + subscription / API / Gateway detection | Replies via `codex exec resume` |
| **opencode** (`opencode`) | `~/.local/share/opencode/storage/session` | Auto-discovered when installed; degrades cleanly when absent | Basic metadata | Unified tree, search & to-do linking |

> All transcript directories above are **strictly read-only**. `ai-bro` writes mutable state only under `~/.ai-bro` (or `AI_BRO_HOME`).

## Which Package Should You Install?

| Package | Who It Is For | What You Get |
| --- | --- | --- |
| **Desktop App（桌面版）** | Everyday users who want a single click to launch both the local server and Messenger UI. | Bundled local server + automatic launcher + signed checksums (`scripts/codesign-macos.sh` for Apple Developer ID). |
| **Server Package（伺服器套件）** | Developers who connect via GitHub Pages `/app` (with automatic local popup + Passkey), CLI, MCP, Docker, or `.devcontainer`. | Zero-runtime-dependency Node server & CLI + local Web UI + dual-mode MCP + SHA-256 & GitHub Build Attestation. |

## Quick Start (`ai-bro serve` Modes)

```bash
# 1. Default: start local server + WebApp on port 3847 and open browser automatically
node bin/ai-bro.js serve --daemon

# 2. Separate WebApp port (API on 3847, WebApp on 3848 with transparent API/SSE proxy)
node bin/ai-bro.js serve --daemon --port 3847 --web-port 3848

# 3. API service only (no local WebApp, no browser auto-open — pair with GitHub Pages /app, CLI, or MCP)
node bin/ai-bro.js serve --daemon --no-web
# (alias: --api-only; built-in local /authorize popup still opens automatically for Passkey consent!)

# 4. Prevent auto-opening browser in normal mode
node bin/ai-bro.js serve --daemon --no-open

# List sessions waiting for your reply or approval (across Claude Code, agy, Codex, opencode)
node bin/ai-bro.js list --waiting

# Hibernate idle sessions (closes their terminal tabs to save RAM) and view/restore from log
node bin/ai-bro.js hibernate --idle
node bin/ai-bro.js hibernate --log
node bin/ai-bro.js wake <sessionId>

# Run dual-mode MCP server (pure stdio or web-connected)
node bin/ai-bro.js mcp
node bin/ai-bro.js mcp --with-web
```

When connecting from `https://yongjhih.github.io/ai-bro/app/`, `ai-bro serve` automatically opens a local authorization screen with a 6-digit verification code and triggers WebAuthn Passkey login — **no manual CLI approval command required**.

## Development Environments
- **`.devcontainer/`**: Ready-to-open container with Node 22, `gitleaks`, and read-only `~/.claude` mount.
- **`.devsandbox`**: Permission sandbox manifest enforcing read-only access on transcript directories (`~/.claude`, `~/.codex`, `~/.gemini/antigravity-cli/brain`, `~/.local/share/opencode`).
- **`Dockerfile`**: Zero-dep runtime container for self-hosted/local execution.

See [GLOSSARY.md](./GLOSSARY.md) for canonical terminology and [AGENTS.md](./AGENTS.md) for safety & collaboration rules.

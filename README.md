# ai-chat

[![Coverage](https://yongjhih.github.io/ai-chat/covpages/badge.svg)](https://yongjhih.github.io/ai-chat/covpages/)
[![MCP Pages: Connect](https://img.shields.io/badge/MCP%20Pages-Connect-238636?logo=github&logoColor=white)](https://yongjhih.github.io/ai-proxy/dashboard#add-url=https%3A%2F%2Fyongjhih.github.io%2Fai-chat%2Fmcp)

**ai-chat** is a local-first, messenger-style companion for managing dozens of concurrent AI coding sessions (**Claude Code**, **Antigravity (`agy`)**, **Codex**, and **opencode**) across macOS, Linux, and Windows.

- **Website & Live `/app`**: [https://yongjhih.github.io/ai-chat/](https://yongjhih.github.io/ai-chat/) · [Open `/app`](https://yongjhih.github.io/ai-chat/app/)
- **MCP Pages**: [https://yongjhih.github.io/ai-chat/mcp.html](https://yongjhih.github.io/ai-chat/mcp.html)
- **Test Coverage (`covpages`)**: [https://yongjhih.github.io/ai-chat/covpages/](https://yongjhih.github.io/ai-chat/covpages/)

## Supported AI Coding Tools (Strictly Read-Only on Transcripts)

| Tool / Adapter | Read-Only Source | Status, Timeline & Search | Billing / Usage | Reply & Control |
| --- | --- | --- | --- | --- |
| **Claude Code** (`claude-code`) | `~/.claude/projects`, `~/.claude/sessions` | Live iTerm2 / background / ended, `AskUserQuestion` options, approval detection | Auto-detects subscription / API key / Bedrock / Vertex / Foundry / Gateway | Screen-verified iTerm2 delivery, persistent queue, headless `claude --resume -p`, jump to tab, hibernate & wake |
| **Antigravity (`agy`)** (`agy`) | `~/.gemini/antigravity-cli/brain/*/transcript_full.jsonl` | Live terminal/RAM detection, project grouping, subagent nesting, in-session incremental search | Plan metadata & charts | Headless `agy --conversation -p` delivery (auto-restores terminal `-i` on fallback), inline new chat, hibernate/wake, attachment & link extraction |
| **Codex** (`codex`) | `~/.codex/sessions/**/*.jsonl` | Session metadata, git branch, turns, search & usage charts | Token counts + subscription / API / Gateway detection | Headless replies via `codex exec resume` |
| **opencode** (`opencode`) | `~/.local/share/opencode/storage/session` | Auto-discovered when installed; degrades cleanly when absent | Basic metadata | Headless `opencode run --session`, unified tree, search & to-do linking |

> All transcript directories above are **strictly read-only**. `ai-chat` writes mutable state only under `~/.ai-chat` (or `AI_CHAT_HOME`).

## Which Package Should You Install?

| Package | Who It Is For | What You Get |
| --- | --- | --- |
| **Desktop App（桌面版 macOS `.dmg`）** · [Download Release](https://github.com/yongjhih/ai-chat/releases/latest) | Everyday users who want a single click to launch both the local server and Messenger UI without installing Node.js. | Native Swift + `WKWebView` app (`ai-chat.app`) + menu bar icon + bundled standalone Node.js & zero-dep local server (`--lan --tls`) + `codesign` signature + SHA-256 & GitHub Sigstore Attestation (supports Apple Developer ID notarization via `scripts/codesign-macos.sh`). |
| **Server Package（伺服器套件 `.tar.gz`）** · [Download Release](https://github.com/yongjhih/ai-chat/releases/latest) | Developers who connect via GitHub Pages `/app` (with automatic local popup + Passkey), CLI, MCP, Docker, or `.devcontainer`. | Zero-runtime-dependency Node server & CLI + local Web UI + dual-mode MCP + SHA-256 & GitHub Sigstore Attestation. |

### Verify Signed Releases

```bash
shasum -a 256 -c SHA256SUMS.txt
gh attestation verify ai-chat-desktop-*.dmg --owner yongjhih
gh attestation verify ai-chat-server-*.tar.gz --owner yongjhih
codesign --verify --deep --strict /Applications/ai-chat.app
```

Build locally on macOS: `npm run package:dmg` (set `APPLE_SIGNING_IDENTITY` & `APPLE_NOTARY_PROFILE` for Apple Developer ID notarization).

## Quick Start (`ai-chat serve` Modes)

```bash
# 1. Default: start local server + WebApp on port 3847 and open browser automatically
node bin/ai-chat.js serve --daemon

# 1b. LAN + dual-protocol HTTP/HTTPS mode (same port serves both warning-free http://localhost and https://<LAN_IP> via mkcert or 2-tier Local Root CA)
node bin/ai-chat.js serve --lan --tls --daemon
# Optional: trust the local Root CA on macOS/Windows to remove HTTPS browser warnings, or pass custom --tls-cert / --tls-key
node bin/ai-chat.js tls trust

# 2. Separate WebApp port (API on 3847, WebApp on 3848 with transparent API/SSE proxy)
node bin/ai-chat.js serve --daemon --port 3847 --web-port 3848

# 3. API service only (no local WebApp, no browser auto-open — pair with GitHub Pages /app, CLI, or MCP)
node bin/ai-chat.js serve --daemon --no-web
# (alias: --api-only; built-in local /authorize popup still opens automatically for Passkey consent!)

# 4. Prevent auto-opening browser in normal mode
node bin/ai-chat.js serve --daemon --no-open

# List sessions waiting for your reply or approval (across Claude Code, agy, Codex, opencode)
node bin/ai-chat.js list --waiting

# Hibernate idle sessions (closes their terminal tabs to save RAM) and view/restore from log
node bin/ai-chat.js hibernate --idle
node bin/ai-chat.js hibernate --log
node bin/ai-chat.js wake <sessionId>

# Run dual-mode MCP server (pure stdio or web-connected)
node bin/ai-chat.js mcp
node bin/ai-chat.js mcp --with-web
```

When connecting from `https://yongjhih.github.io/ai-chat/app/`, `ai-chat serve` automatically opens a local authorization screen with a 6-digit verification code and triggers WebAuthn Passkey login — **no manual CLI approval command required**. Local owners can inspect recent authorization requests, revoke any active client session, Passkey, or origin immediately (via UI or `ai-chat auth revoke` / `revoke-all`), and enforce anti-spam cooldowns or permanent (`forever`) blocks.

## Highlights
- **Remote Phone Control for Local AI Agents (Built-in HTTPS + QR Code)**: Run `ai-chat serve --lan --tls --daemon` on your workstation (auto-detects `mkcert` or generates a local ECDSA P-256 X.509 SAN cert cached under `~/.ai-chat/tls/`, or pass `--tls-cert`/`--tls-key`) and scan the Phone QR Code in **Authorized Clients** (or open [GitHub Pages `/app`](https://yongjhih.github.io/ai-chat/app/) directly)—no mobile app install or cloud relay required. `/app` prioritizes HTTPS LAN discovery, displays a Messenger preview shell with a Wi-Fi/Bluetooth-style nearby server scanner, live `Auto-requested` status, and client device/IP identity; local owners can download the CA cert (`/api/tls/ca.pem`), choose `Ask locally` vs `Auto-allow LAN devices` in Preferences, and control Claude Code, Antigravity, Codex, and opencode straight from a phone.
- **Interactive `/model` & Built-in Skill Popup**: Type `/` (or tap the `/` Commands button above the composer on mobile/desktop) for an IME-safe slash command palette featuring live interactive sub-pickers for `/model`, `/mode`, and `/theme`, quick session actions (`/search`, `/usage`, `/rename`, `/hibernate`, `/wake`, `/stop`, `/terminal`), adapter-aware built-in commands (`/compact`, `/plan`, `/review`, `/code-review`, etc.), and read-only auto-discovered local/project skills (`GET /api/skills`).
- **Inline New Conversation & Composer Controls**: Start new threads directly in the Messenger pane without modals (project `+` or global defaults configurable in Preferences), switch Model & Permission Mode right above the composer, quote attached files/PRs/issues/repos/links/pinned messages straight from the right-side inspector into the composer in one click, and choose `Enter` or `Shift+Enter` to send.
- **Power-User Editing & Zero Loss**: Auto-growing multiline composer with configurable max height (`100–500 px` in Preferences), IME-safe GNU Readline & Vim mode (defaults to Insert; `Escape` enters Normal), in-place ` ``` ` & `` `inline` `` highlighting, reliable drag-and-drop & paste file uploads with persisted draft attachments, and instant optimistic outbound bubbles.
- **Responsive Across Phone, Foldable, Tablet & Desktop**: Adapts seamlessly from single-pane iOS/Android Messenger navigation (`< 640px`, floating translucent bottom navigation capsule dock for Sessions / Search / Usage / AI Chat that auto-hides inside open threads, `100dvh`, `viewport-fit=cover` safe-area insets, no iOS input zoom) to hinge-aware dual-pane unfolded foldables (`@media (horizontal-viewport-segments: 2)`), smart split-pane tablets (`640–1023px`) with a slide-over inspector drawer, and full 3-pane resizable desktop workspaces (`>= 1024px`).
- **Messenger Chat Themes & Session Avatars**: Choose from 8 curated Light & Dark chat window themes per conversation (plus configurable default theme in Preferences), with automatic deterministic per-session avatars and companion names across sidebar & chat bubbles (each independently toggleable in Preferences).
- **Bottom Status Bar & 4-Language i18n**: Live connection status, waiting/working/hibernated counts, total token & cost summary, Authorized Clients manager, and Preferences supporting `zh-TW`, `en`, `ja`, and `ko`.

## Development Environments
- **`.devcontainer/`**: Ready-to-open container with Node 22, `gitleaks`, and read-only `~/.claude` mount.
- **`.devsandbox`**: Permission sandbox manifest enforcing read-only access on transcript directories (`~/.claude`, `~/.codex`, `~/.gemini/antigravity-cli/brain`, `~/.local/share/opencode`).
- **`Dockerfile`**: Zero-dep runtime container for self-hosted/local execution.

See [GLOSSARY.md](./GLOSSARY.md) for canonical terminology and [AGENTS.md](./AGENTS.md) for safety & collaboration rules.

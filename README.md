# ai-bro

[![Coverage](https://yongjhih.github.io/ai-bro/covpages/badge.svg)](https://yongjhih.github.io/ai-bro/covpages/)
[![MCP Pages: Connect](https://img.shields.io/badge/MCP%20Pages-Connect-238636?logo=github&logoColor=white)](https://yongjhih.github.io/ai-proxy/dashboard#add-url=https%3A%2F%2Fyongjhih.github.io%2Fai-bro%2Fmcp)

**ai-bro** is a local-first, messenger-style companion for managing dozens of concurrent AI coding sessions (**Claude Code**, **Codex**, **Antigravity (`agy`)**, and **opencode**) across macOS, Linux, and Windows.

- **Website & Live `/app`**: [https://yongjhih.github.io/ai-bro/](https://yongjhih.github.io/ai-bro/) · [Open `/app`](https://yongjhih.github.io/ai-bro/app/)
- **MCP Pages**: [https://yongjhih.github.io/ai-bro/mcp.html](https://yongjhih.github.io/ai-bro/mcp.html)
- **Test Coverage (`covpages`)**: [https://yongjhih.github.io/ai-bro/covpages/](https://yongjhih.github.io/ai-bro/covpages/)

## Which Package Should You Install?

| Package | Who It Is For | What You Get |
| --- | --- | --- |
| **Desktop App（桌面版）** | Everyday users who want a single click to launch both the local server and Messenger UI. | Bundled local server + automatic launcher + signed checksums (`scripts/codesign-macos.sh` for Apple Developer ID). |
| **Server Package（伺服器套件）** | Developers who connect via GitHub Pages `/app` (with Passkey), CLI, MCP, Docker, or `.devcontainer`. | Zero-runtime-dependency Node server & CLI + local Web UI + dual-mode MCP + SHA-256 & GitHub Build Attestation. |

## Quick Start

```bash
# Start detached local server (zero runtime dependencies)
node bin/ai-bro.js serve --daemon

# List sessions waiting for your reply or approval
node bin/ai-bro.js list --waiting

# Approve GitHub Pages /app to connect to localhost via Passkey
node bin/ai-bro.js auth approve https://yongjhih.github.io

# Run dual-mode MCP server (pure stdio or web-connected)
node bin/ai-bro.js mcp
node bin/ai-bro.js mcp --with-web
```

## Development Environments
- **`.devcontainer/`**: Ready-to-open container with Node 22, `gitleaks`, and read-only `~/.claude` mount.
- **`.devsandbox`**: Permission sandbox manifest enforcing read-only access on transcript directories (`~/.claude`, `~/.codex`, `~/.gemini/antigravity-cli/brain`).
- **`Dockerfile`**: Zero-dep runtime container for self-hosted/local execution.

See [GLOSSARY.md](./GLOSSARY.md) for canonical terminology and [AGENTS.md](./AGENTS.md) for safety & collaboration rules.

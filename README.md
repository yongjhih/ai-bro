# ai-bro

**ai-bro** is a local-first, messenger-style companion for managing dozens of concurrent AI coding sessions (starting with Claude Code, designed for Codex, opencode, and beyond).

- **Messenger UX**: Left project/session tree with independent **Attention** and **Unread** marks; right conversation pane with user bubbles on the right, AI/tool events on the left, URL history, search, quote-reply, pinning, timeline, and token/cost usage.
- **Zero-friction discovery**: Keep starting Claude Code the way you already do — live iTerm2 tabs, background runs, and ended sessions all appear automatically.
- **Safe local-first design**: Strictly read-only on `~/.claude`. Conversation data stays on your machine. Terminal screen verification before and after sending input.
- **Zero-dependency Node server & CLI**: Runs on Node.js built-ins alone.

See [GLOSSARY.md](./GLOSSARY.md) for canonical terminology and [AGENTS.md](./AGENTS.md) for project rules.

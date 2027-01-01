# GLOSSARY.md — Canonical Terminology

Every concept in **ai-chat** has exactly one canonical English identifier, one English UI label, and one Traditional Chinese UI label. Use these consistently across code, API, CLI, Web UI, MCP tools, and GitHub Pages.

| Canonical Key | English Label | Traditional Chinese (繁體中文) | Definition |
| --- | --- | --- | --- |
| `session` | Session | 對話 | A single AI coding conversation (live in iTerm2, background, or ended). |
| `project` | Project | 專案 | A working directory / git repository grouping sessions and workspace items in the left tree. |
| `title` | Title | 名稱 | The display name of a session. User edits update `title` directly (via "Rename" / 「重新命名」); never create a second alias/codename field. |
| `attention` | Attention | 狀態 | What the session needs from the user: `needs_input` (Waiting for reply / 等待回覆), `needs_approval` (Waiting for approval / 等待批准), `running` (Working / 執行中), `idle` (Idle / 閒置), `ended` (Ended / 已結束), `error` (Error / 錯誤). |
| `unread` | Unread | 未讀 | Independent boolean marker showing whether new activity has not been viewed. Separate from `attention`; auto-tracked and manually toggleable. |
| `hibernated` | Hibernated | 已休眠 | Orthogonal memory-saving state where an idle session's AI process (and optionally its terminal tab) was safely closed and can be restored anytime. Never hides `attention` or `unread`. |
| `hibernation_log` | Hibernation log | 休眠紀錄 | Persistent history of hibernated/closed terminals allowing one-click recall and restoration back into the original window. |
| `delivery` | Delivery status | 送訊進度 | Per-message lifecycle: `sending` (Sending / 送出中), `queued` (Queued / 排隊中), `delivered` (Delivered / 已送達), `read_by_ai` (Read by AI / AI 已讀), `failed` (Failed / 送出失敗). |
| `quote` | Quote | 引用 | Referencing a prior message when replying. |
| `pinned` | Pinned | 釘選 | Marked to stay at the top of its project or list. |
| `todo` | To-do | 待辦 | Action item stored in the same tree as sessions, optionally linked to Jira or GitHub. |
| `snoozed` | Snoozed | 擱置 | Temporarily deferred session or to-do hidden from urgent focus until a chosen time or manual wake. |
| `timeline` | Timeline | 時間軸 | Chronological view of key events, turns, approvals, and state changes (per-session and global). |
| `usage` | Usage | 用量 | Token counts (input, output, cache read/write) and estimated cost (per-session and global), auto-detecting billing mode (`subscription`, `api_key`, `cloud`, `gateway`). |
| `adapter` | Adapter | 工具轉接器 | Pluggable backend boundary separating transcript reading, state classification, message delivery, and controls (`claude-code`, future `codex`, `opencode`). |
| `origin_grant` | Origin access | 跨站授權 | Local approval + WebAuthn Passkey session allowing an external web origin (e.g., GitHub Pages) to connect to local `ai-chat serve`. |
| `desktop_app` | Desktop App | 桌面版 | All-in-one app for everyday users: launches the local server and opens the interface automatically. |
| `server_package` | Server Package | 伺服器套件 | Standalone Node server + CLI package for users who prefer connecting from GitHub Pages, CLI, or MCP. |

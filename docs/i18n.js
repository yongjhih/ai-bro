(() => {
  const SUPPORTED = ['zh-TW', 'en', 'ja', 'ko'];
  const STORAGE_KEY = 'ai-chat:pages-locale';

  const DICT = {
    'zh-TW': {
      'meta.title.index': 'ai-chat — 專為並行 AI 寫程式對話打造的通訊軟體',
      'meta.title.arch': '技術架構 — ai-chat',
      'meta.title.handbook': '開發手冊 — ai-chat',
      'nav.intro': '介紹',
      'nav.app': '開啟 /app',
      'nav.arch': '技術架構',
      'nav.handbook': '開發手冊',
      'nav.coverage': '測試覆蓋率',
      'nav.mcp': 'MCP Page',
      'hero.h1': '一打開就知道，哪幾個 AI 正在等你。',
      'hero.lead':
        '<strong>ai-chat</strong> 是專為同時開著數十個 Claude Code、Codex、Antigravity（<code>agy</code>）與 opencode 對話打造的本機優先通訊軟體。左邊是專案與對話樹，有獨立的「狀態」與「未讀」標記；右邊直接回覆、回答選擇題、批准權限、排隊送訊與休眠喚醒，不需要在幾十個終端機分頁裡盲找。',
      'hero.cta.app': '開啟 Web Messenger（/app）',
      'hero.cta.install': '選擇安裝方案',
      'hero.demo.desktop': '電腦版實機錄屏（Desktop）',
      'hero.demo.mobile': '手機版實機錄屏（Mobile）',
      'remote.h2': '亮點：打開手機瀏覽器，遠端操作本機 AI Agent',
      'remote.lead':
        '不用額外裝 App，也不用把程式碼上傳到雲端。在電腦執行 <code>ai-chat serve --lan --tls --daemon</code> 即可自動啟用本機 HTTPS 憑證，於「授權管理」產生手機掃碼 QR Code，手機開啟 <a href="./app/"><code>/app</code></a> 就能像 Wi-Fi／藍牙一樣自動掃描並以 Passkey 安全連線——離開座位或開會空檔，直接從手機回覆 Claude Code / Antigravity / Codex、回答選擇題、批准權限、發起新對話，資料全程留在你自己的電腦裡。',
      'tools.h2': '跨工具統一收斂：不只 Claude Code，也支援 agy、Codex 與 opencode',
      'tools.th.tool': '工具',
      'tools.th.source': '唯讀資料來源',
      'tools.th.live': '即時功能',
      'tools.th.reply': '互動與回覆',
      'tools.claude.live': 'iTerm2／背景／已結束自動辨識、選擇題與權限批准偵測、自動計費偵測',
      'tools.claude.reply':
        '送前送後畫面驗證、持久化排隊、休眠無頭 <code>claude --resume -p</code>、一鍵跳分頁、休眠與喚醒回原分頁',
      'tools.agy.live': '自動歸類專案、即時偵測執行中終端與記憶體佔用、子代理收折與單對話增量搜尋',
      'tools.agy.reply':
        '無頭 <code>agy --conversation -p</code> 掛上送訊（失敗自動恢復終端 <code>-i</code>）、免彈窗開新對話、一鍵休眠關閉閒置終端與喚醒復原、自動提取附件／連結並一鍵引用至輸入框',
      'tools.codex.live': '專案與 Git 分支、對話歷史、Token 統計、搜尋與用量圖表',
      'tools.codex.reply': '透過 <code>codex exec resume</code> 無頭延續對話',
      'tools.opencode.live': '有安裝自動偵測，未安裝零干擾優雅降級',
      'tools.opencode.reply': '透過 <code>opencode run --session</code> 送訊、統一專案樹整理與搜尋',
      'tools.grok.live': '內建 Grok CLI（未安裝零干擾），並支援免改核心的宣告式 JSON 與 ESM 外掛擴充任何新 Agent',
      'tools.grok.reply': '透過 <code>GET /api/adapters</code> 自動同步模型與啟動指令，新對話與設定頁即插即用',
      'install.h2': '桌面版 vs 伺服器套件：我該裝哪一個？',
      'install.th.plan': '方案',
      'install.th.who': '適合對象',
      'install.th.what': '包含內容',
      'install.th.start': '啟動方式',
      'install.desktop.name': '<strong>桌面版（macOS <code>.dmg</code>）</strong> · <a href="https://github.com/yongjhih/ai-chat/releases/latest">下載 Release</a>',
      'install.desktop.who': '一般使用者：不想開終端機指令，希望雙擊就啟動並開始回覆對話。',
      'install.desktop.what': '原生 Swift + WKWebView 視窗＋選單列圖示＋內建獨立官方 Node.js 執行期與零依賴 Server＋codesign 簽章、SHA-256 與 GitHub Build Attestation 驗證。',
      'install.desktop.start': '拖進 <code>Applications</code> 並雙擊 <code>ai-chat.app</code> 即自動啟動本機 Server（含區網 HTTPS）與介面。',
      'install.server.name': '<strong>伺服器套件（<code>.tar.gz</code>）</strong> · <a href="https://github.com/yongjhih/ai-chat/releases/latest">下載 Release</a>',
      'install.server.who':
        '開發者與進階同事：想從本頁 <a href="./app/">/app</a> 經由 Passkey 連回本機，或搭配 CLI / MCP / Docker / <code>.devcontainer</code> 使用。',
      'install.server.what':
        '零執行期依賴 Node Server + CLI + 內建網頁 + 雙模式 MCP + SHA-256 &amp; GitHub Attestation 驗證。',
      'install.server.start': '<code>ai-chat serve --daemon</code>（支援 macOS / Linux / Windows）。',
      'shots.h2': '電腦與手機實機畫面特色',
      'shots.desktop.h3': '電腦版特色（Desktop / Tablet / Foldable）',
      'shots.desktop.sub': '多工具統一專案樹、獨立狀態／未讀／休眠標記、rejson 遞迴展開、一鍵引用與用量圖表',
      'shots.d1.title': '通訊軟體主介面 & 右側資源欄',
      'shots.d1.desc': '獨立呈現「待處理／未讀／已休眠」、子代理自動收折、專屬頭像與選擇題互動，右側一覽提及 PR、連結並支援一鍵引用。',
      'shots.d2.title': '/model 互動指令彈窗 & rejson 自動解碼',
      'shots.d2.desc': '輸入 / 即彈出 /model、/mode 與本機已安裝技能補全；巢狀 JSON／JWT／Base64 自動以 rejson 樹狀展開。',
      'shots.d3.title': '即時用量圖表 & 自動計費辨識',
      'shots.d3.desc': '自動判斷訂閱／API Key／雲端／企業閘道，呈現每日 Token 與花費趨勢、快取命中比例與模型分佈。',
      'shots.mobile.h3': '手機版特色（iPhone / Android 響應式 FB Messenger 體驗）',
      'shots.mobile.sub': '底部懸浮導覽膠囊、全寬清單 ↔ 對話切換、即時篩選與進階搜尋、無橫向捲動與全高滑出抽屜',
      'shots.m1.title': '手機全寬對話清單',
      'shots.m1.desc': '一打開即見 Claude Code、agy、Codex 所有對話與待辦，搭配底部懸浮導覽膠囊與「最近／專案」獨立切換，快速篩選並一鍵進入進階搜尋。',
      'shots.m2.title': '無橫向溢位對話與單手輸入列',
      'shots.m2.desc': '精簡頂部標題與狀態副標、長網址／程式碼自動換行鎖定不左右滑動，直接點擊回覆選擇題或切換模型。',
      'shots.m3.title': '滑出式資源抽屜 & 一鍵引用',
      'shots.m3.desc': '點擊頂部計數角標展開全高抽屜，隨時檢視附件、PR、連結與單對話用量，點擊 Quote 自動回填輸入框。',
      'safety.h2': '核心設計與不可妥協的安全底線',
      'safety.1.h3': '寧可不送，也不要送錯；休眠也能無頭續聊',
      'safety.1.p':
        '打字進 iTerm2 前後都會讀取並判定終端畫面；狀態不明確就立即停止並回報。休眠或已結束的對話可透過 <code>claude --resume -p</code>／<code>agy --conversation -p</code> 無頭掛上送訊（不需重開終端），若無頭失敗則自動恢復終端避免漏訊。編輯中的排隊訊息會立即暫緩並內部脫離送訊隊伍（避免誤送未改完的內容，也不阻塞後方訊息），並支援手動暫緩與一鍵恢復排隊；草稿文字、附件與排隊訊息重整與重啟後皆不遺失。',
      'safety.2.h3': '嚴格唯讀、Passkey 授權與手機區網自動掃描',
      'safety.2.p':
        '對 <code>~/.claude</code>、<code>~/.codex</code>、<code>~/.gemini/antigravity-cli/brain</code> 與 <code>~/.local/share/opencode</code> 全程唯讀；所有可變狀態只寫入 <code>~/.ai-chat</code>。外部 <code>/app</code> 尚未連線前會呈現 Messenger 預覽介面與類似 Wi-Fi／藍牙的區網伺服器掃描清單，自動標示已發起連線請求與遠端裝置／IP；本機可設定「區網預設允許」或「每次詢問」，隨時可撤銷單一連線、Passkey 或整個網站，並設定防轟炸閉鎖期或永久封鎖。',
      'safety.3.h3': '獨立三軸標記、一鍵休眠與單對話增量搜尋',
      'safety.3.p':
        '「待處理狀態」、「未讀」、「已休眠」三者互相獨立不互蓋；一鍵休眠閒置終端可釋放數 GB 記憶體並保留完整叫回紀錄；支援單對話角色篩選（預設排除思考步驟）增量搜尋與點擊精準定位、通用跳至終端機（cmux／iTerm2／Terminal.app）與捲動鎖定新訊提示。',
      'safety.4.h3': '為工程師打磨的即時通訊輸入體驗',
      'safety.4.p':
        '輸入框支援多行自動增高（可在偏好設定調整最高高度）、輸入 <code>!指令</code> 直接於專案目錄本機執行 Shell 指令（即時串流輸出、隨時中止、重跑與一鍵引用給 AI，不經過 AI 代跑）、輸入 <code>/</code> 或點擊指令鈕即時彈出 <code>/model</code>、<code>/mode</code>、<code>/theme</code> 等互動式選單與內建／本機技能（Skills）自動補全、直接整合 GNU Readline（<code>Ctrl+A/E/K/U/W/Y/P/N</code>）、預設 Insert 的 Vim 模式（<code>Esc</code> 進入 Normal，嚴格避開中文輸入法組字）、行內 <code>```</code> 與 <code>`inline`</code> 即時語法高亮、輸入框旁即時切換模型與權限、可自訂 <code>Enter</code>／<code>Shift+Enter</code> 送出、免彈窗直接開新對話串、拖曳／貼上上傳附件持久化、個別聊天窗 Messenger 佈景與預設佈景切換、自動配置 Session 專屬頭像與角色名稱（可在偏好設定獨立開關側欄與對話窗顯示）、底部 Status Bar 總用量總覽，以及中／英／日／韓四語系介面。',
      'safety.5.h3': '多工具轉接器、外掛擴充與雙模式 MCP',
      'safety.5.p':
        '內建 Claude Code、Codex、Antigravity（<code>agy</code>）、opencode 與 <strong>Grok CLI</strong> 唯讀轉接器；支援在 <code>~/.ai-chat/adapters/*.json</code> 寫 15 行宣告式 JSON 或於 <code>~/.ai-chat/plugins/*.mjs</code> 放置外掛，免改核心即可接入任意 AI CLI Agent（並自動同步至 <code>GET /api/adapters</code>、新對話與偏好設定）；提供本機 MCP（stdio/HTTP）與本頁 WebMCP，並嚴格禁止 AI 代理使用者回覆或批准權限。',
      'quickstart.h2': '快速啟動與啟動模式',
      'footer.cov': 'covpages 覆蓋率',
      'arch.h1': '技術架構',
      'arch.lead':
        'ai-chat 將「對話資料讀取」、「狀態分類」、「安全送訊」與「互動控制」清楚切分在可插拔的 Adapter 邊界內，同時確保 Server 與 CLI 僅依賴 Node.js 內建模組（<code>node:*</code>）。',
      'arch.s1': '1. 分層模組結構',
      'arch.s2': '2. 終端畫面安全狀態機',
      'arch.s3': '3. 跨站授權與 Passkey 流程（GitHub Pages <code>/app</code>）',
      'arch.s4': '4. 啟動模式與埠號分離設計',
      'handbook.h1': '開發手冊',
      'handbook.lead': '支援 macOS、Linux 與 Windows；提供 <code>.devcontainer</code>、<code>.devsandbox</code> 與容器建置。',
      'handbook.s1': '本機開發',
      'handbook.s2': '多轉接器與環境變數',
      'handbook.s3': '沙盒與容器（.devcontainer / .devsandbox / Docker）',
      'handbook.s4': '真實 Session 驗收清單',
    },
    en: {
      'meta.title.index': 'ai-chat — Messenger for Concurrent AI Coding Sessions',
      'meta.title.arch': 'Architecture — ai-chat',
      'meta.title.handbook': 'Developer Handbook — ai-chat',
      'nav.intro': 'Overview',
      'nav.app': 'Open /app',
      'nav.arch': 'Architecture',
      'nav.handbook': 'Handbook',
      'nav.coverage': 'Coverage',
      'nav.mcp': 'MCP Page',
      'hero.h1': 'Know at a glance which AI sessions are waiting on you.',
      'hero.lead':
        '<strong>ai-chat</strong> is a local-first messenger built for managing dozens of concurrent Claude Code, Codex, Antigravity (<code>agy</code>), and opencode sessions. Projects and sessions sit in a clean left tree with orthogonal status &amp; unread marks; reply, answer choices, approve tools, queue messages, and hibernate/wake right from the thread—no terminal tab hunting.',
      'hero.cta.app': 'Open Web Messenger (/app)',
      'hero.cta.install': 'Choose an installer',
      'hero.demo.desktop': 'Desktop Live Demo',
      'hero.demo.mobile': 'Mobile Live Demo',
      'remote.h2': 'Highlight: Control Your Local AI Agents Remotely from Any Phone',
      'remote.lead':
        'No mobile app install and no cloud relay. Run <code>ai-chat serve --lan --tls --daemon</code> on your computer for built-in HTTPS (auto-detects <code>mkcert</code> or generates a local SAN cert), scan the QR code in Authorized Clients, and open <a href="./app/"><code>/app</code></a> on your phone—it scans your local Wi-Fi like a Bluetooth/Wi-Fi list and pairs securely with Passkey while all data stays strictly on your machine.',
      'tools.h2': 'Unified across tools: Claude Code, agy, Codex &amp; opencode',
      'tools.th.tool': 'Tool',
      'tools.th.source': 'Read-only Data Source',
      'tools.th.live': 'Live Capabilities',
      'tools.th.reply': 'Reply &amp; Control',
      'tools.claude.live': 'Auto-detects iTerm2/background/ended state, AskUserQuestion &amp; approvals, and billing mode',
      'tools.claude.reply':
        'Pre/post screen verification, persistent queue, headless <code>claude --resume -p</code>, jump-to-tab, hibernate &amp; wake',
      'tools.agy.live': 'Auto project grouping, live terminal &amp; RAM detection, collapsible subagents, incremental search',
      'tools.agy.reply':
        'Headless <code>agy --conversation -p</code> delivery (auto terminal <code>-i</code> fallback), modal-free new chats, one-click idle hibernate &amp; wake, auto-extracted files &amp; links with one-click quote to composer',
      'tools.codex.live': 'Projects &amp; Git branches, conversation history, token stats, search &amp; usage charts',
      'tools.codex.reply': 'Headless continuation via <code>codex exec resume</code>',
      'tools.opencode.live': 'Auto-detected when installed; zero-noise graceful degradation when absent',
      'tools.opencode.reply': 'Reply via <code>opencode run --session</code>, unified project tree &amp; search',
      'tools.grok.live': 'Built-in Grok CLI preset (zero-noise when absent) plus drop-in JSON &amp; ESM adapter plugins for any new CLI agent',
      'tools.grok.reply': 'Exposed via <code>GET /api/adapters</code> so New Chat, Settings, and model pickers adapt automatically',
      'install.h2': 'Desktop App vs. Server Package: Which one should I install?',
      'install.th.plan': 'Package',
      'install.th.who': 'Best for',
      'install.th.what': 'Includes',
      'install.th.start': 'How to start',
      'install.desktop.name': '<strong>Desktop App (macOS <code>.dmg</code>)</strong> · <a href="https://github.com/yongjhih/ai-chat/releases/latest">Download Release</a>',
      'install.desktop.who': 'Everyday users who want a double-click app that starts the local server automatically without touching a CLI.',
      'install.desktop.what': 'Native Swift + WKWebView window, menu bar icon, bundled standalone Node.js + zero-dep local server, codesign signature, SHA-256 &amp; GitHub Build Attestation.',
      'install.desktop.start': 'Drag <code>ai-chat.app</code> to Applications and double-click—local server (with LAN HTTPS) &amp; Messenger open automatically.',
      'install.server.name': '<strong>Server Package (<code>.tar.gz</code>)</strong> · <a href="https://github.com/yongjhih/ai-chat/releases/latest">Download Release</a>',
      'install.server.who':
        'Developers &amp; power users connecting from <a href="./app/">/app</a> via Passkey, or using CLI / MCP / Docker / <code>.devcontainer</code>.',
      'install.server.what':
        'Zero-runtime-dependency Node server + CLI + built-in Web UI + dual-mode MCP + SHA-256 &amp; GitHub Attestation.',
      'install.server.start': '<code>ai-chat serve --daemon</code> (macOS / Linux / Windows).',
      'shots.h2': 'Desktop & Mobile Feature Showcase',
      'shots.desktop.h3': 'Desktop Highlights (Desktop / Tablet / Foldable)',
      'shots.desktop.sub': 'Unified multi-tool tree, orthogonal status/unread/hibernated marks, recursive rejson decoding, one-click quote & usage charts',
      'shots.d1.title': 'Messenger Workspace & Resources Inspector',
      'shots.d1.desc': 'Orthogonal waiting/unread/hibernated indicators, collapsible subagents, session avatars, interactive choices, and a live Files & Links inspector.',
      'shots.d2.title': 'Interactive /model & Skill Popup + rejson',
      'shots.d2.desc': 'Type / for live /model, /mode, and local skill autocomplete while nested JSON, JWT, and Base64 payloads decode automatically into trees.',
      'shots.d3.title': 'Real-Time Usage Charts & Billing Detection',
      'shots.d3.desc': 'Auto-detects subscription, API key, cloud, or gateway billing with interactive daily token/cost charts and cache-read breakdown.',
      'shots.mobile.h3': 'Mobile Highlights (Responsive iPhone & Android Messenger UX)',
      'shots.mobile.sub': 'Floating bottom navigation dock, full-width list ↔ thread flow, inline Advanced search, zero horizontal scroll, and full-height slide-over drawer',
      'shots.m1.title': 'Full-Width Mobile Chat List',
      'shots.m1.desc': 'Scan Claude Code, agy, and Codex threads with a floating bottom capsule dock, dedicated Recent / By project switcher, and inline Advanced search.',
      'shots.m2.title': 'Zero-Overflow Thread & Thumb Composer',
      'shots.m2.desc': 'Compact FB Messenger header, wrapped long URLs & code with horizontal scroll locked off, quick choice cards, and circular composer actions.',
      'shots.m3.title': 'Slide-Over Resources Drawer & One-Click Quote',
      'shots.m3.desc': 'Tap the header count badge to browse attached files, PRs, links, and usage—tap Quote to insert straight into the mobile composer.',
      'safety.h2': 'Core Design &amp; Non-Negotiable Safety Guarantees',
      'safety.1.h3': 'Never send wrong—and keep chatting headlessly even when hibernated',
      'safety.1.p':
        'Every iTerm2 injection inspects the live screen before and after typing; ambiguous states halt immediately. Hibernated or ended sessions deliver headlessly via <code>claude --resume -p</code> or <code>agy --conversation -p</code> without opening a terminal (falling back to terminal restore if needed). Editing a queued message immediately pauses and detaches it from auto-drain so unfinished edits never send prematurely and never block messages behind it, with one-click manual hold/resume. Draft text, draft attachments, and queued messages survive refreshes and server restarts.',
      'safety.2.h3': 'Read-only transcripts, Passkey auth &amp; LAN auto-discovery for phones',
      'safety.2.p':
        'Never writes to <code>~/.claude</code>, <code>~/.codex</code>, <code>~/.gemini/antigravity-cli/brain</code>, or <code>~/.local/share/opencode</code>; all mutable state stays in <code>~/.ai-chat</code>. Before connecting, remote <code>/app</code> displays a Messenger preview shell with a Wi-Fi/Bluetooth-style nearby server scanner, live auto-requested status, and client device/IP identity; local owners can choose LAN auto-allow or ask-every-time, and revoke or block any client anytime.',
      'safety.3.h3': 'Orthogonal indicators, one-click hibernation &amp; incremental in-session search',
      'safety.3.p':
        'Attention state, unread, and hibernated are rendered independently without occluding one another. Hibernate idle terminals in one click to reclaim gigabytes of RAM with a full wake log; search within any conversation by role (excluding thinking by default) with click-to-jump, universal jump-to-terminal (cmux/iTerm2/Terminal.app), and scroll-lock new-message pills.',
      'safety.4.h3': 'Engineer-grade Messenger composer',
      'safety.4.p':
        'Auto-growing multiline composer with configurable max height, <code>!command</code> local shell mode in the project directory (live streaming output, cancel, re-run, and one-click Quote to AI without sending to the agent), interactive <code>/</code> slash command &amp; skill popup (<code>/model</code>, <code>/mode</code>, <code>/theme</code> live sub-pickers + built-in &amp; discovered local skills), built-in GNU Readline (<code>Ctrl+A/E/K/U/W/Y/P/N</code>), Insert-by-default Vim mode (<code>Esc</code> enters Normal, strictly IME-safe), in-place <code>```</code> &amp; <code>`inline`</code> syntax highlighting, model &amp; permission pickers right beside the composer, configurable <code>Enter</code>/<code>Shift+Enter</code> send, modal-free inline new chats, persistent drag-and-drop uploads, per-conversation Messenger chat themes &amp; configurable default theme, deterministic session avatars &amp; persona names (independently toggleable for sidebar and chat window in Preferences), bottom Status Bar usage readout, and zh-TW/en/ja/ko localization.',
      'safety.5.h3': 'Pluggable multi-tool adapters &amp; dual-mode MCP',
      'safety.5.p':
        'Built-in read-only adapters for Claude Code, Codex, Antigravity (<code>agy</code>), opencode, and <strong>Grok CLI</strong>—plus drop-in declarative JSON adapters (<code>~/.ai-chat/adapters/*.json</code>) and ESM plugins (<code>~/.ai-chat/plugins/*.mjs</code>) exposed automatically via <code>GET /api/adapters</code>. Exposes local MCP (stdio/HTTP) and WebMCP while strictly forbidding AI agents from submitting replies or approving permissions.',
      'quickstart.h2': 'Quick Start &amp; Launch Modes',
      'footer.cov': 'covpages Coverage',
      'arch.h1': 'Technical Architecture',
      'arch.lead':
        'ai-chat cleanly separates transcript ingestion, state classification, safe delivery, and session control behind pluggable adapters while keeping the Server and CLI strictly zero-dependency (<code>node:*</code> built-ins only).',
      'arch.s1': '1. Layered Module Layout',
      'arch.s2': '2. Terminal Screen Safety State Machine',
      'arch.s3': '3. Cross-Origin Consent &amp; Passkey Flow (GitHub Pages <code>/app</code>)',
      'arch.s4': '4. Server Launch Modes &amp; Port Separation',
      'handbook.h1': 'Developer Handbook',
      'handbook.lead': 'Supports macOS, Linux, and Windows; includes <code>.devcontainer</code>, <code>.devsandbox</code>, and Docker builds.',
      'handbook.s1': 'Local Development',
      'handbook.s2': 'Adapters &amp; Environment Variables',
      'handbook.s3': 'Sandboxes &amp; Containers (.devcontainer / .devsandbox / Docker)',
      'handbook.s4': 'Real-Session Acceptance Checklist',
    },
    ja: {
      'meta.title.index': 'ai-chat — 並行AIコーディング会話向けメッセンジャー',
      'meta.title.arch': '技術アーキテクチャ — ai-chat',
      'meta.title.handbook': '開発ハンドブック — ai-chat',
      'nav.intro': '紹介',
      'nav.app': '/app を開く',
      'nav.arch': 'アーキテクチャ',
      'nav.handbook': '開発ハンドブック',
      'nav.coverage': 'カバレッジ',
      'nav.mcp': 'MCP Page',
      'hero.h1': '開いた瞬間、どのAIがあなたを待っているか分かる。',
      'hero.lead':
        '<strong>ai-chat</strong> は、多数の Claude Code、Codex、Antigravity（<code>agy</code>）、opencode セッションを同時に扱うためのローカルファースト・メッセンジャーです。左側のツリーで状態と未読を独立表示し、右側でそのまま返信・選択肢回答・権限承認・キュー送信・スリープ／復帰まで完結します。',
      'hero.cta.app': 'Web Messenger を開く（/app）',
      'hero.cta.install': 'インストール方法を選ぶ',
      'hero.demo.desktop': 'デスクトップ実機デモ',
      'hero.demo.mobile': 'モバイル実機デモ',
      'remote.h2': '注目機能：スマホのブラウザからローカルの AI Agent を遠隔操作',
      'remote.lead':
        '専用アプリもクラウド経由も不要。PC で <code>ai-chat serve --lan --tls --daemon</code> を起動して内蔵 HTTPS 証明書を有効にし、「承認済みクライアント」の QR コードを読み取るか <a href="./app/"><code>/app</code></a> を開くだけで Wi-Fi／Bluetooth のように近くの PC を自動検出して Passkey で安全に接続。席を離れていても Claude Code・Antigravity・Codex への返信、選択肢回答、権限承認、新規会話までスマホから完結し、データは一切外部に出ません。',
      'tools.h2': '複数ツールを一元管理：Claude Code・agy・Codex・opencode 対応',
      'tools.th.tool': 'ツール',
      'tools.th.source': '読み取り専用ソース',
      'tools.th.live': 'リアルタイム機能',
      'tools.th.reply': '返信・操作',
      'tools.claude.live': 'iTerm2／バックグラウンド／終了を自動判別、選択・承認待ち検出、課金方式の自動判定',
      'tools.claude.reply':
        '送信前後の画面検証、永続キュー、ヘッドレス <code>claude --resume -p</code>、タブジャンプ、スリープ＆元タブ復帰',
      'tools.agy.live': 'プロジェクト自動分類、実行中ターミナル＆メモリ監視、サブエージェント折りたたみ、増分検索',
      'tools.agy.reply':
        'ヘッドレス <code>agy --conversation -p</code> 送信（失敗時は自動でターミナル <code>-i</code> 復帰）、モーダルなし新規会話、ワンクリック休止＆復帰、添付／リンク自動抽出＆ワンクリック入力欄引用',
      'tools.codex.live': 'プロジェクトとGitブランチ、履歴、トークン統計、検索＆使用量チャート',
      'tools.codex.reply': '<code>codex exec resume</code> によるヘッドレス継続',
      'tools.opencode.live': '導入済みなら自動検出、未導入時はエラーなく優雅にフォールバック',
      'tools.opencode.reply': '<code>opencode run --session</code> 送信、統一ツリー整理・検索',
      'tools.grok.live': 'Grok CLI を標準搭載（未導入時は無影響）。さらに JSON／ESM プラグインで任意の新規 CLI エージェントを無改造追加可能',
      'tools.grok.reply': '<code>GET /api/adapters</code> でモデルや起動コマンドを自動同期し、新規会話・設定画面に即反映',
      'install.h2': 'デスクトップ版 vs サーバーパッケージ：どちらを選ぶ？',
      'install.th.plan': 'パッケージ',
      'install.th.who': 'おすすめの対象',
      'install.th.what': '含まれる内容',
      'install.th.start': '起動方法',
      'install.desktop.name': '<strong>デスクトップ版（macOS <code>.dmg</code>）</strong> · <a href="https://github.com/yongjhih/ai-chat/releases/latest">Release をダウンロード</a>',
      'install.desktop.who': '一般ユーザー向け：コマンド不要でダブルクリック起動してすぐ返信したい方。',
      'install.desktop.what': 'ネイティブ Swift + WKWebView ウィンドウ＋メニューバー＋独立 Node.js ランタイム＆依存ゼロサーバー内蔵＋codesign・SHA-256・GitHub Attestation 検証。',
      'install.desktop.start': '<code>Applications</code> にドラッグして <code>ai-chat.app</code> を開くだけでローカルサーバー（LAN HTTPS 対応）と画面が自動起動。',
      'install.server.name': '<strong>サーバーパッケージ（<code>.tar.gz</code>）</strong> · <a href="https://github.com/yongjhih/ai-chat/releases/latest">Release をダウンロード</a>',
      'install.server.who':
        '開発者向け：このサイトの <a href="./app/">/app</a> から Passkey 接続したり、CLI／MCP／Docker／<code>.devcontainer</code> で運用したい方。',
      'install.server.what':
        '実行時依存ゼロの Node サーバー＋CLI＋内蔵Web＋デュアルMCP＋SHA-256 ＆ GitHub Attestation 検証。',
      'install.server.start': '<code>ai-chat serve --daemon</code>（macOS / Linux / Windows 対応）。',
      'shots.h2': 'デスクトップ & モバイル実機スクリーンショット',
      'shots.desktop.h3': 'デスクトップ版の特長（Desktop / Tablet / Foldable）',
      'shots.desktop.sub': 'マルチツール統一ツリー、独立ステータス／未読／休止表示、rejson 自動展開、ワンクリック引用＆使用量チャート',
      'shots.d1.title': 'メッセンジャー本体 & リソースインスペクタ',
      'shots.d1.desc': '待機・未読・休止を独立表示し、サブエージェント折りたたみ、専用アバター、選択肢回答、PR／リンク一覧をひと目で把握。',
      'shots.d2.title': '/model コマンドポップアップ & rejson 自動展開',
      'shots.d2.desc': '/ 入力で /model・/mode・ローカルスキル補完を即座に起動。ネストした JSON／JWT／Base64 を自動でツリー展開します。',
      'shots.d3.title': '使用量チャート & 課金方式の自動判定',
      'shots.d3.desc': 'サブスク／API Key／クラウド／ゲートウェイを自動判別し、日別トークン・コスト推移やキャッシュ比率を可視化。',
      'shots.mobile.h3': 'モバイル版の特長（iPhone / Android 向け FB Messenger 体験）',
      'shots.mobile.sub': '下部フローティングナビゲーションドック、全幅リスト ↔ 会話切替、インライン詳細検索、横スクロール防止＆スライドイン詳細ドロワー',
      'shots.m1.title': 'モバイル全幅チャット一覧',
      'shots.m1.desc': '下部フローティングドックと独立した「最近／プロジェクト別」切替で Claude Code・agy・Codex の会話を即座に整理し、そのまま詳細検索へ遷移できます。',
      'shots.m2.title': '横溢れゼロの会話画面 & 片手入力バー',
      'shots.m2.desc': 'すっきりしたヘッダーと自動折り返しで横揺れを防止。スマホからそのまま選択肢回答やモデル切替が可能です。',
      'shots.m3.title': 'スライドイン詳細ドロワー & ワンクリック引用',
      'shots.m3.desc': '右上の件数バッジから全高ドロワーを開き、添付ファイルや PR を確認して Quote で入力欄へ即引用。',
      'safety.h2': 'コア設計と譲れない安全原則',
      'safety.1.h3': '誤送信するくらいなら送らない。休止中でもヘッドレスで継続',
      'safety.1.p':
        'iTerm2 入力の前後で画面状態を必ず検証し、曖昧な場合は即座に停止して通知します。休止中・終了済みセッションでも <code>claude --resume -p</code>／<code>agy --conversation -p</code> でターミナルを開かず送信でき、失敗時は自動でターミナルを復元。編集中のキューメッセージは自動的に送信キューから切り離して一時停止するため、編集途中の誤送信や後続メッセージの詰まりを防止します。下書き・添付ファイル・キューも再読み込みや再起動をまたいで保持されます。',
      'safety.2.h3': '完全読み取り専用・Passkey 認証・スマホ向け LAN 自動スキャン',
      'safety.2.p':
        '<code>~/.claude</code>、<code>~/.codex</code>、<code>~/.gemini/antigravity-cli/brain</code>、<code>~/.local/share/opencode</code> は完全読み取り専用。未接続時の外部 <code>/app</code> はメッセンジャーのプレビュー画面と Wi-Fi／Bluetooth 風のサーバー検索リストを表示し、自動接続リクエスト状態と端末名・IP を明示。ホスト側で「LAN 自動許可／都度確認」を切り替えられ、即時失効やクールダウン保護にも対応します。',
      'safety.3.h3': '独立3軸インジケーター・ワンクリック休止・会話内増分検索',
      'safety.3.p':
        '「待機状態」「未読」「休止中」は互いに上書きせず独立表示。アイドル端末をワンクリックで休止して数GBのメモリを解放でき、復帰履歴も保持します。ロール絞り込み付き会話内検索、汎用ターミナルジャンプ（cmux／iTerm2／Terminal.app）、スクロールロック時の新着ピルも備えています。',
      'safety.4.h3': 'エンジニア向けに磨き上げた入力体験',
      'safety.4.p':
        '上限高さを設定できる複数行自動伸縮入力欄、<code>!コマンド</code> によるプロジェクトディレクトリ内ローカルシェル実行（リアルタイム出力・中断・再実行・AI へのワンクリック引用対応）、<code>/</code> 入力またはボタンで即開く <code>/model</code>・<code>/mode</code>・<code>/theme</code> インタラクティブポップアップ＆内蔵／ローカルスキル補完、GNU Readline（<code>Ctrl+A/E/K/U/W/Y/P/N</code>）、デフォルト Insert の Vim モード（<code>Esc</code> で Normal、日本語IME変換に完全対応）、インライン <code>```</code>・<code>`code`</code> シンタックスハイライト、入力欄すぐ横のモデル／権限切替、<code>Enter</code>／<code>Shift+Enter</code> 送信設定、モーダルなし新規会話、ドラッグ＆ドロップ添付永続化、会話別メッセンジャーテーマ＆デフォルトテーマ設定、セッションごとの自動アバターと名前（設定でサイドバー・チャット別個に切替可）、下部 Status Bar の総使用量、4言語UI（繁中／英／日／韓）を搭載。',
      'safety.5.h3': 'プラグイン式マルチツール・アダプターとデュアル MCP',
      'safety.5.p':
        'Claude Code・Codex・Antigravity（<code>agy</code>）・opencode・<strong>Grok CLI</strong> アダプターを内蔵。さらに <code>~/.ai-chat/adapters/*.json</code> の宣言的 JSON や <code>~/.ai-chat/plugins/*.mjs</code> プラグインを置くだけで新しい AI CLI をコア改修なしに追加できます。ローカル MCP（stdio/HTTP）と本ページの WebMCP を提供し、AI による勝手な返信・権限承認は厳格に禁止しています。',
      'quickstart.h2': 'クイックスタートと起動モード',
      'footer.cov': 'covpages カバレッジ',
      'arch.h1': '技術アーキテクチャ',
      'arch.lead':
        'ai-chat は会話読み込み・状態分類・安全送信・操作制御をプラガブルな Adapter 境界に分離し、サーバーと CLI を Node.js 標準モジュールのみ（<code>node:*</code>）で実装しています。',
      'arch.s1': '1. レイヤー別モジュール構成',
      'arch.s2': '2. ターミナル画面の安全ステートマシン',
      'arch.s3': '3. クロスオリジン承認と Passkey フロー（GitHub Pages <code>/app</code>）',
      'arch.s4': '4. 起動モードとポート分離設計',
      'handbook.h1': '開発ハンドブック',
      'handbook.lead': 'macOS・Linux・Windows 対応。<code>.devcontainer</code>、<code>.devsandbox</code>、Docker ビルドを提供しています。',
      'handbook.s1': 'ローカル開発',
      'handbook.s2': 'アダプターと環境変数',
      'handbook.s3': 'サンドボックスとコンテナ（.devcontainer / .devsandbox / Docker）',
      'handbook.s4': '実セッション受け入れチェックリスト',
    },
    ko: {
      'meta.title.index': 'ai-chat — 병렬 AI 코딩 세션을 위한 메신저',
      'meta.title.arch': '기술 아키텍처 — ai-chat',
      'meta.title.handbook': '개발자 핸드북 — ai-chat',
      'nav.intro': '소개',
      'nav.app': '/app 열기',
      'nav.arch': '아키텍처',
      'nav.handbook': '개발자 핸드북',
      'nav.coverage': '커버리지',
      'nav.mcp': 'MCP Page',
      'hero.h1': '열자마자 어떤 AI가 나를 기다리는지 바로 확인하세요.',
      'hero.lead':
        '<strong>ai-chat</strong>은 수십 개의 Claude Code, Codex, Antigravity(<code>agy</code>), opencode 세션을 동시에 다루기 위한 로컬 우선 메신저입니다. 왼쪽 트리에서 상태와 읽지 않음을 독립적으로 표시하고, 오른쪽에서 바로 답장·선택지 응답·권한 승인·대기열 전송·절전/복귀까지 처리할 수 있습니다.',
      'hero.cta.app': 'Web Messenger 열기 (/app)',
      'hero.cta.install': '설치 옵션 선택',
      'hero.demo.desktop': '데스크톱 실기 데모',
      'hero.demo.mobile': '모바일 실기 데모',
      'remote.h2': '핵심 하이라이트: 스마트폰 브라우저로 로컬 AI 에이전트 원격 제어',
      'remote.lead':
        '별도 앱 설치나 클라우드 업로드 없이 PC에서 <code>ai-chat serve --lan --tls --daemon</code>을 실행하면 내장 HTTPS 인증서가 자동 구성되고, 「인증 클라이언트」의 QR 코드를 스캔하거나 <a href="./app/"><code>/app</code></a>을 열면 Wi-Fi/Bluetooth 목록처럼 같은 네트워크의 PC를 자동 스캔해 Passkey로 안전하게 연결됩니다. 자리를 비운 사이에도 휴대폰으로 답장·선택지 응답·권한 승인·새 대화 시작까지 바로 처리할 수 있습니다.',
      'tools.h2': '멀티 툴 통합 관리: Claude Code · agy · Codex · opencode 지원',
      'tools.th.tool': '도구',
      'tools.th.source': '읽기 전용 데이터 소스',
      'tools.th.live': '실시간 기능',
      'tools.th.reply': '답장 및 제어',
      'tools.claude.live': 'iTerm2/백그라운드/종료 자동 판별, 선택지·권한 승인 감지, 과금 방식 자동 감지',
      'tools.claude.reply':
        '전송 전후 화면 검증, 영속 대기열, 헤드리스 <code>claude --resume -p</code>, 탭 이동, 절전 및 원래 탭 복귀',
      'tools.agy.live': '프로젝트 자동 분류, 실행 중 터미널·메모리 감지, 서브에이전트 접기, 대화 내 증분 검색',
      'tools.agy.reply':
        '헤드리스 <code>agy --conversation -p</code> 전송(실패 시 터미널 <code>-i</code> 자동 복원), 모달 없는 새 대화, 원클릭 절전/복귀, 첨부·링크 자동 추출 및 입력창 원클릭 인용',
      'tools.codex.live': '프로젝트·Git 브랜치, 대화 기록, 토큰 통계, 검색 및 사용량 차트',
      'tools.codex.reply': '<code>codex exec resume</code>으로 헤드리스 이어가기',
      'tools.opencode.live': '설치 시 자동 감지, 미설치 시 오류 없이 깔끔하게 비활성화',
      'tools.opencode.reply': '<code>opencode run --session</code> 전송, 통합 프로젝트 트리 및 검색',
      'tools.grok.live': 'Grok CLI 기본 내장(미설치 시 무영향) 및 JSON/ESM 플러그인으로 코어 수정 없이 새 CLI 에이전트 즉시 확장',
      'tools.grok.reply': '<code>GET /api/adapters</code>로 모델과 실행 명령을 자동 동기화하여 새 대화·설정 화면에 바로 반영',
      'install.h2': '데스크톱 앱 vs 서버 패키지: 무엇을 설치할까요?',
      'install.th.plan': '패키지',
      'install.th.who': '추천 대상',
      'install.th.what': '포함 내용',
      'install.th.start': '실행 방법',
      'install.desktop.name': '<strong>데스크톱 앱 (macOS <code>.dmg</code>)</strong> · <a href="https://github.com/yongjhih/ai-chat/releases/latest">Release 다운로드</a>',
      'install.desktop.who': '일반 사용자: 터미널 명령 없이 더블클릭으로 바로 실행하고 답장하고 싶은 분.',
      'install.desktop.what': '네이티브 Swift + WKWebView 창, 메뉴 막대 아이콘, 독립 Node.js 런타임 및 의존성 없는 로컬 서버 내장, codesign 서명·SHA-256·GitHub Attestation 검증.',
      'install.desktop.start': '<code>Applications</code>로 드래그 후 <code>ai-chat.app</code>을 열면 로컬 서버(LAN HTTPS 포함)와 메신저가 자동 시작됩니다.',
      'install.server.name': '<strong>서버 패키지 (<code>.tar.gz</code>)</strong> · <a href="https://github.com/yongjhih/ai-chat/releases/latest">Release 다운로드</a>',
      'install.server.who':
        '개발자 및 고급 사용자: 이 페이지의 <a href="./app/">/app</a>에서 Passkey로 접속하거나 CLI / MCP / Docker / <code>.devcontainer</code>와 함께 사용하려는 분.',
      'install.server.what':
        '런타임 의존성 제로 Node 서버 + CLI + 내장 웹 UI + 듀얼 모드 MCP + SHA-256 &amp; GitHub Attestation 검증.',
      'install.server.start': '<code>ai-chat serve --daemon</code> (macOS / Linux / Windows 지원).',
      'shots.h2': '데스크톱 & 모바일 실기 화면 특징',
      'shots.desktop.h3': '데스크톱 핵심 기능 (Desktop / Tablet / Foldable)',
      'shots.desktop.sub': '멀티 툴 통합 트리, 독립 상태/읽지 않음/절전 표시, rejson 자동 디코딩, 원클릭 인용 및 사용량 차트',
      'shots.d1.title': '메신저 워크스페이스 & 리소스 인스펙터',
      'shots.d1.desc': '대기·읽지 않음·절전 배지를 독립 표시하고 서브에이전트 접기, 전용 아바타, 선택지 응답과 PR/링크 목록을 한눈에 관리합니다.',
      'shots.d2.title': '/model 명령어 팝업 & rejson 자동 디코딩',
      'shots.d2.desc': '/ 입력만으로 /model·/mode·로컬 스킬 자동 완성을 바로 열고, 중첩된 JSON·JWT·Base64를 자동으로 트리 전개합니다.',
      'shots.d3.title': '실시간 사용량 차트 & 과금 방식 자동 감지',
      'shots.d3.desc': '구독·API Key·클라우드·게이트웨이를 자동 판별해 일별 토큰·비용 추이와 캐시 비율을 직관적으로 보여줍니다.',
      'shots.mobile.h3': '모바일 핵심 기능 (iPhone / Android 반응형 메신저 UX)',
      'shots.mobile.sub': '하단 플로팅 내비게이션 독, 전체 너비 목록 ↔ 대화 전환, 인라인 고급 검색, 가로 스크롤 차단 및 슬라이드오버 드로어',
      'shots.m1.title': '모바일 전체 너비 대화 목록',
      'shots.m1.desc': '하단 플로팅 캡슐 독과 독립된 최근/프로젝트별 전환으로 Claude Code·agy·Codex 세션을 한눈에 정리하고 바로 고급 검색으로 이동합니다.',
      'shots.m2.title': '가로 넘침 없는 대화 & 한 손 입력창',
      'shots.m2.desc': '간결한 상단 바, 긴 URL·코드 자동 줄바꿈으로 가로 스크롤을 원천 차단하고 선택지 응답과 모델 전환을 바로 처리합니다.',
      'shots.m3.title': '슬라이드오버 리소스 드로어 & 원클릭 인용',
      'shots.m3.desc': '상단 숫자 배지를 탭해 첨부 파일·PR·링크·사용량을 확인하고 Quote 버튼으로 입력창에 바로 인용합니다.',
      'safety.h2': '핵심 설계와 타협 없는 안전 원칙',
      'safety.1.h3': '잘못 보낼 바엔 보내지 않고, 절전 중에도 헤드리스로 대화 유지',
      'safety.1.p':
        'iTerm2 입력 전후로 터미널 화면을 반드시 검증하며 상태가 불명확하면 즉시 중단하고 알립니다. 절전되거나 종료된 세션도 터미널을 새로 열지 않고 <code>claude --resume -p</code> / <code>agy --conversation -p</code>로 전송하며, 실패 시 자동으로 터미널을 복원합니다. 편집 중인 대기열 메시지는 즉시 자동 전송에서 분리·일시 중지되어 미완성 내용 오발송과 후속 메시지 차단을 막아 주며 수동 일시 중지/재개도 지원합니다. 초안 텍스트, 첨부 파일, 대기열 메시지는 새로고침과 서버 재시작 후에도 보존됩니다.',
      'safety.2.h3': '완전 읽기 전용 · Passkey 인증 · 모바일 LAN 자동 스캔',
      'safety.2.p':
        '<code>~/.claude</code>, <code>~/.codex</code>, <code>~/.gemini/antigravity-cli/brain</code>, <code>~/.local/share/opencode</code>는 철저히 읽기 전용입니다. 연결 전 외부 <code>/app</code>은 메신저 미리보기 화면과 Wi-Fi/Bluetooth 스타일의 주변 서버 스캔 목록, 자동 연결 요청 상태 및 클라이언트 기기/IP를 표시하며, 호스트에서 LAN 자동 허용 또는 매번 확인 정책과 즉시 철회·차단을 설정할 수 있습니다.',
      'safety.3.h3': '독립 3축 표시, 원클릭 절전 및 대화 내 증분 검색',
      'safety.3.p':
        '대기 상태·읽지 않음·절전 표시가 서로 덮어쓰지 않고 독립적으로 표시됩니다. 유휴 터미널을 한 번에 절전해 수 GB 메모리를 확보하고 복귀 기록을 유지하며, 역할 필터링 증분 검색, 범용 터미널 이동(cmux/iTerm2/Terminal.app), 스크롤 잠금 새 메시지 알림을 제공합니다.',
      'safety.4.h3': '개발자를 위해 다듬은 메신저 입력 경험',
      'safety.4.p':
        '최대 높이를 설정할 수 있는 여러 줄 자동 확장 입력창, <code>!명령어</code> 로컬 셸 실행 모드(실시간 출력·중지·다시 실행·AI 원클릭 인용 지원), <code>/</code> 입력 또는 버튼으로 열리는 <code>/model</code>·<code>/mode</code>·<code>/theme</code> 인터랙티브 팝업 및 내장/로컬 스킬 자동 완성, GNU Readline(<code>Ctrl+A/E/K/U/W/Y/P/N</code>), 기본 Insert 모드의 Vim 모드(<code>Esc</code>로 Normal 진입, 한글/CJK IME 조합 완벽 보호), 인라인 <code>```</code>·<code>`code`</code> 구문 강조, 입력창 바로 위의 모델·권한 전환, <code>Enter</code>/<code>Shift+Enter</code> 전송 설정, 모달 없는 새 대화 스레드, 드래그 앤 드롭 첨부 유지, 대화방별 메신저 테마 및 기본 테마 설정, 세션별 자동 아바타 및 이름(설정에서 사이드바·대화창 개별 켜기/끄기 지원), 하단 Status Bar 총 사용량 요약, 4개 언어(번체중문/영어/일본어/한국어) UI를 지원합니다.',
      'safety.5.h3': '플러그인형 멀티 툴 어댑터와 듀얼 모드 MCP',
      'safety.5.p':
        'Claude Code·Codex·Antigravity(<code>agy</code>)·opencode·<strong>Grok CLI</strong> 읽기 전용 어댑터를 기본 내장하며, <code>~/.ai-chat/adapters/*.json</code> 선언형 JSON이나 <code>~/.ai-chat/plugins/*.mjs</code> 플러그인을 추가하면 코어 수정 없이 새 AI CLI 에이전트를 바로 연결할 수 있습니다. 로컬 MCP(stdio/HTTP)와 WebMCP를 제공하며 AI의 임의 답장·권한 승인은 엄격히 금지합니다.',
      'quickstart.h2': '빠른 시작 및 실행 모드',
      'footer.cov': 'covpages 커버리지',
      'arch.h1': '기술 아키텍처',
      'arch.lead':
        'ai-chat은 대화 읽기, 상태 분류, 안전 전송, 세션 제어를 플러그형 Adapter 경계로 깔끔하게 분리하며 서버와 CLI를 오직 Node.js 내장 모듈(<code>node:*</code>)로만 구현합니다.',
      'arch.s1': '1. 계층형 모듈 구조',
      'arch.s2': '2. 터미널 화면 안전 상태 머신',
      'arch.s3': '3. 크로스 오리진 승인 및 Passkey 흐름 (GitHub Pages <code>/app</code>)',
      'arch.s4': '4. 실행 모드 및 포트 분리 설계',
      'handbook.h1': '개발자 핸드북',
      'handbook.lead': 'macOS, Linux, Windows를 지원하며 <code>.devcontainer</code>, <code>.devsandbox</code> 및 Docker 빌드를 제공합니다.',
      'handbook.s1': '로컬 개발',
      'handbook.s2': '어댑터 및 환경 변수',
      'handbook.s3': '샌드박스 및 컨테이너 (.devcontainer / .devsandbox / Docker)',
      'handbook.s4': '실제 세션 검증 체크리스트',
    },
  };

  function normalizeLocale(raw) {
    if (!raw) return null;
    const s = String(raw).trim().toLowerCase();
    if (s.startsWith('zh')) return 'zh-TW';
    if (s.startsWith('ja')) return 'ja';
    if (s.startsWith('ko')) return 'ko';
    if (s.startsWith('en')) return 'en';
    return null;
  }

  function detectInitialLocale() {
    try {
      const urlLang = new URLSearchParams(window.location.search).get('lang');
      const fromUrl = normalizeLocale(urlLang);
      if (fromUrl) return fromUrl;
    } catch {
      // ignore
    }
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved && SUPPORTED.includes(saved)) return saved;
    } catch {
      // ignore
    }
    const nav = normalizeLocale(navigator.language || '');
    return nav || 'zh-TW';
  }

  function applyLocale(locale) {
    const lang = SUPPORTED.includes(locale) ? locale : 'zh-TW';
    const messages = DICT[lang] || DICT['zh-TW'];
    document.documentElement.lang = lang;

    const titleKey = document.body.getAttribute('data-title-key');
    if (titleKey && messages[titleKey]) {
      document.title = messages[titleKey];
    }

    for (const el of document.querySelectorAll('[data-i18n]')) {
      const key = el.getAttribute('data-i18n');
      if (key && messages[key] !== undefined) {
        el.textContent = messages[key];
      }
    }
    for (const el of document.querySelectorAll('[data-i18n-html]')) {
      const key = el.getAttribute('data-i18n-html');
      if (key && messages[key] !== undefined) {
        el.innerHTML = messages[key];
      }
    }

    const select = document.getElementById('pages-lang-select');
    if (select && select.value !== lang) {
      select.value = lang;
    }

    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore
    }
  }

  function init() {
    const initial = detectInitialLocale();
    const select = document.getElementById('pages-lang-select');
    if (select) {
      select.value = initial;
      select.addEventListener('change', (e) => {
        const next = e.target.value;
        applyLocale(next);
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('lang', next);
          window.history.replaceState(null, '', url.toString());
        } catch {
          // ignore
        }
      });
    }
    applyLocale(initial);

    // Respect prefers-reduced-motion for autoplaying demo videos
    try {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
      const syncMotion = (prefersReduced) => {
        for (const video of document.querySelectorAll('video[autoplay]')) {
          if (prefersReduced) {
            video.removeAttribute('autoplay');
            video.pause();
          }
        }
      };
      syncMotion(reducedMotion.matches);
      reducedMotion.addEventListener?.('change', (ev) => syncMotion(ev.matches));
    } catch {
      // ignore
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

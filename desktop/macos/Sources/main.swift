import AppKit
import Foundation
import WebKit

private let defaultPort = 3847
private let serverBaseURL = URL(string: "http://127.0.0.1:\(defaultPort)")!
private let healthURL = URL(string: "http://127.0.0.1:\(defaultPort)/api/health")!

@MainActor
final class AiChatAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var statusItem: NSStatusItem?
    private var lanUrlMenuItem: NSMenuItem?
    private var latestLanUrl: String?
    private var serverStartedByApp = false
    private var healthTimer: Timer?

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        setupStatusBar()
        setupWindow()
        loadLoadingScreen(message: "Starting local ai-chat server…")
        ensureServerRunningAndLoad()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            showWindow()
        }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        // Keep running in the menu bar / Dock like a messenger app; Cmd+Q quits cleanly.
        return false
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    // MARK: - Window & WebView Setup

    private func setupWindow() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let contentRect = NSRect(x: 0, y: 0, width: 1280, height: 840)
        window = NSWindow(
            contentRect: contentRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "ai-chat"
        window.minSize = NSSize(width: 390, height: 620)
        window.setFrameAutosaveName("AiChatMainWindow")
        if !window.setFrameUsingName("AiChatMainWindow") {
            window.center()
        }
        window.delegate = self
        window.isReleasedWhenClosed = false

        webView = WKWebView(frame: contentRect, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        window.contentView = webView

        showWindow()
    }

    @objc private func showWindow() {
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App menu
        let appItem = NSMenuItem()
        let appMenu = NSMenu(title: "ai-chat")
        appMenu.addItem(withTitle: "About ai-chat", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Open in Browser", action: #selector(openInBrowser), keyEquivalent: "o")
        appMenu.addItem(withTitle: "Restart Local Server", action: #selector(restartServer), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide ai-chat", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit ai-chat", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        // Edit menu (enables native Cmd+C/V/X/A/Z inside WKWebView!)
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        mainMenu.addItem(editItem)

        // View menu
        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadWebView), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Back", action: #selector(goBack), keyEquivalent: "[")
        viewMenu.addItem(withTitle: "Forward", action: #selector(goForward), keyEquivalent: "]")
        viewMenu.addItem(.separator())
        let fullScreen = viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        viewItem.submenu = viewMenu
        mainMenu.addItem(viewItem)

        // Window menu
        let winItem = NSMenuItem()
        let winMenu = NSMenu(title: "Window")
        winMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        winItem.submenu = winMenu
        mainMenu.addItem(winItem)

        NSApp.mainMenu = mainMenu
    }

    private func setupStatusBar() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = item.button {
            if let img = NSImage(systemSymbolName: "bubble.left.and.bubble.right.fill", accessibilityDescription: "ai-chat") {
                img.isTemplate = true
                button.image = img
            } else {
                button.title = "ai"
            }
            button.toolTip = "ai-chat Messenger"
        }

        let menu = NSMenu()
        menu.addItem(withTitle: "Show ai-chat", action: #selector(showWindow), keyEquivalent: "")
        menu.addItem(withTitle: "Open in Browser", action: #selector(openInBrowser), keyEquivalent: "")

        let lanItem = NSMenuItem(title: "Copy Phone LAN URL", action: #selector(copyLanUrl), keyEquivalent: "")
        lanItem.isEnabled = false
        menu.addItem(lanItem)
        lanUrlMenuItem = lanItem

        menu.addItem(.separator())
        menu.addItem(withTitle: "Restart Local Server", action: #selector(restartServer), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit ai-chat", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        item.menu = menu
        statusItem = item
    }

    // MARK: - Server Lifecycle

    private func findServerEntrypoint() -> URL? {
        if let resURL = Bundle.main.resourceURL {
            let bundled = resURL.appendingPathComponent("server/bin/ai-chat.js")
            if FileManager.default.isExecutableFile(atPath: bundled.path) || FileManager.default.fileExists(atPath: bundled.path) {
                return bundled
            }
        }
        return nil
    }

    private func findNodeBinary() -> String? {
        let fm = FileManager.default
        // 1. Prefer bundled self-contained standalone Node.js runtime inside ai-chat.app
        if let resURL = Bundle.main.resourceURL {
            let bundledNode = resURL.appendingPathComponent("runtime/bin/node").path
            if fm.isExecutableFile(atPath: bundledNode) {
                return bundledNode
            }
        }

        // 2. Fallback to system/user Node installations
        let home = fm.homeDirectoryForCurrentUser.path
        let candidates = [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "\(home)/.volta/bin/node",
            "\(home)/.asdf/shims/node",
            "\(home)/.fnm/current/bin/node",
            "/usr/bin/node",
        ]
        for path in candidates where fm.isExecutableFile(atPath: path) {
            return path
        }

        // 3. Check nvm installations (newest version first)
        let nvmRoot = "\(home)/.nvm/versions/node"
        if let versions = try? fm.contentsOfDirectory(atPath: nvmRoot) {
            for v in versions.sorted().reversed() {
                let p = "\(nvmRoot)/\(v)/bin/node"
                if fm.isExecutableFile(atPath: p) {
                    return p
                }
            }
        }

        return nil
    }

    private func checkHealth() async -> (ok: Bool, lanUrl: String?) {
        var req = URLRequest(url: healthURL)
        req.timeoutInterval = 1.5
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                return (false, nil)
            }
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let lanUrls = obj["lanUrls"] as? [String]
                return (true, lanUrls?.first)
            }
            return (true, nil)
        } catch {
            return (false, nil)
        }
    }

    private func spawnBundledServer(restart: Bool) -> Result<Void, Error> {
        guard let entrypoint = findServerEntrypoint() else {
            return .failure(NSError(domain: "ai-chat", code: 1, userInfo: [NSLocalizedDescriptionKey: "Bundled server/bin/ai-chat.js was not found inside ai-chat.app."]))
        }
        guard let nodeBin = findNodeBinary() else {
            return .failure(NSError(domain: "ai-chat", code: 2, userInfo: [NSLocalizedDescriptionKey: "Node.js 20+ was not found. Reinstall the bundled ai-chat.dmg or install Node.js."]))
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodeBin)
        var args = [entrypoint.path, "serve", "--lan", "--tls", "--no-open", "--daemon"]
        if restart {
            args.append(contentsOf: ["--restart", "--force"])
        }
        proc.arguments = args

        // Ensure PATH includes standard macOS tool paths (openssl, gh, claude, agy, codex, etc.)
        var env = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let extraPaths = [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "\(home)/.local/bin",
            "\(home)/.npm-global/bin",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ]
        let existingPath = env["PATH"] ?? ""
        env["PATH"] = (extraPaths + [existingPath]).filter { !$0.isEmpty }.joined(separator: ":")
        proc.environment = env

        let pipe = Pipe()
        proc.standardError = pipe
        proc.standardOutput = pipe

        do {
            try proc.run()
            proc.waitUntilExit()
            if proc.terminationStatus != 0 {
                let errData = pipe.fileHandleForReading.readDataToEndOfFile()
                let msg = String(data: errData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
                return .failure(NSError(domain: "ai-chat", code: Int(proc.terminationStatus), userInfo: [NSLocalizedDescriptionKey: msg?.isEmpty == false ? msg! : "ai-chat serve exited with code \(proc.terminationStatus)"]))
            }
            serverStartedByApp = true
            return .success(())
        } catch {
            return .failure(error)
        }
    }

    private func ensureServerRunningAndLoad(forceRestart: Bool = false) {
        Task { @MainActor in
            if !forceRestart {
                let initial = await checkHealth()
                if initial.ok {
                    updateLanUrl(initial.lanUrl)
                    webView.load(URLRequest(url: serverBaseURL))
                    startHealthPolling()
                    return
                }
            }

            loadLoadingScreen(message: forceRestart ? "Restarting local ai-chat server…" : "Starting local ai-chat server…")
            let result = await Task.detached(priority: .userInitiated) { () -> Result<Void, Error> in
                return await self.spawnBundledServer(restart: forceRestart)
            }.value

            if case .failure(let err) = result {
                loadErrorScreen(message: err.localizedDescription)
                return
            }

            for _ in 0..<40 {
                let status = await checkHealth()
                if status.ok {
                    updateLanUrl(status.lanUrl)
                    webView.load(URLRequest(url: serverBaseURL))
                    startHealthPolling()
                    return
                }
                try? await Task.sleep(nanoseconds: 200_000_000)
            }

            loadErrorScreen(message: "Local server did not become ready on http://127.0.0.1:\(defaultPort). Check ~/.ai-chat/logs/server.log.")
        }
    }

    private func startHealthPolling() {
        healthTimer?.invalidate()
        healthTimer = Timer.scheduledTimer(withTimeInterval: 15.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                let status = await self.checkHealth()
                if status.ok {
                    self.updateLanUrl(status.lanUrl)
                }
            }
        }
    }

    private func updateLanUrl(_ url: String?) {
        latestLanUrl = url
        if let url, !url.isEmpty {
            lanUrlMenuItem?.title = "Copy Phone URL (\(url))"
            lanUrlMenuItem?.isEnabled = true
        } else {
            lanUrlMenuItem?.title = "Copy Phone LAN URL"
            lanUrlMenuItem?.isEnabled = false
        }
    }

    // MARK: - Actions

    @objc private func reloadWebView() {
        if webView.url?.host == "127.0.0.1" || webView.url?.host == "localhost" {
            webView.reload()
        } else {
            ensureServerRunningAndLoad(forceRestart: false)
        }
    }

    @objc private func goBack() {
        if webView.canGoBack { webView.goBack() }
    }

    @objc private func goForward() {
        if webView.canGoForward { webView.goForward() }
    }

    @objc private func openInBrowser() {
        NSWorkspace.shared.open(serverBaseURL)
    }

    @objc private func copyLanUrl() {
        guard let url = latestLanUrl else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(url, forType: .string)
    }

    @objc private func restartServer() {
        ensureServerRunningAndLoad(forceRestart: true)
    }

    // MARK: - WKNavigationDelegate & WKUIDelegate

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let host = url.host?.lowercased() ?? ""
        let isLocal = host == "127.0.0.1" || host == "localhost" || url.scheme == "about" || url.scheme == "data"
        if !isLocal && (url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto") {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    // MARK: - Native Splash / Error HTML

    private func loadLoadingScreen(message: String) {
        let escaped = escapeHtml(message)
        let html = """
        <!doctype html>
        <html>
        <head><meta charset="utf-8"><style>
          :root { color-scheme: light dark; }
          body { margin:0; height:100vh; display:flex; align-items:center; justify-content:center;
                 font-family:-apple-system,BlinkMacSystemFont,sans-serif; background:#0b1120; color:#e2e8f0; }
          @media (prefers-color-scheme: light) { body { background:#f8fafc; color:#0f172a; } }
          .box { text-align:center; padding:24px; }
          .spin { width:28px; height:28px; border:3px solid rgba(59,130,246,.25); border-top-color:#3b82f6;
                  border-radius:50%; margin:0 auto 14px; animation:s .8s linear infinite; }
          @keyframes s { to { transform:rotate(360deg); } }
          p { margin:0; font-size:14px; opacity:.85; }
        </style></head>
        <body><div class="box"><div class="spin"></div><p>\(escaped)</p></div></body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func loadErrorScreen(message: String) {
        let escaped = escapeHtml(message)
        let html = """
        <!doctype html>
        <html>
        <head><meta charset="utf-8"><style>
          :root { color-scheme: light dark; }
          body { margin:0; height:100vh; display:flex; align-items:center; justify-content:center;
                 font-family:-apple-system,BlinkMacSystemFont,sans-serif; background:#0b1120; color:#e2e8f0; }
          @media (prefers-color-scheme: light) { body { background:#f8fafc; color:#0f172a; } }
          .box { max-width:460px; padding:24px; border:1px solid rgba(148,163,184,.25); border-radius:12px; }
          h2 { margin:0 0 8px; font-size:16px; color:#f87171; }
          p { margin:0; font-size:13px; line-height:1.5; white-space:pre-wrap; opacity:.9; }
        </style></head>
        <body><div class="box"><h2>Unable to start ai-chat</h2><p>\(escaped)</p></div></body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func escapeHtml(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = AiChatAppDelegate()
    app.delegate = delegate
    app.run()
}

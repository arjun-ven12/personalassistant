import SwiftUI
import UIKit
import WebKit
import Network

@main
struct AthenaLabApp: App {
    init() {
        // Never reuse an earlier build's private server override.
        UserDefaults.standard.removeObject(forKey: "athenaOrigin")
    }

    var body: some Scene {
        WindowGroup { AthenaRoot().preferredColorScheme(.dark) }
    }
}

private struct AthenaRoot: View {
    @Environment(\.scenePhase) private var phase
    @State private var site = AthenaSite.workspace
    @State private var route: String?
    @State private var revision = UUID()
    @State private var disconnect = false
    @State private var clearing = false
    @State private var disconnected = false

    var body: some View {
        ZStack {
            Color(red: 0.04, green: 0.06, blue: 0.09).ignoresSafeArea()
            if clearing {
                ProgressView("Clearing local session…")
            } else if disconnected {
                Button("Open Athena") { disconnected = false }.buttonStyle(.borderedProminent)
            } else {
                AthenaBrowser(site: site, route: route, revision: revision, switchSite: { destination in
                    route = nil
                    site = destination
                }, disconnect: { disconnect = true }).id(site)
            }
            if phase != .active {
                Color(red: 0.04, green: 0.06, blue: 0.09).ignoresSafeArea()
            }
        }
        .onOpenURL { url in
            guard site == .lab, !clearing, !disconnected, let destination = AthenaSite.labRoute(url) else { return }
            route = destination
            revision = UUID()
        }
        .alert("Disconnect this device?", isPresented: $disconnect) {
            Button("Cancel", role: .cancel) {}
            Button("Disconnect", role: .destructive) {
                clearing = true
                WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                                                         modifiedSince: .distantPast) {
                    site = .workspace
                    route = nil
                    disconnected = true
                    clearing = false
                }
            }
        } message: { Text("Sign out in Athena first to revoke the server session. Disconnect clears this app’s local session.") }
    }
}

private struct AthenaBrowser: UIViewControllerRepresentable {
    let site: AthenaSite
    let route: String?
    let revision: UUID
    let switchSite: (AthenaSite) -> Void
    let disconnect: () -> Void

    func makeUIViewController(context: Context) -> AthenaBrowserController {
        AthenaBrowserController(site: site, switchSite: switchSite, disconnect: disconnect)
    }

    func updateUIViewController(_ controller: AthenaBrowserController, context: Context) {
        controller.open(route: route, revision: revision)
    }

    static func dismantleUIViewController(_ controller: AthenaBrowserController, coordinator: ()) {
        controller.detach()
    }
}

private final class AthenaBrowserController: UIViewController, WKNavigationDelegate, WKUIDelegate,
    WKScriptMessageHandler, UIDocumentPickerDelegate, WKDownloadDelegate {
    private let site: AthenaSite
    private let switchSite: (AthenaSite) -> Void
    private let disconnect: () -> Void
    private let network = NWPathMonitor()
    private var online: Bool?
    private var revision: UUID?
    private var browser: WKWebView!
    private var signInWindow: WKWebView?
    private var stack: UIStackView!
    private var ready = false
    private var failed = false
    private var rulesInstalled = false
    private var compilingRules = false
    private var historyObservation: NSKeyValueObservation?
    private let closePopup = UIButton(type: .system)
    private let retry = UIButton(type: .system)
    private let disconnectButton = UIButton(type: .system)
    private let status = UILabel()
    private let speech = AthenaSpeech()
    private var lastSelectionFeedback: TimeInterval = 0
    private var exportDirectory: URL?
    private var download: WKDownload?
    private var downloadFile: URL?

    init(site: AthenaSite, switchSite: @escaping (AthenaSite) -> Void, disconnect: @escaping () -> Void) {
        self.site = site
        self.switchSite = switchSite
        self.disconnect = disconnect
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { return nil }

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        if site == .lab {
            config.userContentController.add(self, name: "athenaLabExport")
        } else {
            config.userContentController.add(self, name: "athenaSpeech")
            config.userContentController.add(self, name: "athenaHomeSelection")
            config.userContentController.addUserScript(AthenaSpeech.script)
        }
        browser = WKWebView(frame: .zero, configuration: config)
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.allowsBackForwardNavigationGestures = true
        browser.isOpaque = false
        browser.backgroundColor = UIColor(red: 0.04, green: 0.06, blue: 0.09, alpha: 1)
        browser.scrollView.keyboardDismissMode = .interactive
        browser.alpha = 0
        if site == .lab {
            let back = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(returnToWorkspace(_:)))
            back.edges = .left
            browser.addGestureRecognizer(back)
            labBack = back
            historyObservation = browser.observe(\.canGoBack, options: [.initial, .new]) { [weak self] view, _ in
                self?.labBack?.isEnabled = !view.canGoBack
            }
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resumePage), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(suspendPage), name: UIApplication.didEnterBackgroundNotification, object: nil)
        network.pathUpdateHandler = { [weak self] path in
            let connected = path.status == .satisfied
            DispatchQueue.main.async { self?.connectivityChanged(connected) }
        }
        network.start(queue: DispatchQueue(label: "app.athena.connectivity"))
        closePopup.setTitle("Close sign-in", for: .normal)
        closePopup.addTarget(self, action: #selector(closeSignInWindow), for: .touchUpInside)
        closePopup.isHidden = true
        disconnectButton.setTitle("Disconnect", for: .normal)
        disconnectButton.addTarget(self, action: #selector(confirmDisconnect), for: .touchUpInside)
        retry.setTitle("Retry", for: .normal)
        retry.addTarget(self, action: #selector(reloadPage), for: .touchUpInside)
        disconnectButton.isHidden = true
        retry.isHidden = true
        status.numberOfLines = 0
        status.textAlignment = .center
        status.font = .preferredFont(forTextStyle: .body)
        status.adjustsFontForContentSizeCategory = true
        stack = UIStackView(arrangedSubviews: [status, retry, disconnectButton, closePopup, browser])
        stack.axis = .vertical
        view = stack
    }

    private var labBack: UIScreenEdgePanGestureRecognizer?

    func open(route: String?, revision: UUID) {
        guard self.revision != revision else { return }
        self.revision = revision
        loadViewIfNeeded()
        if let route, site == .lab, ready, signInWindow == nil, site.contains(browser.url) {
            browser.load(URLRequest(url: URL(string: site.entry.absoluteString + "#" + route)!))
        } else if browser.url == nil && !browser.isLoading {
            reloadPage()
        }
    }

    func detach() {
        network.cancel()
        historyObservation?.invalidate()
        historyObservation = nil
        NotificationCenter.default.removeObserver(self)
        speech.stop()
        closeSignInWindow()
        browser?.stopLoading()
        browser?.configuration.userContentController.removeAllScriptMessageHandlers()
        download?.cancel { _ in }
        download = nil
        cleanupExport()
    }

    @objc private func returnToWorkspace(_ gesture: UIScreenEdgePanGestureRecognizer) {
        guard gesture.state == .ended, gesture.translation(in: view).x > 64,
              !browser.canGoBack, signInWindow == nil, ready else { return }
        browser.evaluateJavaScript("""
            (() => {
                const dialog = [...document.querySelectorAll('dialog[open]')].pop();
                if (dialog) { dialog.close(); return false; }
                return true;
            })()
            """) { [weak self] value, _ in
            if value as? Bool == true { self?.switchSite(.workspace) }
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard webView === browser, site == .lab, ready, site.contains(browser.url),
              navigationAction.sourceFrame.isMainFrame, signInWindow == nil,
              navigationAction.request.url?.absoluteString == "about:blank" else { return nil }
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let popup = WKWebView(frame: .zero, configuration: configuration)
        popup.navigationDelegate = self
        popup.uiDelegate = self
        signInWindow = popup
        closePopup.isHidden = false
        browser.isHidden = true
        stack.addArrangedSubview(popup)
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) {
        if webView === signInWindow { closeSignInWindow() }
    }

    @objc private func closeSignInWindow() {
        guard let popup = signInWindow else { return }
        signInWindow = nil
        closePopup.isHidden = true
        popup.stopLoading()
        stack.removeArrangedSubview(popup)
        popup.removeFromSuperview()
        browser.isHidden = false
        if ready { status.isHidden = true }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if webView === signInWindow {
            let blank = url?.absoluteString == "about:blank" && (webView.url == nil || webView.url?.absoluteString == "about:blank")
            decisionHandler(action.targetFrame?.isMainFrame == true && (blank || AthenaSite.issuer(url)) ? .allow : .cancel)
            return
        }
        guard webView === browser, action.targetFrame?.isMainFrame != false else {
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame == nil {
            let popup = site == .lab && ready && site.contains(browser.url) && action.sourceFrame.isMainFrame &&
                url?.absoluteString == "about:blank" && signInWindow == nil
            decisionHandler(popup ? .allow : .cancel)
        } else if site == .workspace, ready, site.contains(browser.url), action.sourceFrame.isMainFrame,
                  action.navigationType == .linkActivated, url?.absoluteString == AthenaSite.lab.entry.absoluteString {
            decisionHandler(.cancel)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            switchSite(.lab)
        } else if site == .workspace, action.shouldPerformDownload, ready, action.sourceFrame.isMainFrame,
                  site.contains(browser.url), url?.absoluteString.hasPrefix("blob:" + site.rawValue + "/") == true {
            decisionHandler(.download)
        } else {
            decisionHandler(site.contains(url) ? .allow : .cancel)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let url = response.response.url
        let permitted = webView === signInWindow
            ? AthenaSite.issuer(url, response: true) || url?.absoluteString == "about:blank"
            : webView === browser && site.contains(url)
        decisionHandler(response.isForMainFrame && permitted ? .allow : .cancel)
    }

    private func trustedFrame(_ frame: WKFrameInfo) -> Bool {
        let source = frame.securityOrigin
        return ready && signInWindow == nil && frame.isMainFrame &&
            source.protocol == "https" && source.host == site.entry.host && (source.port == 0 || source.port == 443) &&
            site.contains(frame.request.url) && site.contains(browser.url)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let permitted = webView === browser && site == .workspace && trustedFrame(frame) &&
            origin.protocol == "https" && origin.host == site.entry.host && (origin.port == 0 || origin.port == 443) &&
            UIApplication.shared.applicationState == .active && (type == .microphone || type == .camera)
        decisionHandler(permitted ? .prompt : .deny)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard webView === browser else { return }
        speech.stop()
        ready = false
        failed = false
        retry.isHidden = true
        disconnectButton.isHidden = true
        browser.alpha = 0
        status.text = "Connecting to Athena…"
        status.isHidden = false
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === browser else { return }
        webView.evaluateJavaScript("document.querySelector('meta[name=athena-lab-client]')?.content === '1'") { [weak self] value, _ in
            guard let self, self.site.contains(webView.url), !self.failed else { return }
            self.ready = value as? Bool == true
            guard self.ready else { self.showFailure("Athena could not load."); return }
            self.browser.alpha = 1
            self.status.isHidden = true
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        if webView === signInWindow {
            closeSignInWindow()
            status.text = "Sign-in unavailable. Close and retry."
            status.isHidden = false
        } else if webView === browser {
            showFailure("Athena unreachable. Check your connection.")
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === signInWindow { closeSignInWindow() }
        else if webView === browser { showFailure("Athena stopped. Retry to restore your workspace.") }
    }

    private func showFailure(_ message: String) {
        speech.stop()
        failed = true
        ready = false
        browser.alpha = 0
        retry.isHidden = false
        disconnectButton.isHidden = false
        status.text = message
        status.isHidden = false
    }

    @objc private func confirmDisconnect() { disconnect() }

    @objc private func reloadPage() {
        guard !compilingRules else { return }
        if !rulesInstalled {
            compilingRules = true
            status.text = "Connecting to Athena…"
            status.isHidden = false
            guard let store = WKContentRuleListStore.default() else {
                compilingRules = false
                showFailure("Athena could not prepare its network restrictions.")
                return
            }
            store.compileContentRuleList(forIdentifier: "app.athena." + site.entry.host!,
                                         encodedContentRuleList: site.resourceRules) { [weak self] rules, _ in
                guard let self else { return }
                self.compilingRules = false
                guard let rules else {
                    self.showFailure("Athena could not prepare its network restrictions.")
                    return
                }
                self.browser.configuration.userContentController.add(rules)
                self.rulesInstalled = true
                self.reloadPage()
            }
            return
        }
        browser.load(URLRequest(url: site.entry, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    private func connectivityChanged(_ connected: Bool) {
        let reconnected = online == false && connected
        online = connected
        if reconnected && failed && UIApplication.shared.applicationState == .active { reloadPage() }
        if !connected && ready { suspendPage() }
    }

    @objc private func suspendPage() {
        speech.stop()
        browser.setCameraCaptureState(.none, completionHandler: nil)
        browser.setMicrophoneCaptureState(.none, completionHandler: nil)
        if ready, site.contains(browser.url) {
            browser.evaluateJavaScript("window.dispatchEvent(new Event('athena-ios-suspend'))")
        }
    }

    @objc private func resumePage() {
        if failed && online == true { reloadPage(); return }
        guard ready, site.contains(browser.url) else { return }
        browser.evaluateJavaScript("window.dispatchEvent(new Event('athena-lab-resume'))")
    }

    private struct Export: Decodable { let name: String; let type: String; let data: String }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === browser, trustedFrame(message.frameInfo),
              UIApplication.shared.applicationState == .active else { return }
        if site == .workspace, message.name == "athenaHomeSelection" {
            let now = ProcessInfo.processInfo.systemUptime
            guard message.body as? String == "selection", now - lastSelectionFeedback >= 0.2,
                  !UIAccessibility.isReduceMotionEnabled else { return }
            lastSelectionFeedback = now
            UISelectionFeedbackGenerator().selectionChanged()
            return
        }
        if site == .workspace, message.name == "athenaSpeech" {
            speech.receive(message.body, browser: browser, presenter: self)
            return
        }
        guard site == .lab, message.name == "athenaLabExport", exportDirectory == nil, presentedViewController == nil,
              let value = message.body as? String, value.utf8.count <= 2 * 1024 * 1024,
              let request = try? JSONDecoder().decode(Export.self, from: Data(value.utf8)),
              ["application/json", "text/plain", "text/markdown", "text/csv"].contains(request.type),
              request.name.range(of: #"^[a-zA-Z0-9_-]{1,120}\.(json|txt|md|csv)$"#, options: .regularExpression) != nil else { return }
        do {
            let file = try exportFile(name: request.name)
            try Data(request.data.utf8).write(to: file, options: [.atomic, .completeFileProtection])
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = self
            present(picker, animated: true)
        } catch { exportFailed() }
    }

    private func exportFile(name: String) throws -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                                attributes: [.protectionKey: FileProtectionType.complete])
        exportDirectory = directory
        return directory.appendingPathComponent(name)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        guard webView === browser, ready, site == .workspace, site.contains(browser.url),
              self.download == nil, exportDirectory == nil, presentedViewController == nil else {
            download.cancel { _ in }
            return
        }
        self.download = download
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let pdf = response.mimeType == "application/pdf" &&
            suggestedFilename.range(of: #"^athena-[0-9a-fA-F-]{36}\.pdf$"#, options: .regularExpression) != nil
        let settings = response.mimeType == "application/json" && suggestedFilename == "athena-compute-settings.json"
        guard download === self.download, ready, site.contains(browser.url), pdf || settings,
              response.expectedContentLength > 0, response.expectedContentLength <= 2 * 1024 * 1024,
              let file = try? exportFile(name: suggestedFilename) else {
            completionHandler(nil)
            if download === self.download { exportFailed() }
            return
        }
        downloadFile = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard download === self.download, let file = downloadFile else { return }
        self.download = nil
        guard ready, site.contains(browser.url), presentedViewController == nil,
              UIApplication.shared.applicationState == .active,
              let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              size > 0, size <= 2 * 1024 * 1024 else { exportFailed(); return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { [weak self] _, _, _, _ in self?.cleanupExport() }
        present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if download === self.download { exportFailed() }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { cleanupExport() }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { cleanupExport() }

    private func exportFailed() {
        cleanupExport()
        status.text = "The file could not be prepared."
        status.isHidden = false
    }

    private func cleanupExport() {
        download = nil
        downloadFile = nil
        if let directory = exportDirectory { try? FileManager.default.removeItem(at: directory) }
        exportDirectory = nil
    }
}

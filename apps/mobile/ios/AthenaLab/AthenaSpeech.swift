import AVFoundation
import Speech
import UIKit
import WebKit

// The shared voice runtime still owns capture leases, wake words, intents and approvals.
// Only on-device recognition results cross this bridge. Audio stays in the input tap.
final class AthenaSpeech {
    static var script: WKUserScript {
        WKUserScript(source: """
        (() => {
          if (location.origin !== '\(AthenaSite.workspace.rawValue)' ||
              location.pathname !== '/mobile-lab.html' || location.search) return;
          let active;
          const send = body => window.webkit.messageHandlers.athenaSpeech.postMessage(body);
          class OnDeviceRecognition extends EventTarget {
            start() {
              if (active && active !== this) throw new DOMException('Already listening', 'InvalidStateError');
              active = this;
              send({ action: 'start', language: this.lang || 'en-US' });
            }
            abort() {
              if (active !== this) return;
              active = undefined;
              send({ action: 'stop' });
            }
            stop() { this.abort(); }
          }
          window.athenaOnDeviceRecognition = OnDeviceRecognition;
          window.addEventListener('athena-ios-suspend', () => {
            const session = active;
            session?.abort();
            session?.onerror?.({ error: 'aborted' });
            window.speechSynthesis?.cancel();
          });
          window.addEventListener('pagehide', () => active?.abort());
          window.athenaSpeechResult = (text, confidence, final, error) => {
            const session = active;
            if (!session) return;
            if (error) {
              active = undefined;
              session.onerror?.({ error });
            } else {
              const result = [{ transcript: text, confidence }];
              result.isFinal = final;
              session.onresult?.({ resultIndex: 0, results: [result] });
              if (final) session.onend?.();
            }
          };
        })()
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    private let engine = AVAudioEngine()
    private var task: SFSpeechRecognitionTask?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var recognizer: SFSpeechRecognizer?
    private var generation: UUID?
    private weak var browser: WKWebView?
    private var permitted = false

    func receive(_ body: Any, browser: WKWebView, presenter: UIViewController) {
        guard let message = body as? [String: String] else { return }
        if message == ["action": "stop"] {
            stop()
            return
        }
        guard message.count == 2, message["action"] == "start", let language = message["language"],
              language.range(of: #"^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,2}$"#, options: .regularExpression) != nil,
              generation == nil else { return }
        self.browser = browser
        let id = UUID()
        generation = id
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)),
              recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else {
            fail("language-not-supported")
            return
        }
        self.recognizer = recognizer
        if permitted {
            start(id)
            return
        }
        guard presenter.presentedViewController == nil else { fail("not-allowed"); return }
        let alert = UIAlertController(title: "Start listening?", message: "Athena uses on-device speech recognition. Stop listening in Ask to release the microphone.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
            if self?.generation == id { self?.fail("not-allowed") }
        })
        alert.addAction(UIAlertAction(title: "Listen", style: .default) { [weak self] _ in
            guard let self, self.generation == id else { return }
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async {
                    guard self.generation == id else { return }
                    guard status == .authorized else { self.fail("not-allowed"); return }
                    AVAudioSession.sharedInstance().requestRecordPermission { granted in
                        DispatchQueue.main.async {
                            guard self.generation == id else { return }
                            guard granted else { self.fail("not-allowed"); return }
                            self.permitted = true
                            self.start(id)
                        }
                    }
                }
            }
        })
        presenter.present(alert, animated: true)
    }

    private func start(_ id: UUID) {
        guard generation == id, let recognizer, recognizer.supportsOnDeviceRecognition,
              UIApplication.shared.applicationState == .active, AthenaSite.workspace.contains(browser?.url) else {
            fail("aborted")
            return
        }
        let audio = AVAudioSession.sharedInstance()
        do {
            try audio.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker])
            try audio.setActive(true)
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { fail("audio-capture"); return }
            let request = SFSpeechAudioBufferRecognitionRequest()
            request.requiresOnDeviceRecognition = true
            request.shouldReportPartialResults = true
            self.request = request
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
            task = recognizer.recognitionTask(with: request) { [weak self] result, error in
                DispatchQueue.main.async {
                    guard let self, self.generation == id else { return }
                    if let result {
                        let text = result.bestTranscription.formattedString
                        guard text.utf8.count <= 2000 else { self.fail("aborted"); return }
                        let confidence = result.bestTranscription.segments.last?.confidence ?? 0
                        self.send(text, confidence: confidence, final: result.isFinal)
                        if result.isFinal { self.finish() }
                    } else if error != nil { self.fail("audio-capture") }
                }
            }
            try engine.start()
        } catch { fail("audio-capture") }
    }

    private func send(_ text: String, confidence: Float, final: Bool, error: String = "") {
        guard let browser, AthenaSite.workspace.contains(browser.url) else { return }
        browser.callAsyncJavaScript("window.athenaSpeechResult?.(text, confidence, final, error)",
            arguments: ["text": text, "confidence": confidence, "final": final, "error": error],
            in: nil, in: .page, completionHandler: nil)
    }

    private func fail(_ error: String) {
        send("", confidence: 0, final: false, error: error)
        stop()
    }

    func stop() {
        permitted = false
        finish()
    }

    private func finish() {
        generation = nil
        if request != nil {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            request?.endAudio()
        }
        task?.cancel()
        task = nil
        request = nil
        recognizer = nil
        if permitted == false {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }
}

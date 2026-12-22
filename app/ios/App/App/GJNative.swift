import UIKit
import AuthenticationServices
import CryptoKit
import SafariServices
import UserNotifications
import Capacitor

/// 게임(웹 화면)이 부르는 앱 전용 기능. 게임에서는 `Capacitor.Plugins.GJNative`로 써요.
///
/// - `info`      앱 버전과 빌드 번호
/// - `login`     카카오·구글 로그인. iOS의 로그인 전용 창에서 열고 `gukjang://`로 돌아온 주소를 돌려줘요
/// - `apple`     Apple로 로그인. 이름과 이메일은 묻지 않아요
/// - `sha256`    로그인 확인값 계산 (웹 화면에 `crypto.subtle`이 없을 때)
/// - `haptic`    진동
/// - `remind`    오늘의 차트 알림(기기 안에서만 예약, 서버로 아무것도 안 보내요)
/// - `share`     iOS 공유 창 (결과 글과 카드 그림)
/// - `copy`      글자 복사
/// - `page`      사이트의 글 페이지를 앱 안의 사파리 창으로 열기
/// - `settings`  iOS 설정의 이 앱 화면 열기
@objc(GJNative)
public final class GJNative: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GJNative"
    public let jsName = "GJNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "login", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "apple", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sha256", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remind", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "copy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "page", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "settings", returnType: CAPPluginReturnPromise)
    ]

    /// 로그인을 마친 서버가 돌려보내는 주소의 앞부분. worker/src/index.js의 APPRET과 같아야 해요.
    private static let scheme = "gukjang"
    private static let remindPrefix = "gj.daily."

    private var webSession: ASWebAuthenticationSession?
    private var appleCall: CAPPluginCall?

    // MARK: - 앱 정보

    @objc func info(_ call: CAPPluginCall) {
        let info = Bundle.main.infoDictionary
        call.resolve([
            "ver": info?["CFBundleShortVersionString"] as? String ?? "",
            "build": Int(info?["CFBundleVersion"] as? String ?? "") ?? 0
        ])
    }

    @objc func settings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.reject("settings", "fail")
                return
            }
            UIApplication.shared.open(url) { opened in call.resolve(["ok": opened]) }
        }
    }

    /// 글 페이지(게임 방법, 개인정보처리방침 등). 닫으면 하던 화면 그대로예요.
    @objc func page(_ call: CAPPluginCall) {
        guard let text = call.getString("url"), let url = URL(string: text), url.scheme == "https" else {
            call.reject("url", "fail")
            return
        }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("busy", "fail")
                return
            }
            host.present(SFSafariViewController(url: url), animated: true) { call.resolve() }
        }
    }

    // MARK: - 공유와 복사

    /// `{text, png, name}`을 iOS 공유 창으로 보내요. `png`는 `data:image/png;base64,`로 시작하는 카드 그림이고 없어도 돼요.
    /// 돌려주는 값: `{ok}` 끝까지 보냈으면 참, 그냥 닫았으면 거짓
    @objc func share(_ call: CAPPluginCall) {
        var items: [Any] = []
        if let encoded = call.getString("png")?.split(separator: ",").last,
           let data = Data(base64Encoded: String(encoded)) {
            let file = FileManager.default.temporaryDirectory
                .appendingPathComponent(call.getString("name") ?? "gukjang")
                .appendingPathExtension("png")
            if (try? data.write(to: file, options: .atomic)) != nil { items.append(file) }
        }
        if let text = call.getString("text"), !text.isEmpty { items.append(text) }

        DispatchQueue.main.async {
            guard !items.isEmpty, let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("busy", "fail")
                return
            }
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            sheet.completionWithItemsHandler = { _, completed, _, _ in call.resolve(["ok": completed]) }
            sheet.popoverPresentationController?.sourceView = host.view
            host.present(sheet, animated: true)
        }
    }

    @objc func copy(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        DispatchQueue.main.async {
            UIPasteboard.general.string = text
            call.resolve()
        }
    }

    // MARK: - 로그인

    @objc func login(_ call: CAPPluginCall) {
        guard let text = call.getString("url"), let url = URL(string: text), url.scheme == "https" else {
            call.reject("url", "fail")
            return
        }
        DispatchQueue.main.async {
            self.webSession?.cancel()
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.scheme) { [weak self] back, error in
                self?.webSession = nil
                if let back {
                    call.resolve(["url": back.absoluteString])
                } else {
                    let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
                    call.reject(error?.localizedDescription ?? "login", cancelled ? "cancel" : "fail")
                }
            }
            session.presentationContextProvider = self
            self.webSession = session
            if !session.start() {
                self.webSession = nil
                call.reject("start", "fail")
            }
        }
    }

    @objc func apple(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.appleCall?.reject("replaced", "cancel")
            self.appleCall = call
            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = []
            request.nonce = call.getString("nonce")
            request.state = call.getString("state")
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            controller.performRequests()
        }
    }

    /// `{text}`의 SHA-256을 base64url로 돌려줘요.
    @objc func sha256(_ call: CAPPluginCall) {
        let digest = SHA256.hash(data: Data((call.getString("text") ?? "").utf8))
        let text = Data(digest).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        call.resolve(["b64u": text])
    }

    // MARK: - 진동

    @objc func haptic(_ call: CAPPluginCall) {
        let kind = call.getString("k") ?? "light"
        DispatchQueue.main.async {
            switch kind {
            case "win": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "lose": UINotificationFeedbackGenerator().notificationOccurred(.error)
            case "warn": UINotificationFeedbackGenerator().notificationOccurred(.warning)
            case "heavy": UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
            case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            call.resolve()
        }
    }

    // MARK: - 오늘의 차트 알림

    /// `{ask, items: [{at, title, body}]}` 예약해 둔 알림을 모두 지우고 `items`로 바꿔요. `at`은 1970년부터 밀리초.
    /// `ask`가 참이고 아직 묻지 않았으면 알림 허락을 물어요. 돌려주는 값: `{status: granted | denied | ask}`
    @objc func remind(_ call: CAPPluginCall) {
        let items = (call.getArray("items") ?? []).compactMap { $0 as? JSObject }
        let ask = call.getBool("ask") ?? false
        let center = UNUserNotificationCenter.current()

        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                Self.schedule(items, on: center) { call.resolve(["status": "granted"]) }
            case .notDetermined where ask:
                center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
                    guard granted else {
                        call.resolve(["status": "denied"])
                        return
                    }
                    Self.schedule(items, on: center) { call.resolve(["status": "granted"]) }
                }
            case .notDetermined:
                call.resolve(["status": "ask"])
            default:
                Self.schedule([], on: center) { call.resolve(["status": "denied"]) }
            }
        }
    }

    private static func schedule(_ items: [JSObject], on center: UNUserNotificationCenter, done: @escaping () -> Void) {
        center.getPendingNotificationRequests { pending in
            center.removePendingNotificationRequests(
                withIdentifiers: pending.map(\.identifier).filter { $0.hasPrefix(remindPrefix) })
            for (index, item) in items.prefix(30).enumerated() {
                guard let millis = (item["at"] as? NSNumber)?.doubleValue else { continue }
                let date = Date(timeIntervalSince1970: millis / 1000)
                guard date > Date() else { continue }
                let content = UNMutableNotificationContent()
                content.title = item["title"] as? String ?? ""
                content.body = item["body"] as? String ?? ""
                content.sound = .default
                let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: date)
                center.add(UNNotificationRequest(
                    identifier: remindPrefix + String(index),
                    content: content,
                    trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)))
            }
            done()
        }
    }
}

// MARK: - 로그인 창을 띄울 자리와 Apple 로그인 결과

extension GJNative: ASWebAuthenticationPresentationContextProviding, ASAuthorizationControllerPresentationContextProviding, ASAuthorizationControllerDelegate {
    private var anchor: ASPresentationAnchor {
        bridge?.webView?.window ?? ASPresentationAnchor()
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { anchor }
    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { anchor }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let call = appleCall else { return }
        appleCall = nil
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let data = credential.authorizationCode,
              let code = String(data: data, encoding: .utf8)
        else {
            call.reject("code", "fail")
            return
        }
        call.resolve(["code": code, "state": credential.state ?? ""])
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        guard let call = appleCall else { return }
        appleCall = nil
        let cancelled = (error as? ASAuthorizationError)?.code == .canceled
        call.reject(error.localizedDescription, cancelled ? "cancel" : "fail")
    }
}

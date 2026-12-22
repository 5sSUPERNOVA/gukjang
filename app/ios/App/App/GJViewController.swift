import UIKit
import WebKit
import Capacitor

/// 게임 화면. 웹뷰 하나가 화면 전체를 쓰고, 앱에만 있는 기능은 GJNative가 맡아요.
final class GJViewController: CAPBridgeViewController {
    /// 첫 화면(로딩) 배경 #0d0e14. 실행 화면(LaunchScreen)과 같은 색이라 켤 때 깜빡이지 않아요.
    static let night = UIColor(red: 13 / 255, green: 14 / 255, blue: 20 / 255, alpha: 1)

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(GJNative())
        statusBarStyle = .lightContent
        #if DEBUG
        // 자동 화면 시험(AppUITests)이 넘긴 준비 스크립트. 출시용(Release) 빌드에는 들어가지 않아요.
        if let script = ProcessInfo.processInfo.environment["GJ_TEST_JS"], !script.isEmpty {
            webView?.configuration.userContentController.addUserScript(
                WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        #endif
    }
}

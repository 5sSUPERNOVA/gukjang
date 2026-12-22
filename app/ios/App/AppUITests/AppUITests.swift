import XCTest

/// 앱을 시뮬레이터에서 실제로 켜서 화면을 찍고, 웹에는 없는 부분(광고, 추적 허락, 로그인 창)이 도는지 봐요.
/// 깃허브의 '아이폰 앱' 작업이 돌려요 (.github/workflows/ios.yml).
///
/// 오늘의 차트는 열지 않고 계정도 만들지 않아요. 저장 기록은 시험마다 새로 채워 넣어요.
@MainActor
final class AppUITests: XCTestCase {
    private lazy var app = XCUIApplication()
    private lazy var springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    // MARK: - 도구

    /// 앱을 켜요. `state`는 게임 저장 기록(자바스크립트 객체)이고, 없으면 처음 온 사람이에요. 안에서 `t`는 오늘 날짜(20261222 모양)예요.
    private func open(_ name: String, state: String? = nil) {
        let save = state.map { "localStorage.setItem('gukjang-v1', JSON.stringify(\($0)));" } ?? ""
        app.launchEnvironment["GJ_TEST_JS"] = """
        (function () {
          if (localStorage.getItem('gj-ui') === '\(name)') return;
          localStorage.clear();
          localStorage.setItem('gj-ui', '\(name)');
          var d = new Date(Date.now() + 9 * 36e5);
          var t = d.getUTCFullYear() * 1e4 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
          \(save)
        })();
        """
        app.launch()
    }

    /// 튜토리얼을 마치고 `played`판을 한 사람의 저장 기록
    private func player(bal: Int, played: Int, more: String = "") -> String {
        """
        {v: 1, bal: \(bal), story: true, tut: true, tutPaid: true, last: {size: .25, lev: 3},
         att: {last: t, streak: 5, ins: 0, g: 0}, intro: {d0: 20261201, ann: {acct: 1, shop: 1, ipo: 1}},
         st: {played: \(played), win: \(played / 2), liq: 1, drm: 1, am: 1} \(more)}
        """
    }

    private func shot(_ name: String) {
        let screen = XCUIScreen.main.screenshot()
        let keep = XCTAttachment(screenshot: screen)
        keep.name = name
        keep.lifetime = .keepAlways
        add(keep)
        if let dir = ProcessInfo.processInfo.environment["GJ_SHOTS"] {
            try? screen.pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".png"))
        }
    }

    private func pause(_ seconds: TimeInterval) {
        _ = XCTWaiter.wait(for: [expectation(description: "pause")], timeout: seconds)
    }

    /// 글자가 `start`로 시작하는 버튼
    private func button(_ start: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    }

    @discardableResult
    private func press(_ start: String, wait: TimeInterval = 10) -> Bool {
        let target = button(start)
        guard target.waitForExistence(timeout: wait) else {
            XCTFail("버튼이 없어요: \(start)")
            shot("fail-" + start.replacingOccurrences(of: " ", with: ""))
            return false
        }
        target.tap()
        return true
    }

    /// 로딩 화면을 눌러 로비로
    private func enter() {
        XCTAssertTrue(button("화면을 눌러 시작").waitForExistence(timeout: 40), "로딩 화면이 끝나지 않았어요")
        button("화면을 눌러 시작").tap()
    }

    /// 추적 허락 창이 뜨면 허용을 눌러요
    private func answerTracking(name: String) {
        let alert = springboard.alerts.firstMatch
        guard alert.waitForExistence(timeout: 12) else {
            XCTFail("추적 허락 창이 안 떴어요")
            return
        }
        shot(name)
        let allow = alert.buttons.matching(NSPredicate(format: "label IN %@", ["허용", "Allow"])).firstMatch
        if allow.exists { allow.tap() } else { alert.buttons.element(boundBy: alert.buttons.count - 1).tap() }
    }

    // MARK: - 시험

    func testA_first() {
        open("first")
        XCTAssertTrue(button("화면을 눌러 시작").waitForExistence(timeout: 40))
        shot("01-boot")
        button("화면을 눌러 시작").tap()
        pause(3)
        shot("02-story")
    }

    func testB_lobby() {
        open("lobby", state: player(bal: 23_450_000, played: 12))
        enter()
        answerTracking(name: "03-tracking")
        pause(12)
        shot("04-lobby")
        press("메뉴")
        pause(2)
        shot("05-menu")
        app.swipeUp()
        pause(1)
        shot("06-menu-bottom")
    }

    func testC_round() {
        open("round", state: player(bal: 23_450_000, played: 1))
        enter()
        press("빠른 매매")
        pause(4)
        shot("07-entry")
        press("롱")
        pause(1)
        press("롱")
        pause(3)
        shot("08-play")
        pause(30)
        shot("09-result")
    }
}

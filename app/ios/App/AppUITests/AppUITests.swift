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
    /// `script`는 켤 때마다 게임보다 먼저 도는 자바스크립트예요.
    private func open(_ name: String, state: String? = nil, script: String = "") {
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
        \(script)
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

    /// 맨 위에 떠 있어서 정말 누를 수 있는 버튼. 창이 뜨면 뒤에 같은 이름의 버튼이 남아 있기도 해요.
    private func top(_ start: String) -> XCUIElement? {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", start)).allElementsBoundByIndex.last { $0.isHittable }
    }

    /// 화면 그림 옆에 글로 남겨요. `text`가 없으면 지금 화면의 구조를 남겨요(광고나 iOS 창처럼 이름을 모르는 버튼을 찾을 때).
    private func note(_ name: String, _ text: String? = nil) {
        guard let dir = ProcessInfo.processInfo.environment["GJ_SHOTS"] else { return }
        try? (text ?? app.debugDescription).write(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".txt"), atomically: true, encoding: .utf8)
    }

    /// 로딩 화면을 눌러 로비로
    private func enter() {
        XCTAssertTrue(button("화면을 눌러 시작").waitForExistence(timeout: 40), "로딩 화면이 끝나지 않았어요")
        button("화면을 눌러 시작").tap()
    }

    /// 추적 허락 창이 뜨면 허용을 눌러요. iOS는 이 창을 앱마다 한 번만 띄워서, 앞 시험에서 이미 답했으면 안 떠요(`must`가 아니면 그냥 넘어가요).
    private func answerTracking(name: String, must: Bool = false) {
        let alert = springboard.alerts.firstMatch
        guard alert.waitForExistence(timeout: must ? 20 : 5) else {
            if must { XCTFail("추적 허락 창이 안 떴어요") }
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
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "이용가")).firstMatch.exists, "첫 화면에 이용등급 표시가 없어요")
        shot("01-boot")
        button("화면을 눌러 시작").tap()
        pause(3)
        shot("02-story")
    }

    func testB_lobby() {
        open("lobby", state: player(bal: 23_450_000, played: 12))
        enter()
        answerTracking(name: "03-tracking", must: true)
        pause(12)
        shot("04-lobby")
        press("메뉴")
        pause(2)
        shot("05-menu")
        app.swipeUp()
        pause(1)
        shot("06-menu-bottom")
        press("게임 정보")
        XCTAssertTrue(app.staticTexts["이용등급"].waitForExistence(timeout: 5), "게임 정보 창에 이용등급이 없어요")
        shot("06b-game-info")
    }

    func testC_round() {
        open("round", state: player(bal: 23_450_000, played: 1))
        enter()
        press("빠른 매매")
        pause(4)
        shot("07-entry")
        press("롱")
        pause(1)
        press("롱 3배")   // 방향을 고르면 진입 버튼이 '롱 3배로 진입'으로 바뀌어요
        pause(3)
        shot("08-play")
        guard button("한 판 더").waitForExistence(timeout: 90) else {
            shot("fail-result")
            return XCTFail("결과 화면이 안 나왔어요")
        }
        pause(3)
        shot("09-result")

        // 결과 공유: 게임의 공유 창 → iOS 공유 창
        press("공유하기")
        pause(3)
        shot("10-share")
        top("공유하기")?.tap()
        pause(5)
        shot("11-share-sheet")
        note("11-share-sheet")
    }

    /// 시험용 보상 광고를 끝까지 보고 닫으면 지원금 300만 원이 들어와야 해요.
    func testD_reward() {
        open("reward", state: player(bal: 300_000, played: 1))
        enter()
        press("지원금 받기")
        answerTracking(name: "12-reward-tracking")
        pause(10)
        shot("13-reward-ad")
        pause(35)
        shot("14-reward-end")
        note("14-reward-end")
        for name in ["닫기", "광고 닫기", "Close", "Close Advertisement"] where app.buttons[name].exists {
            app.buttons[name].firstMatch.tap()
            break
        }
        pause(4)
        shot("15-reward-paid")
        XCTAssertFalse(button("지원금 받기").exists, "광고를 봤는데 지원금이 안 들어왔어요")
    }

    /// 카카오 로그인 창까지만 열고 취소해요. 계정은 만들지 않아요.
    func testE_login() {
        open("login", state: player(bal: 23_450_000, played: 1))
        enter()
        press("메뉴")
        press("계정 연동하기")
        pause(3)
        shot("16-login")
        press("카카오")
        let go = springboard.buttons.matching(NSPredicate(format: "label IN %@", ["계속", "Continue"])).firstMatch
        if go.waitForExistence(timeout: 10) {
            shot("17-login-ask")
            go.tap()
        }
        pause(12)
        shot("18-login-kakao")
        note("18-login-kakao")
        let cancel = app.buttons.matching(NSPredicate(format: "label IN %@", ["취소", "Cancel"])).firstMatch
        if cancel.exists { cancel.tap() }
        pause(3)
        shot("19-login-back")
    }

    /// 웹뷰에서 되는 것과 안 되는 것, 서버와 사이트에 닿는지를 기록에 남겨요.
    /// 시험하는 맥의 인터넷이 막혀도 나머지 점검은 끝나야 해서, 주소마다 15초까지만 기다리고 걸린 시간(ms)도 적어요.
    func testF_diag() {
        open("diag", state: player(bal: 23_450_000, played: 1), script: """
        addEventListener('load', async function () {
          var o = { secure: isSecureContext, subtle: !!(window.crypto && crypto.subtle), share: typeof navigator.share, clip: !!navigator.clipboard, at: location.origin };
          var p = document.createElement('div');
          p.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
          document.body.appendChild(p);
          o.safe = getComputedStyle(p).padding;
          o.size = [innerWidth, innerHeight, devicePixelRatio].join('x');
          var list = { app: 'https://gukjang.net/app.json', data: 'https://gukjang.net/manifest.json', login: 'https://api.gukjang.net/v1/auth/cfg' };
          await Promise.all(Object.keys(list).map(async function (k) {
            var stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 15000), from = Date.now();
            try { o[k] = (await fetch(list[k], { cache: 'no-store', signal: stop.signal })).status; } catch (e) { o[k] = 'fail ' + e.message; }
            clearTimeout(timer);
            o[k + 'Ms'] = Date.now() - from;
          }));
          try { o.info = await Capacitor.Plugins.GJNative.info(); } catch (e) { o.info = 'fail ' + e.message; }
          try { o.sha = (await Capacitor.Plugins.GJNative.sha256({ text: 'abc' })).b64u; } catch (e) { o.sha = 'fail ' + e.message; }
          var b = document.createElement('button');
          b.textContent = 'diag ' + JSON.stringify(o);
          b.style.cssText = 'position:fixed;left:0;top:120px;z-index:2147483647;width:100vw;font-size:11px;background:#fff;color:#000';
          document.body.appendChild(b);
        });
        """)
        let result = button("diag ")
        XCTAssertTrue(result.waitForExistence(timeout: 60), "점검 결과가 안 나왔어요")
        note("20-diag", result.label)
        XCTAssertTrue(result.label.contains("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0"), "sha256 값이 달라요")
    }
}

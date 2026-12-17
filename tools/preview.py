#!/usr/bin/env python3
"""국장생존기 내 컴퓨터에서 미리 보기 (파이썬 3.8 이상만 있으면 돼요, 따로 설치할 것 없음)

web/index.html 을 더블클릭해서 열면 브라우저가 내 컴퓨터 파일끼리 읽는 걸 막아서
"파일을 바로 열면 시세를 읽을 수 없어요"가 나와요. 이 도구는 web 폴더를 내 컴퓨터 안에서만 열리는 주소
(http://127.0.0.1:8000)로 띄워 줘요. 같은 와이파이의 다른 사람도 들어올 수 없어요.

  맥:     python3 tools/preview.py
  윈도우: py tools\\preview.py

  --quick    시세를 처음 받을 때 2025년부터만 받아요(10분 안팎). 2020~2024년 시나리오는 빠지고
             튜토리얼은 다른 차트로 바뀌어요. 나중에 깃허브 자동 작업이 앞쪽 날짜를 마저 받아요.
  --refresh  시세 파일이 있어도 새 거래일을 이어 받아 다시 만들어요.
  --dev      개발용 화면(테스트 도구, 운영자 화면 포함)도 http://127.0.0.1:8000/dev.html 로 열어요.
             개발용 파일은 web 폴더에 쓰지 않아서 사이트에 올라갈 일이 없어요.
  --port N   다른 주소 번호를 써요(기본 8000, 쓰는 중이면 알아서 다음 번호).
  --no-open  브라우저를 자동으로 열지 않아요.

시세 파일(web/data.json 등)이 없으면 공공데이터포털 인증키를 물어봐요. 키는 화면에 안 보이고 어디에도 저장하지 않아요.
환경 변수 DATA_GO_KR_KEY 에 넣어 두면 묻지 않아요. 처음엔 2020년부터 받느라 30분~1시간 걸려요(--quick이면 짧아요).
받은 시세는 깃허브 자동 작업과 같은 곳(store/fsc)에 쌓여서, 이 폴더를 그대로 깃허브에 올려도 이어서 받아요.
"""
import argparse, getpass, http.server, os, socket, subprocess, sys, tempfile, threading, webbrowser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
NEED = ("data.json", "stocks.json", "manifest.json")


def say(*a): print(*a, flush=True)


def have_data(): return all(os.path.exists(os.path.join(WEB, f)) for f in NEED)


def run(args, env=None):
    say("  $ " + " ".join(os.path.relpath(x, ROOT) if os.path.isabs(x) and x.startswith(ROOT) else x for x in args))
    return subprocess.call([sys.executable] + args, cwd=ROOT, env=env)


def fetch(quick):
    key = os.environ.get("DATA_GO_KR_KEY", "").strip()
    if not key:
        say("\n공공데이터포털 일반 인증키(Decoding)를 붙여 넣고 엔터를 눌러 주세요. 화면에는 안 보여요.")
        say("(마이페이지 > 데이터 활용 > Open API > 활용신청 현황. README 2-1)")
        try: key = getpass.getpass("인증키: ").strip()
        except (EOFError, KeyboardInterrupt): key = ""
    if not key:
        say("인증키가 없어서 시세를 받지 않았어요."); return False
    env = dict(os.environ, DATA_GO_KR_KEY=key)
    store = os.path.join(ROOT, "store", "fsc")
    first = not os.path.isdir(os.path.join(store, "stock"))
    cmd = [os.path.join(ROOT, "tools", "fsc_fetch.py"), "--store", store, "--budget-min", "600"]
    if quick and first: cmd += ["--start", "20250102"]
    say("\n1) 공공데이터포털에서 시세 받기" + (" (2025년부터)" if quick and first else " (처음이면 2020년부터라 30분~1시간)"))
    code = run(cmd, env)
    if code == 2:
        say("\n시세 받기가 멈췄어요. 위 'STOP:' 줄의 이유를 확인해 주세요(인증키, 활용신청, 이용허락범위)."); return False
    if code not in (0, 3):
        say(f"\n시세 받기가 실패했어요(코드 {code})."); return False
    say("\n2) 게임용 시세 파일 만들기")
    if run([os.path.join(ROOT, "tools", "update_data.py"), "--out", WEB, "--store", store], env) != 0:
        say("\n시세 파일을 만들지 못했어요. 위 로그를 확인해 주세요."); return False
    return have_data()


def build(dev_path):
    src = os.path.join(ROOT, "src", "build.py")
    if not os.path.exists(src): return
    say("\n3) 게임 화면 만들기 (src → web/index.html)")
    run([src])
    if dev_path: run([src, "--dev", "--out", dev_path])


def free_port(p):
    for q in range(p, p + 30):
        with socket.socket() as s:
            try: s.bind(("127.0.0.1", q)); return q
            except OSError: continue
    raise SystemExit("빈 주소 번호를 찾지 못했어요. --port 로 다른 번호를 넣어 주세요.")


def serve(port, dev_path, open_it):
    class H(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k): super().__init__(*a, directory=WEB, **k)
        def end_headers(self):
            self.send_header("Cache-Control", "no-store"); super().end_headers()
        def do_GET(self):
            if dev_path and self.path.split("?")[0] == "/dev.html":
                body = open(dev_path, "rb").read()
                self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8"); self.send_header("Content-Length", str(len(body)))
                self.end_headers(); self.wfile.write(body); return
            super().do_GET()
        def log_message(self, fmt, *args):
            if len(args) > 1 and str(args[1])[:1] in "45": say("  " + fmt % args)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), H)
    url = f"http://127.0.0.1:{port}/"
    say(f"\n미리 보기 주소: {url}" + (f"\n개발용 화면:    {url}dev.html" if dev_path else ""))
    say("이 창을 닫거나 Ctrl+C를 누르면 꺼져요.")
    if open_it: threading.Timer(0.8, lambda: webbrowser.open(url + ("dev.html" if dev_path else ""))).start()
    try: httpd.serve_forever()
    except KeyboardInterrupt: say("\n미리 보기를 껐어요.")
    finally: httpd.server_close()


def main():
    ap = argparse.ArgumentParser(description="국장생존기 내 컴퓨터에서 미리 보기")
    ap.add_argument("--quick", action="store_true"); ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--dev", action="store_true"); ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-open", action="store_true")
    a = ap.parse_args()
    if sys.version_info < (3, 8): raise SystemExit("파이썬 3.8 이상이 필요해요.")
    if a.refresh or not have_data():
        if not have_data(): say("web 폴더에 시세 파일이 아직 없어요. 공공데이터포털에서 받아서 만들게요.")
        ok = fetch(a.quick)
        if not ok and not have_data():
            say("\n시세 파일이 없어서 게임이 열리지 않아요. 위 안내대로 고친 뒤 다시 실행해 주세요."); return 1
    dev_path = None
    if a.dev:
        fd, dev_path = tempfile.mkstemp(prefix="gukjang-dev-", suffix=".html"); os.close(fd)
    try:
        build(dev_path)
        serve(free_port(a.port), dev_path, not a.no_open)
    finally:
        if dev_path and os.path.exists(dev_path): os.remove(dev_path)
    return 0


if __name__ == "__main__": sys.exit(main())

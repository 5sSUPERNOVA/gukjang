#!/usr/bin/env python3
"""국장생존기 빌드 스크립트 (파이썬만 있으면 돼요)

src/index.src.html(게임 원본), src/scenarios.json(시나리오), src/settle.js(정산 규칙)를 합쳐 실제로 여는 index.html을 만들어요.

  python3 src/build.py          공개용 → web/index.html
                                 운영자 화면, 테스트 도구, 예시 브랜드 광고, 자동 테스트 훅이 아예 빠져요.
  python3 src/build.py --dev    개발용 → dev.html
                                 위 기능이 다 들어 있어요. 내 컴퓨터(tools/preview.py --dev)나, 깃허브 자동 작업이
                                 만드는 숨은 주소(README 2-7)로만 열어요. 저장 기록은 공개용과 따로 써요.
  python3 src/build.py --app --out app/www/index.html
                                 아이폰 앱용. 직접 부르지 않고 app 폴더에서 npm run sync로 만들어요(시세·글꼴·광고 번호까지 같이).

원본 속 표시 규칙
  /*@dev*/ ... /*@/dev*/       개발용에만 남는 부분
  /*@hook*/ ... /*@/hook*/     개발용과 자동 테스트(--hook)에만 남는 부분
  <!--@pub--> ... <!--@/pub--> 공개용(사이트)에만 남는 부분 (애드센스 불러오기, 첫 화면 아래 소개 글, 글 링크, 검색용 태그)
  <!--@app--> ... <!--@/app--> 앱용에만 남는 부분 (노치 자리 스타일)
  <!--@web--> ... <!--@/web--> 앱용에서만 빠지는 부분 (로딩 화면 맨 아래 글. 앱에는 이용등급이 같이 있는 글이 @app으로 있어요)

공개용(web/index.html)을 만들 때는 글 페이지(src/pages/ → web/guide/, web/learn/ …)와
sitemap.xml, robots.txt도 src/pages.py로 같이 만들고 링크가 깨졌는지 확인해요.
공개용은 게임 옆에 build.json(빌드 값)도 써요. 열려 있는 게임이 이것과 자기 값을 비교해서 새 버전이 나오면 안전할 때 새로 열어요.
"""
import argparse, hashlib, json, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser()
ap.add_argument("--dev", action="store_true", help="개발용 빌드")
ap.add_argument("--hook", action="store_true", help="공개용에 자동 테스트 훅만 남김 (배포 금지)")
ap.add_argument("--app", action="store_true", help="아이폰 앱에 넣을 빌드 (app/scripts/sync-web.mjs가 불러요. --out 필요)")
ap.add_argument("--out", help="저장할 파일 경로")
a = ap.parse_args()
if a.app and (a.dev or not a.out): sys.exit("--app은 --out과 같이 쓰고 --dev와는 못 써요")

src = open(os.path.join(here, "index.src.html"), encoding="utf-8").read()
# 줄 끝 주석(//)이 그 줄의 코드를 삼키지 않았는지 봐요. 12/21에 주석 뒤에 줄바꿈이 빠져서 종목 200개 중 192개를 못 불러온 적이 있어요(문법 오류가 아니라 빌드가 못 잡았어요)
eaten = [f"{i}번째 줄: {m.group(0)[:80]}" for i, l in enumerate(src.split("\n"), 1) for m in [re.search(r"(?<![:'\"\w/])//\s.*?(?:(?:const|let) \w+=|;(?:if|for)\(|;return |function \w+\().*", l)] if m]
if eaten: sys.exit("주석이 코드를 삼킨 줄이 있어요\n" + "\n".join(eaten))
scen = json.load(open(os.path.join(here, "scenarios.json"), encoding="utf-8"))
ttl = json.load(open(os.path.join(here, "titles.json"), encoding="utf-8"))   # 순위표 서버(worker/)가 받는 칭호 목록
m = re.search(r"const ACH=\[(.*?)\nconst ACHM=", src, re.S)
if not m or set(re.findall(r"\{k:'(\w+)',c:'", m.group(1))) != set(ttl):
    sys.exit("src/titles.json(순위표 서버가 받는 칭호 목록)이 게임의 업적 목록(ACH)과 달라요. 업적을 더하거나 뺐다면 titles.json도 같이 고쳐 주세요")

def block(s, pat, keep):
    return re.sub(pat, (lambda m: m.group(1)) if keep else "", s, flags=re.S)

out = block(src, r"/\*@dev\*/(.*?)/\*@/dev\*/", a.dev)
out = block(out, r"/\*@hook\*/(.*?)/\*@/hook\*/", a.dev or a.hook)
out = block(out, r"<!--@pub-->\n?(.*?)<!--@/pub-->\n?", not a.dev and not a.app)
out = block(out, r"<!--@app-->\n?(.*?)<!--@/app-->\n?", a.app)
out = block(out, r"<!--@web-->\n?(.*?)<!--@/web-->\n?", not a.app)
if a.app:   # 앱: 글꼴을 앱에 넣고, 화면을 노치 뒤까지 쓰고(viewport-fit), 앱에서만 쓰는 스타일을 켜요(html.app)
    for old, new in (
        ('<html lang="ko">', '<html lang="ko" class="app">'),
        ('content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, viewport-fit=cover"'),
        ('<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css">\n', '<link rel="stylesheet" href="fonts/fonts.css">\n'),
        ('<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/galmuri@2.40.3/dist/galmuri.css">\n', ''),
    ):
        if out.count(old) != 1: sys.exit(f"앱 빌드에서 바꿀 자리가 하나여야 해요: {old[:60]}")
        out = out.replace(old, new)
out = out.replace("__DEV__", "true" if a.dev else "false")
if out.count("__SCEN__") != 1: sys.exit("원본에 __SCEN__ 자리가 하나여야 해요")
out = out.replace("__SCEN__", json.dumps(scen, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c"))
if out.count("__SETTLE__") != 1: sys.exit("원본에 __SETTLE__ 자리가 하나여야 해요")
settle = open(os.path.join(here, "settle.js"), encoding="utf-8").read()   # 정산 규칙: 순위표 서버(worker/)와 같은 파일
out = out.replace("__SETTLE__", settle.replace("</", "<\\/"))
if out.count("__BUILD__") != 1: sys.exit("원본에 __BUILD__ 자리가 하나여야 해요")
build = hashlib.sha256(out.encode("utf-8")).hexdigest()[:10]   # 빌드 값: 내용이 같으면 같은 값. 게임이 사이트의 build.json과 비교해서 새 버전이 나왔는지 알아요(12/21)
out = out.replace("__BUILD__", build)
left = re.findall(r"/\*@/?(?:dev|hook)\*/|<!--@/?(?:pub|app)-->", out)
if left: sys.exit(f"표시가 짝이 안 맞아요: {left[:3]}")
if not a.dev:
    for bad in ("테스트 도구", "운영자 화면", "잔고 +1,000만") + (() if a.hook else ("window.__gj",)):
        if bad in out: sys.exit(f"공개용에 개발용 기능이 남았어요: {bad}")
dst = a.out or os.path.join(here, "..", "dev.html" if a.dev else os.path.join("web", "index.html"))
os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
open(dst, "w", encoding="utf-8").write(out)
if not a.dev and not a.app:   # 공개용(과 시험용 --hook)은 옆에 build.json도 써요. 개발용 빌드는 공개용 build.json을 덮지 않아요
    open(os.path.join(os.path.dirname(os.path.abspath(dst)), "build.json"), "w", encoding="utf-8").write(json.dumps({"b": build}) + "\n")
print(("개발용" if a.dev else "앱용" if a.app else "공개용") + (" + 테스트 훅" if a.hook and not a.dev else ""), "빌드 완료:", os.path.normpath(dst), f"{len(out):,}자")
if not a.dev and not a.hook and not a.out:   # 공개용 기본 빌드일 때만 글 페이지도 다시 만들어요 (테스트 빌드는 건드리지 않아요)
    import importlib.util
    spec = importlib.util.spec_from_file_location("gj_pages", os.path.join(here, "pages.py"))
    pg = importlib.util.module_from_spec(spec); spec.loader.exec_module(pg)
    ps = pg.build(os.path.normpath(os.path.join(here, "..", "web")))
    print(f"글 페이지 {len(ps)}개, sitemap.xml, robots.txt 완료")

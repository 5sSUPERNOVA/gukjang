#!/usr/bin/env python3
"""국장생존기 글 페이지 만들기 (파이썬만 있으면 돼요)

src/pages/*.html 조각에 사이트 머리(메뉴)·꼬리를 씌워 web/ 아래에 글 페이지를 만들어요.
같이 만드는 것: web/site.css(src/pages/site.css 복사), web/sitemap.xml, web/robots.txt, web/feed.xml(국장 교실 새 글 목록, 네이버 RSS 제출용),
              web/<INDEXNOW_KEY>.txt(배포 뒤 검색엔진에 바뀐 주소를 알릴 때 쓰는 확인 파일, tools/indexnow.mjs)

  python3 src/pages.py              → web/
  python3 src/pages.py --out DIR    → DIR/ (시험용)

build.py가 공개용 게임(web/index.html)을 만들 때 이것도 같이 불러요. 그래서 글만 고쳐도 깃허브에 올리면 사이트에 반영돼요.

조각 파일 맨 위 머리말 (<!-- --> 안에 '이름: 값' 한 줄씩)
  path         사이트 주소 (예: learn/vi/ → https://gukjang.net/learn/vi/, privacy.html처럼 파일 이름도 돼요)
  title        페이지 제목(h1, 브라우저 탭)
  description  검색 결과에 나오는 한두 문장
  section      위 메뉴에서 불이 켜질 칸: guide, learn, glossary, faq, about (없으면 안 켜짐)
  updated      마지막으로 고친 날 YYYY-MM-DD (sitemap.xml에도 들어가요. 글을 고쳤으면 꼭 바꿔요: 배포 뒤 이 날짜가 바뀐 글만 검색엔진에 알려요)
  published    처음 올린 날 YYYY-MM-DD (없으면 updated를 써요)
  order        국장 교실 글 순서(숫자). 있으면 국장 교실 목록, 이전·다음 글에 들어가요
  short        국장 교실 목록과 이전·다음 글에 쓰는 짧은 제목
  summary      국장 교실 목록 카드에 나오는 한 줄 소개
  group        국장 교실 목록에서 묶는 갈래 (아래 GROUPS의 이름 가운데 하나, order가 있으면 꼭 써요)
본문 속 {{learn_cards}}는 국장 교실 글 카드 목록으로 바뀌어요.
링크는 상대 주소로 써요(예: ../glossary/#vi). 만든 뒤 깨진 링크와 없는 #이름이 있으면 멈춰요.
"""
import argparse, datetime as dt, email.utils, html, json, os, re, shutil, sys

SITE = "https://gukjang.net/"
PUB_ID = "ca-pub-8639659848381173"   # 애드센스 게시자 ID (app-config.js web.client와 같은 값, 공개 값)
HOME_UPDATED = "2026-12-22"   # 게임 첫 화면의 제목·소개 글(src/index.src.html의 bt-intro)을 마지막으로 고친 날. 게임 규칙만 바뀐 날은 그대로 둬요
INDEXNOW_KEY = "07d17a2a0f72fdbe599bd0859212d19b"   # 검색엔진에 바뀐 주소를 알릴 때 이 사이트가 맞는지 확인하는 값(비밀 아님, 사이트에 파일로 공개)
STATIC = ("favicon.ico", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "og.png")   # tools/brand.mjs로 만든 아이콘과 공유 그림. web/에 그대로 둬요
NAV = [("guide/", "게임 방법", "guide"), ("learn/", "국장 교실", "learn"), ("glossary/", "용어 사전", "glossary"),
       ("faq/", "자주 묻는 질문", "faq"), ("about/", "소개", "about")]
# 국장 교실 갈래: 목록에 이 순서로 나오고, 같은 갈래 글은 order 순서대로 모여요. (이름, 목록의 #주소)
GROUPS = [("차트 읽기", "chart"), ("위험 관리", "risk"), ("시장 제도", "rules"), ("지수와 상품", "products"), ("시즌 주제", "theme")]
here = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(here, "pages")


def esc(s):
    return html.escape(s, quote=True)


def read_page(fn):
    s = open(fn, encoding="utf-8").read()
    m = re.match(r"\s*<!--(.*?)-->\s*", s, re.S)
    if not m:
        sys.exit(f"{fn}: 맨 위에 <!-- 머리말 -->이 없어요")
    meta = {}
    for line in m.group(1).strip().splitlines():
        if not line.strip():
            continue
        k, sep, v = line.partition(":")
        if not sep:
            sys.exit(f"{fn}: 머리말 줄 '{line.strip()}'에 ':'이 없어요")
        meta[k.strip()] = v.strip()
    for k in ("path", "title", "description", "updated"):
        if not meta.get(k):
            sys.exit(f"{fn}: 머리말에 {k}가 없어요")
    dt.date.fromisoformat(meta["updated"])
    meta["body"] = s[m.end():].rstrip() + "\n"
    meta["file"] = os.path.basename(fn)
    return meta


def depth(path):
    return path.count("/") if path.endswith("/") else path.count("/")


def rel_prefix(path):
    return "../" * depth(path)


def out_file(out, path):
    return os.path.join(out, *(path.rstrip("/").split("/")), "index.html") if path.endswith("/") else os.path.join(out, *path.split("/"))


def read_minutes(body):
    text = re.sub(r"<[^>]+>", "", body)
    n = len(re.sub(r"\s+", "", text))
    return max(1, round(n / 600))


def learn_cards(learn, rel):
    out = []
    for name, gid in GROUPS:
        items = [f'<a class="card" href="{rel}{p["path"]}"><i>{int(p["order"])}</i><b>{esc(p.get("short") or p["title"])}</b>'
                 f'<span>{esc(p.get("summary", ""))}</span></a>' for p in learn if p.get("group") == name]
        if items:
            out.append(f'<h2 class="lg" id="{gid}">{esc(name)} <small>{len(items)}편</small></h2><div class="cards">' + "".join(items) + "</div>")
    return "".join(out)


def jsonld(obj):
    return '<script type="application/ld+json">' + json.dumps(obj, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/") + "</script>"


def render(p, learn):
    path, rel = p["path"], rel_prefix(p["path"])
    home = rel or "./"
    url = SITE + path
    body = p["body"].replace("{{learn_cards}}", learn_cards(learn, rel))
    nav = "".join(f'<a href="{rel}{href}"{" aria-current=\"page\"" if p.get("section") == key else ""}>{name}</a>' for href, name, key in NAV)
    is_learn = bool(p.get("order"))
    crumbs = [("홈", home)]
    if is_learn:
        crumbs.append(("국장 교실", rel + "learn/"))
    crumb_html = ""
    ld = []
    if len(crumbs) > 1 or path != "":
        trail = crumbs + [(p.get("short") or p["title"], None)]
        crumb_html = '<nav class="crumb" aria-label="현재 위치">' + " › ".join(
            (f'<a href="{h}">{esc(t)}</a>' if h else f'<span aria-current="page">{esc(t)}</span>') for t, h in trail) + "</nav>"
        ld.append({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "name": t, "item": SITE + ("learn/" if t == "국장 교실" else "") if h else url}
            for i, (t, h) in enumerate(trail)]})
    if is_learn:
        ld.append({"@context": "https://schema.org", "@type": "Article", "headline": p["title"], "description": p["description"],
                   "inLanguage": "ko", "datePublished": p.get("published", p["updated"]), "dateModified": p["updated"],
                   "mainEntityOfPage": url, "image": SITE + "og.png", "author": {"@type": "Organization", "name": "국장생존기", "url": SITE},
                   "publisher": {"@type": "Organization", "name": "국장생존기", "url": SITE}})
    pn = ""
    if is_learn:
        i = next(k for k, x in enumerate(learn) if x["path"] == path)
        prev_, next_ = (learn[i - 1] if i > 0 else None), (learn[i + 1] if i + 1 < len(learn) else None)
        cells = []
        cells.append(f'<a class="prev" href="{rel}{prev_["path"]}"><small>이전 글</small>{esc(prev_.get("short") or prev_["title"])}</a>' if prev_ else '<span></span>')
        cells.append(f'<a class="next" href="{rel}{next_["path"]}"><small>다음 글</small>{esc(next_.get("short") or next_["title"])}</a>' if next_ else
                     f'<a class="next" href="{rel}learn/"><small>목록</small>국장 교실 전체 글</a>')
        pn = '<nav class="pn" aria-label="이전 글과 다음 글">' + "".join(cells) + "</nav>"
    meta_line = f'<p class="meta">고친 날 {p["updated"].replace("-", ". ")}.{" · 읽는 데 " + str(read_minutes(body)) + "분" if is_learn or p.get("section") == "guide" else ""}</p>'
    og_type = "article" if is_learn else "website"
    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(p["title"])} | 국장생존기</title>
<meta name="description" content="{esc(p["description"])}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="{og_type}">
<meta property="og:site_name" content="국장생존기">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="{esc(p["title"])}">
<meta property="og:description" content="{esc(p["description"])}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{SITE}og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="{rel}favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" href="{rel}icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="{rel}apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" title="국장생존기 국장 교실" href="{rel}feed.xml">
<meta name="theme-color" content="#e5323b">
<meta name="google-adsense-account" content="{PUB_ID}">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/galmuri@2.40.3/dist/galmuri.css">
<link rel="stylesheet" href="{rel}site.css">
{"".join(jsonld(x) for x in ld)}
</head>
<body>
<a class="skip" href="#main">본문으로 건너뛰기</a>
<header class="sh">
 <div class="sh-in"><a class="logo" href="{home}">국장생존기</a><a class="play" href="{home}">게임 하기</a></div>
 <div class="snav-w"><nav class="snav" aria-label="사이트 메뉴">{nav}</nav></div>
</header>
<main id="main">
<article>
{crumb_html}
<h1>{esc(p["title"])}</h1>
{meta_line}
{body}</article>
{pn}
<aside class="cta"><div><b>읽은 걸 차트로 겪어 보기</b><span>실제 국장 과거 차트로 하는 1분 모의투자 게임. 종목과 날짜는 판이 끝나면 공개.</span></div><a href="{home}">게임 하러 가기</a></aside>
</main>
<footer class="sf"><div class="sf-in">
 <nav aria-label="사이트 안내"><a href="{rel}about/">소개</a><a href="{rel}privacy.html">개인정보처리방침</a><a href="{rel}data-license.txt">시세 파일 이용 조건</a><a href="{rel}about/#contact">문의</a></nav>
 <p>국장생존기는 모의투자 게임이며 투자 권유가 아님. 게임머니는 실제 돈이나 상품으로 바꿀 수 없음. 글은 시장 제도와 게임을 이해하도록 돕는 참고 자료이며, 제도는 바뀔 수 있으니 실제 거래 전에는 한국거래소와 증권사 안내를 확인할 것.</p>
 <p>시세: 금융위원회, 공공데이터포털 (공공누리 제1유형, 원자료 한국거래소)</p>
 <p>© 2026 국장생존기</p>
</div></footer>
</body>
</html>
"""


def feed(learn):
    """국장 교실 새 글 목록(RSS). 네이버 서치어드바이저 요청 > RSS 제출에 넣는 주소예요"""
    day = lambda s: email.utils.format_datetime(dt.datetime.fromisoformat(s + "T09:00:00+09:00"))
    items = sorted(learn, key=lambda p: (p.get("published", p["updated"]), float(p["order"])), reverse=True)
    body = "".join(f"""  <item>
   <title>{esc(p["title"])}</title>
   <link>{SITE}{p["path"]}</link>
   <guid isPermaLink="true">{SITE}{p["path"]}</guid>
   <pubDate>{day(p.get("published", p["updated"]))}</pubDate>
   <description>{esc(p["description"])}</description>
  </item>
""" for p in items)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
 <channel>
  <title>국장생존기 국장 교실</title>
  <link>{SITE}learn/</link>
  <atom:link href="{SITE}feed.xml" rel="self" type="application/rss+xml"/>
  <description>캔들, 레버리지, 상한가, 서킷브레이커까지 국장 차트와 시장 제도를 쉽게 푼 글</description>
  <language>ko</language>
  <lastBuildDate>{day(max(p["updated"] for p in learn))}</lastBuildDate>
{body} </channel>
</rss>
"""


def check_links(out, pages_out):
    """만든 페이지의 상대 링크가 실제 파일과 #이름을 가리키는지 확인"""
    ids = {}

    def ids_of(fn):
        if fn not in ids:
            s = open(fn, encoding="utf-8").read() if fn.endswith(".html") else ""
            ids[fn] = set(re.findall(r'\bid="([^"]+)"', s))
        return ids[fn]

    bad = []
    for path, fn in pages_out:
        s = open(fn, encoding="utf-8").read()
        for href in re.findall(r'\bhref="([^"]+)"', s):
            if re.match(r"^(https?:|mailto:|#$)", href) or "${" in href:   # 게임 속 자바스크립트가 채우는 주소는 빼요
                continue
            target, _, frag = href.partition("#")
            if target == "":
                tfile = fn
            else:
                base = os.path.dirname(fn)
                tpath = os.path.normpath(os.path.join(base, target))
                if target.endswith("/") or target in (".", "./") or target.endswith("../"):
                    tfile = os.path.join(tpath, "index.html")
                else:
                    tfile = tpath
            if not os.path.isfile(tfile):
                bad.append(f"{path}: {href} (파일 없음)")
                continue
            if frag and frag not in ids_of(tfile):
                bad.append(f"{path}: {href} (#{frag} 없음)")
    return bad


def build(out):
    files = sorted(f for f in os.listdir(SRC) if f.endswith(".html"))
    pages = [read_page(os.path.join(SRC, f)) for f in files]
    seen = {}
    for p in pages:
        if p["path"] in seen:
            sys.exit(f"주소가 겹쳐요: {p['path']} ({seen[p['path']]}, {p['file']})")
        seen[p["path"]] = p["file"]
    learn = sorted((p for p in pages if p.get("order")), key=lambda p: float(p["order"]))
    names = [g for g, _ in GROUPS]
    for p in learn:
        if p.get("group") not in names:
            sys.exit(f"{p['file']}: 머리말 group이 '{p.get('group', '')}'예요. {', '.join(names)} 가운데 하나를 써 주세요")
    if [p["path"] for p in learn] != [p["path"] for g in names for p in learn if p["group"] == g]:
        sys.exit("국장 교실 order가 갈래 순서와 달라요: 같은 갈래 글끼리 번호가 이어지게 써 주세요")
    os.makedirs(out, exist_ok=True)
    shutil.copyfile(os.path.join(SRC, "site.css"), os.path.join(out, "site.css"))
    web = os.path.normpath(os.path.join(here, "..", "web"))
    for f in STATIC:   # 시험용 폴더로 만들 때만 복사해요(공개용은 이미 web/에 있어요)
        if not os.path.isfile(os.path.join(web, f)):
            sys.exit(f"web/{f}가 없어요. tools/brand.mjs로 다시 만들어 주세요")
        if os.path.normpath(out) != web:
            shutil.copyfile(os.path.join(web, f), os.path.join(out, f))
    written = []
    for p in pages:
        fn = out_file(out, p["path"])
        os.makedirs(os.path.dirname(fn), exist_ok=True)
        open(fn, "w", encoding="utf-8").write(render(p, learn))
        written.append((p["path"], fn))
    # 사이트맵: 게임 첫 화면 + 글 페이지 (개발용 숨은 주소, stats.html은 넣지 않아요)
    dt.date.fromisoformat(HOME_UPDATED)
    urls = [f"  <url><loc>{SITE}</loc><lastmod>{HOME_UPDATED}</lastmod></url>"]
    for p in sorted(pages, key=lambda p: (p["path"] != "guide/", p.get("order") is not None, p["path"])):
        urls.append(f"  <url><loc>{SITE}{p['path']}</loc><lastmod>{p['updated']}</lastmod></url>")
    open(os.path.join(out, "sitemap.xml"), "w", encoding="utf-8").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(urls) + "\n</urlset>\n")
    open(os.path.join(out, "robots.txt"), "w", encoding="utf-8").write(
        "# 국장생존기: 검색 로봇과 광고 심사 로봇 모두 들어와도 됨. 운영자용 통계 화면만 뺌.\n"
        "User-agent: *\nAllow: /\nDisallow: /stats.html\n\n"
        f"Sitemap: {SITE}sitemap.xml\n")
    open(os.path.join(out, "feed.xml"), "w", encoding="utf-8").write(feed(learn))
    open(os.path.join(out, INDEXNOW_KEY + ".txt"), "w", encoding="utf-8").write(INDEXNOW_KEY)
    game = os.path.join(out, "index.html")   # 게임 첫 화면 아래 소개 글과 로비의 링크도 같이 확인해요
    bad = check_links(out, written + ([("게임 첫 화면 index.html", game)] if os.path.isfile(game) else []))
    if bad:
        sys.exit("깨진 링크가 있어요:\n  " + "\n  ".join(bad))
    return pages


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(here, "..", "web"), help="만들 폴더 (기본 web/)")
    a = ap.parse_args()
    ps = build(os.path.normpath(a.out))
    print(f"글 페이지 {len(ps)}개, sitemap.xml, robots.txt 완료:", os.path.normpath(a.out))

#!/usr/bin/env python3
"""국장생존기 공개용 시세 만들기: 정식 이용 허락이 있는 데이터만 써요 (파이썬 표준 라이브러리만 사용).

  python3 tools/update_data.py --out web                       store/fsc(또는 store/krx) + 미국 EIA
  python3 tools/update_data.py --out web --prev web/manifest.json   바뀐 게 없으면 NO_UPDATE로 끝

이번 버전의 상품: 국내 주식 + 지수(코스피·코스닥·코스피200) + 원자재 선물(ETF) + WTI 원유. 코인은 다음 업데이트에서 넣어요(게임에 '업데이트 예정'으로 나와요).

데이터와 허락 근거
  국내 주식      금융위원회_주식시세정보(공공데이터포털, 원자료 한국거래소). 2026-12-17부터
                 '[제3자 권리 포함 : 저작권 표시, 동일조건 변경허락, 공공저작물 : 출처표시 (제 1유형)]'.
                 tools/fsc_fetch.py가 이 조건을 확인한 뒤 store/fsc 에 받아 둬요. 2020년 1월부터 있어요.
                 (한국거래소에서 따로 구입한 파일을 tools/krx_import.py로 store/krx 에 넣었다면 --store store/krx 로 그걸 쓸 수도 있어요.)
                 국내 시세가 없으면 공개용을 만들지 않고 멈춰요(배포도 안 돼요).
  지수           금융위원회_지수시세정보(같은 조건, 2026-12-17 오후에 바뀜). 코스피, 코스닥, 코스피200(게임에선 지수선물 자리).
                 이용허락이 없거나 못 받았으면 빠지고, 게임에 '업데이트 예정'으로 나와요.
  원자재 선물    금융위원회_증권상품시세정보의 ETF 시세(같은 조건). 금·은·원유·구리·콩 선물을 따라가는 국내 상장 ETF를 하나씩 써요.
                 원화 가격이고, 이름에 (H)가 붙은 건 환헤지 상품이에요. 이용허락이 없거나 못 받았으면 빠지고 주식만으로 만들어요.
  WTI 원유        미국 에너지정보청(EIA) Cushing WTI 현물 일별 가격(RWTC). 미국 정부 자료라 퍼블릭 도메인이고 출처 표시를 해요.
                 EIA_API_KEY가 있으면 EIA API v2, 없으면 EIA가 공개한 표 페이지에서 받아요. EIA는 매주 한 번 갱신해요.
  서킷브레이커   확인된 날짜 목록(CB_CONFIRMED, CB_COMPLETE_UNTIL까지 빠짐없음)에, 그 뒤로 코스피·코스닥 지수가 장중 전날 종가보다
                 8% 넘게 빠진 날을 더해 manifest.json 의 cb 에 적어요. 지수가 없으면 KODEX 200·KODEX 코스닥150 ETF로 대신 찾아요.
                 목록에 없던 날이 잡히면 로그에 '확인 필요'로 남겨요.
  동일조건 변경허락  위 공공데이터를 가공한 시세 파일(data.json, stocks.json, s/)에는 같은 조건이 붙어요. data-license.txt 를 함께 만들어요.
  다음 업데이트   코인(CRYPTO_READY): 코인게코 유료 플랜은 상업용 라이선스가 있지만 약관상 캐시는 24시간 안에 새로 받아야 하고,
                 데이터 저장·재배포가 제한되고, 해지하면 받은 데이터를 지워야 해요. 그 조건에 맞춘 갱신 방식을 만든 뒤에 켜요.
                 원/달러 환율(ENABLE_FX=1과 ECOS_API_KEY가 있을 때만): 주식·원자재가 아니라서 기본은 꺼 뒀어요.
                 코인·환율 시나리오(지수를 못 받았으면 지수 시나리오도)는 상품이 없으면 공개용에서 저절로 빠지고, 게임은 그대로 돌아가요.

종목 선정
  코스피·코스닥 보통주 가운데 최근 N거래일(기본 20) 하루 평균 거래대금(한국거래소 거래대금) 상위 200개.
  우선주·스팩과 일봉이 130개(약 6개월)보다 적은 종목은 뺌. 시나리오 종목은 순위와 관계없이 넣어요.
  원자료는 수정 전 가격이라, 그날 종가와 '대비'로 거꾸로 구한 기준가가 전날 종가와 다르면(액면분할, 무상증자 등)
  그 비율만큼 이전 가격을 고쳐 수정주가를 만들어요. 고친 뒤에도 하루 ±31%를 넘는 날이 남으면 로그에 '확인 필요'로 적어요.
"""
import argparse, base64, csv, datetime as dt, glob, gzip, hashlib, json, math, os, re, sys, time, urllib.error, urllib.request

START = "20200102"   # 금융위원회 공공데이터가 2020년 1월부터 있어요
SCEN = [  # 시나리오에 쓰는 종목 (거래대금 순위와 관계없이 항상 포함): 코드, 설명, 시작일
 ("005930","반도체 대형주",START),("000660","반도체 대형주",START),("086520","2차전지",START),
 ("005490","철강·소재",START),("001570","화학",START),("019170","제약",START),("096530","진단·바이오",START),
 ("011200","해운",START),("016710","도시가스 지주회사",START),("006740","제지",START),("065350","전자부품",START),
 ("035720","인터넷 플랫폼",START),("042700","반도체 장비",START),("068270","바이오",START),("294630","초전도 선재",START)]
# 오늘의 차트 사건 차트(src/scenarios.json)에 나오는 다른 종목은 거래대금 순위와 관계없이 늘 넣어요. 종목 목록은 scenarios.json에서 읽고,
# 첫 화면 파일(data.json)이 아니라 종목 파일(s/코드.json)로 따로 받아요(그 차트를 할 때만 받으니 첫 화면이 무거워지지 않아요).
# 아래는 결과 화면에 보이는 업종 설명이에요. 새 사건 차트에 새 종목을 넣으면 여기에도 한 줄 넣어요(없으면 로그에 적어요).
SCEN_HINT = {
 "000100": "제약", "000270": "자동차", "000810": "보험", "003230": "식품", "005380": "자동차", "006800": "증권", "007660": "반도체 기판",
 "008930": "제약 지주", "009410": "건설", "009830": "태양광·화학", "010130": "비철금속", "010140": "조선", "010950": "정유",
 "012450": "방산·항공", "015760": "전력 공기업", "018260": "IT 서비스", "020560": "항공", "028260": "지주·건설", "028300": "바이오",
 "034020": "발전 설비", "036460": "가스 공기업", "036570": "게임", "038500": "시멘트", "039130": "여행", "039490": "증권",
 "041510": "엔터테인먼트", "042660": "조선", "047040": "건설", "051910": "화학·배터리", "053300": "인증 보안", "064260": "전자결제",
 "064350": "방산·철도", "065450": "방산 부품", "066570": "가전·전장", "079550": "방산", "087010": "바이오", "090430": "화장품",
 "100790": "벤처캐피털", "112040": "게임", "128940": "제약", "138040": "금융지주", "180640": "항공 지주", "196170": "바이오",
 "226950": "바이오", "247540": "2차전지 소재", "249420": "제약", "259960": "게임", "263750": "게임", "277810": "로봇",
 "278470": "화장품·미용기기", "285130": "화학·제약", "293490": "게임", "298380": "바이오", "302440": "백신",
 "307950": "자동차 소프트웨어", "328130": "의료 AI", "352820": "엔터테인먼트", "377300": "인터넷 금융", "440110": "반도체 설계",
 "454910": "로봇"}
SCEN_JSON = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "scenarios.json")
INDEX = [("KOSPI","코스피","index","지수","국내 대표 지수"),("KOSDAQ","코스닥","index","지수","국내 성장주 지수"),
         ("KPI200","코스피200","future","선물","지수선물 (코스피200 지수 기준)")]
CRYPTO = [("BTCUSDT","bitcoin","비트코인","가상자산, 24시간 시장",100,"20200101",None),
          ("LUNAUSDT","terra-luna","루나","가상자산, 24시간 시장",100000,"20210901","20220513")]
UNIT = {"stock":"원","etf":"원","index":"pt","future":"pt","crypto":"$","fx":"원","cmdty":"$"}
UA = {"User-Agent": "gukjang-updater/2.0"}
CRYPTO_READY = False   # 코인게코 약관(24시간 갱신, 저장 금지, 해지 시 삭제)에 맞춘 갱신 방식을 만든 뒤에만 True로
INDEX_READY = True     # 지수시세정보도 2026-12-17부터 제1유형 + 동일조건 변경허락. fsc_fetch.py가 받은 지수를 써요
FX_READY = os.environ.get("ENABLE_FX", "").strip() == "1"   # 원/달러 환율은 기본으로 꺼 둬요
UPCOMING = ["지수(코스피·코스닥·코스피200)", "코인"]   # 게임의 '업데이트 예정' 안내 (manifest.json 의 upcoming)
CMDTY = [("GOLD", "금"), ("SILVER", "은"), ("OIL", "원유"), ("COPPER", "구리"), ("SOY", "콩")]   # fsc_fetch.py 의 CMDTY와 같은 순서
PROXY = {"코스피": "069500", "코스닥": "229200"}   # 서킷브레이커 확인용 ETF (KODEX 200, KODEX 코스닥150)
# 확인된 서킷브레이커 발동일 (신문 기사로 확인). 지수(없으면 ETF)로 찾은 날짜와 합쳐 써요.
# 2026년 코스피 11번(3/4, 3/9, 6/8, 6/23, 6/26, 7/7, 7/13, 7/28, 7/29, 10/15, 11/6), 코스닥 5번(3/4, 6/8, 7/28, 7/29, 10/15)은
# 기사(이투데이 2026-11-06 '올해만 11번째', 스페셜타임스 2026-10-15 '코스피 10회·코스닥 5회')로 확인했어요.
# 7/2 코스피는 장중 -8%를 잠깐 넘었지만 서킷브레이커가 걸리지 않은 날이라 넣지 않아요.
CB_CONFIRMED = {"코스피": ["20200313", "20200319", "20240805", "20260304", "20260309", "20260608", "20260623", "20260626",
                          "20260707", "20260713", "20260728", "20260729", "20261015", "20261106"],
                "코스닥": ["20200313", "20200319", "20240805", "20260304", "20260608", "20260728", "20260729", "20261015"]}
CB_COMPLETE_UNTIL = "20261216"   # 이날까지는 위 목록이 빠짐없어요(2026-12-17 확인). 지수나 ETF로 찾은 날은 이 뒤의 날짜만 더해요
CB_INDEX = {"코스피": "KOSPI", "코스닥": "KOSDAQ"}
ECOS_BASE = os.environ.get("ECOS_BASE", "https://ecos.bok.or.kr/api").rstrip("/")
EIA_API = os.environ.get("EIA_API_BASE", "https://api.eia.gov/v2").rstrip("/")
EIA_TABLE = os.environ.get("EIA_TABLE_URL", "https://www.eia.gov/dnav/pet/hist/RWTCD.htm")

def log(*a): print(*a, flush=True)
def scen_extra(core):
    """사건 차트에 나오는 종목 코드 가운데 SCEN(첫 화면 파일)에 없는 것."""
    try: L = json.load(open(SCEN_JSON, encoding="utf-8"))
    except Exception as e: log("  사건 차트 목록(src/scenarios.json)을 못 읽었어요:", e); return []
    return sorted({str(x.get("s", "")) for x in L if re.fullmatch(r"\d{6}", str(x.get("s", ""))) and str(x.get("s")) not in core})
class Stop(Exception): pass
def get(url, headers=None, tries=4, timeout=60):
    for t in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=dict(UA, **(headers or {}))), timeout=timeout) as r: return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 403, 404, 422) or t == tries - 1: raise
            time.sleep(2 * (t + 1))
        except Exception:
            if t == tries - 1: raise
            time.sleep(2 * (t + 1))
def getj(url, headers=None): return json.loads(get(url, headers))

# ---------- 한국거래소 (구입한 데이터 저장소) ----------
def store_days(store, kind): return sorted((os.path.basename(p)[:8], p) for p in glob.glob(os.path.join(store, kind, "*", "*.csv.gz")))
def read_day(path):
    with gzip.open(path, "rt", encoding="utf-8") as f: return list(csv.DictReader(f))
def f0(x):
    try: return float(x)
    except (TypeError, ValueError): return None
def is_spac(n): return ("스팩" in n and (n.endswith("호") or n.endswith("스팩"))) or "기업인수목적" in n
def adjust(rows):
    """원본(수정 전) 일봉 → 수정주가. 기준가(종가-대비)가 전날 종가와 1% 넘게 다르면 그 비율을 이전 가격에 곱해요."""
    out, f, events = [None] * len(rows), 1.0, []
    for i in range(len(rows) - 1, -1, -1):
        d, o, h, l, c, diff, v = rows[i]
        out[i] = [d, o * f, h * f, l * f, c * f, v / f]
        if i and diff is not None and rows[i - 1][4] > 0:
            base = c - diff
            if base > 0:
                k = base / rows[i - 1][4]
                if abs(k - 1) > 0.01 and 0.005 < k < 200: f *= k; events.append((d, round(k, 6)))
    return out, events

# ---------- 원자재 선물 ETF와 서킷브레이커 (store/fsc/etf) ----------
def etf_rows(store, code):
    p = os.path.join(store, "etf", code + ".csv.gz")
    if not os.path.exists(p): return []
    rows = []
    for r in read_day(p):
        c = f0(r.get("close")) or 0
        if c <= 0 or not r.get("date") or r["date"] < START: continue
        rows.append((r["date"], f0(r.get("open")) or 0, f0(r.get("high")) or 0, f0(r.get("low")) or 0, c,
                     f0(r.get("diff")) if r.get("diff") not in (None, "") else None, f0(r.get("volume")) or 0))
    return sorted(rows)
def cb_days(store, idx=None):
    """서킷브레이커 날짜 = 확인된 목록 + CB_COMPLETE_UNTIL 뒤로 지수의 장중 저가가 전날 종가보다 8% 넘게 낮았던 날.
    지수가 없으면 시장 대표 ETF로 찾아요. 장중 -8%를 잠깐 넘고도 안 걸린 날(2026-07-02)이 있어서 확인된 기간은 목록만 써요."""
    out, guess = {}, []
    for mkt, code in PROXY.items():
        irows = (idx or {}).get(CB_INDEX[mkt]) or []
        if len(irows) >= 30: rows, cut, how = irows, CB_COMPLETE_UNTIL, "지수"   # 확인된 기간은 목록만 믿어요(장중 -8%를 잠깐 넘고 안 걸린 날이 있어서)
        else: rows, cut, how = (adjust(etf_rows(store, code))[0] if store else []), CB_COMPLETE_UNTIL, "ETF"
        found = set()
        for i in range(1, len(rows)):
            pc, lo = rows[i - 1][4], rows[i][3]
            if pc > 0 and lo > 0 and lo / pc - 1 <= -0.08 and rows[i][0] > cut: found.add(rows[i][0])
        conf = {d for d in CB_CONFIRMED.get(mkt, []) if d >= START}
        guess += [f"{mkt} {d}({how})" for d in sorted(found - conf)]
        out[mkt] = sorted(conf | found)
    return out, guess

# ---------- 한국은행 ECOS ----------
def ecos_fx(key, start, end):
    items = {"o": "0000002", "h": "0000005", "l": "0000004", "c": "0000003"}; ser = {}
    for k, it in items.items():
        rows, s, step = [], 1, 10000
        while True:
            d = getj(f"{ECOS_BASE}/StatisticSearch/{key}/json/kr/{s}/{s + step - 1}/731Y003/D/{start}/{end}/{it}")
            if "StatisticSearch" not in d:
                res = d.get("RESULT", {})
                if res.get("CODE") == "INFO-200": break
                raise Stop(f"ECOS 오류 {res.get('CODE')}: {res.get('MESSAGE')}")
            blk = d["StatisticSearch"]; rows += blk["row"]
            if s + step - 1 >= int(blk["list_total_count"]): break
            s += step
        ser[k] = {x["TIME"]: float(x["DATA_VALUE"]) for x in rows if x.get("DATA_VALUE") not in (None, "", "-")}
    out = []
    for d in sorted(ser["c"]):
        c = ser["c"][d]; o = ser["o"].get(d, c); h = max(ser["h"].get(d, c), o, c); l = min(ser["l"].get(d, c), o, c)
        out.append([d, o, h, l, c, 0.0])
    return out

# ---------- 미국 EIA ----------
MON = {m: i + 1 for i, m in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split())}
def eia_wti(key=None, start="2016-01-01"):
    rows = {}
    if key:
        off = 0
        while True:
            d = getj(f"{EIA_API}/petroleum/pri/spt/data/?api_key={key}&frequency=daily&data[0]=value&facets[series][]=RWTC"
                     f"&start={start}&sort[0][column]=period&sort[0][direction]=asc&offset={off}&length=5000")["response"]
            for x in d["data"]:
                if x.get("value") not in (None, ""): rows[x["period"].replace("-", "")] = float(x["value"])
            off += 5000
            if off >= int(d.get("total", 0)): break
    else:
        html = get(EIA_TABLE).decode("latin-1")
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, re.S):
            m = re.search(r"(\d{4})\s+([A-Z][a-z]{2})-\s*(\d{1,2})\s+to", tr.replace("&nbsp;", " "))
            if not m or m.group(2) not in MON: continue
            d0 = dt.date(int(m.group(1)), MON[m.group(2)], int(m.group(3)))
            for i, v in enumerate(re.findall(r"<td class=['\"]B3['\"]>([^<]*)</td>", tr)[:5]):
                v = v.strip().replace(",", "")
                if v and re.fullmatch(r"-?\d+(\.\d+)?", v): rows[(d0 + dt.timedelta(days=i)).strftime("%Y%m%d")] = float(v)
    st = start.replace("-", "")
    return [[d, None, None, None, rows[d], 0.0] for d in sorted(rows) if d >= st]

WTI_CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "store", "eia", "wti.json")
def wti_cache_save(rows):   # 마지막으로 받은 WTI 종가를 저장소(store/)에 남겨요. 봇이 시세와 같이 올려요
    try:
        os.makedirs(os.path.dirname(WTI_CACHE), exist_ok=True)
        body = {"about": "EIA Cushing WTI 현물 종가(달러). EIA에서 못 받는 날은 이 값을 그대로 써요. 퍼블릭 도메인 자료, Source: U.S. Energy Information Administration.", "rows": [[r[0], r[4]] for r in rows]}
        with open(WTI_CACHE, "w", encoding="utf-8") as f: json.dump(body, f, ensure_ascii=False, separators=(",", ":")); f.write("\n")
    except Exception as e: log("  WTI 저장본을 못 썼어요:", e)
def wti_cache_load():
    try: return [[str(d), None, None, None, float(c), 0.0] for d, c in json.load(open(WTI_CACHE, encoding="utf-8"))["rows"]]
    except Exception: return None
def prev_closes(out_dir, sid):
    """지난번에 만든 data.json에서 그 상품의 날짜·종가를 다시 꺼내요. 받기가 막힌 날 시세를 빼지 않고 지난 시세를 그대로 쓰려고요."""
    try: recs = json.load(open(os.path.join(out_dir, "data.json"), encoding="utf-8"))
    except Exception: return None
    r = next((x for x in recs if isinstance(x, dict) and x.get("id") == sid), None)
    if not r: return None
    u, p = base64.b64decode(r["b"]), 0
    def rd():
        nonlocal p
        x, m = 0, 1
        while True:
            c = u[p]; p += 1; x += (c & 127) * m; m *= 128
            if not c & 128: return x
    uz = lambda x: x // 2 if x % 2 == 0 else -(x + 1) // 2
    day, C, rows = dnum(str(r["d0"])), 0, []
    for i in range(int(r["n"])):
        dd, dc = rd(), uz(rd())
        for _ in range(4): rd()
        if i: day += dd
        C = C + dc if i else dc
        rows.append([dt.date.fromordinal(day).strftime("%Y%m%d"), None, None, None, C / r["scale"], 0.0])
    return rows

# ---------- 코인게코 (유료 플랜) ----------
CG = "https://pro-api.coingecko.com/api/v3"
def utc_day(ts_ms, back=True): return dt.datetime.fromtimestamp(ts_ms / 1000 - (1 if back else 0), dt.timezone.utc).strftime("%Y%m%d")
def cg_market(key, cid, d0, d1, base):
    hdr = {"x-cg-pro-api-key": key} if key else {}
    j = getj(f"{base}/coins/{cid}/market_chart/range?vs_currency=usd&from={d0:%Y-%m-%d}&to={d1:%Y-%m-%d}&interval=daily", hdr)
    mid = lambda ts: ts % 86400000 == 0  # 0시(UTC) 값만: 그 시각 가격 = 전날 종가, 24시간 거래대금 = 전날 거래대금
    px = {utc_day(t): p for t, p in j.get("prices", []) if mid(t)}; vol = {utc_day(t): v for t, v in j.get("total_volumes", []) if mid(t)}
    return px, vol
def cg_series(key, cid, start, end, base=CG):
    s = dt.date(int(start[:4]), int(start[4:6]), int(start[6:])); e = dt.date(int(end[:4]), int(end[4:6]), int(end[6:]))
    px, vol = cg_market(key, cid, s, e + dt.timedelta(days=1), base)
    if not px: raise Stop(f"코인게코에서 {cid} 가격을 받지 못했어요 (플랜의 과거 데이터 범위를 확인하세요)")
    hdr = {"x-cg-pro-api-key": key} if key else {}; ohlc, d0 = {}, s
    try:
        while d0 <= e:
            d1 = min(e + dt.timedelta(days=1), d0 + dt.timedelta(days=179))
            for t, o, h, l, c in getj(f"{base}/coins/{cid}/ohlc/range?vs_currency=usd&from={d0:%Y-%m-%d}&to={d1:%Y-%m-%d}&interval=daily", hdr):
                ohlc[t] = (o, h, l, c)
            d0 = d1 + dt.timedelta(days=1)
    except urllib.error.HTTPError as err:
        log(f"  코인게코 일봉 OHLC를 못 받아 종가만 써요 ({cid}, HTTP {err.code}: Analyst 이상 플랜에서 돼요)"); ohlc = {}
    if ohlc:  # 캔들 시각이 마감 시각인지 시작 시각인지 가격 자료와 맞춰 보고 날짜를 정해요
        ts_px = {t: p for t, p in ((t, px.get(utc_day(t))) for t in ohlc) if p}
        close_hits = sum(1 for t, p in ts_px.items() if abs(ohlc[t][3] / p - 1) < 0.003)
        back = close_hits >= len(ts_px) / 2
        rows = {utc_day(t, back): [utc_day(t, back), o, h, l, c, vol.get(utc_day(t, back), 0.0)] for t, (o, h, l, c) in ohlc.items()}
        return [rows[d] for d in sorted(rows) if start <= d <= end], 0
    return [[d, None, None, None, px[d], vol.get(d, 0.0)] for d in sorted(px) if start <= d <= end], 1

# ---------- 인코딩 (게임 쪽 decode()와 짝) ----------
def zz(n): return (n << 1) if n >= 0 else ((-n) << 1) - 1
def varint(n, out):
    while True:
        b = n & 0x7f; n >>= 7
        if n: out.append(b | 0x80)
        else: out.append(b); return
def dnum(s): return dt.date(int(s[:4]), int(s[4:6]), int(s[6:])).toordinal()
def to_ints(rows, scale=1, co=False):
    ints, prevc = [], None
    for d, o, h, l, c, v in rows:
        C = round(c * scale)
        if co or o is None: O = prevc if prevc is not None else C; H = max(O, C); L = min(O, C); V = 0 if co else v
        elif o == 0 and h == 0 and l == 0: O = H = L = C; V = 0
        else:
            O = round(o * scale); H = max(round(h * scale), O, C); L = min(round(l * scale), O, C); V = v
        ints.append((d, O, H, L, C, V)); prevc = C
    return ints
def encode(ints):
    out, pd, pc = bytearray(), None, None
    for d, O, H, L, C, V in ints:
        dd = 0 if pd is None else dnum(d) - dnum(pd); dc = C if pc is None else C - pc
        vq = 0 if V <= 0 else min(250, int(round(math.log10(V + 1) * 16)))
        for n in (dd, zz(dc), zz(O - C), H - max(O, C), min(O, C) - L, vq): varint(n if n >= 0 else 0, out)
        pd, pc = d, C
    return base64.b64encode(bytes(out)).decode()
B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
def spark(ints, npt=72):
    cs = [x[4] for x in ints if x[4] > 0]
    if len(cs) < 2: return ""
    vals = [math.log(cs[round(i * (len(cs) - 1) / (npt - 1))]) for i in range(npt)]; lo, hi = min(vals), max(vals)
    return "A" * npt if hi - lo < 1e-9 else "".join(B64[round((v - lo) / (hi - lo) * 63)] for v in vals)
def stats(ints, scale, co):
    n = len(ints)
    halt = 0 if co else sum(1 for x in ints if x[5] == 0 and x[1] == x[4] and x[2] == x[3])
    hi = max(range(n), key=lambda i: ints[i][2]); lo = min(range(n), key=lambda i: ints[i][3])
    best, worst, up, dn = (0, None), (0, None), 0, 0
    for i in range(1, n):
        pc, c = ints[i - 1][4], ints[i][4]
        if pc <= 0: continue
        ch = c / pc - 1
        if ch > best[0]: best = (ch, ints[i][0])
        if ch < worst[0]: worst = (ch, ints[i][0])
        up += ch >= 0.295; dn += ch <= -0.295
    first = next(x[4] for x in ints if x[4] > 0)
    return dict(d0=ints[0][0], d1=ints[-1][0], n=n, hi=[ints[hi][2] / scale, ints[hi][0]], lo=[ints[lo][3] / scale, ints[lo][0]], up=up, dn=dn, halt=halt,
                best=[round(best[0], 4), best[1]], worst=[round(worst[0], 4), worst[1]], ret=round(ints[-1][4] / first - 1, 4), last=ints[-1][4] / scale, sp=spark(ints))
def wjson(path, obj, lines=False):
    with open(path, "w", encoding="utf-8") as fo:
        if lines: fo.write("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in obj) + "\n]\n")
        else: json.dump(obj, fo, ensure_ascii=False, separators=(",", ":"))

def write_data_license(path, man, others):
    """동일조건 변경허락: 가공한 시세 파일에 원 저작물과 같은 조건을 붙여요 (게임 코드와 그림은 이 조건 밖이에요)"""
    etf = [o for o in others if o[2] == "etf"]; ix = [o for o in others if o[2] in ("index", "future")]
    lines = ["국장생존기 시세 파일 이용 조건",
             "",
             "대상: 이 사이트의 data.json, stocks.json, s/ 폴더의 시세 파일 (게임 프로그램, 그림, 소리, 글은 포함하지 않아요)",
             "",
             "이 시세 파일은 아래 공공데이터를 가공(수정주가 계산, 일봉 압축, 거래대금 순위 등)해서 만들었어요.",
             "  - 금융위원회_주식시세정보 https://www.data.go.kr/data/15094808/openapi.do (원자료 한국거래소)"]
    if ix: lines.append("  - 금융위원회_지수시세정보 https://www.data.go.kr/data/15094807/openapi.do (원자료 한국거래소) : " + ", ".join(o[1] for o in ix))
    if etf: lines.append("  - 금융위원회_증권상품시세정보 https://www.data.go.kr/data/15094806/openapi.do (원자료 한국거래소) : " + ", ".join(f"{o[1]}({o[8].get('code')})" for o in etf))
    lines += ["  원 저작물의 이용허락범위: [제3자 권리 포함 : 저작권 표시, 동일조건 변경허락, 공공저작물 : 출처표시 (제 1유형)]",
              "",
              "원 저작물의 '동일조건 변경허락'에 따라, 이 시세 파일도 같은 조건으로 누구나 다시 쓸 수 있어요.",
              "  - 다시 쓸 때는 출처(금융위원회, 공공데이터포털, 원자료 한국거래소)와 이 파일을 가공한 곳(국장생존기)을 밝혀 주세요.",
              "  - 이 시세 파일을 바꾸거나 다른 데이터를 만들어 공유하면 그 결과물에도 같은 조건을 붙여 주세요.",
              ""]
    if any(o[0] == "DCOILWTICO" for o in others):
        lines += ["WTI 원유 시세(DCOILWTICO)는 미국 에너지정보청(EIA)의 퍼블릭 도메인 자료예요. Source: U.S. Energy Information Administration.", ""]
    lines += [f"데이터 기준일 {man['asof']}, 이용허락범위 확인 {man.get('license', {}).get('checked') or '-'}",
              "시세는 투자 판단의 근거가 아니며, 정확성을 보장하지 않아요."]
    with open(path, "w", encoding="utf-8") as f: f.write("\n".join(lines) + "\n")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True); ap.add_argument("--store", help="기본: store/fsc에 시세가 있으면 그것, 없으면 store/krx")
    ap.add_argument("--days", type=int, default=20); ap.add_argument("--top", type=int, default=200); ap.add_argument("--min-history", type=int, default=130)
    ap.add_argument("--prev"); ap.add_argument("--force", action="store_true")
    a = ap.parse_args(); t0 = time.time()
    ECOS, EIA, CGK = os.environ.get("ECOS_API_KEY", "").strip(), os.environ.get("EIA_API_KEY", "").strip(), os.environ.get("COINGECKO_API_KEY", "").strip()
    cg_base = os.environ.get("COINGECKO_BASE", CG)

    # 1) 국내 시세: 저장소가 비면 멈춤 (네이버 같은 다른 곳으로 대신하지 않아요)
    if not a.store: a.store = "store/fsc" if store_days("store/fsc", "stock") or not store_days("store/krx", "stock") else "store/krx"
    src_kind = "krx" if os.path.normpath(a.store).endswith("krx") else "fsc"
    lic = {}
    if src_kind == "fsc":
        lp = os.path.join(a.store, "license.json")
        lic = json.load(open(lp, encoding="utf-8")) if os.path.exists(lp) else {}
        if lic.get("status") != "ok":
            log("STOP: 공공데이터 이용허락범위 확인 기록이 없어요. tools/fsc_fetch.py 를 먼저 돌려 주세요(공공누리 제1유형일 때만 받아요)."); return 2
    sdays = store_days(a.store, "stock")
    if not sdays:
        log("STOP: 국내 시세가 없어요. " + ("tools/fsc_fetch.py 를 먼저 돌려 주세요(공공데이터포털 인증키 DATA_GO_KR_KEY 필요)." if src_kind == "fsc"
                                        else "한국거래소에서 구입한 파일을 data_in/krx 에 넣고 tools/krx_import.py 를 먼저 돌려 주세요."))
        return 2
    asof = sdays[-1][0]; log("국내 시세 최근 거래일", asof, f"(저장소 {a.store}, {len(sdays)}거래일)")
    recent = sdays[-(a.min_history + 20):]; win = [d for d, _ in sdays[-a.days:]]
    cnt, val, last, info = {}, {}, {}, {}
    for d, p in recent:
        for r in read_day(p):
            c = r["code"]; cnt[c] = cnt.get(c, 0) + 1
            if d in win: val[c] = val.get(c, 0.0) + (f0(r.get("value")) or (f0(r["close"]) or 0) * (f0(r.get("volume")) or 0))
            if d == asof: last[c] = 1; info[c] = r
    cands = [c for c in info if c[-1] == "0" and info[c].get("mkt") in ("코스피", "코스닥") and not is_spac(info[c].get("name", ""))]
    scores = sorted(((val.get(c, 0.0) / len(win), c) for c in cands if cnt.get(c, 0) >= a.min_history), reverse=True)
    top = scores[: a.top]; rank = {c: (i + 1, v) for i, (v, c) in enumerate(top)}
    if not top: log("STOP: 순위를 매길 종목이 없어요"); return 2
    log(f"순위 계산 {len(scores)}종목, 상위 {len(top)}, 커트라인 {top[-1][0]/1e8:,.0f}억")
    scen_ids = {s[0] for s in SCEN}; extra = scen_extra(scen_ids); need = set(rank) | scen_ids | set(extra)
    if extra: log(f"사건 차트 종목 {len(extra)}개 (순위 밖 {sum(1 for c in extra if c not in rank)}개는 종목 파일로만 넣어요)")
    hist, idx, sectors = {c: [] for c in need}, {}, {}
    for d, p in sdays:
        if d < START: continue
        for r in read_day(p):
            c = r["code"]
            if r.get("sector"): sectors[c] = r["sector"]
            if c in need:
                hist[c].append((d, f0(r["open"]) or 0, f0(r["high"]) or 0, f0(r["low"]) or 0, f0(r["close"]) or 0, f0(r.get("diff")) if r.get("diff") not in (None, "") else None, f0(r.get("volume")) or 0))
                info.setdefault(c, r)
                if d >= info[c].get("_d", "0"): info[c] = dict(r, _d=d)
    idx_ok = INDEX_READY and (src_kind == "krx" or bool(((lic.get("datasets") or {}).get("index") or {}).get("allowed")))
    for d, p in (store_days(a.store, "index") if idx_ok else []):
        if d < START: continue
        for r in read_day(p): idx.setdefault(r["id"], []).append([d, f0(r["open"]) or 0, f0(r["high"]) or 0, f0(r["low"]) or 0, f0(r["close"]) or 0, f0(r.get("volume")) or 0])
    nadj = 0
    odd = []
    for c in need:
        if hist[c]:
            hist[c], ev = adjust(hist[c]); nadj += len(ev)
            if ev: log(f"  수정주가 {c} {info.get(c, {}).get('name', '')}: " + ", ".join(f"{d} x{k}" for d, k in ev[:4]) + (" ..." if len(ev) > 4 else ""))
            rows = hist[c]
            for i in range(1, len(rows)):   # 가격제한폭(±30%)을 넘는 날이 남았으면 원자료를 확인해야 해요
                if rows[i - 1][4] > 0 and rows[i][4] > 0 and abs(rows[i][4] / rows[i - 1][4] - 1) > 0.31: odd.append(f"{c} {rows[i][0]} {rows[i][4] / rows[i - 1][4] - 1:+.0%}")
    log(f"수정주가 반영 {nadj}건" + (f", 확인 필요 {len(odd)}건: " + ", ".join(odd[:6]) + (" ..." if len(odd) > 6 else "") if odd else ""))

    # 2) 지수, 원자재 선물 ETF, WTI (+ 다음 업데이트용 환율·코인)
    end = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).strftime("%Y%m%d"); others, sources, skipped = [], [], []
    etf_ok = src_kind == "fsc" and bool(((lic.get("datasets") or {}).get("etf") or {}).get("allowed"))
    y = (lic.get("first_ok") or asof)[:4]
    def y_of(k): return ((((lic.get("datasets") or {}).get(k) or {}).get("first_ok")) or lic.get("first_ok") or asof)[:4]
    if src_kind == "fsc":
        sources.append({"id": "fsc", "label": "국내 주식",
                        "text": f"금융위원회_주식시세정보 (공공데이터포털, 원자료 한국거래소, {y}년 이용). 이용허락범위: 공공누리 제1유형(출처표시), 제3자 권리(저작권 표시, 동일조건 변경허락)",
                        "url": "https://www.data.go.kr/data/15094808/openapi.do"})
    else:
        sources.append({"id": "krx", "label": "국내 주식", "text": "한국거래소 통계정보 (구입한 데이터를 가공했어요)", "url": "https://data.krx.co.kr"})
    for sid, name, kind, mkt, hint in (INDEX if idx_ok else []):
        rows = idx.get(sid, [])
        if len(rows) < 30: skipped.append(f"{name} (지수 시세 {len(rows)}일)"); continue
        if len(sdays) >= 10 and rows[-1][0] < sdays[-10][0]:   # 주식보다 열흘 넘게 뒤처지면(지수 이름이 바뀌었을 때 등) 빼요
            skipped.append(f"{name} (지수 시세가 {rows[-1][0]}에서 멈췄어요. 지수 이름이 바뀌었는지 확인해야 해요)"); continue
        if sum(1 for r in rows if r[1] <= 0) > len(rows) * 0.5:   # 시가가 대부분 0이면 응답 칸 이름이 바뀐 거예요
            skipped.append(f"{name} (시가·고가·저가가 비어 있어요. 응답 칸 이름을 확인해야 해요)"); continue
        others.append((sid, name, kind, mkt, hint, 100, 0, rows))
    if any(o[2] in ("index", "future") for o in others) and src_kind == "fsc":
        sources.append({"id": "fsc_idx", "label": "지수",
                        "text": f"금융위원회_지수시세정보 (공공데이터포털, 원자료 한국거래소, {y_of('index')}년 이용). 이용허락범위는 주식시세정보와 같아요",
                        "url": "https://www.data.go.kr/data/15094807/openapi.do"})
    elif not idx_ok: skipped.append("지수 (지수시세정보 이용허락 없음)" if INDEX_READY else "지수 (다음 업데이트 예정)")
    cb, cb_guess = ({"코스피": list(CB_CONFIRMED["코스피"]), "코스닥": list(CB_CONFIRMED["코스닥"])}, [])
    if etf_ok:
        pp = os.path.join(a.store, "etf", "picked.json")
        picked = json.load(open(pp, encoding="utf-8")) if os.path.exists(pp) else {}
        got = 0
        for gid, label in CMDTY:
            v = picked.get(gid)
            if not v: skipped.append(f"{label} 선물 (고른 ETF 없음)"); continue
            rows = etf_rows(a.store, v["code"])
            if len(rows) < a.min_history: skipped.append(f"{label} 선물 ({v['name']} 일봉 {len(rows)}개)"); continue
            if sum(1 for r in rows if r[1] <= 0) > len(rows) * 0.5:   # 시가가 대부분 0이면 응답 칸 이름이 바뀐 거예요(전부 거래정지처럼 보이게 돼요)
                skipped.append(f"{label} 선물 ({v['name']}: 시가·고가·저가가 비어 있어요. 응답 칸 이름을 확인해야 해요)"); continue
            rows, ev = adjust(rows)
            if ev: log(f"  수정주가 {v['code']} {v['name']}: " + ", ".join(f"{d} x{k}" for d, k in ev[:4]))
            hint = f"{label} 선물 ETF" + (", 환헤지" if "(H)" in v["name"].upper() else "")
            others.append((gid, v["name"], "etf", "원자재 선물", hint, 1, 0, rows, {"code": v["code"], "lim": 0.3, "label": label}))
            got += 1
        if got:
            sources.append({"id": "fsc_etf", "label": "원자재 선물 ETF",
                            "text": f"금융위원회_증권상품시세정보 ETF 시세 (공공데이터포털, 원자료 한국거래소, {y_of('etf')}년 이용). 이용허락범위는 주식시세정보와 같아요",
                            "url": "https://www.data.go.kr/data/15094806/openapi.do"})
    elif src_kind == "fsc": skipped.append("원자재 선물 (증권상품시세정보 이용허락 없음)")
    used_idx = {o[0]: o[7] for o in others if o[2] in ("index", "future")}
    if used_idx or etf_ok:
        cb, cb_guess = cb_days(a.store if etf_ok else None, used_idx)
        if cb_guess: log("  서킷브레이커 확인 필요 (지수나 ETF로 찾은 날, 확인된 목록에 없음): " + ", ".join(cb_guess))
    if ECOS and FX_READY:
        try:
            fx = ecos_fx(ECOS, START, end)
            others.append(("USDKRW", "원/달러 환율", "fx", "환율", "외환 (서울외환시장 15:30 종가)", 100, 0, fx))
            sources.append({"id": "ecos", "label": "원/달러 환율", "text": "한국은행 경제통계시스템(ECOS) 원/달러 시가, 고가, 저가, 종가(15:30)", "url": "https://ecos.bok.or.kr"})
        except Exception as e: skipped.append(f"원/달러 환율 (ECOS: {e})")
    else: skipped.append("원/달러 환율 (이번 버전엔 넣지 않음)" if not FX_READY else "원/달러 환율 (ECOS_API_KEY 없음)")
    try:
        try:
            wti = eia_wti(EIA or None)
            if len(wti) < 1000: raise ValueError(f"받은 자료가 {len(wti)}일뿐이에요")
            wti_cache_save(wti)
        except Exception as e:   # EIA가 가끔 깃허브 서버를 막아요(403). 그날은 지난번에 받은 시세를 그대로 써서 WTI와 WTI 사건 차트가 빠지지 않게 해요
            wti = wti_cache_load() or prev_closes(a.out, "DCOILWTICO")
            if not wti: raise
            log(f"  WTI: 이번엔 EIA에서 못 받아 지난 시세({wti[-1][0]}까지)를 그대로 써요 ({e})")
        others.append(("DCOILWTICO", "WTI 원유", "cmdty", "원자재", "원유 (미국 EIA 현물, 매주 갱신)", 100, 1, wti))
        d1 = wti[-1][0]
        sources.append({"id": "eia", "label": "WTI 원유", "text": f"Source: U.S. Energy Information Administration ({dt.date(int(d1[:4]), int(d1[4:6]), 1):%b %Y}), Cushing WTI 현물", "url": "https://www.eia.gov/petroleum/"})
    except Exception as e: skipped.append(f"WTI (EIA: {e})")
    if CGK and CRYPTO_READY:
        got = 0
        for sid, cid, name, hint, scale, start, cut in CRYPTO:
            try:
                rows, co = cg_series(CGK, cid, start, cut or end, cg_base)
                if len(rows) < 30: raise Stop("받은 일봉이 너무 적어요")
                others.append((sid, name, "crypto", "코인", hint + " (코인게코 USD)", scale, co, rows)); got += 1
            except Exception as e: skipped.append(f"{name} (코인게코: {e})")
        if got: sources.append({"id": "coingecko", "label": "비트코인과 루나", "text": "Data provided by CoinGecko", "url": "https://www.coingecko.com", "must": 1})
    else:
        if CGK: log("  코인게코 키가 있지만 이번 버전은 코인을 넣지 않아요(약관에 맞춘 갱신 방식이 먼저 필요해요, README 2-4)")
        skipped.append("코인 (다음 업데이트 예정: 코인게코 약관에 맞춘 갱신 방식 준비 전)")
    for s in skipped: log("  빠짐:", s)

    others = [o if len(o) > 8 else o + ({},) for o in others]
    version = asof + "|" + "|".join(f"{o[0]}:{o[7][-1][0]}" for o in others) + "|cb:" + ",".join(cb.get("코스피", []) + cb.get("코스닥", []))[-60:]
    version += "|sc:" + hashlib.sha1(json.dumps([sorted(scen_ids | set(extra)), SCEN_HINT], sort_keys=True).encode()).hexdigest()[:8]   # 사건 차트 종목이 바뀌면 시세가 그대로여도 다시 만들어요
    if a.prev and os.path.exists(a.prev) and not a.force:
        try:
            if json.load(open(a.prev, encoding="utf-8")).get("version") == version: log("NO_UPDATE: 바뀐 데이터가 없어요"); return 0
        except Exception: pass

    # 3) 파일 쓰기
    os.makedirs(os.path.join(a.out, "s"), exist_ok=True)
    meta, core, files = [], [], []
    def smeta(code, ints, f, scen_only=False):
        r = info.get(code, {}); rk = rank.get(code)
        m = dict(id=code, name=r.get("name", code), kind="stock", mkt=r.get("mkt", ""), ind=sectors.get(code, ""), f=f); m.update(stats(ints, 1, False))
        m["rank"] = rk[0] if rk else None; m["val"] = round(rk[1] / 1e8) if rk else None
        mc = f0(r.get("mcap")); m["mcap"] = round(mc / 1e8) if mc else None
        if scen_only: m["scenOnly"] = 1
        return m
    for code, hint, start in SCEN:
        rows = [x for x in hist.get(code, []) if x[0] >= start]
        if len(rows) < 30: log(f"  시나리오 종목 {code} 데이터 없음 (국내 시세 저장소에 이 종목이 있는지 확인)"); continue
        ints = to_ints(rows); r = info.get(code, {})
        core.append({"id": code, "name": r.get("name", code), "kind": "stock", "mkt": r.get("mkt", ""), "hint": hint, "unit": "원", "scale": 1, "co": 0, "lim": 0.3, "d0": ints[0][0], "n": len(ints), "b": encode(ints)})
        meta.append(smeta(code, ints, "core", code not in rank))
    for v, code in top:
        if code in scen_ids or not hist.get(code): continue
        ints = to_ints(hist[code]); r = info[code]
        rec = {"id": code, "name": r.get("name", code), "kind": "stock", "mkt": r.get("mkt", ""), "hint": SCEN_HINT.get(code) or sectors.get(code, ""), "unit": "원", "scale": 1, "co": 0, "lim": 0.3, "d0": ints[0][0], "n": len(ints), "b": encode(ints)}
        f = f"s/{code}.json"; files.append(f); wjson(os.path.join(a.out, f), rec); meta.append(smeta(code, ints, f))
    for code in extra:   # 순위 밖 사건 차트 종목: 빠른 매매에는 안 나오고(scenOnly) 그 사건 차트를 할 때만 받아요
        if code in rank: continue
        rows = hist.get(code, [])
        if len(rows) < 30: log(f"  사건 차트 종목 {code} 데이터 없음 (국내 시세 저장소에 이 종목이 있는지 확인)"); continue
        ints = to_ints(rows); r = info.get(code, {})
        rec = {"id": code, "name": r.get("name", code), "kind": "stock", "mkt": r.get("mkt", ""), "hint": SCEN_HINT.get(code) or sectors.get(code, ""), "unit": "원", "scale": 1, "co": 0, "lim": 0.3, "d0": ints[0][0], "n": len(ints), "b": encode(ints)}
        f = f"s/{code}.json"; files.append(f); wjson(os.path.join(a.out, f), rec); meta.append(smeta(code, ints, f, True))
    nohint = [c for c in extra if c not in SCEN_HINT]
    if nohint: log("  사건 차트 종목 설명(SCEN_HINT)이 없어요: " + ", ".join(nohint))
    for sid, name, kind, mkt, hint, scale, co, rows, ext in others:
        ints = to_ints(rows, scale, bool(co))
        rec = {"id": sid, "name": name, "kind": kind, "mkt": mkt, "hint": hint, "unit": UNIT[kind], "scale": scale, "co": co, "lim": ext.get("lim", 0), "d0": ints[0][0], "n": len(ints), "b": encode(ints)}
        if ext.get("code"): rec["code"] = ext["code"]
        if ext.get("label"): rec["label"] = ext["label"]
        core.append(rec)
        m = dict(id=sid, name=name, kind=kind, mkt=mkt, ind=hint, f="core", co=co); m.update(stats(ints, scale, bool(co)))
        if ext.get("code"): m["code"] = ext["code"]
        meta.append(m)
    wjson(os.path.join(a.out, "data.json"), core, True); wjson(os.path.join(a.out, "stocks.json"), meta, True)
    keep = set(files)
    for fn in os.listdir(os.path.join(a.out, "s")):
        if f"s/{fn}" not in keep: os.remove(os.path.join(a.out, "s", fn))
    st = [m for m in meta if m["kind"] == "stock"]
    used_kinds = {"stock"} | ({"etf"} if any(o[2] == "etf" for o in others) else set()) | ({"index"} if any(o[2] in ("index", "future") for o in others) else set())
    man = {"asof": asof, "version": version, "licensed": True, "built": dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).isoformat(timespec="minutes"),
           "rule": {"days": a.days, "top": a.top, "start": win[0], "end": win[-1], "minHistory": a.min_history, "measure": "KRX 거래대금 하루 평균"},
           "counts": {"stocks": len(st), "kospi": sum(m["mkt"] == "코스피" for m in st), "kosdaq": sum(m["mkt"] == "코스닥" for m in st), "other": len(meta) - len(st),
                      "scenOnly": sum(1 for m in st if m.get("scenOnly")), "candles": sum(m["n"] for m in meta)},
           "asofBy": {o[0]: o[7][-1][0] for o in others}, "sources": sources, "missing": skipped,
           "products": {"stock": len([m for m in meta if m["kind"] == "stock"]), "etf": sum(1 for o in others if o[2] == "etf"), "cmdty": sum(1 for o in others if o[2] == "cmdty"),
                        "index": sum(1 for o in others if o[2] in ("index", "future")), "crypto": sum(1 for o in others if o[2] == "crypto"), "fx": sum(1 for o in others if o[2] == "fx")},
           "upcoming": [u for u, k in zip(UPCOMING, (("index", "future"), ("crypto",))) if not any(o[2] in k for o in others)],
           "cb": cb, "cbGuess": cb_guess, "dataLicense": "data-license.txt" if src_kind == "fsc" else None,
           "schedule": "거래일 다음 날 오후 2시쯤(공공데이터포털이 오후 1시 뒤에 공개)" if src_kind == "fsc" else "새 파일을 넣을 때마다",
           "license": ({"type": "공공누리 제1유형 + 저작권 표시·동일조건 변경허락", "checked": lic.get("checked"), "sa": True,
                        "datasets": [v.get("name") for k, v in (lic.get("datasets") or {}).items() if v.get("allowed") and k in used_kinds]}
                       if src_kind == "fsc" else {"type": "한국거래소 데이터 구입"}), "files": ["data.json", "stocks.json"] + files}
    with open(os.path.join(a.out, "manifest.json"), "w", encoding="utf-8") as fo: json.dump(man, fo, ensure_ascii=False, indent=1)
    if src_kind == "fsc": write_data_license(os.path.join(a.out, "data-license.txt"), man, others)
    log(f"완료 {asof}: 주식 {len(st)}종목, 다른 상품 {len(others)}개, 종목 파일 {len(files)}개, {time.time()-t0:.0f}초")
    return 0

if __name__ == "__main__":
    try: sys.exit(main())
    except Stop as e: log("STOP:", e); sys.exit(2)

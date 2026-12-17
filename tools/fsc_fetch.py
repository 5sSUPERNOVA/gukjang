#!/usr/bin/env python3
"""금융위원회 공공데이터(공공데이터포털)로 국내 주식, 지수, 원자재 선물 ETF의 일별 시세를 받아 store/fsc 에 쌓아요 (파이썬 표준 라이브러리만).

  python3 tools/fsc_fetch.py                  store/fsc 를 어제까지 채워요. 처음엔 2020년 1월부터 받아서 30분~1시간 걸려요
  python3 tools/fsc_fetch.py --license-only   이용허락범위만 확인해요(기록 파일은 안 바꿔요)
  python3 tools/fsc_fetch.py --license-only --quick   한 번씩 짧게만 물어요(게임만 바뀐 배포에서 써요. 포털이 답을 안 하면 전에 통과한 기록으로 판단)

쓰는 데이터 (금융위원회가 한국거래소 자료를 받아 공개, 무료)
  금융위원회_주식시세정보      https://www.data.go.kr/data/15094808/openapi.do   꼭 필요해요
      시가, 고가, 저가, 종가, 대비, 거래량, 거래대금, 상장주식수, 시가총액 (코스피·코스닥 전 종목)
  금융위원회_증권상품시세정보  https://www.data.go.kr/data/15094806/openapi.do   있으면 원자재 선물이 들어가요
      ETF 일별 시세. 이 가운데 금·은·원유·구리·콩 선물을 따라가는 ETF(인버스·레버리지 제외)를 하나씩 골라 받고,
      지수를 못 받았을 때 서킷브레이커 날짜를 대신 찾는 KODEX 200, KODEX 코스닥150도 받아요(이 둘은 게임 상품으로는 안 나와요).
  금융위원회_지수시세정보      https://www.data.go.kr/data/15094807/openapi.do   있으면 지수가 들어가요
      코스피, 코스닥, 코스피200 지수. 지수마다 기간으로 한 번에 물어서 호출이 적어요.
      공공데이터포털 안내에 2024년 12월 6일 일부 지수 이름이 바뀌었다고 나와서, 코스피200은 띄어 쓴 이름과 붙여 쓴 이름을 다 물어 날짜별로 합쳐요.
  모두 2020년 1월부터 있고, 거래일 다음 영업일 오후 1시 이후에 하루치가 올라와요(금요일 것은 월요일).

필요한 것
  공공데이터포털 인증키(무료). 주식시세정보, 지수시세정보, 증권상품시세정보에 각각 '활용신청'을 하면 자동 승인돼요.
  환경변수 DATA_GO_KR_KEY (깃허브 Secrets). '일반 인증키'의 Decoding 값을 넣으세요. Encoding 값을 넣어도 알아서 풀어 써요.

이용 허락 확인 (멈춤 장치)
  받기 전에 데이터마다 이용허락범위를 공공데이터포털에서 읽어요.
  공공누리 제1유형(출처표시)이거나, 저작권 표시·동일조건 변경허락처럼 상업적 이용과 변경을 막지 않는 조건일 때만 받아요.
  '상업적 이용금지', '비영리', '변경금지' 가운데 하나라도 남아 있으면 그 데이터는 받지 않아요.
    주식시세정보가 막혀 있으면 아무것도 받지 않고 멈춰요(배포도 안 돼요).
    지수시세정보나 증권상품시세정보가 막혀 있으면 그 데이터만 빼고 받아요(지수 없이, 또는 원자재 선물 없이).
  이용허락범위 칸이 괜찮아도 같은 페이지 안내문에 옛 제한 문구('상업적 목적 여부와 상관 없이 재배포 금지' 등)가 남아 있으면
  서로 어긋난 거라 그 데이터는 멈춰요. 금융위원회에 확인한 뒤 FSC_LICENSE_CONFIRMED에 날짜를 넣어야 진행해요.
  2026년 12월 17일 확인: 주식시세정보·지수시세정보·증권상품시세정보 모두
  '[제3자 권리 포함 : 저작권 표시, 동일조건 변경허락, 공공저작물 : 출처표시 (제 1유형)]'(지수시세정보는 같은 날 오후에 바뀜).
  '동일조건 변경허락'은 가공한 데이터를 공유할 때 원 저작물과 같은 조건을 붙이라는 뜻이라, 게임이 내보내는 시세 파일에 같은 조건을 적어요
  (update_data.py가 data-license.txt를 만들어요).
  확인 결과(칸 문구, 안내문 앞부분, 시각)는 store/fsc/license.json 에 남기고, 데이터마다 처음 통과한 날의 기록은 지우지 않아요.
  공공누리는 조건이 나중에 바뀌어도 바뀌기 전부터 쓰던 저작물은 같은 용도로 계속 쓸 수 있어서, 이 기록이 근거가 돼요.

저장 (update_data.py가 읽어요)
  store/fsc/stock/연도/YYYYMMDD.csv.gz   그날의 코스피·코스닥 전 종목 한 줄씩 (krx_import.py와 같은 형식)
  store/fsc/index/연도/YYYYMMDD.csv.gz   그날의 코스피, 코스닥, 코스피200 (krx_import.py와 같은 형식)
  store/fsc/index/aliases.json           이름이 바뀐 지수를 찾았을 때 새 이름 (다음부터 같이 물어요)
  store/fsc/etf/종목코드.csv.gz           ETF 한 종목의 2020년부터의 일봉
  store/fsc/etf/picked.json              원자재마다 고른 ETF (한 번 고르면 상장폐지 같은 일이 없는 한 그대로 써요)
  store/fsc/holidays.txt                 평일인데 시세가 없던 날(휴장일). 다시 묻지 않아요
  거래일 달력은 따로 받지 않아요. 평일마다 주식 시세를 묻고, 닷새가 지나도 비어 있는 평일은 휴장일로 적어 둬요.

끝나는 코드: 0 다 받음, 3 다 받지 못해 다음 실행에서 이어 받음(받은 데까지 저장, 배포는 건너뜀), 2 멈춤(이유를 한국어로 알려줘요)
주식은 하루치 응답에 5~7초씩 걸려서 여러 날을 동시에 물어요(FSC_WORKERS, 기본 4갈래).
"""
import argparse, collections, concurrent.futures, csv, datetime as dt, glob, gzip, io, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from krx_import import STOCK_COLS, INDEX_COLS, code_of, mkt_of, load_day, save_day, log  # noqa: E402

BASE = os.environ.get("FSC_BASE", "https://apis.data.go.kr/1160100").rstrip("/")
PORTAL = os.environ.get("FSC_PORTAL", "https://www.data.go.kr").rstrip("/")
OPS = {  # 지금 주소(2026-12-17 화면 기준 V3)를 먼저 쓰고, 안 되면 예전 주소로 (한 번 통한 주소는 그 실행 동안 계속 써요)
    "stock": [("GetStockSecuritiesInfoService_V3", "getStockPriceInfo_V3"), ("GetStockSecuritiesInfoService_V3", "getStockPriceInfo"),
              ("GetStockSecuritiesInfoService_V2", "getStockPriceInfo_V2"), ("service/GetStockSecuritiesInfoService", "getStockPriceInfo")],
    "etf": [("GetSecuritiesProductInfoService_V3", "getETFPriceInfo_V3"), ("GetSecuritiesProductInfoService_V3", "getETFPriceInfo"),
            ("GetSecuritiesProductInfoService_V2", "getETFPriceInfo_V2"), ("service/GetSecuritiesProductInfoService", "getETFPriceInfo")],
    "index": [("GetMarketIndexInfoService_V3", "getStockMarketIndex_V3"), ("GetMarketIndexInfoService_V3", "getStockMarketIndex"),
              ("GetMarketIndexInfoService_V2", "getStockMarketIndex_V2"), ("service/GetMarketIndexInfoService", "getStockMarketIndex")],
}
# 데이터: 종류 → (공공데이터포털 번호, 이름, 꼭 필요한지)
DATASETS = {"stock": ("15094808", "금융위원회_주식시세정보", True),
            "etf": ("15094806", "금융위원회_증권상품시세정보", False),
            "index": ("15094807", "금융위원회_지수시세정보", False)}
INDEX_READY = True    # 지수시세정보도 2026-12-17부터 제1유형 + 동일조건 변경허락 (False로 두면 이용허락범위만 기록하고 받지 않아요)
START = "20200102"
KST = dt.timezone(dt.timedelta(hours=9))
UA = {"User-Agent": "gukjang-updater/3.0 (+https://www.data.go.kr)"}

# 원자재 선물 ETF: 게임 id, 원자재, 이름 패턴(띄어쓰기 뺀 종목명에서 찾음), 먼저 볼 종목코드(오래되고 거래 많은 것)
CMDTY = [("GOLD", "금", r"골드선물|금선물", ["132030"]),
         ("SILVER", "은", r"(?<!금)은선물", ["144600"]),
         ("OIL", "원유", r"WTI원유선물|원유선물", ["261220", "130680"]),
         ("COPPER", "구리", r"구리선물", ["138910"]),
         ("SOY", "콩", r"콩선물", ["138920"])]
EXCLUDE = re.compile(r"인버스|레버리지|2X|곱버스|커버드콜|-1X", re.I)
# 서킷브레이커 날짜 찾기용 (게임 상품 아님): 시장, 종목코드, 이름 패턴
PROXY = [("코스피", "069500", r"^KODEX200$"), ("코스닥", "229200", r"^KODEX코스닥150$")]
ETF_COLS = ["date", "code", "name", "open", "high", "low", "close", "diff", "volume", "value", "nav", "mcap"]
# 지수: 게임 id, 이름, 물어볼 지수명(정확히 같은 이름). 이름이 바뀐 지수는 옛 이름과 새 이름을 다 적어요
INDEXES = [("KOSPI", "코스피", ["코스피"]), ("KOSDAQ", "코스닥", ["코스닥"]), ("KPI200", "코스피 200", ["코스피 200", "코스피200"])]
NORM_ID = {"코스피": "KOSPI", "KOSPI": "KOSPI", "코스닥": "KOSDAQ", "KOSDAQ": "KOSDAQ", "코스피200": "KPI200", "KOSPI200": "KPI200"}
STATE = {}


class Stop(Exception): pass
class Quota(Exception): pass
class Flaky(Exception): pass   # 포털 연결이 계속 끊김(일시 문제). 그날은 건너뛰고 다음 실행에서 다시 물어요


def http(url, timeout=70, tries=4):
    last = None
    for t in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace") if e.fp else ""
            if e.code in (400, 401, 403, 404): return e.code, body
            last = e
        except Exception as e:  # 연결 끊김, 시간 초과
            last = e
        time.sleep(3 * (t + 1))
    raise last


def g(r, *names):
    for n in names:
        if n in r and r[n] not in (None, ""): return r[n]
        for k in r:
            if k.lower() == n.lower() and r[k] not in (None, ""): return r[k]
    return None


def num(x):
    s = str(x if x is not None else "").replace(",", "").strip()
    try: return float(s) if s not in ("", "-") else 0.0
    except ValueError: return 0.0


def ymd(d): return d.strftime("%Y%m%d")
def pday(s): return dt.date(int(s[:4]), int(s[4:6]), int(s[6:8]))
def nextday(s): return ymd(pday(s) + dt.timedelta(days=1))
def day_of(r): return re.sub(r"[^0-9]", "", str(g(r, "basDt") or ""))[:8]


AUTH_MSG = ("공공데이터포털 인증키가 거절됐어요. ① DATA_GO_KR_KEY에 '일반 인증키'를 넣었는지 ② {name} 화면에서 '활용신청'을 했는지 "
            "③ 키 발급이나 활용신청 직후라면 1시간쯤 뒤에 다시 돌려 보세요. "
            "괄호 안 SERVICE_KEY_IS_NOT_REGISTERED는 키가 아직 등록 전이거나 잘못 복사된 것, SERVICE_ACCESS_DENIED는 그 데이터 활용신청이 안 된 거예요.")


def pick_key(key):
    """Secrets에 키와 함께 다른 글자(이름표, 날짜 등)가 빈칸이나 줄바꿈으로 붙어 들어간 경우,
    키 모양인 조각이 딱 하나면 그것만 써요(64자 16진수, 또는 40자 넘는 영문·숫자·+/=% 조각). 값은 로그에 안 남겨요."""
    if not re.search(r"\s", key): return key
    toks = [t for t in key.split() if re.fullmatch(r"[0-9a-fA-F]{64}|[A-Za-z0-9+/=%]{40,}", t)]
    if len(toks) == 1:
        log("참고: DATA_GO_KR_KEY에 키 말고 다른 글자도 들어 있어서 키 모양인 부분만 골라 썼어요. Secrets 값을 키만 남게 고쳐 두면 좋아요.")
        return toks[0]
    return key


def denied_why(code, txt, reason=""):
    """인증 거절 응답에서 원인 단서(HTTP 상태, 오류 코드 이름)만 뽑아요. 인증키는 응답에 없어서 로그에 안 남아요."""
    bits = []
    if code and code != 200: bits.append(f"HTTP {code}")
    if reason: bits.append(f"코드 {reason}")
    m = re.search(r"(SERVICE_[A-Z_]+|Unauthorized|Forbidden)", txt or "")
    if m: bits.append(m.group(1))
    return ", ".join(bits) or "자세한 이유 없음"


def call(kind, key, params):
    """API 한 번 → (항목 목록, 전체 건수). 인증·한도 문제는 알아듣기 쉬운 말로 멈춰요.
    주소(버전)마다 활용신청이 따로일 수 있어서, 한 주소에서 인증이 거절돼도 다음 주소를 마저 물어봐요."""
    q = dict(params, serviceKey=key, resultType="json"); errs = []; denied = False
    for svc, op in OPS[kind]:
        if STATE.get(kind) and STATE[kind] != (svc, op): continue  # 한 번 통한 주소만 계속 써요
        try: code, txt = http(f"{BASE}/{svc}/{op}?" + urllib.parse.urlencode(q))
        except Exception as e:
            errs.append(f"{svc}/{op}: 연결 실패 {str(e)[:80]}"); continue
        txt = (txt or "").strip()
        reason = re.search(r"<returnReasonCode>\s*(\d+)\s*</returnReasonCode>", txt)
        reason = reason.group(1) if reason else ""
        if reason == "22" or "LIMITED_NUMBER_OF_SERVICE_REQUESTS" in txt: raise Quota("오늘 쓸 수 있는 호출 수를 다 썼어요")
        if reason in ("20", "30", "31", "32", "33") or code in (401, 403) or "SERVICE_KEY_IS_NOT_REGISTERED" in txt or "SERVICE_ACCESS_DENIED" in txt:
            denied = True; errs.append(f"{svc}/{op}: 인증 거절({denied_why(code, txt, reason)})"); continue
        if code in (400, 404) or not txt or reason == "12":
            errs.append(f"{svc}/{op}: 주소 없음({code})"); continue
        try: d = json.loads(txt)
        except ValueError:
            errs.append(f"{svc}/{op}: 응답을 읽을 수 없어요 {txt[:100]!r}"); continue
        resp = d.get("response", d) if isinstance(d, dict) else {}
        hd = resp.get("header") or {}; rc = str(hd.get("resultCode", "00")).strip()
        if rc == "22": raise Quota("오늘 쓸 수 있는 호출 수를 다 썼어요")
        if rc in ("20", "30", "31", "32", "33"): denied = True; errs.append(f"{svc}/{op}: 인증 거절(코드 {rc} {str(hd.get('resultMsg', ''))[:60]})"); continue
        if rc == "03": STATE[kind] = (svc, op); return [], 0  # 자료 없음
        if rc not in ("00", "0", "000", "0000"):
            errs.append(f"{svc}/{op}: {rc} {hd.get('resultMsg', '')}"); continue
        body = resp.get("body") or {}
        items = body.get("items") or {}
        if isinstance(items, dict): items = items.get("item") or []
        if isinstance(items, dict): items = [items]
        if not isinstance(items, list): items = []
        STATE[kind] = (svc, op)
        if errs: log(f"  {DATASETS[kind][1]}: {svc}/{op} 주소로 받아요 (앞 주소: {'; '.join(errs)})")
        return items, int(num(body.get("totalCount")) or len(items))
    if denied: raise Stop(AUTH_MSG.format(name=DATASETS[kind][1]) + " (" + "; ".join(errs) + ")")
    if any("연결 실패" in x for x in errs): raise Flaky(f"{DATASETS[kind][1]} 연결이 계속 끊겼어요: " + "; ".join(errs))
    raise Stop(f"{DATASETS[kind][1]}를 받지 못했어요: " + "; ".join(errs))


def call_all(kind, key, params, rows=10000, max_total=None):
    out, page = [], 1
    while True:
        items, total = call(kind, key, dict(params, numOfRows=rows, pageNo=page))
        if max_total and total > max_total: return None   # 검색 조건이 안 먹었어요(전체가 옴)
        out += items
        if not items or len(out) >= total or page >= 60: return out
        page += 1


def ohlc(r):
    o, h, l, c = num(g(r, "mkp")), num(g(r, "hipr")), num(g(r, "lopr")), num(g(r, "clpr"))
    if c > 0 and not (o <= 0 and h <= 0 and l <= 0):   # 일부만 비면 종가로 메워 캔들이 0까지 내려가지 않게 (모두 0이면 거래정지)
        o = o if o > 0 else c; h = max(h if h > 0 else 0, o, c); l = min(l if l > 0 else min(o, c), o, c)
    return o, h, l, c


def diff_of(r):
    v = g(r, "vs")
    return num(v) if v is not None else ""


# ---------- 이용허락범위 확인 ----------
# 안내문(description)에 남아 있으면 안 되는 말: 이용허락범위 칸이 괜찮아도 안내문이 이렇게 말하면 서로 어긋나는 거예요
RESTRICT_NOTE = re.compile(r"제\s*[234]\s*유형|(?<![0-9])[234]\s*유형임|상업적\s*이용\s*금지|상업적\s*목적\s*여부와\s*상관\s*없이|재배포가\s*엄격히\s*금지|유료로\s*구매하여야|비영리")


def judge(text):
    s = re.sub(r"\s+", "", text or "")
    if any(w in s for w in ("비영리", "상업적이용금지", "상업용금지", "변경금지")) or re.search(r"제[234]유형", s) or re.search(r"licenseType[234]", text or ""):
        return "restricted"
    if re.search(r"제1유형", s) or "licenseType1" in (text or "") or "제한없음" in s or re.search(r"(저작권|저작자)표시", s): return "ok"
    return "unknown"


def lic_text(lic):
    if isinstance(lic, str): return lic
    if isinstance(lic, dict): return " ".join(lic_text(lic.get(k, "")) for k in ("name", "url", "@id", "description") if lic.get(k))
    if isinstance(lic, list): return " ".join(lic_text(x) for x in lic)
    return ""


def read_license(did, quick=False):
    """공공데이터포털에서 한 데이터의 (이용허락범위 칸, 안내문, 수정일)을 읽어요. 목록 JSON이 안 되면 화면(HTML)에서 찾아요."""
    t, n = (12, 1) if quick else (40, 3)   # quick: 포털이 멈춘 새벽에도 배포가 오래 기다리지 않게
    try:
        code, txt = http(f"{PORTAL}/catalog/{did}/openapi.json", timeout=t, tries=n)
        d = json.loads(txt)
        text = lic_text(d.get("license"))
        if text.strip(): return text.strip(), str(d.get("description") or ""), d.get("dateModified"), "json"
    except Exception:
        pass
    code, html = http(f"{PORTAL}/data/{did}/openapi.do", timeout=t, tries=n)
    plain = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html or "")))
    m = re.search(r"이용허락범위\s*[:|]?\s*(\[[^\]]{3,300}\]|[^|]{3,160})", plain)
    if not m: raise ValueError(f"이용허락범위를 찾지 못했어요(HTTP {code})")
    md = re.search(r"수정일\s*[:|]?\s*(\d{4}-\d{2}-\d{2})", plain)
    return m.group(1).strip(), plain, md.group(1) if md else None, "html"


def license_gate(store, verbose=True, quick=False, save=True):
    """데이터마다 이용허락범위(칸)와 안내문을 공공데이터포털에서 읽어요.
    ok:         상업적 이용·변경을 막지 않음 → 받음
    restricted: 칸에 상업적 이용금지·비영리·변경금지 → 그 데이터는 안 받음 (주식이면 멈춤)
    conflict:   칸은 괜찮은데 안내문에 옛 제한 문구가 남음 → 금융위원회 확인 후 FSC_LICENSE_CONFIRMED가 있어야 받음
    unknown:    못 읽음 → 전에 통과한 기록이나 FSC_LICENSE_CONFIRMED가 있어야 받음
    확인 결과는 store/fsc/license.json 에 남겨요. 데이터마다 처음 통과한 날의 기록은 지우지 않아요(공공누리는 조건이 바뀌어도
    바뀌기 전부터 쓰던 저작물은 같은 용도로 계속 쓸 수 있어서, '언제부터 어떤 조건으로 썼는지'가 근거가 돼요)."""
    path = os.path.join(store, "license.json")
    prev = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
    pds = prev.get("datasets") or {}
    now = dt.datetime.now(KST); today = ymd(now); got = {}
    manual = os.environ.get("FSC_LICENSE_CONFIRMED", "").strip()
    for kind, (did, name, need) in DATASETS.items():
        rec = {"name": name, "url": f"https://www.data.go.kr/data/{did}/openapi.do", "license": "", "status": "unknown"}
        try:
            text, note, modified, via = read_license(did, quick)
            st = judge(text)
            hits = sorted(set(m.group(0) for m in RESTRICT_NOTE.finditer(note)))
            if st == "ok" and hits: st = "conflict"
            rec.update(license=text, status=st, note=note[:1500], note_hits=hits, modified=modified, via=via,
                       sa="동일조건" in re.sub(r"\s+", "", text))
        except Exception as e:
            rec["error"] = str(e)[:200]
        p = pds.get(kind) or {}
        if kind == "stock" and not p and prev.get("status") == "ok": p = {"first_ok": prev.get("first_ok")}   # 예전 형식
        st = rec["status"]
        rec["allowed"] = st == "ok" or (st in ("conflict", "unknown") and bool(manual or p.get("first_ok")))
        if kind == "index" and not INDEX_READY: rec["allowed"] = False   # 이번 버전에선 받지 않아요
        rec["first_ok"] = p.get("first_ok") or (today if rec["allowed"] or (kind == "index" and st == "ok") else None)
        got[kind] = rec
        if verbose:
            tail = f" (안내문: {', '.join(rec['note_hits'])})" if rec.get("note_hits") else ""
            use = "받음" if rec["allowed"] else ("다음 업데이트" if kind == "index" and not INDEX_READY else "안 받음")
            log(f"  이용허락범위 {name}: {rec['license'] or rec.get('error')} → {st}{tail} → {use}")
    s = got["stock"]
    if s["status"] == "restricted":
        raise Stop("아직 상업적으로 쓸 수 없는 상태예요. " + f"{s['name']}: {s['license']}" +
                   (" → 전에는 괜찮았는데 바뀌었어요. 이미 배포된 사이트는 그대로 두고(바뀌기 전부터 쓰던 건 같은 용도로 계속 쓸 수 있어요) 새 시세만 받지 않았어요. Claude에게 이 로그를 보여 주세요."
                    if s.get("first_ok") else
                    " → 공공데이터포털에서 이용허락범위가 '공공누리 제1유형'처럼 상업적 이용이 되는 조건으로 바뀐 뒤 다시 돌려 주세요. 아무것도 받지 않았고 배포도 안 돼요."))
    if s["status"] == "conflict" and not s["allowed"]:
        raise Stop("이용허락범위 칸은 괜찮은데, 같은 페이지 안내문에 아직 옛 제한 문구가 남아 있어요(" + f"{s['name']}: {', '.join(s['note_hits'])}" +
                   "). 어느 쪽이 맞는지 금융위원회 금융공공데이터담당관(02-2100-2675)이나 한국거래소(krxdata@krx.co.kr)에 확인하고, 상업적 이용이 된다는 답을 받으면 "
                   "깃허브 Settings > Secrets and variables > Actions > Variables 에 FSC_LICENSE_CONFIRMED = 답을 받은 날짜(예: 20261217)를 넣고 다시 돌려 주세요. 답장은 보관해 두세요.")
    if not s["allowed"]:
        raise Stop(f"이용허락범위를 확인하지 못했어요({s['name']}: {s.get('error', '')}). 공공데이터포털 화면에서 이용허락범위가 '공공누리 제1유형'인지 눈으로 확인한 뒤, "
                   "깃허브 Settings > Secrets and variables > Actions > Variables 에 FSC_LICENSE_CONFIRMED = 확인한 날짜(예: 20261217)를 넣고 다시 돌려 주세요.")
    for k, v in got.items():
        if v["allowed"] and v["status"] != "ok":
            log(f"  {v['name']}: 이번 확인은 깔끔하지 않아 " + (f"처음 통과한 기록({v['first_ok']})을" if (pds.get(k) or {}).get("first_ok") else f"직접 확인한 날짜({manual})를") + " 근거로 진행해요")
    e = got["etf"]
    if not e["allowed"]: log(f"  원자재 선물은 이번에 빠져요({e['name']} 이용허락 확인 결과: {e['status']})")
    i = got["index"]
    if INDEX_READY and not i["allowed"]: log(f"  지수는 이번에 빠져요({i['name']} 이용허락 확인 결과: {i['status']})")
    if not INDEX_READY and i["status"] == "ok": log("  알림: 지수시세정보도 상업적 이용이 되는 조건이에요. INDEX_READY를 켜면 지수를 받아요.")
    snap = {"at": now.isoformat(timespec="seconds"), "datasets": got}
    rec = dict(prev)
    rec.update(status="ok", checked=today, manual=manual or prev.get("manual"), last=snap,
               sa=bool(s.get("sa") or any(v["allowed"] and v.get("sa") for v in got.values())),
               note="주식·지수·증권상품 시세: 공공누리 제1유형(출처표시) + 제3자 권리(저작권 표시, 동일조건 변경허락). 원자료 한국거래소. 금융위원회가 공공데이터포털에 개방.")
    if not prev.get("first_ok"): rec.update(first_ok=today, first=snap)      # 처음 통과한 날의 기록은 그대로 남겨요
    rec["datasets"] = {k: {kk: v.get(kk) for kk in ("name", "url", "license", "status", "sa", "allowed", "first_ok")} for k, v in got.items()}
    if save:
        os.makedirs(store, exist_ok=True)
        with open(path, "w", encoding="utf-8") as f: json.dump(rec, f, ensure_ascii=False, indent=1)
    return rec


# ---------- 주식 ----------
def stock_day(key, d):
    items = call_all("stock", key, {"basDt": d}, rows=5000)
    out, other_day = {}, 0
    for r in items:
        rd = day_of(r)
        if rd and rd != d: other_day += 1; continue
        mkt = mkt_of(g(r, "mrktCtg", "mrktCls"))
        if mkt not in ("코스피", "코스닥"): continue
        code = code_of(g(r, "srtnCd")) or code_of(g(r, "isinCd"))
        if not code: continue
        o, h, l, c = ohlc(r)
        if c <= 0: continue
        out[code] = dict(code=code, name=str(g(r, "itmsNm") or "").strip(), mkt=mkt, open=o, high=h, low=l, close=c, diff=diff_of(r),
                         volume=num(g(r, "trqu")), value=num(g(r, "trPrc")), mcap=num(g(r, "mrktTotAmt")), shares=num(g(r, "lstgStCnt")), sector="")
    if items and not out and other_day: raise Stop(f"{d}를 물었는데 다른 날짜가 왔어요. 주소나 요청 방식이 바뀐 것 같아요.")
    return out


def have(store, kind):
    return {os.path.basename(p)[:8] for p in glob.glob(os.path.join(store, kind, "*", "*.csv.gz"))}


def read_set(path):
    return set(open(path, encoding="utf-8").read().split()) if os.path.exists(path) else set()


def weekdays(d0, d1):
    out, d, e = [], pday(d0), pday(d1)
    while d <= e:
        if d.weekday() < 5: out.append(ymd(d))
        d += dt.timedelta(days=1)
    return out


# ---------- 지수 (코스피, 코스닥, 코스피200) ----------
def idx_id(name): return NORM_ID.get(re.sub(r"\s|지수$", "", str(name or "")).upper())


def index_rows(key, iid, names, d0, d1, cal, ref=None):
    """한 지수의 d0~d1(포함) 일봉 → ({날짜: 줄}, 새로 찾은 이름 또는 None). 이름마다 기간으로 물어 날짜별로 합쳐요(앞 이름이 먼저).
    그 기간 주식 거래일보다 10% 넘게 모자라면 이름 일부로 찾아(likeIdxNm)
      ① 표기만 다른 같은 이름(띄어쓰기, 끝에 '지수')을 고르고,
      ② 그래도 모자라면, 마지막으로 받은 날 다음 거래일에 시작하면서 그날 '대비'로 거꾸로 구한 전날 종가가 우리가 가진 종가와 같은
         지수가 딱 하나일 때 이름이 바뀐 걸로 보고 이어 받아요. ref = (이미 저장된 마지막 날, 그날 종가)."""
    span = len(weekdays(d0, d1)) + 5
    want = [d for d in cal if d0 <= d <= d1]
    out = {}
    mine = lambda n: idx_id(n) == iid or n in names

    def take(items, ok):
        for r in items or []:
            d, n = day_of(r), str(g(r, "idxNm") or "").strip()
            if not (d0 <= d <= d1) or d in out or not ok(n): continue
            o, h, l, c = ohlc(r)
            if c <= 0: continue
            out[d] = dict(id=iid, name=n, open=o, high=h, low=l, close=c, diff=diff_of(r), volume=num(g(r, "trqu")), value=num(g(r, "trPrc")))

    for nm in names:   # 같은 이름만 오는지(검색 조건이 먹는지)도 건수로 확인해요
        take(call_all("index", key, {"idxNm": nm, "beginBasDt": d0, "endBasDt": nextday(d1)}, max_total=span * 3), mine)
    if len(out) >= len(want) * 0.9: return out, None
    base = names[0].replace(" ", "")[:3]
    log(f"    {names[0]}: 정확한 이름으로는 {len(out)}일만 찾아서, 이름에 '{base}' 글자가 들어간 지수 가운데에서 골라요")
    items = call_all("index", key, {"likeIdxNm": base, "beginBasDt": d0, "endBasDt": nextday(d1)}, max_total=span * 300) or []
    take(items, mine)
    if len(out) >= len(want) * 0.9: return out, None
    last = max(out) if out else (ref[0] if ref else None)
    lastc = out[last]["close"] if out else (ref[1] if ref else 0)
    nxt = next((d for d in sorted(cal) if last and d > last), None)
    if not (last and lastc > 0 and nxt): return out, None
    first = {}
    for r in items:
        n, d = str(g(r, "idxNm") or "").strip(), day_of(r)
        if n and d > last and (n not in first or d < first[n][0]): first[n] = (d, r)
    hit = [n for n, (d, r) in first.items() if d == nxt and not mine(n) and g(r, "vs") is not None
           and abs((num(g(r, "clpr")) - num(g(r, "vs"))) / lastc - 1) < 0.0005]
    if len(hit) != 1:
        if hit: log(f"    {names[0]}: {last} 종가에서 이어지는 지수가 여럿이라({', '.join(hit[:4])}) 고르지 않았어요")
        return out, None
    log(f"    {names[0]}: 이름이 '{hit[0]}'(으)로 바뀐 것 같아요({last} 종가 {lastc:,.2f}에서 이어져요). 앞으로 이 이름도 같이 물어요")
    take(items, lambda n: n == hit[0])
    return out, hit[0]


def index_have(store):
    """저장된 지수 → {지수 id: {날짜들}}"""
    out = {}
    for p in glob.glob(os.path.join(store, "index", "*", "*.csv.gz")):
        d = os.path.basename(p)[:8]
        for k in load_day(p, INDEX_COLS): out.setdefault(k, set()).add(d)
    return out


def index_update(store, key, start, end, cal):
    """코스피·코스닥·코스피200을 어제까지 채워요. 지수마다 저장된 다음 날부터 묻고, 최근 30거래일 안에 빠진 날이 있으면 그날부터 다시 물어요.
    이름이 바뀐 걸 찾으면 store/fsc/index/aliases.json 에 적어 두고 다음부터 같이 물어요.
    문제가 생기면 경고만 하고 넘어가요(주식은 이미 받았으니 게임은 그대로 만들어져요)."""
    have_ = index_have(store); by_day, warn = {}, []
    ap = os.path.join(store, "index", "aliases.json")
    alias = json.load(open(ap, encoding="utf-8")) if os.path.exists(ap) else {}
    recent = [d for d in sorted(cal)[-30:] if d <= end]
    try:
        for iid, label, names in INDEXES:
            got = have_.get(iid, set())
            d0 = min([nextday(max(got))] + [d for d in recent if d not in got and d >= min(got)]) if got else start
            if d0 > end: continue
            ref = None
            if got:
                lr = load_day(os.path.join(store, "index", max(got)[:4], max(got) + ".csv.gz"), INDEX_COLS).get(iid) or {}
                ref = (max(got), num(lr.get("close")))
            try: rows, new_name = index_rows(key, iid, names + [n for n in alias.get(iid, []) if n not in names], d0, end, cal, ref)
            except Stop as e: warn.append(f"{label}: {str(e)[:220]}"); break   # 인증 거절이나 주소 문제는 다른 지수도 같아요
            if new_name: alias.setdefault(iid, []).append(new_name)
            new = {d: r for d, r in rows.items() if d not in got}
            for d, r in new.items(): by_day.setdefault(d, {})[iid] = r
            if new: log(f"  지수 {label}: +{len(new)}거래일 ({min(new)}~{max(new)})")
            elif not got: warn.append(f"{label} 지수 시세가 비어 있어요({d0}~{end})")
            last = max(list(got) + list(new)) if (got or new) else None
            if last and len(cal) > 10 and last < sorted(cal)[-10]:
                warn.append(f"{label} 지수 시세가 {last}에서 멈춰 있어요. 지수 이름이 바뀌었을 수 있어요(공공데이터포털 지수시세정보 활용가이드 확인, Claude에게 로그 보여 주기)")
    except Quota as e:
        warn.append(f"지수 호출 한도: {e}")
    finally:
        for d, recs in sorted(by_day.items()):
            p = os.path.join(store, "index", d[:4], d + ".csv.gz"); old = load_day(p, INDEX_COLS); old.update(recs); save_day(p, INDEX_COLS, old)
        if alias:
            os.makedirs(os.path.dirname(ap), exist_ok=True)
            with open(ap, "w", encoding="utf-8") as f: json.dump(alias, f, ensure_ascii=False, indent=1)
    for w in warn: log("  경고:", w)
    return not warn


# ---------- ETF (원자재 선물, 서킷브레이커 확인용) ----------
def etf_path(store, code): return os.path.join(store, "etf", code + ".csv.gz")


def etf_load(store, code):
    p = etf_path(store, code)
    if not os.path.exists(p): return {}
    with gzip.open(p, "rt", encoding="utf-8") as f: return {r["date"]: r for r in csv.DictReader(f)}


def etf_save(store, code, rows):
    p = etf_path(store, code); os.makedirs(os.path.dirname(p), exist_ok=True)
    buf = io.StringIO(); w = csv.DictWriter(buf, fieldnames=ETF_COLS, extrasaction="ignore", lineterminator="\n"); w.writeheader()
    fm = lambda v: (str(int(v)) if float(v).is_integer() else repr(round(v, 4))) if isinstance(v, float) else v
    for d in sorted(rows): w.writerow({c: fm(rows[d].get(c, "")) for c in ETF_COLS})
    with gzip.open(p, "wt", encoding="utf-8", compresslevel=9) as f: f.write(buf.getvalue())


def etf_rec(r):
    o, h, l, c = ohlc(r)
    return dict(date=day_of(r), code=code_of(g(r, "srtnCd")) or code_of(g(r, "isinCd")) or "", name=str(g(r, "itmsNm") or "").strip(),
                open=o, high=h, low=l, close=c, diff=diff_of(r), volume=num(g(r, "trqu")), value=num(g(r, "trPrc")), nav=num(g(r, "nav")), mcap=num(g(r, "mrktTotAmt")))


def etf_hist(key, code, d0, d1):
    """한 ETF의 d0~d1(포함) 일봉 → {날짜: 줄}. 코드 검색이 안 먹으면(전체가 오면) 다른 검색 이름으로 다시 물어요."""
    span = len(weekdays(d0, d1)) + 5
    for p in ({"srtnCd": code}, {"likeSrtnCd": code}):
        items = call_all("etf", key, dict(p, beginBasDt=d0, endBasDt=nextday(d1)), max_total=span * 3)   # endBasDt는 '보다 작은'
        if items is None: continue
        out = {}
        for r in items:
            x = etf_rec(r)
            if x["code"] == code and d0 <= x["date"] <= d1 and x["close"] > 0: out[x["date"]] = x
        return out
    raise Stop(f"ETF {code} 시세를 종목코드로 찾지 못했어요(검색 조건이 먹지 않아요)")


def etf_listing(key, days):
    """최근 거래일 하루의 ETF 전체 목록 → [(코드, 이름, 거래대금)]"""
    for d in days:
        items = call_all("etf", key, {"basDt": d}, rows=3000)
        out = [(x["code"], x["name"], x["value"]) for x in map(etf_rec, items) if x["code"] and x["name"] and x["date"] in ("", d)]
        if out: return d, out
    return None, []


def etf_update(store, key, start, end, cal):
    """원자재 선물 ETF를 고르고(처음 한 번), 고른 ETF와 서킷브레이커 확인용 ETF를 어제까지 채워요.
    한 종목에서 문제가 생기면 경고만 하고 다음 종목으로 넘어가요(주식은 이미 받았으니 게임은 그대로 만들어져요)."""
    pp = os.path.join(store, "etf", "picked.json")
    picked = json.load(open(pp, encoding="utf-8")) if os.path.exists(pp) else {}
    recent = sorted(cal, reverse=True)[:5]
    cut = sorted(cal)[-10] if len(cal) >= 10 else start
    warn = []

    def fill(code, label):   # 저장된 다음 날부터 어제까지
        rows = etf_load(store, code)
        d0 = nextday(max(rows)) if rows else start
        try: new = etf_hist(key, code, d0, end) if d0 <= end else {}
        except Quota: raise
        except Exception as e: warn.append(f"{label} {code}: {str(e)[:120]}"); return rows
        if new: rows.update(new); etf_save(store, code, rows)
        if not rows: log(f"  {label} ETF {code}: 시세 없음")
        elif new: log(f"  {label} ETF {code}: +{len(new)}거래일 (~{max(rows)})")
        return rows

    try:
        for m, code, _ in PROXY: fill(code, m + " 서킷브레이커 확인용")
        need = []
        for c in CMDTY:
            v = picked.get(c[0])
            rows = fill(v["code"], c[1] + " 선물") if v else {}
            if not rows or max(rows) < cut:   # 처음이거나, 열흘 넘게 새 시세가 없으면(상장폐지 등) 다시 골라 봐요
                if v: log(f"  {c[1]} 선물 {v['name']}({v['code']})에 최근 시세가 없어 다시 골라 봐요")
                need.append(c)
        listing = []
        if need:
            try: ld, listing = etf_listing(key, recent)
            except Quota: raise
            except Exception as e: ld = None; warn.append(f"ETF 목록: {str(e)[:120]}")
            log(f"  ETF 목록 {len(listing)}개 ({ld or '-'}) 에서 원자재 선물 고르기: {', '.join(c[1] for c in need)}")
        for gid, label, pat, prefer in need:
            cands = [x for x in listing if re.search(pat, x[1].replace(" ", "")) and not EXCLUDE.search(x[1])]
            cands.sort(key=lambda x: (x[0] not in prefer, prefer.index(x[0]) if x[0] in prefer else 0, -x[2]))
            best = None
            for code, name, _ in cands[:3]:   # 앞쪽 후보 셋 가운데 일봉이 가장 많은(오래된) 것
                try: rows = etf_hist(key, code, start, end)
                except Quota: raise
                except Exception as e: warn.append(f"{label} 후보 {code}: {str(e)[:120]}"); continue
                if rows and (best is None or len(rows) > len(best[2])): best = (code, name, rows)
            if not best:   # 못 찾으면 전에 고른 것을 그대로 둬요(있던 시세는 계속 써요)
                log(f"  {label} 선물 ETF를 새로 고르지 못했어요(후보 {len(cands)}개)" + (f". 전에 고른 {picked[gid]['name']}를 그대로 써요" if gid in picked else "")); continue
            code, name, rows = best
            etf_save(store, code, rows)
            picked[gid] = {"code": code, "name": name, "label": label, "picked": ymd(dt.datetime.now(KST)), "from": min(rows)}
            log(f"  {label} 선물: {name}({code}) {len(rows)}거래일 ({min(rows)}~{max(rows)})")
    except Quota as e:
        warn.append(f"ETF 호출 한도: {e}")
    finally:
        os.makedirs(os.path.dirname(pp), exist_ok=True)
        with open(pp, "w", encoding="utf-8") as f: json.dump(picked, f, ensure_ascii=False, indent=1)
    for w in warn: log("  경고:", w)
    return picked


def write_readme(store):
    p = os.path.join(store, "README.txt")
    with open(p, "w", encoding="utf-8") as f:
        f.write("이 폴더의 시세는 금융위원회가 공공데이터포털에 개방한 '금융위원회_주식시세정보', '금융위원회_지수시세정보',\n"
                "'금융위원회_증권상품시세정보'를 tools/fsc_fetch.py로 받아 저장한 거예요. 원자료는 한국거래소예요.\n"
                "이용허락범위: [제3자 권리 포함 : 저작권 표시, 동일조건 변경허락, 공공저작물 : 출처표시 (제 1유형)] (2026-12-17 확인)\n"
                "출처: 공공데이터포털 https://www.data.go.kr/data/15094808/openapi.do , https://www.data.go.kr/data/15094807/openapi.do ,\n"
                "      https://www.data.go.kr/data/15094806/openapi.do\n"
                "이용허락범위를 확인한 기록은 license.json 에 있어요.\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store/fsc"); ap.add_argument("--start", default=START)
    ap.add_argument("--end", help="이 날까지만 (기본: 어제)"); ap.add_argument("--budget-min", type=float, default=70)
    ap.add_argument("--license-only", action="store_true"); ap.add_argument("--quick", action="store_true")
    a = ap.parse_args(); t0 = time.time()
    try:
        log("이용허락범위 확인")
        lic = license_gate(a.store, quick=a.quick, save=not a.license_only)
        if a.license_only: log("확인 끝: 주식 시세는 받아서 써도 되는 상태예요"); return 0
        key = os.environ.get("DATA_GO_KR_KEY", "").strip()
        if not key: raise Stop("DATA_GO_KR_KEY가 비어 있어요. 공공데이터포털 인증키를 깃허브 Secrets에 넣어 주세요(README 2-1).")
        key = pick_key(key)
        if "%" in key: key = urllib.parse.unquote(key)   # Encoding 키를 넣었을 때
        write_readme(a.store)
        today = dt.datetime.now(KST).date()
        end = a.end or ymd(today - dt.timedelta(days=1))
        if end < a.start: log("받을 날짜가 없어요"); return 0

        # 1) 주식: 평일마다 하루에 한 번씩 (휴장일은 holidays.txt에 적어 두고 다시 묻지 않아요)
        hp = os.path.join(a.store, "holidays.txt"); hol = read_set(hp)
        sh = have(a.store, "stock"); todo = [d for d in weekdays(a.start, end) if d not in sh and d not in hol]
        log(f"주식 시세: 물어볼 평일 {len(todo)}일" + (f" ({todo[0]}~{todo[-1]})" if todo else ""))
        got, empty, failed, partial = 0, [], [], None
        workers = max(1, min(8, int(os.environ.get("FSC_WORKERS") or 4)))
        # 첫날은 혼자 물어서 쓸 주소(V3, V2 …)를 정하고, 그다음부터 여러 날을 동시에 물어요. 결과는 날짜 순서대로 저장해요.
        queue, it, halt, streak = collections.deque(), iter(todo), None, 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
            width = 1
            while True:
                while halt is None and partial is None and len(queue) < width:
                    d = next(it, None)
                    if d is None: break
                    if time.time() - t0 > a.budget_min * 60: partial = d; break
                    queue.append((d, ex.submit(stock_day, key, d)))
                if not queue: break
                d, fut = queue.popleft(); width = workers
                try: recs = fut.result()
                except (Quota, Stop) as e:
                    halt = halt or e; continue   # 새로 묻지는 않고, 이미 물어본 날은 마저 받아서 저장해요
                except Exception as e:           # 연결이 계속 끊긴 날: 저장하지 않고 다음 실행에서 다시 물어요
                    failed.append(d); streak += 1
                    log(f"  {d}: 받지 못했어요({str(e)[:100]}). 다음 실행에서 다시 물어봐요")
                    if streak >= 8 and halt is None: halt = Quota(f"{streak}일 연달아 받지 못했어요(포털 연결 문제로 보여요)")
                    continue
                streak = 0
                if not recs: empty.append(d); continue
                save_day(os.path.join(a.store, "stock", d[:4], d + ".csv.gz"), STOCK_COLS, recs); got += 1
                if got % 100 == 0: log(f"  {d}까지 {got}일 받음 ({time.time()-t0:.0f}초, {workers}갈래)")
        if halt is not None:
            if got: log(f"  멈추기 전까지 주식 {got}일 저장했어요")
            raise halt
        sd = sorted(have(a.store, "stock"))
        if not sd: raise Stop("주식 시세를 하나도 받지 못했어요. 인증키와 활용신청, 공공데이터포털 상태를 확인해 주세요.")
        # 비어 있던 평일: 닷새가 지났고 그 뒤 거래일에 시세가 있으면 휴장일로 적어요(포털이 멈췄던 날을 휴장일로 착각하지 않게)
        newhol = [d for d in empty if (today - pday(d)).days > 5 and sd[-1] > d]
        miss = [d for d in empty if d not in newhol]
        if len(newhol) > 20 and len(newhol) > got: raise Stop("시세가 비어 있는 평일이 너무 많아요. 주소나 요청 방식이 바뀐 것 같아요. 공공데이터포털 상태를 확인해 주세요.")
        if newhol:
            with open(hp, "w", encoding="utf-8") as f: f.write("\n".join(sorted(hol | set(newhol))) + "\n")
            log(f"  휴장일 {len(newhol)}일 기록: {', '.join(newhol[:6])}{' ...' if len(newhol) > 6 else ''}")
        if miss: log(f"  아직 시세가 안 올라온 평일 {len(miss)}일: {', '.join(miss[:8])}{' ...' if len(miss) > 8 else ''} (다음 실행에서 다시 물어봐요)")
        if partial:
            log(f"PARTIAL: 시간이 다 돼서 여기까지 저장했어요({got}일). 다음 실행에서 {partial}부터 이어 받아요."); return 3
        if failed:
            log(f"PARTIAL: {len(failed)}일({', '.join(failed[:6])}{' ...' if len(failed) > 6 else ''})을 받지 못해서 이번엔 배포하지 않아요. 받은 데까지 저장했고 다음 실행에서 다시 물어봐요."); return 3

        # 2) 지수 (이용허락이 있을 때만, 실패해도 주식은 그대로)
        if INDEX_READY and lic["datasets"]["index"]["allowed"]:
            log("지수 (코스피, 코스닥, 코스피200)")
            try: index_update(a.store, key, a.start, end, sd)
            except Exception as e: log(f"  경고: 지수 시세를 다 받지 못했어요({str(e)[:160]}). 받은 데까지만 써요.")

        # 3) 원자재 선물 ETF + 서킷브레이커 확인용 ETF (이용허락이 있을 때만, 실패해도 주식은 그대로)
        if lic["datasets"]["etf"]["allowed"]:
            log("원자재 선물 ETF")
            try: etf_update(a.store, key, a.start, end, sd)
            except Exception as e: log(f"  경고: ETF 시세를 다 받지 못했어요({str(e)[:160]}). 받은 데까지만 써요.")   # 주식은 그대로 진행
        log(f"완료: 이번에 주식 {got}일 받음, 저장소 주식 {len(sd)}거래일 ({sd[0]}~{sd[-1]}), 이용허락 {lic['checked']} 확인, {time.time()-t0:.0f}초")
        return 0
    except (Quota, Flaky) as e:
        log(f"PARTIAL: {e}. 받은 데까지 저장했어요. 내일 다시 돌면 이어 받아요."); return 3
    except Stop as e:
        log("STOP:", e); return 2


if __name__ == "__main__": sys.exit(main())

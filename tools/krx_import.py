#!/usr/bin/env python3
"""한국거래소(KRX)에서 정식으로 구입한 시세 파일을 게임용 저장소로 옮겨요 (파이썬 표준 라이브러리만 사용).

  python3 tools/krx_import.py                       data_in/krx 안의 새 파일을 store/krx 로 가져오기
  python3 tools/krx_import.py --in 폴더 --store 폴더

받는 파일
  KRX Data Marketplace에서 받은 CSV(쉼표·탭 구분, UTF-8 또는 EUC-KR), JSON(KRX OPEN API 응답 형식), XLSX(openpyxl이 있을 때).
  한 파일에 여러 날짜가 섞여 있어도 되고, 날짜가 파일 이름에만 있어도 돼요(예: 전종목시세_20261214.csv).
  종목별 파일이면 종목코드가 파일 이름에 있어도 돼요(예: 005930_일별시세.csv).
  알아보는 열 이름 (한국어, 영어, OPEN API 이름 모두)
    날짜 일자/거래일자/BAS_DD, 종목코드 종목코드/단축코드/ISU_SRT_CD/ISU_CD, 종목명, 시장구분,
    시가 고가 저가 종가 대비 거래량 거래대금 시가총액 상장주식수, 지수는 지수명/IDX_NM

저장 방식
  store/krx/stock/연도/YYYYMMDD.csv.gz   그날의 전 종목 한 줄씩 (날마다 파일 하나라 저장소가 조금씩만 커져요)
  store/krx/index/연도/YYYYMMDD.csv.gz   그날의 코스피, 코스닥, 코스피200
  store/krx/imported.txt                 이미 가져온 원본 파일 목록 (같은 파일을 두 번 가져오지 않게)

주의: 이 저장소에는 구입한 원천 데이터가 들어가요. 반드시 비공개 저장소에서만 쓰세요.
"""
import argparse, csv, glob, gzip, hashlib, io, json, os, re, sys

STOCK_COLS = ["code", "name", "mkt", "open", "high", "low", "close", "diff", "volume", "value", "mcap", "shares", "sector"]
INDEX_COLS = ["id", "name", "open", "high", "low", "close", "diff", "volume", "value"]
ALIAS = {
    "date": ["일자", "거래일자", "기준일자", "날짜", "매매일자", "bas_dd", "trd_dd", "date", "trade date"],
    "code": ["종목코드", "단축코드", "isu_srt_cd", "isu_cd", "code", "symbol", "ticker", "issue code"],
    "name": ["종목명", "한글 종목약명", "한글종목약명", "종목약명", "isu_nm", "isu_abbrv", "name", "issue name"],
    "mkt": ["시장구분", "시장", "mkt_nm", "market"],
    "open": ["시가", "tdd_opnprc", "opnprc_idx", "open"],
    "high": ["고가", "tdd_hgprc", "hgprc_idx", "high"],
    "low": ["저가", "tdd_lwprc", "lwprc_idx", "low"],
    "close": ["종가", "tdd_clsprc", "clsprc_idx", "close", "closing price"],
    "diff": ["대비", "전일대비", "cmpprevdd_prc", "cmpprevdd_idx", "change", "changes"],
    "volume": ["거래량", "acc_trdvol", "volume", "trading volume"],
    "value": ["거래대금", "acc_trdval", "trading value", "value"],
    "mcap": ["시가총액", "상장시가총액", "mktcap", "market cap", "market capitalization"],
    "shares": ["상장주식수", "list_shrs", "listed shares"],
    "sector": ["업종명", "업종", "idx_ind_nm", "industry", "sector"],
    "iname": ["지수명", "idx_nm", "index name"],
}
INDEX_MAP = {"코스피": "KOSPI", "kospi": "KOSPI", "코스닥": "KOSDAQ", "kosdaq": "KOSDAQ",
             "코스피200": "KPI200", "코스피 200": "KPI200", "kospi200": "KPI200", "kospi 200": "KPI200"}

def log(*a): print(*a, flush=True)
def norm(h): return re.sub(r"\s+", " ", str(h or "")).strip().lower()
def colmap(header):
    hs = [norm(h) for h in header]; m = {}
    for key, names in ALIAS.items():
        for i, h in enumerate(hs):
            if h in names and key not in m: m[key] = i
    return m
def num(x):
    s = str(x if x is not None else "").replace(",", "").strip()
    if s in ("", "-", "--", "nan", "None"): return 0.0
    try: return float(s)
    except ValueError: return 0.0
def day_of(x):
    s = re.sub(r"[^0-9]", "", str(x or ""))
    return s[:8] if len(s) >= 8 and s[:2] in ("19", "20") else None
def code_of(x):
    s = str(x or "").strip().upper()
    if re.fullmatch(r"KR[0-9A-Z]{10}", s): s = s[3:9]          # ISIN (KR7005930003) → 005930
    if s.startswith("A") and len(s) == 7: s = s[1:]             # A005930 → 005930
    return s if re.fullmatch(r"[0-9A-Z]{6}", s) else None
def mkt_of(x):
    s = norm(x)
    if s in ("kospi", "유가증권", "유가증권시장", "코스피", "stk"): return "코스피"
    if s in ("kosdaq", "코스닥", "코스닥시장", "ksq", "kosdaq global", "코스닥 글로벌"): return "코스닥"
    if s in ("konex", "코넥스", "knx"): return "코넥스"
    return str(x or "").strip()

def rows_from_file(path):
    ext = os.path.splitext(path)[1].lower(); raw = open(path, "rb").read()
    if ext == ".gz": raw = gzip.decompress(raw); ext = os.path.splitext(path[:-3])[1].lower()
    if ext == ".json":
        d = json.loads(raw.decode("utf-8-sig"))
        recs = d.get("OutBlock_1") or d.get("output") or d.get("data") or (d if isinstance(d, list) else [])
        if not recs: return []
        head = list(recs[0].keys())
        return [head] + [[r.get(k) for k in head] for r in recs]
    if ext == ".xlsx":
        try: import openpyxl
        except ImportError: sys.exit("XLSX를 읽으려면 'pip install openpyxl'을 먼저 해 주세요. 또는 CSV로 저장해서 넣어 주세요.")
        wb = openpyxl.load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        return [list(r) for ws in wb.worksheets[:1] for r in ws.iter_rows(values_only=True)]
    for enc in ("utf-8-sig", "cp949"):
        try: txt = raw.decode(enc); break
        except UnicodeDecodeError: continue
    else: txt = raw.decode("utf-8", errors="replace")
    dialect = "excel-tab" if txt.split("\n", 1)[0].count("\t") > txt.split("\n", 1)[0].count(",") else "excel"
    return [r for r in csv.reader(io.StringIO(txt), dialect=dialect) if any(str(c).strip() for c in r)]

def parse(path):
    """파일 하나 → (주식 줄 목록, 지수 줄 목록). 줄은 dict"""
    rows = rows_from_file(path)
    if not rows: return [], []
    hi = next((i for i, r in enumerate(rows[:10]) if len(colmap(r)) >= 3), None)  # 머리줄이 위에 몇 줄 밀려 있어도 찾기
    if hi is None: raise ValueError("열 이름을 알아볼 수 없어요")
    m = colmap(rows[hi]); base = os.path.basename(path)
    fday = day_of(re.search(r"(20\d{2}[-_.]?\d{2}[-_.]?\d{2})", base).group(1)) if re.search(r"(20\d{2}[-_.]?\d{2}[-_.]?\d{2})", base) else None
    fcode = re.search(r"(?<![0-9A-Za-z])([0-9][0-9A-Z]{5})(?![0-9A-Za-z])", base)   # 날짜 8자리 안쪽은 걸리지 않아요
    fcode = fcode.group(1) if fcode else None
    if "close" not in m: raise ValueError("종가 열이 없어요")
    stocks, idxs = [], []
    g = lambda r, k: r[m[k]] if k in m and m[k] < len(r) else None
    for r in rows[hi + 1:]:
        d = day_of(g(r, "date")) or fday
        if not d: continue
        rec = {k: num(g(r, k)) for k in ("open", "high", "low", "close", "volume", "value", "mcap", "shares")}
        rec["diff"] = num(g(r, "diff")) if "diff" in m else ""   # 대비가 없으면 비워 둬요 (수정주가 계산에서 그날은 건너뜀)
        if "iname" in m and "code" not in m:
            nm = str(g(r, "iname") or "").strip(); iid = INDEX_MAP.get(norm(nm)) or INDEX_MAP.get(nm.replace(" ", "").lower())
            if iid: idxs.append(dict(rec, date=d, id=iid, name=nm))
            continue
        code = code_of(g(r, "code")) if "code" in m else fcode
        if not code or rec["close"] <= 0: continue
        stocks.append(dict(rec, date=d, code=code, name=str(g(r, "name") or "").strip(), mkt=mkt_of(g(r, "mkt")), sector=str(g(r, "sector") or "").strip()))
    return stocks, idxs

def load_day(path, cols):
    if not os.path.exists(path): return {}
    with gzip.open(path, "rt", encoding="utf-8") as f:
        rd = csv.DictReader(f); return {(r.get("code") or r.get("id")): r for r in rd}
def save_day(path, cols, recs):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    buf = io.StringIO(); w = csv.DictWriter(buf, fieldnames=cols, extrasaction="ignore", lineterminator="\n"); w.writeheader()
    key = "code" if "code" in cols else "id"
    for k in sorted(recs): w.writerow({c: fmt(recs[k].get(c, "")) for c in cols})
    with gzip.open(path, "wt", encoding="utf-8", compresslevel=9) as f: f.write(buf.getvalue())
def fmt(v):
    if isinstance(v, float): return str(int(v)) if v.is_integer() else repr(round(v, 4))
    return v

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", default="data_in/krx"); ap.add_argument("--store", default="store/krx")
    ap.add_argument("--again", action="store_true", help="이미 가져온 파일도 다시 가져오기")
    a = ap.parse_args()
    files = [p for p in sorted(glob.glob(os.path.join(a.inp, "**", "*"), recursive=True))
             if os.path.isfile(p) and re.search(r"\.(csv|txt|tsv|json|xlsx)(\.gz)?$", p, re.I)]
    done_path = os.path.join(a.store, "imported.txt")
    done = set(open(done_path, encoding="utf-8").read().split()) if os.path.exists(done_path) else set()
    by_day_s, by_day_i, news = {}, {}, []
    for p in files:
        h = hashlib.sha256(open(p, "rb").read()).hexdigest()
        if h in done and not a.again: continue
        try: st, ix = parse(p)
        except Exception as e: log(f"  건너뜀 {os.path.basename(p)}: {e}"); continue
        for r in st: by_day_s.setdefault(r["date"], {})[r["code"]] = r
        for r in ix: by_day_i.setdefault(r["date"], {})[r["id"]] = r
        log(f"  {os.path.basename(p)}: 주식 {len(st):,}줄, 지수 {len(ix):,}줄")
        news.append(h)
    for d, recs in sorted(by_day_s.items()):
        path = os.path.join(a.store, "stock", d[:4], d + ".csv.gz"); old = load_day(path, STOCK_COLS); old.update(recs); save_day(path, STOCK_COLS, old)
    for d, recs in sorted(by_day_i.items()):
        path = os.path.join(a.store, "index", d[:4], d + ".csv.gz"); old = load_day(path, INDEX_COLS); old.update(recs); save_day(path, INDEX_COLS, old)
    if news:
        os.makedirs(a.store, exist_ok=True)
        with open(done_path, "a", encoding="utf-8") as f: f.write("".join(h + "\n" for h in news))
    days = sorted(glob.glob(os.path.join(a.store, "stock", "*", "*.csv.gz")))
    log(f"가져오기 완료: 새 파일 {len(news)}개, 주식 날짜 {len(by_day_s)}일, 지수 날짜 {len(by_day_i)}일 갱신. "
        f"저장소 전체 {len(days)}거래일" + (f" ({os.path.basename(days[0])[:8]}~{os.path.basename(days[-1])[:8]})" if days else ""))
    return 0

if __name__ == "__main__": sys.exit(main())

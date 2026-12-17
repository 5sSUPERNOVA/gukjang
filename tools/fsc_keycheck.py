#!/usr/bin/env python3
"""공공데이터포털 인증키 점검 (깃허브 Actions > '인증키 점검' > Run workflow)

인증키 값은 어디에도 출력하지 않아요. 키의 길이와 글자 종류만 보고,
주식시세정보 · 지수시세정보 · 증권상품시세정보(ETF) API에 한 줄씩만 물어봐서
어느 API가 왜 막히는지 알려 줘요. 시세는 저장하지 않아요.

  DATA_GO_KR_KEY=... python3 tools/fsc_keycheck.py
"""
import datetime as dt, os, re, sys, urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fsc_fetch as F  # noqa: E402  (주소 목록, 요청 함수를 그대로 써요)

NAMES = {"stock": "주식시세정보", "index": "지수시세정보", "etf": "증권상품시세정보(ETF)"}


def shape(raw):
    """키 모양만 설명해요. 값이나 일부 글자는 내보내지 않아요."""
    k = raw.strip(); out = [f"길이 {len(k)}자"]
    if raw != k: out.append("앞뒤 빈칸 있음(자동으로 지워요)")
    if re.search(r"\s", k): out.append("가운데 빈칸이나 줄바꿈 있음 → 복사가 잘못됐을 수 있어요")
    if k.lower().startswith("http") or "data.go.kr" in k: out.append("주소가 들어 있음 → 키 대신 주소를 복사한 것 같아요")
    if "%" in k: out.append("'%' 들어 있음 → Encoding 값(풀어서 써요)")
    elif re.fullmatch(r"[0-9a-fA-F]+", k): out.append("숫자와 a~f로만 된 키")
    elif re.fullmatch(r"[A-Za-z0-9+/=]+", k): out.append("영문·숫자·+/= 로 된 키 → Decoding 값")
    else: out.append("영문·숫자 말고 다른 글자가 섞여 있음 → 복사가 잘못됐을 수 있어요")
    return out


def cls(p):
    if "%" in p: return "Encoding 꼴(%)"
    if re.fullmatch(r"[0-9a-fA-F]+", p): return "숫자와 a~f"
    if re.fullmatch(r"[A-Za-z0-9+/=]+", p): return "영문·숫자·+/="
    return "다른 글자 섞임"


def pieces(k, basdt):
    """키 안에 빈칸·줄바꿈이 있으면, 조각마다 길이와 글자 종류만 보여 주고 조각 하나씩을 키로 넣어 봐요(값은 안 보여요)."""
    parts = k.split()
    if len(parts) < 2: return None
    print(f"빈칸·줄바꿈으로 나뉜 조각 {len(parts)}개: " + ", ".join(f"{i}번 {len(p)}자({cls(p)})" for i, p in enumerate(parts, 1)))
    tries = [(f"{i}번 조각만 키로 넣으면", f"{i}번 조각({len(p)}자)", p) for i, p in enumerate(parts, 1) if len(p) >= 20]
    tries.append(("빈칸을 모두 지운 키로 넣으면", "빈칸을 모두 지운 값", "".join(parts)))
    good = None
    for label, short, p in tries:
        q = urllib.parse.quote(urllib.parse.unquote(p) if "%" in p else p, safe="")
        for svc, op in F.OPS["stock"]:
            v, why = ask(svc, op, q, basdt)
            if v != "주소 없음": break
        print(f"  {label} → 주식시세정보 {v}: {why}")
        if v == "정상" and good is None: good = short
    return good


def last_weekday():
    d = dt.datetime.now(F.KST).date() - dt.timedelta(days=1)
    while d.weekday() >= 5: d -= dt.timedelta(days=1)
    return d.strftime("%Y%m%d")


def ask(svc, op, key_q, basdt):
    """한 번 물어보고 (판정, 설명)을 돌려줘요. key_q는 주소에 그대로 붙일, 이미 인코딩된 키예요."""
    q = urllib.parse.urlencode({"numOfRows": 1, "pageNo": 1, "resultType": "json", "basDt": basdt})
    try: code, txt = F.http(f"{F.BASE}/{svc}/{op}?serviceKey={key_q}&{q}", timeout=40, tries=2)
    except Exception as e: return "연결 실패", str(e)[:80]
    txt = (txt or "").strip()
    reason = re.search(r"<returnReasonCode>\s*(\d+)\s*</returnReasonCode>", txt)
    reason = reason.group(1) if reason else ""
    name = re.search(r"(SERVICE_[A-Z_]+|LIMITED_NUMBER_OF_SERVICE_REQUESTS[A-Z_]*|Unauthorized|Forbidden)", txt)
    name = name.group(1) if name else ""
    if "NOT_REGISTERED" in name or reason == "30": return "키 미등록", f"HTTP {code} {name or '코드 30'}"
    if "ACCESS_DENIED" in name or reason == "20": return "활용신청 없음", f"HTTP {code} {name or '코드 20'}"
    if "LIMITED" in name or reason == "22": return "호출 한도", f"HTTP {code} {name or '코드 22'}"
    if code in (401, 403) or reason in ("31", "32", "33"): return "인증 거절", f"HTTP {code} {name or ('코드 ' + reason if reason else '')}".strip()
    if code in (400, 404) or reason == "12": return "주소 없음", f"HTTP {code}"
    try:
        import json
        d = json.loads(txt); resp = d.get("response", d); hd = resp.get("header") or {}
        rc = str(hd.get("resultCode", "")).strip(); msg = str(hd.get("resultMsg", ""))[:60]
        n = (resp.get("body") or {}).get("totalCount", "?")
        if rc in ("00", "0", "000", "0000"): return "정상", f"HTTP {code} {rc} {msg}, 그날 전체 {n}건"
        if rc == "03": return "정상", f"HTTP {code} 자료 없음(03) — 키는 통했어요"
        return "기타", f"HTTP {code} {rc} {msg}"
    except Exception:
        return "기타", f"HTTP {code} 응답을 읽지 못함 {txt[:60]!r}"


def main():
    raw = os.environ.get("DATA_GO_KR_KEY", "")
    if not raw.strip():
        print("DATA_GO_KR_KEY가 비어 있어요. 저장소 Settings > Secrets and variables > Actions 에 넣어 주세요."); return 2
    print("키 모양:", ", ".join(shape(raw)))
    k = raw.strip()
    forms = [("풀어서 한 번 인코딩(기본)", urllib.parse.quote(urllib.parse.unquote(k) if "%" in k else k, safe=""))]
    if "%" in k: forms.append(("넣은 그대로(Encoding 값)", k))
    basdt = last_weekday(); print("물어본 날짜:", basdt, "(시세가 없는 날이어도 키 판정은 돼요)")
    good_piece = pieces(k, basdt)
    seen = {}
    for kind in ("stock", "index", "etf"):
        for label, key_q in forms:
            for svc, op in F.OPS[kind]:
                verdict, why = ask(svc, op, key_q, basdt)
                print(f"  {NAMES[kind]:<14} {svc}/{op} [{label}] → {verdict}: {why}")
                if verdict != "주소 없음": seen.setdefault(kind, []).append(verdict)
    print()
    ok = {k for k, v in seen.items() if "정상" in v}
    for kind in ("stock", "index", "etf"):
        v = seen.get(kind, [])
        if "정상" in v: msg = "통해요"
        elif "활용신청 없음" in v: msg = "이 API 활용신청이 안 돼 있어요. 공공데이터포털에서 활용신청해 주세요"
        elif "키 미등록" in v: msg = "키가 이 API에 아직 등록되지 않았어요"
        elif "호출 한도" in v: msg = "오늘 호출 한도를 다 썼어요. 내일 다시"
        elif not v: msg = "모든 주소가 '없음'으로 나와요. 주소가 바뀌었을 수 있어요(Claude에게 알려 주세요)"
        else: msg = "다른 이유로 막혔어요: " + ", ".join(sorted(set(v)))
        print(f"판정 {NAMES[kind]}: {msg}")
    if good_piece:
        print(f"결론: 키 자체는 정상이고 등록도 돼 있어요. Secrets의 DATA_GO_KR_KEY에 키 말고 다른 글자가 빈칸·줄바꿈으로 같이 들어가 있어요. "
              f"{good_piece}만 남겨 주세요. (시세 갱신 작업은 키 모양인 부분만 골라 쓰니 지금도 돌아가요)"); return 1
    if ok == {"stock", "index", "etf"}:
        print("결론: 키가 정상이에요. '시세 갱신과 배포'를 다시 돌리면 돼요."); return 0
    if not ok and all("키 미등록" in v for v in seen.values()):
        print("결론: 세 API 모두에서 키가 '미등록'이에요. 활용신청 승인 뒤 1~2시간이 안 됐거나, 다른 키(다른 계정의 키, 복사 실수)를 넣은 경우예요. "
              "공공데이터포털 마이페이지 > 데이터활용 > Open API > 활용신청 현황에서 세 API의 승인 일시와 일반 인증키를 확인해 주세요.")
    elif ok:
        print("결론: 키 자체는 맞아요(일부 API는 통해요). 막힌 API만 활용신청 상태를 확인해 주세요.")
    return 1


if __name__ == "__main__": sys.exit(main())

/* 국장생존기 순위표 서버 (Cloudflare Workers + Durable Objects)
   - POST /v1/daily   오늘의 차트 결과 올리기. 게임이 보낸 수익률은 믿지 않고, 매매 기록(acts)을 차트 데이터로 다시 계산해요.
                      정산 규칙은 게임과 같은 src/settle.js를 그대로 써요.
   - GET  /v1/daily?day=20261218&scen=…&dev=…   상위 10명, 롱·숏·관망 분포, 레버리지 분포, 수익률 분포, 내 순위
   - GET  /v1/season?m=202612&dev=…   월 시즌 순위(이달·지난달). 날마다 끝내기 10점 + 그날 앞선 비율로 0~40점(settle.js stSeaPts), 달마다 새로 세요.
                      12/20부터 순위표가 둘(수익률, 1배 기준)이라 시즌 점수·등급(settle.js stTier)도 둘이에요
   - POST /v1/nick    직접 정한 닉네임 맡기(12/19). 규칙(2~8자, 한글·영문·숫자, 쓸 수 없는 말)은 게임과 같은 settle.js stNnBad로 다시 검사하고,
                      같은 이름(대소문자 무시)은 한 기기만 써요. 바꾸면 그 기기가 올린 결과와 시즌 점수의 이름도 같이 바뀌어요. nn이 비어 있으면 자동 닉네임으로 돌아가요
   - POST /v1/nick-block   운영자만(STATS_KEY): 이름을 막아요. 그 이름을 쓰던 기기는 자동 닉네임으로 돌아가요(undo: true면 막기를 풀어요)
   - POST /v1/ops     익명 운영 통계(하루 횟수). 기기 번호 없이 날짜별 항목 합계에만 더해요
   - GET  /v1/stats   운영 통계 보기. 비밀 값 STATS_KEY가 있을 때만 열려요(Authorization: Bearer …). 최근 정한 닉네임 목록도 같이 줘요(기기 번호는 빼고)
   - 계정 연동(12/20, 서버 4판): GET /v1/auth/cfg(켜진 로그인), GET /v1/auth/start → 각 서비스 로그인 → GET /v1/auth/cb/{서비스} → 게임 주소#gjauth=한 번 쓰는 코드,
                      POST /v1/auth/claim(코드 + 게임이 만든 확인값 → 토큰), /v1/auth/bonus(연결 보상 한 번), /v1/auth/delete(계정 지우기),
                      POST /v1/save · /v1/load(기록 서버 저장). 로그인이 하나라도 켜지면 오늘의 차트 순위표에는 계정으로 낸 결과만 올라가요(계정마다 하루 하나).
                      손님은 순위표가 닫힌 날의 차트를 해 보고 '했으면 몇 등'만 받아요(저장 안 함). 자세한 건 auth.js 맨 위
   - 아이폰 앱 로그인(12/22, 서버 15판): 카카오·구글은 GET /v1/auth/start?ret=app으로 열면 끝난 뒤 gukjang://auth#gjauth=…로 돌아가요(iOS 로그인 창이 받아 앱에 넘겨요).
                      Apple은 POST /v1/auth/app/start {p: 'apple', cs} → {state, nonce} → 앱이 iOS의 Apple 로그인 창에서 받은 코드를 POST /v1/auth/app/apple {code, state}로
                      보내면 같은 모양의 주소(url)를 줘요. 앱에서 하는 초기화·지우기도 같은 두 길로 가요. 앱에 보여 줄 로그인 목록은 cfg의 app
   - POST /v1/reset 계정 초기화(12/20, 서버 6판) {dev, tok?}: 그 기기 번호의 결과·시즌 점수·닉네임과, 토큰이 맞으면 그 계정(맡긴 기록, 결과, 시즌 점수,
                      닉네임, 친구)을 모두 지워요. 계정은 초기화한 날만 wipe에 2일 남겨서, 같은 계정으로 다시 연동해도 그날(과 전날) 오늘의 차트를 다시 못 올려요.
   - POST /v1/auth/unlink 서비스 쪽 연결까지 끊는 초기화·계정 지우기 {tok, dev, x: reset|del, ret}: 그 계정의 서비스 로그인 주소를 줘요 → 로그인 →
                      /v1/auth/cb/{서비스}에서 같은 계정인지 확인하고, 방금 받은 토큰으로 카카오 연결 끊기·구글/애플 토큰 취소를 한 뒤 지우고
                      게임 주소#gjreset=ok(또는 #gjdel=ok)로 돌려보내요. 끊기가 안 되면 아무것도 지우지 않고 #gjreset_err=…
   - POST /v1/auth/fresh 계정 기록만 처음부터(12/21, 서버 12판) {tok, dev, nk}: 초기화한 기기가 서버 기록이 남은 계정을 다시 연동하고 '새로 시작'을 고르면. 연동은 두고
                      맡긴 기록·결과·시즌 점수·닉네임·친구를 지운 뒤 이 기기 것을 처음 연결처럼 옮겨요. 새 토큰을 주고 다른 기기의 토큰은 막아요(rst·wipe).
   - POST /v1/auth/why {tok}: 이 토큰을 받은 뒤 그 계정을 초기화했는지(reset)와 지금도 쓸 수 있는 토큰인지(live, 서버 12판). 게임이 화면에 돌아올 때·오늘의 차트를 누를 때 물어요
   - 기기 초기화 기록(12/21, 서버 13판): 초기화하면 그 기기 번호(예전 것과 새 것)와 시각을 dres에 남겨요. 그 기기가 초기화 전부터 있던 계정을 연동하면
                      로그인(claim) 답에 drs를 붙여 게임이 '새로 시작 / 서버 기록'을 먼저 묻게 하고, 서버 기록 내주기(/v1/load want)는 플레이어가 고른 때(pick)만 해요.
                      게임 화면이 예전 버전이어도(배포 직후 브라우저가 들고 있던 화면) 초기화 전 기록을 말없이 되살리지 못해요. 고르거나(pick·fresh) 그 기기 기록을
                      맡기면(save) 지우고, 아니어도 400일 뒤 지워요
   - 초기화한 기기의 계정 자동 처음부터(12/21, 서버 14판): 초기화할 때 그 기기에서 쓰던 계정(dday)을 dres.acs에 같이 적어 둬요. 그 기기에서 그 계정을 다시 연동하면
                      묻지 않고 로그인(claim) 때 바로 /v1/auth/fresh처럼 계정 기록을 지우고 처음부터(답에 af). 그 기기에서 안 쓰던 계정에 맡긴 기록이 있을 때만 예전처럼 drs로 물어요.
                      서버 기록을 고르면(pick) dres.ok에 적고, 맡기기(save)로는 지우지 않아요(초기화 전 화면이 맡긴 기록을 초기화 뒤 기록으로 잘못 보지 않게)
   - POST /v1/friends 친구(12/20, 서버 5판). 계정끼리 친구 코드(8자리)로 서로 친구가 돼요. what: list(친구와 그날 결과), add(코드로 맺기), del(끊기), code(코드 새로 받기).
                      오늘의 차트 결과는 내가 그 차트를 끝낸 뒤에만 숫자가 보여요(친구 결과를 보고 미리 고르지 못하게). 친구는 50명까지
   - 같은 기기 규칙(12/20, 서버 7판): 한 기기에서는 하루에 계정 하나만 오늘의 차트 순위표에 올라가요. 그날 같은 기기를 쓴 계정끼리는(로그인·결과 올리기·
                      기록 맡기기 때 게임이 보낸 익명 기기 번호로 봐요) 먼저 낸 계정만 순위표·시즌 점수에 들어가고, 늦게 낸 계정은 '했으면 몇 등'만 받아요(xdev).
                      계정 초기화로 기기 번호가 바뀌어도 그날(과 전날) 기록은 새 기기 번호로 옮겨 둬요(ndev). 이 기록(날짜, 기기 번호, 계정 번호, 먼저 냈는지)은 사흘 뒤 지워요
   - GET  /health, /v1/selftest   배포 확인용
   - GET  /v1/pin?day=YYYYMMDD   그날의 오늘의 차트(시나리오와 플레이·정산에 쓰는 차트 구간). 그날(한국 시간)이 와야 줘요. 앞날은 403 future.
                      진짜 차트에는 그 차트의 이야기(sc)도 같이 들어 있어요(12/27, 서버 16판, 진입·다음 날 답도 같아요): 옛 앱도 나중에 넣은 차트의 판을 끝낼 수 있게
   - GET  /v1/pin?recent=1       지난 53일의 오늘의 차트와 지금까지 나온 차트 목록(빠른 매매·시세판이 앞으로 나올 차트를 피하는 데 써요). 순위표가 열린 날은 빼요
   - POST /v1/entry              판 앞 가리기(12/21, 서버 10판, 12/25부터 순위표가 열린 날): GET /v1/pin은 가린 차트(진입 앞 100일, 이름·날짜 없이, 직전 종가 100)만 주고,
                      진입(방향·배율, 관망은 0)을 여기 먼저 적어야 진짜 차트를 줘요. 계정마다 그날 처음 적은 것만 남고(again), get: 1이면 적은 진입과 차트만 다시 줘요.
                      결과는 적은 진입과 같아야 받고(entry), 같은 기기 계정끼리는 먼저 진입한 계정이 순위표에 올라가요. 열린 날 순위표 보기·친구 결과는 진입을 적은 계정만,
                      이름은 서버가 그날 차트로 넣어요(이름을 맞혀 보는 길을 막아요). 진입 기록(날짜, 계정 번호, 방향·배율, 시각)은 사흘 뒤 지워요(초기화·지우기 뒤에도 남아요)
   - POST /v1/step               판 하루치씩(12/21, 서버 11판, 12/25부터 순위표가 열린 날): 진입해도 진짜 차트와 판 20일을 한꺼번에 주지 않아요. 진입하면 가린 차트에
                      진입한 날 캔들 하나만 더 주고, 게임이 캔들 하나를 끝낼 때마다 그동안의 매매 기록을 보내면 서버가 적고(앞서 받은 기록은 못 바꿔요, 새 기록은
                      방금 준 캔들 것만) 포지션이 아직 열려 있으면 다음 캔들 하나를 줘요. 정리·청산·자동 정리로 끝나거나 20일이 다 지나면(fin) 서버가 가린 차트로
                      정산한 결과와 남은 캔들, 진짜 차트(정체, 그 뒤)를 줘요. end: 1이면 마지막으로 준 캔들의 종가에 정리하고 끝내요(판 중간에 나갔다 온 경우).
                      순위표 결과는 이 정산 그대로 받고, 열린 날 순위표 보기는 판을 끝낸 계정만. 판 기록(받은 캔들 수, 매매 기록, 정산)은 진입 기록과 같이 사흘 뒤 지워요
   오늘의 차트(12/21, 서버 8판): 2026-12-24까지는 사이트의 daily/YYYYMMDD.json(tools/daily.mjs가 미리 고정해 공개한 파일)으로 확인·정산해요.
   12/25부터는 서버가 정해요. 규칙은 공개된 settle.js stPlan이지만 날마다 쓰는 난수가 서버만 아는 비밀 값(pkey, 순위 저장소 안에서 만들어 밖으로 안 나가요)에서 나와서,
   공개된 코드와 시세만으로는 앞날 차트를 알 수 없어요. 서버도 그날이 와야 그날 차트를 정하고(그 전 날들도 차례로), 정한 차트와 구간은 저장해 두고 그날부터 내줘요.
   저장하는 것: 날짜, 차트, 익명 기기 번호, 닉네임(자동 닉네임 또는 직접 정한 이름), 달고 있는 칭호(게임의 칭호 목록에 있는 이름표만), 방향·레버리지·수익률. IP는 날마다 바뀌는 해시로 바꿔
   하루 올리기 횟수 제한에만 써요(원래 IP는 저장하지 않아요). 35일이 지나면 지워요.
   직접 정한 닉네임(이름, 익명 기기 번호, 정한 때·마지막으로 쓴 때)은 35일 동안 안 쓰면 지워요. 운영자가 막은 이름은 막은 이름 목록에 남아요.
   시즌 점수(달, 기기 번호, 닉네임, 칭호, 점수, 참가 일수)는 다음 달 말까지 두고 지워요. 운영 통계는 날짜별 항목 합계만 400일 둬요.
   계정(12/20): 계정 번호(서비스 회원 번호의 HMAC), 어느 서비스인지, 만든 때·마지막으로 쓴 때, 자동 닉네임, 연결 보상을 받았는지, 서버에 맡긴 게임 기록.
   400일 동안 안 쓰면 지워요. 계정을 지우면 그 계정의 결과·시즌 점수·닉네임·기록도 같이 지워요. 결과·시즌 점수의 '기기 번호' 칸에는 계정 번호가 들어가요.
   친구(12/20): 내 친구 코드와 친구 목록(서로의 계정 번호, 맺은 때). 계정을 지우거나 계정이 지워지면 같이 지워요. 친구에게는 계정 번호 대신 서버가 만든 다른 번호만 보내요.
   친구 리그(12/20, 서버 7판): 친구 목록을 물을 때 lg: 1이면 나와 친구들의 이달 시즌 점수(두 순위표)를 같이 줘요. 시즌 순위표와 같은 점수예요.
   친구 리그 보상(12/21, 서버 9판): lgm에 지난달을 넣으면 지난달 리그를 줘요. 그 달이 끝나기 전에 맺은 친구만 넣고(끝난 뒤 약한 친구를 더해 1등 하지 못하게),
   시즌이 확정됐는지(fin)와 내 순위(rk: 참가 n명, 수익률 a등, 1배 o등, 점수가 같으면 같은 등수)를 같이 줘요. 보상은 게임이 줘요. */
import { DurableObject } from 'cloudflare:workers';
import settle from '../../src/settle.js';
import SCEN from '../../src/scenarios.json';
import TITLES from '../../src/titles.json';
import { b64u, b64uStr, unb64uStr, hmacKey, hmac, sha256u, sameStr, provOn, provList, appList, appleApp, authOn, authURL, exchange, unlink, authDiag } from './auth.js';

const { stSim, stNick, stDaily, stPlan, stMixU, stScenList, stSeaPts, stNnBad, stNnKey, stSeaDays, stTierPts, stTier, stMaster, stThemeIdx, ST, ST_FRZ } = settle;
const VERSION = 16, H = 40, P = ST.P, DAY = 864e5, KEEP = 35, IPMAX = 40, BODYMAX = 32768;
const LEVS = [1, 2, 3, 5, 10, 20, 50], ACTS = ['x', 'h', 'g', 'm', 'sl', 'tp'];
const DLEVS = [1, 2, 3, 5], DLEV_FROM = 20261219;   // 12/19부터 오늘의 차트는 5배까지 (게임의 DLEV와 같은 규칙, 그 전 날짜 결과는 예전 규칙)
const ORIGINS = ['https://gukjang.net', 'https://www.gukjang.net', 'http://gukjang.net', 'http://www.gukjang.net', 'capacitor://localhost', 'ionic://localhost', 'https://localhost'];   // 게임 사이트(https·http), 앱(iOS capacitor://, Android https://localhost)
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;   // 내 컴퓨터에서 미리 보기
const okOrigin = o => ORIGINS.includes(o) || LOCAL.test(o);
const ocat = o => !o ? 'none' : o === 'null' ? 'null' : /^https:\/\/(www\.)?gukjang\.net$/.test(o) ? 'https' : /^http:\/\/(www\.)?gukjang\.net$/.test(o) ? 'http' : /^(capacitor|ionic):\/\/localhost$|^https:\/\/localhost$/.test(o) ? 'app' : LOCAL.test(o) ? 'local' : 'other';   // 진단용 주소 종류(주소 자체는 저장 안 해요)
const SC = new Map(SCEN.map(x => [x.id, x]));
const SCEN_SIG = (() => { let h = 0; for (const ch of SCEN.map(x => [x.id, x.s, x.e, x.add || ''].join(':')).join('|')) h = (h * 31 + ch.charCodeAt(0)) | 0; return (h >>> 0).toString(36); })();   // 시나리오가 바뀌면 목록 캐시 이름도 바뀌어요
const DEVRE = /^[0-9a-f]{16,40}$/;
const ACCRE = /^u[0-9a-f]{31}$/;   // 계정 번호(12/20). 기기 번호와 겹치지 않게 'u'로 시작해요
const whoOk = v => DEVRE.test(v) || ACCRE.test(v);
const GRACE = 3 * 3600e3;   // 어제 오늘의 차트는 다음 날 새벽 3시(한국 시간)까지만 받아요(자정 넘겨 끝낸 판·늦게 보낸 판). 그 뒤로는 손님이 해 볼 수 있는 닫힌 날이에요
const TOKMAX = 400 * DAY, TOKNEW = 30 * DAY, ACCKEEP = 400, SAVEMAX = 240000, GUESTIP = 300;
const PIN_EARLY = 120e3, RECENT = 53, PINKEEP = 400;   // 오늘 차트는 자정 2분 전부터(기기 시계가 조금 빠른 경우), 빠른 매매는 지난 53일 차트만(60일 안에 다시 안 나와서 앞으로 7일 안 오늘의 차트와 안 겹쳐요), 차트 구간은 400일 둬요
const FMAX = 50, FTRY = 20, FCH = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';   // 친구는 50명까지, 틀린 친구 코드는 계정마다 하루 20번까지(코드를 마구 넣어 찾지 못하게), 코드 글자는 헷갈리는 0 O 1 I를 뺀 32자
const NNDEV = 20, NNIP = 80;   // 닉네임 맡기 시도: 하루에 기기마다 20번, 같은 인터넷 연결 80번까지(서버 메모리에서만 세요)
const nnIn = v => typeof v === 'string' ? v.normalize('NFC').trim().slice(0, 40) : '';   // 게임이 보낸 이름(검사는 stNnBad로)
const TTL = new Set(TITLES);   // 칭호는 게임의 업적 목록(src/titles.json)에 있는 이름표만 받아요. 마음대로 쓴 글자는 저장하지 않아요
const SEAKEY = /^s(20\d{2})(0[1-9]|1[0-2])([athmf]|[ro][1-6])$/;   // 월 시즌 칭호: s + 연월 + a(개근 개미), t(예전 시즌 상위 10%), h(이달의 주제, 12/20), f(친구 리그 1등, 12/21), m(시즌 미션 완주), r1~6(수익률 시즌 등급), o1~6(1배 기준 시즌 등급)
const ttlOf = v => {
  if (typeof v !== 'string') return '';
  if (TTL.has(v)) return v;
  const m = SEAKEY.exec(v); if (!m) return '';
  const mm = +(m[1] + m[2]); return mm >= SEA_M0 && mm <= monOf(kst(Date.now() + DAY)) ? v : '';
};

const kNum = k => Math.round(Date.UTC(Math.floor(k / 1e4), Math.floor(k / 100) % 100 - 1, k % 100) / DAY);
const kst = ms => { const d = new Date(ms + 9 * 3600e3); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
const hex = u => [...u].map(b => b.toString(16).padStart(2, '0')).join('');
const keyOf = n => { const t = new Date(n * DAY); return t.getUTCFullYear() * 10000 + (t.getUTCMonth() + 1) * 100 + t.getUTCDate(); };
const addDay = (k, n) => keyOf(kNum(k) + n);
const monOf = k => Math.floor(k / 100);
const prevMon = m => (m % 100 === 1 ? m - 89 : m - 1);   // 202701 → 202612
const lastDay = m => addDay((m % 100 === 12 ? m + 89 : m + 1) * 100 + 1, -1);   // 그 달 마지막 날
const SEA_M0 = monOf(ST.S0), OPSMAX = 500, OPSKEYS = 600, OPSKEEP = 400;
const RKDIAG = /^(rk:(ok|client|fail:[0-9a-zA-Z ._-]{1,24}|env:[a-z]{1,8}|pr:[a-z]{1,8})|u:(pf|rk):[a-z]{1,6}(:[0-9a-zA-Z ._-]{1,24})?)$/;   // selftest에 보여 주는 순위표 올리기 진단: 게임이 센 결과(rk:)와 서버가 센 주소 종류별 요청(u:pf 허락 묻기, u:rk 올리기). 기기·IP는 없어요
const OPKEY = /^[a-tv-z]{1,2}(:[0-9a-zA-Z가-힣ㄱ-ㅎ ._-]{1,30}){1,4}$/;   // 게임이 세는 항목 이름(u:로 시작하는 건 서버가 세요)
const ageKey = a => (a < 0 ? 'na' : a <= 7 ? String(a) : a <= 13 ? '8-13' : a === 14 ? '14' : a <= 29 ? '15-29' : a === 30 ? '30' : a <= 89 ? '31-89' : '90+');   // 처음 온 날부터 며칠째 칸(12/20)

function cors(req) {
  const o = req.headers.get('origin') || '';
  const h = { 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '86400', vary: 'origin' };
  if (okOrigin(o)) h['access-control-allow-origin'] = o;
  else if (req.method === 'GET') h['access-control-allow-origin'] = '*';   // 순위표 보기·서버 확인은 공개 정보라 어디서 열어도 읽게 해요(쿠키·로그인 없음)
  return h;
}
const json = (req, body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors(req), ...extra } });
const bad = (req, why) => { const r = json(req, { ok: false, err: why }, 400); r.gj = why; return r; };

/* 차트 데이터: 게임 사이트(gukjang.net)에 올라간 파일을 그대로 읽어요. 지난 차트는 바뀌지 않아서 몇 시간씩 기억해 둬요 */
const MEM = { data: null, at: 0, ser: new Map(), days: new Map(), site: new Map() };   // days: 그날 차트(pinFor), site: 사이트 고정 파일(siteEntry). 뜻이 달라서 따로 기억해요
const siteURL = (env, path) => String(env.SITE || 'https://gukjang.net').replace(/\/+$/, '') + '/' + path;
async function siteGet(env, path, fresh) {   // fresh: 사이트가 막 바뀌었을 때 캐시를 건너뛰고 새로 받아요
  const r = await fetch(siteURL(env, path) + (fresh ? '?r=' + Date.now() : ''), { cf: { cacheTtl: 600, cacheEverything: true } });
  if (!r.ok) throw new Error(path + ' HTTP ' + r.status);
  return r;
}
/* 사이트에 공개된 고정 파일(daily/YYYYMMDD.json, 2026-12-24까지만). 한 번 올린 날 파일은 바뀌지 않아서 오래 기억해요. 없으면 null(1분 뒤 다시 봐요) */
async function siteEntry(env, day) {
  const now = Date.now(), hit = MEM.site.get(day);
  if (hit && (hit.ent ? now - hit.at < 6 * 3600e3 : now - hit.at < 60e3)) return hit.ent;
  let ent = null;
  const r = await fetch(siteURL(env, 'daily/' + day + '.json'), { cf: { cacheTtlByStatus: { '200-299': 3600, '404': 60, '500-599': 0 }, cacheEverything: true } });
  if (r.ok) {   // 파일이 깨져 있으면 없는 것으로 보고 게임과 같은 규칙으로 계산해요(게임도 같은 파일을 못 쓰고 같은 규칙으로 해요)
    let j = null; try { j = await r.json(); } catch (e) {}
    try {
      if (!(j && j.v === 1 && j.day === day && SC.has(j.id) && j.k && typeof j.k.b === 'string' && Number.isInteger(j.ke))) throw new Error('모양이 달라요');
      j.ch = entChart(j); ent = j;   // 풀어 둔 구간도 같이 기억해요
    } catch (e) { console.error('daily ' + day + ' 파일을 못 써서 규칙으로 계산해요: ' + e.message); }
  } else if (r.status !== 404) throw new Error('daily ' + day + ' HTTP ' + r.status);
  MEM.site.set(day, { ent, at: now }); while (MEM.site.size > 12) MEM.site.delete(MEM.site.keys().next().value);
  return ent;
}
/* 그날의 오늘의 차트 {id, s, e, nw, th, ke, k, ch}. 앞날이거나 없으면 null.
   2026-12-24까지: 순위 저장소에 옮겨 둔 것 → 사이트의 고정 파일(옮겨 둬요) → 없으면 null(예전처럼 settle.js stDaily로 확인해요).
   12/25부터: 순위 저장소가 비밀 값으로 정한 차트(그날까지 차례로 정해요). 구간이 아직 없으면 시세 파일에서 잘라 저장해요 */
const pinOpen = day => day <= kst(Date.now() + PIN_EARLY);
/* 판 앞 가리기(12/21): 12/25부터 순위표가 열려 있는 날(오늘, 새벽 3시 전의 어제)은 진입 전에 판 20일과 정체를 주지 않아요.
   GET /v1/pin은 가린 차트(진입 앞 100일만, 날짜·이름 없이, 진입 직전 종가 100)만 주고, POST /v1/entry로 방향·배율을 먼저 적으면 그때 진짜 차트 전체를 줘요 */
const LIVE = day => day > ST_FRZ && day >= kst(Date.now() - GRACE);
const MD0 = 20000103;   // 가린 차트의 가짜 첫날(날짜는 하루씩 늘려요. 휴장일 간격도 안 보여요)
function maskK(ent, upto) {   // 가린 차트의 앞 upto개 캔들(진입 앞 ke개 + 판 캔들). 판 하루치씩(서버 11판)도 같은 값으로 이어 붙여요
  const r = ent.k, I = unpackInts(r), e = ent.ke, C0 = I.C[e - 1];
  if (!(e >= H && C0 > 0 && upto >= e && upto <= e + P && upto <= r.n)) throw new Error('mask ' + ent.day);   // H: 자를 때(pinMake), 게임(maskOk)과 같은 기준. 예전엔 여기만 61개라, 진입 앞이 41~51개뿐인 차트가 뽑히면 그날 오늘의 차트가 안 열릴 뻔했어요(12/27)
  const sc = Math.max(10000, 10 ** Math.ceil(Math.log10(C0 / 100))), f = 100 * sc / C0, q = x => Math.round(x * f);   // 진입 직전 종가가 100이 되게. 단위를 넉넉히 잡아 서로 다른 값이 같아지지 않게 해요
  const pos = I.vq.slice(0, e).filter(x => x > 0).sort((a, b) => a - b), vs = pos.length ? 96 - pos[pos.length >> 1] : 0;   // 거래량: 가운데 값이 100만이 되게 옮겨요(날마다 비율은 그대로)
  const out = [], put = x => { if (!Number.isSafeInteger(x) || x < 0) throw new Error('mask pack ' + x); while (x >= 128) { out.push((x % 128) | 128); x = Math.floor(x / 128); } out.push(x); };
  const zz = v => v >= 0 ? 2 * v : -2 * v - 1;
  let pc = 0;
  for (let i = 0; i < upto; i++) {
    const C = q(I.C[i]), O = q(I.O[i]), mx = Math.max(O, C), mn = Math.min(O, C);
    put(i ? 1 : 0); put(zz(i ? C - pc : C)); put(zz(O - C)); put(Math.max(0, q(I.Hi[i]) - mx)); put(Math.max(0, mn - q(I.Lo[i]))); put(I.vq[i] > 0 ? Math.max(1, I.vq[i] + vs) : 0); pc = C;
  }
  let bin = ''; for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
  const hint = r.kind === 'stock' ? '' : String(r.hint || '');   // 주식은 업종을 결과 화면에서만(게임 화면과 같아요)
  return { kind: r.kind, mkt: r.mkt || '', unit: r.unit || '', hint, lim: r.lim || 0, co: r.co || 0, scale: sc, d0: String(MD0), n: upto, b: btoa(bin), cy: Math.floor(keyOf(I.day[e]) / 1e4) };
}
function pinMask(ent) {
  const { cy, ...k } = maskK(ent, ent.ke);
  return { v: 1, day: ent.day, mask: 1, ke: ent.ke, nw: ent.nw ? 1 : 0, cy, k };   // cy: 시작한 해(분석기가 그해 전에 끝난 과거 차트만 써요)
}
/* 판 하루치씩(12/21, 서버 11판): 서버는 게임이 본 것과 같은 가린 차트로 정산해요(진짜 차트와는 반올림만큼, 100만분의 1쯤 달라요) */
const MASKS = new Map();
function maskSeries(ent) {
  const key = ent.day + '|' + ent.id, hit = MASKS.get(key); if (hit) return hit;
  const s = decode(Object.assign(maskK(ent, ent.ke + P), { id: 'M' + ent.day }));
  MASKS.set(key, s); while (MASKS.size > 8) MASKS.delete(MASKS.keys().next().value);
  return s;
}
const runOut = (ent, k) => { const { cy, ...m } = maskK(ent, ent.ke + Math.max(0, Math.min(P, k))); return { n: m.n, b: m.b }; };   // 게임에 줄 가린 차트(앞 ke + k개)
async function pinFor(env, day) {
  if (!Number.isInteger(day) || day < ST.DAY0 || !pinOpen(day)) return null;
  const now = Date.now(), hit = MEM.days.get(day);
  if (hit && (hit.ent ? true : now - hit.at < 60e3)) return hit.ent;
  let ent = null;
  const R = rank(env), row = await R.pinRow(day);
  if (row && row.j) ent = JSON.parse(row.j);
  else if (day <= ST_FRZ) {
    ent = await siteEntry(env, day);
    if (ent) { const { ch, ...pub } = ent; await R.pinSeed([{ day, id: ent.id, nw: ent.nw ? 1 : 0, th: '', j: JSON.stringify(pub) }]); }
    else { await pinSeedAll(env); const r2 = await R.pinRow(day); if (r2) ent = JSON.parse(await R.pinSet(day, JSON.stringify(await pinMake(env, day, r2)))); }   // 파일 없이 규칙으로 한 날(12/15·12/16): 지금 시세로 구간을 만들어 둬요(순위표는 닫힌 날)
  }
  else {
    await pinSeedAll(env);
    const sl = await scenList(env), r = row || await R.plan(day, sl.map(x => x.id));
    if (!r || !r.id) throw new Error('plan ' + day);
    const j = await pinMake(env, day, r);
    ent = JSON.parse(await R.pinSet(day, JSON.stringify(j)));
  }
  if (ent) { ent.ch = entChart(ent); MEM.days.set(day, { ent, at: now }); }
  else MEM.days.set(day, { ent: null, at: now });
  while (MEM.days.size > 12) MEM.days.delete(MEM.days.keys().next().value);
  return ent;
}
/* 12/15~12/24(예전 규칙으로 정해 공개한 날)를 순위 저장소에 옮겨 둬요. 비밀 일정은 이 날들부터 이어서 정해요(같은 차트 60일 규칙 등) */
async function pinSeedAll(env) {
  if (MEM.seeded) return;
  const R = rank(env), miss = await R.pinMiss(ST.DAY0, ST_FRZ);
  if (miss.length) {
    const rows = [], sl = await scenList(env);
    for (const d of miss) {
      const ent = await siteEntry(env, d);
      if (ent) { const { ch, ...pub } = ent; rows.push({ day: d, id: ent.id, nw: ent.nw ? 1 : 0, th: '', j: JSON.stringify(pub) }); }
      else { const x = stDaily(sl, d, SCEN); if (!x) throw new Error('seed ' + d); rows.push({ day: d, id: x.id, nw: x.add && +x.add === d ? 1 : 0, th: '', j: null }); }   // 파일이 없던 날(12/15·12/16)은 그때 쓴 규칙으로
    }
    await R.pinSeed(rows);
  }
  MEM.seeded = true;
}
/* 정한 차트의 구간을 잘라요: 진입 앞 100일 + 판 20일 + 뒤 60일(결과 화면의 '그 뒤'). tools/daily.mjs와 같은 모양이고, 잘라도 정산이 전체 차트와 같은지, 가린 차트로도 만들어지는지 확인해요.
   차트마다 다 되는지는 올리기 전에 worker/test/charts-check.mjs가 한꺼번에 봐요 */
async function pinMake(env, day, r) {
  const sc = SC.get(r.id); if (!sc) throw new Error('scen ' + r.id);
  const rec = await seriesRec(env, sc.s), I = unpackInts(rec), full = decode(rec), e = full.d.indexOf(kNum(+sc.e));
  if (e < H || e + P > full.n) throw new Error('range ' + r.id);
  const a = Math.max(0, e - 100), b = Math.min(full.n, e + P + 60);
  const j = { v: 1, day, id: sc.id, s: sc.s, e: sc.e, nw: r.nw ? 1 : 0, th: r.th || '', ke: e - a, k: packSlice(rec, I, a, b), dv: String(MEM.ver || '').slice(0, 40), made: new Date().toISOString().slice(0, 16) + 'Z' };
  maskK(j, j.ke + P);   // 가린 차트로도 만들어지는지
  const s = decode(j.k);
  for (const f of ['d', 'o', 'h', 'l', 'c', 'v']) for (let i = 0; i < s.n; i++) if (s[f][i] !== full[f][a + i]) throw new Error('slice ' + f);
  for (const [dir, lev, A] of [[1, 1, []], [-1, 5, [{ k: 3, t: 0.5, a: 'h' }, { k: 8, t: 0.25, a: 'x' }]], [1, 3, [{ k: -1, t: 0, a: 'sl', v: -0.3 }, { k: 5, t: 0.4, a: 'g' }]]])
    if (JSON.stringify(stSim(s, j.ke, dir, lev, A)) !== JSON.stringify(stSim(full, e, dir, lev, A))) throw new Error('sim');
  return j;
}
function entChart(ent) {   // 고정 파일 속 구간으로 정산해요(진입 위치 ke)
  const s = decode(ent.k), e = ent.ke;
  if (!(e >= 1 && e + P <= s.n) || s.d[e] !== kNum(+ent.e)) throw new Error('daily ' + ent.day + ' 구간이 이상해요');
  return { s, e };
}
const siteJSON = async (env, path, fresh) => (await siteGet(env, path, fresh)).json();
const siteIds = async (env, path, fresh) => new Set(Array.from((await (await siteGet(env, path, fresh)).text()).matchAll(/"id"\s*:\s*"([^"]+)"/g), m => m[1]));   // stocks.json에서 종목 번호만 뽑아요(전체를 풀지 않아요)
function decode(r) {   // 게임의 decode()와 같은 계산 (base64 + 가변 길이 정수)
  const b = atob(r.b), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); let p = 0;
  const rd = () => { let x = 0, m = 1, c; do { c = u[p++]; x += (c & 127) * m; m *= 128; } while (c & 128); return x; };
  const uz = x => x % 2 === 0 ? x / 2 : -(x + 1) / 2;
  const n = r.n, d = new Int32Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float32Array(n);
  let day = kNum(+r.d0), C = 0;
  for (let i = 0; i < n; i++) {
    const dd = rd(), dc = uz(rd()), od = uz(rd()), hu = rd(), ld = rd(), vq = rd();
    if (i) day += dd; C = i ? C + dc : dc; const O = C + od, mx = Math.max(O, C), mn = Math.min(O, C);
    d[i] = day; c[i] = C / r.scale; o[i] = O / r.scale; h[i] = (mx + hu) / r.scale; l[i] = (mn - ld) / r.scale; v[i] = vq ? Math.pow(10, vq / 16) : 0;
  }
  return { id: r.id, kind: r.kind, lim: r.lim, co: r.co, n, d, o, h, l, c, v };
}
function dayIdx(r, t) {   // 날짜 t(일 번호)가 몇 번째 봉인지(없으면 -1). decode와 같은 순서로 읽되 날짜만 보고 나머지 다섯 숫자는 건너뛰어요
  const u = atob(r.b); let p = 0, day = kNum(+r.d0);   // 진입일까지만 읽고 멈춰요
  for (let i = 0, n = r.n; i < n; i++) {
    let dd = 0, m = 1, c; do { c = u.charCodeAt(p++); dd += (c & 127) * m; m *= 128; } while (c & 128);
    if (i) day += dd;
    if (day >= t) return day === t ? i : -1;
    for (let k = 0; k < 5; k++) while (u.charCodeAt(p++) & 128);   // 나머지 다섯 숫자(값·거래량)는 끝 바이트만 찾아 건너뛰어요
  }
  return -1;
}
function unpackInts(r) {   // 정수 그대로 풀어요(구간을 다시 묶을 때 값이 하나도 안 바뀌게)
  const b = atob(r.b), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); let p = 0;
  const rd = () => { let x = 0, m = 1, c; do { c = u[p++]; x += (c & 127) * m; m *= 128; } while (c & 128); return x; };
  const uz = x => x % 2 === 0 ? x / 2 : -(x + 1) / 2;
  const n = r.n, I = { day: new Array(n), C: new Array(n), O: new Array(n), Hi: new Array(n), Lo: new Array(n), vq: new Array(n) };
  let day = kNum(+r.d0), C = 0;
  for (let i = 0; i < n; i++) {
    const dd = rd(), dc = uz(rd()), od = uz(rd()), hu = rd(), ld = rd(), vq = rd();
    if (i) day += dd; C = i ? C + dc : dc; const O = C + od, mx = Math.max(O, C), mn = Math.min(O, C);
    I.day[i] = day; I.C[i] = C; I.O[i] = O; I.Hi[i] = mx + hu; I.Lo[i] = mn - ld; I.vq[i] = vq;
  }
  if (p !== u.length) throw new Error(r.id + ' length');
  return I;
}
function packSlice(r, I, a, b) {   // [a, b) 구간만 같은 방식으로 다시 묶어요(tools/daily.mjs pack과 같아요)
  const out = [], put = x => { if (!Number.isSafeInteger(x) || x < 0) throw new Error('pack ' + x); while (x >= 128) { out.push((x % 128) | 128); x = Math.floor(x / 128); } out.push(x); };
  const zz = v => v >= 0 ? 2 * v : -2 * v - 1;
  for (let i = a; i < b; i++) {
    const O = I.O[i], C = I.C[i], mx = Math.max(O, C), mn = Math.min(O, C);
    put(i === a ? 0 : I.day[i] - I.day[i - 1]); put(zz(i === a ? C : C - I.C[i - 1])); put(zz(O - C)); put(I.Hi[i] - mx); put(mn - I.Lo[i]); put(I.vq[i]);
  }
  const k = {}; for (const [key, val] of Object.entries(r)) if (!['b', 'd0', 'n'].includes(key)) k[key] = val;
  let bin = ''; for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
  return Object.assign(k, { d0: String(keyOf(I.day[a])), n: b - a, b: btoa(bin) });
}
async function dataJSON(env, fresh) {
  if (fresh || !MEM.data || Date.now() - MEM.at > 3600e3) {
    const r = await siteGet(env, 'data.json', fresh);
    MEM.data = await r.json(); MEM.ver = r.headers.get('etag') || r.headers.get('last-modified') || ''; MEM.at = Date.now(); if (fresh) MEM.ser.clear();
  }
  return MEM.data;
}
async function seriesRec(env, id) {   // 차트 원본(풀기 전): data.json, 없으면 s/ 파일
  return (await dataJSON(env)).find(x => x.id === id) || await siteJSON(env, 's/' + encodeURIComponent(id) + '.json');
}
async function series(env, id) {
  const now = Date.now(), hit = MEM.ser.get(id);
  if (hit && now - hit.at < 6 * 3600e3) return hit.s;
  const r = (await dataJSON(env)).find(x => x.id === id) || await siteJSON(env, 's/' + encodeURIComponent(id) + '.json');
  const s = decode(r); MEM.ser.set(id, { s, at: now });
  while (MEM.ser.size > 40) MEM.ser.delete(MEM.ser.keys().next().value);
  return s;
}
/* 게임과 같은 규칙(settle.js stScenList)으로 시세가 있는 시나리오만 남긴 목록. 오늘의 차트는 이 목록에서 골라요.
   무료 요금은 요청마다 계산 시간이 10ms까지라, 처음 요청에도 차트를 다 풀지 않고 진입일이 몇 번째 날인지만 찾아요(dayIdx).
   목록은 시세 파일이 바뀔 때만 달라져서, 시세 파일 버전(ETag)마다 한 번 계산해 Cloudflare 캐시에 넣어 두고 새로 뜬 서버도 꺼내 써요 */
async function scenList(env, fresh) {
  if (!fresh && MEM.sl && Date.now() - MEM.slAt < 3600e3) return MEM.sl;
  const data = await dataJSON(env, fresh), C = typeof caches !== 'undefined' && caches.default, key = C && MEM.ver ? new Request('https://api.gukjang.net/__sl?v=' + encodeURIComponent(MEM.ver) + '&s=' + SCEN_SIG) : null;
  let ids = null;
  if (key && !fresh) { try { const h = await C.match(key); if (h) ids = await h.json(); } catch (e) { ids = null; } }
  if (!Array.isArray(ids)) {
    const mid = await siteIds(env, 'stocks.json', fresh), by = new Map(data.map(x => [x.id, x]));
    ids = stScenList(SCEN, id => { const r = by.get(id); return r ? { n: r.n, d: { indexOf: t => dayIdx(r, t) } } : null; }, id => mid.has(id), H).map(x => x.id);
    if (key) { try { await C.put(key, new Response(JSON.stringify(ids), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=172800' } })); } catch (e) {} }
  }
  const has = new Set(ids); MEM.sl = SCEN.filter(x => has.has(x.id)); MEM.slAt = Date.now();
  return MEM.sl;
}
/* 그날의 차트인지 확인. 사이트가 막 바뀌어 기억해 둔 목록이 낡았을 수 있어서, 다르면 5분에 한 번까지 새로 받아 다시 봐요 */
async function isDaily(env, day, id) {   // 2026-12-24까지 고정 파일이 없는 날만(예전 규칙)
  const x = stDaily(await scenList(env), day, SCEN);
  if (!x) return false;
  if (x.id === id) return true;
  if (Date.now() - (MEM.freshAt || 0) < 300e3) return false;
  MEM.freshAt = Date.now();
  const y = stDaily(await scenList(env, true), day, SCEN);
  return !!y && y.id === id;
}
async function chart(env, sc) {
  const s = await series(env, sc.s), e = s.d.indexOf(kNum(+sc.e));
  if (e < 1 || e + P > s.n) throw new Error('chart ' + sc.id);
  return { s, e };
}
function cleanActs(a) {
  if (!Array.isArray(a)) return [];
  const out = [];
  for (const x of a.slice(0, 400)) {
    if (!x || !ACTS.includes(x.a)) continue;
    const k = +x.k, t = +x.t;
    if (!Number.isInteger(k) || k < -1 || k >= P || !(t >= 0 && t <= 1)) continue;
    const y = { k, t, a: x.a };
    if (x.a === 'sl' || x.a === 'tp') { const v = x.v == null ? null : +x.v; if (v !== null && !(v >= -1 && v <= 50)) continue; y.v = v; }
    out.push(y);
  }
  return out;
}
const rank = env => env.RANK.get(env.RANK.idFromName('rank-v1'));

/* 받는 날: 오늘, 어제(새벽 3시까지), 내일(밤 9시부터: 기기 시계가 조금 빠른 경우). 손님 '어제의 차트'와 공유받은 지난 차트는 순위표가 닫힌 날(GUESTD일 안)만 */
const GUESTD = 30;
function dayWhy(day, now, guest) {
  const t0 = kst(now), y0 = kst(now - DAY), yOpen = kst(now - GRACE) === y0;
  if (guest) return day < t0 && day >= addDay(t0, -GUESTD) && !(day === y0 && yOpen) ? '' : 'open';
  if (day === t0) return '';
  if (day === y0) return yOpen ? '' : 'late';
  if (day === kst(now + DAY)) return kst(now + GRACE) === day ? '' : 'day';
  return day < t0 ? 'late' : 'day';
}
async function submit(req, env) {
  const txt = await req.text(); if (txt.length > BODYMAX) return bad(req, 'size');
  let b; try { b = JSON.parse(txt); } catch (e) { return bad(req, 'json'); }
  const now = Date.now(), day = +b.day, dir = +b.dir, lev = +b.lev, dev = String(b.dev || ''), nk = Math.max(0, Math.min(9999, b.nk | 0));
  const dry = b.dry === 1 && dev === 'dry-check';   // 배포 뒤 점검(worker/test/browser-check.mjs): 확인·정산·순위 읽기까지 하고 저장은 안 해요
  const lv = Number.isInteger(day) && LIVE(day);   // 순위표가 열린 날(12/25부터): 차트 이름을 맞혀 보는 길을 막아요
  let sc = SC.get(String(b.scen || '')), miss = false;
  if (dry && lv && b.scen !== '@day') return bad(req, 'scen');   // 열린 날 점검은 '@day'로만(이름을 넣어 맞는지 보는 길을 막아요)
  if (!sc && dry && b.scen === '@day' && Number.isInteger(day) && pinOpen(day)) { const x = await pinFor(env, day); sc = x ? SC.get(x.id) : null; }   // 점검은 12/25부터 차트 이름을 몰라도 그날 차트로(이름은 안 돌려줘요)
  const guest = b.guest === 1, tok = typeof b.tok === 'string' && b.tok.length < 400 ? b.tok : '';   // 손님 '어제의 차트'(저장 안 함) / 계정 토큰
  if (!sc) return bad(req, 'scen');
  if (!Number.isInteger(day)) return bad(req, 'day');
  const dw = dayWhy(day, now, guest); if (dw) return bad(req, dw);
  const ent = await pinFor(env, day);   // 그날의 오늘의 차트만 받아요(12/24까지 고정 파일이 없는 날만 예전 규칙으로 확인)
  if (ent ? ent.id !== sc.id : !(day <= ST_FRZ && await isDaily(env, day, sc.id))) { if (lv && !dry && ent) miss = true; else return bad(req, 'not daily'); }   // 열린 날은 진입을 확인한 뒤에야 '다른 차트'라고 알려 줘요(진입 전엔 정체를 맞혀 볼 수 없게)
  if (!dry && !tok && !DEVRE.test(dev)) return bad(req, 'dev');
  if (![1, 0, -1].includes(dir)) return bad(req, 'dir');
  if (dir && !(day >= DLEV_FROM ? DLEVS : LEVS).includes(lev)) return bad(req, 'lev');
  let r = null;
  if (dir) { const { s, e } = ent ? ent.ch : await chart(env, sc); r = stSim(s, e, dir, lev, cleanActs(b.acts)); if (!Number.isFinite(r.roi)) return bad(req, 'sim'); }
  if (dry) { const v = await rank(env).view(day, sc.id, ''), res = json(req, { ok: true, dry: true, roi: r && !LIVE(day) ? r.roi : null, n: v.n }); res.gj = 'dry'; return res; }   // 열린 날(12/25부터)은 수익률을 안 돌려줘요(정답이 돼요)
  const row = { day, scen: sc.id, dev: DEVRE.test(dev) ? dev : '', hw: DEVRE.test(dev) ? dev : '', nick: DEVRE.test(dev) ? stNick(dev, nk) : '', nn: nnIn(b.nn), ttl: ttlOf(b.ttl), dir, lev: dir ? lev : 0, roi: r ? r.roi : null, liq: r ? r.liq : false, half: r ? r.half : false, auto: r ? r.auto : null };   // hw: 계정으로 내도 남겨 두는 기기 번호(같은 기기 규칙)
  if (miss) row.miss = 1;
  const out = await rank(env).submit(row, req.headers.get('cf-connecting-ip') || '', tok, guest);
  if (!lv && out.ok && r && b.roi != null && Math.abs(+b.roi - r.roi) > 1e-6) out.diff = true;   // 열린 날(12/25부터)은 서버가 하루치씩 적은 판으로 정산해서 비교할 게 없어요   // 게임 화면과 서버 계산이 다르면 알려 줘요(고칠 곳 찾기용). 받은 판만: 거절한 판에 알려 주면 수익률을 맞혀 보는 길이 돼요
  const st = out.ok ? 200 : out.err === 'limit' ? 429 : out.err === 'auth' || out.err === 'login' ? 401 : 400;
  const res = json(req, out, st); res.gj = out.ok ? (out.guest ? 'guest' : out.xdev ? 'xdev' : out.dup ? 'dup' : 'ok') : String(out.err || 'x'); return res;
}
async function view(req, env, url) {
  const day = +url.searchParams.get('day'), dev = url.searchParams.get('dev') || '';
  let sc = SC.get(url.searchParams.get('scen') || '');
  if (Number.isInteger(day) && LIVE(day)) {   // 열린 날(12/25부터): 진입을 적은 계정만, 차트는 서버가 정한 그날 차트로(이름을 맞혀 보는 길·남의 선택을 미리 보는 길을 막아요)
    const ent = await pinFor(env, day); if (!ent) return json(req, { ok: false, err: 'none' }, 404);
    if (!whoOk(dev) || !(await rank(env).finished(day, dev))) return json(req, { ok: false, err: 'entry' }, 403, { 'cache-control': 'no-store' });   // 판을 끝낸 계정만(서버 11판: 판 중간에 남의 결과로 앞날을 짐작하지 못하게)
    sc = SC.get(ent.id);
  }
  if (!sc || !(day > 20200101 && day < 21000101)) return bad(req, 'query');
  const out = await rank(env).view(day, sc.id, whoOk(dev) ? dev : '');   // dev: 기기 번호 또는 계정 번호(내 순위 찾기용, 공개 정보만 돌려줘요)
  return json(req, out, 200, { 'cache-control': 'private, max-age=15' });
}
async function season(req, env, url) {
  const m = +url.searchParams.get('m'), dev = url.searchParams.get('dev') || '', cm = monOf(kst(Date.now()));
  if (!(m === cm || m === prevMon(cm)) || m < SEA_M0) return bad(req, 'month');   // 이달과 지난달만
  const out = await rank(env).season(m, whoOk(dev) ? dev : '');
  return json(req, out, 200, { 'cache-control': 'private, max-age=30' });
}
async function opsPost(req, env) {   // 게임이 하루 횟수를 보내요(sendBeacon). 기기 번호는 받지도 저장하지도 않아요
  const txt = await req.text(); if (txt.length > 8192) return bad(req, 'size');
  let b; try { b = JSON.parse(txt); } catch (e) { return bad(req, 'json'); }
  if (!b || b.app !== 'gukjang' || !(b.v === 1 || b.v === 2)) return bad(req, 'app');
  const today = kst(Date.now()), day = +b.day;
  if (!Number.isInteger(day) || day < addDay(today, -7) || day > addDay(today, 1)) return bad(req, 'day');
  const c = {}; let n = 0;
  if (b.c && typeof b.c === 'object') for (const k of Object.keys(b.c)) { if (n >= 60) break; const x = Math.floor(+b.c[k]); if (OPKEY.test(k) && x >= 1 && x <= 5000) { c[k] = x; n++; } }
  const first = b.first === 1 || b.first === true, g = Math.floor(+b.gap), gap = b.v === 2 && first && g >= 0 && g <= 3650 ? g : null;
  const ag = Math.floor(+b.age), age = first && b.age != null && Number.isFinite(ag) && ag >= -1 && ag <= 3650 ? ag : null;   // 처음 온 날부터 며칠째(12/20). -1: 예전부터 하던 기기라 모름
  const plat = ['web', 'ios', 'android'].includes(b.plat) ? b.plat : 'web';
  return json(req, await rank(env).ops(day, plat, first, gap, c, req.headers.get('cf-connecting-ip') || '', age));
}
async function same(a, b) {   // 비밀 값 비교 (해시끼리, 걸리는 시간이 같게)
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s))));
  const x = await h(a), y = await h(b); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0;
}
async function admin(req, env) {   // 운영자만: 깃허브 비밀 값 STATS_KEY를 넣었을 때만 열려요. 통과하면 null, 아니면 거절하는 답
  const key = String(env.STATS_KEY || '');
  if (key.length < 12) return json(req, { ok: false, err: 'off' }, 404);
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!got || !(await same(got, key))) return json(req, { ok: false, err: 'auth' }, 401);
  return null;
}
async function stats(req, env, url) {   // web/stats.html이 불러요
  const no = await admin(req, env); if (no) return no;
  const n = Math.max(1, Math.min(OPSKEEP, Math.floor(+url.searchParams.get('days')) || 35));
  return json(req, await rank(env).stats(n));
}
async function nickPost(req, env) {   // 직접 정한 닉네임 맡기. 게임의 닉네임 장면·메뉴 > 설정이 불러요. 계정을 연결했으면 토큰으로 계정 이름을 정해요
  const txt = await req.text(); if (txt.length > 2048) return bad(req, 'size');
  let b; try { b = JSON.parse(txt); } catch (e) { return bad(req, 'json'); }
  const dev = String((b && b.dev) || ''), nk = Math.max(0, Math.min(9999, (b && b.nk) | 0)), tok = b && typeof b.tok === 'string' && b.tok.length < 400 ? b.tok : '';
  if (!tok && !DEVRE.test(dev)) return bad(req, 'dev');
  const out = await rank(env).nick(DEVRE.test(dev) ? dev : '', nnIn(b.nn), DEVRE.test(dev) ? stNick(dev, nk) : '', req.headers.get('cf-connecting-ip') || '', tok);
  const res = json(req, out, out.ok ? 200 : out.err === 'limit' ? 429 : out.err === 'taken' ? 409 : out.err === 'auth' ? 401 : 400); res.gj = out.ok ? 'ok' : out.err; return res;
}
async function nickBlock(req, env) {   // 운영자만: web/stats.html의 '막기' 버튼
  const no = await admin(req, env); if (no) return no;
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return bad(req, 'json'); }
  const nn = nnIn(b && b.nick); if (!nn) return bad(req, 'nick');
  return json(req, await rank(env).nickBlock(nn, !!(b && b.undo)));
}
/* ---------- 계정 연동 (12/20) ---------- */
const apiBase = (env, url) => String(env.API_BASE || url.origin).replace(/\/+$/, '');   // 각 서비스에 등록한 돌아오는 주소와 똑같아야 해요
const APPRET = 'gukjang://auth';   // 아이폰 앱으로 돌아가는 주소(12/22). iOS 로그인 창이 이 앞부분(gukjang://)을 보면 창을 닫고 앱에 넘겨요(app/ios의 GJNative)
function retOk(v) {   // 로그인 뒤 돌아갈 게임 주소: 게임·앱·내 컴퓨터 주소만
  if (v === 'app') return APPRET;
  try { const u = new URL(v); return okOrigin(u.origin) && !u.username && !u.password ? u.origin + u.pathname : ''; } catch (e) { return ''; }
}
const page = (title, msg, home) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;line-height:1.6;color:#222"><h1 style="font-size:20px">${title}</h1><p>${msg}</p><p><a href="${home}" style="color:#1a5fd0">게임으로 돌아가기</a></p></body>`, { status: 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
async function authStart(req, env, url) {
  const p = url.searchParams.get('p') || '', ret = retOk(url.searchParams.get('ret') || ''), cs = url.searchParams.get('cs') || '';
  if (!provOn(env, p)) return page('로그인을 쓸 수 없음', '이 로그인은 아직 열리지 않음.', 'https://gukjang.net/');
  if (!ret || !/^[A-Za-z0-9_-]{43}$/.test(cs)) return page('로그인 주소 오류', '게임으로 돌아가서 로그인 버튼을 다시 누르면 됨.', 'https://gukjang.net/');
  const o = await rank(env).authStart(p, ret, cs, apiBase(env, url), url.searchParams.get('tu') || '');
  return new Response(null, { status: 302, headers: { location: o.url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
async function authCb(req, env, url, p) {   // 각 서비스가 로그인 뒤 여기로 보내요(애플은 scope를 안 써서 GET, 혹시 POST로 와도 받아요)
  let q = url.searchParams;
  if (req.method === 'POST') { const t = await req.text(); if (t.length > 16384) return page('로그인 실패', '받은 내용이 너무 큼.', 'https://gukjang.net/'); q = new URLSearchParams(t); }
  const o = await rank(env).authCb(p, q.get('code') || '', q.get('state') || '', q.get('error') || '', apiBase(env, url));
  if (!o.url) return page('로그인 실패', '로그인 시간이 지났거나 주소가 바뀜. 게임으로 돌아가서 로그인 버튼을 다시 누르면 됨.', 'https://gukjang.net/');
  return new Response(null, { status: 302, headers: { location: o.url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
/* 앱의 Apple 로그인(12/22): iOS의 Apple 로그인 창은 앱이 직접 띄워서, 서버는 쪽지(state)와 nonce를 먼저 주고(start) 앱이 받아 온 코드를 확인해요(apple).
   답의 url은 웹 로그인이 돌려보내는 주소와 같은 모양(#gjauth=… 또는 #gjreset=ok)이라 게임이 똑같이 읽어요 */
async function appStart(req, env) {
  const b = await readBody(req, 1024); if (!b) return bad(req, 'json');
  if (b.p !== 'apple' || !appleApp(env)) return bad(req, 'off');
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(b.cs || ''))) return bad(req, 'code');
  return json(req, await rank(env).appStart(String(b.cs)));
}
async function appApple(req, env, url) {
  const b = await readBody(req, 8192); if (!b) return bad(req, 'json');
  const o = await rank(env).authCb('apple', String(b.code || '').slice(0, 2048), String(b.state || '').slice(0, 2048), String(b.err || '').slice(0, 40), apiBase(env, url), 1);
  return o.url ? json(req, { ok: true, url: o.url }) : bad(req, 'state');
}
async function readBody(req, max) { const t = await req.text(); if (t.length > max) return null; try { const b = JSON.parse(t); return b && typeof b === 'object' ? b : null; } catch (e) { return null; } }
const tokIn = b => (b && typeof b.tok === 'string' && b.tok.length < 400 ? b.tok : '');
async function authClaim(req, env) {
  const b = await readBody(req, 4096); if (!b) return bad(req, 'json');
  const code = String(b.code || ''), v = String(b.v || ''), dev = String(b.dev || ''), nk = Math.max(0, Math.min(9999, b.nk | 0));
  if (!/^[0-9a-f]{36}$/.test(code) || !/^[A-Za-z0-9_-]{43}$/.test(v)) return bad(req, 'code');
  const out = await rank(env).authClaim(code, v, DEVRE.test(dev) ? dev : '', nk);
  const res = json(req, out, out.ok ? 200 : 400); res.gj = out.ok ? (out.first ? 'new' : 'again') : out.err; return res;
}
async function resetPost(req, env) {   // 계정 초기화 {dev, tok?, ndev?}. ndev: 초기화 뒤 이 기기가 쓸 새 기기 번호(같은 기기 규칙을 이어 가요)
  const b = await readBody(req, 2048); if (!b) return bad(req, 'json');
  const dev = DEVRE.test(String(b.dev || '')) ? String(b.dev) : '', tok = tokIn(b), nd = DEVRE.test(String(b.ndev || '')) ? String(b.ndev) : '';
  if (!dev && !tok) return bad(req, 'dev');
  const out = await rank(env).reset(dev, tok, nd);
  const res = json(req, out, out.ok ? 200 : out.err === 'auth' ? 401 : 400); res.gj = out.ok ? (out.acct ? 'acct' : 'dev') : out.err; return res;
}
async function unlinkPost(req, env, url) {   // 서비스 쪽 연결까지 끊는 초기화·지우기 시작 {tok, dev, x, ret}
  const b = await readBody(req, 2048); if (!b) return bad(req, 'json');
  const x = b.x === 'reset' || b.x === 'del' ? b.x : '', ret = retOk(String(b.ret || '')), dev = DEVRE.test(String(b.dev || '')) ? String(b.dev) : '', nd = DEVRE.test(String(b.ndev || '')) ? String(b.ndev) : '';
  if (!x || !ret) return bad(req, 'arg');
  const tok = tokIn(b); if (!tok) return json(req, { ok: false, err: 'auth' }, 401);
  const out = await rank(env).unlinkStart(tok, dev, x, ret, apiBase(env, url), typeof b.tu === 'string' ? b.tu : '', nd);
  const res = json(req, out, out.ok ? 200 : out.err === 'auth' ? 401 : 400); res.gj = out.ok ? x : out.err; return res;
}
async function acctPost(req, env, what) {   // bonus · delete · fresh · save · load · why: 모두 토큰이 있어야 해요(why는 풀린 토큰도 받아요)
  const b = await readBody(req, what === 'save' ? SAVEMAX + 8192 : 4096); if (!b) return bad(req, 'json');
  const tok = tokIn(b); if (!tok) return json(req, { ok: false, err: 'auth' }, 401);
  if (what === 'friends' && Number.isInteger(+b.day) && LIVE(+b.day)) { const ent = await pinFor(env, +b.day); b.scen = ent ? ent.id : ''; }   // 열린 날 친구 결과: 게임이 보낸 이름 대신 그날 차트로(이름을 맞혀 보는 길을 막아요)
  const out = await rank(env).acct(what, tok, b);
  const res = json(req, out, out.ok ? 200 : out.err === 'auth' ? 401 : out.err === 'conflict' || out.err === 'rs' ? 409 : 400); res.gj = out.ok ? 'ok' : out.err; return res;   // rs: 초기화한 기기라 고른 뒤에만 기록을 내줘요(서버 13판)
}
/* POST /v1/entry {tok, dev, day, dir, lev} (12/21): 오늘의 차트 진입을 먼저 적어요(계정마다 하루 하나, 처음 적은 것만). 적은 뒤에 진짜 차트 전체(판 20일, 정체, 그 뒤)를 줘요.
   get: 1이면 이미 적은 진입과 차트만 다시 받아요(새로고침, 다른 기기, 결과 화면). 결과는 적어 둔 방향·배율과 같아야 순위표에 올라가요 */
async function entryPost(req, env) {
  const b = await readBody(req, 2048); if (!b) return bad(req, 'json');
  const now = Date.now(), day = +b.day, get = b.get === 1, dir = +b.dir, lev = +b.lev, dev = DEVRE.test(String(b.dev || '')) ? String(b.dev) : '', tok = tokIn(b);
  if (!Number.isInteger(day)) return bad(req, 'day');
  const dw = dayWhy(day, now, false); if (dw) return bad(req, dw);
  if (!get) { if (![1, 0, -1].includes(dir)) return bad(req, 'dir'); if (dir && !(day >= DLEV_FROM ? DLEVS : LEVS).includes(lev)) return bad(req, 'lev'); }
  const ent = await pinFor(env, day); if (!ent) return json(req, { ok: false, err: 'none' }, 404);
  const init = get ? [] : cleanActs(b.acts).filter(x => x.k === -1 && (x.a === 'sl' || x.a === 'tp')).slice(0, 4);   // 판 앞 손절·익절 선(첫 캔들을 보기 전에만 걸 수 있어요)
  const out = await rank(env).entry(day, tok, dev, get, dir, dir ? lev : 0, now, day > ST_FRZ ? init : null);
  if (out.ok) runAttach(out, ent);
  const res = json(req, out, out.ok ? 200 : out.err === 'auth' || out.err === 'login' ? 401 : out.err === 'noent' ? 404 : 400); res.gj = out.ok ? (out.again ? 'again' : 'new') : out.err; return res;
}
/* 진짜 차트를 내줄 때는 그 차트의 이야기(sc: 제목, 결과 글, 그날 뉴스, 주제 묶음 th)도 같이 줘요(12/27, 서버 16판).
   깔린 앱과 열어 둔 창은 만들 때 들어 있던 사건 차트만 알아서, 그 뒤에 넣은 차트가 나온 날에는 판을 끝내지 못했어요 */
function pinPub(ent) {
  const { ch, ...pub } = ent, sc = SC.get(ent.id);
  return sc ? { ...pub, sc: { ...sc, th: stThemeIdx()[sc.id] || '' } } : pub;
}
/* 판 하루치씩(12/21, 서버 11판): 12/25부터(ST_FRZ 뒤) 진입한 판은 끝날 때까지 진짜 차트를 안 주고, 가린 차트를 받은 캔들 수(k)만큼만 줘요 */
function runAttach(out, ent) {
  if (!out.run) { out.pin = pinPub(ent); return out; }   // 12/24까지(공개 일정) 진입: 예전처럼 진짜 차트
  Object.assign(out.run, runOut(ent, out.run.k));
  if (out.run.fin) out.pin = pinPub(ent);   // 끝난 판(관망 포함): 정체와 '그 뒤'까지
  return out;
}
async function stepPost(req, env) {
  const b = await readBody(req, 16384); if (!b) return bad(req, 'json');
  const now = Date.now(), day = +b.day, dev = DEVRE.test(String(b.dev || '')) ? String(b.dev) : '', tok = tokIn(b), kc = +b.k, end = b.end === 1;
  if (!Number.isInteger(day) || day <= ST_FRZ) return bad(req, 'day');
  if (dayWhy(day, now, false) === 'day') return bad(req, 'day');   // 앞날만 막아요(새벽 3시에 순위표가 닫혀도 하던 판은 끝내서 결과를 볼 수 있게)
  if (!Number.isInteger(kc) || kc < 0 || kc > P) return bad(req, 'k');
  const ent = await pinFor(env, day); if (!ent) return json(req, { ok: false, err: 'none' }, 404);
  const { ch, ...pub } = ent;
  const out = await rank(env).step(day, tok, dev, kc, cleanActs(b.acts), end, now, pub);
  if (out.ok) runAttach(out, ent);
  const st = out.ok ? 200 : out.err === 'auth' || out.err === 'login' ? 401 : out.err === 'noent' ? 404 : out.err === 'acts' ? 409 : 400;
  const res = json(req, out, st, { 'cache-control': 'no-store' }); res.gj = out.ok ? (out.run && out.run.fin ? 'fin' : 'ok') : String(out.err || 'x'); return res;
}
/* GET /v1/pin: 그날의 오늘의 차트(지난 날·오늘만). 한 번 정한 날은 바뀌지 않아서 Cloudflare 캐시에도 넣어 둬요 */
async function pinView(req, env, url) {
  const C = typeof caches !== 'undefined' && caches.default, hdr = age => ({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=' + age, ...cors(req) });
  if (url.searchParams.has('recent')) {
    const today = kst(Date.now()), y = addDay(today, -1);
    try { await pinSeedAll(env); await pinFor(env, y); } catch (e) { console.error('pin recent: ' + e.message); }   // 12/15~12/24를 옮겨 두고 어제까지 정해 둬요(지난 날이라 괜찮아요)
    const R = rank(env), open0 = LIVE(y) ? y : today, days = (await R.pinRecent(addDay(today, -RECENT), y)).filter(([d]) => !LIVE(d)), seen = await R.pinSeen(open0);   // 순위표가 열린 날(새벽 3시 전의 어제)은 빼요: 아직 그 판을 안 한 사람이 정체를 알게 돼요
    return json(req, { ok: true, today, days, seen }, 200, { 'cache-control': 'public, max-age=600' });
  }
  const day = +url.searchParams.get('day');
  if (!Number.isInteger(day) || !(day > 20200101 && day < 21000101)) return bad(req, 'day');
  if (!pinOpen(day)) return json(req, { ok: false, err: 'future' }, 403);   // 앞날 차트는 누구에게도 안 줘요
  if (day < ST.DAY0) return json(req, { ok: false, err: 'none' }, 404);
  const lv = LIVE(day), key = C ? new Request('https://api.gukjang.net/__pin?d=' + day + (lv ? '&m=1' : '') + '&v=' + VERSION) : null, age = lv ? 300 : day < kst(Date.now()) ? 86400 : 900;
  if (key) { try { const h = await C.match(key); if (h) return new Response(await h.text(), { status: 200, headers: hdr(age) }); } catch (e) {} }
  const ent = await pinFor(env, day);
  if (!ent) return json(req, { ok: false, err: 'none' }, 404, { 'cache-control': 'public, max-age=60' });
  const body = JSON.stringify(lv ? { ok: true, mask: pinMask(ent) } : { ok: true, pin: pinPub(ent) });   // 열린 날은 가린 차트만
  if (key) { try { await C.put(key, new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=86400' } })); } catch (e) {} }
  return new Response(body, { status: 200, headers: hdr(age) });
}
async function selftest(req, env) {   // 배포 뒤 깃허브 Actions가 불러서 게임과 같은 값이 나오는지 봐요
  const sc = SC.get('covid_ss') || SCEN[0], { s, e } = await chart(env, sc);
  const a = stSim(s, e, 1, 5, []), b = stSim(s, e, -1, 10, [{ k: 3, t: 0.5, a: 'h' }, { k: 8, t: 0.25, a: 'x' }]);
  const sl = await scenList(env), today = kst(Date.now()), pin = {};
  for (const d of [addDay(today, -1), today]) { let x = null; try { x = await pinFor(env, d); if (x) pinMask(x); } catch (e) { x = null; console.error('pin ' + d + ': ' + e.message); } pin[d] = !!x; }   // 차트 이름은 안 보여요(누구나 여는 주소)
  const tp = pin[today] ? await pinFor(env, today) : null, fut = pinOpen(addDay(today, 1));   // fut: 내일 차트를 벌써 내주는지(자정 2분 전부터만 true)
  let pin_ok = null;   // 오늘 고정 구간과 지금 시세 파일의 같은 차트가 똑같이 정산되는지(수정주가로 시세가 바뀌면 false일 수 있어요. 그래도 그날은 고정 구간으로 정산해요)
  if (tp) { const P1 = tp.ch, P2 = await chart(env, SC.get(tp.id)), A = [{ k: 3, t: 0.5, a: 'h' }, { k: 8, t: 0.25, a: 'x' }]; pin_ok = [[1, 2, []], [-1, 5, A]].every(([d, l, x]) => JSON.stringify(stSim(P1.s, P1.e, d, l, x)) === JSON.stringify(stSim(P2.s, P2.e, d, l, x))); }
  return json(req, { ok: true, v: VERSION, scen: sc.id, n: s.n, e, a, b, today, scen_n: sl.length, pin, pin_ok, fut, plan: tp ? (tp.day > ST_FRZ ? 'server' : 'site') : null, nn: stNnBad('개미왕') === '' && stNnBad('관리자') === 'word', auth: provList(env), ad: await authDiag(env, Date.now()), tk: await rank(env).authSelf().catch(() => 'wait'), rk: await rank(env).rkDiag().catch(() => ({ err: 'wait' })) });   // auth: 켜진 로그인, ad: 비밀 값 모양 확인(값은 안 보여요), tk: 토큰 서명·확인   // 막 올린 직후 순위 저장소가 예전 코드면 잠깐 'wait'
}

function tick(env, ctx, k) {
  const t = kst(Date.now());
  if (MEM.tkDay !== t) { MEM.tkDay = t; MEM.tkN = 0; }
  if (++MEM.tkN > 300 || !ctx || !ctx.waitUntil) return;
  ctx.waitUntil(rank(env).tick(k).catch(() => {}));
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), o = req.headers.get('origin') || '', chk = url.searchParams.has('chk');   // chk: 배포 뒤 점검 요청(진단 집계에서 빼요)
    if (req.method === 'OPTIONS') {
      if (url.pathname === '/v1/daily' && !chk) tick(env, ctx, 'u:pf:' + ocat(o));
      return new Response(null, { status: 204, headers: cors(req) });
    }
    if (url.pathname === '/v1/nick' && req.method === 'POST') {   // 순위표 올리기와 같게, 게임·앱·내 컴퓨터 주소에서만 받아요
      if (o && !okOrigin(o)) return json(req, { ok: false, err: 'origin' }, 403);
      try { const res = await nickPost(req, env); if (!chk) tick(env, ctx, 'u:nn:' + String(res.gj || res.status).slice(0, 12)); return res; }
      catch (e) { return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500); }
    }
    if (url.pathname === '/v1/entry' && req.method === 'POST') {   // 오늘의 차트 진입: 게임·앱·내 컴퓨터 주소에서만
      if (o && !okOrigin(o)) return json(req, { ok: false, err: 'origin' }, 403);
      try { const res = await entryPost(req, env); if (!chk) tick(env, ctx, 'u:en:' + String(res.gj || res.status).slice(0, 10)); return res; }
      catch (e) { return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500); }
    }
    if (url.pathname === '/v1/step' && req.method === 'POST') {   // 판 하루치씩: 게임·앱·내 컴퓨터 주소에서만
      if (o && !okOrigin(o)) return json(req, { ok: false, err: 'origin' }, 403);
      try { const res = await stepPost(req, env); if (!chk && res.gj !== 'ok') tick(env, ctx, 'u:sp:' + String(res.gj || res.status).slice(0, 10)); return res; }   // 캔들마다 세지 않고 끝난 판·오류만
      catch (e) { return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500); }
    }
    if (url.pathname === '/v1/reset' && req.method === 'POST') {   // 계정 초기화: 게임·앱·내 컴퓨터 주소에서만
      if (o && !okOrigin(o)) return json(req, { ok: false, err: 'origin' }, 403);
      try { const res = await resetPost(req, env); if (!chk) tick(env, ctx, 'u:rs:' + String(res.gj || res.status).slice(0, 10)); return res; }
      catch (e) { return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500); }
    }
    if (url.pathname === '/v1/auth/unlink' && req.method === 'POST') {   // 서비스 쪽 연결까지 끊는 초기화·지우기: 게임·앱·내 컴퓨터 주소에서만
      if (o && !okOrigin(o)) return json(req, { ok: false, err: 'origin' }, 403);
      try { const res = await unlinkPost(req, env, url); if (!chk) tick(env, ctx, 'u:ul:' + String(res.gj || res.status).slice(0, 10)); return res; }
      catch (e) { return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500); }
    }
    if (req.method === 'POST' && /^\/v1\/(auth\/(claim|bonus|delete|why|fresh)|save|load|friends)$/.test(url.pathname)) {   // 계정: 게임·앱·내 컴퓨터 주소에서만
      if (o && !okOrigin(o)) return json(req, { ok: false, err: 'origin' }, 403);
      try {
        const res = url.pathname === '/v1/auth/claim' ? await authClaim(req, env) : await acctPost(req, env, url.pathname.split('/').pop());
        if (!chk) tick(env, ctx, 'u:au:' + url.pathname.split('/').pop() + ':' + String(res.gj || res.status).slice(0, 10));
        return res;
      } catch (e) { return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500); }
    }
    if (req.method === 'POST' && (url.pathname === '/v1/auth/app/start' || url.pathname === '/v1/auth/app/apple')) {   // 앱의 Apple 로그인
      if (o && !okOrigin(o)) return json(req, { ok: false, err: 'origin' }, 403);
      try { return url.pathname.endsWith('/start') ? await appStart(req, env) : await appApple(req, env, url); }
      catch (e) { return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500); }
    }
    if (url.pathname === '/v1/daily' && req.method === 'POST') {
      let res;
      if (o && !okOrigin(o)) { res = json(req, { ok: false, err: 'origin' }, 403); res.gj = 'origin'; }   // 다른 사이트가 방문자 브라우저로 결과를 올리지 못하게 해요(게임·앱·내 컴퓨터 주소만)
      else { try { res = await submit(req, env); } catch (e) { res = json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500); res.gj = 'server'; } }
      if (!chk && res.gj !== 'dry') tick(env, ctx, 'u:rk:' + ocat(o) + ':' + String(res.gj || res.status).slice(0, 20));
      return res;
    }
    try {
      if (url.pathname === '/health') return json(req, { ok: true, v: VERSION });
      if (url.pathname === '/v1/selftest') return await selftest(req, env);
      if (url.pathname === '/v1/daily' && req.method === 'GET') return await view(req, env, url);
      if (url.pathname === '/v1/pin' && req.method === 'GET') return await pinView(req, env, url);
      if (url.pathname === '/v1/season' && req.method === 'GET') return await season(req, env, url);
      if (url.pathname === '/v1/ops' && req.method === 'POST') return await opsPost(req, env);
      if (url.pathname === '/v1/stats' && req.method === 'GET') return await stats(req, env, url);
      if (url.pathname === '/v1/nick-block' && req.method === 'POST') return await nickBlock(req, env);
      if (url.pathname === '/v1/auth/cfg' && req.method === 'GET') return json(req, { ok: true, on: provList(env), app: appList(env) }, 200, { 'cache-control': 'public, max-age=60' });   // app: 아이폰 앱에 보여 줄 로그인(12/22)
      if (url.pathname === '/v1/auth/start' && req.method === 'GET') return await authStart(req, env, url);
      const cb = url.pathname.match(/^\/v1\/auth\/cb\/(google|kakao|apple|test)$/);
      if (cb && (req.method === 'GET' || req.method === 'POST')) return await authCb(req, env, url, cb[1]);
      return json(req, { ok: false, err: 'not found' }, 404);
    } catch (e) {
      return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500);
    }
  }
};

/* 순위 저장소: 하나만 두고(모든 요청이 한 곳으로), 날짜·차트별 순위는 메모리에 정렬해 둬서 읽기 비용이 거의 없어요 */
const insDesc = (A, v) => { let lo = 0, hi = A.length; while (lo < hi) { const m = (lo + hi) >> 1; if (A[m] >= v) lo = m + 1; else hi = m; } A.splice(lo, 0, v); };   // 큰 값부터, 같은 값이면 먼저 온 것 뒤에
const topIn = (T, x, k) => { if (T.length < 10 || x[k] > T[T.length - 1][k]) { T.push(x); T.sort((a, b) => b[k] - a[k]); if (T.length > 10) T.length = 10; } };   // 정렬이 안정적이라 같은 값이면 먼저 낸 사람이 위
const above = (R, v) => { let lo = 0, hi = R.length; while (lo < hi) { const m = (lo + hi) >> 1; if (R[m] > v) lo = m + 1; else hi = m; } return lo; };   // 나보다 높은 사람 수
const atOrAbove = (R, v) => { let lo = 0, hi = R.length; while (lo < hi) { const m = (lo + hi) >> 1; if (R[m] >= v) lo = m + 1; else hi = m; } return lo; };
/* 순위표는 둘이에요(12/20): 수익률(배율 포함, 예전부터 있던 순위)과 1배 기준 수익률(수익률 ÷ 배율 = 같은 때 들어가 같은 때 나왔을 때 1배라면 낸 수익률).
   강제청산은 -100% ÷ 배율이라, 큰 배율로 청산되면 그 배율이 버틴 만큼만 잃은 걸로 쳐요 */
const roiOne = r => (r.dir && r.roi != null ? r.roi / (r.lev || 1) : null);
function add(g, r) {
  const roi1 = roiOne(r);
  g.devs.set(r.dev, { roi: r.roi, roi1, nick: r.nick, ttl: r.ttl || '', dir: r.dir, lev: r.lev, liq: !!r.liq });
  g.dir[r.dir] = (g.dir[r.dir] || 0) + 1;
  if (!r.dir) return;
  g.lev[r.lev] = (g.lev[r.lev] || 0) + 1; if (r.liq) g.liq++;
  insDesc(g.rois, r.roi); insDesc(g.rois1, roi1);
  const x = { nick: r.nick, ttl: r.ttl || '', dir: r.dir, lev: r.lev, roi: r.roi, roi1, liq: !!r.liq };
  topIn(g.top, x, 'roi'); topIn(g.top1, x, 'roi1');
}
/* 그날 결과 → 시즌 점수(두 순위표 따로). 같은 기기가 그날 여러 차트에 있으면(드문 경우) 순위표마다 높은 점수 하나만 */
function ptsOf(g, out) {
  const R = g.rois, R1 = g.rois1, n = R.length;
  for (const [dev, x] of g.devs) {
    let p = 10, p1 = 10;
    if (x.dir && n && x.roi != null) {
      const a = above(R, x.roi), c = atOrAbove(R, x.roi); p = stSeaPts(n - c, c - a, n);
      const a1 = above(R1, x.roi1), c1 = atOrAbove(R1, x.roi1); p1 = stSeaPts(n - c1, c1 - a1, n);
    }
    const o = out.get(dev);
    if (!o) out.set(dev, { p, p1, nick: x.nick, ttl: x.ttl || '' });
    else { if (p > o.p) o.p = p; if (p1 > o.p1) o.p1 = p1; }
  }
  return out;
}
const EDGES = [-0.5, -0.2, 0, 0.2, 0.5, 1];   // 수익률 분포 칸: -50% 아래, -50~-20, -20~0, 0~20, 20~50, 50~100, 100% 이상
const EDGES1 = [-0.2, -0.1, 0, 0.1, 0.2, 0.5];   // 1배 기준 분포 칸: -20% 아래, -20~-10, -10~0, 0~10, 10~20, 20~50, 50% 이상
const histOf = (R, E) => { const h = new Array(E.length + 1).fill(0); for (const x of R) { let j = 0; while (j < E.length && x >= E[j]) j++; h[j]++; } return h; };
function board(g, dev) {
  const n = g.rois.length;
  const o = { ok: true, n: g.devs.size, ranked: n, dir: { long: g.dir[1] || 0, short: g.dir[-1] || 0, watch: g.dir[0] || 0 }, lev: g.lev, liq: g.liq, med: n ? g.rois[n >> 1] : null, edges: EDGES, hist: histOf(g.rois, EDGES), top: g.top,
    one: { med: n ? g.rois1[n >> 1] : null, edges: EDGES1, hist: histOf(g.rois1, EDGES1), top: g.top1 } };
  const me = dev ? g.devs.get(dev) : null;
  if (me) {
    o.me = { nick: me.nick, ttl: me.ttl, roi: me.roi, roi1: me.roi1, dir: me.dir, lev: me.lev, liq: me.liq };
    if (me.dir) { o.me.rank = above(g.rois, me.roi) + 1; o.me.rank1 = above(g.rois1, me.roi1) + 1; }
  }
  return o;
}
export class Rank extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS sub (day INTEGER NOT NULL, scen TEXT NOT NULL, dev TEXT NOT NULL, nick TEXT NOT NULL, dir INTEGER NOT NULL, lev INTEGER NOT NULL, roi REAL, liq INTEGER NOT NULL, half INTEGER NOT NULL, auto TEXT, t INTEGER NOT NULL, PRIMARY KEY (day, scen, dev))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS lim (day INTEGER NOT NULL, ip TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, ip))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    if (+(this.meta('schema') || 1) < 2) {   // 2: 칭호(ttl) 칸 (12/18)
      try { this.sql.exec("ALTER TABLE sub ADD COLUMN ttl TEXT NOT NULL DEFAULT ''"); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
      this.meta('schema', 2);
    }
    this.sql.exec('CREATE TABLE IF NOT EXISTS spts (m INTEGER NOT NULL, dev TEXT NOT NULL, nick TEXT NOT NULL, ttl TEXT NOT NULL, pts INTEGER NOT NULL, p1 INTEGER NOT NULL DEFAULT 0, days INTEGER NOT NULL, last INTEGER NOT NULL, PRIMARY KEY (m, dev))');   // 월 시즌 점수 (끝난 날만 더해 둠). pts 수익률 순위표, p1 1배 기준 순위표
    if (+(this.meta('schema') || 1) < 3) {   // 3: 1배 기준 시즌 점수 칸 (12/20). 남아 있는 결과(35일)로 시즌 점수를 처음부터 다시 더해요(시즌은 12/18부터라 빠지는 날이 없어요)
      try { this.sql.exec('ALTER TABLE spts ADD COLUMN p1 INTEGER NOT NULL DEFAULT 0'); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
      this.sql.exec('DELETE FROM spts'); this.sql.exec("DELETE FROM meta WHERE k = 'sfin'");
      this.meta('schema', 3);
    }
    this.sql.exec('CREATE TABLE IF NOT EXISTS ops (day INTEGER PRIMARY KEY, c TEXT NOT NULL)');   // 운영 통계: 날짜별 항목 합계(JSON) 한 줄
    this.sql.exec('CREATE TABLE IF NOT EXISTS nick (k TEXT PRIMARY KEY, dev TEXT NOT NULL UNIQUE, nick TEXT NOT NULL, auto TEXT NOT NULL, c INTEGER NOT NULL, t INTEGER NOT NULL)');   // 직접 정한 닉네임: k는 겹침 확인용 소문자, auto는 막으면 돌아갈 자동 닉네임, c 정한 때, t 마지막으로 쓴 때
    this.sql.exec('CREATE TABLE IF NOT EXISTS nblock (k TEXT PRIMARY KEY, t INTEGER NOT NULL)');   // 운영자가 막은 이름
    this.sql.exec('CREATE INDEX IF NOT EXISTS sub_dev ON sub (dev)');   // 이름을 바꿀 때 그 기기의 결과만 찾아요
    this.sql.exec('CREATE INDEX IF NOT EXISTS spts_dev ON spts (dev)');
    /* 4: 계정 (12/20). auto: 처음 연결한 기기의 자동 닉네임(계정 닉네임이 기기마다 바뀌지 않게), tv: 토큰 판(올리면 예전 토큰이 다 막혀요),
       bonus: 연결 보상을 받았는지, svn·svt·sv·sum: 서버에 맡긴 게임 기록(판 번호, 시각, 내용, 요약) */
    this.sql.exec('CREATE TABLE IF NOT EXISTS acct (id TEXT PRIMARY KEY, p TEXT NOT NULL, c INTEGER NOT NULL, t INTEGER NOT NULL, tv INTEGER NOT NULL DEFAULT 1, auto TEXT, bonus INTEGER NOT NULL DEFAULT 0, svn INTEGER NOT NULL DEFAULT 0, svt INTEGER NOT NULL DEFAULT 0, sv TEXT, sum TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS acode (code TEXT PRIMARY KEY, acct TEXT NOT NULL, p TEXT NOT NULL, cs TEXT NOT NULL, t INTEGER NOT NULL)');   // 로그인에서 돌아올 때 게임에 건네는 한 번 쓰는 코드(10분)
    if (+(this.meta('schema') || 1) < 4) this.meta('schema', 4);
    /* 5: 친구 (12/20). fcode: 계정마다 친구 코드 하나, friend: 서로 맺은 사이를 양쪽 방향으로 한 줄씩(a가 b를 친구로 봐요) */
    this.sql.exec('CREATE TABLE IF NOT EXISTS fcode (acct TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, t INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS friend (a TEXT NOT NULL, b TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (a, b))');
    this.sql.exec('CREATE INDEX IF NOT EXISTS friend_b ON friend (b)');
    if (+(this.meta('schema') || 1) < 5) this.meta('schema', 5);
    /* 6: 계정 초기화 (12/20). wipe: 초기화한 계정 번호와 그날(2일 뒤 지워요). 그날까지의 오늘의 차트는 그 계정으로 다시 받지 않아요(미리 보고 다시 하기 막기) */
    this.sql.exec('CREATE TABLE IF NOT EXISTS wipe (acct TEXT PRIMARY KEY, day INTEGER NOT NULL, t INTEGER NOT NULL)');
    if (+(this.meta('schema') || 1) < 6) this.meta('schema', 6);
    /* 7: 같은 기기 규칙 (12/20). dday: 그날 그 기기를 쓴 계정(s 1이면 그 계정이 그날 순위표에 결과를 냈어요), dx: 같은 기기 규칙으로 순위표에서 뺀 계정과 날. 사흘 뒤 지워요 */
    this.sql.exec('CREATE TABLE IF NOT EXISTS dday (day INTEGER NOT NULL, dev TEXT NOT NULL, acct TEXT NOT NULL, s INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL, PRIMARY KEY (day, dev, acct))');
    this.sql.exec('CREATE INDEX IF NOT EXISTS dday_acct ON dday (day, acct)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS dx (day INTEGER NOT NULL, acct TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (day, acct))');
    if (+(this.meta('schema') || 1) < 7) this.meta('schema', 7);
    /* 8: 오늘의 차트 일정 (12/21). pin: 날마다 차트(id), 새 차트가 처음 나온 날(nw), 이달의 주제 묶음(th), 플레이·정산 구간(j, 400일 뒤 지워요).
       날과 차트는 계속 둬요(다음 날을 정할 때 '언제 나왔는지'를 봐요). 12/25부터는 비밀 값(meta pkey)으로 정한 차트예요 */
    this.sql.exec("CREATE TABLE IF NOT EXISTS pin (day INTEGER PRIMARY KEY, id TEXT NOT NULL, nw INTEGER NOT NULL DEFAULT 0, th TEXT NOT NULL DEFAULT '', j TEXT, t INTEGER NOT NULL)");
    if (+(this.meta('schema') || 1) < 8) this.meta('schema', 8);
    /* 9: 초기화 표시 (12/21). rst: 초기화한 계정 번호와 그 시각. 그 전에 받은 토큰을 가진 다른 기기가 물으면(/v1/auth/why) '초기화했음'을 알려서 그 기기도 처음부터 시작해요. 토큰이 400일까지라 400일 뒤 지워요 */
    this.sql.exec('CREATE TABLE IF NOT EXISTS rst (acct TEXT PRIMARY KEY, t INTEGER NOT NULL)');
    if (+(this.meta('schema') || 1) < 9) this.meta('schema', 9);
    /* 10: 오늘의 차트 진입 (12/21). ent: 그날 계정(로그인이 꺼졌으면 기기)이 처음 적은 방향·배율과 시각. 결과는 이것과 같아야 받고, 같은 기기 규칙은 먼저 진입한 계정으로 정해요. 초기화·지우기를 해도 사흘 남겨요(같은 날 다시 하기 막기) */
    this.sql.exec('CREATE TABLE IF NOT EXISTS ent (day INTEGER NOT NULL, who TEXT NOT NULL, dir INTEGER NOT NULL, lev INTEGER NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (day, who))');
    if (+(this.meta('schema') || 1) < 10) this.meta('schema', 10);
    /* 11: 판 하루치씩 (12/21). ent에 받은 캔들 수(k), 매매 기록(acts), 끝났는지(fin), 서버 정산(res)을 더해요. 진입 기록과 같이 사흘 뒤 지워요 */
    if (+(this.meta('schema') || 1) < 11) {
      const cols = new Set(this.sql.exec('PRAGMA table_info(ent)').toArray().map(r => r.name));
      if (!cols.has('k')) this.sql.exec('ALTER TABLE ent ADD COLUMN k INTEGER NOT NULL DEFAULT 0');
      if (!cols.has('acts')) this.sql.exec("ALTER TABLE ent ADD COLUMN acts TEXT NOT NULL DEFAULT '[]'");
      if (!cols.has('fin')) this.sql.exec('ALTER TABLE ent ADD COLUMN fin INTEGER NOT NULL DEFAULT 0');
      if (!cols.has('res')) this.sql.exec('ALTER TABLE ent ADD COLUMN res TEXT');
      this.meta('schema', 11);
    }
    /* 12: 초기화 뒤 다시 하는 판 (12/21). ent.ta: 계정을 초기화한 뒤 그 판을 처음부터 다시 연 시각. 진입 시각 t는 같은 기기 규칙에 그대로 둬요 */
    if (+(this.meta('schema') || 1) < 12) {
      const cols = new Set(this.sql.exec('PRAGMA table_info(ent)').toArray().map(r => r.name));
      if (!cols.has('ta')) this.sql.exec('ALTER TABLE ent ADD COLUMN ta INTEGER NOT NULL DEFAULT 0');
      this.meta('schema', 12);
    }
    /* 13: 기기 초기화 기록 (12/21). dres: 초기화한 기기 번호(익명, 초기화 전 것과 새 것)와 그 시각. 그 기기가 초기화 전부터 있던 계정을 연동하면 서버 기록을 말없이 내주지 않아요 */
    this.sql.exec('CREATE TABLE IF NOT EXISTS dres (dev TEXT PRIMARY KEY, t INTEGER NOT NULL)');
    if (+(this.meta('schema') || 1) < 13) this.meta('schema', 13);
    /* 14: 초기화한 기기에서 쓰던 계정 (12/21). dres.acs: 초기화할 때 그 기기에서 쓰던 계정들(JSON 배열). 다시 연동하면 묻지 않고 처음부터. dres.ok: 이미 처리한 계정들 */
    if (+(this.meta('schema') || 1) < 14) {
      const cols = new Set(this.sql.exec('PRAGMA table_info(dres)').toArray().map(r => r.name));
      if (!cols.has('acs')) this.sql.exec("ALTER TABLE dres ADD COLUMN acs TEXT NOT NULL DEFAULT '[]'");
      if (!cols.has('ok')) this.sql.exec("ALTER TABLE dres ADD COLUMN ok TEXT NOT NULL DEFAULT '[]'");
      this.meta('schema', 14);
    }
    this.G = new Map(); this.DS = new Map(); this.SL = new Map(); this.SM = new Map(); this.OPC = new Map(); this.FL = new Map(); this.ver = 0;
  }
  meta(k, v) {
    if (v === undefined) { const r = this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray(); return r.length ? r[0].v : null; }
    this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, String(v));
  }
  salt() {
    if (!this._salt) { let v = this.meta('salt'); if (!v) { v = hex(crypto.getRandomValues(new Uint8Array(16))); this.meta('salt', v); } this._salt = v; }
    return this._salt;
  }
  async ipKey(day, ip) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(this.salt() + '|' + day + '|' + ip)))).slice(0, 24); }
  group(day, scen) {
    const key = day + '|' + scen; let g = this.G.get(key);
    if (!g) {
      g = { rois: [], rois1: [], dir: {}, lev: {}, liq: 0, top: [], top1: [], devs: new Map() };
      for (const r of this.sql.exec('SELECT dev, nick, ttl, dir, lev, roi, liq FROM sub WHERE day = ? AND scen = ? ORDER BY t', day, scen)) add(g, r);
      this.G.set(key, g);
      while (this.G.size > 8) this.G.delete(this.G.keys().next().value);
    }
    return g;
  }
  clean() {   // 하루 한 번: 35일 지난 결과, 이틀 지난 횟수 기록을 지워요
    const today = kst(Date.now()); if (this._clean === today) return; this._clean = today;
    if (this.meta('clean') === String(today)) return; this.meta('clean', today);
    try { this.fold(); } catch (e) { console.log('fold', String((e && e.message) || e)); }   // 지우기 전에 끝난 날의 시즌 점수부터 더해 둬요(실패해도 순위표 올리기는 계속)
    this.sql.exec('DELETE FROM sub WHERE day < ?', kst(Date.now() - KEEP * DAY));
    this.sql.exec('DELETE FROM lim WHERE day < ?', kst(Date.now() - 2 * DAY));
    this.sql.exec('DELETE FROM spts WHERE m < ?', prevMon(monOf(today)));   // 시즌 점수는 지난달까지만
    this.sql.exec('DELETE FROM ops WHERE day < ?', kst(Date.now() - OPSKEEP * DAY));
    this.sql.exec('DELETE FROM nick WHERE t < ? AND dev NOT LIKE ?', Date.now() - KEEP * DAY, 'u%');   // 35일 동안 안 쓴 기기 이름은 풀어요(계정 이름은 계정이 있는 동안 둬요)
    this.sql.exec('DELETE FROM acode WHERE t < ?', Date.now() - 3600e3);
    this.sql.exec('DELETE FROM wipe WHERE day < ?', kst(Date.now() - 2 * DAY));   // 초기화 표시는 2일만
    this.sql.exec('DELETE FROM rst WHERE t < ?', Date.now() - TOKMAX);
    this.sql.exec('DELETE FROM dres WHERE t < ?', Date.now() - ACCKEEP * DAY);   // 기기 초기화 기록은 400일
    this.sql.exec('DELETE FROM ent WHERE day < ?', kst(Date.now() - 3 * DAY));   // 진입 기록은 사흘만   // 다른 기기에 알릴 초기화 표시는 토큰이 끝나는 400일까지
    this.sql.exec('DELETE FROM dday WHERE day < ?', kst(Date.now() - 3 * DAY)); this.sql.exec('DELETE FROM dx WHERE day < ?', kst(Date.now() - 3 * DAY));   // 같은 기기 기록은 사흘만
    this.sql.exec('UPDATE pin SET j = NULL WHERE day < ? AND j IS NOT NULL', kst(Date.now() - PINKEEP * DAY));   // 오늘의 차트 구간은 400일만(날과 차트 이름은 남겨요)
    for (const r of this.sql.exec('SELECT id FROM acct WHERE t < ?', Date.now() - ACCKEEP * DAY).toArray()) this.acctDel(r.id);   // 400일 동안 안 쓴 계정
  }
  /* ---------- 월 시즌 ---------- */
  scensOf(d) {   // 그날 결과가 있는 차트들 (보통 오늘의 차트 하나)
    let s = this.DS.get(d);
    if (!s) { s = new Set(this.sql.exec('SELECT DISTINCT scen FROM sub WHERE day = ?', d).toArray().map(r => r.scen)); this.DS.set(d, s); while (this.DS.size > 6) this.DS.delete(this.DS.keys().next().value); }
    return s;
  }
  dayPts(d) { const out = new Map(); for (const sc of this.scensOf(d)) ptsOf(this.group(d, sc), out); return out; }
  sfin() { return +(this.meta('sfin') || 0) || addDay(ST.S0, -1); }   // 시즌 점수에 더한 마지막 날
  fold() {   // 결과가 더 올라올 수 없는 날(오늘 - 2일까지)을 시즌 점수 표에 한 번씩 더해요
    const lim = kst(Date.now() - 2 * DAY); let f = this.sfin();
    if (f >= lim) return;
    if (kNum(lim) - kNum(f) > KEEP + 2) f = addDay(lim, -(KEEP + 1));   // 오래 쉬었으면 결과가 남아 있는 날부터
    while (f < lim) {
      const d = addDay(f, 1), m = monOf(d), P = this.dayPts(d);
      this.ctx.storage.transactionSync(() => {
        for (const [dev, x] of P) this.sql.exec('INSERT INTO spts (m, dev, nick, ttl, pts, p1, days, last) VALUES (?, ?, ?, ?, ?, ?, 1, ?) ON CONFLICT (m, dev) DO UPDATE SET pts = pts + excluded.pts, p1 = p1 + excluded.p1, days = days + 1, nick = excluded.nick, ttl = excluded.ttl, last = excluded.last', m, dev, x.nick, x.ttl, x.p, x.p1, d);
        this.meta('sfin', d);
      });
      f = d;
    }
  }
  seaL(m) {   // 그 달 시즌 순위(두 순위표). 기억해 두고, 새 결과가 들어오면(ver) 다시 세요
    this.fold();
    const sf = this.sfin(), last = lastDay(m), fin = sf >= last, key = sf + '|' + (fin ? 0 : this.ver);
    let L = this.SL.get(m);
    if (!L || L.key !== key) {
      const T = new Map(), mk = m + '|' + sf;
      let rows = this.SM.get(mk);
      if (!rows) { rows = this.sql.exec('SELECT dev, nick, ttl, pts, p1, days FROM spts WHERE m = ?', m).toArray(); this.SM.set(mk, rows); while (this.SM.size > 3) this.SM.delete(this.SM.keys().next().value); }
      for (const r of rows) T.set(r.dev, { nick: r.nick, ttl: r.ttl, pts: r.pts, p1: r.p1, days: r.days, f: r.pts, f1: r.p1 });   // f·f1: 끝난 날만 더한 점수(더는 안 바뀌어요). 게임은 이걸로 시즌 등급 칭호를 줘요
      if (!fin) {   // 아직 결과가 올라오는 날(어제·오늘)은 메모리의 순위로 바로 더해요
        const end = Math.min(last, kst(Date.now() + DAY));
        for (let d = addDay(Math.max(sf, addDay(m * 100 + 1, -1)), 1); d <= end; d = addDay(d, 1)) {
          for (const [dv, x] of this.dayPts(d)) { const t = T.get(dv); if (t) { t.pts += x.p; t.p1 += x.p1; t.days++; t.nick = x.nick; t.ttl = x.ttl; } else T.set(dv, { nick: x.nick, ttl: x.ttl, pts: x.p, p1: x.p1, days: 1, f: 0, f1: 0 }); }
        }
      }
      const nm = (a, b) => (a.nick < b.nick ? -1 : a.nick > b.nick ? 1 : 0);
      const all = [...T].map(([dv, x]) => Object.assign({ dev: dv }, x));
      const arr = all.slice().sort((a, b) => b.pts - a.pts || b.days - a.days || nm(a, b)), arr1 = all.slice().sort((a, b) => b.p1 - a.p1 || b.days - a.days || nm(a, b));
      L = { key, arr, arr1, idx: new Map(arr.map((x, i) => [x.dev, i])), idx1: new Map(arr1.map((x, i) => [x.dev, i])) };
      this.SL.set(m, L); while (this.SL.size > 2) this.SL.delete(this.SL.keys().next().value);
    }
    L.fin = fin;
    return L;
  }
  season(m, dev) {
    const L = this.seaL(m), fin = L.fin, last = lastDay(m);
    const A = L.arr, B = L.arr1, n = A.length;
    const rkIn = (X, k, i) => { let a = 0, b = i; while (a < b) { const q = (a + b) >> 1; if (X[q][k] > X[i][k]) a = q + 1; else b = q; } return a + 1; };   // 점수가 같으면 같은 순위
    const o = { ok: true, m, final: fin, n, from: m === SEA_M0 ? ST.S0 : m * 100 + 1, to: last, days: stSeaDays(m), tiers: stTierPts(m),
      top: A.slice(0, 10).map((x, i) => ({ rank: rkIn(A, 'pts', i), nick: x.nick, ttl: x.ttl, pts: x.pts, days: x.days })),
      one: { top: B.slice(0, 10).map((x, i) => ({ rank: rkIn(B, 'p1', i), nick: x.nick, ttl: x.ttl, pts: x.p1, days: x.days })) } };
    const i = dev ? L.idx.get(dev) : undefined;
    if (i !== undefined) {
      const x = A[i], r = rkIn(A, 'pts', i), r1 = rkIn(B, 'p1', L.idx1.get(dev));
      o.me = { rank: r, nick: x.nick, ttl: x.ttl, pts: x.pts, days: x.days, f: x.f, rank1: r1, p1: x.p1, f1: x.f1,
        t: fin && n >= 10 && r <= Math.ceil(n * 0.1),   // 예전 게임용(시즌 상위 10%)
        ms: fin && stMaster(x.pts, m, r, n), ms1: fin && stMaster(x.p1, m, r1, n) };   // 마스터: 끝난 시즌에서 다이아 + 상위 1%
    }
    return o;
  }
  /* ---------- 운영 통계 ---------- */
  ops(day, plat, first, gap, c, ip, age) {
    const t = kst(Date.now());
    if (!this.OPL || this.OPL.day !== t) this.OPL = { day: t, m: new Map() };   // IP별 하루 횟수 상한(메모리에서만 세고 저장하지 않아요)
    const k0 = this.OPL.m.get(ip) || 0; this.OPL.m.set(ip, k0 + 1);
    if (k0 >= OPSMAX) return { ok: true, skip: 1 };
    const keys = Object.keys(c); if (!keys.length && !first) return { ok: true };
    let C = this.OPC.get(day);
    if (!C) { const r = this.sql.exec('SELECT c FROM ops WHERE day = ?', day).toArray(); C = r.length ? JSON.parse(r[0].c) : {}; this.OPC.set(day, C); while (this.OPC.size > 3) this.OPC.delete(this.OPC.keys().next().value); }
    let nk = Object.keys(C).length;
    const add = (k, n) => { if (C[k] === undefined) { if (nk >= OPSKEYS) return; nk++; } C[k] = (C[k] || 0) + n; };
    for (const k of keys) add(k, c[k]);
    if (first) {   // 그 기기의 그날 첫 보고: 방문 기기 수, 새 기기, 지난 방문에서 며칠 만에 왔는지(게임이 계산해서 보내요)
      add('u:dau', 1); add('u:dau:' + plat, 1);
      if (gap != null) add(gap === 0 ? 'u:new' : gap === 1 ? 'u:ret1' : gap <= 7 ? 'u:ret7' : 'u:back', 1);
      if (age != null) add('u:age:' + ageKey(age), 1);   // 처음 온 날부터 며칠째 온 기기 수(기기 번호 없이 칸 합계만)
    }
    this.sql.exec('INSERT INTO ops (day, c) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET c = excluded.c', day, JSON.stringify(C));
    this.clean();
    return { ok: true };
  }
  tick(k) {   // 서버가 센 진단 한 줄(주소 종류·결과 이름만). 운영 통계 표의 그날 줄에 더해요
    const day = kst(Date.now());
    let C = this.OPC.get(day);
    if (!C) { const r = this.sql.exec('SELECT c FROM ops WHERE day = ?', day).toArray(); C = r.length ? JSON.parse(r[0].c) : {}; this.OPC.set(day, C); while (this.OPC.size > 3) this.OPC.delete(this.OPC.keys().next().value); }
    if (C[k] === undefined && Object.keys(C).length >= OPSKEYS) return { ok: true };
    C[k] = (C[k] || 0) + 1;
    this.sql.exec('INSERT INTO ops (day, c) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET c = excluded.c', day, JSON.stringify(C));
    return { ok: true };
  }
  /* ---------- 오늘의 차트 일정 (12/21, 서버 8판) ---------- */
  pkey() { if (!this._pkey) { let v = this.meta('pkey'); if (!v) { v = hex(crypto.getRandomValues(new Uint8Array(32))); this.meta('pkey', v); } this._pkey = v; } return this._pkey; }   // 비밀 일정의 비밀 값. 이 저장소 밖으로 안 보내요
  pinRow(day) { const r = this.sql.exec('SELECT day, id, nw, th, j FROM pin WHERE day = ?', day).toArray(); return r.length ? r[0] : null; }
  pinMiss(a, b) { const have = new Set(this.sql.exec('SELECT day FROM pin WHERE day BETWEEN ? AND ?', a, b).toArray().map(r => r.day)), out = []; for (let d = a; d <= b; d = addDay(d, 1)) if (!have.has(d)) out.push(d); return out; }
  pinSeed(rows) {   // 12/24까지(공개된 날) 옮겨 두기. 이미 있는 날의 차트는 안 바꿔요(구간만 비어 있으면 채워요)
    for (const r of rows) this.sql.exec('INSERT INTO pin (day, id, nw, th, j, t) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (day) DO UPDATE SET j = COALESCE(pin.j, excluded.j)', r.day, r.id, r.nw | 0, r.th || '', r.j == null ? null : r.j, Date.now());
    return { ok: true };
  }
  pinSet(day, j) { this.sql.exec('UPDATE pin SET j = ? WHERE day = ? AND j IS NULL', j, day); const r = this.pinRow(day); return r ? r.j : null; }   // 먼저 저장한 구간이 이겨요(동시에 만들어도 하나)
  plan(day, ids) { const p = (this._plq || Promise.resolve()).then(() => this.planRun(day, ids)); this._plq = p.catch(() => {}); return p; }   // 한 번에 하나씩
  async planRun(day, ids) {   // day까지 아직 안 정한 날을 차례로 정해요(그날이 와야 부르니까 앞날은 안 정해요)
    const have = this.pinRow(day); if (have) return have;
    if (day <= ST_FRZ || day > kst(Date.now() + PIN_EARLY)) return null;
    const rows = this.sql.exec('SELECT day, id FROM pin ORDER BY day').toArray(), H = rows.map(r => [r.day, r.id]);
    if (!H.length || H[0][0] !== ST.DAY0 || H[H.length - 1][0] < ST_FRZ || kNum(H[H.length - 1][0]) - kNum(ST.DAY0) + 1 !== H.length) throw new Error('seed');   // 12/15부터 빠짐없이
    const ok = new Set(ids), C = SCEN.filter(x => ok.has(x.id));
    if (!C.length) throw new Error('scen');
    if (!this._pk) this._pk = await hmacKey(this.pkey());
    for (let d = addDay(H[H.length - 1][0], 1); d <= day; d = addDay(d, 1)) {
      const seed = hex(await hmac(this._pk, 'plan|' + d)), r = stPlan(H, C, d, id => stMixU(seed, id));
      if (!r) throw new Error('plan');
      this.sql.exec('INSERT OR IGNORE INTO pin (day, id, nw, th, j, t) VALUES (?, ?, ?, ?, NULL, ?)', d, r.sc.id, r.nw, r.th, Date.now());
      H.push([d, r.sc.id]);
    }
    return this.pinRow(day);
  }
  pinRecent(a, b) { return this.sql.exec('SELECT day, id FROM pin WHERE day BETWEEN ? AND ? ORDER BY day', a, b).toArray().map(r => [r.day, r.id]); }
  pinSeen(before) { return this.sql.exec('SELECT DISTINCT id FROM pin WHERE day < ?', before).toArray().map(r => r.id); }
  rkDiag() {   // 어제·오늘 순위표 올리기가 몇 번 됐고 몇 번 실패했는지(게임이 운영 통계로 보낸 rk: 항목만, 정해진 이름만). 기기나 선택은 없어요
    const out = {};
    for (const r of this.sql.exec('SELECT day, c FROM ops WHERE day >= ? ORDER BY day', addDay(kst(Date.now()), -1))) {
      const C = JSON.parse(r.c), o = {};
      for (const k of Object.keys(C)) if (RKDIAG.test(k)) o[k] = C[k];
      out[r.day] = o;
    }
    return out;
  }
  stats(n) {
    const from = kst(Date.now() - (n - 1) * DAY);
    const days = this.sql.exec('SELECT day, c FROM ops WHERE day >= ? ORDER BY day', from).toArray().map(r => ({ day: r.day, c: JSON.parse(r.c) }));
    const daily = this.sql.exec('SELECT day, COUNT(*) AS n, SUM(CASE WHEN dir <> 0 THEN 1 ELSE 0 END) AS pos, SUM(liq) AS liq FROM sub WHERE day >= ? GROUP BY day ORDER BY day', from).toArray();
    const nicks = this.sql.exec('SELECT nick, c, t FROM nick ORDER BY c DESC LIMIT 60').toArray(), nickN = this.sql.exec('SELECT COUNT(*) AS n FROM nick').toArray()[0].n;
    const blocked = this.sql.exec('SELECT k, t FROM nblock ORDER BY t DESC LIMIT 60').toArray();
    const accts = this.sql.exec('SELECT p, COUNT(*) AS n, SUM(CASE WHEN svn > 0 THEN 1 ELSE 0 END) AS sv FROM acct WHERE auto IS NOT NULL GROUP BY p').toArray();   // 계정 수(서비스별, 기록을 맡긴 계정 수). 계정 번호는 안 줘요
    return { ok: true, from, to: kst(Date.now()), days, daily, nicks, nickN, blocked, accts };   // 닉네임 목록에는 기기 번호를 넣지 않아요
  }
  /* ---------- 직접 정한 닉네임 ---------- */
  nickOf(dev) { return this.sql.exec('SELECT k, nick, t FROM nick WHERE dev = ?', dev).toArray()[0] || null; }
  nickTry(dev, nn, now) {   // 이 기기가 맡을 수 있으면 '', 아니면 이유(stNnBad 이유, block, taken)
    const why = stNnBad(nn); if (why) return why;
    const k = stNnKey(nn);
    if (this.sql.exec('SELECT 1 AS x FROM nblock WHERE k = ?', k).toArray().length) return 'block';
    const o = this.sql.exec('SELECT dev, t FROM nick WHERE k = ?', k).toArray()[0];
    return o && o.dev !== dev && (ACCRE.test(o.dev) || now - o.t < KEEP * DAY) ? 'taken' : '';   // 다른 기기가 35일 안에 쓴 이름, 다른 계정의 이름은 안 돼요
  }
  nickPut(dev, nn, auto, now) {   // 검사를 통과한 이름을 맡겨요. 이 기기의 예전 이름과, 오래 안 써서 풀린 같은 이름은 지워요
    const k = stNnKey(nn), cur = this.nickOf(dev);
    this.ctx.storage.transactionSync(() => {
      if (cur && cur.k === k) { this.sql.exec('UPDATE nick SET nick = ?, auto = ?, t = ? WHERE dev = ?', nn, auto, now, dev); return; }
      this.sql.exec('DELETE FROM nick WHERE dev = ? OR k = ?', dev, k);
      this.sql.exec('INSERT INTO nick (k, dev, nick, auto, c, t) VALUES (?, ?, ?, ?, ?, ?)', k, dev, nn, auto, now, now);
    });
  }
  rename(dev, show) {   // 이 기기가 올린 결과(35일)와 시즌 점수의 이름을 바꾸고, 기억해 둔 순위를 버려요
    this.sql.exec('UPDATE sub SET nick = ? WHERE dev = ?', show, dev);
    this.sql.exec('UPDATE spts SET nick = ? WHERE dev = ?', show, dev);
    for (const [key, g] of this.G) if (g.devs.has(dev)) this.G.delete(key);
    this.SM.clear(); this.SL.clear(); this.ver++;
  }
  async nick(dev, nn, auto, ip, tok) {
    const now = Date.now(), day = kst(now);
    let fresh = null;
    if (tok) { const w = await this.who(tok, now); if (!w) return { ok: false, err: 'auth' }; if (dev) this.dTouch(day, dev, w.id, now); dev = w.id; auto = w.auto || auto; fresh = w.fresh; }   // 계정 이름(기기 번호는 같은 기기 규칙에만)
    const cur = this.nickOf(dev), done = o => (fresh ? Object.assign(o, { tok: fresh }) : o);
    if (!nn) {   // 자동 닉네임으로 돌아가기
      if (cur) { this.sql.exec('DELETE FROM nick WHERE dev = ?', dev); this.rename(dev, auto); }
      return done({ ok: true, nick: auto, nn: '' });
    }
    if (cur && cur.nick === nn) { this.sql.exec('UPDATE nick SET auto = ?, t = ? WHERE dev = ?', auto, now, dev); return done({ ok: true, nick: nn, nn }); }
    if (!this.NL || this.NL.day !== day) this.NL = { day, d: new Map(), i: new Map() };   // 시도 횟수(메모리에서만, 저장 안 해요)
    const ipk = await this.ipKey(day, ip), a = this.NL.d.get(dev) || 0, c = this.NL.i.get(ipk) || 0;
    if (a >= NNDEV || c >= NNIP) return { ok: false, err: 'limit' };
    this.NL.d.set(dev, a + 1); this.NL.i.set(ipk, c + 1);
    const why = this.nickTry(dev, nn, now);
    if (why) return { ok: false, err: why === 'taken' ? 'taken' : 'bad', why };
    this.nickPut(dev, nn, auto, now); this.rename(dev, nn); this.clean();
    return done({ ok: true, nick: nn, nn });
  }
  nickFor(dev, nn, auto, now) {   // 순위표에 올릴 이름: 맡아 둔 이름 → (풀렸으면) 게임이 보낸 이름을 다시 맡기 → 자동 닉네임
    const cur = this.nickOf(dev);
    if (cur) { if (now - cur.t > 3600e3) this.sql.exec('UPDATE nick SET auto = ?, t = ? WHERE dev = ?', auto, now, dev); return { nick: cur.nick, nn: cur.nick }; }
    if (!nn) return { nick: auto, nn: '' };
    const why = this.nickTry(dev, nn, now);
    if (why) return { nick: auto, nn: '', nnx: why === 'taken' || why === 'block' ? why : 'bad' };   // 게임에 알려서 이름을 지우게 해요
    this.nickPut(dev, nn, auto, now); this.rename(dev, nn);   // 오래 안 써서 풀렸던 이름을 다시 맡아요
    return { nick: nn, nn };
  }
  nickBlock(nn, undo) {
    const k = stNnKey(nn);
    if (undo) { this.sql.exec('DELETE FROM nblock WHERE k = ?', k); return { ok: true, undo: true }; }
    this.sql.exec('INSERT INTO nblock (k, t) VALUES (?, ?) ON CONFLICT (k) DO NOTHING', k, Date.now());
    const o = this.sql.exec('SELECT dev, auto FROM nick WHERE k = ?', k).toArray()[0];
    if (o) { this.sql.exec('DELETE FROM nick WHERE k = ?', k); this.rename(o.dev, o.auto); }
    return { ok: true, hit: !!o };
  }
  /* ---------- 같은 기기 규칙 (12/20) ---------- */
  dTouch(day, dev, acct, now) {   // 그날 이 기기를 이 계정이 썼어요(같은 날 같은 줄은 한 번만 적어요)
    if (!dev || !acct) return;
    if (!this.DT || this.DT.day !== kst(now)) this.DT = { day: kst(now), m: new Set() };
    const k = day + '|' + dev + '|' + acct; if (this.DT.m.has(k)) return;
    this.sql.exec('INSERT OR IGNORE INTO dday (day, dev, acct, s, t) VALUES (?, ?, ?, 0, ?)', day, dev, acct, now);
    this.DT.m.add(k); if (this.DT.m.size > 20000) this.DT.m.clear();
  }
  dShared(day, acct, dev, now) {   // 그날(과 오늘) 이 계정과 같은 기기를 쓴 다른 계정이 그날 순위표에 먼저 냈는지
    const t0 = kst(now), d1 = day === t0 ? day : t0;
    const r = this.sql.exec(`SELECT 1 AS x FROM dday b WHERE b.day = ? AND b.s = 1 AND b.acct <> ? AND b.acct IN (
        SELECT x.acct FROM dday x WHERE x.day IN (?, ?) AND x.dev IN (SELECT y.dev FROM dday y WHERE y.day IN (?, ?) AND y.acct = ? UNION SELECT ?)) LIMIT 1`, day, acct, day, d1, day, d1, acct, dev || '-').toArray();
    return r.length > 0;
  }
  dEarlier(day, acct, dev, t, now) {   // 그날(과 오늘) 이 계정과 같은 기기를 쓴 다른 계정이 그날 오늘의 차트에 먼저 진입했는지(12/25부터)
    const t0 = kst(now), d1 = day === t0 ? day : t0;
    return this.sql.exec(`SELECT 1 AS x FROM ent e WHERE e.day = ? AND e.who <> ? AND e.t < ? AND e.who IN (
        SELECT x.acct FROM dday x WHERE x.day IN (?, ?) AND x.dev IN (SELECT y.dev FROM dday y WHERE y.day IN (?, ?) AND y.acct = ? UNION SELECT ?)) LIMIT 1`, day, acct, t, day, d1, day, d1, acct, dev || '-').toArray().length > 0;
  }
  async entry(day, tok, dev, get, dir, lev, now, init) {   // 오늘의 차트 진입 적기(12/21). 계정마다 하루 하나, 처음 적은 것만 남아요. 다시 물으면 처음 것을 돌려줘요(again)
    let who = '', fresh = null;
    if (tok) { const w = await this.who(tok, now); if (!w) return { ok: false, err: 'auth' }; who = w.id; fresh = w.fresh; }
    else if (authOn(this.env)) return { ok: false, err: 'login' };
    else if (dev) who = dev;
    else return { ok: false, err: 'dev' };
    const done = o => (fresh ? Object.assign(o, { tok: fresh }) : o);
    if (tok && dev) this.dTouch(day, dev, who, now);   // 같은 기기 규칙: 그날 이 기기를 이 계정이 썼어요
    const r = this.entRow(day, who);
    if (r && !r.old) return done(Object.assign({ ok: true, dir: r.dir, lev: r.lev, again: true }, init ? { run: this.runOf(r) } : {}));
    if (get) return done({ ok: false, err: 'noent' });
    const run = !!init, fin = run && !dir ? 1 : 0, k = !run ? 0 : dir ? 1 : P;   // 판 하루치씩(12/25부터): 진입한 날 캔들 하나부터. 관망은 고를 게 없어서 바로 끝난 판
    if (r) this.sql.exec('UPDATE ent SET dir = ?, lev = ?, k = ?, acts = ?, fin = ?, res = NULL, ta = ? WHERE day = ? AND who = ?', dir, lev, k, JSON.stringify(dir && init ? init : []), fin, now, day, who);   // 초기화 전 진입: 판만 새로(처음 진입 시각은 같은 기기 규칙에 남겨요)
    else this.sql.exec('INSERT INTO ent (day, who, dir, lev, t, k, acts, fin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', day, who, dir, lev, now, k, JSON.stringify(dir && init ? init : []), fin);
    this.clean();
    const o = { ok: true, dir, lev, again: false };
    if (run) o.run = this.runOf(this.entRow(day, who));
    return done(o);
  }
  entRow(day, who) {
    const r = this.sql.exec('SELECT dir, lev, t, ta, k, acts, fin, res FROM ent WHERE day = ? AND who = ?', day, who).toArray()[0] || null;
    if (r && ACCRE.test(who)) { const w = this.sql.exec('SELECT t FROM wipe WHERE acct = ?', who).toArray()[0]; if (w && w.t > Math.max(r.t, r.ta || 0)) r.old = 1; }   // 계정을 초기화·지우기 전에 적은 진입(서버 12판): 판은 처음부터 다시 해요(순위표엔 wipe로 안 올라가요). 진입 시각 t는 같은 기기 규칙에 그대로 써요
    return r;
  }
  runOf(r) {   // 관망은 고를 게 없어서 늘 끝난 판이에요
    let acts = [], res = null; try { acts = JSON.parse(r.acts || '[]'); } catch (e) {} try { res = r.res ? JSON.parse(r.res) : null; } catch (e) {}
    const fin = r.fin || !r.dir ? 1 : 0;
    return { k: fin ? P : Math.max(1, r.k | 0), fin, acts, res };
  }
  finished(day, who) { const r = this.entRow(day, who); return !!(r && !r.old && (r.fin || !r.dir)); }   // 그날 오늘의 차트 판을 끝냈는지(열린 날 순위표 보기)
  /* 판 하루치씩(12/21, 서버 11판): 게임이 받은 캔들 수 kc와 매매 기록 전체를 보내요. 서버에 적힌 기록은 바꿀 수 없고, 새 기록은 마지막으로 준 캔들(k-1) 것만 받아요.
     포지션이 그 캔들까지 열려 있으면 다음 캔들을 하나 더 주고, 끝났으면(정리·청산·자동 정리, 20일 끝, end) 가린 차트로 정산해서 fin.
     end: 마지막으로 준 캔들의 종가에 정리(판 중간에 나갔다 온 경우, 다른 기기). 같은 요청을 다시 보내도(답을 못 받았을 때) 같은 답이에요 */
  async step(day, tok, dev, kc, acts, end, now, ent) {
    let who = '', fresh = null;
    if (tok) { const w = await this.who(tok, now); if (!w) return { ok: false, err: 'auth' }; who = w.id; fresh = w.fresh; }
    else if (authOn(this.env)) return { ok: false, err: 'login' };
    else if (dev) who = dev;
    else return { ok: false, err: 'dev' };
    const done = o => (fresh ? Object.assign(o, { tok: fresh }) : o);
    const r = this.entRow(day, who); if (!r || r.old) return done({ ok: false, err: 'noent' });   // 초기화 전 진입은 없는 것처럼(다시 진입해요)
    const run = this.runOf(r);
    if (run.fin) return done({ ok: true, dir: r.dir, lev: r.lev, run });   // 이미 끝난 판: 같은 답
    if (!end && kc > run.k) return done({ ok: false, err: 'k', run });
    const same = (a, b) => a.k === b.k && a.t === b.t && a.a === b.a && (a.v ?? null) === (b.v ?? null);
    let A = run.acts.slice();
    const pre = acts.length >= A.length && A.every((x, i) => same(x, acts[i]));
    if (!pre && !end) return done({ ok: false, err: 'acts', run });   // 서버 기록과 다름: 게임이 서버 기록으로 맞춰요
    const nu = pre ? acts.slice(A.length) : [], last = run.k - 1;
    if (nu.length) {
      if (nu.some(x => x.k !== last) || kc !== run.k) { if (!end) return done({ ok: false, err: 'acts', run }); }   // 지난 캔들에 새 기록을 넣으려고 함(앞날을 본 뒤 고치는 길)
      else A = A.concat(nu.filter(x => x.k >= 0)).slice(0, 400);
    }
    const s = maskSeries(ent), e = ent.ke;
    let k = run.k, fin = 0, res = null;
    if (end) {
      const o = stSim(s, e, r.dir, r.lev, A, k);
      if (o.open && !o.pend) A.push({ k: last, t: 1, a: 'x' });   // 마지막으로 본 캔들의 종가에 정리(거래가 막혀 있으면 이미 건 예약 정리가 풀리는 순간)
      else if (o.open && o.pend) { /* 예약 정리가 걸려 있어요: 남은 캔들에서 풀리는 순간 정리돼요 */ }
      fin = 1;
    } else if (kc === run.k) {
      const o = stSim(s, e, r.dir, r.lev, A, k);
      if (!o.open || k >= P) fin = 1;
      else k++;   // 다음 캔들 하나
    }
    if (fin) { res = stSim(s, e, r.dir, r.lev, A); k = P; }
    this.sql.exec('UPDATE ent SET k = ?, acts = ?, fin = ?, res = ? WHERE day = ? AND who = ?', k, JSON.stringify(A), fin, res ? JSON.stringify(res) : null, day, who);
    return done({ ok: true, dir: r.dir, lev: r.lev, run: { k, fin, acts: A, res } });
  }
  dxOf(day, acct) { return this.sql.exec('SELECT 1 AS x FROM dx WHERE day = ? AND acct = ?', day, acct).toArray().length > 0; }
  dOut(row, g, fresh, acct) {   // 같은 기기 규칙으로 뺀 결과: 저장하지 않고 '했으면 몇 등'만(손님 계산과 같아요)
    const o = board(g, ''), roi1 = roiOne(row);
    o.xdev = 1; o.nick = row.nick;
    o.would = row.dir ? { roi: row.roi, roi1, liq: !!row.liq, rank: above(g.rois, row.roi) + 1, rank1: above(g.rois1, roi1) + 1, of: g.rois.length + 1 } : { roi: null, of: g.rois.length };
    if (fresh) o.tok = fresh;
    o.fr = this.fcount(acct);
    return o;
  }
  async submit(row, ip, tok, guest) {
    const now = Date.now();
    if (guest) return this.would(row, ip);   // 손님 '어제의 차트': 저장하지 않고 그날 순위표에서 몇 등이었을지만 알려 줘요
    let fresh = null;
    if (tok) {   // 계정으로 낸 결과: 기기 번호 대신 계정 번호로 저장해요(계정마다 하루 하나)
      const w = await this.who(tok, now); if (!w) return { ok: false, err: 'auth' };
      row.dev = w.id; row.nick = w.auto || row.nick || stNick(w.id, 0); fresh = w.fresh;
      const wp = this.sql.exec('SELECT day FROM wipe WHERE acct = ?', w.id).toArray()[0];
      if (wp && row.day <= wp.day) return { ok: false, err: 'wiped', day: wp.day };   // 초기화한 날(과 그 전날 늦게 낸 판)의 오늘의 차트는 다시 받지 않아요
    } else if (authOn(this.env)) return { ok: false, err: 'login' };   // 로그인이 켜지면 순위표는 계정만
    else if (!row.dev) return { ok: false, err: 'dev' };
    let et = null;
    if (row.day > ST_FRZ) {   // 12/25부터: 진입을 먼저 적은 판만, 적은 방향·배율 그대로
      const en = this.entRow(row.day, row.dev);
      if (!en || en.dir !== row.dir || en.lev !== row.lev) return { ok: false, err: 'entry' };
      if (!en.fin && en.dir) return { ok: false, err: 'run' };   // 판 하루치씩(서버 11판): 서버에서 끝난 판만
      if (en.dir) { const x = this.runOf(en).res; if (!x || !Number.isFinite(x.roi)) return { ok: false, err: 'run' }; Object.assign(row, { roi: x.roi, liq: !!x.liq, half: !!x.half, auto: x.auto || null }); row.sroi = x.roi; }   // 게임이 보낸 매매 기록 대신 서버가 하루치씩 적은 기록의 정산
      et = en.t;
    }
    if (row.miss) return { ok: false, err: 'not daily' };   // 진입을 적은 사람에게만(이미 정체를 받았어요)
    const nx = this.nickFor(row.dev, row.nn, row.nick, now); row.nick = nx.nick;
    const g = this.group(row.day, row.scen), dup = g.devs.has(row.dev);
    if (tok && !dup) {   // 같은 기기 규칙: 그날 같은 기기를 쓴 다른 계정이 먼저 냈으면 순위표에 안 올려요
      this.dTouch(row.day, row.hw, row.dev, now);
      if (this.dxOf(row.day, row.dev) || this.dShared(row.day, row.dev, row.hw, now) || (et != null && this.dEarlier(row.day, row.dev, row.hw, et, now))) {   // 12/25부터는 먼저 진입한 계정이 이겨요
        this.sql.exec('INSERT OR IGNORE INTO dx (day, acct, t) VALUES (?, ?, ?)', row.day, row.dev, now);
        const o = this.dOut(row, g, fresh, row.dev); o.nn = nx.nn; if (nx.nnx) o.nnx = nx.nnx;
        return o;
      }
    }
    if (!dup) {
      const ipk = await this.ipKey(row.day, ip), c = this.sql.exec('SELECT n FROM lim WHERE day = ? AND ip = ?', row.day, ipk).toArray();
      if (c.length && c[0].n >= IPMAX) return { ok: false, err: 'limit' };
      this.sql.exec('INSERT OR IGNORE INTO sub (day, scen, dev, nick, ttl, dir, lev, roi, liq, half, auto, t) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', row.day, row.scen, row.dev, row.nick, row.ttl, row.dir, row.lev, row.roi, row.liq ? 1 : 0, row.half ? 1 : 0, row.auto, now);
      this.sql.exec('INSERT INTO lim (day, ip, n) VALUES (?, ?, 1) ON CONFLICT (day, ip) DO UPDATE SET n = n + 1', row.day, ipk);
      add(g, row);
      const ds = this.DS.get(row.day); if (ds) ds.add(row.scen);
      if (tok) this.sql.exec('INSERT INTO dday (day, dev, acct, s, t) VALUES (?, ?, ?, 1, ?) ON CONFLICT (day, dev, acct) DO UPDATE SET s = 1', row.day, row.hw || 'a:' + row.dev, row.dev, now);   // 이 계정이 그날 먼저 냈어요(초기화해도 사흘 남아요)
      this.ver++;
      this.clean();
    }
    const o = board(g, row.dev); o.dup = dup; o.nick = nx.nick; o.nn = nx.nn; if (nx.nnx) o.nnx = nx.nnx; if (fresh) o.tok = fresh;
    if (tok) o.fr = this.fcount(row.dev);   // 친구 수: 게임이 결과 화면에 '친구 중 몇 등'을 물어볼지 정해요
    return o;   // 같은 계정(기기)이 같은 날 두 번 올리면 처음 것만 남아요. nn: 서버가 아는 직접 정한 이름(게임이 맞춰요)
  }
  async would(row, ip) {
    const day = kst(Date.now());
    if (!this.GW || this.GW.day !== day) this.GW = { day, m: new Map() };   // 손님 계산 횟수(메모리에서만)
    const ipk = await this.ipKey(day, ip), c = this.GW.m.get(ipk) || 0;
    if (c >= GUESTIP) return { ok: false, err: 'limit' };
    this.GW.m.set(ipk, c + 1);
    const g = this.group(row.day, row.scen), o = board(g, ''), roi1 = roiOne(row);
    o.guest = true;
    o.would = row.dir ? { roi: row.roi, roi1, liq: !!row.liq, rank: above(g.rois, row.roi) + 1, rank1: above(g.rois1, roi1) + 1, of: g.rois.length + 1 } : { roi: null, of: g.rois.length };
    return o;
  }
  /* ---------- 계정 연동 (12/20) ---------- */
  akey() { if (!this._akey) { let v = this.meta('akey'); if (!v) { v = hex(crypto.getRandomValues(new Uint8Array(32))); this.meta('akey', v); } this._akey = v; } return this._akey; }   // 서버만 아는 열쇠(저장소 안에만)
  async sig(m) { if (!this._hk) this._hk = await hmacKey(this.akey()); return b64u(await hmac(this._hk, m)); }
  async signState(o) { const p = b64uStr(JSON.stringify(o)); return p + '.' + (await this.sig('st|' + p)); }
  async readState(s) {
    const [p, g, x] = String(s || '').split('.'); if (!p || !g || x !== undefined || !sameStr(g, await this.sig('st|' + p))) return null;
    try { return JSON.parse(unb64uStr(p)); } catch (e) { return null; }
  }
  async acctId(p, sub) { if (!this._hk) await this.sig(''); return 'u' + hex(await hmac(this._hk, 'acct|' + p + ':' + sub)).slice(0, 31); }
  async tokFor(a, tv, now) { const p = b64uStr(JSON.stringify({ a, v: tv, i: now })); return 't1.' + p + '.' + (await this.sig('tok|' + p)); }
  async who(tok, now) {   // 토큰 → 계정(없거나 틀리면 null). 30일 넘은 토큰은 새 토큰(fresh)을 같이 돌려줘서 게임이 바꿔 끼워요
    const [v, p, g, x] = String(tok || '').split('.');
    if (v !== 't1' || !p || !g || x !== undefined || !sameStr(g, await this.sig('tok|' + p))) return null;
    let t; try { t = JSON.parse(unb64uStr(p)); } catch (e) { return null; }
    if (!t || !ACCRE.test(String(t.a)) || !(now - t.i < TOKMAX)) return null;
    const r = this.sql.exec('SELECT id, p, c, tv, auto, bonus, svn, svt, sum, t FROM acct WHERE id = ?', t.a).toArray()[0];
    if (!r || r.tv !== t.v) return null;
    if (now - r.t > 3600e3) this.sql.exec('UPDATE acct SET t = ? WHERE id = ?', now, r.id);   // 마지막으로 쓴 때(한 시간에 한 번만 적어요)
    r.fresh = now - t.i > TOKNEW ? await this.tokFor(r.id, r.tv, now) : null;
    return r;
  }
  async authSelf() {   // 배포 뒤 점검: 토큰 서명·확인이 되는지(저장 안 함)
    const now = Date.now(), a = 'u' + '0'.repeat(31), t = await this.tokFor(a, 1, now), [, p, g] = t.split('.');
    return sameStr(g, await this.sig('tok|' + p)) && !(await this.readState(t)) ? 'ok' : 'bad';
  }
  async authStart(p, ret, cs, base, tu) {
    const n = hex(crypto.getRandomValues(new Uint8Array(12)));
    const st = await this.signState({ p, r: ret, c: cs, n, t: Date.now() });
    return { url: authURL(this.env, p, base + '/v1/auth/cb/' + p, st, n, tu) };
  }
  async appStart(cs) {   // 앱의 Apple 로그인: 창을 띄우기 전에 쪽지와 nonce를 줘요. app이 적힌 쪽지는 웹 로그인 주소로는 못 써요(거꾸로도)
    const n = hex(crypto.getRandomValues(new Uint8Array(12)));
    return { ok: true, state: await this.signState({ p: 'apple', r: APPRET, c: cs, n, t: Date.now(), app: 1 }), nonce: n };
  }
  async authCb(p, code, state, err, base, app) {   // app: 앱이 iOS의 Apple 로그인 창에서 받아 온 코드(/v1/auth/app/apple)
    const s = await this.readState(state), now = Date.now();
    if (!s || s.p !== p || !(now - s.t < 15 * 60e3) || !s.r || !s.app !== !app) return {};
    if (s.x) return this.unlinkCb(s, p, code, err, base, now);
    const back = h => ({ url: s.r + '#' + h });
    if (err || !code) return back('gjauth_err=' + (/cancel|access_denied|denied/i.test(err) ? 'cancel' : 'denied'));
    if (!(s.app ? appleApp(this.env) : provOn(this.env, p))) return back('gjauth_err=off');
    let sub;
    try { sub = await exchange(this.env, p, code, base + '/v1/auth/cb/' + p, s.n, now, false, s.app); }
    catch (e) { console.log('auth ' + p + ': ' + String((e && e.message) || e).slice(0, 120)); return back('gjauth_err=token'); }
    const a = await this.acctId(p, sub);
    const tv = (crypto.getRandomValues(new Uint32Array(1))[0] >>> 1) || 1;   // 새 계정의 토큰 판은 무작위: 지우거나 초기화한 뒤 같은 계정을 다시 만들면 예전 기기에 남은 토큰은 안 맞아요
    this.sql.exec('INSERT INTO acct (id, p, c, t, tv) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING', a, p, now, now, tv);
    const oc = hex(crypto.getRandomValues(new Uint8Array(18)));
    this.sql.exec('INSERT INTO acode (code, acct, p, cs, t) VALUES (?, ?, ?, ?, ?)', oc, a, p, s.c, now);
    return back('gjauth=' + oc + '&p=' + p);
  }
  forget(...devs) {   // 기억해 둔 순위·시즌을 버려요(결과의 주인이 바뀌었을 때)
    for (const [key, g] of this.G) if (devs.some(d => g.devs.has(d))) this.G.delete(key);
    this.SM.clear(); this.SL.clear(); this.DS.clear(); this.ver++;
  }
  acctInfo(r) {
    const nk = this.nickOf(r.id);
    return { a: r.id, p: r.p, nick: nk ? nk.nick : r.auto, nn: nk ? nk.nick : '', auto: r.auto || '', bonus: !!r.bonus, svn: r.svn, svt: r.svt, sum: r.sum ? JSON.parse(r.sum) : null };
  }
  async authClaim(code, v, dev, nk) {
    const now = Date.now(), c = this.sql.exec('SELECT acct, p, cs, t FROM acode WHERE code = ?', code).toArray()[0];
    if (!c) return { ok: false, err: 'code' };
    this.sql.exec('DELETE FROM acode WHERE code = ?', code);   // 한 번만 써요
    if (!(now - c.t < 10 * 60e3) || !sameStr(await sha256u(v), c.cs)) return { ok: false, err: 'code' };   // 로그인을 시작한 그 게임만 바꿀 수 있어요(확인값)
    const r = this.sql.exec('SELECT * FROM acct WHERE id = ?', c.acct).toArray()[0];
    if (!r) return { ok: false, err: 'code' };
    const A = r.id, first = r.auto == null, af = !first && this.afOf(dev, r);   // 초기화한 기기가 초기화 전에 쓰던 계정(서버 14판)
    if (af) { const f = await this.acctFresh(r, { dev, nk }, now); if (dev) this.dTouch(kst(now), dev, A, now); return Object.assign({ first }, f, { af: 1 }); }   // 묻지 않고 그 계정 기록도 지우고 처음부터('새로 시작'을 고른 것과 같아요). 이 기기 닉네임·결과는 acctFresh가 계정으로 옮겨요
    this.ctx.storage.transactionSync(() => {
      if (first) {   // 처음 연결: 이 기기의 자동 닉네임을 계정 닉네임으로 굳히고, 이 기기가 올린 결과·시즌 점수를 계정으로 옮겨요
        r.auto = dev ? stNick(dev, nk) : stNick(A, 0);
        this.sql.exec('UPDATE acct SET auto = ?, t = ? WHERE id = ?', r.auto, now, A);
        if (dev) { this.sql.exec('UPDATE OR IGNORE sub SET dev = ? WHERE dev = ?', A, dev); this.sql.exec('UPDATE OR IGNORE spts SET dev = ? WHERE dev = ?', A, dev); }
      } else this.sql.exec('UPDATE acct SET t = ? WHERE id = ?', now, A);
      if (dev && !this.nickOf(A)) this.sql.exec('UPDATE nick SET dev = ? WHERE dev = ?', A, dev);   // 계정 이름이 없으면 이 기기가 맡아 둔 이름을 계정 이름으로
    });
    if (dev) { this.forget(dev, A); const nm = this.nickOf(A); this.rename(A, nm ? nm.nick : r.auto); this.dTouch(kst(now), dev, A, now); }   // 같은 기기 규칙: 오늘 이 기기를 이 계정이 썼어요
    const o = Object.assign({ ok: true, tok: await this.tokFor(A, r.tv, now), first }, this.acctInfo(r));
    if (this.drsOf(dev, r)) o.drs = 1;   // 초기화한 기기가 그 기기에서 안 쓰던, 그 전부터 있던 계정을 연동했어요: 게임이 서버 기록을 불러오기 전에 새로 시작할지 물어요(서버 13판)
    else if (!(r.svn > 0)) this.dresOk(dev, A);   // 맡긴 기록이 없어요: 이제부터 맡기는 건 초기화 뒤 기록이라 물을 일이 없어요
    return o;
  }
  /* 기기 초기화 기록(서버 13판). 초기화한 기기(dres)가 초기화 전에 만든 계정을 연동했고 그 계정에 맡긴 기록이 있으면 초기화한 시각을, 아니면 0.
     같은 계정이라도 연동한 채 초기화했으면 계정을 지우고 새로 만들어서(c가 초기화 뒤) 해당이 없어요 */
  dresRow(dev) {   // 그 기기의 초기화 기록: { t, acs, ok } 또는 null
    if (!DEVRE.test(String(dev || ''))) return null;
    const r = this.sql.exec('SELECT t, acs, ok FROM dres WHERE dev = ?', String(dev)).toArray()[0];
    if (!r) return null;
    const arr = v => { try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x.filter(y => ACCRE.test(String(y))) : []; } catch (e) { return []; } };
    return { t: r.t, acs: arr(r.acs), ok: arr(r.ok) };
  }
  rstOf(id) { const r = this.sql.exec('SELECT t FROM rst WHERE acct = ?', id).toArray()[0]; return r ? r.t : 0; }
  afOf(dev, a) {   // 서버 14판: 초기화한 기기에서 초기화 전에 쓰던 계정이고, 그 뒤로 처음부터 한 적이 없어요
    const d = a && this.dresRow(dev);
    return !!(d && d.acs.includes(a.id) && !d.ok.includes(a.id) && +a.c < d.t && !(this.rstOf(a.id) >= d.t));
  }
  drsOf(dev, a) {   // 맡긴 기록이 있는, 초기화 전부터 있던 계정인데 아직 고르지 않았으면 초기화한 시각을, 아니면 0
    if (!a || !(a.svn > 0)) return 0;
    const d = this.dresRow(dev);
    return d && +a.c < d.t && !d.ok.includes(a.id) && !(this.rstOf(a.id) >= d.t) ? d.t : 0;
  }
  dresOk(dev, id) {   // 그 기기에서 이 계정은 처리했어요(새로 시작·서버 기록 고름·맡긴 기록 없음). 그 기기의 다른 계정은 그대로
    const d = this.dresRow(dev);
    if (!d || !ACCRE.test(String(id || '')) || d.ok.includes(id)) return;
    d.ok.push(id); this.sql.exec('UPDATE dres SET ok = ? WHERE dev = ?', JSON.stringify(d.ok.slice(-50)), String(dev));
  }
  async reset(dev, tok, nd) {   // 계정 초기화: 기기 번호의 서버 기록 + (토큰이 맞으면) 계정 전체. 토큰이 틀려도 기기 기록은 지워요(이미 지운 계정일 수 있어요)
    const now = Date.now(), w = tok ? await this.who(tok, now) : null;
    if (!dev && !w) return { ok: false, err: 'auth' };
    this.wipeAll(dev, w ? w.id : '', now, nd, true);
    return { ok: true, acct: !!w };
  }
  wipeAll(dev, id, now, nd, rs) {   // 기기 번호의 결과·시즌 점수·닉네임, 계정 전체. 계정은 그날을 wipe에 남겨서 같은 계정으로 다시 와도 그날(과 전날) 오늘의 차트를 다시 못 올려요. rs: 초기화(지우기 아님)면 rst에 남겨 같은 계정으로 연동한 다른 기기도 처음부터
    if (dev) this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM sub WHERE dev = ?', dev); this.sql.exec('DELETE FROM spts WHERE dev = ?', dev); this.sql.exec('DELETE FROM nick WHERE dev = ?', dev);
      if (nd && nd !== dev) this.sql.exec('INSERT OR IGNORE INTO dday (day, dev, acct, s, t) SELECT day, ?, acct, s, t FROM dday WHERE dev = ? AND day >= ?', nd, dev, kst(now - DAY));   // 같은 기기 규칙: 새 기기 번호로 어제·오늘 기록을 옮겨요(초기화로 다른 계정이 그날 또 올리지 못하게)
      if (rs) {   // 기기 초기화 기록(서버 13판): 이 기기로 초기화 전 계정을 연동하면 서버 기록을 말없이 내주지 않아요. 14판: 이 기기에서 쓰던 계정(dday, 지난 초기화에서 아직 처리 안 한 것)도 적어 둬요
        const old = this.dresRow(dev), acs = new Set(old ? old.acs.filter(x => !old.ok.includes(x)) : []);
        for (const r of this.sql.exec('SELECT DISTINCT acct FROM dday WHERE dev = ?', dev).toArray()) if (ACCRE.test(String(r.acct))) acs.add(String(r.acct));
        const aj = JSON.stringify([...acs].slice(-50));
        for (const d of [dev, nd]) if (DEVRE.test(String(d || ''))) this.sql.exec("INSERT INTO dres (dev, t, acs, ok) VALUES (?, ?, ?, '[]') ON CONFLICT (dev) DO UPDATE SET t = excluded.t, acs = excluded.acs, ok = '[]'", String(d), now, aj);
      }
    });
    if (id) {
      this.sql.exec('INSERT INTO wipe (acct, day, t) VALUES (?, ?, ?) ON CONFLICT (acct) DO UPDATE SET day = excluded.day, t = excluded.t', id, kst(now), now);
      if (rs) this.sql.exec('INSERT INTO rst (acct, t) VALUES (?, ?) ON CONFLICT (acct) DO UPDATE SET t = excluded.t', id, now);
      this.acctDel(id);
    }
    if (dev) this.forget(dev);   // 기억해 둔 순위·시즌을 버려서 다음 요청부터 지운 기록 없이 다시 세요
  }
  async unlinkStart(tok, dev, x, ret, base, tu, nd) {   // 그 계정의 서비스로 한 번 더 로그인해서 같은 사람인지 확인하고 서비스 쪽 연결을 끊어요
    const now = Date.now(), w = await this.who(tok, now);
    if (!w) return { ok: false, err: 'auth' };
    const app = ret === APPRET && w.p === 'apple';   // 앱에서 Apple 계정: iOS의 Apple 로그인 창으로 확인해요
    if (!(app ? appleApp(this.env) : provOn(this.env, w.p))) return { ok: false, err: 'off' };   // 그 로그인이 꺼졌으면 게임이 예전 방식(/v1/reset, /v1/auth/delete)으로 지워요
    const n = hex(crypto.getRandomValues(new Uint8Array(12)));
    const st = await this.signState(Object.assign({ p: w.p, r: ret, n, t: now, x, a: w.id, d: dev, nd: nd || '' }, app ? { app: 1 } : {}));
    if (app) return { ok: true, p: w.p, state: st, nonce: n };
    return { ok: true, p: w.p, url: authURL(this.env, w.p, base + '/v1/auth/cb/' + w.p, st, n, tu) };
  }
  async unlinkCb(s, p, code, err, base, now) {
    const k = s.x === 'del' ? 'gjdel' : 'gjreset', back = h => ({ url: s.r + '#' + h });
    if (err || !code) return back(k + '_err=' + (/cancel|access_denied|denied/i.test(err) ? 'cancel' : 'denied'));
    if (!(s.app ? appleApp(this.env) : provOn(this.env, p))) return back(k + '_err=off');
    let t;
    try { t = await exchange(this.env, p, code, base + '/v1/auth/cb/' + p, s.n, now, true, s.app); }
    catch (e) { console.log('unlink ' + p + ': ' + String((e && e.message) || e).slice(0, 120)); return back(k + '_err=token'); }
    const a = await this.acctId(p, t.sub);
    if (!sameStr(a, s.a)) {   // 연동한 계정과 다른 계정으로 로그인했어요: 아무것도 안 지워요
      if (!this.sql.exec('SELECT 1 FROM acct WHERE id = ?', a).toArray().length) await unlink(this.env, p, t, s.app).catch(() => {});   // 이 게임을 안 쓰던 계정이면 방금 생긴 연결만 끊어 둬요
      return back(k + '_err=other');
    }
    try { await unlink(this.env, p, t, s.app); }
    catch (e) { console.log('unlink ' + p + ': ' + String((e && e.message) || e).slice(0, 120)); if (p !== 'google') return back(k + '_err=unlink'); }   // 카카오·애플은 꼭 끊어야 해서 실패하면 멈춰요. 구글은 openid만 써서 취소가 안 돼도 지워요
    this.wipeAll(s.x === 'reset' ? s.d || '' : '', a, now, s.x === 'reset' && DEVRE.test(String(s.nd || '')) ? s.nd : '', s.x === 'reset');
    return back(k + '=ok');
  }
  async why(tok) {   // 로그인이 풀린 기기가 묻는 '혹시 초기화했나'(12/21). 서명이 맞는 토큰이고 그 토큰을 받은 뒤 그 계정을 초기화했으면 reset. 그 밖엔 늘 reset: false(로그인 풀림으로 처리)
    const [v, p, g, x] = String(tok || '').split('.');
    if (v !== 't1' || !p || !g || x !== undefined || !sameStr(g, await this.sig('tok|' + p))) return { ok: true, reset: false, live: false };
    let t; try { t = JSON.parse(unb64uStr(p)); } catch (e) { return { ok: true, reset: false, live: false }; }
    if (!t || !ACCRE.test(String(t.a)) || !Number.isFinite(+t.i)) return { ok: true, reset: false, live: false };
    const r = this.sql.exec('SELECT t FROM rst WHERE acct = ?', String(t.a)).toArray()[0], a = this.sql.exec('SELECT tv FROM acct WHERE id = ?', String(t.a)).toArray()[0];
    return { ok: true, reset: !!(r && r.t >= +t.i), live: !!(a && a.tv === t.v && Date.now() - t.i < TOKMAX) };   // live(서버 12판): 이 토큰이 지금도 쓰이는지. 게임이 화면에 돌아올 때마다 물어서, 다른 기기에서 초기화했으면 바로 처음부터 시작해요
  }
  /* 계정 기록만 처음부터(12/21, 서버 12판): 초기화한 기기가 같은 계정으로 다시 연동하며 '새로 시작'을 고르면. 연동은 그대로 두고 서버에 맡긴 기록, 순위표 결과, 시즌 점수, 닉네임, 친구를 지운 뒤
     처음 연결할 때처럼 이 기기(초기화 뒤 새 기기 번호)의 자동 닉네임·정한 닉네임·결과를 계정으로 옮겨요. 토큰 판(tv)을 새로 뽑아 다른 기기의 예전 토큰을 막고, rst에 남겨 그 기기들도
     다음에 화면을 볼 때 처음부터 시작해요. 그날·전날 오늘의 차트는 wipe로 다시 못 올려요(진입 기록은 같은 기기 규칙에 남기고, 판은 entRow의 old로 처음부터) */
  async acctFresh(w, b, now) {
    const id = w.id, dev = DEVRE.test(String(b.dev || '')) ? String(b.dev) : '', nk = Math.max(0, Math.min(9999, b.nk | 0));
    const tv = (crypto.getRandomValues(new Uint32Array(1))[0] >>> 1) || 1, auto = dev ? stNick(dev, nk) : stNick(id, 0);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM sub WHERE dev = ?', id); this.sql.exec('DELETE FROM spts WHERE dev = ?', id); this.sql.exec('DELETE FROM nick WHERE dev = ?', id);
      this.sql.exec('DELETE FROM fcode WHERE acct = ?', id); this.sql.exec('DELETE FROM friend WHERE a = ? OR b = ?', id, id); this.sql.exec('DELETE FROM acode WHERE acct = ?', id);
      this.sql.exec('UPDATE acct SET tv = ?, sv = NULL, svn = 0, svt = 0, sum = NULL, bonus = 0, auto = ?, t = ? WHERE id = ?', tv, auto, now, id);
      if (dev) {   // 처음 연결할 때처럼 이 기기가 올린 것과 맡아 둔 이름을 계정으로
        this.sql.exec('UPDATE OR IGNORE sub SET dev = ? WHERE dev = ?', id, dev); this.sql.exec('UPDATE OR IGNORE spts SET dev = ? WHERE dev = ?', id, dev);
        this.sql.exec('UPDATE nick SET dev = ? WHERE dev = ?', id, dev);
      }
      this.sql.exec('INSERT INTO wipe (acct, day, t) VALUES (?, ?, ?) ON CONFLICT (acct) DO UPDATE SET day = excluded.day, t = excluded.t', id, kst(now), now);
      this.sql.exec('INSERT INTO rst (acct, t) VALUES (?, ?) ON CONFLICT (acct) DO UPDATE SET t = excluded.t', id, now);
      if (dev) this.dresOk(dev, id);   // 새로 시작했어요(그 기기의 다른 계정은 그대로 둬요)
    });
    if (dev) this.forget(dev, id); else this.forget(id);
    const nm = this.nickOf(id); this.rename(id, nm ? nm.nick : auto);
    return { ok: true, tok: await this.tokFor(id, tv, now + 1), a: id, p: w.p, auto, nick: nm ? nm.nick : auto, nn: nm ? nm.nick : '', bonus: false, svn: 0, svt: 0, sum: null };   // 새 토큰은 초기화 뒤에 받은 것으로(why가 reset으로 보지 않게)
  }
  acctDel(id) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM acct WHERE id = ?', id); this.sql.exec('DELETE FROM acode WHERE acct = ?', id);
      this.sql.exec('DELETE FROM sub WHERE dev = ?', id); this.sql.exec('DELETE FROM spts WHERE dev = ?', id); this.sql.exec('DELETE FROM nick WHERE dev = ?', id);
      this.sql.exec('DELETE FROM fcode WHERE acct = ?', id); this.sql.exec('DELETE FROM friend WHERE a = ? OR b = ?', id, id);
    });
    this.forget(id);
  }
  /* ---------- 친구 (12/20) ---------- */
  fcount(id) { return this.sql.exec('SELECT COUNT(*) AS n FROM friend WHERE a = ?', id).toArray()[0].n; }
  fcodeOf(id, now, renew) {   // 내 친구 코드(처음 물을 때 만들어요). renew면 새 코드로 바꿔서 예전 코드는 더 못 써요
    if (!renew) { const r = this.sql.exec('SELECT code FROM fcode WHERE acct = ?', id).toArray()[0]; if (r) return r.code; }
    for (let i = 0; i < 8; i++) {
      let c = ''; for (const x of crypto.getRandomValues(new Uint8Array(8))) c += FCH[x & 31];
      try { this.sql.exec('INSERT INTO fcode (acct, code, t) VALUES (?, ?, ?) ON CONFLICT (acct) DO UPDATE SET code = excluded.code, t = excluded.t', id, c, now); return c; }
      catch (e) { if (!/UNIQUE/i.test(String(e && e.message))) throw e; }   // 다른 계정이 쓰는 코드와 겹치면(아주 드물어요) 다시 뽑아요
    }
    throw new Error('fcode');
  }
  async fid(id) { return (await this.sig('fid|' + id)).slice(0, 12); }   // 친구를 가리키는 번호(계정 번호는 보내지 않아요)
  fNick(id) { const nk = this.nickOf(id); if (nk) return nk.nick; const r = this.sql.exec('SELECT auto FROM acct WHERE id = ?', id).toArray()[0]; return (r && r.auto) || stNick(id, 0); }
  async friends(me, b, now) {
    const what = String(b.what || 'list');
    if (what === 'list') return this.flist(me, b, now);
    if (what === 'code') { this.fcodeOf(me, now, true); return this.flist(me, b, now); }
    if (what === 'del') {
      const f = String(b.fid || '');
      for (const r of this.sql.exec('SELECT b FROM friend WHERE a = ?', me).toArray()) if (sameStr(await this.fid(r.b), f)) { this.sql.exec('DELETE FROM friend WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)', me, r.b, r.b, me); break; }   // 끊으면 양쪽에서 같이 빠져요
      return this.flist(me, b, now);
    }
    if (what !== 'add') return { ok: false, err: 'what' };
    const code = String(b.code || '').toUpperCase().replace(/[^0-9A-Z]/g, ''), day = kst(now);
    if (!this.FL.has(day)) { this.FL.clear(); this.FL.set(day, new Map()); }
    const fl = this.FL.get(day), miss = fl.get(me) || 0;
    if (miss >= FTRY) return { ok: false, err: 'rate' };
    const r = code.length === 8 ? this.sql.exec('SELECT acct FROM fcode WHERE code = ?', code).toArray()[0] : null;
    if (!r) { fl.set(me, miss + 1); return { ok: false, err: 'code', left: FTRY - miss - 1 }; }
    if (r.acct === me) return { ok: false, err: 'self' };
    const has = this.sql.exec('SELECT 1 FROM friend WHERE a = ? AND b = ?', me, r.acct).toArray().length > 0;
    if (!has) {
      if (this.fcount(me) >= FMAX) return { ok: false, err: 'full' };
      if (this.fcount(r.acct) >= FMAX) return { ok: false, err: 'full2' };
      this.ctx.storage.transactionSync(() => {   // 코드를 받은 쪽도 바로 친구가 돼요(코드를 건넨 게 허락이라서요)
        this.sql.exec('INSERT OR IGNORE INTO friend (a, b, t) VALUES (?, ?, ?)', me, r.acct, now);
        this.sql.exec('INSERT OR IGNORE INTO friend (a, b, t) VALUES (?, ?, ?)', r.acct, me, now);
      });
    }
    return Object.assign(await this.flist(me, b, now), { added: this.fNick(r.acct), already: has });
  }
  async flist(me, b, now) {   // 친구 목록과 그날 결과. 오늘 차트는 내가 끝낸 뒤에만 숫자를 보여 줘요(끝낸 친구가 누군지만 먼저 보여요)
    const today = kst(now), day = +b.day, sc = SC.get(String(b.scen || '')), ok = sc && day >= kst(now - KEEP * DAY) && day <= today;
    const g = ok ? this.group(day, sc.id) : null, mine = g ? g.devs.get(me) || null : null, open = !!g && (!!mine || (day < today && !LIVE(day)) || this.dxOf(day, me));   // 같은 기기 규칙으로 빠졌어도 차트는 끝낸 거라 열어요
    const res = x => (!x ? null : !open ? { done: 1 } : { dir: x.dir, lev: x.lev, roi: x.roi, roi1: x.roi1, liq: !!x.liq, rank: x.dir ? above(g.rois, x.roi) + 1 : 0, rank1: x.dir ? above(g.rois1, x.roi1) + 1 : 0 });
    const L0 = this.sql.exec('SELECT b, t FROM friend WHERE a = ? ORDER BY t', me).toArray(), out = [];
    for (const r of L0) { const x = g ? g.devs.get(r.b) : null; out.push({ fid: await this.fid(r.b), nick: x ? x.nick : this.fNick(r.b), ttl: x ? x.ttl || '' : '', res: x ? res(x) : g && this.dxOf(day, r.b) ? { done: 1, xd: 1 } : null }); }   // 같은 기기 규칙으로 빠진 친구는 결과 숫자 없이 '끝냄'만 보여요(아직 안 한 것처럼 보이지 않게)
    const o = { ok: true, code: this.fcodeOf(me, now), n: out.length, max: FMAX, friends: out, nick: this.fNick(me) };
    if (g) { o.day = day; o.scen = sc.id; o.open = open; o.me = res(mine); o.ranked = g.rois.length; if (!mine && this.dxOf(day, me)) o.xdev = 1; }
    if (b.lg === 1) {   // 친구 리그: 이달(lgm이 지난달이면 지난달) 시즌 점수(시즌 순위표와 같은 점수, 친구 순서는 목록과 같아요)
      const cm = monOf(today), pm = prevMon(cm), m = +b.lgm === pm && pm >= SEA_M0 ? pm : cm, past = m !== cm, L = this.seaL(m);
      const pt = id => { const i = L.idx.get(id); if (i === undefined) return null; const x = L.arr[i]; return { pts: x.pts, p1: x.p1, days: x.days }; };
      const end = kNum(addDay(lastDay(m), 1)) * DAY - 9 * 3600e3;   // 그 달이 끝난 때(한국 시간 0시)
      o.lg = { m, me: pt(me), fr: out.map((f, i) => (past && L0[i].t >= end ? null : pt(L0[i].b))) };   // 지난달 리그는 그 달이 끝나기 전에 맺은 친구만
      if (past) {
        const M = o.lg.me, P = [M, ...o.lg.fr].filter(Boolean), rk = k => 1 + P.filter(x => x[k] > M[k]).length;
        Object.assign(o.lg, { past: 1, fin: !!L.fin, rk: M ? { n: P.length, a: rk('pts'), o: rk('p1') } : null });
      }
    }
    return o;
  }
  async acct(what, tok, b) {
    if (what === 'why') return await this.why(tok);   // 토큰이 안 맞아도 답해요(풀린 토큰으로 묻는 길이에요)
    const now = Date.now(), w = await this.who(tok, now);
    if (!w) return { ok: false, err: 'auth' };
    if (what !== 'delete' && DEVRE.test(String(b.dev || ''))) this.dTouch(kst(now), String(b.dev), w.id, now);   // 같은 기기 규칙: 오늘 이 기기를 이 계정이 썼어요
    const done = o => (w.fresh ? Object.assign(o, { tok: w.fresh }) : o);
    if (what === 'bonus') {   // 연결 보상은 계정마다 한 번(다른 기기에서 다시 연결해도 또 주지 않아요)
      const first = !w.bonus; if (first) this.sql.exec('UPDATE acct SET bonus = 1 WHERE id = ?', w.id);
      return done({ ok: true, first });
    }
    if (what === 'delete') { this.wipeAll('', w.id, now); return { ok: true, gone: true }; }   // 지운 날도 wipe에 남겨요(같은 계정으로 다시 와서 그날 차트를 또 올리지 못하게)
    if (what === 'fresh') return await this.acctFresh(w, b, now);
    if (what === 'friends') return done(await this.friends(w.id, b, now));
    if (what === 'load') {
      const o = { ok: true, svn: w.svn, svt: w.svt, sum: w.sum ? JSON.parse(w.sum) : null };
      if (b.want === 1 && w.svn) {
        if (this.drsOf(b.dev, w)) {   // 초기화한 기기에는 초기화 전 계정 기록을 플레이어가 고른 때만 내줘요(예전 게임 화면이 말없이 불러오던 길, 서버 13판)
          if (b.pick !== 1) return done(Object.assign(o, { ok: false, err: 'rs' }));
          this.dresOk(b.dev, w.id);
        }
        o.sv = this.sql.exec('SELECT sv FROM acct WHERE id = ?', w.id).toArray()[0].sv;
      }
      return done(o);
    }
    if (what === 'save') {   // 게임 기록 맡기기: 내가 마지막으로 본 판(base)이 서버 판과 같을 때만(다른 기기가 먼저 바꿨으면 conflict로 알려 줘요)
      const sv = typeof b.sv === 'string' ? b.sv : '';
      if (!sv || sv.length > SAVEMAX) return { ok: false, err: 'size' };
      if (+b.base !== w.svn && b.force !== 1) return done({ ok: false, err: 'conflict', svn: w.svn, svt: w.svt, sum: w.sum ? JSON.parse(w.sum) : null });
      let sum = null; if (b.sum && typeof b.sum === 'object') { const x = {}; for (const k of ['w', 'b', 'r', 'a', 'd', 'n']) if (Number.isFinite(+b.sum[k])) x[k] = +b.sum[k]; sum = JSON.stringify(x); }   // 요약: 순자산·잔고·판 수·업적 수·출석 일수·저장 기기 수 같은 숫자만
      const svn = w.svn + 1;
      this.sql.exec('UPDATE acct SET sv = ?, svn = ?, svt = ?, sum = ? WHERE id = ?', sv, svn, now, sum, w.id);   // 14판: 맡기기로는 기기 초기화 기록을 지우지 않아요(초기화 전에 열어 둔 화면도 맡길 수 있어서)
      return done({ ok: true, svn, svt: now });
    }
    return { ok: false, err: 'what' };
  }
  async view(day, scen, dev) { return board(this.group(day, scen), dev); }
}

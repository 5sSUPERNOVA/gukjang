/* 국장생존기 정산 규칙 (게임 화면과 순위표 서버가 같이 써요)
   게임은 판 중간의 이벤트(강제청산, 손절·익절 선) 시점을 stHit로 찾고,
   서버(worker/)는 stSim으로 매매 기록을 처음부터 다시 계산해 순위표 수익률을 정해요.
   이 파일을 바꾸면 게임과 서버가 함께 바뀌어요. */
var ST = { P: 20, FEE: 0.001, FUND: 0.005, DAY0: 20261215, S0: 20261218 };   // DAY0: 오늘의 차트 #1인 날, S0: 월 시즌 점수를 세기 시작한 날(순위표를 연 날)

/* 한 캔들 안의 가격 경로: 시가 → (저가·고가 중 먼저 닿는 쪽) → 종가, 세 구간을 같은 시간씩 */
function stCpts(s, i) { var o = s.o[i], h = s.h[i], l = s.l[i], c = s.c[i]; return c >= o ? [o, l, h, c] : [o, h, l, c]; }
function stPath(q, t) { var sg = Math.min(2, Math.floor(t * 3)), u = t * 3 - sg; return q[sg] + (q[sg + 1] - q[sg]) * u; }

/* 경로의 t0~t1 사이에서 가격이 처음 lo 아래로 가거나 hi 위로 가는 때. 없으면 null */
function stHit(q, t0, t1, lo, hi) {
  if (!(t1 >= t0)) return null;
  for (var sg = Math.min(2, Math.floor(t0 * 3)); sg < 3; sg++) {
    var a = sg / 3, b = (sg + 1) / 3, s0 = Math.max(t0, a), s1 = Math.min(t1, b);
    if (s1 < s0) break;
    var p0 = stPath(q, s0), p1 = stPath(q, s1);
    if (lo != null && p0 <= lo) return { t: s0, side: -1, p: p0 };
    if (hi != null && p0 >= hi) return { t: s0, side: 1, p: p0 };
    if (lo != null && p1 <= lo) return { t: s0 + (s1 - s0) * (p0 - lo) / (p0 - p1), side: -1, p: lo };
    if (hi != null && p1 >= hi) return { t: s0 + (s1 - s0) * (hi - p0) / (p1 - p0), side: 1, p: hi };
    if (b >= t1) break;
  }
  return null;
}

/* 포지션 계산 (R: {dir, m0, mAdd, ex, fees, mcut, cash, fills:[{p,n}]}) */
function stNQ(R) { var N = 0, Q = 0; for (var j = 0; j < R.fills.length; j++) { N += R.fills[j].n; Q += R.fills[j].n / R.fills[j].p; } return [N, Q]; }
function stM(R) { return R.m0 + R.mAdd + R.ex - R.fees - (R.mcut || 0); }
function stEq(R, p) { var a = stNQ(R); return Math.max(0, stM(R) + R.dir * (p * a[1] - a[0])); }
function stLiq(R) { var a = stNQ(R), m = stM(R); return R.dir > 0 ? (a[0] - m) / a[1] : (a[0] + m) / a[1]; }
/* 판 전체 수익률(건 돈 기준)이 r이 되는 가격. 손절·익절 선 */
function stRoiP(R, r) {
  if (r == null) return null;
  var a = stNQ(R), m = stM(R), B = (R.m0 + R.mAdd) * (1 + r) - (R.cash || 0);
  var p = R.dir > 0 ? (B - m + a[0]) / a[1] : (a[0] + m - B) / a[1];
  return p > 0 ? p : null;
}
/* 지금 걸려 있는 선: 롱은 아래(청산가·손절)와 위(익절), 숏은 반대 */
function stLines(R) {
  var lq = stLiq(R), sl = stRoiP(R, R.sl), tp = stRoiP(R, R.tp);
  if (R.dir > 0) return { lo: sl != null ? Math.max(lq, sl) : lq, hi: tp, loKind: sl != null && sl >= lq ? 'sl' : 'liq', hiKind: 'tp', liq: lq, sl: sl, tp: tp };
  return { lo: tp, hi: sl != null ? Math.min(lq, sl) : lq, loKind: 'tp', hiKind: sl != null && sl <= lq ? 'sl' : 'liq', liq: lq, sl: sl, tp: tp };
}
function stHalt(s, i) { return !s.co && s.v[i] === 0 && s.o[i] === s.c[i] && s.h[i] === s.l[i]; }
function stLocked(s, i) { return s.o[i] === s.c[i] && s.h[i] === s.l[i] && s.v[i] > 0; }
/* 이 캔들에 정리가 막히는지(거래정지, 점상·점하한가 반대 방향) */
function stBlocked(s, i, dir) {
  if (stHalt(s, i)) return true;
  if (s.lim && stLocked(s, i)) { var ch = s.c[i] / s.c[i - 1] - 1; if (ch <= -0.29 && dir > 0) return true; if (ch >= 0.29 && dir < 0) return true; }
  return false;
}

/* 매매 기록 다시 계산. acts: [{k, t, a, v}] (k: 몇째 캔들, t: 캔들 안 시간 0~1, k=-1은 첫 캔들 전)
   a: 'x' 지금 정리, 'h' 절반 정리, 'g' 증거금 더 넣기, 'm' 추가 증거금(광고), 'sl'·'tp' 손절·익절 선(v: 수익률, null이면 끔)
   돌려주는 값: {roi, liq, exK, exP, auto} */
function stSim(s, e, dir, lev, acts) {
  var P = ST.P, m0 = 1, N0 = m0 * lev;
  var R = { dir: dir, m0: m0, mAdd: 0, ex: 0, fees: N0 * ST.FEE + (lev > 10 ? m0 * ST.FUND : 0), mcut: 0, cash: 0, fills: [{ p: s.o[e], n: N0 }], sl: null, tp: null, out: false, liq: false, pend: false, exK: null, exP: null, auto: null, used: {} };
  var open = function () { return !R.out && !R.liq; };
  var A = (acts || []).filter(function (x) { return x && x.k >= -1 && x.k < P && x.t >= 0 && x.t <= 1; }).sort(function (a, b) { return a.k - b.k || a.t - b.t; });
  var ai = 0, k, blocked = false;
  var setLine = function (x) { if (x.a === 'sl') R.sl = x.v == null ? null : +x.v; else if (x.a === 'tp') R.tp = x.v == null ? null : +x.v; };
  while (ai < A.length && A[ai].k < 0) { setLine(A[ai]); ai++; }
  for (k = 0; k < P; k++) {
    var i = e + k, q = stCpts(s, i), t = 0, p = s.o[i];
    blocked = open() && stBlocked(s, i, dir);
    if (open()) { var lq0 = stLiq(R); if ((dir > 0 && p <= lq0) || (dir < 0 && p >= lq0)) { R.liq = true; R.exK = k; R.exP = p; } }
    if (R.pend && open() && !blocked) { R.out = true; R.pend = false; R.exK = k; R.exP = p; }
    if (open() && !blocked) { var L0 = stLines(R); if (L0.lo != null && p <= L0.lo && L0.loKind !== 'liq') { R.out = true; R.exK = k; R.exP = p; R.auto = L0.loKind; } else if (L0.hi != null && p >= L0.hi && L0.hiKind !== 'liq') { R.out = true; R.exK = k; R.exP = p; R.auto = L0.hiKind; } }
    for (;;) {
      var nx = ai < A.length && A[ai].k === k ? A[ai] : null, t1 = nx ? nx.t : 1;
      if (open() && !blocked && t1 >= t) {
        var L = stLines(R), h = stHit(q, t, t1, L.lo, L.hi);
        if (h) { var kind = h.side < 0 ? L.loKind : L.hiKind; if (kind === 'liq') R.liq = true; else { R.out = true; R.auto = kind; } R.exK = k; R.exP = h.p; }
      }
      t = Math.max(t, t1);
      if (!nx) break;
      ai++; p = stPath(q, t);
      if (!open()) continue;
      if (nx.a === 'x') { if (blocked) R.pend = true; else { R.out = true; R.pend = false; R.exK = k; R.exP = p; } }
      else if (nx.a === 'h') { if (!blocked && !R.used.h) { var eh = stEq(R, p); R.cash += eh * 0.5; R.mcut += stM(R) * 0.5; for (var j = 0; j < R.fills.length; j++) R.fills[j].n *= 0.5; R.used.h = true; } }
      else if (nx.a === 'g') { if (!blocked && !R.used.g && !R.used.h && k >= 1 && k <= P - 2) { var n = N0 * 0.5; R.fills.push({ p: p, n: n }); R.mAdd = m0 * 0.5; R.fees += n * ST.FEE; R.used.g = true; } }
      else if (nx.a === 'm') { if (!R.used.m) { R.ex += m0 * 0.2; R.used.m = true; } }
      else if (nx.a === 'sl' || nx.a === 'tp') setLine(nx);
    }
  }
  if (open()) { R.exK = P - 1; R.exP = s.c[e + P - 1]; }
  var base = R.m0 + R.mAdd, eqv = R.cash + (R.liq ? 0 : stEq(R, R.exP));
  return { roi: (eqv - base) / base, liq: R.liq, exK: R.exK, exP: R.exP, auto: R.auto, half: !!R.used.h };
}
/* 시세가 있는 시나리오만 남겨요(코인·환율처럼 아직 데이터가 없는 건 빠져요). 게임(init)과 서버가 같은 규칙으로 걸러야 오늘의 차트가 같아요.
   ser(id): 바로 읽을 수 있는 시세(없으면 null), meta(id): 종목 목록에 있는지, H: 진입 전에 보여 주는 캔들 수 */
function stScenList(SC, ser, meta, H) {
  return SC.filter(function (sc) { var s = ser(sc.s); if (s) { var e = s.d.indexOf(stKNum(+sc.e)); return e >= H && e + ST.P <= s.n; } return !!meta(sc.s); });
}
/* 오늘의 차트: 날짜(YYYYMMDD)마다 시나리오 하나. 한 바퀴 동안 모든 시나리오가 한 번씩 나오고, 바퀴마다 순서를 새로 섞어요.
   바퀴가 바뀔 때 지난 바퀴 마지막 m일의 차트가 새 바퀴 첫 m일에 또 나오지 않게 가운데 칸과만 바꿔요(끝 m칸은 그대로 둬서 다음 바퀴 계산과 맞아요).
   새 차트: add(YYYYMMDD)가 있는 시나리오는 그날 오늘의 차트로 처음 나와요(모두가 처음 보는 차트). 그날은 기존 순서를 하루 쉬고,
   다음 바퀴부터 다른 차트와 같이 섞여요. 그래서 새 차트를 더해도 지난날·오늘·새 차트 전날까지의 오늘의 차트는 그대로예요(add는 늘 이틀 뒤부터).
   SC: 시세가 있는 시나리오(stScenList), ALL: 시나리오 전체. 새 차트 날짜는 시세가 늦게 들어와도 순서가 흔들리지 않게 ALL에서 세요 */
function stKNum(k) { return Math.round(Date.UTC(Math.floor(k / 1e4), Math.floor(k / 100) % 100 - 1, k % 100) / 864e5); }
function stDaily(SC, t, ALL) {
  var tn = stKNum(t), d0 = stKNum(ST.DAY0), A = ALL || SC, has = {}, deb = {}, dd = [], i, j;
  SC.forEach(function (x) { has[x.id] = 1; });
  A.forEach(function (x) { if (x.add) { var n = stKNum(+x.add); if (!deb[n]) dd.push(n); deb[n] = 1; } });
  dd.sort(function (a, b) { return a - b; });
  var byId = function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; };
  if (deb[tn]) { var nw = SC.filter(function (x) { return x.add && stKNum(+x.add) === tn; }).sort(byId); if (nw.length) return nw[0]; }   // 새 차트 날
  var bi = function (n) { var k = n - d0; for (var q = 0; q < dd.length && dd[q] < n; q++) if (dd[q] >= d0) k--; return k; };   // 새 차트 날을 뺀 기존 차트 날 번호
  var base = SC.filter(function (x) { return !x.add; }), NEWS = A.filter(function (x) { return x.add; }).map(function (x) { return { x: x, b: bi(stKNum(+x.add)) }; });
  var pool = function (s) { return base.concat(NEWS.filter(function (o) { return o.b < s; }).map(function (o) { return o.x; })); };   // 새 차트는 나온 날 뒤에 시작하는 바퀴부터
  var ord = function (L, c) {
    var h = function (id) { var x = (2166136261 ^ c) >>> 0; for (var q = 0; q < id.length; q++) { x ^= id.charCodeAt(q); x = Math.imul(x, 16777619) >>> 0; } return x; };
    return L.slice().sort(function (a, b) { return h(a.id) - h(b.id) || (a.id < b.id ? -1 : 1); });
  };
  var dn = bi(tn), s = 0, cy = 0, P = pool(0), prev = null;
  if (!P.length) return SC[0];
  if (dn < 0) { cy = Math.floor(dn / P.length); s = cy * P.length; }   // DAY0 전 날짜(쓰지 않지만 예전과 같게)
  else while (dn >= s + P.length) { prev = P; s += P.length; cy++; P = pool(s); }
  var o = ord(P, cy), n = P.length, m = Math.min(7, Math.floor(n / 3));
  if (cy > 0 && m > 0) {
    var tail = {}, pv = ord(prev || P, cy - 1); pv.slice(pv.length - m).forEach(function (x) { tail[x.id] = 1; });
    for (i = 0, j = m; i < m; i++) if (tail[o[i].id]) { while (j < n - m && tail[o[j].id]) j++; if (j < n - m) { var w = o[i]; o[i] = o[j]; o[j] = w; j++; } }
  }
  var k = dn - s;
  for (i = 0; i < n; i++) { var c = o[(k + i) % n]; if (has[c.id]) return c; }   // 시세가 아직 없는 새 차트 자리는 다음 차트로
  return SC[0];
}
/* 순위표 닉네임: 기기 번호(dev)와 바꾼 횟수(nk)로만 정해요. 직접 쓰는 이름이 없어서 욕설·개인정보 걱정이 없어요 */
/* 월 시즌 점수: 오늘의 차트를 끝내면 10점, 포지션을 잡았으면 그날 다른 사람 중 몇 %를 앞섰는지(수익률이 같으면 반씩)로 0~40점 더.
   L: 나보다 낮은 사람 수, E: 나와 같은 사람 수(나 포함), n: 포지션을 잡고 끝낸 사람 수. 1등 50점, 꼴찌 10점, 혼자면 30점.
   크게 걸어 1등을 해도 하루 50점이 끝이라 매일 꾸준히 하는 사람이 앞서요 */
function stSeaPts(L, E, n) { return 10 + (n > 1 ? Math.round(40 * (L + (E - 1) / 2) / (n - 1)) : n === 1 ? 20 : 0); }
/* 개근 개미 시즌 칭호: 그 달에 오늘의 차트를 끝낸 날 수. 첫 시즌(2026년 12월)은 12/18부터라 10일 */
function stNeed(m) { return m === Math.floor(ST.S0 / 100) ? 10 : 20; }
/* 시즌 등급 (12/20): 순위표가 두 개(수익률, 1배 기준)라 시즌 점수도 둘이고, 등급도 따로 매겨요.
   하루 최대 50점이라 기준은 '시즌 날 수 × 50점'의 10·25·45·60·75%(10점 단위)예요. 날 수는 그 달 날 수(첫 시즌은 12/18부터 14일).
   1 브론즈, 2 실버, 3 골드, 4 플래티넘, 5 다이아. 6 마스터는 시즌이 끝났을 때 다이아이면서 상위 1% 안(최소 1등, 참가 10명 이상) */
var ST_TIERF = [0.1, 0.25, 0.45, 0.6, 0.75];
function stSeaDays(m) { var y = Math.floor(m / 100), mo = m % 100, n = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return m === Math.floor(ST.S0 / 100) ? n - (ST.S0 % 100) + 1 : n; }
function stTierPts(m) { var D = stSeaDays(m); return ST_TIERF.map(function (f) { return Math.round(D * 50 * f / 10) * 10; }); }
function stTier(pts, m) { var T = stTierPts(m), t = 0; for (var i = 0; i < T.length; i++) if (pts >= T[i]) t = i + 1; return t; }
function stMaster(pts, m, rank, n) { return n >= 10 && stTier(pts, m) >= 5 && rank <= Math.max(1, Math.ceil(n * 0.01)); }

var ST_ADJ = ['든든한', '재빠른', '느긋한', '용감한', '침착한', '꼼꼼한', '씩씩한', '반짝이는', '묵묵한', '부지런한', '대담한', '신중한', '유쾌한', '차분한', '날쌘', '끈질긴', '배짱 있는', '눈치 빠른', '계획적인', '낙천적인'];
var ST_NOUN = ['개미', '일개미', '병정개미', '불개미', '왕개미', '꿀개미', '잎꾼개미', '새내기 개미', '고수 개미', '단타 개미', '장투 개미', '차트 개미'];
function stHash(t) { var x = 2166136261 >>> 0; for (var i = 0; i < t.length; i++) { x ^= t.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x; }
function stNick(dev, nk) { var k = String(dev) + ':' + (nk | 0), h = stHash(k), g = stHash('#' + k); return ST_ADJ[h % ST_ADJ.length] + ' ' + ST_NOUN[Math.floor(h / ST_ADJ.length) % ST_NOUN.length] + ' ' + (1000 + g % 9000); }
/* 직접 정한 닉네임 (12/19): 2~8자, 한글 완성 글자·영문·숫자만(띄어쓰기 없음), 글자가 하나는 있어야 해요.
   욕설·혐오·성적인 말, 운영자 사칭, 전화번호 같은 긴 숫자는 막아요. 게임(바로 알려 주기)과 서버(최종 검사)가 같은 규칙을 써요.
   같은 이름은 한 사람만: 서버가 소문자로 바꾼 stNnKey로 겹치는지 봐요. */
var ST_NNMIN = 2, ST_NNMAX = 8;
var ST_NNBAD = ['시발', '씨발', '씨바', '쉬발', '슈발', '시팔', '씨팔', '씹', '씨빨', '십새', '십쉐', '병신', '븅신', '빙신', '등신', '좆', '좃', '존나', '졸라', '개새', '개색', '개쌔', '개세끼', '새끼', '쌔끼', '섹기', '지랄', '미친놈', '미친년', '미친새', '엠창', '엄창', '느금', '니미', '니애미', '니엄마', '느개비', '애미', '애비', '썅', '쌍년', '쌍놈', '개년', '개놈', '창녀', '창년', '걸레', '보지', '자지', '보털', '섹스', '쎅스', '야동', '포르노', '자위', '강간', '성폭', '몸캠', '오나홀', '딸딸', '한남충', '한녀', '김치녀', '된장녀', '맘충', '급식충', '틀딱', '메갈', '일베', '워마드', '홍어', '쪽바리', '짱깨', '짱개', '깜둥', '흑형', '애자', '장애새', '운지', '노무노무', '자살', '자해', '마약', '필로폰', '운영자', '관리자', '운영진', '운영팀', '관리팀', '국장생존기', '공식', '개발자', '존버선배', 'fuck', 'fuk', 'fck', 'shit', 'bitch', 'btch', 'asshole', 'cunt', 'dick', 'pussy', 'porn', 'sex', 'nigg', 'fag', 'rape', 'nazi', 'hitler', 'admin', 'official', 'moderator', 'staff', 'tlqkf', 'qudtls', 'whssk', 'rotorl', 'wlfkf', 'sibal', 'ssibal', 'shibal', 'sival', 'byungsin', 'byeongsin', 'jonna', 'gaesaekki', 'gaesaeki'];
function stNnKey(s) { return String(s == null ? '' : s).normalize('NFC').toLowerCase(); }
function stNnBad(s) {   // 괜찮으면 '', 아니면 이유: short long char digit digits word
  s = String(s == null ? '' : s).normalize('NFC');
  if (s.length < ST_NNMIN) return 'short';
  if (s.length > ST_NNMAX) return 'long';
  if (!/^[가-힣a-zA-Z0-9]+$/.test(s)) return 'char';
  if (!/[가-힣a-zA-Z]/.test(s)) return 'digit';
  if (/[0-9]{5,}/.test(s)) return 'digits';
  var k = s.toLowerCase(), ko = k.replace(/[0-9a-z]/g, ''), LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b' };
  var en = k.replace(/[0-9]/g, function (d) { return LEET[d] || ''; }).replace(/[^a-z]/g, ''), en2 = k.replace(/[^a-z]/g, '');   // 숫자를 글자로 바꾼 것과 숫자를 뺀 것 둘 다 봐요
  for (var i = 0; i < ST_NNBAD.length; i++) { var w = ST_NNBAD[i]; if (k.indexOf(w) >= 0 || ko.indexOf(w) >= 0 || en.indexOf(w) >= 0 || en2.indexOf(w) >= 0) return 'word'; }
  return '';
}
var ST_NNWHY = { short: '2자 이상으로 지어 주세요', long: '8자까지 쓸 수 있어요', char: '한글·영문·숫자만 쓸 수 있어요. 띄어쓰기, 기호, ㅋ 같은 낱자는 빼 주세요', digit: '글자가 하나는 들어가야 해요', digits: '숫자는 4개까지 이어 쓸 수 있어요', word: '쓸 수 없는 말이 들어 있어요', block: '쓸 수 없는 이름이에요', taken: '다른 개미가 벌써 쓰는 이름이에요' };
if (typeof module !== 'undefined' && module.exports) module.exports = { ST: ST, stCpts: stCpts, stPath: stPath, stHit: stHit, stSim: stSim, stLines: stLines, stEq: stEq, stLiq: stLiq, stRoiP: stRoiP, stBlocked: stBlocked, stNick: stNick, stDaily: stDaily, stKNum: stKNum, stScenList: stScenList, stSeaPts: stSeaPts, stNeed: stNeed, stSeaDays: stSeaDays, stTierPts: stTierPts, stTier: stTier, stMaster: stMaster, stNnBad: stNnBad, stNnKey: stNnKey, ST_NNWHY: ST_NNWHY, ST_NNMAX: ST_NNMAX };

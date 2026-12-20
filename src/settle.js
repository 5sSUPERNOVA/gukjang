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
/* 오늘의 차트: 날짜(YYYYMMDD)마다 시나리오 하나. 한 바퀴 동안 모든 시나리오가 한 번씩 나오고, 바퀴마다 섞는 순서(ord)가 새로 바뀌어요.
   새 차트: add(YYYYMMDD)가 있는 시나리오는 그날 오늘의 차트로 처음 나와요(모두가 처음 보는 차트). 그날은 기존 순서를 하루 쉬고,
   다음 바퀴부터 다른 차트와 같이 섞여요. add는 늘 이틀 뒤부터라 지난날·오늘의 차트는 그대로예요(그날 정한 차트는 daily/ 파일로도 고정돼요).
   12/20 개편: 섞은 순서를 그대로 쓰지 않고, 바퀴마다 날짜 순서대로 한 칸씩 골라 채워요(섞은 순서는 고르는 차례로만 써요).
   - 같은 차트는 ST_GAP(60)일 안에 다시 안 나와요. 지난 바퀴에 나온 날이나 처음 나온 날부터 세요. 고를 차트가 없으면 가장 오래 쉰 차트.
   - 이달의 주제(stTheme) 날(stThemeDay: 1·4·7…28일)은 그 달 주제 묶음에서 골라요. 다른 날에는 이 바퀴에 남은 주제 날에 쓸 차트를 아껴 둬요.
   - 될 수 있으면 같은 시세는 ST_SGAP(12)일 안에, 같은 묶음은 이틀 연속으로 안 나오게 해요.
   - ST_FRZ(2026-12-31)까지의 날은 예전 규칙(섞은 순서 그대로, 바퀴가 바뀔 때 끝 m일만 바꾸기)으로 정해요.
   SC: 시세가 있는 시나리오(stScenList), ALL: 시나리오 전체. 새 차트 날짜는 시세가 늦게 들어와도 순서가 흔들리지 않게 ALL에서 세요.
   계산한 바퀴는 같은 목록이면 기억해 뒀다가 이어 써요(ST_CC) */
var ST_GAP = 60, ST_SGAP = 12, ST_FRZ = 20261231, ST_CC = { sig: null, L: [] };
function stKNum(k) { return Math.round(Date.UTC(Math.floor(k / 1e4), Math.floor(k / 100) % 100 - 1, k % 100) / 864e5); }
function stKey(n) { var t = new Date(n * 864e5); return t.getUTCFullYear() * 10000 + (t.getUTCMonth() + 1) * 100 + t.getUTCDate(); }
function stDaily(SC, t, ALL) {
  var tn = stKNum(t), d0 = stKNum(ST.DAY0), A = ALL || SC, has = {}, deb = {}, dd = [], i, j;
  SC.forEach(function (x) { has[x.id] = 1; });
  A.forEach(function (x) { if (x.add) { var n = stKNum(+x.add); if (!deb[n]) dd.push(n); deb[n] = 1; } });
  dd.sort(function (a, b) { return a - b; });
  var byId = function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; };
  var debOf = function (n) { var nw = SC.filter(function (x) { return x.add && stKNum(+x.add) === n; }).sort(byId); return nw.length ? nw[0] : null; };
  if (deb[tn]) { var nw0 = debOf(tn); if (nw0) return nw0; }   // 새 차트 날
  var bi = function (n) { var k = n - d0; for (var q = 0; q < dd.length && dd[q] < n; q++) if (dd[q] >= d0) k--; return k; };   // 새 차트 날을 뺀 기존 차트 날 번호
  var base = SC.filter(function (x) { return !x.add; }), NEWS = A.filter(function (x) { return x.add; }).map(function (x) { return { x: x, b: bi(stKNum(+x.add)) }; });
  var pool = function (s) { return base.concat(NEWS.filter(function (o) { return o.b < s; }).map(function (o) { return o.x; })); };   // 새 차트는 나온 날 뒤에 시작하는 바퀴부터
  var ord = function (L, c) {
    var h = function (id) { var x = (2166136261 ^ c) >>> 0; for (var q = 0; q < id.length; q++) { x ^= id.charCodeAt(q); x = Math.imul(x, 16777619) >>> 0; } return x; };
    return L.slice().sort(function (a, b) { return h(a.id) - h(b.id) || (a.id < b.id ? -1 : 1); });
  };
  var pick = function (o, k) { var n = o.length; for (var q = 0; q < n; q++) { var c = o[(k + q) % n]; if (has[c.id]) return c; } return SC[0]; };   // 시세가 아직 없는 자리는 다음 차트로
  var dn = bi(tn), P0 = pool(0);
  if (!P0.length) return SC[0];
  if (dn < 0) { var cy0 = Math.floor(dn / P0.length); return pick(ord(P0, cy0), dn - cy0 * P0.length); }   // DAY0 전 날짜(쓰지 않지만 예전과 같게)
  var sig = SC.length + '|' + A.map(function (x) { return x.id + (x.add ? '@' + x.add : '') + (has[x.id] ? '' : '!'); }).join(',');
  if (ST_CC.sig !== sig) ST_CC = { sig: sig, L: [] };
  var L = ST_CC.L;
  for (i = 0; i < L.length; i++) if (dn < L[i].s + L[i].o.length) return pick(L[i].o, dn - L[i].s);
  var frz = stKNum(ST_FRZ), DEB = {}, TG = stThemeIdx();
  dd.forEach(function (n) { DEB[n] = debOf(n); });
  var grp = function (x) { return TG[x.id] || '#' + x.id; };
  while (true) {
    var c = L.length, pv = c ? L[c - 1] : null, s = pv ? pv.s + pv.o.length : 0, P = pool(s), R = ord(P, c), n = R.length, D = new Array(n), o = new Array(n), used = {};
    var x0 = d0 + s; for (j = 0; j < dd.length; j++) { if (dd[j] < d0) continue; if (dd[j] <= x0) x0++; else break; }
    while (DEB[x0] !== undefined) x0++;
    for (j = 0; j < n; j++) { D[j] = x0; x0++; while (DEB[x0] !== undefined) x0++; }   // 바퀴의 칸마다 날짜(새 차트 날은 건너뛰어요)
    var f = 0;
    if (D[0] <= frz) {   // 예전 규칙으로 정한 날
      var old = R.slice(), m = Math.min(7, Math.floor(n / 3));
      if (c > 0 && m > 0) {
        var tail = {}, po = ord(pv.P, c - 1); po.slice(po.length - m).forEach(function (y) { tail[y.id] = 1; });
        for (i = 0, j = m; i < m; i++) if (tail[old[i].id]) { while (j < n - m && tail[old[j].id]) j++; if (j < n - m) { var w = old[i]; old[i] = old[j]; old[j] = w; j++; } }
      }
      while (f < n && D[f] <= frz) { o[f] = old[f]; used[old[f].id] = 1; f++; }
    }
    var last = {}, sl = {}, dg = {};   // 차트별 마지막으로 나온 날, 시세별 마지막으로 나온 날, 날짜별 묶음
    P.forEach(function (y) { last[y.id] = y.add ? stKNum(+y.add) : -1e9; });
    if (pv) for (j = 0; j < pv.o.length; j++) { last[pv.o[j].id] = pv.D[j]; if (!(sl[pv.o[j].s] >= pv.D[j])) sl[pv.o[j].s] = pv.D[j]; dg[pv.D[j]] = grp(pv.o[j]); }
    var dq = 0;
    var debUpTo = function (lim) { while (dq < dd.length && dd[dq] < lim) { var y = DEB[dd[dq]]; if (y) { if (!(sl[y.s] >= dd[dq])) sl[y.s] = dd[dq]; dg[dd[dq]] = grp(y); } dq++; } };   // lim 전까지 나온 새 차트
    var need = {}, avail = {}, th = new Array(n), rest = {};   // 남은 주제 날 수, 아직 안 쓴 주제 차트 수, 칸의 주제, 곧 주제 달이 오는 묶음
    for (j = f; j < n; j++) { var kk = stKey(D[j]), T = stThemeDay(kk) ? stTheme(Math.floor(kk / 100)) : null; th[j] = T ? T.k : ''; if (T) need[T.k] = (need[T.k] || 0) + 1; }
    var rs = {};   // 아직 안 쓴 차트의 시세별 수: 같은 시세가 여럿 남았으면 먼저 써서 바퀴 끝에 몰리지 않게 해요
    R.forEach(function (y) { if (!used[y.id]) { rs[y.s] = (rs[y.s] || 0) + 1; if (TG[y.id] && has[y.id]) avail[TG[y.id]] = (avail[TG[y.id]] || 0) + 1; } });
    for (j = 0; j < f; j++) { debUpTo(D[j]); if (!(sl[o[j].s] >= D[j])) sl[o[j].s] = D[j]; dg[D[j]] = grp(o[j]); }
    for (var k = f; k < n; k++) {
      var Dk = D[k], tk = th[k], best = null, bs = 1e9, far = null, fd = -1;
      debUpTo(Dk);
      if (tk) need[tk]--;
      for (i = 0; i < n; i++) {
        var y = R[i]; if (used[y.id]) continue;
        var g = TG[y.id] || '', rel = Dk - last[y.id] >= ST_GAP;
        if (!rel) { var gp = (has[y.id] ? 1e6 : 0) + Dk - last[y.id]; if (gp > fd) { fd = gp; far = y; } continue; }
        var sc = has[y.id] ? 0 : 64;
        if (tk) { if (g !== tk) sc += 16; }
        else if (g && avail[g] <= (need[g] || 0)) sc += 16;
        if (Dk - (sl[y.s] == null ? -1e9 : sl[y.s]) < ST_SGAP) sc += 4;
        if (!tk && (dg[Dk - 1] === grp(y) || (k + 1 < n && D[k + 1] === Dk + 1 && th[k + 1] && th[k + 1] === g))) sc += 2;   // 어제와 같은 묶음, 내일이 이 묶음의 주제 날
        sc = sc * 100 - Math.min(90, (rs[y.s] - 1) * 30);
        if (sc < bs) { bs = sc; best = y; }
      }
      var z = best || far; o[k] = z; used[z.id] = 1; rs[z.s]--;
      if (TG[z.id] && has[z.id]) avail[TG[z.id]]--;
      if (!(sl[z.s] >= Dk)) sl[z.s] = Dk; dg[Dk] = grp(z);
    }
    L.push({ s: s, o: o, D: D, P: P });
    if (dn < s + n) return pick(o, dn - s);
    if (L.length > 400) return pick(o, (dn - s) % n);   // 기기 시계가 터무니없이 먼 날짜일 때(쓰지 않음)
  }
}
/* 이달의 주제 (12/20): 2027년 1월부터 달마다 사건 묶음 하나를 정해서, 그 달 1·4·7…28일(10일)의 오늘의 차트는 그 묶음에서 나와요.
   묶음은 9개를 차례로 돌아요(ST_THORD). ids: 묶음에 드는 시나리오. 한 시나리오는 한 묶음에만 들어요.
   2027년 1~3월과 4월 1·4일은 새 차트가 나오는 날이라 scenarios.json의 add 날짜를 주제 날에 맞춰 뒀어요. 그 뒤로는 stDaily가 주제 날에 맞춰 골라요 */
var ST_TH0 = 202701, ST_THORD = ['chip', 'bio', 'ship', 'index', 'cmdty', 'gov', 'plat', 'future', 'theme'];
var ST_THEME = {
  chip: { nm: '반도체의 달', ttl: '칩 헌터', d: '삼성전자·SK하이닉스와 반도체 장비주. 메모리 겨울과 AI 랠리 사이를 오간 차트가 나온다.',
    ids: ['ss_9man', 'ss_5man', 'ss_2026', 'hynix_black', 'hanmi_hbm', 'hynix_winter', 'ss_4man', 'hynix_deepseek', 'ss_10man', 'hynix_limit', 'hanmi_semi', 'sds_ai', 'fadu_shock', 'autoever_nvda', 'kospi_midterm'] },
  bio: { nm: '바이오의 달', ttl: '임상 감별사', d: '신약 계약, 임상 결과, FDA 심사. 발표 하루에 위아래로 크게 갈린 제약·바이오 차트가 나온다.',
    ids: ['shinpoong', 'seegene', 'alteogen_msd', 'yuhan_fda', 'skchem_az', 'skbio_ph3', 'ildong_shionogi', 'hanmisci_oci', 'hlb_crl', 'olix_lilly', 'abl_gsk', 'peptron_lilly', 'alteogen_roy', 'hanmi_genentech', 'lunit_summit', 'hanmi_msd', 'abl_sanofi'] },
  ship: { nm: '조선·방산의 달', ttl: '조선소 선장', d: '수주 소식, 전쟁과 휴전, 정부 사이의 계약. 배와 무기와 원전을 만드는 회사들의 차트가 나온다.',
    ids: ['hmm_2021', 'hanwha_rights', 'victek_nk', 'shi_qatar', 'rotem_poland', 'dsme_hanwha', 'doosan_poland', 'hanocean_trump', 'hanocean_masga', 'hanocean_canada', 'lig_iran', 'daewoo_peace', 'kepco_rally'] },
  index: { nm: '지수의 달', ttl: '폭락장 생존자', d: '코스피·코스닥 지수와 선물. 서킷브레이커, 블랙먼데이, 삼천피와 오천피까지 시장 전체가 움직인 날의 차트가 나온다.',
    ids: ['covid_ss', 'kospi_covid', 'kospi_3000', 'kospi_black', 'kospi_5000', 'k200_black', 'kosdaq_covid', 'kospi_2026', 'kospi_9000', 'kospi_0728', 'kospi_tariff', 'mirae_5000', 'kospi_fomc22', 'kospi_cpi22', 'kosdaq_martial', 'kospi_tax', 'kosdaq_thu'] },
  cmdty: { nm: '원자재의 달', ttl: '원자재 상인', d: '유가, 금, 은, 구리, 곡물. 전쟁과 감산, 가뭄처럼 바다 건너 소식에 흔들린 원자재 차트가 나온다.',
    ids: ['wti_2022', 'wti_2020', 'gold_2020', 'silver_2020', 'gold_2025', 'oil_negative', 'copper_10k', 'copper_recession', 'silver_svb', 'oil_opec', 'copper_squeeze', 'copper_tariff', 'wti_12day', 'silver_warsh', 'wti_iran', 'oil_peace', 'gold_war', 'wti_blockade', 'gold_2024', 'soy_drought', 'soil_iran', 'kogas_east'] },
  gov: { nm: '세력과 공시의 달', ttl: '공시 탐정', d: '경영권 다툼, 인수합병, 늦은 밤 공시, 주가조작. 주인이 바뀌거나 숨은 손이 움직인 차트가 나온다.',
    ids: ['sg_daesung', 'youngpoong', 'kz_war', 'sm_war', 'hanjin_hoban', 'meritz_merge', 'kiwoom_ypp', 'sf_spike', 'isu_rights', 'taeyoung_wo', 'cnt_lee', 'asiana_ke'] },
  plat: { nm: '플랫폼·소비의 달', ttl: '트렌드 개미', d: '카카오와 게임사, 화장품과 라면, 여행. 사람들이 쓰고 즐기는 것에 따라 오르내린 차트가 나온다.',
    ids: ['kakao_fire', 'hybe_bts', 'kakaogames_odin', 'pearl_dokkaebi', 'nc_bns2', 'kakao_reg', 'krafton_buyback', 'samyang_buldak', 'amore_q2', 'hanatour_vax', 'apr_q1', 'apr_cut', 'kakaopay_cpi', 'lge_mobile', 'wemade_delist'] },
  future: { nm: '배터리와 로봇의 달', ttl: '미래 산업 개척자', d: '2차전지 광풍과 로봇 회사. 전기차, 에너지 저장, 휴머노이드처럼 다음 산업을 노린 차트가 나온다.',
    ids: ['ecopro_peak', 'posco_peak', 'kia_apple', 'lgchem_split', 'lge_magna', 'ecobm_short', 'ecopro_ess', 'ecopro_robot', 'hsol_ira', 'dsrobot_merge', 'rainbow_ss', 'hyundai_atlas', 'lge_robot'] },
  theme: { nm: '테마주의 달', ttl: '테마주 사냥꾼', d: '초전도체, 우주, 코인, 재개발, 밸류업. 소문과 기대만으로 하늘과 바닥을 오간 테마주 차트가 나온다.',
    ids: ['lk99', 'seonam_lk99', 'hyundai_pbr', 'sampyo_seongsu', 'cert_2020', 'mirae_spacex', 'danal_btc', 'kakaopay_stable', 'nc_nft', 'hsol_space'] }
};
var ST_TGI = null;
function stThemeIdx() { if (!ST_TGI) { ST_TGI = {}; for (var k in ST_THEME) ST_THEME[k].ids.forEach(function (id) { ST_TGI[id] = k; }); } return ST_TGI; }   // 시나리오 → 묶음
function stTheme(m) {   // m: YYYYMM. 그 달의 주제(없으면 null)
  if (!(m >= ST_TH0)) return null;
  var i = (Math.floor(m / 100) - Math.floor(ST_TH0 / 100)) * 12 + (m % 100) - (ST_TH0 % 100), k = ST_THORD[((i % ST_THORD.length) + ST_THORD.length) % ST_THORD.length], T = ST_THEME[k];
  return { k: k, m: m, nm: T.nm, ttl: T.ttl, d: T.d, ids: T.ids };
}
function stThemeDay(t) { var d = t % 100; return d <= 28 && (d - 1) % 3 === 0 && !!stTheme(Math.floor(t / 100)); }   // 주제 날: 1·4·7…28일
var ST_THN = 10, ST_THG = 7;   // 주제 날 수, 주제 칭호에 필요한 주제 차트 수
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
var ST_NNWHY = { short: '2자 이상으로', long: '8자까지만', char: '한글·영문·숫자만 가능. 띄어쓰기, 기호, ㅋ 같은 낱자는 빼기', digit: '글자가 하나는 들어가야 함', digits: '숫자는 4개까지만 이어 쓰기 가능', word: '쓸 수 없는 말이 들어 있음', block: '쓸 수 없는 이름', taken: '다른 개미가 이미 쓰는 이름' };
if (typeof module !== 'undefined' && module.exports) module.exports = { ST: ST, stCpts: stCpts, stPath: stPath, stHit: stHit, stSim: stSim, stLines: stLines, stEq: stEq, stLiq: stLiq, stRoiP: stRoiP, stBlocked: stBlocked, stNick: stNick, stDaily: stDaily, stKNum: stKNum, stKey: stKey, stTheme: stTheme, stThemeDay: stThemeDay, stThemeIdx: stThemeIdx, ST_THEME: ST_THEME, ST_THORD: ST_THORD, ST_THN: ST_THN, ST_THG: ST_THG, ST_GAP: ST_GAP, stScenList: stScenList, stSeaPts: stSeaPts, stNeed: stNeed, stSeaDays: stSeaDays, stTierPts: stTierPts, stTier: stTier, stMaster: stMaster, stNnBad: stNnBad, stNnKey: stNnKey, ST_NNWHY: ST_NNWHY, ST_NNMAX: ST_NNMAX };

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
   돌려주는 값: {roi, liq, exK, exP, auto}
   K: 앞 K개 캔들만 계산(12/21, 판 하루치씩). 그때까지 포지션이 열려 있으면 {open: true, pend}만 돌려줘요(K 뒤 캔들은 안 봐요) */
function stSim(s, e, dir, lev, acts, K) {
  var P = ST.P, KK = K == null ? P : Math.max(0, Math.min(P, K)), m0 = 1, N0 = m0 * lev;
  var R = { dir: dir, m0: m0, mAdd: 0, ex: 0, fees: N0 * ST.FEE + (lev > 10 ? m0 * ST.FUND : 0), mcut: 0, cash: 0, fills: [{ p: s.o[e], n: N0 }], sl: null, tp: null, out: false, liq: false, pend: false, exK: null, exP: null, auto: null, used: {} };
  var open = function () { return !R.out && !R.liq; };
  var A = (acts || []).filter(function (x) { return x && x.k >= -1 && x.k < P && x.t >= 0 && x.t <= 1; }).sort(function (a, b) { return a.k - b.k || a.t - b.t; });
  var ai = 0, k, blocked = false;
  var setLine = function (x) { if (x.a === 'sl') R.sl = x.v == null ? null : +x.v; else if (x.a === 'tp') R.tp = x.v == null ? null : +x.v; };
  while (ai < A.length && A[ai].k < 0) { setLine(A[ai]); ai++; }
  for (k = 0; k < KK; k++) {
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
  if (KK < P && open()) return { open: true, pend: R.pend };
  if (open()) { R.exK = P - 1; R.exP = s.c[e + P - 1]; }
  var base = R.m0 + R.mAdd, eqv = R.cash + (R.liq ? 0 : stEq(R, R.exP));
  return { roi: (eqv - base) / base, liq: R.liq, exK: R.exK, exP: R.exP, auto: R.auto, half: !!R.used.h };
}
/* 시세가 있는 시나리오만 남겨요(코인·환율처럼 아직 데이터가 없는 건 빠져요). 게임(init)과 서버가 같은 규칙으로 걸러야 오늘의 차트가 같아요.
   ser(id): 바로 읽을 수 있는 시세(없으면 null), meta(id): 종목 목록에 있는지, H: 진입 전에 보여 주는 캔들 수 */
function stScenList(SC, ser, meta, H) {
  return SC.filter(function (sc) { var s = ser(sc.s); if (s) { var e = s.d.indexOf(stKNum(+sc.e)); return e >= H && e + ST.P <= s.n; } return !!meta(sc.s); });
}
/* 오늘의 차트 (2026-12-24까지): 날짜(YYYYMMDD)마다 시나리오 하나. 한 바퀴 동안 모든 시나리오가 한 번씩 나오고, 바퀴마다 섞는 순서(ord)가 새로 바뀌어요.
   새 차트(add)는 그날 오늘의 차트로 처음 나왔어요. 이 규칙으로 정한 날은 모두 daily/ 파일로 고정돼 있어요(12/15·12/16은 파일 없이 이 규칙으로 했어요).
   12/25부터는 이 함수를 쓰지 않아요(null을 돌려줘요). 순위표 서버가 비밀 값으로 정하는 stPlan을 써요(아래). */
var ST_GAP = 60, ST_SGAP = 12, ST_FRZ = 20261224, ST_CC = { sig: null, L: [] };
function stKNum(k) { return Math.round(Date.UTC(Math.floor(k / 1e4), Math.floor(k / 100) % 100 - 1, k % 100) / 864e5); }
function stKey(n) { var t = new Date(n * 864e5); return t.getUTCFullYear() * 10000 + (t.getUTCMonth() + 1) * 100 + t.getUTCDate(); }
function stDaily(SC, t, ALL) {
  if (!(t <= ST_FRZ)) return null;
  var tn = stKNum(t), d0 = stKNum(ST.DAY0), A = ALL || SC, has = {}, deb = {}, dd = [], i;
  SC.forEach(function (x) { has[x.id] = 1; });
  A.forEach(function (x) { if (x.add) { var n = stKNum(+x.add); if (!deb[n]) dd.push(n); deb[n] = 1; } });
  dd.sort(function (a, b) { return a - b; });
  var byId = function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; };
  if (deb[tn]) { var nw0 = SC.filter(function (x) { return x.add && stKNum(+x.add) === tn; }).sort(byId); if (nw0.length) return nw0[0]; }   // 새 차트 날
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
  while (true) {
    var c = L.length, pv = c ? L[c - 1] : null, s = pv ? pv.s + pv.o.length : 0, P = pool(s), o = ord(P, c), n = o.length, m = Math.min(7, Math.floor(n / 3));
    if (c > 0 && m > 0) {   // 바퀴가 바뀔 때 지난 바퀴 끝 m일에 나온 차트가 새 바퀴 앞 m일에 또 나오지 않게 바꿔요
      var tail = {}, po = ord(pv.P, c - 1); po.slice(po.length - m).forEach(function (y) { tail[y.id] = 1; });
      for (var a = 0, j = m; a < m; a++) if (tail[o[a].id]) { while (j < n - m && tail[o[j].id]) j++; if (j < n - m) { var w = o[a]; o[a] = o[j]; o[j] = w; j++; } }
    }
    L.push({ s: s, o: o, P: P });
    if (dn < s + n) return pick(o, dn - s);
    if (L.length > 400) return pick(o, (dn - s) % n);
  }
}
/* 비밀 일정 (12/21): 2026-12-25부터 오늘의 차트는 순위표 서버만 아는 비밀 값으로 정해요.
   규칙(이 함수)은 공개돼 있지만, 날마다 쓰는 난수 u가 서버의 비밀 값(HMAC)에서 나와서 공개된 코드와 시세만으로는 앞날 차트를 알 수 없어요.
   서버도 그날(한국 시간)이 와야 그날 차트를 정하고, 정한 차트는 저장해 두고 그날부터 내줘요(GET /v1/pin). 내일 차트는 누구도(서버도) 아직 몰라요.
   H: 지난 날의 차트 [[YYYYMMDD, id], …] (ST.DAY0부터 빠짐없이 날짜 순), C: 시세가 있는 시나리오(stScenList), day: 정할 날, u(id): 그날의 비밀 난수(0 이상 1 미만).
   돌려주는 값: {sc, nw: 새 차트가 처음 나오는 날이면 1, th: 이달의 주제 날이고 그 묶음 차트면 묶음 이름}
   나올 수 있는 차트를 추린 뒤, 차트마다 무게를 매겨 비밀 난수로 추첨해요(무게가 클수록 잘 뽑혀요). 그래서 지난 차트를 다 알아도 후보 여럿 중 하나로만 짐작돼요.
   - 같은 차트는 ST_GAP(60)일 안에 다시 안 나와요(고를 차트가 없을 때만 가장 오래 쉰 차트).
   - 이달의 주제 날(1·4·7…28일)은 그 달 주제 묶음에서만 골라요. 이날은 새 차트와 아직 안 나온 예전 차트를 똑같이 봐요.
   - 다른 날에는 곧 올 주제 날(이달·다음 달, 그리고 아직 안 나온 차트로 채울 동안의 달)에 쓸 차트가 모자라는 묶음을 빼 둬요.
   - 무게: 쉰 날(60일 넘게 쉰 만큼)의 제곱이라 오래 쉰 차트일수록 잘 나와요(안 나온 차트는 180일 쉰 차트처럼). 주제 날은 묶음 안 차트를 고르게 봐요(짐작하기 어렵게).
     아직 안 나온 새 차트가 있으면 다른 차트는 ×0.1,
     한 번도 안 나온 차트가 있으면 다시 나오는 차트는 ×0.05(매일 하는 사람은 거의 모든 차트를 본 뒤에 같은 차트를 다시 만나요),
     같은 시세 ST_SGAP(12)일 안 ×0.05(주제 날 ×0.5), 어제와 같은 묶음 ×0.1, 같은 해 사건 사흘 연속 ×0.5.
   - 튜토리얼 차트(ST_TUT)는 모두가 해 봐서 오늘의 차트로 쓰지 않아요. */
var ST_TUT = ['kospi_3000', 'ss_9man'];
function stPlan(H, C, day, u) {
  var tn = stKNum(day), TG = stThemeIdx(), last = {}, lastS = {}, seen = {}, byId = {}, i;
  C.forEach(function (x) { byId[x.id] = x; });
  for (i = 0; i < H.length; i++) { var hn = stKNum(+H[i][0]), hx = byId[H[i][1]]; last[H[i][1]] = hn; seen[H[i][1]] = 1; if (hx) lastS[hx.s] = hn; }
  var grp = function (x) { return TG[x.id] || ''; };
  var prev = function (k) { var e = H[H.length - k]; return e && stKNum(+e[0]) === tn - k ? byId[e[1]] || null : null; };   // k일 전 차트
  var y1 = prev(1), y2 = prev(2), mo = Math.floor(day / 100), T = stThemeDay(day) ? stTheme(mo) : null, tk = T ? T.k : '';
  var cand = C.filter(function (x) { return ST_TUT.indexOf(x.id) < 0; });
  var addOk = function (x, n) { return !x.add || stKNum(+x.add) <= n; };
  var ok = function (x, n) { return seen[x.id] ? n - last[x.id] >= ST_GAP : addOk(x, n); };   // n날에 나올 수 있는지
  var isNew = function (x) { return !!x.add && !seen[x.id] && addOk(x, tn); };
  var res = {};   // 아껴 둘 묶음
  if (!tk) {
    var need = {}, first = {}, ms = [mo], nU = 0;
    for (i = 0; i < 5; i++) { var pm = ms[ms.length - 1]; ms.push(pm % 100 === 12 ? pm + 89 : pm + 1); }
    cand.forEach(function (x) { if (!seen[x.id] && addOk(x, tn)) nU++; });   // 아직 안 나온 차트 수: 하루 하나씩이면 이만큼 뒤까지 안 나온 차트로 채워요
    ms.forEach(function (m, mi) {
      var Tm = stTheme(m); if (!Tm || (mi >= 2 && stKNum(m * 100 + 1) > tn + nU)) return;   // 이달·다음 달, 그리고 안 나온 차트가 남아 있을 동안의 달
      for (var d = 1; d <= 28; d++) { var k = m * 100 + d; if (k > day && stThemeDay(k)) { need[Tm.k] = (need[Tm.k] || 0) + 1; if (!first[Tm.k]) first[Tm.k] = stKNum(k); } }   // 주제 날은 1~28일
    });
    for (var g in need) {   // 아직 안 나온 차트가 남은 묶음은 안 나온 차트만 세요(주제 날에 다시 나온 차트를 쓰지 않게)
      var av = 0, un = cand.some(function (x) { return grp(x) === g && !seen[x.id]; });
      cand.forEach(function (x) { if (grp(x) === g && (un ? !seen[x.id] && addOk(x, first[g]) : ok(x, first[g]))) av++; });
      if (av <= need[g] + 1) res[g] = 1;
    }
  }
  var el = cand.filter(function (x) { return ok(x, tn); });
  if (!el.length) {   // 60일 안 차트밖에 없으면(차트가 아주 적을 때만) 가장 오래 쉰 차트
    var far = null; cand.forEach(function (x) { if (!far || (seen[x.id] ? last[x.id] : -1e9) < (seen[far.id] ? last[far.id] : -1e9)) far = x; });
    return far ? { sc: far, nw: isNew(far) ? 1 : 0, th: '' } : null;
  }
  var P = el, q;
  if (tk) { q = P.filter(function (x) { return grp(x) === tk; }); if (q.length) P = q; }   // 주제 날은 그 묶음에서만
  else { q = P.filter(function (x) { return !res[grp(x)]; }); if (q.length) P = q; }   // 아껴 둔 묶음은 남은 차트가 없을 때만
  var anyNew = !tk && P.some(isNew), anyUn = P.some(function (x) { return !seen[x.id]; });
  var yr = function (z) { return z ? String(z.e).slice(0, 4) : ''; }, t1 = stKey(tn + 1), g1 = stThemeDay(t1) ? stTheme(Math.floor(t1 / 100)).k : '';
  var best = null, bk = -Infinity;
  for (i = 0; i < P.length; i++) {
    var x = P[i], g = grp(x), r = seen[x.id] ? Math.min(240, tn - last[x.id]) : 180, w = tk ? 1 : Math.pow(r - ST_GAP + 1, 2);   // 오래 쉰 차트일수록 잘 나와요(쉰 날의 제곱, 안 나온 차트는 180일 쉰 차트처럼). 주제 날은 묶음 안에서 고르게
    if (anyNew && !isNew(x)) w *= 0.1;   // 새 차트 먼저(주제 날에는 새 차트와 안 나온 예전 차트를 똑같이)
    if (anyUn && seen[x.id]) w *= 0.05;   // 안 나온 차트가 다시 나오는 차트보다 먼저
    if (lastS[x.s] != null && tn - lastS[x.s] < ST_SGAP) w *= tk ? 0.5 : 0.05;   // 같은 시세 12일 안(주제 날은 묶음에 같은 시세가 많아서 덜 따져요)
    if (!tk && g && ((y1 && grp(y1) === g) || g1 === g)) w *= 0.1;   // 어제와 같은 묶음, 내일이 이 묶음의 주제 날
    if (y1 && y2 && yr(y1) === yr(x) && yr(y2) === yr(x)) w *= 0.5;   // 같은 해 사건 사흘 연속
    var k = Math.log(Math.min(1 - 1e-12, Math.max(1e-12, u(x.id)))) / w;   // 무게 w만큼 뽑힐 확률이 커지는 비밀 추첨(가중 무작위)
    if (k > bk) { bk = k; best = x; }
  }
  return { sc: best, nw: isNew(best) ? 1 : 0, th: tk && grp(best) === tk ? tk : '' };
}
/* 서버의 날마다 비밀 씨앗(seed, HMAC 값을 16진수로)과 차트 이름으로 0 이상 1 미만의 난수를 만들어요 */
function stMixU(seed, id) { var h = stHash(seed + '|' + id); h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16; return (h >>> 0) / 4294967296; }
/* 이달의 주제 (12/20): 2027년 1월부터 달마다 사건 묶음 하나를 정해서, 그 달 1·4·7…28일(10일)의 오늘의 차트는 그 묶음에서 나와요.
   묶음은 9개를 차례로 돌아요(ST_THORD). ids: 묶음에 드는 시나리오. 한 시나리오는 한 묶음에만 들어요.
   2026-12-25부터는 순위표 서버가 그날 stPlan으로 고르면서 주제 날엔 그 달 묶음에서 골라요(다른 날엔 남은 주제 날에 쓸 차트를 아껴 둬요) */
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
if (typeof module !== 'undefined' && module.exports) module.exports = { ST: ST, stCpts: stCpts, stPath: stPath, stHit: stHit, stSim: stSim, stLines: stLines, stEq: stEq, stLiq: stLiq, stRoiP: stRoiP, stBlocked: stBlocked, stNick: stNick, stDaily: stDaily, stPlan: stPlan, stMixU: stMixU, ST_TUT: ST_TUT, ST_FRZ: ST_FRZ, ST_SGAP: ST_SGAP, stHash: stHash, stKNum: stKNum, stKey: stKey, stTheme: stTheme, stThemeDay: stThemeDay, stThemeIdx: stThemeIdx, ST_THEME: ST_THEME, ST_THORD: ST_THORD, ST_THN: ST_THN, ST_THG: ST_THG, ST_GAP: ST_GAP, stScenList: stScenList, stSeaPts: stSeaPts, stNeed: stNeed, stSeaDays: stSeaDays, stTierPts: stTierPts, stTier: stTier, stMaster: stMaster, stNnBad: stNnBad, stNnKey: stNnKey, ST_NNWHY: ST_NNWHY, ST_NNMAX: ST_NNMAX };

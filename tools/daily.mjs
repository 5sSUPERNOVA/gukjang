#!/usr/bin/env node
/* 오늘의 차트 일정 고정 (국장생존기): 2026-12-24까지만

   ※ 2026-12-25부터는 이 파일을 만들지 않아요. 그날의 차트는 순위표 서버가 서버만 아는 비밀 값으로 그날이 되어서야 정하고,
     그날 구간만 내줘요(worker/src/index.js의 /v1/pin, src/settle.js의 stPlan). 공개 저장소나 사이트에 앞날 파일이 있으면
     누구나 미리 볼 수 있어서예요. 이 스크립트는 12/24까지 이미 공개한 날 파일을 확인하고, 40일 지난 파일을 지우기만 해요.

   web/daily/YYYYMMDD.json 을 만들어요. 그날의 오늘의 차트가 어떤 시나리오인지와, 플레이·정산에 쓰는 차트 구간
   (진입 앞 100일 + 20일 + 뒤 60일)이 들어 있어요.
   - 12/24까지는 게임과 순위표 서버가 이 파일 하나를 같이 읽었어요. 서버는 이 파일을 순위 저장소에 옮겨 두고 /v1/pin으로 내줘요.
   - 한 번 만든 날짜 파일은 다시 바꾸지 않아요. 시세가 갱신되거나(수정주가 포함) 시나리오가 늘어도 그날의 차트와 가격은 그대로예요.
   - 새 날짜는 src/settle.js의 stDaily(게임과 같은 규칙)로 정하고, 정산 구간이 전체 차트와 똑같이 정산되는지 확인한 뒤에만 써요.
     확인이 틀린 날은 파일을 쓰지 않아요. 그날은 게임과 서버가 예전처럼 같은 규칙으로 계산해서 순위표는 그대로 돌아가요.
     오늘·내일 파일을 못 만들면 Actions에 오류 표시(::error::)를 남기지만 배포는 막지 않아요.
   - 이미 있는 파일이 깨져 있으면(게임과 서버는 없는 것으로 보고 규칙으로 계산해 왔어요) 같은 규칙으로 다시 만들어요.

   쓰는 법: node tools/daily.mjs [--out web] [--today 20261219] [--ahead 4] [--check]
     --out    시세 파일(data.json, stocks.json, s/)이 있는 폴더. 기본은 web
     --today  기준 날짜(한국 시간). 기본은 지금
     --ahead  오늘 뒤로 며칠까지 미리 고정할지. 기본 4일(금요일 자동 실행이 빠져도 다음 주 월요일까지 덮어요)
     --check  파일을 쓰지 않고 확인만 해요
   로그에는 앞으로 나올 차트 이름을 찍지 않아요(공개 저장소의 Actions 로그는 누구나 봐요). */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ST, ST_FRZ, stScenList, stDaily, stSim } = require(path.join(ROOT, 'src/settle.js'));   // ST_FRZ(20261224): 공개 파일을 만드는 마지막 날
const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const has = k => process.argv.includes('--' + k);

const H = 40, P = ST.P, AFTER = 60, BEFORE = 100;   // H, P는 게임(index.src.html)과 같아요. BEFORE는 이동평균선·분석(60일)에 쓰는 앞쪽 여유, AFTER는 결과 화면의 '끝나고 60일 뒤' 수익률까지
const BACK = 2, KEEP = 40, AHEAD = Math.max(1, Math.min(14, +(arg('ahead') || 4)));
const OUT = path.resolve(arg('out') || path.join(ROOT, 'web')), DIR = path.join(OUT, 'daily'), CHECK = has('check');

const DAY = 864e5;
const kNum = k => Math.round(Date.UTC(Math.floor(k / 1e4), Math.floor(k / 100) % 100 - 1, k % 100) / DAY);
const keyOf = n => { const t = new Date(n * DAY); return t.getUTCFullYear() * 10000 + (t.getUTCMonth() + 1) * 100 + t.getUTCDate(); };
const kst = ms => { const d = new Date(ms + 9 * 3600e3); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
const TODAY = +(arg('today') || kst(Date.now()));
if (!(TODAY > 20200101 && TODAY < 21000101)) { console.error('--today 값이 이상해요:', arg('today')); process.exit(1); }

const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const hid = id => '#' + crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 6);   // 로그에는 차트 번호 대신 이 줄임값만 남겨요(공개 로그에서 정체가 안 보이게)
const SCEN = read(path.join(ROOT, 'src/scenarios.json'));
const DATA = read(path.join(OUT, 'data.json'));
const META = read(path.join(OUT, 'stocks.json'));
const MAN = fs.existsSync(path.join(OUT, 'manifest.json')) ? read(path.join(OUT, 'manifest.json')) : {};
const MID = new Map(META.map(m => [m.id, m]));

/* 시세 풀기: 게임·서버의 decode()와 같은 계산. ints는 다시 묶을 때 쓰는 정수 값 */
function unpack(r) {
  const u = Buffer.from(r.b, 'base64'); let p = 0;
  const rd = () => { let x = 0, m = 1, c; do { c = u[p++]; x += (c & 127) * m; m *= 128; } while (c & 128); return x; };
  const uz = x => x % 2 === 0 ? x / 2 : -(x + 1) / 2;
  const n = r.n, I = { day: new Array(n), C: new Array(n), O: new Array(n), Hi: new Array(n), Lo: new Array(n), vq: new Array(n) };
  let day = kNum(+r.d0), C = 0;
  for (let i = 0; i < n; i++) {
    const dd = rd(), dc = uz(rd()), od = uz(rd()), hu = rd(), ld = rd(), vq = rd();
    if (i) day += dd; C = i ? C + dc : dc; const O = C + od, mx = Math.max(O, C), mn = Math.min(O, C);
    I.day[i] = day; I.C[i] = C; I.O[i] = O; I.Hi[i] = mx + hu; I.Lo[i] = mn - ld; I.vq[i] = vq;
  }
  if (p !== u.length) throw new Error(r.id + ' 시세 길이가 n과 맞지 않아요');
  return I;
}
function decode(r) {   // 게임의 decode()와 같은 값(소수)으로 풀어요
  const I = unpack(r), n = r.n, d = new Int32Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float32Array(n);
  for (let i = 0; i < n; i++) { d[i] = I.day[i]; c[i] = I.C[i] / r.scale; o[i] = I.O[i] / r.scale; h[i] = I.Hi[i] / r.scale; l[i] = I.Lo[i] / r.scale; v[i] = I.vq[i] ? Math.pow(10, I.vq[i] / 16) : 0; }
  return { id: r.id, kind: r.kind, lim: r.lim, co: r.co, n, d, o, h, l, c, v };
}
function pack(r, I, a, b) {   // [a, b) 구간만 같은 방식으로 다시 묶어요
  const out = [], put = x => { if (!Number.isSafeInteger(x) || x < 0) throw new Error('묶을 수 없는 값 ' + x); while (x >= 128) { out.push((x % 128) | 128); x = Math.floor(x / 128); } out.push(x); };
  const zz = v => v >= 0 ? 2 * v : -2 * v - 1;
  for (let i = a; i < b; i++) {
    const O = I.O[i], C = I.C[i], mx = Math.max(O, C), mn = Math.min(O, C);
    put(i === a ? 0 : I.day[i] - I.day[i - 1]); put(zz(i === a ? C : C - I.C[i - 1])); put(zz(O - C)); put(I.Hi[i] - mx); put(mn - I.Lo[i]); put(I.vq[i]);
  }
  const k = {}; for (const [key, val] of Object.entries(r)) if (!['b', 'd0', 'n'].includes(key)) k[key] = val;
  if (!k.hint) k.hint = (MID.get(r.id) || {}).ind || '';
  return Object.assign(k, { d0: String(keyOf(I.day[a])), n: b - a, b: Buffer.from(out).toString('base64') });
}

/* 게임과 똑같이 고른 '시세가 있는 시나리오' 목록: data.json에 있는 차트는 진입일 위치로, 나머지는 stocks.json에 있는지로 봐요 */
const CORE = new Map(DATA.map(r => [r.id, r]));
const coreSer = new Map();
const SL = stScenList(SCEN, id => { if (!CORE.has(id)) return null; if (!coreSer.has(id)) coreSer.set(id, decode(CORE.get(id))); return coreSer.get(id); }, id => MID.has(id), H);
function record(id) {   // 차트 원본: data.json, 없으면 s/ 파일
  if (CORE.has(id)) return CORE.get(id);
  const m = MID.get(id); if (!m || !m.f || m.f === 'core') throw new Error(id + ' 시세 파일이 없어요');
  const f = path.join(OUT, m.f); if (!fs.existsSync(f)) throw new Error(id + ' 시세 파일이 없어요: ' + m.f);
  return read(f);
}

/* 정산이 같은지: 정해 둔 무작위 행동으로 구간과 전체 차트를 똑같이 정산하는지 봐요 */
let seed = 20261219; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
function acts() {
  const A = [];
  if (rnd() < 0.4) A.push({ k: -1, t: 0, a: 'sl', v: [-0.2, -0.5, -0.8][Math.floor(rnd() * 3)] });
  if (rnd() < 0.4) A.push({ k: -1, t: 0, a: 'tp', v: [0.3, 1, 2][Math.floor(rnd() * 3)] });
  for (const a of ['h', 'g', 'x', 'sl', 'tp']) if (rnd() < 0.35) A.push({ k: Math.floor(rnd() * P), t: Math.round(rnd() * 100) / 100, a, v: a === 'sl' ? -0.3 : a === 'tp' ? 0.5 : undefined });
  return A;
}
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
function checkSlice(ent, full, e) {   // 구간이 전체 차트의 그 부분과 똑같은지, 정산이 같은지
  const s = decode(ent.k), a = e - ent.ke;
  for (let i = 0; i < s.n; i++) for (const f of ['d', 'o', 'h', 'l', 'c', 'v']) if (s[f][i] !== full[f][a + i]) throw new Error(`${ent.day} 구간 값이 달라요 (${f}[${i}])`);
  for (let t = 0; t < 24; t++) for (const dir of [1, -1]) {
    const lev = [1, 2, 3, 5][t % 4], A = t ? acts() : [];
    if (!same(stSim(s, ent.ke, dir, lev, A), stSim(full, e, dir, lev, A))) throw new Error(`${ent.day} 구간 정산이 전체 차트와 달라요`);
  }
}
function checkOwn(ent) {   // 이미 고정한 파일: 구간만으로 플레이·정산할 수 있는지(가격은 처음 고정한 그대로 둬요)
  const s = decode(ent.k);
  if (!(ent.ke >= 1 && ent.ke + P <= s.n)) throw new Error(ent.day + ' 진입 위치가 구간 밖이에요');
  if (s.d[ent.ke] !== kNum(+ent.e)) throw new Error(ent.day + ' 진입일이 구간의 날짜와 달라요');
  const r = stSim(s, ent.ke, 1, 2, []); if (!Number.isFinite(r.roi)) throw new Error(ent.day + ' 정산이 안 돼요');
  if (!SCEN.some(x => x.id === ent.id)) throw new Error(ent.day + ' 시나리오가 src/scenarios.json에 없어요');
}
function make(day) {
  const sc = stDaily(SL, day, SCEN); if (!sc) throw new Error('12/25부터는 서버가 정해요');
  const rec = record(sc.s), I = unpack(rec), full = decode(rec), e = full.d.indexOf(kNum(+sc.e));
  if (e < H || e + P > full.n) throw new Error(`${day} 오늘의 차트 진입일이 시세 범위 밖이에요`);
  const a = Math.max(0, e - BEFORE), b = Math.min(full.n, e + P + AFTER);
  const ent = { v: 1, day, no: Math.round(kNum(day) - kNum(ST.DAY0)) + 1, id: sc.id, s: sc.s, e: sc.e, nw: sc.add && +sc.add === day ? 1 : 0, ke: e - a, k: pack(rec, I, a, b), dv: String(MAN.version || MAN.asof || '').slice(0, 40), made: new Date().toISOString().slice(0, 16) + 'Z' };
  checkSlice(ent, full, e);
  return ent;
}

const IDS = [...new Set([...SCEN.flatMap(x => [x.id, x.s]), ...META.map(m => m.id)].filter(Boolean).map(String))].sort((a, b) => b.length - a.length);
const scrub = e => { let m = String(e && e.message || e); for (const id of IDS) if (m.includes(id)) m = m.split(id).join(hid(id)); return m; };
const days = []; for (let n = kNum(TODAY) - BACK; n <= kNum(TODAY) + AHEAD; n++) if (n >= kNum(ST.DAY0) && keyOf(n) <= ST_FRZ) days.push(keyOf(n));   // 12/25부터는 만들지 않아요(서버가 그날 정해요)
if (!CHECK) fs.mkdirSync(DIR, { recursive: true });
let kept = 0, made = 0, gone = 0; const errs = [], warns = [];
for (const day of days) {
  const f = path.join(DIR, day + '.json');
  if (fs.existsSync(f)) {
    try {
      const ent = read(f); if (ent.day !== day) throw new Error('파일 속 날짜가 달라요'); checkOwn(ent); kept++;
      continue;
    }
    catch (e) { warns.push(`${day} 이미 있는 파일을 못 써서 다시 만들어요: ${scrub(e)}`); }
  }
  try {
    const ent = make(day);
    if (!CHECK) fs.writeFileSync(f, JSON.stringify(ent) + '\n');
    made++; console.log(`${day} 새로 고정 (#${ent.no}${ent.nw ? ', 새 차트 날' : ''}, 구간 ${ent.k.n}일)`);
  } catch (e) { (kNum(day) <= kNum(TODAY) + 1 ? errs : warns).push(`${day} ${scrub(e)} (이날은 게임과 서버가 규칙으로 계산해요)`); }
}
if (!CHECK && fs.existsSync(DIR)) for (const f of fs.readdirSync(DIR)) { const m = /^(\d{8})\.json$/.exec(f); if (m && kNum(+m[1]) < kNum(TODAY) - KEEP) { fs.unlinkSync(path.join(DIR, f)); gone++; } }   // 40일 지난 날은 지워요(서버는 어제·오늘만 받아요)
for (const w of warns) console.log('::warning::오늘의 차트 일정: ' + w);
for (const e of errs) console.log('::error::오늘의 차트 일정: ' + e);
console.log(days.length ? `오늘의 차트 일정: ${days[0]}~${days[days.length - 1]} (오늘 ${TODAY}), 그대로 ${kept}일, 새로 ${made}일${gone ? `, 지난 ${gone}일 지움` : ''}${CHECK ? ' (확인만)' : ''}. 시나리오 ${SL.length}개 중에서 골라요`
  : `오늘의 차트 일정: 오늘 ${TODAY}. 2026-12-25부터는 순위표 서버가 그날 정해서 공개 파일을 만들지 않아요${gone ? ` (지난 ${gone}일 지움)` : ''}${CHECK ? ' (확인만)' : ''}`);

// 배포 뒤 확인: 서버 주소가 열리는지, 서버 정산이 게임(같은 src/settle.js)과 똑같은 값을 내는지 봐요.
// 쓰는 법: node worker/test/live-check.mjs https://api.gukjang.net
import { createRequire } from 'node:module';
import fs from 'node:fs';
import dns from 'node:dns';
// 깃허브 러너는 IPv6로 밖에 못 나가요(ENETUNREACH). 새 주소는 IPv4부터 써 봐요.
dns.setDefaultResultOrder('ipv4first');
const require = createRequire(import.meta.url);
const st = require('../../src/settle.js');
const base = (process.argv[2] || 'https://api.gukjang.net').replace(/\/+$/, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(p) {
  const r = await fetch(base + p, { headers: { origin: 'https://gukjang.net' } });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
  return { s: r.status, j, t: t.slice(0, 300), acao: r.headers.get('access-control-allow-origin') };
}
let up = false;
for (let i = 0; i < 90 && !up; i++) {   // 새 주소는 DNS가 퍼지는 데 몇 분 걸려요(최대 15분 기다려요)
  try { const h = await get('/health'); if (h.j && h.j.ok) { up = true; console.log('health', JSON.stringify(h.j), 'cors', h.acao); break; } console.log('health', h.s, h.t); }
  catch (e) { console.log('아직 안 열림:', String((e && e.cause && e.cause.code) || (e && e.message) || e)); }
  await sleep(10000);
}
if (!up) { console.error('::error::15분 안에 서버 주소가 열리지 않았어요. Cloudflare > Workers & Pages > gukjang-api > Settings > Domains & Routes에서 api.gukjang.net 상태를 봐 주세요.'); process.exit(1); }

const kNum = k => Math.round(Date.UTC(Math.floor(k / 1e4), Math.floor(k / 100) % 100 - 1, k % 100) / 864e5);
function decode(r) {
  const u = new Uint8Array(Buffer.from(r.b, 'base64')); let p = 0;
  const rd = () => { let x = 0, m = 1, c; do { c = u[p++]; x += (c & 127) * m; m *= 128; } while (c & 128); return x; };
  const uz = x => x % 2 === 0 ? x / 2 : -(x + 1) / 2;
  const n = r.n, d = new Int32Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float32Array(n);
  let day = kNum(+r.d0), C = 0;
  for (let i = 0; i < n; i++) { const dd = rd(), dc = uz(rd()), od = uz(rd()), hu = rd(), ld = rd(), vq = rd(); if (i) day += dd; C = i ? C + dc : dc; const O = C + od, mx = Math.max(O, C), mn = Math.min(O, C); d[i] = day; c[i] = C / r.scale; o[i] = O / r.scale; h[i] = (mx + hu) / r.scale; l[i] = (mn - ld) / r.scale; v[i] = vq ? Math.pow(10, vq / 16) : 0; }
  return { id: r.id, kind: r.kind, lim: r.lim, co: r.co, n, d, o, h, l, c, v };
}
const D = JSON.parse(fs.readFileSync(new URL('../../web/data.json', import.meta.url), 'utf8'));
const SC = JSON.parse(fs.readFileSync(new URL('../../src/scenarios.json', import.meta.url), 'utf8'));
const sc = SC.find(x => x.id === 'covid_ss'), s = decode(D.find(x => x.id === sc.s)), e = s.d.indexOf(kNum(+sc.e));
const a = st.stSim(s, e, 1, 5, []), b = st.stSim(s, e, -1, 10, [{ k: 3, t: 0.5, a: 'h' }, { k: 8, t: 0.25, a: 'x' }]);
const t = await get('/v1/selftest');
console.log('selftest', t.s, JSON.stringify(t.j));
if (!t.j || !t.j.ok || t.j.a.roi !== a.roi || t.j.b.roi !== b.roi) { console.error('::error::서버 정산이 게임과 달라요', JSON.stringify({ local: { a, b } })); process.exit(1); }
const META = JSON.parse(fs.readFileSync(new URL('../../web/stocks.json', import.meta.url), 'utf8')), mid = new Set(META.map(m => m.id)), dec = new Map();
for (const x of SC) { const r = D.find(y => y.id === x.s); if (r && !dec.has(x.s)) dec.set(x.s, decode(r)); }
const SL = st.stScenList(SC, id => dec.get(id) || null, id => mid.has(id), 40);
const today = t.j.today, daily = st.stDaily(SL, today, SC).id;
if (daily !== t.j.daily) { console.error('::error::오늘의 차트가 게임과 달라요', daily, t.j.daily); process.exit(1); }
const v = await get('/v1/daily?day=' + today + '&scen=' + daily);
console.log('board', v.s, JSON.stringify(v.j).slice(0, 400));
if (!v.j || !v.j.ok) process.exit(1);
// 막 올린 뒤 몇십 초는 순위 저장소(Durable Object)가 예전 코드로 남아 있을 수 있어서 새 기능은 몇 번 다시 물어봐요
const m = Math.floor(today / 100); let sv = null;
for (let i = 0; i < 12; i++) { sv = await get('/v1/season?m=' + m); if (sv.j && sv.j.ok) break; console.log('season 기다리는 중', sv.s, sv.t.slice(0, 160)); await sleep(10000); }   // 월 시즌 순위
console.log('season', sv.s, JSON.stringify(sv.j).slice(0, 300));
if (!sv.j || !sv.j.ok || sv.j.m !== m) { console.error('::error::월 시즌 순위를 못 읽었어요'); process.exit(1); }
let op = null, oj = null;
for (let i = 0; i < 6; i++) {   // 빈 보고(숫자를 더하지 않아요)
  op = await fetch(base + '/v1/ops', { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', origin: 'https://gukjang.net' }, body: JSON.stringify({ v: 2, app: 'gukjang', day: String(today), plat: 'web', first: 0, c: {} }) });
  oj = await op.json().catch(() => null); if (oj && oj.ok) break; console.log('ops 기다리는 중', op.status, JSON.stringify(oj)); await sleep(10000);
}
console.log('ops', op.status, JSON.stringify(oj));
if (!oj || !oj.ok) { console.error('::error::운영 통계 받는 곳이 응답하지 않아요'); process.exit(1); }
console.log(`OK: 서버가 열렸고, 정산과 오늘의 차트(${daily})가 게임과 같아요. 오늘 참가 ${v.j.n}명, 이달 시즌 ${sv.j.n}명`);

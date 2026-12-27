// 배포 뒤 확인: 서버 주소가 열리는지, 서버 정산이 게임(같은 src/settle.js)과 똑같은 값을 내는지 봐요.
// 쓰는 법: node worker/test/live-check.mjs https://api.gukjang.net [--need-pin]
//   --need-pin  사이트 배포 뒤에 써요. 서버가 오늘의 차트를 내주는지(/v1/pin)까지 기다려서 봐요(최대 12분)
// 서버 8판부터 오늘의 차트는 서버가 그날 정해요(2026-12-25부터 비밀 값으로). 내일 차트는 내주지 않는지(403)도 봐요.
// 공개 저장소라 Actions 로그는 누구나 봐요. 오늘·앞으로의 차트 이름은 로그에 찍지 않아요
import { createRequire } from 'node:module';
import fs from 'node:fs';
import dns from 'node:dns';
// 깃허브 러너는 IPv6로 밖에 못 나가요(ENETUNREACH). 새 주소는 IPv4부터 써 봐요.
dns.setDefaultResultOrder('ipv4first');
const require = createRequire(import.meta.url);
const st = require('../../src/settle.js');
const base = (process.argv.slice(2).find(x => !x.startsWith('--')) || 'https://api.gukjang.net').replace(/\/+$/, '');
const NEED_PIN = process.argv.includes('--need-pin');
const VSRC = +((fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = (\d+)/) || [])[1] || 0);   // 이 커밋의 서버 판 번호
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
let t = null;
for (let i = 0; i < (NEED_PIN ? 72 : 12); i++) {   // 막 올린 서버는 순위 저장소가 잠깐 예전 코드일 수 있고, 막 배포한 사이트 파일은 서버가 보기까지 몇 분 걸릴 수 있어요
  t = await get('/v1/selftest');
  const okRk = !!(t.j && t.j.ok && t.j.rk && typeof t.j.rk === 'object' && !t.j.rk.err), okPin = !NEED_PIN || !!(t.j && t.j.pin && t.j.pin[t.j.today]), okVer = +(t.j && t.j.v) >= VSRC;
  if (okRk && okPin && okVer) break;
  if (i % 6 === 0) console.log(!okVer ? '서버가 이 커밋의 ' + VSRC + '판으로 바뀌길 기다려요(지금 ' + (t.j && t.j.v) + '판)' : !okRk ? '순위 저장소가 새 코드로 바뀌길 기다려요' : '서버가 아직 오늘의 차트를 못 내줘요', t.s, '(10초마다 다시 봐요)');
  await sleep(10000);
}
const hide = j => j && Object.assign({}, j, { pin: Object.fromEntries(Object.entries(j.pin || {}).map(([d, x]) => [d, !!x])) });   // 서버 8판은 날짜마다 참·거짓만 줘요(예전 판도 이름은 가려요)
console.log('selftest', t.s, JSON.stringify(hide(t.j)));   // 오늘·내일 차트 이름은 공개 로그에 안 찍어요
if (t.j && +t.j.v < VSRC) console.log('::warning::서버가 아직 ' + t.j.v + '판이에요(이 커밋은 ' + VSRC + '판). 순위표 서버 배포가 끝나면 바뀌어요');
if (!t.j || !t.j.ok || t.j.a.roi !== a.roi || t.j.b.roi !== b.roi) { console.error('::error::서버 정산이 게임과 달라요', JSON.stringify({ local: { a, b } })); process.exit(1); }
const META = JSON.parse(fs.readFileSync(new URL('../../web/stocks.json', import.meta.url), 'utf8')), mid = new Set(META.map(m => m.id)), dec = new Map();
for (const x of SC) { const r = D.find(y => y.id === x.s); if (r && !dec.has(x.s)) dec.set(x.s, decode(r)); }
const SL = st.stScenList(SC, id => dec.get(id) || null, id => mid.has(id), 40);
if (SL.length !== t.j.scen_n) { console.error('::error::서버의 차트 목록 수가 게임과 달라요', SL.length, t.j.scen_n); process.exit(1); }
const today = t.j.today, pin = t.j.pin || {};
const addDay = (k, n) => { const x = new Date((kNum(k) + n) * 864e5); return x.getUTCFullYear() * 10000 + (x.getUTCMonth() + 1) * 100 + x.getUTCDate(); };
if (!pin[today] && NEED_PIN) { console.error('::error::서버가 오늘의 차트를 못 내줘요(/v1/pin). 순위표 서버 배포 로그와 Cloudflare 로그를 봐 주세요'); process.exit(1); }
if (!pin[today]) console.log('::warning::서버가 아직 오늘의 차트를 못 내줘요(서버 배포가 끝나면 다시 봐요)');
if (t.j.pin_ok === false) console.log('::warning::오늘 차트 구간과 지금 시세 파일의 정산이 달라요(수정주가 등으로 시세가 바뀐 경우). 오늘 순위는 정해 둔 구간으로 정산해요');
if (!t.j.rk || typeof t.j.rk !== 'object' || t.j.rk.err) { console.error('::error::selftest에 순위표 올리기 결과(rk)가 없어요(순위 저장소가 새 코드로 안 바뀜)'); process.exit(1); }
// 오늘의 차트(게임이 받는 그대로): 구간만으로 정산이 되는지. 내일·모레는 내주지 않아야 해요
let daily = t.j.daily || null, pj0 = null, masked = false;
if (+t.j.v >= 8) {
  const pg = await get('/v1/pin?day=' + today + '&chk=1');
  const pp = pg.j && pg.j.pin, pm = pg.j && pg.j.mask;
  masked = +t.j.v >= 10 && today > st.ST_FRZ;   // 서버 10판·12/25부터: 순위표가 열린 날은 진입 전에 가린 차트만(이름·날짜·판 20일 없이)
  if (masked) {
    if (pg.s !== 200 || pp || !pm || pm.day !== today || pm.mask !== 1 || ['id', 's', 'e', 'th'].some(k => k in pm) || !Number.isInteger(pm.ke) || !pm.k || pm.k.n !== pm.ke || pm.k.d0 !== '20000103') { console.error('::error::오늘의 가린 차트(/v1/pin)가 이상해요(정체가 보이거나 모양이 달라요)', pg.s, pg.j && pg.j.err); process.exit(1); }
    const ms = decode(pm.k);
    if (Math.abs(ms.c[pm.ke - 1] - 100) > 1e-9 || ms.n !== pm.ke) { console.error('::error::가린 차트 구간이 이상해요'); process.exit(1); }
    console.log('pin today: 가린 차트');   // 공개 기록이라 캔들 수는 안 찍어요(어느 차트인지 맞혀 보는 힌트가 돼요)
  } else {
  if (pg.s !== 200 || !pp || pp.day !== today || !SC.some(x => x.id === pp.id) || !Number.isInteger(pp.ke) || !pp.k) { console.error('::error::오늘의 차트(/v1/pin)를 못 받았어요', pg.s, pg.j && pg.j.err); process.exit(1); }
  const ps = decode(pp.k), sce = SC.find(x => x.id === pp.id);
  if (ps.d[pp.ke] !== kNum(+sce.e) || pp.ke + st.ST.P > ps.n) { console.error('::error::오늘의 차트 구간이 이상해요'); process.exit(1); }
  daily = pp.id; pj0 = st.stSim(ps, pp.ke, 1, 1, []);
  }
  const f1 = await get('/v1/pin?day=' + addDay(today, 1) + '&chk=1'), f2 = await get('/v1/pin?day=' + addDay(today, 2) + '&chk=1');
  console.log('pin cors', pg.acao, '/ 내일', f1.s, f1.j && f1.j.err, '/ 모레', f2.s, f2.j && f2.j.err, t.j.fut ? '(자정 직전이라 내일 차트가 열려 있어요)' : '');
  if ((!t.j.fut && (f1.s !== 403 || f1.j.err !== 'future')) || f2.s !== 403 || f2.j.err !== 'future') { console.error('::error::서버가 앞날 오늘의 차트를 내줘요(내주면 안 돼요)'); process.exit(1); }
  // 순위표가 닫힌 날의 답에는 그 차트의 이야기도 같이 와야 해요(서버 16판). 이야기가 없으면, 나중에 넣은 차트가 나온 날 깔린 앱의 결과 화면에 제목과 설명이 비어요
  const old = await get('/v1/pin?day=' + addDay(today, -2) + '&chk=1'), oldPin = old.j && old.j.pin, story = !!(oldPin && oldPin.sc && oldPin.sc.id === oldPin.id && oldPin.sc.t && oldPin.sc.st);
  console.log('pin 지난 날', old.s, story ? '이야기까지 있음' : '이야기 없음');   // 차트 이름은 안 찍어요
  if (+t.j.v >= 16 && !story) { console.error('::error::지난 오늘의 차트 답에 이야기(sc)가 없어요'); process.exit(1); }
  const rc = await get('/v1/pin?recent=1&chk=1');
  const rcOk = rc.s === 200 && rc.j && rc.j.ok && rc.j.today === today && Array.isArray(rc.j.days) && rc.j.days.every(([d, id]) => d < today && SC.some(x => x.id === id)) && Array.isArray(rc.j.seen);
  console.log('recent', rc.s, rcOk ? rc.j.days.length + '일, 지나간 차트 ' + rc.j.seen.length + '개' : JSON.stringify(rc.j).slice(0, 200));
  if (!rcOk) { console.error('::error::지나간 오늘의 차트 목록(/v1/pin?recent=1)이 이상해요'); process.exit(1); }
  const kh = new Date(Date.now() + 9 * 3600e3).getUTCHours(), yd = addDay(today, -1);
  if (+t.j.v >= 10 && yd > st.ST_FRZ && kh < 2 && rc.j.days.some(([d]) => d === yd)) { console.error('::error::순위표가 아직 열린 어제 차트를 지나간 목록에 보여 줘요'); process.exit(1); }   // 새벽 3시 전(점검 시간 여유 1시간)
  if (t.j.plan !== (today > st.ST_FRZ ? 'server' : 'site')) { console.error('::error::오늘의 차트를 정한 곳이 예상과 달라요', t.j.plan); process.exit(1); }
}
if (!daily && !masked) { console.error('::error::오늘의 차트를 몰라서 결과 올리기 길을 확인할 수 없어요'); process.exit(1); }
const other = SL.find(x => x.id !== daily).id;
if (masked) daily = other;   // 가린 날: 이름을 몰라도 같은 답이어야 해요(맞는 이름인지 알려 주면 정체를 맞혀 보는 길이 돼요)
// 결과 올리기 길도 확인해요. 저장되지 않게 일부러 틀린 값을 보내고, 서버가 그 이유로 거절하는지만 봐요
async function post(body, plain) {   // plain: 게임처럼 text/plain으로 / 아니면 예전 게임처럼 application/json으로. chk=1은 서버 진단 집계에서 빼 달라는 표시
  const r = await fetch(base + '/v1/daily?chk=1', { method: 'POST', headers: { 'content-type': plain ? 'text/plain;charset=UTF-8' : 'application/json', origin: 'https://gukjang.net' }, body: JSON.stringify(body) });
  const x = await r.text(); let j = null; try { j = JSON.parse(x); } catch (e) {}
  return { s: r.status, j, t: x.slice(0, 200), acao: r.headers.get('access-control-allow-origin') };
}
const p1 = await post({ v: 1, day: today, scen: daily, dir: 1, lev: 2, acts: [], dev: 'not-a-device', nk: 0, roi: 0 });   // 기기 번호가 틀려서 저장 안 돼요
const p2 = await post({ v: 1, day: today, scen: other, dir: 1, lev: 2, acts: [], dev: 'not-a-device', nk: 0, roi: 0 });   // 오늘의 차트가 아니라서 저장 안 돼요
const p3 = await post({ v: 1, day: today, scen: daily, dir: 1, lev: 2, acts: [], dev: 'not-a-device', nk: 0, roi: 0 }, true);   // 게임과 같은 text/plain 보내기(저장 안 돼요)
console.log('text/plain', p3.s, JSON.stringify(p3.j), 'cors', p3.acao);
if (!p3.j || p3.j.err !== 'dev' || p3.acao !== 'https://gukjang.net') { console.error('::error::text/plain으로 보낸 결과를 서버가 읽지 못해요', p3.t); process.exit(1); }
if (+t.j.v >= 2) {   // 서버 2판부터: 점검용 기기 번호(dry-check)로 확인·정산·순위 읽기까지 하고 저장은 안 해요
  const p4 = await post({ v: 1, day: today, scen: masked ? '@day' : daily, dir: 1, lev: 1, acts: [], dev: 'dry-check', dry: 1, nk: 0 }, true);
  console.log('dry', p4.s, JSON.stringify(p4.j && { ok: p4.j.ok, dry: p4.j.dry, err: p4.j.err, roi: masked ? p4.j.roi : undefined }), pj0 ? '게임 정산과 같음=' + (p4.j && p4.j.roi === pj0.roi) : '');
  if (!p4.j || !p4.j.ok || !p4.j.dry) { console.error('::error::점검용 보내기(전 과정)가 안 돼요', p4.t); process.exit(1); }
  if (pj0 && p4.j.roi !== pj0.roi) { console.error('::error::오늘의 차트 정산이 서버와 게임(받은 구간)에서 달라요'); process.exit(1); }
  if (masked && p4.j.roi !== null) { console.error('::error::순위표가 열린 날 점검 보내기가 수익률(정답)을 알려 줘요'); process.exit(1); }
  if (masked) {   // 가린 날: 이름을 넣은 점검은 받지 않아요, 진입은 계정만(토큰 없이 보내서 아무것도 안 적어요)
    const p5 = await post({ v: 1, day: today, scen: other, dir: 1, lev: 1, acts: [], dev: 'dry-check', dry: 1, nk: 0 }, true);
    const en = await fetch(base + '/v1/entry?chk=1', { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', origin: 'https://gukjang.net' }, body: JSON.stringify({ day: today, dir: 1, lev: 1 }) }), ej = await en.json().catch(() => null);
    console.log('masked checks', p5.s, JSON.stringify(p5.j), '/ entry', en.status, JSON.stringify(ej));
    if (!p5.j || p5.j.err !== 'scen' || !ej || !['login', 'dev'].includes(ej.err)) { console.error('::error::가린 날 점검 길이 예상과 달라요'); process.exit(1); }
  }
  const fo = await fetch(base + '/v1/daily?chk=1', { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', origin: 'https://example.com' }, body: '{}' });
  console.log('다른 사이트에서 보내기', fo.status, fo.headers.get('access-control-allow-origin') || '(허용 안 함)');
  if (fo.status !== 403) { console.error('::error::다른 사이트 주소에서 보낸 결과를 막지 않아요'); process.exit(1); }
}
if (+t.j.v >= 11) {   // 서버 11판부터: 판 하루치씩(/v1/step). 토큰 없이·앞날·12/24까지 날만 보내서 아무것도 안 적어요
  const sp = async b => { const r = await fetch(base + '/v1/step?chk=1', { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', origin: 'https://gukjang.net' }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j, acao: r.headers.get('access-control-allow-origin') }; };
  const s1 = await sp({ day: today, k: 1, acts: [] }), s2 = await sp({ day: addDay(today, 1), k: 1, acts: [] }), s3 = await sp({ day: st.ST_FRZ, k: 1, acts: [] });
  console.log('step check', s1.s, JSON.stringify(s1.j), '/', s2.s, JSON.stringify(s2.j), '/', s3.s, JSON.stringify(s3.j), 'cors', s1.acao);
  const ok1 = masked ? s1.j && ['login', 'dev'].includes(s1.j.err) && !s1.j.run : s1.j && s1.j.err === 'day';   // 12/24까지는 오늘도 'day'(공개 일정이라 하루치씩이 없어요)
  const ok2 = s2.j && !s2.j.ok && !s2.j.run && !s2.j.pin && ['day', 'none', ...(t.j.fut ? ['login', 'dev'] : [])].includes(s2.j.err);   // 내일: 밤 9시부터는 시계가 빠른 기기를 봐주느라 날짜는 지나가고 '아직 차트가 없음'(none)으로 막혀요. 자정 2분 전부터는 내일 차트가 열려서 오늘처럼 계정을 물어요
  if (!ok1 || !ok2 || !s3.j || s3.j.err !== 'day' || s1.acao !== 'https://gukjang.net') { console.error('::error::판 하루치씩 길(/v1/step)이 예상과 달라요'); process.exit(1); }
}
if (+t.j.v >= 3) {   // 서버 3판부터: 닉네임 맡기 길. 틀린 기기 번호와 쓸 수 없는 이름만 보내서 아무것도 저장하지 않아요
  const nb = async b => { const r = await fetch(base + '/v1/nick?chk=1', { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', origin: 'https://gukjang.net' }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j, acao: r.headers.get('access-control-allow-origin') }; };
  const n1 = await nb({ dev: 'not-a-device', nn: '개미왕', nk: 0 }), n2 = await nb({ dev: 'f'.repeat(32), nn: '관리자', nk: 0 });
  console.log('nick check', n1.s, JSON.stringify(n1.j), '/', n2.s, JSON.stringify(n2.j), 'cors', n1.acao, 'rule', t.j.nn);
  if (!n1.j || n1.j.err !== 'dev' || !n2.j || n2.j.err !== 'bad' || n2.j.why !== 'word' || n1.acao !== 'https://gukjang.net' || t.j.nn !== true) { console.error('::error::닉네임 맡기 길이 예상과 달라요'); process.exit(1); }
}
if (+t.j.v >= 4) {   // 서버 4판부터: 계정 연동 길. 켜진 로그인 이름, 비밀 값 모양(값은 안 찍어요), 토큰 서명만 보고, 틀린 코드·토큰만 보내서 아무것도 저장하지 않아요
  const cfg = await get('/v1/auth/cfg');
  console.log('login', JSON.stringify(cfg.j), 'secrets', JSON.stringify(t.j.ad), 'token', t.j.tk);
  if (!cfg.j || !cfg.j.ok || !Array.isArray(cfg.j.on) || cfg.j.on.includes('test') || t.j.tk !== 'ok') { console.error('::error::계정 연동 설정을 못 읽었어요(또는 시험용 로그인이 켜져 있어요)'); process.exit(1); }
  for (const [p, d] of Object.entries(t.j.ad || {})) if (d !== 'ok') console.log((/^ok-/.test(d) ? '::notice::' : '::warning::') + ({ google: '구글', kakao: '카카오', apple: '애플' }[p] || p) + ' 로그인 비밀 값: ' + ({ 'ok-nosecret': '클라이언트 시크릿 없이 써요(카카오 앱에서 클라이언트 시크릿을 켰다면 KAKAO_CLIENT_SECRET도 넣어 주세요)', 'ok-app': '아이폰 앱에서만 켜져요(웹에도 켜려면 APPLE_SERVICES_ID)', 'id?': '아이디 모양이 이상해요', 'key?': '열쇠 모양이 이상해요' }[d] || d) + ' (README 10단계)');
  const pj = async (path, b) => { const r = await fetch(base + path + '?chk=1', { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', origin: 'https://gukjang.net' }, body: JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; };
  const c1 = await pj('/v1/auth/claim', { code: '0'.repeat(36), v: 'A'.repeat(43) }), c2 = await pj('/v1/load', { tok: 't1.x.y' });
  console.log('account check', c1.s, JSON.stringify(c1.j), '/', c2.s, JSON.stringify(c2.j));
  if (!c1.j || c1.j.err !== 'code' || !c2.j || c2.j.err !== 'auth') { console.error('::error::계정 연동 길이 예상과 달라요'); process.exit(1); }
  if (+t.j.v >= 5) {   // 서버 5판부터: 친구 길. 틀린 토큰만 보내서 아무것도 저장하지 않아요
    const f = await pj('/v1/friends', { tok: 't1.x.y', what: 'list' });
    console.log('friends check', f.s, JSON.stringify(f.j));
    if (!f.j || f.j.err !== 'auth' || f.s !== 401) { console.error('::error::친구 길이 예상과 달라요'); process.exit(1); }
  }
  if (+t.j.v >= 6) {   // 서버 6판부터: 계정 초기화 길. 틀린 기기 번호와 틀린 토큰만 보내서 아무것도 지우지 않아요
    const r1 = await pj('/v1/reset', { dev: 'zz' }), r2 = await pj('/v1/reset', { tok: 't1.x.y' });
    console.log('reset check', r1.s, JSON.stringify(r1.j), r2.s, JSON.stringify(r2.j));
    if (!r1.j || r1.j.err !== 'dev' || r1.s !== 400 || !r2.j || r2.j.err !== 'auth' || r2.s !== 401) { console.error('::error::계정 초기화 길이 예상과 달라요'); process.exit(1); }
    const u1 = await pj('/v1/auth/unlink', { tok: 't1.x.y', x: 'reset', ret: 'https://gukjang.net/' }), u2 = await pj('/v1/auth/unlink', { tok: 't1.x.y', x: 'boom', ret: 'https://gukjang.net/' });   // 서비스 쪽 연결 끊기 시작: 틀린 토큰·틀린 값만
    console.log('unlink check', u1.s, JSON.stringify(u1.j), u2.s, JSON.stringify(u2.j));
    if (!u1.j || u1.j.err !== 'auth' || u1.s !== 401 || !u2.j || u2.j.err !== 'arg' || u2.s !== 400) { console.error('::error::연결 끊기 길이 예상과 달라요'); process.exit(1); }
  }
  if (+t.j.v >= 7) {   // 서버 7판부터: 친구 리그(lg)와 초기화 뒤 새 기기 번호(ndev). 틀린 토큰·틀린 기기 번호만 보내서 아무것도 저장하지 않아요
    const l1 = await pj('/v1/friends', { tok: 't1.x.y', what: 'list', lg: 1 }), r3 = await pj('/v1/reset', { dev: 'zz', ndev: 'f'.repeat(32) });
    console.log('league/ndev check', l1.s, JSON.stringify(l1.j), r3.s, JSON.stringify(r3.j));
    if (!l1.j || l1.j.err !== 'auth' || l1.s !== 401 || !r3.j || r3.j.err !== 'dev' || r3.s !== 400) { console.error('::error::친구 리그·초기화 길이 예상과 달라요'); process.exit(1); }
  }
  if (+t.j.v >= 12) {   // 서버 12판부터: 계정 기록만 처음부터(fresh)와 토큰 확인(why의 live). 틀린 토큰만 보내서 아무것도 지우지 않아요
    const w1 = await pj('/v1/auth/why', { tok: 't1.x.y' }), f1 = await pj('/v1/auth/fresh', { tok: 't1.x.y', dev: 'zz' });
    console.log('fresh/why check', w1.s, JSON.stringify(w1.j), f1.s, JSON.stringify(f1.j));
    if (!w1.j || !w1.j.ok || w1.j.reset !== false || w1.j.live !== false || !f1.j || f1.j.err !== 'auth' || f1.s !== 401) { console.error('::error::계정 새로 시작·토큰 확인 길이 예상과 달라요'); process.exit(1); }
  }
  if (+t.j.v >= 13) {   // 서버 13판부터: 기기 초기화 기록(dres)과 고른 뒤 받기(pick). 틀린 토큰만 보내서 아무것도 읽거나 지우지 않아요
    const l2 = await pj('/v1/load', { tok: 't1.x.y', dev: 'zz', want: 1, pick: 1 });
    console.log('load/pick check', l2.s, JSON.stringify(l2.j));
    if (!l2.j || l2.j.err !== 'auth' || l2.s !== 401) { console.error('::error::맡긴 기록 받기 길이 예상과 달라요'); process.exit(1); }
  }
  if (+t.j.v >= 14) {   // 서버 14판부터: 초기화한 기기에서 쓰던 계정은 다시 연동하면 바로 처음부터(claim의 af). 없는 코드만 보내서 아무것도 읽거나 지우지 않아요
    const c1 = await pj('/v1/auth/claim', { code: '0'.repeat(36), v: 'A'.repeat(43), dev: 'f'.repeat(32), nk: 0 });
    console.log('claim check', c1.s, JSON.stringify(c1.j));
    if (!c1.j || c1.j.err !== 'code' || c1.s !== 400) { console.error('::error::로그인 마무리 길이 예상과 달라요'); process.exit(1); }
  }
  if (+t.j.v >= 15) {   // 서버 15판부터: 아이폰 앱 로그인. 앱에 보여 줄 로그인 목록과, 틀린 쪽지만 보내서 아무것도 저장하지 않아요
    const cs = 'A'.repeat(43), a1 = await pj('/v1/auth/app/start', { p: 'kakao', cs }), a2 = await pj('/v1/auth/app/apple', { code: 'x', state: 'x.y' });
    console.log('app login check', JSON.stringify(cfg.j.app), a1.s, JSON.stringify(a1.j), a2.s, JSON.stringify(a2.j));
    if (!Array.isArray(cfg.j.app) || cfg.j.app.includes('test') || !cfg.j.on.every(p => cfg.j.app.includes(p)) || a1.s !== 400 || !a1.j || a1.j.err !== 'off' || a2.s !== 400 || !a2.j || a2.j.err !== 'state') { console.error('::error::앱 로그인 길이 예상과 달라요'); process.exit(1); }
    for (const p of cfg.j.app.filter(p => p !== 'apple')) {
      const r = await fetch(base + '/v1/auth/start?p=' + p + '&ret=app&cs=' + cs, { redirect: 'manual' });
      if (r.status !== 302) { console.error('::error::앱에서 ' + p + ' 로그인을 시작하지 못해요', r.status); process.exit(1); }
    }
  }
  const HOST = { google: 'accounts.google.com', kakao: 'kauth.kakao.com', apple: 'appleid.apple.com' };
  for (const p of cfg.j.on) {   // 로그인 시작 주소가 그 서비스로 넘어가는지(돌아오는 주소는 각 서비스에 등록한 것과 같아야 해요)
    const r = await fetch(base + '/v1/auth/start?p=' + p + '&ret=' + encodeURIComponent('https://gukjang.net/') + '&cs=' + 'A'.repeat(43), { redirect: 'manual' });
    const L = r.headers.get('location') || '', u = L ? new URL(L) : null;
    console.log('login start', p, r.status, u ? u.host : '-', u ? u.searchParams.get('redirect_uri') : '-');
    if (r.status !== 302 || !u || u.host !== HOST[p] || u.searchParams.get('redirect_uri') !== base + '/v1/auth/cb/' + p) { console.error('::error::' + p + ' 로그인 시작 주소가 이상해요'); process.exit(1); }
  }
  if (cfg.j.on.length) console.log('::notice::로그인이 켜져 있어요(' + cfg.j.on.join(', ') + '). 오늘의 차트 순위표에는 계정으로 낸 결과만 올라가요');
}
console.log('submit check', p1.s, JSON.stringify(p1.j), '/', p2.s, JSON.stringify(p2.j), 'cors', p1.acao);
if (!p1.j || p1.j.err !== 'dev' || !p2.j || p2.j.err !== (masked ? 'dev' : 'not daily') || p1.acao !== 'https://gukjang.net') { console.error('::error::결과 올리기 길이 예상과 달라요(오늘의 차트를 확인하는 단계에서 막혔을 수 있어요)', p1.t, p2.t); process.exit(1); }
const v = await get('/v1/daily?day=' + today + '&scen=' + daily);
console.log('board', v.s, v.j ? JSON.stringify({ ok: v.j.ok, err: v.j.err }) : '-');   // 공개 기록이라 닉네임·참가 수·분포는 안 찍어요
if (masked ? !(v.s === 403 && v.j && v.j.err === 'entry') : (!v.j || !v.j.ok)) { console.error('::error::오늘 순위표 보기가 예상과 달라요' + (masked ? '(가린 날은 진입을 적은 계정만 봐요)' : '')); process.exit(1); }
// 막 올린 뒤 몇십 초는 순위 저장소(Durable Object)가 예전 코드로 남아 있을 수 있어서 새 기능은 몇 번 다시 물어봐요
const m = Math.floor(today / 100); let sv = null;
for (let i = 0; i < 12; i++) { sv = await get('/v1/season?m=' + m); if (sv.j && sv.j.ok) break; console.log('season 기다리는 중', sv.s, sv.t.slice(0, 160)); await sleep(10000); }   // 월 시즌 순위
console.log('season', sv.s, sv.j ? JSON.stringify({ ok: sv.j.ok, m: sv.j.m, final: sv.j.final, days: sv.j.days }) : '-');   // 닉네임·인원은 안 찍어요
if (!sv.j || !sv.j.ok || sv.j.m !== m) { console.error('::error::월 시즌 순위를 못 읽었어요'); process.exit(1); }
let op = null, oj = null;
for (let i = 0; i < 6; i++) {   // 빈 보고(숫자를 더하지 않아요)
  op = await fetch(base + '/v1/ops', { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', origin: 'https://gukjang.net' }, body: JSON.stringify({ v: 2, app: 'gukjang', day: String(today), plat: 'web', first: 0, c: {} }) });
  oj = await op.json().catch(() => null); if (oj && oj.ok) break; console.log('ops 기다리는 중', op.status, JSON.stringify(oj)); await sleep(10000);
}
console.log('ops', op.status, JSON.stringify(oj));
if (!oj || !oj.ok) { console.error('::error::운영 통계 받는 곳이 응답하지 않아요'); process.exit(1); }
console.log(`OK: 서버가 열렸고, 정산과 오늘의 차트가 게임과 같아요(${t.j.plan === 'server' ? '서버가 비밀 값으로 정한 날' : t.j.plan === 'site' ? '공개 고정 일정' : '계산'}${masked ? ', 진입 전엔 가린 차트' : ''}). 오늘 순위표·이달 시즌 응답도 정상`);

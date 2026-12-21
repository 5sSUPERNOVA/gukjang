// 배포 뒤 확인: 실제 브라우저(크롬 엔진 Chromium, 사파리 엔진 WebKit)로 게임 사이트 페이지를 열고,
// 그 페이지 안에서 게임과 똑같은 방식으로 순위표 서버에 보내 봐요. 서버가 받는지와 브라우저가 답을 읽을 수 있는지(주소 허용, CORS)를 봐요.
// 순위표에는 아무것도 안 남겨요: 없는 차트 이름(서버가 거절)이나 점검용 기기 번호 dry-check(서버가 확인·정산만 하고 저장 안 함)만 보내요.
// 오늘의 차트 이름은 페이지 안에서만 쓰고 로그에 찍지 않아요(공개 저장소라 Actions 로그는 누구나 봐요).
// 쓰는 법: node worker/test/browser-check.mjs [사이트 주소] [서버 주소] [--browsers=chromium,webkit]
// 깃허브 Actions에서는 먼저 `npm i --no-save playwright` 와 `npx playwright install --with-deps chromium webkit` 을 해요.
import { createRequire } from 'node:module';
import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');   // 깃허브 러너는 IPv6로 못 나가요
const require = createRequire(import.meta.url);
const pw = require('playwright');
const args = process.argv.slice(2), pos = args.filter(x => !x.startsWith('--'));
const SITE = (pos[0] || 'https://gukjang.net').replace(/\/+$/, ''), API = (pos[1] || 'https://api.gukjang.net').replace(/\/+$/, '');
const BROWSERS = ((args.find(x => x.startsWith('--browsers=')) || '--browsers=chromium,webkit').split('=')[1]).split(',').filter(Boolean);
const PAGE = '/about/';   // 게임을 켜지 않는 글 페이지(같은 주소라 게임과 똑같이 보내져요)
const kst = t => { const d = new Date(t + 9 * 3600e3); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
const day = kst(Date.now());
let fails = 0;
const tested = [];
const err = m => { fails++; console.log('::error::' + m); };

// 서버 버전: 2부터 점검용(dry) 보내기와 http·앱 주소 허용이 있어요
let ver = 0;
try { const h = await (await fetch(API + '/health')).json(); ver = +h.v || 0; } catch (e) {}
console.log('서버 버전', ver || '확인 못 함');

// 주소창에 gukjang.net만 치면 http로 열릴 수 있어요. https로 넘어가는지 봐요
let httpServes = false;
if (/^https:/.test(SITE)) {
  try {
    const r = await fetch(SITE.replace(/^https:/, 'http:') + '/', { redirect: 'manual' });
    const loc = r.headers.get('location') || '';
    httpServes = r.status === 200;
    console.log('http 주소:', r.status >= 300 && r.status < 400 ? (/^https:/.test(loc) ? 'https로 넘어가요 (' + r.status + ')' : '다른 곳으로 넘어가요 (' + r.status + ')') : r.status === 200 ? 'http 그대로 열려요 (https로 안 넘어감)' : '응답 ' + r.status);
  } catch (e) { console.log('http 주소: 확인 못 함', String((e && e.cause && e.cause.code) || (e && e.message) || e).slice(0, 80)); }
}

async function inPage(page) {
  return page.evaluate(async ({ API, day, ver }) => {
    const out = {};
    const t = async (k, f) => { try { out[k] = await f(); } catch (e) { out[k] = 'ERR ' + ((e && e.name) || '') + ' ' + String((e && e.message) || e).slice(0, 60); } };
    const post = async (body, asJson) => {
      const o = asJson ? { method: 'POST', headers: { 'content-type': 'application/json' }, body } : { method: 'POST', body };   // asJson: 예전 게임(브라우저가 먼저 허락을 물어봄) / 아니면 지금 게임(text/plain, 바로 보냄)
      const r = await fetch(API + '/v1/daily?chk=1', o), j = await r.json().catch(() => null);
      return r.status + ' ' + (j ? (j.ok ? 'ok' + (j.dry ? ' dry' : '') : j.err) : '-');
    };
    await t('health', async () => { const r = await fetch(API + '/health', { cache: 'no-store' }), j = await r.json(); return r.status + (j.ok ? ' ok' : ' -'); });
    await t('json', () => post(JSON.stringify({ scen: '__check__' }), true));
    await t('plain', () => post(JSON.stringify({ scen: '__check__' }), false));
    let id = null, mk = false;
    await t('pin', async () => {   // 게임처럼 서버에서 오늘의 차트를 받아요(서버 8판부터). 예전 서버면 사이트의 고정 파일. 서버 10판·12/25부터 순위표가 열린 날은 가린 차트(이름 없음)
      const r = await fetch(ver >= 8 ? API + '/v1/pin?day=' + day + '&chk=1' : '/daily/' + day + '.json', { cache: 'no-store' }); if (!r.ok) return 'HTTP ' + r.status;
      const j = await r.json(), p = ver >= 8 ? j.pin : j; id = (p && p.id) || null;
      if (!id && ver >= 10 && j.mask) { mk = true; return j.mask.id || j.mask.s || j.mask.k.n !== j.mask.ke ? 'mask leaks' : 'ok mask'; }
      return id ? 'ok' : 'no id';
    });
    if (ver >= 8) await t('future', async () => { const n = new Date(Date.UTC(Math.floor(day / 1e4), Math.floor(day / 100) % 100 - 1, day % 100 + 2)); const d2 = n.getUTCFullYear() * 10000 + (n.getUTCMonth() + 1) * 100 + n.getUTCDate(); const r = await fetch(API + '/v1/pin?day=' + d2 + '&chk=1', { cache: 'no-store' }), j = await r.json().catch(() => null); return r.status + ' ' + (j ? j.err || 'ok' : '-'); });
    if (id || mk) {
      await t('dry', () => post(JSON.stringify({ v: 1, day, scen: mk ? '@day' : id, dir: 1, lev: 1, acts: [], dev: 'dry-check', dry: 1, nk: 0, chk: 1 }), false));
      await t('view', async () => { const r = await fetch(API + '/v1/daily?day=' + day + '&scen=' + encodeURIComponent(id || '__check__'), { cache: 'no-store' }), j = await r.json(); return r.status + (j.ok ? ' ok' : ' ' + j.err); });   // 가린 날은 진입을 적은 계정만 봐요(403 entry)
    }
    if (ver >= 10) await t('entry', async () => { const r = await fetch(API + '/v1/entry?chk=1', { method: 'POST', body: JSON.stringify({ day, dir: 1, lev: 1 }) }), j = await r.json().catch(() => null); return r.status + ' ' + (j ? (j.ok ? 'ok' : j.err) : '-'); });   // 토큰 없이: 아무것도 안 적어요
    if (ver >= 11) await t('step', async () => { const r = await fetch(API + '/v1/step?chk=1', { method: 'POST', body: JSON.stringify({ day, k: 1, acts: [] }) }), j = await r.json().catch(() => null); return r.status + ' ' + (j ? (j.ok ? 'ok' : j.err) + (j.run ? ' run' : '') : '-'); });   // 판 하루치씩(서버 11판): 토큰 없이 보내서 아무것도 안 적어요
    return out;
  }, { API, day, ver });
}
const NAME = { health: '서버 확인', json: '예전 방식(허락 묻고 보내기)', plain: '지금 방식(바로 보내기)', pin: '오늘의 차트 받기', future: '모레 차트(안 줘야 함)', dry: '전 과정(정산·순위, 저장 안 함)', view: '순위표 보기', entry: '진입 적기(토큰 없이, 안 적힘)', step: '다음 날 받기(토큰 없이, 안 적힘)' };
const show = r => Object.keys(NAME).filter(k => k in r).map(k => NAME[k] + ' ' + r[k]).join(' · ');

for (const name of BROWSERS) {
  const type = pw[name];
  if (!type) { err(name + ': 모르는 브라우저'); continue; }
  let b;
  try { b = await type.launch(); } catch (e) { const m = name + ': 브라우저를 못 켰어요 ' + String(e.message).split('\n')[0].slice(0, 120); if (process.env.CI) err(m); else console.log('::warning::' + m); continue; }
  tested.push(name);
  try {
    for (const site of [SITE].concat(httpServes ? [SITE.replace(/^https:/, 'http:')] : [])) {
      const ctx = await b.newContext(), page = await ctx.newPage(), cons = [];
      page.on('console', m => { if (m.type() === 'error') cons.push(m.text().replace(/\/daily\/\d{8}\.json/g, '/daily/(날짜).json').replace(/pin\?day=\d{8}/g, 'pin?day=(날짜)').replace(/scen=[^&\s'"]+/g, 'scen=(가림)').slice(0, 200)); });
      const res = await page.goto(site + PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
      const origin = await page.evaluate(() => location.origin);
      const r = await inPage(page);
      const http = /^http:/.test(origin);
      console.log(`${name} ${origin} (페이지 ${res ? res.status() : '-'}): ${show(r)}`);
      if (cons.length) console.log('  브라우저 콘솔:', cons.slice(0, 4).join(' | '));
      const mk = r.pin === 'ok mask';
      const want = { health: /^200 ok$/, json: /^400 scen$/, plain: /^400 scen$/, pin: /^ok( mask)?$/, future: /^403 future$/, dry: ver >= 2 ? /^200 ok dry$/ : /^400 dev$/, view: mk ? /^403 entry$/ : /^200 ok$/, entry: /^(401 login|400 dev)$/, step: day > 20261224 ? /^(401 login|400 dev)$/ : /^400 day$/ };   // 12/24까지는 하루치씩이 없어요(day)
      const bad = Object.keys(want).filter(k => k in r && !want[k].test(r[k]));
      if (!('pin' in r) || !/^ok( mask)?$/.test(r.pin)) console.log('::warning::' + name + ': 오늘의 차트를 못 받아서 전 과정 확인은 건너뛰었어요');
      if (bad.length) {
        const m = `${name} ${http ? 'http' : 'https'} 주소에서 순위표가 안 돼요: ${bad.map(k => NAME[k]).join(', ')}`;
        if (http && ver < 2) console.log('::warning::' + m + ' (예전 서버는 http 주소를 허용하지 않았어요)'); else err(m);
      }
      await ctx.close();
    }
  } finally { await b.close(); }
}
if (fails) { console.log(`실패 ${fails}개`); process.exit(1); }
if (!tested.length) { console.log('::error::켠 브라우저가 없어요'); process.exit(1); }
console.log('OK: 실제 브라우저에서 순위표 보내기·보기가 돼요 (' + tested.join(', ') + ')');

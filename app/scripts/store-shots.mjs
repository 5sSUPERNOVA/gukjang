// 앱스토어에 올릴 화면 그림 6장을 두 크기로 만들어요. 게임 화면이 바뀌었으면 심사에 내기 전에 다시 돌려요.
//
//   cd app && npm ci && npm run sync && npm i --no-save playwright && node scripts/store-shots.mjs 저장할폴더
//
// 앱에 들어가는 게임을 크롬에서 아이폰인 척 켜서 찍고, 폰 테두리와 제목을 얹어요. 화면 글자는 실제 앱 그대로예요.
// 자동 테스트 훅이 든 빌드는 임시 폴더에만 만들고 지워요(배포 금지).
// 판 그림은 이야기가 없는 구간만 써요. 사건 차트는 오늘의 차트로 나올 수 있어서 그림에 넣으면 안 돼요(겹치면 멈춰요).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), www = join(root, 'app/www');
const out = resolve(process.argv[2] || join(tmpdir(), 'store-shots'));
if (!existsSync(join(www, 'data.json'))) throw new Error('먼저 npm run sync로 게임을 앱에 넣어요');

const SIZES = [['6.9형', 1320, 2868], ['6.3형', 1206, 2622]];
const RED = '#e5323b', DARK = '#15161c', YELLOW = '#ffcf3f';
const CARDS = [   // [파일 이름, 찍은 화면, 바탕색, 제목 두 줄, 작은 글]
  ['1-entry', 'entry', RED, ['이 차트,', '오를까 내릴까'], '실제 국장 과거 차트. 종목과 날짜는 비밀'],
  ['2-hold', 'hold', DARK, ['지금 팔까,', '더 버틸까'], '실제 돈 없이 게임머니로만 하는 1분 한 판'],
  ['3-reveal', 'reveal', YELLOW, ['끝나면', '정체 공개'], '어느 종목, 언제였는지 그 뒤 60일까지'],
  ['4-daily', 'lobby', RED, ['하루 한 번,', '모두 같은 차트'], '오늘의 차트로 친구와 순위 겨루기'],
  ['5-ants', 'ants', DARK, ['게임머니 모아', '개미 키우기'], '개미 캐릭터 13가지, 꾸미기 장식까지'],
  ['6-tutorial', 'tutorial', YELLOW, ['처음이어도', '선배가 하나씩'], '롱·숏·레버리지·청산, 해 보면서 배우기'],
];
const ROUND = { id: 'KOSDAQ', start: '2023-11-02' };   // 판 그림에 쓰는 구간: 40일 동안 20% 내린 뒤 다시 오른 20일

/* ---------- 게임을 임시 폴더에 준비하고 작은 서버로 열기 ---------- */
const tmp = mkdtempSync(join(tmpdir(), 'gj-shots-')), game = join(tmp, 'www'), shots = {};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), shot = path.match(/^\/@shot\/(\w+)$/), file = join(game, path.endsWith('/') ? path + 'index.html' : path);
  if (!shot && (!file.startsWith(game) || !existsSync(file))) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': shot ? 'image/png' : TYPES[extname(file)] || 'application/octet-stream', 'access-control-allow-origin': '*' });
  res.end(shot ? shots[shot[1]] : readFileSync(file));
});
const wait = ms => new Promise(done => setTimeout(done, ms));

/* ---------- 찍기: 6.9형 아이폰(440×956, 위 62·아래 34가 비는 자리) ---------- */
function fakeApp() {   // 앱인 척: 광고는 못 받은 것으로 하고, 나머지 아이폰 기능은 아무 일도 안 해요
  const quiet = own => new Proxy(own, { get: (o, k) => o[k] || (async () => ({})) }), noAd = async () => { throw new Error('no ad'); };
  const Plugins = {
    AdMob: quiet({ prepareBanner: noAd, prepareInterstitial: noAd, prepareRewardVideoAd: noAd, trackingAuthorizationStatus: async () => ({ status: 'denied' }) }),
    GJNative: quiet({ info: async () => ({ ver: '1.0.0', build: 1 }), remind: async () => ({ status: 'denied' }) }),
  };
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins, registerPlugin: name => Plugins[name] };
}
async function phone(browser, url, save) {
  const context = await browser.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  await context.addInitScript(fakeApp);
  if (save) await context.addInitScript(s => localStorage.setItem('gukjang-v1', s), JSON.stringify(save));
  await context.route(u => u.hostname !== 'localhost', r => r.abort());   // 앱 안에 든 시세만 써요
  const page = await context.newPage(), cdp = await context.newCDPSession(page);
  page.setDefaultTimeout(15000);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 62, bottom: 34, left: 0, right: 0 } });
  await page.goto(url + '?test');
  await page.click('#btGo');
  await wait(1500);
  return page;
}
function player(bal, more = {}) {   // 튜토리얼을 마친 사람의 저장 기록
  const today = +new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10).replace(/-/g, '');
  return { v: 1, bal, story: true, tut: true, tutPaid: true, last: { size: 0.5, lev: 5 }, att: { last: today, streak: 12, ins: 0, g: 1 },
    intro: { d0: 20261201, ann: { acct: 1, shop: 1, ipo: 1 } }, own: { skin: ['basic'], char: ['basic', 'office', 'scalp', 'fire', 'water'], acc: ['shades'] },
    eq: { skin: 'basic', char: 'fire', acc: ['shades'], title: '', tman: false }, st: { played: 126, win: 71, liq: 6, drm: 1, am: 1, maxBal: bal, surv: 14, survMax: 31, dailyN: 12 }, ...more };
}

async function shootRound(browser, url) {
  const page = await phone(browser, url, player(12500000));
  const clash = await page.evaluate(({ id, start }) => {
    const g = window.__gj, s = g.SER[id], day = d => Math.round(Date.parse(d) / 864e5), at = s.d.indexOf(day(start));
    const iso = n => String(n).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
    // 정체 공개 그림에는 들어간 날의 앞 40일부터 뒤 60일까지 나와요. 지수 사건 차트의 판(앞 40일, 뒤 20일)과 하루도 겹치면 안 돼요
    const meets = x => { const i = s.d.findIndex(d => d >= day(iso(x.e))); return i - 40 < at + 60 && i + 20 > at - 40; };
    if (at < 0 || g.SCEN.some(x => ['KOSDAQ', 'KOSPI', 'KPI200', id].includes(x.s) && meets(x))) return true;
    g.win(id, at);
    return false;
  }, ROUND);
  if (clash) throw new Error('판 그림에 쓰는 구간이 없거나 사건 차트와 겹쳐요. ROUND를 다른 구간으로 바꿔요');
  await page.waitForSelector('#dL', { state: 'visible' });
  await wait(1200);
  shots.entry = await page.screenshot();
  await page.click('#dL');
  await page.click('#bEnter');
  for (;;) {   // 일주일 지난 뒤, 위에 알림이 안 떠 있을 때
    const now = await page.evaluate(() => ({
      day: window.__gj.R().k, done: !document.querySelector('#result').hidden,
      toast: [...document.querySelectorAll('#toasts *')].some(x => x.getBoundingClientRect().height > 8 && +getComputedStyle(x).opacity > 0.05),
    }));
    if (now.done) throw new Error('판이 끝날 때까지 알림 없는 화면을 못 찍었어요');
    if (now.day >= 7 && !now.toast) { shots.hold = await page.screenshot(); break; }
    await wait(120);
  }
  await page.waitForFunction(() => !document.querySelector('#result').hidden, null, { timeout: 45000 });
  await wait(2600);
  shots.reveal = await page.screenshot();
}
async function shootMenus(browser, url) {
  const page = await phone(browser, url, player(284500000));
  shots.lobby = await page.screenshot();
  await page.evaluate(() => window.__gj.shopModal('char'));
  await wait(900);
  shots.ants = await page.screenshot();
}
async function shootTutorial(browser, url) {
  const page = await phone(browser, url);
  for (let i = 0; i < 60 && await page.evaluate(() => document.querySelector('#coach').hidden); i++) {   // 첫 이야기를 넘겨 '롱'을 누르라는 장면까지
    if (await page.evaluate(() => !document.querySelector('#story').hidden)) await page.touchscreen.tap(220, 520);
    await wait(400);
  }
  await wait(900);
  shots.tutorial = await page.screenshot();
}

/* ---------- 폰 테두리와 제목 얹기 ---------- */
const STATUS = `<span>9:41</span><span class="icons">
  <svg viewBox="0 0 38 24" fill="#fff"><rect y="15" width="7" height="9" rx="2"/><rect x="10" y="10" width="7" height="14" rx="2"/><rect x="20" y="5" width="7" height="19" rx="2"/><rect x="30" width="7" height="24" rx="2"/></svg>
  <svg viewBox="0 0 34 24" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M3 9Q17-3 31 9M9 15.5Q17 8.5 25 15.5"/><circle cx="17" cy="21" r="1.6" fill="#fff" stroke-width="2"/></svg>
  <svg viewBox="0 0 52 24"><rect x="1.5" y="1.5" width="43" height="21" rx="6.5" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2.2"/><rect x="5" y="5" width="36" height="14" rx="3.6" fill="#fff"/><path d="M47.5 8.5v7q3-1 3-3.5t-3-3.5z" fill="#fff" fill-opacity=".5"/></svg></span>`;
function cardHTML([, shot, back, title, sub], w, h, url) {
  const light = back === YELLOW, ink = light ? DARK : '#fff', line = light ? 'rgba(21,22,28,.055)' : 'rgba(255,255,255,.06)';
  const px = n => Math.round(n * w / 1320) + 'px', big = 11 * Math.round(w / 101);   // 갈무리는 11의 배수 크기에서 점이 또렷해요
  return `<!DOCTYPE html><meta charset="utf-8"><style>
@font-face{font-family:G;font-weight:700;src:url(${url}fonts/Galmuri11-Bold.woff2)}
@font-face{font-family:P;font-weight:45 920;src:url(${url}fonts/PretendardVariable.woff2)}
*{box-sizing:border-box;margin:0}
body{width:${w}px;height:${h}px;position:relative;overflow:hidden;color:${ink};text-align:center;white-space:nowrap;
  background:linear-gradient(${line} 2px,transparent 2px) 0 0/100% ${px(66)},linear-gradient(90deg,${line} 2px,transparent 2px) 0 0/${px(66)} 100%,${back}}
h1{padding-top:${px(134)};font:700 ${big}px/1.2 G}
p{margin-top:${px(32)};font:600 ${px(50)}/1.3 P;letter-spacing:-.01em;opacity:.9}
.phone{position:absolute;left:50%;top:${px(664)};width:${px(1064)};margin-left:-${px(532)};padding:${px(22)};border-radius:${px(150)};background:#050506;box-shadow:0 ${px(30)} ${px(80)} rgba(0,0,0,.35),0 0 0 ${px(5)} ${back === DARK ? '#4a4d5a' : '#2a2b33'}}
.screen{position:relative;border-radius:${px(128)};overflow:hidden}.screen img{width:100%;display:block}
.status{position:absolute;inset:0 0 auto;height:${px(144)};padding:${px(14)} ${px(92)} 0 ${px(118)};display:flex;align-items:center;justify-content:space-between;color:#fff;font:600 ${px(42)}/1 P}
.icons{display:flex;gap:${px(13)}}.icons svg{height:${px(32)};display:block}
.island{position:absolute;left:50%;top:${px(27)};width:${px(292)};height:${px(86)};margin-left:-${px(146)};border-radius:${px(50)};background:#050506}
</style><h1>${title.join('<br>')}</h1><p>${sub}</p>
<div class="phone"><div class="screen"><img src="${url}@shot/${shot}"><div class="status">${STATUS}</div><div class="island"></div></div></div>`;
}

let browser;
try {
  cpSync(www, game, { recursive: true });
  execFileSync('python3', [join(root, 'src/build.py'), '--app', '--hook', '--out', join(game, 'index.html')], { stdio: 'inherit' });
  await new Promise(done => server.listen(0, 'localhost', done));
  const url = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch();
  await Promise.all([shootRound(browser, url), shootMenus(browser, url), shootTutorial(browser, url)]);
  for (const [name, w, h] of SIZES) {
    mkdirSync(join(out, name), { recursive: true });
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    for (const card of CARDS) {
      await page.setContent(cardHTML(card, w, h, url), { waitUntil: 'networkidle' });
      if (!await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].every(f => f.status === 'loaded'); })) throw new Error('글꼴을 못 읽었어요');
      await page.screenshot({ path: join(out, name, card[0] + '.png') });
    }
    await page.close();
  }
  console.log(`스토어 그림 ${CARDS.length}장 × ${SIZES.length}가지 크기: ${out}`);
} finally {
  await browser?.close();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}

// 사이트 아이콘과 공유 그림 만들기 (한 번 만들어 web/에 넣어 두는 파일이라, 그림을 바꿀 때만 돌려요)
//
//   npm i --no-save playwright && python3 src/build.py && node tools/brand.mjs
//
// 만드는 것 (모두 web/ 바로 아래)
//   favicon.ico(16·32·48), icon-192.png, icon-512.png, apple-touch-icon.png   브라우저 탭·검색 결과·홈 화면 아이콘
//   (구글 검색은 SVG 아이콘을 받는 형식에 안 적어 둬서 PNG와 ICO만 만들어요)
//   og.png (1200×630)   카카오톡·디시·X 등에 주소를 붙였을 때 나오는 그림. 가운데 630칸만 잘라 써도 제목이 보여요
//
// 공유 그림의 캔들은 정해 둔 난수로 그린 가짜 차트예요. 실제 종목이나 오늘의 차트를 넣지 마세요.
// 글꼴은 jsdelivr에서 받아요. 막힌 곳에서는 GALMURI=갈무리 폴더(dist) 경로를 주면 그 파일을 써요.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const RED = '#e5323b';

// 갈무리11 굵은 '국'을 점 그림으로 옮긴 것 (11×11). 작은 탭에서도 번지지 않게 네모 칸 그대로 그려요
const GUK = [
  '.#########.', '.#########.', '........##.', '........##.', '###########', '###########',
  '.....##....', '.#########.', '.#########.', '........##.', '........##.'];

function iconSVG({ round, pad }) {   // pad: 16칸짜리 바탕에서 글자를 놓을 자리
  const rects = [];
  GUK.forEach((row, y) => { for (const m of row.matchAll(/#+/g)) rects.push(`<rect x="${m.index + pad}" y="${y + pad}" width="${m[0].length}" height="1"/>`); });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges"><rect width="16" height="16" rx="${round}" fill="${RED}" shape-rendering="auto"/><g fill="#fff">${rects.join('')}</g></svg>`;
}

function ico(pngs) {   // PNG를 그대로 담은 .ico
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let off = head.length;
  pngs.forEach(({ size, buf }, i) => {
    const p = 6 + 16 * i;
    head.writeUInt8(size, p); head.writeUInt8(size, p + 1); head.writeUInt16LE(1, p + 4); head.writeUInt16LE(32, p + 6);
    head.writeUInt32LE(buf.length, p + 8); head.writeUInt32LE(off, p + 12); off += buf.length;
  });
  return Buffer.concat([head, ...pngs.map(p => p.buf)]);
}

const CARD = ant => `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/galmuri@2.40.3/dist/galmuri.css">
<style>
*{box-sizing:border-box}body{margin:0;width:1200px;height:630px;position:relative;overflow:hidden;color:#fff;font-family:Galmuri11;-webkit-font-smoothing:none;
 background:radial-gradient(90% 62% at 50% 106%,rgba(229,50,59,.62),transparent 66%),linear-gradient(#191b25,#0d0e14)}
body::before{content:"";position:absolute;inset:0;background:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px) 0 0/100% 42px,linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px) 0 0/42px 100%}
.led{position:absolute;left:0;right:0;top:0;height:58px;background:#07080c;border-bottom:3px solid #2c303d;white-space:nowrap;overflow:hidden;font-size:24px;line-height:56px;padding-left:26px;color:#ffd24a}
.led::after{content:"";position:absolute;inset:0;background:radial-gradient(circle at 1px 1px,rgba(255,255,255,.09) 1px,transparent 1.3px) 0 0/4px 4px}
.led i{font-style:normal}.u{color:#ff4d55}.d{color:#4f93ff}.w{color:#fff}
.col{position:absolute;left:0;right:0;top:84px;text-align:center}
.tag{display:inline-block;font-size:24px;line-height:1;background:${RED};padding:12px 18px 10px;border-radius:9px;box-shadow:0 4px 0 #b8212a}
h1{margin:18px 0 0;font:700 120px/1 Galmuri11;letter-spacing:2px;text-shadow:0 9px 0 #b8212a,0 20px 40px rgba(0,0,0,.5);white-space:nowrap}
p{margin:26px 0 0;font-size:48px;line-height:1}
canvas{position:absolute;left:290px;top:330px;width:620px;height:276px}
#ant{position:absolute;width:112px;height:120px;filter:drop-shadow(0 0 3px rgba(255,255,255,.95)) drop-shadow(0 0 18px rgba(255,210,74,.5))}#ant svg{width:100%;height:100%;display:block}
</style></head><body>
<div class="led"><i class="u">코스피 ▲</i> 실제 국장 과거 차트 · <i class="d">코스닥 ▼</i> 종목과 날짜는 비밀 · <i class="w">롱 / 숏 · 레버리지</i> · 상한가 · VI · 서킷브레이커 · <i class="u">강제청산 주의</i></div>
<canvas width="620" height="276"></canvas><div id="ant">${ant}</div>
<div class="col"><span class="tag">국장, 탈출 말고 정복</span><h1>국장생존기</h1><p>1분 모의투자 게임</p></div>
<script>
let s=20261218;const rnd=()=>(s=s*16807%2147483647)/2147483647,N=20,C=[];
{let p=100;for(let i=0;i<N;i++){const end=i===N-1,o=p*(1+(rnd()-.5)*.012),c=o*(1+(end?.16:(rnd()-.42)*.05));C.push({o,c,h:Math.max(o,c)*(1+rnd()*.012),l:Math.min(o,c)*(1-rnd()*.012),v:.25+rnd()*.6+(end?.9:0)});p=c}}
const g=document.querySelector('canvas').getContext('2d'),W=620,H=276,top_=70,bot=H-44,LO=Math.min(...C.map(x=>x.l)),HI=Math.max(...C.map(x=>x.h)),Y=p=>bot-(p-LO)/(HI-LO)*(bot-top_),sl=W/N,bw=18;
let ax=0,ay=0;
C.forEach((x,i)=>{const cx=Math.round(sl*i+sl/2),vh=Math.round(x.v*24);g.fillStyle=x.c>=x.o?'#ff4b55':'#4d8bff';g.globalAlpha=.32;g.fillRect(cx-bw/2,H-vh,bw,vh);g.globalAlpha=1;
 g.fillRect(cx-2,Math.round(Y(x.h)),4,Math.round(Y(x.l)-Y(x.h)));const a=Math.round(Y(Math.max(x.o,x.c))),b=Math.round(Y(Math.min(x.o,x.c)));g.fillRect(cx-bw/2,a,bw,Math.max(4,b-a));ax=cx;ay=Y(x.h)});
g.strokeStyle='rgba(255,210,74,.9)';g.lineWidth=3;g.beginPath();C.forEach((_,i)=>{const a=C.slice(Math.max(0,i-4),i+1),m=a.reduce((t,v)=>t+v.c,0)/a.length;g[i?'lineTo':'moveTo'](sl*i+sl/2,Y(m))});g.stroke();
const A=document.getElementById('ant').style;A.left=290+ax-56+'px';A.top=330+ay-114+'px';
</script></body></html>`;

const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
if (process.env.GALMURI) await page.route(/cdn\.jsdelivr\.net\/npm\/galmuri/, r => {
  const f = path.join(process.env.GALMURI, r.request().url().split('/dist/')[1] || '');
  return fs.existsSync(f) ? r.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'font/woff2', headers: { 'access-control-allow-origin': '*' } }) : r.abort();
});

// 개미는 게임 속 그림을 그대로 써요
await page.goto('file://' + path.join(WEB, 'index.html'), { waitUntil: 'domcontentloaded' });
const ant = await page.evaluate(() => antSVG({ mood: 'h', anim: false }));
await page.setContent(CARD(ant), { waitUntil: 'networkidle' });
await page.evaluate(() => Promise.all([document.fonts.load('24px Galmuri11', '국'), document.fonts.load('700 120px Galmuri11', '국')]));
if (!(await page.evaluate(() => document.fonts.check('700 120px Galmuri11', '국')))) throw new Error('갈무리 글꼴을 못 받았어요');
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(WEB, 'og.png') });

const shot = async (svg, size, transparent) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return page.screenshot({ omitBackground: transparent });
};
const tab = iconSVG({ round: 3, pad: 2.5 }), tab16 = iconSVG({ round: 3, pad: 3 }), full = iconSVG({ round: 0, pad: 2.5 });
fs.writeFileSync(path.join(WEB, 'favicon.ico'), ico([
  { size: 16, buf: await shot(tab16, 16, true) }, { size: 32, buf: await shot(tab, 32, true) }, { size: 48, buf: await shot(tab, 48, true) }]));
fs.writeFileSync(path.join(WEB, 'icon-192.png'), await shot(tab, 192, true));
fs.writeFileSync(path.join(WEB, 'icon-512.png'), await shot(tab, 512, true));
fs.writeFileSync(path.join(WEB, 'apple-touch-icon.png'), await shot(full, 180, false));   // 아이폰이 모서리를 직접 둥글게 깎아요
await b.close();
for (const f of ['og.png', 'favicon.ico', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) console.log(f, fs.statSync(path.join(WEB, f)).size.toLocaleString() + '바이트');

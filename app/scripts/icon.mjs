// 앱 아이콘(1024×1024, 투명 없음) 만들기. 그림을 바꿀 때만 돌려요: npm i --no-save playwright && node scripts/icon.mjs
// 아이폰이 모서리를 직접 둥글게 깎으니 네모 그대로 그려요. 캔들은 정해 둔 가짜 모양이에요(실제 종목 아님).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = join(dirname(fileURLToPath(import.meta.url)), '../ios/App/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png');

// 갈무리11 굵은 '국'을 점 그림으로 옮긴 것 (사이트 아이콘 tools/brand.mjs와 같은 글자)
const GUK = [
  '.#########.', '.#########.', '........##.', '........##.', '###########', '###########',
  '.....##....', '.#########.', '.#########.', '........##.', '........##.'];
const glyph = (ox, oy, u, fill) => GUK.flatMap((row, y) => [...row.matchAll(/#+/g)].map(m => `<rect x="${ox + m.index * u}" y="${oy + y * u}" width="${m[0].length * u}" height="${u}" fill="${fill}"/>`)).join('');
const candles = [[0, 12.6, 2.2], [2, 11.4, 2.8], [4, 11.8, 1.9], [6, 10.2, 3.1], [8, 9.0, 2.8], [10, 9.4, 1.6], [12, 7.0, 3.4], [14, 4.4, 4.2]];   // [칸, 위, 높이]
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0434c"/><stop offset="1" stop-color="#cf2730"/></linearGradient></defs>
<rect width="1024" height="1024" fill="url(#g)"/><g shape-rendering="crispEdges">${candles.map(([x, y, h]) => `<rect x="${x * 64 + 20}" y="${y * 64}" width="88" height="${h * 64}" fill="#fff" opacity=".15"/><rect x="${x * 64 + 58}" y="${y * 64 - 48}" width="12" height="${h * 64 + 96}" fill="#fff" opacity=".15"/>`).join('')}
${glyph(182, 190, 60, '#8f141b')}${glyph(182, 175, 60, '#fff')}</g></svg>`;

const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
await p.setContent(`<style>body{margin:0;background:#e5323b}svg{display:block;width:1024px;height:1024px}</style>${svg}`);
await p.screenshot({ path: OUT });
await b.close();
console.log('앱 아이콘 저장:', OUT);

// 게임을 앱에 넣을 www 폴더로 만들어요. `npm run sync`가 먼저 부르고, 깃허브의 '아이폰 앱' 작업도 이걸 써요.
//  1. src/의 원본에서 앱용 index.html 만들기 (src/build.py --app)
//  2. 게임이 읽는 시세 파일과 글꼴 넣기 (인터넷이 없어도 켜지게)
//  3. 광고 번호(app/ads.json)를 게임 설정과 아이폰 설정 두 곳에 똑같이 넣기
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '..');
const web = resolve(root, 'web');
const www = resolve(app, 'www');
const SITE = 'https://gukjang.net';
// 구글이 공개한 시험용 앱 번호. 진짜 앱 번호를 받기 전에도 앱이 켜지게 해요(번호가 없으면 광고 SDK가 앱을 꺼요).
const TEST_APP_ID = 'ca-app-pub-3940256099942544~1458002511';

function stop(message) {
  console.error(`멈췄어요: ${message}`);
  process.exit(1);
}

/* 광고 번호 확인: 잘못 적은 번호로 앱을 올리면 광고가 안 나오거나 계정이 막혀요 */
const ads = JSON.parse(readFileSync(resolve(app, 'ads.json'), 'utf8'));
const ios = ads.ios || {};
const UNITS = ['rewarded', 'interstitial', 'banner'];
const testAds = ads.test !== false || !!process.env.GJ_TEST_ADS;   // GJ_TEST_ADS: 시뮬레이터 자동 시험이 내 진짜 광고를 부르지 않게 해요
if (ios.appId && !/^ca-app-pub-\d{16}~\d{10}$/.test(ios.appId)) stop('ads.json의 appId 모양이 달라요. 가운데가 ~인 번호예요.');
for (const kind of UNITS) {
  if (ios[kind] && !/^ca-app-pub-\d{16}\/\d{10}$/.test(ios[kind])) stop(`ads.json의 ${kind} 모양이 달라요. 가운데가 /인 번호예요.`);
}
const filled = UNITS.filter(kind => ios[kind]);
if (new Set(filled.map(kind => ios[kind])).size !== filled.length) stop('ads.json에 같은 광고 단위를 두 번 적었어요.');
if (!ads.test && (!ios.appId || filled.length < UNITS.length)) stop('ads.json의 test를 false로 바꾸려면 번호 4개가 다 있어야 해요.');
if (!ads.test && /3940256099942544/.test(JSON.stringify(ios))) stop('ads.json에 구글 시험용 번호가 들어 있어요.');

/* 이용등급 표시: web/app.json의 ios.mark. 게임 첫 화면에 법으로 정해진 항목을 다 보여야 해서, 하나라도 빠지면 앱을 안 만들어요 */
const SAMPLE_MARK = { co: '시험용 상호', age: 12, no: '시험-000000-000', reg: '제0000-000000호', made: '2026.12.24', info: ['언어의 부적절성'] };   // GJ_TEST_MARK: 번호가 나오기 전에 시뮬레이터에서 자리만 봐요
const mark = JSON.parse(readFileSync(resolve(web, 'app.json'), 'utf8')).ios.mark || (process.env.GJ_TEST_MARK ? SAMPLE_MARK : null);
if (mark) {
  const missing = ['co', 'no', 'reg', 'made'].filter(key => typeof mark[key] !== 'string' || !mark[key].trim());
  if (missing.length || ![0, 12, 15, 19].includes(mark.age)) stop(`web/app.json의 이용등급 표시에 빠지거나 잘못된 값이 있어요: ${missing.join(', ') || 'age'}`);
}

/* www 폴더 */
rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
execFileSync('python3', [resolve(root, 'src/build.py'), '--app', '--out', resolve(www, 'index.html')], { stdio: 'inherit' });
for (const name of ['data.json', 'stocks.json', 'manifest.json', 'data-license.txt', 's', 'sponsors']) {
  if (!existsSync(resolve(web, name))) stop(`web/${name}이 없어요.`);
  cpSync(resolve(web, name), resolve(www, name), { recursive: true });
}

/* 글꼴 */
const fonts = resolve(www, 'fonts');
mkdirSync(fonts);
const FONT_FILES = {
  'PretendardVariable.woff2': 'pretendard/dist/web/variable/woff2/PretendardVariable.woff2',
  'Pretendard-LICENSE.txt': 'pretendard/dist/LICENSE.txt',
  'Galmuri11.woff2': 'galmuri/dist/Galmuri11.woff2',
  'Galmuri11-Bold.woff2': 'galmuri/dist/Galmuri11-Bold.woff2',
  'Galmuri-LICENSE.txt': 'galmuri/dist/LICENSE.txt'
};
for (const [to, from] of Object.entries(FONT_FILES)) {
  const file = resolve(app, 'node_modules', from);
  if (!existsSync(file)) stop(`글꼴이 없어요: ${from}. app 폴더에서 npm ci를 먼저 돌려요.`);
  cpSync(file, resolve(fonts, to));
}
const face = (family, file, weight) =>
  `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url(${file}) format("woff2")}\n`;
writeFileSync(resolve(fonts, 'fonts.css'),
  face('Pretendard Variable', 'PretendardVariable.woff2', '45 920') +
  face('Galmuri11', 'Galmuri11.woff2', 'normal') +
  face('Galmuri11', 'Galmuri11-Bold.woff2', 'bold'));

/* 게임 설정: 사이트와 같은 파일 끝에 앱에서만 다른 값을 덧붙여요 */
const units = Object.fromEntries(UNITS.map(kind => [kind, ios[kind] || '']));
const report = process.env.GJ_NO_REPORT ? "\nwindow.GUKJANG_ADS.report = '';   // 자동 시험용 빌드: 이용 통계를 보내지 않아요" : '';
writeFileSync(resolve(www, 'app-config.js'), `${readFileSync(resolve(web, 'app-config.js'), 'utf8')}
/* 앱에서만 다른 값. app/scripts/sync-web.mjs가 붙였어요. 광고 번호는 app/ads.json에서 바꿔요. */
window.GUKJANG_ADS.mode = 'network';
window.GUKJANG_ADS.test = ${testAds};
Object.assign(window.GUKJANG_ADS.app.ios, ${JSON.stringify(units)});
window.GUKJANG_DATA_BASE = '${SITE}';
window.GUKJANG_MARK = ${JSON.stringify(mark)};${report}
`);

/* 아이폰 설정: Info.plist의 GADApplicationIdentifier가 이 값을 읽어요 */
writeFileSync(resolve(app, 'ios/App/Ads.xcconfig'), `// app/scripts/sync-web.mjs가 app/ads.json에서 만들어요. 여기서 고치면 다음에 덮여요.
ADMOB_APP_ID = ${ios.appId || TEST_APP_ID}
`);
const markText = !mark ? '없음 (web/app.json의 ios.mark가 비어 있어요)' : mark === SAMPLE_MARK ? '시험용 견본' : `${mark.age}세, ${mark.no}`;
console.log(`www 준비 완료. 광고: ${testAds ? '시험용' : '진짜'}${ios.appId ? '' : ' (앱 번호 아직 없음)'}. 이용등급 표시: ${markText}`);

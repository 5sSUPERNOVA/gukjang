// iOS 프로젝트의 Info.plist에 AdMob이 요구하는 항목을 넣어요. 'npm run ios:add' / 'npm run ios:sync' 뒤에 자동으로 돌아요.
// AdMob 앱 ID는 환경변수 ADMOB_IOS_APP_ID로 넘겨요. 없으면 구글 공식 테스트 앱 ID를 써요(출시 전엔 꼭 내 ID로).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const plist = resolve(here, '../ios/App/App/Info.plist');
if (!existsSync(plist)) { console.error('Info.plist가 없어요. 먼저 npm run ios:add 를 하세요:', plist); process.exit(1); }
const APP_ID = process.env.ADMOB_IOS_APP_ID || 'ca-app-pub-3940256099942544~1458002511';
const TRACK = '맞춤형 광고를 보여 드리는 데 기기 식별자를 써도 될지 여쭤요. 허용하지 않아도 게임은 그대로 즐길 수 있어요.';
// 구글 AdMob iOS 시작 가이드의 SKAdNetwork 목록 (출시 전 최신 목록과 한 번 대조하세요)
const SKAN = `cstr6suwn9 4fzdc2evr5 2fnua5tdw4 ydx93a7ass p78axxw29g v72qych5uu ludvb6z3bs cp8zw746q7 3sh42y64q3 c6k4g5qg8m s39g8k73mm wg4vff78zm 3qy4746246 f38h382jlk hs6bdukanm mlmmfzh3r3 v4nxqhlyqp wzmmz9fp6w su67r6k2v3 yclnxrl5pm t38b2kh725 7ug5zh24hu gta9lk7p23 vutu7akeur y5ghdn5j9k v9wttpbfk9 n38lu8286q 47vhws6wlr kbd757ywx3 9t245vhmpl a2p9lx4jpn 22mmun2rn5 44jx6755aq k674qkevps 4468km3ulz 2u9pt9hc89 8s468mfl3y klf5c3l5u5 ppxm28t8ap kbmxgpxpgc uw77j35x4d 578prtvx9j 4dzt52r2t5 tl55sbb4fm c3frkrj4fj e5fvkxwrpn 8c4e2ghe7u 3rd42ekr43 97r2b46745 3qcr597p9d`.split(/\s+/);
let s = readFileSync(plist, 'utf8');
const strip = key => { s = s.replace(new RegExp(`\\s*<key>${key}</key>\\s*(<string>[\\s\\S]*?</string>|<array>[\\s\\S]*?</array>|<true/>|<false/>)`), ''); };
['GADApplicationIdentifier', 'SKAdNetworkItems', 'NSUserTrackingUsageDescription', 'ITSAppUsesNonExemptEncryption'].forEach(strip);
const add = `
	<key>GADApplicationIdentifier</key>
	<string>${APP_ID}</string>
	<key>SKAdNetworkItems</key>
	<array>
${SKAN.map(id => `		<dict>\n			<key>SKAdNetworkIdentifier</key>\n			<string>${id}.skadnetwork</string>\n		</dict>`).join('\n')}
	</array>
	<key>NSUserTrackingUsageDescription</key>
	<string>${TRACK}</string>
	<key>ITSAppUsesNonExemptEncryption</key>
	<false/>
`;
const i = s.lastIndexOf('</dict>');
s = s.slice(0, i) + add + s.slice(i);
writeFileSync(plist, s);
console.log('Info.plist 패치 완료. AdMob 앱 ID:', APP_ID, APP_ID.includes('3940256099942544') ? '(테스트용)' : '');

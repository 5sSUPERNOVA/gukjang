/**
 * 국장생존기 운영 통계 수집기 (구글 Apps Script)
 *
 * 하는 일
 *   게임이 보내는 하루 횟수(직판 광고 노출·클릭, 보상형·전면 광고, 판 수, 방문 기기 수)를
 *   이 구글 시트의 '집계' 시트에 날짜별로 더해 쌓고, '대시보드' 시트에서 기간별로 보여 줘요.
 *
 * 누가 볼 수 있나
 *   이 시트는 시트를 만든 구글 계정(나)과 내가 직접 공유한 사람만 열 수 있어요.
 *   게임 이용자는 숫자를 보내기만 하고, 읽거나 지울 수는 없어요.
 *
 * 설치 (처음 한 번, 10분쯤)
 *   1. drive.google.com > 새로 만들기 > Google 스프레드시트. 이름 예: 국장생존기 운영 통계
 *   2. 시트 메뉴의 확장 프로그램 > Apps Script. 원래 있던 코드를 지우고 이 파일 내용을 통째로 붙여 넣은 뒤 저장
 *   3. 위쪽 실행할 함수 칸에서 setup 을 고르고 실행
 *      권한 확인 창: 내 계정 선택 > 고급 > (안전하지 않은 페이지)로 이동 > 허용
 *      내가 만든 스크립트라 구글 검토를 거치지 않아서 뜨는 경고예요. 이 스크립트는 이 시트에만 써요.
 *   4. 오른쪽 위 배포 > 새 배포 > 유형 선택(톱니바퀴) > 웹 앱
 *      다음 사용자 인증 정보로 실행: 나 / 액세스 권한이 있는 사용자: 모든 사용자 > 배포
 *   5. 나온 웹 앱 URL(https://script.google.com/macros/s/.../exec)을 web/app-config.js 의 report 칸에 붙여 넣기
 *   6. 그 URL을 브라우저에서 열어 "통계 수집기가 동작 중이에요"가 보이면 끝
 *
 * 코드를 고친 뒤에는 배포 > 배포 관리 > 연필 아이콘 > 버전: 새 버전 > 배포 를 해야 반영돼요. URL은 그대로예요.
 *
 * 알아 둘 한계
 *   - 받는 주소가 공개라서 누군가 가짜 숫자를 보낼 수는 있어요. 그래서 항목, 횟수, 기기별 상한으로 거르지만
 *     완벽한 위조 방지는 아니에요. 광고주에게 청구할 규모가 되면 전문 광고 서버로 옮기는 걸 권해요.
 *   - 하루 이용자 수천 명 정도까지 무난해요. 그보다 커지면 BigQuery나 전문 분석 도구로 옮기세요.
 */

const TZ = 'Asia/Seoul';
const SHEET = '집계';
const DASH = '대시보드';
const MAX_KEYS = 150;        // 한 번에 받는 항목 수
const MAX_VAL = 500;         // 항목 하나에 한 번에 더하는 최대 횟수
const MAX_DEVICE = 5000;     // 기기 하나가 6시간 동안 보낼 수 있는 횟수 합계 (캐시 보관 한도가 6시간)
const SCAN_ROWS = 3000;      // 같은 날짜·항목 줄을 최근 몇 줄 안에서 찾을지

const PLACE = {
  reward_margin: '추가 증거금', reward_ticket: '분석기 이용권', reward_ipo: '공모주 청약',
  reward_grant: '재기 지원금', reward_insurance: '휴장일 보험', reward: '보상형',
  next: '판 사이', tv: '객장 TV', ticker: '시세 전광판', strip: '차트 광고띠',
  rewarded: '보상형 대기 화면', interstitial: '전면 광고 자리'
};
const NET = { h5: '애드센스 H5', admob: 'AdMob', house: '직판 대체', promo: '광고 없음', none: '광고 없음' };
const NAME = '[가-힣ㄱ-ㅎa-zA-Z0-9][가-힣ㄱ-ㅎa-zA-Z0-9 ._-]{0,29}';

function doGet() {
  return ContentService.createTextOutput('국장생존기 통계 수집기가 동작 중이에요. 이 주소를 web/app-config.js 의 report 칸에 넣으면 돼요.');
}

function doPost(e) {
  let out = 'bad';
  try { out = record_(JSON.parse((e && e.postData && e.postData.contents) || '{}')); } catch (err) { out = 'bad'; }
  return ContentService.createTextOutput(out);
}

/** 항목 이름을 [분류, 항목, 자리, 광고주 또는 네트워크]로 풀어요. 모르는 형식이면 null */
function parseKey_(k) {
  let m;
  if (k === 'g:open') return ['게임', '앱 실행', '', ''];
  if (k === 'g:round') return ['게임', '판 수', '', ''];
  if (k === 'g:dau') return ['게임', '방문 기기', '', ''];
  if ((m = /^n:(ro|rv|rs):(h5|admob|house|promo):([a-z_]{1,24})$/.exec(k))) {
    return ['보상형', { ro: '제안', rv: '시청 완료', rs: '건너뜀' }[m[1]], PLACE[m[3]] || m[3], NET[m[2]]];
  }
  if ((m = /^n:it:(h5|admob|house|none):([a-z_]{1,24})$/.exec(k))) {
    return ['전면', m[1] === 'none' ? '빈 자리' : '노출', PLACE[m[2]] || m[2], NET[m[1]]];
  }
  if ((m = new RegExp('^h:(i|c):([a-z_]{1,24}):(' + NAME + ')$').exec(k))) {
    return ['직판', m[1] === 'i' ? '노출' : '클릭', PLACE[m[2]] || m[2], m[3].trim()];
  }
  return null;
}

function dayNum_(d) { return Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 864e5; }

/** 게임이 보낸 묶음 하나를 검사해서 더해요. 돌려주는 값: ok, skip, old, empty, cap */
function record_(p) {
  if (!p || p.v !== 1 || p.app !== 'gukjang') return 'skip';
  const did = String(p.did || '');
  if (!/^[a-z0-9]{6,24}$/.test(did)) return 'skip';
  const day = String(p.day || '');
  if (!/^\d{8}$/.test(day)) return 'skip';
  const today = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd');
  if (Math.abs(dayNum_(day) - dayNum_(today)) > 2) return 'old';

  const add = {};
  let total = 0;
  if (p.first === 1) add['g:dau'] = 1;
  const c = p.c && typeof p.c === 'object' ? p.c : {};
  Object.keys(c).slice(0, MAX_KEYS).forEach(function (k) {
    const n = Math.floor(Number(c[k]));
    if (!(n >= 1) || k === 'g:dau' || !parseKey_(k)) return;
    const v = Math.min(n, MAX_VAL);
    add[k] = (add[k] || 0) + v;
    total += v;
  });
  if (!Object.keys(add).length) return 'empty';

  const cache = CacheService.getScriptCache();
  const ck = 'cap:' + day + ':' + did;
  const used = Number(cache.get(ck) || 0);
  if (used + total > MAX_DEVICE) return 'cap';
  cache.put(ck, String(used + total), 21600);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { addRows_(day, add); } finally { lock.releaseLock(); }
  return 'ok';
}

function addRows_(day, add) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = sheet_(SHEET);
  if (sh.getLastRow() === 0) header_(sh);
  const last = sh.getLastRow();
  const start = Math.max(2, last - SCAN_ROWS + 1);
  const n = last >= start ? last - start + 1 : 0;
  const vals = n ? sh.getRange(start, 6, n, 2).getValues() : [];   // F 값, G 키
  const at = {};
  vals.forEach(function (r, i) { at[r[1]] = i; });
  const date = Utilities.parseDate(day, ss.getSpreadsheetTimeZone(), 'yyyyMMdd');  // 시트 시간대의 그날 0시
  const fresh = [];
  let changed = false;
  Object.keys(add).forEach(function (k) {
    const key = day + '|' + k;
    if (Object.prototype.hasOwnProperty.call(at, key)) {
      vals[at[key]][0] = Number(vals[at[key]][0] || 0) + add[k];
      changed = true;
    } else {
      const m = parseKey_(k);
      fresh.push([date, m[0], m[1], m[2], m[3], add[k], key]);
    }
  });
  if (changed) sh.getRange(start, 6, n, 1).setValues(vals.map(function (r) { return [r[0]]; }));
  if (fresh.length) sh.getRange(last + 1, 1, fresh.length, 7).setValues(fresh);
}

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function header_(sh) {
  sh.getRange(1, 1, 1, 7).setValues([['날짜', '분류', '항목', '자리', '광고주 또는 네트워크', '값', '키']]).setFontWeight('bold');
  sh.setFrozenRows(1);
  sh.hideColumns(7);
}

/** 처음 한 번 실행: 시트 시간대, '집계' 시트, '대시보드' 시트를 만들어요. 다시 실행해도 쌓인 숫자는 그대로예요. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);
  const a = sheet_(SHEET);
  if (a.getLastRow() === 0) header_(a);
  a.getRange('A:A').setNumberFormat('yyyy-mm-dd');
  buildDashboard_(ss);
  ['시트1', 'Sheet1'].forEach(function (nm) {
    const s = ss.getSheetByName(nm);
    if (s && s.getLastRow() === 0 && ss.getSheets().length > 2) ss.deleteSheet(s);
  });
  console.log('준비 완료. 이제 배포 > 새 배포 > 웹 앱으로 주소를 만들어 app-config.js 의 report 에 넣으세요.');
}

/** 대시보드를 새로 그려요. 날짜와 단가 칸은 고쳐도 되고, 나머지는 수식이에요. */
function buildDashboard_(ss) {
  const d = sheet_(DASH);
  d.clear();
  const R = "'" + SHEET + "'!";
  const F = R + '$F:$F', A = R + '$A:$A', B = R + '$B:$B', C = R + '$C:$C', D = R + '$D:$D', E = R + '$E:$E';
  const IN = A + ',">="&$B$4,' + A + ',"<="&$B$5';
  const sum = function (cat, item, extra) {
    return 'SUMIFS(' + F + ',' + IN + ',' + B + ',"' + cat + '",' + C + ',"' + item + '"' + (extra ? ',' + extra : '') + ')';
  };
  const google = E + ',"<>직판 대체",' + E + ',"<>광고 없음"';

  const put = function (a1, v) { d.getRange(a1).setValue(v); };
  const fx = function (a1, f) { d.getRange(a1).setFormula('=' + f); };
  const bold = function (a1) { d.getRange(a1).setFontWeight('bold'); };

  put('A1', '국장생존기 운영 대시보드'); d.getRange('A1').setFontSize(16).setFontWeight('bold');
  put('A2', '이 시트는 나(시트 주인)와 내가 공유한 사람만 볼 수 있어요. 실제 광고 수익은 애드센스와 AdMob 화면이 기준이고, 여기 숫자는 게임이 보낸 횟수예요.');
  put('A4', '시작일'); fx('B4', 'TODAY()-6');
  put('A5', '종료일'); fx('B5', 'TODAY()');
  put('A6', '시작일과 종료일에 날짜를 직접 넣으면 아래 숫자가 그 기간으로 다시 계산돼요.');
  d.getRange('B4:B5').setNumberFormat('yyyy-mm-dd');

  put('A8', '요약'); bold('A8');
  const rows = [
    ['방문 기기 (하루 평균)', 'IFERROR(' + sum('게임', '방문 기기') + '/($B$5-$B$4+1),0)'],
    ['앱 실행', sum('게임', '앱 실행')],
    ['판 수', sum('게임', '판 수')],
    ['보상형 광고 제안', sum('보상형', '제안')],
    ['보상형 광고 끝까지 시청 (구글)', sum('보상형', '시청 완료', google)],
    ['보상형 광고 건너뜀', sum('보상형', '건너뜀')],
    ['구글 광고가 없어 대신 준 보상', sum('보상형', '시청 완료', E + ',"직판 대체"') + '+' + sum('보상형', '시청 완료', E + ',"광고 없음"')],
    ['전면 광고 노출 (구글)', sum('전면', '노출', google)],
    ['직판 광고 노출', sum('직판', '노출')],
    ['직판 광고 클릭', sum('직판', '클릭')]
  ];
  rows.forEach(function (r, i) { put('A' + (9 + i), r[0]); fx('B' + (9 + i), r[1]); });
  d.getRange('B9').setNumberFormat('#,##0.0');
  d.getRange('B10:B18').setNumberFormat('#,##0');
  put('A20', '추정 구글 광고 수익 (원)'); bold('A20');
  fx('B20', 'ROUND((B13*B24+B16*B25)/1000*B26)'); d.getRange('B20').setNumberFormat('#,##0').setFontWeight('bold');
  put('A21', '아래 가정으로 계산한 값이에요. 실제 금액은 애드센스와 AdMob에서 확인해요.');

  put('A23', '추정에 쓰는 가정 (고쳐도 돼요)'); bold('A23');
  put('A24', '보상형 1,000회당 (달러)'); put('B24', 12);
  put('A25', '전면 1,000회당 (달러)'); put('B25', 9);
  put('A26', '1달러당 원'); put('B26', 1350);

  put('A28', '직판 광고주별'); bold('A28');
  d.getRange('A29:D29').setValues([['광고주', '노출', '클릭', '클릭률']]).setFontWeight('bold');
  fx('A30', 'IFERROR(SORT(UNIQUE(FILTER(' + R + 'E2:E,' + R + 'B2:B="직판",' + R + 'A2:A>=$B$4,' + R + 'A2:A<=$B$5))),"")');
  for (let r = 30; r < 60; r++) {
    fx('B' + r, 'IF($A' + r + '="","",' + sum('직판', '노출', E + ',$A' + r) + ')');
    fx('C' + r, 'IF($A' + r + '="","",' + sum('직판', '클릭', E + ',$A' + r) + ')');
    fx('D' + r, 'IF(OR($A' + r + '="",N($B' + r + ')=0),"",$C' + r + '/$B' + r + ')');
  }
  d.getRange('B30:C59').setNumberFormat('#,##0');
  d.getRange('D30:D59').setNumberFormat('0.00%');

  put('A62', '보상형 자리별'); bold('A62');
  d.getRange('A63:E63').setValues([['자리', '제안', '끝까지 시청', '건너뜀', '시청률']]).setFontWeight('bold');
  ['추가 증거금', '분석기 이용권', '공모주 청약', '재기 지원금', '휴장일 보험'].forEach(function (nm, i) {
    const r = 64 + i;
    put('A' + r, nm);
    fx('B' + r, sum('보상형', '제안', D + ',$A' + r));
    fx('C' + r, sum('보상형', '시청 완료', D + ',$A' + r));
    fx('D' + r, sum('보상형', '건너뜀', D + ',$A' + r));
    fx('E' + r, 'IF(N(B' + r + ')=0,"",C' + r + '/B' + r + ')');
  });
  d.getRange('B64:D68').setNumberFormat('#,##0');
  d.getRange('E64:E68').setNumberFormat('0.0%');

  put('A71', '최근 14일 (종료일까지)'); bold('A71');
  d.getRange('A72:H72').setValues([['날짜', '방문 기기', '판 수', '보상형 시청 (구글)', '전면 노출 (구글)', '직판 노출', '직판 클릭', '추정 수익 (원)']]).setFontWeight('bold');
  const day = function (r, cat, item, extra) {
    return 'SUMIFS(' + F + ',' + A + ',$A' + r + ',' + B + ',"' + cat + '",' + C + ',"' + item + '"' + (extra ? ',' + extra : '') + ')';
  };
  for (let r = 73; r <= 86; r++) {
    fx('A' + r, '$B$5-' + (86 - r));
    fx('B' + r, day(r, '게임', '방문 기기'));
    fx('C' + r, day(r, '게임', '판 수'));
    fx('D' + r, day(r, '보상형', '시청 완료', google));
    fx('E' + r, day(r, '전면', '노출', google));
    fx('F' + r, day(r, '직판', '노출'));
    fx('G' + r, day(r, '직판', '클릭'));
    fx('H' + r, 'ROUND((D' + r + '*$B$24+E' + r + '*$B$25)/1000*$B$26)');
  }
  d.getRange('A73:A86').setNumberFormat('yyyy-mm-dd (ddd)');
  d.getRange('B73:H86').setNumberFormat('#,##0');
  put('A88', '그래프가 필요하면 최근 14일 표를 드래그해서 고른 뒤 삽입 > 차트를 누르면 돼요.');

  d.setColumnWidth(1, 230);
  d.setFrozenRows(0);
  ss.setActiveSheet(d);
  ss.moveActiveSheet(1);
}

/** 편집기에서 실행해 볼 수 있는 시험: 오늘 날짜로 '앱 실행' 1회를 넣어요. 확인한 뒤 집계 시트의 그 줄은 지워도 돼요. */
function selfTest() {
  const day = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd');
  console.log(record_({ v: 1, app: 'gukjang', did: 'selftest01', day: day, plat: 'web', first: 0, c: { 'g:open': 1 } }));
}

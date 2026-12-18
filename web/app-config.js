/* 국장생존기 설정 파일
   광고, 직판(후원) 광고 소재, 실시간 시세를 여기서만 바꾸면 돼요. 게임 코드(index.html)는 건드릴 필요가 없어요.
   값을 바꾼 뒤엔 사이트에 다시 올리고(깃허브에 올리면 자동 배포), 앱은 다시 빌드해요. */

window.GUKJANG_ADS = {
  // 'house'   = 직판 광고만 (광고 네트워크 없이 아래 GUKJANG_SPONSORS만 돌림)
  // 'network' = 실제 광고 네트워크 사용 (웹은 애드센스, 앱은 AdMob)
  mode: 'house',

  // 출시 전 테스트 동안은 꼭 true. 웹은 구글이 가짜 광고를, 앱은 'Test mode' 광고를 보여줘서 계정이 안전해요.
  // 실제 광고로 돈을 벌 준비가 끝나면 false로 바꿔요.
  test: true,

  // 광고 문의 받을 주소. 예: 'mailto:ads@내도메인.com'  비워 두면 '이 자리에 광고하세요' 소재가 안 나와요.
  contact: '',

  // (선택) 운영 통계를 받을 내 구글 시트의 웹 앱 주소 (https://script.google.com/macros/s/.../exec).
  // 만드는 법은 README 7단계와 admin/stats-collector.gs 맨 위 설명에 있어요.
  // 넣으면 직판 광고 노출·클릭, 보상형·전면 광고 횟수, 판 수, 방문 기기 수가 하루 단위로 그 시트에 쌓여요.
  // 비워 두면 아무것도 보내지 않아요. 이용자는 메뉴에서 '익명 이용 통계 보내기'를 끌 수 있어요.
  report: '',

  web: {
    client: 'ca-pub-8639659848381173',   // 애드센스 게시자 ID (애드센스 > 계정 > 계정 정보). 광고는 위 mode를 'network'로 바꿔야 켜져요(애드센스 승인 뒤)
    h5: true,          // H5 게임 광고(보상형·전면) 사용. 애드센스에서 H5 게임 광고 승인을 받아야 실제로 나와요.
    frequencyHint: '', // 전면 광고 최소 간격 힌트. 예: '90s'. 비우면 구글 기본값
    displaySlot: '',   // (선택) 로비 맨 아래 디스플레이 광고 단위 ID. 예: '1234567890'
    adfitUnit: ''      // (선택) 카카오 애드핏 광고 단위 ID. 예: 'DAN-xxxxxxxxxxxxxx' (애드센스 디스플레이와 둘 중 하나만)
  },

  app: {
    // AdMob 광고 단위 ID. 비워 두고 test: true면 구글 공식 테스트 광고 단위가 자동으로 쓰여요.
    ios:     { rewarded: '', interstitial: '', banner: '' },
    android: { rewarded: '', interstitial: '', banner: '' },
    banner: true       // 로비 화면 아래쪽 배너. 게임 화면에서는 자동으로 숨겨요.
  }
};

/* 직판(후원) 광고 소재. 객장 TV, 시세 전광판, 차트 위 광고띠, 그리고 광고 네트워크가 없을 때 보상형·전면 자리에 돌아가요.
   비워 두면 게임에 들어 있는 예시 브랜드(개미커피 등)가 나와요.
   - b: 광고주 이름(크게), c: 한 줄 문구
   - img: 이미지 경로(선택). 'sponsors/파일.png'처럼 web/sponsors 폴더에 넣고 경로를 적어요. 가로가 긴 3:1 정도가 TV 자리에 잘 맞아요.
   - url: 눌렀을 때 열 주소(선택)
   - w: 노출 비중(기본 1). 2면 두 배 자주
   - from/to: 게재 기간 'YYYY-MM-DD'(선택)
   - places: 나올 자리(선택). 'tv','ticker','strip','rewarded','interstitial' 중 골라 배열로. 비우면 전부
   - bg/fg/ic: 이미지가 없을 때 배경색, 글자색, 아이콘('cup','pizza','bottle','can','bell','mega') */
window.GUKJANG_SPONSORS = [
  // { b: '역삼동 개미분식', c: '장 마감 후 떡볶이 한 판', url: 'https://example.com', bg: '#e5323b', fg: '#fff4e2', ic: 'pizza', w: 2, from: '2027-01-01', to: '2027-01-31' },
];

/* 실시간 시세 (로비 시세 전광판): 기본은 꺼짐
   - 무료로 쓸 수 있는 실시간 시세 중 광고 서비스에 보여 줘도 되는 곳이 없어서 꺼 뒀어요.
     (코인베이스 공개 시세는 개인·연구용으로만 쓸 수 있어서 뺐어요.)
   - 이용 허락을 받은 실시간 시세 API가 생기면 내 서버를 거쳐 아래 형식으로 내보내고 custom에 주소를 넣은 뒤 enabled를 true로 바꿔요.
     응답 형식: {"005930":{"price":268500},"GOLD":{"price":15520}}  (CORS 허용 필요, API 키는 서버에만 두기)
   - 게임 판(차트)은 실시간이 아니라 매일 장 마감 뒤 갱신되는 일봉으로 돌아가요. */
window.GUKJANG_LIVE = { enabled: false, intervalSec: 30, custom: '' };

/* 앱(iOS·Android)에서 매일 갱신되는 시세 파일을 받아올 사이트 주소. 웹 주소를 정하면 적어요.
   예: 'https://내도메인.com'  비워 두면 앱에 들어 있는 시세(빌드한 날 기준)를 써요. 웹에서는 비워 둬도 돼요. */
window.GUKJANG_DATA_BASE = '';

/* 오늘의 차트 순위표 서버 주소 (README 9단계, 서버 코드는 worker/ 폴더).
   비워 두면 순위표가 안 보이고 아무것도 보내지 않아요. 이용자는 메뉴 > 설정에서 순위표 올리기를 끌 수 있어요. */
window.GUKJANG_RANK = { api: 'https://api.gukjang.net' };   // 12/18 서버 켬

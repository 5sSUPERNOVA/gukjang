#!/usr/bin/env node
// 앱을 올리기 전에 깃허브 Secrets의 애플 값이 맞는지 봐요. 맥을 기다리기 전에 리눅스에서 몇 초 만에 끝나요.
// 쓰는 곳: .github/workflows/ios-release.yml
//
//   APPLE_TEAM_ID=… ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_P8=… node app/scripts/check-asc.mjs
//
// 보는 것: 값 네 개가 다 있는지, 모양이 맞는지, 그 키로 App Store Connect에 들어가지는지, 앱을 만들어 뒀는지.
// 앱 목록을 읽기만 하고 아무것도 바꾸지 않아요. 저장소가 공개라 값은 찍지 않아요.
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const API = process.env.ASC_API || 'https://api.appstoreconnect.apple.com';   // 시험할 때만 바꿔요
const APP = JSON.parse(readFileSync(new URL('../capacitor.config.json', import.meta.url), 'utf8')).appId;
const NAMES = ['APPLE_TEAM_ID', 'ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_KEY_P8'];
const val = k => (process.env[k] || '').trim();
const stop = (...msgs) => { for (const m of msgs) console.log('::error::' + m); process.exit(1); };

const miss = NAMES.filter(k => !val(k));
if (miss.length) stop('깃허브 Secrets에 아직 없는 값: ' + miss.join(', '));

const bad = [];
if (!/^[A-Z0-9]{10}$/.test(val('APPLE_TEAM_ID'))) bad.push('APPLE_TEAM_ID는 영어 대문자와 숫자 10자리예요');
if (!/^[A-Z0-9]{10}$/.test(val('ASC_KEY_ID'))) bad.push('ASC_KEY_ID는 영어 대문자와 숫자 10자리예요');
if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(val('ASC_ISSUER_ID'))) bad.push('ASC_ISSUER_ID는 줄표(-)가 네 개 든 36자예요. App Store Connect API 화면 위쪽의 Issuer ID를 복사해요');
let key = null;
try { key = createPrivateKey(val('ASC_KEY_P8')); } catch (e) {}
if (!key || key.asymmetricKeyType !== 'ec') bad.push('ASC_KEY_P8에는 .p8 파일을 텍스트 편집기로 열어 나온 글자를 BEGIN 줄부터 END 줄까지 그대로 넣어요');
if (bad.length) stop(...bad);

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const jwt = b64({ alg: 'ES256', kid: val('ASC_KEY_ID'), typ: 'JWT' }) + '.' + b64({ iss: val('ASC_ISSUER_ID'), iat: now, exp: now + 120, aud: 'appstoreconnect-v1' });
const token = jwt + '.' + sign('sha256', Buffer.from(jwt), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');

let status = 0, body = {};
try {
  const r = await fetch(API + '/v1/apps?filter[bundleId]=' + APP + '&fields[apps]=bundleId', { headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
  status = r.status;
  body = await r.json().catch(() => ({}));
} catch (e) {}
const codes = (body.errors || []).map(e => e.code).join(', ');

if (status === 401) stop('애플이 이 키를 받아 주지 않아요. ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8이 모두 같은 키의 값이어야 해요. 내려받은 .p8이 두 개면 파일 이름의 AuthKey_ 뒤가 ASC_KEY_ID와 같은 것을 써요');
if (status === 403 && /AGREEMENT/.test(codes)) stop('애플의 새 약관에 동의해야 해요. developer.apple.com/account 와 App Store Connect의 계약 화면에 뜬 안내에서 동의한 뒤 다시 눌러요');
if (status === 403) stop('이 키로는 앱 목록을 볼 수 없어요(' + codes + '). 권한이 관리자(Admin)인 팀 키를 새로 만들어 ASC_ 값 세 개를 바꿔요');
if (status !== 200) { console.log('::warning::App Store Connect를 확인하지 못했어요(' + (status || '연결 안 됨') + '). 그대로 올려 볼게요'); process.exit(0); }
if (!(body.data || []).some(a => a.attributes && a.attributes.bundleId === APP)) stop('App Store Connect에 번들 ID가 ' + APP + '인 앱이 아직 없어요. App Store Connect > 앱 > + > 신규 앱에서 먼저 만들어요');
console.log('::notice::애플 값 네 개가 맞고, App Store Connect에 앱(' + APP + ')도 있어요');

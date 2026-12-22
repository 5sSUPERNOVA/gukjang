/* 계정 연동 (12/20): 구글·카카오·애플 로그인을 순위표 서버가 직접 받아요(OAuth 2.0 코드 방식).
   - 받는 것: 그 서비스의 회원 번호 하나뿐이에요. 구글은 openid만, 카카오는 동의항목 없이, 애플은 scope 없이 요청해서
     이메일·이름·프로필 사진은 받지도 저장하지도 않아요.
   - 계정 번호: 'u' + HMAC(서버 열쇠, '서비스:회원 번호') 앞 31자리. 서버 열쇠 없이는 회원 번호로 되돌릴 수 없어요.
   - 비밀 값(깃허브 Secrets → wrangler secret put): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, KAKAO_REST_KEY, KAKAO_CLIENT_SECRET(선택),
     APPLE_SERVICES_ID, APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY. 하나도 없으면 로그인이 꺼진 채로 예전처럼 돌아가요.
   - 아이폰 앱(12/22): 구글·카카오는 iOS 로그인 창에서 같은 주소를 쓰고 gukjang://auth로 돌아가요. 애플은 iOS의 Apple 로그인 창이 코드를 줘서
     클라이언트가 Services ID가 아니라 앱 번호(APPID)예요. 그래서 앱의 Apple 로그인은 APPLE_SERVICES_ID 없이 나머지 셋만 있으면 켜져요.
     애플 회원 번호(sub)는 같은 개발자 팀이면 앱과 웹이 같아서 계정도 같아요.
   - 돌아오는 주소(각 서비스에 등록): https://api.gukjang.net/v1/auth/cb/{google|kakao|apple} */
const enc = new TextEncoder(), dec = new TextDecoder();
export const b64u = buf => { const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const b64uStr = s => b64u(enc.encode(s));
export const unb64u = s => { s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, ''); while (s.length % 4) s += '='; const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
export const unb64uStr = s => dec.decode(unb64u(s));
export const hmacKey = secret => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
export const hmac = async (key, msg) => new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
export const sha256u = async s => b64u(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export const sameStr = (a, b) => { a = String(a); b = String(b); let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) | 0) ^ (b.charCodeAt(i) | 0); return d === 0; };   // 걸리는 시간이 같게 비교

export const APPID = 'net.gukjang.app';   // 아이폰 앱 번호(app/capacitor.config.json의 appId와 같아야 해요)
const ev = (env, k) => String((env && env[k]) || '').trim();   // 붙여 넣을 때 딸려 온 띄어쓰기·줄바꿈은 빼요
export const PROVS = ['google', 'kakao', 'apple'];
export function provOn(env, p) {
  if (p === 'google') return !!(ev(env, 'GOOGLE_CLIENT_ID') && ev(env, 'GOOGLE_CLIENT_SECRET'));
  if (p === 'kakao') return !!ev(env, 'KAKAO_REST_KEY');
  if (p === 'apple') return !!ev(env, 'APPLE_SERVICES_ID') && appleApp(env);
  if (p === 'test') return ev(env, 'AUTH_TEST') === '1';   // 내 컴퓨터 시험용 가짜 로그인(wrangler dev --var AUTH_TEST:1). 공개 서버에는 이 값이 없어요
  return false;
}
export const appleApp = env => !!(ev(env, 'APPLE_TEAM_ID') && ev(env, 'APPLE_KEY_ID') && ev(env, 'APPLE_PRIVATE_KEY'));   // 앱의 Apple 로그인
export const appList = env => PROVS.filter(p => (p === 'apple' ? appleApp(env) : provOn(env, p))).concat(provOn(env, 'test') ? ['test'] : []);   // 앱에 보여 줄 로그인
export const provList = env => PROVS.filter(p => provOn(env, p)).concat(provOn(env, 'test') ? ['test'] : []);
export const authOn = env => provList(env).length > 0;

/* 1) 로그인 화면 주소. state: 서버가 서명한 쪽지(어느 서비스, 돌아갈 게임 주소, 게임이 만든 확인값의 해시, nonce, 시각) */
export function authURL(env, p, redirect, state, nonce, tu) {
  const q = new URLSearchParams();
  if (p === 'google') {
    q.set('client_id', ev(env, 'GOOGLE_CLIENT_ID')); q.set('redirect_uri', redirect); q.set('response_type', 'code'); q.set('scope', 'openid');
    q.set('state', state); q.set('nonce', nonce); q.set('prompt', 'select_account');
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
  }
  if (p === 'kakao') {
    q.set('client_id', ev(env, 'KAKAO_REST_KEY')); q.set('redirect_uri', redirect); q.set('response_type', 'code'); q.set('state', state);
    return 'https://kauth.kakao.com/oauth/authorize?' + q;
  }
  if (p === 'apple') {   // scope를 안 쓰면 response_mode=query로 받을 수 있어요(이름·이메일을 안 받으니 form_post가 필요 없어요)
    q.set('client_id', ev(env, 'APPLE_SERVICES_ID')); q.set('redirect_uri', redirect); q.set('response_type', 'code'); q.set('response_mode', 'query');
    q.set('state', state); q.set('nonce', nonce);
    return 'https://appleid.apple.com/auth/authorize?' + q;
  }
  if (p === 'test') { q.set('state', state); q.set('code', 'test-' + (/^[a-z0-9]{1,24}$/.test(tu || '') ? tu : 'me')); return redirect + '?' + q; }
  throw new Error('prov');
}

async function form(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8', accept: 'application/json' }, body: new URLSearchParams(body).toString() });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
  if (!r.ok || !j) throw new Error('token ' + r.status + (j && j.error ? ' ' + String(j.error).slice(0, 40) : ''));
  return j;
}
const jwtBody = t => { const p = String(t || '').split('.'); if (p.length !== 3) throw new Error('id_token'); return JSON.parse(unb64uStr(p[1])); };

/* 2) 돌아온 코드를 그 서비스 서버와 직접 바꿔 회원 번호(sub)를 얻어요.
   id_token은 TLS로 그 서비스의 토큰 주소에서 바로 받은 것이라 서명 대신 발급처·대상·만료·nonce를 확인해요(OpenID Connect Core 3.1.3.7) */
export async function exchange(env, p, code, redirect, nonce, now, full, app) {   // full: 회원 번호와 방금 받은 토큰을 같이(연결 끊기용, 저장하지 않아요). app: iOS의 Apple 로그인 창이 준 코드
  const out = (sub, j) => (full ? { sub, at: (j && j.access_token) || '', rt: (j && j.refresh_token) || '' } : sub);
  if (p === 'google') {
    const id = ev(env, 'GOOGLE_CLIENT_ID'), j = await form('https://oauth2.googleapis.com/token', { code, client_id: id, client_secret: ev(env, 'GOOGLE_CLIENT_SECRET'), redirect_uri: redirect, grant_type: 'authorization_code' });
    const c = jwtBody(j.id_token);
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(c.iss) || c.aud !== id || !(c.exp * 1000 > now) || c.nonce !== nonce || !c.sub) throw new Error('claims');
    return out(String(c.sub), j);
  }
  if (p === 'kakao') {
    const body = { grant_type: 'authorization_code', client_id: ev(env, 'KAKAO_REST_KEY'), redirect_uri: redirect, code };
    if (ev(env, 'KAKAO_CLIENT_SECRET')) body.client_secret = ev(env, 'KAKAO_CLIENT_SECRET');
    const j = await form('https://kauth.kakao.com/oauth/token', body);
    if (!j.access_token) throw new Error('kakao token');
    const r = await fetch('https://kapi.kakao.com/v2/user/me', { headers: { authorization: 'Bearer ' + j.access_token } });
    const u = await r.json().catch(() => null);
    if (!r.ok || !u || u.id == null) throw new Error('kakao me ' + r.status);
    return out(String(u.id), j);   // 동의항목이 없어서 회원 번호와 연결 시각만 와요
  }
  if (p === 'apple') {
    const id = app ? APPID : ev(env, 'APPLE_SERVICES_ID'), body = { client_id: id, client_secret: await appleSecret(env, now, id), code, grant_type: 'authorization_code' };
    if (!app) body.redirect_uri = redirect;   // 앱에서 받은 코드는 돌아오는 주소가 없어요
    const j = await form('https://appleid.apple.com/auth/token', body);
    const c = jwtBody(j.id_token);
    if (c.iss !== 'https://appleid.apple.com' || c.aud !== id || !(c.exp * 1000 > now) || (c.nonce != null && c.nonce !== nonce) || !c.sub) throw new Error('claims');
    return out(String(c.sub), j);
  }
  if (p === 'test') { if (!/^test-[a-z0-9]{1,24}$/.test(code)) throw new Error('code'); return out(code.slice(5), { access_token: 'test' }); }
  throw new Error('prov');
}

/* 3) 그 서비스 쪽 연결 끊기(계정 초기화·지우기 때). 방금 로그인해서 받은 토큰으로만 해요(토큰은 저장하지 않아요).
   카카오: 서비스 탈퇴 때 연결 끊기를 꼭 부르라고 정해 둬요(developers.kakao.com 카카오 로그인 > 이해하기 > 연결 해제). 성공하면 회원 번호(id)가 와요.
   구글: OAuth 토큰 취소(로그인 허용을 거둬요). 애플: 계정을 지울 때 토큰을 취소해야 해요(앱 심사 지침 5.1.1(v)) */
export async function unlink(env, p, x, app) {
  const post = (u, h, b) => fetch(u, { method: 'POST', headers: h, body: b });
  if (p === 'kakao') {
    const r = await post('https://kapi.kakao.com/v1/user/unlink', { authorization: 'Bearer ' + x.at });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.id == null) throw new Error('kakao unlink ' + r.status + (j && j.code != null ? ' ' + j.code : ''));
    return;
  }
  const fh = { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' };
  if (p === 'google') { const r = await post('https://oauth2.googleapis.com/revoke', fh, new URLSearchParams({ token: x.at }).toString()); if (!r.ok) throw new Error('google revoke ' + r.status); return; }
  if (p === 'apple') {
    const id = app ? APPID : ev(env, 'APPLE_SERVICES_ID'), b = { client_id: id, client_secret: await appleSecret(env, Date.now(), id), token: x.rt || x.at, token_type_hint: x.rt ? 'refresh_token' : 'access_token' };
    const r = await post('https://appleid.apple.com/auth/revoke', fh, new URLSearchParams(b).toString()); if (!r.ok) throw new Error('apple revoke ' + r.status); return;
  }
  if (p === 'test') { if (/^ulx/.test(x.sub)) throw new Error('test unlink'); return; }   // 시험용: 'ulx'로 시작하는 시험 계정은 끊기가 실패한 것처럼
  throw new Error('prov');
}

/* 애플 client_secret: .p8 열쇠(ES256)로 서명한 5분짜리 JWT. WebCrypto의 ECDSA 서명은 r||s 64바이트라 JWS ES256 모양 그대로예요 */
let APK = null;
async function appleKey(env) {
  const src = ev(env, 'APPLE_PRIVATE_KEY');
  if (APK && APK.src === src) return APK.key;
  const b = src.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', unb64u(b), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  APK = { src, key }; return key;
}
export async function appleSecret(env, now, id) {
  const iat = Math.floor(now / 1000), h = { alg: 'ES256', kid: ev(env, 'APPLE_KEY_ID') };
  const b = { iss: ev(env, 'APPLE_TEAM_ID'), iat, exp: iat + 300, aud: 'https://appleid.apple.com', sub: id };
  const data = b64uStr(JSON.stringify(h)) + '.' + b64uStr(JSON.stringify(b));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await appleKey(env), enc.encode(data));
  return data + '.' + b64u(sig);
}

/* 배포 뒤 점검용: 비밀 값의 모양만 봐요(값은 돌려주지 않아요) */
export async function authDiag(env, now) {
  const o = {};
  if (provOn(env, 'google')) o.google = /\.apps\.googleusercontent\.com$/.test(ev(env, 'GOOGLE_CLIENT_ID')) ? 'ok' : 'id?';
  if (provOn(env, 'kakao')) o.kakao = /^[0-9a-f]{32}$/i.test(ev(env, 'KAKAO_REST_KEY')) ? (ev(env, 'KAKAO_CLIENT_SECRET') ? 'ok' : 'ok-nosecret') : 'key?';
  if (appleApp(env)) { try { await appleSecret(env, now, APPID); o.apple = /^[A-Z0-9]{10}$/.test(ev(env, 'APPLE_TEAM_ID')) && /^[A-Z0-9]{10}$/.test(ev(env, 'APPLE_KEY_ID')) ? (provOn(env, 'apple') ? 'ok' : 'ok-app') : 'id?'; } catch (e) { o.apple = 'key?'; } }   // ok-app: 앱에서만 켜짐(Services ID 없음)
  return o;
}

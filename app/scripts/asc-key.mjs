// App Store Connect API 키(.p8) 글자를 열쇠로 읽어요. check-asc.mjs와 upload.sh가 같이 써요.
// 붙여 넣다가 줄바꿈이 사라졌거나, 메모 앱이 줄표(-----)를 다른 글자로 바꿨거나, BEGIN·END 줄이 빠졌어도 가운데 글자가 온전하면 읽어요.
//
//   ASC_KEY_P8=… node app/scripts/asc-key.mjs > AuthKey.p8     # 애플 도구가 읽는 모양으로 다시 적기
import { createPrivateKey } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const MARK = /[^A-Za-z0-9+/=]*(?:BEGIN|END)\s*PRIVATE\s*KEY[^A-Za-z0-9+/=]*/i;

export function readKey(text) {   // { key } 또는 { why: 못 읽은 이유 }. 이유에는 글자 수만 적고 내용은 안 적어요
  const raw = String(text || '').trim();
  const body = raw.replace(/\\[rn]/g, '\n').split(MARK).map(s => s.replace(/[^A-Za-z0-9+/=]/g, '')).sort((a, b) => b.length - a.length)[0];
  try {
    const key = createPrivateKey({ key: Buffer.from(body, 'base64'), format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1') return { key };
  } catch (e) {}
  if (/BEGIN\s+(CERTIFICATE|PUBLIC|RSA|ENCRYPTED)/i.test(raw)) return { why: '애플의 .p8 키가 아니라 다른 종류의 파일이에요' };
  if (raw.length < 100) return { why: '너무 짧아요(' + raw.length + '자). 파일 이름이나 키 ID가 아니라 파일 안의 글자를 넣어요' };
  return { why: '가운데 글자가 빠졌거나 다른 글자가 섞였어요(읽은 글자 ' + body.length + '자, 보통 200자)' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { key, why } = readKey(process.env.ASC_KEY_P8);
  if (!key) { console.error(why); process.exit(1); }
  process.stdout.write(key.export({ type: 'pkcs8', format: 'pem' }));
}

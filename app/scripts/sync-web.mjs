// ../web 폴더(게임과 시세 파일)를 앱용 www 폴더로 복사해요. 'npm run ios:sync' 때 자동으로 돌아요.
import { cpSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '../../web'), dst = resolve(here, '../www');
if (!existsSync(src)) { console.error('web 폴더를 찾을 수 없어요:', src); process.exit(1); }
rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true, filter: p => !/[\\/](ads\.txt|app-ads\.txt)$/.test(p) });
console.log('www 폴더 준비 완료:', dst);

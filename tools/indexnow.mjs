// 바뀐 글 주소를 검색엔진에 알리기 (IndexNow: 네이버, 빙 등이 함께 쓰는 방식. 구글은 안 받아서 사이트맵으로 충분해요)
//
//   node tools/indexnow.mjs diff            배포 전에: 지금 사이트의 sitemap.xml과 비교해 새로 생기거나 고친 날이 바뀐 주소를 한 줄 JSON으로 찍어요
//   URLS='["https://…"]' node tools/indexnow.mjs send   배포 뒤에: 그 주소들을 보내요
//
// 배포 워크플로(update-and-deploy.yml)가 저절로 돌려요. 고친 날(updated)이 안 바뀐 글은 다시 보내지 않아요.
// 보내지 못해도 배포는 그대로 끝나요(검색엔진은 사이트맵으로도 글을 찾아요).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://gukjang.net/', HOST = 'gukjang.net';
const KEY = fs.readFileSync(path.join(ROOT, 'src/pages.py'), 'utf8').match(/^INDEXNOW_KEY = "([0-9a-zA-Z-]{8,128})"/m)[1];
const KEYFILE = SITE + KEY + '.txt';
const parse = xml => new Map([...xml.matchAll(/<url><loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?<\/url>/g)].map(m => [m[1], m[2] || '']));
const get = async url => { const r = await fetch(url, { redirect: 'follow', headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20000) }); return r.ok ? r.text() : null; };

const mode = process.argv[2];
if (mode === 'diff') {
  const now = parse(fs.readFileSync(path.join(ROOT, 'web/sitemap.xml'), 'utf8'));
  let urls = [];
  try {
    const key = await get(KEYFILE), old = key && key.trim() === KEY ? await get(SITE + 'sitemap.xml') : null;
    if (old === null) urls = [...now.keys()];   // 확인 파일이 아직 사이트에 없으면(처음) 전부 알려요
    else { const was = parse(old); urls = [...now].filter(([u, d]) => was.get(u) !== d).map(([u]) => u); }
  } catch (e) { console.error('지금 사이트의 사이트맵을 못 읽어서 이번엔 알리지 않아요:', e.message); }
  console.log(JSON.stringify(urls));
} else if (mode === 'send') {
  const urls = JSON.parse(process.env.URLS || '[]').filter(u => u.startsWith(SITE));
  if (!urls.length) { console.log('바뀐 글이 없어서 알릴 게 없어요'); process.exit(0); }
  if ((await get(KEYFILE).catch(() => null))?.trim() !== KEY) { console.log('::warning::사이트에서 확인 파일을 못 읽어서 이번엔 검색엔진에 알리지 않았어요'); process.exit(0); }
  const body = JSON.stringify({ host: HOST, key: KEY, keyLocation: KEYFILE, urlList: urls });
  // 한 곳에만 보내면 IndexNow에 참여한 검색엔진끼리 나눠 가져요. 네이버에 먼저 보내고, 안 받으면 공용 주소로 보내요.
  for (const to of ['https://searchadvisor.naver.com/indexnow', 'https://api.indexnow.org/indexnow']) {
    try {
      const r = await fetch(to, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body, signal: AbortSignal.timeout(30000) });
      console.log(`${new URL(to).host}: ${r.status} (주소 ${urls.length}개)`);
      if (r.status === 200 || r.status === 202) process.exit(0);
    } catch (e) { console.log(`${new URL(to).host}: ${e.message}`); }
  }
  console.log('::warning::바뀐 글을 검색엔진에 알리지 못했어요. 배포는 끝났고, 검색엔진은 사이트맵으로 찾아가요.');
} else { console.error('쓰는 법: node tools/indexnow.mjs diff | send'); process.exit(1); }

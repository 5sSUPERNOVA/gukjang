/* 올리기 전 점검: 사건 차트를 하나하나 실제 서버 코드로 자르고 가려 봐요.
   서버는 그날이 와야 그날 차트를 만들어서, 못 만드는 차트가 하나라도 있으면 그 차트가 뽑힌 날 오늘의 차트가 하루 종일 안 열려요.
   (12/27에 진입 앞 캔들이 41~51개뿐인 차트 5개가 '가리기'에서 막히는 것을 뽑히기 전에 찾아서 만들었어요.)
   쓰는 법: node worker/test/charts-check.mjs [사이트 폴더]   폴더를 안 적으면 web */
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const web = resolve(process.argv[2] || resolve(root, 'web'));
const SITE = 'http://site.test';
const SERVER = new URL('../src/index.js', import.meta.url).href;

/* 서버 코드를 묶지 않고 그대로 불러와요. Cloudflare에만 있는 모듈은 빈 클래스로 바꾸고, 안쪽 함수는 이 점검에서만 꺼내 써요 */
registerHooks({
  resolve: (name, context, next) =>
    name === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true } : next(name, context),
  load(url, context, next) {
    if (url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
    if (url === SERVER) return { format: 'module', source: readFileSync(fileURLToPath(url), 'utf8') + '\nexport { scenList, pinMake, pinMask, runOut, maskSeries, entChart, stSim, P };', shortCircuit: true };
    return next(url, context);
  }
});
globalThis.fetch = async url => {   // 사이트 파일은 폴더에서 읽어요
  const file = resolve(web, String(url).slice(SITE.length + 1).split('?')[0]);
  return existsSync(file) ? new Response(readFileSync(file)) : new Response('', { status: 404 });
};

const { scenList, pinMake, pinMask, runOut, maskSeries, entChart, stSim, P } = await import(SERVER);
const env = { SITE }, charts = await scenList(env), bad = [];
const PLAYS = [[1, 1, []], [-1, 5, [{ k: 3, t: 0.5, a: 'h' }, { k: 8, t: 0.25, a: 'x' }]]];   // 끝까지 들기, 절반 정리 뒤 정리
for (const x of charts) {
  let step = '자르기';
  try {
    const ent = await pinMake(env, 20270101, { id: x.id, nw: 0, th: '' });
    step = '가리기';
    pinMask(ent);
    step = '하루치씩 내주기';
    for (let k = 0; k <= P; k++) runOut(ent, k);
    step = '가린 차트로 정산하기';
    const real = entChart(ent), masked = maskSeries({ ...ent, day: x.id });   // 가린 차트는 날짜로 기억해 둬서, 차트마다 다른 날인 척해요
    for (const [dir, lev, acts] of PLAYS) {
      const a = stSim(real.s, real.e, dir, lev, acts), b = stSim(masked, ent.ke, dir, lev, acts);
      if (a.liq !== b.liq || Math.abs(a.roi - b.roi) > 0.001) throw new Error(`진짜 ${a.roi}, 가린 것 ${b.roi}`);
    }
  } catch (e) { bad.push(`${x.id}: ${step}에서 막힘 (${e.message})`); }
}
console.log(`사건 차트 ${charts.length}개 가운데 ${charts.length - bad.length}개가 끝까지 돼요`);
if (charts.length < 100) bad.push(`후보 차트가 ${charts.length}개뿐이에요. 시세 폴더를 확인해요`);
for (const line of bad) console.log(`::error::${line}`);
if (bad.length) { console.log('막힌 차트를 고치거나 src/scenarios.json에서 뺀 뒤 다시 올려요. 이대로 올리면 그 차트가 뽑힌 날 오늘의 차트가 안 열려요.'); process.exit(1); }

/* 국장생존기 순위표 서버 (Cloudflare Workers + Durable Objects)
   - POST /v1/daily   오늘의 차트 결과 올리기. 게임이 보낸 수익률은 믿지 않고, 매매 기록(acts)을 차트 데이터로 다시 계산해요.
                      정산 규칙은 게임과 같은 src/settle.js를 그대로 써요.
   - GET  /v1/daily?day=20261218&scen=…&dev=…   상위 10명, 롱·숏·관망 분포, 레버리지 분포, 수익률 분포, 내 순위
   - GET  /health, /v1/selftest   배포 확인용
   저장하는 것: 날짜, 차트, 익명 기기 번호, 자동 닉네임, 달고 있는 칭호(게임의 칭호 목록에 있는 이름표만), 방향·레버리지·수익률. IP는 날마다 바뀌는 해시로 바꿔
   하루 올리기 횟수 제한에만 써요(원래 IP는 저장하지 않아요). 35일이 지나면 지워요. */
import { DurableObject } from 'cloudflare:workers';
import settle from '../../src/settle.js';
import SCEN from '../../src/scenarios.json';
import TITLES from '../../src/titles.json';

const { stSim, stNick, stDaily, stScenList, ST } = settle;
const VERSION = 1, H = 40, P = ST.P, DAY = 864e5, KEEP = 35, IPMAX = 40, BODYMAX = 32768;
const LEVS = [1, 2, 3, 5, 10, 20, 50], ACTS = ['x', 'h', 'g', 'm', 'sl', 'tp'];
const DLEVS = [1, 2, 3, 5], DLEV_FROM = 20261219;   // 12/19부터 오늘의 차트는 5배까지 (게임의 DLEV와 같은 규칙, 그 전 날짜 결과는 예전 규칙)
const ORIGINS = ['https://gukjang.net', 'https://www.gukjang.net'];
const SC = new Map(SCEN.map(x => [x.id, x]));
const DEVRE = /^[0-9a-f]{16,40}$/;
const TTL = new Set(TITLES);   // 칭호는 게임의 업적 목록(src/titles.json)에 있는 이름표만 받아요. 마음대로 쓴 글자는 저장하지 않아요
const ttlOf = v => (typeof v === 'string' && TTL.has(v) ? v : '');

const kNum = k => Math.round(Date.UTC(Math.floor(k / 1e4), Math.floor(k / 100) % 100 - 1, k % 100) / DAY);
const kst = ms => { const d = new Date(ms + 9 * 3600e3); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
const hex = u => [...u].map(b => b.toString(16).padStart(2, '0')).join('');

function cors(req) {
  const o = req.headers.get('origin') || '';
  const h = { 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'origin' };
  if (ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) h['access-control-allow-origin'] = o;
  return h;
}
const json = (req, body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors(req), ...extra } });
const bad = (req, why) => json(req, { ok: false, err: why }, 400);

/* 차트 데이터: 게임 사이트(gukjang.net)에 올라간 파일을 그대로 읽어요. 지난 차트는 바뀌지 않아서 몇 시간씩 기억해 둬요 */
const MEM = { data: null, at: 0, ser: new Map() };
async function siteJSON(env, path) {
  const r = await fetch(String(env.SITE || 'https://gukjang.net').replace(/\/+$/, '') + '/' + path, { cf: { cacheTtl: 600, cacheEverything: true } });
  if (!r.ok) throw new Error(path + ' HTTP ' + r.status);
  return r.json();
}
function decode(r) {   // 게임의 decode()와 같은 계산 (base64 + 가변 길이 정수)
  const b = atob(r.b), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); let p = 0;
  const rd = () => { let x = 0, m = 1, c; do { c = u[p++]; x += (c & 127) * m; m *= 128; } while (c & 128); return x; };
  const uz = x => x % 2 === 0 ? x / 2 : -(x + 1) / 2;
  const n = r.n, d = new Int32Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float32Array(n);
  let day = kNum(+r.d0), C = 0;
  for (let i = 0; i < n; i++) {
    const dd = rd(), dc = uz(rd()), od = uz(rd()), hu = rd(), ld = rd(), vq = rd();
    if (i) day += dd; C = i ? C + dc : dc; const O = C + od, mx = Math.max(O, C), mn = Math.min(O, C);
    d[i] = day; c[i] = C / r.scale; o[i] = O / r.scale; h[i] = (mx + hu) / r.scale; l[i] = (mn - ld) / r.scale; v[i] = vq ? Math.pow(10, vq / 16) : 0;
  }
  return { id: r.id, kind: r.kind, lim: r.lim, co: r.co, n, d, o, h, l, c, v };
}
async function dataJSON(env) {
  if (!MEM.data || Date.now() - MEM.at > 3600e3) { MEM.data = await siteJSON(env, 'data.json'); MEM.at = Date.now(); }
  return MEM.data;
}
async function series(env, id) {
  const now = Date.now(), hit = MEM.ser.get(id);
  if (hit && now - hit.at < 6 * 3600e3) return hit.s;
  const r = (await dataJSON(env)).find(x => x.id === id) || await siteJSON(env, 's/' + encodeURIComponent(id) + '.json');
  const s = decode(r); MEM.ser.set(id, { s, at: now });
  while (MEM.ser.size > 40) MEM.ser.delete(MEM.ser.keys().next().value);
  return s;
}
/* 게임과 같은 규칙(settle.js stScenList)으로 시세가 있는 시나리오만 남긴 목록. 오늘의 차트는 이 목록에서 골라요 */
async function scenList(env) {
  if (MEM.sl && Date.now() - MEM.slAt < 3600e3) return MEM.sl;
  const data = await dataJSON(env), meta = await siteJSON(env, 'stocks.json'), mid = new Set((meta || []).map(m => m.id)), dec = new Map();
  for (const sc of SCEN) { const r = data.find(x => x.id === sc.s); if (r && !dec.has(sc.s)) dec.set(sc.s, decode(r)); }
  MEM.sl = stScenList(SCEN, id => dec.get(id) || null, id => mid.has(id), H); MEM.slAt = Date.now();
  return MEM.sl;
}
async function chart(env, sc) {
  const s = await series(env, sc.s), e = s.d.indexOf(kNum(+sc.e));
  if (e < 1 || e + P > s.n) throw new Error('chart ' + sc.id);
  return { s, e };
}
function cleanActs(a) {
  if (!Array.isArray(a)) return [];
  const out = [];
  for (const x of a.slice(0, 400)) {
    if (!x || !ACTS.includes(x.a)) continue;
    const k = +x.k, t = +x.t;
    if (!Number.isInteger(k) || k < -1 || k >= P || !(t >= 0 && t <= 1)) continue;
    const y = { k, t, a: x.a };
    if (x.a === 'sl' || x.a === 'tp') { const v = x.v == null ? null : +x.v; if (v !== null && !(v >= -1 && v <= 50)) continue; y.v = v; }
    out.push(y);
  }
  return out;
}
const rank = env => env.RANK.get(env.RANK.idFromName('rank-v1'));

async function submit(req, env) {
  const txt = await req.text(); if (txt.length > BODYMAX) return bad(req, 'size');
  let b; try { b = JSON.parse(txt); } catch (e) { return bad(req, 'json'); }
  const now = Date.now(), day = +b.day, sc = SC.get(String(b.scen || '')), dir = +b.dir, lev = +b.lev, dev = String(b.dev || ''), nk = Math.max(0, Math.min(9999, b.nk | 0));
  if (!sc) return bad(req, 'scen');
  if (![kst(now - DAY), kst(now), kst(now + DAY)].includes(day)) return bad(req, 'day');
  if (stDaily(await scenList(env), day).id !== sc.id) return bad(req, 'not daily');   // 그날의 오늘의 차트만 받아요
  if (!DEVRE.test(dev)) return bad(req, 'dev');
  if (![1, 0, -1].includes(dir)) return bad(req, 'dir');
  if (dir && !(day >= DLEV_FROM ? DLEVS : LEVS).includes(lev)) return bad(req, 'lev');
  let r = null;
  if (dir) { const { s, e } = await chart(env, sc); r = stSim(s, e, dir, lev, cleanActs(b.acts)); if (!Number.isFinite(r.roi)) return bad(req, 'sim'); }
  const row = { day, scen: sc.id, dev, nick: stNick(dev, nk), ttl: ttlOf(b.ttl), dir, lev: dir ? lev : 0, roi: r ? r.roi : null, liq: r ? r.liq : false, half: r ? r.half : false, auto: r ? r.auto : null };
  const out = await rank(env).submit(row, req.headers.get('cf-connecting-ip') || '');
  if (r && b.roi != null && Math.abs(+b.roi - r.roi) > 1e-6) out.diff = true;   // 게임 화면과 서버 계산이 다르면 알려 줘요(고칠 곳 찾기용)
  return json(req, out, out.ok ? 200 : 429);
}
async function view(req, env, url) {
  const day = +url.searchParams.get('day'), sc = SC.get(url.searchParams.get('scen') || ''), dev = url.searchParams.get('dev') || '';
  if (!sc || !(day > 20200101 && day < 21000101)) return bad(req, 'query');
  const out = await rank(env).view(day, sc.id, DEVRE.test(dev) ? dev : '');
  return json(req, out, 200, { 'cache-control': 'private, max-age=15' });
}
async function selftest(req, env) {   // 배포 뒤 깃허브 Actions가 불러서 게임과 같은 값이 나오는지 봐요
  const sc = SC.get('covid_ss') || SCEN[0], { s, e } = await chart(env, sc);
  const a = stSim(s, e, 1, 5, []), b = stSim(s, e, -1, 10, [{ k: 3, t: 0.5, a: 'h' }, { k: 8, t: 0.25, a: 'x' }]);
  return json(req, { ok: true, v: VERSION, scen: sc.id, n: s.n, e, a, b, today: kst(Date.now()), daily: stDaily(await scenList(env), kst(Date.now())).id, scen_n: (await scenList(env)).length });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    try {
      if (url.pathname === '/health') return json(req, { ok: true, v: VERSION });
      if (url.pathname === '/v1/selftest') return await selftest(req, env);
      if (url.pathname === '/v1/daily' && req.method === 'POST') return await submit(req, env);
      if (url.pathname === '/v1/daily' && req.method === 'GET') return await view(req, env, url);
      return json(req, { ok: false, err: 'not found' }, 404);
    } catch (e) {
      return json(req, { ok: false, err: 'server', msg: String((e && e.message) || e).slice(0, 200) }, 500);
    }
  }
};

/* 순위 저장소: 하나만 두고(모든 요청이 한 곳으로), 날짜·차트별 순위는 메모리에 정렬해 둬서 읽기 비용이 거의 없어요 */
function add(g, r) {
  g.devs.set(r.dev, { roi: r.roi, nick: r.nick, ttl: r.ttl || '', dir: r.dir, lev: r.lev, liq: !!r.liq });
  g.dir[r.dir] = (g.dir[r.dir] || 0) + 1;
  if (!r.dir) return;
  g.lev[r.lev] = (g.lev[r.lev] || 0) + 1; if (r.liq) g.liq++;
  let lo = 0, hi = g.rois.length; while (lo < hi) { const m = (lo + hi) >> 1; if (g.rois[m] >= r.roi) lo = m + 1; else hi = m; }
  g.rois.splice(lo, 0, r.roi);   // 큰 수익률부터
  if (g.top.length < 10 || r.roi > g.top[g.top.length - 1].roi) { g.top.push({ nick: r.nick, ttl: r.ttl || '', dir: r.dir, lev: r.lev, roi: r.roi, liq: !!r.liq }); g.top.sort((a, b) => b.roi - a.roi); if (g.top.length > 10) g.top.length = 10; }
}
const EDGES = [-0.5, -0.2, 0, 0.2, 0.5, 1];   // 수익률 분포 칸: -50% 아래, -50~-20, -20~0, 0~20, 20~50, 50~100, 100% 이상
function board(g, dev) {
  const n = g.rois.length, hist = new Array(EDGES.length + 1).fill(0);
  for (const x of g.rois) { let j = 0; while (j < EDGES.length && x >= EDGES[j]) j++; hist[j]++; }
  const o = { ok: true, n: g.devs.size, ranked: n, dir: { long: g.dir[1] || 0, short: g.dir[-1] || 0, watch: g.dir[0] || 0 }, lev: g.lev, liq: g.liq, med: n ? g.rois[n >> 1] : null, edges: EDGES, hist, top: g.top };
  const me = dev ? g.devs.get(dev) : null;
  if (me) {
    o.me = { nick: me.nick, ttl: me.ttl, roi: me.roi, dir: me.dir, lev: me.lev, liq: me.liq };
    if (me.dir) { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (g.rois[m] > me.roi) lo = m + 1; else hi = m; } o.me.rank = lo + 1; }
  }
  return o;
}
export class Rank extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS sub (day INTEGER NOT NULL, scen TEXT NOT NULL, dev TEXT NOT NULL, nick TEXT NOT NULL, dir INTEGER NOT NULL, lev INTEGER NOT NULL, roi REAL, liq INTEGER NOT NULL, half INTEGER NOT NULL, auto TEXT, t INTEGER NOT NULL, PRIMARY KEY (day, scen, dev))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS lim (day INTEGER NOT NULL, ip TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, ip))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    if (+(this.meta('schema') || 1) < 2) {   // 2: 칭호(ttl) 칸 (12/18)
      try { this.sql.exec("ALTER TABLE sub ADD COLUMN ttl TEXT NOT NULL DEFAULT ''"); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
      this.meta('schema', 2);
    }
    this.G = new Map();
  }
  meta(k, v) {
    if (v === undefined) { const r = this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray(); return r.length ? r[0].v : null; }
    this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, String(v));
  }
  salt() {
    if (!this._salt) { let v = this.meta('salt'); if (!v) { v = hex(crypto.getRandomValues(new Uint8Array(16))); this.meta('salt', v); } this._salt = v; }
    return this._salt;
  }
  async ipKey(day, ip) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(this.salt() + '|' + day + '|' + ip)))).slice(0, 24); }
  group(day, scen) {
    const key = day + '|' + scen; let g = this.G.get(key);
    if (!g) {
      g = { rois: [], dir: {}, lev: {}, liq: 0, top: [], devs: new Map() };
      for (const r of this.sql.exec('SELECT dev, nick, ttl, dir, lev, roi, liq FROM sub WHERE day = ? AND scen = ? ORDER BY t', day, scen)) add(g, r);
      this.G.set(key, g);
      while (this.G.size > 8) this.G.delete(this.G.keys().next().value);
    }
    return g;
  }
  clean() {   // 하루 한 번: 35일 지난 결과, 이틀 지난 횟수 기록을 지워요
    const today = kst(Date.now()); if (this._clean === today) return; this._clean = today;
    if (this.meta('clean') === String(today)) return; this.meta('clean', today);
    this.sql.exec('DELETE FROM sub WHERE day < ?', kst(Date.now() - KEEP * DAY));
    this.sql.exec('DELETE FROM lim WHERE day < ?', kst(Date.now() - 2 * DAY));
  }
  async submit(row, ip) {
    const g = this.group(row.day, row.scen), dup = g.devs.has(row.dev);
    if (!dup) {
      const ipk = await this.ipKey(row.day, ip), c = this.sql.exec('SELECT n FROM lim WHERE day = ? AND ip = ?', row.day, ipk).toArray();
      if (c.length && c[0].n >= IPMAX) return { ok: false, err: 'limit' };
      this.sql.exec('INSERT OR IGNORE INTO sub (day, scen, dev, nick, ttl, dir, lev, roi, liq, half, auto, t) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', row.day, row.scen, row.dev, row.nick, row.ttl, row.dir, row.lev, row.roi, row.liq ? 1 : 0, row.half ? 1 : 0, row.auto, Date.now());
      this.sql.exec('INSERT INTO lim (day, ip, n) VALUES (?, ?, 1) ON CONFLICT (day, ip) DO UPDATE SET n = n + 1', row.day, ipk);
      add(g, row);
      this.clean();
    }
    const o = board(g, row.dev); o.dup = dup; return o;   // 같은 기기가 같은 날 두 번 올리면 처음 것만 남아요
  }
  async view(day, scen, dev) { return board(this.group(day, scen), dev); }
}

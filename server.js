// NCG Express in-bus advertising system. Built by COREFRAME.
// One process: admin API, player API, media hosting, SQLite storage.
import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const UP = path.join(DATA, 'uploads');
const TZ = process.env.APP_TZ || 'Asia/Colombo';
const MAX_MB = Number(process.env.MAX_UPLOAD_MB || 200);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme';
const SECRET = process.env.SESSION_SECRET ||
  crypto.createHash('sha256').update('ncg-session|' + ADMIN_PASSWORD).digest('hex');
const ONLINE_MS = 90_000;
fs.mkdirSync(UP, { recursive: true });

// ---------- storage ----------
const db = new DatabaseSync(path.join(DATA, 'ncg.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS buses(
  id TEXT PRIMARY KEY, route TEXT, region TEXT, token TEXT NOT NULL, created INTEGER);
CREATE TABLE IF NOT EXISTS ads(
  id INTEGER PRIMARY KEY AUTOINCREMENT, advertiser TEXT NOT NULL, title TEXT NOT NULL,
  kind TEXT NOT NULL, file TEXT NOT NULL, bytes INTEGER, duration REAL,
  starts TEXT, ends TEXT, targets TEXT NOT NULL DEFAULT '{"all":true}', hours TEXT,
  status TEXT NOT NULL DEFAULT 'live', created INTEGER);
CREATE TABLE IF NOT EXISTS beats(
  bus TEXT PRIMARY KEY, seen INTEGER, version TEXT, now_ad INTEGER,
  cached INTEGER, total INTEGER, free_mb INTEGER, ip TEXT);
CREATE TABLE IF NOT EXISTS plays(
  id INTEGER PRIMARY KEY AUTOINCREMENT, bus TEXT NOT NULL, ad INTEGER NOT NULL,
  cid TEXT NOT NULL, at INTEGER NOT NULL, ms INTEGER, got INTEGER NOT NULL, UNIQUE(bus, cid));
CREATE INDEX IF NOT EXISTS plays_at ON plays(at);
CREATE INDEX IF NOT EXISTS plays_ad ON plays(ad);
CREATE TABLE IF NOT EXISTS advertisers(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, contact TEXT, email TEXT UNIQUE, phone TEXT,
  pw TEXT, status TEXT NOT NULL DEFAULT 'active', created INTEGER, last_login INTEGER);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pairs(code TEXT PRIMARY KEY, created INTEGER NOT NULL, ip TEXT, label TEXT, bus TEXT, claimed INTEGER);
CREATE TABLE IF NOT EXISTS activity(
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT, what TEXT NOT NULL);
`);
const colsOf = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
for (const [c, d] of [['advertiser_id', 'INTEGER'], ['note', 'TEXT'], ['req_note', 'TEXT'], ['source', "TEXT DEFAULT 'admin'"],
  ['then_status', 'TEXT'], ['reviewed', 'INTEGER']]) {
  if (!colsOf('ads').includes(c)) db.exec(`ALTER TABLE ads ADD COLUMN ${c} ${d}`);
}

const q = (sql) => db.prepare(sql);

const DEMO_BUSES = [
  ['NG 8247', 'Soysapura to Jaffna', 'Jaffna'], ['NG 8243', 'Jaffna to Soysapura', 'Jaffna'],
  ['NG 8240', 'Soysapura to Point Pedro', 'Point Pedro'], ['NI 8220', 'Point Pedro to Soysapura', 'Point Pedro'],
  ['NG 8262', 'Soysapura to Point Pedro', 'Point Pedro'], ['NI 8223', 'Point Pedro to Soysapura', 'Point Pedro'],
  ['NI 8222', 'Soysapura to Karainagar', 'Karainagar'], ['NG 8268', 'Karainagar to Soysapura', 'Karainagar'],
  ['NG 8227', 'Panadura to Kankesanthurai', 'KKS'], ['NG 8228', 'Kankesanthurai to Panadura', 'KKS'],
  ['NG 8222', 'Colombo to Passara', 'Passara'], ['NG 8223', 'Passara to Colombo', 'Passara'],
  ['NG 8266', 'Makumbura to Badulla', 'Badulla'], ['NG 8242', 'Badulla to Makumbura', 'Badulla'],
  ['NG 8264', 'Colombo to Panama', 'Panama'], ['NG 8246', 'Passara to Makumbura', 'Passara'],
];
if (process.env.SEED_DEMO !== '0' && q('SELECT COUNT(*) n FROM buses').get().n === 0) {
  const ins = q('INSERT INTO buses(id,route,region,token,created) VALUES(?,?,?,?,?)');
  for (const [id, route, region] of DEMO_BUSES) ins.run(id, route, region, crypto.createHmac('sha256', SECRET).update('bus|' + id).digest('hex').slice(0, 24), Date.now());
}

// ---------- addresses ----------
const lanUrls = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => `http://${i.address}:${PORT}`);
// The address a bus or phone can reach. PUBLIC_URL wins; otherwise a localhost address is swapped for the LAN one.
function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const host = req.get('host') || '';
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) && lanUrls()[0]) return lanUrls()[0];
  return `${req.protocol}://${host}`;
}

// ---------- helpers ----------
function newToken() { return crypto.randomBytes(12).toString('hex'); }
// Date parts in APP_TZ built from formatToParts, so they work on Node builds with only English locale data (the Windows app).
const TZ_FMT = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const tzParts = (ms) => Object.fromEntries(TZ_FMT.formatToParts(new Date(ms)).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
const dayOf = (ms) => { const p = tzParts(ms); return `${p.year}-${p.month}-${p.day}`; };
const todayStr = () => dayOf(Date.now());
const tzOff = () => { // current offset of APP_TZ from UTC in ms
  const now = Math.floor(Date.now() / 1000) * 1000, p = tzParts(now);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - now;
};
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const sha = (s) => crypto.createHash('sha256').update(s).digest();
const json = (s, fb) => { try { return s ? JSON.parse(s) : fb; } catch { return fb; } };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const clean = (v, n) => String(v ?? '').trim().slice(0, n);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const log = (who, what) => q('INSERT INTO activity(at,who,what) VALUES(?,?,?)').run(Date.now(), who, what);

function hashPw(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function checkPw(pw, stored) {
  if (!stored) return false;
  const [, salt, hash] = stored.split('$');
  return safeEq(crypto.scryptSync(String(pw), salt, 32).toString('hex'), hash);
}
function tempPassword() {
  const A = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(10), (b) => A[b % A.length]).join('');
}

function sign(o) {
  const p = Buffer.from(JSON.stringify(o)).toString('base64url');
  return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
}
function verify(t) {
  if (!t || !t.includes('.')) return null;
  const [p, s] = t.split('.');
  const e = crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
  if (!safeEq(s, e)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url')); return o.exp > Date.now() ? o : null; } catch { return null; }
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const adminOnly = (req, res, next) => {
  const s = verify(cookies(req).ncg_s);
  return s && s.role === 'admin' ? next() : res.status(401).json({ error: 'Sign in required' });
};
const advertiserOnly = (req, res, next) => {
  const s = verify(cookies(req).ncg_a);
  const a = s && s.role === 'advertiser' ? q('SELECT * FROM advertisers WHERE id=?').get(s.id) : null;
  if (!a || a.status !== 'active') return res.status(401).json({ error: 'Sign in required' });
  req.adv = a;
  next();
};
const setCookie = (res, name, val, maxAge, req) =>
  res.append('Set-Cookie', `${name}=${val}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${req.secure ? '; Secure' : ''}`);

const tries = new Map();
function throttled(key) {
  const now = Date.now(), t = (tries.get(key) || []).filter((x) => now - x < 600_000);
  tries.set(key, t);
  return t.length >= 10;
}
const strike = (key) => tries.get(key).push(Date.now());

function busFrom(req) {
  const id = String(req.query.bus || req.body?.bus || '');
  const token = String(req.get('x-bus-token') || req.query.token || req.body?.token || '');
  const bus = q('SELECT * FROM buses WHERE id=?').get(id);
  return bus && token && safeEq(bus.token, token) ? bus : null;
}
const groupOf = (b) => b.region || 'Ungrouped';

const adOut = (a) => ({ ...a, targets: json(a.targets, { all: true }), hours: json(a.hours, null) });
// Ads that buses may play: live, and the advertiser account is not suspended.
const liveAds = () => q(`SELECT a.* FROM ads a LEFT JOIN advertisers v ON v.id=a.advertiser_id
  WHERE a.status='live' AND (v.id IS NULL OR v.status='active') ORDER BY a.id`).all().map(adOut);
const targetsBus = (t, bus) => !t || t.all || (t.buses || []).includes(bus.id) || (t.regions || []).includes(groupOf(bus));

// ---------- screen settings (what the passenger display shows around the ads) ----------
const SCREEN_DEFAULT = { layout: 'pid', welcome: 'Welcome aboard NCG Express', messages: ['Please keep your belongings with you', 'Thank you for travelling with NCG Express'] };
const getSetting = (k, fb) => { const r = q('SELECT v FROM settings WHERE k=?').get(k); return r ? json(r.v, fb) : fb; };
const putSetting = (k, v) => q('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v));
const screenCfg = () => ({ ...SCREEN_DEFAULT, ...getSetting('screen', {}) });
const activeNotice = () => { const n = getSetting('notice', null); return n && n.until > Date.now() ? n : null; };
const PLAYER_VERSION = crypto.createHash('sha1').update(fs.readFileSync(path.join(__dirname, 'public', 'player.html'))).digest('hex').slice(0, 8);

function manifestFor(bus, ads = liveAds(), screen = screenCfg(), notice = activeNotice()) {
  const today = todayStr();
  const items = ads
    .filter((a) => (!a.starts || a.starts <= today) && (!a.ends || a.ends >= today) && targetsBus(a.targets, bus))
    .map((a) => ({
      id: a.id, title: a.title, advertiser: a.advertiser, kind: a.kind,
      url: '/media/' + a.file, bytes: a.bytes, duration: a.duration || (a.kind === 'image' ? 10 : null),
      starts: a.starts, ends: a.ends, hours: a.hours,
    }));
  const n = notice && targetsBus(notice.targets, bus) ? { text: notice.text, until: notice.until, id: notice.id } : null;
  const scr = { ...screen, route: bus.route || '', group: groupOf(bus) };
  const version = crypto.createHash('sha1').update(JSON.stringify([items, scr, n])).digest('hex').slice(0, 10);
  return { version, bus: bus.id, tz: TZ, generated: Date.now(), items, screen: scr, notice: n, player: PLAYER_VERSION };
}

// ---------- ffmpeg (optional) ----------
const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
function probeSeconds(file) {
  if (!HAS_FFMPEG) return null;
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  const n = parseFloat(r.stdout);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}
function transcode(id, src) {
  const out = src.replace(/\.mp4$/, '') + '-720.mp4';
  const done = () => q("UPDATE ads SET status=COALESCE(then_status,'live'), then_status=NULL WHERE id=?").run(id);
  const p = spawn('ffmpeg', ['-y', '-i', src, '-vf', "scale=-2:'min(720,ih)'", '-c:v', 'libx264', '-preset', 'veryfast',
    '-crf', '27', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out], { stdio: 'ignore' });
  p.on('error', done);
  p.on('close', (code) => {
    if (code === 0 && fs.existsSync(out) && fs.statSync(out).size < fs.statSync(src).size) {
      q('UPDATE ads SET file=?, bytes=?, duration=? WHERE id=?').run(path.basename(out), fs.statSync(out).size, probeSeconds(out), id);
      fs.rmSync(src, { force: true });
    } else fs.rmSync(out, { force: true });
    done();
  });
}

// ---------- uploads ----------
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'video/mp4': '.mp4' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UP,
    filename: (req, f, cb) => cb(null, crypto.randomBytes(12).toString('hex') + EXT[f.mimetype]),
  }),
  limits: { fileSize: MAX_MB * 1048576, files: 1 },
  fileFilter: (req, f, cb) => cb(null, !!EXT[f.mimetype]),
});
const wrap = (fn) => (req, res, next) => {
  const onErr = (e) => {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  };
  try { const r = fn(req, res, next); if (r && r.catch) r.catch(onErr); } catch (e) { onErr(e); }
};

// ---------- statistics ----------
// One place that answers "how many plays, where, when" for the admin and the advertiser portal.
function stats({ from, to, adv, region, ad }) {
  const t = DATE_RE.test(to) ? to : todayStr();
  let f = DATE_RE.test(from) ? from : addDays(t, -6);
  if (f > t) f = t;
  if (Date.parse(t) - Date.parse(f) > 400 * 86_400_000) f = addDays(t, -400);
  const o = tzOff(), lo = Date.parse(f + 'T00:00:00Z') - o, hi = Date.parse(t + 'T00:00:00Z') + 86_400_000 - o;
  const where = ['p.at>=? AND p.at<?'], args = [lo, hi];
  if (ad) { where.push('p.ad=?'); args.push(Number(ad)); }
  if (adv) { where.push('a.advertiser_id=?'); args.push(Number(adv)); }
  if (region) { where.push("COALESCE(NULLIF(b.region,''),'Ungrouped')=?"); args.push(region); }
  const from_ = 'FROM plays p JOIN ads a ON a.id=p.ad LEFT JOIN buses b ON b.id=p.bus WHERE ' + where.join(' AND ');
  const rows = q(`SELECT date((p.at+?)/1000,'unixepoch') day, p.ad ad, p.bus bus,
    COALESCE(NULLIF(b.region,''), CASE WHEN b.id IS NULL THEN 'Removed bus' ELSE 'Ungrouped' END) region, COUNT(*) n ${from_} GROUP BY 1,2,3`).all(o, ...args);
  const hourRows = q(`SELECT CAST(strftime('%H',(p.at+?)/1000,'unixepoch') AS INTEGER) h, COUNT(*) n ${from_} GROUP BY 1`).all(o, ...args);
  const adInfo = Object.fromEntries(q('SELECT id, advertiser, advertiser_id, title FROM ads').all().map((a) => [a.id, a]));

  const days = []; for (let d = f; d <= t; d = addDays(d, 1)) days.push({ day: d, n: 0 });
  const dayIdx = Object.fromEntries(days.map((d, i) => [d.day, i]));
  const byAd = new Map(), byRegion = new Map(), byBus = new Map(), busSet = new Set();
  let total = 0;
  for (const r of rows) {
    total += r.n; busSet.add(r.bus);
    if (r.day in dayIdx) days[dayIdx[r.day]].n += r.n;
    const info = adInfo[r.ad] || { advertiser: 'Removed ad', title: '#' + r.ad };
    const A = byAd.get(r.ad) || { id: r.ad, advertiser: info.advertiser, title: info.title, plays: 0, buses: new Set(), days: {} };
    A.plays += r.n; A.buses.add(r.bus); A.days[r.day] = (A.days[r.day] || 0) + r.n; byAd.set(r.ad, A);
    const R = byRegion.get(r.region) || { region: r.region, plays: 0, buses: new Set() };
    R.plays += r.n; R.buses.add(r.bus); byRegion.set(r.region, R);
    byBus.set(r.bus, (byBus.get(r.bus) || 0) + r.n);
  }
  const hours = Array(24).fill(0); for (const h of hourRows) hours[h.h] = h.n;
  return {
    from: f, to: t, total, busesReached: busSet.size, days, hours,
    ads: [...byAd.values()].map((a) => ({ ...a, buses: a.buses.size })).sort((a, b) => b.plays - a.plays),
    regions: [...byRegion.values()].map((r) => ({ ...r, buses: r.buses.size })).sort((a, b) => b.plays - a.plays),
    buses: [...byBus].map(([bus, plays]) => ({ bus, plays })).sort((a, b) => b.plays - a.plays),
  };
}
function recentPlays(f, limit = 40) {
  const where = [], args = [];
  if (f.adv) { where.push('a.advertiser_id=?'); args.push(Number(f.adv)); }
  if (f.ad) { where.push('p.ad=?'); args.push(Number(f.ad)); }
  if (f.region) { where.push("COALESCE(NULLIF(b.region,''),'Ungrouped')=?"); args.push(f.region); }
  const s = stats(f);
  const o = tzOff(); where.push('p.at>=? AND p.at<?'); args.push(Date.parse(s.from + 'T00:00:00Z') - o, Date.parse(s.to + 'T00:00:00Z') + 86_400_000 - o);
  return q(`SELECT p.bus, p.ad, a.title, a.advertiser, p.at, p.ms FROM plays p JOIN ads a ON a.id=p.ad LEFT JOIN buses b ON b.id=p.bus
    WHERE ${where.join(' AND ')} ORDER BY p.at DESC LIMIT ${Number(limit)}`).all(...args);
}
function csvFor(s, filename, res) {
  const cell = (v) => { let x = String(v ?? ''); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return '"' + x.replace(/"/g, '""') + '"'; };
  const lines = [['date', 'advertiser', 'ad', 'bus', 'route group', 'plays'].join(',')];
  for (const r of s.rows) lines.push([r.day, r.advertiser, r.title, r.bus, r.region, r.n].map(cell).join(','));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` });
  res.send(lines.join('\n') + '\n');
}
function csvRows(f) { // flat rows for CSV
  const t = DATE_RE.test(f.to) ? f.to : todayStr(), from = DATE_RE.test(f.from) ? f.from : addDays(t, -6);
  const o = tzOff(), where = ['p.at>=? AND p.at<?'], args = [Date.parse(from + 'T00:00:00Z') - o, Date.parse(t + 'T00:00:00Z') + 86_400_000 - o];
  if (f.adv) { where.push('a.advertiser_id=?'); args.push(Number(f.adv)); }
  if (f.ad) { where.push('p.ad=?'); args.push(Number(f.ad)); }
  if (f.region) { where.push("COALESCE(NULLIF(b.region,''),'Ungrouped')=?"); args.push(f.region); }
  const rows = q(`SELECT date((p.at+?)/1000,'unixepoch') day, a.advertiser, a.title, p.bus,
    COALESCE(NULLIF(b.region,''),'Ungrouped') region, COUNT(*) n FROM plays p JOIN ads a ON a.id=p.ad LEFT JOIN buses b ON b.id=p.bus
    WHERE ${where.join(' AND ')} GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4`).all(o, ...args);
  return { rows, from, to: t };
}

// ---------- ad fields ----------
function adFields(b, { partial = false, portal = false } = {}) {
  const f = {};
  if (!partial || b.title != null) { f.title = clean(b.title, 80); if (!f.title) fail(400, 'Give the ad a title'); }
  for (const k of ['starts', 'ends']) {
    if (!partial || b[k] != null) { const v = clean(b[k], 10); if (v && !DATE_RE.test(v)) fail(400, 'Dates must look like 2026-12-31'); f[k] = v || null; }
  }
  const s = f.starts !== undefined ? f.starts : b.cur?.starts, e = f.ends !== undefined ? f.ends : b.cur?.ends;
  if (s && e && s > e) fail(400, 'The end date is before the start date');
  if (!partial || b.targets != null) {
    const t = typeof b.targets === 'string' ? json(b.targets, null) : b.targets;
    if (!t) fail(400, 'Choose where this ad runs');
    const regions = (t.regions || []).map(String).slice(0, 50), buses = portal ? [] : (t.buses || []).map(String).slice(0, 200);
    if (t.all) f.targets = JSON.stringify({ all: true });
    else {
      if (!regions.length && !buses.length) fail(400, 'Choose at least one route group or bus');
      f.targets = JSON.stringify({ regions, buses });
    }
  }
  if (!partial || b.hours !== undefined) {
    const h = typeof b.hours === 'string' ? json(b.hours, null) : b.hours;
    if (h && h.from && h.to) { if (!TIME_RE.test(h.from) || !TIME_RE.test(h.to)) fail(400, 'Hours must look like 18:00'); f.hours = JSON.stringify({ from: h.from, to: h.to }); }
    else f.hours = null;
  }
  if (b.duration != null && b.duration !== '') { const d = Number(b.duration); if (!(d >= 3 && d <= 120)) fail(400, 'Duration must be 3 to 120 seconds'); f.duration = d; }
  return f;
}
function insertAd(req, { advertiser, status, source, reqNote }) {
  if (!req.file) fail(400, 'Attach a JPG, PNG, WebP or MP4 file');
  const f = adFields(req.body, { portal: source === 'advertiser' });
  const kind = req.file.mimetype.startsWith('video') ? 'video' : 'image';
  const duration = kind === 'image' ? (f.duration || 10) : probeSeconds(req.file.path);
  const needsEncode = kind === 'video' && HAS_FFMPEG && process.env.TRANSCODE !== '0';
  const r = q(`INSERT INTO ads(advertiser,advertiser_id,title,kind,file,bytes,duration,starts,ends,targets,hours,status,then_status,source,req_note,created)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(advertiser.name, advertiser.id, f.title, kind, req.file.filename, req.file.size, duration,
    f.starts, f.ends, f.targets, f.hours, needsEncode ? 'processing' : status, needsEncode ? status : null, source, reqNote || null, Date.now());
  const id = Number(r.lastInsertRowid);
  if (needsEncode) transcode(id, req.file.path);
  return { id, status: needsEncode ? 'processing' : status, title: f.title };
}
const advOut = (a) => ({ id: a.id, name: a.name, contact: a.contact, email: a.email, phone: a.phone, status: a.status,
  hasPassword: !!a.pw, created: a.created, lastLogin: a.last_login });

// ---------- app ----------
const app = express();
app.set('trust proxy', 1);
// COREFRAME internal pitch-site watcher. Only loaded when INTERNAL_KEY is set (our hosted copy), never in the installer or the shipped source bundle.
if (process.env.INTERNAL_KEY) { const f = './pitch-tracker.js'; import(f).then((m) => m.mountPitchTracker(app, db, TZ)).catch(() => {}); }
app.use(express.json({ limit: '300kb' }));
app.use('/media', express.static(UP, { maxAge: '365d', immutable: true, index: false, dotfiles: 'deny' }));
// Fonts and the logo never change name, so buses can cache them for a year (the player then starts with no signal).
app.use('/assets/fonts', express.static(path.join(__dirname, 'public/assets/fonts'), { maxAge: '365d', immutable: true }));
app.use('/assets', express.static(path.join(__dirname, 'public/assets'), { maxAge: 0, setHeaders: (res, f) => { if (/logo\.png$/.test(f)) res.set('Cache-Control', 'public, max-age=31536000'); } }));
app.use('/app', express.static(path.join(__dirname, 'public/app'), { maxAge: 0 }));
app.get(['/NCG-Player.apk', '/player.apk'], (req, res) => res.download(path.join(__dirname, 'public/downloads/NCG-Player.apk'), 'NCG-Player.apk', { headers: { 'Content-Type': 'application/vnd.android.package-archive', 'Cache-Control': 'no-cache' } }));
const page = (f) => (req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(path.join(__dirname, 'public', f)); };
app.get('/', (req, res) => res.redirect('/admin'));
app.get('/admin', page('admin.html'));
app.get('/portal', page('portal.html'));
app.get('/player', (req, res) => {
  // A versioned player link can be cached for a year, so a bus box can start the player with no signal.
  res.set('Cache-Control', req.query.v === PLAYER_VERSION ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'player.html'));
});
app.get('/setup', (req, res) => res.redirect('/app/'));
app.get('/report', page('report.html'));
// JSONP (?cb=) lets the Android app's built-in start page talk to any server address without CORS setup.
const jsonp = (req, res, data) => {
  const cb = String(req.query.cb || '');
  res.set('Cache-Control', 'no-store');
  if (/^[A-Za-z_$][\w$]{0,40}$/.test(cb)) return res.type('application/javascript').send(`${cb}(${JSON.stringify(data)});`);
  res.set('Access-Control-Allow-Origin', '*').json(data);
};
app.get('/api/health', (req, res) => jsonp(req, res, { ok: true, name: 'NCG Express ad system', ffmpeg: HAS_FFMPEG, time: Date.now(), player: PLAYER_VERSION }));

// ----- pairing: a new screen shows a short code, the admin types it in Fleet and picks the bus
const PAIR_RE = /^[A-HJ-NP-Z2-9]{6}$/, PAIR_TTL = 30 * 60_000;
app.get('/api/pair/start', (req, res) => {
  const code = String(req.query.code || '').toUpperCase(), key = 'p:' + req.ip;
  q('DELETE FROM pairs WHERE created < ?').run(Date.now() - PAIR_TTL);
  if (!PAIR_RE.test(code)) return jsonp(req, res, { ok: false, error: 'bad code' });
  if (throttled(key)) return jsonp(req, res, { ok: false, error: 'Too many attempts. Wait a few minutes.' });
  if (!tries.has(key)) tries.set(key, []); strike(key);
  q('INSERT OR IGNORE INTO pairs(code,created,ip,label) VALUES(?,?,?,?)').run(code, Date.now(), req.ip, clean(req.query.label, 60) || null);
  jsonp(req, res, { ok: true });
});
app.get('/api/pair/status', (req, res) => {
  const code = String(req.query.code || '').toUpperCase();
  const p = PAIR_RE.test(code) ? q('SELECT * FROM pairs WHERE code=? AND created > ?').get(code, Date.now() - PAIR_TTL) : null;
  if (!p) return jsonp(req, res, { state: 'unknown' });
  const b = p.bus ? q('SELECT * FROM buses WHERE id=?').get(p.bus) : null;
  if (!b) return jsonp(req, res, { state: 'waiting' });
  jsonp(req, res, { state: 'paired', bus: b.id, token: b.token, route: b.route || '', player: PLAYER_VERSION });
});

// ----- admin auth
app.post('/api/login', (req, res) => {
  const key = 'a:' + req.ip;
  if (throttled(key)) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const ok = crypto.timingSafeEqual(sha(String(req.body?.password || '')), sha(ADMIN_PASSWORD));
  if (!ok) { strike(key); return res.status(401).json({ error: 'Wrong password' }); }
  setCookie(res, 'ncg_s', sign({ role: 'admin', exp: Date.now() + 12 * 3600_000 }), 43200, req);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { setCookie(res, 'ncg_s', '', 0, req); res.json({ ok: true }); });
app.get('/api/me', adminOnly, (req, res) => res.json({ ok: true, ffmpeg: HAS_FFMPEG, tz: TZ, defaultPassword: ADMIN_PASSWORD === 'changeme', maxMb: MAX_MB, base: baseUrl(req) }));
app.get('/api/badges', adminOnly, (req, res) => {
  const now = Date.now();
  res.json({
    pending: q("SELECT COUNT(*) n FROM ads WHERE status='pending'").get().n,
    offline: q('SELECT COUNT(*) n FROM buses b JOIN beats h ON h.bus=b.id WHERE ? - h.seen > ?').get(now, 6 * 3600_000).n,
    pairs: q('SELECT COUNT(*) n FROM pairs WHERE created > ? AND bus IS NULL').get(now - PAIR_TTL).n,
    notice: !!activeNotice(),
  });
});

// ----- overview
app.get('/api/overview', adminOnly, (req, res) => {
  const now = Date.now(), today = todayStr();
  const s14 = stats({ from: addDays(today, -13), to: today });
  const n = s14.days.map((d) => d.n);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const last7 = sum(n.slice(7)), prev7 = sum(n.slice(0, 7));
  const last7days = new Set(s14.days.slice(7).map((d) => d.day));
  const topAds = s14.ads.map((a) => ({ id: a.id, title: a.title, advertiser: a.advertiser,
    plays: Object.entries(a.days).filter(([d]) => last7days.has(d)).reduce((x, [, v]) => x + v, 0) }))
    .filter((a) => a.plays > 0).sort((a, b) => b.plays - a.plays).slice(0, 5);
  const regions = stats({ from: addDays(today, -6), to: today }).regions.slice(0, 6);

  const fleetRows = q('SELECT b.id, b.region, h.seen, h.version, h.cached, h.total FROM buses b LEFT JOIN beats h ON h.bus=b.id').all();
  const ads = liveAds(), scr = screenCfg(), nt = activeNotice();
  let online = 0, never = 0, silent = [], outOfSync = 0;
  for (const b of fleetRows) {
    if (!b.seen) { never++; continue; }
    if (now - b.seen < ONLINE_MS) {
      online++;
      const m = manifestFor(b, ads, scr, nt);
      if (b.version !== m.version || (b.cached || 0) < (b.total || 0)) outOfSync++;
    } else if (now - b.seen > 24 * 3600_000) silent.push(b.id);
  }
  const statusCount = Object.fromEntries(q("SELECT status, COUNT(*) n FROM ads WHERE status<>'archived' GROUP BY status").all().map((r) => [r.status, r.n]));
  const soon = q("SELECT id,title,advertiser,ends FROM ads WHERE status='live' AND ends IS NOT NULL AND ends>=? AND ends<=? ORDER BY ends")
    .all(today, addDays(today, 3));
  const alerts = [];
  if (ADMIN_PASSWORD === 'changeme') alerts.push({ level: 'bad', text: 'The admin password is still the default. Set ADMIN_PASSWORD before you share this link.' });
  if (statusCount.pending) alerts.push({ level: 'warn', text: `${statusCount.pending} ad${statusCount.pending > 1 ? 's' : ''} waiting for your review.`, go: '#/ads?status=pending' });
  if (silent.length) alerts.push({ level: 'bad', text: `${silent.length} bus${silent.length > 1 ? 'es have' : ' has'} not connected for over a day: ${silent.slice(0, 4).join(', ')}${silent.length > 4 ? '…' : ''}.`, go: '#/fleet?show=offline' });
  if (outOfSync) alerts.push({ level: 'warn', text: `${outOfSync} online bus${outOfSync > 1 ? 'es are' : ' is'} still downloading the latest ads.`, go: '#/fleet' });
  for (const a of soon) alerts.push({ level: 'info', text: `"${a.title}" by ${a.advertiser} ends on ${a.ends}.`, go: '#/ads' });
  if (!fleetRows.length) alerts.push({ level: 'info', text: 'No buses yet. Add your first bus to get started.', go: '#/fleet' });
  else if (never === fleetRows.length) alerts.push({ level: 'info', text: 'No bus has connected yet. Open a bus player link on the bus box to bring it online.', go: '#/fleet' });
  res.json({
    now, buses: { total: fleetRows.length, online, never, silent: silent.length, outOfSync },
    ads: { live: statusCount.live || 0, pending: statusCount.pending || 0, paused: statusCount.paused || 0, total: Object.values(statusCount).reduce((x, y) => x + y, 0) },
    advertisers: q("SELECT COUNT(*) n FROM advertisers WHERE status='active'").get().n,
    plays: { today: n[n.length - 1], yesterday: n[n.length - 2], last7, prev7 },
    days: s14.days, hours: stats({ from: today, to: today }).hours, topAds, regions, alerts,
    activity: q('SELECT at, who, what FROM activity ORDER BY id DESC LIMIT 7').all(),
  });
});

// ----- fleet
app.get('/api/fleet', adminOnly, (req, res) => {
  const rows = q('SELECT b.*, h.seen, h.version, h.now_ad, h.cached, h.total, h.free_mb FROM buses b LEFT JOIN beats h ON h.bus=b.id ORDER BY b.id').all();
  const ads = liveAds(), scr = screenCfg(), nt = activeNotice(), titles = Object.fromEntries(q('SELECT id,title FROM ads').all().map((a) => [a.id, a.title]));
  const day = Object.fromEntries(q('SELECT bus, COUNT(*) n FROM plays WHERE at>? GROUP BY bus').all(Date.now() - 86_400_000).map((r) => [r.bus, r.n]));
  const now = Date.now();
  const buses = rows.map((b) => {
    const m = manifestFor(b, ads, scr, nt), online = !!b.seen && now - b.seen < ONLINE_MS;
    return {
      id: b.id, route: b.route, region: b.region, group: groupOf(b), token: b.token, seen: b.seen || null, online,
      version: b.version || null, expected: m.version, items: m.items.length,
      synced: !!b.version && b.version === m.version && (b.cached || 0) >= (b.total || 0),
      cached: b.cached || 0, total: b.total || 0, now: b.now_ad ? titles[b.now_ad] || null : null, freeMb: b.free_mb, plays24h: day[b.id] || 0,
    };
  });
  res.json({ buses, online: buses.filter((b) => b.online).length, now });
});
app.post('/api/buses', adminOnly, wrap((req, res) => {
  const id = clean(req.body?.id, 24), route = clean(req.body?.route, 80), region = clean(req.body?.region, 40);
  if (!/^[A-Za-z0-9 _-]{2,24}$/.test(id)) fail(400, 'Bus number: 2 to 24 letters, numbers, spaces or dashes');
  if (q('SELECT 1 FROM buses WHERE id=?').get(id)) fail(409, 'That bus already exists');
  q('INSERT INTO buses(id,route,region,token,created) VALUES(?,?,?,?,?)').run(id, route, region, newToken(), Date.now());
  log('admin', `Added bus ${id}`);
  res.json({ ok: true });
}));
app.post('/api/buses/bulk', adminOnly, wrap((req, res) => {
  const lines = String(req.body?.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 300);
  const added = [], skipped = [];
  for (const line of lines) {
    const [id, route = '', region = ''] = line.split(/\t|,/).map((x) => x.trim());
    if (!/^[A-Za-z0-9 _-]{2,24}$/.test(id || '')) { skipped.push(`${line} (bad bus number)`); continue; }
    if (q('SELECT 1 FROM buses WHERE id=?').get(id)) { skipped.push(`${id} (already exists)`); continue; }
    q('INSERT INTO buses(id,route,region,token,created) VALUES(?,?,?,?,?)').run(id, route.slice(0, 80), region.slice(0, 40), newToken(), Date.now());
    added.push(id);
  }
  if (added.length) log('admin', `Added ${added.length} bus${added.length === 1 ? '' : 'es'}`);
  res.json({ ok: true, added, skipped });
}));
app.get('/api/buses/:id/qr', adminOnly, wrap(async (req, res) => {
  const b = q('SELECT * FROM buses WHERE id=?').get(req.params.id);
  if (!b) fail(404, 'Not found');
  const url = `${baseUrl(req)}/player?bus=${encodeURIComponent(b.id)}&token=${b.token}`;
  res.type('image/svg+xml').set('Cache-Control', 'no-store').send(await QRCode.toString(url, { type: 'svg', margin: 1, width: 240 }));
}));
app.patch('/api/buses/:id', adminOnly, wrap((req, res) => {
  const b = q('SELECT * FROM buses WHERE id=?').get(req.params.id);
  if (!b) fail(404, 'Not found');
  const route = req.body?.route != null ? clean(req.body.route, 80) : b.route;
  const region = req.body?.region != null ? clean(req.body.region, 40) : b.region;
  const token = req.body?.rotate ? newToken() : b.token;
  q('UPDATE buses SET route=?, region=?, token=? WHERE id=?').run(route, region, token, b.id);
  if (req.body?.rotate) log('admin', `New player link for bus ${b.id}`);
  res.json({ ok: true });
}));
app.delete('/api/buses/:id', adminOnly, (req, res) => {
  q('DELETE FROM buses WHERE id=?').run(req.params.id);
  q('DELETE FROM beats WHERE bus=?').run(req.params.id);
  log('admin', `Removed bus ${req.params.id}`);
  res.json({ ok: true });
});

app.get('/api/pairs', adminOnly, (req, res) => res.json({ pairs: q('SELECT code, created, label, bus FROM pairs WHERE created > ? AND bus IS NULL ORDER BY created DESC').all(Date.now() - PAIR_TTL) }));
app.post('/api/pairs/claim', adminOnly, wrap((req, res) => {
  const code = clean(req.body?.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, ''), bus = clean(req.body?.bus, 24);
  const p = PAIR_RE.test(code) ? q('SELECT * FROM pairs WHERE code=? AND created > ?').get(code, Date.now() - PAIR_TTL) : null;
  if (!p) fail(404, 'No screen is showing that code. Check the code on the screen, it changes every 30 minutes.');
  if (!q('SELECT 1 FROM buses WHERE id=?').get(bus)) fail(400, 'Choose which bus this screen is in');
  q('UPDATE pairs SET bus=?, claimed=? WHERE code=?').run(bus, Date.now(), code);
  log('admin', `Paired a screen with bus ${bus}`);
  res.json({ ok: true });
}));

// ----- passenger screen settings and urgent notices
app.get('/api/screen', adminOnly, (req, res) => res.json({ screen: screenCfg(), notice: activeNotice() }));
app.put('/api/screen', adminOnly, wrap((req, res) => {
  const b = req.body || {};
  const scr = { layout: b.layout === 'full' ? 'full' : 'pid', welcome: clean(b.welcome, 80),
    messages: (Array.isArray(b.messages) ? b.messages : []).map((m) => clean(m, 140)).filter(Boolean).slice(0, 12) };
  putSetting('screen', scr);
  log('admin', 'Updated the passenger screen');
  res.json({ ok: true, screen: scr });
}));
app.post('/api/notice', adminOnly, wrap((req, res) => {
  const text = clean(req.body?.text, 160), minutes = Math.round(Number(req.body?.minutes));
  if (!text) fail(400, 'Type the notice passengers should see');
  if (!(minutes >= 1 && minutes <= 240)) fail(400, 'Show it for 1 to 240 minutes');
  const t = req.body?.targets && !req.body.targets.all ? { regions: (req.body.targets.regions || []).map(String).slice(0, 50), buses: (req.body.targets.buses || []).map(String).slice(0, 200) } : { all: true };
  if (!t.all && !t.regions.length && !t.buses.length) fail(400, 'Choose at least one route group or bus');
  const n = { id: Date.now(), text, until: Date.now() + minutes * 60_000, targets: t };
  putSetting('notice', n);
  log('admin', `Sent a notice to ${t.all ? 'all buses' : [...t.regions, ...t.buses].join(', ')}: "${text}"`);
  res.json({ ok: true, notice: n });
}));
app.delete('/api/notice', adminOnly, (req, res) => { putSetting('notice', null); log('admin', 'Ended the notice'); res.json({ ok: true }); });

// ----- advertisers (admin)
app.get('/api/advertisers', adminOnly, (req, res) => {
  const since = Date.now() - 7 * 86_400_000;
  const counts = Object.fromEntries(q(`SELECT advertiser_id id, COUNT(*) total,
    SUM(status='live') live, SUM(status='pending') pending FROM ads WHERE status<>'archived' GROUP BY advertiser_id`).all().map((r) => [r.id, r]));
  const plays = Object.fromEntries(q('SELECT a.advertiser_id id, COUNT(*) n FROM plays p JOIN ads a ON a.id=p.ad WHERE p.at>? GROUP BY 1').all(since).map((r) => [r.id, r.n]));
  res.json({ advertisers: q('SELECT * FROM advertisers ORDER BY name COLLATE NOCASE').all().map((a) => ({
    ...advOut(a), ads: counts[a.id]?.total || 0, live: counts[a.id]?.live || 0, pending: counts[a.id]?.pending || 0, plays7d: plays[a.id] || 0 })) });
});
function advFields(b, id) {
  const f = { name: clean(b.name, 80), contact: clean(b.contact, 80) || null, email: clean(b.email, 120).toLowerCase() || null, phone: clean(b.phone, 30) || null };
  if (!f.name) fail(400, 'Business name is required');
  if (f.email && !EMAIL_RE.test(f.email)) fail(400, 'That email address does not look right');
  if (f.email) { const x = q('SELECT id FROM advertisers WHERE email=?').get(f.email); if (x && x.id !== id) fail(409, 'Another advertiser already uses that email'); }
  return f;
}
app.post('/api/advertisers', adminOnly, wrap((req, res) => {
  const f = advFields(req.body || {});
  const temp = f.email ? tempPassword() : null;
  const r = q('INSERT INTO advertisers(name,contact,email,phone,pw,created) VALUES(?,?,?,?,?,?)')
    .run(f.name, f.contact, f.email, f.phone, temp ? hashPw(temp) : null, Date.now());
  log('admin', `Added advertiser ${f.name}`);
  res.json({ ok: true, id: Number(r.lastInsertRowid), tempPassword: temp });
}));
app.patch('/api/advertisers/:id', adminOnly, wrap((req, res) => {
  const a = q('SELECT * FROM advertisers WHERE id=?').get(req.params.id);
  if (!a) fail(404, 'Not found');
  const b = req.body || {}; let temp = null;
  const f = advFields({ ...a, ...b }, a.id);
  let pw = a.pw;
  if (b.resetPassword) { if (!f.email) fail(400, 'Add an email address first so they can sign in'); temp = tempPassword(); pw = hashPw(temp); }
  else if (f.email && !a.pw) { temp = tempPassword(); pw = hashPw(temp); }
  let status = a.status;
  if (b.status) { if (!['active', 'suspended'].includes(b.status)) fail(400, 'Bad status'); status = b.status; }
  q('UPDATE advertisers SET name=?,contact=?,email=?,phone=?,pw=?,status=? WHERE id=?').run(f.name, f.contact, f.email, f.phone, pw, status, a.id);
  if (f.name !== a.name) q('UPDATE ads SET advertiser=? WHERE advertiser_id=?').run(f.name, a.id);
  if (status !== a.status) log('admin', `${status === 'suspended' ? 'Suspended' : 'Reactivated'} advertiser ${f.name}`);
  if (b.resetPassword) log('admin', `Reset password for ${f.name}`);
  res.json({ ok: true, tempPassword: temp });
}));
app.delete('/api/advertisers/:id', adminOnly, wrap((req, res) => {
  const a = q('SELECT * FROM advertisers WHERE id=?').get(req.params.id);
  if (!a) fail(404, 'Not found');
  if (q("SELECT COUNT(*) n FROM ads WHERE advertiser_id=? AND status<>'archived'").get(a.id).n)
    fail(409, 'This advertiser still has ads. Delete the ads first, or suspend the advertiser instead.');
  q('DELETE FROM advertisers WHERE id=?').run(a.id);
  log('admin', `Removed advertiser ${a.name}`);
  res.json({ ok: true });
}));

// ----- ads (admin)
const adList = (where, args) => {
  const stats_ = Object.fromEntries(q('SELECT ad, COUNT(*) n, COUNT(DISTINCT bus) buses, MAX(at) last FROM plays GROUP BY ad').all().map((r) => [r.ad, r]));
  const day = Object.fromEntries(q('SELECT ad, COUNT(*) n FROM plays WHERE at>? GROUP BY ad').all(Date.now() - 86_400_000).map((r) => [r.ad, r.n]));
  return q(`SELECT a.*, v.status adv_status FROM ads a LEFT JOIN advertisers v ON v.id=a.advertiser_id WHERE ${where} ORDER BY a.id DESC`).all(...args).map(adOut)
    .map((a) => ({ ...a, plays: stats_[a.id]?.n || 0, buses: stats_[a.id]?.buses || 0, last: stats_[a.id]?.last || null, plays24h: day[a.id] || 0 }));
};
app.get('/api/ads', adminOnly, (req, res) => res.json({ ads: adList("a.status<>'archived'", []) }));
app.post('/api/ads', adminOnly, upload.single('file'), wrap((req, res) => {
  let adv = req.body.advertiser_id ? q('SELECT * FROM advertisers WHERE id=?').get(Number(req.body.advertiser_id)) : null;
  if (!adv && clean(req.body.advertiser, 80)) { // convenience: create the advertiser by name
    const name = clean(req.body.advertiser, 80);
    adv = q('SELECT * FROM advertisers WHERE name=? COLLATE NOCASE').get(name);
    if (!adv) { const r = q('INSERT INTO advertisers(name,created) VALUES(?,?)').run(name, Date.now()); adv = { id: Number(r.lastInsertRowid), name }; }
  }
  if (!adv) fail(400, 'Choose an advertiser');
  const status = req.body.status === 'paused' ? 'paused' : 'live';
  const r = insertAd(req, { advertiser: adv, status, source: 'admin' });
  log('admin', `Added ad "${r.title}" for ${adv.name}`);
  res.json({ ok: true, ...r });
}));
app.patch('/api/ads/:id', adminOnly, wrap((req, res) => {
  const a = q("SELECT * FROM ads WHERE id=? AND status<>'archived'").get(req.params.id);
  if (!a) fail(404, 'Not found');
  const b = req.body || {}, f = adFields({ ...b, cur: a }, { partial: true });
  if (b.duration != null && a.kind === 'video') delete f.duration;
  if (b.advertiser_id != null) {
    const adv = q('SELECT * FROM advertisers WHERE id=?').get(Number(b.advertiser_id));
    if (!adv) fail(400, 'Unknown advertiser');
    f.advertiser_id = adv.id; f.advertiser = adv.name;
  }
  let msg = null;
  if (b.status) {
    if (!['live', 'paused', 'rejected'].includes(b.status)) fail(400, 'Bad status');
    if (a.status === 'processing') fail(409, 'Still compressing the video. Try again in a minute.');
    if (b.status === 'rejected') { const note = clean(b.note, 300); if (!note) fail(400, 'Tell the advertiser why, in a sentence'); f.note = note; msg = `Rejected "${a.title}" (${note})`; }
    else if (a.status === 'pending') { f.note = null; f.reviewed = Date.now(); msg = `Approved "${a.title}" for ${a.advertiser}`; }
    else { if (b.status === 'live') f.note = null; msg = `${b.status === 'live' ? 'Resumed' : 'Paused'} "${a.title}"`; }
    f.status = b.status;
  } else if (b.note != null) f.note = clean(b.note, 300) || null;
  const keys = Object.keys(f);
  if (keys.length) q(`UPDATE ads SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`).run(...keys.map((k) => f[k]), a.id);
  log('admin', msg || `Edited "${a.title}"`);
  res.json({ ok: true });
}));
app.delete('/api/ads/:id', adminOnly, (req, res) => {
  const a = q('SELECT * FROM ads WHERE id=?').get(req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  q("UPDATE ads SET status='archived' WHERE id=?").run(a.id); // keep the row so reports still name it
  fs.rmSync(path.join(UP, path.basename(a.file)), { force: true });
  log('admin', `Deleted ad "${a.title}"`);
  res.json({ ok: true });
});

// ----- reports (admin)
const filt = (r) => ({ from: r.query.from, to: r.query.to, adv: r.query.advertiser || null, region: r.query.group || null, ad: r.query.ad || null });
app.get('/api/report', adminOnly, (req, res) => {
  const f = filt(req), s = stats(f);
  res.json({ ...s, recent: recentPlays(f, 40) });
});
app.get('/api/report.csv', adminOnly, (req, res) => {
  const c = csvRows(filt(req));
  csvFor(c, `plays-${c.from}-to-${c.to}.csv`, res);
});

// ----- advertiser portal
app.post('/api/portal/login', (req, res) => {
  const email = clean(req.body?.email, 120).toLowerCase(), key = 'v:' + req.ip + ':' + email;
  if (throttled(key)) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const a = email ? q('SELECT * FROM advertisers WHERE email=?').get(email) : null;
  if (!a || !checkPw(req.body?.password, a.pw)) { if (!tries.has(key)) tries.set(key, []); strike(key); return res.status(401).json({ error: 'Email or password is not right' }); }
  if (a.status !== 'active') return res.status(403).json({ error: 'This account is paused. Please contact NCG Express.' });
  q('UPDATE advertisers SET last_login=? WHERE id=?').run(Date.now(), a.id);
  setCookie(res, 'ncg_a', sign({ role: 'advertiser', id: a.id, exp: Date.now() + 12 * 3600_000 }), 43200, req);
  res.json({ ok: true });
});
app.post('/api/portal/logout', (req, res) => { setCookie(res, 'ncg_a', '', 0, req); res.json({ ok: true }); });
app.get('/api/portal/me', advertiserOnly, (req, res) => res.json({ ok: true, name: req.adv.name, contact: req.adv.contact, email: req.adv.email, maxMb: MAX_MB }));
app.post('/api/portal/password', advertiserOnly, wrap((req, res) => {
  const { current, next } = req.body || {};
  if (!checkPw(current, req.adv.pw)) fail(400, 'Your current password is not right');
  if (String(next || '').length < 8) fail(400, 'Use at least 8 characters');
  q('UPDATE advertisers SET pw=? WHERE id=?').run(hashPw(String(next)), req.adv.id);
  log('advertiser:' + req.adv.name, 'Changed password');
  res.json({ ok: true });
}));
app.get('/api/portal/options', advertiserOnly, (req, res) => {
  const g = new Map();
  for (const b of q('SELECT region FROM buses').all()) g.set(groupOf(b), (g.get(groupOf(b)) || 0) + 1);
  res.json({ groups: [...g].map(([name, buses]) => ({ name, buses })).sort((a, b) => a.name.localeCompare(b.name)), total: q('SELECT COUNT(*) n FROM buses').get().n });
});
app.get('/api/portal/ads', advertiserOnly, (req, res) =>
  res.json({ ads: adList("a.status<>'archived' AND a.advertiser_id=?", [req.adv.id]).map((a) => ({
    id: a.id, title: a.title, kind: a.kind, file: a.file, status: a.status, starts: a.starts, ends: a.ends, targets: a.targets, hours: a.hours,
    duration: a.duration, note: a.note, reqNote: a.req_note, created: a.created, plays: a.plays, buses: a.buses, plays24h: a.plays24h, last: a.last })) }));
app.post('/api/portal/ads', advertiserOnly, upload.single('file'), wrap((req, res) => {
  if (q("SELECT COUNT(*) n FROM ads WHERE advertiser_id=? AND status IN ('pending','processing')").get(req.adv.id).n >= 20)
    fail(429, 'You have 20 ads waiting for review. Please wait for NCG Express to review them.');
  const regions = new Set(q('SELECT region FROM buses').all().map(groupOf));
  const t = typeof req.body.targets === 'string' ? json(req.body.targets, null) : req.body.targets;
  if (t && !t.all && (t.regions || []).some((r) => !regions.has(r))) fail(400, 'One of the route groups does not exist');
  const r = insertAd(req, { advertiser: req.adv, status: 'pending', source: 'advertiser', reqNote: clean(req.body.message, 300) });
  log('advertiser:' + req.adv.name, `Submitted "${r.title}" for review`);
  res.json({ ok: true, ...r });
}));
app.patch('/api/portal/ads/:id', advertiserOnly, wrap((req, res) => {
  const a = q("SELECT * FROM ads WHERE id=? AND advertiser_id=? AND status<>'archived'").get(req.params.id, req.adv.id);
  if (!a) fail(404, 'Not found');
  const s = req.body?.status;
  if (!['live', 'paused'].includes(s) || !['live', 'paused'].includes(a.status)) fail(400, 'You can pause or resume an ad that is live');
  q('UPDATE ads SET status=? WHERE id=?').run(s, a.id);
  log('advertiser:' + req.adv.name, `${s === 'live' ? 'Resumed' : 'Paused'} "${a.title}"`);
  res.json({ ok: true });
}));
app.delete('/api/portal/ads/:id', advertiserOnly, wrap((req, res) => {
  const a = q("SELECT * FROM ads WHERE id=? AND advertiser_id=? AND status<>'archived'").get(req.params.id, req.adv.id);
  if (!a) fail(404, 'Not found');
  q("UPDATE ads SET status='archived' WHERE id=?").run(a.id);
  fs.rmSync(path.join(UP, path.basename(a.file)), { force: true });
  log('advertiser:' + req.adv.name, `Removed "${a.title}"`);
  res.json({ ok: true });
}));
const mine = (req) => ({ ...filt(req), adv: req.adv.id, region: req.query.group || null });
app.get('/api/portal/report', advertiserOnly, (req, res) => {
  const f = mine(req), s = stats(f);
  res.json({ ...s, recent: recentPlays(f, 30).map(({ bus, ...r }) => r), fleet: q('SELECT COUNT(*) n FROM buses').get().n });
});
app.get('/api/portal/report.csv', advertiserOnly, (req, res) => {
  const c = csvRows(mine(req));
  csvFor(c, `my-plays-${c.from}-to-${c.to}.csv`, res);
});

// ----- player (authenticated per bus by token)
app.get('/api/player/manifest', (req, res) => {
  const bus = busFrom(req);
  if (!bus) return res.status(401).json({ error: 'Unknown bus or token' });
  res.set('Cache-Control', 'no-store');
  const m = manifestFor(bus);
  if (req.query.v && req.query.v === m.version) return res.status(204).end();   // nothing changed: no body, saves 4G data
  res.json(m);
});
app.post('/api/player/beat', (req, res) => {
  const bus = busFrom(req);
  if (!bus) return res.status(401).json({ error: 'Unknown bus or token' });
  const b = req.body || {}, n = (v) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null);
  q(`INSERT INTO beats(bus,seen,version,now_ad,cached,total,free_mb,ip) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(bus) DO UPDATE SET seen=excluded.seen, version=excluded.version, now_ad=excluded.now_ad,
     cached=excluded.cached, total=excluded.total, free_mb=excluded.free_mb, ip=excluded.ip`)
    .run(bus.id, Date.now(), String(b.version || '').slice(0, 20), n(b.now), n(b.cached), n(b.total), n(b.freeMb), req.ip);
  res.json({ ok: true, expected: manifestFor(bus).version, player: PLAYER_VERSION });
});
app.post('/api/player/plays', (req, res) => {
  const bus = busFrom(req);
  if (!bus) return res.status(401).json({ error: 'Unknown bus or token' });
  const list = Array.isArray(req.body?.plays) ? req.body.plays.slice(0, 500) : [];
  const ins = q('INSERT OR IGNORE INTO plays(bus,ad,cid,at,ms,got) VALUES(?,?,?,?,?,?)'), now = Date.now();
  const ids = [];
  for (const p of list) {
    const cid = String(p.cid || '').slice(0, 40), ad = Number(p.ad), at = Number(p.at), ms = Number(p.ms) || 0;
    if (!cid || !Number.isInteger(ad) || !Number.isFinite(at) || at > now + 3600_000 || at < now - 30 * 86_400_000) { if (cid) ids.push(cid); continue; }
    ins.run(bus.id, ad, cid, Math.trunc(at), Math.trunc(ms), now);
    ids.push(cid);
  }
  res.json({ ok: true, accepted: ids });
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `File is over ${MAX_MB} MB` : err.message });
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

// Old installs: give every ad that only has an advertiser name a proper advertiser record.
for (const r of q("SELECT DISTINCT advertiser FROM ads WHERE advertiser_id IS NULL").all()) {
  let a = q('SELECT id FROM advertisers WHERE name=? COLLATE NOCASE').get(r.advertiser);
  if (!a) a = { id: Number(q('INSERT INTO advertisers(name,created) VALUES(?,?)').run(r.advertiser, Date.now()).lastInsertRowid) };
  q('UPDATE ads SET advertiser_id=? WHERE advertiser_id IS NULL AND advertiser=?').run(a.id, r.advertiser);
}
// Keep the activity log from growing forever.
q('DELETE FROM activity WHERE at < ?').run(Date.now() - 180 * 86_400_000);

app.listen(PORT, () => {
  if (process.env.NCG_QUIET) return;
  console.log(`NCG bus system running. ffmpeg: ${HAS_FFMPEG ? 'yes' : 'no'}, timezone: ${TZ}`);
  console.log(`  On this computer:   http://localhost:${PORT}/admin`);
  for (const u of lanUrls()) console.log(`  On your Wi-Fi:      ${u}/admin   (open this on the phone too)`);
  if (ADMIN_PASSWORD === 'changeme') console.warn('ADMIN_PASSWORD is the default. Set it before sharing this URL.');
});

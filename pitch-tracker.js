// COREFRAME internal: counts opens of the NCG pitch site (ncg-onboard-pitch.onrender.com).
// Not part of the NCG admin panel. The report is only served when INTERNAL_KEY is set and given in the link.
import express from 'express';
import crypto from 'node:crypto';

const ALLOWED = /^https:\/\/ncg-onboard-pitch\.onrender\.com$/;
const SECTIONS = {
  problem: 'The problem', deadzone: 'Dead zones', solution: 'The solution', how: 'How it works', screen: 'Bus screen',
  admin: 'Admin demo', live: 'Live publish', offline: 'Offline', build: 'How we build it', compare: 'Comparison',
  pricing: 'Pricing', delivery: 'Delivery', close: 'Test run',
};

export function mountPitchTracker(app, db, tz) {
  db.exec(`CREATE TABLE IF NOT EXISTS pitch_visits(
    vid TEXT PRIMARY KEY, dev TEXT, first INTEGER NOT NULL, last INTEGER NOT NULL,
    secs INTEGER DEFAULT 0, scroll INTEGER DEFAULT 0, seen TEXT DEFAULT '[]', ua TEXT, ref TEXT, ip TEXT, width INTEGER)`);
  const up = db.prepare(`INSERT INTO pitch_visits(vid,dev,first,last,secs,scroll,seen,ua,ref,ip,width) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(vid) DO UPDATE SET last=excluded.last, secs=MAX(secs,excluded.secs), scroll=MAX(scroll,excluded.scroll), seen=excluded.seen`);
  const recent = new Map();   // simple flood guard per IP

  app.post('/pv', express.text({ type: '*/*', limit: '4kb' }), (req, res) => {
    const origin = req.get('origin') || '';
    if (origin && ALLOWED.test(origin)) res.set('Access-Control-Allow-Origin', origin);
    res.status(204).end();
    if (!ALLOWED.test(origin)) return;
    const n = (recent.get(req.ip) || 0) + 1; recent.set(req.ip, n); if (recent.size > 5000) recent.clear();
    if (n > 600) return;
    let b; try { b = JSON.parse(req.body || '{}'); } catch { return; }
    const id = (v) => String(v || '').replace(/[^a-z0-9]/gi, '').slice(0, 32);
    const vid = id(b.vid), dev = id(b.dev); if (!vid || !dev) return;
    const seen = Array.isArray(b.seen) ? b.seen.filter((s) => s in SECTIONS).slice(0, 20) : [];
    const ua = String(req.get('user-agent') || '').slice(0, 300);
    if (/bot|crawl|spider|preview|headless/i.test(ua)) return;
    const now = Date.now(), num = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    up.run(vid, dev, now, now, num(b.secs, 86400), num(b.scroll, 100), JSON.stringify(seen), ua,
      String(b.ref || '').slice(0, 200), String(req.ip || '').slice(0, 64), num(b.w, 10000));
  });

  const key = process.env.INTERNAL_KEY || '';
  app.get('/internal/pitch', (req, res) => {
    const given = String(req.query.key || '');
    const ok = key.length >= 16 && given.length === key.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));
    if (!ok) return res.status(404).send('Not found');
    res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex');
    const rows = db.prepare('SELECT * FROM pitch_visits ORDER BY first DESC LIMIT 500').all();
    res.type('html').send(report(rows, tz));
  });
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function device(ua, w) {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /FBAN|FBAV|Instagram/.test(ua) ? 'Facebook app' : /WhatsApp/.test(ua) ? 'WhatsApp' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const kind = w && w < 820 ? 'phone' : 'computer';
  return `${os} ${kind}, ${br}`;
}
const dur = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`);
function report(rows, tz) {
  const fmt = (ms) => new Date(ms).toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\b(am|pm)\b/g, (m) => m.toUpperCase());
  const devs = new Set(rows.map((r) => r.dev));
  const pricing = rows.filter((r) => JSON.parse(r.seen || '[]').includes('pricing')).length;
  const total = rows.reduce((a, r) => a + (r.secs || 0), 0);
  const tr = rows.map((r) => {
    const seen = JSON.parse(r.seen || '[]');
    return `<tr><td>${esc(fmt(r.first))}</td><td>${esc(device(r.ua || '', r.width))}</td><td>${dur(r.secs || 0)}</td><td>${r.scroll || 0}%</td>
      <td>${seen.includes('pricing') ? '<b>Yes</b>' : 'No'}</td><td class="m">${esc(seen.map((s) => SECTIONS[s]).join(', '))}</td><td class="m">${esc(r.ip)}</td></tr>`;
  }).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>NCG pitch opens · internal</title><style>
body{margin:0;background:#0B0B0B;color:#F5F3EB;font:14px/1.5 Inter,system-ui,sans-serif;padding:48px 32px}
h1{font-size:24px;margin:0 0 8px}p.s{color:#9A978C;margin:0 0 32px}
.k{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:32px}.k div{border:1px solid #2A2A2A;border-radius:8px;padding:16px 24px;min-width:140px}
.k b{display:block;font-size:24px;color:#A6FF00}.k span{color:#9A978C;font-size:12px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px 16px 8px 0;border-bottom:1px solid #1F1F1F;vertical-align:top}
th{color:#9A978C;font-weight:500;font-size:11px;letter-spacing:.12em;text-transform:uppercase}td.m{color:#9A978C;font-size:12px}
</style></head><body>
<h1>NCG pitch site: opens</h1><p class="s">ncg-onboard-pitch.onrender.com · internal to COREFRAME · counted from 16 December 2026 · newest first</p>
<div class="k"><div><b>${rows.length}</b><span>opens</span></div><div><b>${devs.size}</b><span>different devices</span></div>
<div><b>${dur(total)}</b><span>total time on page</span></div><div><b>${pricing}</b><span>opens that reached pricing</span></div>
<div><b>${rows[0] ? esc(fmt(rows[0].last)) : '—'}</b><span>last seen</span></div></div>
<table><tr><th>Opened</th><th>Device</th><th>Time on page</th><th>Scrolled</th><th>Saw pricing</th><th>Sections seen</th><th>Network</th></tr>${tr || '<tr><td colspan="7">No opens yet.</td></tr>'}</table>
</body></html>`;
}

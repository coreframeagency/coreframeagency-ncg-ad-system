// COREFRAME internal: watches opens of the NCG pitch site (ncg-onboard-pitch.onrender.com).
// Not part of the NCG admin panel. The report is only served when INTERNAL_KEY is set and given in the link.
import express from 'express';
import crypto from 'node:crypto';

const ALLOWED = /^https:\/\/(ncg-onboard|ncg-onboard-pitch)\.onrender\.com$/;
const SECTIONS = {
  problem: 'The problem', deadzone: 'Dead zones', solution: 'The solution', how: 'How it works', screen: 'Bus screen',
  admin: 'Admin demo', live: 'Live publish', offline: 'Offline', build: 'How we build it', compare: 'Comparison',
  pricing: 'Pricing', delivery: 'Delivery', close: 'Test run',
};
const CLICKS = { print: 'Printed or saved the page', copy: 'Copied text from the page', pdf: 'Opened the hardware PDF', kickoff: 'Clicked Confirm the kickoff', test: 'Clicked Book the test run' };
const SITE = 'https://ncg-onboard.onrender.com';

export function mountPitchTracker(app, db, tz) {
  db.exec(`CREATE TABLE IF NOT EXISTS pitch_visits(
    vid TEXT PRIMARY KEY, dev TEXT, first INTEGER NOT NULL, last INTEGER NOT NULL,
    secs INTEGER DEFAULT 0, scroll INTEGER DEFAULT 0, seen TEXT DEFAULT '[]', ua TEXT, ref TEXT, ip TEXT, width INTEGER)`);
  const have = new Set(db.prepare('PRAGMA table_info(pitch_visits)').all().map((c) => c.name));
  for (const [col, def] of [['rcpt', "TEXT DEFAULT ''"], ['place', "TEXT DEFAULT ''"], ['st', "TEXT DEFAULT '{}'"], ['clicks', "TEXT DEFAULT '[]'"], ['tz', "TEXT DEFAULT ''"], ['lang', "TEXT DEFAULT ''"], ['vn', 'INTEGER DEFAULT 1'], ['nt', "TEXT DEFAULT ''"], ['sz', "TEXT DEFAULT ''"]]) {
    if (!have.has(col)) db.exec(`ALTER TABLE pitch_visits ADD COLUMN ${col} ${def}`);
  }
  const up = db.prepare(`INSERT INTO pitch_visits(vid,dev,first,last,secs,scroll,seen,ua,ref,ip,width,rcpt,st,clicks,tz,lang,vn,nt,sz) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(vid) DO UPDATE SET last=excluded.last, secs=MAX(secs,excluded.secs), scroll=MAX(scroll,excluded.scroll),
      seen=excluded.seen, st=excluded.st, clicks=excluded.clicks`);
  const setPlace = db.prepare('UPDATE pitch_visits SET place=? WHERE vid=?');
  const known = db.prepare('SELECT 1 FROM pitch_visits WHERE vid=?');
  const recent = new Map();   // simple flood guard per IP
  const geo = new Map();      // ip -> place, so each address is looked up once

  async function place(ip) {
    if (!ip || /^(::1|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return '';
    if (geo.has(ip)) return geo.get(ip);
    let p = '';
    try {
      const r = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,city,region,country,connection`, { signal: AbortSignal.timeout(4000) });
      const j = await r.json();
      if (j && j.success) p = [j.city, j.country].filter(Boolean).join(', ') + (j.connection ? ` · ${[j.connection.org, j.connection.isp].filter((x, i, a) => x && a.indexOf(x) === i).join(' / ')}` : '');
    } catch { /* leave blank; the address is still stored */ }
    if (geo.size > 2000) geo.clear();
    geo.set(ip, p);
    return p;
  }

  app.post('/pv', express.text({ type: '*/*', limit: '6kb' }), (req, res) => {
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
    const st = {}; if (b.st && typeof b.st === 'object') for (const k of Object.keys(SECTIONS)) if (b.st[k]) st[k] = num(b.st[k], 86400);
    const clicks = Array.isArray(b.clicks) ? b.clicks.filter((c) => c in CLICKS).slice(0, 8) : [];
    const rcpt = String(b.r || '').toLowerCase().replace(/[^a-z0-9 ._-]/g, '').slice(0, 40);
    const isNew = !known.get(vid);
    const ip = String(req.get('cf-connecting-ip') || req.ip || '').split(',')[0].trim().slice(0, 64);
    const tz2 = String(b.tz || '').replace(/[^A-Za-z0-9_/+-]/g, '').slice(0, 40), lang = String(b.lang || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 12);
    up.run(vid, dev, now, now, num(b.secs, 86400), num(b.scroll, 100), JSON.stringify(seen), ua,
      String(b.ref || '').slice(0, 200), ip, num(b.w, 10000), rcpt, JSON.stringify(st), JSON.stringify(clicks), tz2, lang, num(b.vn, 9999) || 1, String(b.nt || '').replace(/[^a-z0-9-]/gi, '').slice(0, 10), String(b.sz || '').replace(/[^0-9x@.]/g, '').slice(0, 20));
    if (isNew) place(ip).then((p) => { if (p) setPlace.run(p, vid); });
  });

  const key = process.env.INTERNAL_KEY || '';
  app.get('/internal/pitch', (req, res) => {
    const given = String(req.query.key || '');
    const ok = key.length >= 16 && given.length === key.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));
    if (!ok) return res.status(404).send('Not found');
    res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex');
    const rows = db.prepare('SELECT * FROM pitch_visits ORDER BY first DESC LIMIT 1000').all();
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
const cityOf = (p) => String(p || '').split(' · ')[0];

function report(rows, tz) {
  const fmt = (ms) => new Date(ms).toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\b(am|pm)\b/g, (m) => m.toUpperCase());
  const P = (r) => ({ ...r, seenL: JSON.parse(r.seen || '[]'), stO: JSON.parse(r.st || '{}'), clickL: JSON.parse(r.clicks || '[]') });
  const vs = rows.map(P);

  // Group by recipient link. Opens with no recipient tag go under "Untagged link".
  const groups = new Map();
  for (const v of vs) { const g = v.rcpt || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(v); }

  const flags = [];
  const cards = [...groups.entries()].map(([g, list]) => {
    const devs = new Set(list.map((v) => v.dev)), ips = new Set(list.map((v) => v.ip));
    const places = [...new Set(list.map((v) => cityOf(v.place)).filter(Boolean))];
    const secs = list.reduce((a, v) => a + (v.secs || 0), 0);
    const seen = new Set(list.flatMap((v) => v.seenL));
    const clicks = new Set(list.flatMap((v) => v.clickL));
    const label = g || 'Untagged link';
    let flag = '';
    if (g && devs.size > 1) flag = `${devs.size} different devices opened this link${places.length > 1 ? ` from ${places.length} places (${places.join(', ')})` : ''}. It may have been forwarded.`;
    else if (!g && devs.size > 1) flag = `${devs.size} different devices on the untagged link. Send each person their own link to know who is who.`;
    if (flag) flags.push(`<li><b>${esc(label)}</b>: ${esc(flag)}</li>`);
    return `<div class="g${flag && g ? ' w' : ''}"><div class="gh"><h3>${esc(label)}</h3><span>${list.length} open${list.length === 1 ? '' : 's'} · ${devs.size} device${devs.size === 1 ? '' : 's'} · ${ips.size} network${ips.size === 1 ? '' : 's'}</span></div>
      <div class="gm"><div><b>${dur(secs)}</b><i>time on page</i></div><div><b>${seen.has('pricing') ? 'Yes' : 'No'}</b><i>reached pricing</i></div><div><b>${clicks.has('pdf') ? 'Yes' : 'No'}</b><i>opened hardware PDF</i></div><div><b>${esc(fmt(list[0].last))}</b><i>last seen</i></div></div>
      ${places.length ? `<p class="m">Seen from: ${esc(places.join(', '))}</p>` : ''}${flag ? `<p class="fl">${esc(flag)}</p>` : ''}</div>`;
  }).join('');

  // Section heat: share of opens that reached each section, and the total time spent there.
  const heat = Object.entries(SECTIONS).map(([k, name]) => {
    const reached = vs.filter((v) => v.seenL.includes(k)).length, t = vs.reduce((a, v) => a + (v.stO[k] || 0), 0);
    const pct = vs.length ? Math.round((100 * reached) / vs.length) : 0;
    return `<div class="hr"><span>${esc(name)}</span><div class="bar"><i style="width:${pct}%"></i></div><em>${pct}%</em><u>${dur(t)}</u></div>`;
  }).join('');

  const rowsHtml = vs.map((v) => {
    const top = Object.entries(v.stO).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, s]) => `${SECTIONS[k]} ${dur(s)}`).join(', ');
    return `<tr><td>${esc(fmt(v.first))}</td><td>${esc(v.rcpt || '—')}</td><td>${esc(v.place || 'locating…')}</td><td>${esc(device(v.ua || '', v.width))}<br><span class="m" style="font-size:12px">${esc([v.vn > 1 ? `visit ${v.vn}` : 'first visit', v.nt, v.sz, v.tz, v.lang].filter(Boolean).join(' · '))}</span></td><td>${dur(v.secs || 0)}</td><td>${v.scroll || 0}%</td>
      <td class="m">${esc(top || '—')}${v.clickL.length ? `<br><b class="c">${esc(v.clickL.map((c) => CLICKS[c]).join(' · '))}</b>` : ''}</td><td class="m">${esc(v.ip)}${v.ref ? `<br>from ${esc(v.ref.replace(/^https?:\/\//, '').slice(0, 40))}` : ''}</td></tr>`;
  }).join('');

  const devs = new Set(vs.map((v) => v.dev)), total = vs.reduce((a, v) => a + (v.secs || 0), 0);
  const pricing = vs.filter((v) => v.seenL.includes('pricing')).length;
  const mk = `<form onsubmit="var n=this.n.value.trim().toLowerCase().replace(/[^a-z0-9 ._-]/g,'');if(n){this.o.value='${SITE}/?r='+encodeURIComponent(n)}return false"><input name="n" placeholder="Recipient name, e.g. ncg-owner" maxlength="40"><button>Make link</button><input name="o" readonly onclick="this.select()" placeholder="Link appears here"></form>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>NCG proposal tracker</title><style>
body{margin:0;background:#0B0B0B;color:#F5F3EB;font:14px/1.5 Inter,system-ui,sans-serif;padding:48px 32px;max-width:1280px;margin:auto}
h1{font-size:26px;margin:0 0 8px;letter-spacing:-.02em}h1 i{color:#A6FF00;font-style:normal}h2{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#9A978C;font-weight:500;margin:40px 0 16px}
p.s{color:#9A978C;margin:0 0 32px}.k{display:flex;gap:16px;flex-wrap:wrap}.k div{border:1px solid #2A2A2A;border-radius:8px;padding:16px 24px;min-width:140px}
.k b{display:block;font-size:24px;color:#A6FF00}.k span{color:#9A978C;font-size:12px}
.alert{border:1px solid #A6FF00;border-radius:8px;padding:16px 24px;margin-top:24px}.alert ul{margin:8px 0 0;padding-left:18px}.alert li{margin:4px 0}
.gs{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:16px}.g{border:1px solid #2A2A2A;border-radius:8px;padding:20px 24px}.g.w{border-color:#A6FF00}
.gh{display:flex;justify-content:space-between;gap:12px;align-items:baseline;flex-wrap:wrap}.gh h3{margin:0;font-size:17px}.gh span{color:#9A978C;font-size:12px}
.gm{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:16px}.gm b{display:block;font-size:14px}.gm i{color:#9A978C;font-size:11px;font-style:normal}
.fl{color:#A6FF00;margin:12px 0 0;font-size:13px}p.m,td.m{color:#9A978C;font-size:12px}p.m{margin:12px 0 0}b.c{color:#A6FF00;font-weight:500}
.hr{display:grid;grid-template-columns:160px 1fr 48px 72px;gap:12px;align-items:center;padding:4px 0}.bar{height:8px;background:#1F1F1F;border-radius:99px;overflow:hidden}.bar i{display:block;height:100%;background:#A6FF00}
.hr em{font-style:normal;text-align:right}.hr u{text-decoration:none;color:#9A978C;font-size:12px;text-align:right}
form{display:flex;gap:8px;flex-wrap:wrap}form input,form button{background:#111;border:1px solid #2A2A2A;color:#F5F3EB;border-radius:6px;padding:10px 14px;font:inherit}form button{background:#A6FF00;color:#0B0B0B;border:0;font-weight:600;cursor:pointer}form input[name=o]{flex:1;min-width:280px}
.t{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px 16px 8px 0;border-bottom:1px solid #1F1F1F;vertical-align:top}
th{color:#9A978C;font-weight:500;font-size:11px;letter-spacing:.12em;text-transform:uppercase}
</style></head><body>
<h1>NCG proposal tracker<i>.</i></h1><p class="s">ncg-onboard.onrender.com · internal to COREFRAME · newest first · location is approximate (city of the network, not the person)</p>
<div class="k"><div><b>${vs.length}</b><span>opens</span></div><div><b>${devs.size}</b><span>different devices</span></div><div><b>${dur(total)}</b><span>total time on page</span></div>
<div><b>${pricing}</b><span>opens that reached pricing</span></div><div><b>${vs[0] ? esc(fmt(vs[0].last)) : '—'}</b><span>last seen</span></div></div>
${flags.length ? `<div class="alert"><b>Forwarding watch</b><ul>${flags.join('')}</ul></div>` : ''}
<h2>Make a link for one person</h2>${mk}
<h2>By recipient</h2><div class="gs">${cards || '<p class="m">No opens yet.</p>'}</div>
<h2>Which sections get read</h2>${heat}
<h2>Every open</h2><div class="t"><table><tr><th>Opened</th><th>Link</th><th>Where from</th><th>Device</th><th>Time</th><th>Scrolled</th><th>Most time on · actions</th><th>Network</th></tr>${rowsHtml || '<tr><td colspan="8">No opens yet.</td></tr>'}</table></div>
</body></html>`;
}

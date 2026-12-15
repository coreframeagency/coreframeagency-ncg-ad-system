// Branded proof-of-play report for admins and advertisers. Print it, or "Save as PDF" from the print dialog.
import { h, fmt, niceDate, shortDay, plural, qs } from './ui.js';
const p = Object.fromEntries(new URLSearchParams(location.search)), portal = p.scope === 'portal';
const paper = document.getElementById('paper');
document.getElementById('print').onclick = () => window.print();
const get = async (u) => { const r = await fetch(u, { credentials: 'same-origin' }); if (!r.ok) throw new Error(r.status === 401 ? 'Please sign in first, then generate the report again.' : 'Could not load the report.'); return r.json(); };

function svgBars(days) {
  const W = 680, H = 170, pad = 28, max = Math.max(1, ...days.map((d) => d.n)), bw = (W - pad) / days.length;
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', `0 0 ${W} ${H + 22}`); s.setAttribute('width', '100%'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'Plays per day');
  const add = (tag, a, text) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; s.append(e); return e; };
  [0, .5, 1].forEach((f) => { const y = H - f * (H - 10); add('line', { x1: pad, x2: W, y1: y, y2: y, stroke: '#E2E8F0', 'stroke-dasharray': f ? '3 3' : '' }); add('text', { x: pad - 6, y: y + 4, 'text-anchor': 'end', 'font-size': 10, fill: '#64748B' }, fmt(Math.round(max * f))); });
  const step = days.length > 16 ? Math.ceil(days.length / 10) : 1;
  days.forEach((d, i) => {
    const bh = (d.n / max) * (H - 10), x = pad + i * bw + bw * .15;
    if (d.n) add('rect', { x, y: H - bh, width: bw * .7, height: bh, rx: 2, fill: i === days.length - 1 ? '#FFAA00' : '#045CB4' });
    if (i % step === 0 || i === days.length - 1) add('text', { x: x + bw * .35, y: H + 15, 'text-anchor': 'middle', 'font-size': 10, fill: '#64748B' }, shortDay(d.day));
  });
  return s;
}
function hourBars(hours) {
  const max = Math.max(1, ...hours);
  return h('div', { style: 'display:flex;gap:2px;align-items:flex-end;height:90px;border-bottom:1px solid #CBD5E1' }, hours.map((n, i) =>
    h('div', { title: `${i}:00 ${n}`, style: `flex:1;height:${(n / max) * 100}%;background:${n === Math.max(...hours) && n ? '#FFAA00' : '#3A87C6'};border-radius:2px 2px 0 0;min-height:${n ? 2 : 0}px` })));
}

(async () => {
  try {
    const qp = { from: p.from, to: p.to, group: p.group, ad: p.ad, ...(portal ? {} : { advertiser: p.advertiser }) };
    const r = await get((portal ? '/api/portal/report' : '/api/report') + qs(qp));
    let who = 'All advertisers';
    if (portal) who = (await get('/api/portal/me')).name;
    else if (p.advertiser && p.advertiser !== 'all') who = ((await get('/api/advertisers')).advertisers.find((a) => String(a.id) === p.advertiser) || {}).name || who;
    const filters = [p.group && p.group !== 'all' ? 'Route group: ' + p.group : null, p.ad && p.ad !== 'all' && r.ads[0] ? 'Ad: ' + r.ads[0].title : null].filter(Boolean).join(' · ');
    const avg = r.total / Math.max(1, r.days.length);
    const period = r.from === r.to ? niceDate(r.from) : `${niceDate(r.from)} to ${niceDate(r.to)}`;
    document.title = `NCG Express report · ${who} · ${period}`;
    paper.replaceChildren(
      h('header', { class: 'hd' }, h('img', { src: '/assets/logo.png', alt: 'NCG Express' }), h('div', { class: 't' }, h('h1', {}, 'Proof-of-play report'), h('p', {}, period))),
      h('section', { class: 'sec' }, h('div', { class: 'who' }, h('div', {}, h('span', { style: 'color:#64748B;font-size:11px;text-transform:uppercase;letter-spacing:.08em' }, 'Prepared for'), h('h2', {}, who), filters ? h('div', { style: 'color:#475569' }, filters) : null),
        h('div', { class: 'm' }, 'Generated ', new Date().toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\b(am|pm)\b/g, (m) => m.toUpperCase()), h('br'), 'In-bus screens, NCG Express'))),
      h('section', { class: 'sec' }, h('div', { class: 'kpis' },
        h('div', { class: 'k' }, h('span', {}, 'Total plays'), h('b', {}, fmt(r.total))),
        h('div', { class: 'k' }, h('span', {}, 'Buses reached'), h('b', {}, fmt(r.busesReached))),
        h('div', { class: 'k' }, h('span', {}, 'Ads shown'), h('b', {}, fmt(r.ads.length))),
        h('div', { class: 'k' }, h('span', {}, 'Average per day'), h('b', {}, avg < 10 ? avg.toFixed(1) : fmt(Math.round(avg)))))),
      h('section', { class: 'sec avoid' }, h('h3', {}, 'Plays per day'), svgBars(r.days)),
      h('section', { class: 'sec avoid' }, h('h3', {}, 'Plays by ad'), r.ads.length ? h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Ad'), portal ? null : h('th', {}, 'Advertiser'), h('th', { class: 'n' }, 'Plays'), h('th', {}, 'Share'), h('th', { class: 'n' }, 'Buses'))),
        h('tbody', {}, r.ads.map((a) => { const sh = Math.round((a.plays / r.total) * 100);
          return h('tr', {}, h('td', {}, a.title), portal ? null : h('td', {}, a.advertiser), h('td', { class: 'n' }, fmt(a.plays)),
            h('td', {}, h('div', { class: 'share' }, h('i', { style: `width:${Math.max(2, sh)}px` }), sh + '%')), h('td', { class: 'n' }, fmt(a.buses))); }))) : h('p', {}, 'No plays in this period.')),
      h('section', { class: 'sec two avoid' },
        h('div', {}, h('h3', {}, 'Where ads played'), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Route group'), h('th', { class: 'n' }, 'Buses'), h('th', { class: 'n' }, 'Plays'))),
          h('tbody', {}, r.regions.length ? r.regions.map((x) => h('tr', {}, h('td', {}, x.region), h('td', { class: 'n' }, fmt(x.buses)), h('td', { class: 'n' }, fmt(x.plays)))) : h('tr', {}, h('td', { colspan: 3 }, 'No plays.'))))),
        h('div', {}, h('h3', {}, 'When ads were seen'), hourBars(r.hours), h('div', { style: 'display:flex;justify-content:space-between;color:#64748B;font-size:10px;margin-top:4px' }, ['00:00', '06:00', '12:00', '18:00', '23:59'].map((t) => h('span', {}, t))))),
      h('section', { class: 'sec avoid' }, h('h3', {}, 'Daily totals'), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', { class: 'n' }, 'Plays'))),
        h('tbody', {}, r.days.map((d) => h('tr', {}, h('td', {}, niceDate(d.day)), h('td', { class: 'n' }, fmt(d.n))))))),
      h('section', { class: 'sec' }, h('p', { class: 'note' }, 'How plays are counted: each bus screen records a play when an ad has been on screen for most of its length (at least 3 seconds, or 80% of a shorter ad). Plays are stored with the bus and the exact time, and screens without signal upload them when they reconnect. Figures count screen showings, not passengers.')),
      h('footer', { class: 'foot' }, h('span', {}, 'NCG Express in-bus advertising'), h('span', {}, `${plural(r.total, 'play')} · ${period}`)));
  } catch (e) { paper.replaceChildren(h('div', { class: 'load' }, e.message)); }
})();

// Shared UI kit for the admin panel and the advertiser portal. Plain ES module, no build step.
// Everything user-supplied goes through textContent, never innerHTML.

export const h = (tag, attrs, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled') el[k] = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
};
export const clear = (el, ...kids) => { el.replaceChildren(...kids.flat(Infinity).filter(Boolean)); return el; };

// ---------- messages ----------
export function toast(text, bad) {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = text; t.classList.toggle('bad', !!bad); t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), bad ? 4200 : 2600);
}
export async function copy(text, msg = 'Copied') {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast(msg);
}

// ---------- network ----------
export function makeApi(onSignedOut) {
  return async function api(path, opt = {}) {
    const o = { credentials: 'same-origin', ...opt };
    if (opt.json !== undefined) { o.method = o.method || 'POST'; o.headers = { 'content-type': 'application/json' }; o.body = JSON.stringify(opt.json); }
    let r;
    try { r = await fetch(path, o); } catch { throw new Error('Cannot reach the server. Check the connection and try again.'); }
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && !opt.noAuthRedirect) { onSignedOut(); throw new Error('Please sign in again'); }
    if (!r.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  };
}

// ---------- formatting ----------
export const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('en-US'));
export const ago = (ms) => {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return s + ' s ago'; if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago';
};
const ampm = (t) => String(t).replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
export const when = (ms) => ampm(new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }));
export const clockTime = (ms, tz) => ampm(new Date(ms).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }));
export const t12 = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
export const h12 = (i) => `${i % 12 || 12} ${i < 12 ? 'AM' : 'PM'}`;
export const mb = (n) => (n == null ? '' : n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
export const niceDate = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
export const shortDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const weekday = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
export const todayIn = (tz) => new Date().toLocaleDateString('en-CA', { timeZone: tz });
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many || one + 's'}`;
export function delta(cur, prev, label) {
  if (!prev && !cur) return h('span', { class: 'muted' }, 'No plays ' + label);
  if (!prev) return h('span', { class: 'up' }, 'New ' + label);
  const p = Math.round(((cur - prev) / prev) * 100);
  return h('span', { class: p >= 0 ? 'up' : 'down' }, (p >= 0 ? '+' : '') + p + '% ' + label);
}

// ---------- ad wording (used by both apps) ----------
export function describeTargets(t, totalBuses) {
  if (!t || t.all) return 'All buses' + (totalBuses ? ` (${totalBuses})` : '');
  const parts = [...(t.regions || [])];
  if ((t.buses || []).length) parts.push(plural(t.buses.length, 'extra bus', 'extra buses'));
  return parts.join(', ') || 'No buses';
}
export function describeWhen(a) {
  const d = a.starts && a.ends ? `${niceDate(a.starts)} to ${niceDate(a.ends)}` : a.starts ? `From ${niceDate(a.starts)}` : a.ends ? `Until ${niceDate(a.ends)}` : 'Every day';
  return a.hours ? `${d}, ${t12(a.hours.from)} to ${t12(a.hours.to)}` : d;
}
export function statusInfo(a, today, portal) {
  if (a.status === 'pending') return { cls: 'warn', text: portal ? 'In review' : 'Needs review' };
  if (a.status === 'rejected') return { cls: 'bad', text: portal ? 'Changes needed' : 'Rejected' };
  if (a.status === 'processing') return { cls: 'warn', text: 'Preparing video' };
  if (a.status === 'paused') return { cls: 'off', text: 'Paused' };
  if (a.adv_status === 'suspended') return { cls: 'off', text: 'Advertiser paused' };
  if (a.ends && a.ends < today) return { cls: 'off', text: 'Ended' };
  if (a.starts && a.starts > today) return { cls: 'info', text: 'Scheduled' };
  return { cls: 'ok', text: 'Live' };
}
export const pill = (cls, text) => h('span', { class: 'pill ' + cls }, h('i'), text);
export const thumb = (a) => a.kind === 'video'
  ? h('video', { class: 'thumb', src: '/media/' + a.file + '#t=0.5', muted: true, preload: 'metadata', playsinline: true })
  : h('img', { class: 'thumb', src: '/media/' + a.file, alt: '', loading: 'lazy' });

// ---------- building blocks ----------
export const card = (...kids) => h('section', { class: 'card' }, ...kids);
export const cardHead = (title, sub, right) => h('div', { class: 'card-head' }, h('div', {}, h('h2', {}, title), sub && h('p', { class: 'muted' }, sub)), right);
export const pageHead = (title, sub, ...actions) => h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, title), sub && h('p', { class: 'sub' }, sub)), h('div', { class: 'actions' }, ...actions));
export const btn = (label, onclick, cls = '', attrs = {}) => h('button', { type: 'button', class: 'btn ' + cls, onclick, ...attrs }, label);
export const empty = (title, text, ...actions) => h('div', { class: 'empty' }, h('b', {}, title), text && h('p', {}, text), actions.length ? h('div', { class: 'actions center' }, ...actions) : null);
// Pages animate in once when opened; background refreshes do not replay the animation.
export function enter() { document.body.classList.add('entering'); clearTimeout(enter.t); enter.t = setTimeout(() => document.body.classList.remove('entering'), 1400); }
const entering = () => document.body.classList.contains('entering');
function countUp(el, text) {
  const m = /^([^\d]*)([\d,]+(?:\.\d+)?)(.*)$/.exec(String(text));
  if (!m || !entering() || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = text; return; }
  const target = parseFloat(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] || '').length, t0 = performance.now(), dur = 900;
  const step = (t) => { const k = Math.min(1, (t - t0) / dur), v = target * (1 - Math.pow(1 - k, 3));
    el.textContent = m[1] + (dec ? v.toFixed(dec) : Math.round(v).toLocaleString('en-US')) + m[3]; if (k < 1) requestAnimationFrame(step); };
  el.textContent = m[1] + '0' + m[3]; requestAnimationFrame(step);
}
export function kpi(label, value, sub, hint, hl) {
  const v = h('b', { class: 'kpi-v' }); countUp(v, value);
  return h('div', { class: 'kpi' + (hl ? ' hl' : '') }, h('span', { class: 'kpi-l' }, label, hint && h('span', { class: 'tip', tabindex: 0, 'data-tip': hint, 'aria-label': hint }, '?')),
    v, h('span', { class: 'kpi-s' }, sub || '\u00A0'));
}
export function chips(options, value, onChange) {
  const wrap = h('div', { class: 'chips-row', role: 'group' });
  const draw = (v) => clear(wrap, options.map((o) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(o.value === v),
    onclick: () => { draw(o.value); onChange(o.value); } }, o.label, o.count ? h('span', { class: 'count' }, o.count) : null)));
  draw(value); return wrap;
}
export function field(label, input, hint, id) {
  if (id) input.id = id;
  return h('div', { class: 'field' }, h('label', { for: id }, label), input, hint && h('div', { class: 'hint' }, hint));
}
export function select(options, value, attrs = {}) {
  const s = h('select', attrs, options.map((o) => h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label)));
  return s;
}
export const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ---------- charts (plain DOM, scale to any width) ----------
export function barChart(days, { label = 'plays', height = 168, today = false } = {}) {
  const max = Math.max(1, ...days.map((d) => d.n));
  const top = niceMax(max);
  const wrap = h('div', { class: 'bars', style: `--h:${height}px`, role: 'img', 'aria-label': `Bar chart of ${label} per day` });
  wrap.append(h('div', { class: 'bars-axis' }, h('span', {}, fmt(top)), h('span', {}, fmt(Math.round(top / 2))), h('span', {}, '0')));
  const plot = h('div', { class: 'bars-plot' });
  const step = days.length > 16 ? Math.ceil(days.length / 8) : days.length > 8 ? 2 : 1;
  const last = days.length - 1;
  days.forEach((d, i) => plot.append(h('div', { class: 'bar-col', 'aria-label': `${shortDay(d.day)}: ${fmt(d.n)} ${label}` },
    h('span', { class: 'bar-tip' }, `${shortDay(d.day)} · ${fmt(d.n)} ${label}`),
    h('div', { class: 'bar-track' }, h('div', { class: 'bar' + (d.n ? '' : ' zero') + (i === last && today ? ' today' : ''), style: `height:${Math.max(d.n ? 2 : 0, (d.n / top) * 100)}%;--i:${i}` })),
    h('span', { class: 'bar-x' }, i % step === 0 || i === last ? (i === last && today ? 'Today' : shortDay(d.day)) : ''))));
  wrap.append(plot);
  return wrap;
}
function niceMax(n) {
  const p = Math.pow(10, Math.floor(Math.log10(n))), m = n / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}
export function hourChart(hours) {
  const max = Math.max(1, ...hours);
  const wrap = h('div', { class: 'bars slim', style: '--h:120px', role: 'img', 'aria-label': 'Plays by hour of day' });
  const plot = h('div', { class: 'bars-plot' });
  hours.forEach((n, i) => plot.append(h('div', { class: 'bar-col', 'aria-label': `${h12(i)}: ${fmt(n)} plays` },
    h('span', { class: 'bar-tip' }, `${h12(i)} · ${fmt(n)} plays`),
    h('div', { class: 'bar-track' }, h('div', { class: 'bar' + (n ? '' : ' zero'), style: `height:${Math.max(n ? 3 : 0, (n / max) * 100)}%;--i:${i}` })),
    h('span', { class: 'bar-x' }, i % 3 === 0 ? `${i % 12 || 12}${i < 12 ? 'a' : 'p'}` : ''))));
  wrap.append(plot); return wrap;
}
export function hbars(items, { format = fmt, emptyText = 'Nothing yet' } = {}) {
  if (!items.length) return h('p', { class: 'muted pad-s' }, emptyText);
  const max = Math.max(1, ...items.map((i) => i.value));
  return h('div', { class: 'hbars' }, items.map((i) => h('div', { class: 'hbar' },
    h('div', { class: 'hbar-top' }, h('span', { class: 'hbar-l', title: i.label }, i.label, i.sub && h('span', { class: 'muted' }, ' ' + i.sub)), h('b', {}, format(i.value))),
    h('div', { class: 'hbar-track' }, h('div', { class: 'hbar-fill', style: `width:${Math.max(i.value ? 2 : 0, (i.value / max) * 100)}%` })))));
}

// ---------- dialogs ----------
export function modal(title, content, { wide = false, footer = null, onClose } = {}) {
  const prev = document.activeElement;
  const close = () => { document.removeEventListener('keydown', key); ov.remove(); document.body.classList.remove('lock'); if (prev && prev.focus) prev.focus(); onClose && onClose(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  const body = h('div', { class: 'dlg-body' }, content);
  const foot = h('div', { class: 'dlg-foot' }, footer);
  const dlg = h('div', { class: 'dlg' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'dlg-head' }, h('h2', {}, title), h('button', { class: 'x', type: 'button', 'aria-label': 'Close', onclick: close }, '×')), body, footer ? foot : null);
  const ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) close(); } }, dlg);
  document.body.append(ov); document.body.classList.add('lock'); document.addEventListener('keydown', key);
  setTimeout(() => (dlg.querySelector('input:not([type=hidden]),select,textarea') || dlg.querySelector('.x')).focus(), 30);
  return { close, body, foot, el: dlg };
}
export function confirmBox(title, message, { ok = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const m = modal(title, h('p', {}, message), { onClose: () => finish(false),
      footer: [btn('Cancel', () => m.close()), btn(ok, () => { finish(true); m.close(); }, danger ? 'danger-solid' : 'primary')] });
  });
}
export function download(url) { const a = h('a', { href: url }); document.body.append(a); a.click(); a.remove(); }
export function qs(obj) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v != null && v !== '' && v !== 'all') p.set(k, v);
  const s = p.toString(); return s ? '?' + s : '';
}
export function parseHash() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { path: path || '', params: Object.fromEntries(new URLSearchParams(query)) };
}

// Upload with a progress callback (fetch cannot report upload progress).
export function postForm(url, fd, onProgress, onSignedOut) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url); x.withCredentials = true;
    x.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100)); };
    x.onerror = () => reject(new Error('Upload failed. Check the connection and try again.'));
    x.onload = () => {
      let d = {}; try { d = JSON.parse(x.responseText); } catch { /* not json */ }
      if (x.status === 401) { onSignedOut && onSignedOut(); return reject(new Error('Please sign in again')); }
      x.status >= 200 && x.status < 300 ? resolve(d) : reject(new Error(d.error || 'Upload failed'));
    };
    x.send(fd);
  });
}
// Reads width/height of a chosen image or video so we can warn about cropping.
export function mediaSize(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file), isVid = file.type.startsWith('video');
    const el = document.createElement(isVid ? 'video' : 'img');
    const done = (w, hh) => { URL.revokeObjectURL(url); resolve(w && hh ? { w, h: hh } : null); };
    if (isVid) { el.preload = 'metadata'; el.onloadedmetadata = () => done(el.videoWidth, el.videoHeight); }
    else el.onload = () => done(el.naturalWidth, el.naturalHeight);
    el.onerror = () => done(0, 0); el.src = url;
  });
}

export const avg = (total, days) => { const v = total / Math.max(1, days); return v < 10 ? v.toFixed(1) : fmt(Math.round(v)); };

// Line icons for navigation (24px grid, stroke only).
const ICONS = {
  overview: 'M4 13h6V4H4zM14 20h6V11h-6zM4 20h6v-3H4zM14 7h6V4h-6z',
  ads: 'M3 5h18v12H3zM8 21h8M12 17v4',
  advertisers: 'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  fleet: 'M4 16V6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v10M4 16h16v2a1 1 0 0 1-1 1h-1M4 16v2a1 1 0 0 0 1 1h1M7 19v2M17 19v2M4 10h16M8 13.5h.01M16 13.5h.01',
  screens: 'M2 4h20v13H2zM6 21h12M9 8h6M9 12h3',
  reports: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
  dashboard: 'M4 13h6V4H4zM14 20h6V11h-6zM4 20h6v-3H4zM14 7h6V4h-6z',
  account: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name] || ''); svg.append(p); return svg;
}
export const logo = (cls = 'logo') => h('img', { class: cls, src: '/assets/logo.png', alt: 'NCG Express' });

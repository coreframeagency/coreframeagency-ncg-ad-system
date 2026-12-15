// NCG Express admin panel. Plain ES modules, no build step.
import { avg, h, clear, toast, copy, makeApi, fmt, ago, when, mb, niceDate, shortDay, todayIn, addDays, plural, delta, describeTargets, describeWhen,
  statusInfo, pill, thumb, card, cardHead, pageHead, btn, empty, kpi, chips, field, select, debounce, barChart, hourChart, hbars, modal,
  confirmBox, download, qs, parseHash, enter, icon, logo, clockTime } from './ui.js';
import { openAdForm } from './adform.js';

const app = document.getElementById('app');
let me = null, timer = null, shellMain = null, badgeTimer = null;
const api = makeApi(() => { me = null; stopAll(); renderLogin(); });
const stop = () => { clearInterval(timer); timer = null; };
const stopAll = () => { stop(); clearInterval(badgeTimer); badgeTimer = null; };
const today = () => todayIn(me.tz);
const base = () => (me && me.base) || location.origin;
const playerUrl = (b, extra = '') => `${base()}/player?bus=${encodeURIComponent(b.id)}&token=${b.token}${extra}`;
const portalUrl = () => `${base()}/portal`;
const groupsOf = (fleet) => {
  const m = new Map();
  for (const b of fleet) { if (!m.has(b.group)) m.set(b.group, []); m.get(b.group).push({ id: b.id, route: b.route }); }
  return [...m].map(([name, buses]) => ({ name, buses })).sort((a, b) => a.name.localeCompare(b.name));
};
// Each page renders into its own container; a page that finishes loading after you have moved on is dropped,
// so a slow page can never draw over the one you opened, or take over its refresh timer.
let routeSeq = 0;
const current = (root) => Number(root.dataset.seq) === routeSeq;
const poll = (fn, ms, root) => { if (root && !current(root)) return; stop(); timer = setInterval(() => { if (root && !current(root)) return; if (!document.hidden && !document.querySelector('.overlay')) fn().catch(() => {}); }, ms); };

// ---------- login ----------
function renderLogin() {
  const err = h('p', { class: 'err', role: 'alert' });
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true });
  const form = h('form', { class: 'login', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try { await api('/api/login', { json: { password: pw.value }, noAuthRedirect: true }); await boot(); } catch (x) { err.textContent = x.message; }
  } },
    logo(), h('div', { class: 'road' }, h('i')), h('h1', {}, 'Ad control'), h('p', { class: 'sub' }, 'Sign in to manage the screens on every NCG Express bus.'),
    field('Password', pw, null, 'pw'), err, h('button', { class: 'btn primary', type: 'submit' }, 'Sign in'),
    h('p', { class: 'hint', style: 'margin-top:16px;text-align:center' }, 'Advertiser? ', h('a', { href: '/portal' }, 'Go to the advertiser portal')));
  clear(app, h('div', { class: 'login-wrap' }, form)); pw.focus();
}

// ---------- shell ----------
const NAV = [['overview', 'Overview'], ['ads', 'Ads'], ['advertisers', 'Advertisers'], ['fleet', 'Fleet'], ['screens', 'Screens'], ['reports', 'Reports'], ['help', 'Help']];
const badgeEls = {};
function renderShell() {
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, NAV.map(([k, label]) => {
    const b = h('span', { class: 'badge', style: 'display:none' }); badgeEls[k] = b;
    return h('a', { href: '#/' + k, 'data-nav': k }, icon(k), h('span', { class: 'lbl' }, label), b);
  }));
  shellMain = h('main', { id: 'main' });
  const banner = me.defaultPassword ? h('div', { class: 'banner' }, 'The admin password is still the default. Set ADMIN_PASSWORD on the server before sharing this link.') : null;
  clear(app, h('div', { class: 'shell' },
    h('aside', { class: 'side' }, h('div', { class: 'brand' }, logo(''), h('small', {}, 'Ad control')), nav,
      h('div', { class: 'foot' }, h('span', { class: 'live-dot' }, h('i'), 'Live'), h('button', { class: 'btn small', type: 'button', onclick: async () => { await api('/api/logout', { method: 'POST', noAuthRedirect: true }); me = null; stopAll(); renderLogin(); } }, 'Sign out'))),
    h('div', { class: 'content' }, banner, shellMain)));
  refreshBadges(); clearInterval(badgeTimer); badgeTimer = setInterval(refreshBadges, 30000);
}
async function refreshBadges() {
  try {
    const b = await api('/api/badges');
    const set = (k, n, bad) => { const el = badgeEls[k]; if (!el) return; el.style.display = n ? '' : 'none'; el.textContent = n; el.classList.toggle('bad', !!bad); el.title = k === 'ads' ? `${n} waiting for review` : `${n} buses silent for 6 hours or more`; };
    set('ads', b.pending); set('fleet', b.pairs || b.offline, !b.pairs);
    if (b.pairs && badgeEls.fleet) badgeEls.fleet.title = `${b.pairs} screen${b.pairs > 1 ? 's' : ''} waiting to be paired`;
    set('screens', b.notice ? '!' : 0); if (badgeEls.screens) badgeEls.screens.title = 'A notice is on the bus screens now';
  } catch { /* shown elsewhere */ }
}

// ---------- router ----------
const views = { overview: viewOverview, ads: viewAds, advertisers: viewAdvertisers, fleet: viewFleet, screens: viewScreens, reports: viewReports, help: viewHelp };
async function route() {
  if (!me) return;
  stop(); refreshBadges();
  const { path, params } = parseHash();
  const key = views[path] ? path : 'overview';
  if (!path) { location.replace('#/overview'); return; }
  document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === key ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const my = ++routeSeq, host = h('div', { class: 'page', 'data-seq': my });
  clear(shellMain, h('div', { class: 'skeleton', style: 'height:56px;width:40%' }), h('div', { class: 'skeleton' }), h('div', { class: 'skeleton', style: 'height:240px' }));
  window.scrollTo(0, 0);
  enter();
  try { await views[key](host, params); } catch (e) { if (me && my === routeSeq) clear(host, empty('Could not load this page', e.message, btn('Try again', route, 'primary'))); }
  if (my !== routeSeq) return;
  enter(); clear(shellMain, host);
  document.title = 'NCG Express · ' + NAV.find(([k]) => k === key)[1];
}
window.addEventListener('hashchange', route);

async function boot() {
  try { me = await api('/api/me', { noAuthRedirect: true }); } catch { renderLogin(); return; }
  renderShell(); route();
}

// =====================================================================
// OVERVIEW
// =====================================================================
async function viewOverview(root) {
  const draw = async () => {
    const o = await api('/api/overview');
    const steps = [
      ['Add your buses', 'Each bus gets its own player link.', o.buses.total > 0, ['Add buses', () => { location.hash = '#/fleet'; }]],
      ['Add an advertiser', 'The business that pays for the ad. They can also sign in to their own portal.', o.advertisers > 0, ['Add advertiser', () => { location.hash = '#/advertisers'; }]],
      ['Upload the first ad', 'Pick the buses, the dates and the hours. It goes live straight away.', o.ads.total > 0, ['New ad', () => newAd()]],
      ['Open the player on a bus', 'Open the bus link on the Android box. It downloads the ads and starts playing.', o.buses.online > 0 || o.buses.total - o.buses.never > 0, ['Open Fleet', () => { location.hash = '#/fleet'; }]],
    ];
    const setup = steps.some((s) => !s[2]);
    const alerts = o.alerts;
    const p = o.plays;
    clear(root,
      pageHead(h('span', {}, h('span', { class: 'eyebrow' }, new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: me.tz })), 'Good ' + greet()), 'Here is what is playing across the NCG Express fleet right now.',
        btn('New ad', () => newAd(), 'primary')),
      setup ? card(cardHead('Get started', 'Four steps to your first ad on a bus screen.'),
        h('ol', { class: 'steps' }, steps.map(([t, d, done, [lbl, fn]], i) => h('li', { class: done ? 'done' : '' }, h('span', { class: 'n' }, done ? '✓' : i + 1),
          h('div', { class: 't' }, h('b', {}, t), h('div', { class: 'muted' }, d)), done ? null : btn(lbl, fn, 'small'))))) : null,
      card(cardHead(alerts.length ? 'Needs attention' : 'All clear', alerts.length ? null : 'Every bus that should be online is online, and nothing is waiting for review.'),
        alerts.length ? h('ul', { class: 'alerts' }, alerts.map((a) => h('li', {}, h('span', { class: 'dot ' + a.level }), h('span', { class: 't' }, a.text),
          a.go ? h('a', { class: 'btn small', href: a.go }, 'Open') : null))) : null),
      h('div', { class: 'grid g4' },
        kpi('Plays today', fmt(p.today), delta(p.today, p.yesterday, 'vs yesterday'), 'One play = one ad shown once on one bus screen.', true),
        kpi('Plays, last 7 days', fmt(p.last7), delta(p.last7, p.prev7, 'vs the week before')),
        kpi('Buses online', `${o.buses.online} of ${o.buses.total}`, o.buses.outOfSync ? `${o.buses.outOfSync} still downloading` : o.buses.never ? `${o.buses.never} never connected` : 'All up to date'),
        kpi('Live ads', fmt(o.ads.live), o.ads.pending ? `${o.ads.pending} waiting for review` : `${o.ads.paused} paused`)),
      card(cardHead('Plays per day', 'Last 14 days, all advertisers'), barChart(o.days, { today: true })),
      h('div', { class: 'grid g2' },
        card(cardHead('Top ads this week'), hbars(o.topAds.map((a) => ({ label: a.title, sub: a.advertiser, value: a.plays })), { emptyText: 'No plays yet this week.' })),
        card(cardHead('Plays by route group', 'Last 7 days'), hbars(o.regions.map((r) => ({ label: r.region, sub: plural(r.buses, 'bus', 'buses'), value: r.plays })), { emptyText: 'No plays yet this week.' }))),
      h('div', { class: 'grid g2' },
        card(cardHead('Plays by hour', 'Today'), hourChart(o.hours)),
        card(cardHead('Recent activity'), o.activity.length ? h('ul', { class: 'feed' }, o.activity.map((a) => h('li', {}, h('span', {}, h('b', {}, a.who === 'admin' ? 'Admin' : a.who.replace('advertiser:', '')), ' ' + a.what.charAt(0).toLowerCase() + a.what.slice(1)), h('span', { class: 'when' }, ago(a.at))))) : h('p', { class: 'muted pad-s' }, 'Nothing yet.'))));
  };
  await draw(); poll(draw, 20000, root);
}

function greet() { const hr = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: me.tz })); return hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : 'evening'; }
async function newAd(opts = {}) {
  const [{ buses }, { advertisers }] = await Promise.all([api('/api/fleet'), api('/api/advertisers')]);
  openAdForm({ api, groups: groupsOf(buses), advertisers, maxMb: me.maxMb, tz: me.tz, onSignedOut: () => { me = null; renderLogin(); },
    onSaved: () => { refreshBadges(); route(); }, ...opts });
}

// =====================================================================
// ADS
// =====================================================================
async function viewAds(root, params) {
  let ads = [], advertisers = [], fleet = [];
  const f = { status: params.status || 'all', adv: params.advertiser || 'all', q: '' };
  const tableBox = h('div');
  const chipBox = h('div'), advBox = h('div', { style: 'display:contents' });
  const load = async () => {
    [{ ads }, { advertisers }, { buses: fleet }] = await Promise.all([api('/api/ads'), api('/api/advertisers'), api('/api/fleet')]);
  };
  const counts = () => ({ all: ads.length, pending: ads.filter((a) => a.status === 'pending').length, live: ads.filter((a) => a.status === 'live' || a.status === 'processing').length,
    paused: ads.filter((a) => a.status === 'paused').length, rejected: ads.filter((a) => a.status === 'rejected').length });
  const drawChips = () => { const c = counts();
    clear(chipBox, chips([{ value: 'all', label: 'All' }, { value: 'pending', label: 'Needs review', count: c.pending }, { value: 'live', label: 'Live' }, { value: 'paused', label: 'Paused' }, { value: 'rejected', label: 'Rejected' }].map((o) => ({ ...o, label: o.label + (o.value !== 'pending' && c[o.value] != null ? ` ${c[o.value]}` : '') })), f.status, (v) => { f.status = v; drawTable(); })); };
  const visible = () => ads.filter((a) => (f.status === 'all' || a.status === f.status || (f.status === 'live' && a.status === 'processing'))
    && (f.adv === 'all' || String(a.advertiser_id) === String(f.adv))
    && (!f.q || (a.title + ' ' + a.advertiser).toLowerCase().includes(f.q.toLowerCase())));
  function drawTable() {
    const list = visible(), t = today();
    if (!list.length) {
      clear(tableBox, card(ads.length ? empty('No ads match', 'Try a different filter.', btn('Show all ads', () => { f.status = 'all'; f.adv = 'all'; f.q = ''; render(); })) :
        empty('No ads yet', 'Upload a picture or video and choose which buses show it.', btn('New ad', () => newAd(), 'primary')))); return;
    }
    clear(tableBox, card(h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ['', 'Ad', 'Plays on', 'When', 'Status', 'Plays 24 h', 'Total plays', ''].map((x, i) => h('th', { class: i >= 5 && i < 7 ? 'num' : '' }, x)))),
      h('tbody', {}, list.map((a) => { const s = statusInfo(a, t);
        return h('tr', { class: 'click', onclick: (e) => { if (!e.target.closest('button,a')) openAd(a); } },
          h('td', {}, thumb(a)),
          h('td', {}, h('b', {}, a.title), h('div', { class: 'sub2' }, a.advertiser, ' · ', a.kind === 'video' ? 'video' : 'picture', a.duration ? ` · ${a.duration} s` : '', ' · ', mb(a.bytes), a.source === 'advertiser' ? ' · from portal' : '')),
          h('td', {}, describeTargets(a.targets, fleet.length)),
          h('td', {}, describeWhen(a)),
          h('td', {}, pill(s.cls, s.text)),
          h('td', { class: 'num' }, fmt(a.plays24h)), h('td', { class: 'num' }, fmt(a.plays)),
          h('td', { class: 'acts' }, a.status === 'pending' ? btn('Review', () => openAd(a), 'small primary') : btn('Details', () => openAd(a), 'small')));
      }))))));
  }
  function render() {
    clear(root, pageHead('Ads', 'Everything that plays, or is waiting to play, on the buses.', btn('New ad', () => newAd(), 'primary')),
      h('div', { class: 'toolbar' }, chipBox, h('div', { class: 'grow' }),
        h('input', { type: 'search', placeholder: 'Search ads', 'aria-label': 'Search ads', value: f.q, oninput: debounce((e) => { f.q = e.target.value; drawTable(); }) }),
        select([{ value: 'all', label: 'All advertisers' }, ...advertisers.map((a) => ({ value: a.id, label: a.name }))], f.adv, { 'aria-label': 'Filter by advertiser', onchange: (e) => { f.adv = e.target.value; drawTable(); } })),
      tableBox);
    drawChips(); drawTable();
  }
  const refreshData = async () => { await load(); drawChips(); drawTable(); refreshBadges(); };

  function openAd(a) {
    const t = today(), s = statusInfo(a, t);
    const media = a.kind === 'video' ? h('video', { class: 'preview', style: 'max-width:100%;width:100%;max-height:360px', src: '/media/' + a.file, controls: true, muted: true, preload: 'metadata' })
      : h('img', { class: 'preview', style: 'max-width:100%;width:100%;max-height:360px;object-fit:contain', src: '/media/' + a.file, alt: a.title });
    const chartBox = h('div', { class: 'muted' }, 'Loading numbers…');
    const kv = h('dl', { class: 'kv' },
      h('dt', {}, 'Advertiser'), h('dd', {}, a.advertiser), h('dt', {}, 'Status'), h('dd', {}, pill(s.cls, s.text)),
      h('dt', {}, 'Plays on'), h('dd', {}, describeTargets(a.targets, fleet.length)), h('dt', {}, 'When'), h('dd', {}, describeWhen(a)),
      h('dt', {}, 'Length'), h('dd', {}, a.duration ? a.duration + ' seconds' : 'Video length'), h('dt', {}, 'File'), h('dd', {}, `${a.kind === 'video' ? 'Video' : 'Picture'}, ${mb(a.bytes)}`),
      h('dt', {}, 'Added'), h('dd', {}, when(a.created) + (a.source === 'advertiser' ? ' (submitted by the advertiser)' : '')),
      a.req_note ? [h('dt', {}, 'Their message'), h('dd', {}, a.req_note)] : null,
      a.note ? [h('dt', {}, a.status === 'rejected' ? 'Reason given' : 'Note'), h('dd', {}, a.note)] : null);
    const rejectBox = h('div', { style: 'display:none;margin-top:16px' }, field('Tell the advertiser what to change', h('textarea', { id: 'rej', maxlength: 300, placeholder: 'For example: the phone number is cut off at the bottom. Please leave more space around the edges.' })),
      h('p', { class: 'err', id: 'rej-err' }));
    const act = async (fn, msg) => { try { await fn(); toast(msg); m.close(); refreshData(); } catch (e) { toast(e.message, true); } };
    const patch = (json) => api(`/api/ads/${a.id}`, { method: 'PATCH', json });
    const buttons = [];
    if (a.status === 'pending') {
      const rejectGo = btn('Send rejection', async () => {
        const note = rejectBox.querySelector('textarea').value.trim();
        if (!note) { rejectBox.querySelector('#rej-err').textContent = 'Write a short reason so they know what to fix.'; return; }
        act(() => patch({ status: 'rejected', note }), 'Rejected. The advertiser can see your note.');
      }, 'danger-solid'); rejectGo.style.display = 'none';
      buttons.push(btn('Reject…', () => { rejectBox.style.display = ''; rejectGo.style.display = ''; rejectBox.querySelector('textarea').focus(); }, 'danger'), rejectGo,
        btn('Edit', () => { m.close(); editAd(a); }), btn('Approve and publish', () => act(() => patch({ status: 'live' }), 'Approved. It will reach the buses within a minute.'), 'primary'));
    } else {
      buttons.push(btn('Delete', async () => { if (await confirmBox('Delete this ad?', `"${a.title}" stops playing and the file is removed. Past plays stay in the reports.`, { ok: 'Delete ad', danger: true })) act(() => api(`/api/ads/${a.id}`, { method: 'DELETE' }), 'Ad deleted'); }, 'danger'),
        btn('Edit', () => { m.close(); editAd(a); }));
      if (a.status === 'live') buttons.push(btn('Pause', () => act(() => patch({ status: 'paused' }), 'Paused. Buses drop it within a minute.')));
      if (a.status === 'paused' || a.status === 'rejected') buttons.push(btn(a.status === 'rejected' ? 'Approve anyway' : 'Resume', () => act(() => patch({ status: 'live' }), 'Live again'), 'primary'));
    }
    const m = modal(a.title, h('div', {}, a.status === 'rejected' ? h('div', { class: 'note bad' }, 'Rejected. ', a.note || '') : null, media, h('div', { style: 'height:16px' }), kv, rejectBox,
      h('h2', { style: 'margin:24px 0 8px' }, 'Performance'), chartBox), { wide: true, footer: buttons });
    if (a.plays || a.status === 'live') api(`/api/report?ad=${a.id}&from=${addDays(t, -13)}&to=${t}`).then((r) => {
      clear(chartBox, h('div', { class: 'row', style: 'margin-bottom:8px' }, kpi('Plays, 14 days', fmt(r.total)), kpi('Buses reached', fmt(r.busesReached), `of ${describeTargets(a.targets, fleet.length).toLowerCase()}`)),
        barChart(r.days), r.regions.length ? h('div', {}, h('h2', { style: 'margin:8px 0' }, 'Where it played'), hbars(r.regions.map((x) => ({ label: x.region, sub: plural(x.buses, 'bus', 'buses'), value: x.plays })))) : null);
    }).catch(() => clear(chartBox, 'Numbers are not available right now.'));
    else clear(chartBox, 'No plays yet.');
  }
  function editAd(a) {
    openAdForm({ api, ad: a, groups: groupsOf(fleet), advertisers, maxMb: me.maxMb, tz: me.tz, onSignedOut: () => { me = null; renderLogin(); }, onSaved: refreshData });
  }
  await load(); render();
  window.__openNewAd = () => newAd({ onSaved: refreshData });
  poll(refreshData, 10000, root);
  if (params.new) newAd({ defaultAdvertiser: params.advertiser, onSaved: refreshData });
}

// =====================================================================
// ADVERTISERS
// =====================================================================
async function viewAdvertisers(root) {
  let list = [], q = '';
  const tableBox = h('div');
  const load = async () => { ({ advertisers: list } = await api('/api/advertisers')); };
  function draw() {
    const rows = list.filter((a) => !q || (a.name + ' ' + (a.email || '') + ' ' + (a.contact || '')).toLowerCase().includes(q.toLowerCase()));
    if (!rows.length) { clear(tableBox, card(list.length ? empty('No match', 'Try a different search.') : empty('No advertisers yet', 'Add the businesses that advertise on your buses. Each one can sign in to see their own plays.', btn('Add advertiser', () => advForm(), 'primary')))); return; }
    clear(tableBox, card(h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Advertiser', 'Sign-in', 'Status', 'Ads', 'Plays, 7 days', 'Last sign-in', ''].map((x, i) => h('th', { class: i === 4 ? 'num' : '' }, x)))),
      h('tbody', {}, rows.map((a) => h('tr', {},
        h('td', {}, h('b', {}, a.name), h('div', { class: 'sub2' }, [a.contact, a.phone].filter(Boolean).join(' · ') || ' ')),
        h('td', {}, a.email ? [a.email, h('div', { class: 'sub2' }, a.hasPassword ? 'Can sign in' : 'No password yet')] : h('span', { class: 'muted' }, 'No portal access')),
        h('td', {}, a.status === 'active' ? pill('ok', 'Active') : pill('off', 'Suspended')),
        h('td', {}, h('a', { href: `#/ads?advertiser=${a.id}` }, plural(a.ads, 'ad')), a.live ? h('div', { class: 'sub2' }, `${a.live} live`) : null, a.pending ? h('div', { class: 'sub2', style: 'color:var(--warn)' }, `${a.pending} to review`) : null),
        h('td', { class: 'num' }, fmt(a.plays7d)),
        h('td', {}, a.lastLogin ? ago(a.lastLogin) : h('span', { class: 'muted' }, 'Never')),
        h('td', { class: 'acts' }, btn('Add ad', () => newAd({ defaultAdvertiser: a.id, onSaved: load_draw }), 'small'), btn('Manage', () => manage(a), 'small')))))))));
  }
  const load_draw = async () => { await load(); draw(); };
  function showCreds(a, temp, intro) {
    const text = `Hello ${a.contact || a.name},\n\nYour NCG Express advertiser portal is ready. You can see where and when your ads play on our buses.\n\nSign in: ${portalUrl()}\nEmail: ${a.email}\nTemporary password: ${temp}\n\nPlease change the password after you sign in.`;
    const m = modal('Sign-in details', h('div', {}, h('p', {}, intro), h('div', { class: 'cred' }, text), h('p', { class: 'hint' }, 'The password is shown only now. If it is lost, reset it from Manage and a new one is created.')),
      { footer: [btn('Done', () => m.close()), btn('Copy message', () => copy(text, 'Message copied'), 'primary')] });
  }
  function advForm(a) {
    const edit = !!a, err = h('p', { class: 'err', role: 'alert' });
    const name = h('input', { type: 'text', id: 'a-name', maxlength: 80, value: a ? a.name : '' }), contact = h('input', { type: 'text', id: 'a-contact', maxlength: 80, value: a ? a.contact || '' : '' });
    const email = h('input', { type: 'email', id: 'a-email', maxlength: 120, value: a ? a.email || '' : '' }), phone = h('input', { type: 'text', id: 'a-phone', maxlength: 30, value: a ? a.phone || '' : '' });
    const save = btn(edit ? 'Save' : 'Add advertiser', async () => {
      err.textContent = ''; save.disabled = true;
      try {
        const json = { name: name.value, contact: contact.value, email: email.value, phone: phone.value };
        const r = edit ? await api(`/api/advertisers/${a.id}`, { method: 'PATCH', json }) : await api('/api/advertisers', { json });
        m.close(); await load_draw();
        if (r.tempPassword) showCreds({ name: name.value, contact: contact.value, email: email.value.toLowerCase() }, r.tempPassword, 'Portal access is ready. Send these details to the advertiser.');
        else toast(edit ? 'Saved' : 'Advertiser added');
      } catch (e) { err.textContent = e.message; save.disabled = false; }
    }, 'primary');
    const m = modal(edit ? 'Edit advertiser' : 'Add advertiser', h('div', {}, field('Business name', name), h('div', { class: 'row' }, field('Contact person', contact), field('Phone', phone)),
      field('Email', email, 'Add an email so they can sign in to the advertiser portal. Leave it empty if they will not use the portal.'), err), { footer: [btn('Cancel', () => m.close()), save] });
  }
  function manage(a) {
    const act = async (fn, msg) => { try { const r = await fn(); m.close(); await load_draw(); if (msg) toast(msg); return r; } catch (e) { toast(e.message, true); } };
    const buttons = [
      btn('Delete', async () => { if (await confirmBox('Delete advertiser?', `${a.name} is removed. This only works when they have no ads.`, { ok: 'Delete', danger: true })) act(() => api(`/api/advertisers/${a.id}`, { method: 'DELETE' }), 'Advertiser deleted'); }, 'danger'),
      btn('Edit details', () => { m.close(); advForm(a); }),
      a.status === 'active'
        ? btn('Suspend', async () => { if (await confirmBox('Suspend this advertiser?', `${a.name} cannot sign in and all their ads stop playing within a minute. Nothing is deleted.`, { ok: 'Suspend' })) act(() => api(`/api/advertisers/${a.id}`, { method: 'PATCH', json: { status: 'suspended' } }), 'Suspended'); })
        : btn('Reactivate', () => act(() => api(`/api/advertisers/${a.id}`, { method: 'PATCH', json: { status: 'active' } }), 'Reactivated'), 'primary')];
    if (a.email) buttons.splice(2, 0, btn(a.hasPassword ? 'Reset password' : 'Create password', async () => {
      const r = await act(() => api(`/api/advertisers/${a.id}`, { method: 'PATCH', json: { resetPassword: true } }));
      if (r && r.tempPassword) showCreds(a, r.tempPassword, 'A new password was created. The old one no longer works.');
    }));
    const m = modal(a.name, h('dl', { class: 'kv' }, h('dt', {}, 'Contact'), h('dd', {}, a.contact || '–'), h('dt', {}, 'Phone'), h('dd', {}, a.phone || '–'), h('dt', {}, 'Email'), h('dd', {}, a.email || 'No portal access'),
      h('dt', {}, 'Status'), h('dd', {}, a.status === 'active' ? 'Active' : 'Suspended'), h('dt', {}, 'Ads'), h('dd', {}, `${a.ads} total, ${a.live} live`), h('dt', {}, 'Joined'), h('dd', {}, when(a.created))), { footer: buttons });
  }
  clear(root, pageHead('Advertisers', 'The businesses that advertise. Give them portal access so they can see their own results.', btn('Add advertiser', () => advForm(), 'primary')),
    h('div', { class: 'toolbar' }, h('input', { type: 'search', placeholder: 'Search advertisers', 'aria-label': 'Search advertisers', oninput: debounce((e) => { q = e.target.value; draw(); }) }), h('div', { class: 'grow' }),
      h('span', { class: 'muted' }, 'Portal address: ', h('a', { href: '/portal', target: '_blank', rel: 'noopener' }, portalUrl()), ' ', h('button', { class: 'link', type: 'button', onclick: () => copy(portalUrl(), 'Portal link copied') }, 'Copy'))),
    tableBox);
  await load(); draw();
}

// =====================================================================
// FLEET
// =====================================================================
async function viewFleet(root, params) {
  let fleet = [];
  const f = { show: params.show || 'all', group: 'all', q: '' };
  const tableBox = h('div'), chipBox = h('div'), groupBox = h('div', { style: 'display:contents' }), kpiBox = h('div');
  const load = async () => { ({ buses: fleet } = await api('/api/fleet')); };
  const isOffline = (b) => !b.online;
  const vis = () => fleet.filter((b) => (f.group === 'all' || b.group === f.group)
    && (f.show === 'all' || (f.show === 'online' && b.online) || (f.show === 'offline' && isOffline(b)) || (f.show === 'sync' && b.online && !b.synced))
    && (!f.q || (b.id + ' ' + (b.route || '')).toLowerCase().includes(f.q.toLowerCase())));
  function drawTop() {
    const on = fleet.filter((b) => b.online).length, sy = fleet.filter((b) => b.online && b.synced).length, never = fleet.filter((b) => !b.seen).length;
    clear(kpiBox, h('div', { class: 'grid g4' }, kpi('Buses', fmt(fleet.length)), kpi('Online now', fmt(on), fleet.length ? `${fleet.length - on} offline` : ''),
      kpi('Up to date', fmt(sy), on - sy ? `${on - sy} downloading` : 'Latest ads on every online bus', 'A bus is up to date when it holds every ad it should play.'), kpi('Never connected', fmt(never), never ? 'Open the player link on these' : '')));
    clear(chipBox, chips([{ value: 'all', label: 'All' }, { value: 'online', label: 'Online' }, { value: 'offline', label: 'Offline' }, { value: 'sync', label: 'Downloading' }], f.show, (v) => { f.show = v; drawTable(); }));
  }
  function drawTable() {
    const list = vis();
    if (!fleet.length) { clear(tableBox, card(empty('No buses yet', 'Add a bus, then open its player link on the Android box in that bus.', btn('Add a bus', addBus, 'primary'), btn('Add many', addMany)))); return; }
    if (!list.length) { clear(tableBox, card(empty('No buses match', 'Try a different filter.'))); return; }
    clear(tableBox, card(h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Bus', 'Route', 'Status', 'Ads on the bus', 'Now playing', 'Plays 24 h', ''].map((x, i) => h('th', { class: i === 5 ? 'num' : '' }, x)))),
      h('tbody', {}, list.map((b) => h('tr', {},
        h('td', {}, h('b', {}, b.id)),
        h('td', {}, b.route || h('span', { class: 'muted' }, 'No route'), h('div', { class: 'sub2' }, b.group)),
        h('td', {}, b.online ? pill('ok live', 'Online') : b.seen ? pill('bad', 'Offline') : pill('off', 'Never connected'), h('div', { class: 'sub2' }, b.seen ? 'Seen ' + ago(b.seen) : ' ')),
        h('td', {}, !b.seen ? h('span', { class: 'muted' }, '–') : b.synced ? pill('ok', b.items ? `${plural(b.items, 'ad')} ready` : 'Nothing to play') : pill(b.online ? 'warn busy' : 'warn', b.online ? `Downloading ${b.cached}/${b.total || b.items}` : 'Out of date')),
        h('td', {}, b.now || h('span', { class: 'muted' }, b.online ? 'Nothing right now' : '–')),
        h('td', { class: 'num' }, fmt(b.plays24h)),
        h('td', { class: 'acts' }, btn('Copy link', () => copy(playerUrl(b), `Link for ${b.id} copied`), 'small'), btn('Preview', () => window.open(playerUrl(b, '&preview&debug'), '_blank', 'noopener'), 'small'), btn('Edit', () => editBus(b), 'small')))))))));
  }
  function addBus() {
    const err = h('p', { class: 'err', role: 'alert' }), id = h('input', { type: 'text', id: 'b-id', maxlength: 24, placeholder: 'NG 8247' }),
      route = h('input', { type: 'text', id: 'b-route', maxlength: 80, placeholder: 'Colombo to Jaffna' }), grp = h('input', { type: 'text', id: 'b-group', maxlength: 40, placeholder: 'Jaffna', list: 'groups' });
    const save = btn('Add bus', async () => { err.textContent = ''; try { await api('/api/buses', { json: { id: id.value, route: route.value, region: grp.value } }); m.close(); toast('Bus added'); await load(); drawTop(); drawTable(); } catch (e) { err.textContent = e.message; } }, 'primary');
    const m = modal('Add a bus', h('div', {}, field('Bus number', id, 'Use the number on the plate, for example NG 8247.'), field('Route', route), field('Route group', grp, 'Used to pick where ads play, for example Jaffna or Passara. Buses with the same group are targeted together.'), groupList(), err), { footer: [btn('Cancel', () => m.close()), save] });
  }
  const groupList = () => h('datalist', { id: 'groups' }, groupsOf(fleet).map((g) => h('option', { value: g.name })));
  function addMany() {
    const ta = h('textarea', { id: 'bulk', style: 'min-height:160px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px', placeholder: 'NG 8247, Soysapura to Jaffna, Jaffna\nNG 8243, Jaffna to Soysapura, Jaffna' }), out = h('div');
    const save = btn('Add buses', async () => { save.disabled = true; try { const r = await api('/api/buses/bulk', { json: { text: ta.value } }); await load(); drawTop(); drawTable();
      clear(out, h('div', { class: 'note ' + (r.added.length ? 'ok' : 'warn'), style: 'margin-top:16px' }, `${plural(r.added.length, 'bus', 'buses')} added.`, r.skipped.length ? h('div', {}, 'Skipped: ' + r.skipped.join('; ')) : null)); if (r.added.length) ta.value = '';
      } catch (e) { toast(e.message, true); } save.disabled = false; }, 'primary');
    const m = modal('Add many buses', h('div', {}, h('p', { class: 'muted', style: 'margin-bottom:16px' }, 'One bus per line: bus number, route, route group. You can paste straight from a spreadsheet.'), ta, out), { footer: [btn('Close', () => m.close()), save] });
  }
  function editBus(b) {
    const route = h('input', { type: 'text', id: 'e-route', maxlength: 80, value: b.route || '' }), grp = h('input', { type: 'text', id: 'e-group', maxlength: 40, value: b.region || '', list: 'groups' });
    const done = async (msg) => { m.close(); toast(msg); await load(); drawTop(); drawTable(); };
    const m = modal('Bus ' + b.id, h('div', {}, field('Route', route), field('Route group', grp, 'Ads can target a whole group.'), groupList(),
      h('div', { class: 'field' }, h('label', {}, 'Player link'), h('div', { class: 'cred' }, playerUrl(b)), h('div', { style: 'display:flex;gap:16px;align-items:center;margin-bottom:16px' }, h('img', { src: `/api/buses/${encodeURIComponent(b.id)}/qr`, alt: 'QR code of the player link', width: 120, height: 120, style: 'border:1px solid var(--line);border-radius:8px' }), h('span', { class: 'hint' }, 'Scan with the phone or box camera to open this bus’s player. Treat it like a password.')), h('div', { class: 'actions' }, btn('Copy link', () => copy(playerUrl(b), 'Link copied'), 'small'),
        btn('Make a new link', async () => { if (await confirmBox('Make a new player link?', `The current link for ${b.id} stops working. You will need to open the new link on that bus.`, { ok: 'Make new link' })) { await api(`/api/buses/${encodeURIComponent(b.id)}`, { method: 'PATCH', json: { rotate: true } }); done('New link ready. Open Edit again to copy it.'); } }, 'small')))),
      { footer: [btn('Remove bus', async () => { if (await confirmBox('Remove this bus?', `${b.id} is removed from the fleet. Its past plays stay in the reports.`, { ok: 'Remove', danger: true })) { await api(`/api/buses/${encodeURIComponent(b.id)}`, { method: 'DELETE' }); done('Bus removed'); } }, 'danger'),
        btn('Save', async () => { try { await api(`/api/buses/${encodeURIComponent(b.id)}`, { method: 'PATCH', json: { route: route.value, region: grp.value } }); done('Saved'); } catch (e) { toast(e.message, true); } }, 'primary')] });
  }
  await load();
  const groupSel = () => { const g = groupsOf(fleet); clear(groupBox, select([{ value: 'all', label: 'All route groups' }, ...g.map((x) => ({ value: x.name, label: `${x.name} (${x.buses.length})` }))], f.group, { 'aria-label': 'Filter by route group', onchange: (e) => { f.group = e.target.value; drawTable(); } })); };
  const pairBox = h('div');
  async function drawPairs() {
    const { pairs } = await api('/api/pairs');
    clear(pairBox, pairs.length ? h('div', { class: 'note warn', style: 'display:flex;gap:16px;align-items:center;flex-wrap:wrap' },
      h('span', { style: 'flex:1' }, h('b', {}, pairs.length === 1 ? 'A screen is waiting to be paired. ' : `${pairs.length} screens are waiting to be paired. `), 'Code ', pairs.map((p) => p.code).join(', '), '.'),
      btn('Pair now', () => pairScreen(pairs[0].code), 'amber small')) : null);
  }
  function pairScreen(code = '') {
    const err = h('p', { class: 'err', role: 'alert' });
    const c = h('input', { type: 'text', id: 'pair-code', class: 'codebox', maxlength: 6, autocomplete: 'off', value: code, placeholder: 'ABC123', oninput: (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); } });
    const bus = select([{ value: '', label: 'Choose the bus…' }, ...fleet.map((b) => ({ value: b.id, label: `${b.id}${b.route ? ' · ' + b.route : ''}${b.online ? ' (already online)' : ''}` }))], '', { id: 'pair-bus' });
    const save = btn('Pair screen', async () => {
      err.textContent = ''; save.disabled = true;
      try { await api('/api/pairs/claim', { json: { code: c.value, bus: bus.value } }); m.close(); toast(`Paired. ${bus.value} starts playing in a few seconds.`); await drawPairs(); refreshBadges(); }
      catch (e) { err.textContent = e.message; save.disabled = false; }
    }, 'amber');
    const m = modal('Pair a screen', h('div', {}, h('p', { class: 'muted', style: 'margin-bottom:16px' }, 'Open the NCG Player app on the bus screen. It shows a 6-letter code. Type it here and choose the bus it is in.'),
      field('Code on the screen', c, null), field('Which bus is it in?', bus), err), { footer: [btn('Cancel', () => m.close()), save] });
  }
  clear(root, pageHead('Fleet', 'Every bus screen, and whether it has the latest ads.', btn('Add many', addMany), btn('Add a bus', addBus), btn('Pair a screen', () => pairScreen(), 'amber')), pairBox, kpiBox,
    h('div', { class: 'toolbar' }, chipBox, h('div', { class: 'grow' }), h('input', { type: 'search', placeholder: 'Search buses', 'aria-label': 'Search buses', oninput: debounce((e) => { f.q = e.target.value; drawTable(); }) }), groupBox), tableBox);
  groupSel(); drawTop(); drawTable(); drawPairs();
  poll(async () => { await load(); drawTop(); drawTable(); await drawPairs(); }, 5000);
}


// =====================================================================
// SCREENS: what passengers see around the ads, live preview, urgent notices
// =====================================================================
async function viewScreens(root, params) {
  let [{ screen, notice }, { buses: fleet }] = await Promise.all([api('/api/screen'), api('/api/fleet')]);
  if (!fleet.length) { clear(root, pageHead('Screens'), card(empty('No buses yet', 'Add a bus under Fleet first. The preview shows that bus’s screen.', btn('Open Fleet', () => { location.hash = '#/fleet'; }, 'primary')))); return; }
  let pv = fleet.find((b) => b.id === params.bus) || fleet.find((b) => b.items) || fleet[0];
  const frame = h('iframe', { title: 'Passenger screen preview', src: playerUrl(pv, '&preview&fast'), allow: 'autoplay' });
  const reload = () => { frame.src = playerUrl(pv, '&preview&fast&r=' + Date.now()); };
  const noticeBox = h('div');
  const drawNotice = () => clear(noticeBox, notice ? h('div', { class: 'note warn', style: 'display:flex;gap:16px;align-items:center;flex-wrap:wrap' },
    h('span', { style: 'flex:1' }, h('b', {}, 'On the screens now: '), `“${notice.text}”. Ends ${clockTime(notice.until, me.tz)}.`),
    btn('End notice now', async () => { await api('/api/notice', { method: 'DELETE' }); notice = null; drawNotice(); refreshBadges(); toast('Notice ended. Screens go back to ads within 15 seconds.'); }, 'small')) : null);

  // settings form
  let layout = screen.layout;
  const radio = (v, t, d) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'layout', value: v, checked: layout === v, onchange: () => { layout = v; } }), h('span', {}, t, h('small', {}, d)));
  const welcome = h('input', { type: 'text', id: 's-welcome', maxlength: 80, value: screen.welcome || '' });
  const list = h('div', { class: 'msglist' });
  const addRow = (v = '') => { const i = h('input', { type: 'text', maxlength: 140, value: v, placeholder: 'For example: Free Wi-Fi on board, ask the conductor', 'aria-label': 'Ticker message' });
    const row = h('div', { class: 'mrow' }, i, btn('Remove', () => row.remove(), 'small danger')); list.append(row); return i; };
  (screen.messages || []).forEach((m) => addRow(m));
  const save = btn('Save and update screens', async () => {
    save.disabled = true;
    try {
      const messages = [...list.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean);
      ({ screen } = await api('/api/screen', { method: 'PUT', json: { layout, welcome: welcome.value, messages } }));
      toast('Saved. Every bus updates within 15 seconds.'); setTimeout(reload, 600);
    } catch (e) { toast(e.message, true); }
    save.disabled = false;
  }, 'primary');

  function sendNotice() {
    const err = h('p', { class: 'err', role: 'alert' });
    const text = h('textarea', { id: 'n-text', maxlength: 160, placeholder: 'For example: Route 87 is running 20 minutes late because of roadworks near Vavuniya.' });
    let minutes = 15, mode = 'all';
    const mins = chips([5, 15, 30, 60].map((m) => ({ value: m, label: m + ' min' })), minutes, (v) => { minutes = v; });
    const groups = groupsOf(fleet), sel = new Set();
    const pick = h('div', { class: 'box', style: 'display:none;margin-top:8px' }, groups.map((g) => h('label', { class: 'check' },
      h('span', { style: 'display:flex;gap:8px;align-items:center' }, h('input', { type: 'checkbox', onchange: (e) => { e.target.checked ? sel.add(g.name) : sel.delete(g.name); } }), g.name), h('span', { class: 'n' }, plural(g.buses.length, 'bus', 'buses')))));
    const r = (v, t) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'n-mode', value: v, checked: mode === v, onchange: () => { mode = v; pick.style.display = v === 'pick' ? '' : 'none'; } }), h('span', {}, t));
    const go = btn('Send to screens', async () => {
      err.textContent = '';
      try { ({ notice } = await api('/api/notice', { json: { text: text.value, minutes, targets: mode === 'all' ? { all: true } : { regions: [...sel] } } }));
        m.close(); drawNotice(); refreshBadges(); toast('Sent. It appears on the screens within 15 seconds.'); setTimeout(reload, 600); } catch (e) { err.textContent = e.message; }
    }, 'amber');
    const m = modal('Send a notice to passengers', h('div', {}, h('p', { class: 'muted', style: 'margin-bottom:16px' }, 'A notice covers the ads on the screen until it ends. Use it for delays, diversions or safety messages.'),
      field('Notice', text, 'Up to 160 characters. Keep it short so it reads from the back of the bus.'),
      h('div', { class: 'field' }, h('label', {}, 'Show it for'), mins),
      h('div', { class: 'field' }, h('label', {}, 'Which buses?'), h('div', { class: 'seg' }, r('all', `All buses (${fleet.length})`), r('pick', 'Choose route groups')), pick), err),
      { footer: [btn('Cancel', () => m.close()), go] });
  }

  clear(root, pageHead('Screens', 'What passengers see around the ads, and urgent notices.', btn('Send a notice', sendNotice, 'amber')), noticeBox,
    h('div', { class: 'grid g12' },
      card(cardHead('Live preview', 'Exactly what this bus shows now. Preview plays are not counted.',
        h('div', { class: 'actions' }, select(fleet.map((b) => ({ value: b.id, label: b.id + (b.route ? ' · ' + b.route : '') })), pv.id, { 'aria-label': 'Preview bus', onchange: (e) => { pv = fleet.find((b) => b.id === e.target.value); reload(); } }), btn('Reload', reload, 'small'))),
        h('div', { class: 'card-body' }, h('div', { class: 'tv' }, frame, h('span', { class: 'led' })))),
      card(cardHead('Screen layout'), h('div', { class: 'card-body' },
        h('div', { class: 'seg' }, radio('pid', 'Passenger display', 'Ads with a clock, route bar and news ticker, like the pitch'), radio('full', 'Full-screen ads', 'Only the ads, with a small NCG logo')),
        field('Welcome line', welcome, 'Shown in the route bar and when no ad is playing.', 's-welcome'),
        h('div', { class: 'field' }, h('label', {}, 'News ticker'), list, btn('Add a message', () => addRow().focus(), 'small')),
        save))));
  drawNotice();
}

// =====================================================================
// REPORTS
// =====================================================================
async function viewReports(root) {
  const t = today();
  const f = { preset: '7', from: addDays(t, -6), to: t, adv: 'all', group: 'all', ad: 'all' };
  const [{ advertisers }, { ads }, { buses }] = await Promise.all([api('/api/advertisers'), api('/api/ads'), api('/api/fleet')]);
  const out = h('div'), custom = h('div', { class: 'actions', style: 'display:none' });
  const params = () => ({ from: f.from, to: f.to, advertiser: f.adv, group: f.group, ad: f.ad });
  const setPreset = (v) => {
    f.preset = v;
    if (v === 'today') { f.from = f.to = t; } else if (v === 'yesterday') { f.from = f.to = addDays(t, -1); }
    else if (v === '7') { f.from = addDays(t, -6); f.to = t; } else if (v === '30') { f.from = addDays(t, -29); f.to = t; }
    else if (v === 'month') { f.from = t.slice(0, 8) + '01'; f.to = t; }
    custom.style.display = v === 'custom' ? '' : 'none'; fromIn.value = f.from; toIn.value = f.to;
  };
  const fromIn = h('input', { type: 'date', value: f.from, 'aria-label': 'From date', onchange: (e) => { f.from = e.target.value; go(); } });
  const toIn = h('input', { type: 'date', value: f.to, 'aria-label': 'To date', onchange: (e) => { f.to = e.target.value; go(); } });
  custom.append(h('span', { class: 'muted' }, 'From'), fromIn, h('span', { class: 'muted' }, 'to'), toIn);
  const adSel = h('div', { style: 'display:contents' });
  const drawAdSel = () => clear(adSel, select([{ value: 'all', label: 'All ads' }, ...ads.filter((a) => f.adv === 'all' || String(a.advertiser_id) === f.adv).map((a) => ({ value: a.id, label: `${a.title} (${a.advertiser})` }))], f.ad, { 'aria-label': 'Filter by ad', onchange: (e) => { f.ad = e.target.value; go(); } }));
  const presets = h('div');
  const drawPresets = () => clear(presets, chips([{ value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: 'month', label: 'This month' }, { value: 'custom', label: 'Custom' }], f.preset, (v) => { setPreset(v); if (v !== 'custom') go(); }));
  async function go() {
    if (f.from > f.to) { [f.from, f.to] = [f.to, f.from]; fromIn.value = f.from; toIn.value = f.to; }
    const r = await api('/api/report' + qs(params()));
    const days = r.days.length || 1, who = f.adv === 'all' ? 'All advertisers' : (advertisers.find((a) => String(a.id) === f.adv) || {}).name;
    clear(out, h('p', { class: 'muted', style: 'margin-bottom:16px' }, `${who}${f.group !== 'all' ? ', ' + f.group : ''}, ${niceDate(r.from)}${r.from !== r.to ? ' to ' + niceDate(r.to) : ''}`),
      h('div', { class: 'grid g4' }, kpi('Total plays', fmt(r.total), null, 'One play = one ad shown once on one bus screen.'), kpi('Buses reached', fmt(r.busesReached), `of ${buses.length} in the fleet`), kpi('Ads shown', fmt(r.ads.length)), kpi('Average per day', avg(r.total, days))),
      card(cardHead('Plays per day'), barChart(r.days, { today: r.to === t })),
      r.ads.length ? card(cardHead('By ad'), h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Ad', 'Advertiser', 'Plays', 'Share', 'Buses'].map((x, i) => h('th', { class: i === 2 || i === 4 ? 'num' : '' }, x)))),
        h('tbody', {}, r.ads.map((a) => h('tr', {}, h('td', {}, h('b', {}, a.title)), h('td', {}, a.advertiser), h('td', { class: 'num' }, fmt(a.plays)), h('td', {}, Math.round((a.plays / r.total) * 100) + '%'), h('td', { class: 'num' }, fmt(a.buses)))))))) : null,
      h('div', { class: 'grid g2' }, card(cardHead('By route group'), hbars(r.regions.map((x) => ({ label: x.region, sub: plural(x.buses, 'bus', 'buses'), value: x.plays })), { emptyText: 'No plays in this period.' })),
        card(cardHead('By hour of day', 'When ads are seen'), hourChart(r.hours))),
      r.buses.length ? card(cardHead('Busiest buses', 'Top 10 by plays'), hbars(r.buses.slice(0, 10).map((x) => ({ label: x.bus, value: x.plays })))) : null,
      card(cardHead('Proof of play', 'The latest 40 plays, as reported by the buses'), r.recent.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Time', 'Bus', 'Ad', 'Advertiser', 'Shown for'].map((x) => h('th', {}, x)))),
        h('tbody', {}, r.recent.map((p) => h('tr', {}, h('td', {}, when(p.at)), h('td', {}, p.bus), h('td', {}, p.title), h('td', {}, p.advertiser), h('td', {}, Math.round(p.ms / 100) / 10 + ' s')))))) : h('p', { class: 'muted pad-s' }, 'No plays in this period.')));
  }
  clear(root, pageHead('Reports', 'How often ads were shown, where and when.', btn('Download CSV', () => download('/api/report.csv' + qs(params()))),
      btn('Generate PDF report', () => window.open('/report' + qs({ scope: 'admin', ...params() }), '_blank', 'noopener'), 'amber')),
    h('div', { class: 'toolbar' }, presets, custom), h('div', { class: 'toolbar' },
      select([{ value: 'all', label: 'All advertisers' }, ...advertisers.map((a) => ({ value: a.id, label: a.name }))], f.adv, { 'aria-label': 'Filter by advertiser', onchange: (e) => { f.adv = e.target.value; f.ad = 'all'; drawAdSel(); go(); } }),
      adSel, select([{ value: 'all', label: 'All route groups' }, ...groupsOf(buses).map((g) => ({ value: g.name, label: g.name }))], f.group, { 'aria-label': 'Filter by route group', onchange: (e) => { f.group = e.target.value; go(); } })), out);
  drawPresets(); drawAdSel(); await go();
  poll(go, 30000, root);
}

// =====================================================================
// HELP
// =====================================================================
async function viewHelp(root) {
  const sec = (title, ...kids) => card(cardHead(title), h('div', { class: 'card-body' }, ...kids));
  const li = (...x) => h('li', { style: 'margin-bottom:8px' }, ...x);
  clear(root, pageHead('Help', 'How the system works, in plain words.'),
    sec('How an ad gets onto a bus', h('ol', { style: 'margin:0;padding-left:24px' },
      li(h('b', {}, 'Upload. '), 'You or the advertiser add a picture or video. Advertiser uploads wait for your approval.'),
      li(h('b', {}, 'Choose. '), 'Pick all buses, whole route groups, or single buses. Set the dates and hours.'),
      li(h('b', {}, 'Sync. '), 'Every bus checks in about every 30 seconds. When something changed it downloads the new ads once and keeps them on the box, so check-ins use little mobile data.'),
      li(h('b', {}, 'Play. '), 'The bus plays its ads in a loop, even with no signal. Plays are counted and sent when the connection is back.'))),
    sec('What the statuses mean', h('dl', { class: 'kv' },
      h('dt', {}, pill('ok', 'Live')), h('dd', {}, 'Playing now on the buses it is set for.'), h('dt', {}, pill('info', 'Scheduled')), h('dd', {}, 'Approved, but the first day has not come yet.'),
      h('dt', {}, pill('warn', 'Needs review')), h('dd', {}, 'Submitted by an advertiser. Not on any bus until you approve it.'), h('dt', {}, pill('off', 'Paused')), h('dd', {}, 'Stopped by you or the advertiser. Resume any time.'),
      h('dt', {}, pill('off', 'Ended')), h('dd', {}, 'The last day has passed.'), h('dt', {}, pill('bad', 'Rejected')), h('dd', {}, 'You sent it back with a reason. The advertiser can upload a fixed version.'),
      h('dt', {}, pill('warn', 'Preparing video')), h('dd', {}, 'The server is shrinking the video so it loads fast on the bus. Usually under a minute.'))),
    sec('Setting up a bus screen with the NCG Player app', h('ol', { style: 'margin:0;padding-left:24px' },
      li('Install ', h('b', {}, 'NCG-Player.apk'), ' on the Android box or phone: copy it from a USB stick, or open ', h('b', {}, location.origin + '/NCG-Player.apk'), ' in the box’s browser. Allow “install unknown apps” when asked.'),
      li('Open it. The server address is already filled in, so just choose Connect. For an office test on the Windows app, type the Wi-Fi address shown in the NCG Ad Control window instead, for example 192.168.1.20:3000.'),
      li('The screen shows a 6-letter code. Here, go to ', h('a', { href: '#/fleet' }, 'Fleet'), ', choose ', h('b', {}, 'Pair a screen'), ', type the code and pick the bus.'),
      li('The screen starts playing within seconds. From then on it starts by itself and keeps playing with no signal.'),
      li('To start it when the box powers on, press Home once and pick NCG Player as the home app, “Always”.'))),
    sec('Without the app (any browser)', h('ol', { style: 'margin:0;padding-left:24px' },
      li('Add the bus under ', h('a', { href: '#/fleet' }, 'Fleet'), '. Give it a route and a route group.'),
      li('Click ', h('b', {}, 'Copy link'), ' and open that link once on the Android box in the bus, in a full-screen kiosk browser.'),
      li('Set the browser to open that link when the box starts. The link already contains the bus’s private key, so keep it private.'),
      li('The bus shows “Online” within a minute and starts downloading ads. Use ', h('b', {}, 'Preview'), ' to watch it without counting plays.'),
      li('If a link leaks, use ', h('b', {}, 'Edit, Make a new link'), '. The old link stops working.'))),
    sec('How plays are counted', h('p', {}, 'A play is counted when an ad is on a bus screen for most of its length (at least 3 seconds, or 80% of a shorter ad). It counts screens, not people. Each play is stored with the bus, the ad and the time, so reports can be checked line by line under “Proof of play”.')),
    sec('Tips', h('ul', { style: 'margin:0;padding-left:24px' },
      li('Use 1920 × 1080 pictures. Other shapes get cropped to fill the screen.'), li('Keep videos under about 60 seconds. They are shrunk to 720p before they go to the buses.'),
      li('Suspending an advertiser stops all their ads at once and keeps everything for later.'), li('Times follow ', h('b', {}, me.tz), '.'))),
    sec('Not built yet', h('p', { class: 'muted' }, 'Pricing and invoicing, ad “slots” per hour, GPS next-stop announcements and sound control per bus are not part of this version.')));
}

boot();

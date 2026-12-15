// NCG Express advertiser portal. Advertisers see only their own ads and results.
import { avg, h, clear, toast, makeApi, fmt, ago, when, niceDate, todayIn, addDays, plural, delta, describeTargets, describeWhen, statusInfo, pill,
  card, cardHead, pageHead, btn, empty, kpi, chips, field, select, barChart, hourChart, hbars, modal, confirmBox, download, qs, parseHash, enter, icon, logo } from './ui.js';
import { openAdForm } from './adform.js';

const app = document.getElementById('app');
const TZ = 'Asia/Colombo';
let me = null, shellMain = null, options = { groups: [], total: 0 };
const api = makeApi(() => { me = null; renderLogin(); });
const today = () => todayIn(TZ);

function renderLogin() {
  const err = h('p', { class: 'err', role: 'alert' });
  const email = h('input', { type: 'email', id: 'em', autocomplete: 'username', required: true }), pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true });
  const form = h('form', { class: 'login', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try { await api('/api/portal/login', { json: { email: email.value, password: pw.value }, noAuthRedirect: true }); await boot(); } catch (x) { err.textContent = x.message; }
  } }, logo(), h('div', { class: 'road' }, h('i')), h('h1', {}, 'Advertiser portal'), h('p', { class: 'sub' }, 'See where and when your ads play on NCG Express buses.'),
    field('Email', email, null, 'em'), field('Password', pw, null, 'pw'), err, h('button', { class: 'btn primary', type: 'submit' }, 'Sign in'),
    h('p', { class: 'hint', style: 'margin-top:16px;text-align:center' }, 'No account or forgot your password? Ask your NCG Express contact.'));
  clear(app, h('div', { class: 'login-wrap' }, form)); email.focus();
}

const NAV = [['dashboard', 'Dashboard'], ['ads', 'My ads'], ['reports', 'Reports'], ['account', 'Account']];
function renderShell() {
  shellMain = h('main', { id: 'main' });
  clear(app, h('header', { class: 'topnav' }, h('div', { class: 'in' }, h('div', { class: 'brand' }, logo('')),
    h('nav', { class: 'nav', 'aria-label': 'Main' }, NAV.map(([k, l]) => h('a', { href: '#/' + k, 'data-nav': k }, icon(k), h('span', { class: 'lbl' }, l)))),
    h('div', { class: 'who' }, h('span', {}, me.name), h('button', { class: 'btn small', type: 'button', onclick: async () => { await api('/api/portal/logout', { method: 'POST', noAuthRedirect: true }); me = null; renderLogin(); } }, 'Sign out')))),
    shellMain);
}
let routeSeq = 0;
const views = { dashboard: viewDashboard, ads: viewAds, reports: viewReports, account: viewAccount };
async function route() {
  if (!me) return;
  const { path, params } = parseHash();
  if (!path) { location.replace('#/dashboard'); return; }
  const key = views[path] ? path : 'dashboard';
  document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === key ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const my = ++routeSeq, host = h('div', { class: 'page' });
  clear(shellMain, h('div', { class: 'skeleton', style: 'height:56px;width:40%' }), h('div', { class: 'skeleton' })); window.scrollTo(0, 0); enter();
  try { await views[key](host, params); } catch (e) { if (me && my === routeSeq) clear(host, empty('Could not load this page', e.message, btn('Try again', route, 'primary'))); }
  if (my !== routeSeq) return; // you moved on while this page was loading
  enter(); clear(shellMain, host);
  document.title = 'NCG Express · ' + NAV.find(([k]) => k === key)[1];
}
window.addEventListener('hashchange', route);
async function boot() {
  try { me = await api('/api/portal/me', { noAuthRedirect: true }); } catch { renderLogin(); return; }
  options = await api('/api/portal/options'); renderShell(); route();
}
const submitAd = (onSaved) => openAdForm({ api, portal: true, groups: options.groups.map((g) => ({ name: g.name, buses: Array.from({ length: g.buses }, (_, i) => ({ id: g.name + i, route: '' })) })),
  maxMb: me.maxMb, tz: TZ, onSaved, onSignedOut: () => { me = null; renderLogin(); } });
const rangeChips = (f, go) => chips([{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }], f.range, (v) => { f.range = v; go(); });
const rangeOf = (n) => ({ from: addDays(today(), -(Number(n) - 1)), to: today() });

// ---------- dashboard ----------
async function viewDashboard(root) {
  const f = { range: '30' }, box = h('div');
  const go = async () => {
    const [r, { ads }] = await Promise.all([api('/api/portal/report' + qs(rangeOf(f.range))), api('/api/portal/ads')]);
    const live = ads.filter((a) => statusInfo(a, today(), true).text === 'Live').length, review = ads.filter((a) => a.status === 'pending' || a.status === 'processing').length;
    const fix = ads.filter((a) => a.status === 'rejected');
    const days = r.days.length, half = Math.floor(days / 2);
    clear(box,
      ...fix.map((a) => h('div', { class: 'note bad' }, h('b', {}, `"${a.title}" needs a change. `), a.note || '', ' ', h('button', { class: 'link', type: 'button', onclick: () => submitAd(go) }, 'Upload a new version'))),
      h('div', { class: 'grid g4' }, kpi('Plays', fmt(r.total), days > 1 ? delta(r.days.slice(half).reduce((x, d) => x + d.n, 0), r.days.slice(0, half).reduce((x, d) => x + d.n, 0), 'vs earlier in this period') : null, 'One play = your ad shown once on one bus screen.', true),
        kpi('Buses reached', fmt(r.busesReached), `of ${fmt(r.fleet)} in the fleet`), kpi('Live ads', fmt(live), review ? `${review} in review` : ' '), kpi('Average per day', avg(r.total, days))),
      card(cardHead('Plays per day', `Last ${f.range} days`), barChart(r.days, { today: true })),
      r.ads.length ? card(cardHead('Your ads'), h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Ad', 'Plays', 'Share', 'Buses'].map((x, i) => h('th', { class: i === 1 || i === 3 ? 'num' : '' }, x)))),
        h('tbody', {}, r.ads.map((a) => h('tr', {}, h('td', {}, h('b', {}, a.title)), h('td', { class: 'num' }, fmt(a.plays)), h('td', {}, Math.round((a.plays / r.total) * 100) + '%'), h('td', { class: 'num' }, fmt(a.buses)))))))) :
        card(empty(ads.length ? 'No plays in this period yet' : 'No ads yet', ads.length ? 'Once your ad is approved and a bus shows it, the numbers appear here.' : 'Send your first ad. NCG Express reviews it and puts it on the buses.', btn('Submit an ad', () => submitAd(() => { location.hash = '#/ads'; route(); }), 'primary'))),
      h('div', { class: 'grid g2' }, card(cardHead('Where it played', 'By route group'), hbars(r.regions.map((x) => ({ label: x.region, sub: plural(x.buses, 'bus', 'buses'), value: x.plays })), { emptyText: 'No plays in this period.' })),
        card(cardHead('When it was seen', 'By hour of day'), hourChart(r.hours))));
  };
  clear(root, pageHead(h('span', {}, h('span', { class: 'eyebrow' }, 'Your results'), `Hello, ${me.name}`), 'Here is how your ads are doing on NCG Express buses.', btn('Submit a new ad', () => submitAd(() => { location.hash = '#/ads'; route(); }), 'primary')),
    h('div', { class: 'toolbar' }, rangeChips(f, go)), box);
  await go();
}

// ---------- my ads ----------
async function viewAds(root) {
  const box = h('div');
  const load = async () => {
    const { ads } = await api('/api/portal/ads'), t = today();
    if (!ads.length) { clear(box, card(empty('No ads yet', 'Upload a picture or video and choose where it should play. We review it, then it goes on the buses.', btn('Submit an ad', () => submitAd(load), 'primary')))); return; }
    const act = async (fn, msg) => { try { await fn(); toast(msg); load(); } catch (e) { toast(e.message, true); } };
    clear(box, h('div', { class: 'adcards' }, ads.map((a) => { const s = statusInfo(a, t, true);
      return h('article', { class: 'adcard' },
        a.kind === 'video' ? h('video', { class: 'pic', src: '/media/' + a.file + '#t=0.5', muted: true, preload: 'metadata', controls: true }) : h('img', { class: 'pic', src: '/media/' + a.file, alt: a.title }),
        h('div', { class: 'body' }, h('div', { style: 'display:flex;justify-content:space-between;gap:8px;align-items:center' }, h('b', {}, a.title), pill(s.cls, s.text)),
          a.status === 'rejected' ? h('div', { class: 'note bad', style: 'margin:0' }, a.note || 'Please upload a new version.') : null,
          a.status === 'pending' ? h('div', { class: 'meta' }, 'Waiting for NCG Express to review it. It does not play until it is approved.') : null,
          h('div', { class: 'meta' }, describeTargets(a.targets, options.total)), h('div', { class: 'meta' }, describeWhen(a)),
          h('div', { class: 'meta' }, a.plays ? `${fmt(a.plays)} plays on ${plural(a.buses, 'bus', 'buses')}. Last shown ${ago(a.last)}.` : 'Not shown yet.')),
        h('div', { class: 'foot' },
          a.status === 'live' ? btn('Pause', () => act(() => api(`/api/portal/ads/${a.id}`, { method: 'PATCH', json: { status: 'paused' } }), 'Paused. Buses stop showing it within a minute.'), 'small') : null,
          a.status === 'paused' ? btn('Resume', () => act(() => api(`/api/portal/ads/${a.id}`, { method: 'PATCH', json: { status: 'live' } }), 'Live again'), 'small primary') : null,
          a.status === 'rejected' ? btn('Upload a new version', () => submitAd(load), 'small primary') : null,
          btn(a.status === 'pending' ? 'Withdraw' : 'Remove', async () => { if (await confirmBox(a.status === 'pending' ? 'Withdraw this ad?' : 'Remove this ad?', `"${a.title}" will be taken off the buses and deleted. Your past results stay in your reports.`, { ok: 'Remove', danger: true })) act(() => api(`/api/portal/ads/${a.id}`, { method: 'DELETE' }), 'Removed'); }, 'small danger')));
    })));
  };
  clear(root, pageHead('My ads', 'Everything you have sent to NCG Express.', btn('Submit a new ad', () => submitAd(load), 'primary')), box);
  await load();
}

// ---------- reports ----------
async function viewReports(root) {
  const f = { range: '30', group: 'all', ad: 'all' }, { ads } = await api('/api/portal/ads'), out = h('div'), t = today();
  const params = () => ({ ...rangeOf(f.range), group: f.group, ad: f.ad });
  async function go() {
    const r = await api('/api/portal/report' + qs(params()));
    clear(out, h('p', { class: 'muted', style: 'margin-bottom:16px' }, `${me.name}, ${niceDate(r.from)} to ${niceDate(r.to)}`),
      h('div', { class: 'grid g4' }, kpi('Total plays', fmt(r.total), null, 'One play = your ad shown once on one bus screen.'), kpi('Buses reached', fmt(r.busesReached), `of ${fmt(r.fleet)} in the fleet`), kpi('Ads shown', fmt(r.ads.length)), kpi('Average per day', avg(r.total, r.days.length))),
      card(cardHead('Plays per day'), barChart(r.days, { today: true })),
      h('div', { class: 'grid g2' }, card(cardHead('By ad'), hbars(r.ads.map((a) => ({ label: a.title, sub: plural(a.buses, 'bus', 'buses'), value: a.plays })), { emptyText: 'No plays in this period.' })),
        card(cardHead('By route group'), hbars(r.regions.map((x) => ({ label: x.region, sub: plural(x.buses, 'bus', 'buses'), value: x.plays })), { emptyText: 'No plays in this period.' }))),
      card(cardHead('By hour of day'), hourChart(r.hours)),
      card(cardHead('Latest plays', 'Each line is one showing on a bus screen'), r.recent.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Time', 'Ad', 'Shown for'].map((x) => h('th', {}, x)))),
        h('tbody', {}, r.recent.map((p) => h('tr', {}, h('td', {}, when(p.at)), h('td', {}, p.title), h('td', {}, Math.round(p.ms / 100) / 10 + ' s')))))) : h('p', { class: 'muted pad-s' }, 'No plays in this period.')));
  }
  clear(root, pageHead('Reports', 'Download your results, or generate a PDF to share.', btn('Download CSV', () => download('/api/portal/report.csv' + qs(params()))),
      btn('Generate PDF report', () => window.open('/report' + qs({ scope: 'portal', ...params() }), '_blank', 'noopener'), 'amber')),
    h('div', { class: 'toolbar' }, rangeChips(f, go), h('div', { class: 'grow' }),
      select([{ value: 'all', label: 'All my ads' }, ...ads.map((a) => ({ value: a.id, label: a.title }))], f.ad, { 'aria-label': 'Filter by ad', onchange: (e) => { f.ad = e.target.value; go(); } }),
      select([{ value: 'all', label: 'All route groups' }, ...options.groups.map((g) => ({ value: g.name, label: g.name }))], f.group, { 'aria-label': 'Filter by route group', onchange: (e) => { f.group = e.target.value; go(); } })), out);
  await go();
}

// ---------- account ----------
async function viewAccount(root) {
  const err = h('p', { class: 'err', role: 'alert' });
  const cur = h('input', { type: 'password', id: 'cur', autocomplete: 'current-password' }), n1 = h('input', { type: 'password', id: 'n1', autocomplete: 'new-password' }), n2 = h('input', { type: 'password', id: 'n2', autocomplete: 'new-password' });
  const save = btn('Change password', async () => {
    err.textContent = '';
    if (n1.value !== n2.value) { err.textContent = 'The two new passwords are different.'; return; }
    save.disabled = true;
    try { await api('/api/portal/password', { json: { current: cur.value, next: n1.value } }); toast('Password changed'); cur.value = n1.value = n2.value = ''; } catch (e) { err.textContent = e.message; }
    save.disabled = false;
  }, 'primary');
  clear(root, pageHead('Account'),
    card(cardHead('Your details'), h('div', { class: 'card-body' }, h('dl', { class: 'kv' }, h('dt', {}, 'Business'), h('dd', {}, me.name), h('dt', {}, 'Contact'), h('dd', {}, me.contact || '–'), h('dt', {}, 'Sign-in email'), h('dd', {}, me.email)),
      h('p', { class: 'hint', style: 'margin-top:16px' }, 'To change these, ask your NCG Express contact.'))),
    card(cardHead('Change password'), h('div', { class: 'card-body', style: 'max-width:420px' }, field('Current password', cur, null, 'cur'), field('New password', n1, 'At least 8 characters.', 'n1'), field('New password again', n2, null, 'n2'), err, save)));
}

boot();

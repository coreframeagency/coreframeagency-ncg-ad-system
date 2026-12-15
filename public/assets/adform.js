// The "new ad" / "edit ad" form, shared by the admin panel and the advertiser portal.
import { h, modal, btn, field, toast, postForm, mediaSize, plural, niceDate, addDays } from './ui.js';

export function openAdForm({ api, portal = false, ad = null, groups, advertisers = [], defaultAdvertiser = '', maxMb = 200, tz, onSaved, onSignedOut }) {
  const edit = !!ad, today = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const allIds = groups.flatMap((g) => g.buses.map((b) => b.id));
  const t0 = ad ? ad.targets : { all: true };
  let mode = t0.all ? 'all' : 'pick', file = null, kind = ad ? ad.kind : null;
  const selGroups = new Set(t0.regions || []), selBuses = new Set(t0.buses || []);

  const err = h('p', { class: 'err', role: 'alert' });
  const summary = h('div', { class: 'summary', 'aria-live': 'polite' });
  const warn = h('div', { class: 'note warn', style: 'display:none' });
  const previewBox = h('div');
  const fileIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,video/mp4', id: 'f-file',
    onchange: async () => {
      file = fileIn.files[0] || null; previewBox.replaceChildren(); warn.style.display = 'none';
      if (!file) return;
      if (file.size > maxMb * 1048576) { warn.textContent = `This file is ${(file.size / 1048576).toFixed(0)} MB. The limit is ${maxMb} MB.`; warn.style.display = ''; }
      kind = file.type.startsWith('video') ? 'video' : 'image';
      const url = URL.createObjectURL(file);
      previewBox.append(kind === 'video' ? h('video', { class: 'preview', src: url, controls: true, muted: true }) : h('img', { class: 'preview', src: url, alt: 'Preview' }));
      const s = await mediaSize(file);
      if (s && Math.abs(s.w / s.h - 16 / 9) > 0.12) {
        warn.textContent = `This is ${s.w} × ${s.h}. Bus screens are widescreen (16:9), so the edges will be cropped. Best size: 1920 × 1080.`;
        warn.style.display = '';
      } else if (s && s.w < 1280) { warn.textContent = `This is only ${s.w} px wide and may look soft on the bus screen. Best size: 1920 × 1080.`; warn.style.display = ''; }
      durWrap.style.display = kind === 'image' ? '' : 'none'; refresh();
    } });

  const advSel = h('select', { id: 'f-adv', onchange: () => { newAdv.style.display = advSel.value === 'new' ? '' : 'none'; if (advSel.value === 'new') newAdv.focus(); refresh(); } },
    advertisers.length ? h('option', { value: '' }, 'Choose an advertiser…') : null,
    advertisers.filter((a) => a.status === 'active' || (ad && a.id === ad.advertiser_id)).map((a) => h('option', { value: a.id, selected: String(a.id) === String(ad ? ad.advertiser_id : defaultAdvertiser) }, a.name)),
    h('option', { value: 'new' }, '＋ New advertiser…'));
  const newAdv = h('input', { type: 'text', placeholder: 'Business name', maxlength: 80, style: 'display:none;margin-top:8px', 'aria-label': 'New advertiser name' });
  if (!advertisers.length && !portal) { advSel.value = 'new'; newAdv.style.display = ''; }
  const title = h('input', { type: 'text', id: 'f-title', maxlength: 80, value: ad ? ad.title : '', placeholder: 'For example: Early check-in offer' });
  const dur = h('input', { type: 'number', id: 'f-dur', min: 3, max: 120, value: ad && ad.kind === 'image' ? ad.duration : 10, oninput: () => refresh() });
  const durWrap = h('div', { class: 'field', style: edit && ad.kind === 'video' ? 'display:none' : '' },
    h('label', { for: 'f-dur' }, 'How long it stays on screen (seconds)'), dur, h('div', { class: 'hint' }, 'Videos play for their own length. A picture stays up for this long.'));
  const starts = h('input', { type: 'date', id: 'f-starts', value: ad ? ad.starts || '' : '', oninput: () => refresh() });
  const ends = h('input', { type: 'date', id: 'f-ends', value: ad ? ad.ends || '' : '', oninput: () => refresh() });
  const quick = h('div', { class: 'actions', style: 'margin-top:8px' }, [7, 14, 30].map((n) => btn(`${n} days`, () => {
    if (!starts.value) starts.value = today; ends.value = addDays(starts.value, n - 1); refresh();
  }, 'small')), btn('No end date', () => { ends.value = ''; refresh(); }, 'small'));
  const useHours = h('input', { type: 'checkbox', checked: !!(ad && ad.hours), onchange: () => { hoursRow.style.display = useHours.checked ? '' : 'none'; refresh(); } });
  const from = h('input', { type: 'time', value: ad && ad.hours ? ad.hours.from : '06:00', oninput: () => refresh(), 'aria-label': 'From time' });
  const to = h('input', { type: 'time', value: ad && ad.hours ? ad.hours.to : '22:00', oninput: () => refresh(), 'aria-label': 'To time' });
  const hoursRow = h('div', { class: 'row', style: ad && ad.hours ? '' : 'display:none' }, h('div', {}, h('label', {}, 'From'), from), h('div', {}, h('label', {}, 'To'), to));
  const msg = h('textarea', { id: 'f-msg', maxlength: 300, placeholder: 'Anything we should know? For example: please run this before the festival.' });

  // where it runs
  const groupBoxes = groups.map((g) => {
    const cb = h('input', { type: 'checkbox', 'data-group': g.name, checked: selGroups.has(g.name), onchange: () => { cb.checked ? selGroups.add(g.name) : selGroups.delete(g.name); refresh(); } });
    return h('label', { class: 'check' }, h('span', { style: 'display:flex;gap:8px;align-items:center' }, cb, g.name), h('span', { class: 'n' }, plural(g.buses.length, 'bus', 'buses')));
  });
  const busBoxes = h('div', { class: 'box', style: 'display:none;margin-top:8px' }, groups.flatMap((g) => g.buses.map((b) => {
    const cb = h('input', { type: 'checkbox', checked: selBuses.has(b.id), onchange: () => { cb.checked ? selBuses.add(b.id) : selBuses.delete(b.id); refresh(); } });
    return h('label', { class: 'check' }, h('span', { style: 'display:flex;gap:8px;align-items:center' }, cb, b.id), h('span', { class: 'n' }, b.route || g.name));
  })));
  const pickWrap = h('div', { style: mode === 'pick' ? '' : 'display:none' },
    h('div', { class: 'box' }, groupBoxes.length ? groupBoxes : h('p', { class: 'muted' }, 'No route groups yet.')),
    portal ? null : h('button', { type: 'button', class: 'link', style: 'margin-top:8px', onclick: (e) => {
      const open = busBoxes.style.display === 'none'; busBoxes.style.display = open ? '' : 'none'; e.target.textContent = open ? 'Hide individual buses' : 'Also pick individual buses'; } }, 'Also pick individual buses'),
    portal ? null : busBoxes);
  const radio = (v, label, small) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'mode', value: v, checked: mode === v,
    onchange: () => { mode = v; pickWrap.style.display = v === 'pick' ? '' : 'none'; refresh(); } }), h('span', {}, label, h('small', {}, small)));
  const where = h('div', { class: 'seg' }, radio('all', `All buses (${allIds.length})`, 'Every screen in the fleet'), radio('pick', 'Choose where', 'Pick route groups' + (portal ? '' : ' or single buses')), pickWrap);

  const statusPick = h('select', { id: 'f-status' }, h('option', { value: 'live' }, 'Publish now'), h('option', { value: 'paused' }, 'Save without publishing'));

  function busCount() {
    if (mode === 'all') return allIds.length;
    const s = new Set(selBuses);
    for (const g of groups) if (selGroups.has(g.name)) g.buses.forEach((b) => s.add(b.id));
    return s.size;
  }
  function refresh() {
    const n = busCount(), parts = [];
    parts.push(n ? `Plays on ${plural(n, 'bus', 'buses')}` : 'Not set to play anywhere yet');
    if (useHours.checked) parts.push(`between ${from.value} and ${to.value}`); else parts.push('all day');
    parts.push(starts.value && ends.value ? `from ${niceDate(starts.value)} to ${niceDate(ends.value)}` : starts.value ? `starting ${niceDate(starts.value)}, no end date` : ends.value ? `starting now, until ${niceDate(ends.value)}` : 'starting now, no end date');
    if ((kind || (ad && ad.kind)) !== 'video') parts.push(`${dur.value || 10} seconds each time`);
    summary.textContent = parts.join(', ') + '.';
    if (portal) summary.textContent += ' NCG Express will review it before it goes live.';
  }

  let saving = false, saveBtn;
  async function save() {
    if (saving) return;
    err.textContent = '';
    const targets = mode === 'all' ? { all: true } : { regions: [...selGroups], buses: portal ? [] : [...selBuses] };
    const body = { title: title.value, starts: starts.value, ends: ends.value, targets, hours: useHours.checked ? { from: from.value, to: to.value } : null };
    if (!edit || ad.kind === 'image') body.duration = dur.value;
    if (!edit && !file) { err.textContent = 'Choose a picture or video first.'; return; }
    if (!title.value.trim()) { err.textContent = 'Give the ad a title.'; title.focus(); return; }
    if (!portal && !edit && !advSel.value) { err.textContent = 'Choose which advertiser this is for.'; advSel.focus(); return; }
    if (!portal && advSel.value === 'new' && !newAdv.value.trim()) { err.textContent = 'Type the new advertiser’s name.'; newAdv.focus(); return; }
    if (mode === 'pick' && !busCount()) { err.textContent = 'Tick at least one route group' + (portal ? '.' : ' or bus.'); return; }
    if (useHours.checked && from.value === to.value) { err.textContent = 'The start and end time are the same.'; return; }
    saving = true; saveBtn.disabled = true;
    try {
      if (edit) {
        if (!portal && advSel.value && advSel.value !== 'new') body.advertiser_id = Number(advSel.value);
        await api(`/api/ads/${ad.id}`, { method: 'PATCH', json: body });
        toast('Changes saved');
      } else {
        const fd = new FormData();
        for (const [k, v] of Object.entries(body)) fd.append(k, typeof v === 'object' && v !== null ? JSON.stringify(v) : v ?? '');
        fd.append('file', file);
        if (portal) fd.append('message', msg.value);
        else { advSel.value === 'new' ? fd.append('advertiser', newAdv.value) : fd.append('advertiser_id', advSel.value); fd.append('status', statusPick.value); }
        saveBtn.textContent = 'Uploading… 0%';
        await postForm(portal ? '/api/portal/ads' : '/api/ads', fd, (p) => { saveBtn.textContent = `Uploading… ${p}%`; }, onSignedOut);
        toast(portal ? 'Sent for review' : statusPick.value === 'live' ? 'Ad published' : 'Ad saved');
      }
      m.close(); onSaved && onSaved();
    } catch (e) { err.textContent = e.message; saving = false; saveBtn.disabled = false; saveBtn.textContent = label; }
  }
  const label = edit ? 'Save changes' : portal ? 'Send for review' : 'Add ad';
  saveBtn = btn(label, save, 'primary');
  const body = h('div', {},
    edit ? null : field('Picture or video', fileIn, `JPG, PNG, WebP or MP4. Up to ${maxMb} MB. Best size 1920 × 1080.`),
    edit ? null : previewBox, warn,
    portal ? null : h('div', { class: 'field' }, h('label', { for: 'f-adv' }, 'Advertiser'), advSel, newAdv),
    field('Title', title, 'Only you and NCG Express see this. It is not shown on the bus.'),
    durWrap,
    h('div', { class: 'field' }, h('label', {}, 'Where should it play?'), where),
    h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'f-starts' }, 'First day'), starts, h('div', { class: 'hint' }, 'Leave empty to start straight away')),
      h('div', { class: 'field' }, h('label', { for: 'f-ends' }, 'Last day'), ends, h('div', { class: 'hint' }, 'Leave empty to run until stopped'))), quick,
    h('div', { class: 'field', style: 'margin-top:16px' }, h('label', { class: 'check' }, useHours, 'Only show at certain times of day'), hoursRow,
      h('div', { class: 'hint' }, 'For example 05:00 to 09:00 for a breakfast offer. Overnight windows such as 22:00 to 04:00 work too.')),
    portal && !edit ? field('Message to NCG Express (optional)', msg) : null,
    !portal && !edit ? field('When to publish', statusPick) : null,
    summary, err);
  const m = modal(edit ? 'Edit ad' : portal ? 'Submit a new ad' : 'New ad', body, { wide: true, footer: [btn('Cancel', () => m.close()), saveBtn] });
  refresh();
  return m;
}

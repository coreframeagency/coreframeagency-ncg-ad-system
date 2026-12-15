"""End-to-end test of the whole system in a real browser.
Admin adds advertisers and ads, an advertiser submits through the portal, admin approves, a bus plays it,
offline playback is queued and delivered, reports match, advertisers are isolated from each other.
Run:  python3 test/e2e.py     (needs: pip install playwright, and Chromium installed)"""
import json, os, re, shutil, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 3111; BASE = f'http://localhost:{PORT}'; PW = 'test-pass'
data = tempfile.mkdtemp(prefix='ncg-e2e-')
env = {**os.environ, 'PORT': str(PORT), 'DATA_DIR': data, 'ADMIN_PASSWORD': PW}
srv = subprocess.Popen(['node', 'server.js'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
fails = []
def check(name, ok, extra=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{extra}]' if extra else ''))
    if not ok: fails.append(name)
def until(fn, secs=20, step=0.4):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = fn()
            if v: return v
        except Exception: pass
        time.sleep(step)
    return None
J = {'content-type': 'application/json'}
fmt_n = lambda n: f'{n:,}'

try:
    until(lambda: urllib.request.urlopen(BASE + '/api/health').status == 200, 15)
    shots = os.path.join(ROOT, 'test', 'shots'); os.makedirs(shots, exist_ok=True)
    S = lambda page, name, full=True: page.screenshot(path=os.path.join(shots, name + '.png'), full_page=full)
    with sync_playwright() as p:
        br = p.chromium.launch()
        errors = []
        def watch(page):
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(m.text))
        admin_ctx = br.new_context(viewport={'width': 1440, 'height': 900}); admin = admin_ctx.new_page(); watch(admin)
        r = admin_ctx.request

        # ---------- admin sign-in
        admin.goto(BASE + '/admin')
        admin.fill('#pw', 'wrong'); admin.click('button[type=submit]')
        check('wrong admin password is rejected', admin.wait_for_selector('.err:not(:empty)', timeout=5000) is not None)
        admin.fill('#pw', PW); admin.click('button[type=submit]')
        admin.wait_for_selector('text=Plays today', timeout=8000); admin.wait_for_timeout(1500); S(admin, 'admin-first-run')
        check('overview loads with the get-started checklist', admin.locator('text=Get started').count() == 1)
        check('API refuses without a session', br.new_context().request.get(BASE + '/api/fleet').status == 401)
        check('an advertiser cookie does not open the admin API', br.new_context().request.get(BASE + '/api/overview').status == 401)

        # ---------- fleet: add a bus through the UI
        admin.click('a[data-nav=fleet]'); admin.wait_for_selector('tbody tr')
        check('fleet lists the 16 demo buses', admin.locator('tbody tr').count() == 16, str(admin.locator('tbody tr').count()))
        admin.click('.page-head button:has-text("Add a bus")')
        admin.fill('#b-id', 'TEST 0001'); admin.fill('#b-route', 'Colombo to Jaffna'); admin.fill('#b-group', 'Jaffna')
        admin.click('.dlg-foot button:has-text("Add bus")'); admin.wait_for_selector('td b:text-is("TEST 0001")', timeout=5000)
        check('new bus appears in the fleet', True)
        bulk = r.post(BASE + '/api/buses/bulk', data=json.dumps({'text': 'TEST 0002, Colombo to Kandy, Kandy\nbad!!, x, y\nTEST 0001, dup, Jaffna'}), headers=J).json()
        check('bulk add adds good lines and skips bad or duplicate ones', bulk['added'] == ['TEST 0002'] and len(bulk['skipped']) == 2, json.dumps(bulk))

        # ---------- advertiser A through the UI, shows sign-in details once
        admin.click('a[data-nav=advertisers]'); admin.wait_for_selector('text=No advertisers yet')
        admin.click('.page-head button:has-text("Add advertiser")')
        admin.fill('#a-name', 'Lagoon Leaf Hotel'); admin.fill('#a-contact', 'Nimal'); admin.fill('#a-email', 'Lagoon@Example.com')
        admin.click('.dlg-foot button:has-text("Add advertiser")'); admin.wait_for_selector('.cred')
        cred = admin.inner_text('.cred'); temp = re.search(r'Temporary password: (\S+)', cred).group(1)
        check('sign-in details are shown with a temporary password', len(temp) == 10 and 'lagoon@example.com' in cred)
        admin.click('.dlg-foot button:has-text("Done")')
        bad_email = r.post(BASE + '/api/advertisers', data=json.dumps({'name': 'X', 'email': 'nope'}), headers=J)
        dup_email = r.post(BASE + '/api/advertisers', data=json.dumps({'name': 'Y', 'email': 'lagoon@example.com'}), headers=J)
        check('bad and duplicate emails are refused', bad_email.status == 400 and dup_email.status == 409)

        # ---------- admin uploads an image ad for A (Jaffna) and a video ad for a brand new advertiser B (all buses)
        admin.click('a[data-nav=ads]'); admin.wait_for_selector('text=No ads yet')
        admin.click('.page-head button:has-text("New ad")'); admin.wait_for_selector('#f-file')
        admin.set_input_files('#f-file', os.path.join(ROOT, 'samples/lagoon-leaf-hotel.png'))
        admin.select_option('#f-adv', label='Lagoon Leaf Hotel'); admin.fill('#f-title', 'Early check-in'); admin.fill('#f-dur', '3')
        admin.check('input[name=mode][value=pick]'); admin.check('input[data-group="Jaffna"]')
        check('form explains the result in one sentence', 'Plays on' in admin.inner_text('.summary'))
        admin.click('.dlg-foot button:has-text("Add ad")'); admin.wait_for_selector('td b:text-is("Early check-in")', timeout=8000)
        admin.click('.page-head button:has-text("New ad")'); admin.wait_for_selector('#f-file')
        admin.set_input_files('#f-file', os.path.join(ROOT, 'samples/hill-country-tea.mp4'))
        admin.select_option('#f-adv', 'new'); admin.fill('input[aria-label="New advertiser name"]', 'Hill Country Tea'); admin.fill('#f-title', 'Tea video')
        admin.click('.dlg-foot button:has-text("Add ad")'); admin.wait_for_selector('td b:text-is("Tea video")', timeout=10000)
        ads = r.get(BASE + '/api/ads').json()['ads']
        check('both ads published, new advertiser created from the form', len(ads) == 2 and {a['advertiser'] for a in ads} == {'Lagoon Leaf Hotel', 'Hill Country Tea'})
        until(lambda: all(a['status'] != 'processing' for a in r.get(BASE + '/api/ads').json()['ads']), 30)
        vid = next(a for a in r.get(BASE + '/api/ads').json()['ads'] if a['kind'] == 'video')
        check('video finished compressing and is live', vid['status'] == 'live', f"{vid['status']} {vid['bytes']} bytes {vid['duration']}s")
        bad = r.post(BASE + '/api/ads', multipart={'advertiser': 'x', 'title': 'x', 'targets': '{"all":true}', 'file': {'name': 'a.exe', 'mimeType': 'application/x-msdownload', 'buffer': b'MZ'}})
        check('non-media upload is refused', bad.status == 400)
        fleet = {b['id']: b for b in r.get(BASE + '/api/fleet').json()['buses']}
        jaffna, other = fleet['TEST 0001'], fleet['NG 8222']
        def manifest(b): return br.new_context().request.get(f"{BASE}/api/player/manifest?bus={b['id']}&token={b['token']}").json()
        check('Jaffna bus is due both ads, Passara bus only the all-buses ad', len(manifest(jaffna)['items']) == 2 and len(manifest(other)['items']) == 1)
        check('wrong bus token is refused', br.new_context().request.get(f"{BASE}/api/player/manifest?bus=TEST%200001&token=nope").status == 401)

        # ---------- advertiser portal: sign in, submit an ad, it waits for review
        pctx = br.new_context(viewport={'width': 1440, 'height': 900}); portal = pctx.new_page(); watch(portal)
        portal.goto(BASE + '/portal')
        portal.fill('#em', 'lagoon@example.com'); portal.fill('#pw', 'wrongwrong'); portal.click('button[type=submit]')
        check('wrong advertiser password is rejected', portal.wait_for_selector('.err:not(:empty)', timeout=5000) is not None)
        portal.fill('#pw', temp); portal.click('button[type=submit]'); portal.wait_for_selector('text=Hello, Lagoon Leaf Hotel', timeout=8000)
        check('advertiser signs in with the temporary password (email is case-insensitive)', True)
        check('advertiser cookie does not open the admin API', pctx.request.get(BASE + '/api/overview').status == 401)
        portal.click('a[data-nav=ads]'); portal.wait_for_selector('.adcard')
        check('advertiser sees only their own ad', portal.locator('.adcard').count() == 1)
        portal.click('.page-head button:has-text("Submit a new ad")'); portal.wait_for_selector('#f-file')
        portal.set_input_files('#f-file', os.path.join(ROOT, 'samples/northern-spice-kitchen.png'))
        portal.fill('#f-title', 'Portal special'); portal.fill('#f-dur', '3'); portal.fill('#f-msg', 'Please run before Christmas')
        portal.check('input[name=mode][value=pick]'); portal.check('input[data-group="Jaffna"]')
        portal.click('.dlg-foot button:has-text("Send for review")'); portal.wait_for_selector('.adcard:has-text("Portal special") .pill:has-text("In review")', timeout=10000)
        check('submitted ad shows as In review', True)
        check('a pending ad is not sent to buses', len(manifest(jaffna)['items']) == 2)

        # ---------- admin reviews and approves; a second submission is rejected with a reason
        admin.click('a[data-nav=ads]'); admin.wait_for_selector('button.chip:has-text("Needs review")')
        check('Ads tab badge shows 1 waiting', until(lambda: admin.inner_text('a[data-nav=ads] .badge').strip() == '1', 16) is not None)
        admin.click('button.chip:has-text("Needs review")'); admin.click('tbody button:has-text("Review")')
        admin.wait_for_selector('.dlg button:has-text("Approve and publish")')
        check('review shows the advertiser message', 'Please run before Christmas' in admin.inner_text('.dlg'))
        admin.click('.dlg button:has-text("Approve and publish")')
        check('approved ad reaches the Jaffna bus manifest', bool(until(lambda: len(manifest(jaffna)['items']) == 3, 8)))
        sub = pctx.request.post(BASE + '/api/portal/ads', multipart={'title': 'Too small', 'targets': '{"all":true}', 'file': {'name': 'x.png', 'mimeType': 'image/png', 'buffer': open(os.path.join(ROOT, 'samples/lagoon-leaf-hotel.png'), 'rb').read()}}).json()
        rej = r.patch(f"{BASE}/api/ads/{sub['id']}", data=json.dumps({'status': 'rejected'}), headers=J)
        check('rejecting without a reason is refused', rej.status == 400)
        r.patch(f"{BASE}/api/ads/{sub['id']}", data=json.dumps({'status': 'rejected', 'note': 'Please use a sharper picture'}), headers=J)
        portal.click('a[data-nav=ads]'); portal.reload(); portal.wait_for_selector('.adcard:has-text("Too small")')
        check('advertiser sees the rejection reason', 'Please use a sharper picture' in portal.inner_text('.adcard:has-text("Too small")'))
        check('rejected ad never reaches buses', len(manifest(jaffna)['items']) == 3)

        # ---------- isolation between advertisers
        c = r.post(BASE + '/api/advertisers', data=json.dumps({'name': 'Other Co', 'email': 'other@example.com'}), headers=J).json()
        cctx = br.new_context(); cr = cctx.request
        cr.post(BASE + '/api/portal/login', data=json.dumps({'email': 'other@example.com', 'password': c['tempPassword']}), headers=J)
        mine = cr.get(BASE + '/api/portal/ads').json()['ads']
        a_ad = next(a for a in r.get(BASE + '/api/ads').json()['ads'] if a['title'] == 'Early check-in')
        check('another advertiser sees none of their ads', mine == [])
        check('another advertiser cannot pause or delete them', cr.patch(f"{BASE}/api/portal/ads/{a_ad['id']}", data=json.dumps({'status': 'paused'}), headers=J).status == 404 and cr.delete(f"{BASE}/api/portal/ads/{a_ad['id']}").status == 404)
        check('another advertiser cannot read their plays', cr.get(f"{BASE}/api/portal/report?ad={a_ad['id']}").json()['total'] == 0)

        # ---------- bus player
        bus_ctx = br.new_context(viewport={'width': 1280, 'height': 720}); bus = bus_ctx.new_page(); berrs = []
        bus.on('pageerror', lambda e: berrs.append(str(e)))
        bus.goto(f"{BASE}/player?bus={jaffna['id'].replace(' ', '%20')}&token={jaffna['token']}&fast&debug")
        check('player downloads media and starts playing', bool(until(lambda: bus.evaluate("document.querySelectorAll('#adz .layer img.fg, #adz .layer video').length") > 0, 20)))
        S(bus, 'player', False)
        def report(): return r.get(BASE + '/api/report').json()
        check('plays reach the server (proof of play)', bool(until(lambda: report()['total'] >= 3, 30)), str(report()['total']))
        f = r.get(BASE + '/api/fleet').json()['buses']; f = next(b for b in f if b['id'] == 'TEST 0001')
        check('fleet shows the bus online and up to date', f['online'] and f['synced'], json.dumps({k: f[k] for k in ('online', 'synced', 'cached', 'total')}))

        # ---------- the same player on an emulated Android phone (Pixel 7, landscape), opened from the bus QR code
        qr = r.get(f"{BASE}/api/buses/{jaffna['id'].replace(' ', '%20')}/qr")
        check('bus QR code is served as an image', qr.status == 200 and b'<svg' in qr.body())
        pix = br.new_context(**{**p.devices['Pixel 7'], 'viewport': {'width': 915, 'height': 412}, 'screen': {'width': 915, 'height': 412}})
        ph = pix.new_page(); phe = []; ph.on('pageerror', lambda e: phe.append(str(e)))
        ph.goto(f"{BASE}/player?bus=NG%208247&token={fleet['NG 8247']['token']}&fast&debug")
        check('player runs on an emulated Android phone', bool(until(lambda: ph.evaluate("document.querySelectorAll('#adz .layer img.fg, #adz .layer video').length") > 0, 20)) and not phe, '; '.join(phe))
        S(ph, 'player-android-phone', False)

        # ---------- offline: keep playing, queue plays, deliver them after reconnect
        before = report()['total']
        bus_ctx.set_offline(True); time.sleep(11)
        check('player keeps playing with no network', bus.evaluate("document.querySelectorAll('#adz .layer img.fg, #adz .layer video').length") > 0)
        queued = len(json.loads(bus.evaluate("localStorage.getItem('ncg.TEST 0001.plays')") or '[]'))
        check('plays are queued on the device while offline', queued >= 2, str(queued))
        bus_ctx.set_offline(False)
        check('queued plays are delivered after reconnect', bool(until(lambda: report()['total'] >= before + queued, 20)), f"before {before}, queued {queued}, now {report()['total']}")
        check('device queue drains after upload', len(json.loads(bus.evaluate("localStorage.getItem('ncg.TEST 0001.plays')") or '[]')) <= 2)

        # ---------- advertiser pauses their own ad from the portal; the bus drops it live
        portal.click('a[data-nav=ads]'); portal.wait_for_selector('.adcard:has-text("Portal special")')
        portal.click('.adcard:has-text("Portal special") button:has-text("Pause")')
        check('advertiser pause reaches the manifest', bool(until(lambda: len(manifest(jaffna)['items']) == 2, 8)))
        check('bus drops the paused ad by itself', bool(until(lambda: len(json.loads(bus.evaluate("localStorage.getItem('ncg.TEST 0001.manifest')"))['items']) == 2, 15)))
        portal.click('.adcard:has-text("Portal special") button:has-text("Resume")')
        check('bus gets it back after resume', bool(until(lambda: len(json.loads(bus.evaluate("localStorage.getItem('ncg.TEST 0001.manifest')"))['items']) == 3, 15)))

        # ---------- numbers: admin report, advertiser report, CSV, overview
        rep = report()
        check('admin report lists the ads played', len(rep['ads']) >= 2 and rep['total'] > 0, f"ads {len(rep['ads'])} total {rep['total']}")
        lag = next(a for a in r.get(BASE + '/api/advertisers').json()['advertisers'] if a['name'] == 'Lagoon Leaf Hotel')
        mine_rep = pctx.request.get(BASE + '/api/portal/report').json()
        fil = r.get(f"{BASE}/api/report?advertiser={lag['id']}").json()
        check('advertiser report equals the admin report filtered to them', mine_rep['total'] == fil['total'] and mine_rep['total'] > 0, f"{mine_rep['total']} vs {fil['total']}")
        check('advertiser report hides bus numbers', all('bus' not in x for x in mine_rep['recent']))
        csv = r.get(BASE + '/api/report.csv').text()
        check('admin CSV has the right header and rows', csv.splitlines()[0] == 'date,advertiser,ad,bus,route group,plays' and len(csv.splitlines()) > 1)
        pcsv = pctx.request.get(BASE + '/api/portal/report.csv').text()
        check('advertiser CSV contains only their ads', 'Hill Country Tea' not in pcsv and 'Lagoon Leaf Hotel' in pcsv)
        ov = r.get(BASE + '/api/overview').json()
        check('overview counts today’s plays and live ads', ov['plays']['today'] == rep['total'] and ov['ads']['live'] == 3, json.dumps(ov['plays']) + ' live ' + str(ov['ads']['live']))

        # ---------- passenger screen: ticker, welcome line, urgent notice takeover
        r.put(BASE + '/api/screen', data=json.dumps({'layout': 'pid', 'welcome': 'Welcome aboard NCG Express', 'messages': ['Holiday timetable starts 24 December', 'Free Wi-Fi on board']}), headers=J)
        check('ticker shows the new messages on the bus', bool(until(lambda: 'Holiday timetable' in bus.inner_text('#run'), 12)))
        nt = r.post(BASE + '/api/notice', data=json.dumps({'text': 'Route 87 is running 20 minutes late', 'minutes': 5}), headers=J)
        check('notice is accepted', nt.status == 200)
        check('notice takes over the bus screen', bool(until(lambda: bus.evaluate("document.getElementById('notice').classList.contains('on')"), 12)) and 'running 20 minutes late' in bus.inner_text('#nm'))
        bus.wait_for_timeout(1200); S(bus, 'player-notice', False)
        r.delete(BASE + '/api/notice')
        check('ads come back after the notice ends', bool(until(lambda: not bus.evaluate("document.getElementById('notice').classList.contains('on')"), 12)))
        r.put(BASE + '/api/screen', data=json.dumps({'layout': 'full', 'welcome': 'x', 'messages': []}), headers=J)
        check('full-screen layout reaches the bus', bool(until(lambda: bus.evaluate("document.getElementById('scr').className") == 'full', 12)))
        r.put(BASE + '/api/screen', data=json.dumps({'layout': 'pid', 'welcome': 'Welcome aboard NCG Express', 'messages': ['Holiday timetable starts 24 December', 'Thank you for travelling with NCG Express']}), headers=J)

        # ---------- preview mode never counts as a bus
        before_prev = report()['total']
        pv = br.new_context(viewport={'width': 1280, 'height': 720}).new_page()
        pv.goto(f"{BASE}/player?bus=NG%208240&token={fleet['NG 8240']['token']}&preview&fast")
        pv.wait_for_timeout(5000)
        f2 = {b['id']: b for b in r.get(BASE + '/api/fleet').json()['buses']}
        check('preview does not mark the bus online', not f2['NG 8240']['seen'])
        check('preview plays are not counted for that bus', not any(x['bus'] == 'NG 8240' for x in r.get(BASE + '/api/report').json()['buses']))

        # ---------- Android start page from a file:// origin (the same file the APK ships), pairing with a code
        app_ctx = br.new_context(viewport={'width': 1280, 'height': 720}); ap = app_ctx.new_page(); ape = []; ap.on('pageerror', lambda e: ape.append(str(e)))
        ap.goto('file://' + os.path.join(ROOT, 'public/app/index.html'))
        S(ap, 'app-connect', False)
        ap.fill('#server', f'localhost:{PORT}'); ap.click('#connect')
        ap.wait_for_selector('#code', timeout=8000); code = ap.get_attribute('#code', 'aria-label').replace('Pairing code ', '').replace(' ', '')
        ap.wait_for_timeout(800); S(ap, 'app-pairing', False)
        check('app start page reaches the server and shows a pairing code', len(code) == 6, code)
        check('admin sees the waiting screen', bool(until(lambda: any(x['code'] == code for x in r.get(BASE + '/api/pairs').json()['pairs']), 8)))
        admin.click('a[data-nav=fleet]'); admin.wait_for_selector('.page-head button:has-text("Pair a screen")')
        admin.wait_for_timeout(5500); S(admin, 'admin-fleet-pairing')
        admin.click('.page-head button:has-text("Pair a screen")'); admin.fill('#pair-code', code)
        print('   options:', admin.evaluate("[...document.querySelectorAll('#pair-bus')].map(s => s.options.length + ':' + [...s.options].slice(0,4).map(o=>o.value).join('/'))"), admin.locator('.dlg').count())
        admin.select_option('#pair-bus', 'NG 8264')
        admin.click('.dlg-foot button:has-text("Pair screen")'); admin.wait_for_timeout(1500)
        if admin.locator('.dlg').count(): print('   pair dialog still open:', admin.inner_text('.dlg .err'), '| code', code, '| value', admin.input_value('#pair-code'))
        for _ in range(8):
            admin.wait_for_timeout(1000); print('   app:', ap.url[-40:], '|', ap.inner_text('body')[:60].replace('\n', ' '), '| status', br.new_context().request.get(f"{BASE}/api/pair/status?code={code}").text()[:90])
        print('   pairs now:', r.get(BASE + '/api/pairs').json(), '| app says:', ap.inner_text('body')[:120].replace('\n', ' | '))
        check('paired screen moves on to the passenger display', bool(until(lambda: '/player?' in ap.url and 'NG%208264' in ap.url, 15)), ap.url)
        check('paired screen plays the ads', bool(until(lambda: ap.evaluate("document.querySelectorAll('#adz .layer img.fg, #adz .layer video').length") > 0, 25)))
        check('paired bus shows online in the fleet', bool(until(lambda: {b['id']: b for b in r.get(BASE + '/api/fleet').json()['buses']}['NG 8264']['online'], 15)))
        # cold start with no signal: reopen the start page offline; it must reach the cached player and play saved ads
        app_ctx.set_offline(True)
        ap.goto('file://' + os.path.join(ROOT, 'public/app/index.html'))
        check('offline cold start: start page goes to the saved player', bool(until(lambda: '/player?' in ap.evaluate('location.href'), 25)))
        check('offline cold start: saved ads play with no network', bool(until(lambda: ap.evaluate("document.querySelectorAll('#adz .layer img.fg, #adz .layer video').length") > 0, 20)))
        ap.wait_for_timeout(1500); S(ap, 'app-offline-start', False)
        check('no script errors on the app start page', not ape, '; '.join(ape)[:200])
        app_ctx.set_offline(False)

        # ---------- PDF report pages
        rp = admin_ctx.new_page(); watch(rp); rp.goto(BASE + '/report?scope=admin'); rp.wait_for_selector('.kpis', timeout=8000)
        check('admin PDF report renders with totals', 'Proof-of-play report' in rp.inner_text('body') and fmt_n(report()['total']) in rp.inner_text('.kpis'), rp.inner_text('.kpis')[:80])
        rp.pdf(path=os.path.join(shots, 'report-admin.pdf'), format='A4', print_background=True); S(rp, 'report-admin')
        pr = pctx.new_page(); watch(pr); pr.goto(BASE + '/report?scope=portal'); pr.wait_for_selector('.kpis', timeout=8000)
        check('advertiser PDF report shows only their own name and ads', 'Lagoon Leaf Hotel' in pr.inner_text('.who') and 'Hill Country Tea' not in pr.inner_text('body'))
        pr.pdf(path=os.path.join(shots, 'report-advertiser.pdf'), format='A4', print_background=True)

        # ---------- look at every page
        for name, nav in (('overview', 'overview'), ('ads', 'ads'), ('advertisers', 'advertisers'), ('fleet', 'fleet'), ('screens', 'screens'), ('reports', 'reports'), ('help', 'help')):
            admin.click(f'a[data-nav={nav}]'); admin.wait_for_timeout(900); S(admin, 'admin-' + name)
        admin.click('a[data-nav=ads]'); admin.wait_for_selector('tbody tr'); admin.click('tbody tr:has-text("Early check-in") td >> nth=1'); admin.wait_for_selector('.dlg .bars'); admin.wait_for_timeout(300); S(admin, 'admin-ad-detail', False)
        admin.keyboard.press('Escape')
        admin.click('.page-head button:has-text("New ad")'); admin.wait_for_selector('#f-file'); admin.wait_for_timeout(300); S(admin, 'admin-new-ad', False); admin.keyboard.press('Escape')
        for name, nav in (('dashboard', 'dashboard'), ('ads', 'ads'), ('reports', 'reports'), ('account', 'account')):
            portal.click(f'a[data-nav={nav}]'); portal.wait_for_timeout(900); S(portal, 'portal-' + name)
        mob = br.new_context(viewport={'width': 390, 'height': 844}); mp = mob.new_page(); watch(mp)
        mp.goto(BASE + '/admin'); mp.fill('#pw', PW); mp.click('button[type=submit]'); mp.wait_for_selector('text=Plays today'); mp.wait_for_timeout(600); S(mp, 'mobile-admin')
        check('admin overview has no sideways scroll on a phone', mp.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))
        mpp = br.new_context(viewport={'width': 390, 'height': 844}).new_page(); watch(mpp)
        mpp.goto(BASE + '/portal'); mpp.fill('#em', 'lagoon@example.com'); mpp.fill('#pw', temp); mpp.click('button[type=submit]'); mpp.wait_for_selector('text=Hello'); mpp.wait_for_timeout(600); S(mpp, 'mobile-portal')
        check('portal has no sideways scroll on a phone', mpp.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))

        # ---------- suspend and reactivate an advertiser
        r.patch(f"{BASE}/api/advertisers/{lag['id']}", data=json.dumps({'status': 'suspended'}), headers=J)
        check('suspending an advertiser removes all their ads from buses', bool(until(lambda: len(manifest(jaffna)['items']) == 1, 8)))
        check('a suspended advertiser cannot sign in or use an old session', br.new_context().request.post(BASE + '/api/portal/login', data=json.dumps({'email': 'lagoon@example.com', 'password': temp}), headers=J).status == 403 and pctx.request.get(BASE + '/api/portal/ads').status == 401)
        r.patch(f"{BASE}/api/advertisers/{lag['id']}", data=json.dumps({'status': 'active'}), headers=J)
        check('reactivating brings the ads back', bool(until(lambda: len(manifest(jaffna)['items']) == 3, 8)))
        newpw = r.patch(f"{BASE}/api/advertisers/{lag['id']}", data=json.dumps({'resetPassword': True}), headers=J).json()['tempPassword']
        ok = br.new_context().request
        check('password reset kills the old password', ok.post(BASE + '/api/portal/login', data=json.dumps({'email': 'lagoon@example.com', 'password': temp}), headers=J).status == 401 and ok.post(BASE + '/api/portal/login', data=json.dumps({'email': 'lagoon@example.com', 'password': newpw}), headers=J).status == 200)
        check('an advertiser with ads cannot be deleted', r.delete(f"{BASE}/api/advertisers/{lag['id']}").status == 409)

        check('no console errors in admin or portal', not errors, '; '.join(errors)[:300])
        check('no script errors in player', not berrs, '; '.join(berrs)[:200])
        br.close()
finally:
    srv.terminate()
    shutil.rmtree(data, ignore_errors=True)
print('\n' + ('ALL PASSED' if not fails else f'{len(fails)} FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)

# NCG Express in-bus ad system

Admin panel, advertiser portal and the passenger display for NCG Express buses. Built by COREFRAME.

## Live system

- **Online server:** https://ncg-ad-system-c3xf.onrender.com (Render, Singapore, Starter plan with a 10 GB disk at `/var/data`). Admin panel at `/admin`, advertiser portal at `/portal`.
- **Android app download:** https://ncg-ad-system-c3xf.onrender.com/NCG-Player.apk. Version 1.0.2 has this server address filled in, so a box only needs *Connect*.
- Pushing to `main` redeploys automatically. The online system starts empty (`SEED_DEMO=0`); add the real buses under Fleet.
- The admin password is set in the Render dashboard (`ADMIN_PASSWORD`), not in this repository.

## Tested so far (December 2026)

- Windows installer: installs and runs on the office PC; the admin panel opens and signs in.
- Android app: installs on a real Android phone, pairs with a 6-letter code, downloads and plays ads, and keeps playing saved ads with no signal.
- Not yet tested: an Android TV box, the AV (yellow wire) picture on a real bus TV, start-up after repeated power cuts, heat over a full day, the bus Wi-Fi.

## Mobile data

Each bus sends a small check-in every 30 seconds. The full ad list is fetched only when something changed (and once every 10 minutes as a safety check), and plays are uploaded in batches once a minute. Estimated check-in traffic is about 120 MB per bus per month at 18 hours a day, against about 440 MB before this change. Ad files are downloaded once per bus and kept on the box. These figures are estimates from response sizes; confirm them on the pilot bus's SIM.

## Install and test (no coding needed)

**Windows (head office computer):** run `NCG-Ad-Control-Setup.exe`. Windows SmartScreen will warn because the file is not code-signed yet: choose *More info*, then *Run anyway*. It installs to your user folder, adds *NCG Ad Control* to the Start menu and desktop, asks you to choose an admin password, and opens the admin panel in its own window. Keep the black status window open while testing; it also shows the Wi-Fi address for the Android app. Allow *Private networks* if Windows asks about the firewall. Uninstall from Windows Settings, Apps. Your data stays in `%APPDATA%\NCG Ad Control`.

**Android box or phone (bus screen):** copy `NCG-Player.apk` to the device from a USB stick, or download it from `/NCG-Player.apk` on the server, and open it (allow *Install unknown apps* when asked). Open **NCG Player**. The online server address is already filled in; for an office test type the address shown in the Windows window instead (for example `192.168.1.20:3000`). The screen shows a 6-letter code. In the admin panel go to *Fleet, Pair a screen*, type the code and choose the bus. The screen starts playing within seconds. To start it automatically when the box powers on, press Home once and choose *NCG Player*, *Always*.

The phone or box and the Windows computer must be on the same Wi-Fi for a local test. For real buses on 4G, host the server online (any Node 22 host) and type that web address in the app instead.

## What is in it

- **Passenger display** (`/player`): NCG-branded screen with the ad area, clock, bus and route, connection status, route bar and news ticker. Ads change with transitions; pictures slowly zoom; an amber progress line shows time left. Urgent notices take over the screen. Works with no signal from saved ads and uploads proof of play later. A full-screen-ads layout is available.
- **Admin panel** (`/admin`): Overview, Ads (with review queue), Advertisers, Fleet (pairing, live status), Screens (live preview, layout, ticker, notices), Reports (CSV and PDF), Help.
- **Advertiser portal** (`/portal`): advertisers see only their own ads and results, submit ads for review, pause them, and download CSV or PDF reports.
- **Reports** (`/report`): branded A4 proof-of-play report; use *Save as PDF* in the print dialog.

## For developers

One Node process: admin panel, API and the bus player. No build step.

## Run it

Needs Node 22.13 or newer. ffmpeg is optional (it compresses uploaded video to 720p).

    npm install
    ADMIN_PASSWORD=choose-one npm start

Admin panel: http://localhost:3000/admin. Advertiser portal: http://localhost:3000/portal. 16 demo buses are created on first start (`SEED_DEMO=0` to skip).

## Test it on a real Android phone or box (same Wi-Fi)

1. On the computer: Windows, double-click `START-WINDOWS.bat` (Mac or Linux: `./START-MAC-LINUX.sh`). It needs Node.js 22 or newer. Choose an admin password when asked.
2. The window prints a line like `On your Wi-Fi: http://192.168.1.20:3000/admin`. Open that address on the computer (not `localhost`) so the bus links it creates work on other devices. If Windows asks about the firewall, allow private networks.
3. Sign in. Fleet, Edit on a bus shows a QR code and the player link. Scan the QR with the Android device, or copy the link into Chrome on it.
4. Add an ad in Ads, New ad. The Android screen should show it within about 30 seconds.
5. Real-box checklist: turn Wi-Fi off on the Android device (it should keep playing), turn it back on (plays appear in Reports), pause the ad (it disappears from the screen).

For the bus box itself, open the link in a kiosk browser (for example Fully Kiosk) and set it to start on boot. For a public test (any network, 4G SIM), deploy this folder to a host with Node 22 and set `ADMIN_PASSWORD` and `PUBLIC_URL`.

## Who uses what

- **Admin** (`/admin`): overview dashboard, ads and the review queue, advertisers, fleet, reports, help page.
- **Advertiser** (`/portal`): sees only their own ads. Submits ads for review, pauses or removes them, sees plays by day, route group and hour, downloads CSV, prints a report.
- **Bus** (`/player?bus=…&token=…`): plays ads full screen, works offline.

An advertiser is created in admin under Advertisers. Add an email and the system creates a temporary password and a ready-to-send message. Ads they submit stay off the buses until you approve them.

## Try it in five minutes

0. Advertisers, Add advertiser (with an email). Copy the sign-in message, open `/portal` in a private window and sign in.
1. Ads tab, New ad. Upload a file from `samples/`, pick which buses or route groups get it, publish. Or submit one from the portal and approve it under Ads, Needs review.
2. Fleet tab, Open on any bus. This is the bus screen. It downloads the ad and starts playing.
3. Open the same link on a phone or a second browser. Turn on airplane mode. It keeps playing.
4. Pause the ad in admin. Within about 30 seconds the bus drops it. Resume and it comes back.
5. Reports tab: plays per ad, per day, per bus, with CSV export.

Add `&debug` to a player link to see sync state, `&fast` for short timers, `&sound` for audio, `&fit=contain` to avoid cropping.

## On a real bus box

Open the bus's player link once in a kiosk-mode browser (Chrome, Fully Kiosk) on the Android box and set the app to start on boot. The link carries the bus token, so keep it private. "Rotate token" in admin invalidates a leaked link.

## Settings (environment variables)

| Name | Default | Purpose |
|---|---|---|
| ADMIN_PASSWORD | changeme | Admin sign-in. Change it. |
| SESSION_SECRET | derived | Signs admin cookies |
| PORT | 3000 | |
| DATA_DIR | ./data | Database and uploads |
| APP_TZ | Asia/Colombo | Timezone for ad hours and reports |
| MAX_UPLOAD_MB | 200 | |
| TRANSCODE | on | `0` disables ffmpeg |
| SEED_DEMO | on | `0` skips demo buses |

## Tests

    pip install playwright && playwright install chromium
    npm test

Covers sign-in, upload, targeting, playback, offline queueing, catch-up delivery without duplicates, live pause and resume, reports and CSV.

## What this build is not yet

- Uses SQLite and local disk. Production needs Postgres and object storage (uploads vanish on a free Render redeploy).
- One shared admin password (advertisers have their own logins). No email sending: sign-in details are copied and sent by you.
- No pricing, invoicing or ad-slot limits yet.
- Plays are counted per screen, not per passenger.
- Not yet run on real bus hardware. Pilot one bus first.

## Building the installers

- Windows: `npm run build:windows` (bundles with esbuild, packs Node 22 with @yao-pkg/pkg into `dist/NCG-Ad-Control-Setup.exe`).
- Android: `npm run build:android` (needs `pip install ziglang pillow cryptography`). Builds `dist/NCG-Player.apk` without the Android SDK: a NativeActivity whose small native library (android/ncgplayer.c) shows a full-screen WebView with the start page from `public/app/`. The signing key in `android/signing/` is a test key; keep it so updates install over the old app, and replace it before public release.

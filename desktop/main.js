// NCG Ad Control for Windows: one .exe that installs itself, keeps its data in %APPDATA%,
// starts the server and opens the admin panel in its own window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';

const APP = 'NCG Ad Control';
const WIN = process.platform === 'win32';
const args = process.argv.slice(2);
const home = os.homedir();
const DATA_ROOT = WIN ? path.join(process.env.APPDATA || home, APP) : path.join(home, '.ncg-ad-control');
const INSTALL_DIR = WIN ? path.join(process.env.LOCALAPPDATA || home, 'Programs', APP) : null;
const INSTALLED_EXE = INSTALL_DIR ? path.join(INSTALL_DIR, APP + '.exe') : null;
const CONFIG = path.join(DATA_ROOT, 'config.json');
process.title = APP;

const say = (...l) => console.log(...l);
const line = () => say('─'.repeat(64));
const ps = (script) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8', windowsHide: true });
const esc = (s) => s.replace(/'/g, "''");
const pause = (msg = 'Press Enter to close this window.') => new Promise((r) => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(msg, () => { rl.close(); r(); }); });
const ask = (q) => new Promise((r) => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, (a) => { rl.close(); r(a.trim()); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function shortcut(lnk, target, icon, workDir) {
  return ps(`$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${esc(lnk)}');$s.TargetPath='${esc(target)}';$s.WorkingDirectory='${esc(workDir)}';` +
    `$s.IconLocation='${esc(icon)}';$s.Description='NCG Express in-bus advertising';$s.Save()`);
}
function folders() {
  const r = ps("[Environment]::GetFolderPath('Programs');[Environment]::GetFolderPath('Desktop')");
  const [programs, desktop] = (r.stdout || '').trim().split(/\r?\n/);
  return { programs: programs || path.join(process.env.APPDATA || home, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), desktop: desktop || path.join(home, 'Desktop') };
}
// cmd.exe has its own quoting rules: /s /c "<line>" passes <line> through untouched.
const cmd = (lineText) => spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${lineText}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore', windowsHide: true }).unref();
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NCGAdControl';

async function install() {
  line(); say(`  Installing ${APP}`); line();
  fs.mkdirSync(INSTALL_DIR, { recursive: true });
  fs.copyFileSync(process.execPath, INSTALLED_EXE);
  const ico = path.join(INSTALL_DIR, 'ncg.ico');
  fs.writeFileSync(ico, fs.readFileSync(path.join(__dirname, 'desktop', 'ncg.ico')));
  const { programs, desktop } = folders();
  shortcut(path.join(programs, APP + '.lnk'), INSTALLED_EXE, ico, INSTALL_DIR);
  shortcut(path.join(desktop, APP + '.lnk'), INSTALLED_EXE, ico, INSTALL_DIR);
  const reg = (name, type, val) => spawnSync('reg', ['add', UNINSTALL_KEY, '/v', name, '/t', type, '/d', val, '/f'], { windowsHide: true });
  reg('DisplayName', 'REG_SZ', APP); reg('DisplayIcon', 'REG_SZ', ico); reg('Publisher', 'REG_SZ', 'COREFRAME for NCG Express');
  reg('DisplayVersion', 'REG_SZ', VERSION); reg('InstallLocation', 'REG_SZ', INSTALL_DIR);
  reg('UninstallString', 'REG_SZ', `"${INSTALLED_EXE}" --uninstall`); reg('NoModify', 'REG_DWORD', '1'); reg('NoRepair', 'REG_DWORD', '1');
  say(`  Installed to ${INSTALL_DIR}`);
  say('  Added to the Start menu and the desktop as "NCG Ad Control".');
  say('  Starting it now…');
  // "start" gives the installed copy its own console window, so it can show its status and ask for the password.
  cmd(`start "${APP}" /D "${INSTALL_DIR}" "${INSTALLED_EXE}"`);
  await sleep(1500);
  process.exit(0);
}

async function uninstall() {
  line(); say(`  Removing ${APP}`); line();
  const { programs, desktop } = folders();
  for (const l of [path.join(programs, APP + '.lnk'), path.join(desktop, APP + '.lnk')]) fs.rmSync(l, { force: true });
  spawnSync('reg', ['delete', UNINSTALL_KEY, '/f'], { windowsHide: true });
  // The running .exe cannot delete itself, so a short background command removes the folder after we exit.
  cmd(`ping 127.0.0.1 -n 3 >nul & rmdir /s /q "${INSTALL_DIR}"`);
  say('  Removed the app and its shortcuts.');
  say(`  Your ads and reports are kept in ${DATA_ROOT}. Delete that folder to remove them too.`);
  await pause(); process.exit(0);
}

function portFree(port) {
  return new Promise((r) => { const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true))).listen(port, '0.0.0.0'); });
}
function isOurs(port) {
  return new Promise((r) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 1500 }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => r(/NCG Express ad system/.test(d))); });
    req.on('error', () => r(false)); req.on('timeout', () => { req.destroy(); r(false); });
  });
}
function openWindow(url) {
  if (!WIN) { spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); return; }
  // Edge "app" mode gives the admin panel its own window without browser tabs; otherwise the default browser.
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((f) => fs.existsSync(f));
  if (edge) spawn(edge, [`--app=${url}`, '--window-size=1440,900'], { detached: true, stdio: 'ignore' }).on('error', () => cmd(`start "" ${url}`)).unref();
  else cmd(`start "" ${url}`);
}
function lanUrls(port) {
  return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal && !/^169\.254\./.test(i.address)).map((i) => `http://${i.address}:${port}`);
}

const VERSION = '1.0.0';
async function main() {
  if (args.includes('--uninstall')) return uninstall();
  if (WIN && !args.includes('--portable') && path.resolve(process.execPath).toLowerCase() !== path.resolve(INSTALLED_EXE).toLowerCase()) return install();

  fs.mkdirSync(DATA_ROOT, { recursive: true });
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch {}
  line(); say(`  ${APP}  ·  NCG Express in-bus advertising  ·  v${VERSION}`); line();
  if (!cfg.adminPassword) {
    const gen = crypto.randomBytes(9).toString('base64url').slice(0, 10);
    say('  First start. Choose the password you will use to sign in to the admin panel.');
    const typed = await ask(`  Admin password (press Enter to use ${gen}): `);
    cfg.adminPassword = typed.length >= 4 ? typed : gen;
    cfg.sessionSecret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));
    say(`  Saved. Your admin password is: ${cfg.adminPassword}`);
  }
  let port = Number(cfg.port || 3000);
  if (await isOurs(port)) { say('  NCG Ad Control is already running. Opening it.'); openWindow(`http://localhost:${port}/admin`); await sleep(1500); process.exit(0); }
  while (!(await portFree(port))) port++;

  process.env.PORT = String(port);
  process.env.DATA_DIR = path.join(DATA_ROOT, 'data');
  process.env.ADMIN_PASSWORD = cfg.adminPassword;
  process.env.SESSION_SECRET = cfg.sessionSecret;
  process.env.NCG_QUIET = '1';
  await import('../server.js');

  const lan = lanUrls(port);
  say('');
  say(`  Admin panel        http://localhost:${port}/admin`);
  say(`  Advertiser portal  ${(lan[0] || 'http://localhost:' + port)}/portal`);
  say('');
  say('  For the Android app and phones on the same Wi-Fi, use this server address:');
  for (const u of lan) say(`      ${u.replace('http://', '')}`);
  if (!lan.length) say('      (not connected to a network)');
  say('');
  say(`  Admin password is in ${CONFIG}`);
  say(`  Data is stored in ${process.env.DATA_DIR}`);
  say('  If Windows asks about the firewall, allow "Private networks" so phones and boxes can connect.');
  line();
  say('  Keep this window open while the system is running. Close it to stop.');
  line();
  openWindow(`http://localhost:${port}/admin`);
}
main().catch(async (e) => { console.error('\n  Something went wrong:', e && e.message ? e.message : e); await pause(); process.exit(1); });

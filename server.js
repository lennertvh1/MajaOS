'use strict';
/*
 * MajaOS — a simple management system for your home server (in the style of ZimaOS/HexOS).
 * Runs as root on Debian 13 with ZFS, KVM/libvirt and Docker. No external dependencies: Node 18.11+.
 *
 * Environment variables (on the server in /etc/majaos/majaos.env):
 *   APP_PASSWORD     password from older installs (optional). Without a password you create an account the first time.
 *   SESSION_SECRET   fixed key for sign-ins; otherwise random per start
 *   PORT             web port if Settings has none; otherwise 80 (8080 in the demo)
 *   OLLAMA_URL       e.g. http://127.0.0.1:11434  (optional)
 *   VM_DIR           folder for VM disks (older installs; now in Settings → Storage)
 *   ISO_DIR          folder with ISOs and disk files (older installs; now in Settings → Storage)
 *   VM_NETWORK       network for new VMs: network=default (NAT) or bridge=br0
 *   APPDATA_DIR      app data (older installs; now in Settings → Storage, default /<first pool>/appdata)
 *   SHARES_DIR       where Unraid shares (/mnt/user/...) go (older installs; default the first pool)
 *   STACKS_DIR       compose files of the app store, default /opt/stacks (like Dockge)
 *   APP_UID/APP_GID  user for apps instead of Unraid's 99:100, default 1000:1000
 *   DATA_DIR         own settings, default /var/lib/majaos
 *   DEMO             1 = demo mode with sample data (no server needed)
 */
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

// Read a .env file next to server.js (handy during development).
(function loadDotEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    const val = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = val;
  }
})();
if (process.argv.includes('--demo')) process.env.DEMO = '1';

// Only load after reading .env: the modules read their settings when they are loaded.
const sys = require('./lib/system');
const hardware = require('./lib/hardware');
const docker = require('./lib/docker');
const vms = require('./lib/vms');
const vmmedia = require('./lib/vmmedia');
const wininstall = require('./lib/wininstall');
const linuxinstall = require('./lib/linuxinstall');
const isocatalog = require('./lib/isocatalog');
const jobs = require('./lib/jobs');
const storage = require('./lib/storage');
const appstore = require('./lib/appstore');
const settings = require('./lib/settings');
const ssh = require('./lib/ssh');
const network = require('./lib/network');
const dockernet = require('./lib/dockernet');
const vmnet = require('./lib/vmnet');
const ws = require('./lib/websocket');
const about = require('./lib/about');
const bays = require('./lib/bays');
const zpool = require('./lib/zpool');
const replace = require('./lib/replace');
const expand = require('./lib/expand');
const shadow = require('./lib/shadow');
const disks = require('./lib/disks');
const layout = require('./lib/layout');
const shortcuts = require('./lib/shortcuts');
const terminal = require('./lib/terminal');
const activity = require('./lib/activity');
const mcphttp = require('./lib/mcphttp');
const chats = require('./lib/chats');
const tlsCert = require('./lib/tls');
const shares = require('./lib/shares');
const files = require('./lib/files');
const sharelinks = require('./lib/sharelinks');
const tunnel = require('./lib/tunnel');
const auth = require('./lib/auth');
const datetime = require('./lib/datetime');
const release = require('./lib/release');
const updater = require('./lib/updater');
const debian = require('./lib/debian');
const onboarding = require('./lib/onboarding');
const virt = require('./lib/virt');
const paths = require('./lib/paths');
const migrate = require('./lib/migrate');
const backup = require('./lib/backup');
const kopia = require('./lib/kopia');
const vmsnap = require('./lib/vmsnap');
const sysbackup = require('./lib/sysbackup');
const ai = require('./lib/ai');
const issue = require('./lib/issue');
const keyboard = require('./lib/keyboard');
const mixed = require('./lib/mixed');
const unraid = require('./lib/unraid');
const fans = require('./lib/fans');
const spindown = require('./lib/spindown');
const macvlanShim = require('./lib/macvlanshim');
const ups = require('./lib/ups');
const peers = require('./lib/peers');
const peerbackup = require('./lib/peerbackup');
const vault = require('./lib/vault');

const CFG = {
  port: settings.listenPort(),
  ollamaUrl: (process.env.OLLAMA_URL || '').replace(/\/+$/, ''),
  password: process.env.APP_PASSWORD || '',
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  demo: process.env.DEMO === '1',
};

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

/* ---------------------------------------------------------------- helpers */

function rawRequest(urlStr, { method = 'GET', headers = {}, body, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, { method, headers, timeout }, (res) => resolve(res));
    req.on('timeout', () => req.destroy(new Error('Time-out connecting to ' + url.host)));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function requestJson(urlStr, opts = {}) {
  const res = await rawRequest(urlStr, opts);
  const chunks = [];
  for await (const c of res) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (res.statusCode >= 400) {
    const msg = (data && (data.error || data.message)) || text.slice(0, 200) || ('HTTP ' + res.statusCode);
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = res.statusCode;
    throw err;
  }
  return data;
}

function sendJson(res, status, obj) {
  if (status >= 400 && obj && obj.error) res.auditError = obj.error; // for the activity log
  let body = JSON.stringify(obj);
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  // Send large responses (the app catalogue is ~2 MB) compressed.
  if (body.length > 64 * 1024 && /\bgzip\b/.test((res.req && res.req.headers['accept-encoding']) || '')) {
    body = zlib.gzipSync(body); headers['Content-Encoding'] = 'gzip';
  }
  res.writeHead(status, headers);
  res.end(body);
}

async function readBody(req, limit = 1e6) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) { const e = new Error('Request too large'); e.status = 413; throw e; } chunks.push(c); }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try { return JSON.parse(text); } catch { const e = new Error('Invalid JSON'); e.status = 400; throw e; }
}

/* ---------------------------------------------------------------- auth */

function sign(value) { return crypto.createHmac('sha256', CFG.secret).update(value).digest('hex'); }
const SESSION_MS = 30 * 24 * 3600 * 1000;
// ok.<issued>.<id>[.<account>].<signature>: the id lets Sign out refuse this one cookie afterwards; without an account
// it is the owner's (the first account, and every cookie from before there were more).
function makeToken(user = '') { const v = 'ok.' + Date.now() + '.' + crypto.randomBytes(9).toString('base64url') + (user ? '.' + user : ''); return v + '.' + sign(v); }
function readToken(tok) {
  if (!tok) return null;
  const i = tok.lastIndexOf('.');
  if (i < 0) return null;
  const v = tok.slice(0, i), s = tok.slice(i + 1);
  const expected = sign(v);
  if (s.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected))) return null;
  const [, issued, id, user] = v.split('.');
  return { issued: Number(issued), id: id || '', user: user || null };
}
// Who a cookie belongs to: {name, role} (owner, admin or user), or null. Valid for 30 days, not from before that
// account's last password change or two-step verification, not signed out, and the account must still exist.
function validToken(tok) {
  const t = readToken(tok);
  if (!t || Date.now() - t.issued >= SESSION_MS || auth.isRevoked(t.id) || t.issued < auth.sessionsAfter(t.user)) return null;
  if (!t.user) return { name: auth.userName(), role: 'owner' };
  const a = auth.account(t.user);
  return a ? { name: a.name, role: a.role } : null;
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
// An account (own password) or APP_PASSWORD from older installs. Without both: create an account first (needsSetup).
const passwordEnabled = () => !!CFG.password || auth.hasPassword();
const needsSetup = () => !CFG.demo && !passwordEnabled();
function session(req) { return passwordEnabled() ? validToken(cookies(req).tb_session) : CFG.demo ? { name: 'demo', role: 'owner' } : null; }
function isAuthed(req) { return !!session(req); }
// The password of whoever is signed in (an account other than the owner has its own).
function checkPw(req, pw) {
  const who = session(req);
  return who && who.role !== 'owner' ? auth.verifyAccount(who.name, pw) : checkPassword(pw);
}
// Check the password again (sign in, terminal, making security less strict).
// An own password (the account, or chosen in Security) replaces APP_PASSWORD.
function checkPassword(pw) {
  if (auth.hasPassword()) return auth.verifyPassword(pw);
  if (!CFG.password) return false;
  const a = Buffer.from(String(pw || '')), b = Buffer.from(CFG.password);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Without "Stay signed in" the cookie disappears when the browser closes.
// Secure when the browser came over https (directly, or through a reverse proxy that says so).
const viaHttps = (req) => !!(req.socket.encrypted || /^https$/i.test(String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()));
function setSession(res, remember, user = '') {
  res.setHeader('Set-Cookie', `tb_session=${encodeURIComponent(makeToken(user))}; HttpOnly; SameSite=Strict; Path=/` + (remember === false ? '' : '; Max-Age=2592000') + (viaHttps(res.req) ? '; Secure' : ''));
}
const slow = () => new Promise((r) => setTimeout(r, 800)); // slow down guessing
const clientIp = (req) => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');

/* ---------------------------------------------------------------- system */

async function apiOverview() {
  const [cpu, gpu, store, found, gpus] = await Promise.all([
    sys.cpuPercent(), sys.gpuStats(), storage.storageSummary().catch(() => null), replace.look().catch(() => null), sys.gpuDevices(),
  ]);
  return {
    hostname: os.hostname(), uptime: sys.uptime(), version: sys.osName(),
    cpu: { ...sys.cpuInfo(), percent: cpu }, memory: sys.memory(),
    storage: store ? { ...store, repair: found && found.repair, alerts: (found && found.alerts) || [] } : store, gpu, gpus, gpuError: sys.gpuError(), diskEvents: storage.diskEvents(),
    ups: ups.brief(), smartTests: disks.activeTests(),
  };
}

// What another linked MajaOS server sees of this one on its Servers page (/api/peer/status).
peers.summary = async () => {
  const [ov, apps, vmList] = await Promise.all([apiOverview().catch(() => null), docker.listApps().catch(() => []), vms.listVms().catch(() => [])]);
  const briefs = [...peerbackup.jobsBrief(), ...sysbackup.jobsBrief(), ...backup.jobsBrief()];
  let build = null; try { build = JSON.parse(fs.readFileSync(path.join(__dirname, 'build.json'), 'utf8')); } catch { /* official version */ }
  return {
    id: peers.ownId(), name: os.hostname(), version: require('./package.json').version, build: build && build.commit ? String(build.commit).slice(0, 7) : null,
    os: sys.osName(), uptime: sys.uptime(),
    cpu: ov ? { percent: ov.cpu.percent, threads: ov.cpu.threads || null, brand: ov.cpu.brand || null } : null,
    memory: ov ? { total: ov.memory.total, available: ov.memory.available } : null,
    storage: ov && ov.storage ? { health: ov.storage.health, total: ov.storage.total, used: ov.storage.used, list: ov.storage.list || [], alerts: (ov.storage.alerts || []).length } : null,
    gpu: ov && ov.gpu ? { name: ov.gpu.name, util: ov.gpu.util, temp: ov.gpu.temp } : null,
    apps: { total: apps.length, running: apps.filter((a) => /^running$/i.test(a.state)).length, updates: apps.filter((a) => a.update === true).length },
    vms: { total: vmList.length, running: vmList.filter((v) => /^running$/i.test(v.state)).length },
    backups: { tasks: briefs.length, running: briefs.filter((b) => b.running).length, failed: briefs.filter((b) => !b.running && b.lastRun && b.lastRun.state === 'failed').length,
      last: briefs.map((b) => b.lastRun && b.lastRun.ended).filter(Boolean).sort((a, b) => b - a)[0] || null },
  };
};

/* ------------------------------------------------------------------ Ollama */

function needOllama() { return ai.ollamaBase(); }

// Pass Ollama's NDJSON stream on to the browser unchanged (model downloads).
async function proxyStream(res, urlPath, payload) {
  const up = await rawRequest(needOllama() + urlPath, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), timeout: 0,
  });
  res.writeHead(up.statusCode, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  up.pipe(res);
  res.on('close', () => up.destroy());
}

/* ------------------------------------------------------------------ router */

const MODEL_NAME = /^[\w.\-/:]{1,200}$/;

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method;

  if (p === '/api/config' && method === 'GET') {
    return sendJson(res, 200, {
      demo: CFG.demo, passwordEnabled: passwordEnabled(), needsLogin: passwordEnabled() && !isAuthed(req), ollama: ai.effective().provider === 'ollama',
      setup: needsSetup(), // no account yet: the welcome wizard creates one
      loginUser: true, // always a user name; older installs keep the one typed at their first sign-in
      language: settings.getSettings().language, clock: settings.getSettings().clock, experience: settings.getSettings().experience, port: settings.listenPort(),
      terminal: settings.getSettings().terminal, terminalPassword: settings.getSettings().terminalPassword && passwordEnabled(),
      onboarding: needsSetup() || (!!session(req) && session(req).role === 'owner' && !onboarding.getState().done), // show the welcome wizard
      account: session(req) ? session(req).name : null, role: session(req) ? session(req).role : null,
      serverIp: isAuthed(req) ? issue.homeIpv4() : null, // [IP] in an app's address: also right when MajaOS is opened through its public domain
    });
  }
  // First time: create an account (user name + password). Only possible while there is none yet.
  if (p === '/api/setup' && method === 'POST') {
    if (!needsSetup()) return sendJson(res, 409, { error: 'There is already an account. Sign in.' });
    if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return sendJson(res, 403, { error: 'Other origin refused' });
    const body = await readBody(req);
    if (body.password !== body.repeat) return sendJson(res, 400, { error: 'The two passwords do not match.' });
    const r = auth.createAccount(body.user, body.password);
    if (body.language || body.experience) settings.saveSettings({ language: body.language, experience: body.experience });
    removePasswordIssue();
    refreshIssue(); // "create your account" becomes "sign in"
    setSession(res, true);
    console.log(`Account ${r.user} created from ${clientIp(req)}.`);
    return sendJson(res, 200, r);
  }
  // Sign in: first the password, then (if two-step verification is on) a code from the app or a recovery code. An
  // account an administrator made can have two more steps first: choose its own password (mustChange), and link an
  // authenticator app (mfaRequired). Each step answers with the next one, or with the cookie.
  if (/^\/api\/login(\/(mfa|password|mfa-setup))?$/.test(p) && method === 'POST') {
    const ip = clientIp(req), body = await readBody(req);
    if (auth.lockedFor(ip)) return sendJson(res, 429, { error: 'Too many wrong attempts. Wait 5 minutes and try again.' });
    const label = (who) => (who || auth.userName() || 'admin') + '@' + os.hostname();
    // What comes after a step for this account (who = null: the owner).
    const next = (who, extra = {}) => {
      const a = who ? auth.account(who) : null;
      if (a && a.mustChange) return sendJson(res, 200, { changePassword: true, pending: auth.newPending(Date.now(), { who, step: 'password' }), ...extra });
      if (a && a.mfaRequired && !auth.mfaEnabled(who)) {
        return sendJson(res, 200, { setupMfa: true, pending: auth.newPending(Date.now(), { who, step: 'setup' }), ...auth.beginSetup(label(who), who), ...extra });
      }
      auth.succeeded(ip); setSession(res, body.remember, who || '');
      activity.add({ kind: 'signin', action: 'Signed in', who: who || auth.userName() || '', ip });
      return sendJson(res, 200, { ok: true, ...extra });
    };
    if (p === '/api/login') {
      if (needsSetup()) return sendJson(res, 409, { error: 'There is no account yet. Create one first.', setup: true });
      const name = String(body.user || '').trim().toLowerCase();
      let who;
      if (auth.account(name)) {
        if (!auth.verifyAccount(name, body.password)) { auth.failed(ip); activity.add({ kind: 'signin', action: 'Sign-in failed', who: name, ip, ok: false, error: 'Wrong password' }); await slow(); return sendJson(res, 401, { error: 'Wrong user name or password' }); }
        who = name;
      } else {
        if (!checkPassword(body.password) || !auth.checkUser(body.user)) { auth.failed(ip); activity.add({ kind: 'signin', action: 'Sign-in failed', who: name.slice(0, 40), ip, ok: false, error: 'Wrong user name or password' }); await slow(); return sendJson(res, 401, { error: 'Wrong user name or password' }); }
        auth.claimUser(body.user);
        who = null;
      }
      if (auth.mfaEnabled(who)) return sendJson(res, 200, { mfa: true, pending: auth.newPending(Date.now(), { who, step: 'mfa' }) });
      return next(who);
    }
    if (p === '/api/login/mfa') {
      const r = auth.usePending(body.pending, body.code);
      if (r.result === 'expired') return sendJson(res, 401, { error: 'Your sign-in expired. Type your password again.', expired: true });
      if (r.result !== 'ok') { auth.failed(ip); activity.add({ kind: 'signin', action: 'Sign-in failed', who: (auth.peekPending(body.pending) || {}).who || auth.userName() || '', ip, ok: false, error: 'That code is not correct.' }); await slow(); return sendJson(res, 401, { error: 'That code is not correct.' }); }
      return next(r.who, { recovery: !!r.recovery, recoveryLeft: r.recoveryLeft });
    }
    const pend = auth.peekPending(body.pending);
    if (!pend || pend.step !== (p === '/api/login/password' ? 'password' : 'setup')) return sendJson(res, 401, { error: 'Your sign-in expired. Type your password again.', expired: true });
    if (p === '/api/login/password') {
      if (body.password !== body.repeat) return sendJson(res, 400, { error: 'The two passwords do not match.' });
      auth.setAccountPassword(pend.who, body.password);
      // The same password for the shared folders, so there is one to remember.
      await shares.setPassword(pend.who, body.password).catch((e) => console.error(`Samba password of ${pend.who}: ${e.message}`));
      auth.dropPending(body.pending);
      return next(pend.who);
    }
    const out = auth.finishSetup(body.code, Date.now(), pend.who); // throws on a wrong code: the step stays
    auth.dropPending(body.pending);
    auth.succeeded(ip); setSession(res, body.remember, pend.who || '');
    return sendJson(res, 200, { ok: true, recovery: out.recovery });
  }
  if (p === '/api/logout' && method === 'POST') {
    const t = readToken(cookies(req).tb_session);
    if (t) auth.revoke(t.id, t.issued + SESSION_MS);
    res.setHeader('Set-Cookie', 'tb_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return sendJson(res, 200, { ok: true });
  }
  // Pairing the MajaOS Backup app on a PC: without sign-in, with a one-time code valid for 15 minutes (lib/kopia.js).
  const pair = p.match(/^\/api\/backup\/pair\/([A-Za-z0-9-]{1,20})$/);
  if (pair && method === 'GET' && !CFG.demo) {
    res.setHeader('Access-Control-Allow-Origin', '*'); // the app requests it from another address
    const r = kopia.usePairing(pair[1], clientIp(req));
    if (r.status !== 200) await slow();
    return sendJson(res, r.status, r.data || { error: r.status === 429 ? 'Too many wrong codes. Wait 5 minutes and try again.' : 'That pairing code is wrong or has expired.' });
  }
  // A Windows VM that installs itself reports its steps here (lib/wininstall.js): without sign-in, with the one-time
  // token from its answer file. Over plain http too (toHttps lets it through): Windows has no reason to trust our certificate.
  const winReport = p.match(/^\/api\/vm-install\/report\/([a-f0-9]{32})\/(specialize|done)$/);
  if (winReport && (method === 'POST' || method === 'GET') && !CFG.demo) {
    const r = await wininstall.report(winReport[1], winReport[2]).catch(() => null);
    if (!r) { await slow(); return sendJson(res, 404, { error: 'Unknown installation.' }); }
    return sendJson(res, 200, r);
  }
  // Linking another MajaOS server (lib/peers.js): it proves it knows one of our pairing codes. Over https only.
  if (p === '/api/peers/pair' && method === 'POST' && !CFG.demo) {
    if (!req.socket.encrypted) return sendJson(res, 403, { error: 'Link servers over https.' });
    try { return sendJson(res, 200, peers.acceptPairing(await readBody(req, 64e3), clientIp(req))); }
    catch (e) { if (e.status === 403) await slow(); throw e; }
  }
  // A linked server: only /api/peer/*, with its own token (never the cookie).
  if (p.startsWith('/api/peer/') && !CFG.demo) {
    const peer = peers.authPeer(req);
    if (!peer) { await slow(); return sendJson(res, 401, { error: 'This server isn\'t linked.' }); }
    const body = method === 'POST' ? await readBody(req) : {};
    return sendJson(res, 200, await peers.handlePeerApi(peer, method, p, body, url));
  }
  // The own CA, so a device can trust the HTTPS certificate. Public: it holds no secret.
  if (p === '/api/tls/ca.crt' && method === 'GET') {
    const pem = tlsCert.caPem();
    if (!pem) return sendJson(res, 404, { error: 'There is no certificate yet.' });
    res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="majaos-ca.crt"', 'Cache-Control': 'no-store' });
    return res.end(pem);
  }
  // The demo adapter fetches a real site icon through here. On a normal server this stays behind sign-in.
  if (p === '/api/shortcuts/fetch-icon' && method === 'POST') {
    if (!CFG.demo && !isAuthed(req)) return sendJson(res, 401, { error: 'Not signed in' });
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return sendJson(res, 403, { error: 'Other origin refused' });
    const got = await shortcuts.fetchFavicon(shortcuts.normalizeUrl((await readBody(req)).url));
    return sendJson(res, 200, { icon: got ? 'data:' + got.type + ';base64,' + got.buf.toString('base64') : null });
  }
  const who = session(req);
  if (!who) return sendJson(res, 401, { error: 'Not signed in' });
  if (CFG.demo) return sendJson(res, 409, { error: 'Demo mode: the browser uses sample data.' });
  // An account with the role user: Files on the shared folders it may use, and its own password and two-step
  // verification. Everything else is refused here, before any route.
  const USER_ROUTES = /^\/api\/(mfa(\/(setup|enable|disable|recovery))?|password|shares|shares\/[^/]+\/files|files\/locate)$/;
  if (who.role === 'user' && !USER_ROUTES.test(p)) return sendJson(res, 403, { error: 'Your account can\'t do this. Ask an administrator.' });

  // The activity log (lib/activity.js): what this request did, by whom, once the answer is sent. An app is logged
  // by its name (looked up now: after Remove it is gone).
  if (activity.describe(method, p, url.searchParams)) {
    const appId = (p.match(/^\/api\/apps\/([^/]+)/) || [])[1];
    const appName = appId && !/^(custom|compose|check-updates|draft)$/.test(appId)
      ? docker.docker('GET', `/containers/${encodeURIComponent(decodeURIComponent(appId))}/json`).then((c) => String((c && c.Name) || '').replace(/^\//, '')).catch(() => '') : null;
    const via = /^(mcp|ai)$/.test(req.headers['x-majaos-via'] || '') ? req.headers['x-majaos-via'] : 'web';
    res.on('finish', async () => {
      const name = appName ? await appName : '';
      const extra = { ...(name ? { target: name } : {}), ...(req.audit || {}) };
      activity.fromRequest({ method, path: p, query: url.searchParams, who: who.name, via, ip: clientIp(req), status: res.statusCode, extra, error: res.auditError });
    });
  }

  // Protection against CSRF: requests that change things must come from the same origin.
  if (method !== 'GET') {
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return sendJson(res, 403, { error: 'Other origin refused' });
  }

  let m;
  if (p === '/api/system/details' && method === 'GET') return sendJson(res, 200, await sys.details());
  if (p === '/api/hardware' && method === 'GET') return sendJson(res, 200, await hardware.inventory());
  // UPS through NUT (lib/ups.js): status, where it is connected, and when the server shuts down.
  if (p === '/api/ups' && method === 'GET') return sendJson(res, 200, await ups.status());
  if (p === '/api/ups' && method === 'POST') return sendJson(res, 200, await ups.apply(await readBody(req)));
  if (p === '/api/ups/scan' && method === 'POST') return sendJson(res, 200, await ups.scan(await readBody(req)));
  // Cooling (lib/fans.js): temperatures and fans; a channel's mode (auto, fixed, curve) and own names.
  if (p === '/api/fans' && method === 'GET') return sendJson(res, 200, await fans.status());
  if (p === '/api/fans/probe' && method === 'POST') return sendJson(res, 200, await fans.probe());
  if (p === '/api/fans/diagnose' && method === 'POST') return sendJson(res, 200, await fans.diagnose({ fresh: !!(await readBody(req)).fresh }));
  if (p === '/api/fans/install' && method === 'POST') return sendJson(res, 200, await fans.installDriver(await readBody(req)));
  if (p === '/api/fans/detect' && method === 'POST') return sendJson(res, 200, fans.detect());
  if (p === '/api/fans/detect' && method === 'GET') return sendJson(res, 200, fans.progress());
  if (p === '/api/fans/channel' && method === 'POST') { const b = await readBody(req); return sendJson(res, 200, await fans.save(String(b.id || ''), b)); }
  if (p === '/api/fans/name' && method === 'POST') { const b = await readBody(req); return sendJson(res, 200, fans.rename(String(b.id || ''), b.name)); }
  if (p === '/api/overview' && method === 'GET') return sendJson(res, 200, await apiOverview());
  // Restart or shut down the server. Answer first, only then the command (otherwise the answer never arrives).
  if (p === '/api/system/power' && method === 'POST') {
    const action = (await readBody(req)).action;
    if (action !== 'reboot' && action !== 'shutdown') return sendJson(res, 400, { error: 'Choose restart or shut down.' });
    console.log(`Server ${action === 'reboot' ? 'restarted' : 'shut down'} from ${clientIp(req)}.`);
    sendJson(res, 200, { ok: true, action });
    setTimeout(() => sys.run('systemctl', [action === 'reboot' ? 'reboot' : 'poweroff'], { timeout: 30000 }).catch((e) => console.error('Power action failed: ' + e.message)), 1000);
    return;
  }

  if (p === '/api/apps' && method === 'GET') {
    const apps = await docker.listApps();
    const upd = appstore.updateStates();
    return sendJson(res, 200, apps.map((a) => ({ ...a, icon: a.icon || appstore.iconFor(a.image, a.name), updateJob: upd[a.name] || null })));
  }
  if (p === '/api/layout' && method === 'GET') return sendJson(res, 200, layout.getLayout());
  if (p === '/api/layout' && method === 'POST') return sendJson(res, 200, layout.saveLayout(await readBody(req)));
  if (p === '/api/shortcuts' && method === 'GET') return sendJson(res, 200, shortcuts.list());
  if (p === '/api/shortcuts' && method === 'POST') return sendJson(res, 200, await shortcuts.create(await readBody(req, 2e6)));
  if ((m = p.match(/^\/api\/shortcuts\/([^/]+)\/icon$/)) && method === 'GET') {
    const ic = shortcuts.icon(decodeURIComponent(m[1]));
    if (!ic) return sendJson(res, 404, { error: 'This shortcut has no icon.' });
    res.writeHead(200, { 'Content-Type': ic.type, 'Content-Length': ic.size, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(ic.path).pipe(res);
    return;
  }
  if ((m = p.match(/^\/api\/shortcuts\/([^/]+)$/)) && method === 'POST') return sendJson(res, 200, await shortcuts.update(decodeURIComponent(m[1]), await readBody(req, 2e6)));
  if ((m = p.match(/^\/api\/shortcuts\/([^/]+)$/)) && method === 'DELETE') return sendJson(res, 200, shortcuts.remove(decodeURIComponent(m[1])));
  if (p === '/api/apps/custom/inspect' && method === 'POST') return sendJson(res, 200, await appstore.inspectImage((await readBody(req)).image));
  if (p === '/api/apps/custom' && method === 'POST') return sendJson(res, 200, await appstore.installCustom(await readBody(req)));
  if (p === '/api/apps/draft' && method === 'POST') return sendJson(res, 200, await appstore.draft(await readBody(req)));
  if (p === '/api/apps/compose' && method === 'POST') return sendJson(res, 200, await appstore.installCompose(await readBody(req)));
  if (p === '/api/apps/check-updates' && method === 'POST') return sendJson(res, 200, await docker.checkUpdates(true));
  if ((m = p.match(/^\/api\/apps\/([^/]+)\/logs$/)) && method === 'GET') {
    const tail = Math.min(2000, Math.max(10, Number(url.searchParams.get('tail')) || 200));
    return sendJson(res, 200, await docker.logs(decodeURIComponent(m[1]), tail));
  }
  // Updating is a job with progress and a log (lib/appstore.js), followed through /api/store/jobs/:id.
  if ((m = p.match(/^\/api\/apps\/([^/]+)\/update$/)) && method === 'POST') return sendJson(res, 200, await appstore.startUpdate(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/apps\/([^/]+)\/(start|stop|restart)$/)) && method === 'POST') {
    await docker.appAction(decodeURIComponent(m[1]), m[2]);
    return sendJson(res, 200, { ok: true });
  }

  if ((m = p.match(/^\/api\/apps\/([^/]+)\/settings$/)) && method === 'GET') return sendJson(res, 200, await docker.appSettings(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/apps\/([^/]+)\/settings$/)) && method === 'POST') {
    return sendJson(res, 200, await docker.saveAppSettings(decodeURIComponent(m[1]), await readBody(req)));
  }
  if ((m = p.match(/^\/api\/apps\/([^/]+)\/compose$/)) && method === 'POST') {
    return sendJson(res, 200, await docker.saveCompose(decodeURIComponent(m[1]), (await readBody(req)).text));
  }
  if ((m = p.match(/^\/api\/apps\/([^/]+)\/compose-form$/)) && method === 'POST') {
    return sendJson(res, 200, await docker.saveComposeForm(decodeURIComponent(m[1]), (await readBody(req)).form || {}));
  }
  if ((m = p.match(/^\/api\/apps\/([^/]+)\/exec$/)) && method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, await docker.execIn(decodeURIComponent(m[1]), body.cmd, body.cwd));
  }
  if ((m = p.match(/^\/api\/apps\/([^/]+)$/)) && method === 'DELETE') {
    return sendJson(res, 200, await appstore.uninstall(decodeURIComponent(m[1]), url.searchParams.get('data') === '1'));
  }

  if (p === '/api/store' && method === 'GET') return sendJson(res, 200, await appstore.catalog(url.searchParams.get('refresh') === '1'));
  if ((m = p.match(/^\/api\/store\/apps\/([0-9a-f]{12})$/)) && method === 'GET') return sendJson(res, 200, await appstore.details(m[1]));
  if ((m = p.match(/^\/api\/store\/apps\/([0-9a-f]{12})\/install$/)) && method === 'POST') {
    return sendJson(res, 200, await appstore.install(m[1], await readBody(req)));
  }
  if ((m = p.match(/^\/api\/store\/jobs\/([0-9a-f]{12})$/)) && method === 'GET') return sendJson(res, 200, appstore.jobStatus(m[1]));

  // Everything running in the background, for the Jobs list in the header (lib/jobs.js).
  if (p === '/api/jobs' && method === 'GET') return sendJson(res, 200, jobs.list());
  if (p === '/api/jobs/dismiss' && method === 'POST') return sendJson(res, 200, jobs.dismiss(await readBody(req)));
  if (p === '/api/jobs/history' && method === 'GET') return sendJson(res, 200, jobs.history(Object.fromEntries(url.searchParams)));
  if (p === '/api/jobs/history' && method === 'DELETE') return sendJson(res, 200, jobs.clearHistory());
  if (p === '/api/vms' && method === 'GET') return sendJson(res, 200, (await vms.listVms()).map((v) => ({ ...v, install: wininstall.summary(v.id) })));
  // Windows, installed automatically (lib/wininstall.js).
  if (p === '/api/vm-install' && method === 'POST') {
    const body = await readBody(req);
    req.audit = { target: String(body.name || '') };
    // Linux and Home Assistant OS (lib/linuxinstall.js) share the jobs of the Windows installation.
    if (body.os === 'haos') return sendJson(res, 200, await linuxinstall.startHaos(body));
    if (body.os && body.os !== 'windows') return sendJson(res, 200, await linuxinstall.start(body));
    return sendJson(res, 200, await wininstall.start(body));
  }
  if ((m = p.match(/^\/api\/vm-install\/([^/]+)$/)) && m[1] !== 'report') {
    const name = decodeURIComponent(m[1]);
    if (method === 'GET') return sendJson(res, 200, wininstall.progress(name));
    if (method === 'DELETE') return sendJson(res, 200, await wininstall.dismiss(name));
  }
  if (p === '/api/vms' && method === 'POST') return sendJson(res, 200, await vms.createVm(await readBody(req)));
  if (p === '/api/virt' && method === 'GET') return sendJson(res, 200, await virt.check());
  if (p === '/api/vm-options' && method === 'GET') return sendJson(res, 200, await vms.vmOptions());
  // Files for VMs: upload (the file is the body), download from a link, follow or stop that job, browse the pools.
  if (p === '/api/vm-media/upload' && method === 'PUT') {
    const name = url.searchParams.get('name') || '';
    req.audit = { target: name };
    return sendJson(res, 200, await vmmedia.upload(req, name));
  }
  if (p === '/api/vm-media/download' && method === 'POST') {
    const body = await readBody(req);
    req.audit = { target: String(body.url || '').slice(0, 300) };
    return sendJson(res, 200, await vmmedia.download(body));
  }
  // Installation discs to download, per system and version (lib/isocatalog.js).
  if (p === '/api/vm-media/catalog' && method === 'GET') return sendJson(res, 200, await isocatalog.versions(url.searchParams.get('os') || ''));
  if (p === '/api/vm-media/catalog' && method === 'POST') {
    const body = await readBody(req);
    req.audit = { target: String(body.os || '') + ' ' + String(body.version || '') };
    return sendJson(res, 200, await isocatalog.download(body));
  }
  if (p === '/api/vm-media/jobs' && method === 'GET') return sendJson(res, 200, vmmedia.listJobs());
  if ((m = p.match(/^\/api\/vm-media\/jobs\/([0-9a-f]{12})$/))) {
    if (method === 'GET') return sendJson(res, 200, vmmedia.getJob(m[1]));
    if (method === 'DELETE') return sendJson(res, 200, vmmedia.stopJob(m[1]));
  }
  if (p === '/api/folders' && method === 'GET') return sendJson(res, 200, await appstore.folderSuggestions(url.searchParams.get('path') || ''));
  if (p === '/api/vm-media/browse' && method === 'GET') return sendJson(res, 200, await vmmedia.browse(url.searchParams.get('path') || ''));
  if (p === '/api/vm-networks' && method === 'GET') return sendJson(res, 200, await vmnet.listVmNetworks());
  if (p === '/api/vm-networks' && method === 'POST') return sendJson(res, 200, await vmnet.createVmNetwork(await readBody(req)));
  if ((m = p.match(/^\/api\/vm-networks\/([^/]+)\/start$/)) && method === 'POST') return sendJson(res, 200, await vmnet.startVmNetwork(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/vm-networks\/([^/]+)$/)) && method === 'DELETE') return sendJson(res, 200, await vmnet.deleteVmNetwork(decodeURIComponent(m[1])));
  // Snapshots of a VM (lib/vmsnap.js).
  if ((m = p.match(/^\/api\/vms\/([^/]+)\/snapshots$/)) && method === 'GET') return sendJson(res, 200, await vmsnap.listSnapshots(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/vms\/([^/]+)\/snapshots$/)) && method === 'POST') return sendJson(res, 200, await vmsnap.createSnapshot(decodeURIComponent(m[1]), await readBody(req)));
  if ((m = p.match(/^\/api\/vms\/([^/]+)\/snapshots\/([^/]+)\/revert$/)) && method === 'POST') return sendJson(res, 200, await vmsnap.revertSnapshot(decodeURIComponent(m[1]), decodeURIComponent(m[2])));
  if ((m = p.match(/^\/api\/vms\/([^/]+)\/snapshots\/([^/]+)$/)) && method === 'DELETE') return sendJson(res, 200, await vmsnap.deleteSnapshot(decodeURIComponent(m[1]), decodeURIComponent(m[2])));
  if ((m = p.match(/^\/api\/vms\/([^/]+)$/)) && method === 'GET') return sendJson(res, 200, await vms.vmDetails(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/vms\/([^/]+)$/)) && method === 'DELETE') {
    return sendJson(res, 200, await vms.deleteVm(decodeURIComponent(m[1]), url.searchParams.get('disks') === '1'));
  }
  if ((m = p.match(/^\/api\/vms\/([^/]+)\/settings$/)) && method === 'POST') {
    return sendJson(res, 200, await vms.saveSettings(decodeURIComponent(m[1]), await readBody(req)));
  }
  if ((m = p.match(/^\/api\/vms\/([^/]+)\/(start|stop|reboot|pause|resume|force-stop|reset)$/)) && method === 'POST') {
    await vms.vmAction(decodeURIComponent(m[1]), m[2]);
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/settings' && method === 'GET') {
    const s = settings.getSettings();
    const sshState = CFG.demo
      ? { installed: true, enabled: !!s.ssh, active: !!s.ssh }
      : await ssh.status().catch(() => ({ installed: false, enabled: false, active: false }));
    return sendJson(res, 200, { ...s, port: settings.listenPort(), sshState });
  }
  if (p === '/api/tls' && method === 'GET') {
    return sendJson(res, 200, { enabled: settings.getSettings().https !== false, port: settings.httpsPort(), listening: !!secure, ...(tlsCert.info() || {}) });
  }
  if (p === '/api/settings' && method === 'POST') {
    const body = await readBody(req);
    const beforePort = settings.listenPort();
    const before = settings.getSettings();
    let saved;
    try { saved = settings.saveSettings(body, { checkPassword }); }
    catch (e) { if (e.status === 403) await new Promise((r) => setTimeout(r, 800)); throw e; } // slow down guessing
    // The file is the wish; systemctl is what the server actually does. A failure puts the wish back.
    if (body.ssh != null && !!saved.ssh !== !!before.ssh && !CFG.demo) {
      try { await ssh.apply(saved.ssh); }
      catch (e) {
        try { settings.saveSettings({ ssh: !!before.ssh }, { checkPassword: () => true }); } catch { /* the systemctl error is the one to show */ }
        throw e;
      }
    }
    // Listen on the new port before answering, and keep the old one until this response has left.
    if (body.port != null && settings.listenPort() !== beforePort) {
      try { await bind(settings.listenPort()); }
      catch (e) {
        try { settings.saveSettings({ port: beforePort }, { checkPassword: () => true }); } catch { /* the listen error is the one to show */ }
        const wanted = Number(body.port);
        if (e.code === 'EADDRINUSE') throw Object.assign(new Error(`Port ${wanted} is already in use. Choose another port.`), { status: 409 });
        if (e.code === 'EACCES' || e.code === 'EPERM') throw Object.assign(new Error(`Port ${wanted} needs MajaOS to run as root. Choose a port above 1024.`), { status: 409 });
        throw Object.assign(new Error(e.message || 'The port could not be changed.'), { status: 409 });
      }
      tunnel.retarget().catch((err) => console.error('Remote access: ' + err.message));
    }
    // HTTPS on, off or on another port. Answer first over the old connection, then switch.
    if ((body.https != null && (saved.https !== false) !== (before.https !== false)) || (body.httpsPort != null && settings.httpsPort() !== (secure && secure.port))) {
      if (saved.https !== false && settings.httpsPort() === settings.listenPort()) {
        settings.saveSettings({ https: before.https !== false, httpsPort: before.httpsPort || settings.httpsPort() }, { checkPassword: () => true });
        throw Object.assign(new Error('HTTPS needs another port than the web port.'), { status: 409 });
      }
      setTimeout(() => startHttps().catch((e) => console.error('HTTPS could not start: ' + e.message)), 500);
    }
    refreshIssue(); // http/https and the ports on the server's screen
    return sendJson(res, 200, { ...saved, port: settings.listenPort(), httpsPort: settings.httpsPort() });
  }
  // What Cursor needs to talk to this server. The token is a normal session (30 days); the password never leaves this check.
  if (p === '/api/mcp' && method === 'GET') {
    return sendJson(res, 200, { user: auth.userName() || '', passwordEnabled: passwordEnabled(), terminal: !!settings.getSettings().terminal, enabled: settings.getSettings().mcp !== false, publicUrl: tunnel.publicUrl() });
  }
  if (p === '/api/mcp/token' && method === 'POST') {
    const body = await readBody(req);
    if (passwordEnabled() && !checkPassword(body.password)) { await slow(); return sendJson(res, 401, { error: 'Wrong password' }); }
    return sendJson(res, 200, { token: makeToken(), user: auth.userName() || '' });
  }
  // Terminal: first a one-time ticket (with the password if Security asks for it), then the WebSocket.
  if (p === '/api/terminal/ticket' && method === 'POST') {
    const s0 = settings.getSettings();
    if (!s0.terminal) return sendJson(res, 403, { error: 'The terminal is turned off. Turn it on in Settings → Security.' });
    const body = await readBody(req);
    if (s0.terminalPassword && !checkPassword(body.password)) {
      await new Promise((r) => setTimeout(r, 800)); // slow down guessing
      return sendJson(res, 401, { error: 'Wrong password' });
    }
    req.audit = { action: 'Opened the terminal' };
    return sendJson(res, 200, { ticket: terminal.newTicket() });
  }
  // One command on the server (the MCP server). Same switch and password as the terminal.
  if (p === '/api/terminal/run' && method === 'POST') {
    const s0 = settings.getSettings();
    if (!s0.terminal) return sendJson(res, 403, { error: 'The terminal is turned off. Turn it on in Settings → Security.' });
    const body = await readBody(req);
    if (s0.terminalPassword && !checkPassword(body.password)) {
      await new Promise((r) => setTimeout(r, 800));
      return sendJson(res, 401, { error: 'Wrong password' });
    }
    console.log('A command ran through the terminal' + (clientIp(req) ? ' from ' + clientIp(req) : '') + '.');
    req.audit = { target: String(body.command || '').slice(0, 300) };
    return sendJson(res, 200, await terminal.runCommand(body.command, { timeout: body.timeout }));
  }
  // Manage two-step verification (Settings → Security). Password needed to start, password + code to turn it off.
  const own = who.role === 'owner' ? null : who.name; // whose two-step verification and password
  if (p === '/api/mfa' && method === 'GET') return sendJson(res, 200, { ...auth.status(own), available: passwordEnabled(), passwordChanged: own ? (auth.account(own) || {}).password?.changed || null : auth.passwordChanged(), required: own ? !!(auth.account(own) || {}).mfaRequired : false });
  if (p.startsWith('/api/mfa/') && method === 'POST') {
    if (!passwordEnabled()) return sendJson(res, 409, { error: 'Set a password (APP_PASSWORD) first to use two-step verification.' });
    const body = await readBody(req), action = p.slice('/api/mfa/'.length);
    if (action === 'enable') {
      const out = auth.finishSetup(body.code, Date.now(), own);
      setSession(res, true, own || ''); // other sessions are now signed out, this one stays signed in
      return sendJson(res, 200, out);
    }
    if (!['setup', 'disable', 'recovery'].includes(action)) return sendJson(res, 404, { error: 'Not found' });
    if (!checkPw(req, body.password)) { await slow(); return sendJson(res, 401, { error: 'Wrong password' }); }
    if (action === 'setup') return sendJson(res, 200, auth.beginSetup((own || auth.userName() || 'admin') + '@' + os.hostname(), own));
    if (action === 'disable' && own && (auth.account(own) || {}).mfaRequired) return sendJson(res, 409, { error: 'Two-step verification is required for your account. Ask an administrator to change that first.' });
    if (!auth.checkCode(body.code, Date.now(), own).ok) { await slow(); return sendJson(res, 401, { error: 'That code is not correct.' }); }
    return sendJson(res, 200, action === 'disable' ? auth.disable(own) : auth.newRecovery(own));
  }
  if (p === '/api/keyboard' && method === 'GET') return sendJson(res, 200, keyboard.getKeyboard());
  if (p === '/api/keyboard' && method === 'POST') return sendJson(res, 200, await keyboard.setKeyboard((await readBody(req)).layout));
  if (p === '/api/datetime' && method === 'GET') return sendJson(res, 200, await datetime.getDateTime());
  if (p === '/api/datetime' && method === 'POST') return sendJson(res, 200, await datetime.setDateTime(await readBody(req)));
  if (p === '/api/update' && method === 'GET') return sendJson(res, 200, { ...release.status(), install: updater.canUpdate(), running: updater.isRunning() });
  if (p === '/api/update/progress' && method === 'GET') return sendJson(res, 200, updater.progress());
  if (p === '/api/update/install' && method === 'POST') return sendJson(res, 200, await updater.start((await readBody(req)).version));
  // Debian itself: what is waiting, automatic security updates, reboot needed (lib/debian.js).
  if (p === '/api/system-updates' && method === 'GET') return sendJson(res, 200, await debian.status());
  if (p === '/api/system-updates/progress' && method === 'GET') return sendJson(res, 200, debian.progress());
  if (p === '/api/system-updates/schedule' && method === 'POST') return sendJson(res, 200, debian.saveSchedule(await readBody(req)));
  if ((m = p.match(/^\/api\/system-updates\/(check|upgrade|auto-on|auto-off|nvidia)$/)) && method === 'POST') return sendJson(res, 200, await debian.start(m[1]));
  if (p === '/api/update/check' && method === 'POST') return sendJson(res, 200, await release.check());
  // Change password (welcome wizard and Security). Other sessions are signed out, this one stays signed in.
  if (p === '/api/password' && method === 'POST') {
    const body = await readBody(req);
    if (!passwordEnabled()) return sendJson(res, 409, { error: 'MajaOS runs without a password.' });
    if (!checkPw(req, body.current)) { await slow(); return sendJson(res, 401, { error: 'Your current password is not correct.' }); }
    if (own) {
      auth.setAccountPassword(own, body.password);
      await shares.setPassword(own, body.password).catch((e) => console.error(`Samba password of ${own}: ${e.message}`)); // one password for both
      setSession(res, true, own);
      return sendJson(res, 200, { ok: true, changed: auth.account(own).password.changed });
    }
    auth.setPassword(body.password);
    // The owner made on the installer's screen is also the login of the server's own screen: the same new password.
    await auth.setConsolePassword(auth.userName(), body.password).catch((e) => console.error(`Password of ${auth.userName()} on the server's screen: ${e.message}`));
    removePasswordIssue();
    setSession(res, true);
    return sendJson(res, 200, { ok: true, changed: auth.passwordChanged() });
  }
  // Welcome wizard: what is already set up, and finish or start over.
  if (p === '/api/onboarding' && method === 'GET') {
    const [pools, opts, virtState] = await Promise.all([storage.poolSizes().catch(() => null), zpool.poolOptions().catch(() => null), virt.check().catch(() => null)]);
    return sendJson(res, 200, {
      ...onboarding.getState(), hostname: os.hostname(), timezone: datetime.hostTimezone(),
      passwordChanged: auth.passwordChanged(), user: auth.userName(), mfa: auth.mfaEnabled(), appdata: paths.dir('appdata'),
      pools: (pools || []).map((x) => ({ name: x.name, total: x.total, health: x.health })),
      freeDisks: opts ? opts.disks.filter((d) => d.available).map((d) => ({ name: d.name, size: d.size, model: d.model, rotational: d.rotational, transport: d.transport })) : [],
      virt: virtState,
    });
  }
  if (p === '/api/onboarding/finish' && method === 'POST') return sendJson(res, 200, onboarding.finish({ skipped: !!(await readBody(req)).skipped }));
  if (p === '/api/onboarding/reset' && method === 'POST') return sendJson(res, 200, onboarding.reset());
  if (p === '/api/about' && method === 'GET') return sendJson(res, 200, await about.about());
  // Settings → Logs: who did what (lib/activity.js), and the system logs per service (journalctl).
  if (p === '/api/activity' && method === 'GET') {
    const q = url.searchParams;
    return sendJson(res, 200, activity.list({ who: q.get('who') || '', kind: q.get('kind') || '', via: q.get('via') || '', q: q.get('q') || '', before: Number(q.get('before')) || 0, limit: Math.min(500, Number(q.get('limit')) || 200) }));
  }
  if (p === '/api/logs/system' && method === 'GET') {
    const q = url.searchParams;
    return sendJson(res, 200, await activity.system({ source: q.get('source') || 'majaos', level: q.get('level') || 'all', q: q.get('q') || '', lines: Number(q.get('lines')) || 300, before: Number(q.get('before')) || 0 }));
  }
  if (p === '/api/network' && method === 'GET') return sendJson(res, 200, await network.getNetwork());
  if (p === '/api/network' && method === 'POST') return sendJson(res, 200, await network.applyNetwork(await readBody(req)));
  if (p === '/api/network/confirm' && method === 'POST') return sendJson(res, 200, network.confirmNetwork());
  if (p === '/api/network/revert' && method === 'POST') return sendJson(res, 200, await network.revertNetwork());
  if (p === '/api/network/reset' && method === 'POST') return sendJson(res, 200, await network.resetNetwork());
  // The network cards used together (a bond under br0) {enabled, cards} → {pending}, confirmed like other network changes.
  if (p === '/api/network/bond' && method === 'POST') return sendJson(res, 200, await network.applyBond(await readBody(req)));
  if (p === '/api/network/hostname' && method === 'POST') {
    const r = await network.setHostname((await readBody(req)).hostname);
    // The new name in the certificate. The browser then has to reload (and may ask about the certificate once more).
    const certRenewed = await refreshHttps().catch((e) => { console.error('HTTPS certificate: ' + e.message); return false; });
    refreshIssue(); // and <name>.local on the server's screen
    return sendJson(res, 200, { ...r, certRenewed: !!certRenewed && !!req.socket.encrypted });
  }

  if (p === '/api/docker-networks' && method === 'GET') return sendJson(res, 200, await dockernet.listNetworks());
  // "Own address in my home network": the home network, the macvlan network if there is one, and a free address.
  if (p === '/api/docker-networks/lan' && method === 'GET') return sendJson(res, 200, await dockernet.lanInfo());
  // The addresses apps may get in the home network {from, to} (both empty = the default) → the same as GET /api/docker-networks.
  if (p === '/api/docker-networks/lan-range' && method === 'POST') return sendJson(res, 200, await dockernet.setAppRange(await readBody(req)));
  if (p === '/api/docker-networks' && method === 'POST') return sendJson(res, 200, await dockernet.createNetwork(await readBody(req)));
  if ((m = p.match(/^\/api\/docker-networks\/([^/]+)$/)) && method === 'DELETE') return sendJson(res, 200, await dockernet.deleteNetwork(decodeURIComponent(m[1])));
  // Put an own-address network on another card (its apps keep their addresses) → {name, parent, moved}.
  if ((m = p.match(/^\/api\/docker-networks\/([^/]+)\/parent$/)) && method === 'POST') return sendJson(res, 200, await dockernet.moveNetwork(decodeURIComponent(m[1]), (await readBody(req)).parent));
  if ((m = p.match(/^\/api\/docker-networks\/([^/]+)\/shim$/)) && method === 'POST') {
    const b = await readBody(req);
    await macvlanShim.setEnabled(decodeURIComponent(m[1]), !!b.enabled, b.address, { server: !!b.server });
    return sendJson(res, 200, await dockernet.listNetworks());
  }

  if (p === '/api/shares' && method === 'GET') {
    if (who.role === 'user') {
      const mine = shares.accessFor(who.name);
      return sendJson(res, 200, { installed: true, running: true, shares: [], users: [], groups: [], roots: [], admin: null,
        places: (await files.places()).filter((x) => x.kind === 'share' && mine[x.id]).map((x) => ({ ...x, readOnly: mine[x.id] !== 'rw' })) });
    }
    const list = await shares.listShares(), acc = new Map(auth.listAccounts().map((a) => [a.name, a]));
    return sendJson(res, 200, { ...list, users: list.users.map((u) => ({ ...u, dashboard: acc.get(u.name) || null })), places: await files.places(), admin: auth.userName() });
  }
  if (who.role === 'user' && p === '/api/shares') return sendJson(res, 403, { error: 'Your account can\'t do this. Ask an administrator.' });
  if (p === '/api/shares' && method === 'POST') return sendJson(res, 200, await shares.saveShare(await readBody(req)));
  if (p === '/api/files/locate' && method === 'GET') return sendJson(res, 200, await files.locate(url.searchParams.get('path') || ''));
  if (p === '/api/files/eject' && method === 'POST') return sendJson(res, 200, await files.eject((await readBody(req)).id));
  if (p === '/api/remote' && method === 'GET') return sendJson(res, 200, await tunnel.status());
  if (p === '/api/remote' && method === 'POST') return sendJson(res, 200, await tunnel.apply(await readBody(req)));
  if (p === '/api/share-links' && method === 'GET') return sendJson(res, 200, { links: sharelinks.list() });
  if (p === '/api/share-links' && method === 'POST') return sendJson(res, 200, await sharelinks.create(await readBody(req)));
  if ((m = p.match(/^\/api\/share-links\/([0-9a-f]{8})$/)) && method === 'DELETE') return sendJson(res, 200, sharelinks.remove(m[1]));
  if ((m = p.match(/^\/api\/shares\/([^/]+)\/files$/))) {
    const name = decodeURIComponent(m[1]);
    if (who.role === 'user') {
      const level = shares.accessFor(who.name)[name];
      if (!level) return sendJson(res, 404, { error: 'This folder doesn\'t exist, or you have no access to it.' });
      if (method !== 'GET' && level !== 'rw') return sendJson(res, 403, { error: 'You may only read this folder.' });
    }
    const rel = url.searchParams.get('path') || '';
    await files.prepare(name);
    if (method === 'GET' && url.searchParams.get('text') === '1') return sendJson(res, 200, files.readText(name, rel));
    if (method === 'GET' && url.searchParams.get('zip') === '1') { await files.sendZip(res, name, rel); return; }
    if (method === 'GET' && (url.searchParams.get('dl') === '1' || url.searchParams.get('inline') === '1')) {
      files.sendFile(res, name, rel, { inline: url.searchParams.get('inline') === '1', range: req.headers.range });
      return;
    }
    if (method === 'GET') return sendJson(res, 200, files.list(name, rel));
    if (method === 'PUT') return sendJson(res, 200, await files.upload(req, name, rel, { overwrite: url.searchParams.get('overwrite') === '1' }));
    if (method === 'DELETE') return sendJson(res, 200, files.remove(name, rel, { recursive: url.searchParams.get('recursive') === '1' }));
    if (method === 'POST') {
      const body = await readBody(req);
      const at = name + '/' + (body.path || '');
      req.audit = body.action === 'mkdir' ? { action: 'Made a folder', target: at }
        : body.action === 'rename' ? { action: 'Renamed or moved', target: at + ' → ' + (body.name || '') }
        : body.action === 'copy' ? { action: 'Made a copy', target: at } : null;
      return sendJson(res, 200, files.act(name, body));
    }
  }
  if ((m = p.match(/^\/api\/shares\/([^/]+)\/fix-owner$/)) && method === 'POST') return sendJson(res, 200, await shares.fixOwner(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/shares\/([^/]+)$/)) && method === 'POST') return sendJson(res, 200, await shares.saveShare(await readBody(req), decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/shares\/([^/]+)$/)) && method === 'DELETE') return sendJson(res, 200, await shares.deleteShare(decodeURIComponent(m[1])));
  // A new user: the Samba user, its groups and permissions, and (dashboard) whether it may sign in here, all at once.
  // If a later step fails, the user is removed again, so you can simply try once more.
  if (p === '/api/share-users' && method === 'POST') {
    const body = await readBody(req);
    // Checked before the Samba user exists: a password long enough to sign in with, a known role.
    if (body.dashboard) {
      auth.validateNewPassword(body.password);
      if (!auth.ROLES.includes(body.dashboard.role || 'user')) return sendJson(res, 400, { error: 'Choose the role Administrator or User.' });
    }
    const made = await shares.createUser({ name: body.name, password: body.password, groups: body.groups });
    try {
      if (body.access && Object.keys(body.access).length) await shares.saveUserAccess(made.name, { groups: body.groups || [], access: body.access });
      if (body.dashboard) auth.addAccount(made.name, { ...body.dashboard, password: body.password });
    } catch (e) { await shares.deleteUser(made.name).catch(() => {}); auth.removeAccount(made.name); throw e; }
    return sendJson(res, 200, { ...made, dashboard: auth.accountView(made.name) });
  }
  // Sign-in to MajaOS for an existing user: {enabled, role, mustChange, mfaRequired, password (needed to turn it on)}.
  if ((m = p.match(/^\/api\/share-users\/([^/]+)\/dashboard$/)) && method === 'POST') {
    const name = decodeURIComponent(m[1]), body = await readBody(req);
    if (!(await shares.listShares()).users.some((u) => u.name === name)) return sendJson(res, 404, { error: 'This user no longer exists.' });
    if (name === who.name && body.enabled === false) return sendJson(res, 409, { error: 'You can\'t take away your own sign-in.' });
    if (body.enabled === false) return sendJson(res, 200, { ...auth.removeAccount(name), dashboard: null });
    if (auth.account(name)) return sendJson(res, 200, { dashboard: auth.updateAccount(name, body) });
    if (!body.password) return sendJson(res, 400, { error: 'Choose a password to sign in with (at least 10 characters).' });
    await shares.setPassword(name, body.password); // one password for the shared folders and MajaOS
    return sendJson(res, 200, { dashboard: auth.addAccount(name, body) });
  }
  if ((m = p.match(/^\/api\/share-users\/([^/]+)\/password$/)) && method === 'POST') {
    const name = decodeURIComponent(m[1]), body = await readBody(req);
    if (auth.account(name)) auth.validateNewPassword(body.password); // stricter when it also signs in here
    const r = await shares.setPassword(name, body.password);
    if (auth.account(name)) auth.setAccountPassword(name, body.password, { mustChange: !!body.mustChange });
    return sendJson(res, 200, r);
  }
  if ((m = p.match(/^\/api\/share-users\/([^/]+)$/)) && method === 'POST') return sendJson(res, 200, await shares.saveUserAccess(decodeURIComponent(m[1]), await readBody(req)));
  if (p === '/api/share-groups' && method === 'POST') return sendJson(res, 200, await shares.saveGroup(await readBody(req)));
  if ((m = p.match(/^\/api\/share-groups\/([^/]+)$/)) && method === 'POST') return sendJson(res, 200, await shares.saveGroup(await readBody(req), decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/share-groups\/([^/]+)$/)) && method === 'DELETE') return sendJson(res, 200, await shares.deleteGroup(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/share-users\/([^/]+)$/)) && method === 'DELETE' && decodeURIComponent(m[1]) === who.name) return sendJson(res, 409, { error: 'You can\'t remove your own account.' });
  if ((m = p.match(/^\/api\/share-users\/([^/]+)$/)) && method === 'DELETE') {
    const name = decodeURIComponent(m[1]), r = await shares.deleteUser(name);
    auth.removeAccount(name); // signing in here goes with it
    return sendJson(res, 200, r);
  }
  // Backups: devices to the NAS, and the NAS to the cloud or another NAS (rclone).
  if (p === '/api/backup' && method === 'GET') return sendJson(res, 200, await backup.overview({ brief: url.searchParams.get('brief') === '1' }));
  // Backups of apps and VMs to a folder on the NAS or through a connection (lib/sysbackup.js).
  // Other MajaOS servers (Servers page) and backups to them.
  if (p === '/api/peers' && method === 'GET') return sendJson(res, 200, { ...(await peers.overview()), key: { fingerprint: vault.fingerprint() } });
  // The key backups to other servers are encrypted with (lib/vault.js): shown as a recovery key, or replaced by one.
  if ((p === '/api/peers/key/show' || p === '/api/peers/key/use') && method === 'POST') {
    const body = await readBody(req);
    if (passwordEnabled() && !checkPw(req, body.password)) return sendJson(res, 403, { error: 'Wrong password.' });
    if (p.endsWith('/show')) return sendJson(res, 200, { key: vault.recoveryText(), fingerprint: vault.fingerprint() });
    return sendJson(res, 200, { fingerprint: vault.setKey(vault.parseRecovery(body.key)) });
  }
  if ((m = p.match(/^\/api\/peers\/([a-f0-9]{16})\/quota$/)) && method === 'POST') return sendJson(res, 200, await peers.setQuota(m[1], (await readBody(req)).size));
  if ((m = p.match(/^\/api\/peers\/([a-f0-9]{16})\/adopt$/)) && method === 'POST') return sendJson(res, 200, await peerbackup.adopt(m[1]));
  if (p === '/api/peers' && method === 'POST') return sendJson(res, 200, await peers.addPeer(await readBody(req)));
  if (p === '/api/peers/code' && method === 'POST') return sendJson(res, 200, peers.newCode());
  if (p === '/api/peers/settings' && method === 'POST') return sendJson(res, 200, peers.setIncomingPool((await readBody(req)).incomingPool));
  if ((m = p.match(/^\/api\/peers\/incoming\/([^/]+)$/)) && method === 'DELETE') return sendJson(res, 200, await peers.removeIncoming(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/peers\/([a-f0-9]{16})\/address$/)) && method === 'POST') return sendJson(res, 200, await peers.setAddress(m[1], (await readBody(req)).address));
  if ((m = p.match(/^\/api\/peers\/([a-f0-9]{16})$/)) && method === 'DELETE') return sendJson(res, 200, await peers.removePeer(m[1]));
  if (p === '/api/peer-backups' && method === 'GET') return sendJson(res, 200, await peerbackup.overview());
  if (p === '/api/peer-backups' && method === 'POST') return sendJson(res, 200, await peerbackup.saveJob(null, await readBody(req)));
  if ((m = p.match(/^\/api\/peer-backups\/([a-f0-9]{8})$/)) && method === 'POST') return sendJson(res, 200, await peerbackup.saveJob(m[1], await readBody(req)));
  if ((m = p.match(/^\/api\/peer-backups\/([a-f0-9]{8})$/)) && method === 'DELETE') return sendJson(res, 200, await peerbackup.deleteJob(m[1], { there: url.searchParams.get('there') === '1' }));
  if ((m = p.match(/^\/api\/peer-backups\/([a-f0-9]{8})\/run$/)) && method === 'POST') return sendJson(res, 200, await peerbackup.startRun(m[1]));
  if ((m = p.match(/^\/api\/peer-backups\/([a-f0-9]{8})\/stop$/)) && method === 'POST') return sendJson(res, 200, peerbackup.stopRun(m[1]));
  if ((m = p.match(/^\/api\/peer-backups\/([a-f0-9]{8})\/restore$/)) && method === 'POST') return sendJson(res, 200, await peerbackup.restore(m[1], await readBody(req)));
  if ((m = p.match(/^\/api\/peer-backups\/([a-f0-9]{8})\/log$/)) && method === 'GET') return sendJson(res, 200, peerbackup.jobLog(m[1]));
  if ((m = p.match(/^\/api\/peer-backups\/([a-f0-9]{8})\/versions$/)) && method === 'GET') return sendJson(res, 200, await peerbackup.versions(m[1]));
  if (p === '/api/sysbackups' && method === 'GET') return sendJson(res, 200, await sysbackup.overview());
  if (p === '/api/sysbackups' && method === 'POST') return sendJson(res, 200, await sysbackup.saveJob(await readBody(req)));
  if ((m = p.match(/^\/api\/sysbackups\/([0-9a-f]{8})$/)) && method === 'POST') return sendJson(res, 200, await sysbackup.saveJob(await readBody(req), m[1]));
  if ((m = p.match(/^\/api\/sysbackups\/([0-9a-f]{8})$/)) && method === 'DELETE') return sendJson(res, 200, sysbackup.deleteJob(m[1]));
  if ((m = p.match(/^\/api\/sysbackups\/([0-9a-f]{8})\/log$/)) && method === 'GET') return sendJson(res, 200, sysbackup.jobLog(m[1]));
  if ((m = p.match(/^\/api\/sysbackups\/([0-9a-f]{8})\/runs$/)) && method === 'GET') return sendJson(res, 200, await sysbackup.listRuns(m[1]));
  if ((m = p.match(/^\/api\/sysbackups\/([0-9a-f]{8})\/(run|stop|restore)$/)) && method === 'POST') {
    const body = await readBody(req);
    if (m[2] === 'stop') return sendJson(res, 200, sysbackup.stopRun(m[1]));
    if (m[2] === 'restore') return sendJson(res, 200, await sysbackup.restore(m[1], body));
    return sendJson(res, 200, await sysbackup.startRun(m[1]));
  }
  if (p === '/api/backup/remotes' && method === 'POST') return sendJson(res, 200, await backup.createRemote(await readBody(req)));
  if (p === '/api/backup/auth' && method === 'POST') return sendJson(res, 200, await backup.startAuth((await readBody(req)).type));
  if (p === '/api/backup/auth/finish' && method === 'POST') return sendJson(res, 200, await backup.finishAuth(await readBody(req)));
  if ((m = p.match(/^\/api\/backup\/remotes\/([^/]+)\/test$/)) && method === 'POST') return sendJson(res, 200, await backup.testRemote(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/backup\/remotes\/([^/]+)\/browse$/)) && method === 'GET') return sendJson(res, 200, await backup.browse(decodeURIComponent(m[1]), url.searchParams.get('path') || ''));
  if ((m = p.match(/^\/api\/backup\/remotes\/([^/]+)$/)) && method === 'DELETE') return sendJson(res, 200, backup.deleteRemote(decodeURIComponent(m[1])));
  if (p === '/api/backup/jobs' && method === 'POST') return sendJson(res, 200, await backup.saveJob(await readBody(req)));
  if ((m = p.match(/^\/api\/backup\/jobs\/([0-9a-f]{8})$/)) && method === 'POST') return sendJson(res, 200, await backup.saveJob(await readBody(req), m[1]));
  if ((m = p.match(/^\/api\/backup\/jobs\/([0-9a-f]{8})$/)) && method === 'DELETE') return sendJson(res, 200, backup.deleteJob(m[1]));
  if ((m = p.match(/^\/api\/backup\/jobs\/([0-9a-f]{8})\/log$/)) && method === 'GET') return sendJson(res, 200, backup.jobLog(m[1]));
  if ((m = p.match(/^\/api\/backup\/jobs\/([0-9a-f]{8})\/(run|stop|restore)$/)) && method === 'POST') {
    const body = await readBody(req);
    if (m[2] === 'stop') return sendJson(res, 200, backup.stopRun(m[1]));
    if (m[2] === 'restore') return sendJson(res, 200, await backup.restore(m[1], body));
    return sendJson(res, 200, await backup.startRun(m[1], { dryRun: !!body.dryRun }));
  }
  if (p === '/api/backup/devices' && method === 'POST') return sendJson(res, 200, await backup.createDevice(await readBody(req)));
  if ((m = p.match(/^\/api\/backup\/devices\/([^/]+)\/password$/)) && method === 'POST') return sendJson(res, 200, await backup.devicePassword(decodeURIComponent(m[1])));
  if ((m = p.match(/^\/api\/backup\/devices\/([^/]+)\/pair$/)) && method === 'POST') return sendJson(res, 200, await backup.devicePairing(decodeURIComponent(m[1])));
  if (p === '/api/backup/kopia' && method === 'POST') return sendJson(res, 200, await backup.setKopia(await readBody(req)));
  if ((m = p.match(/^\/api\/backup\/devices\/([^/]+)$/)) && method === 'DELETE') {
    return sendJson(res, 200, await backup.deleteDevice(decodeURIComponent(m[1]), url.searchParams.get('data') === '1'));
  }
  if (p === '/api/storage' && method === 'GET') {
    const [body, repair] = await Promise.all([storage.storage(), replace.look().then((r) => r.repair, () => null)]);
    return sendJson(res, 200, { ...body, repair });
  }
  if (p === '/api/storage/rebuild' && method === 'POST') return sendJson(res, 200, await replace.startRebuild((await readBody(req)).pool));
  if (p === '/api/storage/disks' && method === 'GET') return sendJson(res, 200, await storage.diskList());
  if (p === '/api/storage/rescan' && method === 'POST') return sendJson(res, 200, await storage.rescan());
  if ((m = p.match(/^\/api\/disks\/([^/]+)$/)) && method === 'GET') return sendJson(res, 200, await disks.diskInfo(decodeURIComponent(m[1]), url.searchParams.get('wake') === '1'));
  if ((m = p.match(/^\/api\/disks\/([^/]+)\/test$/)) && method === 'POST') return sendJson(res, 200, await disks.selfTest(decodeURIComponent(m[1]), (await readBody(req)).type));
  if (p === '/api/pools/options' && method === 'GET') return sendJson(res, 200, await zpool.poolOptions());
  if (p === '/api/pools' && method === 'POST') return sendJson(res, 200, await zpool.startCreate(await readBody(req)));
  if (p === '/api/pools/progress' && method === 'GET') return sendJson(res, 200, zpool.progress());
  // Managing a ZFS pool: check (scrub), stop the check, disconnect (export), delete (destroy), import one from the disks.
  if (p === '/api/pools/importable' && method === 'GET') return sendJson(res, 200, await zpool.importable());
  if (p === '/api/pools/import' && method === 'POST') return sendJson(res, 200, await zpool.importPool((await readBody(req)).id));
  const zp = p.match(/^\/api\/pools\/([A-Za-z][A-Za-z0-9_.:-]{0,63})(?:\/(scrub|scrub-stop|export|expand|rename))?$/);
  if (zp && zp[1] !== 'options' && zp[1] !== 'importable' && zp[1] !== 'import') {
    const [, name, act] = zp;
    if (act === 'scrub' && method === 'POST') return sendJson(res, 200, await zpool.scrub(name));
    if (act === 'scrub-stop' && method === 'POST') return sendJson(res, 200, await zpool.scrub(name, true));
    if (act === 'export' && method === 'POST') return sendJson(res, 200, await zpool.exportPool(name));
    // Add disks to a pool (lib/expand.js): the choices, then the change after the user confirmed with the pool's name.
    if (act === 'expand' && method === 'GET') return sendJson(res, 200, await expand.expandOptions(name));
    // Rename the pool and its folder (lib/poolrename.js): first what would stop (GET ?to=), then the job.
    if (act === 'rename' && method === 'GET') return sendJson(res, 200, await zpool.renamePlan(name, url.searchParams.get('to') || ''));
    if (act === 'rename' && method === 'POST') return sendJson(res, 200, await zpool.startRename(name, await readBody(req)));
    if (act === 'expand' && method === 'POST') return sendJson(res, 200, await expand.expandPool(name, await readBody(req)));
    if (!act && method === 'DELETE') return sendJson(res, 200, await zpool.startDestroy(name, url.searchParams.get('confirm'), { force: url.searchParams.get('force') === '1' }));
  }
  // Pools with mixed disks: update or check the parity, the schedule, replacing a disk, and removing the pool (the files
  // stay on the disks).
  const mx = p.match(/^\/api\/mixed-pools\/([a-z][a-z0-9_-]{0,31})(?:\/(sync|scrub|stop|schedule|log|replace))?$/);
  if (mx) {
    const [, name, act] = mx;
    if (!mixed.find(name)) return sendJson(res, 404, { error: 'This pool doesn\'t exist (anymore).' });
    if (act === 'log' && method === 'GET') return sendJson(res, 200, { job: mixed.jobView(name), last: mixed.find(name).last || {} });
    if ((act === 'sync' || act === 'scrub') && method === 'POST') { const started = mixed.startJob(name, act); started.catch(() => {}); await new Promise((r) => setTimeout(r, 200)); return sendJson(res, 200, { started: true, job: mixed.jobView(name) }); }
    if (act === 'stop' && method === 'POST') return sendJson(res, 200, mixed.stopJob(name));
    if (act === 'schedule' && method === 'POST') return sendJson(res, 200, { schedule: mixed.setSchedule(name, await readBody(req)) });
    if (act === 'replace' && method === 'GET') return sendJson(res, 200, mixed.replaceOptions(name, url.searchParams.get('disk') || '', { disks: (await zpool.poolOptions()).disks }));
    if (act === 'replace' && method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, { started: true, job: mixed.startReplace(name, body, { disks: body.with ? (await zpool.poolOptions()).disks : [] }) });
    }
    if (!act && method === 'DELETE') {
      // Not while something still uses it: app data, VMs, ISOs, shared folders, apps, the backup app (lib/poolusers.js).
      return sendJson(res, 200, await mixed.remove(name, { inUse: await require('./lib/poolusers').poolUsers(mixed.find(name).mountpoint) }));
    }
  }
  // Moving from Unraid (lib/unraid.js): what the stick and the old disks hold, taking it over as a job, closing.
  if (p === '/api/unraid' && method === 'GET') return sendJson(res, 200, await unraid.scan({ fresh: url.searchParams.get('fresh') === '1' }));
  if (p === '/api/unraid/connect' && method === 'POST') return sendJson(res, 200, await unraid.connect(await readBody(req)));
  if (p === '/api/unraid/migrate' && method === 'POST') return sendJson(res, 200, await unraid.migrate(await readBody(req)));
  if (p === '/api/unraid/progress' && method === 'GET') return sendJson(res, 200, unraid.progress());
  if (p === '/api/unraid/close' && method === 'POST') return sendJson(res, 200, await unraid.close());
  // Storage locations (Settings → Storage): move app data to another pool, or choose a pool for VMs, ISOs and shared folders.
  if (p === '/api/storage-paths' && method === 'GET') return sendJson(res, 200, await migrate.overview());
  if (p === '/api/spindown' && method === 'GET') return sendJson(res, 200, await spindown.status());
  if (p === '/api/spindown' && method === 'POST') return sendJson(res, 200, await spindown.save(await readBody(req)));
  if ((m = p.match(/^\/api\/spindown\/(sd[a-z]+)\/sleep$/)) && method === 'POST') return sendJson(res, 200, await spindown.sleepNow(m[1]));
  if ((m = p.match(/^\/api\/spindown\/pools\/([A-Za-z0-9][\w.:-]{0,63})\/sleep$/)) && method === 'POST') return sendJson(res, 200, await spindown.sleepPool(m[1]));
  if (p === '/api/storage-paths' && method === 'POST') {
    const body = await readBody(req);
    if (body.path) return sendJson(res, 200, await migrate.usePath(body.kind, body.path)); // point to an existing folder, nothing moves
    if (body.kind === 'appdata') return sendJson(res, 200, await migrate.migrateAppdata(body.pool));
    return sendJson(res, 200, await migrate.setLocation(body.kind, body.pool));
  }
  if (p === '/api/storage-paths/migration' && method === 'GET') return sendJson(res, 200, { migration: migrate.status() });
  if (p === '/api/bays' && method === 'POST') return sendJson(res, 200, bays.saveBays(await readBody(req)));

  if (p === '/api/ai' && method === 'GET') return sendJson(res, 200, await ai.status());
  if (p === '/api/ai/settings' && method === 'POST') return sendJson(res, 200, ai.save(await readBody(req)));
  if (p === '/api/ai/use-gpu' && method === 'POST') return sendJson(res, 200, await ai.useGpu());
  if (p === '/api/ai/pull' && method === 'POST') {
    const body = await readBody(req);
    if (!MODEL_NAME.test(body.name || '')) return sendJson(res, 400, { error: 'Invalid model name' });
    return proxyStream(res, '/api/pull', { name: body.name, stream: true });
  }
  if (p === '/api/ai/chat' && method === 'POST') {
    return ai.chat(res, await readBody(req, 5e6), { token: cookies(req).tb_session || '', port: CFG.port, account: (session(req) || {}).name });
  }
  // Saved chats, per account.
  if (p === '/api/ai/chats' && method === 'GET') return sendJson(res, 200, { chats: chats.list((session(req) || {}).name) });
  if (p === '/api/ai/chats' && method === 'POST') return sendJson(res, 200, chats.create((session(req) || {}).name, await readBody(req)));
  if ((m = p.match(/^\/api\/ai\/chats\/([^/]+)$/))) {
    const who = (session(req) || {}).name;
    if (method === 'GET') return sendJson(res, 200, chats.get(who, m[1]));
    if (method === 'POST') return sendJson(res, 200, chats.update(who, m[1], await readBody(req)));
    if (method === 'DELETE') return sendJson(res, 200, chats.remove(who, m[1]));
  }
  if ((m = p.match(/^\/api\/ai\/models\/(.+)$/)) && method === 'DELETE') {
    const base = needOllama();
    const name = decodeURIComponent(m[1]);
    if (!MODEL_NAME.test(name)) return sendJson(res, 400, { error: 'Invalid model name' });
    await requestJson(base + '/api/delete', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    });
    return sendJson(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/ai\/models\/(.+)\/(load|unload)$/)) && method === 'POST') {
    const base = needOllama();
    const name = decodeURIComponent(m[1]);
    if (!MODEL_NAME.test(name)) return sendJson(res, 400, { error: 'Invalid model name' });
    await requestJson(base + '/api/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 120000,
      body: JSON.stringify({ model: name, keep_alive: m[2] === 'load' ? '24h' : 0 }),
    });
    return sendJson(res, 200, { ok: true });
  }
  return sendJson(res, 404, { error: 'Unknown endpoint' });
}

// Content Security Policy of the pages: only our own scripts (no inline code), the Google font, icons of apps from any
// https/http address, the console in a frame of our own, WebSockets to this server. Inline style attributes stay allowed.
function pageCsp(req) {
  const host = /^[A-Za-z0-9.:[\]-]{1,255}$/.test(req.headers.host || '') ? req.headers.host : '';
  return [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:", "img-src 'self' data: blob: https: http:", "media-src 'self' blob:",
    // ws:// only for a dashboard opened over http; over https the browser uses wss://.
    "connect-src 'self'" + (host ? ` ws://${host} wss://${host}` : ''), "frame-src 'self'", "worker-src 'self' blob:", // nosec
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
  ].join('; ');
}
// Everything else (JSON, errors, redirects): nothing may load or run, and no other site may frame it.
const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (serr, st) => {
    if (serr || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    // The browser checks each time whether the file changed (304 if it is the same),
    // so a new version of MajaOS shows up right after a normal refresh.
    const etag = '"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
    // No other site may show these pages in a frame (clickjacking). The console window is the same origin.
    const headers = {
      'Cache-Control': 'no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': pageCsp(req),
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { ...headers, 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
}

/* ------------------------------------------------------------------ HTTPS */

// HTTPS next to the web port, with an own certificate (lib/tls.js). Not in the demo.
let secure = null;
const isLoopback = (req) => /^(127\.|::1$|::ffff:127\.)/.test(String(req.socket.remoteAddress || ''));
// Browsers that come in over http go to https. Not for the server itself: the remote access tunnel and the
// updater talk to http://127.0.0.1, and the backup app pairs over http with its own certificate check.
function toHttps(req, res, url) {
  if (!secure || req.socket.encrypted || isLoopback(req) || url.pathname.startsWith('/api/backup/pair/') || url.pathname.startsWith('/api/vm-install/report/')) return false;
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  const name = /^[a-z0-9.-]+$|^\[[0-9a-f:.]+\]$/i.test(host) ? host : (req.socket.localAddress || '').replace(/^::ffff:/, '');
  const port = settings.httpsPort();
  res.writeHead(308, { Location: `https://${name}${port === 443 ? '' : ':' + port}${req.url}`, 'Cache-Control': 'no-store' });
  res.end();
  return true;
}
// Node closes an idle keep-alive connection after 5 s. The browser polls every few seconds and sometimes sends its
// next request on a connection Node is just closing: the request fails with "Failed to fetch". Keep them open longer
// than any browser does (Chrome ~300 s idle in its pool, but it closes ours after this without a race).
function tune(srv) {
  srv.keepAliveTimeout = 75000;
  srv.headersTimeout = 80000;
  // Node stops a request after 5 minutes by default: too short to upload a large ISO or disk file (Files, VMs).
  // headersTimeout still protects against clients that never finish their headers.
  srv.requestTimeout = 0;
  return srv;
}
async function startHttps() {
  const port = CFG.demo ? 0 : settings.httpsPort();
  if (!port) { if (secure) { secure.close(); secure = null; } return null; }
  const { key, cert } = await tlsCert.ensure();
  const next = tune(https.createServer({ key, cert }, onRequest));
  next.on('upgrade', onUpgrade);
  await new Promise((resolve, reject) => { next.once('error', reject); next.listen(port, () => { next.removeListener('error', reject); resolve(); }); });
  const prev = secure;
  secure = next; secure.port = port;
  if (prev) prev.close();
  return port;
}
// A new host name or address needs a new certificate: swap it in without restarting.
// Idle keep-alive connections still carry the old certificate: close them, so the browser's next request makes a new
// connection with the new one (a mix of both made fetches fail with "Failed to fetch" until a reload). Returns renewed.
async function refreshHttps() {
  if (!secure) return false;
  const r = await tlsCert.ensure();
  if (!r.renewed) return false;
  secure.setSecureContext({ key: r.key, cert: r.cert });
  console.log(`New HTTPS certificate (${r.reason}).`);
  const s = secure;
  setTimeout(() => { if (s.closeIdleConnections) s.closeIdleConnections(); }, 1500);
  return true;
}

// The server's own screen: the logo with the address (lib/issue.js). After every change of what it says.
function refreshIssue() {
  if (CFG.demo || (process.getuid && process.getuid() !== 0)) return; // only the real server (root) owns the screen
  issue.write({ https: settings.httpsPort() > 0, httpsPort: settings.httpsPort(), port: CFG.port, setup: needsSetup(), hostname: os.hostname(), mdns: issue.hasMdns() })
    .catch((e) => console.error('Screen text: ' + e.message));
}

// Older installs showed the first password on the server's screen: remove it as soon as there is an own one.
function removePasswordIssue() {
  const pwIssue = '/etc/issue.d/homebaseos-wachtwoord.issue';
  if (fs.existsSync(pwIssue)) { fs.rmSync(pwIssue, { force: true }); sys.run('agetty', ['--reload']).catch(() => {}); }
}

let server;

function onRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  // Defaults for every answer; pages, files and share links set their own policy.
  res.setHeader('Content-Security-Policy', API_CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  const shared = url.pathname.match(/^\/s\/([A-Za-z0-9_-]{16,80})(?:\/(.*))?$/);
  Promise.resolve().then(() => {
    if (toHttps(req, res, url)) return;
    if (shared) return sharelinks.send(req, res, shared[1], shared[2] ? decodeURIComponent(shared[2]) : '', clientIp(req));
    // MCP connector: one address, then the program signs in. It sits outside the cookie check on purpose.
    if (mcphttp.match(url.pathname)) {
      return mcphttp.handle(req, res, {
        port: () => CFG.port, validToken, makeToken, checkPassword, auth, passwordEnabled, needsSetup,
        language: () => settings.getSettings().language, clientIp, slow,
        enabled: () => settings.getSettings().mcp !== false,
      });
    }
    return url.pathname.startsWith('/api/') ? handleApi(req, res, url) : serveStatic(req, res, url);
  }).catch((e) => {
    const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 502;
    if (status === 413 && !res.headersSent) res.setHeader('Connection', 'close'); // the rest of the body is not read
    if (!res.headersSent) sendJson(res, status, { ...(e.data || {}), error: e.message || 'Unknown error' });
    else res.end();
  });
}

// Console: the browser (noVNC) opens a WebSocket to /api/vms/<name>/vnc, we pass it on to QEMU's VNC screen.
async function onUpgrade(req, socket, head) {
  const deny = (status, text) => socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
  socket.on('error', () => {});
  const url = new URL(req.url, 'http://localhost');
  // A linked MajaOS server runs zfs or rsync here (lib/peers.js checks the server, the command and the paths).
  if (url.pathname === '/api/peer/pipe') {
    if (CFG.demo || !socket.encrypted) return deny(403, 'Forbidden');
    return peers.handlePipe(req, socket, head).catch(() => deny(500, 'Error'));
  }
  const m = url.pathname.match(/^\/api\/vms\/([^/]+)\/vnc$/);
  if (!m && url.pathname !== '/api/terminal') return deny(404, 'Not Found');
  const who = session(req);
  if (!who) return deny(401, 'Unauthorized');
  if (who.role === 'user') return deny(403, 'Forbidden');
  if (CFG.demo) return deny(409, 'Conflict');
  let sameOrigin = true;
  try { sameOrigin = !req.headers.origin || new URL(req.headers.origin).host === req.headers.host; } catch { sameOrigin = false; }
  if (!sameOrigin) return deny(403, 'Forbidden');
  if (!m) {
    // Terminal on the server: only when it is turned on and with a valid one-time ticket.
    if (!settings.getSettings().terminal) return deny(403, 'Forbidden');
    if (!terminal.useTicket(url.searchParams.get('ticket'))) return deny(401, 'Unauthorized');
    const conn = ws.acceptWebSocket(req, socket, head);
    if (conn) terminal.attach(conn, { cols: Number(url.searchParams.get('cols')) || 120, rows: Number(url.searchParams.get('rows')) || 32, who: req.socket.remoteAddress });
    return;
  }
  try { ws.proxyToTcp(req, socket, head, await vms.vncPort(decodeURIComponent(m[1]))); }
  catch (e) { deny(e.status === 404 ? 404 : 409, 'Conflict'); }
}

// Open a port. The previous port stays up until this one is listening, so a failed change does not drop the page.
function bind(port) {
  const next = tune(http.createServer(onRequest));
  next.on('upgrade', onUpgrade);
  return new Promise((resolve, reject) => {
    const fail = (err) => { next.removeListener('listening', ok); reject(err); };
    const ok = () => {
      next.removeListener('error', fail);
      const prev = server;
      server = next;
      CFG.port = port;
      if (prev) prev.close();
      resolve();
    };
    next.once('error', fail);
    next.once('listening', ok);
    next.listen(port);
  });
}

bind(CFG.port).then(() => {
  console.log(`MajaOS is running on port ${CFG.port}` + (CFG.demo ? ' (demo mode)' : ''));
  // MajaOS runs as root: until there is an account, you can only create that account (all other endpoints return 401).
  if (needsSetup()) console.log(`No account yet. Open http://<address>:${CFG.port} to create one.`);
  if (!CFG.demo) {
    startHttps().then((port) => port && console.log(`HTTPS on port ${port}.`))
      .catch((e) => console.error('HTTPS could not start, only http works: ' + e.message));
    // A new address (DHCP, Settings → Network) needs a new certificate. openssl only runs when something changed.
    setInterval(() => refreshHttps().catch((e) => console.error('HTTPS certificate: ' + e.message)), 10 * 60000);
    refreshIssue(); // the logo and the address on the server's own screen
    // Another card with the default route (Settings → Network, a bridge, another cable): only written when it changed.
    setInterval(refreshIssue, 30000);
    paths.detect().catch(() => {}); // pools that already have an appdata/vms/isos folder
    ssh.enforce(settings.getSettings().ssh).catch((e) => console.error('SSH: ' + e.message));
    vms.bootAutostart();
    wininstall.watch();
    // Jobs that finish while no page is open still go into the history (in-memory jobs are gone after a restart).
    setInterval(() => { try { jobs.record(); } catch (e) { /* best effort */ } }, 30000);
    // Updates: 2 minutes after start and then every 6 hours (only what hasn't been checked for 6 hours).
    const check = () => docker.checkUpdates(false).then((r) => r.updates && console.log(r.updates + ' app(s) with an update.')).catch(() => {});
    setTimeout(check, 2 * 60000);
    setInterval(check, 6 * 3600000);
    release.startSchedule((msg) => console.log(msg)); // new versions of MajaOS itself
    backup.startSchedule(); // scheduled backup tasks
    sysbackup.startSchedule(); // scheduled backups of apps and VMs
    peerbackup.startSchedule(); // scheduled backups to other MajaOS servers
    shadow.startSchedule(); // ZFS snapshots behind Windows Previous Versions
    replace.startSchedule(); // a new disk in place of a failed one starts the rebuild
    storage.watchDisks(); // a disk plugged in or taken out: a message on the dashboard
    disks.watchTests(); // SMART self-tests that already run (after a restart, or started with smartctl)
    network.watchCards(); // a card with a cable that ifupdown left down (e.g. after a rollback) comes up again
    fans.startSchedule(); // fans on a fixed speed or a curve (Settings → Cooling)
    debian.startSchedule(); // a planned Debian update (Settings → Software update)
    spindown.start(); // hard disks that aren't used go to sleep (Settings → Storage)
    macvlanShim.start(); // the server can reach apps with their own address (Settings → Docker networks)
    // An own-address network whose card is in br0 (or the bond) now follows it, so its apps stay reachable.
    setTimeout(() => dockernet.followBridges().catch((e) => console.error('Docker networks: ' + e.message)), 15000).unref();
    activity.startSchedule(); // the activity log: who changed what in the shared folders (Samba full_audit)
    shares.upgradeConf().catch((e) => console.error('Shared folders: ' + e.message));
    ups.startSchedule(); // the UPS: log power events and shut down early (Settings → UPS)
    mixed.startSchedule(); // parity of pools with mixed disks: sync and scrub on their schedule
  }
}).catch((e) => {
  console.error(`MajaOS could not listen on port ${CFG.port}: ${e.message}`);
  process.exit(1);
});

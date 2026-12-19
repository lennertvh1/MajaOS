'use strict';
/*
 * Other MajaOS servers in the home network (Servers page). Two servers are linked once with a pairing code:
 * the server that is added shows the code (8 characters, 15 minutes, once), the other one types it with the address.
 *
 * Trust: every server has its own CA (lib/tls.js). While pairing, A fetches B's CA and proves it knows the code with
 * HMAC(code, "majaos-pair|<B's CA fingerprint>|<A's CA fingerprint>"): the code itself never goes over the wire, and a
 * server in between with another certificate makes the proof fail. B answers with its own HMAC over the token it gives.
 * After that every call pins the other server's CA (only that CA is trusted, the host name isn't checked).
 *
 * Each side keeps a token to call the other (`token`) and the hash of the token the other one uses to call it
 * (`inbound`). Calls carry X-MajaOS-Peer: <own id> and Authorization: Bearer <token>; only /api/peer/* accepts them.
 *
 * The pipe (/api/peer/pipe, an HTTP upgrade over https) carries the encrypted objects of lib/vault.js (vault-put,
 * vault-get: the sender encrypts, this server only keeps what it can't read), or `zfs receive` / `zfs send -w` of a
 * dataset ZFS itself encrypted (raw: it stays encrypted here). Everything a server stores for another one lives under
 * <pool>/backups/servers/<folder> (`incomingRoot`), a dataset with the space reserved for it (`quota`: ZFS quota and
 * reservation, `setQuota`).
 *
 * DATA_DIR/peers.json (0600): {id, peers [{id, name, address, ca, token, inbound, folder, paired, lastSeen, quota}], incomingPool}
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { run, httpError } = require('./system');
const vault = require('./vault');

const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const FILE = path.join(DATA_DIR, 'peers.json');
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ID = /^[a-f0-9]{16}$/;
const DS_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]*(\/[A-Za-z0-9_.:-]+)*$/;

/* ---------------------------------------------------------------- state */

let cache = null;
function load() {
  if (cache) return cache;
  let s = {};
  try { s = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* new */ }
  cache = { id: ID.test(s.id || '') ? s.id : crypto.randomBytes(8).toString('hex'), peers: Array.isArray(s.peers) ? s.peers : [], incomingPool: s.incomingPool || null };
  if (s.id !== cache.id) save();
  return cache;
}
function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(cache, null, 2), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
const ownId = () => load().id;
const find = (id) => load().peers.find((p) => p.id === id) || null;
function need(id) {
  const p = find(String(id || ''));
  if (!p) throw httpError('This server isn\'t linked (anymore).', 404);
  return p;
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const hmac = (key, text) => crypto.createHmac('sha256', String(key)).update(text).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// The SHA-256 fingerprint of a certificate, as lowercase hex without colons.
function fingerprint(pem) {
  try { return new crypto.X509Certificate(pem).fingerprint256.replace(/:/g, '').toLowerCase(); } catch { return null; }
}
const ownCa = () => require('./tls').caPem();
const ownPort = () => require('./settings').httpsPort();

// "192.168.1.20", "freddy.local:8443" or "https://freddy.local" → https://host[:port]. Only https: the pairing relies on the CA.
function normalizeAddress(input) {
  let raw = String(input || '').trim();
  if (!raw) throw httpError('Fill in the address of the other server, e.g. 192.168.1.20 or freddy.local.', 400);
  if (/^http:\/\//i.test(raw)) raw = raw.slice(7);
  if (!/^https:\/\//i.test(raw)) raw = 'https://' + raw;
  let u;
  try { u = new URL(raw); } catch { throw httpError('That isn\'t an address. Write it like 192.168.1.20 or freddy.local.', 400); }
  if (u.username || u.password || (u.pathname && u.pathname !== '/') || u.search || !u.hostname) throw httpError('That isn\'t an address. Write it like 192.168.1.20 or freddy.local.', 400);
  return 'https://' + (u.hostname.includes(':') && !u.hostname.startsWith('[') ? '[' + u.hostname + ']' : u.hostname) + (u.port && u.port !== '443' ? ':' + u.port : '');
}
// The folder name a server gets under backups/servers/ here: its host name, made safe and unique.
function folderFor(name, taken) {
  const base = String(name || 'server').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'server';
  let f = base, i = 2;
  while (taken.includes(f)) f = base + '-' + i++;
  return f;
}

/* ---------------------------------------------------------------- calling another server */

function reqOpts(address, extra = {}) {
  const u = new URL(address);
  return { host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || 443, ...extra };
}
// One https request. ca: the pinned CA (PEM), or null = take any certificate (only to fetch the CA itself).
function rawCall(address, { method = 'GET', path: p = '/', ca = null, headers = {}, body = null, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = https.request(reqOpts(address, {
      method, path: p, timeout,
      headers: { 'User-Agent': 'MajaOS', Accept: 'application/json', ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers },
      ...(ca ? { ca, checkServerIdentity: () => undefined } : { rejectUnauthorized: false }),
    }), (res) => {
      const chunks = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size < 8e6) chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8'), socket: res.socket }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
// A plain message for a connection that failed.
function netMessage(e, address) {
  const host = (() => { try { return new URL(address).host; } catch { return address; } })();
  if (e.code === 'ECONNREFUSED') return `${host} doesn't answer on that port. Check that it is a MajaOS server with HTTPS on (Settings → Security).`;
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') return `${host} can't be found. Use its IP address instead.`;
  if (e.code === 'ETIMEDOUT' || e.code === 'EHOSTUNREACH' || e.code === 'ENETUNREACH') return `${host} can't be reached. Check that it is on and in the same network.`;
  if (/certificate|self.signed|unable to verify|CERT_|ERR_TLS/i.test(e.message + (e.code || ''))) return `${host} has another certificate than when it was linked. If it was reinstalled, unlink it and link it again.`;
  return `${host}: ${e.message}`;
}
// A call to a linked server's /api/peer/*. Throws with the other server's error message.
async function call(peer, method, p, body = null, { timeout = 15000 } = {}) {
  let r;
  try {
    r = await rawCall(peer.address, { method, path: p, ca: peer.ca, body, timeout, headers: { 'X-MajaOS-Peer': ownId(), Authorization: 'Bearer ' + peer.token } });
  } catch (e) { throw httpError(netMessage(e, peer.address), 502); }
  let data = null;
  try { data = r.text ? JSON.parse(r.text) : null; } catch { /* not JSON */ }
  if (r.status === 401) throw httpError(`${peer.name} no longer knows this server. Unlink it and link it again.`, 409);
  if (r.status >= 400) throw httpError((data && data.error) || `${peer.name} answered ${r.status}.`, r.status === 404 ? 404 : r.status === 409 ? 409 : 502);
  return data;
}

// The other server's CA: fetched without trusting anything yet, then checked by a second connection that trusts only it.
async function fetchCa(address) {
  let r;
  try { r = await rawCall(address, { path: '/api/tls/ca.crt', timeout: 8000 }); } catch (e) { throw httpError(netMessage(e, address), 502); }
  const pem = r.status === 200 ? r.text : '';
  if (!/BEGIN CERTIFICATE/.test(pem) || !fingerprint(pem)) throw httpError('There is no MajaOS server with HTTPS on at that address.', 502);
  try { await rawCall(address, { path: '/api/tls/ca.crt', ca: pem, timeout: 8000 }); } catch (e) { throw httpError(netMessage(e, address), 502); }
  return pem.trim() + '\n';
}

/* ---------------------------------------------------------------- pairing */

const codes = new Map(); // code → until
const fails = new Map(); // ip → {n, since, until}
const fmt = (c) => c.slice(0, 4) + '-' + c.slice(4);
// The code another server types to link this one.
function newCode() {
  if (!ownCa()) throw httpError('Turn HTTPS on first (Settings → Security): linking servers uses its certificate.', 409);
  const now = Date.now();
  for (const [c, until] of codes) if (until < now) codes.delete(c);
  let code;
  do code = Array.from(crypto.randomBytes(8), (x) => CODE_ABC[x % CODE_ABC.length]).join(''); while (codes.has(code));
  const until = now + 15 * 60000;
  codes.set(code, until);
  return { code: fmt(code), expires: until, name: os.hostname() };
}
const blocked = (ip) => { const f = fails.get(ip); return !!(f && f.until > Date.now()); };
function failed(ip) {
  const now = Date.now(), f = fails.get(ip);
  const g = f && now - f.since < 10 * 60000 ? f : { n: 0, since: now, until: 0 };
  g.n++;
  if (g.n >= 10) { g.until = now + 5 * 60000; g.n = 0; g.since = now; }
  fails.set(ip, g);
}
const proofText = (fpTo, fpFrom) => 'majaos-pair|' + fpTo + '|' + fpFrom;

// B: another server proves it knows one of our codes. body {proof, from {id, name, port, ca}, token}; ip = where it comes from.
function acceptPairing(body, ip) {
  if (blocked(ip)) throw httpError('Too many wrong codes. Wait 5 minutes and try again.', 429);
  const from = body && body.from;
  const fpOwn = fingerprint(ownCa() || ''), fpFrom = fingerprint((from && from.ca) || '');
  if (!fpOwn) throw httpError('This server has no certificate. Turn HTTPS on first.', 409);
  if (!from || !ID.test(String(from.id || '')) || !fpFrom || !/^[a-f0-9]{64}$/.test(String(body.token || ''))) throw httpError('Wrong request.', 400);
  if (from.id === ownId()) throw httpError('That is this server itself.', 409);
  const now = Date.now();
  let hit = null;
  for (const [c, until] of codes) if (until >= now && same(hmac(c, proofText(fpOwn, fpFrom)), String(body.proof || ''))) hit = c;
  if (!hit) { failed(ip); throw httpError('That pairing code is wrong or has expired. Make a new one on the other server.', 403); }
  codes.delete(hit);
  const s = load();
  const port = Number(from.port) > 0 && Number(from.port) < 65536 ? Number(from.port) : 443;
  const host = String(ip || '').replace(/^::ffff:/, '');
  const address = 'https://' + (host.includes(':') ? '[' + host + ']' : host) + (port !== 443 ? ':' + port : '');
  const tokenBack = crypto.randomBytes(32).toString('hex');
  const old = s.peers.find((p) => p.id === from.id);
  const rec = {
    id: from.id, name: String(from.name || 'server').replace(/[\x00-\x1f]/g, '').slice(0, 63), address, ca: String(from.ca).trim() + '\n',
    token: String(body.token), inbound: sha(tokenBack), folder: old ? old.folder : folderFor(from.name, s.peers.map((p) => p.folder)), paired: now, lastSeen: now,
  };
  s.peers = s.peers.filter((p) => p.id !== from.id).concat(rec);
  save();
  return { id: ownId(), name: os.hostname(), token: tokenBack, proof: hmac(hit, 'majaos-pair-ok|' + fpFrom + '|' + tokenBack) };
}

// A: link the server at that address with the code it shows.
async function addPeer({ address, code }) {
  const addr = normalizeAddress(address);
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== 8) throw httpError('Type the pairing code the other server shows, like ABCD-EFGH.', 400);
  const caMine = ownCa();
  if (!caMine) throw httpError('Turn HTTPS on first (Settings → Security): linking servers uses its certificate.', 409);
  const caTheirs = await fetchCa(addr);
  const fpTheirs = fingerprint(caTheirs), fpMine = fingerprint(caMine);
  if (fpTheirs === fpMine) throw httpError('That is this server itself.', 409);
  const token = crypto.randomBytes(32).toString('hex');
  let r;
  try {
    r = await rawCall(addr, { method: 'POST', path: '/api/peers/pair', ca: caTheirs, timeout: 15000,
      body: { proof: hmac(c, proofText(fpTheirs, fpMine)), token, from: { id: ownId(), name: os.hostname(), port: ownPort(), ca: caMine } } });
  } catch (e) { throw httpError(netMessage(e, addr), 502); }
  let data = null;
  try { data = JSON.parse(r.text); } catch { /* not JSON */ }
  if (r.status !== 200 || !data) throw httpError((data && data.error) || `The other server answered ${r.status}. Is it a MajaOS server of the same version?`, r.status === 429 ? 429 : r.status === 403 ? 403 : 502);
  if (!ID.test(String(data.id || '')) || !/^[a-f0-9]{64}$/.test(String(data.token || '')) || !same(hmac(c, 'majaos-pair-ok|' + fpMine + '|' + data.token), String(data.proof || ''))) {
    throw httpError('The other server couldn\'t prove it has that code. Nothing was linked.', 502);
  }
  const s = load(), now = Date.now();
  const old = s.peers.find((p) => p.id === data.id);
  const rec = { id: data.id, name: String(data.name || 'server').replace(/[\x00-\x1f]/g, '').slice(0, 63), address: addr, ca: caTheirs,
    token: data.token, inbound: sha(token), folder: old ? old.folder : folderFor(data.name, s.peers.map((p) => p.folder)), paired: now, lastSeen: now };
  s.peers = s.peers.filter((p) => p.id !== data.id).concat(rec);
  save();
  return { id: rec.id, name: rec.name, address: rec.address };
}

// A new address for a linked server (it got another IP): only if it still has the same certificate.
async function setAddress(id, address) {
  const p = need(id);
  const addr = normalizeAddress(address);
  const ca = await fetchCa(addr);
  if (fingerprint(ca) !== fingerprint(p.ca)) throw httpError(`The server at ${addr} isn't ${p.name}: it has another certificate.`, 409);
  p.address = addr;
  save();
  return { id: p.id, address: addr };
}
// Unlink: here, and (best effort) on the other server. What it stored for us stays there, and what we stored for it here.
async function removePeer(id) {
  const p = need(id);
  await call(p, 'POST', '/api/peer/forget', {}, { timeout: 5000 }).catch(() => {});
  forget(id);
  return { removed: p.name };
}
function forget(id) {
  const s = load();
  s.peers = s.peers.filter((p) => p.id !== id);
  save();
}

// The linked server a request comes from (/api/peer/*), or null.
function authPeer(req) {
  if (!(req.socket && req.socket.encrypted)) return null;
  const id = String(req.headers['x-majaos-peer'] || '');
  const m = String(req.headers.authorization || '').match(/^Bearer ([a-f0-9]{64})$/);
  const p = ID.test(id) && m ? find(id) : null;
  if (!p || !same(sha(m[1]), p.inbound)) return null;
  if (Date.now() - (p.lastSeen || 0) > 60000) { p.lastSeen = Date.now(); save(); }
  return p;
}

/* ---------------------------------------------------------------- where other servers' backups are stored here */

// The pool for backups of other servers: the chosen one, else the pool with the backups folder, else the first pool.
async function incomingPool() {
  const pools = await require('./paths').pools().catch(() => []);
  const zfs = new Set((await require('./backup').datasets().catch(() => [])).filter((d) => !d.name.includes('/')).map((d) => d.name));
  const list = pools.map((p) => ({ ...p, zfs: zfs.has(p.name) }));
  const chosen = list.find((p) => p.name === load().incomingPool);
  const withBackups = list.find((p) => fs.existsSync(path.join(p.mountpoint, 'backups')));
  return { pool: chosen || withBackups || list.find((p) => p.zfs) || list[0] || null, pools: list };
}
function setIncomingPool(name) {
  load().incomingPool = name ? String(name) : null;
  save();
  return { incomingPool: load().incomingPool };
}
// The folder (and on ZFS the dataset) where this server keeps what `peer` sends. make: create it when missing.
async function incomingRoot(peer, { make = true } = {}) {
  if (module.exports.rootOverride) return module.exports.rootOverride(peer); // tests only
  const { pool } = await incomingPool();
  if (!pool) throw httpError(`${os.hostname()} has no pool to keep backups on. Create a pool under Storage first.`, 409);
  const rel = path.join('backups', 'servers', peer.folder);
  const dir = path.join(pool.mountpoint, rel);
  const dataset = pool.zfs ? pool.name + '/' + rel : null;
  if (make && !fs.existsSync(dir)) {
    if (dataset) {
      await run('zfs', ['create', '-p', '-o', 'canmount=on', dataset], { timeout: 30000 });
      const q = (find(peer.id) || peer).quota;
      if (q) await applyQuota(dataset, q).catch(() => {});
    } else fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  }
  return { pool: pool.name, zfs: !!dataset, dataset, dir };
}
// The space reserved for a linked server: a ZFS quota (it can't use more) and a reservation (it always has that much).
const applyQuota = (dataset, bytes) => run('zfs', ['set', `quota=${bytes || 'none'}`, `reservation=${bytes || 'none'}`, dataset], { timeout: 30000 });
const GB = 1024 ** 3;
// "500 GB", "2 TB", "1.5tb", a number of bytes; '' or 0 = no limit. GB and TB as ZFS and the browser show them (1024).
function parseSize(v) {
  if (v === '' || v == null || v === 0 || v === '0') return 0;
  if (typeof v === 'number') return Math.round(v);
  const m = String(v).trim().replace(',', '.').match(/^(\d+(?:\.\d+)?)\s*(gb|g|tb|t)?$/i);
  if (!m) throw httpError('Type the space as a number of GB or TB, e.g. 500 GB or 2 TB.', 400);
  return Math.round(Number(m[1]) * (/^t/i.test(m[2] || 'g') ? 1024 * GB : GB));
}
// Reserve space here for the backups of a linked server (0 = no limit).
async function setQuota(id, size) {
  const data = load();
  const p = data.peers.find((x) => x.id === id);
  if (!p) throw httpError('That server isn\'t linked.', 404);
  const bytes = parseSize(size);
  if (bytes && bytes < 10 * GB) throw httpError('Reserve at least 10 GB, or leave it empty for no limit.', 400);
  const root = await incomingRoot(p);
  if (!root.dataset) throw httpError('Space can only be reserved on a ZFS pool. Choose a ZFS pool under Keep them on.', 409);
  if (bytes) {
    const used = Number((await run('zfs', ['get', '-H', '-p', '-o', 'value', 'used', root.dataset], { timeout: 10000 })).trim()) || 0;
    if (bytes < used) throw httpError(`The backups of ${p.name} already use ${Math.ceil(used / GB)} GB. Reserve at least that much, or delete some of them first.`, 409);
  }
  try { await applyQuota(root.dataset, bytes); } catch (e) {
    if (/out of space|insufficient|size is greater/i.test(e.message)) throw httpError(`There isn't that much free space on ${root.pool}.`, 409);
    throw e;
  }
  p.quota = bytes;
  save(data);
  return { id, quota: bytes };
}
// How much of its space a linked server uses here ({quota, used, free} in bytes; quota 0 = no limit).
async function spaceFor(peer) {
  const root = await incomingRoot(peer, { make: false }).catch(() => null);
  if (!root) return { quota: 0, used: 0, free: 0, zfs: false };
  if (!root.dataset || !fs.existsSync(root.dir)) {
    const { pool } = await incomingPool();
    return { quota: peer.quota || 0, used: root.dataset ? 0 : dirSize(root.dir), free: pool ? pool.free : 0, zfs: !!root.dataset, pool: root.pool };
  }
  const out = await run('zfs', ['get', '-H', '-p', '-o', 'value', 'used,quota,available', root.dataset], { timeout: 10000 }).catch(() => '');
  const [used, quota, avail] = out.split('\n').map((x) => Number(x.trim()) || 0);
  return { quota: quota || 0, used, free: avail, zfs: true, pool: root.pool };
}
// A path the other server names (relative), inside its own folder here. Never the folder itself, never outside it.
function inside(root, rel, { allowRoot = false } = {}) {
  const r = String(rel || '').replace(/^\/+/, '');
  if (/[\x00-\x1f]/.test(r) || r.split('/').includes('..')) throw httpError('That path isn\'t allowed.', 400);
  const full = path.resolve(root, r);
  if (!(full === root ? allowRoot : full.startsWith(root + path.sep))) throw httpError('That path isn\'t allowed.', 400);
  return full;
}
// The dataset here that keeps a dataset of the other server: <root>/<pool_dataset> ("tank/appdata" → "tank_appdata").
function zfsTarget(root, name) {
  const n = String(name || '');
  if (!DS_NAME.test(n) || n.length > 200 || n.split('/').some((x) => x === '.' || x === '..')) throw httpError('That isn\'t a dataset name.', 400);
  if (!root.dataset) throw httpError(`The backups of other servers are on a pool without ZFS on ${os.hostname()}. Choose a ZFS pool for them there.`, 409);
  return root.dataset + '/' + n.replace(/\//g, '_');
}
const SNAP = /^[A-Za-z0-9_.:-]{1,200}$/;
async function snapshotsOf(dataset) {
  const out = await run('zfs', ['list', '-H', '-p', '-t', 'snapshot', '-o', 'name,creation,used', '-s', 'createtxg', '-d', '1', dataset], { timeout: 20000 }).catch(() => null);
  if (out == null) return null; // no such dataset
  return out.split('\n').filter(Boolean).map((l) => { const [n, c, u] = l.split('\t'); return { name: n.split('@')[1], created: Number(c) * 1000, used: Number(u) || 0 }; });
}
async function datasetUsed(ds) {
  const out = await run('zfs', ['list', '-H', '-p', '-o', 'used', ds], { timeout: 10000 }).catch(() => '');
  return Number(out.trim()) || 0;
}
function dirSize(dir) {
  let total = 0, n = 0;
  const walk = (d, depth) => {
    let list; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (++n > 200000) return;
      const f = path.join(d, e.name);
      if (e.isDirectory() && e.name !== '.zfs') walk(f, depth + 1);
      else if (e.isFile()) { try { total += fs.lstatSync(f).size; } catch { /* gone */ } }
    }
  };
  walk(dir, 0);
  return total;
}

/* ---------------------------------------------------------------- the pipe: encrypted objects and raw zfs over the https connection */

const results = new Map(); // pipe id → {code, stderr, at}
const PIPE_ID = /^[a-f0-9]{24}$/;
function keepResult(id, r) {
  const now = Date.now();
  for (const [k, v] of results) if (now - v.at > 10 * 60000) results.delete(k);
  results.set(id, { ...r, at: now });
}
// What a pipe does here, after the checks. spec {id, cmd: vault-put|vault-get|zfs-receive|zfs-send, task | name, snapshot, recursive}.
// vault-*: encrypted objects of a task in <its folder>/vault/<task> (lib/vault.js), handled in this process.
// zfs-*: a copy of a dataset that ZFS itself encrypted (raw: zfs send -w), so it stays unreadable here too.
async function pipeCommand(peer, spec) {
  if (!spec || !PIPE_ID.test(String(spec.id || ''))) throw httpError('Wrong request.', 400);
  const root = await incomingRoot(peer);
  if (spec.cmd === 'vault-put' || spec.cmd === 'vault-get') {
    if (!vault.TASK.test(String(spec.task || ''))) throw httpError('Wrong request.', 400);
    return { vault: spec.cmd, dir: inside(root.dir, 'vault/' + spec.task) };
  }
  const target = zfsTarget(root, spec.name);
  if (spec.cmd === 'zfs-receive') {
    // Never mounted over another folder, never shared, read-only: it is a copy. Only raw streams (the sender checks):
    // ZFS keeps them encrypted and this server never gets their key.
    return { cmd: 'zfs', args: ['receive', '-u', '-F', '-x', 'mountpoint', '-x', 'sharesmb', '-x', 'sharenfs', '-o', 'readonly=on', target] };
  }
  if (spec.cmd === 'zfs-send') {
    if (!SNAP.test(String(spec.snapshot || ''))) throw httpError('Choose a version.', 400);
    return { cmd: 'zfs', args: ['send', '-w', ...(spec.recursive ? ['-R'] : []), target + '@' + spec.snapshot] };
  }
  throw httpError('That command can\'t run here.', 403);
}
// server.js: the upgrade on /api/peer/pipe. Answers 101 and connects the command's stdin/stdout to the connection.
async function handlePipe(req, socket, head) {
  const deny = (status, text, msg) => socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n` + JSON.stringify({ error: msg || text }));
  const peer = authPeer(req);
  if (!peer) return deny(401, 'Unauthorized');
  let spec, c;
  try {
    spec = JSON.parse(Buffer.from(String(req.headers['x-majaos-pipe'] || ''), 'base64').toString('utf8'));
    c = await pipeCommand(peer, spec);
  } catch (e) { return deny(e.status || 400, 'Refused', e.message); }
  if (c.vault) {
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: majaos-pipe\r\nConnection: Upgrade\r\n\r\n');
    if (head && head.length) socket.unshift(head);
    socket.on('error', () => {});
    const work = c.vault === 'vault-put' ? vault.receive(socket, c.dir, peer.name) : vault.give(socket, c.dir);
    work.then((n) => { keepResult(spec.id, { code: 0, stderr: '', count: n }); socket.end(); },
      (e) => { keepResult(spec.id, { code: 1, stderr: e.message }); socket.destroy(); });
    return;
  }
  const child = spawn(c.cmd, c.args, { cwd: c.cwd || '/', env: { ...process.env, LC_ALL: 'C' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '', done = false;
  child.stderr.on('data', (d) => { if (stderr.length < 65536) stderr += d.toString(); });
  child.on('error', (e) => { stderr += e.message; });
  child.stdin.on('error', () => {});
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: majaos-pipe\r\nConnection: Upgrade\r\n\r\n');
  if (head && head.length) child.stdin.write(head);
  socket.pipe(child.stdin);
  child.stdout.pipe(socket);
  socket.on('error', () => {});
  // The other side gone before the command ended: stop it (a half zfs receive is thrown away by ZFS).
  socket.on('close', () => { if (!done) setTimeout(() => { if (!done) child.kill('SIGTERM'); }, 2000); });
  child.on('close', (code) => {
    done = true;
    keepResult(spec.id, { code: code == null ? 1 : code, stderr: stderr.trim().slice(-4000) });
    socket.end();
  });
}
// A: open a pipe to a linked server. Resolves with the socket (stdin/stdout of the command there) and its id.
function openPipe(peer, spec) {
  const id = crypto.randomBytes(12).toString('hex');
  const header = Buffer.from(JSON.stringify({ ...spec, id })).toString('base64');
  return new Promise((resolve, reject) => {
    const req = https.request(reqOpts(peer.address, {
      method: 'GET', path: '/api/peer/pipe', ca: peer.ca, checkServerIdentity: () => undefined, timeout: 20000,
      headers: { Connection: 'Upgrade', Upgrade: 'majaos-pipe', 'User-Agent': 'MajaOS', 'X-MajaOS-Peer': ownId(), Authorization: 'Bearer ' + peer.token, 'X-MajaOS-Pipe': header },
    }));
    req.on('upgrade', (res, socket, rest) => {
      socket.setTimeout(0);
      if (rest && rest.length) socket.unshift(rest);
      resolve({ socket, id });
    });
    req.on('response', (res) => {
      let t = ''; res.on('data', (d) => { t += d; });
      res.on('end', () => { let msg = ''; try { msg = JSON.parse(t).error; } catch { /* */ } reject(httpError(msg || `${peer.name} refused (${res.statusCode}).`, 502)); });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (e) => reject(httpError(netMessage(e, peer.address), 502)));
    req.end();
  });
}
// How the command of a pipe ended on the other server ({code, stderr}); it may need a moment after the connection closed.
async function pipeResult(peer, id) {
  for (let i = 0; i < 20; i++) {
    const r = await call(peer, 'GET', '/api/peer/pipe/' + id).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    if (r) return r;
    await new Promise((res) => setTimeout(res, 500));
  }
  return { code: 1, stderr: 'The other server didn\'t say how it ended.' };
}
function takeResult(id) {
  const r = PIPE_ID.test(String(id)) ? results.get(id) : null;
  if (!r) throw httpError('Not known (yet).', 404);
  return { code: r.code, stderr: r.stderr };
}

/* ---------------------------------------------------------------- /api/peer/* : what a linked server may ask */

// What another server stored here, for its restore window and for the Servers page here.
async function stored(peer) {
  const root = await incomingRoot(peer, { make: false });
  const out = { pool: root.pool, zfs: root.zfs, datasets: [], folders: [], vault: vault.listTasks(path.join(root.dir, 'vault')) };
  if (root.dataset) {
    const list = await run('zfs', ['list', '-H', '-p', '-o', 'name,used', '-d', '1', root.dataset], { timeout: 20000 }).catch(() => '');
    for (const l of list.split('\n').filter(Boolean)) {
      const [name, used] = l.split('\t');
      if (name === root.dataset) continue;
      const short = name.slice(root.dataset.length + 1);
      if (short === 'vault' || /^(folders|apps)-[a-f0-9]{8}$/.test(short)) continue; // not a dataset copy
      out.datasets.push({ name: short, used: Number(used) || 0, snapshots: (await snapshotsOf(name)) || [] });
    }
  } else {
    try { for (const e of fs.readdirSync(root.dir, { withFileTypes: true })) if (e.isDirectory() && e.name !== 'vault') out.folders.push({ name: e.name, used: dirSize(path.join(root.dir, e.name)) }); } catch { /* none yet */ }
  }
  return out;
}

async function handlePeerApi(peer, method, p, body, url) {
  let m;
  if (p === '/api/peer/status' && method === 'GET') return { ...(module.exports.summary ? await module.exports.summary() : {}), space: await spaceFor(peer).catch(() => null) };
  if (p === '/api/peer/forget' && method === 'POST') { forget(peer.id); return { forgotten: true }; }
  if ((m = p.match(/^\/api\/peer\/pipe\/([a-f0-9]{24})$/)) && method === 'GET') return takeResult(m[1]);
  if (p === '/api/peer/stored' && method === 'GET') return stored(peer);
  if (p === '/api/peer/space' && method === 'GET') {
    const { pool } = await incomingPool();
    return { pool: pool ? pool.name : null, zfs: !!(pool && pool.zfs), name: os.hostname(), ...(await spaceFor(peer)) };
  }
  // ZFS copies of the other server's datasets.
  if (p === '/api/peer/zfs/snapshots' && method === 'GET') {
    const root = await incomingRoot(peer);
    const target = zfsTarget(root, url.searchParams.get('name'));
    const snaps = await snapshotsOf(target);
    return { exists: snaps != null, snapshots: (snaps || []).map((s) => s.name) };
  }
  // A full copy has to start over where an older copy without a shared version is: that one moves aside, nothing is deleted.
  if (p === '/api/peer/zfs/aside' && method === 'POST') {
    const root = await incomingRoot(peer);
    const target = zfsTarget(root, body.name);
    const to = target + '-before-' + require('./backup').stampOf(new Date()).replace('_', '-');
    await run('zfs', ['rename', target, to], { timeout: 30000 });
    return { moved: to.slice(root.dataset.length + 1) };
  }
  if (p === '/api/peer/zfs/prune' && method === 'POST') {
    const root = await incomingRoot(peer);
    const target = zfsTarget(root, body.name);
    const prefix = String(body.prefix || '');
    if (!/^majaos-[a-f0-9]{8}-$/.test(prefix)) throw httpError('Wrong request.', 400);
    // keep 0: the task is removed with its backups; the copy goes too when no other task has versions in it.
    const keep = body.keep === 0 ? 0 : Math.min(1000, Math.max(1, Math.round(Number(body.keep) || 7)));
    const all = (await snapshotsOf(target)) || [];
    const mine = all.filter((s) => s.name.startsWith(prefix));
    const gone = mine.slice(0, Math.max(0, mine.length - keep));
    if (!keep && gone.length === all.length) { await run('zfs', ['destroy', '-r', target], { timeout: 10 * 60000 }); return { removed: gone.map((s) => s.name), destroyed: true }; }
    for (const s of gone) await run('zfs', ['destroy', ...(body.recursive ? ['-r'] : []), target + '@' + s.name], { timeout: 120000 });
    return { removed: gone.map((s) => s.name) };
  }
  // The encrypted objects of its tasks (lib/vault.js): only names and sizes are known here.
  if (p === '/api/peer/vault/tasks' && method === 'GET') {
    const root = await incomingRoot(peer, { make: false });
    return { tasks: vault.listTasks(path.join(root.dir, 'vault')) };
  }
  if (p === '/api/peer/vault/list' && method === 'GET') {
    const task = String(url.searchParams.get('task') || '');
    if (!vault.TASK.test(task)) throw httpError('Wrong request.', 400);
    const root = await incomingRoot(peer, { make: false });
    return { objects: vault.listObjects(path.join(root.dir, 'vault', task)) };
  }
  if (p === '/api/peer/vault/remove' && method === 'POST') {
    const task = String(body.task || '');
    if (!vault.TASK.test(task)) throw httpError('Wrong request.', 400);
    const names = (Array.isArray(body.names) ? body.names : []).map(String).filter((n) => vault.OBJECT.test(n)).slice(0, 2000);
    const root = await incomingRoot(peer, { make: false });
    const dir = path.join(root.dir, 'vault', task);
    for (const n of names) fs.rmSync(path.join(dir, n), { force: true });
    return { removed: names.length };
  }
  if (p === '/api/peer/vault/drop' && method === 'POST') {
    const task = String(body.task || '');
    if (!vault.TASK.test(task)) throw httpError('Wrong request.', 400);
    const root = await incomingRoot(peer, { make: false });
    fs.rmSync(path.join(root.dir, 'vault', task), { recursive: true, force: true });
    return { dropped: task };
  }
  throw httpError('Not found', 404);
}

/* ---------------------------------------------------------------- the Servers page */

const statusCache = new Map(); // id → {at, data}
async function peerStatus(p) {
  const c = statusCache.get(p.id);
  if (c && Date.now() - c.at < 8000) return c.data;
  let data;
  try {
    const s = await call(p, 'GET', '/api/peer/status', null, { timeout: 6000 });
    data = { online: true, status: s };
    if (s && s.name && s.name !== p.name) { p.name = String(s.name).slice(0, 63); save(); }
  } catch (e) { data = { online: false, error: e.message }; }
  statusCache.set(p.id, { at: Date.now(), data });
  return data;
}
const publicPeer = (p) => ({ id: p.id, name: p.name, address: p.address, folder: p.folder, paired: p.paired, lastSeen: p.lastSeen || null, fingerprint: fingerprint(p.ca) });

async function overview() {
  const s = load();
  const [self, list, inc] = await Promise.all([
    module.exports.summary ? module.exports.summary().catch(() => null) : null,
    Promise.all(s.peers.map(async (p) => ({ ...publicPeer(p), ...(await peerStatus(p)) }))),
    incomingPool().catch(() => ({ pool: null, pools: [] })),
  ]);
  // What linked servers keep here, and the space reserved for each one.
  const incoming = [];
  for (const p of s.peers) {
    const [st, sp] = await Promise.all([stored(p).catch(() => null), spaceFor(p).catch(() => null)]);
    const v = (st && st.vault) || [];
    const used = sp && sp.zfs ? sp.used : st ? st.datasets.reduce((a, d) => a + d.used, 0) + st.folders.reduce((a, f) => a + f.used, 0) + v.reduce((a, x) => a + x.size, 0) : 0;
    incoming.push({ id: p.id, name: p.name, folder: p.folder, used, quota: (sp && sp.quota) || 0, free: sp ? sp.free : 0, zfs: !!(sp && sp.zfs),
      datasets: st ? st.datasets.map((d) => ({ name: d.name, used: d.used, versions: d.snapshots.length })) : [], folders: st ? st.folders : [],
      encrypted: v.length, encryptedSize: v.reduce((a, x) => a + x.size, 0) });
  }
  return { id: s.id, name: os.hostname(), self, peers: list, incoming, incomingPool: inc.pool ? inc.pool.name : null, pools: inc.pools.map((p) => ({ name: p.name, zfs: p.zfs, free: p.free })),
    https: !!ownCa(), fingerprint: fingerprint(ownCa() || '') };
}
// Remove what a linked (or unlinked) server stored here.
async function removeIncoming(folder) {
  const f = String(folder || '');
  if (!/^[a-z0-9_-]{1,50}$/.test(f)) throw httpError('Wrong request.', 400);
  const { pool } = await incomingPool();
  if (!pool) throw httpError('There is no pool.', 409);
  const dir = path.join(pool.mountpoint, 'backups', 'servers', f);
  if (!fs.existsSync(dir)) throw httpError('There are no backups of that server here.', 404);
  if (pool.zfs) await run('zfs', ['destroy', '-r', pool.name + '/backups/servers/' + f], { timeout: 10 * 60000 });
  else fs.rmSync(dir, { recursive: true, force: true });
  return { removed: f };
}

module.exports = {
  load, ownId, find, need, fingerprint, normalizeAddress, folderFor, newCode, acceptPairing, addPeer, setAddress, removePeer, authPeer,
  call, openPipe, pipeResult, handlePipe, handlePeerApi, inside, setQuota, spaceFor, parseSize, zfsTarget, pipeCommand, incomingRoot, incomingPool, setIncomingPool,
  overview, removeIncoming, stored, proofText, hmac, publicPeer, summary: null, rootOverride: null, FILE,
};

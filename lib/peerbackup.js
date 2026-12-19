'use strict';
/*
 * Backups to another MajaOS server (Servers page): tasks that send ZFS datasets or folders. Everything is encrypted
 * on this server before it leaves (lib/vault.js, a key only this server has): the other server keeps objects it can't
 * read, under <its pool>/backups/servers/<this server>/vault/<task>, inside the space it reserved for this server.
 *
 *  - Datasets (task z-<id>): `zfs send -c` of a snapshot majaos-<task>-<date>, encrypted as one object per version.
 *    Versions form chains: a full copy, then what changed since the version before it, up to `keep` per chain; then a
 *    new full copy starts a new chain, and the oldest chain goes once enough versions are left without it. Only the
 *    newest snapshot stays here (the next run sends what changed since it). A dataset ZFS itself encrypts (with all
 *    the datasets inside it, when those go along) is sent raw instead (`zfs send -w` into a dataset there): it stays
 *    encrypted with your ZFS key, the other server keeps its versions as snapshots.
 *  - Folders (task f-<id>): file by file; a file that changed (size or time) is encrypted as an object of its own,
 *    the others are taken over from the version before. Each version is an encrypted index (path, kind, mode, owner,
 *    time, size, object). Objects no kept version uses are removed. Hard links, ACLs and extended attributes are not kept.
 *
 * The catalog of a task (object `catalog`) holds its settings and versions, so a server installed again with the
 * recovery key finds its tasks back (`adopt`). Backups of apps and VMs to another server are tasks of
 * lib/sysbackup.js with target 'peer' (vault task s-<id>).
 *
 * DATA_DIR/peerbackup.json {jobs [{id, name, peer, kind: zfs|folders, datasets, recursive, folders, keep, schedule,
 * created, lastScheduled, lastRun, history}]}; the log of the last run in DATA_DIR/backup-logs/peer-<id>.json; the
 * indexes of folder versions are cached in DATA_DIR/peerbackup/<task>/.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { run, runStream, httpError } = require('./system');
const backup = require('./backup');
const peers = require('./peers');

const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const FILE = path.join(DATA_DIR, 'peerbackup.json');
const LOG_DIR = path.join(DATA_DIR, 'backup-logs');
const DS = /^[A-Za-z0-9][A-Za-z0-9_.:-]*(\/[A-Za-z0-9_.:-]+)*$/;
const SNAP = /^[A-Za-z0-9_.:-]{1,200}$/;
const CACHE = path.join(DATA_DIR, 'peerbackup');
const vault = require('./vault');

function load() {
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return { jobs: Array.isArray(j.jobs) ? j.jobs : [] }; } catch { return { jobs: [] }; }
}
function save(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
const needJob = (id) => {
  const j = load().jobs.find((x) => x.id === id);
  if (!j) throw httpError('This task doesn\'t exist (anymore).', 404);
  return j;
};

/* ---------------------------------------------------------------- tasks */

// body {name, peer, kind, datasets, recursive, folders, keep, schedule}; ctx: ZFS datasets [{name, mountpoint}], all mount points (ZFS and mixed).
function validateJob(body, { datasets = [], mounts = [], peerIds = [] } = {}) {
  const name = String(body.name || '').replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 60);
  if (!name) throw httpError('Give the task a name, e.g. Photos to Freddy.', 400);
  const peer = String(body.peer || '');
  if (!peerIds.includes(peer)) throw httpError('Choose the server to back up to. Link it first on the Servers page.', 400);
  const kind = body.kind === 'folders' ? 'folders' : 'zfs';
  let list = [], folders = [];
  if (kind === 'zfs') {
    list = [...new Set((Array.isArray(body.datasets) ? body.datasets : []).map(String))];
    if (!list.length) throw httpError('Choose at least one dataset.', 400);
    const names = datasets.map((d) => d.name);
    for (const d of list) if (!DS.test(d) || d.split('/').includes('..') || !names.includes(d)) throw httpError(`The dataset ${d} doesn't exist (anymore).`, 400);
    // A dataset and one of its own datasets both sent with "and the datasets inside": once is enough.
    if (body.recursive) list = list.filter((d) => !list.some((o) => o !== d && d.startsWith(o + '/')));
  } else {
    folders = [...new Set((Array.isArray(body.folders) ? body.folders : []).map((f) => String(f).trim()).filter(Boolean))];
    if (!folders.length) throw httpError('Choose at least one folder.', 400);
    if (folders.length > 20) throw httpError('Choose at most 20 folders. Make a second task for more.', 400);
    folders = folders.map((f) => backup.cleanLocalPath(f, mounts.map((m) => ({ name: m.name, mountpoint: m.mountpoint })), 'push'));
  }
  const keep = Math.min(365, Math.max(1, Math.round(Number(body.keep) || 14)));
  return { name, peer, kind, datasets: list, recursive: kind === 'zfs' && !!body.recursive, folders, keep, schedule: backup.validateSchedule(body.schedule) };
}

const live = new Map(); // id → running
const liveInfo = (r) => (r ? { kind: r.kind, started: r.started, current: r.current, done: r.done, total: r.total, percent: r.percent } : null);
function publicJob(j) {
  const p = peers.find(j.peer);
  return { ...j, peerName: p ? p.name : null, peerGone: !p, history: (j.history || []).slice(0, 10),
    next: backup.nextRun(j.schedule, j.lastScheduled || j.created), running: liveInfo(live.get(j.id)) };
}
const jobsBrief = () => load().jobs.map((j) => ({ id: j.id, name: j.name, running: liveInfo(live.get(j.id)), lastRun: j.lastRun || null }));

async function overview() {
  const [ds, mounts] = await Promise.all([backup.datasets(), require('./paths').datasets().catch(() => [])]);
  return {
    jobs: load().jobs.map(publicJob),
    datasets: ds.map((d) => ({ name: d.name, mountpoint: d.mountpoint, used: d.used })),
    folders: mounts.map((m) => m.mountpoint),
    peers: peers.load().peers.map((p) => ({ id: p.id, name: p.name })),
  };
}
async function saveJob(id, body) {
  const data = load();
  const current = id ? data.jobs.find((j) => j.id === id) : null;
  if (id && !current) throw httpError('This task doesn\'t exist (anymore).', 404);
  if (current && live.has(id)) throw httpError('This task is running now. Wait until it is done.', 409);
  const [ds, mounts] = await Promise.all([backup.datasets(), require('./paths').datasets().catch(() => [])]);
  const clean = validateJob(body, { datasets: ds, mounts, peerIds: peers.load().peers.map((p) => p.id) });
  // Another server or another kind: the versions there belong to the old one. A new task keeps it simple.
  if (current && (current.peer !== clean.peer || current.kind !== clean.kind)) throw httpError('Make a new task to back up to another server or something of another kind.', 409);
  const out = current ? Object.assign(current, clean) : { id: crypto.randomBytes(4).toString('hex'), ...clean, created: Date.now(), history: [] };
  if (!current) data.jobs.push(out);
  save(data);
  return publicJob(out);
}
// there: also delete its backups on the other server.
async function deleteJob(id, { there = false } = {}) {
  if (live.has(id)) throw httpError('This task is running now. Stop it first.', 409);
  const data = load();
  const job = data.jobs.find((j) => j.id === id);
  if (!job) throw httpError('This task doesn\'t exist (anymore).', 404);
  if (there) {
    const peer = peers.find(job.peer);
    if (!peer) throw httpError('The server of this task isn\'t linked anymore, so its backups there can\'t be deleted from here.', 409);
    await peers.call(peer, 'POST', '/api/peer/vault/drop', { task: taskOf(job) });
    for (const ds of job.kind === 'zfs' ? job.datasets : []) {
      const left = await peers.call(peer, 'GET', '/api/peer/zfs/snapshots?name=' + encodeURIComponent(ds)).catch(() => null);
      if (left && left.exists) await peers.call(peer, 'POST', '/api/peer/zfs/prune', { name: ds, keep: 0, prefix: snapPrefix(job), recursive: job.recursive }).catch(() => {});
    }
  }
  data.jobs = data.jobs.filter((j) => j.id !== id);
  save(data);
  fs.rmSync(path.join(LOG_DIR, 'peer-' + id + '.json'), { force: true });
  fs.rmSync(path.join(CACHE, taskOf(job)), { recursive: true, force: true });
  fs.rmSync(path.join(CACHE, taskOf(job) + '.json'), { force: true });
  return { removed: job.name, kept: !there };
}

/* ---------------------------------------------------------------- running */

function say(r, level, text) {
  r.lines.push({ time: new Date().toISOString(), level, text: String(text) });
  if (r.lines.length > 400) r.lines.splice(0, r.lines.length - 400);
}
function record(id, entry, lines) {
  const data = load(), job = data.jobs.find((j) => j.id === id);
  if (!job) return;
  job.history = [entry, ...(job.history || [])].slice(0, 20);
  if (entry.kind === 'backup') job.lastRun = entry;
  save(data);
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOG_DIR, 'peer-' + id + '.json'), JSON.stringify(lines.slice(-400)));
}
const snapPrefix = (job) => 'majaos-' + job.id + '-';
const taskOf = (job) => (job.kind === 'folders' ? 'f-' : 'z-') + job.id;
const STAMP = /^\d{4}-\d{2}-\d{2}_\d{6}$/;

// The local snapshots of a dataset (names after @), oldest first.
async function localSnaps(ds) {
  const out = await run('zfs', ['list', '-H', '-t', 'snapshot', '-o', 'name', '-s', 'createtxg', '-d', '1', ds], { timeout: 20000 }).catch(() => '');
  return out.split('\n').filter(Boolean).map((l) => l.split('@')[1]).filter(Boolean);
}
// What zfs send sends for a raw copy: the latest version both servers have, if any. Pure, for the tests.
function sendPlan({ ds, snap, local, remote, recursive }) {
  const common = [...local].reverse().find((n) => n !== snap && remote.includes(n)) || null;
  const args = ['send', '-w', ...(recursive ? ['-R'] : []), ...(common ? ['-i', '@' + common] : []), ds + '@' + snap];
  return { common, args, full: !common };
}
// zfs send -nvP: the size it will send ("size\t<bytes>").
function parseSendSize(out) {
  const m = String(out || '').match(/^size\s+(\d+)/m);
  return m ? Number(m[1]) : null;
}
// `zfs get -H -o name,value encryption [-r]`: true when every dataset listed is encrypted by ZFS.
function allEncrypted(out) {
  const lines = String(out || '').split('\n').filter(Boolean);
  return lines.length > 0 && lines.every((l) => { const v = l.split('\t')[1]; return v && v !== 'off' && v !== '-'; });
}
async function zfsEncrypted(ds, recursive) {
  const out = await run('zfs', ['get', '-H', '-o', 'name,value', ...(recursive ? ['-r'] : []), 'encryption', ds], { timeout: 20000 }).catch(() => '');
  return allEncrypted(out);
}
function humanBytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = n;
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
  return (i ? v.toFixed(1) : String(v)) + ' ' + u[i];
}
// The folder name each source folder gets there: its own name, made unique.
function folderNames(folders) {
  const used = new Set();
  return folders.map((f) => {
    const base = (path.basename(f) || 'folder').replace(/[^A-Za-z0-9 ._-]+/g, '_').slice(0, 60) || 'folder';
    let n = base, i = 2;
    while (used.has(n.toLowerCase())) n = base + '-' + i++;
    used.add(n.toLowerCase());
    return n;
  });
}

/* ---- the catalog of a task: there (encrypted), and a copy here */

const metaOf = (job) => ({ name: job.name, kind: job.kind, datasets: job.datasets, recursive: job.recursive, folders: job.folders, keep: job.keep, schedule: job.schedule, server: require('node:os').hostname() });
const emptyCatalog = (job) => ({ version: 1, task: taskOf(job), meta: metaOf(job), datasets: {}, raw: [], versions: [] });
async function readCatalog(store, job) {
  const c = await store.getJson('catalog');
  if (!c) return emptyCatalog(job);
  return { ...emptyCatalog(job), ...c, meta: metaOf(job) };
}
async function writeCatalog(store, job, cat) {
  const w = await store.writer();
  await w.addJson('catalog', { ...cat, meta: metaOf(job), saved: Date.now() });
  await w.close();
  fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(CACHE, cat.task + '.json'), JSON.stringify(cat), { mode: 0o600 });
}

/* ---- datasets */

// The chains to drop so that at least `keep` versions stay (whole chains only: an increment needs what came before).
function chainsToDrop(chains, keep) {
  const drop = [];
  let total = chains.reduce((a, c) => a + c.items.length, 0);
  for (const c of chains.slice(0, -1)) {
    if (total - c.items.length < keep) break;
    drop.push(c); total -= c.items.length;
  }
  return drop;
}
// The next version of a dataset: in the last chain (incremental) or a new one (full). Pure, for the tests.
function nextLink(entry, local, keep) {
  const last = entry.chains[entry.chains.length - 1];
  const prev = last && last.items[last.items.length - 1];
  if (prev && local.includes(prev.snap) && last.items.length < keep) return { chain: last, base: prev.snap };
  return { chain: null, base: null };
}
// zfs send of a snapshot, encrypted, into one object there.
async function sendStream(r, store, args, name) {
  const est = parseSendSize(await run('zfs', ['send', '-nvP', ...args.slice(1)], { timeout: 120000 }).catch(() => ''));
  const w = await store.writer();
  const child = spawn('zfs', args, { env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] });
  r.child = child;
  let err = '', plain = 0;
  child.stderr.on('data', (d) => { if (err.length < 8000) err += d; });
  child.stdout.on('data', (d) => { plain += d.length; if (est) r.part = Math.min(0.99, plain / est); });
  const exit = new Promise((res) => child.on('close', res));
  try { await w.add(name, child.stdout); } catch (e) { child.kill('SIGTERM'); w.abort(); await exit; throw e; }
  const code = await exit;
  r.child = null;
  if (r.cancelled) { w.abort(); throw httpError('Stopped.', 409); }
  if (code !== 0) { w.abort(); throw httpError(`zfs send: ${err.trim().split('\n').pop() || 'failed'}`, 500); }
  const sent = await w.close();
  return sent.bytes;
}
async function sendDataset(r, job, peer, store, cat, ds, stamp) {
  const snap = snapPrefix(job) + stamp;
  const rec = job.recursive ? ['-r'] : [];
  await run('zfs', ['snapshot', ...rec, ds + '@' + snap], { timeout: 60000 });
  let ok = false;
  try {
    const local = await localSnaps(ds);
    if (await zfsEncrypted(ds, job.recursive)) {
      await sendRaw(r, job, peer, ds, snap, local);
      if (!cat.raw.includes(ds)) cat.raw.push(ds);
    } else {
      const entry = cat.datasets[ds] || (cat.datasets[ds] = { chains: [] });
      const link = nextLink(entry, local, job.keep);
      say(r, 'info', link.base ? `${ds}: encrypting and sending what changed since ${link.base}` : `${ds}: encrypting and sending everything${entry.chains.length ? ' (a new full copy)' : ' (the first time)'}`);
      const obj = vault.newName('z');
      const args = ['send', '-c', ...(job.recursive ? ['-R'] : []), ...(link.base ? ['-i', '@' + link.base] : []), ds + '@' + snap];
      const size = await sendStream(r, store, args, obj);
      const item = { snap, obj, size, at: Date.now(), full: !link.base };
      if (link.chain) link.chain.items.push(item); else entry.chains.push({ id: crypto.randomBytes(4).toString('hex'), items: [item] });
      say(r, 'info', `${ds}: ${humanBytes(size)} sent`);
      r.sent += size;
      const drop = chainsToDrop(entry.chains, job.keep);
      entry.chains = entry.chains.filter((c) => !drop.includes(c));
      r.drop.push(...drop.flatMap((c) => c.items.map((i) => i.obj)));
      if (drop.length) say(r, 'info', `${ds}: old versions removed there: ${drop.reduce((a, c) => a + c.items.length, 0)}`);
    }
    // Here only the newest version stays: the next run sends what changed since it.
    for (const s of local.filter((n) => n.startsWith(snapPrefix(job)) && n !== snap)) await run('zfs', ['destroy', ...rec, ds + '@' + s], { timeout: 120000 }).catch(() => {});
    ok = true;
  } finally {
    if (!ok) await run('zfs', ['destroy', ...rec, ds + '@' + snap], { timeout: 120000 }).catch(() => {});
  }
}
// A dataset ZFS encrypts itself: zfs send -w into a dataset there. It stays encrypted; that server never has its key.
async function sendRaw(r, job, peer, ds, snap, local) {
  const there = await peers.call(peer, 'GET', '/api/peer/zfs/snapshots?name=' + encodeURIComponent(ds));
  const plan = sendPlan({ ds, snap, local, remote: there.snapshots || [], recursive: job.recursive });
  if (plan.full && there.exists) {
    const a = await peers.call(peer, 'POST', '/api/peer/zfs/aside', { name: ds });
    say(r, 'info', `${ds}: the copy there has no version in common with this server. It was kept as ${a.moved}; a full copy is sent now.`);
  }
  say(r, 'info', plan.full ? `${ds}: encrypted by ZFS, sent as it is (the first time)` : `${ds}: encrypted by ZFS, sending what changed since ${plan.common}`);
  const est = parseSendSize(await run('zfs', ['send', '-nvP', ...plan.args.slice(1)], { timeout: 120000 }).catch(() => ''));
  const { socket, id } = await peers.openPipe(peer, { cmd: 'zfs-receive', name: ds });
  const child = spawn('zfs', plan.args, { env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] });
  r.child = child;
  let sent = 0, err = '';
  child.stderr.on('data', (d) => { if (err.length < 8000) err += d; });
  child.stdout.on('data', (d) => { sent += d.length; if (est) r.part = Math.min(0.99, sent / est); });
  child.stdout.pipe(socket);
  socket.on('error', (e) => { err += e.message; });
  const [code] = await Promise.all([new Promise((res) => child.on('close', res)), new Promise((res) => socket.on('close', res))]);
  r.child = null;
  const there2 = await peers.pipeResult(peer, id);
  if (r.cancelled) throw httpError('Stopped.', 409);
  // The other side first: when its zfs receive stops, zfs send here only sees a broken pipe.
  if (there2.code !== 0) throw httpError(`${peer.name}: ${(there2.stderr || 'zfs receive failed').split('\n').pop()}`, 500);
  if (code !== 0) throw httpError(`zfs send: ${err.trim().split('\n').pop() || 'failed'}`, 500);
  say(r, 'info', `${ds}: ${humanBytes(sent)} sent`);
  r.sent += sent;
  const pr = await peers.call(peer, 'POST', '/api/peer/zfs/prune', { name: ds, keep: job.keep, prefix: snapPrefix(job), recursive: job.recursive }).catch((e) => { say(r, 'error', `${ds}: removing old versions there failed: ${e.message}`); return null; });
  if (pr && pr.removed.length) say(r, 'info', `${ds}: old versions removed there: ${pr.removed.length}`);
}

/* ---- folders */

// Every file, folder and link below `dir`, as index entries {p (relative to the task: <name>/<path>), t: f|d|l, m, u, g, mt, s, l}.
function walk(dir, prefix, onEntry) {
  const visit = (abs, rel) => {
    let list;
    try { list = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    list.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of list) {
      if (e.name === '.zfs') continue;
      const f = path.join(abs, e.name), r = rel + '/' + e.name;
      let st; try { st = fs.lstatSync(f); } catch { continue; }
      const base = { p: r, m: st.mode & 0o7777, u: st.uid, g: st.gid, mt: Math.round(st.mtimeMs) };
      if (st.isDirectory()) { onEntry({ ...base, t: 'd' }); visit(f, r); }
      else if (st.isSymbolicLink()) { let l = ''; try { l = fs.readlinkSync(f); } catch { continue; } onEntry({ ...base, t: 'l', l }); }
      else if (st.isFile()) onEntry({ ...base, t: 'f', s: st.size });
    }
  };
  const st = fs.statSync(dir);
  onEntry({ p: prefix, t: 'd', m: st.mode & 0o7777, u: st.uid, g: st.gid, mt: Math.round(st.mtimeMs) });
  visit(dir, prefix);
}
// Which files have to be sent: new, or another size or time than in the version before. Pure, for the tests.
function planFiles(entries, prev) {
  const before = new Map((prev || []).filter((e) => e.t === 'f' && e.b).map((e) => [e.p, e]));
  const send = [];
  for (const e of entries) {
    if (e.t !== 'f') continue;
    const o = before.get(e.p);
    if (o && o.s === e.s && o.mt === e.mt) e.b = o.b; else send.push(e);
  }
  return send;
}
const indexCache = (task, stamp) => path.join(CACHE, task, stamp + '.json.gz');
async function readIndex(store, task, stamp) {
  const f = indexCache(task, stamp);
  try { return JSON.parse(require('node:zlib').gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch { /* fetch it */ }
  const idx = await store.getJson('i-' + stamp);
  if (!idx) throw httpError(`The list of files of the version of ${stamp} is missing there.`, 404);
  cacheIndex(task, stamp, idx);
  return idx;
}
function cacheIndex(task, stamp, idx) {
  fs.mkdirSync(path.join(CACHE, task), { recursive: true, mode: 0o700 });
  fs.writeFileSync(indexCache(task, stamp), require('node:zlib').gzipSync(JSON.stringify(idx)), { mode: 0o600 });
}
async function sendFolders(r, job, peer, store, cat, stamp) {
  const task = taskOf(job), names = folderNames(job.folders);
  const last = cat.versions[cat.versions.length - 1];
  const prev = last ? (await readIndex(store, task, last.stamp).catch(() => null)) : null;
  const entries = [];
  for (let i = 0; i < job.folders.length; i++) {
    const src = job.folders[i];
    if (!fs.existsSync(src)) throw httpError(`${src} doesn't exist (anymore).`, 409);
    walk(src, names[i], (e) => entries.push(e));
  }
  const send = planFiles(entries, prev && prev.entries);
  const total = send.reduce((a, e) => a + e.s, 0) || 1;
  say(r, 'info', `${entries.filter((e) => e.t === 'f').length} files; ${send.length} new or changed (${humanBytes(total === 1 && !send.length ? 0 : total)}) are encrypted and sent.`);
  r.total = send.length || 1; r.done = 0;
  let done = 0;
  const w = send.length ? await store.writer() : null;
  try {
    for (const e of send) {
      if (r.cancelled) throw httpError('Stopped.', 409);
      const i = names.indexOf(e.p.split('/')[0]);
      const abs = path.join(job.folders[i], e.p.split('/').slice(1).join('/'));
      r.current = abs;
      e.b = vault.newName('b');
      let src;
      try { src = fs.createReadStream(abs); await new Promise((res, rej) => { src.once('open', res); src.once('error', rej); }); } catch { say(r, 'error', `${abs}: can't be read; left out`); e.t = 'gone'; continue; }
      await w.add(e.b, src, (n) => { done += n; r.part = Math.min(0.99, done / total); });
      r.done++;
    }
    if (w) { const s = await w.close(); r.sent += s.bytes; }
  } catch (e) { if (w) w.abort(); throw e; }
  const idx = { stamp, entries: entries.filter((e) => e.t !== 'gone') };
  const w2 = await store.writer();
  await w2.addJson('i-' + stamp, idx);
  await w2.close();
  cacheIndex(task, stamp, idx);
  cat.versions.push({ stamp, index: 'i-' + stamp, files: idx.entries.filter((e) => e.t === 'f').length, size: idx.entries.reduce((a, e) => a + (e.s || 0), 0), at: Date.now() });
  const gone = cat.versions.slice(0, Math.max(0, cat.versions.length - job.keep));
  cat.versions = cat.versions.slice(gone.length);
  r.drop.push(...gone.map((v) => v.index));
  for (const v of gone) fs.rmSync(indexCache(task, v.stamp), { force: true });
  if (gone.length) say(r, 'info', `Old versions removed there: ${gone.length}`);
  say(r, 'info', `Kept as the version of ${stamp}.`);
}
// After the catalog is saved: remove what no kept version uses (also what a stopped run left behind).
async function sweep(r, job, store, cat) {
  const keepNames = new Set(['catalog']);
  if (job.kind === 'folders') {
    for (const v of cat.versions) {
      keepNames.add(v.index);
      const idx = await readIndex(store, cat.task, v.stamp);
      for (const e of idx.entries) if (e.b) keepNames.add(e.b);
    }
  } else for (const d of Object.values(cat.datasets)) for (const c of d.chains) for (const i of c.items) keepNames.add(i.obj);
  const there = await store.list();
  const gone = there.map((o) => o.name).filter((n) => !keepNames.has(n));
  if (gone.length) await store.remove(gone);
}

async function startRun(id, { scheduled = false } = {}) {
  const job = needJob(id);
  if (live.has(id)) throw httpError('This task is already running.', 409);
  const peer = peers.find(job.peer);
  if (!peer) throw httpError('The server of this task isn\'t linked anymore. Link it again on the Servers page.', 409);
  const space = await peers.call(peer, 'GET', '/api/peer/space', null, { timeout: 8000 }); // reachable now, else a clear error right away
  const items = job.kind === 'zfs' ? job.datasets : job.folders;
  const r = { kind: 'backup', started: Date.now(), lines: [], current: null, done: 0, total: items.length, part: 0, sent: 0, drop: [], cancelled: false, child: null, get percent() { return Math.round(((this.done + this.part) / Math.max(1, this.total)) * 1000) / 10; } };
  live.set(id, r);
  say(r, 'info', `To ${peer.name} (${peer.address}), encrypted on this server`);
  if (space && space.quota) say(r, 'info', `Space reserved there: ${humanBytes(space.quota)}, ${humanBytes(space.free)} free.`);
  const stamp = backup.stampOf(new Date());
  (async () => {
    const errors = [];
    const store = new vault.Store(peer, taskOf(job));
    let cat;
    try { cat = await readCatalog(store, job); } catch (e) { throw httpError(e.vault ? 'The backups of this task there were made with another key. Use the recovery key of the server that made them under Servers → Encryption.' : e.message, 409); }
    if (job.kind === 'zfs') {
      for (const ds of job.datasets) {
        r.current = ds; r.part = 0;
        try { await sendDataset(r, job, peer, store, cat, ds, stamp); } catch (e) { errors.push(`${ds}: ${e.message}`); say(r, 'error', `${ds}: ${e.message}`); }
        r.done++;
        if (r.cancelled) break;
      }
    } else {
      try { await sendFolders(r, job, peer, store, cat, stamp); } catch (e) { errors.push(e.message); say(r, 'error', e.message); }
    }
    // The catalog first, then what it no longer names: a run that stops in between leaves extra objects, never missing ones.
    try {
      await writeCatalog(store, job, cat);
      if (!r.cancelled) await sweep(r, job, store, cat);
    } catch (e) { errors.push(e.message); say(r, 'error', e.message); }
    const state = r.cancelled ? 'cancelled' : errors.length ? 'failed' : 'ok';
    say(r, state === 'ok' ? 'info' : 'error', state === 'ok' ? 'Done.' : state === 'cancelled' ? 'Stopped.' : 'Done, with errors.');
    record(id, { kind: 'backup', scheduled, started: r.started, ended: Date.now(), state, size: r.sent, items: items.length, errors: errors.length, error: errors[0] || null }, r.lines);
  })().catch((e) => {
    say(r, 'error', 'Failed: ' + e.message);
    record(id, { kind: 'backup', scheduled, started: r.started, ended: Date.now(), state: 'failed', size: 0, items: 0, errors: 1, error: e.message }, r.lines);
  }).finally(() => live.delete(id));
  return { started: true };
}
function stopRun(id) {
  const r = live.get(id);
  if (!r) throw httpError('This task isn\'t running.', 409);
  r.cancelled = true;
  if (r.child) r.child.kill('SIGTERM');
  return { stopping: true };
}
function jobLog(id) {
  const job = needJob(id);
  const r = live.get(id);
  let lines = r ? r.lines : [];
  if (!r) { try { lines = JSON.parse(fs.readFileSync(path.join(LOG_DIR, 'peer-' + id + '.json'), 'utf8')); } catch { lines = []; } }
  return { running: liveInfo(r), lines, last: (job.history || [])[0] || null };
}
function tick() {
  const data = load(), now = Date.now();
  let changed = false;
  for (const job of data.jobs) {
    const next = backup.nextRun(job.schedule, job.lastScheduled || job.created);
    if (!next || next > now) continue;
    job.lastScheduled = now; changed = true;
    startRun(job.id, { scheduled: true }).catch((e) => record(job.id, { kind: 'backup', scheduled: true, started: now, ended: Date.now(), state: 'failed', size: 0, items: 0, errors: 1, error: e.message },
      [{ time: new Date().toISOString(), level: 'error', text: 'Not started: ' + e.message }]));
  }
  if (changed) save(data);
}
function startSchedule() { setInterval(tick, 30000); }

/* ---------------------------------------------------------------- restore */

// The versions there: per dataset (encrypted here, or raw), or the versions and folders of a folder task.
async function versions(id) {
  const job = needJob(id);
  const peer = peers.need(job.peer);
  const store = new vault.Store(peer, taskOf(job));
  let cat;
  try { cat = await readCatalog(store, job); } catch (e) { throw httpError(e.vault ? 'The backups of this task there were made with another key. Use the recovery key of the server that made them under Servers → Encryption.' : e.message, 409); }
  if (job.kind === 'zfs') {
    const st = cat.raw.length ? await peers.call(peer, 'GET', '/api/peer/stored') : { datasets: [] };
    const prefix = snapPrefix(job);
    return { kind: 'zfs', datasets: job.datasets.map((ds) => {
      const raw = (st.datasets || []).find((d) => d.name === ds.replace(/\//g, '_'));
      const chains = (cat.datasets[ds] || { chains: [] }).chains;
      const enc = chains.flatMap((c) => c.items.map((i) => ({ name: i.snap, created: i.at, size: i.size })));
      const rawV = raw ? raw.snapshots.filter((s) => s.name.startsWith(prefix)).map((s) => ({ name: s.name, created: s.created, raw: true })) : [];
      return { name: ds, used: chains.reduce((a, c) => a + c.items.reduce((b, i) => b + i.size, 0), 0) + (raw ? raw.used : 0), versions: [...enc, ...rawV].sort((a, b) => b.created - a.created) };
    }) };
  }
  const names = folderNames(job.folders);
  let newest = null;
  const lastV = cat.versions[cat.versions.length - 1];
  if (lastV) newest = await readIndex(store, cat.task, lastV.stamp).catch(() => null);
  const there = new Set(newest ? newest.entries.filter((e) => !e.p.includes('/')).map((e) => e.p) : []);
  return { kind: 'folders', versions: cat.versions.map((v) => ({ name: v.stamp, files: v.files, size: v.size, created: v.at })).reverse(),
    folders: job.folders.map((f, i) => ({ path: f, name: names[i], there: there.has(names[i]) })) };
}
// The objects to receive, in order, to get one version back: from the full copy of its chain up to it. Pure, for the tests.
function chainTo(chains, snap) {
  for (const c of chains) {
    const i = c.items.findIndex((x) => x.snap === snap);
    if (i >= 0) return c.items.slice(0, i + 1);
  }
  return null;
}
// A path in an index, safe to put below the target folder.
function safeRel(p) {
  const parts = String(p).split('/').slice(1);
  if (parts.some((x) => !x || x === '.' || x === '..' || x.includes('\0'))) return null;
  return parts.join('/');
}
// zfs: a version as a new dataset {dataset, snapshot, pool}; folders: one folder {version ('' = the newest), folder (its path here), target}.
async function restore(id, body) {
  const job = needJob(id);
  if (live.has(id)) throw httpError('This task is running now. Wait until it is done.', 409);
  const peer = peers.need(job.peer);
  const store = new vault.Store(peer, taskOf(job));
  const cat = await readCatalog(store, job).catch((e) => { throw httpError(e.vault ? 'The backups of this task there were made with another key. Use the recovery key of the server that made them under Servers → Encryption.' : e.message, 409); });
  const stamp = backup.stampOf(new Date());
  const r = { kind: 'restore', started: Date.now(), lines: [], current: null, done: 0, total: 1, part: 0, sent: 0, drop: [], cancelled: false, child: null, get percent() { return null; } };
  let work;
  if (job.kind === 'zfs') {
    const ds = String(body.dataset || ''), snapshot = String(body.snapshot || '');
    if (!job.datasets.includes(ds)) throw httpError('Choose a dataset of this task.', 400);
    if (!SNAP.test(snapshot) || !snapshot.startsWith(snapPrefix(job))) throw httpError('Choose a version.', 400);
    const pools = (await backup.datasets()).filter((d) => !d.name.includes('/'));
    const pool = pools.find((p) => p.name === String(body.pool || ''));
    if (!pool) throw httpError('Choose a ZFS pool to put the copy on.', 400);
    const target = pool.name + '/' + ds.split('/').pop() + '-restored-' + stamp.replace('_', '-');
    const chain = chainTo((cat.datasets[ds] || { chains: [] }).chains, snapshot);
    r.current = target;
    const receive = (first) => spawn('zfs', ['receive', '-u', ...(first ? [] : ['-F']), '-x', 'mountpoint', '-x', 'readonly', '-x', 'sharesmb', '-x', 'sharenfs', target], { env: { ...process.env, LC_ALL: 'C' }, stdio: ['pipe', 'ignore', 'pipe'] });
    work = chain ? async () => {
      // Encrypted here: the full copy, then each change up to that version, each decrypted into zfs receive.
      say(r, 'info', `${ds} (${snapshot}) from ${peer.name} → ${target}: ${chain.length} part${chain.length === 1 ? '' : 's'} to decrypt`);
      r.total = chain.length;
      let n = 0, prev = Promise.resolve();
      await store.get(chain.map((i) => i.obj), async (name, there) => {
        if (!there) throw httpError(`A part of this version is missing on ${peer.name}.`, 404);
        await prev; // the change after a version only fits once that version is in
        if (r.cancelled) throw httpError('Stopped.', 409);
        const child = receive(n++ === 0);
        r.child = child;
        let err = '';
        child.stderr.on('data', (d) => { if (err.length < 8000) err += d; });
        child.stdin.on('error', () => {});
        prev = new Promise((res, rej) => child.on('close', (code) => { r.done++; code === 0 ? res() : rej(httpError(`zfs receive: ${err.trim().split('\n').pop() || 'failed'}`, 500)); }));
        prev.catch(() => {});
        return child.stdin;
      });
      await prev;
      r.child = null;
      await run('zfs', ['mount', '-a'], { timeout: 120000 }).catch(() => {});
      say(r, 'info', `Restored as ${target}.`);
    } : async () => {
      // Raw: ZFS sends it back as it is; it stays encrypted with your ZFS key.
      say(r, 'info', `${ds} (${snapshot}) from ${peer.name} → ${target}`);
      const { socket, id: pid } = await peers.openPipe(peer, { cmd: 'zfs-send', name: ds, snapshot, recursive: job.recursive });
      const child = receive(true);
      r.child = child;
      let err = '';
      child.stderr.on('data', (d) => { if (err.length < 8000) err += d; });
      child.stdin.on('error', () => {});
      socket.pipe(child.stdin);
      const code = await new Promise((res) => child.on('close', res));
      socket.destroy();
      const there = await peers.pipeResult(peer, pid);
      if (code !== 0) throw httpError(`zfs receive: ${err.trim().split('\n').pop() || 'failed'}`, 500);
      if (there.code !== 0) throw httpError(`${peer.name}: ${(there.stderr || 'zfs send failed').split('\n').pop()}`, 500);
      say(r, 'info', `Restored as ${target}. It is encrypted by ZFS: load its key with zfs load-key ${target}, then mount it.`);
    };
  } else {
    const i = job.folders.indexOf(String(body.folder || ''));
    if (i < 0) throw httpError('Choose a folder of this task.', 400);
    const version = String(body.version || '') || (cat.versions[cat.versions.length - 1] || {}).stamp;
    if (!version || !STAMP.test(version) || !cat.versions.some((v) => v.stamp === version)) throw httpError('Choose a version.', 400);
    const mounts = await require('./paths').datasets().catch(() => []);
    const target = backup.cleanLocalPath(body.target, mounts, 'pull');
    const name = folderNames(job.folders)[i];
    r.current = target;
    work = async () => {
      say(r, 'info', `${name} (${version}) from ${peer.name} → ${target}`);
      const idx = await readIndex(store, cat.task, version);
      const mine = idx.entries.filter((e) => e.p === name || e.p.startsWith(name + '/')).map((e) => ({ ...e, rel: safeRel(e.p) })).filter((e) => e.rel !== null);
      fs.mkdirSync(target, { recursive: true });
      for (const e of mine) if (e.t === 'd') fs.mkdirSync(path.join(target, e.rel), { recursive: true });
      const files = mine.filter((e) => e.t === 'f');
      const byObj = new Map(files.map((e) => [e.b, e]));
      r.total = files.length || 1;
      await store.get(files.map((e) => e.b), async (obj, there) => {
        const e = byObj.get(obj);
        if (!there) { say(r, 'error', `${e.rel}: missing on ${peer.name}`); return null; }
        const f = path.join(target, e.rel);
        fs.rmSync(f, { force: true }); // never write through a link that is there now
        r.current = f;
        const out = fs.createWriteStream(f, { flags: 'wx', mode: 0o600 });
        out.on('finish', () => { r.done++; });
        return out;
      });
      for (const e of mine) {
        const f = path.join(target, e.rel);
        if (e.t === 'l') { fs.rmSync(f, { force: true }); try { fs.symlinkSync(e.l, f); } catch { /* skip */ } }
        try { fs.lchownSync(f, e.u, e.g); } catch { /* not root */ }
        if (e.t !== 'l') { try { fs.chmodSync(f, e.m); } catch { /* skip */ } }
      }
      // Times last, deepest first: writing into a folder changes its time.
      for (const e of [...mine].reverse()) if (e.t !== 'l') { try { fs.utimesSync(path.join(target, e.rel), new Date(e.mt), new Date(e.mt)); } catch { /* skip */ } }
      say(r, 'info', `Restored in ${target}.`);
    };
  }
  live.set(id, r);
  (async () => {
    let state = 'ok', error = null;
    try { await work(); } catch (e) { state = r.cancelled ? 'cancelled' : 'failed'; error = e.message; say(r, 'error', e.message); }
    record(id, { kind: 'restore', started: r.started, ended: Date.now(), state, size: 0, items: 1, errors: error ? 1 : 0, error, target: r.current }, r.lines);
  })().finally(() => live.delete(id));
  return { started: true, target: r.current };
}

/* ---------------------------------------------------------------- after installing again: find the tasks there */

// With this server's key (the recovery key of the server that made them), read the catalogs of every task on that
// server and make the tasks again here. Tasks of apps and VMs go to lib/sysbackup.js.
async function adopt(peerId) {
  const peer = peers.need(peerId);
  const { tasks } = await peers.call(peer, 'GET', '/api/peer/vault/tasks');
  const data = load();
  const out = { added: [], known: 0, otherKey: 0 };
  for (const t of tasks || []) {
    const [kind, id] = t.task.split('-');
    if (kind === 's') { const res = await require('./sysbackup').adopt(peer, t.task).catch(() => null); if (res) { if (res.added) out.added.push(res.added); else if (res.otherKey) out.otherKey++; else out.known++; } continue; }
    if (kind !== 'z' && kind !== 'f') continue;
    if (data.jobs.some((j) => j.id === id)) { out.known++; continue; }
    let cat;
    try { cat = await new vault.Store(peer, t.task).getJson('catalog'); } catch (e) { if (e.vault) out.otherKey++; continue; }
    if (!cat || !cat.meta) continue;
    const m = cat.meta;
    data.jobs.push({ id, name: String(m.name || t.task).slice(0, 60), peer: peer.id, kind: kind === 'f' ? 'folders' : 'zfs', datasets: m.datasets || [], recursive: !!m.recursive,
      folders: m.folders || [], keep: m.keep || 14, schedule: { every: 'manual', time: '03:00', day: 0 }, created: Date.now(), history: [], adopted: Date.now() });
    out.added.push(String(m.name || t.task));
  }
  save(data);
  return out;
}

module.exports = { validateJob, overview, saveJob, deleteJob, startRun, stopRun, jobLog, startSchedule, versions, restore, adopt, jobsBrief,
  sendPlan, parseSendSize, folderNames, allEncrypted, chainsToDrop, nextLink, planFiles, chainTo, safeRel, load };

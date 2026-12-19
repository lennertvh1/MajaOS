'use strict';
/*
 * Backups to another MajaOS server (Servers page): tasks that send ZFS datasets (zfs send/receive, incremental from
 * the last version both servers have) or folders (rsync through the pipe of lib/peers.js). The other server keeps them
 * under <pool>/backups/servers/<this server>: a ZFS copy per dataset with `keep` versions (snapshots majaos-<task>-<date>),
 * and per folder task a dataset folders-<task> with a snapshot after every run (on a pool with mixed disks: one copy,
 * no versions). Backups of apps and VMs to another server are tasks of lib/sysbackup.js with target 'peer'.
 *
 * DATA_DIR/peerbackup.json {jobs [{id, name, peer, kind: zfs|folders, datasets, recursive, folders, keep, schedule,
 * created, lastScheduled, lastRun, history}]}; the log of the last run in DATA_DIR/backup-logs/peer-<id>.json.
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
const PIPE = path.join(__dirname, 'peerpipe.js');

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
function deleteJob(id) {
  if (live.has(id)) throw httpError('This task is running now. Stop it first.', 409);
  const data = load();
  const job = data.jobs.find((j) => j.id === id);
  if (!job) throw httpError('This task doesn\'t exist (anymore).', 404);
  data.jobs = data.jobs.filter((j) => j.id !== id);
  save(data);
  fs.rmSync(path.join(LOG_DIR, 'peer-' + id + '.json'), { force: true });
  return { removed: job.name, kept: true };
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

// The local snapshots of a dataset (names after @), oldest first.
async function localSnaps(ds) {
  const out = await run('zfs', ['list', '-H', '-t', 'snapshot', '-o', 'name', '-s', 'createtxg', '-d', '1', ds], { timeout: 20000 }).catch(() => '');
  return out.split('\n').filter(Boolean).map((l) => l.split('@')[1]).filter(Boolean);
}
// What zfs send will send: the latest version both servers have, if any. Pure, for the tests.
function sendPlan({ ds, snap, local, remote, recursive }) {
  const common = [...local].reverse().find((n) => n !== snap && remote.includes(n)) || null;
  const args = ['send', '-c', ...(recursive ? ['-R'] : []), ...(common ? ['-i', '@' + common] : []), ds + '@' + snap];
  return { common, args, full: !common };
}
// zfs send -nvP: the size it will send ("size\t<bytes>").
function parseSendSize(out) {
  const m = String(out || '').match(/^size\s+(\d+)/m);
  return m ? Number(m[1]) : null;
}

// One dataset to the other server.
async function sendDataset(r, job, peer, ds, stamp) {
  const snap = snapPrefix(job) + stamp;
  await run('zfs', ['snapshot', ...(job.recursive ? ['-r'] : []), ds + '@' + snap], { timeout: 60000 });
  let ok = false;
  try {
    const [local, there] = await Promise.all([localSnaps(ds), peers.call(peer, 'GET', '/api/peer/zfs/snapshots?name=' + encodeURIComponent(ds))]);
    const plan = sendPlan({ ds, snap, local, remote: there.snapshots || [], recursive: job.recursive });
    if (plan.full && there.exists) {
      const a = await peers.call(peer, 'POST', '/api/peer/zfs/aside', { name: ds });
      say(r, 'info', `${ds}: the copy there has no version in common with this server. It was kept as ${a.moved}; a full copy is sent now.`);
    }
    say(r, 'info', plan.full ? `${ds}: sending everything (the first time)` : `${ds}: sending what changed since ${plan.common}`);
    const est = parseSendSize(await run('zfs', ['send', '-nvP', ...plan.args.slice(1)], { timeout: 120000 }).catch(() => ''));
    const { socket, id } = await peers.openPipe(peer, { cmd: 'zfs-receive', name: ds });
    const child = spawn('zfs', plan.args, { env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] });
    r.child = child;
    let sent = 0, err = '';
    child.stderr.on('data', (d) => { if (err.length < 8000) err += d; });
    child.stdout.on('data', (d) => { sent += d.length; if (est) r.part = Math.min(0.99, sent / est); });
    child.stdout.pipe(socket);
    socket.on('error', (e) => { err += e.message; });
    const [code] = await Promise.all([
      new Promise((res) => child.on('close', (c) => res(c))),
      new Promise((res) => socket.on('close', res)),
    ]);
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
    // Here only the newest version stays: the next run sends what changed since it.
    for (const s of local.filter((n) => n.startsWith(snapPrefix(job)) && n !== snap)) {
      await run('zfs', ['destroy', ...(job.recursive ? ['-r'] : []), ds + '@' + s], { timeout: 120000 }).catch(() => {});
    }
    ok = true;
  } finally {
    if (!ok) await run('zfs', ['destroy', ...(job.recursive ? ['-r'] : []), ds + '@' + snap], { timeout: 120000 }).catch(() => {});
  }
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
const rshArg = () => `${process.execPath} ${PIPE}`;
function rsyncLine(r, line) {
  const m = line.match(/\s(\d{1,3})%\s/);
  if (m) r.part = Math.min(0.99, Number(m[1]) / 100);
  else if (line.trim() && !/^\s*[\d,]+\s/.test(line)) say(r, /error|failed|denied/i.test(line) ? 'error' : 'info', line.trim());
}
async function sendFolders(r, job, peer) {
  const dir = 'folders-' + job.id;
  const prep = await peers.call(peer, 'POST', '/api/peer/folder/prepare', { dir });
  if (!prep.versions) say(r, 'info', `${peer.name} keeps one copy (its pool has no ZFS): no older versions.`);
  const names = folderNames(job.folders);
  for (let i = 0; i < job.folders.length; i++) {
    const src = job.folders[i];
    r.current = src; r.part = 0;
    if (!fs.existsSync(src)) throw httpError(`${src} doesn't exist (anymore).`, 409);
    say(r, 'info', `${src} → ${names[i]}`);
    await runStream('rsync', ['-aHAX', '--numeric-ids', '--delete', '--partial', '--info=progress2', '--no-inc-recursive', '-e', rshArg(),
      src.replace(/\/?$/, '/'), `${peer.id}:${dir}/${names[i]}/`], (line) => rsyncLine(r, line), { timeout: 0, onSpawn: (c) => { r.child = c; } });
    r.child = null;
    r.done++;
    if (r.cancelled) throw httpError('Stopped.', 409);
  }
  const done = await peers.call(peer, 'POST', '/api/peer/folder/done', { dir, keep: job.keep });
  if (done.version) say(r, 'info', `Kept as version ${done.version}.`);
}

async function startRun(id, { scheduled = false } = {}) {
  const job = needJob(id);
  if (live.has(id)) throw httpError('This task is already running.', 409);
  const peer = peers.find(job.peer);
  if (!peer) throw httpError('The server of this task isn\'t linked anymore. Link it again on the Servers page.', 409);
  if (job.kind === 'folders') await run('rsync', ['--version'], { timeout: 5000 }).catch(() => { throw httpError('rsync is not installed. Install it with: apt install rsync', 409); });
  await peers.call(peer, 'GET', '/api/peer/space', null, { timeout: 8000 }); // reachable now, else a clear error right away
  const items = job.kind === 'zfs' ? job.datasets : job.folders;
  const r = { kind: 'backup', started: Date.now(), lines: [], current: null, done: 0, total: items.length, part: 0, sent: 0, cancelled: false, child: null, get percent() { return Math.round(((this.done + this.part) / Math.max(1, this.total)) * 1000) / 10; } };
  live.set(id, r);
  say(r, 'info', `To ${peer.name} (${peer.address})`);
  const stamp = backup.stampOf(new Date());
  (async () => {
    const errors = [];
    if (job.kind === 'zfs') {
      for (const ds of job.datasets) {
        r.current = ds; r.part = 0;
        try { await sendDataset(r, job, peer, ds, stamp); } catch (e) { errors.push(`${ds}: ${e.message}`); say(r, 'error', `${ds}: ${e.message}`); }
        r.done++;
        if (r.cancelled) break;
      }
    } else {
      try { await sendFolders(r, job, peer); } catch (e) { errors.push(e.message); say(r, 'error', e.message); }
    }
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

// The versions there: per dataset its snapshots of this task, or the versions and folders of a folder task.
async function versions(id) {
  const job = needJob(id);
  const peer = peers.need(job.peer);
  if (job.kind === 'zfs') {
    const st = await peers.call(peer, 'GET', '/api/peer/stored');
    const prefix = snapPrefix(job);
    return { kind: 'zfs', datasets: job.datasets.map((ds) => {
      const there = (st.datasets || []).find((d) => d.name === ds.replace(/\//g, '_'));
      return { name: ds, used: there ? there.used : 0, versions: there ? there.snapshots.filter((s) => s.name.startsWith(prefix)).reverse() : [] };
    }) };
  }
  const v = await peers.call(peer, 'GET', '/api/peer/folder/versions?dir=folders-' + job.id);
  const names = folderNames(job.folders);
  return { kind: 'folders', versions: v.versions || [], folders: job.folders.map((f, i) => ({ path: f, name: names[i], there: (v.folders || []).includes(names[i]) })) };
}
// zfs: a version as a new dataset {dataset, snapshot, pool}; folders: one folder {version ('' = the newest copy), folder (its path here), target}.
async function restore(id, body) {
  const job = needJob(id);
  if (live.has(id)) throw httpError('This task is running now. Wait until it is done.', 409);
  const peer = peers.need(job.peer);
  const stamp = backup.stampOf(new Date());
  const r = { kind: 'restore', started: Date.now(), lines: [], current: null, done: 0, total: 1, part: 0, sent: 0, cancelled: false, child: null, get percent() { return null; } };
  let work;
  if (job.kind === 'zfs') {
    const ds = String(body.dataset || ''), snapshot = String(body.snapshot || '');
    if (!job.datasets.includes(ds)) throw httpError('Choose a dataset of this task.', 400);
    if (!SNAP.test(snapshot) || !snapshot.startsWith(snapPrefix(job))) throw httpError('Choose a version.', 400);
    const pools = (await backup.datasets()).filter((d) => !d.name.includes('/'));
    const pool = pools.find((p) => p.name === String(body.pool || ''));
    if (!pool) throw httpError('Choose a ZFS pool to put the copy on.', 400);
    const target = pool.name + '/' + ds.split('/').pop() + '-restored-' + stamp.replace('_', '-');
    r.current = target;
    work = async () => {
      say(r, 'info', `${ds} (${snapshot}) from ${peer.name} → ${target}`);
      const { socket, id: pid } = await peers.openPipe(peer, { cmd: 'zfs-send', name: ds, snapshot, recursive: job.recursive });
      const child = spawn('zfs', ['receive', '-u', '-x', 'mountpoint', '-x', 'readonly', '-x', 'sharesmb', '-x', 'sharenfs', target], { env: { ...process.env, LC_ALL: 'C' }, stdio: ['pipe', 'ignore', 'pipe'] });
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
      await run('zfs', ['mount', '-a'], { timeout: 120000 }).catch(() => {});
      say(r, 'info', `Restored as ${target}.`);
    };
  } else {
    const i = job.folders.indexOf(String(body.folder || ''));
    if (i < 0) throw httpError('Choose a folder of this task.', 400);
    const version = String(body.version || '');
    if (version && !/^majaos-\d{4}-\d{2}-\d{2}_\d{6}$/.test(version)) throw httpError('Choose a version.', 400);
    const mounts = await require('./paths').datasets().catch(() => []);
    const target = backup.cleanLocalPath(body.target, mounts, 'pull');
    const name = folderNames(job.folders)[i];
    const src = `folders-${job.id}/` + (version ? `.zfs/snapshot/${version}/` : '') + name + '/';
    r.current = target;
    work = async () => {
      say(r, 'info', `${name}${version ? ' (' + version + ')' : ''} from ${peer.name} → ${target}`);
      fs.mkdirSync(target, { recursive: true });
      await runStream('rsync', ['-aHAX', '--numeric-ids', '--partial', '--info=progress2', '--no-inc-recursive', '-e', rshArg(), `${peer.id}:${src}`, target.replace(/\/?$/, '/')],
        (line) => rsyncLine(r, line), { timeout: 0, onSpawn: (c) => { r.child = c; } });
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

module.exports = { validateJob, overview, saveJob, deleteJob, startRun, stopRun, jobLog, startSchedule, versions, restore, jobsBrief, sendPlan, parseSendSize, folderNames, load };

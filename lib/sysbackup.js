'use strict';
/*
 * Backups of apps (Docker) and VMs (Backups → Apps and VMs), to a folder on the NAS or through a connection (rclone).
 * Tasks in DATA_DIR/sysbackup.json: { jobs: [{ id, name, target: 'folder' | 'remote', dest (folder), remote + remotePath (remote),
 *   encrypt, apps: ['compose:<project>' | 'container:<name>'], vms: [name], stopApps, vmMode: 'live' | 'shutdown', keep, schedule,
 *   created, lastScheduled, lastRun, history }] }.
 * Each run a folder <date> with manifest.json, apps/<app>.tar.gz and vms/<vm>/ (domain.xml, nvram, <disk>.qcow2).
 *  - Through rclone (a connection, or encrypted): each item is made in a staging folder on a pool
 *    (<pool>/.majaos-staging/sys-<id>/<date>) and moved to the destination right after (`rclone move`), so the pool only
 *    needs room for the largest item. Encrypted = a crypt connection hb-crypt-sys-<id> around the destination (a folder on
 *    the NAS or remote:path); chosen when creating, like the tasks under Sync. Restoring first fetches the file(s) back.
 *  - An app = a compose project (all containers together) or a single container. Included: the compose files (+ .env),
 *    mounted folders inside the app data or the compose project's folder, and Docker volumes. Other mounted
 *    folders (e.g. /tank/media or /var/run/docker.sock) deliberately not: they are listed in `skipped`. With stopApps the
 *    containers stop briefly, so databases give a consistent copy, and start again afterwards.
 *  - A VM: domain XML (with the VNC password, hence 0600), nvram and each disk as one qcow2 (also with snapshots).
 *    Shut off: qemu-img convert. Running and vmMode live: `virsh backup-begin` (push, libvirt copies while the VM
 *    runs). Running and vmMode shutdown: shut down cleanly (max. 5 minutes), copy, start again.
 *  - To another MajaOS server (target 'peer', lib/peers.js): made in the same staging folder, then every file is
 *    encrypted on this server (lib/vault.js, task s-<id>) and sent as an object of its own; the run's manifest and
 *    which object is which file go in one more object m-<date>. The other server can't read any of it.
 * The oldest folders beyond `keep` are removed. Want them off-site too: a task under Sync on this folder.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { run, runStream, httpError, wait } = require('./system');
const { docker } = require('./docker');
const vms = require('./vms');
const hw = require('./vmhw');
const paths = require('./paths');
const backup = require('./backup');

const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const FILE = path.join(DATA_DIR, 'sysbackup.json');
const LOG_DIR = path.join(DATA_DIR, 'backup-logs');
const CONN = 'qemu:///system';
const virsh = (args, opts) => run('virsh', ['-c', CONN, ...args], opts);
const UNIT = /^(compose|container):[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const VM = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,62}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}_\d{6}$/;
const CRYPT = 'hb-crypt-sys-';
const cryptName = (id) => CRYPT + id;
// Through rclone: a connection, or a folder on the NAS that is encrypted.
const viaRclone = (j) => j.target === 'remote' || !!j.encrypt;
// To another MajaOS server: staged too, encrypted here and sent as objects (lib/vault.js).
const viaPeer = (j) => j.target === 'peer';
const staged = (j) => viaRclone(j) || viaPeer(j);
const peerDir = (j) => 's-' + j.id;
const peerStore = (j) => {
  const pe = peerOf(j);
  if (!pe) throw httpError('The server of this task isn\'t linked anymore. Link it again on the Servers page.', 409);
  return new (require('./vault').Store)(pe, peerDir(j));
};
const peerOf = (j) => require('./peers').find(j.peer);
const peerCall = (j, method, p, body) => {
  const pe = peerOf(j);
  if (!pe) throw httpError('The server of this task isn\'t linked anymore. Link it again on the Servers page.', 409);
  return require('./peers').call(pe, method, p, body);
};
function rcloneBase(j) { return j.encrypt ? cryptName(j.id) + ':' : `${j.remote}:${j.remotePath || ''}`; }
// A path below the destination, e.g. at(job, '2026-11-30_020000/manifest.json').
function at(j, sub = '') {
  const base = rcloneBase(j);
  if (!sub) return base;
  return base.endsWith(':') ? base + sub : base.replace(/\/+$/, '') + '/' + sub;
}
// Where the backups are, as shown: the folder, or connection:folder.
const where = (j) => (j.target === 'remote' ? `${j.remote}:${j.remotePath || '/'}` : j.target === 'peer' ? `${(peerOf(j) || {}).name || '?'} (encrypted)` : j.dest);
const rc = (args, opts) => run('rclone', [...args, '--config', backup.CONF], opts);

function load() {
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return { jobs: Array.isArray(j.jobs) ? j.jobs : [] }; } catch { return { jobs: [] }; }
}
function save(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
const inside = (p, root) => !!root && (p === root || p.startsWith(root.replace(/\/$/, '') + '/'));
const fileSafe = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, '_');

/* ---- apps: group containers per compose project, and choose which folders go along */

// containers: response of GET /containers/json?all=1. Returns [{ id, name, containers, workingDir, files, paths, skipped }].
function parseUnits(containers, { appdata = null } = {}) {
  const units = new Map();
  for (const c of containers || []) {
    const labels = c.Labels || {};
    const cname = (c.Names && c.Names[0] ? c.Names[0] : c.Id.slice(0, 12)).replace(/^\//, '');
    const project = labels['com.docker.compose.project'];
    const id = project ? 'compose:' + project : 'container:' + cname;
    if (!units.has(id)) {
      const wd = labels['com.docker.compose.project.working_dir'] || null;
      const files = (labels['com.docker.compose.project.config_files'] || '').split(',').map((x) => x.trim()).filter(Boolean)
        .map((f) => (path.isAbsolute(f) ? f : wd ? path.join(wd, f) : null)).filter(Boolean);
      units.set(id, { id, name: project || cname, compose: !!project, workingDir: wd, files, containers: [], paths: new Set(), skipped: new Map() });
    }
    const u = units.get(id);
    u.containers.push({ id: c.Id, name: cname, state: String(c.State || '').toLowerCase(), image: c.Image });
    for (const m of c.Mounts || []) {
      const src = m.Source ? path.resolve(m.Source) : null;
      if (!src) continue;
      if (m.Type === 'volume') u.paths.add(src);
      else if (m.Type === 'bind' && (inside(src, appdata) || inside(src, u.workingDir))) u.paths.add(src);
      else if (m.Type === 'bind') u.skipped.set(src, inside(src, '/dev') || inside(src, '/run') || inside(src, '/var/run') || inside(src, '/proc') || inside(src, '/sys') || src.startsWith('/etc/')
        ? 'system' : 'outside the app data');
    }
  }
  return [...units.values()].map((u) => {
    // A folder that is already inside another included folder: not twice.
    const list = [...new Set([...u.files, ...(u.workingDir ? ['.env'].map((f) => path.join(u.workingDir, f)) : []), ...u.paths])].sort();
    const own = list.filter((p) => !list.some((q) => q !== p && inside(p, q)));
    return { id: u.id, name: u.name, compose: u.compose, workingDir: u.workingDir, containers: u.containers,
      paths: own, skipped: [...u.skipped].map(([p, why]) => ({ path: p, reason: why })).sort((a, b) => a.path.localeCompare(b.path)) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

async function appUnits() {
  const list = await docker('GET', '/containers/json?all=1');
  return parseUnits(list, { appdata: paths.dir('appdata') });
}

/* ---- tasks */

function validateSysJob(body, { datasets = [], remotes = [], peerIds = [], current = null } = {}) {
  const name = String(body.name || '').replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 60);
  if (!name) throw httpError('Give the task a name, e.g. Apps and Home Assistant.', 400);
  const target = body.target === 'remote' ? 'remote' : body.target === 'peer' ? 'peer' : 'folder';
  let dest = null, remote = null, remotePath = '', peer = null;
  if (current && (current.target === 'peer') !== (target === 'peer')) throw httpError('Make a new task to back up to another server.', 409);
  if (target === 'folder') dest = backup.cleanLocalPath(body.dest, datasets, 'pull');
  else if (target === 'peer') {
    peer = String(body.peer || '');
    if (!peerIds.includes(peer)) throw httpError('Choose the server to back up to. Link it first on the Servers page.', 400);
    if (current && current.peer !== peer) throw httpError('Make a new task to back up to another server.', 409);
  } else {
    remote = String(body.remote || '');
    if (!remotes.includes(remote)) throw httpError('Choose a connection. Create one first under Connections.', 400);
    remotePath = backup.cleanRemotePath(body.remotePath);
  }
  // You choose encryption when creating: changing it later would make the backups that are there unreadable.
  const encrypt = target === 'peer' ? false : current ? !!current.encrypt : !!body.encrypt;
  if (encrypt && !current) {
    const pw = String(body.password || '');
    if (pw.length < 10 || pw.length > 200 || /[\x00-\x1f\x7f]/.test(pw)) throw httpError('Choose an encryption password of at least 10 characters.', 400);
  }
  const apps = [...new Set((Array.isArray(body.apps) ? body.apps : []).map(String))];
  if (apps.some((a) => !UNIT.test(a))) throw httpError('One of the chosen apps doesn\'t exist (anymore).', 400);
  const vmList = [...new Set((Array.isArray(body.vms) ? body.vms : []).map(String))];
  if (vmList.some((v) => !VM.test(v))) throw httpError('One of the chosen VMs doesn\'t exist (anymore).', 400);
  if (!apps.length && !vmList.length) throw httpError('Choose at least one app or VM.', 400);
  const keep = Math.min(365, Math.max(1, Math.round(Number(body.keep) || 7)));
  return {
    name, target, dest, remote, remotePath, peer, encrypt, apps, vms: vmList, keep, stopApps: body.stopApps !== false, vmMode: body.vmMode === 'shutdown' ? 'shutdown' : 'live',
    schedule: backup.validateSchedule(body.schedule),
  };
}

const live = new Map(); // id → running backup
const newId = () => crypto.randomBytes(4).toString('hex');
const liveInfo = (r) => (r ? { kind: r.kind, started: r.started, current: r.current, phase: r.phase || null, done: r.done, total: r.total, percent: r.percent } : null);
// Running tasks and the last runs (for the Jobs list in the header).
const jobsBrief = () => load().jobs.map((j) => ({ id: j.id, name: j.name, running: liveInfo(live.get(j.id)), lastRun: j.lastRun || null }));
const publicJob = (j) => ({ ...j, target: j.target || 'folder', where: where(j), peerName: j.peer ? (peerOf(j) || {}).name || null : null, history: (j.history || []).slice(0, 10),
  next: backup.nextRun(j.schedule, j.lastScheduled || j.created), running: liveInfo(live.get(j.id)) });
// The tasks that use a connection (lib/backup.js asks before removing it).
const remoteUsers = (name) => load().jobs.filter((j) => j.target === 'remote' && j.remote === name).map((j) => j.name);

async function overview() {
  const [units, vmList, ds] = await Promise.all([appUnits().catch(() => []), vms.listVms().catch(() => []), backup.datasets()]);
  const pool = ds.find((d) => !d.name.includes('/') && d.mounted);
  return {
    jobs: load().jobs.map(publicJob), apps: units, vms: vmList.map((v) => ({ name: v.name, state: v.state })),
    folders: ds.filter((d) => d.mounted).map((d) => d.mountpoint), defaultDest: pool ? pool.mountpoint + '/backups/systeem' : null,
    remotes: backup.listRemotes().map((x) => ({ name: x.name, label: x.label, detail: x.detail })),
    peers: require('./peers').load().peers.map((x) => ({ id: x.id, name: x.name })),
  };
}

async function saveJob(body, id = null) {
  const data = load();
  const current = id ? data.jobs.find((j) => j.id === id) : null;
  if (id && !current) throw httpError('This task doesn\'t exist (anymore).', 404);
  if (id && live.has(id)) throw httpError('This task is running now. Stop it first, or wait until it is done.', 409);
  const remotes = backup.readConf().filter((s) => !backup.isCrypt(s.name)).map((s) => s.name);
  const peerIds = require('./peers').load().peers.map((x) => x.id);
  const job = validateSysJob(body, { datasets: await backup.datasets(), remotes, peerIds, current });
  if (viaRclone(job)) await backup.needRclone();
  const out = current ? { ...current, ...job } : { id: newId(), ...job, created: Date.now(), lastRun: null, history: [] };
  if (!current || JSON.stringify(current.schedule) !== JSON.stringify(job.schedule)) out.lastScheduled = Date.now();
  if (job.encrypt) {
    // The key: a crypt connection around the destination. It follows the destination when you change it.
    const sections = backup.readConf(), cname = cryptName(out.id);
    let sec = sections.find((s) => s.name === cname);
    if (!sec) {
      if (current) throw httpError('The key of this encrypted task is missing from rclone.conf.', 409);
      sec = { name: cname, opts: { type: 'crypt', remote: '', password: await backup.obscure(String(body.password)), filename_encryption: 'standard', directory_name_encryption: 'true' } };
      sections.push(sec);
    }
    sec.opts.remote = job.target === 'remote' ? `${job.remote}:${job.remotePath}` : job.dest;
    backup.writeConf(sections);
  }
  const fresh = load();
  fresh.jobs = current ? fresh.jobs.map((j) => (j.id === id ? out : j)) : fresh.jobs.concat(out);
  save(fresh);
  return publicJob(out);
}

function deleteJob(id) {
  const data = load();
  if (!data.jobs.some((j) => j.id === id)) throw httpError('This task doesn\'t exist (anymore).', 404);
  if (live.has(id)) throw httpError('This task is running now. Stop it first, or wait until it is done.', 409);
  data.jobs = data.jobs.filter((j) => j.id !== id);
  save(data);
  const sections = backup.readConf();
  if (sections.some((s) => s.name === cryptName(id))) backup.writeConf(sections.filter((s) => s.name !== cryptName(id)));
  fs.rmSync(path.join(LOG_DIR, 'sys-' + id + '.json'), { force: true });
  return { removed: id };
}

/* ---- one backup */

function say(r, level, text) {
  r.lines.push({ time: new Date().toISOString(), level, text });
  if (r.lines.length > 400) r.lines.splice(0, r.lines.length - 400);
}
// A long command you can stop (tar, qemu-img, rclone).
function long(r, cmd, args, onLine = (line) => say(r, 'info', line)) {
  if (r.cancelled) throw httpError('Stopped.', 409);
  return runStream(cmd, args, onLine, { timeout: 0, onSpawn: (c) => { r.child = c; } }).finally(() => { r.child = null; });
}
// Move what is in the staging folder to the destination; the staging folder is empty afterwards.
async function upload(r, job, from, stamp) {
  r.phase = 'upload'; r.percent = null;
  if (viaPeer(job)) {
    try { await uploadPeer(r, job, from, stamp); } finally { r.phase = null; r.percent = null; }
    return;
  }
  try {
    await long(r, 'rclone', ['move', from, at(job, stamp), '--delete-empty-src-dirs', '--config', backup.CONF, '--use-json-log', '-v', '--stats', '2s'], (line) => {
      const x = backup.parseLogLine(line);
      if (x.stats) { if (x.stats.totalBytes) r.percent = Math.min(100, Math.round((x.stats.bytes / x.stats.totalBytes) * 1000) / 10); }
      else if (x.text && x.level === 'error') say(r, 'error', x.text);
    });
  } finally { r.phase = null; r.percent = null; }
}
// To another server: every file in the staging folder encrypted as an object; the manifest last, with which object
// is which file (m-<date>). The files here are removed once they are there.
async function uploadPeer(r, job, from, stamp) {
  const vault = require('./vault');
  const store = peerStore(job);
  r.peerFiles = r.peerFiles || {};
  const files = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name), x = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(f, x);
      else if (e.isFile() && x !== 'manifest.json') files.push({ f, rel: x, size: sizeOf(f) });
    }
  };
  walk(from, '');
  const manifest = path.join(from, 'manifest.json');
  const last = fs.existsSync(manifest);
  if (!files.length && !last) return;
  const total = files.reduce((a, x) => a + x.size, 0) || 1;
  let done = 0;
  const w = await store.writer();
  const added = {};
  try {
    for (const x of files) {
      if (r.cancelled) throw httpError('Stopped.', 409);
      const obj = vault.newName('f');
      await w.add(obj, fs.createReadStream(x.f), (n) => { done += n; r.percent = Math.min(100, Math.round((done / total) * 1000) / 10); });
      added[x.rel] = obj;
    }
    if (last) {
      await w.addJson('m-' + stamp, { manifest: JSON.parse(fs.readFileSync(manifest, 'utf8')), files: { ...r.peerFiles, ...added } });
      await w.addJson('catalog', { version: 1, task: peerDir(job), meta: { name: job.name, kind: 'sys', apps: job.apps, vms: job.vms, keep: job.keep, stopApps: job.stopApps, vmMode: job.vmMode, schedule: job.schedule }, saved: Date.now() });
    }
    await w.close();
  } catch (e) { w.abort(); throw e; }
  Object.assign(r.peerFiles, added);
  for (const x of files) fs.rmSync(x.f, { force: true });
  if (last) fs.rmSync(manifest, { force: true });
  // Empty folders left in the staging folder go too.
  const prune = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) { const f = path.join(dir, e.name); prune(f); try { fs.rmdirSync(f); } catch { /* not empty */ } } };
  prune(from);
}
// The objects of the runs kept there: their manifest and files. Everything else goes (also what a stopped run left).
async function sweepPeer(job, keepStamps) {
  const store = peerStore(job);
  const keep = new Set(['catalog']);
  for (const s of keepStamps) {
    keep.add('m-' + s);
    const m = await store.getJson('m-' + s).catch(() => null);
    for (const o of Object.values((m && m.files) || {})) keep.add(o);
  }
  const gone = (await store.list()).map((o) => o.name).filter((n) => !keep.has(n));
  if (gone.length) await store.remove(gone);
  return gone.length;
}
// The staging folder: on the pool of the folder (encrypted), else on the pool with the most free space.
async function stagingDir(job) {
  const ds = await backup.datasets();
  const pools = ds.filter((d) => !d.name.includes('/') && d.mounted);
  const own = job.target === 'folder' && backup.datasetOf(job.dest, ds);
  const pool = (own && pools.find((p) => own.name === p.name || own.name.startsWith(p.name + '/'))) || pools.sort((a, b) => b.avail - a.avail)[0];
  if (!pool) throw httpError('There is no pool to prepare the backup on. Create a pool under Storage first.', 409);
  return path.join(pool.mountpoint, '.majaos-staging', 'sys-' + job.id);
}
// The <date> folders with a manifest.json at the destination (rclone), oldest first.
async function remoteStamps(job) {
  if (viaPeer(job)) {
    const list = await peerStore(job).list().catch(() => []);
    return list.map((o) => o.name).filter((n) => n.startsWith('m-')).map((n) => n.slice(2)).filter((s) => STAMP.test(s)).sort();
  }
  const out = await rc(['lsf', at(job), '--files-only', '--max-depth', '2', '--include', '/*/manifest.json'], { timeout: 120000 }).catch(() => '');
  return [...new Set(out.split('\n').map((l) => l.trim().split('/')[0]).filter((s) => STAMP.test(s)))].sort();
}
const sizeOf = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };

async function backupApp(r, unit, dir, stopApps) {
  const out = { id: unit.id, name: unit.name, file: null, size: 0, paths: unit.paths, skipped: unit.skipped, containers: unit.containers.map((c) => ({ name: c.name, image: c.image })) };
  const running = unit.containers.filter((c) => c.state === 'running');
  const existing = unit.paths.filter((p) => fs.existsSync(p));
  if (!existing.length) { say(r, 'info', `${unit.name}: no data to keep.`); return out; }
  if (stopApps) for (const c of running) { say(r, 'info', `${unit.name}: stopping ${c.name}`); await docker('POST', `/containers/${c.id}/stop?t=30`).catch(() => {}); }
  try {
    fs.mkdirSync(path.join(dir, 'apps'), { recursive: true });
    out.file = 'apps/' + fileSafe(unit.name) + '.tar.gz';
    say(r, 'info', `${unit.name}: packing (${existing.join(', ')})`);
    await long(r, 'tar', ['--create', '--gzip', '--file', path.join(dir, out.file), '--directory', '/', '--warning=no-file-changed', '--ignore-failed-read', '--',
      ...existing.map((p) => p.replace(/^\/+/, ''))]);
    out.size = sizeOf(path.join(dir, out.file));
  } finally {
    if (stopApps) for (const c of running) { await docker('POST', `/containers/${c.id}/start`).catch((e) => say(r, 'error', `Starting ${c.name} failed: ${e.message}`)); }
  }
  return out;
}

async function vmStateOf(name) {
  return (await virsh(['domstate', name], { timeout: 10000 })).trim().toLowerCase();
}
async function waitOff(name, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(5000)) if ((await vmStateOf(name)) === 'shut off') return true;
  return false;
}
// `virsh domjobinfo --bytes`: how far a backup is.
function parseJobInfo(text) {
  const kv = Object.fromEntries(String(text).split('\n').map((l) => l.split(/:\s+/)).filter((x) => x.length >= 2).map(([k, ...v]) => [k.trim().toLowerCase(), v.join(': ').trim()]));
  const n = (k) => { const m = String(kv[k] || '').match(/^(\d+)/); return m ? Number(m[1]) : null; };
  return { type: kv['job type'] || null, processed: n('data processed'), total: n('data total') };
}
function backupXml(disks, cdroms, dir) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/'/g, '&apos;').replace(/</g, '&lt;');
  return `<domainbackup mode='push'>\n  <disks>\n${disks.map((d) => `    <disk name='${esc(d.target)}' backup='yes' type='file'><target file='${esc(path.join(dir, d.target + '.qcow2'))}'/><driver type='qcow2'/></disk>`).join('\n')}\n` +
    `${cdroms.map((c) => `    <disk name='${esc(c.target)}' backup='no'/>`).join('\n')}${cdroms.length ? '\n' : ''}  </disks>\n</domainbackup>\n`;
}

async function backupVm(r, name, dir, mode) {
  const out = { name, disks: [], nvram: null, size: 0, mode: null };
  const vdir = path.join(dir, 'vms', fileSafe(name));
  fs.mkdirSync(vdir, { recursive: true });
  const xml = await virsh(['dumpxml', '--inactive', '--security-info', name], { timeout: 20000 });
  fs.writeFileSync(path.join(vdir, 'domain.xml'), xml, { mode: 0o600 });
  const nv = xml.match(/<nvram\b[^>]*>([^<]+)<\/nvram>/);
  if (nv && fs.existsSync(nv[1].trim())) { fs.copyFileSync(nv[1].trim(), path.join(vdir, 'nvram.fd')); out.nvram = { source: nv[1].trim(), file: 'nvram.fd' }; }
  const h = hw.parseHardware(xml);
  const disks = h.disks.filter((d) => d.source && d.target);
  const formats = {};
  for (const d of disks) formats[d.target] = await run('qemu-img', ['info', '--output=json', '-U', d.source], { timeout: 15000 }).then((o) => JSON.parse(o).format, () => d.format || 'qcow2');
  let st = await vmStateOf(name);
  let restart = false;
  if (st !== 'shut off' && mode === 'shutdown') {
    say(r, 'info', `${name}: shutting down`);
    await virsh(['shutdown', name], { timeout: 30000 });
    if (!(await waitOff(name, 5 * 60000))) throw httpError(`${name} didn't shut down within 5 minutes. No backup of this VM was made.`, 409);
    restart = true; st = 'shut off';
  }
  try {
    if (st === 'shut off') {
      out.mode = 'offline';
      for (const d of disks) {
        say(r, 'info', `${name}: copying ${d.target}`);
        await long(r, 'qemu-img', ['convert', '-O', 'qcow2', d.source, path.join(vdir, d.target + '.qcow2')]);
      }
    } else {
      // Live: libvirt copies each disk as the VM sees it now (all snapshots together), while the VM runs.
      out.mode = 'live';
      const bx = path.join(vdir, 'backup.xml');
      fs.writeFileSync(bx, backupXml(disks, h.cdroms.filter((c) => c.target), vdir));
      say(r, 'info', `${name}: copying live`);
      await virsh(['backup-begin', name, bx], { timeout: 60000 });
      r.vmJob = name;
      try {
        for (;;) {
          await wait(3000);
          const j = parseJobInfo(await virsh(['domjobinfo', name, '--bytes'], { timeout: 15000 }));
          if (j.total) r.percent = Math.min(100, Math.round((j.processed / j.total) * 1000) / 10);
          if (!j.type || j.type.toLowerCase() === 'none') break;
          if (r.cancelled) { await virsh(['domjobabort', name], { timeout: 30000 }).catch(() => {}); throw httpError('Stopped.', 409); }
        }
        const done = parseJobInfo(await virsh(['domjobinfo', name, '--completed', '--bytes'], { timeout: 15000 }).catch(() => ''));
        if (done.type && !/completed/i.test(done.type)) throw httpError(`The backup of ${name} failed (${done.type}).`, 502);
      } finally { r.vmJob = null; r.percent = null; fs.rmSync(bx, { force: true }); }
    }
  } finally {
    if (restart) { say(r, 'info', `${name}: starting again`); await virsh(['start', name], { timeout: 60000 }).catch((e) => say(r, 'error', `Starting ${name} failed: ${e.message}`)); }
  }
  out.disks = disks.map((d) => ({ target: d.target, source: d.source, format: formats[d.target] || 'qcow2', file: d.target + '.qcow2', size: sizeOf(path.join(vdir, d.target + '.qcow2')) }));
  out.size = out.disks.reduce((a, d) => a + d.size, 0);
  return out;
}

// Clean up older folders: only <date> folders we made (with manifest.json), the newest `keep` stay.
function prune(dest, keep) {
  let dirs = [];
  try { dirs = fs.readdirSync(dest).filter((d) => STAMP.test(d) && fs.existsSync(path.join(dest, d, 'manifest.json'))).sort(); } catch { return []; }
  const gone = dirs.slice(0, Math.max(0, dirs.length - keep));
  for (const d of gone) fs.rmSync(path.join(dest, d), { recursive: true, force: true });
  return gone;
}

function record(id, entry, lines) {
  const data = load(), job = data.jobs.find((j) => j.id === id);
  if (!job) return;
  job.history = [entry, ...(job.history || [])].slice(0, 20);
  if (entry.kind === 'backup') job.lastRun = entry;
  save(data);
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOG_DIR, 'sys-' + id + '.json'), JSON.stringify(lines.slice(-400)));
}

async function startRun(id, { scheduled = false } = {}) {
  const job = load().jobs.find((j) => j.id === id);
  if (!job) throw httpError('This task doesn\'t exist (anymore).', 404);
  if (live.has(id)) throw httpError('This task is already running.', 409);
  if ([...live.values()].length) throw httpError('A backup of apps or VMs is already running. Wait until it is done.', 409);
  const viaRc = staged(job);
  if (viaPeer(job)) {
    if (!peerOf(job)) throw httpError('The server of this task isn\'t linked anymore. Link it again on the Servers page.', 409);
    await peerCall(job, 'GET', '/api/peer/space'); // reachable now, else a clear error right away
  } else if (job.target !== 'remote') {
    const ds = backup.datasetOf(job.dest, await backup.datasets());
    if (!ds || !ds.mounted) throw httpError(`${job.dest} is not on a mounted pool. Check under Storage whether your pool is all right.`, 409);
  }
  if (viaRclone(job)) {
    await backup.needRclone();
    const names = backup.readConf().map((s) => s.name);
    if (job.target === 'remote' && !names.includes(job.remote)) throw httpError(`The connection ${job.remote} no longer exists. Choose another connection under Edit.`, 409);
    if (job.encrypt && !names.includes(cryptName(job.id))) throw httpError('The key of this encrypted task is missing from rclone.conf.', 409);
  }
  const stage = viaRc ? await stagingDir(job) : null;
  const r = { kind: 'backup', started: Date.now(), lines: [], current: null, phase: null, done: 0, total: job.apps.length + job.vms.length, percent: null, cancelled: false, child: null };
  live.set(id, r);
  const stamp = backup.stampOf(new Date());
  const dir = path.join(viaRc ? stage : job.dest, stamp);
  (async () => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
    if (viaRc) say(r, 'info', `To ${where(job)}`);
    if (job.encrypt || viaPeer(job)) say(r, 'info', 'Everything is encrypted before it is stored.');
    const manifest = { version: 1, job: job.name, created: Date.now(), apps: [], vms: [], errors: [] };
    const units = await appUnits().catch((e) => { manifest.errors.push('Docker: ' + e.message); return []; });
    for (const uid of job.apps) {
      const unit = units.find((u) => u.id === uid);
      r.current = unit ? unit.name : uid.split(':')[1];
      try {
        if (!unit) throw httpError('This app no longer exists.', 404);
        const a = await backupApp(r, unit, dir, job.stopApps);
        if (viaRc && a.file) await upload(r, job, dir, stamp);
        manifest.apps.push(a);
      } catch (e) { manifest.apps.push({ id: uid, name: r.current, error: e.message }); manifest.errors.push(`${r.current}: ${e.message}`); say(r, 'error', `${r.current}: ${e.message}`); }
      r.done++;
      if (r.cancelled) break;
    }
    for (const name of r.cancelled ? [] : job.vms) {
      r.current = name;
      try {
        const v = await backupVm(r, name, dir, job.vmMode);
        if (viaRc) await upload(r, job, dir, stamp);
        manifest.vms.push(v);
      } catch (e) { manifest.vms.push({ name, error: e.message }); manifest.errors.push(`${name}: ${e.message}`); say(r, 'error', `${name}: ${e.message}`); }
      r.done++;
      if (r.cancelled) break;
    }
    manifest.finished = Date.now();
    manifest.size = [...manifest.apps, ...manifest.vms].reduce((a, x) => a + (x.size || 0), 0);
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    let gone = [];
    if (viaRc) {
      // The manifest last: a <date> folder without one is unfinished and never counts as a backup.
      await upload(r, job, dir, stamp).catch((e) => { manifest.errors.push('Sending failed: ' + e.message); say(r, 'error', 'Sending failed: ' + e.message); });
      if (!r.cancelled && !manifest.errors.length) {
        const stamps = await remoteStamps(job);
        gone = stamps.slice(0, Math.max(0, stamps.length - job.keep));
        if (viaPeer(job)) await sweepPeer(job, stamps.slice(gone.length)).catch((e) => say(r, 'error', `Removing old backups there failed: ${e.message}`));
        else for (const s of gone) await rc(['purge', at(job, s)], { timeout: 30 * 60000 }).catch((e) => say(r, 'error', `Removing ${s} failed: ${e.message}`));
      }
    } else if (!r.cancelled) gone = prune(job.dest, job.keep);
    if (gone.length) say(r, 'info', `Old backups removed: ${gone.join(', ')}`);
    const state = r.cancelled ? 'cancelled' : manifest.errors.length ? 'failed' : 'ok';
    say(r, state === 'ok' ? 'info' : 'error', state === 'ok' ? 'Done.' : state === 'cancelled' ? 'Stopped.' : 'Done, with errors.');
    record(id, { kind: 'backup', scheduled, started: r.started, ended: Date.now(), state, stamp, size: manifest.size, items: manifest.apps.length + manifest.vms.length,
      errors: manifest.errors.length, error: manifest.errors[0] || null }, r.lines);
  })().catch((e) => {
    say(r, 'error', 'Failed: ' + e.message);
    record(id, { kind: 'backup', scheduled, started: r.started, ended: Date.now(), state: 'failed', size: 0, items: 0, errors: 1, error: e.message }, r.lines);
  }).finally(() => {
    if (viaRc) fs.rmSync(dir, { recursive: true, force: true });
    live.delete(id);
  });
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
  const job = load().jobs.find((j) => j.id === id);
  if (!job) throw httpError('This task doesn\'t exist (anymore).', 404);
  const r = live.get(id);
  let lines = r ? r.lines : [];
  if (!r) { try { lines = JSON.parse(fs.readFileSync(path.join(LOG_DIR, 'sys-' + id + '.json'), 'utf8')); } catch { lines = []; } }
  return { running: liveInfo(r), lines, last: (job.history || [])[0] || null };
}

// Every 30 s: is a scheduled task due? If one is already running, it waits until the next time.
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

/* ---- restore */

async function readManifest(job, stamp) {
  if (!STAMP.test(String(stamp))) throw httpError('This backup doesn\'t exist (anymore).', 404);
  try {
    if (viaPeer(job)) { const m = await peerStore(job).getJson('m-' + stamp); if (!m) throw new Error('missing'); return { ...m.manifest, peerFiles: m.files }; }
    if (viaRclone(job)) return JSON.parse(await rc(['cat', at(job, stamp + '/manifest.json')], { timeout: 120000 }));
    return JSON.parse(fs.readFileSync(path.join(job.dest, stamp, 'manifest.json'), 'utf8'));
  } catch (e) { if (e.vault) throw httpError('This backup was made with another key. Use the recovery key of the server that made it under Servers → Encryption.', 409); throw httpError('This backup doesn\'t exist (anymore).', 404); }
}

async function listRuns(id) {
  const job = load().jobs.find((j) => j.id === id);
  if (!job) throw httpError('This task doesn\'t exist (anymore).', 404);
  let dirs = [];
  if (viaPeer(job)) dirs = (await remoteStamps(job)).reverse().slice(0, 100);
  else if (viaRclone(job)) {
    await backup.needRclone();
    dirs = (await remoteStamps(job)).reverse().slice(0, 100);
  } else {
    try { dirs = fs.readdirSync(job.dest).filter((d) => STAMP.test(d)).sort().reverse(); } catch { /* nothing yet */ }
  }
  const manifests = await Promise.all(dirs.map((stamp) => readManifest(job, stamp).catch(() => null)));
  const runs = dirs.map((stamp, i) => {
    try {
      const m = manifests[i];
      if (!m) return null;
      return { stamp, created: m.created, size: m.size || 0, errors: m.errors || [],
        apps: (m.apps || []).map((a) => ({ id: a.id, name: a.name, size: a.size || 0, error: a.error || null, file: !!a.file })),
        vms: (m.vms || []).map((v) => ({ name: v.name, size: v.size || 0, error: v.error || null, mode: v.mode || null })) };
    } catch { return null; }
  }).filter(Boolean);
  return { dest: where(job), runs };
}

// local(rel): the full path of a file or folder of the backup on the NAS (through rclone: fetched first).
async function restoreApp(local, m, appId) {
  const a = (m.apps || []).find((x) => x.id === appId);
  if (!a || !a.file) throw httpError('There is nothing of this app in this backup.', 404);
  const units = await appUnits();
  const unit = units.find((u) => u.id === appId);
  const running = unit ? unit.containers.filter((c) => c.state === 'running') : [];
  for (const c of running) await docker('POST', `/containers/${c.id}/stop?t=30`).catch(() => {});
  const moved = [];
  try {
    // What is there now moves aside (not away): <folder>.before-restore-<date>.
    const suffix = '.before-restore-' + backup.stampOf(new Date());
    for (const p of a.paths || []) if (fs.existsSync(p)) { fs.renameSync(p, p + suffix); moved.push(p + suffix); }
    const file = await local(a.file);
    await run('tar', ['--extract', '--gzip', '--file', file, '--directory', '/', '--same-owner', '--preserve-permissions'], { timeout: 6 * 3600000 });
  } finally {
    for (const c of running) await docker('POST', `/containers/${c.id}/start`).catch(() => {});
  }
  return { restored: a.name, moved };
}

async function restoreVm(local, m, name) {
  const v = (m.vms || []).find((x) => x.name === name);
  if (!v || !v.disks || !v.disks.length) throw httpError('There is nothing of this VM in this backup.', 404);
  const exists = await vmStateOf(name).then((st) => st, () => null);
  if (exists && exists !== 'shut off') throw httpError(`Turn ${name} off first. Then you can restore the backup.`, 409);
  if (exists) {
    const snaps = (await virsh(['snapshot-list', name, '--name'], { timeout: 15000 }).catch(() => '')).split('\n').filter((x) => x.trim());
    if (snaps.length) throw httpError(`${name} has snapshots. Remove them first: the backup disks don't fit in that chain.`, 409);
  }
  const vdir = await local('vms/' + fileSafe(name));
  if (!exists) await virsh(['define', path.join(vdir, 'domain.xml')], { timeout: 30000 });
  const current = hw.parseHardware(await virsh(['dumpxml', '--inactive', name], { timeout: 20000 }));
  const suffix = '.before-restore-' + backup.stampOf(new Date());
  const moved = [];
  for (const d of v.disks) {
    const now = current.disks.find((x) => x.target === d.target);
    const target = (now && now.source) || d.source;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) { fs.renameSync(target, target + suffix); moved.push(target + suffix); }
    await run('qemu-img', ['convert', '-O', d.format || 'qcow2', path.join(vdir, d.file), target], { timeout: 12 * 3600000 });
  }
  if (v.nvram && fs.existsSync(path.join(vdir, v.nvram.file))) fs.copyFileSync(path.join(vdir, v.nvram.file), v.nvram.source);
  return { restored: name, moved };
}

async function restore(id, body) {
  const job = load().jobs.find((j) => j.id === id);
  if (!job) throw httpError('This task doesn\'t exist (anymore).', 404);
  if (live.has(id)) throw httpError('This task is running now. Wait until it is done.', 409);
  if (!body.app && !body.vm) throw httpError('Choose an app or VM to restore.', 400);
  const m = await readManifest(job, body.stamp);
  if (viaPeer(job)) {
    // From the other server: fetch and decrypt what is needed into the staging folder, restore, remove it again.
    const store = peerStore(job);
    const tmp = path.join(await stagingDir(job), 'restore-' + body.stamp);
    const local = async (rel) => {
      const want = Object.entries(m.peerFiles || {}).filter(([f]) => f === rel || f.startsWith(rel + '/'));
      if (!want.length) throw httpError('That part of the backup is missing there.', 404);
      const byObj = new Map(want.map(([f, o]) => [o, f]));
      await store.get(want.map(([, o]) => o), async (o, there) => {
        if (!there) throw httpError('That part of the backup is missing there.', 404);
        const to = path.join(tmp, byObj.get(o));
        fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
        return fs.createWriteStream(to, { mode: 0o600 });
      });
      return path.join(tmp, rel);
    };
    try { return body.app ? await restoreApp(local, m, String(body.app)) : await restoreVm(local, m, String(body.vm)); }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  if (!viaRclone(job)) {
    const local = async (rel) => path.join(job.dest, body.stamp, rel);
    return body.app ? restoreApp(local, m, String(body.app)) : restoreVm(local, m, String(body.vm));
  }
  // Through rclone: fetch what is needed into the staging folder (decrypted), restore, then remove it again.
  await backup.needRclone();
  const tmp = path.join(await stagingDir(job), 'restore-' + body.stamp);
  const local = async (rel) => {
    const to = path.join(tmp, rel);
    const isDir = rel.startsWith('vms/');
    await rc([isDir ? 'copy' : 'copyto', at(job, body.stamp + '/' + rel), to], { timeout: 12 * 3600000 });
    return to;
  };
  try { return body.app ? await restoreApp(local, m, String(body.app)) : await restoreVm(local, m, String(body.vm)); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// After installing again: a task of apps and VMs found on a linked server (its catalog, read with this server's key).
async function adopt(peer, task) {
  const id = task.slice(2);
  const data = load();
  if (data.jobs.some((j) => j.id === id)) return { known: true };
  let cat;
  try { cat = await new (require('./vault').Store)(peer, task).getJson('catalog'); } catch (e) { return e.vault ? { otherKey: true } : null; }
  if (!cat || !cat.meta) return null;
  const m = cat.meta;
  data.jobs.push({ id, name: String(m.name || task).slice(0, 60), target: 'peer', dest: null, remote: null, remotePath: '', peer: peer.id, encrypt: false,
    apps: m.apps || [], vms: m.vms || [], keep: m.keep || 7, stopApps: m.stopApps !== false, vmMode: m.vmMode === 'shutdown' ? 'shutdown' : 'live',
    schedule: { every: 'manual', time: '03:00', day: 0 }, created: Date.now(), history: [], adopted: Date.now() });
  save(data);
  return { added: String(m.name || task) };
}

module.exports = { adopt, remoteUsers, at, where, parseUnits, validateSysJob, parseJobInfo, backupXml, prune, overview, saveJob, deleteJob, startRun, stopRun, jobLog, listRuns, restore, startSchedule, jobsBrief };

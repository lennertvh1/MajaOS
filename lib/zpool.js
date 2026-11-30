'use strict';
/*
 * Creating a ZFS pool: which disks are free, how much storage a layout gives, and `zpool create`.
 * Disks always go through /dev/disk/by-id, so the pool finds them again when sda/sdb swap names.
 */
const fs = require('node:fs');
const path = require('node:path');
const { run, num, readText, httpError } = require('./system');
const { parseZpoolStatus, partToDisk } = require('./storage');
const paths = require('./paths');
const bays = require('./bays');
const mixed = require('./mixed');

// Layouts: minimum number of disks, how many may fail, and what is usable (in "disks").
const LAYOUTS = {
  stripe: { min: 1, data: (n) => n, fail: () => 0 },
  mirror: { min: 2, data: () => 1, fail: (n) => n - 1 },
  raidz1: { min: 3, data: (n) => n - 1, fail: () => 1 },
  raidz2: { min: 4, data: (n) => n - 2, fail: () => 2 },
  raidz3: { min: 5, data: (n) => n - 3, fail: () => 3 },
  mirrors: { min: 4, even: true, data: (n) => n / 2, fail: () => 1 }, // mirror pairs (RAID 10): 1 per pair, guaranteed
};
const COMPRESSION = ['lz4', 'zstd', 'off'];
const NAME = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const RESERVED = /^(mirror|raidz\d?|draid\d?|spare|log|cache|special|dedup|c\d+)/i;

// Storage of a layout. ZFS only uses as much of each disk as the smallest; it keeps ~3% back (slop).
function capacity(layout, sizes) {
  const L = LAYOUTS[layout], n = sizes.length;
  if (!L || n < L.min || (L.even && n % 2)) return null;
  const raw = sizes.reduce((a, b) => a + b, 0);
  let usable, perDisk;
  if (layout === 'stripe') { usable = raw; perDisk = null; }
  else if (layout === 'mirrors') {
    // Pairs in order of size: each pair counts the smallest of the two.
    const s = [...sizes].sort((a, b) => b - a);
    usable = 0; for (let i = 0; i < n; i += 2) usable += Math.min(s[i], s[i + 1]);
    perDisk = null;
  } else { perDisk = Math.min(...sizes); usable = L.data(n) * perDisk; }
  const unused = perDisk == null ? (layout === 'mirrors' ? raw / 2 - usable : 0) : sizes.reduce((a, b) => a + (b - perDisk), 0);
  const slop = Math.min(Math.max(usable / 32, 128 * 1048576), 128 * 1073741824);
  return { raw, usable: Math.max(0, usable - slop), redundancy: Math.max(0, raw - usable - unused), unused, failures: L.fail(n) };
}

// Everything on top of a disk's partitions that keeps the kernel holding the disk: an old RAID array (mdadm), LVM, an
// encrypted volume. lsblk shows them as children of the partition (sdb → sdb1 → md127 → …). Deepest first, so they can
// be released in that order.
const HOLDER = /^(raid\d*|md|linear|lvm|crypt|dm|mpath)$/;
function holdersOf(disk) {
  const out = [];
  const walk = (x) => { for (const c of x.children || []) { walk(c); if (HOLDER.test(c.type)) out.push({ name: c.name, type: c.type }); } };
  walk(disk);
  return out.filter((h, i) => out.findIndex((x) => x.name === h.name) === i);
}
// How to let go of them: mdadm --stop for a RAID array, dmsetup remove for LVM and encryption.
function releasePlan(holders) {
  return holders.map((h) => (/^(raid|md|linear)/.test(h.type) ? ['mdadm', ['--stop', '/dev/' + h.name]] : ['dmsetup', ['remove', '--retry', h.name]]));
}
const allMounts = (x) => [...(x.mountpoints || [x.mountpoint]).filter(Boolean), ...(x.children || []).flatMap(allMounts)];

// lsblk -J -b with partitions: which disks are free and why not.
function classifyDisks(lsblk, { poolDisks = new Map(), swaps = new Set(), byId = {} } = {}) {
  const out = [];
  for (const b of lsblk.blockdevices || []) {
    if (b.type !== 'disk' || /^(zram|loop|sr|ram|md)/.test(b.name)) continue;
    const parts = b.children || [];
    // Also deeper down: / on LVM on a partition, or a mounted RAID array.
    const mounts = allMounts(b);
    const holders = holdersOf(b);
    const fs = [...new Set(parts.map((p) => p.fstype).concat(b.fstype).filter(Boolean))];
    let reason = null, warn = null;
    if (poolDisks.has(b.name)) reason = 'In pool ' + poolDisks.get(b.name);
    else if (mounts.some((m) => m === '/' || m === '/boot' || m === '/boot/efi' || m === '[SWAP]')) reason = 'System disk (Debian is on it)';
    else if (mounts.length) reason = 'In use: ' + (mounts.join(', '));
    else if ([b, ...parts].some((x) => swaps.has(x.name))) reason = 'In use as swap';
    else if (holders.length) warn = `Used by ${holders.map((h) => h.name).join(', ')} (an old RAID array or LVM). MajaOS releases it and erases the disk.`;
    else if (fs.includes('zfs_member')) warn = 'Belonged to an old ZFS pool. That data will be erased.';
    else if (parts.length) warn = fs.length ? `Has partitions (${fs.join(', ')}). They will be erased.` : 'Has partitions. They will be erased.';
    else if (fs.length) warn = `Has a file system (${fs.join(', ')}). It will be erased.`;
    out.push({
      name: b.name, size: num(b.size), model: b.model ? String(b.model).trim() : null, serial: b.serial || bays.sysSerial(b.name) || null,
      rotational: b.rota === true || b.rota === '1' || b.rota === 1, transport: b.tran || null,
      byId: byId[b.name] || null, available: !reason, reason, warn, ...(holders.length ? { holders } : {}),
    });
  }
  return out.sort((a, b) => Number(b.available) - Number(a.available) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// /dev/disk/by-id: the nicest name per disk (ata-/nvme-/scsi-, not wwn- or eui).
function byIdMap() {
  const dir = '/dev/disk/by-id', out = {};
  let list = [];
  try { list = fs.readdirSync(dir); } catch { return out; }
  const rank = (n) => (/^(ata|nvme|scsi|usb)-/.test(n) && !/eui\.|_1$/.test(n) ? 0 : /^wwn-|^nvme-eui/.test(n) ? 2 : 1);
  for (const n of list.filter((x) => !/-part\d+$/.test(x)).sort((a, b) => rank(a) - rank(b))) {
    let target; try { target = path.basename(fs.readlinkSync(path.join(dir, n))); } catch { continue; }
    if (!out[target]) out[target] = path.join(dir, n);
  }
  return out;
}

async function poolOptions() {
  const [lsblk, status, names] = await Promise.all([
    run('lsblk', ['-J', '-b', '-o', 'NAME,TYPE,SIZE,ROTA,TRAN,MODEL,SERIAL,FSTYPE,MOUNTPOINTS'], { timeout: 8000 }).then(JSON.parse),
    run('zpool', ['status', '-LP'], { timeout: 8000 }).then(parseZpoolStatus, () => []),
    run('zpool', ['list', '-H', '-o', 'name'], { timeout: 8000 }).then((t) => t.split('\n').map((s) => s.trim()).filter(Boolean), () => []),
  ]);
  const poolDisks = new Map();
  status.forEach((p) => p.devices.forEach((d) => poolDisks.set(d.disk || partToDisk(d.path || ''), p.name)));
  for (const [dev, m] of mixed.diskRoles()) poolDisks.set(dev, m.pool);
  const swaps = new Set(readText('/proc/swaps').split('\n').slice(1).map((l) => path.basename(l.split(/\s+/)[0] || '')).filter(Boolean));
  const homes = await require('./migrate').homeFolders().catch(() => []);
  return { disks: classifyDisks(lsblk, { poolDisks, swaps, byId: byIdMap() }), pools: [...names, ...mixed.list().map((p) => p.name)], layouts: Object.keys(LAYOUTS), compression: COMPRESSION, homes };
}

// Check the choice and build the arguments for `zpool create`.
function buildCreate(body, { disks, pools }) {
  const name = String(body.name || '').trim();
  if (!NAME.test(name) || RESERVED.test(name)) throw httpError('Choose a name that starts with a letter, with letters, digits, - or _ (e.g. tank or fast). Names like mirror or raidz are not allowed.', 400);
  if (pools.includes(name)) throw httpError(`A pool named ${name} already exists.`, 409);
  const layout = String(body.layout || '');
  const L = LAYOUTS[layout];
  if (!L) throw httpError('Choose a layout: stripe, mirror, RAID-Z1, RAID-Z2, RAID-Z3 or mirror pairs.', 400);
  const names = [...new Set((Array.isArray(body.disks) ? body.disks : []).map(String))];
  const chosen = names.map((n) => {
    const d = disks.find((x) => x.name === n);
    if (!d) throw httpError(`The disk ${n} no longer exists. Open the window again.`, 400);
    if (!d.available) throw httpError(`You cannot use ${n}: ${d.reason}.`, 409);
    return d;
  });
  if (chosen.length < L.min) throw httpError(`This layout needs at least ${L.min} disks.`, 400);
  if (L.even && chosen.length % 2) throw httpError('Mirror pairs need an even number of disks.', 400);
  if (String(body.confirm || '') !== name) throw httpError('Type the pool name to confirm that the disks may be erased.', 400);
  const compression = COMPRESSION.includes(body.compression) ? body.compression : 'lz4';

  // Mirror pairs: large with large, so as little as possible is lost.
  const devs = (layout === 'mirrors' ? [...chosen].sort((a, b) => b.size - a.size) : chosen).map((d) => d.byId || '/dev/' + d.name);
  const vdevs = layout === 'stripe' ? devs
    : layout === 'mirrors' ? devs.flatMap((d, i) => (i % 2 ? [] : ['mirror', d, devs[i + 1]]))
    : [layout, ...devs];
  const ssd = chosen.every((d) => !d.rotational);
  return ['create', '-f', '-o', 'ashift=12', '-o', 'autoreplace=on', ...(ssd ? ['-o', 'autotrim=on'] : []),
    '-O', 'compression=' + compression, '-O', 'atime=off', '-O', 'xattr=sa', '-O', 'acltype=posixacl',
    '-m', '/' + name, name, ...vdevs];
}

// Old file systems, partitions, pool labels, RAID arrays and LVM off a disk, before ZFS uses it (creating a pool,
// or adding the disk to one: lib/expand.js).
async function prepareDisk(n) {
  // An old RAID array or LVM on the disk keeps it busy ("is in use and contains a unknown filesystem"): let go first.
  const tree = await run('lsblk', ['-J', '-o', 'NAME,TYPE,MOUNTPOINTS', '/dev/' + n], { timeout: 10000 }).then(JSON.parse, () => null);
  const dev = tree && (tree.blockdevices || [])[0];
  if (dev) {
    if (allMounts(dev).length) throw httpError(`${n} is still in use: ${allMounts(dev).join(', ')}. Unmount it first.`, 409);
    for (const [cmd, a] of releasePlan(holdersOf(dev))) {
      try { await run(cmd, a, { timeout: 30000 }); }
      catch (e) {
        // Without mdadm (the kernel assembled an old array itself): stop the array through sysfs.
        const md = cmd === 'mdadm' && a[1].replace('/dev/', '');
        if (md && e.status === 503 && /^md\d+$/.test(md)) {
          try { fs.writeFileSync(`/sys/block/${md}/md/array_state`, 'clear'); continue; } catch { /* fall through to the error */ }
        }
        throw httpError(`${n} is held by ${a[a.length - 1].replace('/dev/', '')} and could not be released: ${e.message}`, 409);
      }
    }
  }
  const parts = (await run('lsblk', ['-ln', '-o', 'NAME', '/dev/' + n], { timeout: 10000 }).catch(() => '')).split('\n').map((x) => x.trim())
    .filter((x) => x && x !== n && /^[a-z][a-z0-9]{0,31}$/.test(x));
  for (const part of parts) await run('wipefs', ['-a', '/dev/' + part], { timeout: 30000 }).catch(() => {});
  await run('wipefs', ['-a', '/dev/' + n], { timeout: 30000 }).catch(() => {});
}

// folders (on by default): appdata, media, backups, vms and isos as their own datasets. Whatever had no place yet
// (app data, VM disks, ISOs, shared folders) then goes on this pool.
async function createPool(body, { opts = null, step = () => {} } = {}) {
  opts = opts || await poolOptions();
  // A pool with mixed disks (lib/mixed.js): each disk its own file system, parity on one or two disks.
  if (body.kind === 'mixed') return moveAfter(await mixed.create(body, { disks: opts.disks, names: opts.pools, step }), body, step);
  const args = buildCreate(body, opts);
  // Old file systems, partitions and pool labels off the disks first (zpool create -f would also overwrite them,
  // but a leftover label can make a disk look like part of an old pool later).
  for (const n of body.disks) {
    step('disk:' + n, 'running');
    await prepareDisk(n);
    step('disk:' + n, 'done');
  }
  await run('udevadm', ['settle', '--timeout=15'], { timeout: 20000 }).catch(() => {});
  step('create', 'running');
  try { await run('zpool', args, { timeout: 180000 }); }
  catch (e) { throw httpError('Creating the pool failed: ' + e.message, e.status || 502); }
  step('create', 'done');
  const name = args[args.indexOf('-m') + 2], mountpoint = args[args.indexOf('-m') + 1];
  let folders = [], warning = null;
  // A second pool: the default folders are already somewhere, so they aren't made twice (unless asked for explicitly).
  const homes = await require('./migrate').homeFolders().catch(() => []);
  const hasHomes = homes.some((h) => ['appdata', 'media', 'isos', 'vms'].includes(h.kind));
  if (body.folders === true || (body.folders !== false && !hasHomes)) {
    step('folders', 'running');
    try { folders = await paths.createDefaultFolders(name); }
    catch (e) { warning = e.message; }
    step('folders', 'done');
  }
  return moveAfter({ name, folders, uses: paths.adoptPool(mountpoint), warning }, body, step);
}

// Move the chosen default folders to the new pool (its own job, followed in Settings → Storage).
async function moveAfter(result, body, step) {
  if (!Array.isArray(body.move) || !body.move.length) return result;
  step('move', 'running');
  try { result.migration = (await require('./migrate').migrateFolders(result.name, body.move)).migration; }
  catch (e) { result.warning = [result.warning, e.message].filter(Boolean).join(' '); }
  step('move', 'done');
  return result;
}

// Creating a pool runs as a job the browser follows (GET /api/pools/progress): erasing each disk (or formatting it
// for mixed disks), the pool itself, the default folders. Everything is checked before it starts, so a wrong choice
// still comes back as an error right away. One at a time.
let creating = null; // { name, kind, steps [{ id, label, name, state }], percent, done, ok, error, result, started }

function progress() {
  if (!creating) return { state: 'idle' };
  const { steps, ...rest } = creating;
  // secs: how long the running step has been busy (some take minutes without a percentage of their own).
  return { ...rest, state: creating.done ? (creating.ok ? 'done' : 'failed') : 'running',
    steps: steps.map(({ since, ...x }) => ({ ...x, ...(x.state === 'running' && since ? { secs: Math.round((Date.now() - since) / 1000) } : {}) })) };
}

async function startCreate(body) {
  if (creating && !creating.done) throw httpError(creating.kind === 'destroy' ? 'Another pool is being created or deleted. Wait until it is ready.' : 'A pool is already being created. Wait until it is ready.', 409);
  const opts = await poolOptions();
  const isMixed = body.kind === 'mixed';
  // Folders to move: checked before the disks are erased (VMs on, snapshots, another move running).
  if (Array.isArray(body.move) && body.move.length) await require('./migrate').checkMove(body.move);
  let name, disks;
  if (isMixed) { const p = mixed.plan(body, { disks: opts.disks, names: opts.pools }); name = p.name; disks = p.disks.map((d) => d.name); }
  else { buildCreate(body, opts); name = String(body.name).trim(); disks = [...new Set(body.disks.map(String))]; }
  const steps = [
    ...disks.map((n) => ({ id: 'disk:' + n, label: isMixed ? 'Formatting disk {name}' : 'Erasing disk {name}', name: n, state: 'waiting' })),
    { id: 'create', label: isMixed ? 'Mounting the disks' : 'Creating the pool', state: 'waiting' },
    ...(body.folders !== false && !(Array.isArray(body.move) && body.move.length) ? [{ id: 'folders', label: 'Creating the folders', state: 'waiting' }] : []),
    ...(Array.isArray(body.move) && body.move.length ? [{ id: 'move', label: 'Starting to move the folders', state: 'waiting' }] : []),
  ];
  // Formatting a disk takes longer than mounting; erasing is quick next to zpool create.
  const weight = (s) => (s.id.startsWith('disk:') ? (isMixed ? 3 : 1) : s.id === 'create' ? (isMixed ? 1 : 3) : 1);
  const total = steps.reduce((a, s) => a + weight(s), 0);
  const job = { name, kind: isMixed ? 'mixed' : 'zfs', steps, percent: 0, done: false, ok: null, error: null, result: null, started: new Date().toISOString() };
  creating = job;
  const step = (id, state) => {
    const s = steps.find((x) => x.id === id);
    if (!s) return;
    s.state = state;
    if (state === 'running') s.since = Date.now();
    const done = steps.reduce((a, x) => a + (x.state === 'done' ? weight(x) : x.state === 'running' ? weight(x) / 3 : 0), 0);
    job.percent = Math.min(99, Math.round((done / total) * 100));
  };
  createPool(body, { opts, step }).then((result) => { job.result = result; job.ok = true; job.percent = 100; })
    .catch((e) => {
      job.ok = false; job.error = e.message;
      const running = steps.find((x) => x.state === 'running'); if (running) running.state = 'failed';
    })
    .finally(() => { job.done = true; });
  return { started: true, name, progress: progress() };
}

/* ---- managing a pool: check (scrub), disconnect (export), delete (destroy), and importing one found on the disks */

function checkName(name) {
  if (!NAME.test(String(name || ''))) throw httpError('This pool doesn\'t exist (anymore).', 404);
  return String(name);
}
async function mountpointOf(name) {
  return (await run('zfs', ['get', '-H', '-o', 'value', 'mountpoint', name], { timeout: 8000 }).catch(() => '')).trim();
}
async function refuseWhileUsed(name, what) {
  const mp = await mountpointOf(name);
  const users = await require('./poolusers').poolUsers(mp);
  if (users.length) {
    const e = httpError(`${name} is still used by ${users.join(', ')}. Move or remove that first, then ${what} the pool.`, 409);
    e.data = { inUse: users, canForce: what === 'delete' }; // deleting may go on anyway, after a second question
    throw e;
  }
}

// Deleting anyway: the apps with a folder on the pool are stopped first (their mounts keep it busy), and afterwards the
// folders of Settings > Storage and the shared folders that were on it are let go (the files are gone with the pool).
async function appsOn(mp) {
  if (!mp || !mp.startsWith('/') || mp === '/') return [];
  const at = require('./poolusers').inside(mp);
  const list = await require('./docker').docker('GET', '/containers/json').catch(() => []);
  return (list || []).filter((c) => (c.Mounts || []).some((m) => m.Type === 'bind' && at(m.Source)))
    .map((c) => ({ id: c.Id, name: String((c.Names || [''])[0]).replace(/^\//, '') }));
}
async function letGo(mp) {
  const at = require('./poolusers').inside(mp);
  const paths = require('./paths'), shares = require('./shares');
  const gone = Object.fromEntries(Object.entries(paths.all()).filter(([, v]) => at(v)).map(([k]) => [k, null]));
  if (Object.keys(gone).length) { try { paths.save(gone); } catch { /* nothing stored */ } }
  for (const sh of shares.shareRecords().filter((x) => at(x.path))) await shares.deleteShare(sh.name).catch(() => {});
}

async function scrub(name, stop = false) {
  checkName(name);
  try { await run('zpool', ['scrub', ...(stop ? ['-s'] : []), name], { timeout: 30000 }); }
  catch (e) { throw httpError(stop ? 'No check is running on this pool.' : 'The check could not start: ' + e.message, 409); }
  return { name, scrub: stop ? 'stopped' : 'started' };
}

// Disconnect: the pool and its files stay on the disks; Import brings it back (also on another server).
async function exportPool(name) {
  checkName(name);
  await refuseWhileUsed(name, 'disconnect');
  try { await run('zpool', ['export', name], { timeout: 120000 }); }
  catch (e) { throw httpError('The pool could not be disconnected: ' + e.message, 409); }
  return { name, exported: true };
}

// Delete: everything on the pool is gone. confirm must be the pool's name. force: also while something uses it (the
// user saw what and chose to go on). Checked right away, then a job like creating (GET /api/pools/progress): stopping
// the apps on it (all at once: each may take up to 30 s), zpool destroy, letting go of folders and shared folders.
async function startDestroy(name, confirm, { force = false } = {}) {
  checkName(name);
  if (creating && !creating.done) throw httpError('Another pool is being created or deleted. Wait until it is ready.', 409);
  if (String(confirm || '') !== name) throw httpError('Type the pool name to confirm that everything on it may be erased.', 400);
  // A pool whose disks stopped answering is frozen (SUSPENDED, failmode=wait): zpool destroy waits for those disks
  // forever. That can't be undone while the server runs; after a restart ZFS doesn't load it anymore.
  const health = (await run('zpool', ['list', '-H', '-o', 'health', name], { timeout: 10000 }).catch((e) => (e.status === 504 ? 'SUSPENDED' : ''))).trim();
  if (health === 'SUSPENDED') throw httpError(`The disks of ${name} no longer respond, so ZFS has frozen the pool. It can't be deleted while the server runs. Restart the server: a pool without working disks is not loaded again, and you can delete it then if it still shows.`, 409);
  if (!force) await refuseWhileUsed(name, 'delete');
  const mp = await mountpointOf(name);
  const apps = force ? await appsOn(mp) : [];
  const steps = [
    ...apps.map((a) => ({ id: 'app:' + a.name, label: 'Stopping app {name}', name: a.name, state: 'waiting' })),
    { id: 'destroy', label: 'Deleting the pool', state: 'waiting' },
    ...(force ? [{ id: 'cleanup', label: 'Updating folders and shared folders', state: 'waiting' }] : []),
  ];
  const weight = (x) => (x.id === 'destroy' ? 4 : 1), total = steps.reduce((a, x) => a + weight(x), 0);
  const job = { name, kind: 'destroy', steps, percent: 0, done: false, ok: null, error: null, result: null, started: new Date().toISOString() };
  creating = job;
  const step = (id, state) => {
    const x = steps.find((y) => y.id === id); if (!x) return;
    x.state = state;
    if (state === 'running') x.since = Date.now();
    const done = steps.reduce((a, y) => a + (y.state === 'done' ? weight(y) : y.state === 'running' ? weight(y) / 3 : 0), 0);
    job.percent = Math.min(99, Math.round((done / total) * 100));
  };
  (async () => {
    const { docker } = require('./docker');
    await Promise.all(apps.map(async (a) => {
      step('app:' + a.name, 'running');
      await docker('POST', `/containers/${a.id}/stop?t=30`).catch(() => {});
      step('app:' + a.name, 'done');
    }));
    step('destroy', 'running');
    try { await run('zpool', ['destroy', ...(force ? ['-f'] : []), name], { timeout: 300000 }); }
    catch (e) {
      if (e.status === 504) throw httpError(`ZFS did not finish deleting ${name} within 5 minutes. A disk of the pool probably doesn't respond. Check the pool with zpool status ${name}; restarting the server usually frees it.`, 504);
      throw httpError('The pool could not be deleted: ' + e.message, 409);
    }
    step('destroy', 'done');
    if (force) { step('cleanup', 'running'); await letGo(mp); step('cleanup', 'done'); }
    return { name, destroyed: true };
  })().then((result) => { job.result = result; job.ok = true; job.percent = 100; })
    .catch((e) => { job.ok = false; job.error = e.message; const r = steps.find((x) => x.state === 'running'); if (r) r.state = 'failed'; })
    .finally(() => { job.done = true; });
  return { started: true, name, progress: progress() };
}

// Renaming a pool and its folder (lib/poolrename.js), as a job in the same slot as creating and deleting.
// confirm = the old name, typed by the user. Everything is checked first, so a refusal comes back right away.
async function startRename(name, body) {
  name = checkName(name);
  if (creating && !creating.done) throw httpError('Another pool is being created, deleted or renamed. Wait until it is ready.', 409);
  if (String((body && body.confirm) || '') !== name) throw httpError('Type the current name of the pool to confirm.', 400);
  const pr = require('./poolrename');
  const p = await pr.plan(name, body);
  const steps = pr.steps(p);
  const weight = (x) => (x.id === 'export' || x.id === 'import' ? 2 : 1), total = steps.reduce((a, x) => a + weight(x), 0);
  const job = { name: p.to, from: name, kind: 'rename', steps, percent: 0, done: false, ok: null, error: null, result: null, lines: [], started: new Date().toISOString() };
  creating = job;
  const step = (id, state) => {
    const x = steps.find((y) => y.id === id); if (!x) return;
    x.state = state;
    if (state === 'running') x.since = Date.now();
    const done = steps.reduce((a, y) => a + (y.state === 'done' ? weight(y) : y.state === 'running' ? weight(y) / 3 : 0), 0);
    job.percent = Math.min(99, Math.round((done / total) * 100));
  };
  const log = (line) => { console.log(`Rename ${name}: ${line}`); job.lines.push(line); if (job.lines.length > 100) job.lines.shift(); };
  pr.rename(p, step, log).then((result) => { job.result = result; job.ok = true; job.percent = 100; })
    .catch((e) => { job.ok = false; job.error = e.message; const r = steps.find((x) => x.state === 'running'); if (r) r.state = 'failed'; })
    .finally(() => { job.done = true; });
  return { started: true, name: p.to, progress: progress() };
}

// What renaming would stop, without doing anything: for the question before it starts.
async function renamePlan(name, to) {
  const p = await require('./poolrename').plan(checkName(name), { to });
  return { name: p.name, to: p.to, folder: p.folder, from: p.from, apps: p.projects.map((x) => x.project), stoppedApps: p.manual, vms: p.vms, samba: p.samba, kopia: p.kopia };
}

// `zpool import` without a name: the pools found on the disks that can be imported.
function parseImportable(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*(pool|id|state|status|action):\s*(.*)$/);
    if (!m) { if (cur && cur.key === 'status' && /^\s{8,}\S/.test(line)) cur.status += ' ' + line.trim(); continue; }
    if (m[1] === 'pool') { cur = { name: m[2].trim(), id: null, state: null, status: '', key: null }; out.push(cur); continue; }
    if (!cur) continue;
    cur.key = m[1];
    if (m[1] === 'id') cur.id = m[2].trim();
    if (m[1] === 'state') cur.state = m[2].trim();
    if (m[1] === 'status') cur.status = m[2].trim();
  }
  return out.map(({ key, ...p }) => p).filter((p) => p.name && /^\d+$/.test(p.id || ''));
}
async function importable() {
  // zpool import exits 1 when there is nothing to import.
  const text = await run('zpool', ['import', '-d', '/dev/disk/by-id'], { timeout: 60000, anyExit: true }).catch(() => '');
  return { pools: parseImportable(text) };
}
async function importPool(id) {
  if (!/^\d{1,20}$/.test(String(id || ''))) throw httpError('Choose a pool to import.', 400);
  const found = (await importable()).pools.find((p) => p.id === String(id));
  if (!found) throw httpError('This pool is no longer on the disks. Open the list again.', 404);
  const names = (await run('zpool', ['list', '-H', '-o', 'name'], { timeout: 8000 }).catch(() => '')).split('\n').map((x) => x.trim());
  if (names.includes(found.name)) throw httpError(`A pool named ${found.name} already exists.`, 409);
  try { await run('zpool', ['import', '-d', '/dev/disk/by-id', String(id)], { timeout: 180000 }); }
  catch (e) { throw httpError('The pool could not be imported: ' + e.message, 409); }
  const mp = await mountpointOf(found.name);
  return { name: found.name, uses: mp.startsWith('/') ? paths.adoptPool(mp) : [] };
}

module.exports = { startRename, renamePlan, poolOptions, prepareDisk, createPool, startCreate, progress, capacity, classifyDisks, buildCreate, byIdMap, LAYOUTS, scrub, exportPool, startDestroy, parseImportable, importable, importPool, holdersOf, releasePlan };

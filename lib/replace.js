'use strict';
/*
 * A failed disk: put a new one in its place and the pool rebuilds itself.
 * ZFS does not notice a new serial number on its own, so when exactly one data disk is gone
 * and exactly one free disk is large enough, MajaOS runs `zpool replace`.
 * A resilver that is already running is left alone. Several missing disks, or several free disks: wait,
 * and say so, because guessing would erase the wrong disk.
 * Only when Settings → Storage → *Rebuild automatically* is on (settings.autoRebuild, off by default). Off, the plan
 * shows as `ready` and the rebuild starts when the user clicks *Start rebuild* (startRebuild). The pools' autoreplace
 * property follows the same setting, so ZFS itself doesn't start a rebuild either.
 */
const { run, readText } = require('./system');
const path = require('node:path');
const bays = require('./bays');
const { parseZpoolStatus, parseScan, parseExpand, partToDisk, diskAlerts, smartCached } = require('./storage');
const { classifyDisks, byIdMap } = require('./zpool');
const { httpError } = require('./system');
const settings = require('./settings');

const autoRebuild = () => settings.getSettings().autoRebuild === true;

const GONE = new Set(['UNAVAIL', 'REMOVED', 'OFFLINE']);

function bayLabel(id) {
  const m = String(id).match(/^([ms]?)(\d+)$/);
  if (!m) return String(id);
  if (m[1] === 'm') return 'M.2 ' + m[2];
  if (m[1] === 's') return '2.5" ' + m[2];
  return m[2];
}

// The bay whose disk is no longer in the machine, when there is exactly one such bay: its id ("3", "m1").
function emptyBay(slots, presentKeys) {
  const stale = Object.entries(slots || {}).filter(([, v]) => v && v.key && !presentKeys.has(v.key));
  return stale.length === 1 ? stale[0][0] : null;
}

// status: parseZpoolStatus(). present: disk names lsblk still sees. available: free disks ({ name, size, byId }).
// sizes: { diskName: bytes } for disks that are still there. bays: getBays().
function planReplace({ status = [], present = [], available = [], sizes = {}, bays = {} } = {}) {
  const here = new Set(present);
  const slot = emptyBay(bays.slots, bays.presentKeys || new Set());
  const gone = (d) => GONE.has(d.state) || (d.state === 'FAULTED' && !here.has(d.disk));
  const poolsMissing = status.filter((p) => (p.devices || []).some((d) => d.role === 'data' && gone(d)));
  const replace = [], waiting = [], failing = [];
  for (const pool of status) {
    const scan = parseScan(pool.scan);
    if (scan.running && scan.kind === 'resilver') continue;
    const data = (pool.devices || []).filter((d) => d.role === 'data');
    const missing = data.filter(gone);
    const faulted = data.filter((d) => d.state === 'FAULTED' && here.has(d.disk));
    if (!missing.length) {
      faulted.forEach((d) => failing.push({ pool: pool.name, disk: d.disk || d.path }));
      continue;
    }
    const known = data.filter((d) => here.has(d.disk) && sizes[d.disk]).map((d) => sizes[d.disk]);
    const floor = known.length ? Math.min(...known) * 0.99 : 0;
    const fits = available.filter((d) => d.size >= floor);
    const item = { pool: pool.name, old: missing[0].path, disk: missing[0].disk || partToDisk(missing[0].path || ''), bay: slot ? bayLabel(slot) : null, slot };
    // One gap in the whole machine and one free disk: that is the disk that was just put in.
    if (missing.length === 1 && poolsMissing.length === 1 && fits.length === 1) replace.push({ ...item, neu: fits[0].byId || '/dev/' + fits[0].name, newName: fits[0].name, newDisk: fits[0] });
    else waiting.push(item);
  }
  return { replace, waiting, failing };
}

// auto: the rebuild starts by itself (`replacing`); otherwise it waits for the user (`ready`, with the new disk).
function repairView(status, plan, { auto = true } = {}) {
  const running = (status || []).map((p) => ({ name: p.name, devices: p.devices || [], scan: parseScan(p.scan) })).find((p) => p.scan.running && p.scan.kind === 'resilver');
  if (running) {
    // The disk that is being written: "(resilvering)" in zpool status. The bay is filled in by look().
    const neu = running.devices.find((d) => d.resilvering);
    return { state: 'rebuilding', pool: running.name, progress: running.scan.progress, left: running.scan.left, bay: null, disk: neu ? neu.disk || neu.path : null };
  }
  // A disk added to RAID-Z (lib/expand.js): ZFS spreads the data over it.
  const grow = (status || []).map((p) => ({ name: p.name, ex: parseExpand(p.expand) })).find((p) => p.ex && p.ex.running);
  if (grow) return { state: 'expanding', pool: grow.name, progress: grow.ex.progress, left: grow.ex.left, bay: null, disk: null };
  const go = plan.replace[0];
  if (go) return { state: auto ? 'replacing' : 'ready', pool: go.pool, bay: go.bay, disk: go.disk, newDisk: go.newName, progress: null };
  const wait = plan.waiting[0];
  if (wait) return { state: 'waiting', pool: wait.pool, bay: wait.bay, disk: wait.disk, progress: null, auto };
  const bad = plan.failing[0];
  if (bad) return { state: 'failing', pool: bad.pool, bay: null, disk: bad.disk, progress: null, auto };
  return null;
}

async function look() {
  const [status, lsblk] = await Promise.all([
    run('zpool', ['status', '-LP'], { timeout: 8000 }).then(parseZpoolStatus),
    run('lsblk', ['-J', '-b', '-o', 'NAME,TYPE,SIZE,ROTA,TRAN,MODEL,SERIAL,FSTYPE,MOUNTPOINTS'], { timeout: 8000 }).then(JSON.parse),
  ]);
  const poolDisks = new Map();
  status.forEach((p) => p.devices.forEach((d) => {
    if (d.state === 'ONLINE' || d.state === 'DEGRADED' || d.state === 'FAULTED') poolDisks.set(d.disk || partToDisk(d.path || ''), p.name);
  }));
  // Disks of pools with mixed disks are taken too (they replace their own disks, lib/mixed.js).
  for (const [dev, m] of require('./mixed').diskRoles()) poolDisks.set(dev, m.pool);
  const swaps = new Set(readText('/proc/swaps').split('\n').slice(1).map((l) => path.basename(l.split(/\s+/)[0] || '')).filter(Boolean));
  const disks = classifyDisks(lsblk, { poolDisks, swaps, byId: byIdMap() });
  const layout = bays.getBays();
  const presentKeys = new Set(disks.map((d) => (d.serial ? 's:' + String(d.serial).trim() : 'n:' + d.name)));
  const plan = planReplace({
    status, present: disks.map((d) => d.name), available: disks.filter((d) => d.available),
    sizes: Object.fromEntries(disks.map((d) => [d.name, d.size])), bays: { slots: layout.slots, presentKeys },
  });
  const zByName = new Map();
  status.forEach((p) => p.devices.forEach((d) => { if (d.disk) zByName.set(d.disk, { ...d, pool: p.name }); }));
  const inBay = new Set(Object.values(layout.slots || {}).map((v) => v && v.key).filter(Boolean));
  const rows = [];
  for (const d of disks) {
    const key = d.serial ? 's:' + String(d.serial).trim() : 'n:' + d.name;
    const z = zByName.get(d.name) || {};
    let health = { ok: null, sectors: null };
    if (z.pool || inBay.has(key)) health = await smartCached(d.name).catch(() => health);
    rows.push({
      name: d.name, serial: d.serial, model: d.model, pool: z.pool || null, state: z.state || null,
      errors: z.errors || 0, smartOk: health.ok, sectors: health.sectors,
    });
  }
  const repair = repairView(status, plan, { auto: autoRebuild() });
  if (repair && repair.state === 'rebuilding' && repair.disk && !repair.bay) {
    const d = disks.find((x) => x.name === repair.disk);
    const key = d ? (d.serial ? 's:' + String(d.serial).trim() : 'n:' + d.name) : null;
    const slot = key && Object.entries(layout.slots || {}).find(([, v]) => v && v.key === key);
    if (slot) repair.bay = bayLabel(slot[0]);
  }
  return { status, plan, repair, alerts: diskAlerts({ status, disks: rows, slots: layout.slots }) };
}

async function doReplace(job) {
  await run('zpool', ['replace', '-f', job.pool, job.old, job.neu], { timeout: 120000 });
  console.log('Replacing ' + job.disk + ' in ' + job.pool + ' with ' + job.neu);
  // The new disk takes the bay of the one it replaces in the drawing.
  if (job.slot) { try { bays.replaced(job.slot, job.newDisk); } catch (e) { console.log('Disk bays: ' + e.message); } }
}

// Which pools need their autoreplace property changed. `zpool get -H -o name,value autoreplace` gives one line per
// pool. Setting a property writes to the pool (also its history) every time, even when it doesn't change: done
// every 30 s that kept the disks busy (a tick every few seconds) and never let them sleep.
function autoreplaceFixes(text, names, auto) {
  const want = auto ? 'on' : 'off';
  const now = new Map(String(text || '').split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 2).map(([n, v]) => [n, v]));
  return names.filter((n) => now.has(n) && now.get(n) !== want);
}
async function syncAutoreplace(names, auto) {
  if (!names.length) return;
  const text = await run('zpool', ['get', '-H', '-o', 'name,value', 'autoreplace', ...names], { timeout: 8000 }).catch(() => null);
  if (text == null) return;
  for (const n of autoreplaceFixes(text, names, auto)) {
    await run('zpool', ['set', 'autoreplace=' + (auto ? 'on' : 'off'), n], { timeout: 8000 }).catch(() => {});
  }
}

let tried = '';
async function tick() {
  let found;
  try { found = await look(); } catch { return; }
  const auto = autoRebuild();
  await syncAutoreplace(found.status.map((p) => p.name), auto);
  const job = found.plan.replace[0];
  if (!job || !auto) { tried = ''; return; }
  const key = job.pool + '\0' + job.old + '\0' + job.neu;
  if (key === tried) return;
  tried = key;
  try { await doReplace(job); } catch (e) { console.log('Replacing the disk in ' + job.pool + ' failed: ' + e.message); }
}

// *Start rebuild*: the user agrees to put the new disk in place of the missing one (its contents are erased).
async function startRebuild(pool) {
  const found = await look();
  const job = found.plan.replace.find((j) => j.pool === String(pool || ''));
  if (!job) throw httpError('There is no new disk to rebuild this pool with.', 409);
  try { await doReplace(job); }
  catch (e) { throw httpError('The rebuild could not start: ' + e.message, 500); }
  return { started: true, pool: job.pool, disk: job.newName };
}

function startSchedule() { setInterval(() => tick().catch(() => {}), 30000); }

module.exports = { autoreplaceFixes, planReplace, repairView, bayLabel, look, tick, startRebuild, startSchedule };

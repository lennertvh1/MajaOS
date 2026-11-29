'use strict';
/* Spinning down hard disks that aren't used (Settings → Storage → Disk sleep).
 *
 * Every minute MajaOS reads /proc/diskstats. A hard disk whose read and write counters didn't change for its time
 * gets `hdparm -y` (standby now); the next read or write spins it up again by itself. Commands that only ask the disk
 * something (hdparm -C, smartctl, drivetemp) go to the disk as passthrough requests, which the kernel doesn't count in
 * diskstats, so they never keep a disk awake here. The disk's own timer (hdparm -S) isn't used: many disks ignore it or
 * understand it differently, and it is lost at every power cycle.
 *
 * Settings in DATA_DIR/spindown.json: {minutes: default for every hard disk (0 = never), pools: {"<pool>": minutes},
 * disks: {"<key>": minutes}}, key = s:<serial> or n:<name>, like the drive bays, so it stays right when sda and sdb swap.
 * A disk's own time wins, then its pool's, then the default. The disks of a ZFS pool sleep together: ZFS spreads every
 * read and write over all of them, so one asleep and the others awake would only spin up again at the next read. The
 * disks of a pool with mixed disks sleep one by one (a file is on one disk only). */
const fs = require('node:fs');
const path = require('node:path');
const { run, httpError } = require('./system');
const bays = require('./bays');

const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const FILE = path.join(DATA_DIR, 'spindown.json');
const STATS = process.env.DISKSTATS || '/proc/diskstats';
const CHOICES = [0, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360];
const keyOf = (d) => (d.serial ? 's:' + String(d.serial).trim() : 'n:' + d.name);

function read() {
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return { minutes: Number(j.minutes) || 0, pools: obj(j.pools), disks: obj(j.disks) }; }
  catch { return { minutes: 0, pools: {}, disks: {} }; }
}
function write(cfg) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(cfg, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
}

// /proc/diskstats → {name: reads + writes completed} (fields 4 and 8; discards and flushes don't spin a disk up).
function parseDiskstats(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 8) continue;
    out[f[2]] = Number(f[3]) + Number(f[7]);
  }
  return out;
}
// hdparm -C: "drive state is:  standby" / "active/idle" / "unknown".
function parsePowerMode(text) {
  const m = String(text || '').match(/drive state is:\s*(\S+)/);
  if (!m) return 'unknown';
  return /standby|sleeping/.test(m[1]) ? 'standby' : /active|idle/.test(m[1]) ? 'active' : 'unknown';
}
// The time for one disk: its own setting, else its pool's, else the default.
function minutesFor(cfg, key, pool = null) {
  const own = cfg.disks[key];
  if (own != null) return Number(own) || 0;
  const p = pool && cfg.pools ? cfg.pools[pool] : null;
  return p != null ? Number(p) || 0 : cfg.minutes;
}

/* ---- the watch (in memory: per disk name) */
const seen = new Map(); // name → {count, since (last I/O), asleep (we sent it to standby and no I/O since), error}
let disks = [];          // the hard disks from the last lsblk
let available = null;    // hdparm installed

// Which pool each disk is in: {sda: {pool, kind: zfs|mixed}}. zpool status reads from memory, it doesn't wake disks.
async function poolMap() {
  const out = new Map();
  const st = await run('zpool', ['status', '-LP'], { timeout: 10000 }).then((x) => require('./storage').parseZpoolStatus(x), () => []);
  for (const p of st) for (const d of p.devices) if (d.disk && d.role === 'data') out.set(d.disk, { pool: p.name, kind: 'zfs' });
  try { for (const [name, r] of require('./mixed').diskRoles()) out.set(name, { pool: r.pool, kind: 'mixed' }); } catch { /* no mixed pools */ }
  return out;
}
async function listHdds() {
  const [raw, pools] = await Promise.all([
    run('lsblk', ['-J', '-b', '-d', '-o', 'NAME,SIZE,ROTA,TRAN,MODEL,SERIAL,TYPE'], { timeout: 10000 }).then((j) => require('./storage').parseLsblk(j), () => []),
    poolMap(),
  ]);
  return raw.map(bays.withSerial).filter((d) => d.rotational && /^sd[a-z]+$/.test(d.name))
    .map((d) => { const p = pools.get(d.name); return { ...d, pool: p ? p.pool : null, together: !!(p && p.kind === 'zfs') }; });
}

// One look: what was used since the last time. Returns the disks that should go to sleep now.
function observe(counts, list, cfg, now = Date.now()) {
  const due = [];
  for (const d of list) {
    const c = counts[d.name];
    if (c == null) continue;
    const s = seen.get(d.name);
    if (!s || s.key !== keyOf(d)) { seen.set(d.name, { key: keyOf(d), count: c, since: now, asleep: false, error: null }); continue; }
    if (c !== s.count) { s.count = c; s.since = now; s.asleep = false; }
    const min = minutesFor(cfg, keyOf(d), d.pool);
    if (min > 0 && !s.asleep && now - s.since >= min * 60000) due.push(d);
  }
  for (const name of [...seen.keys()]) if (!list.some((d) => d.name === name)) seen.delete(name);
  // A ZFS pool: only when every hard disk in it is due or asleep already, then all of them at once.
  const ready = (pool) => list.filter((d) => d.together && d.pool === pool && counts[d.name] != null)
    .every((d) => due.includes(d) || (seen.get(d.name) || {}).asleep);
  return due.filter((d) => !d.together || ready(d.pool));
}

async function tick() {
  const cfg = read();
  disks = await listHdds();
  let counts;
  try { counts = parseDiskstats(fs.readFileSync(STATS, 'utf8')); } catch { return; }
  const due = observe(counts, disks, cfg);
  for (const d of due) {
    const s = seen.get(d.name);
    try {
      await run('hdparm', ['-y', '/dev/' + d.name], { timeout: 30000 });
      s.asleep = true; s.at = Date.now(); s.error = null; available = true;
      console.log(`Disk ${d.name} (${d.model || d.serial || '?'}${d.pool ? ', pool ' + d.pool : ''}) went to sleep after ${minutesFor(cfg, keyOf(d), d.pool)} minutes without use.`);
    } catch (e) {
      if (/not installed/.test(e.message)) available = false;
      s.error = e.message; s.since = Date.now(); // try again after another full period, not every minute
    }
  }
}

// Is this disk asleep because of us (and not used since)? The fan control then doesn't read its temperature.
function asleep(name) { const s = seen.get(name); return !!(s && s.asleep); }

function start() {
  tick().catch(() => {});
  setInterval(() => tick().catch(() => {}), 60000).unref();
}

// virsh domblklist --details: "Type Device Target Source" → the source files and devices of the disks.
function parseDomblklist(text) {
  return String(text || '').split('\n').map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 4 && c[1] === 'disk' && c[3].startsWith('/')).map((c) => c.slice(3).join(' '));
}
// What keeps a pool awake: running apps with a folder on it and running VMs with a disk on it (plain names).
async function awakeBy(mountpoints) {
  const at = (p) => Object.entries(mountpoints).filter(([n, mp]) => String(p).startsWith('/dev/zvol/' + n + '/')
    || (mp && mp !== '/' && (p === mp || String(p).startsWith(mp.replace(/\/$/, '') + '/')))).map(([n]) => n);
  const out = {};
  const add = (pool, what) => { (out[pool] = out[pool] || []).includes(what) || out[pool].push(what); };
  const list = await require('./docker').docker('GET', '/containers/json').catch(() => []);
  for (const c of list || []) {
    const name = String((c.Names || [''])[0]).replace(/^\//, '');
    for (const m of c.Mounts || []) if (m.Type === 'bind') for (const pool of at(m.Source)) add(pool, 'app ' + name);
  }
  const virsh = (a) => run('virsh', ['-c', 'qemu:///system', ...a], { timeout: 8000 });
  const vms = (await virsh(['list', '--name']).catch(() => '')).split('\n').map((x) => x.trim()).filter(Boolean);
  for (const vm of vms) {
    const files = parseDomblklist(await virsh(['domblklist', '--details', vm]).catch(() => ''));
    for (const f of files) for (const pool of at(f)) add(pool, 'VM ' + vm);
  }
  return out;
}
async function poolMountpoints() {
  const out = {};
  const text = await run('zfs', ['list', '-H', '-d', '0', '-o', 'name,mountpoint'], { timeout: 8000 }).catch(() => '');
  for (const l of text.split('\n')) { const [n, mp] = l.split('\t'); if (n && mp && mp.startsWith('/')) out[n] = mp; }
  try { for (const p of require('./mixed').list()) out[p.name] = p.mountpoint; } catch { /* no mixed pools */ }
  return out;
}

async function status() {
  const cfg = read();
  if (!disks.length) disks = await listHdds();
  if (available == null) available = await run('hdparm', ['-V'], { timeout: 5000 }).then(() => true, () => false);
  const now = Date.now();
  const list = await Promise.all(disks.map(async (d) => {
    const s = seen.get(d.name);
    // hdparm -C asks the disk its power mode without waking it.
    const state = available ? await run('hdparm', ['-C', '/dev/' + d.name], { timeout: 8000 }).then(parsePowerMode, () => 'unknown') : 'unknown';
    return { key: keyOf(d), name: d.name, model: d.model, serial: d.serial, size: d.size, transport: d.transport, pool: d.pool,
      minutes: cfg.disks[keyOf(d)] == null ? null : Number(cfg.disks[keyOf(d)]) || 0, effective: minutesFor(cfg, keyOf(d), d.pool),
      state, idle: s ? Math.round((now - s.since) / 1000) : null, sleptAt: s && s.asleep ? s.at || null : null, error: s ? s.error : null };
  }));
  // The pools with hard disks: their own time and what keeps them awake.
  const names = [...new Set(disks.filter((d) => d.pool).map((d) => d.pool))];
  const awake = names.length ? await awakeBy(Object.fromEntries(Object.entries(await poolMountpoints()).filter(([n]) => names.includes(n)))) : {};
  const pools = names.map((name) => {
    const own = cfg.pools[name];
    const ds = disks.filter((d) => d.pool === name);
    return { name, kind: ds.some((d) => d.together) ? 'zfs' : 'mixed', together: ds.some((d) => d.together), minutes: own == null ? null : Number(own) || 0,
      effective: own == null ? cfg.minutes : Number(own) || 0, disks: ds.map((d) => d.name), awake: awake[name] || [] };
  });
  return { available, minutes: cfg.minutes, choices: CHOICES, pools, disks: list };
}

async function save(body) {
  const cfg = read();
  const ok = (v) => CHOICES.includes(Number(v));
  if (body.minutes != null) {
    if (!ok(body.minutes)) throw httpError('Choose one of the times in the list.', 400);
    cfg.minutes = Number(body.minutes);
  }
  if (body.pools && typeof body.pools === 'object') {
    for (const [name, v] of Object.entries(body.pools)) {
      if (!/^[A-Za-z0-9][\w.:-]{0,63}$/.test(name)) throw httpError('Unknown pool.', 400);
      if (v == null || v === '') delete cfg.pools[name];
      else if (ok(v)) cfg.pools[name] = Number(v);
      else throw httpError('Choose one of the times in the list.', 400);
    }
  }
  if (body.disks && typeof body.disks === 'object') {
    for (const [key, v] of Object.entries(body.disks)) {
      if (!/^[sn]:[^\s/]{1,80}$/.test(key)) throw httpError('Unknown disk.', 400);
      if (v == null || v === '') delete cfg.disks[key];
      else if (ok(v)) cfg.disks[key] = Number(v);
      else throw httpError('Choose one of the times in the list.', 400);
    }
  }
  write(cfg);
  return status();
}

// Spin one disk down right now (the button in the list).
async function sleepNow(name) {
  if (!disks.length) disks = await listHdds();
  const d = disks.find((x) => x.name === name);
  if (!d) throw httpError('This disk is not a hard disk MajaOS knows.', 404);
  await run('hdparm', ['-y', '/dev/' + d.name], { timeout: 30000 });
  const s = seen.get(d.name);
  if (s) { s.asleep = true; s.at = Date.now(); s.error = null; }
  return { name: d.name, state: 'standby' };
}

// Spin every hard disk of a pool down right now.
async function sleepPool(name) {
  disks = await listHdds();
  const list = disks.filter((d) => d.pool === name);
  if (!list.length) throw httpError('This pool has no hard disks.', 404);
  for (const d of list) {
    await run('hdparm', ['-y', '/dev/' + d.name], { timeout: 30000 });
    const s = seen.get(d.name);
    if (s) { s.asleep = true; s.at = Date.now(); s.error = null; }
  }
  return { name, disks: list.map((d) => d.name) };
}

module.exports = { start, tick, status, save, sleepNow, sleepPool, asleep, observe, parseDiskstats, parsePowerMode, parseDomblklist, minutesFor, CHOICES, _seen: seen };

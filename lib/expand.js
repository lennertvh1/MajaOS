'use strict';
/*
 * Making a ZFS pool bigger with free disks (Storage → a pool → *Add disks*, or *Add to a pool…* on a free disk).
 * Nothing happens by itself: the user picks the disks and confirms with the pool's name, because the disks are erased.
 *
 * What fits depends on how the pool is built (`modes`):
 *  - stripe   (only single disks):  `zpool add` — more space, still no protection.
 *  - mirrors  (mirror groups):      `zpool add <pool> mirror a b …` — a new pair, more space, same protection.
 *  - copy     (one mirror group):   `zpool attach` to that mirror — one more copy, no more space.
 *  - raidz    (one RAID-Z group):   `zpool attach <pool> raidzN-0 disk` — RAID-Z expansion (OpenZFS 2.3+), one disk
 *                                   at a time; ZFS spreads the data in the background.
 * Refused while ZFS is rebuilding or expanding the pool.
 */
const { run, httpError } = require('./system');
const { parseZpoolStatus, parseScan, parseExpand, partToDisk } = require('./storage');

const MODES = {
  stripe: { min: 1, even: false, max: 12, space: true },
  mirrors: { min: 2, even: true, max: 12, space: true },
  copy: { min: 1, even: false, max: 1, space: false },
  raidz: { min: 1, even: false, max: 1, space: true },
};

// The groups of a pool's data disks: [{ id ('mirror-0', or null for a single disk), kind ('mirror', 'raidz1', null), disks }].
function groupsOf(pool) {
  const out = [];
  for (const d of (pool.devices || []).filter((x) => x.role === 'data')) {
    const id = d.vdevId || null;
    const g = id && out.find((x) => x.id === id);
    if (g) g.disks.push(d);
    else out.push({ id, kind: d.vdev || null, disks: [d] });
  }
  return out;
}

// The ways this pool can grow. pool: one entry of parseZpoolStatus(). raidzExpansion: the pool has that feature.
function modesFor(pool, { raidzExpansion = true } = {}) {
  const groups = groupsOf(pool);
  if (!groups.length) return [];
  if (groups.every((g) => !g.id)) return ['stripe'];
  if (groups.every((g) => g.kind === 'mirror')) return groups.length === 1 ? ['mirrors', 'copy'] : ['mirrors'];
  if (groups.length === 1 && /^raidz\d$/.test(groups[0].kind) && raidzExpansion) return ['raidz'];
  return [];
}

// Why the pool can't grow right now (null: it can).
function busyReason(pool) {
  const scan = parseScan(pool.scan);
  if (scan.running && scan.kind === 'resilver') return 'ZFS is rebuilding this pool. Add disks when it is done.';
  const ex = parseExpand(pool.expand);
  if (ex && ex.running) return 'ZFS is still spreading the data over the disk you added. Add the next disk when it is done.';
  if ((pool.devices || []).some((d) => d.role === 'data' && d.state && d.state !== 'ONLINE')) return 'A disk of this pool is missing or not healthy. Replace it first.';
  return null;
}

// Check a choice and build the zpool arguments. disks: classifyDisks() (name, size, available, reason, byId).
function planExpand(pool, body, { disks = [], raidzExpansion = true } = {}) {
  const mode = String(body.mode || '');
  const modes = modesFor(pool, { raidzExpansion });
  if (!modes.includes(mode)) throw httpError('This pool cannot grow that way. Choose one of the options shown.', 400);
  const busy = busyReason(pool);
  if (busy) throw httpError(busy, 409);
  const names = [...new Set((Array.isArray(body.disks) ? body.disks : []).map(String))];
  const chosen = names.map((n) => {
    const d = disks.find((x) => x.name === n);
    if (!d) throw httpError(`The disk ${n} no longer exists. Open the window again.`, 400);
    if (!d.available) throw httpError(`You cannot use ${n}: ${d.reason}.`, 409);
    return d;
  });
  const M = MODES[mode];
  if (chosen.length < M.min) throw httpError(M.min === 1 ? 'Choose a disk to add.' : `Choose at least ${M.min} disks.`, 400);
  if (chosen.length > M.max) throw httpError(M.max === 1 ? 'Add one disk at a time this way.' : `Choose at most ${M.max} disks.`, 400);
  if (M.even && chosen.length % 2) throw httpError('Mirror pairs need an even number of disks.', 400);
  if (String(body.confirm || '') !== pool.name) throw httpError('Type the pool name to confirm that the disks may be erased.', 400);
  const groups = groupsOf(pool);
  const sizeOf = (d) => (disks.find((x) => x.name === (d.disk || partToDisk(d.path || ''))) || {}).size || 0;
  const dev = (d) => d.byId || '/dev/' + d.name;
  if (mode === 'copy' || mode === 'raidz') {
    const g = groups[0];
    const smallest = Math.min(...g.disks.map(sizeOf).filter(Boolean));
    if (Number.isFinite(smallest) && chosen[0].size < smallest * 0.99) throw httpError(`The disk ${chosen[0].name} is smaller than the disks in the pool. Choose one of at least the same size.`, 400);
    // attach to a mirror names one of its disks; RAID-Z expansion names the group itself.
    return { mode, args: ['attach', '-f', pool.name, mode === 'copy' ? g.disks[0].path : g.id, dev(chosen[0])], disks: chosen };
  }
  if (mode === 'mirrors') {
    const sorted = [...chosen].sort((a, b) => b.size - a.size).map(dev);
    return { mode, args: ['add', '-f', pool.name, ...sorted.flatMap((d, i) => (i % 2 ? [] : ['mirror', d, sorted[i + 1]]))], disks: chosen };
  }
  return { mode, args: ['add', '-f', pool.name, ...chosen.map(dev)], disks: chosen };
}

async function readPool(name) {
  const status = await run('zpool', ['status', '-LP', name], { timeout: 8000 }).then(parseZpoolStatus);
  const pool = status.find((p) => p.name === name);
  if (!pool) throw httpError(`There is no ZFS pool named ${name}.`, 404);
  return pool;
}
async function hasRaidzExpansion(name) {
  const v = await run('zpool', ['get', '-H', '-o', 'value', 'feature@raidz_expansion', name], { timeout: 8000 }).catch(() => '');
  return /^(enabled|active)$/.test(String(v).trim());
}

// What the window shows: the ways to grow, the free disks, and why it can't right now.
async function expandOptions(name) {
  const zpool = require('./zpool');
  const [pool, opts] = await Promise.all([readPool(name), zpool.poolOptions()]);
  const groups = groupsOf(pool);
  const raidzExpansion = groups.some((g) => /^raidz/.test(g.kind || '')) ? await hasRaidzExpansion(name) : true;
  const members = groups.flatMap((g) => g.disks.map((d) => d.disk || partToDisk(d.path || '')));
  const memberSizes = opts.disks.filter((d) => members.includes(d.name)).map((d) => d.size);
  const reason = busyReason(pool);
  return {
    name, modes: modesFor(pool, { raidzExpansion }), groups: groups.map((g) => ({ id: g.id, kind: g.kind, disks: g.disks.length })),
    smallest: memberSizes.length ? Math.min(...memberSizes) : null, memberSizes,
    busy: reason, raidzUnsupported: groups.length === 1 && /^raidz/.test(groups[0].kind || '') && !raidzExpansion,
    expand: parseExpand(pool.expand),
    disks: opts.disks.filter((d) => d.available).map((d) => ({ name: d.name, size: d.size, model: d.model, serial: d.serial, rotational: d.rotational, transport: d.transport, warn: d.warn || null })),
  };
}

let running = false;
async function expandPool(name, body) {
  if (running) throw httpError('Another disk is being added. Wait a moment.', 409);
  running = true;
  try {
    const zpool = require('./zpool');
    const pool = await readPool(name);
    const opts = await zpool.poolOptions();
    const plan = planExpand(pool, body, { disks: opts.disks, raidzExpansion: await hasRaidzExpansion(name) });
    for (const d of plan.disks) await zpool.prepareDisk(d.name);
    await run('udevadm', ['settle', '--timeout=15'], { timeout: 20000 }).catch(() => {});
    try { await run('zpool', plan.args, { timeout: 180000 }); }
    catch (e) { throw httpError('Adding the disks failed: ' + e.message, e.status || 502); }
    console.log(`Pool ${name}: ${plan.mode} with ${plan.disks.map((d) => d.name).join(', ')}`);
    return { name, mode: plan.mode, disks: plan.disks.map((d) => d.name) };
  } finally { running = false; }
}

module.exports = { MODES, groupsOf, modesFor, busyReason, planExpand, parseExpand, expandOptions, expandPool };

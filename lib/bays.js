'use strict';
/*
 * Disk bays: which disk sits in which bay of the case. Linux can't know that, so the user drags them in place.
 * We recognise a disk by its serial number (sda/sdb can swap after a reboot).
 * DATA_DIR/bays.json: { count, columns, orient: vertical|horizontal (how the drawers sit), model (a case from the list in app.js, or ''),
 *   groups (optional: [{count, columns, orient, label}], blocks of bays of a case, adding up to count), groupsDir (row: groups
 *   next to each other, column: under each other), m2, ssd, slots: { "<bay>", "m<slot>" or "s<slot>": { key, label } }, known: [keys] }
 * (m2 = number of M.2 slots for NVMe, ssd = number of 2.5" slots for SATA SSDs; known = disks MajaOS has seen, so a
 * disk the user took out of a bay is never put back)
 * ports: { "<bay>": "<port>" } = the connection behind each bay (/dev/disk/by-path, e.g. pci-0000:02:00.1-ata-3). A
 * backplane bay always hangs on the same port, so once MajaOS has seen a disk in a bay it knows that bay's port, and a
 * disk that shows up on that port later (moved to another bay, or a new one in place of a pulled one) is drawn there.
 */
const fs = require('node:fs');
const path = require('node:path');
const { httpError } = require('./system');

const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const FILE = path.join(DATA_DIR, 'bays.json');
const DEFAULTS = { count: 0, columns: 12, orient: 'vertical', model: '', m2: 0, ssd: 0, slots: {} }; // by default all bays on one row (up to 12)

// Fixed key of a disk: the serial number, otherwise (e.g. in a VM) the name.
const diskKey = (d) => (d.serial ? 's:' + String(d.serial).trim() : 'n:' + d.name);

// lsblk takes the serial number from udev, which has none for a moment while it handles a disk again (zpool create
// partitions it): the disk would look like another one, and its bay empty. The kernel's own copy doesn't go away:
// NVMe and virtio in a file, SATA/SCSI in VPD page 0x80 (4 header bytes, byte 3 = the length).
const SYS_BLOCK = process.env.SYS_BLOCK_DIR || '/sys/block';
function sysSerial(name) {
  if (!/^[a-z][a-z0-9]{0,31}$/.test(String(name || ''))) return null;
  const dir = path.join(SYS_BLOCK, name);
  for (const f of [path.join(dir, 'device', 'serial'), path.join(dir, 'serial')]) {
    try { const s = fs.readFileSync(f, 'utf8').trim(); if (s) return s; } catch { /* not this kind */ }
  }
  try {
    const b = fs.readFileSync(path.join(dir, 'device', 'vpd_pg80'));
    const s = b.length > 4 ? b.subarray(4, 4 + b[3]).toString('latin1').replace(/\0/g, '').trim() : '';
    if (s) return s;
  } catch { /* no VPD page */ }
  return null;
}
// Fills in a missing serial number (objects with name and serial, as lsblk gives them).
function withSerial(d) {
  if (!d || d.serial) return d;
  const s = sysSerial(d.name);
  return s ? { ...d, serial: s } : d;
}

// The port behind each disk: /dev/disk/by-path names a disk by the controller and port it hangs on (the shortest name
// per disk, so "…-ata-3" and not "…-ata-3.0"; no partitions, no USB).
const BY_PATH = process.env.BY_PATH_DIR || '/dev/disk/by-path';
function diskPorts() {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(BY_PATH); } catch { return out; }
  for (const n of names) {
    if (/-part\d+$/.test(n) || /usb/.test(n)) continue;
    let target; try { target = path.basename(fs.readlinkSync(path.join(BY_PATH, n))); } catch { continue; }
    if (!out[target] || n.length < out[target].length) out[target] = n;
  }
  return out;
}
const PORT = /^[A-Za-z0-9_.:-]{1,120}$/;

function getBays() {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return { ...DEFAULTS, slots: {} }; }
}

function validateBays(body) {
  const count = Number(body.count), columns = Number(body.columns);
  if (!Number.isInteger(count) || count < 0 || count > 60) throw httpError('Choose between 0 and 60 bays.', 400);
  if (!Number.isInteger(columns) || columns < 1 || columns > 12) throw httpError('Choose between 1 and 12 columns.', 400);
  const m2 = body.m2 == null ? 0 : Number(body.m2);
  if (!Number.isInteger(m2) || m2 < 0 || m2 > 8) throw httpError('Choose between 0 and 8 M.2 slots.', 400);
  const ssd = body.ssd == null ? 0 : Number(body.ssd);
  if (!Number.isInteger(ssd) || ssd < 0 || ssd > 16) throw httpError('Choose between 0 and 16 2.5" slots.', 400);
  const max = { '': count, m: m2, s: ssd }, what = { '': 'bay', m: 'M.2 slot', s: '2.5" slot' };
  const slots = {}, seen = new Set();
  for (const [id, v] of Object.entries(body.slots || {})) {
    const m = String(id).match(/^([ms]?)(\d+)$/);
    const n = m ? Number(m[2]) : 0;
    if (!m || n < 1 || n > max[m[1]]) continue; // bays or slots that are gone (fewer chosen) are dropped
    const key = String((v && v.key) || '');
    if (!/^[sn]:\S[^\n]{0,199}$/.test(key)) throw httpError(`Unknown disk in ${what[m[1]]} ${n}.`, 400);
    if (seen.has(key)) throw httpError('A disk can only be in one bay.', 400);
    seen.add(key);
    slots[m[1] + n] = { key, label: String((v && v.label) || '').slice(0, 200) };
  }
  // Upright drawers side by side (Jonsbo N1), or lying ones stacked (Silverstone DS380).
  const orient = body.orient === 'horizontal' ? 'horizontal' : 'vertical';
  const model = /^[a-z0-9-]{0,40}$/.test(String(body.model || '')) ? String(body.model || '') : '';
  // A case with more than one block of bays (Jonsbo N5: 8 upright on top, 4 lying in a cage below): each group has its
  // own count, columns and drawers; the bay numbers run on. Groups that don't add up to count are dropped.
  let groups = null;
  if (Array.isArray(body.groups) && body.groups.length && body.groups.length <= 8) {
    groups = body.groups.map((g) => ({
      count: Number(g && g.count), columns: Number(g && g.columns), orient: g && g.orient === 'horizontal' ? 'horizontal' : 'vertical',
      label: String((g && g.label) || '').replace(/[<>]/g, '').slice(0, 40),
    }));
    if (groups.some((g) => !Number.isInteger(g.count) || g.count < 1 || g.count > 60 || !Number.isInteger(g.columns) || g.columns < 1 || g.columns > 12)
      || groups.reduce((n, g) => n + g.count, 0) !== count) groups = null;
  }
  // Own bay numbers per group (start), when the drawing order isn't the numbering: the N5's cage sits on the left but
  // its bays are 9–12, after the 8 of the main backplane. Kept only when together they number 1…count exactly once.
  if (groups && body.groups.every((g) => g && g.start != null)) {
    const starts = body.groups.map((g) => Number(g.start));
    const nums = groups.flatMap((g, i) => Array.from({ length: g.count }, (_, k) => starts[i] + k)).sort((a, b) => a - b);
    if (starts.every(Number.isInteger) && nums.every((n, i) => n === i + 1)) groups.forEach((g, i) => { g.start = starts[i]; });
  }
  // The groups next to each other (row: the N5's upright bays and its lying cage) or under each other (column).
  const groupsDir = groups && body.groupsDir === 'row' ? 'row' : 'column';
  const ports = {};
  for (const [id, port] of Object.entries(body.ports || {})) {
    const m = String(id).match(/^([ms]?)(\d+)$/);
    if (m && Number(m[2]) >= 1 && Number(m[2]) <= max[m[1]] && PORT.test(String(port))) ports[m[1] + Number(m[2])] = String(port);
  }
  return { count, columns, orient, model, ...(groups ? { groups, groupsDir } : {}), m2, ssd, slots, ...(Object.keys(ports).length ? { ports } : {}) };
}

const diskLabel = (d) => [d.model || d.name, d.serial].filter(Boolean).join(' · ');
const slotIds = (cfg) => [
  ...Array.from({ length: cfg.count || 0 }, (_, i) => String(i + 1)),
  ...Array.from({ length: cfg.m2 || 0 }, (_, i) => 'm' + (i + 1)),
  ...Array.from({ length: cfg.ssd || 0 }, (_, i) => 's' + (i + 1)),
];
// Where a disk fits: NVMe in an M.2 slot, a SATA SSD in a 2.5" slot or else a bay, a hard disk in a bay.
const kindsOf = (d) => (d.transport === 'nvme' ? ['m'] : d.rotational ? [''] : ['s', '']);
const kindOf = (id) => String(id).match(/^([ms]?)/)[1];
const KNOWN_MAX = 500;

// New disks in the drawing. A disk that takes the place of one that is gone (exactly one such bay and one new disk
// that fits there) gets its bay; other new disks the first free bay of their kind. Disks seen before stay where the
// user left them. The first time (no "known" yet) only remembers what is there.
// With ports (cfg.ports, learned below) a disk follows its port first: on a port that belongs to another bay it is drawn
// in that bay, also when it is new; a disk that is gone from that bay is forgotten there, and a disk that was there
// and is still in the server takes the place the moved disk left (they were swapped).
// disks: { name, serial, model, rotational, transport, port } as lsblk gives them (port from diskPorts()).
function placeNew(cfg, disks) {
  const list = (disks || []).filter((d) => d && d.name && d.transport !== 'usb');
  const present = new Set(list.map(diskKey));
  const slots = { ...(cfg.slots || {}) };
  const ports = { ...(cfg.ports || {}) };
  const knownBefore = Array.isArray(cfg.known) ? cfg.known : null;
  const known = [...new Set([...(knownBefore || []), ...present])].slice(-KNOWN_MAX);
  const placed = [], moved = [];
  const ids = slotIds(cfg);
  const bayOf = (key) => Object.keys(slots).find((b) => slots[b] && slots[b].key === key);
  if (knownBefore) {
    // 1. Follow the ports.
    const bayByPort = Object.fromEntries(Object.entries(ports).filter(([id]) => ids.includes(id)).map(([id, port]) => [port, id]));
    for (const d of list) {
      const key = diskKey(d), target = d.port && bayByPort[d.port], from = bayOf(key);
      if (!target || target === from || !kindsOf(d).includes(kindOf(target))) continue;
      const occupant = slots[target];
      if (from) delete slots[from];
      if (occupant && present.has(occupant.key) && occupant.key !== key) {
        // The disk that was drawn there is still in the server: it is in the place this one came from, unless its own
        // port says otherwise (handled in its own turn), else in the first free bay of its kind.
        const x = list.find((y) => diskKey(y) === occupant.key);
        const back = from && kindsOf(x).includes(kindOf(from)) && !slots[from] ? from : kindsOf(x).map((k) => ids.find((id) => kindOf(id) === k && !slots[id] && id !== target)).find(Boolean);
        if (back) slots[back] = occupant;
      }
      slots[target] = { key, label: diskLabel(d) };
      (from ? moved : placed).push({ name: d.name, bay: target, ...(from ? { from } : {}) });
    }
    // 2. New disks without a known port: as before.
    const inBay = new Set(Object.values(slots).map((v) => v && v.key));
    const fresh = list.filter((d) => !inBay.has(diskKey(d)) && !knownBefore.includes(diskKey(d)));
    for (const d of fresh) {
      const kinds = kindsOf(d);
      const fits = (id) => kinds.includes(kindOf(id));
      const stale = ids.filter((id) => fits(id) && slots[id] && !present.has(slots[id].key));
      const rivals = fresh.filter((x) => kindsOf(x).some((k) => stale.some((id) => kindOf(id) === k)));
      let id = stale.length === 1 && rivals.length === 1 ? stale[0] : null;
      if (!id) id = kinds.map((k) => ids.find((x) => kindOf(x) === k && !slots[x])).find(Boolean) || null;
      if (!id) continue;
      slots[id] = { key: diskKey(d), label: diskLabel(d) };
      placed.push({ name: d.name, bay: id });
    }
  }
  // 3. Learn: the port of every disk that is drawn in a bay now belongs to that bay (and to no other).
  for (const d of list) {
    const id = bayOf(diskKey(d));
    if (!id || !d.port || !PORT.test(d.port) || ports[id] === d.port) continue;
    for (const [b, p] of Object.entries(ports)) if (p === d.port) delete ports[b];
    ports[id] = d.port;
  }
  const portsChanged = JSON.stringify(ports) !== JSON.stringify(cfg.ports || {});
  const changed = placed.length > 0 || moved.length > 0 || portsChanged || !knownBefore || known.length !== knownBefore.length;
  return { cfg: { ...cfg, slots, ports, known }, placed, moved, changed };
}

function write(cfg) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(cfg, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
}

// Called with the disks lsblk sees each time Storage is read; writes only when something changed.
function autoPlace(disks) {
  const r = placeNew(getBays(), disks);
  if (r.changed) { try { write(r.cfg); } catch { /* read-only (tests, demo): show it anyway */ } }
  return r.cfg;
}

// zpool replace put a new disk in the place of the one in this bay.
function replaced(id, disk) {
  const cfg = getBays();
  if (!id || !disk || !slotIds(cfg).includes(String(id))) return;
  const key = diskKey(disk);
  const slots = Object.fromEntries(Object.entries(cfg.slots || {}).filter(([, v]) => v && v.key !== key));
  slots[id] = { key, label: diskLabel(disk) };
  write({ ...cfg, slots, known: [...new Set([...(cfg.known || []), key])].slice(-KNOWN_MAX) });
}

function saveBays(body) {
  const prev = getBays();
  const next = validateBays(body);
  // The user moved a disk by hand: the bays whose disk changed forget their port (it is learned again from the disk
  // drawn there now), so a drawing that was wrong is never pushed back by an old port.
  const ports = { ...(prev.ports || {}) };
  for (const id of new Set([...Object.keys(prev.slots || {}), ...Object.keys(next.slots)])) {
    if (((prev.slots || {})[id] || {}).key !== (next.slots[id] || {}).key) delete ports[id];
  }
  const cfg = { ...next, ports, known: prev.known };
  write(cfg);
  return cfg;
}

module.exports = { getBays, saveBays, validateBays, diskKey, sysSerial, withSerial, diskPorts, placeNew, autoPlace, replaced };

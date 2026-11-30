'use strict';
/* Tests for the disk bays: key per disk and checking the layout. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SYS_BLOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sysblock-'));
const bays = require('../lib/bays');

test('recognise a disk by serial number, otherwise by name', () => {
  assert.equal(bays.diskKey({ name: 'sda', serial: 'WD-WX12A3456789 ' }), 's:WD-WX12A3456789');
  assert.equal(bays.diskKey({ name: 'vda', serial: null }), 'n:vda');
});

test('checking the layout', () => {
  const ok = bays.validateBays({ count: 4, columns: 2, slots: { 1: { key: 's:A', label: 'WDC · A' }, 3: { key: 's:B' }, 6: { key: 's:C' } } });
  assert.deepEqual(ok, { count: 4, columns: 2, orient: 'vertical', model: '', m2: 0, ssd: 0, slots: { 1: { key: 's:A', label: 'WDC · A' }, 3: { key: 's:B', label: '' } } }); // bay 6 no longer exists
  assert.throws(() => bays.validateBays({ count: 61, columns: 4 }), /between 0 and 60/);
  assert.throws(() => bays.validateBays({ count: 4, columns: 0 }), /between 1 and 12/);
  assert.throws(() => bays.validateBays({ count: 4, columns: 4, slots: { 1: { key: 's:A' }, 2: { key: 's:A' } } }), /only be in one bay/);
  assert.throws(() => bays.validateBays({ count: 4, columns: 4, slots: { 1: { key: 'sda' } } }), /Unknown disk/);
});

test('M.2 slots for NVMe', () => {
  const ok = bays.validateBays({ count: 4, columns: 4, m2: 2, slots: { 1: { key: 's:A' }, m1: { key: 's:N1' }, m2: { key: 's:N2' }, m3: { key: 's:N3' } } });
  assert.deepEqual(Object.keys(ok.slots), ['1', 'm1', 'm2']); // m3 doesn't exist
  assert.throws(() => bays.validateBays({ count: 4, columns: 4, m2: 9 }), /between 0 and 8 M\.2/);
  assert.throws(() => bays.validateBays({ count: 4, columns: 4, m2: 2, slots: { 1: { key: 's:A' }, m1: { key: 's:A' } } }), /only be in one bay/);
  assert.throws(() => bays.validateBays({ count: 4, columns: 4, m2: 2, slots: { m1: { key: 'x' } } }), /Unknown disk in M\.2 slot 1/);
});

test('2.5" slots for SSDs', () => {
  const ok = bays.validateBays({ count: 4, columns: 4, m2: 1, ssd: 2, slots: { 2: { key: 's:A' }, s1: { key: 's:S1' }, s2: { key: 's:S2' }, s3: { key: 's:S3' }, m1: { key: 's:N' } } });
  assert.deepEqual(Object.keys(ok.slots).sort(), ['2', 'm1', 's1', 's2']);
  assert.equal(ok.ssd, 2);
  assert.throws(() => bays.validateBays({ count: 4, columns: 4, ssd: 17 }), /between 0 and 16 2\.5"/);
  assert.throws(() => bays.validateBays({ count: 4, columns: 4, ssd: 1, slots: { s1: { key: '?' } } }), /2\.5" slot 1/);
});

test('new disks in the drawing: the bay of a replaced disk, otherwise the first free bay of their kind', () => {
  const hdd = (name, serial) => ({ name, serial, model: 'WDC', rotational: true, transport: 'sata' });
  const base = { count: 4, columns: 4, m2: 1, ssd: 1, slots: { 1: { key: 's:A' }, 2: { key: 's:B' }, 3: { key: 's:C' } } };
  // The first time it only remembers what is there.
  let r = bays.placeNew(base, [hdd('sda', 'A'), hdd('sdb', 'B'), hdd('sdc', 'C'), hdd('sdd', 'LOOSE')]);
  assert.deepEqual(r.placed, []);
  assert.ok(r.changed);
  const cfg = r.cfg;
  // C is replaced by NEW: NEW takes bay 3, not the free bay 4.
  r = bays.placeNew(cfg, [hdd('sda', 'A'), hdd('sdb', 'B'), hdd('sdd', 'LOOSE'), hdd('sde', 'NEW')]);
  assert.deepEqual(r.placed, [{ name: 'sde', bay: '3' }]);
  assert.deepEqual(r.cfg.slots[3], { key: 's:NEW', label: 'WDC · NEW' });
  // A disk added next to them goes in the first free bay; an NVMe in the M.2 slot, a SATA SSD in the 2.5" slot.
  r = bays.placeNew(cfg, [hdd('sda', 'A'), hdd('sdb', 'B'), hdd('sdc', 'C'), hdd('sdd', 'LOOSE'), hdd('sdf', 'X'),
    { name: 'nvme0n1', serial: 'N', transport: 'nvme', rotational: false }, { name: 'sdg', serial: 'S', transport: 'sata', rotational: false }]);
  assert.deepEqual(r.placed, [{ name: 'sdf', bay: '4' }, { name: 'nvme0n1', bay: 'm1' }, { name: 'sdg', bay: 's1' }]);
  // A disk seen before (LOOSE, or one the user dragged out) is never put back; USB disks never go in a bay.
  assert.ok(!Object.values(r.cfg.slots).some((v) => v.key === 's:LOOSE'));
  r = bays.placeNew(cfg, [hdd('sda', 'A'), hdd('sdb', 'B'), hdd('sdc', 'C'), { name: 'sdh', serial: 'U', transport: 'usb', rotational: true }]);
  assert.deepEqual(r.placed, []);
  // Two new disks and one empty bay: unclear which one replaced it, so the empty bay keeps its old disk.
  r = bays.placeNew(cfg, [hdd('sda', 'A'), hdd('sdb', 'B'), hdd('sde', 'NEW1'), hdd('sdf', 'NEW2')]);
  assert.equal(r.cfg.slots[3].key, 's:C');
  assert.deepEqual(r.placed, [{ name: 'sde', bay: '4' }]);
  // Nothing new: nothing changes and nothing is written.
  assert.equal(bays.placeNew(cfg, [hdd('sda', 'A')]).changed, false);
});

test('the serial number from the kernel when udev has none for a moment (zpool create)', () => {
  const dir = process.env.SYS_BLOCK_DIR;
  fs.mkdirSync(path.join(dir, 'sdb', 'device'), { recursive: true });
  // VPD page 0x80: 4 header bytes, byte 3 = the length, then the serial number (padded with spaces).
  const sn = '  WD-WX12A3456789';
  fs.writeFileSync(path.join(dir, 'sdb', 'device', 'vpd_pg80'), Buffer.concat([Buffer.from([0, 0x80, 0, sn.length]), Buffer.from(sn)]));
  fs.mkdirSync(path.join(dir, 'nvme0n1', 'device'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'nvme0n1', 'device', 'serial'), 'S5GXNX0R123456      \n');
  assert.equal(bays.sysSerial('sdb'), 'WD-WX12A3456789');
  assert.equal(bays.sysSerial('nvme0n1'), 'S5GXNX0R123456');
  assert.equal(bays.sysSerial('sdz'), null);
  assert.equal(bays.sysSerial('../etc'), null);
  // Only filled in when lsblk has none, so the key stays the same as before.
  assert.equal(bays.diskKey(bays.withSerial({ name: 'sdb', serial: null })), 's:WD-WX12A3456789');
  assert.equal(bays.withSerial({ name: 'sdb', serial: 'OTHER' }).serial, 'OTHER');
});

test('bays: upright or lying drawers, and the case model', () => {
  const { validateBays } = require('../lib/bays');
  const v = validateBays({ count: 8, columns: 1, orient: 'horizontal', model: 'silverstone-ds380', ssd: 4, slots: {} });
  assert.equal(v.orient, 'horizontal');
  assert.equal(v.model, 'silverstone-ds380');
  assert.equal(validateBays({ count: 5, columns: 5, slots: {} }).orient, 'vertical'); // older bays.json: upright
  assert.equal(validateBays({ count: 5, columns: 5, orient: 'sideways', slots: {} }).orient, 'vertical');
  assert.equal(validateBays({ count: 5, columns: 5, model: '<script>', slots: {} }).model, '');
});

test('bays: groups of a case (Jonsbo N5: 8 upright on top, 4 lying below)', () => {
  const { validateBays } = require('../lib/bays');
  const groups = [{ count: 8, columns: 8, orient: 'vertical', label: 'Hot-swap (top)' }, { count: 4, columns: 1, orient: 'horizontal', label: 'Hot-swap cage (bottom)' }];
  const v = validateBays({ count: 12, columns: 8, model: 'jonsbo-n5', groups, slots: { 12: { key: 's:SSD' } } });
  assert.deepEqual(v.groups, groups);
  assert.deepEqual(Object.keys(v.slots), ['12']); // the last bay of the lower cage
  // Groups that don't add up to the number of bays, or with a wrong number, are dropped: one grid then.
  assert.equal(validateBays({ count: 10, columns: 5, groups, slots: {} }).groups, undefined);
  assert.equal(validateBays({ count: 12, columns: 5, groups: [{ count: 12, columns: 0 }], slots: {} }).groups, undefined);
  assert.equal(validateBays({ count: 12, columns: 6, groups: [{ count: 12, columns: 6, label: '<b>x</b>' }], slots: {} }).groups[0].label, 'bx/b');
});

test('bays: groups next to each other or under each other', () => {
  const { validateBays } = require('../lib/bays');
  const groups = [{ count: 8, columns: 8, orient: 'vertical', label: 'Upright bays' }, { count: 4, columns: 1, orient: 'horizontal', label: 'Lying cage' }];
  assert.equal(validateBays({ count: 12, columns: 8, groups, groupsDir: 'row', slots: {} }).groupsDir, 'row');
  assert.equal(validateBays({ count: 12, columns: 8, groups, slots: {} }).groupsDir, 'column');
  assert.equal(validateBays({ count: 12, columns: 8, groupsDir: 'row', slots: {} }).groupsDir, undefined); // no groups, nothing to arrange
});

test('bays: own start numbers per group (the N5 cage on the left is 9–12)', () => {
  const { validateBays } = require('../lib/bays');
  const groups = [{ count: 4, columns: 1, orient: 'horizontal', label: 'Lying cage', start: 9 }, { count: 8, columns: 8, orient: 'vertical', label: 'Upright bays', start: 1 }];
  const v = validateBays({ count: 12, columns: 1, groups, groupsDir: 'row', slots: {} });
  assert.deepEqual(v.groups.map((g) => g.start), [9, 1]);
  // Overlapping or missing numbers: the starts are dropped and the numbers run on.
  const bad = validateBays({ count: 12, columns: 1, groups: [{ ...groups[0], start: 5 }, groups[1]], slots: {} });
  assert.deepEqual(bad.groups.map((g) => g.start), [undefined, undefined]);
});

test('the drawing follows the port behind each bay: moved disks, swapped disks and a new disk in place of a pulled one', () => {
  const hdd = (name, serial, port) => ({ name, serial, model: 'WDC', rotational: true, transport: 'sata', port });
  const P = (n) => 'pci-0000:02:00.1-ata-' + n;
  // First reading: the drawing teaches each bay its port.
  let r = bays.placeNew({ count: 8, columns: 8, slots: { 1: { key: 's:A' }, 2: { key: 's:B' } }, known: ['s:A', 's:B'] },
    [hdd('sda', 'A', P(1)), hdd('sdb', 'B', P(2))]);
  assert.deepEqual(r.cfg.ports, { 1: P(1), 2: P(2) });
  // A is pulled from bay 1 and C goes in on the same port: C is drawn in bay 1, A is forgotten there.
  r = bays.placeNew(r.cfg, [hdd('sdc', 'C', P(1)), hdd('sdb', 'B', P(2))]);
  assert.equal(r.cfg.slots[1].key, 's:C');
  assert.equal(Object.values(r.cfg.slots).filter((v) => v.key === 's:A').length, 0);
  // B and C swap bays: the drawing swaps with them.
  r = bays.placeNew(r.cfg, [hdd('sdc', 'C', P(2)), hdd('sdb', 'B', P(1))]);
  assert.equal(r.cfg.slots[1].key, 's:B');
  assert.equal(r.cfg.slots[2].key, 's:C');
  // C moves to bay 5, whose port isn't known yet: it stays drawn where it was (the user drags it once).
  r = bays.placeNew(r.cfg, [hdd('sdc', 'C', P(5)), hdd('sdb', 'B', P(1))]);
  assert.equal(r.cfg.slots[2].key, 's:C');
  assert.equal(r.cfg.ports[2], P(5)); // learned from where it is drawn: wrong until the user corrects it
});

test('dragging a disk by hand makes its bays forget their port, so the next reading learns the right one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bays-'));
  const file = path.join(dir, 'bays.json');
  const P = (n) => 'pci-0000:02:00.1-ata-' + n;
  const before = { count: 8, columns: 8, slots: { 2: { key: 's:C' }, 1: { key: 's:B' } }, ports: { 1: P(1), 2: P(5) }, known: ['s:B', 's:C'] };
  fs.writeFileSync(file, JSON.stringify(before));
  const old = process.env.DATA_DIR;
  delete require.cache[require.resolve('../lib/bays')];
  process.env.DATA_DIR = dir;
  const fresh = require('../lib/bays');
  const saved = fresh.saveBays({ count: 8, columns: 8, slots: { 5: { key: 's:C' }, 1: { key: 's:B' } } });
  assert.deepEqual(saved.ports, { 1: P(1) });
  const r = fresh.placeNew(saved, [{ name: 'sdc', serial: 'C', rotational: true, transport: 'sata', port: P(5) }, { name: 'sdb', serial: 'B', rotational: true, transport: 'sata', port: P(1) }]);
  assert.equal(r.cfg.slots[5].key, 's:C');
  assert.equal(r.cfg.ports[5], P(5));
  if (old == null) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
  delete require.cache[require.resolve('../lib/bays')];
  fs.rmSync(dir, { recursive: true, force: true });
});

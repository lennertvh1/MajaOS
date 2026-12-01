'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { planReplace, repairView } = require('../lib/replace');
const { parseZpoolStatus } = require('../lib/storage');

const disk = (path, state) => ({ path, disk: path.replace(/^\/dev\//, ''), role: 'data', state, vdev: 'raidz1', errors: 0 });

test('one missing disk and one free disk large enough starts a rebuild', () => {
  const status = [{ name: 'tank', state: 'DEGRADED', scan: 'resilvered 1.2T in 0 days 03:00:00 with 0 errors on Sun Oct 12 2025', devices: [
    disk('/dev/sda', 'ONLINE'), disk('/dev/sdb', 'ONLINE'), disk('/dev/sdc', 'UNAVAIL'),
  ] }];
  const plan = planReplace({
    status, present: ['sda', 'sdb', 'sde'], available: [{ name: 'sde', size: 2e12, byId: '/dev/disk/by-id/ata-NEW' }],
    sizes: { sda: 2e12, sdb: 2e12, sde: 2e12 },
    bays: { slots: { 3: { key: 's:OLD' } }, presentKeys: new Set(['s:SDA', 's:SDB']) },
  });
  assert.equal(plan.replace.length, 1);
  assert.equal(plan.replace[0].neu, '/dev/disk/by-id/ata-NEW');
  assert.equal(plan.replace[0].old, '/dev/sdc');
  assert.equal(plan.replace[0].bay, '3');
  assert.equal(plan.waiting.length, 0);
  assert.equal(repairView(status, plan).state, 'replacing');
  // Rebuild automatically off: the new disk waits for Start rebuild.
  const ready = repairView(status, plan, { auto: false });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.newDisk, 'sde');
  assert.equal(ready.pool, 'tank');
});

test('two free disks, a disk that is too small, or a rebuild already running: do not guess', () => {
  const status = [{ name: 'tank', state: 'DEGRADED', scan: 'none requested', devices: [disk('/dev/sda', 'ONLINE'), disk('/dev/sdb', 'UNAVAIL')] }];
  const two = planReplace({ status, present: ['sda', 'sde', 'sdf'], available: [{ name: 'sde', size: 2e12 }, { name: 'sdf', size: 2e12 }], sizes: { sda: 2e12 } });
  assert.equal(two.replace.length, 0);
  assert.equal(two.waiting[0].pool, 'tank');
  const small = planReplace({ status, present: ['sda', 'sde'], available: [{ name: 'sde', size: 5e11 }], sizes: { sda: 2e12 } });
  assert.equal(small.replace.length, 0);
  const running = [{ name: 'tank', state: 'DEGRADED', scan: 'resilver in progress since Tue Oct 21 21:00:01 2025 1.50T scanned at 1.16G/s, 412G issued at 310M/s 35.48% done, 00:12:10 to go', devices: [disk('/dev/sda', 'ONLINE'), disk('/dev/sdb', 'UNAVAIL')] }];
  const busy = planReplace({ status: running, present: ['sda', 'sde'], available: [{ name: 'sde', size: 2e12 }], sizes: { sda: 2e12 } });
  assert.equal(busy.replace.length, 0);
  assert.equal(busy.waiting.length, 0);
  assert.equal(repairView(running, busy).state, 'rebuilding');
  assert.equal(repairView(running, busy).progress, 35.48);
  assert.equal(repairView(running, busy).left, 12 * 60 + 10);
  const withNew = [{ ...running[0], devices: [disk('/dev/sda', 'ONLINE'), { ...disk('/dev/sdb', 'REMOVED'), replacing: true }, { ...disk('/dev/sde', 'ONLINE'), replacing: true, resilvering: true }] }];
  assert.equal(repairView(withNew, busy).disk, 'sde');
});

test('a disk that is still there but faulted asks to be replaced, it is not erased', () => {
  const status = [{ name: 'tank', state: 'DEGRADED', scan: 'none requested', devices: [disk('/dev/sda', 'ONLINE'), disk('/dev/sdb', 'FAULTED')] }];
  const plan = planReplace({ status, present: ['sda', 'sdb', 'sde'], available: [{ name: 'sde', size: 2e12, byId: '/dev/disk/by-id/ata-NEW' }], sizes: { sda: 2e12, sdb: 2e12 } });
  assert.equal(plan.replace.length, 0);
  assert.equal(plan.failing[0].disk, 'sdb');
  assert.equal(repairView(status, plan).state, 'failing');
});

test('a RAID-Z pool that spreads its data over a new disk shows as growing', () => {
  const status = parseZpoolStatus(`  pool: tank
 state: ONLINE
expand: expansion of raidz1-0 in progress since Mon Nov 30 18:00:00 2026
\t300G / 1.2T copied at 200M/s, 25.00% done, 01:15:00 to go
config:

\tNAME        STATE     READ WRITE CKSUM
\ttank        ONLINE       0     0     0
\t  raidz1-0  ONLINE       0     0     0
\t    /dev/sda1  ONLINE       0     0     0
\t    /dev/sdb1  ONLINE       0     0     0

errors: No known data errors
`);
  const view = repairView(status, { replace: [], waiting: [], failing: [] });
  assert.equal(view.state, 'expanding');
  assert.equal(view.pool, 'tank');
  assert.equal(view.progress, 25);
  assert.equal(view.left, 75 * 60);
});

test('autoreplace is only set on pools where it differs', () => {
  const { autoreplaceFixes } = require('../lib/replace');
  const out = 'TEST_POOL\toff\nSSD\ton\n';
  assert.deepEqual(autoreplaceFixes(out, ['TEST_POOL', 'SSD'], false), ['SSD']);
  assert.deepEqual(autoreplaceFixes(out, ['TEST_POOL', 'SSD'], true), ['TEST_POOL']);
  assert.deepEqual(autoreplaceFixes('TEST_POOL\toff\nSSD\toff\n', ['TEST_POOL', 'SSD'], false), []);
  assert.deepEqual(autoreplaceFixes('', ['TEST_POOL'], true), []);
});

test('a pool disk that is back in the machine (another bay) is found by its by-id path', () => {
  const { returnedDisks } = require('../lib/replace');
  const out = [
    '  pool: SSD', ' state: DEGRADED', 'config:', '',
    '\tNAME                                                                 STATE     READ WRITE CKSUM',
    '\tSSD                                                                  DEGRADED     0     0     0',
    '\t  mirror-0                                                           DEGRADED     0     0     0',
    '\t    /dev/disk/by-id/ata-CT500BX500SSD1_2332E868F5A5-part1           ONLINE       0     0     0',
    '\t    /dev/disk/by-id/ata-Samsung_SSD_870_EVO_500GB_S6PYNL0T606565A-part1  REMOVED      0     0     0',
    '', '  pool: HDD', 'config:',
    '\t    /dev/disk/by-id/ata-WDC_GONE-part1  UNAVAIL      0     0     0',
    '\t    /dev/disk/by-id/ata-WDC_OFF-part1  OFFLINE      0     0     0',
    '\t    /dev/sdc1  REMOVED      0     0     0',
  ].join('\n');
  const here = new Set(['/dev/disk/by-id/ata-Samsung_SSD_870_EVO_500GB_S6PYNL0T606565A-part1', '/dev/disk/by-id/ata-WDC_OFF-part1', '/dev/sdc1']);
  assert.deepEqual(returnedDisks(out, (f) => here.has(f)), [
    { pool: 'SSD', path: '/dev/disk/by-id/ata-Samsung_SSD_870_EVO_500GB_S6PYNL0T606565A-part1', disk: 'ata-Samsung_SSD_870_EVO_500GB_S6PYNL0T606565A' },
  ]);
  assert.deepEqual(returnedDisks(out, () => false), []);
});

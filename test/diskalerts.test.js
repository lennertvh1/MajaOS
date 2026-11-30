'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { diskAlerts } = require('../lib/storage');

const disk = (name, serial, extra = {}) => ({ name, serial, model: 'WDC', pool: 'tank', state: 'ONLINE', errors: 0, smartOk: true, sectors: { pending: 0, uncorrectable: 0 }, ...extra });

test('a pulled disk is reported with its bay and serial', () => {
  const alerts = diskAlerts({
    status: [],
    disks: [disk('sda', 'AAA')],
    slots: { 1: { key: 's:AAA', label: 'WDC' }, 4: { key: 's:WD-WCC4N7VY1A2B', label: 'WDC WD20EFZX' } },
  });
  assert.deepEqual(alerts, [{
    kind: 'missing', pool: null, name: null, serial: 'WD-WCC4N7VY1A2B', model: 'WDC WD20EFZX', bay: '4', state: null,
  }]);
});

test('a missing pool disk and the empty bay are the same warning', () => {
  const alerts = diskAlerts({
    status: [{ name: 'tank', devices: [{ path: '/dev/sdb', disk: 'sdb', state: 'UNAVAIL', errors: 0, role: 'data' }] }],
    disks: [disk('sda', 'AAA')],
    slots: { 3: { key: 's:GONE', label: 'WDC WD20EFZX' }, 1: { key: 's:AAA', label: 'WDC' } },
  });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'missing');
  assert.equal(alerts[0].bay, '3');
  assert.equal(alerts[0].serial, 'GONE');
  assert.equal(alerts[0].pool, 'tank');
});

test('a faulted disk and a disk SMART can no longer trust are unhealthy', () => {
  const alerts = diskAlerts({
    status: [{ name: 'tank', devices: [
      { path: '/dev/sda', disk: 'sda', state: 'FAULTED', errors: 0, role: 'data' },
      { path: '/dev/sdb', disk: 'sdb', state: 'ONLINE', errors: 4, role: 'data' },
    ] }],
    disks: [
      disk('sda', 'AAA', { state: 'FAULTED' }),
      disk('sdb', 'BBB', { smartOk: false }),
    ],
    slots: { 1: { key: 's:AAA', label: 'WDC' }, 2: { key: 's:BBB', label: 'WDC' } },
  });
  const byName = Object.fromEntries(alerts.map((a) => [a.name, a]));
  assert.equal(byName.sda.kind, 'failing');
  assert.equal(byName.sda.bay, '1');
  assert.equal(byName.sda.serial, 'AAA');
  assert.equal(byName.sdb.kind, 'unhealthy');
  assert.equal(byName.sdb.bay, '2');
});

test('a healthy pool raises no disk warning', () => {
  assert.deepEqual(diskAlerts({
    status: [{ name: 'tank', devices: [{ path: '/dev/sda', disk: 'sda', state: 'ONLINE', errors: 0 }] }],
    disks: [disk('sda', 'AAA')],
    slots: { 1: { key: 's:AAA', label: 'WDC' } },
  }), []);
});

// The real output of a disk that was swapped and is being rebuilt (MajaOS server, Nov 2026).
const REPLACING = `  pool: TEST_POOL
 state: DEGRADED
status: One or more devices is currently being resilvered.  The pool will
\tcontinue to function, possibly in a degraded state.
action: Wait for the resilver to complete.
  scan: resilver in progress since Mon Nov 30 11:38:12 2026
\t750G / 722G scanned, 16.6G / 722G issued at 108M/s
\t16.6G resilvered, 2.30% done, 01:51:49 to go
config:

\tNAME                                            STATE     READ WRITE CKSUM
\tTEST_POOL                                       DEGRADED     0     0     0
\t  mirror-0                                      DEGRADED     0     0     0
\t    ata-WDC_WD20EFRX-68EUZN0_WD-WCC4M2ACSNVF    ONLINE       0     0     0
\t    replacing-1                                 DEGRADED     0     0     0
\t      ata-WDC_WD20EFAX-68B2RN1_WD-WXB2D53LVNED  REMOVED      0     0     0
\t      ata-ST2000VN004-2E4164_Z52CA0FY           ONLINE       0     0     0  (resilvering)

errors: No known data errors
`;

test('a disk that is being replaced: no red warnings while the pool rebuilds', () => {
  const { parseZpoolStatus, parseScan } = require('../lib/storage');
  const status = parseZpoolStatus(REPLACING);
  const devs = status[0].devices;
  assert.equal(devs.length, 3, 'replacing-1 is a group, not a disk');
  assert.ok(!devs.some((d) => /^replacing-/.test(d.path)));
  const old = devs.find((d) => /WXB2D53LVNED/.test(d.path));
  const neu = devs.find((d) => /Z52CA0FY/.test(d.path));
  assert.equal(old.replacing, true);
  assert.equal(old.vdev, 'mirror');
  assert.equal(neu.resilvering, true);
  assert.equal(devs[0].replacing, undefined);
  const scan = parseScan(status[0].scan);
  assert.equal(scan.progress, 2.3);
  assert.equal(scan.left, 1 * 3600 + 51 * 60 + 49);
  // The old disk's bay still names the old serial: that is not a second warning either.
  const alerts = diskAlerts({ status, disks: [disk('sdb', 'WD-WCC4M2ACSNVF'), disk('sdd', 'Z52CA0FY')],
    slots: { 1: { key: 's:WXB2D53LVNED-OLD', label: 'WDC WD20EFAX' }, 2: { key: 's:WD-WCC4M2ACSNVF', label: 'WDC' } } });
  assert.deepEqual(alerts, []);
});

test('a failing disk next to a replacement is still reported', () => {
  const status = [{ name: 'tank', devices: [
    { path: '/dev/sda', disk: 'sda', state: 'FAULTED', errors: 0, role: 'data' },
    { path: '/dev/sdb', disk: 'sdb', state: 'REMOVED', errors: 0, role: 'data', replacing: true },
    { path: '/dev/sdc', disk: 'sdc', state: 'ONLINE', errors: 0, role: 'data', replacing: true, resilvering: true },
  ] }];
  const alerts = diskAlerts({ status, disks: [disk('sda', 'AAA', { state: 'FAULTED' }), disk('sdc', 'CCC')], slots: {} });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].name, 'sda');
});

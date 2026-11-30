'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseZpoolStatus, parseExpand } = require('../lib/storage');
const { modesFor, busyReason, planExpand, groupsOf } = require('../lib/expand');

const status = (config, extra = '') => parseZpoolStatus(`  pool: tank
 state: ONLINE
${extra}config:

\tNAME        STATE     READ WRITE CKSUM
\ttank        ONLINE       0     0     0
${config}
errors: No known data errors
`)[0];

const MIRROR = `\t  mirror-0  ONLINE       0     0     0
\t    /dev/sda1  ONLINE       0     0     0
\t    /dev/sdb1  ONLINE       0     0     0`;
const RAIDZ = `\t  raidz1-0  ONLINE       0     0     0
\t    /dev/sda1  ONLINE       0     0     0
\t    /dev/sdb1  ONLINE       0     0     0
\t    /dev/sdc1  ONLINE       0     0     0`;
const STRIPE = `\t  /dev/sda1  ONLINE       0     0     0`;

const free = [
  { name: 'sde', size: 2e12, available: true, byId: '/dev/disk/by-id/ata-E' },
  { name: 'sdf', size: 4e12, available: true, byId: '/dev/disk/by-id/ata-F' },
  { name: 'sdg', size: 5e11, available: true, byId: '/dev/disk/by-id/ata-G' },
  { name: 'sda', size: 2e12, available: false, reason: 'In pool tank' },
  { name: 'sdb', size: 2e12, available: false, reason: 'In pool tank' },
  { name: 'sdc', size: 2e12, available: false, reason: 'In pool tank' },
];

test('the groups of a pool keep the name zpool gives them', () => {
  const g = groupsOf(status(RAIDZ));
  assert.equal(g.length, 1);
  assert.equal(g[0].id, 'raidz1-0');
  assert.equal(g[0].disks.length, 3);
});

test('what a pool can do depends on how it is built', () => {
  assert.deepEqual(modesFor(status(STRIPE)), ['stripe']);
  assert.deepEqual(modesFor(status(MIRROR)), ['mirrors', 'copy']);
  assert.deepEqual(modesFor(status(RAIDZ)), ['raidz']);
  assert.deepEqual(modesFor(status(RAIDZ), { raidzExpansion: false }), []);
});

test('adding disks always needs the pool name, and builds the right zpool command', () => {
  const m = status(MIRROR);
  assert.throws(() => planExpand(m, { mode: 'mirrors', disks: ['sde', 'sdf'] }, { disks: free }), /Type the pool name/);
  assert.throws(() => planExpand(m, { mode: 'mirrors', disks: ['sde'], confirm: 'tank' }, { disks: free }), /at least 2/);
  assert.throws(() => planExpand(m, { mode: 'mirrors', disks: ['sde', 'sda'], confirm: 'tank' }, { disks: free }), /cannot use sda/);
  const pair = planExpand(m, { mode: 'mirrors', disks: ['sde', 'sdf'], confirm: 'tank' }, { disks: free });
  assert.deepEqual(pair.args, ['add', '-f', 'tank', 'mirror', '/dev/disk/by-id/ata-F', '/dev/disk/by-id/ata-E']);
  const copy = planExpand(m, { mode: 'copy', disks: ['sde'], confirm: 'tank' }, { disks: free });
  assert.deepEqual(copy.args, ['attach', '-f', 'tank', '/dev/sda1', '/dev/disk/by-id/ata-E']);
  const r = planExpand(status(RAIDZ), { mode: 'raidz', disks: ['sdf'], confirm: 'tank' }, { disks: free });
  assert.deepEqual(r.args, ['attach', '-f', 'tank', 'raidz1-0', '/dev/disk/by-id/ata-F']);
  assert.throws(() => planExpand(status(RAIDZ), { mode: 'raidz', disks: ['sdg'], confirm: 'tank' }, { disks: free }), /smaller/);
  assert.throws(() => planExpand(status(RAIDZ), { mode: 'raidz', disks: ['sde', 'sdf'], confirm: 'tank' }, { disks: free }), /one disk at a time/);
  assert.throws(() => planExpand(status(RAIDZ), { mode: 'stripe', disks: ['sde'], confirm: 'tank' }, { disks: free }), /cannot grow that way/);
  const s = planExpand(status(STRIPE), { mode: 'stripe', disks: ['sde', 'sdg'], confirm: 'tank' }, { disks: free });
  assert.deepEqual(s.args, ['add', '-f', 'tank', '/dev/disk/by-id/ata-E', '/dev/disk/by-id/ata-G']);
});

test('no disks are added while ZFS rebuilds or expands, or with a disk missing', () => {
  const resilver = status(MIRROR, 'scan: resilver in progress since Mon Nov 30 16:24:40 2026\n\t750G / 722G scanned, 157G / 722G issued at 118M/s\n\t131G resilvered, 21.74% done, 01:21:32 to go\n');
  assert.match(busyReason(resilver), /rebuilding/);
  assert.throws(() => planExpand(resilver, { mode: 'copy', disks: ['sde'], confirm: 'tank' }, { disks: free }), /rebuilding/);
  const expanding = status(RAIDZ, 'expand: expansion of raidz1-0 in progress since Mon Nov 30 18:00:00 2026\n\t300G / 1.2T copied at 200M/s, 25.00% done, 01:15:00 to go\n');
  assert.equal(expanding.expand.includes('25.00% done'), true);
  assert.deepEqual(parseExpand(expanding.expand), { running: true, progress: 25, left: 75 * 60 });
  assert.match(busyReason(expanding), /spreading/);
  const missing = status(`\t  mirror-0  DEGRADED     0     0     0
\t    /dev/sda1  ONLINE       0     0     0
\t    /dev/sdb1  REMOVED      0     0     0`);
  assert.match(busyReason(missing), /missing/);
  assert.equal(busyReason(status(MIRROR)), null);
});

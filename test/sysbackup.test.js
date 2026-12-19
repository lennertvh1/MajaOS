'use strict';
/* Tests for snapshots of VMs and backups of apps and VMs. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-sys-'));
const snap = require('../lib/vmsnap');
const sb = require('../lib/sysbackup');

test('reading snapshot-dumpxml', () => {
  const xml = `<domainsnapshot>
  <name>before-update</name>
  <description>Before HA 2026.10 &amp; add-ons</description>
  <state>running</state>
  <parent>
    <name>first</name>
  </parent>
  <creationTime>1792745000</creationTime>
  <memory snapshot='external' file='/tank/vms/haos/haos.before-update.mem'/>
  <disks>
    <disk name='vda' snapshot='external' type='file'>
      <driver type='qcow2'/>
      <source file='/tank/vms/haos/haos.before-update'/>
    </disk>
    <disk name='sda' snapshot='no'/>
  </disks>
  <domain type='kvm'><name>haos</name></domain>
</domainsnapshot>`;
  assert.deepEqual(snap.parseSnapshotXml(xml), {
    name: 'before-update', description: 'Before HA 2026.10 & add-ons', state: 'running', created: 1792745000000, parent: 'first', memory: true,
    disks: [{ name: 'vda', snapshot: 'external', file: '/tank/vms/haos/haos.before-update' }],
    memFile: '/tank/vms/haos/haos.before-update.mem', // removed along with the snapshot when it is merged offline
  });
  const off = snap.parseSnapshotXml('<domainsnapshot><name>a</name><state>shutoff</state><creationTime>1</creationTime><memory snapshot=\'no\'/></domainsnapshot>');
  assert.equal(off.memory, false); assert.equal(off.parent, null);
});

test('arguments for a snapshot', () => {
  const disks = [{ target: 'vda', source: '/tank/vms/haos/haos.qcow2' }], cdroms = [{ target: 'sda' }];
  const live = snap.createArgs('haos', { name: 'x', description: 'test', running: true, diskOnly: false, disks, cdroms, memFile: '/tank/vms/haos/haos.x.mem' });
  assert.deepEqual(live, ['snapshot-create-as', 'haos', '--name', 'x', '--atomic', '--description', 'test', '--diskspec', 'vda,snapshot=external',
    '--diskspec', 'sda,snapshot=no', '--memspec', 'file=/tank/vms/haos/haos.x.mem,snapshot=external']);
  assert.ok(snap.createArgs('haos', { name: 'x', running: true, diskOnly: true, disks, cdroms: [] }).includes('--disk-only'));
  assert.ok(snap.createArgs('haos', { name: 'x', running: false, diskOnly: false, disks, cdroms: [] }).includes('--disk-only'));
  assert.equal(snap.defaultName(new Date(2026, 9, 23, 9, 5)), 'snapshot-20261023-0905');
  assert.ok(snap.SNAP.test('before-update_1.0') && !snap.SNAP.test('with space') && !snap.SNAP.test('../x'));
});

test('apps per compose project, and which folders go along', () => {
  const containers = [
    { Id: 'a1', Names: ['/immich_server'], State: 'running', Image: 'immich-server', Labels: { 'com.docker.compose.project': 'immich', 'com.docker.compose.project.working_dir': '/opt/stacks/immich', 'com.docker.compose.project.config_files': '/opt/stacks/immich/compose.yaml' },
      Mounts: [{ Type: 'bind', Source: '/fast/appdata/immich/upload' }, { Type: 'bind', Source: '/etc/localtime' }, { Type: 'bind', Source: '/tank/fotos' }] },
    { Id: 'a2', Names: ['/immich_postgres'], State: 'running', Image: 'postgres', Labels: { 'com.docker.compose.project': 'immich', 'com.docker.compose.project.working_dir': '/opt/stacks/immich', 'com.docker.compose.project.config_files': 'compose.yaml' },
      Mounts: [{ Type: 'volume', Name: 'pgdata', Source: '/var/lib/docker/volumes/immich_pgdata/_data' }, { Type: 'bind', Source: '/fast/appdata/immich' }] },
    { Id: 'b1', Names: ['/pihole'], State: 'exited', Image: 'pihole/pihole', Labels: {}, Mounts: [{ Type: 'bind', Source: '/fast/appdata/pihole' }, { Type: 'bind', Source: '/var/run/docker.sock' }] },
  ];
  const units = sb.parseUnits(containers, { appdata: '/fast/appdata' });
  assert.deepEqual(units.map((u) => u.id), ['compose:immich', 'container:pihole']);
  const im = units[0];
  assert.deepEqual(im.containers.map((c) => c.name), ['immich_server', 'immich_postgres']);
  // /fast/appdata/immich/upload is already in /fast/appdata/immich: not twice
  assert.deepEqual(im.paths, ['/fast/appdata/immich', '/opt/stacks/immich/.env', '/opt/stacks/immich/compose.yaml', '/var/lib/docker/volumes/immich_pgdata/_data']);
  assert.deepEqual(im.skipped, [{ path: '/etc/localtime', reason: 'system' }, { path: '/tank/fotos', reason: 'outside the app data' }]);
  assert.deepEqual(units[1].paths, ['/fast/appdata/pihole']);
  assert.deepEqual(units[1].skipped, [{ path: '/var/run/docker.sock', reason: 'system' }]);
});

test('checking a task', () => {
  const datasets = [{ name: 'tank', mountpoint: '/tank', mounted: true }, { name: 'tank/backups', mountpoint: '/tank/backups', mounted: true }];
  const j = sb.validateSysJob({ name: ' Everything ', dest: '/tank/backups/system/', apps: ['compose:immich', 'compose:immich', 'container:pihole'], vms: ['Home Assistant OS'], keep: '14', stopApps: false, schedule: { every: 'daily', time: '02:00' } }, { datasets });
  assert.deepEqual(j, { name: 'Everything', target: 'folder', dest: '/tank/backups/system', remote: null, remotePath: '', peer: null, encrypt: false, apps: ['compose:immich', 'container:pihole'], vms: ['Home Assistant OS'], keep: 14, stopApps: false, vmMode: 'live', schedule: { every: 'daily', time: '02:00', day: 0 } });
  const bad = (b, re) => assert.throws(() => sb.validateSysJob({ name: 'x', dest: '/tank/backups/s', apps: ['compose:a'], ...b }, { datasets }), re);
  bad({ apps: [], vms: [] }, /at least one/);
  bad({ apps: ['compose:../x'] }, /doesn't exist/);
  bad({ vms: ['a/b'] }, /doesn't exist/);
  bad({ dest: '/tank' }, /not the whole pool/);
  bad({ dest: '/etc' }, /pools/);
  bad({ name: '' }, /name/);
});

test('a task to another MajaOS server', () => {
  const peerIds = ['0123456789abcdef'];
  const j = sb.validateSysJob({ name: 'To Freddy', target: 'peer', peer: '0123456789abcdef', encrypt: true, password: 'long enough secret', apps: ['compose:immich'] }, { peerIds });
  assert.equal(j.target, 'peer');
  assert.equal(j.peer, '0123456789abcdef');
  assert.equal(j.encrypt, false);
  assert.throws(() => sb.validateSysJob({ name: 'x', target: 'peer', peer: 'other', apps: ['compose:a'] }, { peerIds }), /Link it first/);
  assert.throws(() => sb.validateSysJob({ name: 'x', target: 'peer', peer: '0123456789abcdef', apps: ['compose:a'] }, { peerIds, current: { target: 'folder' } }), /new task/);
});

test('a task through a connection, encrypted', () => {
  const remotes = ['google'];
  const base = { name: 'Off-site', target: 'remote', remote: 'google', remotePath: ' Backups/Freddy/ ', apps: ['compose:immich'] };
  const j = sb.validateSysJob({ ...base, encrypt: true, password: 'long enough secret' }, { remotes });
  assert.equal(j.target, 'remote');
  assert.equal(j.dest, null);
  assert.equal(j.remotePath, 'Backups/Freddy');
  assert.equal(j.encrypt, true);
  assert.equal(j.password, undefined);
  assert.throws(() => sb.validateSysJob({ ...base, encrypt: true, password: 'short' }, { remotes }), /at least 10/);
  assert.throws(() => sb.validateSysJob({ ...base, remote: 'gone' }, { remotes }), /Connections/);
  assert.throws(() => sb.validateSysJob({ ...base, remotePath: 'a/../b' }, { remotes }), /folder names/);
  // Encryption is chosen when creating: editing keeps what the task had.
  assert.equal(sb.validateSysJob({ ...base, encrypt: false }, { remotes, current: { encrypt: true } }).encrypt, true);
  assert.equal(sb.validateSysJob({ ...base, encrypt: true }, { remotes, current: { encrypt: false } }).encrypt, false);
});

test('where the backups of a task go', () => {
  assert.equal(sb.at({ id: 'ab12cd34', target: 'remote', remote: 'google', remotePath: 'Backups' }, '2026-11-30_020000'), 'google:Backups/2026-11-30_020000');
  assert.equal(sb.at({ id: 'ab12cd34', target: 'remote', remote: 'nas', remotePath: '' }, 'x/manifest.json'), 'nas:x/manifest.json');
  assert.equal(sb.at({ id: 'ab12cd34', target: 'remote', remote: 'nas', remotePath: '/' }, 'x'), 'nas:/x');
  assert.equal(sb.at({ id: 'ab12cd34', target: 'folder', dest: '/tank/b', encrypt: true }, 'x'), 'hb-crypt-sys-ab12cd34:x');
  assert.equal(sb.where({ target: 'remote', remote: 'nas', remotePath: '' }), 'nas:/');
  assert.equal(sb.where({ dest: '/tank/b' }), '/tank/b');
});

test('virsh: back-up-XML en voortgang', () => {
  const x = sb.backupXml([{ target: 'vda' }], [{ target: 'sda' }], "/tank/backups/s/2026-10-23_020000/vms/haos's");
  assert.match(x, /<domainbackup mode='push'>/);
  assert.match(x, /<disk name='vda' backup='yes' type='file'><target file='\/tank\/backups\/s\/2026-10-23_020000\/vms\/haos&apos;s\/vda.qcow2'\/><driver type='qcow2'\/><\/disk>/);
  assert.match(x, /<disk name='sda' backup='no'\/>/);
  const info = sb.parseJobInfo('Job type:         Unbounded\nOperation:        Backup\nTime elapsed:     2051         ms\nData processed:   1073741824 bytes\nData remaining:   3221225472 bytes\nData total:       4294967296 bytes\n');
  assert.deepEqual(info, { type: 'Unbounded', processed: 1073741824, total: 4294967296 });
  assert.equal(sb.parseJobInfo('Job type:         None\n').type, 'None');
});

test('cleaning up old backups', () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-prune-'));
  for (const d of ['2026-10-20_020000', '2026-10-21_020000', '2026-10-22_020000', '2026-10-23_020000']) {
    fs.mkdirSync(path.join(dest, d)); fs.writeFileSync(path.join(dest, d, 'manifest.json'), '{}');
  }
  fs.mkdirSync(path.join(dest, 'own-folder')); // not ours: stays
  fs.mkdirSync(path.join(dest, '2026-10-19_020000')); // without manifest (incomplete): stays
  assert.deepEqual(sb.prune(dest, 2), ['2026-10-20_020000', '2026-10-21_020000']);
  assert.deepEqual(fs.readdirSync(dest).sort(), ['2026-10-19_020000', '2026-10-22_020000', '2026-10-23_020000', 'own-folder']);
});

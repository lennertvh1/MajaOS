'use strict';
/* Moving from Unraid (lib/unraid.js): the stick's files, the templates, libvirt's XML, the disks and Unraid's paths. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'unraid-'));
const u = require('../lib/unraid');

test('the stick: cfg files, shares with their access, users, installed containers', () => {
  assert.deepEqual(u.parseCfg('NAME="Tower"\r\nCOMMENT="Media server"\nbad line\nSYS_MODEL=""'), { NAME: 'Tower', COMMENT: 'Media server', SYS_MODEL: '' });
  const pub = u.shareFromCfg('media', u.parseCfg('shareComment="Films"\nshareExport="e"\nshareSecurity="public"\nshareUseCache="yes"'));
  assert.deepEqual([pub.guest, pub.exported, pub.comment, pub.cache, pub.users], [true, true, 'Films', 'yes', {}]);
  const priv = u.shareFromCfg('docs', u.parseCfg('shareExport="e"\nshareSecurity="private"\nshareReadList="kim,tom"\nshareWriteList="lisa,tom"'));
  assert.deepEqual([priv.guest, priv.users], [false, { kim: 'ro', tom: 'rw', lisa: 'rw' }]);
  assert.equal(u.shareFromCfg('system', u.parseCfg('shareExport="-"')).exported, false);
  assert.deepEqual(u.parsePasswd('root:x:0:0:Console and webGui login account:/root:/bin/bash\nnobody:x:99:100:Unprivileged User:/:/bin/false\nlisa:x:1000:100::/:/bin/false\ntom:x:1001:100::/:/bin/false\n'), ['lisa', 'tom']);
  assert.deepEqual(u.parseUserprefs('0="plex"\n1="jellyfin"\n'), ['plex', 'jellyfin']);
});

test('a template: its fields in the app store\'s shape', () => {
  const t = u.parseTemplate(`<?xml version="1.0"?>
<Container version="2">
  <Name>Jellyfin</Name>
  <Repository>jellyfin/jellyfin</Repository>
  <Network>br0</Network>
  <MyIP>192.168.1.50</MyIP>
  <Privileged>false</Privileged>
  <WebUI>http://[IP]:[PORT:8096]/</WebUI>
  <Icon>https://example.org/jellyfin.png</Icon>
  <ExtraParams>--runtime=nvidia</ExtraParams>
  <PostArgs/>
  <Config Name="WebUI" Target="8096" Default="8096" Mode="tcp" Description="" Type="Port" Display="always" Required="false" Mask="false">8096</Config>
  <Config Name="Config" Target="/config" Default="" Mode="rw" Description="" Type="Path" Display="always" Required="true" Mask="false">/mnt/user/appdata/jellyfin</Config>
  <Config Name="Media" Target="/media" Default="" Mode="ro" Description="Films &amp; series" Type="Path" Display="always" Required="false" Mask="false">/mnt/user/media</Config>
</Container>`);
  assert.equal(t.name, 'Jellyfin');
  assert.equal(t.image, 'jellyfin/jellyfin');
  assert.equal(t.network, 'br0');
  assert.equal(t.myIp, '192.168.1.50');
  assert.equal(t.extraParams, '--runtime=nvidia');
  assert.equal(t.config.length, 3);
  assert.equal(t.config[2]['@attributes'].Description, 'Films & series');
  assert.equal(t.config[1].value, '/mnt/user/appdata/jellyfin');
  const norm = require('../lib/appstore').normConfig(t.config);
  assert.deepEqual(norm.map((c) => [c.type, c.target, c.value]), [['Port', '8096', '8096'], ['Path', '/config', '/mnt/user/appdata/jellyfin'], ['Path', '/media', '/mnt/user/media']]);
});

test('a VM from libvirt.img: memory, vCPUs, firmware, disks, system', () => {
  const v = u.parseDomain(`<domain type='kvm'>
  <name>Home Assistant</name>
  <metadata><vmtemplate xmlns="unraid" name="Linux" icon="linux.png" os="linux"/></metadata>
  <memory unit='KiB'>4194304</memory>
  <vcpu placement='static'>2</vcpu>
  <os><type arch='x86_64' machine='pc-q35-7.1'>hvm</type><loader readonly='yes' type='pflash'>/usr/share/qemu/ovmf-x64/OVMF_CODE-pure-efi.fd</loader></os>
  <devices>
    <disk type='file' device='disk'><driver name='qemu' type='qcow2'/><source file='/mnt/user/domains/Home Assistant/haos_ova-12.qcow2'/><target dev='hdc' bus='virtio'/></disk>
    <disk type='file' device='cdrom'><source file='/mnt/user/isos/x.iso'/><target dev='hda' bus='sata'/></disk>
    <interface type='bridge'><source bridge='br0'/><model type='virtio-net'/></interface>
    <hostdev mode='subsystem' type='usb'><source><vendor id='0x10c4'/></source></hostdev>
  </devices>
</domain>`);
  assert.equal(v.name, 'Home Assistant');
  assert.equal(v.memory, 4 * 1073741824);
  assert.equal(v.vcpus, 2);
  assert.equal(v.firmware, 'uefi');
  assert.equal(v.os, 'haos');
  assert.equal(v.passthrough, 1);
  assert.deepEqual(v.disks, [{ path: '/mnt/user/domains/Home Assistant/haos_ova-12.qcow2', bus: 'virtio' }]);
  const w = u.parseDomain(`<domain><name>Win</name><metadata><vmtemplate os="windows11"/></metadata><memory unit='GiB'>8</memory><vcpu>4</vcpu><os><type>hvm</type></os><devices/></domain>`);
  assert.deepEqual([w.os, w.firmware, w.memory], ['windows11', 'bios', 8 * 1073741824]);
});

test('the disks: stick, data, parity, cache pool, encrypted, the system disk left out', () => {
  const part = (name, fstype, extra = {}) => ({ name, type: 'part', fstype, uuid: fstype ? 'u-' + name : null, label: null, mountpoints: [null], ...extra });
  const disk = (name, size, rota, children, extra = {}) => ({ name, type: 'disk', size, rota, tran: 'sata', model: 'M', serial: 'S' + name, children, ...extra });
  const out = u.classify({ blockdevices: [
    disk('sda', 32e9, false, [part('sda1', 'vfat', { label: 'UNRAID' })], { tran: 'usb' }),
    disk('sdb', 2e12, true, [part('sdb1', 'xfs')]),
    disk('sdc', 2e12, true, [part('sdc1', 'xfs')]),
    disk('sdd', 2e12, true, [part('sdd1', null)]),
    disk('sde', 512e9, false, [part('sde1', 'btrfs', { uuid: 'cache-1' })]),
    disk('sdf', 512e9, false, [part('sdf1', 'btrfs', { uuid: 'cache-1' })]),
    disk('sdg', 2e12, true, [part('sdg1', 'crypto_LUKS')]),
    disk('nvme0n1', 256e9, false, [part('nvme0n1p1', 'vfat', { mountpoints: ['/boot/efi'] }), part('nvme0n1p2', 'ext4', { mountpoints: ['/'] })], { tran: 'nvme' }),
    disk('sdh', 1e12, true, [part('sdh1', null)]), // no file system, smaller than the data disks: not a parity disk
    disk('sdi', 64e9, false, [part('sdi1', 'exfat')], { tran: 'usb' }),
  ] });
  assert.deepEqual(out.map((d) => [d.name, d.role]), [
    ['sda', 'flash'], ['sdb', 'data'], ['sdc', 'data'], ['sdd', 'parity'], ['sde', 'cache'], ['sdf', 'cache'], ['sdg', 'encrypted'], ['sdh', 'other'],
  ]);
  assert.equal(out.find((d) => d.name === 'sdb').part, 'sdb1');
  assert.equal(out.find((d) => d.name === 'sdb').fs, 'xfs');
});

test('Unraid\'s paths: user shares are all disks together, cache first', () => {
  const roots = [{ kind: 'cache', dir: '/r/cache' }, { kind: 'data', dir: '/r/sdb' }, { kind: 'data', dir: '/r/sdc' }];
  const have = new Set(['/r/cache/appdata/plex', '/r/sdb/appdata/plex', '/r/sdc/media/films', '/r/sdb/media', '/r/sdc/media']);
  const ex = (p) => have.has(p);
  assert.deepEqual(u.resolveUnraid('/mnt/user/appdata/plex', roots, ex), { share: 'appdata', rest: '/plex', hits: ['/r/cache/appdata/plex', '/r/sdb/appdata/plex'] });
  assert.deepEqual(u.resolveUnraid('/mnt/cache/appdata/plex/', roots, ex).hits, ['/r/cache/appdata/plex']);
  assert.deepEqual(u.resolveUnraid('/mnt/disk2/media/films', roots, ex).hits, ['/r/sdc/media/films']);
  assert.deepEqual(u.resolveUnraid('/mnt/user/media', roots, ex), { share: 'media', rest: '', hits: ['/r/sdb/media', '/r/sdc/media'] });
  assert.equal(u.resolveUnraid('/var/run/docker.sock', roots, ex), null);
  assert.equal(u.resolveUnraid('/mnt/remotes/nas/x', roots, ex), null);
});

test('taking over disks as a pool: the checks', () => {
  const mixed = require('../lib/mixed');
  const d = (name, size, extra = {}) => ({ name, size, part: name + '1', uuid: 'u-' + name, fs: 'xfs', serial: 'S' + name, ...extra });
  const fails = (body) => { try { mixed.planAdopt(body, { names: ['tank'] }); } catch (e) { return e.message; } return null; };
  const parity = { name: 'sdd', size: 2e12, available: true };
  assert.equal(fails({ name: 'media', data: [d('sdb', 2e12), d('sdc', 1e12)], parity: [parity] }), null);
  assert.match(fails({ name: 'media', data: [d('sdb', 4e12)], parity: [parity] }), /smaller than the largest data disk/);
  assert.match(fails({ name: 'media', data: [d('sdb', 2e12, { fs: 'crypto_LUKS' })], parity: [] }), /no file system MajaOS can take over/);
  assert.match(fails({ name: 'tank', data: [d('sdb', 2e12)], parity: [] }), /already exists/);
  assert.match(fails({ name: 'media', data: [], parity: [] }), /at least one data disk/);
  const p = mixed.planAdopt({ name: 'media', data: [d('sdb', 2e12), d('sdc', 1e12)], parity: [parity] }, { names: [] });
  assert.deepEqual(p.data.map((x) => [x.mount, x.fs, x.uuid]), [['/mnt/media/disk1', 'xfs', 'u-sdb'], ['/mnt/media/disk2', 'xfs', 'u-sdc']]);
  assert.match(mixed.fstabBlock({ name: 'media', mountpoint: '/media', disks: [{ ...p.data[0], role: 'data' }] }), /UUID=u-sdb \/mnt\/media\/disk1 xfs defaults,noatime,nofail/);
});

test('over SSH: values are quoted for the remote shell, and the form is checked before connecting', async () => {
  assert.equal(u.shq("Home Assistant"), "'Home Assistant'");
  assert.equal(u.shq("it's"), "'it'\\''s'");
  const fails = async (body) => { try { await u.connect(body); } catch (e) { return e.message; } return null; };
  assert.match(await fails({ host: 'bad host;rm', password: 'x' }), /address of your Unraid server/);
  assert.match(await fails({ host: 'tower.local', user: 'Root!', password: 'x' }), /user name/);
  assert.match(await fails({ host: 'tower.local', password: '' }), /password/);
  assert.match(await fails({ host: 'tower.local', port: 70000, password: 'x' }), /port/);
});

test('over SSH: the scan reads the stick\'s files, Docker and libvirt of a running server', async () => {
  // A fake ssh that answers like an Unraid server (and refuses a wrong password).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unraid-ssh-'));
  const fx = path.join(tmp, 'boot');
  fs.mkdirSync(path.join(fx, 'config', 'shares'), { recursive: true });
  fs.mkdirSync(path.join(fx, 'config', 'plugins', 'dockerMan', 'templates-user'), { recursive: true });
  fs.writeFileSync(path.join(fx, 'config', 'ident.cfg'), 'NAME="Tower"\n');
  fs.writeFileSync(path.join(fx, 'changes.txt'), '# Version 6.12.13 2024-08-21\n');
  fs.writeFileSync(path.join(fx, 'config', 'shares', 'media.cfg'), 'shareExport="e"\nshareSecurity="public"\n');
  fs.writeFileSync(path.join(fx, 'config', 'passwd'), 'root:x:0:0::/root:/bin/bash\nlisa:x:1000:100::/:/bin/false\n');
  fs.writeFileSync(path.join(fx, 'config', 'plugins', 'dockerMan', 'templates-user', 'my-sonarr.xml'),
    '<?xml version="1.0"?><Container><Name>sonarr</Name><Repository>lscr.io/linuxserver/sonarr</Repository><Network>bridge</Network>' +
    '<Config Name="Config" Target="/config" Type="Path" Mode="rw">/mnt/user/appdata/sonarr</Config>' +
    '<Config Name="TV" Target="/tv" Type="Path" Mode="rw">/mnt/user/media/tv</Config></Container>');
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'ssh'), `#!/usr/bin/env node
const cmd = process.argv[process.argv.length - 1];
if (process.env.MAJAOS_SSH_PW !== 'secret') { process.stderr.write('root@tower: Permission denied (password).\\n'); process.exit(255); }
const { execFileSync } = require('child_process');
if (/unraid-version/.test(cmd)) console.log('version="6.12.13"');
else if (/^cd \\/boot && tar/.test(cmd)) process.stdout.write(execFileSync('tar', ['-cf', '-', '-C', ${JSON.stringify(fx)}, 'config', 'changes.txt']).toString('base64'));
else if (/^docker ps/.test(cmd)) console.log('sonarr\\trunning');
else if (/^du -sb/.test(cmd)) console.log('312000000\\t/mnt/user/appdata/sonarr');
else if (/^virsh list/.test(cmd)) console.log('Home Assistant\\n');
else if (/^virsh dumpxml/.test(cmd)) console.log("<domain><name>Home Assistant</name><memory unit='KiB'>2097152</memory><vcpu>2</vcpu><os><loader>/usr/share/qemu/ovmf-x64/OVMF_CODE-pure-efi.fd</loader></os><devices><disk device='disk'><source file='/mnt/user/domains/Home Assistant/haos.qcow2'/><target bus='virtio'/></disk></devices></domain>");
else if (/^virsh domstate/.test(cmd)) console.log('running');
else if (/^stat -c/.test(cmd)) console.log('34359738368');
`, { mode: 0o755 });
  process.env.PATH = bin + path.delimiter + process.env.PATH;
  process.env.UNRAID_MOUNT_DIR = path.join(tmp, 'run');
  delete require.cache[require.resolve('../lib/unraid')];
  const v = require('../lib/unraid');
  await assert.rejects(v.connect({ host: '192.168.1.10', password: 'wrong' }), /password is wrong/);
  const r = await v.connect({ host: '192.168.1.10', password: 'secret' });
  assert.equal(r.mode, 'ssh');
  assert.equal(r.name, 'Tower');
  assert.equal(r.version, '6.12.13');
  assert.deepEqual(r.users, ['lisa']);
  assert.deepEqual(r.shares.map((x) => [x.name, x.guest]), [['media', true]]);
  assert.deepEqual(r.apps.map((a) => [a.name, a.installed, a.state, a.dataSize, a.shares]), [['sonarr', true, 'running', 312000000, ['media']]]);
  assert.deepEqual(r.vms.map((x) => [x.name, x.state, x.vcpus, x.firmware, x.os, x.disks[0].size]), [['Home Assistant', 'running', 2, 'uefi', 'haos', 34359738368]]);
  await v.close();
  assert.equal(fs.existsSync(path.join(tmp, 'run', 'ssh')), false); // the password script and the copied config are gone
});

test('a taken-over app no longer starts on Unraid: its line leaves unraid-autostart, the others stay', () => {
  const cmd = u.noAutostartCommand("plex's");
  assert.match(cmd, /awk -v n='plex'\\''s' '\$1 != n'/);
  assert.match(cmd, /docker update --restart=no 'plex'\\''s'/);
  // Run it for real against a copy of the file, with a fake docker on the PATH.
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ur-auto-'));
  const file = path.join(dir, 'unraid-autostart');
  fs.writeFileSync(file, 'jellyfin\nplex 30\nplexify\nhomeassistant 10\n');
  fs.writeFileSync(path.join(dir, 'docker'), '#!/bin/sh\necho "$@" > "$(dirname "$0")/docker.args"\n', { mode: 0o755 });
  const local = u.noAutostartCommand('plex').replace('/var/lib/docker/unraid-autostart', file);
  execFileSync('sh', ['-c', local], { env: { ...process.env, PATH: dir + ':' + process.env.PATH } });
  assert.equal(fs.readFileSync(file, 'utf8'), 'jellyfin\nplexify\nhomeassistant 10\n');
  assert.equal(fs.existsSync(file + '.majaos'), false);
  assert.equal(fs.readFileSync(path.join(dir, 'docker.args'), 'utf8').trim(), 'update --restart=no plex');
  fs.rmSync(dir, { recursive: true });
});

test('a port that is taken here moves to a free one; a range moves as a whole', () => {
  const { movePorts } = require('../lib/appstore');
  const field = (key, value, mode = 'tcp') => ({ key, name: key, type: 'Port', target: value, value, mode });
  const taken = [{ port: 8443, type: 'TCP', app: 'unifi-os-server' }, { port: 8444, type: 'TCP', app: 'unifi-os-server' },
    { port: 19140, type: 'UDP', app: 'another program on this server' }];
  const r = movePorts([field('web', '8443'), field('api', '8000'), field('bedrock', '19132-19232', 'udp'), { key: 'TZ', type: 'Variable', value: 'x' }], taken);
  assert.deepEqual(r.moved.map((m) => [m.from, m.to, m.protocol, m.app]), [
    ['8443', '8445', 'tcp', 'unifi-os-server'],
    ['19132-19232', '19141-19241', 'udp', 'another program on this server'],
  ]);
  assert.equal(r.fields[0].value, '8445');
  assert.equal(r.fields[0].target, '8443', 'the app keeps its own port inside the container');
  assert.equal(r.fields[1].value, '8000');
  // A field for TCP and UDP checks both, and two fields of the same app don't get the same port.
  const both = movePorts([field('a', '9000', 'tcp,udp'), field('b', '9001')], [{ port: 9000, type: 'UDP', app: 'x' }]);
  assert.deepEqual(both.moved.map((m) => [m.from, m.to]), [['9000', '9001'], ['9001', '9002']]);
});

test('the ports programs listen on come from /proc/net; Docker\'s reason replaces "exit code 1"', async () => {
  const { listeningPorts, composeFailure } = require('../lib/appstore');
  const files = {
    '/proc/net/tcp': '  sl  local_address rem_address   st\n   0: 00000000:20FB 00000000:0000 0A 0\n   1: 0100007F:1F90 0A00010A:C350 01 0\n',
    '/proc/net/tcp6': '  sl  local_address rem_address   st\n   0: 00000000000000000000000000000000:0016 00000000000000000000000000000000:0000 0A 0\n',
    '/proc/net/udp': '  sl  local_address rem_address   st\n   0: 00000000:14E9 00000000:0000 07 0\n',
    '/proc/net/udp6': '',
  };
  const ports = listeningPorts((f) => files[f] || '');
  assert.deepEqual(ports.map((p) => p.port + '/' + p.type), ['8443/TCP', '22/TCP', '5353/UDP']);
  const lines = ['Container binhex-crafty-4  Creating', 'Container binhex-crafty-4  Starting',
    'Error response from daemon: failed to set up container networking: driver failed programming external connectivity on endpoint binhex-crafty-4 (abc): Bind for 0.0.0.0:8443 failed: port is already allocated'];
  assert.equal(await composeFailure(lines, 'x', [{ port: 8443, type: 'TCP', app: 'unifi-os-server' }]), 'Port 8443 is already used by unifi-os-server. Choose another port.');
  assert.equal(await composeFailure(['pulling', 'Error response from daemon: manifest unknown'], 'fallback', []), 'manifest unknown');
  assert.equal(await composeFailure(['all fine'], 'docker compose up -d stopped with exit code 1.', []), 'docker compose up -d stopped with exit code 1.');
});

test('the wizard knows beforehand which ports of an app are taken here', () => {
  const t = u.parseTemplate(`<?xml version="1.0"?><Container version="2"><Name>binhex-crafty-4</Name><Repository>binhex/arch-crafty-4</Repository><Network>bridge</Network>
    <Config Name="Host Port 2" Target="8443" Default="8443" Mode="tcp" Type="Port" Required="true">8443</Config>
    <Config Name="Host Port 1" Target="8000" Default="8000" Mode="tcp" Type="Port" Required="true">8000</Config></Container>`);
  const taken = [{ port: 8443, type: 'TCP', app: 'unifi-os-server' }];
  const plan = u.portPlan(t, 'binhex-crafty-4', taken);
  assert.deepEqual(plan.moved.map(({ from, to, protocol, app }) => ({ from, to, protocol, app })), [{ from: '8443', to: '8444', protocol: 'tcp', app: 'unifi-os-server' }]);
  assert.deepEqual(plan.stuck, []);
  assert.ok(plan.moved[0].key, 'the wizard needs the field to change it');
  assert.deepEqual(plan.all.map((f) => f.value), ['8443', '8000']);
  const host = { ...t, network: 'host' };
  assert.deepEqual(u.portPlan(host, 'binhex-crafty-4', taken), { moved: [], stuck: [{ port: '8443', app: 'unifi-os-server' }] });
});

test('a port the user chose in the wizard is used when it is free, and refused when it is taken', () => {
  const { movePorts } = require('../lib/appstore');
  const field = (key, value, mode = 'tcp') => ({ key, name: key, type: 'Port', target: value, value, mode });
  const taken = [{ port: 8443, type: 'TCP', app: 'unifi-os-server' }, { port: 8444, type: 'TCP', app: 'unifi-os-server' }, { port: 9443, type: 'TCP', app: 'portainer' }];
  // Chosen: 8450 instead of 8445. The other taken port still moves by itself, around the chosen one.
  const r = movePorts([field('web', '8443'), field('api', '8444')], taken, { web: '8450' });
  assert.deepEqual(r.clash, []);
  assert.deepEqual(r.moved.map((m) => [m.key, m.from, m.to, !!m.chosen]), [['web', '8443', '8450', true], ['api', '8444', '8445', false]]);
  assert.equal(r.fields[0].value, '8450');
  assert.equal(r.fields[0].chosen, undefined, 'no marker ends up in the compose file');
  const r2 = movePorts([field('web', '8443'), field('api', '8000')], taken, { api: '8445', web: '8445' });
  assert.equal(r2.moved.find((m) => m.key === 'web').to, '8445');
  assert.deepEqual(r2.clash.map((c) => [c.key, c.app]), [['api', 'this app']], 'two fields can\'t get the same port');
  assert.deepEqual(movePorts([field('web', '8443')], taken, { web: '9443' }).clash.map((c) => c.app), ['portainer']);
  assert.deepEqual(movePorts([field('web', '8443')], taken, { web: '70000' }).clash.map((c) => c.app), [null]);
  assert.deepEqual(movePorts([field('mc', '25565-25566')], [], { mc: '25570' }).clash.map((c) => c.port), ['25570'], 'a range keeps its length');
  assert.deepEqual(u.chosenPorts({ ports: { web: ' 8450 ', bad: '80; rm', x: '1-2' } }), { web: '8450', x: '1-2' });
});

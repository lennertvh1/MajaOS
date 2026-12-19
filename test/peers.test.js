'use strict';
/* Linking MajaOS servers (lib/peers.js) and backups to them (lib/peerbackup.js): the pairing proof, the checks on what
   another server may run here, and the plans for zfs send. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-peers-'));
process.env.DATA_DIR = DATA;
const peers = require('../lib/peers');
const pb = require('../lib/peerbackup');

// A CA like lib/tls.js makes (EC P-256), in a folder of its own.
function makeCa(dir) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('openssl', ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', path.join(dir, 'ca.key')]);
  execFileSync('openssl', ['req', '-new', '-x509', '-key', path.join(dir, 'ca.key'), '-out', path.join(dir, 'ca.crt'), '-days', '30', '-subj', '/CN=test'], { stdio: 'ignore' });
  return fs.readFileSync(path.join(dir, 'ca.crt'), 'utf8');
}

test('peers: addresses become https://host[:port]', () => {
  assert.equal(peers.normalizeAddress('192.168.1.20'), 'https://192.168.1.20');
  assert.equal(peers.normalizeAddress('freddy.local:8443'), 'https://freddy.local:8443');
  assert.equal(peers.normalizeAddress('http://freddy.local/'), 'https://freddy.local');
  assert.equal(peers.normalizeAddress('https://freddy.local:443'), 'https://freddy.local');
  assert.throws(() => peers.normalizeAddress(''), /address/);
  assert.throws(() => peers.normalizeAddress('https://x/y?z'), /isn't an address/);
  assert.equal(peers.folderFor('Freddy NAS', ['freddy-nas']), 'freddy-nas-2');
});

test('peers: pairing needs the code, bound to both certificates', () => {
  const mine = makeCa(path.join(DATA, 'tls'));
  const theirs = makeCa(path.join(DATA, 'other'));
  const fpMine = peers.fingerprint(mine), fpTheirs = peers.fingerprint(theirs);
  assert.match(fpMine, /^[a-f0-9]{64}$/);
  const { code } = peers.newCode();
  const raw = code.replace('-', '');
  const token = 'a'.repeat(64);
  const from = { id: '0123456789abcdef', name: 'other', port: 8443, ca: theirs };
  // The wrong code, or the right code over another certificate (someone in between): refused.
  assert.throws(() => peers.acceptPairing({ proof: peers.hmac('WRONGCOD', peers.proofText(fpMine, fpTheirs)), token, from }, '10.0.0.9'), /wrong or has expired/);
  assert.throws(() => peers.acceptPairing({ proof: peers.hmac(raw, peers.proofText(fpTheirs, fpTheirs)), token, from }, '10.0.0.9'), /wrong or has expired/);
  const ok = peers.acceptPairing({ proof: peers.hmac(raw, peers.proofText(fpMine, fpTheirs)), token, from }, '::ffff:10.0.0.9');
  assert.equal(ok.proof, peers.hmac(raw, 'majaos-pair-ok|' + fpTheirs + '|' + ok.token));
  const p = peers.find('0123456789abcdef');
  assert.equal(p.address, 'https://10.0.0.9:8443');
  assert.equal(p.token, token);
  assert.equal(p.folder, 'other');
  // A code is used once.
  assert.throws(() => peers.acceptPairing({ proof: peers.hmac(raw, peers.proofText(fpMine, fpTheirs)), token, from }, '10.0.0.9'), /wrong or has expired/);
  // The other server then calls with the token it got back: only over https, only with the right token.
  const req = (tok, encrypted = true) => ({ socket: { encrypted }, headers: { 'x-majaos-peer': '0123456789abcdef', authorization: 'Bearer ' + tok } });
  assert.equal(peers.authPeer(req(ok.token)).id, '0123456789abcdef');
  assert.equal(peers.authPeer(req(ok.token, false)), null);
  assert.equal(peers.authPeer(req('b'.repeat(64))), null);
});

test('peers: 10 wrong codes block that address for a while', () => {
  const theirs = fs.readFileSync(path.join(DATA, 'other', 'ca.crt'), 'utf8');
  const from = { id: 'fedcba9876543210', name: 'x', ca: theirs };
  for (let i = 0; i < 10; i++) assert.throws(() => peers.acceptPairing({ proof: 'x', token: 'c'.repeat(64), from }, '10.0.0.66'));
  assert.throws(() => peers.acceptPairing({ proof: 'x', token: 'c'.repeat(64), from }, '10.0.0.66'), /Too many wrong codes/);
});

test('peers: rsync may only run inside the folder of that server', () => {
  const root = '/tank/backups/servers/freddy';
  const ok = peers.checkRsync(['--server', '-logDtprHAXe.iLsfxCIvu', '--numeric-ids', '--delete', '--partial', '.', 'folders-1a2b3c4d/Photos/'], root);
  assert.equal(ok.at(-1), '/tank/backups/servers/freddy/folders-1a2b3c4d/Photos/');
  // Reading back (restore) from a snapshot of its own folder.
  const back = peers.checkRsync(['--server', '--sender', '-logDtpre.iLsfxCIvu', '.', 'folders-1a2b3c4d/.zfs/snapshot/majaos-2026-12-19_030000/Photos/'], root);
  assert.match(back.at(-1), /\.zfs\/snapshot\/majaos-2026-12-19_030000\/Photos\/$/);
  assert.throws(() => peers.checkRsync(['--server', '-logDtpr', '.', '../other/x'], root), /isn't allowed/);
  assert.equal(peers.checkRsync(['--server', '-logDtpr', '.', '/etc/'], root).at(-1), root + '/etc/'); // a leading / stays inside its folder
  assert.throws(() => peers.checkRsync(['--server', '-logDtpr', '.', ''], root), /isn't allowed/);
  assert.throws(() => peers.checkRsync(['--server', '-logDtprK', '.', 'x/'], root), /isn't allowed here/);
  assert.throws(() => peers.checkRsync(['--server', '--temp-dir=/tmp', '-logDtpr', '.', 'x/'], root), /isn't allowed here/);
  assert.throws(() => peers.checkRsync(['--daemon', '.', 'x/'], root), /Only rsync --server/);
  assert.throws(() => peers.checkRsync(['--server', '-r', '.', 'a/', 'b/'], root), /more than one destination/);
});

test('peers: the dataset that keeps another server\'s dataset', () => {
  const root = { dataset: 'tank/backups/servers/freddy' };
  assert.equal(peers.zfsTarget(root, 'fast/appdata'), 'tank/backups/servers/freddy/fast_appdata');
  assert.throws(() => peers.zfsTarget(root, 'fast/../x'), /isn't a dataset name/);
  assert.throws(() => peers.zfsTarget(root, 'a b'), /isn't a dataset name/);
  assert.throws(() => peers.zfsTarget({ dataset: null }, 'fast/appdata'), /without ZFS/);
  assert.throws(() => peers.inside('/r', 'a/../../etc'), /isn't allowed/);
  assert.equal(peers.inside('/r', 'a/b'), '/r/a/b');
});

test('peerbackup: zfs send sends what changed since the last version both have', () => {
  const first = pb.sendPlan({ ds: 'fast/appdata', snap: 'majaos-1a2b3c4d-2026-12-19_030000', local: ['GMT-x', 'majaos-1a2b3c4d-2026-12-19_030000'], remote: [], recursive: false });
  assert.deepEqual(first.args, ['send', '-c', 'fast/appdata@majaos-1a2b3c4d-2026-12-19_030000']);
  assert.equal(first.full, true);
  const next = pb.sendPlan({ ds: 'fast/appdata', snap: 'majaos-1a2b3c4d-2026-12-20_030000', local: ['majaos-1a2b3c4d-2026-12-18_030000', 'majaos-1a2b3c4d-2026-12-19_030000', 'majaos-1a2b3c4d-2026-12-20_030000'],
    remote: ['majaos-1a2b3c4d-2026-12-18_030000', 'majaos-1a2b3c4d-2026-12-19_030000'], recursive: true });
  assert.deepEqual(next.args, ['send', '-c', '-R', '-i', '@majaos-1a2b3c4d-2026-12-19_030000', 'fast/appdata@majaos-1a2b3c4d-2026-12-20_030000']);
  assert.equal(pb.parseSendSize('incremental\tmajaos-a\tfast/appdata@majaos-b\t1234\nsize\t1234\n'), 1234);
  assert.equal(pb.parseSendSize(''), null);
  assert.deepEqual(pb.folderNames(['/tank/photos', '/fast/photos', '/tank/Média docs']), ['photos', 'photos-2', 'M_dia docs']);
});

test('peerbackup: a task names a linked server and what it sends', () => {
  const ctx = { datasets: [{ name: 'fast', mountpoint: '/fast' }, { name: 'fast/appdata', mountpoint: '/fast/appdata' }], mounts: [{ name: 'tank', mountpoint: '/tank' }], peerIds: ['0123456789abcdef'] };
  const z = pb.validateJob({ name: 'Apps', peer: '0123456789abcdef', kind: 'zfs', datasets: ['fast', 'fast/appdata'], recursive: true, keep: 10, schedule: { every: 'daily', time: '02:00' } }, ctx);
  assert.deepEqual(z.datasets, ['fast']);
  assert.equal(z.keep, 10);
  assert.throws(() => pb.validateJob({ name: 'x', peer: 'nope', kind: 'zfs', datasets: ['fast'] }, ctx), /Link it first/);
  assert.throws(() => pb.validateJob({ name: 'x', peer: '0123456789abcdef', kind: 'zfs', datasets: ['tank/x'] }, ctx), /doesn't exist/);
  const f = pb.validateJob({ name: 'Photos', peer: '0123456789abcdef', kind: 'folders', folders: ['/tank/photos/'] }, ctx);
  assert.deepEqual(f.folders, ['/tank/photos']);
  assert.throws(() => pb.validateJob({ name: 'x', peer: '0123456789abcdef', kind: 'folders', folders: ['/etc'] }, ctx), /pools/);
});

'use strict';
/* The encrypted store for backups to another server (lib/vault.js): sealing, the recovery key, the frames over a real
   connection, and the plans of lib/peerbackup.js that decide what to send and what to keep. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Writable } = require('node:stream');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-vault-'));
process.env.DATA_DIR = DATA;
const vault = require('../lib/vault');
vault.DATA_DIR = DATA;
const pb = require('../lib/peerbackup');

async function sealed(name, buf, k) { return vault.sealBuffer(name, buf, k); }

test('vault: what goes in comes out, for any size', async () => {
  for (const n of [0, 1, 1000, vault.CHUNK - 1, vault.CHUNK, vault.CHUNK + 1, 3 * vault.CHUNK, 3 * vault.CHUNK + 17]) {
    const plain = crypto.randomBytes(n);
    const box = await sealed('b-x', plain);
    assert.ok(!box.includes(plain.subarray(0, Math.min(32, n))) || n < 8, 'the plain text is not in the object');
    assert.deepEqual(await vault.openBuffer('b-x', box), plain, `size ${n}`);
  }
});

test('vault: a changed, shortened, swapped or other-key object doesn\'t open', async () => {
  const plain = crypto.randomBytes(2 * vault.CHUNK + 100);
  const box = await sealed('b-one', plain);
  const flip = Buffer.from(box); flip[40] ^= 1;
  await assert.rejects(vault.openBuffer('b-one', flip), /damaged or was changed/);
  // Cut off after the first chunk: that chunk isn't marked as the last one.
  await assert.rejects(vault.openBuffer('b-one', box.subarray(0, 28 + vault.CHUNK + 16)), /damaged or was changed/);
  await assert.rejects(vault.openBuffer('b-one', box.subarray(0, 20)), /empty or damaged/);
  // The same bytes under another name (the other server swapping two objects).
  await assert.rejects(vault.openBuffer('b-two', box), /damaged or was changed/);
  await assert.rejects(vault.openBuffer('b-one', box, crypto.randomBytes(32)), /made with another key/);
  await assert.rejects(vault.openBuffer('b-one', Buffer.from('not an object at all, just text here')), /isn't an encrypted backup/);
  assert.deepEqual(await vault.openJson('catalog', await vault.sealJson('catalog', { a: [1, 'x'] })), { a: [1, 'x'] });
});

test('vault: the recovery key gives the key back, and catches typing errors', () => {
  const k = vault.key();
  assert.equal(k.length, 32);
  assert.equal((fs.statSync(path.join(DATA, 'peers-key')).mode & 0o777), 0o600);
  const text = vault.recoveryText(k);
  assert.match(text, /^([A-Z2-7]{4}-){13}[A-Z2-7]{4}$/);
  assert.deepEqual(vault.parseRecovery(text), k);
  assert.deepEqual(vault.parseRecovery(' ' + text.toLowerCase().replace(/-/g, ' ') + ' '), k);
  const typo = text.slice(0, 5) + (text[5] === 'A' ? 'B' : 'A') + text.slice(6);
  assert.throws(() => vault.parseRecovery(typo), /typing error/);
  assert.throws(() => vault.parseRecovery('ABCD-EFGH'), /56 letters/);
  // Using a recovery key: the old key is kept next to it.
  const other = crypto.randomBytes(32);
  vault.setKey(other);
  assert.deepEqual(vault.key(), other);
  assert.ok(fs.readdirSync(DATA).some((f) => f.startsWith('peers-key.before-')));
  vault.setKey(k);
  assert.match(vault.fingerprint(), /^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
});

// Two ends of a real TCP connection: the "other server" runs vault.receive / vault.give in `dir`.
function fakePeers(dir) {
  const results = new Map();
  let n = 0;
  const server = net.createServer();
  const api = {
    server,
    openPipe: (peer, spec) => new Promise((resolve) => {
      const id = String(++n);
      server.once('connection', (sock) => {
        const work = spec.cmd === 'vault-put' ? vault.receive(sock, path.join(dir, spec.task), 'Test') : vault.give(sock, path.join(dir, spec.task));
        work.then((count) => { results.set(id, { code: 0, stderr: '', count }); sock.end(); }, (e) => { results.set(id, { code: 1, stderr: e.message }); sock.destroy(); });
      });
      const sock = net.connect(server.address().port, '127.0.0.1', () => resolve({ socket: sock, id }));
    }),
    pipeResult: async (peer, id) => { for (let i = 0; i < 50 && !results.has(id); i++) await new Promise((r) => setTimeout(r, 20)); return results.get(id); },
    call: async (peer, method, p, body) => {
      if (p.startsWith('/api/peer/vault/list')) return { objects: vault.listObjects(path.join(dir, new URL('http://x' + p).searchParams.get('task'))) };
      if (p === '/api/peer/vault/remove') { for (const x of body.names) fs.rmSync(path.join(dir, body.task, x), { force: true }); return { removed: body.names.length }; }
      throw new Error('not here: ' + p);
    },
  };
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res(api)));
}
const collect = (into) => new Writable({ write(c, e, cb) { into.push(c); cb(); } });

test('vault: objects travel encrypted over the connection and come back', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-vault-there-'));
  const api = await fakePeers(dir);
  try {
    const store = new vault.Store({ name: 'Freddy' }, 'f-1a2b3c4d', api);
    const big = crypto.randomBytes(5 * 1024 * 1024 + 123);
    const w = await store.writer();
    await w.add('b-big', Readable.from([big.subarray(0, 1000), big.subarray(1000)]));
    await w.add('b-small', Buffer.from('hello'));
    await w.add('b-empty', Buffer.alloc(0));
    await w.addJson('catalog', { versions: [1, 2] });
    const sent = await w.close();
    assert.deepEqual(sent.names, ['b-big', 'b-small', 'b-empty', 'catalog']);
    // There: only sealed objects, no temporary files, nothing readable.
    const there = fs.readdirSync(path.join(dir, 'f-1a2b3c4d')).sort();
    assert.deepEqual(there, ['b-big', 'b-empty', 'b-small', 'catalog']);
    assert.ok(!fs.readFileSync(path.join(dir, 'f-1a2b3c4d', 'b-small')).includes(Buffer.from('hello')));
    // Back, in the order asked; a missing one says so.
    const got = {};
    await store.get(['b-small', 'b-nope', 'b-big', 'b-empty'], async (name, ok) => { if (!ok) { got[name] = null; return null; } got[name] = []; return collect(got[name]); });
    assert.equal(Buffer.concat(got['b-small']).toString(), 'hello');
    assert.equal(got['b-nope'], null);
    assert.ok(Buffer.concat(got['b-big']).equals(big));
    assert.equal(Buffer.concat(got['b-empty']).length, 0);
    assert.deepEqual(await store.getJson('catalog'), { versions: [1, 2] });
    assert.equal(await store.getJson('b-nope'), null);
    assert.deepEqual((await store.list()).map((o) => o.name).sort(), there);
    await store.remove(['b-big', '../escape']);
    assert.ok(!fs.existsSync(path.join(dir, 'f-1a2b3c4d', 'b-big')));
    // A name that could leave the folder is refused before anything is sent.
    const w2 = await store.writer();
    await assert.rejects(w2.add('../x', Buffer.from('x')), /Wrong object name/);
    w2.abort();
  } finally { api.server.close(); }
});

test('vault: a full disk there says which space is full', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-vault-full-'));
  const api = await fakePeers(dir);
  const orig = fs.createWriteStream;
  fs.createWriteStream = (f, o) => { const s = orig(f, o); const no = (c, e, cb) => (cb || e)(Object.assign(new Error('quota'), { code: 'EDQUOT' })); s._write = no; s._writev = no; return s; };
  try {
    const store = new vault.Store({ name: 'Freddy' }, 'z-1a2b3c4d', api);
    const w = await store.writer();
    await w.add('z-x', Buffer.from('data')).catch(() => {});
    await assert.rejects(w.close(), /space for the backups of Test is full/);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'z-1a2b3c4d')), []); // the half object is gone
  } finally { fs.createWriteStream = orig; api.server.close(); }
});

test('peerbackup: versions of a dataset form chains, and only whole old chains go', () => {
  const it = (snap) => ({ snap, obj: 'z-' + snap });
  // keep 3: a chain holds at most 3; a chain goes only when 3 versions are left without it.
  const entry = { chains: [{ id: 'a', items: [it('1'), it('2'), it('3')] }] };
  assert.deepEqual(pb.nextLink(entry, ['3'], 3), { chain: null, base: null }); // full: the chain is full
  assert.equal(pb.nextLink({ chains: [{ id: 'a', items: [it('1')] }] }, ['1'], 3).base, '1');
  assert.deepEqual(pb.nextLink({ chains: [{ id: 'a', items: [it('1')] }] }, [], 3), { chain: null, base: null }); // the snapshot here is gone
  const chains = [{ id: 'a', items: [it('1'), it('2'), it('3')] }, { id: 'b', items: [it('4'), it('5')] }];
  assert.deepEqual(pb.chainsToDrop(chains, 3), []);
  chains[1].items.push(it('6'));
  assert.deepEqual(pb.chainsToDrop(chains, 3).map((c) => c.id), ['a']);
  assert.deepEqual(pb.chainsToDrop([chains[1]], 1), []); // the newest chain never goes
  assert.deepEqual(pb.chainTo(chains, '5').map((i) => i.snap), ['4', '5']);
  assert.equal(pb.chainTo(chains, '9'), null);
  assert.equal(pb.allEncrypted('tank/x\taes-256-gcm\ntank/x/y\taes-256-gcm\n'), true);
  assert.equal(pb.allEncrypted('tank/x\taes-256-gcm\ntank/x/y\toff\n'), false);
  assert.equal(pb.allEncrypted(''), false);
});

test('peerbackup: only new or changed files are sent again', () => {
  const prev = [{ p: 'Photos/a.jpg', t: 'f', s: 10, mt: 1, b: 'b-a' }, { p: 'Photos/b.jpg', t: 'f', s: 20, mt: 1, b: 'b-b' }];
  const now = [{ p: 'Photos', t: 'd' }, { p: 'Photos/a.jpg', t: 'f', s: 10, mt: 1 }, { p: 'Photos/b.jpg', t: 'f', s: 21, mt: 2 }, { p: 'Photos/c.jpg', t: 'f', s: 5, mt: 3 }];
  const send = pb.planFiles(now, prev);
  assert.deepEqual(send.map((e) => e.p), ['Photos/b.jpg', 'Photos/c.jpg']);
  assert.equal(now[1].b, 'b-a'); // taken over
  assert.equal(pb.planFiles(now.map((e) => ({ ...e, b: undefined })), null).length, 3);
  assert.equal(pb.safeRel('Photos/2026/a.jpg'), '2026/a.jpg');
  assert.equal(pb.safeRel('Photos'), '');
  assert.equal(pb.safeRel('Photos/../etc/passwd'), null);
  assert.equal(pb.safeRel('Photos//x'), null);
});

test('peerbackup: folders go encrypted file by file, the second time only what changed, and come back whole', async () => {
  const peers = require('../lib/peers');
  const paths = require('../lib/paths');
  const there = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-vault-peer-'));
  const pool = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-vault-pool-'));
  const src = path.join(pool, 'photos');
  fs.mkdirSync(path.join(src, '2026'), { recursive: true });
  fs.writeFileSync(path.join(src, 'a.txt'), 'first file');
  fs.writeFileSync(path.join(src, '2026', 'b.bin'), crypto.randomBytes(300000));
  fs.symlinkSync('a.txt', path.join(src, 'link'));
  fs.chmodSync(path.join(src, 'a.txt'), 0o640);
  const api = await fakePeers(there);
  const peer = { id: '0123456789abcdef', name: 'Freddy', address: 'https://x' };
  const saved = { find: peers.find, need: peers.need, call: peers.call, openPipe: peers.openPipe, pipeResult: peers.pipeResult, datasets: paths.datasets };
  Object.assign(peers, { find: () => peer, need: () => peer, openPipe: api.openPipe, pipeResult: api.pipeResult,
    call: async (pe, m, p, b) => (p === '/api/peer/space' ? { quota: 0, free: 1e12 } : api.call(pe, m, p, b)) });
  paths.datasets = async () => [{ name: 'pool', mountpoint: pool }];
  const waitDone = async (id) => { for (let i = 0; i < 300; i++) { const l = pb.jobLog(id); if (!l.running && l.last) return l; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never ended'); };
  try {
    fs.writeFileSync(path.join(DATA, 'peerbackup.json'), JSON.stringify({ jobs: [{ id: 'aabbccdd', name: 'Photos', peer: peer.id, kind: 'folders', datasets: [], folders: [src], keep: 2, schedule: { every: 'manual' }, created: Date.now(), history: [] }] }));
    await pb.startRun('aabbccdd');
    let l = await waitDone('aabbccdd');
    assert.equal(l.last.state, 'ok', JSON.stringify(l.lines));
    const objs1 = fs.readdirSync(path.join(there, 'f-aabbccdd'));
    assert.equal(objs1.filter((n) => n.startsWith('b-')).length, 2);
    for (const n of objs1) assert.ok(!fs.readFileSync(path.join(there, 'f-aabbccdd', n)).includes(Buffer.from('first file')));
    // Second run, one file changed: one object more, the rest taken over.
    await new Promise((r) => setTimeout(r, 1100));
    fs.writeFileSync(path.join(src, 'a.txt'), 'second version, longer');
    await pb.startRun('aabbccdd');
    l = await waitDone('aabbccdd');
    assert.equal(l.last.state, 'ok', JSON.stringify(l.lines));
    assert.ok(l.lines.some((x) => /1 new or changed/.test(x.text)), JSON.stringify(l.lines));
    const v = await pb.versions('aabbccdd');
    assert.equal(v.versions.length, 2);
    assert.equal(v.folders[0].there, true);
    // The first version back: the old a.txt, the big file, the link, the mode.
    const target = path.join(pool, 'restored');
    await pb.restore('aabbccdd', { folder: src, version: v.versions[1].name, target });
    l = await waitDone('aabbccdd');
    assert.equal(l.last.state, 'ok', JSON.stringify(l.lines));
    assert.equal(fs.readFileSync(path.join(target, 'a.txt'), 'utf8'), 'first file');
    assert.ok(fs.readFileSync(path.join(target, '2026', 'b.bin')).equals(fs.readFileSync(path.join(src, '2026', 'b.bin'))));
    assert.equal(fs.readlinkSync(path.join(target, 'link')), 'a.txt');
    assert.equal(fs.statSync(path.join(target, 'a.txt')).mode & 0o777, 0o640);
    // keep 2: a third run drops the first version, and the object only it used.
    await new Promise((r) => setTimeout(r, 1100));
    fs.writeFileSync(path.join(src, 'a.txt'), 'third');
    await pb.startRun('aabbccdd');
    l = await waitDone('aabbccdd');
    assert.equal(l.last.state, 'ok', JSON.stringify(l.lines));
    const objs3 = fs.readdirSync(path.join(there, 'f-aabbccdd'));
    assert.equal(objs3.filter((n) => n.startsWith('i-')).length, 2);
    assert.equal(objs3.filter((n) => n.startsWith('b-')).length, 3); // b.bin, a.txt v2 and v3
    // With another key nothing opens: the catalog says so.
    vault.setKey(crypto.randomBytes(32));
    await assert.rejects(pb.versions('aabbccdd'), /another key/);
  } finally {
    Object.assign(peers, { find: saved.find, need: saved.need, call: saved.call, openPipe: saved.openPipe, pipeResult: saved.pipeResult });
    paths.datasets = saved.datasets;
    api.server.close();
  }
});

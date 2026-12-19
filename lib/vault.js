'use strict';
/*
 * The encrypted store for backups to another MajaOS server (lib/peerbackup.js, lib/sysbackup.js target 'peer').
 * Everything is encrypted HERE, before it leaves, with a key only this server has (DATA_DIR/peers-key, 0600): the
 * other server keeps objects it can't read, under <its backups folder for this server>/vault/<task>/<object>.
 *
 * The key: 32 random bytes, made the first time. The recovery key is the same 32 bytes in base32 with a checksum,
 * in groups of four (XXXX-XXXX-…, 14 groups). With it a reinstalled server can read its backups again.
 *
 * An object: "MJV1" + key id (8 bytes) + salt (16 bytes), then chunks of 64 KiB plain text, each sealed with
 * AES-256-GCM (16-byte tag) under a key made with HKDF-SHA256 from the key, the salt and the object's name; the
 * nonce is the chunk number with a flag on the last chunk. So a chunk can't be changed, dropped, moved or cut off,
 * and an object can't be swapped with another one, without opening it failing.
 *
 * Over the pipe (lib/peers.js, cmd vault-put / vault-get) objects travel as frames:
 *   name:  u16 length + the name (0 = no more objects)
 *   data:  u32 length + bytes, … , u32 0 (end of the object)
 *   get answers per asked name: name + u8 status (0 there, 1 missing) + data frames when there.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { Transform, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { httpError } = require('./system');

const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const KEY_FILE = () => path.join(module.exports.DATA_DIR || DATA_DIR, 'peers-key');
const MAGIC = Buffer.from('MJV1');
const HEAD = 4 + 8 + 16;
const CHUNK = 64 * 1024;
const TAG = 16;
const MAX_FRAME = 4 * 1024 * 1024;
const OBJECT = /^[a-z0-9][a-z0-9._-]{0,100}$/;
const TASK = /^[a-z]{1,4}-[a-f0-9]{8}$/;
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/* ---------------------------------------------------------------- the key */

let cached = null;
function key() {
  if (cached) return cached;
  const f = KEY_FILE();
  try {
    const b = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
    if (b.length === 32) return (cached = b);
  } catch { /* none yet */ }
  const b = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, b.toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
  return (cached = b);
}
const hasKey = () => { try { return fs.statSync(KEY_FILE()).isFile(); } catch { return false; } };
const keyId = (k = key()) => Buffer.from(crypto.hkdfSync('sha256', k, Buffer.alloc(0), 'majaos-vault-id', 8));
const fingerprint = (k = key()) => keyId(k).toString('hex').toUpperCase().match(/.{4}/g).join('-');

function base32(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += ABC[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += ABC[(val << (5 - bits)) & 31];
  return out;
}
function unbase32(s) {
  let bits = 0, val = 0; const out = [];
  for (const ch of s) {
    const i = ABC.indexOf(ch);
    if (i < 0) return null;
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
// The key as text to write down: 52 characters of key + 4 of checksum, in groups of four.
function recoveryText(k = key()) {
  const body = base32(k);
  const sum = base32(crypto.createHash('sha256').update(k).digest()).slice(0, 4);
  return (body + sum).match(/.{4}/g).join('-');
}
// Back from the text (spaces, dashes and lower case don't matter; 0/1/8 typed for O/I/B are read as such).
function parseRecovery(text) {
  const s = String(text || '').toUpperCase().replace(/[\s-]+/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  if (s.length !== 56) throw httpError('A recovery key has 56 letters and digits (14 groups of four). Check what you typed.', 400);
  const k = unbase32(s.slice(0, 52));
  if (!k || k.length < 32) throw httpError('That isn\'t a recovery key. Check what you typed.', 400);
  const key32 = k.subarray(0, 32);
  if (base32(crypto.createHash('sha256').update(key32).digest()).slice(0, 4) !== s.slice(52)) throw httpError('That recovery key has a typing error. Check it group by group.', 400);
  return Buffer.from(key32);
}
// Use another key (a recovery key from before this server was installed again). The old one is kept next to it.
function setKey(k) {
  if (!Buffer.isBuffer(k) || k.length !== 32) throw httpError('That isn\'t a recovery key.', 400);
  const f = KEY_FILE();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (fs.existsSync(f)) {
    const old = fs.readFileSync(f, 'utf8').trim();
    if (old !== k.toString('hex')) fs.writeFileSync(f + '.before-' + Date.now(), old + '\n', { mode: 0o600 });
  }
  fs.writeFileSync(f + '.tmp', k.toString('hex') + '\n', { mode: 0o600 });
  fs.renameSync(f + '.tmp', f);
  cached = Buffer.from(k);
  return fingerprint(cached);
}

/* ---------------------------------------------------------------- sealing */

const objectKey = (k, salt, name) => Buffer.from(crypto.hkdfSync('sha256', k, salt, 'majaos-vault|' + name, 32));
function nonce(n, last) {
  const b = Buffer.alloc(12);
  b.writeBigUInt64BE(BigInt(n), 0);
  b[11] = last ? 1 : 0;
  return b;
}
const vaultError = (msg) => Object.assign(httpError(msg, 422), { vault: true });

// Plain text in, the object out.
class Seal extends Transform {
  constructor(name, k = key()) {
    super();
    this.salt = crypto.randomBytes(16);
    this.k = objectKey(k, this.salt, name);
    this.n = 0;
    this.buf = Buffer.alloc(0);
    this.push(Buffer.concat([MAGIC, keyId(k), this.salt]));
  }
  seal(part, last) {
    const c = crypto.createCipheriv('aes-256-gcm', this.k, nonce(this.n++, last));
    const out = Buffer.concat([c.update(part), c.final(), c.getAuthTag()]);
    this.push(out);
  }
  _transform(chunk, enc, cb) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    // Always keep the last (possibly full) chunk back: only at the end is it known to be the last one.
    while (this.buf.length > CHUNK) { this.seal(this.buf.subarray(0, CHUNK), false); this.buf = this.buf.subarray(CHUNK); }
    cb();
  }
  _flush(cb) { this.seal(this.buf, true); cb(); }
}
// The object in, the plain text out. Fails (with `vault: true`) on another key or any change.
class Open extends Transform {
  constructor(name, k = key()) {
    super();
    this.name = name; this.master = k;
    this.k = null; this.n = 0; this.done = false;
    this.buf = Buffer.alloc(0);
  }
  open(part, last) {
    if (part.length < TAG) throw vaultError('A backup there is damaged: it ends too early.');
    const d = crypto.createDecipheriv('aes-256-gcm', this.k, nonce(this.n++, last));
    d.setAuthTag(part.subarray(part.length - TAG));
    try { return Buffer.concat([d.update(part.subarray(0, part.length - TAG)), d.final()]); } catch { throw vaultError('A backup there is damaged or was changed: it can\'t be opened.'); }
  }
  _transform(chunk, enc, cb) {
    try {
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
      if (!this.k) {
        if (this.buf.length < HEAD) return cb();
        if (!this.buf.subarray(0, 4).equals(MAGIC)) throw vaultError('That isn\'t an encrypted backup of MajaOS.');
        if (!this.buf.subarray(4, 12).equals(keyId(this.master))) throw vaultError('This backup was made with another key. Use the recovery key of the server that made it.');
        this.k = objectKey(this.master, this.buf.subarray(12, HEAD), this.name);
        this.buf = this.buf.subarray(HEAD);
      }
      while (this.buf.length > CHUNK + TAG) { this.push(this.open(this.buf.subarray(0, CHUNK + TAG), false)); this.buf = this.buf.subarray(CHUNK + TAG); }
      cb();
    } catch (e) { cb(e); }
  }
  _flush(cb) {
    try {
      if (!this.k) throw vaultError('A backup there is empty or damaged.');
      this.push(this.open(this.buf, true));
      cb();
    } catch (e) { cb(e); }
  }
}
// Whole objects in memory (catalogs, indexes, manifests): JSON, gzipped, sealed.
async function sealBuffer(name, buf, k) {
  const out = [];
  await pipeline(async function* () { yield buf; }, new Seal(name, k), new Writable({ write(c, e, cb) { out.push(c); cb(); } }));
  return Buffer.concat(out);
}
async function openBuffer(name, buf, k) {
  const out = [];
  await pipeline(async function* () { yield buf; }, new Open(name, k), new Writable({ write(c, e, cb) { out.push(c); cb(); } }));
  return Buffer.concat(out);
}
const sealJson = async (name, obj, k) => sealBuffer(name, zlib.gzipSync(Buffer.from(JSON.stringify(obj))), k);
const openJson = async (name, buf, k) => JSON.parse(zlib.gunzipSync(await openBuffer(name, buf, k)).toString('utf8'));

/* ---------------------------------------------------------------- frames */

// Read exact numbers of bytes from a stream, with backpressure.
function reader(stream) {
  const bufs = []; let len = 0, ended = false, failed = null, wake = null;
  const poke = () => { if (wake) { const w = wake; wake = null; w(); } };
  stream.on('data', (d) => { bufs.push(d); len += d.length; if (len > 8 * MAX_FRAME) stream.pause(); poke(); });
  stream.on('end', () => { ended = true; poke(); });
  stream.on('close', () => { ended = true; poke(); });
  stream.on('error', (e) => { failed = e; poke(); });
  return async function read(n) {
    while (len < n) {
      if (failed) throw failed;
      if (ended) return null;
      await new Promise((res) => { wake = res; });
    }
    let out;
    if (bufs[0].length >= n) { out = bufs[0].subarray(0, n); bufs[0] = bufs[0].subarray(n); if (!bufs[0].length) bufs.shift(); }
    else { const all = Buffer.concat(bufs); out = all.subarray(0, n); bufs.length = 0; if (all.length > n) bufs.push(all.subarray(n)); }
    len -= n;
    if (len < 4 * MAX_FRAME && stream.isPaused()) stream.resume();
    return out;
  };
}
// Write with backpressure; fails when the other side is gone.
function writer(sock) {
  let gone = null;
  sock.on('error', (e) => { gone = gone || e; });
  sock.on('close', () => { gone = gone || new Error('The connection closed.'); });
  return async function write(buf) {
    if (gone || sock.destroyed) throw gone || new Error('The connection closed.');
    if (!sock.write(buf)) {
      await new Promise((res, rej) => {
        const done = () => { sock.off('drain', done); sock.off('close', done); gone ? rej(gone) : res(); };
        sock.on('drain', done); sock.on('close', done);
      });
    }
  };
}
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const nameFrame = (name) => { const b = Buffer.from(name); return Buffer.concat([u16(b.length), b]); };
async function readName(read) {
  const h = await read(2);
  if (!h) return null;
  const n = h.readUInt16BE();
  if (!n) return '';
  if (n > 200) throw new Error('Wrong frame.');
  const name = (await read(n) || Buffer.alloc(0)).toString();
  if (!OBJECT.test(name)) throw new Error('Wrong object name.');
  return name;
}
// The data frames of one object, one chunk at a time.
async function* dataFrames(read) {
  for (;;) {
    const h = await read(4);
    if (!h) throw new Error('The connection closed in the middle of an object.');
    const n = h.readUInt32BE();
    if (!n) return;
    if (n > MAX_FRAME) throw new Error('Wrong frame.');
    const d = await read(n);
    if (!d) throw new Error('The connection closed in the middle of an object.');
    yield d;
  }
}
async function sendData(write, src) {
  for await (const c of src) {
    for (let i = 0; i < c.length; i += MAX_FRAME) { const part = c.subarray(i, i + MAX_FRAME); await write(Buffer.concat([u32(part.length), part])); }
  }
  await write(u32(0));
}

/* ---------------------------------------------------------------- the other server: keeping and giving objects */

const fullMessage = (e, who) => (e && (e.code === 'EDQUOT' || e.code === 'ENOSPC') ? `The space for the backups of ${who} is full. Reserve more space for it on the Servers page of the server that keeps them.` : (e && e.message) || 'Writing failed.');
// vault-put: objects in, each written to a hidden file first and renamed when whole. Resolves with how many.
async function receive(sock, dir, who) {
  const read = reader(sock);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let count = 0;
  for (;;) {
    const name = await readName(read);
    if (name === null) throw new Error('The connection closed too early.');
    if (name === '') break;
    const tmp = path.join(dir, `.${name}.part-${crypto.randomBytes(4).toString('hex')}`);
    const out = fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 });
    try {
      await pipeline(dataFrames(read), out);
      fs.renameSync(tmp, path.join(dir, name));
      count++;
    } catch (e) {
      out.destroy(); fs.rmSync(tmp, { force: true });
      throw new Error(fullMessage(e, who));
    }
  }
  return count;
}
// vault-get: the names asked for, then each object (or "missing") back.
async function give(sock, dir) {
  const read = reader(sock), write = writer(sock);
  const names = [];
  for (;;) {
    const name = await readName(read);
    if (name === null) throw new Error('The connection closed too early.');
    if (name === '') break;
    if (names.length >= 200000) throw new Error('Too many objects asked for.');
    names.push(name);
  }
  for (const name of names) {
    const f = path.join(dir, name);
    const st = fs.lstatSync(f, { throwIfNoEntry: false });
    if (!st || !st.isFile()) { await write(Buffer.concat([nameFrame(name), Buffer.from([1])])); continue; }
    await write(Buffer.concat([nameFrame(name), Buffer.from([0])]));
    await sendData(write, fs.createReadStream(f, { highWaterMark: 1024 * 1024 }));
  }
  return names.length;
}
// The objects of a task, and of all tasks, on the other server.
function listObjects(dir) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return list.filter((e) => e.isFile() && OBJECT.test(e.name)).map((e) => {
    const st = fs.statSync(path.join(dir, e.name), { throwIfNoEntry: false });
    return { name: e.name, size: st ? st.size : 0 };
  });
}
function listTasks(root) {
  let list = [];
  try { list = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  return list.filter((e) => e.isDirectory() && TASK.test(e.name)).map((e) => {
    const objects = listObjects(path.join(root, e.name));
    return { task: e.name, objects: objects.length, size: objects.reduce((a, o) => a + o.size, 0) };
  });
}

/* ---------------------------------------------------------------- this server: a task's objects there */

class Store {
  // peer: from lib/peers.js; task: e.g. z-1a2b3c4d. peersApi: lib/peers.js (passed in by tests).
  constructor(peer, task, peersApi = require('./peers')) {
    if (!TASK.test(task)) throw httpError('Wrong task.', 400);
    this.peer = peer; this.task = task; this.api = peersApi;
  }
  // Sending objects: add(name, plain stream or Buffer) as often as needed, then close(). Encrypted on the way.
  async writer() {
    const { socket, id } = await this.api.openPipe(this.peer, { cmd: 'vault-put', task: this.task });
    const write = writer(socket);
    const closed = new Promise((res) => socket.on('close', res));
    const sent = { bytes: 0, names: [] };
    const self = this;
    return {
      sent,
      async add(name, src, onBytes = () => {}) {
        if (!OBJECT.test(name)) throw httpError('Wrong object name.', 400);
        await write(nameFrame(name));
        const seal = new Seal(name);
        const feed = pipeline(Buffer.isBuffer(src) ? async function* () { yield src; } : src, seal);
        const counted = (async function* () { for await (const c of seal) { sent.bytes += c.length; onBytes(c.length); yield c; } })();
        await Promise.all([feed, sendData(write, counted)]);
        sent.names.push(name);
      },
      async addJson(name, obj) {
        if (!OBJECT.test(name)) throw httpError('Wrong object name.', 400);
        const buf = await sealJson(name, obj);
        await write(nameFrame(name));
        sent.bytes += buf.length;
        await sendData(write, [buf]);
        sent.names.push(name);
      },
      async close() {
        await write(u16(0));
        socket.end();
        await closed;
        const r = await self.api.pipeResult(self.peer, id);
        if (r.code !== 0) throw httpError(`${self.peer.name}: ${(r.stderr || 'storing failed').split('\n').pop()}`, 502);
        return sent;
      },
      abort() { socket.destroy(); },
    };
  }
  // Fetching objects: onObject(name) → a writable for the plain text (or null to skip); its end is awaited.
  async get(names, onObject) {
    const { socket, id } = await this.api.openPipe(this.peer, { cmd: 'vault-get', task: this.task });
    const write = writer(socket), read = reader(socket);
    try {
      for (const n of names) await write(nameFrame(n));
      await write(u16(0));
      for (let i = 0; i < names.length; i++) {
        const name = await readName(read);
        if (name !== names[i]) throw httpError(`${this.peer.name} answered something else than was asked.`, 502);
        const st = await read(1);
        if (!st) throw httpError(`${this.peer.name} stopped answering.`, 502);
        if (st[0] === 1) { await onObject(name, null); continue; }
        const dest = await onObject(name, true);
        if (dest) await pipeline(dataFrames(read), new Open(name), dest);
        else for await (const c of dataFrames(read)) void c;
      }
    } catch (e) {
      socket.destroy();
      if (e.vault || e.status) throw e;
      const r = await this.api.pipeResult(this.peer, id).catch(() => null);
      throw httpError(r && r.code ? `${this.peer.name}: ${(r.stderr || '').split('\n').pop()}` : e.message, 502);
    }
    socket.end();
  }
  async getJson(name) {
    let out = null;
    await this.get([name], async (n, there) => {
      if (!there) return null;
      const bufs = [];
      return new Writable({ write(c, e, cb) { bufs.push(c); cb(); }, final(cb) { try { out = JSON.parse(zlib.gunzipSync(Buffer.concat(bufs)).toString('utf8')); cb(); } catch (e) { cb(e); } } });
    });
    return out;
  }
  async list() { return (await this.api.call(this.peer, 'GET', '/api/peer/vault/list?task=' + this.task)).objects || []; }
  async remove(names) {
    const list = [...new Set(names)].filter((n) => OBJECT.test(n));
    for (let i = 0; i < list.length; i += 2000) await this.api.call(this.peer, 'POST', '/api/peer/vault/remove', { task: this.task, names: list.slice(i, i + 2000) });
  }
}
const newName = (prefix) => prefix + '-' + crypto.randomBytes(12).toString('hex');

module.exports = {
  key, hasKey, fingerprint, recoveryText, parseRecovery, setKey, Seal, Open, sealBuffer, openBuffer, sealJson, openJson,
  receive, give, listObjects, listTasks, Store, newName, OBJECT, TASK, CHUNK, DATA_DIR: null,
  resetKeyCache: () => { cached = null; },
};

'use strict';
/*
 * Minimal WebSocket server (RFC 6455), just enough to connect noVNC to the VNC screen of a VM.
 * The browser speaks WebSocket, QEMU speaks plain TCP: we pass the bytes on in both directions.
 */
const net = require('node:net');
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME = 16 * 1024 * 1024;

function acceptKey(key) { return crypto.createHash('sha1').update(key + GUID).digest('base64'); }

// Frame from the server to the browser (never masked).
function encodeFrame(opcode, payload) {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len])
    : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255])
    : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(len)); return b; })()]);
  return Buffer.concat([head, payload]);
}

// Reads frames from a stream of bytes. Returns { fin, opcode, payload }; messages in pieces are glued together.
class FrameReader {
  constructor() { this.buf = Buffer.alloc(0); this.parts = []; this.partOp = 0; }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    for (;;) {
      if (this.buf.length < 2) break;
      const b0 = this.buf[0], b1 = this.buf[1];
      let len = b1 & 127, off = 2;
      if (len === 126) { if (this.buf.length < 4) break; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) break; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (len > MAX_FRAME) throw new Error('Frame too large');
      const masked = (b1 & 128) !== 0;
      if (this.buf.length < off + (masked ? 4 : 0) + len) break;
      const mask = masked ? this.buf.subarray(off, off + 4) : null;
      if (masked) off += 4;
      const payload = Buffer.from(this.buf.subarray(off, off + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(off + len);
      const fin = (b0 & 128) !== 0, opcode = b0 & 15;
      if (opcode >= 8) { out.push({ opcode, payload }); continue; } // control frames never come in pieces
      if (opcode !== 0) this.partOp = opcode;
      this.parts.push(payload);
      if (fin) { out.push({ opcode: this.partOp, payload: Buffer.concat(this.parts) }); this.parts = []; }
    }
    return out;
  }
}

// Finish the handshake and connect the WebSocket to a TCP port on this server.
function proxyToTcp(req, socket, head, port, host = '127.0.0.1') {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return;
  }
  const protos = String(req.headers['sec-websocket-protocol'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const proto = protos.includes('binary') ? 'binary' : null;
  const tcp = net.connect(port, host);
  let open = true, connected = false;
  const closeAll = () => { if (!open) return; open = false; tcp.destroy(); try { socket.end(encodeFrame(8, Buffer.alloc(0))); } catch { /* already closed */ } };
  tcp.once('connect', () => {
    connected = true;
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + acceptKey(key) + '\r\n' + (proto ? 'Sec-WebSocket-Protocol: ' + proto + '\r\n' : '') + '\r\n');
    // Without this, Nagle holds back small packets (mouse moves, keys, update requests) on both legs.
    socket.setNoDelay(true);
    tcp.setNoDelay(true);
    const reader = new FrameReader();
    const onData = (chunk) => {
      let frames;
      try { frames = reader.push(chunk); } catch { closeAll(); return; }
      for (const f of frames) {
        if (f.opcode === 8) { closeAll(); return; }
        if (f.opcode === 9) socket.write(encodeFrame(10, f.payload)); // ping → pong
        else if ((f.opcode === 1 || f.opcode === 2) && !tcp.write(f.payload)) socket.pause();
      }
    };
    if (head && head.length) onData(head);
    socket.on('data', onData);
    // Backpressure both ways: when one side can't keep up, stop reading from the other instead of
    // buffering screen updates in memory (that made the console fall further and further behind).
    tcp.on('data', (d) => { if (open && !socket.write(encodeFrame(2, d))) tcp.pause(); });
    socket.on('drain', () => tcp.resume());
    tcp.on('drain', () => socket.resume());
  });
  tcp.on('error', () => {
    if (connected) { closeAll(); return; }
    if (open) { open = false; socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'); }
  });
  tcp.on('close', () => { if (connected) closeAll(); });
  // The HTTP socket is half open: when the browser closes, we only get 'end'.
  socket.on('end', closeAll);
  socket.on('error', closeAll);
  socket.on('close', closeAll);
  tcp.on('end', () => { if (connected) closeAll(); });
}

// A plain WebSocket (for the terminal): messages in and out, without TCP behind it.
// Returns { send(data), close(), on('message' | 'close', fn) }, or null if the handshake is wrong.
function acceptWebSocket(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return null;
  }
  const ws = new EventEmitter();
  let open = true;
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acceptKey(key) + '\r\n\r\n');
  socket.setNoDelay(true);
  ws.send = (data) => { if (open) socket.write(encodeFrame(typeof data === 'string' ? 1 : 2, typeof data === 'string' ? Buffer.from(data) : data)); };
  ws.close = () => {
    if (!open) return;
    open = false;
    try { socket.end(encodeFrame(8, Buffer.alloc(0))); } catch { /* already closed */ }
    ws.emit('close');
  };
  const reader = new FrameReader();
  const onData = (chunk) => {
    let frames;
    try { frames = reader.push(chunk); } catch { ws.close(); return; }
    for (const f of frames) {
      if (f.opcode === 8) { ws.close(); return; }
      if (f.opcode === 9) socket.write(encodeFrame(10, f.payload));
      else if (f.opcode === 1) ws.emit('message', f.payload.toString('utf8'));
      else if (f.opcode === 2) ws.emit('message', f.payload);
    }
  };
  if (head && head.length) setImmediate(() => onData(head));
  socket.on('data', onData);
  // The HTTP socket is half open: when the browser closes, we only get 'end'.
  socket.on('end', ws.close); socket.on('error', ws.close); socket.on('close', ws.close);
  return ws;
}

module.exports = { proxyToTcp, acceptWebSocket, encodeFrame, FrameReader, acceptKey };

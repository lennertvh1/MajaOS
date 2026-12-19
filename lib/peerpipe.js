#!/usr/bin/env node
'use strict';
/*
 * rsync's -e for linked MajaOS servers: rsync runs `node peerpipe.js <peer id> rsync --server …`, and this opens the
 * pipe of lib/peers.js to that server (https, its pinned certificate) and connects rsync's stdin/stdout to it.
 * Exits with the code the rsync on the other side ended with. Started by lib/peerbackup.js only.
 */
const peers = require('./peers');

async function main() {
  const [id, cmd, ...args] = process.argv.slice(2);
  const peer = peers.find(String(id || ''));
  if (!peer) { process.stderr.write('peerpipe: this server isn\'t linked (anymore).\n'); process.exit(12); }
  if (cmd !== 'rsync') { process.stderr.write('peerpipe: only rsync can run through the pipe.\n'); process.exit(12); }
  let pipe;
  try { pipe = await peers.openPipe(peer, { cmd: 'rsync', args }); }
  catch (e) { process.stderr.write('peerpipe: ' + e.message + '\n'); process.exit(12); }
  const { socket, id: pipeId } = pipe;
  process.stdin.pipe(socket);
  socket.pipe(process.stdout);
  socket.on('error', (e) => process.stderr.write('peerpipe: ' + e.message + '\n'));
  socket.on('close', async () => {
    const r = await peers.pipeResult(peer, pipeId).catch((e) => ({ code: 12, stderr: e.message }));
    if (r.stderr) process.stderr.write(r.stderr + '\n');
    process.exit(Number.isInteger(r.code) ? r.code : 12);
  });
}
main();

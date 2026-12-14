'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// lib/jobs.js only reads other modules: fake them in the require cache.
const stub = (name, exports) => {
  const file = path.join(__dirname, '..', 'lib', name + '.js');
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const now = Date.now();
let win = [];
stub('wininstall', { all: () => win });
stub('appstore', { allJobs: () => [
  { id: 'a1', kind: 'update', name: 'jellyfin', done: false, ok: false, error: null, started: now - 5000, ended: null, phase: 'pull', percent: 40 },
  { id: 'a2', kind: 'install', name: 'old', done: true, ok: true, error: null, started: now - 3 * 3600000, ended: now - 2 * 3600000, percent: 100 },
] });
stub('vmmedia', { listJobs: () => ({ jobs: [] }) });
stub('zpool', { progress: () => ({ state: 'idle' }) });
stub('backup', { jobsBrief: () => [{ id: 'b1', name: 'Photos', running: null, lastRun: { kind: 'backup', state: 'failed', started: now - 60000, ended: now - 30000, error: 'Disk full' } }] });
stub('sysbackup', { jobsBrief: () => [] });
stub('debian', { progress: () => { throw new Error('no apt here'); } });
stub('updater', { progress: () => ({ state: 'idle' }) });
stub('migrate', { status: () => null });
stub('unraid', { progress: () => ({ state: 'idle' }) });
const jobs = require('../lib/jobs');

test('the Jobs list gathers running and recently finished jobs, running first', () => {
  win = [{ vm: 'Windows-11', step: 'copy', started: now - 60000, done: null, steps: [] }];
  const r = jobs.list(now);
  assert.equal(r.running, 2);
  // Running first (the newest on top), then the failed backup; the install of two hours ago is gone.
  assert.deepStrictEqual(r.jobs.map((j) => [j.id, j.state]), [['app:a1', 'running'], ['win:Windows-11', 'running'], ['backup:b1', 'failed']]);
  const w = r.jobs[1];
  assert.equal(w.title, 'Installing Windows');
  assert.equal(w.detail, 'Copying Windows files');
  assert.equal(w.percent, 40);
  assert.deepStrictEqual(w.open, { type: 'win', name: 'Windows-11' });
  assert.equal(r.jobs[0].title, 'Updating an app');
  assert.equal(r.jobs[2].error, 'Disk full');
});

test('a finished Windows installation says so, and a source that fails is left out', () => {
  win = [{ vm: 'Windows-11', step: 'ready', started: now - 3600000, done: now - 1000, steps: [] }];
  const w = jobs.list(now).jobs.find((j) => j.type === 'win');
  assert.equal(w.state, 'done');
  assert.equal(w.title, 'Windows is installed');
  assert.equal(w.percent, 100);
  win = [{ vm: 'Old', step: 'ready', started: now - 9 * 3600000, done: now - 2 * 3600000, steps: [] }];
  assert.ok(!jobs.list(now).jobs.some((j) => j.type === 'win'), 'older than an hour');
});

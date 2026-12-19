'use strict';
/* The Jobs list in the header: everything MajaOS is busy with in the background, gathered from the modules
   that run jobs (each keeps its own state). Finished jobs stay in the list for an hour, so the browser can say
   when something is ready; every finished job also goes into the history (jobs-history.json, 90 days, at most 500). Titles and details are English: the browser translates them.
   Each job: {id, type, title, target, detail, percent (null = no percentage), state: running|done|failed|paused,
   started, ended (ms), error, open {…}: what the browser opens on a click}. */

const fs = require('fs');
const path = require('path');
const { httpError } = require('./system');

const KEEP = 60 * 60 * 1000;
// Finished jobs the user took off the list: id → when that job ended (a later run with the same id shows again).
const HIDDEN = path.join(process.env.DATA_DIR || '/var/lib/majaos', 'jobs-hidden.json');
let hidden = null;
function loadHidden() {
  if (!hidden) { try { hidden = JSON.parse(fs.readFileSync(HIDDEN, 'utf8')) || {}; } catch { hidden = {}; } }
  return hidden;
}
function saveHidden() {
  try { fs.mkdirSync(path.dirname(HIDDEN), { recursive: true }); fs.writeFileSync(HIDDEN, JSON.stringify(hidden), { mode: 0o600 }); } catch { /* best effort */ }
}
// The history: every job that finished, kept after it left the list. One entry per run: id + when it started.
const HISTORY = path.join(process.env.DATA_DIR || '/var/lib/majaos', 'jobs-history.json');
const HISTORY_MAX = 500, HISTORY_DAYS = 90;
// File: {cleared (ms: jobs that ended before stay out after Clear history), entries}.
let hist = null, clearedAt = 0;
function loadHistory() {
  if (!hist) {
    let d = null;
    try { d = JSON.parse(fs.readFileSync(HISTORY, 'utf8')); } catch { d = null; }
    hist = d && Array.isArray(d.entries) ? d.entries : [];
    clearedAt = (d && Number(d.cleared)) || 0;
  }
  return hist;
}
function saveHistory() {
  try {
    fs.mkdirSync(path.dirname(HISTORY), { recursive: true });
    fs.writeFileSync(HISTORY, JSON.stringify({ cleared: clearedAt, entries: hist }), { mode: 0o600 });
  } catch { /* best effort */ }
}
const runKey = (j) => j.id + '@' + (j.started || j.ended);
const isHidden = (j) => { const h = loadHidden()[j.id]; return h != null && j.ended != null && j.ended <= h; };
// When a module doesn't say when its job ended, the first time it is seen finished counts.
const seenDone = new Map();
const ms = (x) => (x == null ? null : typeof x === 'number' ? x : Date.parse(x) || null);
function endedAt(key, ended) {
  if (ended) return ended;
  if (!seenDone.has(key)) seenDone.set(key, Date.now());
  return seenDone.get(key);
}

const WIN_STEP = { prepare: 'Preparing the VM and the answer file', boot: 'Starting from the Windows disc', copy: 'Copying Windows files',
  setup: 'Installing devices and setting up your account', ready: 'Signing in for the first time and cleaning up' };
const WIN_ORDER = ['prepare', 'boot', 'copy', 'setup', 'ready'];
// Linux and Home Assistant OS installations (lib/linuxinstall.js) run in the same jobs as Windows.
const OS_NAME = { debian: 'Debian', ubuntu: 'Ubuntu', 'ubuntu-server': 'Ubuntu Server', fedora: 'Fedora', haos: 'Home Assistant OS' };
const LINUX_STEP = { prepare: 'Preparing the VM and the answer file', boot: 'Starting the installer', copy: 'Installing the system',
  setup: 'Starting for the first time', ready: 'Ready' };
const DEBIAN = { check: 'Checking for Debian updates', upgrade: 'Updating Debian', 'auto-on': 'Turning on automatic updates',
  'auto-off': 'Turning off automatic updates', nvidia: 'Installing the NVIDIA driver' };
const POOL = { zfs: 'Creating a pool', mixed: 'Creating a pool', destroy: 'Deleting a pool', rename: 'Renaming a pool' };

// One source failing (a module that isn't there, a file that can't be read) never breaks the list.
function safe(fn) { try { return fn() || []; } catch { return []; } }

function winJobs() {
  return require('./wininstall').all().filter(Boolean).map((j) => {
    const state = j.done ? 'done' : j.paused ? 'paused' : j.error ? 'failed' : 'running';
    const order = j.steps && j.steps.length ? j.steps.map((s) => s.id) : WIN_ORDER;
    const i = Math.max(0, order.indexOf(j.step));
    const sys = OS_NAME[j.kind] || 'Windows';
    const detail = j.kind === 'haos' && j.step === 'prepare' && !j.own ? 'Downloading' : j.kind && j.kind !== 'windows' && WIN_STEP[j.step] ? LINUX_STEP[j.step] : WIN_STEP[j.step];
    return { id: 'win:' + j.vm, type: 'win', title: state === 'done' ? sys + ' is installed' : 'Installing ' + sys, target: j.vm,
      detail: state === 'running' ? detail || null : null, percent: state === 'done' ? 100 : Math.round((i / order.length) * 100),
      state, started: ms(j.started), ended: j.done ? ms(j.done) : null, error: j.error || null, open: { type: 'win', name: j.vm } };
  });
}

function appJobs() {
  return require('./appstore').allJobs().map((j) => {
    const state = !j.done ? 'running' : j.ok ? 'done' : 'failed';
    return { id: 'app:' + j.id, type: 'app', title: j.kind === 'update' ? 'Updating an app' : 'Installing an app', target: j.name,
      detail: state === 'running' ? (j.phase === 'start' ? 'Starting' : 'Downloading') : null, percent: j.percent,
      state, started: j.started, ended: j.done ? endedAt('app:' + j.id, j.ended) : null, error: j.error || null,
      open: { type: 'app', job: j.id, kind: j.kind || 'install', name: j.name } };
  });
}

function mediaJobs() {
  return require('./vmmedia').listJobs().jobs.map((j) => {
    const state = j.state === 'running' ? 'running' : j.state === 'done' ? 'done' : 'failed';
    return { id: 'media:' + j.id, type: 'media', title: j.phase === 'unpack' ? 'Unpacking a file' : 'Downloading a file', target: j.name,
      detail: null, percent: j.percent, state, started: ms(j.started), ended: state === 'running' ? null : endedAt('media:' + j.id, ms(j.finished)),
      error: j.error || null, open: { type: 'vms' } };
  });
}

function poolJobs() {
  const p = require('./zpool').progress();
  if (!p || p.state === 'idle') return [];
  const running = (p.steps || []).find((s) => s.state === 'running');
  const key = 'pool:' + (p.kind || '') + ':' + p.name + ':' + p.started;
  return [{ id: key, type: 'pool', title: POOL[p.kind] || 'Creating a pool', target: p.kind === 'rename' ? `${p.from} → ${p.name}` : p.name,
    detail: running ? running.label : null, percent: p.percent != null ? p.percent : null, state: p.state === 'running' ? 'running' : p.state,
    started: ms(p.started), ended: p.state === 'running' ? null : endedAt(key), error: p.error || null, open: { type: 'storage' } }];
}

function backupJobs(mod, type, title, restoreTitle) {
  const out = [];
  for (const j of mod.jobsBrief()) {
    if (j.running) {
      out.push({ id: type + ':' + j.id, type, title: j.running.kind === 'restore' ? restoreTitle : title, target: j.name,
        detail: j.running.current || null, percent: j.running.percent != null ? j.running.percent : null, state: 'running',
        started: j.running.started, ended: null, error: null, open: { type } });
    } else if (j.lastRun && j.lastRun.ended) {
      out.push({ id: type + ':' + j.id, type, title, target: j.name, detail: null, percent: 100,
        state: j.lastRun.state === 'failed' ? 'failed' : 'done', started: j.lastRun.started, ended: j.lastRun.ended, error: j.lastRun.error || null, open: { type } });
    }
  }
  return out;
}

function debianJobs() {
  const p = require('./debian').progress();
  if (!p || !p.action || p.state === 'idle') return [];
  const state = p.running || p.state === 'running' ? 'running' : p.state === 'failed' ? 'failed' : 'done';
  return [{ id: 'debian:' + p.action + ':' + p.started, type: 'debian', title: DEBIAN[p.action] || 'Updating Debian', target: null,
    detail: null, percent: p.percent != null ? p.percent : null, state, started: ms(p.started), ended: state === 'running' ? null : ms(p.finished || p.updated),
    error: state === 'failed' ? p.message || null : null, open: { type: 'settings', page: 'update' } }];
}

function updaterJobs() {
  const p = require('./updater').progress();
  if (!p || p.state === 'idle') return [];
  const state = p.state === 'running' ? 'running' : p.state === 'done' ? 'done' : 'failed';
  return [{ id: 'majaos:' + (p.version || '') + ':' + (p.started || ''), type: 'majaos', title: 'Updating MajaOS', target: p.version || null,
    detail: state === 'running' ? p.message || null : null, percent: p.percent != null ? p.percent : null, state, started: ms(p.started),
    ended: state === 'running' ? null : ms(p.finished || p.updated), error: state === 'failed' ? p.reason || p.message || null : null,
    open: { type: 'settings', page: 'update' } }];
}

function moveJobs() {
  const s = require('./migrate').status();
  if (!s) return [];
  const state = s.state === 'running' ? 'running' : s.state === 'done' ? 'done' : 'failed';
  return [{ id: 'move:' + s.started, type: 'move', title: 'Moving folders', target: s.to || null, detail: null,
    percent: s.percent != null ? s.percent : null, state, started: ms(s.started), ended: state === 'running' ? null : endedAt('move:' + s.started, ms(s.finished)),
    error: s.error || null, open: { type: 'settings', page: 'storage' } }];
}

function unraidJobs() {
  const p = require('./unraid').progress();
  if (!p || p.state === 'idle') return [];
  const running = (p.steps || []).find((s) => s.state === 'running');
  const key = 'unraid:' + p.started;
  return [{ id: key, type: 'unraid', title: 'Moving from Unraid', target: null, detail: running ? running.label : null,
    percent: p.percent != null ? p.percent : null, state: p.state === 'running' ? 'running' : p.state,
    started: ms(p.started), ended: p.state === 'running' ? null : endedAt(key), error: p.error || null, open: { type: 'unraid' } }];
}

function gather() {
  return [
    ...safe(winJobs), ...safe(appJobs), ...safe(mediaJobs), ...safe(poolJobs),
    ...safe(() => backupJobs(require('./backup'), 'backup', 'Backup', 'Restoring a backup')),
    ...safe(() => backupJobs(require('./sysbackup'), 'sysbackup', 'Backup of apps and VMs', 'Restoring apps and VMs')),
    ...safe(() => backupJobs(require('./peerbackup'), 'peer', 'Backup to another server', 'Restoring from another server')),
    ...safe(debianJobs), ...safe(updaterJobs), ...safe(moveJobs), ...safe(unraidJobs),
  ];
}

// Puts every finished job that isn't in the history yet into it (from list() and every 30 s from server.js).
function record(all = gather(), now = Date.now()) {
  const h = loadHistory(), have = new Set(h.map((e) => e.key));
  let changed = false;
  for (const j of all) {
    if ((j.state !== 'done' && j.state !== 'failed') || !j.ended || j.ended <= clearedAt) continue;
    const key = runKey(j);
    if (have.has(key)) continue;
    have.add(key);
    h.push({ key, id: j.id, type: j.type, title: j.title, target: j.target || null, state: j.state, started: j.started || null,
      ended: j.ended, error: j.error || null, open: j.open || null });
    changed = true;
  }
  const keep = h.filter((e) => now - e.ended < HISTORY_DAYS * 86400000).sort((a, b) => b.ended - a.ended).slice(0, HISTORY_MAX);
  if (changed || keep.length !== h.length) { hist = keep; saveHistory(); }
  return hist;
}

// The history, newest first: {entries, more, types (the kinds that occur), total}.
function history(q = {}) {
  const all = record();
  const limit = Math.max(1, Math.min(200, Number(q.limit) || 50)), before = Number(q.before) || Infinity;
  const list = all.filter((e) => (!q.type || e.type === q.type) && e.ended < before);
  return { entries: list.slice(0, limit), more: list.length > limit, types: [...new Set(all.map((e) => e.type))], total: all.length };
}

function clearHistory(now = Date.now()) {
  loadHistory();
  hist = [];
  clearedAt = now;
  saveHistory();
  return { cleared: true };
}

function list(now = Date.now()) {
  const all = gather();
  const hcount = record(all, now).length;
  const shown = all.filter((j) => j.state === 'running' || j.state === 'paused' || (j.ended && now - j.ended < KEEP && !isHidden(j)));
  // Forget hidden marks of jobs that are gone.
  const h = loadHidden(), known = new Set(all.map((j) => j.id));
  let changed = false;
  for (const k of Object.keys(h)) if (!known.has(k)) { delete h[k]; changed = true; }
  if (changed) saveHidden();
  const ids = new Set(all.map((j) => j.id));
  for (const k of seenDone.keys()) if (!ids.has(k)) seenDone.delete(k);
  const rank = { running: 0, paused: 1, failed: 2, done: 3 };
  shown.sort((a, b) => rank[a.state] - rank[b.state] || (b.ended || b.started || 0) - (a.ended || a.started || 0));
  return { jobs: shown, running: shown.filter((j) => j.state === 'running').length, history: hcount };
}

// Take finished jobs off the list: {ids: [...]} or {all: true} (every finished job). Running jobs stay.
function dismiss(body = {}) {
  const all = gather().filter((j) => (j.state === 'done' || j.state === 'failed') && j.ended);
  const ids = body.all ? all.map((j) => j.id) : Array.isArray(body.ids) ? body.ids.map(String) : [];
  if (!body.all && !ids.length) throw httpError('Choose which jobs to remove from the list.', 400);
  const h = loadHidden();
  let n = 0;
  for (const j of all) if (ids.includes(j.id)) { h[j.id] = j.ended; n++; }
  saveHidden();
  return { removed: n, ...list() };
}

module.exports = { list, dismiss, record, history, clearHistory, KEEP };

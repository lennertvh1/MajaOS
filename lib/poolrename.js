'use strict';
/*
 * Renaming a ZFS pool, and its folder with it (/tank → /media). ZFS can only rename a pool while it is not in use:
 * `zpool export` and `zpool import -N <guid> <new name>`, then the folder (`zfs set mountpoint`) and `zfs mount -a`.
 *
 * Everything that points into the pool follows: the apps (compose files, stopped first and recreated after), the VMs'
 * disks and ISOs (domain XML), shared folders (Samba is stopped meanwhile), Settings → Storage, backup tasks and devices,
 * backups of apps and VMs, the backup app (Kopia) and disk sleep. Refused while a VM on the pool runs or has
 * snapshots, while an app without a compose file on the server runs from it, while ZFS rebuilds or expands the pool,
 * or while Docker keeps its own data on it.
 *
 * The job runs in the same slot as creating and deleting a pool (lib/zpool.js startRename, /api/pools/progress).
 */
const fs = require('node:fs');
const path = require('node:path');
const { run, httpError } = require('./system');
const { replacePath, appsUsing } = require('./migrate');

const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const NAME = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const RESERVED = /^(mirror|raidz\d?|draid\d?|spare|log|cache|special|dedup|c\d+)/i;
const inside = (p, dir) => typeof p === 'string' && (p === dir || p.startsWith(dir + '/'));
const virsh = (args, opts) => run('virsh', ['-c', 'qemu:///system', ...args], { timeout: 60000, ...opts });
const KOPIA_UNIT = process.env.KOPIA_UNIT || '/etc/systemd/system/majaos-kopia.service';

// One stored value with the new folder and pool name. ren: {from, to, oldName, newName}. Paths change when they are
// inside the old folder; dataset names only in a field called dataset or pool; keys of a "pools" object (disk sleep).
function rewrite(value, ren, key = null) {
  if (typeof value === 'string') {
    if (ren.from && ren.to && inside(value, ren.from)) return ren.to + value.slice(ren.from.length);
    if ((key === 'dataset' || key === 'pool') && (value === ren.oldName || value.startsWith(ren.oldName + '/'))) return ren.newName + value.slice(ren.oldName.length);
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => rewrite(v, ren, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [key === 'pools' && k === ren.oldName ? ren.newName : k, rewrite(v, ren, k)]));
  }
  return value;
}

// The settings files MajaOS keeps outside the pool that can point into it (paths.json goes through lib/paths.js,
// shared folders through lib/shares.js: both keep a copy in memory or must reload Samba).
const FILES = ['backup.json', 'sysbackup.json', 'spindown.json', 'kopia/state.json', 'kopia/repository.config'];
function rewriteFiles(ren, { dir = DATA_DIR, log = () => {} } = {}) {
  const changed = [];
  for (const rel of FILES) {
    const file = path.join(dir, rel);
    let text; try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    let json; try { json = JSON.parse(text); } catch { log(`Skipped ${rel}: not readable as JSON.`); continue; }
    const next = JSON.stringify(rewrite(json, ren), null, 2);
    if (next === JSON.stringify(json, null, 2)) continue;
    const mode = fs.statSync(file).mode & 0o777;
    fs.copyFileSync(file, file + '.before-rename');
    fs.writeFileSync(file + '.tmp', next, { mode });
    fs.renameSync(file + '.tmp', file);
    changed.push(rel);
  }
  return changed;
}

// Check the new name and find out what has to stop. Throws when renaming can't be done now.
async function plan(name, body) {
  const to = String((body && body.to) || '').trim();
  if (!NAME.test(to) || RESERVED.test(to)) throw httpError('Choose a name that starts with a letter, with letters, digits, - or _ (e.g. tank or fast). Names like mirror or raidz are not allowed.', 400);
  if (to === name) throw httpError('The pool already has that name.', 400);
  const names = (await run('zpool', ['list', '-H', '-o', 'name'], { timeout: 8000 })).split('\n').map((x) => x.trim()).filter(Boolean);
  if (!names.includes(name)) throw httpError(`There is no ZFS pool named ${name}.`, 404);
  const mixedNames = require('./mixed').list().map((p) => p.name);
  if (names.includes(to) || mixedNames.includes(to)) throw httpError(`A pool named ${to} already exists.`, 409);

  const { parseZpoolStatus, parseScan, parseExpand } = require('./storage');
  const st = (await run('zpool', ['status', '-LP', name], { timeout: 8000 }).then(parseZpoolStatus))[0] || {};
  const scan = parseScan(st.scan), ex = parseExpand(st.expand);
  if (scan.running && scan.kind === 'resilver') throw httpError('ZFS is rebuilding this pool. Rename it when that is done.', 409);
  if (ex && ex.running) throw httpError('ZFS is still spreading the data over a new disk. Rename the pool when that is done.', 409);

  const from = (await run('zfs', ['get', '-H', '-o', 'value', 'mountpoint', name], { timeout: 8000 })).trim();
  // A pool with its own folder somewhere else keeps that place: only the last part of the folder changes.
  const folder = from.startsWith('/') && from !== '/' ? path.join(path.dirname(from), to) : null;
  if (folder && fs.existsSync(folder) && (!fs.statSync(folder).isDirectory() || fs.readdirSync(folder).length)) throw httpError(`The folder ${folder} already exists. Choose another name.`, 409);
  const guid = (await run('zpool', ['get', '-H', '-o', 'value', 'guid', name], { timeout: 8000 })).trim();
  if (!/^\d+$/.test(guid)) throw httpError('ZFS did not say which pool this is (its guid).', 502);
  if (!folder) return { name, to, guid, from: null, folder: null, projects: [], manual: [], vms: [], samba: false, kopia: false };

  const info = await require('./docker').docker('GET', '/info').catch(() => null);
  if (info && inside(info.DockerRootDir, from)) throw httpError(`Docker keeps its own data on ${name} (${info.DockerRootDir}). This pool can't be renamed from here.`, 409);

  // Apps: with a compose file on the server they stop and come back; others can't be changed by MajaOS.
  const apps = await appsUsing(from);
  const list = await require('./docker').docker('GET', '/containers/json?all=1').catch(() => []);
  const runningManual = apps.manual.filter((n) => (list || []).some((c) => (c.Names || []).includes('/' + n) && c.State === 'running'));
  if (runningManual.length) throw httpError(`These apps use ${name} but have no compose file on the server, so MajaOS can't change them: ${runningManual.join(', ')}. Stop or remove them first.`, 409);

  // VMs: on the pool and running, or with snapshots (they point to the old files), stop the rename.
  const vms = [];
  const all = (await virsh(['list', '--all', '--name']).catch(() => '')).split('\n').map((x) => x.trim()).filter(Boolean);
  const runningVms = (await virsh(['list', '--name']).catch(() => '')).split('\n').map((x) => x.trim()).filter(Boolean);
  for (const vm of all) {
    const xml = await virsh(['dumpxml', '--inactive', vm]).catch(() => '');
    if (!xml.includes(from + '/')) continue;
    if (runningVms.includes(vm)) throw httpError(`Shut down ${vm} first: it has a disk or ISO on ${name}.`, 409);
    const snaps = (await virsh(['snapshot-list', vm, '--name']).catch(() => '')).split('\n').map((x) => x.trim()).filter(Boolean);
    if (snaps.length) throw httpError(`${vm} has snapshots on ${name}. Remove them first, then rename the pool.`, 409);
    vms.push(vm);
  }
  const samba = require('./shares').shareRecords().some((s) => inside(s.path, from));
  const kst = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'kopia', 'state.json'), 'utf8')); } catch { return null; } })();
  const kopia = !!(kst && kst.enabled && inside(kst.path, from));
  return { name, to, guid, from, folder, projects: apps.projects, manual: apps.manual, vms, samba, kopia };
}

// The steps the browser shows (lib/zpool.js startRename).
function steps(p) {
  return [
    ...(p.projects.length ? [{ id: 'stop', label: 'Stopping the apps on the pool', state: 'waiting' }] : []),
    { id: 'export', label: 'Disconnecting {name}', name: p.name, state: 'waiting' },
    { id: 'import', label: 'Connecting it as {name}', name: p.to, state: 'waiting' },
    ...(p.folder ? [{ id: 'refs', label: 'Updating apps, VMs, shared folders and settings', state: 'waiting' }] : []),
    ...(p.projects.some((x) => x.running) || p.samba || p.kopia ? [{ id: 'start', label: 'Starting everything again', state: 'waiting' }] : []),
  ];
}

const composeBase = (pr) => ['compose', '--ansi', 'never', '-p', pr.project, '--project-directory', pr.workingDir, ...pr.files.flatMap((f) => ['-f', f])];
const systemctl = (...a) => run('systemctl', a, { timeout: 120000 });

async function rename(p, step, log = (l) => console.log(l)) {
  const ren = { from: p.from, to: p.folder, oldName: p.name, newName: p.to };
  const stopped = [];
  let exported = false, imported = false;
  const startAgain = async () => {
    if (p.samba) await systemctl('start', 'smbd').catch(() => {});
    if (p.kopia) await systemctl('start', 'majaos-kopia').catch(() => {});
    for (const pr of stopped.filter((x) => x.running)) await run('docker', [...composeBase(pr), 'start'], { timeout: 5 * 60000 }).catch(() => {});
  };
  try {
    if (p.projects.length) {
      step('stop', 'running');
      for (const pr of p.projects) { log(`Stopping ${pr.project}…`); await run('docker', [...composeBase(pr), 'stop'], { timeout: 5 * 60000 }); stopped.push(pr); }
      step('stop', 'done');
    }
    step('export', 'running');
    if (p.samba) await systemctl('stop', 'smbd').catch(() => {});
    if (p.kopia) await systemctl('stop', 'majaos-kopia').catch(() => {});
    try { await run('zpool', ['export', p.name], { timeout: 180000 }); }
    catch (e) { throw httpError(`${p.name} is still in use and could not be disconnected: ${e.message}. Close what uses it (a terminal in its folder, a running backup) and try again.`, 409); }
    exported = true;
    if (p.from) { try { fs.rmdirSync(p.from); } catch { /* not empty or gone: leave it */ } }
    step('export', 'done');

    step('import', 'running');
    try { await run('zpool', ['import', '-N', '-d', '/dev/disk/by-id', p.guid, p.to], { timeout: 180000 }); }
    catch (e) { throw httpError(`ZFS could not connect the pool as ${p.to}: ${e.message}`, 502); }
    imported = true;
    if (p.folder) {
      // The pool's own folder, and every dataset with its own folder inside the old one.
      const local = (await run('zfs', ['get', '-H', '-r', '-s', 'local', '-o', 'name,value', 'mountpoint', p.to], { timeout: 30000 }).catch(() => ''))
        .split('\n').map((l) => l.split('\t')).filter((x) => x.length === 2 && inside(x[1], p.from));
      await run('zfs', ['set', 'mountpoint=' + p.folder, p.to], { timeout: 30000 });
      for (const [ds, mp] of local) if (ds !== p.to) await run('zfs', ['set', 'mountpoint=' + p.folder + mp.slice(p.from.length), ds], { timeout: 30000 });
    }
    await run('zfs', ['mount', '-a'], { timeout: 180000 }).catch((e) => log('Mounting: ' + e.message)); // encrypted datasets wait for their key
    step('import', 'done');

    const notes = [];
    if (p.folder) {
      step('refs', 'running');
      const paths = require('./paths');
      const moved = Object.fromEntries(Object.entries(paths.all()).filter(([, v]) => inside(v, p.from)).map(([k, v]) => [k, p.folder + v.slice(p.from.length)]));
      if (Object.keys(moved).length) paths.save(moved);
      const files = rewriteFiles(ren, { log });
      if (files.length) log('Updated: ' + files.join(', '));
      if (p.kopia) {
        try { const unit = fs.readFileSync(KOPIA_UNIT, 'utf8'); fs.writeFileSync(KOPIA_UNIT, replacePath(unit, p.from, p.folder)); await systemctl('daemon-reload'); }
        catch (e) { notes.push('Backup app: ' + e.message); }
      }
      // Compose files (they may lie on the pool themselves) point to the new folder.
      for (const pr of p.projects) {
        pr.files = pr.files.map((f) => (inside(f, p.from) ? p.folder + f.slice(p.from.length) : f));
        if (inside(pr.workingDir, p.from)) pr.workingDir = p.folder + pr.workingDir.slice(p.from.length);
        for (const f of pr.files) {
          let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
          const next = replacePath(text, p.from, p.folder);
          if (next === text) continue;
          fs.copyFileSync(f, f + '.bak');
          fs.writeFileSync(f, next);
          log(`Changed: ${f}`);
        }
      }
      for (const vm of p.vms) {
        try {
          const xml = await virsh(['dumpxml', '--inactive', '--security-info', vm]);
          const tmp = path.join(DATA_DIR, `rename-${process.pid}.xml`);
          fs.writeFileSync(tmp, replacePath(xml, p.from, p.folder), { mode: 0o600 });
          try { await virsh(['define', tmp]); log(`VM ${vm} now uses ${p.folder}.`); } finally { fs.rmSync(tmp, { force: true }); }
        } catch (e) { notes.push(`VM ${vm}: ${e.message}`); }
      }
      if (p.manual.length) notes.push(`These stopped apps still point to ${p.from}: ${p.manual.join(', ')}. Change their folders yourself.`);
      step('refs', 'done');
    }
    if (steps(p).some((x) => x.id === 'start')) {
      step('start', 'running');
      if (p.samba) {
        await systemctl('start', 'smbd').catch(() => {});
        if (p.folder) await require('./shares').movePaths(p.from, p.folder).catch((e) => notes.push('Shared folders: ' + e.message));
      }
      if (p.kopia) await systemctl('start', 'majaos-kopia').catch((e) => notes.push('Backup app: ' + e.message));
      for (const pr of stopped) {
        log(pr.running ? `Starting ${pr.project}…` : `Recreating ${pr.project}…`);
        await run('docker', [...composeBase(pr), 'up', ...(pr.running ? ['-d'] : ['--no-start']), '--force-recreate'], { timeout: 10 * 60000 })
          .catch((e) => notes.push(`${pr.project}: ${e.message}`));
      }
      step('start', 'done');
    } else if (p.samba && p.folder) await require('./shares').movePaths(p.from, p.folder).catch((e) => notes.push('Shared folders: ' + e.message));
    notes.forEach((n) => log(n));
    return { name: p.to, from: p.name, folder: p.folder, notes };
  } catch (e) {
    // Not renamed after all: the pool back under its old name, and everything started again.
    if (exported && !imported) await run('zpool', ['import', '-d', '/dev/disk/by-id', p.guid], { timeout: 180000 }).catch(() => {});
    if (!imported) await startAgain();
    throw e;
  }
}

module.exports = { rewrite, rewriteFiles, plan, steps, rename, FILES };

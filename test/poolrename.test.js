'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { rewrite, rewriteFiles, steps } = require('../lib/poolrename');

const ren = { from: '/tank', to: '/media', oldName: 'tank', newName: 'media' };

test('renaming a pool changes paths inside its folder and its dataset names, nothing else', () => {
  const backup = {
    jobs: [{ id: 'a', localPath: '/tank/photos', remotePath: 'tank/photos' }, { id: 'b', localPath: '/tankstuff/x' }],
    devices: [{ name: 'mac', pool: 'tank', dataset: 'tank/backups/mac', path: '/tank/backups/mac' }, { name: 'pc', pool: 'fast', dataset: 'fast/backups/pc' }],
  };
  assert.deepEqual(rewrite(backup, ren), {
    jobs: [{ id: 'a', localPath: '/media/photos', remotePath: 'tank/photos' }, { id: 'b', localPath: '/tankstuff/x' }],
    devices: [{ name: 'mac', pool: 'media', dataset: 'media/backups/mac', path: '/media/backups/mac' }, { name: 'pc', pool: 'fast', dataset: 'fast/backups/pc' }],
  });
  // Disk sleep keeps a time per pool by its name.
  assert.deepEqual(rewrite({ minutes: 30, pools: { tank: 20, fast: 0 }, disks: { 's:X': 10 } }, ren), { minutes: 30, pools: { media: 20, fast: 0 }, disks: { 's:X': 10 } });
  // Kopia's repository.config: the folder of the repository.
  assert.deepEqual(rewrite({ storage: { type: 'filesystem', config: { path: '/tank/backups/kopia' } } }, ren).storage.config.path, '/media/backups/kopia');
});

test('the settings files are rewritten with a copy of the old one, untouched files stay as they are', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rename-'));
  fs.mkdirSync(path.join(dir, 'kopia'));
  fs.writeFileSync(path.join(dir, 'sysbackup.json'), JSON.stringify({ jobs: [{ dest: '/tank/backups/system' }] }));
  fs.writeFileSync(path.join(dir, 'spindown.json'), JSON.stringify({ minutes: 0, pools: {}, disks: {} }));
  fs.writeFileSync(path.join(dir, 'kopia', 'state.json'), JSON.stringify({ enabled: true, pool: 'tank', dataset: 'tank/backups/kopia', path: '/tank/backups/kopia' }), { mode: 0o600 });
  const changed = rewriteFiles(ren, { dir });
  assert.deepEqual(changed.sort(), ['kopia/state.json', 'sysbackup.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'sysbackup.json'), 'utf8')).jobs[0].dest, '/media/backups/system');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'kopia', 'state.json'), 'utf8')), { enabled: true, pool: 'media', dataset: 'media/backups/kopia', path: '/media/backups/kopia' });
  assert.equal(fs.statSync(path.join(dir, 'kopia', 'state.json')).mode & 0o777, 0o600);
  assert.ok(fs.existsSync(path.join(dir, 'sysbackup.json.before-rename')));
  assert.ok(!fs.existsSync(path.join(dir, 'spindown.json.before-rename')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the steps only show what this pool needs', () => {
  const base = { name: 'tank', to: 'media', folder: '/media', projects: [], samba: false, kopia: false };
  assert.deepEqual(steps(base).map((x) => x.id), ['export', 'import', 'refs']);
  assert.deepEqual(steps({ ...base, projects: [{ project: 'jellyfin', running: true }], samba: true }).map((x) => x.id), ['stop', 'export', 'import', 'refs', 'start']);
  assert.deepEqual(steps({ ...base, folder: null }).map((x) => x.id), ['export', 'import']);
});

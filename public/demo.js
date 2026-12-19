/* Demo adapter: the same endpoints as server.js, but with sample data in the browser. */
(function () {
  'use strict';
  const GB = 1024 ** 3, TB = 1024 ** 4;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const copy = (o) => JSON.parse(JSON.stringify(o));
  function err(msg, status = 400) { const e = new Error(msg); e.status = status; return e; }

  /* ---- apps (Docker Compose) */
  const appDefs = [
    ['jellyfin', 'jellyfin/jellyfin:latest', 8096, 'running', 'media'],
    ['immich', 'ghcr.io/immich-app/immich-server:release', 2283, 'running', 'immich'],
    ['nextcloud', 'nextcloud:30', 8443, 'running', 'nextcloud'],
    ['ollama', 'ollama/ollama:latest', 11434, 'running', 'ai'],
    ['open-webui', 'ghcr.io/open-webui/open-webui:main', 3000, 'running', 'ai'],
    ['paperless-ngx', 'ghcr.io/paperless-ngx/paperless-ngx', 8000, 'running', 'paperless'],
    ['vaultwarden', 'vaultwarden/server:latest', 8222, 'running', 'vaultwarden'],
    ['nginx-proxy-manager', 'jc21/nginx-proxy-manager', 81, 'running', 'proxy'],
    ['mosquitto', 'eclipse-mosquitto:2', null, 'running', 'smarthome'],
    ['zigbee2mqtt', 'koenkk/zigbee2mqtt', 8099, 'running', 'smarthome'],
    ['frigate', 'ghcr.io/blakeblackshear/frigate:stable', 5000, 'running', 'frigate'],
    ['whisper', 'rhasspy/wyoming-whisper', null, 'running', 'smarthome'],
    ['piper', 'rhasspy/wyoming-piper', null, 'running', 'smarthome'],
    ['syncthing', 'syncthing/syncthing', 8384, 'running', 'syncthing'],
    ['uptime-kuma', 'louislam/uptime-kuma:1', 3001, 'running', 'monitoring'],
    ['dockge', 'louislam/dockge:1', 5001, 'running', 'dockge'],
    ['pihole', 'pihole/pihole:latest', 8053, 'exited', 'pihole'],
    ['duplicati', 'duplicati/duplicati', 8200, 'running', 'backup'],
    ['qbittorrent', 'linuxserver/qbittorrent', 8085, 'exited', 'media'],
    ['homepage', 'ghcr.io/gethomepage/homepage', 3010, 'running', 'homepage'],
    ['crafty', 'registry.gitlab.com/crafty-controller/crafty-4', 8444, 'running', 'crafty'],
  ];
  // Icons the way the server finds them: from the catalogue or from dashboard-icons (Whisper and Piper aren't in there).
  const ICON = (n) => (n ? 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/' + n + '.png' : null);
  const ICON_NAME = { pihole: 'pi-hole', whisper: null, piper: null, crafty: 'crafty-controller' };
  // Storage locations (Settings → Storage): app data can move, the rest follows that path.
  const sp = { appdata: '/fast/appdata', vms: '/tank/vms', isos: '/tank/isos', shares: '/tank' };
  const AD = () => sp.appdata;
  const apps = appDefs.map(([name, image, port, state, compose], i) => ({
    id: 'demo:' + name, name, image, state: state.toUpperCase(),
    status: state === 'running' ? 'Up ' + (2 + (i % 9)) + ' days' : 'Exited (0) 3 hours ago',
    started: state === 'running' ? Date.now() - ((2 + (i % 9)) * 86400 + (i * 3700) % 86400) * 1000 : null,
    autoStart: state === 'running', icon: ICON(name in ICON_NAME ? ICON_NAME[name] : name),
    webui: port ? 'http://[IP]:' + port + '/' : null,
    ports: port ? [{ public: port, private: port, type: 'TCP' }] : [],
    compose, canUpdate: true,
    // As after a check at the registry: four apps have a newer version.
    update: ['immich', 'open-webui', 'zigbee2mqtt', 'qbittorrent'].includes(name), updateChecked: Date.now() - 2 * 3600000, updateError: null,
    // Vaultwarden and Syncthing pretend to come from the app store, so you can try Remove.
    storeId: name === 'vaultwarden' ? 'a1b2c3d4e5f6' : name === 'syncthing' ? 'b2c3d4e5f6a1' : null,
    dataDirs: name === 'vaultwarden' || name === 'syncthing' ? [AD() + '/' + name] : [],
  }));
  // Pi-hole has its own address in the home network (macvlan, see Docker networks below).
  Object.assign(apps.find((a) => a.name === 'pihole'), { webui: 'http://192.168.1.53/admin/', ports: [] });
  // Syncthing also listens for its devices: several ports, shown in their own column in the list view.
  // A game server panel with a long list of ports: a range per world (folded in the list view).
  apps.find((a) => a.name === 'crafty').ports.push({ public: 8123, private: 8123, type: 'TCP' }, { public: 2222, private: 2222, type: 'TCP' },
    ...Array.from({ length: 101 }, (_, i) => ({ public: 25500 + i, private: 25500 + i, type: 'TCP' })), { public: 19132, private: 19132, type: 'UDP' });
  apps.find((a) => a.name === 'syncthing').ports.push({ public: 22000, private: 22000, type: 'TCP' }, { public: 22000, private: 22000, type: 'UDP' }, { public: 21027, private: 21027, type: 'UDP' });

  /* ---- settings: language, about and network */
  const demoSecurity = { terminal: true, terminalPassword: true, ssh: false, mcp: true, https: true };
  let demoAutoRebuild = false; // Settings → Storage → Rebuild automatically (lib/replace.js)
  const demoSshState = () => ({ installed: true, enabled: !!demoSecurity.ssh, active: !!demoSecurity.ssh });
  /* ---- welcome wizard: remembered per browser whether it is finished */
  const onb = { passwordChanged: null };
  const onbDone = () => { try { return localStorage.getItem('tb-onboarded') !== '0'; } catch (e) { return true; } };
  const onbSet = (v) => { try { localStorage.setItem('tb-onboarded', v ? '1' : '0'); } catch (e) { /* private window */ } };
  function onbGet() {
    const o = poolOptions();
    return { done: onbDone(), finished: null, skipped: false, hostname: net.hostname, timezone: dt.timezone, passwordChanged: onb.passwordChanged, user: acct.user, mfa: mfa.enabled, appdata: sp.appdata,
      pools: pools.map((x) => ({ name: x.name, total: x.total, health: x.health })),
      freeDisks: o.disks.filter((d) => d.available).map((d) => ({ name: d.name, size: d.size, model: d.model, rotational: d.rotational, transport: d.transport })), virt: demoVirt };
  }
  function demoPassword(body) {
    if (String(body.current || '') !== DEMO_PW) throw err('Your current password is not correct.', 401);
    const v = String(body.password || '');
    if (v.length < 10) throw err('Choose a password of at least 10 characters.');
    if (v.length > 200) throw err('The password is too long (at most 200 characters).');
    if (/^(.)\1+$/.test(v) || /^(0123456789|1234567890|wachtwoord|password)/i.test(v)) throw err('This password is too easy to guess. Choose another one.');
    onb.passwordChanged = new Date().toISOString(); // in the demo signing in with "demo" keeps working
    return { ok: true, changed: onb.passwordChanged };
  }
  const demoClock = () => { try { return localStorage.getItem('tb-clock') || 'auto'; } catch (e) { return 'auto'; } };
  const demoWebPort = () => { try { const n = Number(localStorage.getItem('tb-port')); if (Number.isInteger(n) && n >= 1 && n <= 65535) return n; } catch (e) { /* private window */ } return 80; };

  /* ---- software update: a simulated new version with release notes */
  const upd = { auto: true, channel: 'stable', checked: new Date(Date.now() - 3 * 3600000).toISOString() };
  const demoReleases = [
    { version: '0.4.0-beta.1', name: 'v0.4.0-beta.1', prerelease: true, published: '2026-10-21T09:00:00Z',
      notes: '## For testing\n\n- Take and restore snapshots of VMs\n- **Note:** not yet suitable for daily use' },
    { version: '0.3.0', name: 'Date, time and two-step verification', prerelease: false, published: '2026-10-20T18:00:00Z',
      notes: '## New\n\n- **Sign in with two-step verification** (TOTP) with recovery codes\n- Set date, time and time zone in *Settings > General*\n- Time format: 24 or 12 hour\n\n## Improved\n\n- Faster list of apps\n- The console remembers the window size\n\n## Fixed\n\n- A share without users gave an error when saving\n\n**Full list**: https://github.com/lennertvh1/MajaOS/compare/v0.2.0...v0.3.0' },
    { version: '0.2.0', name: 'v0.2.0', prerelease: false, published: '2026-10-01T12:00:00Z',
      notes: '## New\n\n- App store with the Unraid Community Apps catalogue\n- Disk bays, ZFS pools and shared folders\n- Terminal on the server' },
  ].map((r) => ({ ...r, url: 'https://github.com/lennertvh1/MajaOS/releases/tag/v' + r.version }));
  // Channel dev, like devSummary() in lib/release.js: the newest commit of the dev branch.
  const DEV_HEAD = { sha: 'c0ffee15deadbeef0123456789abcdef01234567', version: '0.6.0', date: new Date(Date.now() - 3 * 3600000).toISOString(),
    commits: [['c0ffee15deadbeef0123456789abcdef01234567', 'Apps: progress bar while installing'], ['b4d5e6f70123456789abcdef0123456789abcdef', 'Translate the whole project to English']] };
  function updDev() {
    const cur = upd.current || '0.2.0', short = DEV_HEAD.sha.slice(0, 7);
    const latest = { version: DEV_HEAD.version + '+dev.' + short, tag: DEV_HEAD.sha, commit: DEV_HEAD.sha, pkgVersion: DEV_HEAD.version, dev: true, prerelease: true,
      name: DEV_HEAD.commits[0][1], notes: DEV_HEAD.commits.map(([h, m]) => `- ${m} (${h.slice(0, 7)})`).join('\n'),
      url: 'https://github.com/lennertvh1/MajaOS/commit/' + DEV_HEAD.sha, published: DEV_HEAD.date };
    const updateAvailable = !upd.build || upd.build.commit !== DEV_HEAD.sha;
    return { repo: 'lennertvh1/MajaOS', token: true, auto: upd.auto, channel: 'dev', branch: 'dev', checked: upd.checked, error: null, current: cur, build: upd.build || null,
      latest, updateAvailable, newer: updateAvailable ? [latest] : [], installed: updateAvailable ? demoReleases.find((r) => r.version === cur) || null : latest, history: [],
      install: { ok: true, reason: null }, running: !!(upd.job && !upd.job.finished) };
  }
  // Debian itself, like lib/debian.js: four updates waiting (two security), automatic updates on, apt simulated (~8 s).
  const deb = { schedule: { every: 'off', time: '03:00', day: 0, date: null, reboot: false, next: null, last: null }, auto: true, kernel: '6.12.48+deb13-amd64', newKernel: null, job: null,
    updates: [['openssl', 'stable-security', '3.5.4-1~deb13u1', '3.5.1-1'], ['libssl3t64', 'stable-security', '3.5.4-1~deb13u1', '3.5.1-1'],
      ['tzdata', 'stable-updates', '2026b-0+deb13u1', '2026a-0+deb13u1'], ['linux-image-amd64', 'stable', '6.12.52-1', '6.12.48-1']] };
  const DEB_STEPS = { check: [[0, 'Fetching the package lists…'], [2500, null]],
    upgrade: [[0, 'Fetching the package lists…'], [2000, 'Installing the updates…'], [7000, 'Cleaning up…'], [8000, null]],
    'auto-on': [[0, 'Installing unattended-upgrades and needrestart…'], [3000, null]], 'auto-off': [[0, null]],
    nvidia: [[0, 'Fetching the package lists…'], [1500, 'Installing the kernel headers…'], [3000, 'Installing the NVIDIA driver (this takes a few minutes)…'],
      [7000, 'Installing GPU support for Docker…'], [9000, 'Restarting Docker (the apps are back in a moment)…'], [10500, null]] };
  // The RTX 3060 Ti of the demo has its driver; /?nvidia=0 shows a server where it still has to be installed.
  let ollamaNoGpu = (() => { try { return new URLSearchParams(location.search).get('ollamagpu') === '0'; } catch (e) { return false; } })();
  // /?virt=0: virtualization is off in the BIOS (the warning in the welcome wizard and on the VM page).
  const demoVirt = (() => { try { return new URLSearchParams(location.search).get('virt') === '0'; } catch (e) { return false; } })()
    ? { enabled: false, vendor: 'amd', reason: 'bios' } : { enabled: true, vendor: 'amd', reason: null };
  const noDriver = (() => { try { return new URLSearchParams(location.search).get('nvidia') === '0'; } catch (e) { return false; } })();
  const nvidia = { cards: ['GeForce RTX 3060 Ti'], installed: !noDriver, loaded: !noDriver, version: noDriver ? null : '550.163.01', toolkit: !noDriver, docker: !noDriver, secureBoot: false, reboot: false };
  function debProgress() {
    const j = deb.job; if (!j) return { state: 'idle', running: false, lines: [] };
    const el = Date.now() - j.start, steps = DEB_STEPS[j.action];
    let msg = steps[0][1];
    for (const [at, m] of steps) if (el >= at) msg = m;
    if (msg === null && !j.finished) {
      j.finished = true;
      if (j.action === 'upgrade') { deb.updates = []; deb.newKernel = '6.12.52+deb13-amd64'; }
      if (j.action === 'auto-on') deb.auto = true;
      if (j.action === 'auto-off') deb.auto = false;
      if (j.action === 'nvidia') Object.assign(nvidia, { installed: true, toolkit: true, docker: true, reboot: true });
    }
    const lines = ['Hit:1 http://deb.debian.org/debian trixie InRelease', 'Get:2 http://security.debian.org/debian-security trixie-security InRelease [43.4 kB]', 'Reading package lists...'];
    if (j.action === 'upgrade' && el > 2000) lines.push(...deb.lastUpdates.map(([n, , v]) => `Setting up ${n} (${v}) ...`));
    const percent = msg === null ? 100 : j.action !== 'upgrade' ? null : el < 2000 ? 5 : el < 7000 ? Math.round(10 + 85 * (el - 2000) / 5000) : 97;
    return { action: j.action, state: msg === null ? 'done' : 'running', running: msg !== null, message: msg || 'Done.', percent, started: new Date(j.start).toISOString(), lines };
  }
  function debStatus() {
    debProgress();
    const list = deb.updates.map(([name, suite, version, from]) => ({ name, suite, version, arch: 'amd64', from, security: /-security/.test(suite) }));
    const kernel = deb.newKernel || deb.kernel;
    return { os: 'Debian GNU/Linux 13 (trixie)', version: '13.7', kernel: deb.kernel, newestKernel: kernel, updates: list, security: list.filter((x) => x.security).length,
      listsAt: new Date(Date.now() - 5 * 3600000).toISOString(),
      auto: { installed: true, enabled: deb.auto, last: { at: new Date(Date.now() - 9 * 3600000).toISOString().slice(0, 19), packages: ['libc6', 'libc-bin'], ok: true, nothing: false } }, needrestart: true,
      reboot: { required: !!deb.newKernel || nvidia.reboot, packages: [...(deb.newKernel ? ['linux-image-6.12.52+deb13-amd64'] : []), ...(nvidia.reboot ? ['nvidia-driver'] : [])], zfsReady: true },
      job: deb.job ? { ...debProgress() } : null, nvidia: (({ reboot, ...x }) => copy(x))(nvidia), schedule: copy(deb.schedule) };
  }
  function debStart(action) {
    if (!DEB_STEPS[action]) throw err('Unknown action.');
    if (deb.job && debProgress().running) throw err('apt is already running. Wait until it is done.', 409);
    deb.lastUpdates = deb.updates; deb.job = { action, start: Date.now() };
    return { started: true, action };
  }
  function updGet() {
    if (upd.channel === 'dev') return updDev();
    const list = demoReleases.filter((r) => upd.channel === 'beta' || !r.prerelease), cur = upd.current || '0.2.0';
    const i = Math.max(0, list.findIndex((r) => r.version === cur)), newer = list.slice(0, i);
    return { repo: 'lennertvh1/MajaOS', token: true, auto: upd.auto, channel: upd.channel, checked: upd.checked, error: null, current: cur,
      build: upd.build || null, latest: list[0], updateAvailable: newer.length > 0, newer, installed: demoReleases.find((r) => r.version === cur) || null, history: list.slice(i),
      install: { ok: true, reason: null }, running: !!(upd.job && !upd.job.finished) };
  }
  // Update now, simulated: the same steps as lib/updater.js + lib/update-helper.sh, with a restart during which the server is briefly gone.
  const UPD_PLAN = [[0, 'download', 2], [4000, 'extract', 42, 'Unpacking…'], [5000, 'verify', 50, 'Verifying the new version…'],
    [6500, 'handover', 56, 'Ready to install…'], [7000, 'backup', 60, 'Backing up version {from}…'],
    [8500, 'install', 68, 'Installing new files…'], [10000, 'restart', 85, 'Restarting MajaOS…'],
    [13500, 'check', 92, 'Checking that version {version} runs properly…'], [15500, 'done', 100, 'Updated to version {version}.']];
  function updProgress() {
    const j = upd.job; if (!j) return { state: 'idle' };
    const ms = Date.now() - j.start;
    if (ms > 10500 && ms < 13500) throw err('Failed to fetch', 503); // the server restarts
    const [, step, pct, msg] = UPD_PLAN.filter((x) => x[0] <= ms).pop();
    const fill = (m) => m.replace('{from}', j.from).replace('{version}', j.version);
    const out = { state: step === 'done' ? 'done' : 'running', step, percent: pct, version: j.version, from: j.from, message: fill(msg || 'Downloading version {version}…') };
    if (step === 'download') { const total = 1.9 * 1024 * 1024; out.bytes = Math.round(total * Math.min(1, ms / 4000)); out.total = total; out.percent = Math.round(2 + 38 * out.bytes / total); }
    if (step === 'done' && !j.finished) {
      j.finished = true;
      const dev = String(j.version).match(/^(.+)\+dev\.([0-9a-f]+)$/);
      if (dev) { upd.current = dev[1]; upd.build = { branch: 'dev', commit: DEV_HEAD.sha, date: DEV_HEAD.date }; } else { upd.current = j.version; upd.build = null; }
    }
    return out;
  }

  /* ---- date and time (like timedatectl): offset = difference with the browser's clock */
  const dt = { timezone: 'Europe/Brussels', ntp: true, servers: [], offset: 0 };
  const DEFAULT_NTP = ['0.debian.pool.ntp.org', '1.debian.pool.ntp.org', '2.debian.pool.ntp.org', '3.debian.pool.ntp.org'];
  let zones = null;
  const demoZones = () => zones || (zones = (() => { try { return Intl.supportedValuesOf('timeZone').concat('UTC').sort(); } catch (e) { return ['Europe/Brussels', 'UTC']; } })());
  function dtGet() {
    return { now: Date.now() + dt.offset, timezone: dt.timezone, ntp: dt.ntp, ntpAvailable: true, synced: dt.ntp, localRtc: false,
      server: dt.ntp ? (dt.servers[0] || DEFAULT_NTP[0]) : null, servers: dt.servers.slice(), defaultServers: DEFAULT_NTP, editable: true, timezones: demoZones() };
  }
  function dtSet(body) {
    if (body.timezone != null && !demoZones().includes(body.timezone)) throw err('Choose a time zone from the list.');
    let servers = dt.servers;
    if (body.servers != null) {
      servers = [...new Set(String(body.servers).split(/[\s,;]+/).filter(Boolean))];
      if (servers.length > 6) throw err('Enter at most 6 time servers.');
      const bad = servers.find((h) => !/^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(h) || h.includes('..'));
      if (bad) throw err('"' + bad + '" is not a valid time server. Use a name like be.pool.ntp.org or an IP address.');
    }
    const ntp = body.ntp == null ? dt.ntp : !!body.ntp;
    let offset = ntp ? 0 : dt.offset;
    if (body.time) {
      if (ntp) throw err('Turn off automatic time first to set the time yourself.', 409);
      const m = String(body.time).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
      if (!m) throw err('Enter a valid date and time.');
      // The entered time applies in the server's time zone: work out the difference with that time zone.
      const tz = body.timezone || dt.timezone, guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess)).map((x) => [x.type, +x.value || x.value]));
      const tzOff = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - guess;
      offset = guess - tzOff - Date.now();
    }
    Object.assign(dt, { timezone: body.timezone || dt.timezone, servers, ntp, offset });
    return dtGet();
  }

  /* ---- sign-in with two-step verification: real TOTP codes (RFC 6238), so you can try it with your own authenticator app.
     Password in the demo: demo. Everything stays in the memory of this tab. */
  const DEMO_PW = 'demo';
  /* ---- account: the demo starts like a new server (create an account in the welcome wizard) */
  const acct = { user: (() => { try { return localStorage.getItem('tb-demo-user') || 'demo'; } catch (e) { return 'demo'; } })(), password: null };
  function demoSetup(b) {
    if (onbDone()) throw err('There is already an account. Sign in.', 409);
    const u = String(b.user || '').trim().toLowerCase(), v = String(b.password || '');
    if (!/^[a-z][a-z0-9._-]{1,31}$/.test(u)) throw err('Choose a user name of 2 to 32 characters: lowercase letters, digits, dot, - or _, starting with a letter.');
    if (v !== String(b.repeat || '')) throw err('The two passwords do not match.');
    if (v.length < 10) throw err('Choose a password of at least 10 characters.');
    if (/^(.)\1+$/.test(v) || /^(0123456789|1234567890|wachtwoord|password)/i.test(v)) throw err('This password is too easy to guess. Choose another one.');
    acct.user = u; acct.password = v; // the password only in memory; "demo" keeps working too
    try { localStorage.setItem('tb-demo-user', u); } catch (e) { /* private window */ }
    if (b.language) { try { localStorage.setItem('tb-lang', b.language); } catch (e) { /* private window */ } }
    if (b.experience) { try { localStorage.setItem('tb-experience', String(b.experience)); } catch (e) { /* private window */ } }
    onb.passwordChanged = new Date().toISOString();
    return { ok: true, user: u };
  }
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const b32enc = (bytes) => { let bits = 0, v = 0, o = ''; for (const b of bytes) { v = (v << 8) | b; bits += 8; while (bits >= 5) { o += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } return bits ? o + B32[(v << (5 - bits)) & 31] : o; };
  const b32dec = (str) => { let bits = 0, v = 0; const o = []; for (const ch of str) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return new Uint8Array(o); };
  async function hotp(secret, ctr) {
    const key = await crypto.subtle.importKey('raw', b32dec(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const msg = new DataView(new ArrayBuffer(8)); msg.setUint32(0, Math.floor(ctr / 2 ** 32)); msg.setUint32(4, ctr >>> 0);
    const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg.buffer)), o = h[19] & 15;
    return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
  }
  const mfa = { enabled: false, secret: null, setup: null, recovery: [], lastCounter: -1, since: null, pending: null };
  const RC = 'abcdefghjkmnpqrstuvwxyz23456789';
  const newCodes = () => Array.from({ length: 10 }, () => { const s = [...crypto.getRandomValues(new Uint8Array(10))].map((x) => RC[x % RC.length]).join(''); return s.slice(0, 5) + '-' + s.slice(5); });
  async function totpCheck(secret, code, last = -1) {
    const c = String(code || '').replace(/\s/g, ''); if (!/^\d{6}$/.test(c)) return null;
    const base = Math.floor(Date.now() / 30000);
    for (let d = -1; d <= 1; d++) if (base + d > last && (await hotp(secret, base + d)) === c) return base + d;
    return null;
  }
  async function mfaCheck(code, m = mfa) {
    const ctr = await totpCheck(m.secret, code, m.lastCounter);
    if (ctr != null) { m.lastCounter = ctr; return { ok: true }; }
    const norm = String(code || '').toLowerCase().replace(/[^a-z0-9]/g, ''), i = m.recovery.findIndex((x) => x.replace('-', '') === norm);
    if (norm.length === 10 && i >= 0) { m.recovery.splice(i, 1); return { ok: true, recovery: true, recoveryLeft: m.recovery.length }; }
    return { ok: false };
  }
  // Other accounts (lib/auth.js accounts): users of Settings → Users that may also sign in, with a role.
  const demoAccounts = {}; // name → {role, password, mustChange, mfaRequired, mfa: {enabled, secret, setup, recovery, lastCounter, since}}
  let demoWho = { name: null, role: 'owner' }; // who is signed in
  let demoPend = null; // {id, who, step: mfa|password|setup, until, tries}
  const newMfa = () => ({ enabled: false, secret: null, setup: null, recovery: [], lastCounter: -1, since: null });
  const accountView = (name) => { const a = demoAccounts[name]; return a ? { name, role: a.role, mustChange: !!a.mustChange, mfaRequired: !!a.mfaRequired, mfa: !!a.mfa.enabled, created: a.created, passwordChanged: a.changed } : null; };
  const ownMfa = () => (demoWho.role === 'owner' ? mfa : demoAccounts[demoWho.name].mfa);
  const pend = (who, step) => { demoPend = { id: Math.random().toString(36).slice(2), who, step, until: Date.now() + 600000, tries: 0 }; return demoPend.id; };
  // After a step: the next one, or signed in (like next() in server.js).
  function nextStep(who, extra = {}) {
    const a = who ? demoAccounts[who] : null;
    if (a && a.mustChange) return { changePassword: true, pending: pend(who, 'password'), ...extra };
    if (a && a.mfaRequired && !a.mfa.enabled) {
      a.mfa.setup = b32enc(crypto.getRandomValues(new Uint8Array(20)));
      return { setupMfa: true, pending: pend(who, 'setup'), secret: a.mfa.setup, uri: `otpauth://totp/MajaOS:${who}?secret=${a.mfa.setup}&issuer=MajaOS&algorithm=SHA1&digits=6&period=30`, ...extra };
    }
    demoWho = a ? { name: who, role: a.role } : { name: acct.user, role: 'owner' };
    return { ok: true, ...extra };
  }
  const expired = () => Object.assign(err('Your sign-in expired. Type your password again.', 401), { expired: true, data: { expired: true } });
  // What a user account may do here (the same as USER_ROUTES in server.js).
  const USER_ROUTES = /^\/api\/(config|logout|login(\/.*)?|mfa(\/(setup|enable|disable|recovery))?|password|shares|shares\/[^/]+\/files|files\/locate)(\?.*)?$/;
  function demoAccessFor(name) {
    const out = {};
    shareList.forEach((x) => { const l = shareEffective(x)[name] || (x.guest ? 'ro' : null); if (l) out[x.name] = l; });
    return out;
  }
  function userGate(method, path) {
    if (demoWho.role !== 'user') return;
    if (!USER_ROUTES.test(path)) throw err('Your account can\'t do this. Ask an administrator.', 403);
    const m = path.match(/^\/api\/shares\/([^/?]+)\/files/);
    if (m) {
      const level = demoAccessFor(demoWho.name)[decodeURIComponent(m[1])];
      if (!level) throw err('This folder doesn\'t exist, or you have no access to it.', 404);
      if (method !== 'GET' && level !== 'rw') throw err('You may only read this folder.', 403);
    }
  }
  async function authPost(path, body) {
    if (path === '/api/login') {
      const name = String(body.user || '').trim().toLowerCase(), a = demoAccounts[name];
      let who = null;
      if (a) {
        if (String(body.password || '') !== a.password) { await wait(800); throw err('Wrong user name or password', 401); }
        who = name;
      } else {
        const pwOk = String(body.password || '') === DEMO_PW || (acct.password && body.password === acct.password);
        if (!pwOk || name !== acct.user) { await wait(800); throw err('Wrong user name or password', 401); }
      }
      if ((who ? a.mfa : mfa).enabled) return { mfa: true, pending: pend(who, 'mfa') };
      return nextStep(who);
    }
    if (path === '/api/login/mfa') {
      const p = demoPend;
      if (!p || p.id !== body.pending || p.until < Date.now() || p.step !== 'mfa') throw expired();
      const r = await mfaCheck(body.code, p.who ? demoAccounts[p.who].mfa : mfa);
      if (!r.ok) { if (++p.tries >= 5) demoPend = null; await wait(800); throw err('That code is not correct.', 401); }
      demoPend = null;
      return nextStep(p.who, { recovery: !!r.recovery, recoveryLeft: r.recoveryLeft });
    }
    if (path === '/api/login/password' || path === '/api/login/mfa-setup') {
      const p = demoPend;
      if (!p || p.id !== body.pending || p.until < Date.now() || p.step !== (path === '/api/login/password' ? 'password' : 'setup')) throw expired();
      const a = demoAccounts[p.who];
      if (path === '/api/login/password') {
        if (body.password !== body.repeat) throw err('The two passwords do not match.');
        if (String(body.password || '').length < 10) throw err('Choose a password of at least 10 characters.');
        if (body.password === a.password) throw err('Choose a password that is different from the old one.');
        Object.assign(a, { password: body.password, mustChange: false, changed: new Date().toISOString() });
        demoPend = null;
        return nextStep(p.who);
      }
      const ctr = await totpCheck(a.mfa.setup, body.code);
      if (ctr == null) throw err('That code is not correct. Check the clock on your phone and type the code the app shows now.');
      const codes = newCodes();
      Object.assign(a.mfa, { enabled: true, secret: a.mfa.setup, setup: null, recovery: codes.slice(), lastCounter: ctr, since: new Date().toISOString() });
      demoPend = null;
      demoWho = { name: p.who, role: a.role };
      return { ok: true, recovery: codes };
    }
    const action = path.slice('/api/mfa/'.length), m = ownMfa();
    const pwOk = demoWho.role === 'owner' ? String(body.password || '') === DEMO_PW : body.password === demoAccounts[demoWho.name].password;
    if (action === 'enable') {
      if (!m.setup) throw err('Linking took too long. Start again.', 410);
      const ctr = await totpCheck(m.setup, body.code);
      if (ctr == null) throw err('That code is not correct. Check the clock on your phone and type the code the app shows now.');
      const codes = newCodes();
      Object.assign(m, { enabled: true, secret: m.setup, setup: null, recovery: codes.slice(), lastCounter: ctr, since: new Date().toISOString() });
      return { recovery: codes };
    }
    if (!pwOk) { await wait(800); throw err('Wrong password', 401); }
    if (action === 'setup') {
      if (m.enabled) throw err('Two-step verification is already on. Turn it off first to link again.', 409);
      m.setup = b32enc(crypto.getRandomValues(new Uint8Array(20)));
      return { secret: m.setup, uri: `otpauth://totp/MajaOS:${demoWho.name || 'demo'}?secret=${m.setup}&issuer=MajaOS&algorithm=SHA1&digits=6&period=30` };
    }
    if (action === 'disable' && demoWho.role !== 'owner' && demoAccounts[demoWho.name].mfaRequired) throw err('Two-step verification is required for your account. Ask an administrator to change that first.', 409);
    if (!(await mfaCheck(body.code, m)).ok) { await wait(800); throw err('That code is not correct.', 401); }
    if (action === 'disable') { Object.assign(m, { enabled: false, secret: null, recovery: [], lastCounter: -1, since: null }); return { ok: true }; }
    if (action === 'recovery') { m.recovery = newCodes(); return { recovery: m.recovery.slice() }; }
    throw err('Unknown endpoint', 404);
  }
  const demoLang = () => { try { return localStorage.getItem('tb-lang') || 'en'; } catch (e) { return 'en'; } };
  const demoExperience = () => {
    try {
      const v = localStorage.getItem('tb-experience');
      if (v === 'standard') return 'beginner';
      return v === 'beginner' || v === 'expert' ? v : 'beginner';
    } catch (e) { return 'beginner'; }
  };
  function demoAbout() {
    return {
      hostname: net.hostname, os: 'Debian GNU/Linux 13 (trixie)', kernel: '6.12.48+deb13-amd64', arch: 'x86_64', uptime: Math.round((Date.now() - bootTime) / 1000),
      timezone: 'Europe/Brussels', cpu: { brand: 'AMD Ryzen 7 5700X 8-Core Processor', cores: 8, threads: 16 }, memory: 32 * GB,
      ecc: { active: true, mode: 'SECDED', corrected: 0 }, gpus: ['NVIDIA GeForce RTX 3060 Ti'],
      board: { vendor: 'ASRock', product: 'B550M Steel Legend', boardVendor: 'ASRock', board: 'B550M Steel Legend', bios: 'P3.20', biosDate: '06/13/2025' },
      addresses: [{ interface: 'br0', address: net.links[1].ipv4[0].address.split('/')[0] }],
      versions: { majaos: '0.2.0', node: '20.19.2', docker: '28.5.1', compose: '2.40.0', zfs: '2.3.2', libvirt: '11.3.0', hypervisor: 'QEMU 10.0.2' },
    };
  }
  const net = {
    hostname: 'demo', manager: 'ifupdown', editable: true, physical: ['enp5s0', 'enp6s0'], dns: ['192.168.1.1', '1.1.1.1'], resolvManaged: false, pending: null,
    bond: null, canBond: true, // like applyBond in lib/network.js: the ports used together
    links: [
      { name: 'enp5s0', mac: 'a8:a1:59:3c:21:7e', up: true, state: 'UP', kind: 'ethernet', master: 'br0', ipv4: [], ipv6: [], gateway: null, speed: 2500 },
      { name: 'br0', mac: 'a8:a1:59:3c:21:7e', up: true, state: 'UP', kind: 'bridge', master: null, ipv4: [{ address: '192.168.1.10/24', dynamic: false }], ipv6: [], gateway: '192.168.1.1', speed: null },
      { name: 'enp6s0', mac: 'a8:a1:59:3c:21:7f', up: false, state: 'DOWN', kind: 'ethernet', master: null, ipv4: [], ipv6: [], gateway: null, speed: null },
    ],
    // Like cardConfigs in lib/network.js: what the file says per card.
    cards: {
      enp5s0: { mode: 'static', address: '192.168.1.10/24', gateway: '192.168.1.1', dns: ['192.168.1.1', '1.1.1.1'], bridge: true, bridgeName: 'br0' },
      enp6s0: { mode: 'dhcp', address: '', gateway: '', dns: [], bridge: false, bridgeName: 'br0' },
    },
    config: { interface: 'enp5s0', mode: 'static', address: '192.168.1.10/24', gateway: '192.168.1.1', dns: ['192.168.1.1', '1.1.1.1'], bridge: true, bridgeName: 'br0' },
  };
  let netBackup = null;
  function tickNet() { if (net.pending && Date.now() > net.pending.until) { Object.assign(net, JSON.parse(netBackup)); net.pending = null; } }
  function demoNetPost(path, body) {
    tickNet();
    if (path === '/api/network/hostname') {
      const h = String(body.hostname || '').trim().toLowerCase();
      if (!/^(?=.{1,63}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(h)) throw err('A hostname consists of letters, digits and -, and is at most 63 characters long.');
      net.hostname = h; return { hostname: h };
    }
    if (path === '/api/network/confirm' || path === '/api/network/revert') {
      if (!net.pending) throw err('No network settings are waiting for confirmation.', 409);
      if (path.endsWith('revert')) Object.assign(net, JSON.parse(netBackup));
      net.pending = null; return { ok: true };
    }
    if (net.pending) throw err('New network settings are already waiting for confirmation.', 409);
    if (path === '/api/network/bond') {
      const { pending, ...rest } = net; netBackup = JSON.stringify(rest);
      const brCfg = { ...net.config, bridge: true, bridgeName: 'br0' };
      const link = (name) => net.links.find((l) => l.name === name);
      net.links = net.links.filter((l) => l.name !== 'bond0');
      if (body.enabled) {
        const cards = (body.cards || []).filter((c) => net.physical.includes(c));
        if (cards.length < 2) throw err('Choose at least two network cards to use together.');
        const active = cards.find((c) => link(c) && link(c).up) || cards[0];
        net.bond = { name: 'bond0', cards, active, mode: 'fault-tolerance (active-backup)', slaves: cards.map((c) => ({ name: c, up: !!(link(c) && link(c).up), speed: link(c) && link(c).speed })) };
        for (const c of cards) { net.cards[c] = { ...brCfg, bond: 'bond0' }; link(c).master = 'bond0'; }
        net.links.push({ name: 'bond0', mac: link(cards[0]).mac, up: true, state: 'UP', kind: 'bond', master: 'br0', ipv4: [], ipv6: [], gateway: null, speed: null });
      } else {
        if (!net.bond) throw err('The network cards are not used together.', 409);
        const primary = net.bond.active || net.bond.cards[0];
        for (const c of net.bond.cards) {
          net.cards[c] = c === primary ? { ...brCfg } : { mode: 'dhcp', address: '', gateway: '', dns: [], bridge: false, bridgeName: 'br0' };
          link(c).master = c === primary ? 'br0' : null;
        }
        net.config = { ...brCfg, interface: primary };
        net.bond = null;
      }
      net.pending = { until: Date.now() + 120000 };
      return { pending: net.pending };
    }
    if (path === '/api/network/reset') {
      const { pending, ...rest } = net; netBackup = JSON.stringify(rest);
      net.config = { interface: 'enp5s0', mode: 'dhcp', address: '', gateway: '', dns: [], bridge: true, bridgeName: 'br0' };
      net.cards = { enp5s0: { ...net.config }, enp6s0: { mode: 'dhcp', address: '', gateway: '', dns: [], bridge: false, bridgeName: 'br0' } };
      net.pending = { until: Date.now() + 120000 };
      return { pending: net.pending, address: null };
    }
    const ip = /^(\d{1,3}\.){3}\d{1,3}$/;
    let address = null;
    if (body.mode === 'static') {
      const [a, pre] = String(body.address || '').split('/');
      if (!ip.test(a) || !(Number(pre) >= 8 && Number(pre) <= 32)) throw err('Fill in the IP address with the netmask length, e.g. 192.168.1.10/24.');
      if (!ip.test(String(body.gateway || ''))) throw err('Fill in the gateway, usually your router\'s address (e.g. 192.168.1.1).');
      if (a.split('.').slice(0, 3).join('.') !== body.gateway.split('.').slice(0, 3).join('.')) throw err('The gateway is not in the same network as the IP address.');
      const dns = String(body.dns || '').split(/[\s,]+/).filter(Boolean);
      const bad = dns.find((d) => !ip.test(d)); if (bad) throw err('"' + bad + '" is not a valid DNS address.');
      if (!dns.length) throw err('Fill in at least one DNS server, e.g. your router or 1.1.1.1.');
      address = a;
    }
    const { pending, ...rest } = net; netBackup = JSON.stringify(rest);
    if (!net.physical.includes(body.interface)) throw err('Choose one of the server\'s network cards.');
    net.config = { ...net.config, interface: body.interface, mode: body.mode, address: body.address, gateway: body.gateway, dns: String(body.dns || '').split(/[\s,]+/).filter(Boolean), bridge: !!body.bridge };
    // A bridge is on one card: putting another card in br0 takes it off the first.
    if (body.bridge) for (const k of Object.keys(net.cards)) net.cards[k] = { ...net.cards[k], bridge: false };
    net.cards[body.interface] = { mode: body.mode, address: body.mode === 'static' ? body.address : '', gateway: body.mode === 'static' ? body.gateway : '', dns: net.config.dns, bridge: !!body.bridge, bridgeName: 'br0' };
    if (net.config.dns.length) net.dns = [...net.config.dns];
    net.pending = { until: Date.now() + 120000 };
    // In the demo the page stays at the same address, so you can confirm right away.
    return { pending: net.pending, address: null };
  }

  /* ---- Docker networks: pihole has its own address in the home network (macvlan on br0) */
  const dnets = [
    { name: 'bridge', driver: 'bridge', subnet: '172.17.0.0/16', gateway: '172.17.0.1' },
    { name: 'host', driver: 'host' }, { name: 'none', driver: 'null' },
    // /?lanport=1: made before br0 existed, so still on enp5s0, which is in br0 now (parentIssue in lib/dockernet.js).
    { name: 'lan', driver: 'macvlan', subnet: '192.168.1.0/24', gateway: '192.168.1.1', ipRange: '192.168.1.192/27', parent: /lanport=1/.test(location.search) ? 'enp5s0' : 'br0', ours: true },
    { name: 'proxy', driver: 'bridge', subnet: '172.20.0.0/24', gateway: '172.20.0.1', ours: true },
    { name: 'media_default', driver: 'bridge', subnet: '172.18.0.0/16', gateway: '172.18.0.1', compose: 'media' },
  ].map((n, i) => ({ id: (i + 1).toString(16).padStart(12, 'a'), builtin: ['bridge', 'host', 'none'].includes(n.name), internal: false,
    subnet: null, gateway: null, ipRange: null, parent: null, compose: null, ours: false, created: new Date(Date.now() - 30 * 86400000).toISOString(), ...n }));
  // Which app is in which custom network (the rest is in the default network of its compose project).
  const appNet = { pihole: { net: 'lan', ip: '192.168.1.53' }, 'nginx-proxy-manager': { net: 'proxy', ip: '' }, vaultwarden: { net: 'proxy', ip: '' },
    nextcloud: { net: 'proxy', ip: '' }, jellyfin: { net: 'media_default', ip: '' }, qbittorrent: { net: 'media_default', ip: '' } };
  const ownIpNet = (name) => { const n = dnets.find((x) => x.name === name); return !!n && /^(macvlan|ipvlan)$/.test(n.driver); };
  const ip4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const ipN = (ip) => ip.split('.').reduce((x, o) => x * 256 + Number(o), 0);
  function cidr(sv, min = 8, max = 30) {
    const [ip, p] = String(sv || '').trim().split('/');
    if (!ip4.test(ip) || ip.split('.').some((o) => Number(o) > 255) || !/^\d{1,2}$/.test(p || '') || Number(p) < min || Number(p) > max) return null;
    const size = 2 ** (32 - Number(p)), base = ipN(ip) - (ipN(ip) % size);
    return { base, size, prefix: Number(p), text: [16777216, 65536, 256, 1].map((d) => Math.floor(base / d) % 256).join('.') + '/' + p };
  }
  const inCidr = (c, ip) => ipN(ip) >= c.base && ipN(ip) < c.base + c.size;
  const overlap = (a, b) => a.base < b.base + b.size && b.base < a.base + a.size;
  // Free address in a network's IP range, the way Docker hands one out.
  function freeIp(n) {
    const r = cidr(n.ipRange || n.subnet, 8, 32); if (!r) return '';
    const used = new Set(Object.values(appNet).filter((x) => x.net === n.name).map((x) => x.ip).concat(n.gateway));
    for (let i = 2; i < r.size - 1; i++) { const ip = [16777216, 65536, 256, 1].map((d) => Math.floor((r.base + i) / d) % 256).join('.'); if (!used.has(ip)) return ip; }
    return '';
  }
  // The addresses apps may get in the home network (lib/dockernet.js appRange): own, or the network's IP range.
  let dRange = null; // {from, to}
  const numToIp = (n) => [16777216, 65536, 256, 1].map((d) => Math.floor(n / d) % 256).join('.');
  function dAppRange() {
    if (dRange) return { ...dRange, custom: true };
    const r = cidr('192.168.1.192/27', 8, 32);
    return { from: numToIp(r.base), to: numToIp(Math.min(r.base + r.size - 1, ipN('192.168.1.254'))), custom: false };
  }
  function dFreeLanIp() {
    const r = dAppRange(), used = new Set([...Object.values(appNet).map((x) => x.ip), '192.168.1.1', '192.168.1.10', ...Object.values(dshims).map((x) => (x === 'server' ? '' : x))]);
    for (let i = ipN(r.from); i <= ipN(r.to); i++) if (!used.has(numToIp(i))) return numToIp(i);
    return null;
  }
  // The server's own address in an own-address network (lib/macvlanshim.js): lan has one from the start.
  const dshims = { lan: '192.168.1.223' }; // an address, or 'server' = the server's own address (192.168.1.10)
  const shimTop = (n) => { const r = cidr(n.ipRange || n.subnet); if (!r) return null; const p = r.text.split('/')[0].split('.').map(Number), size = 2 ** (32 - Number(r.text.split('/')[1]));
    const last = p[3] + size - 1; return p.slice(0, 3).join('.') + '.' + Math.min(last, 254); };
  function dnetList() {
    const networks = dnets.map((n) => ({ ...copy(n), containers: apps.filter((a) => (appNet[a.name] ? appNet[a.name].net : a.compose + '_default') === n.name)
      .map((a) => ({ name: a.name, ip: appNet[a.name] && appNet[a.name].ip ? appNet[a.name].ip : null })).sort((x, y) => x.name.localeCompare(y.name)),
      ...(/^(macvlan|ipvlan)$/.test(n.driver) ? { shim: { enabled: !!dshims[n.name], server: dshims[n.name] === 'server', address: dshims[n.name] === 'server' ? '192.168.1.10' : dshims[n.name] || shimTop(n),
        serverAddress: n.subnet === '192.168.1.0/24' ? '192.168.1.10' : null, mac: n.driver === 'ipvlan' ? '04:7c:16:aa:bb:cc' : '02:5e:a1:' + n.id.slice(-6).match(/../g).join(':'), dev: 'mshim' + n.id.slice(-8), up: !!dshims[n.name], error: null } } : {}),
      ...(/^(macvlan|ipvlan)$/.test(n.driver) && n.parent === 'enp5s0' ? { parentIssue: { reason: 'port', moveTo: 'br0' } } : {}) }))
      .sort((a, b) => (a.builtin - b.builtin) || a.name.localeCompare(b.name));
    const lanNet = networks.find((n) => /^(macvlan|ipvlan)$/.test(n.driver));
    if (lanNet) lanNet.appRange = dAppRange();
    return { networks, parents: [{ name: 'br0', kind: 'bridge', address: '192.168.1.10', subnet: '192.168.1.0/24', gateway: '192.168.1.1' }],
      lanRange: { ...dAppRange(), subnet: '192.168.1.0/24', network: lanNet ? lanNet.name : null } };
  }
  function dSetRange(b) {
    const from = String(b.from || '').trim(), to = String(b.to || '').trim();
    if (!from && !to) { dRange = null; return dnetList(); }
    for (const v of [from, to]) if (!ip4.test(v)) throw err('"' + (v || '–') + '" is not a valid IP address.');
    for (const v of [from, to]) {
      if (!inCidr(cidr('192.168.1.0/24', 0, 32), v)) throw err('The address ' + v + ' is not in your home network (192.168.1.0/24).');
      if (/\.(0|255)$/.test(v)) throw err(v + ' can\'t be used as an address in 192.168.1.0/24. Choose another address.');
    }
    if (ipN(from) > ipN(to)) throw err('The first address must come before the last one.');
    dRange = { from, to };
    return dnetList();
  }
  function dnetCreate(f) {
    const name = String(f.name || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(name)) throw err('Choose a name with letters, digits, -, _ or . (at most 63 characters), e.g. homenet.');
    if (dnets.some((n) => n.name === name)) throw err('A network named ' + name + ' already exists. Choose another name.', 409);
    const driver = String(f.driver || 'bridge'); if (!['bridge', 'macvlan', 'ipvlan'].includes(driver)) throw err('Choose a network type: bridge, macvlan or ipvlan.');
    const own = driver !== 'bridge';
    const st = String(f.subnet || '').trim(), sn = st ? cidr(st) : null;
    if (st && !sn) throw err('"' + st + '" is not a valid subnet. Write it as 192.168.1.0/24.');
    if (own && !sn) throw err('Enter the subnet of your home network, e.g. 192.168.1.0/24.');
    const gw = String(f.gateway || '').trim();
    if (gw && !ip4.test(gw)) throw err('"' + gw + '" is not a valid IP address for the gateway.');
    if (gw && !sn) throw err('Also enter the subnet when you choose a gateway.');
    if (gw && !inCidr(sn, gw)) throw err('The gateway ' + gw + ' is not in the subnet ' + sn.text + '.');
    if (own && !gw) throw err('Fill in the gateway, usually your router\'s address (e.g. 192.168.1.1).');
    const rt = own ? String(f.ipRange || '').trim() : '', rg = rt ? cidr(rt, 8, 32) : null;
    if (rt && !rg) throw err('"' + rt + '" is not a valid IP range. Write it as 192.168.1.192/27.');
    if (rg && !(rg.prefix >= sn.prefix && inCidr(sn, rt.split('/')[0]))) throw err('The IP range ' + rg.text + ' is not in the subnet ' + sn.text + '.');
    if (own && f.parent !== 'br0') throw err('Choose the network card (or bridge) connected to your home network.');
    if (sn) {
      const clash = dnets.find((n) => n.subnet && overlap(sn, cidr(n.subnet, 0, 32)));
      if (clash) throw err('The subnet ' + sn.text + ' overlaps with the network ' + clash.name + ' (' + clash.subnet + '). Choose another subnet.', 409);
      if (!own && overlap(sn, cidr('192.168.1.0/24'))) throw err('The subnet ' + sn.text + ' is the network of br0. A bridge needs its own subnet, e.g. 172.30.0.0/24. Choose macvlan or ipvlan for addresses in your home network.', 409);
    }
    let subnet = sn ? sn.text : null, gateway = gw || null;
    if (!sn) { for (let i = 21; dnets.some((n) => n.subnet === '172.' + i + '.0.0/16'); i++) subnet = '172.' + (i + 1) + '.0.0/16'; subnet = subnet || '172.21.0.0/16'; gateway = subnet.replace('0.0/16', '0.1'); }
    dnets.push({ id: Math.random().toString(16).slice(2, 14).padEnd(12, '0'), name, driver, builtin: false, internal: !own && !!f.internal, subnet, gateway,
      ipRange: rg ? rg.text : null, parent: own ? 'br0' : null, compose: null, ours: true, created: new Date().toISOString() });
    return { id: dnets[dnets.length - 1].id, name };
  }
  function dnetDelete(name) {
    const n = dnets.find((x) => x.name === name); if (!n) throw err('network ' + name + ' not found', 404);
    if (n.builtin) throw err('The network ' + n.name + ' belongs to Docker itself and cannot be deleted.');
    const users = dnetList().networks.find((x) => x.name === name).containers;
    if (users.length) throw err('The network ' + n.name + ' is still used by ' + (users.map((c) => c.name).join(', ')) + '. Move those apps out first.', 409);
    dnets.splice(dnets.indexOf(n), 1);
    return { removed: n.name };
  }
  // Set the network of an app. With its own address there are no ports on the server and the WebUI points to that address.
  // Like networkFor() in lib/dockernet.js: a fixed address on the default network → the shared maja network.
  function majaNet() {
    let n = dnets.find((x) => x.name === 'maja');
    if (!n) { n = { id: 'maja0000', name: 'maja', driver: 'bridge', builtin: false, internal: false, subnet: '172.30.0.0/16', gateway: '172.30.0.1', ipRange: null, parent: null, compose: null, ours: true, containers: [] }; dnets.push(n); }
    return n;
  }
  function setAppNet(a, network, ip) {
    if (ip && (network === 'host' || network === 'none')) throw err('A fixed IP address doesn\'t work with the host network or without a network.');
    if (ip && (!network || network === 'bridge')) network = majaNet().name;
    if (network === '@lan') network = (dnets.find((n) => /^(macvlan|ipvlan)$/.test(n.driver)) || {}).name || 'lan';
    // Own address in the home network: from the addresses for apps (an app keeps its own), like checkLanIp().
    if (ownIpNet(network) && ip === '192.168.1.10') throw err(ip + ' is the server\'s own address. Choose another address.', 409);
    if (ownIpNet(network) && !ip && !(appNet[a.name] && appNet[a.name].net === network)) {
      ip = dFreeLanIp();
      if (!ip) { const r = dAppRange(); throw err('There is no free address left from ' + r.from + ' to ' + r.to + '. Make the range larger in Settings → Docker networks.', 409); }
    }
    if (ip && Object.entries(appNet).some(([app, x]) => x.ip === ip && app !== a.name)) {
      throw err(ip + ' is already used by ' + Object.entries(appNet).find(([app, x]) => x.ip === ip && app !== a.name)[0] + '. Choose another address.', 409);
    }
    if (!network || network === 'host' || network === 'none' || network === 'bridge') { delete appNet[a.name]; return; }
    const n = dnets.find((x) => x.name === network); if (!n) throw err('The network ' + network + ' does not exist. Create it in Settings → Docker networks or choose another network.');
    if (ip && !ip4.test(ip)) throw err('"' + ip + '" is not a valid IP address.');
    if (ip && !inCidr(cidr(n.subnet, 0, 32), ip)) throw err('The address ' + ip + ' is not in this network\'s subnet ' + n.subnet + '.');
    appNet[a.name] = { net: network, ip: ip || (ownIpNet(network) ? freeIp(n) : '') };
  }

  /* ---- layout of the home screen: two folders, the rest follows by itself */
  let layout = { items: [
    { folder: 'fsystem', name: 'System', apps: ['storage', 'shares', 'vms', 'store', 'files', 'backup'].map((page) => ({ page })) },
    'jellyfin', 'immich', 'nextcloud', 'paperless-ngx', 'vaultwarden',
    { folder: 'fsmarthome', name: 'Home automation', apps: ['mosquitto', 'zigbee2mqtt', 'whisper', 'piper', 'frigate'] },
    { folder: 'fai', name: 'AI', apps: ['ollama', 'open-webui'] }] };
  function saveLayout(b) {
    if (!b || !Array.isArray(b.items)) throw err('The layout is not valid.');
    const seen = new Set(), widgets = new Set(), vms = new Set(), pages = new Set(), cuts = new Set();
    const cell = (n, d) => (Number.isInteger(n) && n >= 1 && n <= 8 ? n : d);
    const items = b.items.map((it) => {
      if (typeof it === 'string') { if (seen.has(it)) return null; seen.add(it); return it; }
      if (it && it.widget) {
        const id = String(it.widget);
        if (!/^[a-z]{2,16}$/.test(id) || widgets.has(id)) return null;
        widgets.add(id);
        return { widget: id, w: cell(it.w, 2), h: cell(it.h, 2) };
      }
      if (it && it.page) {
        const id = String(it.page);
        if (!['storage', 'shares', 'vms', 'store', 'files', 'backup'].includes(id) || pages.has(id)) return null;
        pages.add(id);
        return { page: id };
      }
      if (it && it.vm) {
        const name = String(it.vm);
        if (!/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,62}$/.test(name) || vms.has(name)) return null;
        vms.add(name); return { vm: name };
      }
      if (it && it.shortcut != null) {
        const id = String(it.shortcut);
        if (!/^s[0-9a-f]{8}$/.test(id)) throw err('"' + id + '" is not a valid shortcut.');
        if (cuts.has(id)) return null;
        cuts.add(id);
        return { shortcut: id };
      }
      if (it && it.heading != null) {
        const id = String(it.heading);
        if (!/^h[0-9a-z]{1,16}$/.test(id)) throw err('A heading in the layout is not valid.');
        return { heading: id, name: String(it.name || '').trim().slice(0, 60) };
      }
      if (it && it.spacer != null) {
        if (!/^g[0-9a-z]{1,16}$/.test(String(it.spacer))) throw err('An empty spot in the layout is not valid.');
        return { spacer: String(it.spacer) };
      }
      const members = [];
      for (const n of it.apps || []) {
        if (n && typeof n === 'object' && n.page) {
          const id = String(n.page);
          if (!['storage', 'shares', 'vms', 'store', 'files', 'backup'].includes(id) || pages.has(id)) continue;
          pages.add(id);
          members.push({ page: id });
        } else if (typeof n === 'string' && !seen.has(n)) { seen.add(n); members.push(n); }
      }
      return members.length > 1 ? { folder: it.folder, name: String(it.name || 'Folder').slice(0, 40), apps: members } : members[0] || null;
    }).filter(Boolean);
    const ok = (a) => [...new Set((Array.isArray(a) ? a : []).filter((x) => /^[a-z]{2,16}$/.test(x)))];
    layout = { items, widgets: { order: ok(b.widgets && b.widgets.order), hidden: ok(b.widgets && b.widgets.hidden) } };
    return copy(layout);
  }

  /* ---- shortcuts on the home screen (external addresses) */
  let shortcuts = [];
  function cutPublic(s) { return { id: s.id, name: s.name, url: s.url, icon: s.icon || null }; }
  function cutUrl(raw) {
    let text = String(raw == null ? '' : raw).trim();
    if (text && !/^[a-z][a-z0-9+.-]*:/i.test(text)) text = 'https://' + text;
    let u;
    try { u = new URL(text); }
    catch (e) { throw err('That is not a valid address. Start it with http:// or https://.'); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw err('The address must start with http:// or https://.');
    if (u.username || u.password) throw err('Leave the user name and password out of the address.');
    u.hash = '';
    if (u.href.length > 2000) throw err('That address is too long.');
    return u.href;
  }
  async function cutFetchIcon(url) {
    try {
      const res = await fetch('/api/shortcuts/fetch-icon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data.icon || !/^data:image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(data.icon) || data.icon.length > 800000) return null;
      return data.icon;
    } catch (e) { return null; }
  }
  async function cutCheck(body, prev) {
    const name = String(body.name == null ? '' : body.name).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
    if (!name) throw err('Choose a name.');
    const url = cutUrl(body.url);
    let icon = prev ? prev.icon : null, iconFetched;
    if (body.icon) {
      if (!/^data:image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(body.icon) || String(body.icon).length > 800000) throw err('The icon has to be a PNG, JPEG, GIF, WebP or ICO image.');
      icon = body.icon;
    } else if (body.fetchIcon) {
      iconFetched = false;
      const got = await cutFetchIcon(url);
      if (got) { icon = got; iconFetched = true; }
    }
    return { name, url, icon, iconFetched };
  }
  async function cutCreate(body) {
    if (shortcuts.length >= 200) throw err('There are already 200 shortcuts. Remove one first.');
    const c = await cutCheck(body, null);
    const item = { id: 's' + Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0'), name: c.name, url: c.url, icon: c.icon };
    shortcuts.push(item);
    return { ...cutPublic(item), iconFetched: c.iconFetched };
  }
  async function cutUpdate(id, body) {
    const item = shortcuts.find((x) => x.id === id);
    if (!item) throw err('Unknown shortcut.', 404);
    const c = await cutCheck(body, item);
    item.name = c.name; item.url = c.url; item.icon = c.icon;
    return { ...cutPublic(item), iconFetched: c.iconFetched };
  }
  function cutRemove(id) {
    const i = shortcuts.findIndex((x) => x.id === id);
    if (i < 0) throw err('Unknown shortcut.', 404);
    shortcuts.splice(i, 1);
    return { removed: id };
  }

  /* ---- shared folders (Samba) */
  const shareUsers = ['kim', 'lisa', 'tom'];
  const shareGroups = [
    { name: 'Family', comment: 'Everyone at home', members: ['kim', 'lisa', 'tom'] },
    { name: 'Parents', comment: '', members: ['lisa', 'tom'] },
  ];
  const shareList = [
    { name: 'media', path: '/tank/media', comment: 'Films, series and music', users: { lisa: 'rw' }, groups: { Family: 'ro' }, guest: false, timemachine: false },
    { name: 'photos', path: '/tank/photos', comment: '', users: {}, groups: { Parents: 'rw', Family: 'ro' }, guest: false, timemachine: false },
    { name: 'documents', path: '/tank/documents', comment: 'Taxes, house and school', users: {}, groups: { Parents: 'rw' }, guest: false, timemachine: false },
    { name: 'TimeMachine', path: '/tank/timemachine', comment: 'Backups of the Macs', users: { lisa: 'rw' }, groups: {}, guest: false, timemachine: true },
  ];
  // Like folderAccess in lib/shares.js: isos and vms datasets belong to root until made writable; vms can't be changed.
  const demoFixed = new Set();
  function shareAccess(sh) {
    const rootOwned = /\/(isos|vms)$/.test(sh.path || '') && !demoFixed.has(sh.path);
    return { ...copy(sh), writable: !rootOwned, owner: rootOwned ? 'root' : 'lennert',
      fixRefused: /\/vms$/.test(sh.path || '') ? 'This folder holds the disks of the VMs; libvirt manages their owner.' : /^\/[^/]+$/.test(sh.path || '') ? 'This is a whole pool. Share a folder on it instead.' : null };
  }
  // Like effectiveUsers in lib/shares.js.
  function shareEffective(sh, groups = shareGroups) {
    const out = { ...sh.users };
    for (const [g, l] of Object.entries(sh.groups || {})) { const gr = groups.find((x) => x.name === g); (gr ? gr.members : []).forEach((m) => { if (out[m] !== 'rw') out[m] = l; }); }
    return out;
  }
  const shareEmpty = (groups = shareGroups) => shareList.filter((x) => !x.guest && !Object.keys(shareEffective(x, groups)).length).map((x) => x.name);
  function filesDir(kids) { return { type: 'dir', mtime: Date.now(), kids }; }
  function filesFile(size, days, body, bytes) { return { type: 'file', size, mtime: Date.now() - days * 86400000, body: body || '', bytes: bytes || null }; }
  function demoJpeg() {
    const raw = atob('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/9k=');
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }
  function miniPdf(text) {
    const stream = 'BT /F1 18 Tf 36 80 Td (' + text + ') Tj ET';
    const objects = [
      '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
      '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n',
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n',
      '4 0 obj<</Length ' + stream.length + '>>stream\n' + stream + '\nendstream\nendobj\n',
      '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n',
    ];
    let body = '%PDF-1.4\n';
    const offs = [0];
    for (const o of objects) { offs.push(body.length); body += o; }
    const xrefAt = body.length;
    let xref = 'xref\n0 ' + offs.length + '\n0000000000 65535 f \n';
    for (let i = 1; i < offs.length; i++) xref += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
    return body + xref + 'trailer<</Size ' + offs.length + '/Root 1 0 R>>\nstartxref\n' + xrefAt + '\n%%EOF';
  }
  const holidayJpeg = demoJpeg();
  const taxPdf = miniPdf('MajaOS');
  const shareTrees = {
    media: filesDir({
      Movies: filesDir({ 'Dune (2021).mkv': filesFile(4.2e9, 40), 'The Holdovers.mkv': filesFile(3.1e9, 12) }),
      Series: filesDir({ 'The Bear': filesDir({ 'S03E01.mkv': filesFile(1.2e9, 8) }) }),
      Music: filesDir({ 'Radiohead — In Rainbows': filesDir({ '01 15 Step.flac': filesFile(32e6, 200) }) }),
      'readme.txt': filesFile(240, 2, 'Films, series and music on this NAS.\n'),
    }),
    photos: filesDir({
      2026: filesDir({ 'IMG_4101.HEIC': filesFile(3.2e6, 5), 'IMG_4102.HEIC': filesFile(2.8e6, 5) }),
      2025: filesDir({ 'holiday.jpg': filesFile(holidayJpeg.length, 300, '', holidayJpeg) }),
    }),
    documents: filesDir({
      Taxes: filesDir({ '2025.pdf': filesFile(taxPdf.length, 90, taxPdf) }),
      House: filesDir({ 'insurance.pdf': filesFile(180e3, 20, miniPdf('Insurance')) }),
      'todo.txt': filesFile(80, 1, 'Call the notary.\n'),
    }),
    TimeMachine: filesDir({}),
    '@zdocker': filesDir({ overlay2: filesDir({}) }),
    '@appdata': filesDir({ jellyfin: filesDir({}), immich: filesDir({}) }),
    '@vms': filesDir({
      'home-assistant': filesDir({ 'haos.qcow2': filesFile(9.6e9, 3) }),
    }),
    '@isos': filesDir({
      'debian-13.1.0-amd64-netinst.iso': filesFile(754e6, 20),
      'ubuntu-24.04.3-live-server-amd64.iso': filesFile(3.1e9, 40),
    }),
    '@backups': filesDir({ kopia: filesDir({}) }),
    '@dphotos': filesDir({ DCIM: filesDir({ 'IMG_0001.JPG': filesFile(3.2e6, 2) }) }),
    '@dsd': filesDir({ DCIM: filesDir({}) }),
  };
  let demoDisks = [
    { id: '@dphotos', name: 'PHOTOS', kind: 'disk', eject: true, media: 'usb' },
    { id: '@dsd', name: 'SD card', kind: 'disk', generic: true, eject: true, media: 'sd' },
  ];
  // Like buildPlaces in lib/volumes.js; the path stays in the demo (the server doesn't send it either).
  const placePaths = () => shareList.map((s) => ({ id: s.name, name: s.name, kind: 'share', path: s.path })).concat([
    { id: '@zdocker', name: 'docker', kind: 'folder', path: '/fast/docker' },
    { id: '@appdata', name: 'App data', kind: 'system', path: sp.appdata },
    { id: '@vms', name: 'VMs', kind: 'system', path: sp.vms },
    { id: '@isos', name: 'ISOs', kind: 'system', path: sp.isos },
    { id: '@backups', name: 'Backups', kind: 'system', path: '/tank/backups' },
  ], pools.map((p) => ({ id: '@p' + p.name, name: p.name, kind: 'pool', path: p.mountpoint || '/' + p.name })), demoDisks);
  const filePlaces = () => placePaths().map(({ path, ...p }) => p);
  function filesLocate(abs) {
    const target = String(abs || '').replace(/\/+$/, '') || '/';
    let best = null;
    if (target.startsWith('/') && !target.split('/').includes('..')) {
      for (const p of placePaths()) {
        if (!p.path || !(target === p.path || target.startsWith(p.path + '/')) || (best && best.path.length >= p.path.length)) continue;
        best = p;
      }
    }
    if (!best) throw err('The file browser cannot open this folder.', 404);
    return { place: best.id, rel: target.slice(best.path.length + 1) };
  }
  function parseFilesApi(urlPath) {
    const u = new URL(urlPath, 'http://demo.local');
    const m = u.pathname.match(/^\/api\/shares\/([^/]+)\/files$/);
    if (!m) return null;
    return {
      name: decodeURIComponent(m[1]), rel: u.searchParams.get('path') || '',
      dl: u.searchParams.get('dl') === '1', overwrite: u.searchParams.get('overwrite') === '1',
      recursive: u.searchParams.get('recursive') === '1', text: u.searchParams.get('text') === '1',
      zip: u.searchParams.get('zip') === '1', inline: u.searchParams.get('inline') === '1',
    };
  }
  function filesParts(rel) {
    const parts = String(rel || '').replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
    if (parts.some((p) => p === '..' || p.includes('\0'))) throw err('That path is not allowed.', 400);
    return parts;
  }
  function filesRoot(name) {
    if (!filePlaces().some((p) => p.id === name)) throw err(String(name).startsWith('@d') ? 'This disk is no longer connected.' : 'This folder no longer exists.', 404);
    if (!shareTrees[name]) shareTrees[name] = filesDir({});
    return shareTrees[name];
  }
  function filesWalk(name, rel, createLast) {
    const parts = filesParts(rel);
    let node = filesRoot(name), parent = null, key = '';
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (node.type !== 'dir') throw err('This file or folder does not exist (anymore).', 404);
      parent = node; key = p;
      if (!node.kids[p]) {
        if (i === parts.length - 1 && createLast) return { node: null, parent, key, parts, missing: true };
        throw err('This file or folder does not exist (anymore).', 404);
      }
      node = node.kids[p];
    }
    return { node, parent, key, parts, missing: false };
  }
  function filesList(q) {
    const w = filesWalk(q.name, q.rel);
    if (w.node.type !== 'dir') throw err('This is a file, not a folder.', 400);
    const items = Object.keys(w.node.kids).map((name) => {
      const n = w.node.kids[name];
      return { name, type: n.type, size: n.type === 'file' ? n.size : null, mtime: new Date(n.mtime).toISOString() };
    }).sort((a, b) => (a.type === 'dir' ? 0 : 1) - (b.type === 'dir' ? 0 : 1) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    return { share: q.name, path: filesParts(q.rel).join('/'), items };
  }
  function filesAct(q, body) {
    if ((body || {}).action === 'mkdir') {
      const w = filesWalk(q.name, body.path, true);
      if (!w.missing) throw err('A folder with that name already exists.', 409);
      w.parent.kids[w.key] = filesDir({});
      return { name: w.key, path: w.parts.join('/') };
    }
    if ((body || {}).action === 'copy') {
      const w = filesWalk(q.name, body.path);
      if (!w.parts.length) throw err('You cannot copy the shared folder itself here.', 400);
      const dot = w.key.lastIndexOf('.');
      const ext = dot > 0 ? w.key.slice(dot) : '';
      const stem = ext ? w.key.slice(0, -ext.length) : w.key;
      let name = stem + ' copy' + ext, n = 2;
      while (w.parent.kids[name]) { name = stem + ' copy ' + n + ext; n++; }
      w.parent.kids[name] = filesClone(w.node);
      const parts = w.parts.slice(); parts[parts.length - 1] = name;
      return { name, path: parts.join('/') };
    }
    if ((body || {}).action === 'rename') {
      const n = String(body.name || '').trim();
      if (!n || n.includes('/') || n === '.' || n === '..') throw err('That name is not allowed.', 400);
      const w = filesWalk(q.name, body.path);
      if (!w.parts.length) throw err('You cannot rename the shared folder itself here.', 400);
      if (w.parent.kids[n]) throw err('A file with that name already exists. Choose another name, or overwrite it.', 409);
      w.parent.kids[n] = w.node; delete w.parent.kids[w.key];
      const parts = w.parts.slice(); parts[parts.length - 1] = n;
      return { name: n, path: parts.join('/') };
    }
    throw err('Unknown action.', 400);
  }
  function filesRemove(q) {
    const w = filesWalk(q.name, q.rel);
    if (!w.parts.length) throw err('You cannot delete the shared folder itself here.', 400);
    if (w.node.type === 'dir' && Object.keys(w.node.kids).length && !q.recursive) throw err('The folder is not empty. Tick the box to delete everything in it.', 409);
    delete w.parent.kids[w.key];
    return { removed: w.key };
  }
  function filesClone(node) {
    if (node.type === 'file') return filesFile(node.size, 0, node.body, node.bytes);
    const kids = {};
    for (const [k, v] of Object.entries(node.kids)) kids[k] = filesClone(v);
    return filesDir(kids);
  }
  const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'csv', 'json', 'js', 'mjs', 'cjs', 'css', 'html', 'htm', 'xml', 'yaml', 'yml', 'sh', 'conf', 'log', 'py', 'ini', 'toml', 'env', 'cfg', 'service', 'ts', 'tsx', 'jsx', 'vue', 'php', 'rb', 'go', 'rs', 'sql', 'gitignore', 'properties']);
  function filesText(q) {
    const w = filesWalk(q.name, q.rel);
    if (!w.node || w.node.type !== 'file') throw err('Choose a file to edit.', 400);
    const ext = w.key.includes('.') ? w.key.slice(w.key.lastIndexOf('.') + 1).toLowerCase() : '';
    if (!TEXT_EXT.has(ext)) throw err('This file is not a text file.', 400);
    const text = String(w.node.body || '');
    if (w.node.size > 1048576) throw err('This file is too big to edit here. Download it instead.', 400);
    return { name: w.key, path: w.parts.join('/'), text };
  }
  function demoCrc(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c ^= bytes[i];
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function storeZip(entries) {
    const enc = new TextEncoder();
    const b16 = (n) => [n & 255, (n >> 8) & 255];
    const b32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    const now = new Date();
    const time = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    const year = Math.min(2107, Math.max(1980, now.getFullYear()));
    const day = ((year - 1980) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    const parts = [], central = [];
    let offset = 0;
    for (const ent of entries) {
      const name = ent.dir ? (ent.name.endsWith('/') ? ent.name : ent.name + '/') : ent.name;
      const nb = enc.encode(name);
      const data = ent.dir ? new Uint8Array(0) : (ent.data instanceof Uint8Array ? ent.data : enc.encode(String(ent.data || '')));
      const crc = demoCrc(data);
      const head = [...b32(0x04034b50), ...b16(20), ...b16(0x0808), ...b16(0), ...b16(time), ...b16(day), ...b32(0), ...b32(0), ...b32(0), ...b16(nb.length), ...b16(0)];
      const desc = [...b32(0x08074b50), ...b32(crc), ...b32(data.length), ...b32(data.length)];
      const local = new Uint8Array(head.length + nb.length + data.length + desc.length);
      local.set(head, 0); local.set(nb, head.length); local.set(data, head.length + nb.length); local.set(desc, head.length + nb.length + data.length);
      parts.push(local);
      const cen = [...b32(0x02014b50), ...b16(20), ...b16(20), ...b16(0x0808), ...b16(0), ...b16(time), ...b16(day), ...b32(crc), ...b32(data.length), ...b32(data.length), ...b16(nb.length), ...b16(0), ...b16(0), ...b16(0), ...b16(0), ...b32(0), ...b32(offset)];
      const ch = new Uint8Array(cen.length + nb.length);
      ch.set(cen, 0); ch.set(nb, cen.length);
      central.push(ch);
      offset += local.length;
    }
    const cdLen = central.reduce((n, c) => n + c.length, 0);
    const eocd = new Uint8Array([...b32(0x06054b50), ...b16(0), ...b16(0), ...b16(entries.length), ...b16(entries.length), ...b32(cdLen), ...b32(offset), ...b16(0)]);
    const out = new Uint8Array(offset + cdLen + eocd.length);
    let p = 0;
    parts.concat(central).forEach((part) => { out.set(part, p); p += part.length; });
    out.set(eocd, p);
    return out;
  }
  function zipTree(node, prefix, out) {
    if (node.type === 'dir') {
      if (prefix) out.push({ name: prefix + '/', dir: true });
      Object.keys(node.kids).forEach((k) => zipTree(node.kids[k], prefix ? prefix + '/' + k : k, out));
      return;
    }
    out.push({ name: prefix, dir: false, data: node.bytes || node.body || ('Demo file: ' + prefix.split('/').pop()) });
  }
  async function filesPut(q, body) {
    const w = filesWalk(q.name, q.rel, true);
    if (!w.parts.length) throw err('Choose a name.', 400);
    if (!w.missing && w.node && w.node.type === 'dir') throw err('A folder with that name already exists.', 409);
    if (!w.missing && !q.overwrite) throw err('A file with that name already exists. Choose another name, or overwrite it.', 409);
    let size = 0, text = '';
    if (body && typeof body.size === 'number') size = body.size;
    if (typeof body === 'string') { text = body; size = body.length; }
    else if (body && typeof body.text === 'function') { try { text = await body.text(); size = size || text.length; } catch (e) { text = ''; } }
    w.parent.kids[w.key] = filesFile(size, 0, String(text).slice(0, 8000));
    return { name: w.key, size, path: filesParts(q.rel).join('/') };
  }
  async function filesDownload(q) {
    const w = filesWalk(q.name, q.rel);
    if (q.zip && w.node && w.node.type === 'dir') {
      const entries = [];
      zipTree(w.node, w.key, entries);
      return { blob: new Blob([storeZip(entries)], { type: 'application/zip' }), name: w.key + '.zip' };
    }
    if (!w.node || w.node.type !== 'file') throw err('Choose a file to download.', 400);
    const data = w.node.bytes || w.node.body || ('Demo file: ' + w.key);
    return { blob: new Blob([data]), name: w.key };
  }
  const shareRoots = () => [{ name: 'tank', mountpoint: '/tank' }, { name: 'fast', mountpoint: '/fast' }]
    .concat(datasets.map((x) => ({ name: x.name, mountpoint: x.mountpoint }))).filter((x, i, a) => a.findIndex((y) => y.name === x.name) === i);
  function sharesGet() {
    if (demoWho.role === 'user') {
      const mine = demoAccessFor(demoWho.name);
      return { installed: true, running: true, shares: [], users: [], groups: [], roots: [], admin: null,
        places: filePlaces().filter((x) => x.kind === 'share' && mine[x.id]).map((x) => ({ ...x, readOnly: mine[x.id] !== 'rw' })) };
    }
    return { installed: true, running: true, hostname: net.hostname, shares: shareList.map(shareAccess), places: filePlaces(), groups: copy(shareGroups), appUser: 'lennert', roots: shareRoots(),
      connections: { total: 2, perShare: { media: 2, photos: 1 } }, admin: acct.user,
      users: shareUsers.slice().sort().map((name) => ({ name, managed: true, shares: shareList.filter((x) => shareEffective(x)[name]).map((x) => x.name),
        groups: shareGroups.filter((g) => g.members.includes(name)).map((g) => g.name), dashboard: accountView(name) })) };
  }
  function shareSave(b, original) {
    const name = String(b.name || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(name) || /^(global|homes|printers)$/i.test(name)) throw err('Choose a name with letters, digits, -, _ or . (at most 32 characters), e.g. media.');
    if (shareList.some((x) => x.name !== original && x.name.toLowerCase() === name.toLowerCase())) throw err('A shared folder named ' + name + ' already exists.', 409);
    const users = {}; for (const [u, v] of Object.entries(b.users || {})) if ((v === 'ro' || v === 'rw') && shareUsers.includes(u)) users[u] = v;
    const groups = {}; for (const [g, v] of Object.entries(b.groups || {})) if ((v === 'ro' || v === 'rw') && shareGroups.some((x) => x.name === g)) groups[g] = v;
    if (!b.guest && !Object.keys(users).length && !Object.keys(groups).length) throw err('Give at least one user or group access, or let guests read.');
    let p;
    if (b.create) { const r = shareRoots().find((x) => x.name === b.create.parent); if (!r) throw err('Choose the pool for the new folder.'); p = r.mountpoint + '/' + name.toLowerCase(); }
    else { p = String(b.path || '').replace(/\/+$/, ''); if (!shareRoots().some((r) => p === r.mountpoint || p.startsWith(r.mountpoint + '/'))) throw err('Choose a folder on one of your pools (e.g. /tank/media).'); }
    const share = { name, path: p, comment: String(b.comment || '').trim().slice(0, 100), users, groups, guest: !!b.guest, timemachine: !!b.timemachine };
    const i = shareList.findIndex((x) => x.name === original);
    if (original && i < 0) throw err('This shared folder no longer exists.', 404);
    if (i >= 0) shareList[i] = share; else shareList.push(share);
    if (original && original !== name) {
      shareTrees[name] = shareTrees[original] || filesDir({});
      delete shareTrees[original];
    } else if (!shareTrees[name]) shareTrees[name] = filesDir({});
    // Like writableOnShare: someone may write, so the folder goes to the app user (not the VM folder or a pool).
    const writes = Object.values(users).includes('rw') || Object.values(groups).includes('rw');
    if (writes && !shareAccess(share).fixRefused) demoFixed.add(share.path);
    return shareAccess(share);
  }
  function shareUserCreate(b) {
    const name = String(b.name || '').trim();
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) throw err('Choose a user name with lowercase letters, digits, - or _ (at most 32 characters), e.g. lisa.');
    if (String(b.password || '').length < 8) throw err('Choose a password of at least 8 characters.');
    if (shareUsers.includes(name) || ['root', 'lennert', 'nobody'].includes(name)) throw err('The user ' + name + ' already exists on the server. Choose another name.', 409);
    if (b.dashboard) {
      if (String(b.password).length < 10) throw err('Choose a password of at least 10 characters.');
      if (!['admin', 'user'].includes(b.dashboard.role || 'user')) throw err('Choose the role Administrator or User.');
    }
    shareUsers.push(name);
    (Array.isArray(b.groups) ? b.groups : []).forEach((g) => { const gr = shareGroups.find((x) => x.name === g); if (gr && !gr.members.includes(name)) gr.members.push(name); });
    if (b.access && Object.keys(b.access).length) shareUserAccess(name, { groups: b.groups || [], access: b.access });
    if (b.dashboard) demoAccounts[name] = { role: b.dashboard.role || 'user', password: b.password, mustChange: !!b.dashboard.mustChange, mfaRequired: !!b.dashboard.mfaRequired, mfa: newMfa(), created: new Date().toISOString(), changed: new Date().toISOString() };
    return { name, dashboard: accountView(name) };
  }
  function shareUserDashboard(name, b) {
    if (!shareUsers.includes(name)) throw err('This user no longer exists.', 404);
    if (b.enabled === false) { delete demoAccounts[name]; return { removed: true, dashboard: null }; }
    if (!['admin', 'user'].includes(b.role || 'user')) throw err('Choose the role Administrator or User.');
    const a = demoAccounts[name];
    if (a) { Object.assign(a, { role: b.role || a.role, mustChange: !!b.mustChange, mfaRequired: !!b.mfaRequired }); return { dashboard: accountView(name) }; }
    if (String(b.password || '').length < 10) throw err('Choose a password to sign in with (at least 10 characters).');
    demoAccounts[name] = { role: b.role || 'user', password: b.password, mustChange: !!b.mustChange, mfaRequired: !!b.mfaRequired, mfa: newMfa(), created: new Date().toISOString(), changed: new Date().toISOString() };
    return { dashboard: accountView(name) };
  }
  function shareUserDelete(name) {
    const without = shareGroups.map((g) => ({ ...g, members: g.members.filter((m) => m !== name) }));
    const only = shareList.filter((x) => { if (x.guest || !shareEffective(x)[name]) return false; const u = { ...x.users }; delete u[name]; return !Object.keys(shareEffective({ ...x, users: u }, without)).length; }).map((x) => x.name);
    if (only.length) throw err(name + ' is the only one with access to ' + (only.join(', ')) + '. Give someone else access first, or delete that shared folder.', 409);
    shareList.forEach((x) => { delete x.users[name]; });
    shareGroups.forEach((g) => { g.members = g.members.filter((m) => m !== name); });
    shareUsers.splice(shareUsers.indexOf(name), 1); delete demoAccounts[name]; return { removed: name };
  }
  function shareUserAccess(name, b) {
    if (!shareUsers.includes(name)) throw err('This user no longer exists.', 404);
    const groups = copy(shareGroups), saved = copy(shareList);
    if (Array.isArray(b.groups)) groups.forEach((g) => { g.members = g.members.filter((m) => m !== name); if (b.groups.includes(g.name)) g.members.push(name); });
    for (const [sh, level] of Object.entries(b.access || {})) {
      const x = shareList.find((y) => y.name === sh); if (!x) throw err('The shared folder ' + sh + ' doesn\'t exist (anymore).');
      if (level === 'ro' || level === 'rw') x.users[name] = level; else delete x.users[name];
    }
    const empty = shareEmpty(groups);
    if (empty.length) { shareList.splice(0, shareList.length, ...saved); throw err('Then nobody can access ' + (empty.join(', ')) + ' anymore. First give someone else access, or remove that shared folder.', 409); }
    shareGroups.splice(0, shareGroups.length, ...groups);
    return { name, groups: groups.filter((g) => g.members.includes(name)).map((g) => g.name) };
  }
  function shareGroupSave(b, original) {
    if (original && !shareGroups.some((g) => g.name === original)) throw err('This group doesn\'t exist (anymore).', 404);
    const name = String(b.name || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(name)) throw err('Choose a group name with letters, digits, -, _ or . (at most 32 characters), e.g. Family.');
    if (shareGroups.some((g) => g.name !== original && g.name.toLowerCase() === name.toLowerCase())) throw err('A group named ' + name + ' already exists.', 409);
    const members = [...new Set(Array.isArray(b.members) ? b.members : [])];
    const bad = members.find((m) => !shareUsers.includes(m)); if (bad) throw err('The user ' + bad + ' no longer exists.');
    const group = { name, comment: String(b.comment || '').trim().slice(0, 100), members: members.sort() };
    const groups = shareGroups.filter((g) => g.name !== original).concat(group).sort((x, y) => x.name.localeCompare(y.name));
    const saved = copy(shareList);
    shareList.forEach((x) => { const g = { ...(x.groups || {}) }; const old = original && g[original]; delete g[original]; const w = b.shares ? b.shares[x.name] : old; if (w === 'ro' || w === 'rw') g[name] = w; x.groups = g; });
    const empty = shareEmpty(groups);
    if (empty.length) { shareList.splice(0, shareList.length, ...saved); throw err('Then nobody can access ' + (empty.join(', ')) + ' anymore. First give someone else access, or remove that shared folder.', 409); }
    shareGroups.splice(0, shareGroups.length, ...groups);
    return group;
  }
  function shareGroupDelete(name) {
    if (!shareGroups.some((g) => g.name === name)) throw err('This group doesn\'t exist (anymore).', 404);
    const groups = shareGroups.filter((g) => g.name !== name);
    const saved = copy(shareList);
    shareList.forEach((x) => { delete (x.groups || {})[name]; });
    const empty = shareEmpty(groups);
    if (empty.length) { shareList.splice(0, shareList.length, ...saved); throw err('Only this group has access to ' + (empty.join(', ')) + '. First give someone else access, or remove that shared folder.', 409); }
    shareGroups.splice(0, shareGroups.length, ...groups);
    return { removed: name };
  }

  /* ---- backups: connections (rclone), tasks and devices */
  const MB = 1024 ** 2, HOUR = 3600000;
  const BK_PROVIDERS = {
    drive: { label: 'Google Drive', group: 'cloud', oauth: true, hint: '', fields: [] },
    onedrive: { label: 'OneDrive', group: 'cloud', oauth: true, hint: '', fields: [] },
    dropbox: { label: 'Dropbox', group: 'cloud', oauth: true, hint: '', fields: [] },
    s3: { label: 'S3 storage', group: 'cloud', oauth: false, hint: 'Backblaze B2, Wasabi, Cloudflare R2, Amazon S3 or MinIO', fields: [
      { key: 'provider', label: 'Provider', type: 'select', required: false, default: 'Other',
        options: [['Other', 'Other (e.g. Backblaze B2)'], ['AWS', 'Amazon S3'], ['Cloudflare', 'Cloudflare R2'], ['Wasabi', 'Wasabi'], ['Minio', 'MinIO']] },
      { key: 'endpoint', label: 'Endpoint', type: 'text', required: false, placeholder: 's3.eu-central-003.backblazeb2.com', help: 'The address of the storage. Leave empty for Amazon S3.' },
      { key: 'region', label: 'Region', type: 'text', required: false, placeholder: 'eu-central-003' },
      { key: 'access_key_id', label: 'Access key', type: 'text', required: true },
      { key: 'secret_access_key', label: 'Secret key', type: 'password', required: true }] },
    sftp: { label: 'Other NAS or server (SFTP)', group: 'nas', oauth: false, hint: 'Over SSH: Synology, QNAP, TrueNAS, another MajaOS or a Linux server', fields: [
      { key: 'host', label: 'Address', type: 'text', required: true, placeholder: '192.168.1.20' },
      { key: 'port', label: 'Port', type: 'number', required: false, default: '22' },
      { key: 'user', label: 'User', type: 'text', required: true },
      { key: 'pass', label: 'Password', type: 'password', required: true }] },
    smb: { label: 'Other NAS (SMB)', group: 'nas', oauth: false, hint: 'A shared folder on another NAS or a Windows PC', fields: [
      { key: 'host', label: 'Address', type: 'text', required: true, placeholder: '192.168.1.20' },
      { key: 'user', label: 'User', type: 'text', required: true },
      { key: 'pass', label: 'Password', type: 'password', required: true },
      { key: 'domain', label: 'Workgroup', type: 'text', required: false, placeholder: 'WORKGROUP' }] },
    webdav: { label: 'WebDAV', group: 'nas', oauth: false, hint: 'Nextcloud, ownCloud or another NAS with WebDAV', fields: [
      { key: 'url', label: 'Address (URL)', type: 'text', required: true, placeholder: 'https://cloud.example.com/remote.php/dav/files/lisa' },
      { key: 'vendor', label: 'Kind of server', type: 'select', required: false, default: 'other', options: [['nextcloud', 'Nextcloud'], ['owncloud', 'ownCloud'], ['other', 'Other']] },
      { key: 'user', label: 'User', type: 'text', required: true },
      { key: 'pass', label: 'Password', type: 'password', required: true }] },
  };
  const bkRemotes = [{ name: 'google', type: 'drive', detail: '' }, { name: 'nas-mum', type: 'sftp', detail: 'demo@nas-mum.home.arpa' }];
  const bkResult = (hoursAgo, mins, files, size, extra = {}) => ({ kind: 'backup', dryRun: false, scheduled: true, started: Date.now() - hoursAgo * HOUR,
    ended: Date.now() - hoursAgo * HOUR + mins * 60000, state: 'ok', bytes: size, files, checks: 1840, deletes: 0, errors: 0, error: null, ...extra });
  const bkJobs = [
    { id: 'a1b2c3d4', name: 'Photos to Google Drive', direction: 'push', mode: 'copy', remote: 'google', remotePath: 'Backups/Demo/photos', localPath: '/tank/photos',
      encrypt: false, versions: false, keepDays: 30, schedule: { every: 'daily', time: '02:00', day: 0 }, excludes: ['.DS_Store'], bwlimit: '',
      created: Date.now() - 40 * 86400000, lastScheduled: Date.now() - 7 * HOUR, lastRun: bkResult(7, 12, 34, 210 * MB) },
    { id: 'b2c3d4e5', name: "Documents to Mum's NAS", direction: 'push', mode: 'sync', remote: 'nas-mum', remotePath: 'backup-demo', localPath: '/tank/documents',
      encrypt: true, versions: true, keepDays: 90, schedule: { every: 'weekly', time: '03:30', day: 0 }, excludes: [], bwlimit: '5M',
      created: Date.now() - 60 * 86400000, lastScheduled: Date.now() - 5 * 86400000, lastRun: bkResult(5 * 24, 4, 112, 380 * MB, { deletes: 3 }) },
    { id: 'c3d4e5f6', name: 'Keep Google Drive at home', direction: 'pull', mode: 'copy', remote: 'google', remotePath: '', localPath: '/tank/backups/google-drive',
      encrypt: false, versions: false, keepDays: 30, schedule: { every: 'daily', time: '04:00', day: 0 }, excludes: [], bwlimit: '',
      created: Date.now() - 20 * 86400000, lastScheduled: Date.now() - 5 * HOUR,
      lastRun: bkResult(5, 1, 0, 0, { state: 'failed', errors: 1, error: "couldn't connect: dial tcp: lookup www.googleapis.com: no such host" }) },
  ];
  bkJobs.forEach((j) => { j.history = [j.lastRun]; });
  const bkLogs = {};
  const bkDevs = [
    { name: 'MacBook-Lisa', kind: 'mac', method: 'share', dataset: 'tank/backups/macbook-lisa', path: '/tank/backups/macbook-lisa', user: 'lisa', created: Date.now() - 90 * 86400000,
      used: 412 * GB, quota: 1000 * GB, avail: 588 * GB, missing: false, lastChange: Date.now() - 40 * 60000, connected: 1 },
    { name: 'pc-tom', kind: 'windows', method: 'kopia', user: 'pc-tom@pc-tom', created: Date.now() - 30 * 86400000,
      used: 186 * GB, lastChange: Date.now() - 50 * 60000, snapshots: 212, folders: ['C:\\Users\\tom'] },
  ];
  // Backup app (Kopia) on the NAS: turned on, with one PC.
  const demoKopia = { installed: true, version: '0.19.0', enabled: true, running: true, port: 51515, hostname: 'Demo', addresses: ['192.168.1.10'],
    fingerprint: '3f9a1c0be47d52a86e0f1b93c4d7a2e5f60b8c1d9e2a3b4c5d6e7f8091a2b3c4', pool: 'tank', path: '/tank/backups/kopia', used: 141 * GB,
    appUrl: 'https://github.com/lennertvh1/kopia/releases/latest' };
  const demoCode = () => { const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; const c = Array.from({ length: 8 }, () => abc[Math.floor(Math.random() * abc.length)]).join(''); return c.slice(0, 4) + '-' + c.slice(4); };
  const demoPairing = () => ({ code: demoCode(), expires: Date.now() + 15 * 60000, password: demoPw() });
  const demoPw = () => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 7).padEnd(5, 'x')).join('-');
  const bkLive = {};
  function bkNext(s, from) {
    if (!s || s.every === 'manual') return null;
    const [h, m] = s.time.split(':').map(Number), d = new Date(from);
    if (s.every === 'hourly') { d.setMinutes(m, 0, 0); if (d.getTime() <= from) d.setHours(d.getHours() + 1); return d.getTime(); }
    d.setHours(h, m, 0, 0);
    if (s.every === 'weekly') d.setDate(d.getDate() + ((s.day - d.getDay() + 7) % 7));
    if (d.getTime() <= from) d.setDate(d.getDate() + (s.every === 'weekly' ? 7 : 1));
    return d.getTime();
  }
  // A running task: the progress follows the clock; when the time is up, the result goes into the history.
  function bkInfo(id) {
    const r = bkLive[id]; if (!r) return null;
    const f = Math.min(1, (Date.now() - r.started) / r.dur);
    if (f >= 1 || r.cancelled) {
      const j = bkJobs.find((x) => x.id === id);
      const files = Math.round(r.files * f), bytesDone = Math.round(r.total * f);
      const entry = { kind: r.kind, dryRun: r.dryRun, scheduled: false, started: r.started, ended: Date.now(), state: r.cancelled ? 'cancelled' : 'ok',
        bytes: r.dryRun ? 0 : bytesDone, files: r.dryRun ? 0 : files, checks: 1840, deletes: 0, errors: 0, error: null };
      const t0 = new Date().toISOString();
      bkLogs[id] = r.lines.concat(Array.from({ length: Math.min(files, 12) }, (_, i) => ({ time: t0, level: r.dryRun ? 'notice' : 'info', text: `2026/IMG_${4100 + i}.HEIC: ${r.dryRun ? 'Skipped copy as --dry-run is set' : 'Copied (new)'}` })),
        [{ time: t0, level: r.cancelled ? 'error' : 'info', text: r.cancelled ? 'Stopped.' : 'Done.' }]);
      if (j) { j.history = [entry, ...(j.history || [])].slice(0, 20); if (r.kind === 'backup' && !r.dryRun) j.lastRun = entry; }
      delete bkLive[id];
      return null;
    }
    const done = r.total * f;
    return { kind: r.kind, dryRun: r.dryRun, started: r.started, bytes: Math.round(done), totalBytes: r.total, files: Math.round(r.files * f), totalFiles: r.files,
      checks: 0, deletes: 0, errors: 0, speed: Math.round(r.total / (r.dur / 1000)), eta: Math.round((r.dur - (Date.now() - r.started)) / 1000), percent: Math.round(f * 1000) / 10 };
  }
  const bkPublic = (j) => ({ ...copy(j), history: (j.history || []).slice(0, 10), next: bkNext(j.schedule, j.lastScheduled || j.created), running: bkInfo(j.id) });
  const bkFolders = () => shareRoots().map((x) => x.mountpoint);
  function bkGet(brief) {
    const jobs = bkJobs.map(bkPublic);
    if (brief) return { installed: true, jobs, devices: bkDevs.length };
    return { installed: true, version: '1.69.1', providers: copy(BK_PROVIDERS), jobs, devices: copy(bkDevs), kopia: copy(demoKopia), samba: true, hostname: net.hostname,
      remotes: bkRemotes.map((r) => ({ name: r.name, type: r.type, label: BK_PROVIDERS[r.type].label, detail: r.detail, usedBy: [...bkJobs, ...sysJobs.filter((j) => j.target === 'remote')].filter((j) => j.remote === r.name).map((j) => j.name) })),
      users: shareUsers.slice().sort(), pools: pools.map((p) => ({ name: p.name, mountpoint: '/' + p.name, free: p.free })), folders: bkFolders() };
  }
  function bkNewRemote(name) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(name) || name.startsWith('hb-crypt-')) throw err('Choose a name with letters, digits, - or _ (at most 32 characters), e.g. google.');
    if (bkRemotes.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw err('A connection named ' + name + ' already exists.', 409);
  }
  function bkRemoteCreate(b) {
    const name = String(b.name || '').trim(); bkNewRemote(name);
    const p = BK_PROVIDERS[b.type]; if (!p || p.oauth) throw err('Choose a kind of connection.');
    for (const f of p.fields) if (f.required && !String(b[f.key] || '').trim()) throw err('Fill in ' + f.label.toLowerCase() + '.');
    if (b.host && !/^[A-Za-z0-9._:[\]-]+$/.test(String(b.host).trim())) throw err('"' + b.host + '" is not a valid address. Use an IP address or a name, e.g. 192.168.1.20.');
    if (b.url && !/^https?:\/\/\S+$/i.test(String(b.url).trim())) throw err('The address must start with http:// or https://.');
    const detail = b.type === 'webdav' ? b.url : b.type === 's3' ? (b.endpoint || b.provider) : String(b.user).trim() + '@' + String(b.host).trim();
    bkRemotes.push({ name, type: b.type, detail }); return { name };
  }
  function bkAuthFinish(b) {
    const name = String(b.name || '').trim();
    if (b.reconnect) { if (!bkRemotes.some((r) => r.name === name && r.type === b.type)) throw err('This connection doesn\'t exist (anymore).', 404); } else bkNewRemote(name);
    if (!BK_PROVIDERS[b.type] || !BK_PROVIDERS[b.type].oauth) throw err('Choose Google Drive, OneDrive or Dropbox.');
    if (!b.token) {
      if (b.session !== 'demo') throw err('Signing in expired. Start again.', 410);
      let u = null; try { u = new URL(String(b.url || '').trim()); } catch (e) { /* below */ }
      if (!u || !u.searchParams.get('code') || !u.searchParams.get('state')) throw err('Paste the full address from the address bar. It starts with http://127.0.0.1:53682/.');
    } else if (!/access_token|^[A-Za-z0-9+/=\s]{40,}$/.test(b.token)) throw err('That is not a valid token. Paste everything between ---> and <---End paste.');
    if (!b.reconnect) bkRemotes.push({ name, type: b.type, detail: b.type === 'onedrive' ? 'OneDrive (personal)' : '' });
    return { name };
  }
  function bkJobSave(b, id) {
    const cur = id ? bkJobs.find((j) => j.id === id) : null;
    if (id && !cur) throw err('This task doesn\'t exist (anymore).', 404);
    if (id && bkInfo(id)) throw err('This task is running now. Stop it first, or wait until it is done.', 409);
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) throw err("Give the task a name, e.g. Photos to Google Drive.");
    const direction = b.direction === 'pull' ? 'pull' : 'push', mode = b.mode === 'sync' ? 'sync' : 'copy';
    if (!bkRemotes.some((r) => r.name === b.remote)) throw err('Choose a connection. Create one first under Connections.');
    const remotePath = String(b.remotePath || '').trim().replace(/\/{2,}/g, '/').replace(/(.)\/+$/, '$1');
    if (remotePath.split('/').some((x) => x === '..' || x === '.')) throw err('That destination folder isn\'t possible. Use plain folder names, separated by /.');
    const lp = String(b.localPath || '').trim().replace(/(.)\/+$/, '$1');
    if (!lp.startsWith('/') || !bkFolders().some((r) => lp === r || lp.startsWith(r + '/'))) throw err('Choose a folder on one of your pools, e.g. /tank/photos.');
    if (direction === 'pull' && pools.some((p) => '/' + p.name === lp)) throw err('Choose a folder of its own to store in, e.g. /tank/backups/google-drive, not the whole pool.');
    const encrypt = direction === 'push' && (cur ? !!cur.encrypt : !!b.encrypt);
    const root = remotePath === '' || remotePath === '/';
    if (mode === 'sync' && direction === 'push' && !encrypt && root) throw err('Choose a folder on the destination. Syncing to the top folder would delete everything else that is there.');
    const versions = direction === 'push' && !!b.versions;
    if (versions && !encrypt && root) throw err('Choose a folder on the destination to be able to keep old versions.');
    if (encrypt && !cur && String(b.password || '').length < 10) throw err('Choose an encryption password of at least 10 characters.');
    const bw = String(b.bwlimit || '').trim();
    if (bw && !/^\d+(\.\d+)?[KMG]?$/i.test(bw)) throw err('Write the bandwidth as a number with K, M or G, e.g. 10M (10 MB per second).');
    const s = b.schedule || {};
    const schedule = { every: ['manual', 'hourly', 'daily', 'weekly'].includes(s.every) ? s.every : 'manual', time: /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time || '') ? s.time : '03:00', day: Number(s.day) >= 0 && Number(s.day) <= 6 ? Number(s.day) : 0 };
    const job = { name, direction, mode, remote: b.remote, remotePath, localPath: lp, encrypt, versions, keepDays: Math.min(3650, Math.max(1, Math.round(Number(b.keepDays) || 30))),
      schedule, excludes: String(b.excludes || '').split('\n').map((x) => x.trim()).filter(Boolean), bwlimit: bw };
    if (cur) { if (JSON.stringify(cur.schedule) !== JSON.stringify(schedule)) cur.lastScheduled = Date.now(); Object.assign(cur, job); return bkPublic(cur); }
    const out = { id: Math.random().toString(16).slice(2, 10).padEnd(8, '0'), ...job, created: Date.now(), lastScheduled: Date.now(), lastRun: null, history: [] };
    bkJobs.push(out); return bkPublic(out);
  }
  function bkStart(id, kind, dryRun, target) {
    const j = bkJobs.find((x) => x.id === id); if (!j) throw err('This task doesn\'t exist (anymore).', 404);
    if (bkInfo(id)) throw err('This task is already running.', 409);
    const t0 = new Date().toISOString(), dest = j.remote + ':' + j.remotePath;
    bkLive[id] = { kind, dryRun, started: Date.now(), dur: rnd(10000, 16000), total: rnd(80, 900) * MB, files: Math.round(rnd(20, 140)), cancelled: false,
      lines: [{ time: t0, level: 'info', text: kind === 'restore' ? 'Restoring to ' + target : (dryRun ? 'Dry run (nothing changes): ' : '') + (j.direction === 'pull' ? dest + ' → ' + j.localPath : j.localPath + ' → ' + dest) }] };
    return { started: true, kind, dryRun };
  }
  function bkDeviceCreate(b) {
    const name = String(b.name || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(name)) throw err('Choose a name with letters, digits, - or _ (at most 32 characters), e.g. MacBook-Lisa.');
    if (bkDevs.some((d) => d.name.toLowerCase() === name.toLowerCase())) throw err('A device named ' + name + ' already exists.', 409);
    if (b.method !== 'kopia' && shareList.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw err('A shared folder named ' + name + ' already exists.', 409);
    if (!['mac', 'windows', 'linux', 'phone'].includes(b.kind)) throw err('Choose what kind of device it is.');
    if (b.method === 'kopia') {
      if (!demoKopia.enabled) throw err('First turn on the backup app (Kopia).', 409);
      if (b.kind === 'phone') throw err("The backup app doesn't exist for phones. Choose a shared folder.");
      const dev = { name, kind: b.kind, method: 'kopia', user: name.toLowerCase() + '@' + name.toLowerCase(), created: Date.now(), used: 0, lastChange: null, snapshots: 0, folders: [] };
      bkDevs.push(dev); return { ...copy(dev), ...demoPairing() };
    }
    const pool = pools.find((p) => p.name === b.pool); if (!pool) throw err('Choose the pool for the backups.');
    const q = b.quotaGb === '' || b.quotaGb == null ? 0 : Number(b.quotaGb);
    if (!Number.isInteger(q) || q < 0 || q > 1e6) throw err('Fill in the maximum size as a number in GB, or leave it empty.');
    let user = b.user;
    if (b.newUser) user = shareUserCreate(b.newUser).name;
    else if (!shareUsers.includes(user)) throw err('Choose who may make the backups.');
    const ds = pool.name + '/backups/' + name.toLowerCase();
    shareList.push({ name, path: '/' + ds, comment: 'Backups of ' + name, users: { [user]: 'rw' }, guest: false, timemachine: b.kind === 'mac' });
    const dev = { name, kind: b.kind, method: 'share', dataset: ds, path: '/' + ds, user, created: Date.now(), used: 0, quota: q * GB, avail: q ? q * GB : pool.free, missing: false, lastChange: null, connected: 0 };
    bkDevs.push(dev); return copy(dev);
  }
  function bkDeviceDelete(name, data) {
    const i = bkDevs.findIndex((d) => d.name === name); if (i < 0) throw err('This device doesn\'t exist (anymore).', 404);
    if (bkDevs[i].method !== 'kopia') { const s = shareList.findIndex((x) => x.name === name); if (s >= 0) shareList.splice(s, 1); }
    const [d] = bkDevs.splice(i, 1); return { removed: name, dataset: data && d.method !== 'kopia' ? d.dataset : null };
  }
  async function bkPost(path, b) {
    if (path === '/api/backup/remotes') { await wait(rnd(900, 1600)); return bkRemoteCreate(b); }
    if (path === '/api/backup/auth') {
      if (!BK_PROVIDERS[b.type] || !BK_PROVIDERS[b.type].oauth) throw err('Choose Google Drive, OneDrive or Dropbox.');
      return { session: 'demo', url: 'https://accounts.google.com/o/oauth2/auth?client_id=demo&redirect_uri=http%3A%2F%2F127.0.0.1%3A53682%2F&state=demo' };
    }
    if (path === '/api/backup/auth/finish') { await wait(rnd(800, 1400)); return bkAuthFinish(b); }
    if (path === '/api/backup/jobs') return bkJobSave(b, null);
    if (path === '/api/backup/devices') { await wait(rnd(600, 1000)); return bkDeviceCreate(b); }
    if (path === '/api/backup/kopia') {
      if (!b.enabled) { demoKopia.enabled = demoKopia.running = false; return { enabled: false }; }
      await wait(rnd(1200, 2000));
      const first = !demoKopia.pool;
      if (first) { const p = pools.find((x) => x.name === b.pool); if (!p) throw err('Choose the pool for the backups.'); demoKopia.pool = p.name; demoKopia.path = '/' + p.name + '/backups/kopia'; }
      demoKopia.enabled = demoKopia.running = true;
      return first ? { enabled: true, repoPassword: demoPw() } : { enabled: true };
    }
    const dpr = path.match(/^\/api\/backup\/devices\/([^/]+)\/pair$/);
    if (dpr) {
      const dev = bkDevs.find((x) => x.name === decodeURIComponent(dpr[1])); if (!dev) throw err('This device doesn\'t exist (anymore).', 404);
      if (dev.method !== 'kopia') throw err('Pairing only works for a device with the backup app.');
      if (!demoKopia.enabled) throw err('First turn on the backup app (Kopia).', 409);
      return { name: dev.name, ...demoPairing() };
    }
    const dpw = path.match(/^\/api\/backup\/devices\/([^/]+)\/password$/);
    if (dpw) {
      const dev = bkDevs.find((x) => x.name === decodeURIComponent(dpw[1])); if (!dev) throw err('This device doesn\'t exist (anymore).', 404);
      if (dev.method !== 'kopia') throw err('You change the password of a shared folder under Shared folders → Users.');
      if (!demoKopia.enabled) throw err('First turn on the backup app (Kopia).', 409);
      return { name: dev.name, password: demoPw() };
    }
    let m = path.match(/^\/api\/backup\/remotes\/([^/]+)\/test$/);
    if (m) {
      await wait(rnd(700, 1300));
      const r = bkRemotes.find((x) => x.name === decodeURIComponent(m[1])); if (!r) throw err('This connection doesn\'t exist (anymore).', 404);
      return { ok: true, about: r.type === 'drive' ? { total: 2048 * GB, used: 731 * GB, free: 1317 * GB } : r.type === 'sftp' ? { total: 3.6 * TB, used: 1.2 * TB, free: 2.4 * TB } : null };
    }
    m = path.match(/^\/api\/backup\/jobs\/([0-9a-f]{8})$/);
    if (m) return bkJobSave(b, m[1]);
    m = path.match(/^\/api\/backup\/jobs\/([0-9a-f]{8})\/(run|stop|restore)$/);
    if (!m) throw err('Unknown endpoint', 404);
    if (m[2] === 'stop') { if (!bkInfo(m[1])) throw err('This task isn\'t running.', 409); bkLive[m[1]].cancelled = true; return { stopping: true }; }
    if (m[2] === 'run') return bkStart(m[1], 'backup', !!b.dryRun);
    const j = bkJobs.find((x) => x.id === m[1]); if (!j) throw err('This task doesn\'t exist (anymore).', 404);
    if (j.direction !== 'push') throw err('Restoring only works for a task that goes to the cloud or another NAS.');
    const target = String(b.target || '').trim();
    if (!target.startsWith('/') || !bkFolders().some((r) => target === r || target.startsWith(r + '/'))) throw err('Choose a folder on one of your pools, e.g. /tank/photos.');
    if (pools.some((p) => '/' + p.name === target)) throw err('Choose a folder of its own to store in, e.g. /tank/backups/google-drive, not the whole pool.');
    return bkStart(j.id, 'restore', false, target);
  }
  function bkBrowse(name, p) {
    if (!bkRemotes.some((r) => r.name === name)) throw err('This connection doesn\'t exist (anymore).', 404);
    const tree = { '': ['Backups', 'Documents', 'Photos', 'Shared'], Backups: ['Demo', 'Laptop'], 'Backups/Demo': ['photos'], Documents: ['Taxes', 'House'], backup: [] };
    const clean = String(p || '').replace(/^\/+|\/+$/g, '');
    return { path: clean, dirs: tree[clean] || [] };
  }
  function bkDel(path) {
    let m = path.match(/^\/api\/backup\/remotes\/([^/]+)$/);
    if (m) {
      const name = decodeURIComponent(m[1]), i = bkRemotes.findIndex((r) => r.name === name);
      if (i < 0) throw err('This connection doesn\'t exist (anymore).', 404);
      const used = [...bkJobs, ...sysJobs.filter((j) => j.target === 'remote')].filter((j) => j.remote === name).map((j) => j.name);
      if (used.length) throw err('The connection ' + name + ' is still used by ' + (used.join(', ')) + '. Remove or change those tasks first.', 409);
      bkRemotes.splice(i, 1); return { removed: name };
    }
    m = path.match(/^\/api\/backup\/jobs\/([0-9a-f]{8})$/);
    if (m) {
      const i = bkJobs.findIndex((j) => j.id === m[1]); if (i < 0) throw err('This task doesn\'t exist (anymore).', 404);
      if (bkInfo(m[1])) throw err('This task is running now. Stop it first, or wait until it is done.', 409);
      bkJobs.splice(i, 1); return { removed: m[1] };
    }
    m = path.match(/^\/api\/backup\/devices\/([^/?]+)(\?data=1)?$/);
    if (m) return bkDeviceDelete(decodeURIComponent(m[1]), !!m[2]);
    return null;
  }

  /* ---- settings, compose file and console per app */
  // Apps on the server's own network in the demo (like Home Assistant add-ons or a game server).
  const DEMO_HOST = new Set(['mosquitto', 'whisper', 'piper']);
  const appOvr = { jellyfin: { remote: 'https://jellyfin.example.com' } }, composeText = {};
  const findApp = (id) => { const a = apps.find((x) => x.id === decodeURIComponent(id)); if (!a) throw err('This app does not exist (anymore).', 404); return a; };
  const resolvePorts = (tpl, ports) => tpl.replace(/\[PORT:(\d+)\]/g, (_, p) => { const x = ports.find((q) => String(q.private) === p); return x ? String(x.public) : p; });
  // Form per service, in the same shape as lib/composeform.js serviceForm() returns.
  const formState = {};
  function demoForm(a) {
    if (!formState[a.name]) {
      const gpu = a.name === 'jellyfin' || a.name === 'frigate';
      formState[a.name] = {
        service: a.name, image: a.image, restart: 'unless-stopped', privileged: false, networkOther: null, networks: [], build: false,
        ...(appNet[a.name] && !/_default$/.test(appNet[a.name].net) ? { network: appNet[a.name].net, ip: appNet[a.name].ip, networks: [appNet[a.name].net],
          projectNetworks: [{ key: appNet[a.name].net, name: appNet[a.name].net, external: true }] } : { network: '', ip: '', projectNetworks: [] }),
        ports: a.ports.map((p) => ({ host: String(p.public), container: String(p.private), protocol: p.type.toLowerCase(), ip: '' })),
        volumes: [{ host: AD() + '/' + a.name, container: '/config', mode: 'rw', kind: 'bind', locked: false }]
          .concat(a.name === 'jellyfin' ? [{ host: '/tank/media', container: '/media', mode: 'ro', kind: 'bind', locked: false },
            { host: '', container: '/transcode', mode: 'rw', kind: 'tmpfs', locked: true }] : []),
        env: [{ name: 'TZ', value: 'Europe/Brussels' }, { name: 'PUID', value: '1000' }, { name: 'PGID', value: '1000' }],
        devices: gpu ? [{ host: '/dev/dri', container: '/dev/dri', perm: '' }] : [], labels: [],
        gpu: a.name === 'ollama' ? !ollamaNoGpu : a.name === 'jellyfin',
      };
    }
    return { ...copy(formState[a.name]), otherServices: apps.filter((x) => x.compose === a.compose && x !== a).map((x) => x.name) };
  }
  function demoCompose(a) {
    const q = (v) => JSON.stringify(String(v));
    return 'services:\n' + apps.filter((x) => x.compose === a.compose).map((x) => {
      const f = demoForm(x);
      const list = (k, items) => (items.length ? '    ' + k + ':\n' + items.map((i) => '      - ' + i + '\n').join('') : '');
      return '  ' + x.name + ':\n    image: ' + q(f.image) + '\n    container_name: ' + q(x.name) + '\n' + (f.restart ? '    restart: ' + q(f.restart) + '\n' : '') +
        (f.network === 'host' || f.network === 'none' ? '    network_mode: ' + q(f.network) + '\n' : '') +
        (f.network && f.network !== 'host' && f.network !== 'none' ? '    networks:\n      ' + f.network + (f.ip ? ':\n        ipv4_address: ' + q(f.ip) : ': null') + '\n' : '') +
        (f.privileged ? '    privileged: true\n' : '') +
        (f.gpu ? '    deploy:\n      resources:\n        reservations:\n          devices:\n            - driver: "nvidia"\n              count: "all"\n              capabilities:\n                - "gpu"\n' : '') +
        list('ports', f.ports.map((p) => q((p.host ? p.host + ':' : '') + p.container + '/' + p.protocol))) +
        list('volumes', f.volumes.map((v) => (v.locked ? '{ type: "tmpfs", target: ' + q(v.container) + ' }' : q(v.host + ':' + v.container + (v.mode === 'ro' ? ':ro' : ''))))) +
        list('devices', f.devices.map((d) => q(d.host + ':' + (d.container || d.host)))) +
        (f.env.length ? '    environment:\n' + f.env.map((e) => '      ' + e.name + ': ' + q(e.value) + '\n').join('') : '') +
        (f.labels.length ? '    labels:\n' + f.labels.map((e) => '      ' + q(e.name) + ': ' + q(e.value) + '\n').join('') : '');
    }).join('') + (() => {
      const ext = [...new Set(apps.filter((x) => x.compose === a.compose).map((x) => demoForm(x).network).filter((n) => n && n !== 'host' && n !== 'none'))];
      return ext.length ? 'networks:\n' + ext.map((n) => '  ' + n + ':\n    external: true\n').join('') : '';
    })();
  }
  // A tiny simulated shell, so you can try the console in the demo.
  function demoExec(a, cmd, cwd) {
    if (a.state !== 'RUNNING') throw err('Start the app first. The console only works while the app is running.', 409);
    const FS = { '/': ['app', 'bin', 'config', 'etc', 'tmp', 'usr', 'var'], '/config': ['config.yml', 'data', 'logs'], '/config/logs': [a.name + '.log'],
      '/config/data': ['database.db'], '/app': ['server', 'README.md'], '/etc': ['hostname', 'os-release'] };
    const abs = (p) => (p.startsWith('/') ? p : (cwd === '/' ? '' : cwd) + '/' + p).replace(/\/+$/, '') || '/';
    const [c, ...args] = cmd.trim().split(/\s+/);
    const ok = (output, ncwd = cwd) => ({ output, cwd: ncwd, exitCode: 0 });
    switch (c) {
      case 'pwd': return ok(cwd);
      case 'cd': { const t = abs(args[0] || '/'); return FS[t] ? ok('', t) : { output: 'sh: cd: can\'t cd to ' + args[0], cwd, exitCode: 2 }; }
      case 'ls': { const t = abs(args.find((x) => !x.startsWith('-')) || '.').replace(/\/\.$/, '') || '/';
        const items = FS[t === '.' ? cwd : t]; if (!items) return { output: 'ls: ' + args[0] + ': No such file or directory', cwd, exitCode: 1 };
        return ok(args.includes('-la') || args.includes('-l') ? items.map((n) => (FS[abs(n)] ? 'drwxr-xr-x' : '-rw-r--r--') + '  1 abc abc  4096 Oct 21 09:12 ' + n).join('\n') : items.join('  ')); }
      case 'whoami': return ok('abc');
      case 'id': return ok('uid=1000(abc) gid=1000(abc) groups=1000(abc)');
      case 'hostname': return ok(a.name);
      case 'uname': return ok(args.includes('-a') ? 'Linux ' + a.name + ' 6.12.48-amd64 #1 SMP Debian 6.12.48-1 x86_64 Linux' : 'Linux');
      case 'date': return ok(new Date().toString());
      case 'echo': return ok(args.join(' ').replace(/^["']|["']$/g, ''));
      case 'env': return ok('HOSTNAME=' + a.name + '\nTZ=Europe/Brussels\nPUID=1000\nPGID=1000\nHOME=/config\nPATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin');
      case 'cat': { const f = abs(args[0] || '');
        if (/config\.yml$/.test(f)) return ok('# ' + a.name + '\nserver:\n  port: 8080\n  log_level: info');
        if (/os-release$/.test(f)) return ok('NAME="Alpine Linux"\nVERSION_ID=3.20.3');
        if (/hostname$/.test(f)) return ok(a.name);
        if (/\.log$/.test(f)) return ok(logLines(a.name).map((l) => l.timestamp + ' ' + l.message).join('\n'));
        return { output: 'cat: can\'t open \'' + (args[0] || '') + '\': No such file or directory', cwd, exitCode: 1 }; }
      case 'ps': return ok('PID   USER     TIME  COMMAND\n    1 abc       0:12 /app/server\n   42 abc       0:00 sh -c ' + cmd);
      case 'df': return ok('Filesystem      Size  Used Avail Use% Mounted on\noverlay         461G  190G  271G  42% /\nsnel/appdata    461G  190G  271G  42% /config');
      case 'top': case 'vi': case 'nano': case 'htop': case 'less':
        return { output: c + ': cannot open terminal (no tty)', cwd, exitCode: 1 }; // like a real shell without a terminal
      default: return { output: 'sh: ' + c + ': not found', cwd, exitCode: 127 };
    }
  }

  /* ---- app store: small sample catalogue in the same shape as lib/appstore.js */
  let fk = 0;
  const F = (type, name, target, value, o = {}) => ({ key: 'c' + fk++, type, name, target, value: String(value), mode: o.mode || '',
    description: o.desc || '', required: !!o.req, mask: !!o.mask, advanced: !!o.adv, options: o.options || null, auto: !!o.auto });
  const lsio = (port, dir) => [F('Port', 'WebUI', String(port), port, { mode: 'tcp', req: true }),
    F('Path', 'Appdata', '/config', AD() + '/' + dir, { mode: 'rw', req: true, adv: true, auto: true, desc: 'The app\'s settings and database.' }),
    F('Variable', 'PUID', 'PUID', 1000, { req: true, adv: true }), F('Variable', 'PGID', 'PGID', 1000, { req: true, adv: true })];
  const storeDefs = [
    ['Jellyfin', 'lscr.io/linuxserver/jellyfin', 'linuxserver', ['MediaServer'], true, 'Free media server: stream films, series and music to all your devices, without a subscription.',
      () => [...lsio(8096, 'jellyfin'), F('Port', 'Discovery', '7359', 7359, { mode: 'udp' }),
        F('Path', 'Films', '/data/movies', '', { mode: 'rw', req: true, desc: 'Folder with your films.' }), F('Path', 'Series', '/data/tvshows', '', { mode: 'rw', req: true }),
        F('Device', 'GPU (hardware transcoding)', '/dev/dri', '/dev/dri', { adv: true })], { webui: 'http://[IP]:[PORT:8096]' }],
    ['immich', 'ghcr.io/imagegenius/immich', 'imagegenius', ['MediaApp'], true, "Back up photos and videos from your phone automatically, with face recognition and search.",
      () => [...lsio(8080, 'immich'), F('Path', "Photos", '/photos', '/tank/photos', { mode: 'rw', req: true }),
        F('Variable', 'Database host', 'DB_HOSTNAME', '', { req: true, desc: 'Address of your PostgreSQL database.' })],
      { webui: 'http://[IP]:[PORT:8080]', requires: 'A PostgreSQL database with pgvecto.rs and Redis.' }],
    ['Plex-Media-Server', 'plexinc/pms-docker', 'plexinc', ['MediaServer'], true, 'Plex organises your media and streams it to every screen.',
      () => [F('Path', 'Config', '/config', AD() + '/plex', { mode: 'rw', req: true, auto: true }), F('Path', 'Media', '/data', '/tank/media', { mode: 'rw' }),
        F('Variable', 'Claim token', 'PLEX_CLAIM', '', { mask: true, desc: 'Get your token at plex.tv/claim.' })], { network: 'host', official: true }],
    ['vaultwarden', 'vaultwarden/server', 'selfhosters', ['Security'], true, 'Lightweight Bitwarden server for your passwords.',
      () => [F('Port', 'WebUI', '80', 8222, { mode: 'tcp', req: true }), F('Path', 'Data', '/data', AD() + '/vaultwarden', { mode: 'rw', req: true, auto: true }),
        F('Variable', 'Allow sign-ups', 'SIGNUPS_ALLOWED', 'true', { options: ['true', 'false'] }), F('Variable', 'Admin token', 'ADMIN_TOKEN', '', { mask: true, adv: true })],
      { webui: 'http://[IP]:[PORT:80]', id: 'a1b2c3d4e5f6' }],
    ['audiobookshelf', 'ghcr.io/advplyr/audiobookshelf', 'selfhosters', ['MediaServer'], true, 'Server for audiobooks and podcasts, with apps for your phone.',
      () => [F('Port', 'WebUI', '80', 13378, { mode: 'tcp', req: true }), F('Path', 'Config', '/config', AD() + '/audiobookshelf', { req: true, auto: true }),
        F('Path', 'Audiobooks', '/audiobooks', '/tank/media/audiobooks', { req: true })], { webui: 'http://[IP]:[PORT:80]' }],
    ['mealie', 'ghcr.io/mealie-recipes/mealie', 'selfhosters', ['Productivity'], true, "Store recipes, plan weekly menus and make shopping lists.",
      () => [F('Port', 'WebUI', '9000', 9925, { mode: 'tcp', req: true }), F('Path', 'Data', '/app/data', AD() + '/mealie', { req: true, auto: true })], { webui: 'http://[IP]:[PORT:9000]' }],
    ['paperless-ngx', 'ghcr.io/paperless-ngx/paperless-ngx', 'selfhosters', ['Productivity'], true, 'Scan your papers, have them recognised (OCR) and find everything again.',
      () => [F('Port', 'WebUI', '8000', 8001, { mode: 'tcp', req: true }), F('Path', 'Data', '/usr/src/paperless/data', AD() + '/paperless-ngx', { req: true, auto: true }),
        F('Variable', 'Redis', 'PAPERLESS_REDIS', 'redis://redis:6379', { req: true })], { webui: 'http://[IP]:[PORT:8000]', requires: 'A Redis server.' }],
    ['Home-Assistant-Container', 'ghcr.io/home-assistant/home-assistant', 'selfhosters', ['HomeAutomation'], true, 'Home Assistant as a container (without add-ons). Want add-ons? Use a VM with Home Assistant OS.',
      () => [F('Path', 'Config', '/config', AD() + '/home-assistant', { req: true, auto: true })], { network: 'host', privileged: true }],
    ['AdGuard-Home', 'adguard/adguardhome', 'selfhosters', ['Network'], true, 'Blocks ads and trackers for your whole network via DNS.',
      () => [F('Port', 'DNS', '53', 53, { mode: 'udp', req: true }), F('Port', 'WebUI', '3000', 3002, { mode: 'tcp', req: true }),
        F('Path', 'Config', '/opt/adguardhome/conf', AD() + '/adguard-home', { req: true, auto: true })], { webui: 'http://[IP]:[PORT:3000]', network: 'br0' }],
    ['navidrome', 'deluan/navidrome', 'selfhosters', ['MediaServer'], true, 'Your own Spotify for your music collection.',
      () => [F('Port', 'WebUI', '4533', 4533, { mode: 'tcp', req: true }), F('Path', 'Data', '/data', AD() + '/navidrome', { req: true, auto: true }),
        F('Path', 'Music', '/music', '/tank/media/music', { mode: 'ro', req: true })], { webui: 'http://[IP]:[PORT:4533]' }],
    ['portainer-ce', 'portainer/portainer-ce', 'selfhosters', ['Tools'], false, 'Manage your Docker containers in detail.',
      () => [F('Port', 'WebUI', '9443', 9443, { mode: 'tcp', req: true }), F('Path', 'Docker', '/var/run/docker.sock', '/var/run/docker.sock', { req: true }),
        F('Path', 'Data', '/data', AD() + '/portainer', { req: true, auto: true })], { webui: 'https://[IP]:[PORT:9443]' }],
    ['stirling-pdf', 'frooodle/s-pdf', 'selfhosters', ['Productivity'], false, "Everything with PDFs: merge, split, sign, OCR and more.",
      () => [F('Port', 'WebUI', '8080', 8090, { mode: 'tcp', req: true })], { webui: 'http://[IP]:[PORT:8080]',
        about: 'Stirling-PDF runs in your own network and never sends your files to anyone else. It is a web page with dozens of tools for PDF files, made for people who handle a lot of paperwork at home or at work.\n\nFeatures:\n• Merge, split and reorder pages by dragging them\n• Turn scans into searchable text (OCR) in more than 100 languages\n• Sign documents and fill in forms\n• Compress large files before you send them\n• Convert to and from Word, images and HTML\n\nNote\n\n    The first start downloads the OCR languages and can take a few minutes.\n\n    -Login is off by default\n\n    -Turn it on with SECURITY_ENABLELOGIN=true\n\nMore info: https://example.org/stirling-pdf' }],
    ['ollama', 'ollama/ollama', 'selfhosters', ['AI'], true, 'Run language models such as Llama and Qwen on your own GPU.',
      () => [F('Port', 'API', '11434', 11434, { mode: 'tcp', req: true }), F('Path', 'Models', '/root/.ollama', AD() + '/ollama', { req: true, auto: true })], { gpu: true }],
    ['Grafana', 'grafana/grafana', 'selfhosters', ['Tools'], true, 'Charts and dashboards for everything you measure.',
      () => [F('Port', 'WebUI', '3000', 3003, { mode: 'tcp', req: true }), F('Path', 'Data', '/var/lib/grafana', AD() + '/grafana', { req: true, auto: true })], { webui: 'http://[IP]:[PORT:3000]' }],
    ['Redis', 'redis', 'selfhosters', ['Tools'], false, 'Fast in-memory database, often needed by other apps.',
      () => [F('Port', 'Redis', '6379', 6379, { mode: 'tcp' }), F('Path', 'Data', '/data', AD() + '/redis', { auto: true })], {}],
    ['minecraft-server', 'itzg/minecraft-server', 'selfhosters', ['GameServers'], false, 'Your own Minecraft server for friends and family.',
      () => [F('Port', 'Game', '25565', 25565, { mode: 'tcp', req: true }), F('Path', 'Data', '/data', AD() + '/minecraft-server', { req: true, auto: true }),
        F('Variable', 'Accept EULA', 'EULA', 'TRUE', { req: true, options: ['TRUE', 'FALSE'] }), F('Variable', 'Memory', 'MEMORY', '2G', { adv: true })], {}],
  ];
  const STORE_ICON = { 'Plex-Media-Server': 'plex', 'Home-Assistant-Container': 'home-assistant', 'AdGuard-Home': 'adguard-home',
    'portainer-ce': 'portainer', 'minecraft-server': 'minecraft' };
  const CATS_NL = { AI: 'AI', Security: 'Security', HomeAutomation: 'Home automation', GameServers: 'Game servers', Tools: 'Tools', MediaApp: 'Media apps',
    MediaServer: 'Media servers', Network: 'Network', Productivity: 'Productivity' };
  const store = storeDefs.map(([name, image, maintainer, categories, featured, overview, fields, o], i) => ({
    id: o.id || (i.toString(16) + 'f0e1d2c3b4a5').slice(0, 12).padStart(12, '0'), name, image, maintainer, categories, featured,
    // Like the catalogue: the whole description (o.about = more paragraphs, as long descriptions in the feed), and a short summary.
    overview: o.about ? overview + '\n\n' + o.about : overview, summary: overview, icon: ICON(STORE_ICON[name] || name.toLowerCase()), official: !!o.official, beta: false, popularity: 1000 - i, webui: o.webui || null, network: o.network || 'bridge',
    requires: o.requires || null, project: 'https://example.org/' + name.toLowerCase(), support: null, privileged: !!o.privileged, gpu: !!o.gpu,
    fields: () => { fk = 0; return fields(); }, // fixed keys c0, c1, … as on the server
  }));
  const storeSlug = (n) => n.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '');
  const storeInstalled = (a) => apps.some((x) => x.storeId === a.id || x.image.split(':')[0] === a.image);
  const storeJobs = {};
  function storeWarnings(a, network) {
    const w = [];
    const tpl = a.network || 'bridge';
    // Like buildCompose: the template's own network only matters when no network was chosen (the form always chooses one).
    if (network === undefined && !['bridge', 'host', 'none'].includes(tpl)) w.push('The template uses the network "' + tpl + '". Choose a network below, or create it in Settings → Docker networks.');
    if (network && ownIpNet(network)) w.push('This app gets its own address in your home network. The ports are then the app\'s own; the server itself cannot reach the app at this address.');
    if (a.privileged) w.push('This app runs privileged: it gets almost full access to your server.');
    if (a.gpu) w.push(noDriver ? 'This app wants an NVIDIA GPU, but its driver is not installed. It runs without the GPU. Install the driver in Settings → Hardware.' : 'This app uses the NVIDIA GPU.');
    if (a.fields().some((f) => f.value === '/var/run/docker.sock')) w.push('This app gets access to Docker and can therefore manage all your containers.');
    return w;
  }
  // The ports an app listens on when it uses the server's network, and which of them are already taken (MajaOS itself uses 80).
  const ownTcp = (fields) => fields.filter((f) => f.type === 'Port' && f.target && !(/udp/.test(f.mode) && !/tcp/.test(f.mode))).map((f) => Number(f.target));
  const hostTaken = (port) => (port === 80 ? 'MajaOS' : (apps.find((x) => x.ports.some((p) => p.public === port) || (x.hostPorts || []).includes(port)) || {}).name);
  const WEB_PORTS = [80, 443, 8080, 8443, 3000, 5000, 8000, 8096, 8123, 9000, 8081, 8888];
  function storeDetails(a) {
    let name = storeSlug(a.name);
    for (let n = 2; apps.some((x) => x.name === name); n++) name = storeSlug(a.name) + '-' + n;
    const fields = a.fields().map((f) => (f.auto ? { ...f, value: AD() + '/' + name } : f));
    const { fields: _, gpu: __, ...rest } = a;
    const networks = dnets.filter((n) => !n.builtin).map((n) => ({ name: n.name, driver: n.driver, subnet: n.subnet, gateway: n.gateway, ipRange: n.ipRange }));
    const tpl = a.network || 'bridge';
    // Like the server: every app uses the server's network, unless one of its ports is already taken.
    const networkDefault = ownTcp(fields).some(hostTaken) ? 'bridge' : 'host';
    return { ...rest, fields, warnings: storeWarnings(a, networkDefault), networks, networkDefault, templateNetwork: tpl, suggestedName: name, appdataDir: AD(), sharesDir: '/tank', stacksDir: '/opt/stacks',
      installed: storeInstalled(a), appdataMissing: false, folders: bkFolders() };
  }
  function storeInstall(a, body) {
    const name = String(body.name || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)) throw err('Choose a name with lowercase letters, digits, - or _ (at most 63 characters).');
    if (apps.some((x) => x.name === name)) throw err('An app named ' + name + ' already exists. Choose another name.', 409);
    const fields = a.fields().filter((f) => f.required || !(body.removed || []).includes(f.key)).map((f) => (f.key in (body.values || {}) ? { ...f, value: String(body.values[f.key]) } : f));
    const tpl = a.network || 'bridge';
    const network = body.network || 'host';
    if (!['bridge', 'host', 'none'].includes(network) && !dnets.some((n) => n.name === network)) throw err('The network ' + network + ' does not exist. Create it in Settings → Docker networks or choose another network.');
    if (body.ip && ['bridge', 'host', 'none'].includes(network)) throw err('A fixed IP address only works in a custom Docker network.');
    const noPorts = network === 'host' || network === 'none' || ownIpNet(network);
    let webPort = null;
    for (const f of fields) {
      if (f.required && !f.value.trim() && f.type !== 'Device') throw err('Fill in ' + f.name + '.');
      if (f.type === 'Port' && f.value && !noPorts) {
        const clash = apps.find((x) => x.ports.some((p) => String(p.public) === f.value));
        if (clash) throw err('Port ' + f.value + ' is already used by ' + clash.name + '. Choose another port.', 409);
        if (a.webui && a.webui.includes('[PORT:' + f.target + ']')) webPort = Number(f.value);
      }
    }
    const id = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
    const extraPorts = (body.extraPorts || []).map((p) => {
      const h = String(p.host || '').trim(), c = String(p.container || '').trim();
      if (!/^\d{1,5}$/.test(h) || !/^\d{1,5}$/.test(c) || Number(h) > 65535 || Number(c) > 65535 || !Number(h) || !Number(c)) throw err('Enter two ports between 1 and 65535 for each extra port.');
      return { public: Number(h), private: Number(c), type: p.protocol === 'udp' ? 'UDP' : 'TCP' };
    });
    if (extraPorts.length && noPorts) throw err('With the host network the app listens on its own ports. Choose the default network (bridge) to add ports.');
    for (const p of extraPorts) {
      const clash = apps.find((x) => x.ports.some((q) => q.public === p.public));
      if (clash) throw err('Port ' + p.public + ' is already used by ' + clash.name + '. Choose another port.', 409);
    }
    if (network === 'host') {
      const taken = ownTcp(fields).find(hostTaken);
      if (taken) throw err('Port ' + taken + ' is already used by ' + hostTaken(taken) + '. Change the port under Customize, or choose another network.', 409);
      // The app listens on its own port: the template's WebUI port, or the web port among its ports.
      const tpl = a.webui && (a.webui.match(/\[PORT:(\d+)\]/) || [])[1], own = ownTcp(fields);
      webPort = tpl ? Number(tpl) : own.find((p) => WEB_PORTS.includes(p)) || (own.length === 1 ? own[0] : null);
    }
    setAppNet({ name: '__check' }, network, String(body.ip || '').trim()); // checks the address
    const own = appNet.__check; delete appNet.__check;
    storeJobs[id] = { started: Date.now(), name, a, fields, webPort, network, own, extraPorts };
    return { job: id, name, file: '/opt/stacks/' + name + '/compose.yaml', warnings: storeWarnings(a, network) };
  }
  // Updating an app, like startUpdate() in lib/appstore.js: layers that update in place, then the restart (~7 s).
  const appUpdates = {}; // app name → job id
  function updJob(id) {
    const j = storeJobs[id], t = (Date.now() - j.started) / 1000;
    const layers = [['5c32499ab806', 28.4e6, 0.3, 3.2], ['b0c1d2e3f405', 0, 0, 0], ['77aa3e1d0c9f', 11.2e6, 0.5, 2.2]];
    const mb = (n) => (n / 1e6).toFixed(1) + 'MB';
    const pullEnd = 4.4, end = pullEnd + 2.2, done = t >= end;
    const st = layers.map(([lid, size, from, to]) => {
      if (!size) return { line: lid + ' Already exists', done: 1, cur: 0, size: 0 };
      if (t < from) return { line: lid + ' Pulling fs layer', done: 0, cur: 0, size };
      if (t < to) { const f = (t - from) / (to - from); return { line: `${lid} Downloading [${'='.repeat(Math.round(f * 40))}>${' '.repeat(40 - Math.round(f * 40))}]  ${mb(f * size)}/${mb(size)}`, done: 0.75 * f, cur: f * size, size }; }
      return { line: lid + ' Pull complete', done: 1, cur: size, size };
    });
    const phase = t < pullEnd ? 'pull' : 'start';
    const lines = ['Downloading image: ' + j.image, j.name + (phase === 'pull' ? ' Pulling' : ' Pulled'), ...st.map((x) => x.line)];
    if (phase === 'start') lines.push('Restarting the app with the new version…', 'Container ' + j.name + '  ' + (t < pullEnd + 0.8 ? 'Recreate' : t < pullEnd + 1.5 ? 'Recreated' : 'Started'));
    if (done && !j.added) {
      j.added = true;
      const a = apps.find((x) => x.name === j.name);
      if (a) { a.update = false; a.updateChecked = Date.now(); a.state = 'RUNNING'; a.status = 'Up Less than a second'; }
    }
    return { kind: 'update', done, ok: done, error: null, name: j.name, webui: null, lines, phase: done ? 'done' : phase,
      percent: done ? 100 : phase === 'start' ? 90 : 3 + Math.round(82 * st.reduce((acc, x) => acc + x.done, 0) / st.length),
      layers: st.length, layersDone: st.filter((x) => x.done >= 1).length, downloaded: st.reduce((acc, x) => acc + x.cur, 0), size: st.reduce((acc, x) => acc + x.size, 0) };
  }
  function updStates() {
    const out = {};
    for (const [name, id] of Object.entries(appUpdates)) if (storeJobs[id]) { const j = updJob(id); out[name] = { job: id, done: j.done, ok: j.ok, error: null, percent: j.percent, phase: j.phase }; }
    return out;
  }
  function storeJob(id) {
    if (storeJobs[id] && storeJobs[id].kind === 'update') return updJob(id);
    const j = storeJobs[id]; if (!j) throw err('This installation is not (or no longer) known.', 404);
    const t = (Date.now() - j.started) / 1000;
    // Like the server: one line per layer that updates in place, and the progress from the layers.
    const layers = [['a2318d6c47ec', 31.2e6, 0.4, 2.6], ['3f4ca61aafcd', 0, 0, 0], ['9b0c51e7d2aa', 84.7e6, 0.6, 4.4], ['e11f0a3c88b2', 2.1e6, 0.8, 1.4]];
    const mb = (n) => (n / 1e6).toFixed(n < 1e7 ? 2 : 1) + 'MB';
    const barTxt = (f) => '[' + '='.repeat(Math.max(0, Math.round(f * 50) - 1)) + '>' + ' '.repeat(50 - Math.max(1, Math.round(f * 50))) + ']';
    const pullEnd = 5.2, end = pullEnd + 1.6, done = t >= end;
    const state = layers.map(([id, size, from, to]) => {
      if (!size) return { id, line: id + ' Already exists', done: 1, cur: 0, size: 0 };
      if (t < from) return { id, line: id + ' Pulling fs layer', done: 0, cur: 0, size };
      if (t < to) { const f = (t - from) / (to - from); return { id, line: id + ' Downloading ' + barTxt(f) + '  ' + mb(f * size) + '/' + mb(size), done: 0.75 * f, cur: f * size, size }; }
      const x = Math.min(1, (t - to) / 0.7);
      if (x < 1) return { id, line: id + ' Extracting ' + barTxt(x) + '  ' + mb(x * size) + '/' + mb(size), done: 0.75 + 0.25 * x, cur: size, size };
      return { id, line: id + ' Pull complete', done: 1, cur: size, size };
    });
    const phase = t < pullEnd ? 'pull' : 'start';
    const lines = ['Compose file written: /opt/stacks/' + j.name + '/compose.yaml', 'Downloading image: ' + j.a.image,
      j.name + (phase === 'pull' ? ' Pulling' : ' Pulled'), ...state.map((x) => x.line)];
    if (phase === 'start') {
      lines.push('Starting the app…');
      if (!j.own) lines.push('Network ' + j.name + '_default  ' + (t < pullEnd + 0.4 ? 'Creating' : 'Created'));
      lines.push('Container ' + j.name + '  ' + (t < pullEnd + 0.8 ? 'Creating' : t < pullEnd + 1.3 ? 'Starting' : 'Started'));
    }
    const percent = done ? 100 : phase === 'start' ? 90 : 3 + Math.round(82 * state.reduce((acc, x) => acc + x.done, 0) / state.length);
    const progress = { phase: done ? 'done' : phase, percent, layers: state.length, layersDone: state.filter((x) => x.done >= 1).length,
      downloaded: state.reduce((acc, x) => acc + x.cur, 0), size: state.reduce((acc, x) => acc + x.size, 0) };
    if (done && !j.added) {
      j.added = true;
      const ownIp = j.own && ownIpNet(j.network);
      const ports = j.network === 'host' || j.network === 'none' || ownIp ? [] : j.fields.filter((f) => f.type === 'Port' && f.value)
        .map((f) => ({ public: Number(f.value), private: Number(f.target), type: /udp/.test(f.mode) ? 'UDP' : 'TCP' })).concat(ownIp ? [] : j.extraPorts || []);
      if (j.own) appNet[j.name] = j.own;
      const tplPort = j.a.webui && (j.a.webui.match(/\[PORT:(\d+)\]/) || [])[1];
      apps.push({ id: 'demo:' + j.name, name: j.name, image: /:[^/]+$/.test(j.a.image) ? j.a.image : j.a.image + ':latest', state: 'RUNNING', status: 'Up Less than a second', autoStart: true,
        icon: j.a.icon, webui: ownIp ? 'http://' + j.own.ip + (tplPort ? ':' + tplPort : '') + '/' : j.webPort ? 'http://[IP]:' + j.webPort + '/' : null, ports, compose: j.name, canUpdate: true, update: null,
        storeId: j.a.id, custom: !!j.custom, hostPorts: j.network === 'host' ? ownTcp(j.fields) : [],
        dataDirs: [...new Set(j.fields.filter((f) => f.type === 'Path' && f.value.startsWith(AD() + '/')).map((f) => f.value.split('/').slice(0, 4).join('/')))] });
      apps.sort((x, y) => x.name.localeCompare(y.name));
    }
    return { done, ok: done, error: null, name: j.name, webui: j.a.webui, lines, ...progress };
  }

  /* ---- own app: a few known images, as the registry would report them */
  const IMAGES = {
    nginx: { ports: ['80/tcp'], volumes: [] }, 'louislam/uptime-kuma': { ports: ['3001/tcp'], volumes: ['/app/data'] },
    'linuxserver/jellyfin': { ports: ['8096/tcp', '8920/tcp'], volumes: ['/config'], lsio: true }, 'lscr.io/linuxserver/jellyfin': { ports: ['8096/tcp', '8920/tcp'], volumes: ['/config'], lsio: true },
    'ghcr.io/home-assistant/home-assistant': { ports: [], volumes: [] }, 'freshrss/freshrss': { ports: ['80/tcp'], volumes: ['/var/www/FreshRSS/data'] },
  };
  function demoNormalize(input) {
    let x = String(input || '').trim();
    const pull = x.match(/^docker\s+pull\s+(\S+)$/i); if (pull) x = pull[1];
    if (/\s/.test(x)) return null;
    const hub = x.match(/^https?:\/\/hub\.docker\.com\/(?:r\/([^/]+\/[^/?#]+)|_\/([^/?#]+))(?:\/tags\?name=([\w.-]+))?/i);
    if (hub) x = (hub[1] || hub[2]) + (hub[3] ? ':' + hub[3] : '');
    else if (/^https?:\/\//i.test(x)) return null;
    const c = x.lastIndexOf(':'), sl = x.lastIndexOf('/');
    const repo = (c > sl ? x.slice(0, c) : x).toLowerCase(), tag = c > sl ? x.slice(c + 1) : 'latest';
    return /^[a-z0-9][a-z0-9._\/-]*$/.test(repo) ? { repo, tag, image: repo + ':' + tag } : null;
  }
  function demoInspect(input) {
    const n = demoNormalize(input);
    if (!n) throw err('Paste the name of an image (e.g. nginx:latest or lscr.io/linuxserver/jellyfin) or a link to Docker Hub.');
    const info = IMAGES[n.repo];
    if (!info) throw err('The image ' + n.image + ' could not be read: this tag does not exist (anymore) in the registry.', 404);
    const base = n.repo.split('/').pop().replace(/[^a-z0-9_-]+/g, '-');
    let name = base; for (let i = 2; apps.some((a) => a.name === name); i++) name = base + '-' + i;
    const used = new Set(apps.flatMap((a) => a.ports.map((p) => p.public + '/' + p.type)));
    const hostFree = !info.ports.some((k) => k.endsWith('/tcp') && hostTaken(Number(k.split('/')[0])));
    const ports = info.ports.map((k) => {
      const [port, proto] = k.split('/'); let host = Number(port);
      while (used.has(host + '/' + proto.toUpperCase())) host++;
      used.add(host + '/' + proto.toUpperCase());
      return { host: String(host), container: port, protocol: proto };
    });
    const st = store.find((a) => a.image.replace(/^lscr\.io\//, '') === n.repo.replace(/^lscr\.io\//, ''));
    return {
      image: n.image, name, ports,
      volumes: info.volumes.map((v) => ({ host: AD() + '/' + name + (v === '/config' ? '' : '/' + v.split('/').filter(Boolean).join('-')), container: v, mode: 'rw', auto: true })),
      env: (info.lsio ? [{ name: 'PUID', value: '1000' }, { name: 'PGID', value: '1000' }] : []).concat({ name: 'TZ', value: 'Europe/Brussels' }),
      webui: ports[0] ? 'http://[IP]:[PORT:' + ports[0].container + ']/' : '', icon: ICON(base) || '',
      storeMatch: st ? { id: st.id, name: st.name } : null,
      warnings: ports.length ? [] : ['The image reports no ports. If the app has a web interface, add a port yourself.'],
      networks: dnets.filter((x) => !x.builtin).map((x) => ({ name: x.name, driver: x.driver, subnet: x.subnet })), networkDefault: hostFree ? 'host' : 'bridge',
      appdataDir: AD(), stacksDir: '/opt/stacks', appdataMissing: false, folders: bkFolders(),
    };
  }
  // Advanced install: the draft as a form and as code. The demo writes simple YAML and remembers the
  // form per code; code you changed yourself is read back as far as that is simple (image, and the rest of the last form).
  const drafts = {};
  const q = (v) => JSON.stringify(String(v));
  function draftYaml(name, f, labels) {
    const out = ['# Created with MajaOS (demo).', 'name: ' + q(name), 'services:', '  ' + name + ':', '    image: ' + q(f.image), '    container_name: ' + q(name)];
    if (f.restart) out.push('    restart: ' + q(f.restart));
    if (f.network === 'host' || f.network === 'none') out.push('    network_mode: ' + q(f.network));
    else if (f.network) out.push('    networks:', '      ' + f.network + ':' + (f.ip ? '\n        ipv4_address: ' + q(f.ip) : ' null'));
    if (f.privileged) out.push('    privileged: true');
    const list = (k, arr) => { if (arr.length) out.push('    ' + k + ':', ...arr.map((x) => '      - ' + q(x))); };
    list('ports', f.ports.filter((p) => p.host || p.container).map((p) => p.host + ':' + p.container + '/' + (p.protocol || 'tcp')));
    list('volumes', f.volumes.filter((v) => v.host || v.container).map((v) => v.host + ':' + v.container + (v.mode === 'ro' ? ':ro' : '')));
    list('devices', f.devices.filter((d) => d.host).map((d) => d.host + ':' + (d.container || d.host)));
    const map = (k, arr) => { const a = arr.filter((x) => x.name); if (a.length) out.push('    ' + k + ':', ...a.map((x) => '      ' + x.name + ': ' + q(x.value))); };
    map('environment', f.env); map('labels', [...f.labels, ...labels]);
    if (f.network && !['host', 'none'].includes(f.network)) out.push('networks:', '  ' + f.network + ':', '    external: true');
    return out.join('\n') + '\n';
  }
  function demoDraft(b) {
    const name = String(b.name || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)) throw err('Choose a name with lowercase letters, digits, - or _ (at most 63 characters).');
    const base = { service: name, restart: 'unless-stopped', privileged: false, network: '', ip: '', networkOther: null, networks: [], projectNetworks: [], build: false, otherServices: [] };
    let form, labels = [];
    if (b.store) {
      const a = store.find((x) => x.id === b.store); if (!a) throw err('This app is not (or no longer) in the catalogue.', 404);
      const fields = a.fields().filter((f) => f.required || !(b.removed || []).includes(f.key)).map((f) => (f.key in (b.values || {}) ? { ...f, value: String(b.values[f.key]) } : f));
      const miss = fields.find((f) => f.required && !String(f.value).trim() && f.type !== 'Device'); if (miss) throw err('Fill in ' + miss.name + '.');
      const by = (t) => fields.filter((f) => f.type === t);
      form = { ...base, image: a.image, privileged: !!a.privileged, network: !b.network || b.network === 'bridge' ? '' : b.network, ip: String(b.ip || ''),
        ports: by('Port').filter((f) => f.value).map((f) => ({ host: f.value, container: f.target, protocol: /udp/i.test(f.mode) ? 'udp' : 'tcp' })).concat((b.extraPorts || []).map((p) => ({ ...p }))),
        volumes: by('Path').filter((f) => f.value).map((f) => ({ host: f.value, container: f.target, mode: /^ro\b|^r$/.test(f.mode || '') ? 'ro' : 'rw', kind: 'bind' })),
        env: by('Variable').map((f) => ({ name: f.target, value: f.value })), devices: by('Device').filter((f) => f.value).map((f) => ({ host: f.value, container: f.value })),
        labels: by('Label').map((f) => ({ name: f.target, value: f.value })) };
      labels = [{ name: 'majaos.store', value: a.id }];
    } else if (b.custom) {
      const c = b.custom;
      form = { ...base, image: c.image, restart: c.restart || 'unless-stopped', privileged: !!c.privileged, network: c.network === 'bridge' ? '' : c.network || '', ip: c.ip || '',
        ports: copy(c.ports || []), volumes: copy(c.volumes || []), env: copy(c.env || []), devices: copy(c.devices || []), labels: copy(c.labels || []) };
      labels = [{ name: 'majaos.custom', value: '1' }];
    } else {
      const text = String(b.text || '');
      if (!text.trim()) throw err('The compose file is empty.');
      if (!/^services:/m.test(text)) throw err('The compose file has no service (services).');
      const prev = drafts[name] || { form: { ...base, image: '', ports: [], volumes: [], env: [], devices: [], labels: [] }, labels: [] };
      if (b.form) { const f = { ...copy(b.form), service: name }; drafts[name] = { form: f, labels: prev.labels, text: draftYaml(name, f, prev.labels) }; return { text: drafts[name].text, form: copy(f), dockerNetworks: [] }; }
      if (prev.text === text) return { text, form: copy(prev.form), dockerNetworks: [] };
      const img = text.match(/^\s*image:\s*"?([^"\n]+)"?/m);
      const f = { ...copy(prev.form), image: img ? img[1].trim() : prev.form.image };
      // Ports and folders in the short syntax ("8080:80/tcp", "/folder:/target:ro") are read back too.
      const block = (k) => { const m = text.match(new RegExp('^\\s+' + k + ':\\s*\\n((?:\\s+-\\s.*\\n?)*)', 'm')); return m ? m[1].split('\n').map((l) => l.replace(/^\s*-\s*"?|"?\s*$/g, '')).filter(Boolean) : []; };
      f.ports = block('ports').map((x) => x.match(/^(\d+):(\d+)(?:\/(tcp|udp))?$/)).filter(Boolean).map((m) => ({ host: m[1], container: m[2], protocol: m[3] || 'tcp', ip: '' }));
      f.volumes = block('volumes').map((x) => x.split(':')).filter((a) => a.length >= 2).map(([h, c, m]) => ({ host: h, container: c, mode: m === 'ro' ? 'ro' : 'rw', kind: 'bind', locked: false }));
      drafts[name] = { form: f, labels: prev.labels, text };
      return { text, form: copy(f), dockerNetworks: [] };
    }
    const text = draftYaml(name, form, labels);
    drafts[name] = { form, labels, text };
    return { text, form: copy(form), dockerNetworks: dnets.filter((n) => !n.builtin).map((n) => ({ name: n.name, driver: n.driver, subnet: n.subnet })) };
  }
  function demoInstallCompose(b) {
    const name = String(b.name || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)) throw err('Choose a name with lowercase letters, digits, - or _ (at most 63 characters).');
    if (apps.some((x) => x.name === name)) throw err('An app named ' + name + ' already exists. Choose another name.', 409);
    let text = String(b.text || '');
    // Like composeForm.wrapServices: only a service block pasted → services: above it.
    let wrapped = null;
    if (!/^services:/m.test(text) && /^[A-Za-z0-9_.-]+:\s*$/m.test(text) && /^\s+image:/m.test(text)) {
      wrapped = [...text.matchAll(/^([A-Za-z0-9_.-]+):\s*$/gm)].map((m) => m[1]).filter((k) => !['version', 'name', 'networks', 'volumes', 'configs', 'secrets'].includes(k));
      text = 'services:\n' + text.split('\n').map((l) => (l.trim() ? '  ' + l : l)).join('\n');
    }
    if (!/^services:/m.test(text)) throw err('The compose file has no service (services).');
    const img = text.match(/^\s*image:\s*"?([^"\n]+)"?/m);
    const sid = (text.match(/majaos\.store:\s*"?([\w-]+)/) || [])[1], a = store.find((x) => x.id === sid);
    // Ports from the code ("8080:80/tcp"), so the app gets its ports and WebUI in the list.
    const fields = [...text.matchAll(/^\s*-\s*"?(\d+):(\d+)(?:\/(tcp|udp))?"?\s*$/gm)].map((m) => ({ type: 'Port', value: m[1], target: m[2], mode: m[3] || 'tcp' }))
      .concat([...text.matchAll(/^\s*-\s*"?(\/[^:"\s]+):\/[^"\s]*"?\s*$/gm)].map((m) => ({ type: 'Path', value: m[1] })));
    const port = a && a.webui && (a.webui.match(/\[PORT:(\d+)\]/) || [])[1], web = fields.find((f) => f.type === 'Port' && (!port || f.target === port));
    const id = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
    storeJobs[id] = { started: Date.now(), name, a: { id: a ? a.id : null, image: img ? img[1].trim() : 'app', webui: a ? a.webui : null, icon: a ? a.icon : ICON(name) }, custom: !a,
      fields, webPort: web ? web.value : null, network: 'bridge', own: null, extraPorts: [] };
    return { job: id, name, file: '/opt/stacks/' + name + '/compose.yaml', wrapped };
  }
  function demoInstallCustom(b) {
    const name = String(b.name || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)) throw err('Choose a name with lowercase letters, digits, - or _ (at most 63 characters).');
    if (apps.some((x) => x.name === name)) throw err('An app named ' + name + ' already exists. Choose another name.', 409);
    const n = demoNormalize(b.image); if (!n) throw err('Paste the name of an image (e.g. nginx:latest or lscr.io/linuxserver/jellyfin) or a link to Docker Hub.');
    const network = b.network || 'bridge';
    const noPorts = network === 'host' || network === 'none' || ownIpNet(network);
    const extraPorts = noPorts ? [] : (b.ports || []).filter((p) => p.host || p.container).map((p) => {
      if (!/^\d{1,5}$/.test(String(p.container))) throw err('Port in the app "' + p.container + '" is not a valid port.');
      if (!/^\d{1,5}$/.test(String(p.host))) throw err('Port on the server "' + p.host + '" is not a valid port.');
      const clash = apps.find((x) => x.ports.some((q) => String(q.public) === String(p.host)));
      if (clash) throw err('Port ' + p.host + ' is already used by ' + clash.name + '. Choose another port.', 409);
      return { public: Number(p.host), private: Number(p.container), type: p.protocol === 'udp' ? 'UDP' : 'TCP' };
    });
    for (const v of b.volumes || []) if (v.container && !String(v.container).startsWith('/')) throw err('The folder in the app "' + v.container + '" must start with /.');
    setAppNet({ name: '__check' }, network, String(b.ip || '').trim());
    const own = appNet.__check; delete appNet.__check;
    const webPort = (() => { const m = String(b.webui || '').match(/\[PORT:(\d+)\]/); const p = m && extraPorts.find((x) => String(x.private) === m[1]); return p ? p.public : null; })();
    const id = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
    storeJobs[id] = { started: Date.now(), name, a: { id: null, image: n.image, webui: b.webui || null, icon: b.icon || ICON(n.repo.split('/').pop()) }, custom: true,
      fields: (b.volumes || []).map((v) => ({ type: 'Path', value: String(v.host || '') })), webPort, network, own, extraPorts };
    return { job: id, name, file: '/opt/stacks/' + name + '/compose.yaml' };
  }

  /* ---- VMs: Ubuntu shows the start delay (starts 45 s after opening the demo) */
  const vms = [
    { name: 'Home Assistant OS', state: 'RUNNING', vcpus: 2, memory: 4 * GB, diskGb: 32, autostart: true, delay: 0, webui: 'http://[IP]:8123',
      description: 'Home automation: lights, heating and the smart meter.', base: [3, 14], ram: [0.45, 0.55] },
    { name: 'Windows 11', state: 'SHUTOFF', vcpus: 4, memory: 8 * GB, diskGb: 64, autostart: false, delay: 0, description: '', base: [5, 30], ram: [0.6, 0.75], windows: true },
    { name: 'Ubuntu Server (test)', state: 'SHUTOFF', vcpus: 2, memory: 2 * GB, diskGb: 32, autostart: true, delay: 60,
      description: 'For trying things out.', base: [1, 8], ram: [0.3, 0.4], startsAt: Date.now() + 45000 },
  ];
  const DEMO_IPS = { 'Home Assistant OS': ['192.168.1.40'], 'Windows 11': ['192.168.122.45'], 'Ubuntu Server (test)': ['10.10.0.130'] };
  const VNC_PW = { 'Home Assistant OS': 'q7Rk2mPa', 'Windows 11': 'Zt4wLs9e', 'Ubuntu Server (test)': 'Hn3vB8xc' };
  // Hardware per VM, in the same shape as lib/vmhw.js parseHardware().
  const nic = (type, source, model, mac) => ({ mac, type, source, model, locked: false });
  const vmHw = {
    'Home Assistant OS': { nics: [nic('bridge', 'br0', 'virtio', '52:54:00:6b:3c:58')], extra: [], cdrom: null, boot: 'disk', hostdevs: ['usb:10c4:ea60'], cpuPins: [2, 10] },
    'Windows 11': { nics: [nic('network', 'default', 'e1000e', '52:54:00:1f:a2:07')], extra: [], cdrom: '/tank/isos/Win11_25H2_Dutch_x64.iso', boot: 'cdrom', hostdevs: [], cpuPins: [] },
    'Ubuntu Server (test)': { nics: [nic('network', 'labo', 'virtio', '52:54:00:93:5e:c1')], extra: [], cdrom: null, boot: 'disk', hostdevs: [], cpuPins: [] },
  };
  const hwOf = (v) => vmHw[v.name] || (vmHw[v.name] = { nics: [nic('bridge', 'br0', 'virtio', '52:54:00:' + [0, 0, 0].map(() => Math.floor(rnd(16, 255)).toString(16)).join(':'))], extra: [], cdrom: null, boot: 'disk', hostdevs: [], cpuPins: [] });
  const vmNets = [
    { name: 'default', mode: 'nat', bridge: 'virbr0', hostBridge: null, address: '192.168.122.1', subnet: '192.168.122.0/24', dhcp: { start: '192.168.122.2', end: '192.168.122.254' }, active: true, autostart: true },
    { name: 'labo', mode: 'isolated', bridge: 'virbr1', hostBridge: null, address: '10.10.0.1', subnet: '10.10.0.0/24', dhcp: { start: '10.10.0.128', end: '10.10.0.254' }, active: true, autostart: true },
  ];
  function vmNetList() {
    const used = (type, name) => vms.filter((v) => hwOf(v).nics.some((n) => n.type === type && n.source === name)).map((v) => v.name).sort();
    return { networks: vmNets.map((n) => ({ ...copy(n), builtin: n.name === 'default', vms: used('network', n.name) })),
      bridges: [{ name: 'br0', address: '192.168.1.10/24', up: true, vms: used('bridge', 'br0') }] };
  }
  function vmNetCreate(b) {
    const name = String(b.name || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$/.test(name)) throw err('Choose a name with letters, digits, -, _ or . (at most 32 characters), e.g. lab.');
    if (vmNets.some((n) => n.name === name)) throw err('A VM network named ' + name + ' already exists. Choose another name.', 409);
    const text = String(b.subnet || '').trim(), c = cidr(text, 16, 28);
    if (!c) throw err('"' + text + '" is not a valid subnet. Choose something like 192.168.150.0/24 (netmask between /16 and /28).');
    if (!['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].some((p) => { const q = cidr(p, 8, 16); return overlap(q, c) && c.prefix >= q.prefix; })) throw err('Choose a private subnet: 10.x.x.x, 172.16–31.x.x or 192.168.x.x.');
    const clash = vmNets.concat([{ name: 'br0', subnet: '192.168.1.0/24' }, { name: 'docker0', subnet: '172.17.0.0/16' }]).find((n) => overlap(c, cidr(n.subnet, 0, 32)));
    if (clash) throw err('The subnet ' + c.text + ' overlaps with ' + clash.name + ' (' + clash.subnet + '). Choose another subnet.', 409);
    const ip = (n) => [16777216, 65536, 256, 1].map((d) => Math.floor(n / d) % 256).join('.');
    vmNets.push({ name, mode: b.mode === 'isolated' ? 'isolated' : 'nat', bridge: 'virbr' + vmNets.length, hostBridge: null, address: ip(c.base + 1), subnet: c.text,
      dhcp: b.dhcp === false ? null : { start: ip(c.base + c.size / 2), end: ip(c.base + c.size - 2) }, active: true, autostart: true });
    return { name };
  }
  function vmNetDelete(name) {
    const n = vmNetList().networks.find((x) => x.name === name);
    if (!n) throw err('This VM network no longer exists.', 404);
    if (n.vms.length) throw err('The VM network ' + name + ' is still used by ' + (n.vms.join(', ')) + '. Choose another network for those VMs first.', 409);
    vmNets.splice(vmNets.findIndex((x) => x.name === name), 1);
    return { removed: name };
  }
  const USB = [{ key: 'usb:10c4:ea60', bus: 1, device: 4, vendor: '10c4', product: 'ea60', name: 'Silicon Labs CP210x UART Bridge (Sonoff Zigbee 3.0 Dongle Plus)' },
    { key: 'usb:0658:0200', bus: 1, device: 5, vendor: '0658', product: '0200', name: 'Sigma Designs Aeotec Z-Stick Gen5 (ZW090)' },
    { key: 'usb:0781:5583', bus: 2, device: 2, vendor: '0781', product: '5583', name: 'SanDisk Ultra Fit' }];
  const PCI = [
    { key: 'pci:0000:0a:00.0', address: '0000:0a:00.0', kind: 'Display', name: 'NVIDIA GeForce RTX 3060 Ti', group: '14', groupDevices: [{ address: '0000:0a:00.1', name: 'NVIDIA GA104 High Definition Audio Controller' }], driver: 'nvidia' },
    { key: 'pci:0000:0a:00.1', address: '0000:0a:00.1', kind: 'Audio', name: 'NVIDIA GA104 High Definition Audio Controller', group: '14', groupDevices: [{ address: '0000:0a:00.0', name: 'NVIDIA GeForce RTX 3060 Ti' }], driver: 'snd_hda_intel' },
    { key: 'pci:0000:05:00.0', address: '0000:05:00.0', kind: 'Network', name: 'Realtek RTL8125 2.5GbE Controller', group: '11', groupDevices: [], driver: 'r8169' },
    { key: 'pci:0000:0c:00.3', address: '0000:0c:00.3', kind: 'USB', name: 'Advanced Micro Devices Matisse USB 3.0 Host Controller', group: '17', groupDevices: [], driver: 'xhci_hcd' },
  ];
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'vm';
  const isOn = (v) => v.state === 'RUNNING' || v.state === 'PAUSED';
  function tickVms() {
    vms.forEach((v) => { if (v.startsAt && Date.now() >= v.startsAt) { v.state = 'RUNNING'; v.startsAt = null; } });
  }
  function vmOut(v) {
    tickVms();
    const run = v.state === 'RUNNING';
    const o = {
      id: v.name, name: v.name, state: v.state, vcpus: v.vcpus, memory: v.memory,
      cpu: run ? Math.round(rnd(v.base[0], v.base[1]) * 10) / 10 : isOn(v) ? 0 : null,
      memUsed: isOn(v) ? Math.round(v.memory * rnd(v.ram[0], v.ram[1])) : null,
      autostart: v.autostart, delay: v.delay, startsAt: v.startsAt || null, description: v.description,
      ips: isOn(v) ? (DEMO_IPS[v.name] || (DEMO_IPS[v.name] = ['192.168.1.' + (60 + Object.keys(DEMO_IPS).length)])) : [],
      webui: v.webui || '', webuiUrl: null,
      windows: !!(v.windows || (winJobs[v.name] && !winJobs[v.name].kind) || /^win/.test(v.os || '')),
      install: winJobs[v.name] ? (() => { const j = winJob(v.name); return { step: j.step, done: !!j.done, failed: false, paused: !!j.paused, user: winJobs[v.name].user || null, kind: winJobs[v.name].kind || 'windows' }; })() : null,
    };
    if (isOn(v) && o.webui) o.webuiUrl = /\[IP\]/i.test(o.webui) ? (o.ips[0] ? o.webui.replace(/\[IP\]/gi, o.ips[0]) : null) : o.webui;
    return o;
  }
  // Like webuiFrom/webuiUrl in lib/vms.js.
  function demoWebui(value) {
    const v = String(value == null ? '' : value).trim();
    if (!v) return '';
    let ok = v.length <= 500 && /^https?:\/\//i.test(v) && !/[\s<>"]/.test(v);
    if (ok) { try { new URL(v.replace(/\[IP\]/gi, '192.0.2.1')); } catch { ok = false; } }
    if (!ok) throw err('Fill in a web address that starts with http:// or https://, e.g. http://[IP]:8123.');
    return v;
  }

  const findVm = (id) => { const v = vms.find((x) => x.name === decodeURIComponent(id)); if (!v) throw err('This VM does not exist (anymore).', 404); return v; };
  // Files for VMs, like lib/vmmedia.js: the ISO folder (uploads and downloads land there), and a few more on the pools.
  const vmIsos = [{ name: 'debian-13.1.0-amd64-netinst.iso', size: 754 * 1e6 }, { name: 'ubuntu-24.04.3-live-server-amd64.iso', size: 3.1 * 1e9 },
    { name: 'Win11_25H2_Dutch_x64.iso', size: 7.3 * 1e9 }];
  // Windows, installed automatically (like lib/wininstall.js): the steps follow the clock, much faster than for real.
  const winJobs = {};
  const WIN_STEPS = ['prepare', 'boot', 'copy', 'setup', 'ready'];
  const WIN_TIMES = { boot: 8000, copy: 70000, setup: 120000, ready: 126000 }; // when each step is done, from the start
  // Linux (lib/linuxinstall.js) and Home Assistant OS in the same jobs: their own steps and times.
  const AUTO_TIMES = { linux: { boot: 6000, copy: 60000, setup: 90000, ready: 95000 }, haos: { prepare: 20000, boot: 40000, ready: 40000 } };
  const AUTO_OS = { debian: 'Debian', ubuntu: 'Ubuntu', 'ubuntu-server': 'Ubuntu Server', fedora: 'Fedora', haos: 'Home Assistant OS' };
  function winJob(name) {
    const j = winJobs[name]; if (!j) return null;
    const ms = Date.now() - j.started + (j.own ? AUTO_TIMES.haos.prepare : 0);
    const v = vms.find((x) => x.name === name);
    const kind = j.kind || 'windows';
    const ORDER = kind === 'haos' ? ['prepare', 'boot', 'ready'] : WIN_STEPS;
    const TIMES = kind === 'windows' ? WIN_TIMES : kind === 'haos' ? AUTO_TIMES.haos : AUTO_TIMES.linux;
    const steps = ORDER.map((id) => {
      const end = id === 'prepare' ? TIMES.prepare || 0 : TIMES[id], prev = id === 'prepare' ? -1 : (TIMES[ORDER[ORDER.indexOf(id) - 1]] || 0);
      return { id, state: ms >= end ? 'done' : ms >= prev ? 'running' : 'waiting', at: ms >= prev ? j.started + Math.max(0, prev) : null };
    });
    const step = (steps.find((x) => x.state === 'running') || steps[steps.length - 1]).id;
    const written = Math.round(Math.min(1, Math.max(0, (ms - WIN_TIMES.boot) / (WIN_TIMES.copy - WIN_TIMES.boot))) * 9.2e9 + (ms > WIN_TIMES.copy ? Math.min(3e9, (ms - WIN_TIMES.copy) * 4e4) : 0));
    if (ms >= TIMES.ready && !j.done) { j.done = j.started + TIMES.ready; const h = vmHw[name]; if (h) h.cdrom = null; }
    if (kind === 'haos' && ms >= TIMES.prepare && v && v.state !== 'RUNNING' && !j.created) { j.created = true; v.state = 'RUNNING'; }
    const off = !j.done && v && v.state === 'SHUTOFF' && kind !== 'haos';
    const total = 520e6;
    return { vm: name, kind, own: !!j.own, started: j.started, network: j.network, reports: kind !== 'haos', language: j.language, user: j.user, step, written: kind === 'haos' ? 0 : written, done: j.done || null, steps, quiet: false,
      ...(kind === 'haos' && !j.own ? { downloaded: Math.min(total, Math.round(ms / TIMES.prepare * total)), total } : {}),
      ...(off ? { paused: true, error: 'The VM was turned off before Windows was ready. Start it again: the installation goes on where it was.' } : {}) };
  }
  // Like lib/jobs.js: everything running in the background, finished jobs for an hour.
  const jobSeen = {};
  const jobEnd = (key) => (jobSeen[key] = jobSeen[key] || Date.now());
  const WIN_STEP_LABEL = { prepare: 'Preparing the VM and the answer file', boot: 'Starting from the Windows disc', copy: 'Copying Windows files',
    setup: 'Installing devices and setting up your account', ready: 'Signing in for the first time and cleaning up' };
  const jobHidden = {}; // like DATA_DIR/jobs-hidden.json: id → when that job ended
  function demoDismiss(b) {
    const fin = demoJobs(true).jobs.filter((j) => (j.state === 'done' || j.state === 'failed') && j.ended);
    const ids = b.all ? fin.map((j) => j.id) : Array.isArray(b.ids) ? b.ids.map(String) : [];
    if (!b.all && !ids.length) throw err('Choose which jobs to remove from the list.');
    let n = 0;
    for (const j of fin) if (ids.includes(j.id)) { jobHidden[j.id] = j.ended; n++; }
    return { removed: n, ...demoJobs() };
  }
  // Like DATA_DIR/jobs-history.json: every finished job, once per run, newest first (lib/jobs.js record/history).
  const jobHist = { cleared: 0, list: (() => {
    const n = Date.now(), h = 3600000, d = 24 * h;
    const e = (id, type, title, target, state, ago, secs, error, open) => ({ key: id + '@' + (n - ago - secs * 1000), id, type, title, target, state,
      started: n - ago - secs * 1000, ended: n - ago, error: error || null, open: open || null });
    return [
      e('backup:photos', 'backup', 'Backup', 'Photos to OneDrive', 'done', 5 * h, 840, null, { type: 'backup' }),
      e('app:old1', 'app', 'Updating an app', 'jellyfin', 'done', 7 * h, 95, null, { type: 'app', job: 'old1', kind: 'update', name: 'jellyfin' }),
      e('sysbackup:nightly', 'sysbackup', 'Backup of apps and VMs', 'Nightly', 'done', 20 * h, 1260, null, { type: 'sysbackup' }),
      e('debian:old', 'debian', 'Updating Debian', null, 'done', 21 * h, 210, null, { type: 'settings', page: 'update' }),
      e('backup:docs', 'backup', 'Backup', 'Documents to Backblaze', 'failed', d + 3 * h, 40, 'The connection timed out. Check the network and try again.', { type: 'backup' }),
      e('media:old2', 'media', 'Downloading a file', 'haos_ova-16.2.qcow2.xz', 'done', d + 6 * h, 75, null, { type: 'vms' }),
      e('app:old3', 'app', 'Installing an app', 'immich', 'done', 3 * d, 310, null, { type: 'app', job: 'old3', kind: 'install', name: 'immich' }),
      e('pool:fast', 'pool', 'Creating a pool', 'fast', 'done', 9 * d, 25, null, { type: 'storage' }),
    ];
  })() };
  function demoRecord(all) {
    const have = new Set(jobHist.list.map((e) => e.key));
    for (const j of all) {
      if ((j.state !== 'done' && j.state !== 'failed') || !j.ended || j.ended <= jobHist.cleared) continue;
      const key = j.id + '@' + (j.started || j.ended);
      if (have.has(key)) continue;
      have.add(key);
      jobHist.list.push({ key, id: j.id, type: j.type, title: j.title, target: j.target || null, state: j.state, started: j.started || null, ended: j.ended, error: j.error || null, open: j.open || null });
    }
    jobHist.list.sort((a, b) => b.ended - a.ended);
    return jobHist.list.length;
  }
  function demoHistory(path) {
    demoJobs();
    const q = new URLSearchParams(path.split('?')[1] || ''), limit = Math.max(1, Math.min(200, Number(q.get('limit')) || 50));
    const before = Number(q.get('before')) || Infinity, type = q.get('type') || '';
    const list = jobHist.list.filter((e) => (!type || e.type === type) && e.ended < before);
    return { entries: list.slice(0, limit), more: list.length > limit, types: [...new Set(jobHist.list.map((e) => e.type))], total: jobHist.list.length };
  }
  function demoJobs(all) {
    const out = [], safe = (fn) => { try { fn(); } catch (e) { /* a source that fails is left out */ } };
    safe(() => Object.keys(winJobs).forEach((n) => {
      const j = winJob(n), state = j.done ? 'done' : j.paused ? 'paused' : 'running';
      const sys = AUTO_OS[j.kind] || 'Windows', order = j.steps.map((s) => s.id);
      out.push({ id: 'win:' + n, type: 'win', title: state === 'done' ? sys + ' is installed' : 'Installing ' + sys, target: n,
        detail: state === 'running' ? (j.kind === 'haos' && j.step === 'prepare' ? 'Downloading' : j.kind !== 'windows' ? { boot: 'Starting the installer', copy: 'Installing the system', setup: 'Starting for the first time' }[j.step] || null : WIN_STEP_LABEL[j.step]) : null,
        percent: j.done ? 100 : Math.round(order.indexOf(j.step) / order.length * 100),
        state, started: j.started, ended: j.done || null, error: j.error || null, open: { type: 'win', name: n } });
    }));
    safe(() => Object.keys(storeJobs).forEach((id) => {
      const raw = storeJobs[id], j = storeJob(id), state = !j.done ? 'running' : j.ok ? 'done' : 'failed';
      out.push({ id: 'app:' + id, type: 'app', title: raw.kind === 'update' ? 'Updating an app' : 'Installing an app', target: raw.name,
        detail: state === 'running' ? (j.phase === 'start' ? 'Starting' : 'Downloading') : null, percent: j.percent, state, started: raw.started,
        ended: j.done ? jobEnd('app:' + id) : null, error: j.error || null, open: { type: 'app', job: id, kind: raw.kind || 'install', name: raw.name } });
    }));
    safe(() => Object.keys(vmJobs).forEach((id) => {
      const j = vmJobOut(id), state = j.state === 'running' ? 'running' : j.state === 'done' ? 'done' : 'failed';
      out.push({ id: 'media:' + id, type: 'media', title: j.phase === 'unpack' ? 'Unpacking a file' : 'Downloading a file', target: j.name, detail: null,
        percent: j.percent, state, started: j.started, ended: state === 'running' ? null : jobEnd('media:' + id), error: j.error || null, open: { type: 'vms' } });
    }));
    safe(() => {
      const p = demoProgress(); if (p.state === 'idle') return;
      const run = p.steps.find((x) => x.state === 'running'), key = 'pool:' + p.name + ':' + p.started;
      const titles = { destroy: 'Deleting a pool', rename: 'Renaming a pool' };
      out.push({ id: key, type: 'pool', title: titles[p.kind] || 'Creating a pool', target: p.from ? p.from + ' → ' + p.name : p.name, detail: run ? run.label : null,
        percent: p.percent, state: p.state, started: Date.parse(p.started) || null, ended: p.state === 'running' ? null : jobEnd(key), error: null, open: { type: 'storage' } });
    });
    safe(() => {
      const p = debProgress(); if (!deb.job) return;
      const state = p.running ? 'running' : 'done', titles = { check: 'Checking for Debian updates', upgrade: 'Updating Debian', nvidia: 'Installing the NVIDIA driver' };
      out.push({ id: 'debian:' + deb.job.start, type: 'debian', title: titles[deb.job.action] || 'Updating Debian', target: null, detail: null, percent: p.percent != null ? p.percent : null,
        state, started: deb.job.start, ended: state === 'running' ? null : jobEnd('debian:' + deb.job.start), error: null, open: { type: 'settings', page: 'update' } });
    });
    safe(() => {
      if (!upd.job) return;
      const p = updProgress(), state = p.state === 'running' ? 'running' : 'done';
      out.push({ id: 'majaos:' + upd.job.start, type: 'majaos', title: 'Updating MajaOS', target: p.version, detail: state === 'running' ? p.message : null, percent: p.percent,
        state, started: upd.job.start, ended: state === 'running' ? null : jobEnd('majaos:' + upd.job.start), error: null, open: { type: 'settings', page: 'update' } });
    });
    const now = Date.now(), rank = { running: 0, paused: 1, failed: 2, done: 3 }, history = demoRecord(out);
    const shown = out.filter((j) => j.state === 'running' || j.state === 'paused' || (j.ended && now - j.ended < 3600000 && (all || !(jobHidden[j.id] != null && j.ended <= jobHidden[j.id]))));
    shown.sort((a, b) => rank[a.state] - rank[b.state] || (b.ended || b.started || 0) - (a.ended || a.started || 0));
    return { jobs: shown, running: shown.filter((j) => j.state === 'running').length, history };
  }
  const vmImages = [{ name: 'haos_ova-16.2.qcow2', size: 1.1 * 1e9 }, { name: 'haos_ova-15.2.qcow2', size: 1.0 * 1e9, usedBy: 'Home Assistant OS' }];
  const vmTree = {
    '/tank': { dirs: ['backups', 'downloads', 'isos', 'media', 'vms'] }, '/fast': { dirs: ['appdata', 'vms'] },
    '/tank/downloads': { dirs: ['old-server'], files: [['opnsense-25.7-nano-amd64.img', 3.2e9], ['pfSense-CE-2.7.2.iso', 0.85e9]] },
    '/tank/downloads/old-server': { files: [['nextcloud-vm.vmdk', 18e9], ['ubuntu-22.04.vhdx', 12e9]] },
    '/tank/vms': { dirs: ['windows-11'] }, '/tank/vms/windows-11': { files: [['windows-11.qcow2', 64e9]] },
    '/fast/vms': { dirs: ['old-debian'] }, '/fast/vms/old-debian': { files: [['old-debian.qcow2', 9.4e9]] },
    '/tank/media': { dirs: ['Movies', 'Music'] }, '/tank/backups': { dirs: [] }, '/fast/appdata': { dirs: [] },
  };
  const VM_IMAGE = /\.(qcow2|img|raw|vmdk|vhdx|vdi)$/i, VM_ISO = /\.iso$/i;
  const vmTreeFiles = (dir) => dir === sp.isos ? [...vmIsos, ...vmImages].map((f) => [f.name, f.size]) : (vmTree[dir] && vmTree[dir].files) || [];
  function vmBrowse(p) {
    const roots = [{ name: 'tank', path: '/tank' }, { name: 'fast', path: '/fast' }];
    if (!p) return { path: null, parent: null, roots, dirs: [], files: [] };
    const dir = p.replace(/\/+$/, '');
    if (!vmTree[dir] && dir !== sp.isos) throw err('This folder doesn\'t exist (anymore).', 404);
    const root = roots.find((r) => dir === r.path || dir.startsWith(r.path + '/'));
    if (!root) throw err('Choose a folder on one of your pools.');
    return { path: dir, parent: dir === root.path ? null : dir.slice(0, dir.lastIndexOf('/')), root: root.path, roots,
      dirs: ((vmTree[dir] && vmTree[dir].dirs) || []).slice(), files: vmTreeFiles(dir).filter(([n]) => VM_IMAGE.test(n) || VM_ISO.test(n))
        .map(([name, size]) => ({ name, size, path: dir + '/' + name, kind: VM_ISO.test(name) ? 'iso' : 'disk' })) };
  }
  // A file someone chose with Browse: it must exist in the tree above.
  function vmTreeFile(p, kind) {
    const dir = p.slice(0, p.lastIndexOf('/')), name = p.slice(p.lastIndexOf('/') + 1);
    const hit = vmTreeFiles(dir).find(([n]) => n === name);
    if (!hit) throw err('The file ' + p + ' doesn\'t exist (anymore).', 404);
    if (!(kind === 'iso' ? VM_ISO : VM_IMAGE).test(name)) throw err(kind === 'iso' ? 'Choose an ISO file (.iso).' : 'Choose a disk file (.qcow2, .img, .raw, .vmdk, .vhdx or .vdi).');
    return { name, size: hit[1] };
  }
  // Uploads and downloads (simulated): a download takes ~6 s, unpacking ~3 s, then the file is in the ISO folder.
  const vmJobs = {};
  const vmMediaName = (n) => String(n || '').split(/[\\/]/).pop().replace(/[^\w.+ ()-]+/g, '-').replace(/^[.\s-]+/, '').trim().slice(0, 200);
  const vmAcceptable = (n) => /\.zip$/i.test(n) || VM_IMAGE.test(n.replace(/\.(xz|gz|bz2)$/i, '')) || VM_ISO.test(n.replace(/\.(xz|gz|bz2)$/i, ''));
  const vmUnpacked = (n) => /\.zip$/i.test(n) ? n.replace(/\.zip$/i, '') : n.replace(/\.(xz|gz|bz2)$/i, '');
  const vmExists = (n) => vmIsos.concat(vmImages).some((f) => f.name === n);
  function vmAdd(name, size) { (VM_ISO.test(name) ? vmIsos : vmImages).push({ name, size }); }
  // Like lib/isocatalog.js: the versions MajaOS can download, per system.
  const isoV = (version, label, lts, files) => ({ version, label, lts, files });
  const isoF = (flavor, name, url, label) => ({ flavor, name, url: url + name, ...(label ? { label } : {}) });
  const ubV = (series, ver, name, lts, kind) => isoV(ver, 'Ubuntu ' + ver + (lts ? ' LTS' : '') + ' (' + name + ')', lts,
    [isoF(kind, 'ubuntu-' + ver + '-' + (kind === 'server' ? 'live-server' : 'desktop') + '-amd64.iso', 'https://releases.ubuntu.com/' + series + '/')]);
  const UB = [['26.04', '26.04.1', 'Resolute Raccoon', true], ['25.10', '25.10', 'Questing Quokka', false], ['24.04', '24.04.3', 'Noble Numbat', true], ['22.04', '22.04.5', 'Jammy Jellyfish', true]];
  const mintV = (v) => isoV(v, 'Linux Mint ' + v, v === '22.2', [['cinnamon', 'Cinnamon'], ['mate', 'MATE'], ['xfce', 'Xfce']].map(([f, l]) =>
    isoF(f, 'linuxmint-' + v + '-' + f + '-64bit.iso', 'https://mirrors.edge.kernel.org/linuxmint/stable/' + v + '/', l)));
  const ISO_DEMO = {
    ubuntu: UB.map(([a, b, c, d]) => ubV(a, b, c, d, 'desktop')),
    'ubuntu-server': UB.map(([a, b, c, d]) => ubV(a, b, c, d, 'server')),
    debian: [isoV('13.2.0', 'Debian 13.2.0 (trixie)', true, [isoF('netinst', 'debian-13.2.0-amd64-netinst.iso', 'https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/')]),
      isoV('12.12.0', 'Debian 12.12.0 (bookworm)', false, [isoF('netinst', 'debian-12.12.0-amd64-netinst.iso', 'https://cdimage.debian.org/cdimage/archive/latest-oldstable/amd64/iso-cd/')])],
    fedora: ['43', '42'].map((v, i) => isoV(v, 'Fedora ' + v, !i, [isoF('netinst', 'Fedora-Everything-netinst-x86_64-' + v + '-1.1.iso', 'https://download.fedoraproject.org/pub/fedora/linux/releases/' + v + '/Everything/x86_64/iso/')])),
    mint: ['22.2', '22.1', '21.3'].map(mintV),
    opnsense: ['25.7', '25.1'].map((v, i) => isoV(v, 'OPNsense ' + v, !i, [isoF('dvd', 'OPNsense-' + v + '-dvd-amd64.iso.bz2', 'https://pkg.opnsense.org/releases/' + v + '/')])),
    haos: ['16.3', '16.2', '16.1', '15.2'].map((v, i) => isoV(v, 'Home Assistant OS ' + v, !i, [isoF('kvm', 'haos_ova-' + v + '.qcow2.xz', 'https://github.com/home-assistant/operating-system/releases/download/' + v + '/')])),
  };
  function vmJob(fields) {
    const id = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
    vmJobs[id] = { id, state: 'running', bytes: 0, total: null, error: null, started: Date.now(), ...fields };
    return id;
  }
  function vmJobOut(id) {
    const j = vmJobs[id]; if (!j) throw err('This download or unpacking is no longer known. Open the form again.', 404);
    if (j.state === 'running') {
      const ms = Date.now() - j.started, dl = j.kind === 'download' ? 6000 : 0, packed = /\.(xz|gz|bz2|zip)$/i.test(j.file);
      if (ms < dl) { j.phase = 'download'; j.name = j.file; j.total = j.size; j.bytes = Math.round(j.size * ms / dl); }
      else if (packed && ms < dl + 3000) { j.phase = 'unpack'; j.name = vmUnpacked(j.file); j.total = j.size * 3; j.bytes = Math.round(j.total * (ms - dl) / 3000); }
      else if (j.fail) { j.state = 'failed'; j.error = j.fail; }
      else { j.state = 'done'; j.name = packed ? vmUnpacked(j.file) : j.file; j.bytes = j.total = packed ? j.size * 3 : j.size; vmAdd(j.name, j.bytes); }
    }
    const { fail, file, size, ...rest } = j;
    return { ...rest, running: j.state === 'running', percent: j.state === 'done' ? 100 : j.total ? Math.min(99, Math.floor(j.bytes / j.total * 100)) : null };
  }
  function vmCheckNew(name) {
    if (!name || !vmAcceptable(name)) throw err('Choose a disk file or ISO: .iso, .qcow2, .img, .raw, .vmdk, .vhdx or .vdi, also packed as .xz, .gz, .bz2 or .zip.');
    if (vmExists(name)) throw err('There is already a file called ' + name + ' in ' + sp.isos + '. Remove or rename it first.', 409);
    if (/\.(xz|gz|bz2|zip)$/i.test(name) && vmExists(vmUnpacked(name))) throw err('There is already a file called ' + vmUnpacked(name) + ' in ' + sp.isos + '. Remove or rename it first.', 409);
  }
  const vmOptions = () => ({
    isos: copy(vmIsos),
    images: vmImages.map((f) => ({ name: f.name, size: f.size, usedBy: f.usedBy || null })),
    isoDir: sp.isos, isoDirMissing: false, vmDir: sp.vms, vmDirMissing: false,
    network: 'bridge:br0', maxVcpus: 16, maxMemory: 32 * GB,
    memoryUse: (() => {
      const on = vms.filter((v) => v.state === 'RUNNING' || v.state === 'PAUSED').map((v) => ({ name: v.name, memory: v.memory }));
      const stopped = vms.filter((v) => v.state !== 'RUNNING' && v.state !== 'PAUSED').map((v) => ({ name: v.name, memory: v.memory, autostart: !!v.autostart }));
      return { total: 32 * GB, used: 4.1 * GB + 6.3 * GB + on.reduce((s, v) => s + v.memory, 0), apps: 6.3 * GB, vms: on, stopped, zfsCache: 9.8 * GB, system: 4.1 * GB };
    })(),
    networks: vmNets.map((n) => ({ name: n.name, mode: n.mode, subnet: n.subnet, active: n.active })), bridges: [{ name: 'br0', address: '192.168.1.10/24' }],
    usb: copy(USB), pci: copy(PCI), iommu: true,
    cpus: Array.from({ length: 16 }, (_, id) => ({ id, core: id % 8, siblings: [id % 8, id % 8 + 8] })),
    pools: [{ name: 'tank', mountpoint: '/tank', free: 2.1e12 }, { name: 'fast', mountpoint: '/fast', free: 2.9e11 }], vmPool: 'tank',
  });
  // Like hostdevArgs() in lib/vms.js: the devices of a new VM must be there.
  function demoHostdevs(list) {
    const opts = vmOptions();
    for (const k of Array.isArray(list) ? list : []) {
      if (String(k).startsWith('usb:')) { if (!opts.usb.some((u) => u.key === k)) throw err('This USB device is not plugged in (anymore). Plug it in and open the window again.'); }
      else if (String(k).startsWith('pci:')) { if (!opts.pci.some((p) => p.key === k)) throw err('This PCI device does not exist on the server.'); }
      else throw err('Unknown device.');
    }
    return [...new Set((list || []).map(String))];
  }
  // Save hardware, with the same checks as lib/vmhw.js validateHardware().
  function demoSaveHw(v, b) {
    const h = hwOf(v), opts = vmOptions();
    let changed = false;
    if (Array.isArray(b.nics)) {
      const macs = new Set();
      const nics = b.nics.map((n) => {
        if (n.locked) return h.nics.find((x) => x.mac === n.id);
        if (n.type === 'network' && !opts.networks.some((x) => x.name === n.source)) throw err('The VM network "' + n.source + '" does not exist. Choose another network.');
        if (n.type === 'bridge' && !opts.bridges.some((x) => x.name === n.source)) throw err('The bridge "' + n.source + '" does not exist on the server. Create it in Settings → Network.');
        const mac = String(n.mac || '').trim().toLowerCase() || '52:54:00:' + [0, 0, 0].map(() => Math.floor(rnd(16, 255)).toString(16)).join(':');
        if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac) || parseInt(mac.slice(0, 2), 16) & 1) throw err('"' + mac + '" is not a valid MAC address, e.g. 52:54:00:12:34:56.');
        if (macs.has(mac)) throw err('The MAC address ' + mac + ' is listed twice.');
        macs.add(mac);
        return nic(n.type, n.source, n.model || 'virtio', mac);
      });
      if (JSON.stringify(nics) !== JSON.stringify(h.nics)) { h.nics = nics; changed = true; }
    }
    if (b.cdrom !== undefined && b.cdrom !== '=') {
      if (b.cdrom && !opts.isos.some((f) => f.name === b.cdrom)) throw err('Choose an ISO from /tank/isos.');
      h.cdrom = b.cdrom ? '/tank/isos/' + b.cdrom : null; // swaps right away, also while the VM runs
    }
    if (b.boot && b.boot !== h.boot) { h.boot = b.boot; changed = true; }
    if (b.clipboard !== undefined && !!b.clipboard !== !!h.clipboard) { h.clipboard = !!b.clipboard; changed = true; }
    // Firmware, Secure Boot and the TPM, like validateHardware() in lib/vmhw.js (only while the VM is off).
    const fw = h.firmware || 'uefi';
    if (b.firmware !== undefined) {
      if (!['uefi', 'bios'].includes(b.firmware)) throw err('Choose UEFI or BIOS.');
      if (b.firmware !== fw) {
        if (isOn(v)) throw err('Shut the VM down first to switch between UEFI and BIOS.', 409);
        h.firmware = b.firmware; h.secureBoot = b.firmware === 'uefi' ? !!b.secureBoot : null; changed = true;
      }
    }
    if (b.secureBoot !== undefined && (h.firmware || 'uefi') === fw && fw === 'uefi') { // not when the firmware just changed
      const cur = h.secureBoot === undefined ? /windows/i.test(v.name) : h.secureBoot;
      if (!!b.secureBoot !== cur) { if (isOn(v)) throw err('Shut the VM down first to turn Secure Boot on or off.', 409); h.secureBoot = !!b.secureBoot; changed = true; }
    }
    if (b.tpm !== undefined) {
      const cur = h.tpm === undefined ? /windows/i.test(v.name) : h.tpm;
      if (!!b.tpm !== cur) { if (isOn(v)) throw err('Shut the VM down first to add or remove the TPM.', 409); h.tpm = !!b.tpm; changed = true; }
    }
    if (Array.isArray(b.diskBus) && b.diskBus.length) {
      if (isOn(v)) throw err('Shut the VM down first to change the interface of a disk.', 409);
      const list = v.disks || (v.disks = [{ target: 'vda', size: v.diskGb * GB }]);
      for (const x of b.diskBus) {
        const dk = list.find((k) => k.target === x.target);
        if (!dk) throw err('This disk no longer belongs to the VM.');
        if (!['virtio', 'sata'].includes(x.bus)) throw err('Choose VirtIO or SATA for the disk.');
        const pre = x.bus === 'sata' ? 'sd' : 'vd';
        if (dk.target.startsWith(pre)) continue;
        if (!dk.file) dk.file = '/tank/vms/' + slug(v.name) + '/' + slug(v.name) + (list.indexOf(dk) ? '-' + (list.indexOf(dk) + 1) : '') + '.qcow2';
        const used = list.map((k) => k.target);
        for (let i = 0; i < 26; i++) { const tg = pre + String.fromCharCode(97 + i); if (!used.includes(tg)) { dk.target = tg; break; } }
        changed = true;
      }
    }
    if (Array.isArray(b.hostdevs) && b.hostdevs.join() !== h.hostdevs.join()) {
      for (const k of b.hostdevs) if (!h.hostdevs.includes(k) && !USB.concat(PCI).some((x) => x.key === k)) throw err('This USB device is not plugged in (anymore). Plug it in and open the window again.');
      h.hostdevs = [...b.hostdevs]; changed = true;
    }
    if (Array.isArray(b.cpuPins) && b.cpuPins.join() !== h.cpuPins.join()) {
      if (new Set(b.cpuPins).size !== b.cpuPins.length) throw err('Each core can only be chosen once.');
      h.cpuPins = [...b.cpuPins]; changed = true;
      if (h.cpuPins.length) b.vcpus = h.cpuPins.length;
    }
    const sizes = v.disks || (v.disks = [{ target: 'vda', size: v.diskGb * GB }]);
    for (const r of b.resizeDisks || []) {
      const dk = sizes.find((x) => x.target === r.target);
      if (dk && r.sizeGb * GB < dk.size) throw err('A disk can only grow. ' + dk.target + ' is now ' + (Math.ceil(dk.size / GB)) + ' GB.');
      if (dk) dk.size = r.sizeGb * GB;
    }
    if ((b.removeDisks || []).length) { v.disks = sizes.filter((x) => !b.removeDisks.includes(x.target)); changed = true; }
    for (const a of b.addDisks || []) {
      if (!(a.sizeGb >= 1 && a.sizeGb <= 16384)) throw err('The disk size (GB) must be between 1 and 16384.');
      const pre = a.bus === 'sata' ? 'sd' : 'vd', used = v.disks.map((x) => x.target);
      let tgt; for (let i = 0; i < 26 && !tgt; i++) if (!used.includes(pre + String.fromCharCode(97 + i))) tgt = pre + String.fromCharCode(97 + i);
      v.disks.push({ target: tgt, size: a.sizeGb * GB, file: '/tank/vms/' + slug(v.name) + '/' + slug(v.name) + '-' + (v.disks.length + 1) + '.qcow2' });
      changed = true;
    }
    return changed;
  }
  const NAME = /^[A-Za-z0-9][A-Za-z0-9._()-]{0,62}$/;
  function checkFields(b) {
    if (b.name !== undefined && !NAME.test(String(b.name).trim())) throw err('Choose a name of 1 to 63 characters without spaces: letters, digits and . _ - ( ).');
    if (!(b.vcpus >= 1 && b.vcpus <= 16)) throw err("The number of vCPUs must be between 1 and 16.");
    if (!(b.memoryGb >= 0.25 && b.memoryGb <= 32)) throw err('Memory must be between 0.25 and 32 GB.');
    if (b.delay != null && !(b.delay >= 0 && b.delay <= 3600)) throw err('The start delay must be between 0 and 3600.');
  }

  /* ---- storage: ZFS */
  const disk = (name, model, size, rot, tran, temp, pool, vdev, role = 'data') => ({
    id: name, key: 's:DEMO' + name.toUpperCase(), name, model, serial: 'DEMO' + name.toUpperCase(), size, rotational: rot, transport: tran, temp, smartOk: true,
    sectors: rot ? { reallocated: 0, pending: 0, uncorrectable: 0 } : null,
    pool, role, vdev, state: pool ? 'ONLINE' : null, errors: 0,
  });
  const disks = [
    disk('sda', 'WDC WD20EFZX', 2e12, true, 'sata', 34, 'tank', 'raidz1'),
    disk('sdb', 'WDC WD20EFZX', 2e12, true, 'sata', 35, 'tank', 'raidz1'),
    disk('sdc', 'WDC WD20EFZX', 2e12, true, 'sata', null, 'tank', 'raidz1'),
    disk('sdd', 'WDC WD20EFZX', 2e12, true, 'sata', 33, 'tank', 'raidz1'),
    disk('nvme0n1', 'Samsung 980', 512e9, false, 'nvme', 41, 'fast', 'mirror'),
    disk('nvme1n1', 'Samsung 980', 512e9, false, 'nvme', 39, 'fast', 'mirror'),
    // Still free: two new 4 TB disks and an old one with NTFS, to create a pool.
    disk('sde', 'ST4000VN006 IronWolf', 4e12, true, 'sata', 31, null, null),
    disk('sdf', 'ST4000VN006 IronWolf', 4e12, true, 'sata', 32, null, null),
    disk('sdg', 'WDC WD30EFRX', 3e12, true, 'sata', 30, null, null),
    { ...disk('sdi', 'Samsung SSD 870 EVO', 1e12, false, 'sata', 29, null, null), boot: true }, // Debian starts from it
  ];
  // What lib/zpool.js poolOptions() returns (the system disk sdh is not among Storage's disks).
  const SYS_DISK = { name: 'sdh', size: 240e9, model: 'KINGSTON SA400S37240G', serial: 'DEMOSDH', rotational: false, transport: 'sata', byId: '/dev/disk/by-id/ata-KINGSTON_SA400S37240G_DEMOSDH', available: false, reason: 'System disk (Debian is on it)', warn: null };
  // Details of a disk, as lib/disks.js parseSmart() gives them. sdc is asleep; all disks are healthy.
  const smartState = {};
  function demoDisk(name, wake) {
    const d = disks.find((x) => x.name === name);
    if (!d) throw err('The disk ' + name + ' no longer exists.', 404);
    if (name === 'sdc' && !wake && !smartState.sdcAwake) return { name, transport: d.transport, rotational: d.rotational, sleeping: true };
    if (name === 'sdc') { smartState.sdcAwake = true; d.temp = 30; }
    const st = smartState[name] || (smartState[name] = { tests: [] });
    finishDemoTest(st);
    const seed = name.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
    const hdd = d.rotational, nv = d.transport === 'nvme';
    const hours = { sda: 36812, sdb: 36790, sdc: 36801, sdd: 41220, sde: 112, sdf: 108, sdg: 23400, nvme0n1: 9120, nvme1n1: 9118 }[name] || 1000 + seed * 10;
    const baseTests = hours > 1000 ? [{ type: nv ? 'Short' : 'Short offline', passed: true, result: 'ok', text: 'Completed without error', hours: hours - 160 },
      { type: nv ? 'Extended' : 'Extended offline', passed: true, result: 'ok', text: 'Completed without error', hours: hours - 900 }] : [];
    const tests = st.tests.map((x) => ({ ...x, hours })).concat(baseTests);
    const attrs = hdd ? [[1, 'Raw_Read_Error_Rate', 200, 51, 0], [3, 'Spin_Up_Time', 172, 21, 4258], [4, 'Start_Stop_Count', 100, 0, 1204],
      [5, 'Reallocated_Sector_Ct', 200, 140, 0], [9, 'Power_On_Hours', 50, 0, hours], [12, 'Power_Cycle_Count', 100, 0, 87],
      [194, 'Temperature_Celsius', 116, 0, d.temp || 30], [197, 'Current_Pending_Sector', 200, 0, 0], [198, 'Offline_Uncorrectable', 100, 0, 0],
      [199, 'UDMA_CRC_Error_Count', 200, 0, 0]] : [];
    return {
      name, transport: d.transport, rotational: d.rotational, sleeping: false,
      model: d.model + (hdd ? '-68AWUN0' : nv ? ' 500GB' : ' 1TB'), family: hdd ? (/ST4000/.test(d.model) ? 'Seagate IronWolf' : 'Western Digital Red') : 'Samsung based SSDs',
      serial: d.serial, firmware: hdd ? '81.00B81' : '3B4QFXO7', size: d.size, rpm: hdd ? (/ST4000/.test(d.model) ? 5900 : 5400) : null,
      formFactor: hdd ? '3.5 inches' : nv ? 'M.2' : '2.5 inches', link: nv ? null : '6.0 Gb/s', smartOk: true, temp: d.temp,
      powerOnHours: hours, powerCycles: 40 + (seed % 60),
      watch: nv ? { mediaErrors: 0, criticalWarning: 0 } : { reallocated: 0, pending: 0, uncorrectable: 0, crcErrors: 0 },
      nvme: nv ? { percentUsed: name === 'nvme0n1' ? 4 : 3, spare: 100, spareThreshold: 10, written: (name === 'nvme0n1' ? 18.4 : 17.9) * 1e12, unsafeShutdowns: 12 } : null,
      errorLog: 0, testRunning: st.running ? { remaining: Math.min(90, Math.max(10, Math.round(((st.running.until - Date.now()) / st.running.total) * 10) * 10)) } : null,
      testMinutes: hdd ? { short: 2, long: /ST4000/.test(d.model) ? 412 : 252 } : null, tests,
      attributes: attrs.map(([id, n, value, thresh, raw]) => ({ id, name: n, value, worst: value, thresh, raw: String(raw), failing: false })),
    };
  }
  function finishDemoTest(st) {
    if (!st.running || Date.now() < st.running.until) return;
    st.tests.unshift({ type: st.running.type === 'short' ? 'Short offline' : 'Extended offline', passed: true, result: 'ok', text: 'Completed without error', hours: 0 });
    st.last = { ...st.running, at: Date.now() };
    st.running = null;
  }
  // Like activeTests in lib/disks.js: running tests, and finished ones for 30 minutes.
  function demoSmartTests() {
    const out = [];
    for (const [name, st] of Object.entries(smartState)) {
      if (!st || !Array.isArray(st.tests)) continue;
      finishDemoTest(st);
      const d = disks.find((x) => x.name === name) || {};
      const r = st.running || (st.last && Date.now() - st.last.at < 30 * 60000 ? st.last : null);
      if (!r) continue;
      const done = !st.running;
      out.push({ name, model: d.model || null, type: r.type, minutes: r.minutes, started: r.started, done, at: done ? r.at : null,
        percent: done ? 100 : Math.min(99, Math.floor(((Date.now() - r.started) / r.total) * 100)), result: done ? 'ok' : null });
    }
    return out;
  }
  function demoDiskTest(name, type) {
    if (!['short', 'long'].includes(type)) throw err('Choose a short or a long test.');
    const st = smartState[name] || (smartState[name] = { tests: [] });
    if (st.running) throw err('The disk refused the test. Maybe one is already running.', 409);
    const total = type === 'short' ? 20000 : 45000; // much faster in the demo than for real
    st.running = { type, started: Date.now(), until: Date.now() + total, total, minutes: type === 'short' ? 2 : 252 };
    return { started: true, minutes: type === 'short' ? 2 : 252 };
  }
  function poolOptions() {
    const list = disks.map((d) => ({ name: d.name, size: d.size, model: d.model, serial: d.serial, rotational: d.rotational, transport: d.transport,
      byId: '/dev/disk/by-id/' + (d.transport === 'nvme' ? 'nvme-' : 'ata-') + d.model.replace(/\s+/g, '_') + '_' + d.serial,
      available: !d.pool, reason: d.pool ? 'In pool ' + d.pool : null, warn: d.name === 'sdg' ? 'Has partitions (ntfs). They will be erased.' : null })).concat(copy(SYS_DISK));
    return { disks: list.sort((a, b) => Number(b.available) - Number(a.available) || a.name.localeCompare(b.name, undefined, { numeric: true })),
      pools: pools.map((p) => p.name), layouts: ['stripe', 'mirror', 'raidz1', 'raidz2', 'raidz3', 'mirrors'], compression: ['lz4', 'zstd', 'off'], homes: demoHomes() };
  }
  // Like homeFolders in lib/migrate.js: where the default folders are now.
  function demoHomes() {
    const poolOf = (dir) => (pools.find((p) => dir === '/' + p.name || dir.startsWith('/' + p.name + '/')) || {}).name || null;
    const out = ['appdata', 'isos', 'vms'].map((kind) => ({ kind, path: sp[kind], pool: poolOf(sp[kind]) }));
    for (const f of ['media', 'backups']) { const d = datasets.find((x) => x.name.endsWith('/' + f)); if (d) out.push({ kind: f, path: d.mountpoint, pool: d.name.split('/')[0] }); }
    out.push({ kind: 'shares', path: sp.shares, pool: poolOf(sp.shares) });
    return out.filter((x) => x.pool);
  }
  // A pool with mixed disks (lib/mixed.js): the same checks; parity jobs take ~8 s.
  const mxJobs = {};
  function demoCreateMixed(b) {
    const name = String(b.name || '').trim();
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(name)) throw err('Choose a name of lowercase letters, digits, - or _ that starts with a letter (e.g. media).');
    if (pools.some((p) => p.name === name)) throw err('A pool named ' + name + ' already exists.', 409);
    const opts = poolOptions();
    const chosen = (b.disks || []).map((x) => {
      const d = opts.disks.find((y) => y.name === x.name);
      if (!d) throw err('The disk ' + x.name + ' no longer exists. Open the window again.');
      if (!d.available) throw err('You cannot use ' + x.name + ': ' + d.reason + '.', 409);
      return { ...d, role: x.role === 'parity' ? 'parity' : 'data' };
    });
    const data = chosen.filter((d) => d.role === 'data'), parity = chosen.filter((d) => d.role === 'parity');
    if (!data.length) throw err('Choose at least one data disk.');
    if (parity.length > 2) throw err('Choose at most two parity disks.');
    const largest = Math.max(...data.map((d) => d.size)), small = parity.find((d) => d.size < largest);
    if (small) throw err('The parity disk ' + small.name + ' is smaller than the largest data disk. A parity disk must be at least as large as every data disk.');
    if (b.confirm !== name) throw err('Type the pool name to confirm that the disks may be erased.');
    const total = Math.round(data.reduce((a, d) => a + d.size, 0) * 0.98);
    const members = [...data.map((d, i) => ({ ...d, index: i + 1, mount: '/mnt/' + name + '/disk' + (i + 1) })), ...parity.map((d, i) => ({ ...d, index: i + 1, mount: '/mnt/' + name + '/parity' + (i + 1) }))]
      .map((d) => ({ key: 's:' + d.serial, byId: d.byId, role: d.role, index: d.index, mount: d.mount, model: d.model, size: d.size, present: true, device: d.name, mounted: true,
        total: Math.round(d.size * 0.98), free: Math.round(d.size * 0.98) - (d.role === 'data' ? Math.round(d.size * (d.index === 1 ? 0.41 : 0.18)) : Math.round(d.size * 0.52)) }));
    const usedNow = members.filter((m) => m.role === 'data').reduce((n, m) => n + (m.total - m.free), 0);
    pools.push({ name, kind: 'mixed', mountpoint: '/' + name, health: 'ONLINE', used: usedNow, free: total - usedNow, total, layout: 'mixed', diskCount: data.length, parityCount: parity.length,
      members, schedule: { sync: { every: 'daily', time: '03:00', day: 0 }, scrub: { every: 'weekly', time: '04:30', day: 0 } }, last: {}, job: null });
    chosen.forEach((c) => { const d = disks.find((x) => x.name === c.name); Object.assign(d, { pool: name, role: c.role, vdev: null, state: 'ONLINE' }); });
    datasets.push({ name, used: 0, free: total, mountpoint: '/' + name, compress: 1 });
    if (parity.length) mxJobs[name] = { action: 'sync', start: Date.now() };
    return { name, kind: 'mixed', folders: b.folders === false ? [] : ['appdata', 'media', 'backups', 'vms', 'isos'], uses: [] };
  }
  // Replacing a disk, like startReplace in lib/mixed.js: prepare ~2 s, copy or restore ~6 s, sync ~3 s.
  const mxId = (m) => (m.role === 'parity' ? 'p' : 'd') + m.index;
  const mxGb = (n) => Math.round(n / 1e9) + ' GB';
  function mxCheck(p, member, d) {
    if (!d) throw err('Choose the new disk.');
    if (!d.available) throw err('You cannot use ' + d.name + ': ' + d.reason + '.', 409);
    const others = p.members.filter((m) => mxId(m) !== mxId(member));
    if (member.role === 'parity') {
      if (d.size < Math.max(0, ...others.filter((m) => m.role === 'data').map((m) => m.size))) throw err('The disk ' + d.name + ' is smaller than the largest data disk. A parity disk must be at least as large as every data disk.');
    } else {
      if (d.size < member.size * 0.99) throw err('The disk ' + d.name + ' is smaller than the disk it replaces (' + mxGb(member.size) + ').');
      const par = others.filter((m) => m.role === 'parity').map((m) => m.size);
      if (par.length && d.size > Math.min(...par)) throw err('The disk ' + d.name + ' is larger than the parity disk. Choose one of at most ' + mxGb(Math.min(...par)) + ', or replace the parity disk first.');
    }
  }
  const mxMode = (m) => (m.present && m.mounted ? 'copy' : 'fix');
  function mxReplaceOptions(p, id) {
    const member = p.members.find((m) => mxId(m) === id);
    if (!member) throw err('This disk isn\'t part of the pool (anymore).', 404);
    const candidates = poolOptions().disks.filter((d) => d.available).map((d) => {
      let reason = null; try { mxCheck(p, member, d); } catch (e) { reason = e.message; }
      return { name: d.name, model: d.model, serial: d.serial, size: d.size, rotational: d.rotational, transport: d.transport, ok: !reason, reason };
    });
    return { disk: { id, role: member.role, index: member.index, model: member.model, size: member.size }, mode: mxMode(member), parity: p.parityCount > 0, candidates };
  }
  function mxReplace(p, b) {
    const member = p.members.find((m) => mxId(m) === String(b.disk || ''));
    if (!member) throw err('Choose the disk to replace.');
    const cur = mxJob(p.name);
    if (cur && !cur.done) throw err('The parity of this pool is already being updated or checked.', 409);
    let mode = mxMode(member), neu = null;
    if (b.with) {
      neu = poolOptions().disks.find((d) => d.name === b.with);
      mxCheck(p, member, neu);
      if (b.confirm !== p.name) throw err('Type the pool name to confirm that the new disk may be erased.');
    } else { if (mode !== 'copy') throw err('Choose the new disk.'); mode = 'fix'; }
    if (mode === 'fix' && !p.parityCount) throw err('This pool has no parity disk, so the files of a missing disk can\'t be restored.', 409);
    mxJobs[p.name] = { action: 'replace', disk: mxId(member), mode, with: neu ? neu.name : null, start: Date.now() - (neu ? 0 : 2000) };
    return { started: true, job: mxJob(p.name) };
  }
  // The replacement is done: the new disk takes the member's place (and its bay), the old one is free.
  function mxSwap(p, j) {
    if (!j.with) return;
    const i = p.members.findIndex((m) => mxId(m) === j.disk), old = p.members[i];
    const d = disks.find((x) => x.name === j.with);
    const was = disks.find((x) => x.name === old.device);
    if (was) Object.assign(was, { pool: null, role: null, vdev: null, state: null });
    Object.assign(d, { pool: p.name, role: old.role, vdev: null, state: 'ONLINE' });
    const total = Math.round(d.size * 0.98), used = old.total != null ? old.total - old.free : Math.round(d.size * 0.3);
    p.members[i] = { ...old, key: d.key, byId: '/dev/disk/by-id/ata-' + d.model.replace(/\s+/g, '_') + '_' + d.serial, model: d.model, size: d.size, present: true, device: d.name, mounted: true, total, free: total - used };
    const slot = Object.keys(bays.slots).find((k) => bays.slots[k] && bays.slots[k].key === old.key);
    if (slot) { for (const k of Object.keys(bays.slots)) if (bays.slots[k] && bays.slots[k].key === d.key) delete bays.slots[k]; bays.slots[slot] = { key: d.key, label: d.serial }; }
    if (p.members.every((m) => m.present && m.mounted)) p.health = 'ONLINE';
  }
  function mxJob(name) {
    const p = pools.find((x) => x.name === name), j = mxJobs[name];
    if (!j) return null;
    if (j.action === 'replace') {
      const el = Date.now() - j.start, done = j.stopped || el > 11000;
      const phase = el < 2000 ? 'prepare' : el < 8000 ? j.mode : el < 11000 ? 'sync' : 'done';
      const pct = phase === 'prepare' ? 0 : phase === 'sync' ? Math.round((el - 8000) / 30) : Math.round((el - 2000) / 60);
      const view = { action: 'replace', disk: j.disk, mode: j.mode, phase, with: j.with, started: new Date(j.start).toISOString(), percent: done ? (j.stopped ? j.percent : 100) : Math.min(99, pct),
        done, ok: done ? !j.stopped : null, error: j.stopped ? 'Stopped.' : null, lines: [] };
      if (done && !j.recorded) {
        j.recorded = true;
        if (!j.stopped) mxSwap(p, j);
        const at = new Date().toISOString();
        p.last = { ...(p.last || {}), replace: { at, ok: view.ok, error: view.error, disk: j.disk }, ...(view.ok && p.parityCount ? { sync: { at, ok: true, error: null } } : {}) };
      }
      if (!done) j.percent = view.percent;
      return view;
    }
    const el = Date.now() - j.start, done = j.stopped || el > 8000;
    const view = { action: j.action, started: new Date(j.start).toISOString(), percent: j.stopped ? j.percent : Math.min(100, Math.round(el / 80)), done, ok: done ? !j.stopped : null, error: j.stopped ? 'Stopped.' : null, lines: [] };
    if (done && !j.recorded) { j.recorded = true; p.last = { ...(p.last || {}), [j.action]: { at: new Date().toISOString(), ok: view.ok, error: view.error } }; }
    return view;
  }
  function mxRoute(method, path, body) {
    const u = new URL(path, 'http://demo.local');
    const m = u.pathname.match(/^\/api\/mixed-pools\/([a-z][a-z0-9_-]{0,31})(?:\/(sync|scrub|stop|schedule|log|replace))?$/);
    if (!m) return undefined;
    const p = pools.find((x) => x.name === m[1] && x.kind === 'mixed');
    if (!p) throw err('This pool doesn\'t exist (anymore).', 404);
    const act = m[2], cur = mxJob(p.name);
    if (act === 'log') return { job: cur, last: copy(p.last || {}) };
    if (act === 'sync' || act === 'scrub') {
      if (cur && !cur.done) throw err('The parity of this pool is already being updated or checked.', 409);
      mxJobs[p.name] = { action: act, start: Date.now() }; return { started: true, job: mxJob(p.name) };
    }
    if (act === 'replace' && method === 'GET') return mxReplaceOptions(p, u.searchParams.get('disk') || '');
    if (act === 'replace' && method === 'POST') return mxReplace(p, body || {});
    if (act === 'stop') { const j = mxJobs[p.name]; if (!cur || cur.done) throw err('Nothing is running for this pool.', 409); j.stopped = true; j.percent = cur.percent; return { stopping: true }; }
    if (act === 'schedule') { p.schedule = { ...p.schedule, sync: { every: ['hourly', 'daily', 'weekly', 'manual'].includes(body.sync && body.sync.every) ? body.sync.every : 'daily', time: '03:00', day: 0 } }; return { schedule: copy(p.schedule) }; }
    if (!act && method === 'DELETE') {
      pools.splice(pools.indexOf(p), 1);
      disks.forEach((d) => { if (d.pool === p.name) Object.assign(d, { pool: null, role: null, vdev: null, state: null }); });
      for (let i = datasets.length - 1; i >= 0; i--) if (datasets[i].name === p.name) datasets.splice(i, 1);
      return { removed: p.name };
    }
    return undefined;
  }
  // Managing a ZFS pool, like lib/zpool.js: check, disconnect (it can be imported again), delete. Not while something uses it.
  const exported = [];
  function demoPoolUsers(mp) {
    const at = (x) => x && (x === mp || x.startsWith(mp + '/'));
    const out = Object.entries(sp).filter(([, v]) => at(v)).map(([k]) => ({ appdata: 'app data', vms: 'virtual machines', isos: 'ISO files', shares: 'shared folders' })[k]);
    shareList.filter((x) => at(x.path)).forEach((x) => out.push('shared folder ' + x.name));
    return out;
  }
  // A check started in the demo takes ~30 s.
  function demoScrub(p) {
    const sc = p.scrub;
    if (sc && sc.running && sc.started) {
      sc.progress = Math.min(100, (Date.now() - sc.started) / 300);
      if (sc.progress >= 100) p.scrub = { kind: 'scrub', running: false, progress: null, errors: 0, last: new Date().toISOString() };
    }
    return p;
  }
  // Look for new disks: the first time the demo "finds" one that was plugged in while the server runs.
  let demoPlugged = false;
  const diskEvents = { boot: 'demo', seq: 0, list: [] }; // like storage.diskEvents in lib/storage.js
  async function demoRescan() {
    await wait(1500);
    if (demoPlugged) return { disks: disks.map((d) => ({ name: d.name, serial: d.serial, model: d.model, size: d.size })), added: [] };
    demoPlugged = true;
    disks.push(disk('sdj', 'TOSHIBA MG08ACA16TE', 16e12, true, 'sata', 28, null, null));
    diskEvents.list.push({ seq: ++diskEvents.seq, kind: 'added', at: new Date().toISOString(), name: 'sdj', model: 'TOSHIBA MG08ACA16TE', size: 16e12, transport: 'sata' });
    // Like bays.placeNew in lib/bays.js: a new hard disk goes in the first free bay of the drawing.
    const free = Array.from({ length: bays.count }, (_, i) => String(i + 1)).find((id) => !bays.slots[id]);
    if (free) bays.slots[free] = { key: 's:DEMOSDJ', label: 'TOSHIBA MG08ACA16TE · DEMOSDJ' };
    return { disks: disks.map((d) => ({ name: d.name, serial: d.serial, model: d.model, size: d.size })), added: ['sdj'] };
  }
  // Like lib/expand.js: the ways a ZFS pool can grow, and adding the disks after the user confirmed.
  function demoExpand(method, p, body) {
    const members = disks.filter((d) => d.pool === p.name);
    const groups = p.layout === 'mirror' ? Math.max(1, Math.round(members.length / 2)) : 1;
    const modes = p.layout === 'stripe' ? ['stripe'] : p.layout === 'mirror' ? (groups === 1 ? ['mirrors', 'copy'] : ['mirrors']) : /^raidz/.test(p.layout) ? ['raidz'] : [];
    const free = disks.filter((d) => !d.pool && !d.boot);
    const smallest = members.length ? Math.min(...members.map((d) => d.size)) : null;
    if (method === 'GET') {
      return { name: p.name, modes, groups: [], smallest, memberSizes: members.map((d) => d.size), busy: null, raidzUnsupported: false, expand: p.expand || null,
        disks: free.map((d) => ({ name: d.name, size: d.size, model: d.model, serial: d.serial, rotational: d.rotational, transport: d.transport, warn: d.name === 'sdg' ? 'Has partitions (ntfs). They will be erased.' : null })) };
    }
    const mode = String(body.mode || '');
    if (!modes.includes(mode)) throw err('This pool cannot grow that way. Choose one of the options shown.');
    const chosen = [...new Set(body.disks || [])].map((n) => free.find((d) => d.name === n));
    if (!chosen.length || chosen.some((d) => !d)) throw err('Choose a disk to add.');
    if (mode === 'mirrors' && chosen.length % 2) throw err('Mirror pairs need an even number of disks.');
    if ((mode === 'copy' || mode === 'raidz') && chosen.length > 1) throw err('Add one disk at a time this way.');
    if ((mode === 'copy' || mode === 'raidz') && smallest && chosen[0].size < smallest * 0.99) throw err('The disk ' + chosen[0].name + ' is smaller than the disks in the pool. Choose one of at least the same size.');
    if (String(body.confirm || '') !== p.name) throw err('Type the pool name to confirm that the disks may be erased.');
    const sizes = chosen.map((d) => d.size).sort((a, b) => b - a);
    const more = mode === 'stripe' ? sizes.reduce((a, x) => a + x, 0) : mode === 'mirrors' ? sizes.reduce((a, x, i) => (i % 2 ? a + Math.min(x, sizes[i - 1]) : a), 0) : mode === 'raidz' ? Math.min(sizes[0], smallest) : 0;
    chosen.forEach((d) => Object.assign(d, { pool: p.name, role: 'data', vdev: p.layout, state: 'ONLINE' }));
    p.diskCount += chosen.length; p.free += more; p.total += more;
    return { name: p.name, mode, disks: chosen.map((d) => d.name) };
  }
  // Like lib/poolrename.js: the pool and its folder get the new name, and everything that points into it follows.
  function demoRename(method, p, body) {
    const to = String(body.to || '').trim(), from = p.mountpoint, folder = '/' + to;
    if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(to) || /^(mirror|raidz\d?|draid\d?|spare|log|cache|special|dedup|c\d+)/i.test(to)) throw err('Choose a name that starts with a letter, with letters, digits, - or _ (e.g. tank or fast). Names like mirror or raidz are not allowed.');
    if (to === p.name) throw err('The pool already has that name.');
    if (pools.some((x) => x.name === to)) throw err('A pool named ' + to + ' already exists.', 409);
    if (demoCreating && !demoProgress().done) throw err('Another pool is being created, deleted or renamed. Wait until it is ready.', 409);
    const inside = (v) => typeof v === 'string' && (v === from || v.startsWith(from + '/'));
    const moved = (v) => folder + v.slice(from.length);
    const apps = from === '/fast' ? ['vaultwarden', 'syncthing', 'immich'] : from === '/tank' ? ['jellyfin', 'immich'] : [];
    const vmNames = vms.filter((v) => from === '/tank').map((v) => v.name);
    if (method === 'GET') return { name: p.name, to, from, folder, apps, stoppedApps: [], vms: vmNames, samba: shareList.some((x) => inside(x.path)), kopia: false };
    if (String(body.confirm || '') !== p.name) throw err('Type the current name of the pool to confirm.');
    const old = p.name;
    for (const d of datasets) if (d.name === old || d.name.startsWith(old + '/')) { d.name = to + d.name.slice(old.length); if (inside(d.mountpoint)) d.mountpoint = moved(d.mountpoint); }
    for (const d of disks) if (d.pool === old) d.pool = to;
    for (const k of Object.keys(sp)) if (inside(sp[k])) sp[k] = moved(sp[k]);
    for (const sh of shareList) if (inside(sh.path)) sh.path = moved(sh.path);
    p.name = to; p.mountpoint = folder;
    const steps = [
      ...(apps.length ? [{ id: 'stop', label: 'Stopping the apps on the pool', secs: 1.5 }] : []),
      { id: 'export', label: 'Disconnecting {name}', name: old, secs: 1.5 },
      { id: 'import', label: 'Connecting it as {name}', name: to, secs: 1.5 },
      { id: 'refs', label: 'Updating apps, VMs, shared folders and settings', secs: 1 },
      ...(apps.length ? [{ id: 'start', label: 'Starting everything again', secs: 1.5 }] : []),
    ];
    demoCreating = { name: to, from: old, kind: 'rename', steps, result: { name: to, from: old, folder, notes: [] }, at: Date.now(), started: new Date().toISOString() };
    return { started: true, name: to, progress: demoProgress() };
  }
  function zpRoute(method, path, body, query) {
    { const u = new URL(path, 'http://demo.local'), r = u.pathname.match(/^\/api\/pools\/([A-Za-z][A-Za-z0-9_.:-]{0,63})\/rename$/);
      if (r) { const p = pools.find((x) => x.name === r[1] && x.kind !== 'mixed'); if (!p) throw err('This pool doesn\'t exist (anymore).', 404);
        return demoRename(method, p, method === 'GET' ? { to: u.searchParams.get('to') || '' } : body || {}); } }
    if (path === '/api/pools/importable') return { pools: exported.map((x) => ({ name: x.pool.name, id: x.id, state: 'ONLINE', status: '' })) };
    if (path === '/api/pools/import') {
      const i = exported.findIndex((x) => x.id === String(body.id));
      if (i < 0) throw err('This pool is no longer on the disks. Open the list again.', 404);
      const [x] = exported.splice(i, 1);
      pools.push(x.pool); datasets.push(...x.datasets);
      x.disks.forEach((n) => { const d = disks.find((y) => y.name === n); if (d) Object.assign(d, { pool: x.pool.name, role: 'data', vdev: x.pool.layout, state: 'ONLINE' }); });
      return { name: x.pool.name, uses: [] };
    }
    const m = path.match(/^\/api\/pools\/([A-Za-z][A-Za-z0-9_.:-]{0,63})(?:\/(scrub|scrub-stop|export|expand))?$/);
    if (!m || ['options', 'importable', 'import'].includes(m[1])) return undefined;
    const p = pools.find((x) => x.name === m[1] && x.kind !== 'mixed');
    if (!p) throw err('This pool doesn\'t exist (anymore).', 404);
    const act = m[2];
    if (act === 'expand') return demoExpand(method, p, body || {});
    if (act === 'scrub') { p.scrub = { kind: 'scrub', running: true, progress: 1, errors: 0, last: null, started: Date.now() }; return { name: p.name, scrub: 'started' }; }
    if (act === 'scrub-stop') { if (!p.scrub || !p.scrub.running) throw err('No check is running on this pool.', 409); p.scrub = { ...p.scrub, running: false, progress: null }; return { name: p.name, scrub: 'stopped' }; }
    const users = demoPoolUsers('/' + p.name);
    const what = act === 'export' ? 'disconnect' : 'delete';
    const force = !act && query.get('force') === '1';
    if (users.length && !force) { const e = err(p.name + ' is still used by ' + users.join(', ') + '. Move or remove that first, then ' + what + ' the pool.', 409); e.data = { inUse: users, canForce: !act }; throw e; }
    if (force) {
      // Like letGo in lib/zpool.js: the folders and shared folders on the pool are let go.
      for (const k of Object.keys(sp)) if (sp[k] && (sp[k] === '/' + p.name || sp[k].startsWith('/' + p.name + '/'))) sp[k] = null;
      for (let i = shareList.length - 1; i >= 0; i--) if (shareList[i].path === '/' + p.name || String(shareList[i].path).startsWith('/' + p.name + '/')) shareList.splice(i, 1);
    }
    if (!act && query.get('confirm') !== p.name) throw err('Type the pool name to confirm that everything on it may be erased.');
    pools.splice(pools.indexOf(p), 1);
    const own = datasets.filter((d) => d.name === p.name || d.name.startsWith(p.name + '/'));
    for (const d of own) datasets.splice(datasets.indexOf(d), 1);
    const used = disks.filter((d) => d.pool === p.name);
    used.forEach((d) => Object.assign(d, { pool: null, role: null, vdev: null, state: null }));
    if (act === 'export') { exported.push({ id: String(1e17 + Math.floor(Math.random() * 1e16)), pool: p, datasets: own, disks: used.map((d) => d.name) }); return { name: p.name, exported: true }; }
    // Like startDestroy in lib/zpool.js: a job with steps (the demo already removed the pool; the steps run on the clock).
    const onPool = force ? apps.filter((a) => /running/i.test(a.state)).slice(0, 2).map((a) => a.name) : [];
    const steps = [...onPool.map((n) => ({ id: 'app:' + n, label: 'Stopping app {name}', name: n, secs: 2 })), { id: 'destroy', label: 'Deleting the pool', secs: 3 },
      ...(force ? [{ id: 'cleanup', label: 'Updating folders and shared folders', secs: 1 }] : [])];
    demoCreating = { name: p.name, kind: 'destroy', steps, result: { name: p.name, destroyed: true }, at: Date.now(), started: new Date().toISOString() };
    return { started: true, name: p.name, progress: demoProgress() };
  }
  // Like startCreate/progress in lib/zpool.js: the pool is made right away (so errors come back at once), the steps
  // run on the clock: about a second per disk, two for the pool, one for the folders.
  // The system window (sys.details in lib/system.js): a Ryzen 7 5700X with 16 threads, memory split up, two cards.
  const netTotals = { enp5s0: { rx: 812e9, tx: 1.94e12 }, br0: { rx: 640e9, tx: 1.81e12 } };
  function systemDetails() {
    const o = (() => { const used = rnd(15.2, 16.6) * GB; return { used }; })();
    const cores = Array.from({ length: 16 }, (_, i) => { const p = Math.max(0, Math.min(100, rnd(1, i % 5 === 0 ? 38 : 14))); return { id: i, percent: Math.round(p * 10) / 10, mhz: Math.round(p > 20 ? rnd(4300, 4650) : rnd(2200, 3600)) }; });
    const net = Object.entries(netTotals).map(([name, v]) => { const rx = rnd(0.2e6, 9e6), tx = rnd(0.1e6, 2.5e6); v.rx += rx * 2; v.tx += tx * 2; return { name, rx, tx, rxTotal: v.rx, txTotal: v.tx }; });
    return {
      hostname: 'Demo', os: 'Debian GNU/Linux 13 (trixie)', kernel: '6.12.48+deb13-amd64', uptime: Math.round((Date.now() - bootTime) / 1000),
      load: [rnd(0.4, 1.6), rnd(0.5, 1.3), rnd(0.6, 1.1)].map((x) => Math.round(x * 100) / 100),
      cpu: { brand: 'AMD Ryzen 7 5700X 8-Core Processor', cores: cores, threads: 16, physical: 8, percent: Math.round(cores.reduce((a, c) => a + c.percent, 0) / 16), temp: Math.round(rnd(44, 52) * 10) / 10 },
      memory: { total: 32 * GB, available: 32 * GB - o.used - 6 * GB, zfsCache: 6 * GB, apps: o.used, cache: 3.4 * GB, swapTotal: 0, swapUsed: 0 },
      gpu: nvidia.loaded ? gpu() : null, gpus: [{ name: 'GeForce RTX 3060 Ti', vendor: 'nvidia', driver: nvidia.loaded ? 'nvidia' : null, ready: nvidia.loaded }], gpuError: null, net,
    };
  }
  // Cooling (lib/fans.js): a B550 board with an nct6798 chip, four fans with PWM, the CPU, an NVMe, two disks and the GPU.
  // /?fans=0: a board whose sensor driver isn't loaded yet; /?fans=lax: and the BIOS keeps the chip (needs a restart);
  // /?fans=it87: a Gigabyte board with an ITE IT8689E that only the community driver controls.
  const fansQ = (() => { try { return new URLSearchParams(location.search).get('fans'); } catch (e) { return null; } })();
  const demoFans = { names: {}, ch: {}, driver: !fansQ, reboot: false, job: null };
  const ite = fansQ === 'it87';
  const fanChip = () => (ite ? 'it8689' : 'nct6798');
  const fanDev = () => (ite ? 'it87.2624' : 'nct6775.656');
  const fansDiagnose = () => {
    const base = { secureBoot: false, community: ite ? { id: 'it87', repo: 'frankcrawford/it87', commit: 'bd7a566', installed: demoFans.driver } : null };
    if (ite) return { ...base, state: demoFans.driver ? 'loaded' : 'community', chip: 'ITE IT8689E', driver: 'it87', reboot: 'no' };
    return { ...base, ...(demoFans.reboot ? { state: 'pending', chip: 'Nuvoton NCT6798D', driver: 'nct6775', reboot: 'yes' }
      : demoFans.driver ? { state: 'loaded', chip: 'Nuvoton NCT6798D', driver: 'nct6775', reboot: 'no' }
      : { state: 'ready', chip: 'Nuvoton NCT6798D', driver: 'nct6775', reboot: fansQ === 'lax' ? 'yes' : 'no' }) };
  };
  function fansInstall() {
    if (fansQ === 'lax') { demoFans.reboot = true; return { ok: true, reboot: true, driver: 'nct6775', ...fansStatus() }; }
    demoFans.driver = true;
    return { ok: true, reboot: false, driver: ite ? 'it87' : 'nct6775', community: ite, ...fansStatus() };
  }
  // Detect fans: a few seconds per channel; CPU_FAN never stops, the others stop below 20–25%.
  const FAN_CALIB = [{ stop: null, start: null, maxRpm: 2200 }, { stop: 15, start: 25, maxRpm: 1500 }, { stop: 20, start: 30, maxRpm: 1500 }, { stop: 15, start: 20, maxRpm: 1400 }];
  function fansDetect() {
    if (demoFans.job && demoFans.job.state === 'running') throw err('Fans are already being detected.', 409);
    const job = demoFans.job = { state: 'running', step: 'Starting', percent: 0, results: [], error: null };
    const total = FAN_DEFS.length;
    let i = 0;
    const next = () => {
      if (i >= total) { job.state = 'done'; job.step = 'Done'; job.percent = 100; return; }
      job.step = 'Testing channel ' + (i + 1) + ' of ' + total;
      const id = fanChip() + '@' + fanDev() + '/' + FAN_DEFS[i][0];
      setTimeout(() => {
        const calib = { ...FAN_CALIB[i], at: new Date().toISOString() };
        job.results.push({ pwm: id, fan: fanChip() + '@' + fanDev() + '/fan' + (i + 1), calib });
        demoFans.ch[id] = { ...(demoFans.ch[id] || { mode: 'auto', min: 20 }), fan: true, calib };
        i += 1; job.percent = (i / total) * 100; next();
      }, 1800);
    };
    next();
    return { ...job };
  }
  const FAN_DEFS = [['pwm1', 'CPU_FAN', 900, 2200], ['pwm2', 'SYS_FAN1', 600, 1500], ['pwm3', 'SYS_FAN2', 600, 1500], ['pwm4', 'SYS_FAN3', 500, 1400]];
  function fansStatus() {
    const cpu = Math.round(rnd(44, 52) * 10) / 10;
    const temps = [
      { id: 'k10temp@0000:00:18.3/temp1', chip: 'k10temp', n: 1, label: 'Tctl', value: cpu, cpu: true },
      { id: fanChip() + '@' + fanDev() + '/temp1', chip: fanChip(), n: 1, label: ite ? null : 'SYSTIN', value: Math.round(rnd(31, 34) * 10) / 10, cpu: false },
      { id: fanChip() + '@' + fanDev() + '/temp2', chip: fanChip(), n: 2, label: ite ? null : 'CPUTIN', value: Math.round(rnd(36, 40) * 10) / 10, cpu: false },
      { id: 'nvme@nvme0/temp1', chip: 'nvme', n: 1, label: 'Composite', value: Math.round(rnd(38, 42) * 10) / 10, cpu: false },
      { id: 'drivetemp@0:0:0:0/temp1', chip: 'drivetemp', n: 1, label: 'sda', value: Math.round(rnd(33, 36)), cpu: false },
      { id: 'drivetemp@1:0:0:0/temp1', chip: 'drivetemp', n: 1, label: 'sdb', value: Math.round(rnd(34, 37)), cpu: false },
      ...(nvidia.loaded ? [{ id: 'gpu', chip: 'nvidia', n: 1, label: 'NVIDIA GeForce RTX 3060 Ti', value: Math.round(rnd(41, 47)), cpu: false }] : []),
    ].map((x) => ({ ...x, name: demoFans.names[x.id] || null }));
    const pctOf = (c) => {
      if (!c || c.mode === 'auto') return Math.round(30 + (cpu - 40) * 1.5);
      if (c.mode === 'fixed') return Math.max(c.min, c.percent);
      const vals = (c.sources || [c.source]).map((id) => temps.find((x) => x.id === id)), p = [...c.points].sort((a, b) => a[0] - b[0]);
      if (vals.some((x) => !x)) return 100;
      const src = { value: Math.max(...vals.map((x) => x.value)) }; // the highest of the sources counts
      let v = p[p.length - 1][1];
      if (src.value <= p[0][0]) v = p[0][1];
      else for (let i = 1; i < p.length; i++) if (src.value <= p[i][0]) { v = p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * (src.value - p[i - 1][0])) / (p[i][0] - p[i - 1][0]); break; }
      return Math.round(Math.max(c.min, v));
    };
    const fans = !demoFans.driver ? [] : FAN_DEFS.map(([pwm, label, lo, hi], i) => {
      const id = fanChip() + '@' + fanDev() + '/' + pwm, c = demoFans.ch[id], pct = Math.max(0, Math.min(100, pctOf(c)));
      const cal = c && c.calib, stopped = cal && cal.stop != null && pct <= cal.stop;
      return { id: fanChip() + '@' + fanDev() + '/fan' + (i + 1), chip: fanChip(), label: ite ? null : label, name: demoFans.names[id] || null, rpm: stopped ? 0 : Math.round(lo + ((hi - lo) * pct) / 100 + rnd(-15, 15)),
        pwm: { id, percent: pct, writable: true, enable: c && c.mode !== 'auto' ? 1 : 5, mode: c ? c.mode : 'auto', fixed: c && c.percent != null ? c.percent : 50,
          min: c && c.min != null ? c.min : 20, source: c ? (c.sources || [c.source])[0] || null : null, sources: c ? c.sources || (c.source ? [c.source] : []) : [],
          points: c ? c.points || null : null, hyst: c && c.hyst != null ? c.hyst : 2, stepUp: (c && c.stepUp) || 0, stepDown: (c && c.stepDown) || 0,
          calib: cal || null, paired: !!(c && c.fan) } };
    });
    return { temps: demoFans.driver ? temps : temps.filter((x) => x.chip !== fanChip()), fans, controllable: fans.length > 0, hot: 85,
      modules: demoFans.driver ? [ite ? 'it87' : 'nct6775', 'drivetemp'] : ['drivetemp'], detect: demoFans.job ? { ...demoFans.job, percent: Math.round(demoFans.job.percent) } : null };
  }
  function fansSave(b) {
    const id = String(b.id || ''), def = FAN_DEFS.find(([p]) => id === fanChip() + '@' + fanDev() + '/' + p);
    if (!def) throw err('This fan can\'t be controlled (anymore). Look for sensors again.', 404);
    if (!['auto', 'fixed', 'curve'].includes(b.mode)) throw err('Choose Auto, Fixed or Curve.');
    const min = b.min == null ? 20 : Number(b.min);
    if (!(min >= 0 && min <= 100)) throw err('Choose a minimum between 0 and 100%.');
    const prev = demoFans.ch[id] || {};
    const c = { mode: b.mode, min, ...(prev.fan ? { fan: prev.fan, calib: prev.calib } : {}) };
    for (const k of ['stepUp', 'stepDown']) {
      const v = b[k] == null || b[k] === '' ? 0 : Number(b[k]);
      if (!(v >= 0 && v <= 100)) throw err('Choose a step speed between 0 and 100% per second (0 = right away).');
      c[k] = v;
    }
    if (b.mode === 'fixed') { if (!(b.percent >= 0 && b.percent <= 100)) throw err('Choose a speed between 0 and 100%.'); c.percent = Math.round(b.percent); }
    if (b.mode === 'curve') {
      const sources = [...new Set((Array.isArray(b.sources) && b.sources.length ? b.sources : [b.source]).filter(Boolean))];
      if (!sources.length || sources.some((x) => !fansStatus().temps.some((y) => y.id === x))) throw err('Choose the temperature the fan follows.');
      if (sources.length > 4) throw err('A fan can follow at most 4 temperatures.');
      const hyst = b.hyst == null || b.hyst === '' ? 2 : Number(b.hyst);
      if (!(hyst >= 0 && hyst <= 15)) throw err('Choose a hysteresis between 0 and 15 °C.');
      c.sources = sources; c.hyst = hyst; b.source = sources[0];
      if (!Array.isArray(b.points) || b.points.length < 2 || b.points.length > 8) throw err('A curve needs between 2 and 8 points.');
      if (b.points.some(([x, y]) => !(x >= 0 && x <= 110 && y >= 0 && y <= 100))) throw err('Each point needs a temperature (0–110 °C) and a speed (0–100%).');
      c.source = b.source; c.points = b.points.map(([x, y]) => [Number(x), Number(y)]).sort((p, q) => p[0] - q[0]);
    }
    demoFans.ch[id] = c;
    if (b.name) demoFans.names[id] = String(b.name).slice(0, 40); else delete demoFans.names[id];
    return fansStatus();
  }

  /* ---- moving from Unraid (lib/unraid.js): a stick and three disks of an old server, the steps run on the clock */
  // The ports in use on this server, like lib/unraid.js takenPorts: the apps, MajaOS itself and other programs.
  const unraidTaken = () => [{ port: 80, type: 'TCP', app: 'MajaOS' }, { port: 443, type: 'TCP', app: 'MajaOS' },
    { port: 8443, type: 'TCP', app: 'unifi-os-server' }, { port: 8444, type: 'TCP', app: 'unifi-os-server' },
    ...apps.flatMap((a) => (a.ports || []).map((p) => ({ port: p.public, type: p.type, app: a.name })))];
  const unraidScan = () => ({
    found: true, name: 'Tower', version: '6.12.13', flash: 'sdk', warnings: [], taken: unraidTaken(),
    disks: [
      { name: 'sde', size: 4e12, model: 'ST4000VN006 IronWolf', serial: 'DEMOSDE', rotational: true, transport: 'sata', part: 'sde1', fs: 'xfs', uuid: 'demo-sde', role: 'data', used: 2.6e12, folders: ['media', 'photos', 'domains'] },
      { name: 'sdg', size: 3e12, model: 'WDC WD30EFRX', serial: 'DEMOSDG', rotational: true, transport: 'sata', part: 'sdg1', fs: 'xfs', uuid: 'demo-sdg', role: 'data', used: 1.1e12, folders: ['media', 'documents'] },
      { name: 'sdf', size: 4e12, model: 'ST4000VN006 IronWolf', serial: 'DEMOSDF', rotational: true, transport: 'sata', part: 'sdf1', fs: null, uuid: null, role: 'parity' },
      { name: 'sdi', size: 1e12, model: 'Samsung SSD 870 EVO', serial: 'DEMOSDI', rotational: false, transport: 'sata', part: 'sdi1', fs: 'btrfs', uuid: 'demo-cache', role: 'cache', used: 2.1e11, folders: ['appdata', 'domains', 'system'] },
    ],
    shares: [
      { name: 'media', comment: 'Films and series', exported: true, security: 'public', guest: true, users: {}, cache: 'yes', onData: ['sde', 'sdg'], onCache: [] },
      { name: 'photos', comment: '', exported: true, security: 'private', guest: false, users: { lisa: 'rw', tom: 'ro' }, cache: 'no', onData: ['sde'], onCache: [] },
      { name: 'documents', comment: 'Paperwork', exported: true, security: 'private', guest: false, users: { lisa: 'rw' }, cache: 'yes', onData: ['sdg'], onCache: ['sdi'] },
      { name: 'appdata', comment: '', exported: false, security: 'public', guest: true, users: {}, cache: 'only', onData: [], onCache: ['sdi'] },
    ],
    users: ['lisa', 'tom'],
    apps: [
      { file: 'my-plex.xml', name: 'Plex-Media-Server', slug: 'plex-media-server', image: 'plexinc/pms-docker', icon: ICON('plex'), network: 'host', ip: null, installed: true, folders: [], shares: ['media'], dataSize: 4.2e9 },
      { file: 'my-sonarr.xml', name: 'sonarr', slug: 'sonarr', image: 'lscr.io/linuxserver/sonarr', icon: ICON('sonarr'), network: 'bridge', ip: null, installed: true, folders: [], shares: ['media'], dataSize: 3.1e8 },
      { file: 'my-homarr.xml', name: 'homarr', slug: 'homarr', image: 'ghcr.io/ajnart/homarr', icon: ICON('homarr'), network: 'bridge', ip: null, installed: true, folders: [], shares: [], dataSize: 2.4e7,
        // Like lib/unraid.js portPlan: a port that is taken here moves to a free one.
        ports: { moved: [{ key: 'WEBUI_PORT', name: 'WebUI', from: '8443', to: '8445', protocol: 'tcp', app: 'unifi-os-server' }], stuck: [],
          all: [{ key: 'WEBUI_PORT', name: 'WebUI', value: '8443', mode: 'tcp' }] } },
      { file: 'my-radarr.xml', name: 'radarr', slug: 'radarr', image: 'lscr.io/linuxserver/radarr', icon: ICON('radarr'), network: 'bridge', ip: null, installed: true, folders: [], shares: ['media'], dataSize: 2.2e8 },
      { file: 'my-prowlarr.xml', name: 'prowlarr', slug: 'prowlarr', image: 'lscr.io/linuxserver/prowlarr', icon: ICON('prowlarr'), network: 'bridge', ip: null, installed: true, folders: [], shares: [], dataSize: 6.1e7 },
      { file: 'my-qbittorrent.xml', name: 'qbittorrent', slug: 'qbittorrent', image: 'lscr.io/linuxserver/qbittorrent', icon: ICON('qbittorrent'), network: 'bridge', ip: null, installed: true, folders: [], shares: ['media'], dataSize: 1.4e7 },
      { file: 'my-jellyfin.xml', name: 'jellyfin', slug: 'jellyfin', image: 'jellyfin/jellyfin', icon: ICON('jellyfin'), network: 'host', ip: null, installed: true, folders: [], shares: ['media'], dataSize: 1.9e9 },
      { file: 'my-nextcloud.xml', name: 'nextcloud', slug: 'nextcloud', image: 'lscr.io/linuxserver/nextcloud', icon: ICON('nextcloud'), network: 'bridge', ip: null, installed: false, folders: [], shares: ['documents'], dataSize: null },
      { file: 'my-tautulli.xml', name: 'tautulli', slug: 'tautulli', image: 'lscr.io/linuxserver/tautulli', icon: ICON('tautulli'), network: 'bridge', ip: null, installed: false, folders: [], shares: [], dataSize: null },
      { file: 'my-heimdall.xml', name: 'heimdall', slug: 'heimdall', image: 'lscr.io/linuxserver/heimdall', icon: ICON('heimdall'), network: 'bridge', ip: null, installed: false, folders: [], shares: [], dataSize: null },
    ],
    vms: [
      { name: 'Home Assistant', memory: 4 * 1073741824, vcpus: 2, firmware: 'uefi', nic: 'virtio', os: 'haos', passthrough: 1, disks: [{ path: '/mnt/user/domains/Home Assistant/haos.qcow2', at: '/x', size: 32e9 }] },
      { name: 'Windows 11', memory: 8 * 1073741824, vcpus: 4, firmware: 'uefi', nic: 'virtio', os: 'windows11', passthrough: 0, disks: [{ path: '/mnt/user/domains/Windows 11/vdisk1.img', at: '/x', size: 80e9 }, { path: '/mnt/user/domains/Windows 11/vdisk2.img', at: '/y', size: 20e9 }] },
    ],
  });
  // Over the network (SSH): the same server, without disks; shared folders are copied to a pool of this server.
  let unraidSsh = null;
  const unraidSshScan = () => {
    const x = unraidScan();
    return { ...x, mode: 'ssh', host: unraidSsh, disks: [], shares: x.shares.map((sh) => ({ ...sh, onData: [], onCache: [] })),
      apps: x.apps.map((a) => ({ ...a, state: a.installed ? (a.name === 'prowlarr' ? 'exited' : 'running') : null })), vms: x.vms.map((v, i) => ({ ...v, state: i ? 'shut off' : 'running' })),
      pools: pools.map((p) => ({ name: p.name, mountpoint: '/' + p.name, free: p.free })) };
  };
  function unraidConnect(b) {
    const host = String(b.host || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(host)) throw err('Fill in the address of your Unraid server, e.g. 192.168.1.10 or tower.local.');
    if (!String(b.password || '')) throw err('Fill in the password of that user.');
    if (b.password === 'wrong') throw err('The password is wrong, or this user may not sign in over SSH.', 401);
    unraidSsh = host;
    return unraidSshScan();
  }
  let unraidJob = null;
  // A port the user typed in the wizard: free here (like lib/unraid.js), else the move doesn't start.
  const unraidPorts = (b) => (b.apps || []).forEach((a) => {
    const x = unraidScan().apps.find((y) => y.file === a.file);
    Object.entries(a.ports || {}).forEach(([key, v]) => {
      const n = Number(v), hit = unraidTaken().find((p) => p.port === n);
      if (!/^\d{1,5}$/.test(String(v)) || n < 1 || n > 65535) throw err(`${x.name}: ${v} isn't a valid port. Use a number from 1 to 65535 (a range keeps its length).`, 409);
      if (hit) throw err(`${x.name}: port ${v} is already used by ${hit.app} here. Choose another port.`, 409);
    });
  });
  function unraidMigrate(b) {
    unraidPorts(b);
    if (unraidJob && !unraidProgress().done) throw err('A move from Unraid is already running.', 409);
    const scan = unraidScan();
    const steps = [];
    if (b.pool) {
      const name = String(b.pool.name || '').trim();
      if (!/^[a-z][a-z0-9_-]{0,31}$/.test(name)) throw err('Choose a name of lowercase letters, digits, - or _ that starts with a letter (e.g. media).');
      if (pools.some((p) => p.name === name)) throw err('A pool named ' + name + ' already exists.', 409);
      if (!(b.pool.data || []).length) throw err('Choose at least one data disk.');
      (b.pool.parity || []).forEach((n) => steps.push({ id: 'disk:' + n, label: 'Preparing parity disk {name}', name: n, secs: 2 }));
      steps.push({ id: 'mount', label: 'Taking over the data disks', secs: 2 }, { id: 'folders', label: 'Creating the folders', secs: 1 });
    }
    if (unraidSsh && (b.shares || []).length && !pools.some((p) => p.name === b.target)) throw err('Choose the pool the shared folders are copied to.');
    if (!unraidSsh && (b.shares || []).length && !b.pool) throw err('Shared folders come along with the data disks. Tick the data disks too.');
    (b.users || []).forEach((u) => { if (String(u.password || '').length < 8) throw err('Choose a password of at least 8 characters.'); steps.push({ id: 'user:' + u.name, label: 'User {name}', name: u.name, secs: 1 }); });
    (b.shares || []).forEach((n) => steps.push({ id: 'share:' + n, label: 'Shared folder {name}', name: n, secs: 1 }));
    // Over the network: what happens on Unraid (stopped, autostart off), like lib/unraid.js. qbittorrent's autostart can't be turned off.
    const ssh = unraidSsh ? unraidSshScan() : null;
    const onUnraid = (running, name) => (ssh ? { stopped: running ? true : null, autostart: name === 'qbittorrent' ? 'failed' : 'off' } : null);
    (b.apps || []).forEach((a) => { const x = scan.apps.find((y) => y.file === a.file); const live = ssh && ssh.apps.find((y) => y.file === a.file);
      if (x) steps.push({ id: 'app:' + a.file, label: 'App {name}', name: x.name, secs: a.data ? 4 : 2, app: x, unraid: onUnraid(live && live.state === 'running', x.name),
        ...(x.ports && x.ports.moved.length ? { ports: x.ports.moved.map((m) => (a.ports && a.ports[m.key] ? { ...m, to: a.ports[m.key], chosen: true } : m)) } : {}) }); });
    (b.vms || []).forEach((n) => { const v = ssh && ssh.vms.find((y) => y.name === n);
      steps.push({ id: 'vm:' + n, label: 'VM {name}', name: n, secs: 4, unraid: onUnraid(!!(v && v.state && !/shut off/i.test(v.state)), n) }); });
    if (!steps.length) throw err('Choose what you want to take over.');
    // Like the real server: an app whose name is taken fails, the rest goes on.
    steps.forEach((x) => { if (x.app && apps.some((a) => a.name === x.app.slug)) x.error = 'An app named ' + x.app.slug + ' already exists. Choose another name.'; });
    unraidJob = { steps, at: Date.now(), body: b, applied: false };
    return { started: true, progress: unraidProgress() };
  }
  function unraidProgress() {
    if (!unraidJob) return { state: 'idle' };
    const j = unraidJob, total = j.steps.reduce((a, x) => a + x.secs, 0);
    let left = (Date.now() - j.at) / 1000;
    const steps = j.steps.map(({ secs, app, error, unraid, ...x }) => {
      const state = left >= secs ? (error ? 'failed' : 'done') : left > 0 ? 'running' : 'waiting';
      // Stopped as soon as the step starts; autostart only goes off once the app runs here (not when it failed).
      // A failed one that was stopped there is started again, as lib/unraid.js does.
      const u = unraid && state !== 'waiting' ? { stopped: unraid.stopped, autostart: state === 'done' ? unraid.autostart : null, ...(state === 'failed' && unraid.stopped ? { restarted: true } : {}) } : null;
      const out = { ...x, state, ...(u ? { unraid: u } : {}), ...(state === 'running' ? { percent: Math.round((left / secs) * 100), secs: Math.floor(left) } : {}), ...(state === 'failed' ? { error } : {}) };
      left -= secs; return out;
    });
    const done = steps.every((x) => x.state === 'done' || x.state === 'failed');
    const failed = steps.filter((x) => x.state === 'failed').length;
    if (done && !j.applied) {
      j.applied = true;
      if (j.body.pool) {
        try { demoCreateMixed({ name: j.body.pool.name, confirm: j.body.pool.name, disks: [...j.body.pool.data.map((n) => ({ name: n, role: 'data' })), ...(j.body.pool.parity || []).map((n) => ({ name: n, role: 'parity' }))] }); } catch (e) { /* already there */ }
      }
      j.steps.filter((x) => x.app && !x.error).forEach((x) => apps.push({ id: 'demo:' + x.app.slug, name: x.app.slug, image: x.app.image, state: 'RUNNING', status: 'Up 1 minute', autoStart: true, icon: x.app.icon,
        webui: null, ports: [], compose: { project: x.app.slug, service: x.app.slug }, canUpdate: true, update: false, updateChecked: null, updateError: null, storeId: null, dataDirs: [AD() + '/' + x.app.slug] }));
    }
    return { steps, percent: done ? 100 : Math.min(99, Math.round(((Date.now() - j.at) / 1000 / total) * 100)), done, ok: done ? failed === 0 : null,
      error: done && failed ? 'Not everything could be taken over. See the steps.' : null, started: new Date(j.at).toISOString(), state: done ? (failed ? 'failed' : 'done') : 'running',
      // A log like rsync's: a few lines per step that started.
      lines: steps.filter((x) => x.state !== 'waiting').flatMap((x) => [x.id + ': ' + (x.state === 'failed' ? 'failed' : x.state === 'done' ? 'done' : 'running'),
        ...(x.state !== 'waiting' && /^(app|share|vm):/.test(x.id) ? Array.from({ length: 6 }, (_, k) => `  sending incremental file list ${x.name || x.id}/file-${k + 1}`) : [])]) };
  }
  let demoCreating = null;
  function demoMove(name, kinds) {
    const list = Array.isArray(kinds) ? kinds : [];
    if (!list.length) return null;
    if (list.includes('backups')) throw err("The backups can't move along: devices and the backup app use that folder. They stay where they are.");
    if (list.includes('vms')) { const on = vms.filter((v) => v.state === 'RUNNING').map((v) => v.name); if (on.length) throw err('Shut down the VMs first, then their disks can move: ' + on.join(', ') + '.', 409); }
    for (const k of ['isos', 'vms']) if (list.includes(k)) sp[k] = '/' + name + '/' + k;
    if (list.includes('shares')) sp.shares = '/' + name;
    if (list.includes('media')) { const d = datasets.find((x) => x.name.endsWith('/media')); if (d) { shareList.forEach((x) => { if (x.path.startsWith(d.mountpoint)) x.path = '/' + name + '/media' + x.path.slice(d.mountpoint.length); }); d.name = name + '/media'; d.mountpoint = '/' + name + '/media'; } }
    if (list.includes('appdata') && sp.appdata !== '/' + name + '/appdata') { spJob = { start: Date.now(), from: sp.appdata, to: '/' + name + '/appdata', apps: spApps().map((a) => a.compose) }; return spMigration(); }
    return { state: 'done' };
  }
  function demoStartCreate(b) {
    if (demoCreating && !demoProgress().done) throw err('A pool is already being created. Wait until it is ready.', 409);
    if (Array.isArray(b.move) && b.move.includes('vms') && vms.some((v) => v.state === 'RUNNING')) throw err('Shut down the VMs first, then their disks can move: ' + vms.filter((v) => v.state === 'RUNNING').map((v) => v.name).join(', ') + '.', 409);
    const isMixed = b.kind === 'mixed';
    const disks = isMixed ? (b.disks || []).map((d) => d.name) : [...new Set(b.disks || [])];
    const result = demoCreatePool(b);
    const steps = [...disks.map((n) => ({ id: 'disk:' + n, label: isMixed ? 'Formatting disk {name}' : 'Erasing disk {name}', name: n, secs: isMixed ? 2 : 1 })),
      { id: 'create', label: isMixed ? 'Mounting the disks' : 'Creating the pool', secs: 2 },
      ...(result.folders.length ? [{ id: 'folders', label: 'Creating the folders', secs: 1 }] : []),
      ...(Array.isArray(b.move) && b.move.length ? [{ id: 'move', label: 'Starting to move the folders', secs: 1 }] : [])];
    demoCreating = { name: result.name, kind: isMixed ? 'mixed' : 'zfs', steps, result, at: Date.now(), started: new Date().toISOString() };
    return { started: true, name: result.name, progress: demoProgress() };
  }
  function demoProgress() {
    if (!demoCreating) return { state: 'idle' };
    const c = demoCreating, total = c.steps.reduce((a, x) => a + x.secs, 0);
    let left = (Date.now() - c.at) / 1000;
    const steps = c.steps.map(({ secs, ...x }) => { const state = left >= secs ? 'done' : left > 0 ? 'running' : 'waiting'; left -= secs; return { ...x, state }; });
    const done = steps.every((x) => x.state === 'done');
    const percent = done ? 100 : Math.min(99, Math.round(((Date.now() - c.at) / 1000 / total) * 100));
    return { name: c.name, ...(c.from ? { from: c.from } : {}), kind: c.kind, steps, percent, done, ok: done ? true : null, error: null, result: done ? c.result : null, started: c.started, state: done ? 'done' : 'running' };
  }
  function demoCreatePool(b) {
    if (b.kind === 'mixed') return demoCreateMixed(b);
    const name = String(b.name || '').trim();
    if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(name) || /^(mirror|raidz\d?|draid\d?|spare|log|cache|special|dedup|c\d+)/i.test(name)) throw err('Choose a name that starts with a letter, with letters, digits, - or _ (e.g. tank or fast). Names like mirror or raidz are not allowed.');
    if (pools.some((p) => p.name === name)) throw err('A pool named ' + name + ' already exists.', 409);
    const MIN = { stripe: 1, mirror: 2, raidz1: 3, raidz2: 4, raidz3: 5, mirrors: 4 };
    if (!MIN[b.layout]) throw err('Choose a layout: stripe, mirror, RAID-Z1, RAID-Z2, RAID-Z3 or mirror pairs.');
    const opts = poolOptions();
    const chosen = [...new Set(b.disks || [])].map((n) => {
      const d = opts.disks.find((x) => x.name === n);
      if (!d) throw err('The disk ' + n + ' no longer exists. Open the window again.');
      if (!d.available) throw err('You cannot use ' + n + ': ' + d.reason + '.', 409);
      return d;
    });
    if (chosen.length < MIN[b.layout]) throw err('This layout needs at least ' + MIN[b.layout] + ' disks.');
    if (b.layout === 'mirrors' && chosen.length % 2) throw err('Mirror pairs need an even number of disks.');
    if (b.confirm !== name) throw err('Type the pool name to confirm that the disks may be erased.');
    const sizes = chosen.map((d) => d.size), n = sizes.length, min = Math.min(...sizes), raw = sizes.reduce((x, y) => x + y, 0);
    let usable = b.layout === 'stripe' ? raw : b.layout === 'mirrors' ? (() => { const x = [...sizes].sort((p, q) => q - p); let u = 0; for (let i = 0; i < n; i += 2) u += Math.min(x[i], x[i + 1]); return u; })()
      : ({ mirror: 1, raidz1: n - 1, raidz2: n - 2, raidz3: n - 3 })[b.layout] * min;
    usable -= Math.min(Math.max(usable / 32, 128 * 1048576), 128 * GB);
    const label = b.layout === 'mirrors' ? 'mirror' : b.layout;
    pools.push({ name, health: 'ONLINE', used: 0, free: usable, total: usable, layout: b.layout === 'mirrors' ? 'mirror + mirror' : label, diskCount: n,
      scrub: { kind: null, running: false, progress: null, errors: null, last: null } });
    chosen.forEach((c) => { const d = disks.find((x) => x.name === c.name); Object.assign(d, { pool: name, role: 'data', vdev: label, state: 'ONLINE' }); });
    datasets.push({ name, used: 0, free: usable, mountpoint: '/' + name, compress: 1 });
    // A second pool: the default folders aren't made twice; the chosen ones move here instead.
    const hasHomes = demoHomes().some((h) => ['appdata', 'media', 'isos', 'vms'].includes(h.kind));
    const folders = b.folders === true || (b.folders !== false && !hasHomes) ? ['appdata', 'media', 'backups', 'vms', 'isos'] : [];
    folders.forEach((f) => datasets.push({ name: name + '/' + f, used: 0, free: usable, mountpoint: '/' + name + '/' + f, compress: 1 }));
    return { name, folders, uses: [], migration: demoMove(name, b.move) }; // in the demo app data, VMs and ISOs already have a place
  }
  /* ---- storage locations (Settings → Storage) and moving app data (simulated, ~10 s) */
  let spJob = null;
  const FOLDER = { appdata: 'appdata', vms: 'vms', isos: 'isos', shares: '' };
  const spPools = () => pools.map((p) => ({ name: p.name, mountpoint: '/' + p.name, free: p.free }));
  const spApps = () => apps.filter((a) => a.compose && a.dataDirs.some((x) => x.startsWith(sp.appdata + '/')));
  function spMigration() {
    if (!spJob) return null;
    const el = Date.now() - spJob.start, n = spJob.apps.length;
    const lines = [...spJob.apps.map((a) => 'Stopping ' + a + '…'), 'Copying from ' + spJob.from + ' to ' + spJob.to + '…'];
    let step = 'stop', percent = 0, state = 'running';
    if (el > 1500) { step = 'copy'; percent = Math.min(100, Math.round(((el - 1500) / 7000) * 100)); }
    if (el > 8500) { step = 'compose'; lines.push(...spJob.apps.map((a) => 'Changed: /opt/stacks/' + a + '/compose.yaml (backup copy: compose.yaml.bak)')); }
    if (el > 9500) { step = 'start'; lines.push(...spJob.apps.map((a) => 'Starting ' + a + '…')); }
    if (el > 10500) {
      step = 'done'; state = 'done'; lines.push('Done. The old folder ' + spJob.from + ' stays: remove it yourself when everything works.');
      if (!spJob.applied) {
        spJob.applied = true; sp.appdata = spJob.to;
        apps.forEach((a) => { a.dataDirs = a.dataDirs.map((x) => (x.startsWith(spJob.from + '/') ? spJob.to + x.slice(spJob.from.length) : x)); });
        if (!datasets.some((d) => d.mountpoint === spJob.to)) datasets.push({ name: spJob.to.slice(1), used: 162 * GB, free: 1e12, mountpoint: spJob.to, compress: 1.6 });
      }
    }
    return { from: spJob.from, to: spJob.to, state, step, percent, error: null, lines, manual: [], started: new Date(spJob.start).toISOString(), finished: state === 'done' ? new Date().toISOString() : null };
  }
  // Disk sleep (lib/spindown.js): the four hard disks of tank, which sleep together (ZFS); Jellyfin reads from it.
  const SD_CHOICES = [0, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360];
  const sdCfg = { minutes: 30, pools: {}, disks: {} };
  const sdDisks = [['sda', 'WDC WD20EFZX-68AWUN0', 'WD-CA1A'], ['sdb', 'WDC WD20EFZX-68AWUN0', 'WD-CA1B'], ['sdc', 'ST2000VN004-2E4164', 'ZFL1C'], ['sdd', 'ST2000VN004-2E4164', 'ZFL1D']]
    .map(([name, model, serial]) => ({ key: 's:' + serial, name, model, serial, size: 2000398934016, transport: 'sata', pool: 'tank', idle0: 4 * 60, asleep: false }));
  const sdStart = Date.now();
  function sdGet() {
    const up = Math.round((Date.now() - sdStart) / 1000);
    const pool = sdCfg.pools.tank, poolEff = pool == null ? sdCfg.minutes : pool;
    return { available: true, minutes: sdCfg.minutes, choices: SD_CHOICES,
      pools: [{ name: 'tank', kind: 'zfs', together: true, minutes: pool == null ? null : pool, effective: poolEff, disks: sdDisks.map((d) => d.name), awake: ['app jellyfin'] }],
      disks: sdDisks.map((d) => {
        const own = sdCfg.disks[d.key], eff = own == null ? poolEff : own, idle = d.idle0 + up;
        const asleep = d.asleep || (eff > 0 && idle >= eff * 60);
        return { key: d.key, name: d.name, model: d.model, serial: d.serial, size: d.size, transport: d.transport, pool: d.pool, minutes: own == null ? null : own, effective: eff,
          state: asleep ? 'standby' : 'active', idle, sleptAt: asleep ? Date.now() - 600000 : null, error: null };
      }) };
  }
  function sdSave(b) {
    if (b.minutes != null) { if (!SD_CHOICES.includes(Number(b.minutes))) throw err('Choose one of the times in the list.'); sdCfg.minutes = Number(b.minutes); }
    for (const [k, v] of Object.entries(b.pools || {})) {
      if (v == null || v === '') delete sdCfg.pools[k];
      else if (SD_CHOICES.includes(Number(v))) sdCfg.pools[k] = Number(v); else throw err('Choose one of the times in the list.');
    }
    for (const [k, v] of Object.entries(b.disks || {})) {
      if (v == null || v === '') delete sdCfg.disks[k];
      else if (SD_CHOICES.includes(Number(v))) sdCfg.disks[k] = Number(v); else throw err('Choose one of the times in the list.');
    }
    return sdGet();
  }
  function sdSleep(name) {
    const d = sdDisks.find((x) => x.name === name);
    if (!d) throw err('This disk is not a hard disk MajaOS knows.', 404);
    d.asleep = true;
    return { name, state: 'standby' };
  }
  function spGet() {
    spMigration();
    return { paths: { ...sp }, exists: { appdata: true, vms: true, isos: true, shares: true }, pools: spPools(), folders: FOLDER,
      apps: spApps().map((a) => ({ project: a.compose, containers: [a.name], running: /RUNNING/.test(a.state) })), manual: [], migration: spMigration() };
  }
  function spSet(b) {
    if (b.path) {
      // Point to an existing folder: in the demo every folder under a pool exists.
      if (!['appdata', 'vms', 'isos', 'shares'].includes(b.kind)) throw err('Unknown kind of folder.');
      const dir = String(b.path).trim().replace(/(.)\/+$/, '$1');
      if (!dir.startsWith('/')) throw err('Choose a full path, e.g. /tank/appdata.');
      if (!spPools().some((x) => dir === x.mountpoint || dir.startsWith(x.mountpoint + '/'))) throw err('The folder ' + dir + ' does not exist.');
      sp[b.kind] = dir; return spGet();
    }
    const p = spPools().find((x) => x.name === b.pool);
    if (!p) throw err('Choose a pool.');
    if (b.kind === 'appdata') {
      const m = spMigration();
      if (m && m.state === 'running') throw err('A move is already running. Wait until it is done.', 409);
      const to = p.mountpoint + '/appdata';
      if (to === sp.appdata) throw err('The app data is already on ' + p.name + '.');
      spJob = { start: Date.now(), from: sp.appdata, to, apps: spApps().map((a) => a.compose) };
      return { started: true, migration: spMigration() };
    }
    if (!['vms', 'isos', 'shares'].includes(b.kind)) throw err('Unknown kind of folder.');
    sp[b.kind] = p.mountpoint + (FOLDER[b.kind] ? '/' + FOLDER[b.kind] : '');
    return spGet();
  }
  const pools = [
    { name: 'tank', mountpoint: '/tank', health: 'ONLINE', used: 3.3 * TB, free: 2.05 * TB, layout: 'raidz1', diskCount: 4,
      scrub: { kind: 'scrub', running: false, progress: null, errors: 0, last: new Date(Date.now() - 9 * 86400000).toISOString() } },
    { name: 'fast', mountpoint: '/fast', health: 'ONLINE', used: 190 * GB, free: 271 * GB, layout: 'mirror', diskCount: 2,
      scrub: { kind: 'scrub', running: false, progress: null, errors: 0, last: new Date(Date.now() - 9 * 86400000).toISOString() } },
  ].map((p) => ({ ...p, total: p.used + p.free }));
  const datasets = [
    ['tank/media', 2.1 * TB, 1.0], ['tank/photos', 610 * GB, 1.01], ['tank/documents', 84 * GB, 1.42], ['tank/backups', 420 * GB, 1.18],
    ['tank/isos', 12 * GB, 1.0], ['tank/vms', 96 * GB, 1.31], ['fast/appdata', 162 * GB, 1.65], ['fast/docker', 28 * GB, 1.52],
  ].map(([name, used, compress]) => ({ name, used, free: name.startsWith('tank') ? 2.05 * TB : 271 * GB, mountpoint: '/' + name, compress }));
  // Disk bays: 8 bays (the four HDDs of tank, three free disks, one empty; all healthy), 2 M.2 slots with the NVMes of fast and 2 slots of 2.5" (one SSD).
  let bays = { count: 8, columns: 8, m2: 2, ssd: 2, slots: Object.fromEntries([['sda', 1], ['sdb', 2], ['sdc', 3], ['sdd', 4], ['sde', 5], ['sdf', 6], ['sdg', 7],
    ['nvme0n1', 'm1'], ['nvme1n1', 'm2'], ['sdi', 's1']].map(([n, id]) => [id, { key: 's:DEMO' + n.toUpperCase(), label: 'DEMO' + n.toUpperCase() }])) };
  // /?bays=gone: a disk that was pulled from bay 8 (its bay shows "Disk missing" with the disks that could be in it now).
  try { if (new URLSearchParams(location.search).get('bays') === 'gone') bays.slots[8] = { key: 's:WD-GONE', label: 'WDC WD20EFRX · WD-GONE' }; } catch (e) { /* no location */ }
  function demoAlerts() {
    const bayName = (id) => { const m = String(id).match(/^([ms]?)(\d+)$/); if (!m) return String(id); if (m[1] === 'm') return 'M.2 ' + m[2]; if (m[1] === 's') return '2.5" ' + m[2]; return m[2]; };
    const present = new Set(disks.map((d) => d.key));
    const alerts = [];
    for (const d of disks) {
      const sec = d.sectors || {};
      const badState = d.state && d.state !== 'ONLINE';
      if (!badState && d.smartOk !== false && !(sec.pending > 0) && !(sec.uncorrectable > 0)) continue;
      const slot = Object.entries(bays.slots).find(([, v]) => v && v.key === d.key);
      alerts.push({ kind: badState && !['FAULTED', 'DEGRADED', 'OFFLINE'].includes(d.state) ? 'missing' : badState ? 'failing' : 'unhealthy', pool: d.pool || null, name: d.name, serial: d.serial, model: d.model, bay: slot ? bayName(slot[0]) : null, state: d.state || null });
    }
    for (const [id, v] of Object.entries(bays.slots)) {
      if (!v || present.has(v.key)) continue;
      alerts.push({ kind: 'missing', pool: null, name: null, serial: String(v.key).startsWith('s:') ? v.key.slice(2) : null, model: v.label || null, bay: bayName(id), state: null });
    }
    return alerts;
  }
  function saveBays(b) {
    const count = Number(b.count), columns = Number(b.columns), m2 = Number(b.m2 || 0), ssd = Number(b.ssd || 0);
    if (!Number.isInteger(count) || count < 0 || count > 60) throw err('Choose between 0 and 60 bays.');
    if (!Number.isInteger(columns) || columns < 1 || columns > 12) throw err('Choose between 1 and 12 columns.');
    if (!Number.isInteger(m2) || m2 < 0 || m2 > 8) throw err('Choose between 0 and 8 M.2 slots.');
    if (!Number.isInteger(ssd) || ssd < 0 || ssd > 16) throw err('Choose between 0 and 16 2.5" slots.');
    const slots = {}, seen = new Set();
    for (const [id, v] of Object.entries(b.slots || {})) {
      const m = String(id).match(/^([ms]?)(\d+)$/); const n = m ? Number(m[2]) : 0;
      if (!m || n < 1 || n > ({ '': count, m: m2, s: ssd })[m[1]]) continue;
      if (seen.has(v.key)) throw err('A disk can only be in one bay.');
      seen.add(v.key); slots[m[1] + n] = { key: String(v.key), label: String(v.label || '') };
    }
    const orient = b.orient === 'horizontal' ? 'horizontal' : 'vertical', model = /^[a-z0-9-]{0,40}$/.test(String(b.model || '')) ? String(b.model || '') : '';
    const body = b;
    // A case with more than one block of bays (Jonsbo N5: 8 upright on top, 4 lying in a cage below): each group has its
    // own count, columns and drawers; the bay numbers run on. Groups that don't add up to count are dropped.
    let groups = null;
    if (Array.isArray(body.groups) && body.groups.length && body.groups.length <= 8) {
      groups = body.groups.map((g) => ({
        count: Number(g && g.count), columns: Number(g && g.columns), orient: g && g.orient === 'horizontal' ? 'horizontal' : 'vertical',
        label: String((g && g.label) || '').replace(/[<>]/g, '').slice(0, 40),
      }));
      if (groups.some((g) => !Number.isInteger(g.count) || g.count < 1 || g.count > 60 || !Number.isInteger(g.columns) || g.columns < 1 || g.columns > 12)
        || groups.reduce((n, g) => n + g.count, 0) !== count) groups = null;
    }
    // Own bay numbers per group (start), when the drawing order isn't the numbering: the N5's cage sits on the left but
    // its bays are 9–12, after the 8 of the main backplane. Kept only when together they number 1…count exactly once.
    if (groups && b.groups.every((g) => g && g.start != null)) {
      const starts = b.groups.map((g) => Number(g.start));
      const nums = groups.flatMap((g, i) => Array.from({ length: g.count }, (_, k) => starts[i] + k)).sort((a, b) => a - b);
      if (starts.every(Number.isInteger) && nums.every((n, i) => n === i + 1)) groups.forEach((g, i) => { g.start = starts[i]; });
    }
    const groupsDir = groups && b.groupsDir === 'row' ? 'row' : 'column';
    bays = { count, columns, orient, model, ...(groups ? { groups, groupsDir } : {}), m2, ssd, slots };
    return copy(bays);
  }
  // /?rebuild=1 shows a pool that ZFS is rebuilding (lib/replace.js repairView), /?rebuild=ready a new disk that waits
  // for Start rebuild, /?rebuild=grow a RAID-Z pool that spreads its data over a new disk.
  const rebuildQ = (() => { try { return new URLSearchParams(location.search).get('rebuild'); } catch (e) { return null; } })();
  const rebuildStart = Date.now();
  function demoRepair() {
    if (!rebuildQ) return null;
    if (rebuildQ === 'ready') return { state: 'ready', pool: 'tank', bay: '2', disk: 'sdb', newDisk: 'sde', progress: null };
    const pct = Math.min(99.9, 12 + (Date.now() - rebuildStart) / 4000);
    const left = Math.round((100 - pct) * 60);
    return rebuildQ === 'grow' ? { state: 'expanding', pool: 'tank', progress: pct, left, bay: null, disk: null }
      : { state: 'rebuilding', pool: 'tank', progress: pct, left, bay: '2', disk: 'sdb' };
  }
  function storageSummary() {
    const total = pools.reduce((s, p) => s + p.total, 0), used = pools.reduce((s, p) => s + p.used, 0);
    return { health: rebuildQ && rebuildQ !== 'grow' ? 'DEGRADED' : 'ONLINE', total, used, free: total - used, pools: pools.length, list: pools.map((p) => ({ name: p.name, health: p.health, used: p.used, total: p.total })), alerts: demoAlerts(), repair: demoRepair() };
  }

  /* ---- AI */
  const models = [
    { name: 'llama3.1:8b', size: 4.9 * GB, family: 'llama', params: '8.0B', quant: 'Q4_K_M', loaded: true, vram: 5.6 * GB },
    { name: 'qwen3:8b', size: 5.2 * GB, family: 'qwen3', params: '8.2B', quant: 'Q4_K_M', loaded: false, vram: null },
    { name: 'gemma3:4b', size: 3.3 * GB, family: 'gemma3', params: '4.3B', quant: 'Q4_K_M', loaded: false, vram: null },
    { name: 'nomic-embed-text:latest', size: 274 * 1e6, family: 'nomic-bert', params: '137M', quant: 'F16', loaded: false, vram: null },
  ];

  const bootTime = Date.now() - (12 * 86400 + 5 * 3600 + 17 * 60) * 1000;

  function gpu() {
    const used = models.filter((m) => m.loaded).reduce((s, m) => s + (m.vram || 0), 0) + 0.4 * GB;
    return [{ name: 'NVIDIA GeForce RTX 3060 Ti', util: Math.round(rnd(2, 14)), memUsed: used, memTotal: 8 * GB,
      temp: Math.round(rnd(41, 47)), power: Math.round(rnd(18, 34)) }];
  }

  const AI_CHOICES = [
    { id: 'ollama', url: 'http://127.0.0.1:11434' },
    { id: 'lmstudio', url: 'http://127.0.0.1:1234/v1' },
    { id: 'llamacpp', url: 'http://127.0.0.1:8080/v1' },
    { id: 'localai', url: 'http://127.0.0.1:8080/v1' },
    { id: 'claude', url: '' },
  ];
  const CLAUDE_MODELS = ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-1'];
  function demoAiCfg() {
    const base = { provider: 'ollama', url: 'http://127.0.0.1:11434', model: '', hasKey: false, enabled: true, tools: true };
    try {
      const s = JSON.parse(localStorage.getItem('tb-ai') || 'null');
      if (s && s.provider) Object.assign(base, { provider: s.provider, url: s.url || base.url, model: s.model || '', hasKey: !!s.hasKey, enabled: s.enabled !== false, tools: s.tools !== false });
    } catch { /* keep the sample Ollama */ }
    return base;
  }
  // Saved chats (lib/chats.js), kept in this browser so they survive a reload.
  const demoChats = (() => {
    try { const v = JSON.parse(localStorage.getItem('tb-demo-chats')); if (Array.isArray(v)) return v; } catch (e) { /* first visit */ }
    const at = (min) => new Date(Date.now() - min * 60000).toISOString();
    return [{ id: 'a1b2c3d4e5f6', title: 'Which disk runs the hottest?', model: 'llama3.1:8b', created: at(1500), updated: at(1490), messages: [
      { role: 'user', content: 'Which disk runs the hottest?', at: at(1500) },
      { role: 'assistant', content: 'The hottest disk is **sdb** in pool *tank* at 41 °C. That is fine: hard disks are happy below 45 °C.', tools: ['storage'], at: at(1499) },
      { role: 'user', content: 'And the SSDs?', at: at(1491) },
      { role: 'assistant', content: 'Both SSDs in *fast* are at 36 °C.\n\n- nvme0n1: 36 °C\n- nvme1n1: 35 °C', at: at(1490) },
    ] }];
  })();
  const saveChats = () => { try { localStorage.setItem('tb-demo-chats', JSON.stringify(demoChats)); } catch (e) { /* only for this visit */ } };
  const chatBrief = (c) => ({ id: c.id, title: c.title, model: c.model, created: c.created, updated: c.updated, count: c.messages.length });
  function demoChat(id) {
    const c = demoChats.find((x) => x.id === id);
    if (!c) throw err('That chat does not exist (anymore).', 404);
    return c;
  }
  function chatTitle(text) {
    const line = String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
    if (line.length <= 60) return line;
    const cut = line.slice(0, 60);
    return (cut.lastIndexOf(' ') > 30 ? cut.slice(0, cut.lastIndexOf(' ')) : cut) + '…';
  }
  function demoAiView() {
    const c = demoAiCfg();
    const common = { enabled: c.enabled !== false, tools: c.tools !== false, choices: AI_CHOICES, claudeModels: CLAUDE_MODELS, gpu: null, version: null };
    if (c.enabled === false) {
      return { ...common, provider: c.provider, url: c.provider === 'claude' || c.provider === 'off' ? '' : (c.url || ''), model: c.model, hasKey: !!c.hasKey, reachable: false, error: null, models: [] };
    }
    if (c.provider === 'off') return { ...common, provider: 'off', url: '', model: '', hasKey: false, reachable: false, error: null, models: [] };
    if (c.provider === 'claude') {
      return { ...common, provider: 'claude', url: '', model: c.model || CLAUDE_MODELS[0], hasKey: !!c.hasKey, reachable: !!c.hasKey,
        error: c.hasKey ? null : 'Paste the API key from Claude.', models: CLAUDE_MODELS.map((name) => ({ name })) };
    }
    if (c.provider === 'ollama') {
      return { ...common, provider: 'ollama', url: c.url, model: c.model, hasKey: false, reachable: true, error: null, models: copy(models), version: '0.13.4', gpu: gpu(),
        gpuMissing: ollamaNoGpu || noDriver ? { id: 'ollama', name: 'ollama', card: 'GeForce RTX 3060 Ti', driver: !noDriver } : null };
    }
    return { ...common, provider: c.provider, url: c.url, model: c.model || 'local-model', hasKey: false, reachable: true, error: null, models: [{ name: c.model || 'local-model' }] };
  }
  function demoAiSave(body) {
    const provider = String(body.provider || 'off');
    if (!['off', 'ollama', 'lmstudio', 'llamacpp', 'localai', 'claude'].includes(provider)) throw err('Choose an AI.', 400);
    const cur = demoAiCfg();
    const enabled = body.enabled === undefined ? cur.enabled !== false : !!body.enabled;
    const tools = body.tools === undefined ? cur.tools !== false : !!body.tools;
    const next = { enabled, tools, provider, url: '', model: String(body.model || '').slice(0, 200), hasKey: !!cur.hasKey };
    if (provider === 'claude' && enabled) {
      const key = String(body.key || '').trim();
      if (key) {
        if (!key.startsWith('sk-ant-')) throw err('Paste the API key from Claude. It starts with sk-ant-.', 400);
        next.hasKey = true;
      }
      if (!next.hasKey) throw err('Paste the API key from Claude.', 400);
      if (!next.model) next.model = CLAUDE_MODELS[0];
    } else if (provider !== 'off') {
      next.url = String(body.url || '').trim();
      if (!/^https?:\/\/[^@\s]+$/.test(next.url)) throw err('Type an address like http://127.0.0.1:11434.', 400);
    }
    localStorage.setItem('tb-ai', JSON.stringify(next));
    const view = demoAiView();
    return { enabled: view.enabled, tools: view.tools, provider: view.provider, url: view.url, model: view.model, hasKey: view.hasKey, choices: view.choices, claudeModels: view.claudeModels };
  }

  function overview() {
    const used = rnd(15.2, 16.6) * GB;
    return {
      hostname: 'Demo', uptime: Math.round((Date.now() - bootTime) / 1000), version: 'Debian GNU/Linux 13 (trixie)',
      cpu: { brand: 'AMD Ryzen 7 5700X 8-Core Processor', cores: 8, threads: 16, percent: Math.round(rnd(6, 22)) },
      memory: { total: 32 * GB, used, zfsCache: 6 * GB, percent: Math.round((used / (32 * GB)) * 1000) / 10 },
      // Like lib/system.js: nvidia-smi only answers once the driver is loaded; lspci always sees the card.
      storage: storageSummary(), gpu: nvidia.loaded ? gpu() : null,
      gpus: [{ name: 'GeForce RTX 3060 Ti', vendor: 'nvidia', driver: nvidia.loaded ? 'nvidia' : null, ready: nvidia.loaded }],
      diskEvents: copy(diskEvents),
      ups: upsBrief(), smartTests: demoSmartTests(),
    };
  }

  const logLines = (name) => {
    const now = Date.now();
    const msgs = [
      'Starting ' + name + '…', 'Loaded configuration from /config', 'Listening on 0.0.0.0',
      'Health check passed', 'Scheduled task finished in 412 ms', 'Connected to database', 'Health check passed',
    ];
    return msgs.map((m, i) => ({ timestamp: new Date(now - (msgs.length - i) * 61000).toISOString(), message: m }));
  };

  /* ---- snapshots of VMs */
  const vmSnaps = {
    // A branch, like after going back once: test-zigbee was tried and left, the VM went on from before-2026.10.
    'Home Assistant OS': [
      { name: 'clean-install', description: 'Fresh Home Assistant OS, onboarding done', state: 'shutoff', created: Date.now() - 21 * 86400000, parent: null, memory: false, current: false },
      { name: 'before-2026.10', description: 'Before the update to Home Assistant 2026.10', state: 'running', created: Date.now() - 6 * 86400000, parent: 'clean-install', memory: true, current: false },
      { name: 'test-zigbee', description: 'Trying the new Zigbee coordinator', state: 'running', created: Date.now() - 5 * 86400000, parent: 'before-2026.10', memory: true, current: false },
      { name: 'snapshot-20261021-2210', description: '', state: 'running', created: Date.now() - 2 * 86400000, parent: 'before-2026.10', memory: false, current: true },
    ],
  };
  function snapRoute(method, path, body) {
    const m = path.match(/^\/api\/vms\/([^/]+)\/snapshots(?:\/([^/]+))?(\/revert)?$/);
    if (!m) return undefined;
    const v = findVm(m[1]), list = vmSnaps[v.name] || (vmSnaps[v.name] = []);
    const name = m[2] ? decodeURIComponent(m[2]) : null;
    if (method === 'GET') return { snapshots: copy(list).sort((a, b) => b.created - a.created) };
    if (method === 'POST' && !name) {
      const p = (x) => String(x).padStart(2, '0'), d = new Date();
      const n = String(body.name || '').trim() || `snapshot-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(n)) throw err('Choose a name with letters, digits, dot, - or _ (at most 48 characters), e.g. before-update.');
      if (list.some((x) => x.name === n)) throw err('A snapshot named ' + n + ' already exists.', 409);
      const on = v.state === 'RUNNING';
      const cur = list.find((x) => x.current);
      list.forEach((x) => { x.current = false; });
      list.push({ name: n, description: String(body.description || '').trim().slice(0, 200), state: on ? 'running' : 'shutoff', created: Date.now(), parent: cur ? cur.name : null, memory: on && !body.diskOnly, current: true });
      return { name: n, memory: on && !body.diskOnly };
    }
    const s = list.find((x) => x.name === name);
    if (!s) throw err('This snapshot doesn\'t exist (anymore).', 404);
    if (method === 'POST' && m[3]) { list.forEach((x) => { x.current = x === s; }); v.state = s.memory ? 'RUNNING' : 'SHUTOFF'; return { reverted: name }; }
    if (method === 'DELETE') {
      // Like libvirt: the children hang under the parent, and the parent becomes current.
      list.splice(list.indexOf(s), 1);
      list.forEach((x) => { if (x.parent === s.name) x.parent = s.parent; });
      if (s.current) { const p = list.find((x) => x.name === s.parent); if (p) p.current = true; }
      return { removed: name };
    }
    return undefined;
  }

  /* ---- backups of apps and VMs */
  const sysUnits = () => {
    const by = new Map();
    for (const a of apps) {
      const id = a.compose ? 'compose:' + a.compose : 'container:' + a.name;
      if (!by.has(id)) by.set(id, { id, name: a.compose || a.name, compose: !!a.compose, workingDir: a.compose ? '/opt/stacks/' + a.compose : null, containers: [], paths: [], skipped: [] });
      const u = by.get(id);
      u.containers.push({ id: a.id, name: a.name, state: a.state.toLowerCase(), image: a.image });
      if (a.compose) u.paths = ['/opt/stacks/' + a.compose + '/compose.yaml'];
      u.paths = [...new Set([...u.paths, AD() + '/' + a.name])].sort();
      if (a.name === 'jellyfin') u.skipped = [{ path: '/tank/media', reason: 'outside the app data' }];
      if (a.name === 'dockge') u.skipped = [{ path: '/var/run/docker.sock', reason: 'system' }];
    }
    return [...by.values()].sort((x, y) => x.name.localeCompare(y.name));
  };
  const sysJobs = [{
    id: 'd4e5f6a7', name: 'Apps and Home Assistant', target: 'folder', dest: '/tank/backups/system', remote: null, remotePath: '', encrypt: false, apps: ['compose:immich', 'compose:smarthome', 'compose:vaultwarden', 'compose:paperless'],
    vms: ['Home Assistant OS'], stopApps: true, vmMode: 'live', keep: 7, schedule: { every: 'daily', time: '02:00', day: 0 }, created: Date.now() - 30 * 86400000,
    lastScheduled: Date.now() - 8 * HOUR, lastRun: null, history: [],
  }];
  sysJobs[0].lastRun = { kind: 'backup', scheduled: true, started: Date.now() - 8 * HOUR, ended: Date.now() - 8 * HOUR + 14 * 60000, state: 'ok', stamp: '', size: 41 * GB, items: 5, errors: 0, error: null };
  sysJobs[0].history = [sysJobs[0].lastRun];
  sysJobs.push({ id: 'e5f6a7b8', name: 'Off-site', target: 'remote', dest: null, remote: 'google', remotePath: 'Backups/Freddy', encrypt: true,
    apps: ['compose:vaultwarden', 'compose:paperless'], vms: ['Home Assistant OS'], stopApps: true, vmMode: 'live', keep: 4, schedule: { every: 'weekly', time: '03:00', day: 0 },
    created: Date.now() - 20 * 86400000, lastScheduled: Date.now() - 2 * HOUR, lastRun: null, history: [] });
  sysJobs[1].lastRun = { kind: 'backup', scheduled: true, started: Date.now() - 20 * HOUR, ended: Date.now() - 20 * HOUR + 52 * 60000, state: 'ok', stamp: '', size: 12 * GB, items: 3, errors: 0, error: null };
  sysJobs[1].history = [sysJobs[1].lastRun];
  const sysWhere = (j) => (j.target === 'remote' ? j.remote + ':' + (j.remotePath || '/') : j.target === 'peer' ? (peerName(j.peer) || '?') + ': apps-' + j.id : j.dest);
  const sysLive = {}, sysLogs = {};
  const sysRuns = { d4e5f6a7: [0, 1, 2].map((dd) => ({ stamp: new Date(Date.now() - (dd + 0.33) * 86400000).toISOString().slice(0, 10) + '_020000', created: Date.now() - (dd + 0.33) * 86400000, size: (41 - dd) * GB, errors: [],
    apps: ['immich', 'smarthome', 'vaultwarden', 'paperless'].map((n) => ({ id: 'compose:' + n, name: n, size: rnd(0.2, 6) * GB, error: null, file: true })),
    vms: [{ name: 'Home Assistant OS', size: 9.6 * GB, error: null, mode: 'live' }] })),
    e5f6a7b8: [3, 10].map((dd) => ({ stamp: new Date(Date.now() - dd * 86400000).toISOString().slice(0, 10) + '_030000', created: Date.now() - dd * 86400000, size: 12 * GB, errors: [],
      apps: ['vaultwarden', 'paperless'].map((n) => ({ id: 'compose:' + n, name: n, size: rnd(0.2, 2) * GB, error: null, file: true })),
      vms: [{ name: 'Home Assistant OS', size: 9.6 * GB, error: null, mode: 'live' }] })) };
  function sysInfo(id) {
    const r = sysLive[id]; if (!r) return null;
    const f = Math.min(1, (Date.now() - r.started) / r.dur), done = Math.floor(f * r.total);
    if (f >= 1 || r.cancelled) {
      const j = sysJobs.find((x) => x.id === id);
      const entry = { kind: 'backup', scheduled: false, started: r.started, ended: Date.now(), state: r.cancelled ? 'cancelled' : 'ok', stamp: '', size: r.cancelled ? 0 : rnd(20, 45) * GB, items: r.total, errors: 0, error: null };
      sysLogs[id] = r.lines.concat(r.names.slice(0, done || r.total).map((n) => ({ time: new Date().toISOString(), level: 'info', text: n + ': done' })), [{ time: new Date().toISOString(), level: r.cancelled ? 'error' : 'info', text: r.cancelled ? 'Stopped.' : 'Done.' }]);
      if (j) { j.history = [entry, ...j.history].slice(0, 20); j.lastRun = entry; if (!r.cancelled) (sysRuns[id] = sysRuns[id] || []).unshift({ stamp: new Date().toISOString().slice(0, 10) + '_nu', created: Date.now(), size: entry.size, errors: [],
        apps: j.apps.map((a) => ({ id: a, name: a.split(':')[1], size: rnd(0.2, 6) * GB, error: null, file: true })), vms: j.vms.map((v) => ({ name: v, size: 9.6 * GB, error: null, mode: j.vmMode })) }); }
      delete sysLive[id];
      return null;
    }
    const part = (f * r.total) % 1, remote = (sysJobs.find((x) => x.id === id) || {}).target === 'remote';
    return { kind: 'backup', started: r.started, current: r.names[done] || null, phase: remote && part > 0.6 ? 'upload' : null, done, total: r.total,
      percent: Math.round((remote ? (part > 0.6 ? (part - 0.6) / 0.4 : part / 0.6) : part) * 100) };
  }
  const sysPublic = (j) => ({ ...copy(j), where: sysWhere(j), peerName: j.peer ? peerName(j.peer) : null, next: bkNext(j.schedule, j.lastScheduled || j.created), running: sysInfo(j.id) });
  function sysValidate(b, current) {
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) throw err('Give the task a name, e.g. Apps and Home Assistant.');
    const target = b.target === 'remote' ? 'remote' : b.target === 'peer' ? 'peer' : 'folder';
    let dest = null, remote = null, remotePath = '', peer = null;
    if (target === 'peer') {
      peer = String(b.peer || '');
      if (!demoPeers.some((p) => p.id === peer)) throw err('Choose the server to back up to. Link it first on the Servers page.');
    } else if (target === 'folder') {
      dest = String(b.dest || '').trim().replace(/(.)\/+$/, '$1');
      if (!dest.startsWith('/') || !bkFolders().some((r) => dest === r || dest.startsWith(r + '/'))) throw err('Choose a folder on one of your pools, e.g. /tank/photos.');
      if (pools.some((p) => '/' + p.name === dest)) throw err('Choose a folder of its own to store in, e.g. /tank/backups/google-drive, not the whole pool.');
    } else {
      remote = String(b.remote || '');
      if (!bkRemotes.some((r) => r.name === remote)) throw err('Choose a connection. Create one first under Connections.');
      remotePath = String(b.remotePath || '').trim().replace(/\/{2,}/g, '/').replace(/(.)\/+$/, '$1');
      if (remotePath.split('/').some((x) => x === '..' || x === '.')) throw err('That destination folder isn\'t possible. Use plain folder names, separated by /.');
    }
    const encrypt = target === 'peer' ? false : current ? !!current.encrypt : !!b.encrypt;
    if (encrypt && !current && String(b.password || '').length < 10) throw err('Choose an encryption password of at least 10 characters.');
    const a = [...new Set(Array.isArray(b.apps) ? b.apps : [])], v = [...new Set(Array.isArray(b.vms) ? b.vms : [])];
    if (!a.length && !v.length) throw err('Choose at least one app or VM.');
    const s = b.schedule || {};
    return { name, target, dest, remote, remotePath, peer, encrypt, apps: a, vms: v, stopApps: b.stopApps !== false, vmMode: b.vmMode === 'shutdown' ? 'shutdown' : 'live', keep: Math.min(365, Math.max(1, Math.round(Number(b.keep) || 7))),
      schedule: { every: ['manual', 'hourly', 'daily', 'weekly'].includes(s.every) ? s.every : 'manual', time: /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time || '') ? s.time : '02:00', day: Number(s.day) >= 0 && Number(s.day) <= 6 ? Number(s.day) : 0 } };
  }
  function sysRoute(method, path, body) {
    if (path === '/api/sysbackups' && method === 'GET') {
      return { jobs: sysJobs.map(sysPublic), apps: sysUnits(), vms: vms.map((v) => ({ name: v.name, state: v.state })), folders: bkFolders(), defaultDest: '/tank/backups/system',
        remotes: bkRemotes.map((r) => ({ name: r.name, label: BK_PROVIDERS[r.type].label, detail: r.detail })), peers: demoPeers.map((p) => ({ id: p.id, name: p.name })) };
    }
    if (path === '/api/sysbackups' && method === 'POST') {
      const j = { id: Math.random().toString(16).slice(2, 10).padEnd(8, '0'), ...sysValidate(body), created: Date.now(), lastScheduled: Date.now(), lastRun: null, history: [] };
      sysJobs.push(j); return sysPublic(j);
    }
    const m = path.match(/^\/api\/sysbackups\/([0-9a-f]{8})(?:\/(run|stop|log|runs|restore))?$/);
    if (!m) return undefined;
    const j = sysJobs.find((x) => x.id === m[1]); if (!j) throw err('This task doesn\'t exist (anymore).', 404);
    const act = m[2];
    if (!act && method === 'POST') { if (sysInfo(j.id)) throw err('This task is running now. Stop it first, or wait until it is done.', 409); Object.assign(j, sysValidate(body, j)); return sysPublic(j); }
    if (!act && method === 'DELETE') { if (sysInfo(j.id)) throw err('This task is running now. Stop it first, or wait until it is done.', 409); sysJobs.splice(sysJobs.indexOf(j), 1); return { removed: j.id }; }
    if (act === 'log') { const r = sysInfo(j.id); return { running: r, lines: copy(r ? sysLive[j.id].lines : sysLogs[j.id] || []), last: j.history[0] || null }; }
    if (act === 'runs') return { dest: sysWhere(j), runs: copy(sysRuns[j.id] || []) };
    if (act === 'run') {
      if (sysInfo(j.id)) throw err('This task is already running.', 409);
      const names = [...j.apps.map((a) => a.split(':')[1]), ...j.vms];
      sysLive[j.id] = { started: Date.now(), dur: 9000 + names.length * 2500, total: names.length, names, cancelled: false,
        lines: [{ time: new Date().toISOString(), level: 'info', text: 'To ' + sysWhere(j) }].concat(j.encrypt ? [{ time: new Date().toISOString(), level: 'info', text: 'Everything is encrypted before it is stored.' }] : []) };
      return { started: true };
    }
    if (act === 'stop') { if (!sysInfo(j.id)) throw err('This task isn\'t running.', 409); sysLive[j.id].cancelled = true; return { stopping: true }; }
    if (act === 'restore') {
      if (body.vm) { const v = vms.find((x) => x.name === body.vm); if (v && v.state !== 'SHUTOFF') throw err('Turn ' + body.vm + ' off first. Then you can restore the backup.', 409); if ((vmSnaps[body.vm] || []).length) throw err(body.vm + ' has snapshots. Remove them first: the backup disks don\'t fit in that chain.', 409); return { restored: body.vm, moved: [] }; }
      if (body.app) return { restored: body.app.split(':')[1], moved: [] };
      throw err('Choose an app or VM to restore.');
    }
    return undefined;
  }

  /* ---- Servers: other MajaOS servers (lib/peers.js) and backups to them (lib/peerbackup.js) */
  const demoPeerStatus = (name, extra = {}) => ({
    id: 'x', name, version: '0.1.0', build: null, os: 'Debian GNU/Linux 13 (trixie)', uptime: 12 * 86400 + 3 * 3600,
    cpu: { percent: Math.round(rnd(3, 14)), threads: 8, brand: 'Intel Core i3-12100' }, memory: { total: 16 * GB, available: 9.6 * GB },
    storage: { health: 'ONLINE', total: 8 * TB, used: 2.9 * TB, list: [{ name: 'backup', health: 'ONLINE', used: 2.9 * TB, total: 8 * TB }], alerts: 0 },
    gpu: null, apps: { total: 4, running: 4, updates: 1 }, vms: { total: 0, running: 0 }, backups: { tasks: 1, running: 0, failed: 0, last: Date.now() - 5 * HOUR },
    space: { quota: 1 * TB, used: 312 * GB, free: 688 * GB, zfs: true, pool: 'backup' }, ...extra,
  });
  const demoPeers = [
    { id: '7a1c2e3d4f5a6b7c', name: 'Freddy-2', address: 'https://192.168.1.31', folder: 'freddy-2', paired: Date.now() - 40 * 86400000, lastSeen: Date.now() - 60000, fingerprint: 'ab'.repeat(32) },
    { id: '1b2c3d4e5f6a7b8c', name: 'oud-nas', address: 'https://192.168.1.40', folder: 'oud-nas', paired: Date.now() - 200 * 86400000, lastSeen: Date.now() - 6 * 86400000, fingerprint: 'cd'.repeat(32) },
  ];
  let demoIncomingPool = 'tank', demoPairCode = null;
  // The space reserved per linked server here (lib/peers.js setQuota), and what it keeps (encrypted tasks, raw datasets).
  const demoQuota = { '7a1c2e3d4f5a6b7c': 500 * GB };
  const demoKept = { '7a1c2e3d4f5a6b7c': { used: 214 * GB, encrypted: 2, encryptedSize: 168 * GB, datasets: [{ name: 'data_documents', used: 46 * GB, versions: 14 }] } };
  const demoIncomingList = () => demoPeers.map((p) => {
    const k = demoKept[p.id] || { used: 0, encrypted: 0, encryptedSize: 0, datasets: [] };
    return { id: p.id, name: p.name, folder: p.folder, used: k.used, quota: demoQuota[p.id] || 0, free: demoQuota[p.id] ? demoQuota[p.id] - k.used : 3 * TB, zfs: true,
      datasets: copy(k.datasets), folders: [], encrypted: k.encrypted, encryptedSize: k.encryptedSize };
  });
  // The key backups to other servers are encrypted with (lib/vault.js): a recovery key of 14 groups of four.
  let demoKey = 'MZXW-6YTB-OI6N-4ZDP-MFXG-K3TS-OBUW-I2LT-MVXG-SZLB-NB2W-Q4TN-OVSW-KZ3A';
  const demoFp = () => { let h = 0; for (const c of demoKey) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h.toString(16).toUpperCase().padStart(8, '0') + 'A1B2C3D4').match(/.{4}/g).join('-'); };
  const peerJobs = [
    { id: 'a1b2c3d4', name: 'Photos and documents to Freddy-2', peer: '7a1c2e3d4f5a6b7c', kind: 'zfs', datasets: ['tank/photos', 'tank/documents'], recursive: true, folders: [], keep: 14,
      schedule: { every: 'daily', time: '03:00', day: 0 }, created: Date.now() - 30 * 86400000, lastScheduled: Date.now() - 10 * HOUR, history: [] },
    { id: 'b2c3d4e5', name: 'Media to the old NAS', peer: '1b2c3d4e5f6a7b8c', kind: 'folders', datasets: [], recursive: false, folders: ['/tank/media/music'], keep: 7,
      schedule: { every: 'weekly', time: '04:00', day: 6 }, created: Date.now() - 90 * 86400000, lastScheduled: Date.now() - 6 * 86400000, history: [] },
  ];
  peerJobs[0].lastRun = { kind: 'backup', scheduled: true, started: Date.now() - 10 * HOUR, ended: Date.now() - 10 * HOUR + 4 * 60000, state: 'ok', size: 2.4 * GB, items: 2, errors: 0, error: null };
  peerJobs[1].lastRun = { kind: 'backup', scheduled: true, started: Date.now() - 6 * 86400000, ended: Date.now() - 6 * 86400000 + 20000, state: 'failed', size: 0, items: 1, errors: 1,
    error: '192.168.1.40 can\'t be reached. Check that it is on and in the same network.' };
  peerJobs.forEach((j) => { j.history = [j.lastRun]; });
  const peerLive = {}, peerLogs = {};
  const peerName = (id) => (demoPeers.find((p) => p.id === id) || {}).name || null;
  function peerInfo(id) {
    const r = peerLive[id];
    if (!r) return null;
    const f = (Date.now() - r.started) / r.dur;
    if (f >= 1 || r.cancelled) {
      const j = peerJobs.find((x) => x.id === id);
      const state = r.cancelled ? 'cancelled' : 'ok';
      r.lines.push({ time: new Date().toISOString(), level: 'info', text: r.kind === 'restore' ? 'Restored as ' + r.target + '.' : state === 'ok' ? 'Done.' : 'Stopped.' });
      const entry = { kind: r.kind, scheduled: false, started: r.started, ended: Date.now(), state, size: r.kind === 'restore' ? 0 : 1.3 * GB, items: r.total, errors: 0, error: null };
      if (j) { j.history = [entry, ...j.history].slice(0, 20); if (r.kind === 'backup') j.lastRun = entry; }
      peerLogs[id] = r.lines; delete peerLive[id];
      return null;
    }
    const done = Math.min(r.total - 1, Math.floor(f * r.total));
    if (r.kind === 'backup' && r.said !== done) { r.said = done; r.lines.push({ time: new Date().toISOString(), level: 'info', text: r.names[done] + ': encrypting and sending what changed since the last version' }); }
    return { kind: r.kind, started: r.started, current: r.names[done], done, total: r.total, percent: Math.round(f * 1000) / 10 };
  }
  const peerPublic = (j) => ({ ...copy(j), peerName: peerName(j.peer), peerGone: !peerName(j.peer), next: bkNext(j.schedule, j.lastScheduled || j.created), running: peerInfo(j.id) });
  function peerValidate(b) {
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) throw err('Give the task a name, e.g. Photos to Freddy.');
    if (!demoPeers.some((p) => p.id === b.peer)) throw err('Choose the server to back up to. Link it first on the Servers page.');
    const kind = b.kind === 'folders' ? 'folders' : 'zfs';
    const ds = [...new Set(Array.isArray(b.datasets) ? b.datasets : [])], fo = [...new Set((Array.isArray(b.folders) ? b.folders : []).map((x) => String(x).trim().replace(/(.)\/+$/, '$1')).filter(Boolean))];
    if (kind === 'zfs' && !ds.length) throw err('Choose at least one dataset.');
    if (kind === 'zfs') for (const d of ds) if (!datasets.some((x) => x.name === d) && !pools.some((p) => p.name === d)) throw err('The dataset ' + d + ' doesn\'t exist (anymore).');
    if (kind === 'folders' && !fo.length) throw err('Choose at least one folder.');
    if (kind === 'folders') for (const f of fo) if (!f.startsWith('/') || !bkFolders().some((r) => f === r || f.startsWith(r + '/'))) throw err('Choose a folder on one of your pools, e.g. /tank/photos.');
    const s = b.schedule || {};
    return { name, peer: b.peer, kind, datasets: kind === 'zfs' ? ds : [], recursive: kind === 'zfs' && !!b.recursive, folders: kind === 'folders' ? fo : [],
      keep: Math.min(365, Math.max(1, Math.round(Number(b.keep) || 14))),
      schedule: { every: ['manual', 'hourly', 'daily', 'weekly'].includes(s.every) ? s.every : 'manual', time: /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time || '') ? s.time : '03:00', day: Number(s.day) >= 0 && Number(s.day) <= 6 ? Number(s.day) : 0 } };
  }
  const demoStamp = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}00`; };
  function peerRoute(method, path, body) {
    const q = new URLSearchParams(path.split('?')[1] || ''); path = path.split('?')[0];
    if (path === '/api/peers' && method === 'GET') {
      const o = overview();
      return {
        id: '0f0e0d0c0b0a0908', name: 'Demo', https: true, fingerprint: 'ef'.repeat(32),
        self: { ...demoPeerStatus('Demo'), cpu: { percent: o.cpu.percent, threads: 16 }, memory: { total: o.memory.total, available: o.memory.total - o.memory.used },
          storage: { health: 'ONLINE', total: pools.reduce((a, p) => a + p.total, 0), used: pools.reduce((a, p) => a + p.used, 0), list: pools.map((p) => ({ name: p.name, health: p.health, used: p.used, total: p.total })), alerts: 0 },
          apps: { total: apps.length, running: apps.filter((a) => /^running$/i.test(a.state)).length, updates: apps.filter((a) => a.update === true).length },
          vms: { total: vms.length, running: vms.filter((v) => v.state === 'RUNNING').length }, uptime: o.uptime,
          backups: { tasks: peerJobs.length + sysJobs.length, running: peerJobs.filter((j) => peerInfo(j.id)).length, failed: peerJobs.filter((j) => j.lastRun && j.lastRun.state === 'failed').length, last: Date.now() - 8 * HOUR } },
        peers: demoPeers.map((p) => (p.name === 'oud-nas' ? { ...copy(p), online: false, error: '192.168.1.40 can\'t be reached. Check that it is on and in the same network.' }
          : { ...copy(p), online: true, status: demoPeerStatus(p.name) })),
        incoming: demoIncomingList(), incomingPool: demoIncomingPool, pools: pools.map((p) => ({ name: p.name, zfs: true, free: p.free })),
        key: { fingerprint: demoFp() },
      };
    }
    if (path === '/api/peers/key/show' && method === 'POST') return { key: demoKey, fingerprint: demoFp() };
    if (path === '/api/peers/key/use' && method === 'POST') {
      const k = String(body.key || '').toUpperCase().replace(/[\s-]+/g, '');
      if (k.length !== 56) throw err('A recovery key has 56 letters and digits (14 groups of four). Check what you typed.');
      if (!/^[A-Z2-7]+$/.test(k)) throw err('That isn\'t a recovery key. Check what you typed.');
      demoKey = k.match(/.{4}/g).join('-'); return { fingerprint: demoFp() };
    }
    if (path === '/api/peers/code' && method === 'POST') { demoPairCode = { code: 'K7QM-3XPD', expires: Date.now() + 15 * 60000, name: 'Demo' }; return copy(demoPairCode); }
    if (path === '/api/peers' && method === 'POST') {
      const addr = String(body.address || '').trim();
      if (!addr) throw err('Fill in the address of the other server, e.g. 192.168.1.20 or freddy.local.');
      if (String(body.code || '').replace(/[^A-Za-z0-9]/g, '').length !== 8) throw err('Type the pairing code the other server shows, like ABCD-EFGH.');
      const host = addr.replace(/^https?:\/\//, '').replace(/\/$/, '');
      const p = { id: Math.random().toString(16).slice(2, 10) + 'aa55aa55', name: host.split(/[.:]/)[0] === host.split('.')[0] && /\d/.test(host[0]) ? 'nas-' + host.split('.').pop().split(':')[0] : host.split('.')[0], address: 'https://' + host, folder: 'x', paired: Date.now(), lastSeen: Date.now(), fingerprint: '12'.repeat(32) };
      demoPeers.push(p); return { id: p.id, name: p.name, address: p.address };
    }
    if (path === '/api/peers/settings' && method === 'POST') { demoIncomingPool = String(body.incomingPool || ''); return { incomingPool: demoIncomingPool }; }
    let m = path.match(/^\/api\/peers\/incoming\/([^/]+)$/);
    if (m && method === 'DELETE') { const p = demoPeers.find((x) => x.folder === m[1]); if (!p || !demoKept[p.id]) throw err('There are no backups of that server here.', 404); delete demoKept[p.id]; return { removed: m[1] }; }
    m = path.match(/^\/api\/peers\/([a-f0-9]{16})\/(quota|adopt)$/);
    if (m && method === 'POST') {
      const p = demoPeers.find((x) => x.id === m[1]); if (!p) throw err('That server isn\'t linked.', 404);
      if (m[2] === 'adopt') {
        if (p.name === 'oud-nas') throw err('192.168.1.40 can\'t be reached. Check that it is on and in the same network.', 502);
        return { added: [], known: peerJobs.filter((j) => j.peer === p.id).length, otherKey: 0 };
      }
      const v = String(body.size == null ? '' : body.size).trim().replace(',', '.');
      let bytes = 0;
      if (v) {
        const q = v.match(/^(\d+(?:\.\d+)?)\s*(gb|g|tb|t)?$/i);
        if (!q) throw err('Type the space as a number of GB or TB, e.g. 500 GB or 2 TB.');
        bytes = Math.round(Number(q[1]) * (/^t/i.test(q[2] || 'g') ? TB : GB)); // the demo's GB and TB are 1024-based like the server's
        if (bytes < 10 * GB) throw err('Reserve at least 10 GB, or leave it empty for no limit.');
        const used = (demoKept[p.id] || {}).used || 0;
        if (bytes < used) throw err(`The backups of ${p.name} already use ${Math.ceil(used / GB)} GB. Reserve at least that much, or delete some of them first.`, 409);
        const pool = pools.find((x) => x.name === demoIncomingPool) || pools[0];
        if (bytes > pool.free + (demoQuota[p.id] || 0)) throw err(`There isn't that much free space on ${pool.name}.`, 409);
      }
      if (bytes) demoQuota[p.id] = bytes; else delete demoQuota[p.id];
      return { id: p.id, quota: bytes };
    }
    m = path.match(/^\/api\/peers\/([a-f0-9]{16})(\/address)?$/);
    if (m) {
      const p = demoPeers.find((x) => x.id === m[1]); if (!p) throw err('This server isn\'t linked (anymore).', 404);
      if (m[2] && method === 'POST') { p.address = 'https://' + String(body.address || '').replace(/^https?:\/\//, ''); return { id: p.id, address: p.address }; }
      if (!m[2] && method === 'DELETE') { demoPeers.splice(demoPeers.indexOf(p), 1); return { removed: p.name }; }
    }
    if (path === '/api/peer-backups' && method === 'GET') {
      return { jobs: peerJobs.map(peerPublic), datasets: [...pools.map((p) => ({ name: p.name, mountpoint: p.mountpoint, used: p.used })), ...datasets.map((d) => ({ name: d.name, mountpoint: d.mountpoint, used: d.used }))],
        folders: bkFolders(), peers: demoPeers.map((p) => ({ id: p.id, name: p.name })) };
    }
    if (path === '/api/peer-backups' && method === 'POST') {
      const j = { id: Math.random().toString(16).slice(2, 10).padEnd(8, '0'), ...peerValidate(body), created: Date.now(), history: [] };
      peerJobs.push(j); return peerPublic(j);
    }
    m = path.match(/^\/api\/peer-backups\/([0-9a-f]{8})(?:\/(run|stop|log|versions|restore))?$/);
    if (!m) return undefined;
    const j = peerJobs.find((x) => x.id === m[1]); if (!j) throw err('This task doesn\'t exist (anymore).', 404);
    const act = m[2];
    if (!act && method === 'POST') {
      if (peerInfo(j.id)) throw err('This task is running now. Wait until it is done.', 409);
      const c = peerValidate({ ...body, peer: body.peer || j.peer });
      if (c.peer !== j.peer || c.kind !== j.kind) throw err('Make a new task to back up to another server or something of another kind.', 409);
      Object.assign(j, c); return peerPublic(j);
    }
    if (!act && method === 'DELETE') {
      if (peerInfo(j.id)) throw err('This task is running now. Stop it first.', 409);
      if (q.get('there') === '1' && peerName(j.peer) === 'oud-nas') throw err('192.168.1.40 can\'t be reached. Check that it is on and in the same network.', 502);
      peerJobs.splice(peerJobs.indexOf(j), 1); return { removed: j.name, kept: q.get('there') !== '1' };
    }
    if (act === 'log') { const r = peerInfo(j.id); return { running: r, lines: copy(r ? peerLive[j.id].lines : peerLogs[j.id] || [{ time: new Date(j.lastRun.started).toISOString(), level: j.lastRun.state === 'failed' ? 'error' : 'info', text: j.lastRun.error || 'Done.' }]), last: j.history[0] || null }; }
    if (act === 'run') {
      if (peerInfo(j.id)) throw err('This task is already running.', 409);
      if (peerName(j.peer) === 'oud-nas') throw err('192.168.1.40 can\'t be reached. Check that it is on and in the same network.', 502);
      const names = j.kind === 'zfs' ? j.datasets : j.folders;
      peerLive[j.id] = { kind: 'backup', started: Date.now(), dur: 6000 + names.length * 3000, total: names.length, names, cancelled: false,
        lines: [{ time: new Date().toISOString(), level: 'info', text: 'To ' + peerName(j.peer) + ' (' + (demoPeers.find((p) => p.id === j.peer) || {}).address + '), encrypted on this server' }] };
      return { started: true };
    }
    if (act === 'stop') { if (!peerInfo(j.id)) throw err('This task isn\'t running.', 409); peerLive[j.id].cancelled = true; return { stopping: true }; }
    if (act === 'versions') {
      if (peerName(j.peer) === 'oud-nas') throw err('192.168.1.40 can\'t be reached. Check that it is on and in the same network.', 502);
      const vs = Array.from({ length: Math.min(j.keep, 6) }, (_, i) => ({ name: (j.kind === 'zfs' ? 'majaos-' + j.id + '-' : '') + demoStamp(Date.now() - (i + 0.4) * 86400000), created: Date.now() - (i + 0.4) * 86400000 }));
      if (j.kind === 'zfs') return { kind: 'zfs', datasets: j.datasets.map((d) => ({ name: d, used: (datasets.find((x) => x.name === d) || {}).used || 0, versions: copy(vs) })) };
      return { kind: 'folders', versions: vs, folders: j.folders.map((f) => ({ path: f, name: f.split('/').pop(), there: true })) };
    }
    if (act === 'restore') {
      if (peerInfo(j.id)) throw err('This task is running now. Wait until it is done.', 409);
      let target;
      if (j.kind === 'zfs') {
        if (!j.datasets.includes(body.dataset)) throw err('Choose a dataset of this task.');
        if (!pools.some((p) => p.name === body.pool)) throw err('Choose a ZFS pool to put the copy on.');
        target = body.pool + '/' + body.dataset.split('/').pop() + '-restored-' + demoStamp(Date.now()).replace('_', '-');
      } else {
        if (!j.folders.includes(body.folder)) throw err('Choose a folder of this task.');
        target = String(body.target || '').trim();
        if (!target.startsWith('/') || !bkFolders().some((r) => target.startsWith(r + '/'))) throw err('Choose a folder of its own to store in, e.g. /tank/backups/google-drive, not the whole pool.');
      }
      peerLive[j.id] = { kind: 'restore', started: Date.now(), dur: 7000, total: 1, names: [target], target, cancelled: false,
        lines: [{ time: new Date().toISOString(), level: 'info', text: (body.dataset || body.folder) + ' from ' + peerName(j.peer) + ' → ' + target }] };
      return { started: true, target };
    }
    return undefined;
  }

  /* ---- installation screen (public/install.html) */
  const instDisks = [
    { name: 'sda', model: 'Samsung SSD 870 EVO', size: 500 * GB, rotational: false, tran: 'sata', install: false },
    { name: 'sdb', model: 'WDC WD20EFRX-68EUZN0', size: 2 * TB, rotational: true, tran: 'sata', install: false },
    { name: 'sdc', model: 'SanDisk Ultra Fit', size: 32 * GB, rotational: false, tran: 'usb', install: true },
  ];
  // The same steps as iso/run-install.sh: the live system with MajaOS in it is copied to the disk and set up.
  const instSteps = [
    [8, 'Preparing the installation'],
    [14, 'Partitioning the disk'],
    [30, 'Copying MajaOS to the disk'],
    [55, 'Copying MajaOS to the disk'],
    [72, 'Setting up MajaOS'],
    [80, 'Installing the boot loader'],
    [100, 'MajaOS is installed. After the restart the address appears on the screen.'],
  ];
  let instJob = null;
  let instAccount = null; // the user name from the account step
  // The keyboards of lib/keyboard.js (LAYOUTS), for Settings > General and the installer's first screen.
  const KBD_LAYOUTS = [['us', 'English (US, QWERTY)'], ['us:intl', 'US international (QWERTY)'], ['gb', 'English (UK, QWERTY)'], ['be', 'Belgian (AZERTY)'],
    ['fr', 'French (AZERTY)'], ['de', 'German (QWERTZ)'], ['ch', 'Swiss (QWERTZ)'], ['nl', 'Dutch (QWERTY)'], ['es', 'Spanish (QWERTY)'],
    ['pt', 'Portuguese (QWERTY)'], ['it', 'Italian (QWERTY)'], ['pl', 'Polish (QWERTY)'], ['jp', 'Japanese']].map(([id, name]) => ({ id, name }));
  let demoKbd = 'us';
  const KBD_DEFAULTS = { en: 'us', nl: 'us', fr: 'fr', de: 'de', es: 'es', pt: 'pt', it: 'it', pl: 'pl', zh: 'us', ja: 'jp' };
  const kbdView = () => ({ layout: demoKbd, layouts: copy(KBD_LAYOUTS), defaults: copy(KBD_DEFAULTS), editable: true });
  function kbdSet(id) {
    if (!KBD_LAYOUTS.some((l) => l.id === id)) throw err('Choose one of the keyboards in the list.');
    demoKbd = id; return kbdView();
  }
  // The network step, like iso/serve.js: two cards, the first one with a cable and a DHCP address.
  const instCards = [
    { name: 'enp5s0', mac: 'a8:a1:59:3c:72:10', connected: true, address: '192.168.1.57/24', dynamic: true, gateway: '192.168.1.1', speed: 2500 },
    { name: 'enp6s0', mac: 'a8:a1:59:3c:72:11', connected: false, address: '', dynamic: false, gateway: '', speed: null },
  ];
  // install.html?cards=5 shows that many network cards, to see how the step looks with more of them.
  {
    const want = Math.min(8, Number((/[?&]cards=(\d+)/.exec(location.search) || [])[1]) || 0);
    for (let i = instCards.length; i < want; i++) {
      instCards.push({ name: `enp${5 + i}s0`, mac: `a8:a1:59:3c:72:${(16 + i).toString(16)}`, connected: i % 2 === 0,
        address: i % 2 === 0 ? `10.10.${i}.2/24` : '', dynamic: i % 2 === 0, gateway: '', speed: i % 2 === 0 ? 10000 : null });
    }
  }
  let instChosen = null, instNetSince = 0;
  // A cable in the second card a few seconds after the step opens, and its DHCP address a little later.
  function instCardsNow() {
    if (!instNetSince) instNetSince = Date.now();
    const el = Date.now() - instNetSince, list = copy(instCards);
    if (el > 8000) Object.assign(list[1], { connected: true, speed: 1000 });
    if (el > 12000) Object.assign(list[1], { address: '192.168.1.58/24', dynamic: true });
    return list;
  }
  // Like installer.validateCards: settings per card, a gateway on at most one card, DHCP or a gateway somewhere.
  function instNetSet(body) {
    const now = instCardsNow(), list = Array.isArray(body.cards) ? body.cards : [];
    const v4 = (ip) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(ip) && ip.split('.').every((o) => Number(o) <= 255);
    const bad = (msg, card) => { const e = err(msg); e.card = card; return e; };
    const out = list.map((raw) => {
      const card = now.find((c) => c.name === raw.interface);
      if (!card) throw err('Choose one of the server\'s network cards.');
      const c = { interface: card.name, mode: ['static', 'off'].includes(raw.mode) ? raw.mode : 'dhcp', address: '', gateway: '', dns: [] };
      if (c.mode !== 'static') return c;
      const [ip, prefix] = String(raw.address || '').trim().split('/');
      if (!v4(ip) || !(Number(prefix) >= 8 && Number(prefix) <= 32)) throw bad('Fill in the IP address with the netmask length, e.g. 192.168.1.10/24.', c.interface);
      c.address = ip + '/' + Number(prefix); c.gateway = String(raw.gateway || '').trim();
      if (c.gateway && !v4(c.gateway)) throw bad('Fill in the gateway, usually your router\'s address (e.g. 192.168.1.1).', c.interface);
      c.dns = String(raw.dns || '').split(/[\s,]+/).filter(Boolean);
      if (c.dns.some((d) => !v4(d))) throw bad('Fill in valid DNS addresses, separated by spaces.', c.interface);
      if (c.gateway && !c.dns.length) throw bad('Fill in at least one DNS server, e.g. your router or 1.1.1.1.', c.interface);
      return c;
    });
    const gws = out.filter((c) => c.gateway);
    if (gws.length > 1) throw bad('Only one network card can have a gateway. Leave it empty on the others.', gws[1].interface);
    if (!out.some((c) => c.mode === 'dhcp' || c.gateway)) throw bad('One network card needs DHCP or a gateway, otherwise there is no internet.', out[0] && out[0].interface);
    instChosen = out;
    // Internet when a card with a cable has DHCP, or the card with the gateway has a cable.
    const online = out.some((c) => (c.mode === 'dhcp' || c.gateway) && now.find((x) => x.name === c.interface).connected);
    return { online, cards: now, dns: ['192.168.1.1'], chosen: copy(out) };
  }
  function instProgress() {
    if (!instJob) return { state: 'idle', percent: 0, message: '', log: '' };
    if (instJob.failed) return { state: 'failed', percent: instJob.percent, message: instJob.message, log: instJob.log };
    const i = Math.min(instSteps.length - 1, Math.floor((Date.now() - instJob.start) / 900));
    const step = instSteps[i];
    const done = i === instSteps.length - 1 && Date.now() - instJob.start > 900 * instSteps.length;
    return { state: done ? 'done' : 'running', percent: step[0], message: step[1], log: instJob.log };
  }

  let demoLinks = [];
  function demoRemote() {
    try { return JSON.parse(localStorage.getItem('tb-remote') || '') || { mode: 'off' }; } catch (e) { return { mode: 'off' }; }
  }
  function demoRemoteSave(st) { try { localStorage.setItem('tb-remote', JSON.stringify(st)); } catch (e) { /* private window */ } }
  function demoRemoteView() {
    const st = { mode: 'off', url: '', address: '', hasToken: false, ...demoRemote() };
    return { installed: true, running: st.mode === 'quick' || st.mode === 'token', mode: st.mode, url: st.mode === 'off' ? '' : (st.url || ''), address: st.address || '', hasToken: !!st.hasToken };
  }
  function demoLinkUrl(row) {
    const remote = demoRemoteView();
    const p = '/s/' + row.token;
    return { id: row.id, name: row.name, dir: row.dir, place: row.place, rel: row.rel, created: row.created, expires: row.expires, path: p, url: remote.url ? remote.url + p : null };
  }
  function demoLinkCreate(body) {
    const days = Number(body.days);
    if (days !== 0 && ![1, 7, 30].includes(days)) throw err('Choose how long the link works.');
    const w = filesWalk(body.place, body.path || '');
    if (demoLinks.length >= 100) throw err('Remove a shared link first. You can have 100.', 409);
    const row = {
      id: Math.random().toString(16).slice(2, 10).padEnd(8, '0'),
      token: (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + 'link').slice(0, 24),
      name: w.parts.length ? w.parts[w.parts.length - 1] : String(body.place || 'file'), dir: w.node.type === 'dir',
      place: body.place, rel: w.parts.join('/'), created: Date.now(), expires: days === 0 ? null : Date.now() + days * 86400000,
    };
    demoLinks.push(row);
    return demoLinkUrl(row);
  }
  function demoRemoteSet(body) {
    const cur = { mode: 'off', url: '', address: '', hasToken: false, ...demoRemote() };
    if (body.mode === 'off') { demoRemoteSave({ ...cur, mode: 'off', url: '' }); return demoRemoteView(); }
    if (body.mode === 'quick') { demoRemoteSave({ ...cur, mode: 'quick', url: 'https://demo.trycloudflare.com' }); return demoRemoteView(); }
    if (body.mode === 'token') {
      let origin = String(body.address || '').trim();
      if (!origin) throw err('Type an address like https://home.example.com.');
      try { if (!/^https?:\/\//i.test(origin)) origin = 'https://' + origin; origin = new URL(origin).origin; }
      catch (e) { throw err('Type an address like https://home.example.com.'); }
      const token = String(body.token || '').trim();
      if (!token && !cur.hasToken) throw err('Paste the tunnel token from Cloudflare.');
      if (token && !/^[A-Za-z0-9+/=_.-]{20,8000}$/.test(token)) throw err('Paste the tunnel token from Cloudflare.');
      demoRemoteSave({ mode: 'token', url: origin, address: origin, hasToken: true });
      return demoRemoteView();
    }
    if (body.mode === 'proxy') {
      let origin = String(body.address || '').trim();
      try {
        if (!origin) throw new Error();
        if (!/^https?:\/\//i.test(origin)) origin = 'https://' + origin;
        const u = new URL(origin);
        if (u.pathname !== '/' || u.search || u.hash || u.username) throw new Error();
        origin = u.origin;
      } catch (e) { throw err('Type an address like https://home.example.com.'); }
      demoRemoteSave({ ...cur, mode: 'proxy', url: origin, address: origin });
      return demoRemoteView();
    }
    throw err('Choose a temporary address, a fixed address or your own proxy.');
  }

  // Settings → Logs (lib/activity.js): sample activity and system logs, the same shapes as /api/activity and /api/logs/system.
  const demoActivityList = (() => {
    const now = Date.now(), m = 60000, h = 60 * m;
    const e = (ago, who, via, kind, action, target, extra = {}) => ({ at: now - ago, who, via, kind, action, target, ok: true, ip: via === 'smb' ? '192.168.1.42' : '192.168.1.20', ...extra });
    return [
      e(3 * m, 'lennert', 'web', 'apps', 'Restarted an app', 'jellyfin'),
      e(9 * m, 'emma', 'smb', 'files', 'Saved a file', 'documents/Belastingen 2025.pdf'),
      e(11 * m, 'emma', 'smb', 'files', 'Made a folder', 'documents/Huis'),
      e(14 * m, 'emma', 'smb', 'files', 'Renamed or moved', 'documents/scan001.pdf → documents/Huis/Verzekering.pdf'),
      e(26 * m, 'lennert', 'web', 'files', 'Uploaded a file', 'media/Films/Vakantie 2025.mp4'),
      e(41 * m, 'lennert', 'ai', 'apps', 'Stopped an app', 'qbittorrent'),
      e(52 * m, 'noah', 'smb', 'files', 'Deleted', 'photos/IMG_2041.HEIC'),
      e(58 * m, 'noah', 'web', 'signin', 'Signed in', ''),
      e(61 * m, 'noah', 'web', 'signin', 'Sign-in failed', '', { ok: false, error: 'Wrong password' }),
      e(2 * h, 'lennert', 'web', 'shares', 'Changed a shared folder', 'documents'),
      e(3 * h, 'lennert', 'mcp', 'vms', 'Took a snapshot', 'homeassistant'),
      e(5 * h, 'lennert', 'web', 'settings', 'Changed the UPS', ''),
      e(7 * h, 'emma', 'web', 'files', 'Downloaded', 'photos/2024/Zomer.zip'),
      e(20 * h, 'lennert', 'web', 'system', 'Ran a command on the server', 'zpool status'),
      e(23 * h, 'lennert', 'web', 'apps', 'Updated an app', 'immich'),
      e(26 * h, 'lennert', 'web', 'storage', 'Started a pool check', 'tank'),
      e(27 * h, 'lennert', 'web', 'signin', 'Signed in', ''),
      e(30 * h, 'emma', 'smb', 'files', 'Saved a file', 'documents/Recepten.docx'),
    ];
  })();
  function demoActivity(path) {
    const q = new URL(path, 'http://demo.local').searchParams;
    const who = q.get('who') || '', kind = q.get('kind') || '', via = q.get('via') || '', needle = (q.get('q') || '').toLowerCase(), before = Number(q.get('before')) || 0;
    const entries = demoActivityList.filter((e) => (!who || e.who === who) && (!kind || e.kind === kind) && (!via || e.via === via) && (!before || e.at < before)
      && (!needle || `${e.action} ${e.target} ${e.who}`.toLowerCase().includes(needle)));
    return { entries, more: false, people: [...new Set(demoActivityList.map((e) => e.who))].sort(), kinds: ['signin', 'files', 'apps', 'vms', 'storage', 'shares', 'users', 'backup', 'network', 'settings', 'system', 'ai', 'other'] };
  }
  function demoSystemLog(path) {
    const q = new URL(path, 'http://demo.local').searchParams;
    const source = q.get('source') || 'majaos', level = q.get('level') || 'all', needle = (q.get('q') || '').toLowerCase();
    const now = Date.now(), s = 1000;
    const lines = {
      majaos: [['majaos', 'info', 'MajaOS listens on http://0.0.0.0:80 and https://0.0.0.0:443'], ['majaos', 'info', 'UPS: the driver now reads the power every 5 s.'], ['majaos', 'warning', 'Checking for updates: GitHub answered 403 (rate limit), trying again later.'], ['majaos', 'info', 'A command ran through the terminal from 192.168.1.20.']],
      docker: [['docker', 'info', 'Container jellyfin restarted'], ['containerd', 'info', 'shim disconnected id=4f2a…'], ['docker', 'warning', 'Health check for container immich_server exceeded timeout']],
      samba: [['smbd', 'info', 'smbd version 4.22.3-Debian started.'], ['smbd_audit', 'info', 'emma|192.168.1.42|documents|openat|ok|w|Belastingen 2025.pdf']],
      vms: [['libvirtd', 'info', 'Domain homeassistant started'], ['virtqemud', 'warning', 'cannot get CPU stats: guest agent not responding']],
      zfs: [['zfs-zed', 'info', 'eid=42 class=scrub_finish pool=\'tank\''], ['zfs-zed', 'info', 'eid=41 class=scrub_start pool=\'tank\'']],
      ups: [['nut-server', 'info', 'Connected to UPS [ups]: usbhid-ups-ups'], ['nut-monitor', 'warning', 'UPS ups@localhost on battery'], ['nut-monitor', 'info', 'UPS ups@localhost on line power']],
      network: [['networking', 'info', 'Raising network interfaces…'], ['dhcpcd', 'info', 'enp5s0: leased 192.168.1.10 for 86400 seconds']],
      ssh: [['ssh', 'info', 'Server listening on 0.0.0.0 port 22.']],
      updates: [['unattended-upgrades', 'info', 'Packages that were upgraded: openssl libssl3t64'], ['apt-daily', 'info', 'Finished apt-daily.service']],
      kernel: [['kernel', 'info', 'r8169 0000:05:00.0 enp5s0: Link is Up - 2.5Gbps/Full'], ['kernel', 'error', 'ata3.00: failed command: READ FPDMA QUEUED'], ['kernel', 'warning', 'nvidia: module verification failed: signature and/or required key missing']],
    };
    const pick = source === 'all' ? Object.values(lines).flat() : lines[source] || [];
    const min = { all: 0, info: 0, warning: 1, error: 2 }[level] || 0, rank = { info: 0, warning: 1, error: 2 };
    const entries = pick.map(([unit, lv, text], i) => ({ at: now - (i * 7 + 1) * 60 * s, unit, level: lv, text }))
      .filter((e) => rank[e.level] >= min && (!needle || e.text.toLowerCase().includes(needle)));
    return { source, level, sources: Object.keys(lines).concat('all'), entries, more: false };
  }
  async function get(path) {
    await wait(rnd(120, 300));
    { const r = path.includes('/snapshots') ? snapRoute('GET', path) : path.startsWith('/api/sysbackups') ? sysRoute('GET', path) : undefined; if (r !== undefined) return r; }
    if (/^\/api\/(peers|peer-backups)(\/|\?|$)/.test(path)) { await wait(rnd(150, 450)); const r = peerRoute('GET', path); if (r !== undefined) return r; }
    userGate('GET', path);
    if (path === '/api/config') return { account: demoWho.name || acct.user, role: demoWho.role, demo: true, needsLogin: false, ollama: demoAiCfg().provider === 'ollama', language: demoLang(), clock: demoClock(), experience: demoExperience(), port: demoWebPort(), onboarding: !onbDone(), setup: !onbDone(), loginUser: true, serverIp: '192.168.1.10' };
    if (path === '/api/remote') return demoRemoteView();
    if (path === '/api/share-links') return { links: demoLinks.filter((row) => !row.expires || row.expires > Date.now()).map(demoLinkUrl) };
    if (path === '/api/install/disks') return copy(instDisks);
    if (path === '/api/keyboard') return kbdView();
    if (path === '/api/install/progress') return instProgress();
    if (path === '/api/install/network') return { cards: instCardsNow(), online: true, dns: ['192.168.1.1'], chosen: copy(instChosen) };
    if (path === '/api/storage-paths') return spGet();
    if (path === '/api/spindown') { await wait(rnd(150, 350)); return sdGet(); }
    if (path === '/api/backup' || path === '/api/backup?brief=1') return bkGet(path.endsWith('brief=1'));
    const bkb = path.match(/^\/api\/backup\/remotes\/([^/]+)\/browse\?path=(.*)$/);
    if (bkb) { await wait(rnd(300, 700)); return bkBrowse(decodeURIComponent(bkb[1]), decodeURIComponent(bkb[2])); }
    const bkl = path.match(/^\/api\/backup\/jobs\/([0-9a-f]{8})\/log$/);
    if (bkl) {
      if (!bkJobs.some((j) => j.id === bkl[1])) throw err('This task doesn\'t exist (anymore).', 404);
      const running = bkInfo(bkl[1]), j = bkJobs.find((x) => x.id === bkl[1]);
      const t0 = new Date().toISOString(), live = bkLive[bkl[1]];
      const lines = running ? live.lines.concat(Array.from({ length: Math.min(12, running.files) }, (_, i) => ({ time: t0, level: live.dryRun ? 'notice' : 'info', text: `2026/IMG_${4100 + i}.HEIC: ${live.dryRun ? 'Skipped copy as --dry-run is set' : 'Copied (new)'}` })))
        : bkLogs[bkl[1]] || [];
      return { running, lines: copy(lines), last: (j.history || [])[0] || null };
    }
    if (path === '/api/storage-paths/migration') return { migration: spMigration() };
    if (path === '/api/settings') return { language: demoLang(), clock: demoClock(), experience: demoExperience(), port: demoWebPort(), ...demoSecurity, autoRebuild: demoAutoRebuild, sshState: demoSshState() };
    // HTTPS with the server's own certificate (lib/tls.js). The demo has none to download.
    if (path === '/api/tls') {
      return { enabled: demoSecurity.https !== false, port: demoSecurity.https !== false ? 443 : 0, listening: demoSecurity.https !== false, kind: 'own',
        names: ['localhost', 'demo', 'demo.local', '127.0.0.1', '192.168.1.10'], expires: new Date(Date.now() + 380 * 864e5).toISOString(),
        caFingerprint: '6D:CE:C0:A0:7B:0E:D7:79:57:5F:1E:AE:D9:21:14:10:2A:74:8D:75:4E:1B:12:90:65:49:67:5E:A2:7F:EE:AB', caExpires: new Date(Date.now() + 3650 * 864e5).toISOString() };
    }
    if (path === '/api/mcp') return { user: acct.user, passwordEnabled: true, terminal: !!demoSecurity.terminal, enabled: demoSecurity.mcp !== false, publicUrl: demoRemoteView().url };
    if (path === '/api/datetime') return dtGet();
    if (path === '/api/update') return updGet();
    if (path === '/api/onboarding') return onbGet();
    if (path === '/api/update/progress') return updProgress();
    if (path === '/api/system-updates') { await wait(rnd(300, 700)); return debStatus(); }
    if (path === '/api/system-updates/progress') return debProgress();
    if (path === '/api/mfa') { const m = ownMfa(); return { enabled: m.enabled, since: m.since, recoveryLeft: m.recovery.length, available: true, demoPassword: DEMO_PW, passwordChanged: demoWho.role === 'owner' ? onb.passwordChanged : demoAccounts[demoWho.name].changed, required: demoWho.role !== 'owner' && !!demoAccounts[demoWho.name].mfaRequired }; }
    if (path === '/api/about') return demoAbout();
    if (path === '/api/hardware') return { pci: PCI.map((d) => ({ ...copy(d), driver: d.kind === 'Display' && !nvidia.loaded ? null : d.driver })),
      usb: USB.map((d) => ({ ...copy(d), drivers: d.vendor === '0781' ? ['usb-storage'] : d.vendor === '10c4' ? ['cp210x'] : ['cdc_acm'] })), iommu: true };
    if (path === '/api/network') { tickNet(); return copy(net); }
    if (path === '/api/docker-networks') return dnetList();
    if (path === '/api/docker-networks/lan') { // like lanInfo() in lib/dockernet.js
      await wait(rnd(300, 700));
      const lan = dnets.find((n) => /^(macvlan|ipvlan)$/.test(n.driver));
      return { choice: '@lan', network: lan ? lan.name : null, home: { name: 'br0', kind: 'bridge', address: '192.168.1.10', subnet: '192.168.1.0/24', gateway: '192.168.1.1' },
        ipRange: lan ? lan.ipRange : '192.168.1.224/27', range: dAppRange(), suggestion: dFreeLanIp() };
    }
    if (path === '/api/layout') return copy(layout);
    if (path === '/api/shortcuts') return shortcuts.map(cutPublic);
    if (path === '/api/shares') return sharesGet();
    if (path.startsWith('/api/files/locate?')) return filesLocate(new URL(path, 'http://demo.local').searchParams.get('path'));
    { const q = parseFilesApi(path); if (q) { if (q.text) return filesText(q); if (q.dl || q.zip) throw err('Choose a file to download.', 400); return filesList(q); } }
    if (path === '/api/overview') return overview();
    if (path === '/api/apps') {
      const upd = updStates();
      const netOf = (a) => (DEMO_HOST.has(a.name) ? { name: 'host', kind: 'host', ip: null }
        : appNet[a.name] && !/_default$/.test(appNet[a.name].net) ? { name: appNet[a.name].net, kind: appNet[a.name].net === 'lan' ? 'own' : 'custom', ip: appNet[a.name].ip || null, more: 0 }
        : { name: (a.compose || a.name) + '_default', kind: 'bridge', ip: '172.18.0.' + (2 + apps.indexOf(a)), more: 0 });
      return apps.map((a) => { const o = appOvr[a.name] || {}; return { ...copy(a), network: netOf(a), webui: o.webui ? resolvePorts(o.webui, a.ports) : a.webui, icon: o.icon || a.icon, remote: o.remote || null, updateJob: upd[a.name] || null }; });
    }
    const ms = path.match(/^\/api\/apps\/([^/]+)\/settings$/);
    if (ms) {
      const a = findApp(ms[1]), o = appOvr[a.name] || {};
      return { name: a.name, image: a.image, ports: copy(a.ports), restartPolicy: a.autoStart ? 'unless-stopped' : 'no', autoStart: a.autoStart,
        webui: o.webui || '', webuiDefault: '', webuiAuto: a.webui, icon: o.icon || '', iconDefault: a.icon || '', label: o.label || '', remote: o.remote || '',
        compose: a.compose ? { project: a.compose, files: ['/opt/stacks/' + a.compose + '/compose.yaml'], file: '/opt/stacks/' + a.compose + '/compose.yaml',
          workingDir: '/opt/stacks/' + a.compose, editable: true, service: a.name, text: composeText[a.compose] || demoCompose(a), form: demoForm(a),
          dockerNetworks: dnets.filter((n) => !n.builtin).map((n) => ({ name: n.name, driver: n.driver, subnet: n.subnet })).sort((x, y) => x.name.localeCompare(y.name)) } : null };
    }
    let m = path.match(/^\/api\/apps\/([^/]+)\/logs/);
    if (m) { const a = apps.find((x) => x.id === decodeURIComponent(m[1])); return a ? logLines(a.name) : []; }
    if (path === '/api/vms') return vms.map(vmOut).sort((a, b) => a.name.localeCompare(b.name));
    { const wm = path.match(/^\/api\/vm-install\/([^/]+)$/); if (wm) { const j = winJob(decodeURIComponent(wm[1])); if (!j) throw err('There is no installation for ' + decodeURIComponent(wm[1]) + '.', 404); return j; } }
    if (path === '/api/virt') return demoVirt;
    if (path === '/api/vm-options') return vmOptions();
    if (path === '/api/jobs') return demoJobs();
    if (path.startsWith('/api/jobs/history')) return demoHistory(path);
    if (path.startsWith('/api/vm-media/catalog')) {
      await wait(rnd(300, 700));
      const os = new URLSearchParams(path.split('?')[1] || '').get('os') || '';
      if (!ISO_DEMO[os]) throw err('MajaOS can\'t download ' + os + ' by itself. Upload the ISO instead.');
      return { os, versions: copy(ISO_DEMO[os]) };
    }
    if (path === '/api/vm-media/jobs') return { jobs: Object.keys(vmJobs).map(vmJobOut) };
    if (/^\/api\/vm-media\/jobs\/[0-9a-f]{12}$/.test(path)) return vmJobOut(path.split('/').pop());
    if (path.startsWith('/api/folders')) {
      const d = (new URLSearchParams(path.split('?')[1] || '').get('path') || '').replace(/\/+$/, '');
      if (!d) return { path: null, dirs: bkFolders() };
      return { path: d, dirs: ((vmTree[d] && vmTree[d].dirs) || []).map((n) => d + '/' + n) };
    }
    if (path.startsWith('/api/vm-media/browse')) { await wait(rnd(80, 200)); return vmBrowse(new URLSearchParams(path.split('?')[1] || '').get('path') || ''); }
    if (path === '/api/vm-networks') return vmNetList();
    m = path.match(/^\/api\/vms\/([^/]+)$/);
    if (m) {
      const v = findVm(m[1]);
      const i = vms.indexOf(v), s = slug(v.name);
      const h = hwOf(v);
      const dks = v.disks || [{ target: 'vda', size: v.diskGb * GB }];
      return { ...vmOut(v), firmware: h.firmware || 'uefi', tpm: h.tpm === undefined ? /windows/i.test(v.name) : !!h.tpm, vnc: { port: isOn(v) ? 5900 + i : null, password: VNC_PW[v.name] || 'Demo1234' },
        disks: dks.map((k, n) => ({ target: k.target, bus: k.target.startsWith('vd') ? 'virtio' : 'sata', format: 'qcow2',
          source: k.file || '/tank/vms/' + s + '/' + s + (n ? '-' + (n + 1) : '') + '.qcow2', size: k.size, used: k.size * (n ? 0.02 : 0.31) })),
        cdroms: h.cdrom ? [h.cdrom] : [], cdromDrive: !!h.cdrom || v.name === 'Windows 11',
        nics: copy(h.nics), boot: h.boot, hostdevs: [...h.hostdevs], cpuPins: [...h.cpuPins], clipboard: !!h.clipboard,
        secureBoot: (h.firmware || 'uefi') === 'bios' ? null : h.secureBoot === undefined ? /windows/i.test(v.name) : h.secureBoot };
    }
    if (path === '/api/store' || path === '/api/store?refresh=1') {
      if (path.endsWith('refresh=1')) await wait(900);
      const used = new Set(store.flatMap((a) => a.categories));
      return { updated: Date.now() - 86400000, fetched: Date.now(), error: null, source: 'Unraid Community Apps (demo: 16 examples)', count: store.length,
        categories: Object.entries(CATS_NL).filter(([k]) => used.has(k)).map(([id, name]) => ({ id, name })),
        apps: store.map((a) => ({ id: a.id, name: a.name, image: a.image, icon: a.icon, summary: a.summary, categories: a.categories, maintainer: a.maintainer,
          popularity: a.popularity, featured: a.featured, official: a.official, beta: a.beta, installed: storeInstalled(a) })) };
    }
    m = path.match(/^\/api\/store\/apps\/([0-9a-f]{12})$/);
    if (m) { const a = store.find((x) => x.id === m[1]); if (!a) throw err('This app is not (or no longer) in the catalogue.', 404); return storeDetails(a); }
    m = path.match(/^\/api\/store\/jobs\/(\w+)$/);
    if (m) return storeJob(m[1]);
    if (path === '/api/pools/options') return poolOptions();
    const dk = path.match(/^\/api\/disks\/([^/?]+)(\?wake=1)?$/);
    if (dk) { await wait(rnd(250, 600)); return demoDisk(decodeURIComponent(dk[1]), !!dk[2]); }
    if (path.startsWith('/api/mixed-pools/')) { const r = mxRoute('GET', path); if (r !== undefined) return r; }
    if (path === '/api/pools/importable') return zpRoute('GET', path);
    if (/^\/api\/pools\/[^/]+\/expand$/.test(path)) return zpRoute('GET', path);
    if (/^\/api\/pools\/[^/?]+\/rename(\?|$)/.test(path)) return zpRoute('GET', path);
    if (path === '/api/pools/progress') return demoProgress();
    if (path === '/api/storage/disks') return { disks: disks.map((d) => ({ name: d.name, serial: d.serial, model: d.model, size: d.size })) };
    if (path.startsWith('/api/unraid') && !path.startsWith('/api/unraid/')) return unraidJob && !unraidProgress().done ? { found: true, running: true } : unraidSsh ? unraidSshScan() : unraidScan();
    if (path === '/api/unraid/progress') return unraidProgress();
    if (path === '/api/system/details') { await wait(rnd(150, 300)); return systemDetails(); }
    if (path === '/api/activity' || path.startsWith('/api/activity?')) return demoActivity(path);
    if (path.startsWith('/api/logs/system')) return demoSystemLog(path);
    if (path === '/api/ups') return upsStatus();
    if (path === '/api/fans') return fansStatus();
    if (path === '/api/fans/detect') return demoFans.job ? { ...demoFans.job, percent: Math.round(demoFans.job.percent) } : { state: 'idle' };
    if (path === '/api/storage') return { ...storageSummary(), zfsError: null, pools: copy(pools.map((p) => (p.kind === 'mixed' ? { ...p, job: mxJob(p.name) } : demoScrub(p)))), disks: copy(disks), datasets: copy(datasets), bays: copy(bays) };
    if (path === '/api/ai') return demoAiView();
    if (path === '/api/ai/chats') return { chats: demoChats.map(chatBrief).sort((a, b) => b.updated.localeCompare(a.updated)) };
    { const cm = path.match(/^\/api\/ai\/chats\/([^/]+)$/); if (cm) return copy(demoChat(cm[1])); }
    throw err('Unknown endpoint', 404);
  }

  // UPS through NUT (Settings → UPS): an APC Back-UPS on USB. The same shapes as lib/ups.js.
  const demoUps = { mode: 'local', name: 'ups', driver: 'usbhid-ups', port: 'auto', extra: {}, desc: '', share: false, host: '', hostPort: 3493, upsName: 'ups', user: '', password: '', minutes: 0, percent: 0, sharePassword: 'Kq7mW2xPz9RtLb4N', events: [] };
  // What upsc prints for an APC Back-UPS ES 700G on usbhid-ups (the remote one: an Eaton 5E).
  function upsVars(remote) {
    const load = String(17 + Math.round(Math.random() * 4));
    return remote ? {
      'battery.charge': '100', 'battery.runtime': '2460', 'battery.type': 'PbAc', 'device.mfr': 'EATON', 'device.model': '5E 1100i', 'device.serial': 'G355K12034', 'device.type': 'ups',
      'driver.name': 'usbhid-ups', 'driver.version': '2.8.1', 'input.voltage': '230.0', 'output.voltage': '230.0', 'ups.load': load, 'ups.status': 'OL', 'ups.realpower.nominal': '660',
    } : {
      'battery.charge': '100', 'battery.charge.low': '10', 'battery.charge.warning': '50', 'battery.date': '2001/09/25', 'battery.mfr.date': '2024/03/12', 'battery.runtime': '1860',
      'battery.runtime.low': '120', 'battery.type': 'PbAc', 'battery.voltage': '13.6', 'battery.voltage.nominal': '12.0',
      'device.mfr': 'American Power Conversion', 'device.model': 'Back-UPS ES 700G', 'device.serial': '5B1234X56789', 'device.type': 'ups',
      'driver.name': 'usbhid-ups', 'driver.parameter.pollfreq': '30', 'driver.parameter.pollinterval': '2', 'driver.parameter.port': 'auto', 'driver.parameter.synchronous': 'auto',
      'driver.version': '2.8.1', 'driver.version.data': 'APC HID 0.100', 'driver.version.internal': '0.52',
      'input.sensitivity': 'medium', 'input.transfer.high': '266', 'input.transfer.low': '180', 'input.transfer.reason': 'input voltage out of range', 'input.voltage': '231.0', 'input.voltage.nominal': '230',
      'ups.beeper.status': 'enabled', 'ups.delay.shutdown': '20', 'ups.firmware': '871.O3 .I', 'ups.firmware.aux': 'O3', 'ups.load': load, 'ups.mfr': 'American Power Conversion',
      'ups.mfr.date': '2024/03/12', 'ups.model': 'Back-UPS ES 700G', 'ups.productid': '0002', 'ups.realpower.nominal': '405', 'ups.serial': '5B1234X56789', 'ups.status': 'OL CHRG',
      'ups.test.result': 'No test initiated', 'ups.timer.reboot': '0', 'ups.timer.shutdown': '-1', 'ups.vendorid': '051d',
    };
  }
  function upsBrief() {
    if (demoUps.mode === 'off') return null;
    const remote = demoUps.mode === 'remote', last = demoUps.events[0] || null;
    return {
      charge: 100, runtime: remote ? 2460 : 1860, online: true, onBattery: false, lowBattery: false, countdown: null,
      charging: !remote, replaceBattery: false, load: 18, power: remote ? 119 : 72, inputVoltage: remote ? 230 : 231,
      model: remote ? 'EATON 5E 1100i' : 'American Power Conversion Back-UPS ES 700G', mfr: remote ? 'EATON' : 'American Power Conversion', name: remote ? '5E 1100i' : 'Back-UPS ES 700G',
      mode: demoUps.mode, host: remote ? demoUps.host : '',
      last: last ? { at: last.at, text: last.text } : { at: Date.now() - 3 * 86400000 - 7200000, text: 'The power is back.' },
    };
  }
  function upsStatus() {
    const u = demoUps;
    const vars = u.mode === 'off' ? null : upsVars(u.mode === 'remote');
    const status = u.mode === 'off' ? null : {
      flags: ['OL', 'CHRG'], online: true, onBattery: false, lowBattery: false, charging: true, replaceBattery: false, overload: false, forcedShutdown: false,
      charge: 100, runtime: Number(vars['battery.runtime']), load: Number(vars['ups.load']), inputVoltage: 231, outputVoltage: 231, batteryVoltage: 13.6,
      power: 72, powerNominal: 405, model: u.mode === 'remote' ? 'Eaton 5E 1100i' : 'American Power Conversion Back-UPS ES 700G', serial: u.mode === 'remote' ? 'G355K12034' : '5B1234X56789', driver: 'usbhid-ups',
    };
    return {
      installed: true, mode: u.mode,
      config: { name: u.name, driver: u.driver, port: u.port, extra: u.extra, desc: u.desc, share: u.share, host: u.host, hostPort: u.hostPort, upsName: u.upsName, user: u.user, hasPassword: !!u.password, minutes: u.minutes, percent: u.percent },
      share: u.mode === 'local' && u.share ? { port: 3493, upsName: u.name, user: 'monuser', password: u.sharePassword } : null,
      status, vars, error: '', countdown: null, events: u.events,
    };
  }
  function upsSave(b) {
    const u = demoUps;
    if (!['off', 'local', 'remote'].includes(b.mode)) throw err('Choose where the UPS is connected.');
    const int = (v, lo, hi, msg) => { const n = Number(v == null || v === '' ? 0 : v); if (!Number.isInteger(n) || n < lo || n > hi) throw err(msg); return n; };
    const minutes = int(b.minutes, 0, 240, 'Type a number of minutes between 0 and 240.');
    const percent = int(b.percent, 0, 90, 'Type a battery percentage between 0 and 90.');
    if (b.mode === 'local') {
      if (!/^[a-z0-9_-]{2,32}$/.test(String(b.driver || ''))) throw err('Choose the driver of the UPS, for example usbhid-ups.');
      Object.assign(u, { driver: b.driver, port: String(b.port || 'auto'), extra: b.extra || {}, share: !!b.share });
    }
    if (b.mode === 'remote') {
      if (!String(b.host || '').trim()) throw err('Type the address of the NUT server, for example 192.168.1.20.');
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(String(b.upsName || ''))) throw err('Type the name of the UPS on that server, for example ups.');
      if (!/^[A-Za-z0-9_.-]{1,32}$/.test(String(b.user || ''))) throw err('Type the NUT user name of that server, for example monuser.');
      if (!b.password && !u.password) throw err('Type the NUT password of that server (no spaces or quotes).');
      Object.assign(u, { host: String(b.host).trim(), hostPort: Number(b.hostPort) || 3493, upsName: b.upsName, user: b.user, password: b.password || u.password });
    }
    if (u.mode !== b.mode) u.events.unshift({ at: Date.now(), kind: 'config', text: b.mode === 'off' ? 'UPS monitoring is off.' : b.mode === 'local' ? 'UPS on this server.' : 'UPS on another NUT server.' });
    Object.assign(u, { mode: b.mode, minutes, percent });
    return upsStatus();
  }

  async function post(path, body = {}) {
    userGate('POST', path);
    if (path === '/api/terminal/run') {
      await wait(200);
      if (!body.command || !String(body.command).trim()) throw err('Type a command.');
      return { output: 'demo: ' + body.command + '\n', code: 0, timedOut: false, truncated: false };
    }
    if (path === '/api/install') {
      await wait(400);
      const disk = instDisks.find((d) => d.name === body.name);
      if (!disk) throw err('Choose a disk.');
      if (disk.install) throw err('This disk is the installer. Choose another disk.');
      if (body.confirm !== disk.name) throw err('Type the disk name to confirm.');
      if (!instAccount) throw err('Create your account first.');
      instJob = { start: Date.now(), log: disk.model + ' (' + disk.name + ')' + (body.nvidia ? '\nNVIDIA driver' : '') + '\n' + (body.language || 'en') };
      return { started: true };
    }
    if (path === '/api/install/account') {
      await wait(300);
      const user = String(body.user || '').trim().toLowerCase();
      if (!/^[a-z][a-z0-9._-]{1,31}$/.test(user)) throw err('Choose a user name of 2 to 32 characters: lowercase letters, digits, dot, - or _, starting with a letter.');
      if (['root', 'maja', 'majaos', 'nobody', 'guest', 'sudo', 'daemon', 'bin', 'sys', 'www-data'].includes(user)) throw err('The system already uses this user name. Choose another one.');
      const pw = String(body.password || '');
      if (/[\x00-\x1f\x7f]/.test(pw)) throw err('A password can\'t contain a line break or a tab.');
      if (pw.length < 10) throw err('Choose a password of at least 10 characters.');
      if (pw !== String(body.repeat || '')) throw err('The two passwords do not match.');
      instAccount = user;
      return { ok: true, user };
    }
    if (path === '/api/install/reboot') return { ok: true };
    if (path === '/api/keyboard') { await wait(300); return kbdSet(body.layout); }
    if (path === '/api/install/keyboard') { kbdSet(body.layout); return { restart: false }; }
    if (path === '/api/install/network') { await wait(1500); return instNetSet(body); }
    if (path === '/api/remote') { await wait(400); return demoRemoteSet(body); }
    if (path === '/api/ai/settings') { await wait(200); return demoAiSave(body); }
    if (path === '/api/ai/chats') {
      const now = new Date().toISOString();
      const c = { id: Math.random().toString(16).slice(2, 14).padEnd(12, '0'), title: String(body.title || '').slice(0, 80), model: String(body.model || ''), created: now, updated: now, messages: [] };
      demoChats.push(c); saveChats();
      return copy(c);
    }
    { const cm = path.match(/^\/api\/ai\/chats\/([^/]+)$/); if (cm) {
      const c = demoChat(cm[1]);
      if (body.title !== undefined) { const ti = String(body.title).trim().slice(0, 80); if (!ti) throw err('Type a name for the chat.', 400); c.title = ti; }
      if (body.model !== undefined) c.model = String(body.model);
      saveChats();
      return chatBrief(c);
    } }
    if (path === '/api/ai/use-gpu') {
      if (noDriver) throw err('Install the NVIDIA driver first: Settings → Hardware.', 409);
      const already = !ollamaNoGpu;
      await wait(1200); ollamaNoGpu = false;
      const a = apps.find((x) => x.name === 'ollama'); if (a) { demoForm(a); formState.ollama.gpu = true; }
      return already ? { ok: true, already: true } : { ok: true, name: 'ollama' };
    }
    if (path === '/api/share-links') { await wait(200); return demoLinkCreate(body); }
    if (path.includes('/snapshots')) { await wait(rnd(800, 1600)); const r = snapRoute('POST', path, body); if (r !== undefined) return r; }
    if (path.startsWith('/api/sysbackups')) { await wait(rnd(200, 500)); const r = sysRoute('POST', path, body); if (r !== undefined) return r; }
    if (/^\/api\/(peers|peer-backups)(\/|$)/.test(path)) { await wait(rnd(path === '/api/peers' ? 1500 : 200, path === '/api/peers' ? 2200 : 500)); const r = peerRoute('POST', path, body); if (r !== undefined) return r; }
    if (path.startsWith('/api/login') || path.startsWith('/api/mfa/')) { await wait(rnd(150, 300)); return authPost(path, body); }
    if (path === '/api/datetime') { await wait(rnd(300, 600)); return dtSet(body); }
    if (path === '/api/onboarding/finish') { onbSet(true); return { done: true, finished: new Date().toISOString(), skipped: !!body.skipped }; }
    if (path === '/api/onboarding/reset') { onbSet(false); return { done: false }; }
    if (path === '/api/password' && demoWho.role !== 'owner') {
      await wait(rnd(300, 600));
      const a = demoAccounts[demoWho.name];
      if (body.current !== a.password) throw err('Your current password is not correct.', 401);
      if (String(body.password || '').length < 10) throw err('Choose a password of at least 10 characters.');
      Object.assign(a, { password: body.password, changed: new Date().toISOString() });
      return { ok: true, changed: a.changed };
    }
    if (path === '/api/password') { await wait(rnd(300, 600)); return demoPassword(body); }
    if (path === '/api/mcp/token') {
      await wait(200);
      const pwOk = String(body.password || '') === DEMO_PW || (acct.password && body.password === acct.password);
      if (!pwOk) { await wait(800); throw err('Wrong password', 401); }
      return { token: 'demo-token', user: acct.user };
    }
    if (path === '/api/setup') { await wait(rnd(300, 600)); return demoSetup(body); }
    if (path === '/api/storage-paths') { await wait(rnd(300, 600)); return spSet(body); }
    if (path === '/api/spindown') { await wait(rnd(150, 350)); return sdSave(body); }
    { const m = path.match(/^\/api\/spindown\/(sd[a-z]+)\/sleep$/); if (m) { await wait(rnd(300, 600)); return sdSleep(m[1]); } }
    { const m = path.match(/^\/api\/spindown\/pools\/([^/]+)\/sleep$/); if (m) {
      await wait(rnd(300, 600)); const list = sdDisks.filter((d) => d.pool === decodeURIComponent(m[1]));
      if (!list.length) throw err('This pool has no hard disks.', 404);
      list.forEach((d) => { d.asleep = true; }); return { name: decodeURIComponent(m[1]), disks: list.map((d) => d.name) };
    } }
    if (path.startsWith('/api/backup/')) { await wait(rnd(200, 500)); return bkPost(path, body); }
    if (path === '/api/update/install') {
      const g = updGet();
      if (g.running) throw err('An update is already running.', 409);
      if (!g.newer.some((r) => r.version === body.version)) throw err('This version is not available (anymore). Check for updates again first.', 404);
      upd.job = { start: Date.now(), version: body.version, from: g.current };
      return { started: true, version: body.version };
    }
    if (path === '/api/system-updates/schedule') { // like saveSchedule in lib/debian.js
      const every = ['off', 'once', 'daily', 'weekly'].includes(body.every) ? body.every : 'off';
      const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(body.time || '') ? body.time : '03:00', day = Number(body.day) || 0;
      let next = null;
      if (every === 'once') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) throw err('Choose the date of the update.');
        const [y, mo, d] = body.date.split('-').map(Number), [h, m] = time.split(':').map(Number);
        next = new Date(y, mo - 1, d, h, m).getTime();
        if (!(next > Date.now())) throw err('Choose a time in the future.');
      } else if (every !== 'off') {
        const [h, m] = time.split(':').map(Number), x = new Date(); x.setHours(h, m, 0, 0);
        if (every === 'weekly') x.setDate(x.getDate() + ((day - x.getDay() + 7) % 7));
        if (x.getTime() <= Date.now()) x.setDate(x.getDate() + (every === 'weekly' ? 7 : 1));
        next = x.getTime();
      }
      deb.schedule = { every, time, day, date: every === 'once' ? body.date : null, reboot: !!body.reboot, next, last: deb.schedule.last };
      return copy(deb.schedule);
    }
    if (/^\/api\/system-updates\/(check|upgrade|auto-on|auto-off|nvidia)$/.test(path)) { await wait(rnd(200, 400)); return debStart(path.split('/').pop()); }
    if (path === '/api/update/check') { await wait(rnd(600, 1200)); upd.checked = new Date().toISOString(); return updGet(); }
    if (path === '/api/settings' && (body.updateCheck != null || body.updateChannel != null)) {
      if (body.updateCheck != null) upd.auto = !!body.updateCheck;
      if (body.updateChannel != null) { if (!['stable', 'beta', 'dev'].includes(body.updateChannel)) throw err('Choose stable, beta or development.'); upd.channel = body.updateChannel; }
      return { language: demoLang(), clock: demoClock(), ...demoSecurity, updateCheck: upd.auto, updateChannel: upd.channel };
    }
    if (path === '/api/settings' && body.autoRebuild != null) { demoAutoRebuild = !!body.autoRebuild; return { language: demoLang(), clock: demoClock(), ...demoSecurity, autoRebuild: demoAutoRebuild }; }
    // Like lib/replace.js startRebuild: the demo has no missing disk.
    if (path === '/api/storage/rebuild') throw err('There is no new disk to rebuild this pool with.', 409);
    if (path === '/api/settings' && body.port != null) {
      const n = Number(body.port);
      if (!Number.isInteger(n) || n < 1 || n > 65535) throw err('Choose a port from 1 to 65535.');
      try { localStorage.setItem('tb-port', String(n)); } catch (e) { /* private window */ }
      return { language: demoLang(), clock: demoClock(), port: n, ...demoSecurity, sshState: demoSshState() };
    }
    if (path === '/api/settings' && body.clock != null) {
      if (!['auto', '24', '12'].includes(String(body.clock))) throw err('Choose a time format: automatic, 24-hour or 12-hour.');
      try { localStorage.setItem('tb-clock', String(body.clock)); } catch (e) { /* private window */ }
      return { language: demoLang(), clock: String(body.clock), experience: demoExperience(), ...demoSecurity };
    }
    if (path === '/api/settings' && body.experience != null) {
      const v = String(body.experience);
      if (!['beginner', 'expert'].includes(v)) throw err('Choose beginner or expert.');
      try { localStorage.setItem('tb-experience', v); } catch (e) { /* private window */ }
      return { language: demoLang(), clock: demoClock(), experience: v, port: demoWebPort(), ...demoSecurity, sshState: demoSshState() };
    }
    if (path === '/api/settings' && body.language == null) {
      // In the demo there is no password (like the server without APP_PASSWORD): making things less strict is allowed without one.
      Object.assign(demoSecurity, { terminal: body.terminal == null ? demoSecurity.terminal : !!body.terminal,
        terminalPassword: body.terminalPassword == null ? demoSecurity.terminalPassword : !!body.terminalPassword,
        ssh: body.ssh == null ? demoSecurity.ssh : !!body.ssh,
        mcp: body.mcp == null ? demoSecurity.mcp !== false : !!body.mcp,
        https: body.https == null ? demoSecurity.https !== false : !!body.https });
      return { language: demoLang(), clock: demoClock(), ...demoSecurity, sshState: demoSshState() };
    }
    if (path === '/api/settings') {
      if (!(body.language in (window.TB_LANGS || { en: 1 }))) throw err('Unknown language.');
      try { localStorage.setItem('tb-lang', body.language); } catch (e) { /* private window */ }
      return { language: body.language };
    }
    if (path.startsWith('/api/network')) { await wait(rnd(300, 700)); return demoNetPost(path, body); }
    if (path === '/api/docker-networks') { await wait(rnd(300, 700)); return dnetCreate(body); }
    if (path === '/api/docker-networks/lan-range') { await wait(rnd(200, 500)); return dSetRange(body || {}); }
    { const m = path.match(/^\/api\/docker-networks\/([^/]+)\/parent$/); if (m) { // like moveNetwork in lib/dockernet.js
      const n = dnets.find((x) => x.name === decodeURIComponent(m[1]));
      if (!n) throw err('Network not found', 404);
      if (!/^(macvlan|ipvlan)$/.test(n.driver)) throw err('Only a macvlan or ipvlan network has a network card to change.');
      if (body.parent !== 'br0') throw err('Choose the network card (or bridge) connected to your home network.');
      await wait(rnd(1200, 2000));
      n.parent = body.parent;
      return { name: n.name, parent: n.parent, moved: dnetList().networks.find((x) => x.name === n.name).containers.map((c) => c.name) };
    } }
    { const m = path.match(/^\/api\/docker-networks\/([^/]+)\/shim$/); if (m) {
      await wait(rnd(300, 700));
      const n = dnets.find((x) => x.name === decodeURIComponent(m[1]));
      if (!n) throw err('The network ' + m[1] + ' doesn\'t exist.', 404);
      if (body.enabled) dshims[n.name] = body.server ? 'server' : String(body.address || '').trim() || dshims[n.name] || shimTop(n); else delete dshims[n.name];
      return dnetList();
    } }
    if (path === '/api/vm-networks') { await wait(rnd(400, 800)); return vmNetCreate(body); }
    if (path === '/api/bays') return saveBays(body);
    if (path === '/api/layout') return saveLayout(body);
    if (path === '/api/shortcuts') return cutCreate(body);
    { const cm = path.match(/^\/api\/shortcuts\/([^/]+)$/); if (cm) return cutUpdate(decodeURIComponent(cm[1]), body); }
    if (path === '/api/shares') { await wait(rnd(400, 800)); return shareSave(body, null); }
    if (path === '/api/files/eject') {
      const id = String((body || {}).id || '');
      const hit = demoDisks.find((d) => d.id === id);
      if (!hit) throw err('This disk is no longer connected.', 404);
      demoDisks = demoDisks.filter((d) => d.id !== id);
      return { ejected: true, name: hit.name };
    }
    { const q = parseFilesApi(path); if (q) { await wait(rnd(150, 400)); return filesAct(q, body); } }
    const fixm = path.match(/^\/api\/shares\/([^/]+)\/fix-owner$/);
    if (fixm) {
      await wait(rnd(600, 1200));
      const sh = shareList.find((x) => x.name === decodeURIComponent(fixm[1]));
      if (!sh) throw err('This shared folder no longer exists.', 404);
      const a = shareAccess(sh);
      if (a.fixRefused) throw err(a.fixRefused, 409);
      demoFixed.add(sh.path);
      return { name: sh.name, ...shareAccess(sh) };
    }
    const shm = path.match(/^\/api\/shares\/([^/]+)$/);
    if (shm) { await wait(rnd(300, 600)); return shareSave(body, decodeURIComponent(shm[1])); }
    if (path === '/api/share-users') { await wait(rnd(300, 600)); return shareUserCreate(body); }
    if (path === '/api/share-groups') { await wait(rnd(300, 600)); return shareGroupSave(body, null); }
    const sgm = path.match(/^\/api\/share-groups\/([^/]+)$/);
    if (sgm) { await wait(rnd(300, 600)); return shareGroupSave(body, decodeURIComponent(sgm[1])); }
    const sum = path.match(/^\/api\/share-users\/([^/]+)$/);
    if (sum) { await wait(rnd(300, 600)); return shareUserAccess(decodeURIComponent(sum[1]), body); }
    if (path === '/api/system/power') { if (body.action !== 'reboot' && body.action !== 'shutdown') throw err('Choose restart or shut down.'); return { ok: true, action: body.action }; }
    const pwm = path.match(/^\/api\/share-users\/([^/]+)\/password$/);
    if (pwm) {
      const name = decodeURIComponent(pwm[1]), acc = demoAccounts[name];
      if (String(body.password || '').length < (acc ? 10 : 8)) throw err(acc ? 'Choose a password of at least 10 characters.' : 'Choose a password of at least 8 characters.');
      if (acc) Object.assign(acc, { password: body.password, mustChange: !!body.mustChange, changed: new Date().toISOString() });
      return { ok: true };
    }
    const dsh = path.match(/^\/api\/share-users\/([^/]+)\/dashboard$/);
    if (dsh) { await wait(300); return shareUserDashboard(decodeURIComponent(dsh[1]), body); }
    if (path === '/api/apps/custom/inspect') { await wait(rnd(500, 900)); return demoInspect(body.image); }
    if (path === '/api/apps/custom') { await wait(rnd(300, 600)); return demoInstallCustom(body); }
    if (path === '/api/apps/draft') { await wait(rnd(250, 500)); return demoDraft(body); }
    if (path === '/api/apps/compose') { await wait(rnd(300, 600)); return demoInstallCompose(body); }
    const dt = path.match(/^\/api\/disks\/([^/]+)\/test$/);
    if (dt) return demoDiskTest(decodeURIComponent(dt[1]), body.type);
    if (path === '/api/pools') { await wait(rnd(300, 600)); return demoStartCreate(body); }
    if (path.startsWith('/api/mixed-pools/')) { await wait(300); const r = mxRoute('POST', path, body); if (r !== undefined) return r; }
    if (path === '/api/unraid/migrate') { await wait(300); return unraidMigrate(body || {}); }
    if (path === '/api/ups') { await wait(900); return upsSave(body || {}); }
    if (path === '/api/ups/scan') {
      await wait(1200);
      if (body && body.host) return { names: ['ups'] };
      return { devices: [{ driver: 'usbhid-ups', port: 'auto', vendorid: '051D', productid: '0002', vendor: 'American Power Conversion', product: 'Back-UPS ES 700G', serial: '5B1234X56789', bus: '001' }], others: [], note: '' };
    }
    if (path === '/api/fans/probe') { await wait(1200); return { loaded: [], ...fansStatus() }; }
    if (path === '/api/fans/diagnose') { await wait(1500); return fansDiagnose(); }
    if (path === '/api/fans/install') { await wait(body && body.community ? 4000 : 2000); return fansInstall(); }
    if (path === '/api/fans/detect') return fansDetect();
    if (path === '/api/fans/channel') { await wait(300); return fansSave(body || {}); }
    if (path === '/api/fans/name') { const id = String((body || {}).id || ''); if (body.name) demoFans.names[id] = String(body.name).slice(0, 40); else delete demoFans.names[id]; return { id, name: demoFans.names[id] || null }; }
    if (path === '/api/unraid/close') { unraidSsh = null; return { closed: true }; }
    if (path === '/api/unraid/connect') { await wait(900); return unraidConnect(body || {}); }
    if (path === '/api/storage/rescan') return demoRescan();
    if (path.startsWith('/api/pools/')) { await wait(rnd(400, 900)); const r = zpRoute('POST', path, body); if (r !== undefined) return r; }
    const vs = path.match(/^\/api\/vm-networks\/([^/]+)\/start$/);
    if (vs) { const n = vmNets.find((x) => x.name === decodeURIComponent(vs[1])); if (!n) throw err('This VM network no longer exists.', 404); n.active = true; return { ok: true }; }
    if (/\/exec$/.test(path)) { await wait(rnd(60, 180)); return demoExec(findApp(path.split('/')[3]), String(body.cmd || ''), body.cwd || '/'); }
    await wait(rnd(500, 1100));
    let mm = path.match(/^\/api\/apps\/([^/]+)\/settings$/);
    if (mm) {
      const a = findApp(mm[1]);
      const w = String(body.webui || '').trim(), ic = String(body.icon || '').trim();
      if (w && !/^(https?:\/\/|\[IP\])/i.test(w)) throw err('The web interface address must start with http:// or https://, e.g. http://[IP]:[PORT:8080]/');
      if (ic && !/^https?:\/\//i.test(ic)) throw err('The icon must be an address that starts with http:// or https://.');
      const o = { ...(appOvr[a.name] || {}) };
      if ('webui' in body) { if (w) o.webui = w; else delete o.webui; }
      if ('icon' in body) { if (ic) o.icon = ic; else delete o.icon; }
      if ('remote' in body) {
        const r = String(body.remote || '').trim();
        if (r && (!/^https?:\/\/[^\s/?#]+/i.test(r) || r.length > 500 || /[\s<>"]/.test(r))) throw err('The remote address must be a full address that starts with http:// or https://, e.g. https://jellyfin.example.com.');
        if (r) o.remote = r; else delete o.remote;
      }
      if ('label' in body) {
        const l = String(body.label || '').replace(/\s+/g, ' ').trim();
        if (l.length > 40) throw err('Choose a name of at most 40 characters.');
        if (/[<>]/.test(l)) throw err('A name can\'t contain < or >.');
        if (l) o.label = l; else delete o.label;
        a.label = l || null;
      }
      appOvr[a.name] = o;
      if (body.autoStart != null) a.autoStart = !!body.autoStart;
      return { ok: true };
    }
    mm = path.match(/^\/api\/apps\/([^/]+)\/compose-form$/);
    if (mm) {
      const a = findApp(mm[1]), f = body.form || {};
      if (!String(f.image || '').trim()) throw err('Fill in the image, e.g. lscr.io/linuxserver/jellyfin:latest.');
      for (const p of f.ports || []) if (!p.locked && !/^\d{1,5}$/.test(String(p.container).trim())) throw err('Port in the app "' + p.container + '" is not a valid port.');
      for (const v of f.volumes || []) if (!v.locked && !String(v.container).startsWith('/')) throw err('The folder in the app "' + v.container + '" must start with /.');
      for (const d of f.devices || []) if (!/^\/dev\/\S+$/.test(String(d.host).trim())) throw err('A device starts with /dev/, e.g. /dev/dri.');
      const names = (f.env || []).map((e) => e.name).filter(Boolean);
      const dup = names.find((n, i) => names.indexOf(n) !== i); if (dup) throw err('The variable ' + dup + ' appears twice.');
      const ip = String(f.ip || '').trim();
      const wasOwn = appNet[a.name] && ownIpNet(appNet[a.name].net);
      if (f.network !== '*') setAppNet(a, f.network, ip);
      await wait(900);
      const { otherServices, ...keep } = f;
      formState[a.name] = { ...keep, ip: appNet[a.name] ? appNet[a.name].ip : '', env: (f.env || []).filter((e) => e.name), labels: (f.labels || []).filter((e) => e.name) };
      a.image = f.image.trim();
      const own = appNet[a.name] && ownIpNet(appNet[a.name].net);
      a.ports = f.network === 'host' || own ? [] : (f.ports || []).filter((p) => p.host).map((p) => ({ public: Number(p.host), private: Number(p.container), type: p.protocol.toUpperCase() }));
      if (own) { const c = (f.ports || [])[0]; a.webui = 'http://' + appNet[a.name].ip + (c ? ':' + c.container : '') + '/'; }
      else if (wasOwn) a.webui = a.ports[0] ? 'http://[IP]:' + a.ports[0].public + '/' : null;
      else if (/^(:?\d+|\d+\.\d+\.\d+\.\d+(:\d+)?)$/.test(String(a.webui || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').split(':').slice(-1)[0]) && a.ports[0]) a.webui = 'http://[IP]:' + a.ports[0].public + '/';
      delete composeText[a.compose]; a.state = 'RUNNING'; a.status = 'Up Less than a second';
      return { ok: true, backup: '/opt/stacks/' + a.compose + '/compose.yaml.bak' };
    }
    mm = path.match(/^\/api\/apps\/([^/]+)\/compose$/);
    if (mm) {
      const a = findApp(mm[1]);
      if (!/^services:/m.test(body.text || '')) throw err('The compose file has no service (services).');
      await wait(800);
      composeText[a.compose] = body.text; a.state = 'RUNNING'; a.status = 'Up Less than a second';
      return { ok: true, backup: '/opt/stacks/' + a.compose + '/compose.yaml.bak' };
    }
    if (path === '/api/apps/check-updates') {
      await wait(1200);
      apps.forEach((a) => { a.updateChecked = Date.now(); });
      return { checked: apps.length, updates: apps.filter((a) => a.update).length, errors: [] };
    }
    let m = path.match(/^\/api\/apps\/([^/]+)\/(start|stop|restart|update)$/);
    if (m) {
      const a = apps.find((x) => x.id === decodeURIComponent(m[1]));
      if (!a) throw err('Container not found', 404);
      // Like checkStarted in lib/docker.js: pihole quits right away in the demo (port 53 is taken by the server's own DNS).
      if (m[2] === 'start' && a.name === 'pihole') {
        await wait(1500);
        const e = err('The app stopped right after starting (exit code 1). Look at its logs to see why.', 502);
        e.data = { stopped: true, exitCode: 1, last: 'Error starting userland proxy: listen tcp4 0.0.0.0:53: bind: address already in use' }; throw e;
      }
      if (m[2] === 'stop') { a.state = 'EXITED'; a.status = 'Exited (0) Less than a second ago'; }
      else { a.state = 'RUNNING'; a.status = 'Up Less than a second'; }
      if (m[2] === 'update') {
        if (!a.compose) throw err('Updating only works for apps started with Docker Compose.');
        const prev = storeJobs[appUpdates[a.name]];
        if (prev && !updJob(appUpdates[a.name]).done) throw err(a.name + ' is already being updated.', 409);
        const id = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
        storeJobs[id] = { kind: 'update', started: Date.now(), name: a.name, image: a.image };
        appUpdates[a.name] = id;
        return { job: id, name: a.name };
      }
      return { ok: true };
    }
    m = path.match(/^\/api\/store\/apps\/([0-9a-f]{12})\/install$/);
    if (m) { const a = store.find((x) => x.id === m[1]); if (!a) throw err('This app is not (or no longer) in the catalogue.', 404); return storeInstall(a, body); }
    if (path === '/api/vm-media/catalog') {
      const list = ISO_DEMO[String(body.os || '')];
      if (!list) throw err('MajaOS can\'t download ' + body.os + ' by itself. Upload the ISO instead.');
      const v = list.find((x) => x.version === String(body.version || '')) || (body.version ? null : list[0]);
      if (!v) throw err('This isn\'t a version MajaOS can download. Choose another version.');
      const f = v.files.find((x) => x.flavor === body.flavor) || (body.flavor ? null : v.files[0]);
      if (!f) throw err(v.label + ' has no download of that kind. Choose another one.');
      if (vmExists(f.name) || vmExists(vmUnpacked(f.name))) return { name: vmExists(f.name) ? f.name : vmUnpacked(f.name), exists: true };
      return vmJobOut(vmJob({ kind: 'download', url: f.url, file: f.name, name: f.name, size: /server|netinst/.test(f.name) ? 1.1e9 : /OPNsense/.test(f.name) ? 0.5e9 : 3.0e9 }));
    }
    if (path === '/api/vm-media/download') {
      let url;
      try { url = new URL(String(body.url || '').trim()); } catch (e) { url = null; }
      if (!url || !/^https?:$/.test(url.protocol)) throw err('Paste a link that starts with https:// or http://.');
      let file = '';
      try { file = vmMediaName(decodeURIComponent(url.pathname.split('/').pop())); } catch (e) { file = ''; }
      if (file && vmAcceptable(file)) vmCheckNew(file);
      // A link without a file name (a web page) fails after a moment, like on the server.
      const ok = file && vmAcceptable(file);
      const id = vmJob({ kind: 'download', url: url.href, file: ok ? file : 'download', name: ok ? file : '', size: /\.iso$/i.test(file) ? 2.4e9 : 0.45e9,
        fail: ok ? null : 'This link doesn\'t point to a disk file or ISO (.iso, .qcow2, .img, .raw, .vmdk, .vhdx or .vdi, also packed as .xz, .gz, .bz2 or .zip).' });
      return vmJobOut(id);
    }
    if (path === '/api/jobs/dismiss') return demoDismiss(body || {});
    if (path === '/api/vm-install' && body.os && body.os !== 'windows') {
      const name = String(body.name || '').trim(), sys = String(body.os);
      checkFields({ ...body, name, diskGb: body.diskGb || 32 });
      if (vms.some((v) => v.name === name) || (winJobs[name] && !winJob(name).done)) throw err('A VM named ' + name + ' already exists.', 409);
      const opts = vmOptions();
      const [ntype, nsrc] = String(body.network || opts.network).split(':');
      if (!(ntype === 'network' ? opts.networks : ntype === 'bridge' ? opts.bridges : []).some((x) => x.name === nsrc)) throw err('Choose a network for the VM.');
      const pool = body.pool || opts.vmPool;
      if (!opts.pools.some((p) => p.name === pool)) throw err('Choose a pool for the disk.');
      const devs = demoHostdevs(body.hostdevs);
      let user = null;
      if (sys !== 'haos') {
        if (!['debian', 'ubuntu', 'ubuntu-server', 'fedora'].includes(sys)) throw err('Choose Debian, Ubuntu or Fedora.');
        user = String(body.user || '').trim();
        if (!/^[a-z][a-z0-9_-]{0,31}$/.test(user)) throw err('Choose a user name of 1 to 32 characters: lowercase letters, digits, - and _, starting with a letter.');
        if (String(body.password || '').length < 8) throw err('Choose a password of at least 8 characters.');
        const iso = String(body.source || '');
        if (!iso.startsWith('/') && !opts.isos.some((f) => f.name === iso)) throw err('Choose the installation ISO.');
        const fam = sys === 'ubuntu-server' ? 'ubuntu' : sys, label = { debian: 'Debian', ubuntu: 'Ubuntu', fedora: 'Fedora' }[fam];
        if (!new RegExp(fam, 'i').test(iso)) throw err('This ISO is not an installation disc of ' + label + '. Choose the ISO of ' + label + '.');
        if (fam === 'fedora' && /live|workstation/i.test(iso)) throw err('The Fedora Workstation Live ISO can\'t install by itself. Use the Fedora Everything (netinstall) or Server ISO: MajaOS installs the desktop from there when you choose Desktop.');
      }
      if (sys === 'haos' && body.source) {
        const f = opts.images.find((x) => x.name === String(body.source));
        if (!f) throw err('The image ' + body.source + ' isn\'t in the ISO folder. Choose another image.');
        if (f.usedBy) throw err('The image ' + body.source + ' is the disk of the VM ' + f.usedBy + '. Choose another image.', 409);
      }
      await wait(1200);
      const haos = sys === 'haos';
      vms.push({ name, state: haos ? 'SHUTOFF' : 'RUNNING', vcpus: body.vcpus, memory: Math.round(body.memoryGb * 1024) * 1048576, diskGb: haos ? 32 : body.diskGb,
        autostart: haos ? body.autostart !== false : false, delay: 0, description: '', webui: haos ? 'http://[IP]:8123' : '', os: sys, base: [20, 60], ram: [0.2, 0.4] });
      vmHw[name] = { nics: [nic(ntype, nsrc, 'virtio', '52:54:00:' + [0, 0, 0].map(() => Math.floor(rnd(16, 255)).toString(16)).join(':'))],
        extra: [], cdrom: null, boot: haos ? 'disk' : 'cdrom', hostdevs: devs, cpuPins: [], firmware: 'uefi', secureBoot: false, tpm: false };
      winJobs[name] = { kind: sys, started: Date.now(), network: ntype + ':' + nsrc, user, own: haos && !!body.source };
      if (haos && body.source) return { name, version: null, downloading: false };
      return haos ? { name, version: String(body.version || '16.3'), downloading: true } : { name, disk: (pool === opts.vmPool ? sp.vms : '/' + pool + '/vms') + '/' + slug(name) + '/' + slug(name) + '.qcow2', reports: true };
    }
    if (path === '/api/vm-install') {
      const name = String(body.name || '').trim();
      checkFields({ ...body, name });
      const user = String(body.user || '').trim(), password = String(body.password == null ? '' : body.password);
      if (!user) throw err('Fill in a user name for Windows.');
      if (user.length > 20) throw err('A Windows user name has at most 20 characters.');
      if (/["/\\[\]:;|=,+*?<>@%]/.test(user) || /\.$/.test(user)) throw err('A Windows user name can\'t contain " / \\ [ ] : ; | = , + * ? < > @ % or end with a dot.');
      if (['administrator', 'guest', 'defaultaccount', 'wdagutilityaccount', 'system', 'none'].includes(user.toLowerCase())) throw err('Windows already uses the name ' + user + '. Choose another user name.');
      if (!['pro', 'home'].includes(body.edition || 'pro')) throw err('Choose Windows Pro or Home.');
      if (!['nl-BE', 'fr-BE', 'nl-NL', 'fr-FR', 'de-DE', 'en-GB', 'en-US', 'es-ES'].includes(body.locale || 'en-US')) throw err('Choose a keyboard and region from the list.');
      if (vms.some((v) => v.name === name)) throw err('A VM named ' + name + ' already exists.', 409);
      const opts = vmOptions();
      const iso = String(body.source || '');
      if (!iso.startsWith('/') && !opts.isos.some((f) => f.name === iso)) throw err('Choose the Windows ISO.');
      if (!/win/i.test(iso)) throw err('This ISO is not a Windows installation disc (it has no sources/install.wim or install.esd).');
      if (/server/i.test(iso)) throw err('This is a Windows Server ISO. The automatic installation is for Windows 10 and 11.');
      const [ntype, nsrc] = String(body.network || opts.network).split(':');
      if (!(ntype === 'network' ? opts.networks : ntype === 'bridge' ? opts.bridges : []).some((x) => x.name === nsrc)) throw err('Choose a network for the VM.');
      if (!(body.diskGb >= 4 && body.diskGb <= 16384)) throw err('The disk size (GB) must be between 4 and 16384.');
      if (body.vcpus < 2 || body.memoryGb < 4 || body.diskGb < 64) throw err('Windows 11 needs at least 2 vCPUs, 4 GB memory and a disk of 64 GB.');
      const pool = body.pool || opts.vmPool;
      if (!opts.pools.some((p) => p.name === pool)) throw err('Choose a pool for the disk.');
      const devs = demoHostdevs(body.hostdevs);
      await wait(1800);
      vms.push({ name, state: 'RUNNING', vcpus: body.vcpus, memory: Math.round(body.memoryGb * 1024) * 1048576, diskGb: body.diskGb,
        autostart: false, delay: 0, description: '', webui: '', base: [40, 90], ram: [0.3, 0.5] });
      vmHw[name] = { nics: [nic(ntype, nsrc, 'e1000e', '52:54:00:' + [0, 0, 0].map(() => Math.floor(rnd(16, 255)).toString(16)).join(':'))],
        extra: [], cdrom: iso.startsWith('/') ? iso : sp.isos + '/' + iso, boot: 'cdrom', hostdevs: devs, cpuPins: [], firmware: 'uefi', secureBoot: true, tpm: true };
      const language = /dutch|nl-nl/i.test(iso) ? 'nl-NL' : 'en-US';
      winJobs[name] = { started: Date.now(), network: ntype + ':' + nsrc, language, user };
      return { name, disk: (pool === opts.vmPool ? sp.vms : '/' + pool + '/vms') + '/' + slug(name) + '/' + slug(name) + '.qcow2', language, reports: true };
    }
    if (path === '/api/vms') {
      const name = String(body.name || '').trim();
      checkFields({ ...body, name });
      if (vms.some((v) => v.name === name)) throw err('A VM named ' + name + ' already exists.', 409);
      const opts = vmOptions();
      // Like vmHardware() in lib/vms.js: an operating system, ISO or existing disk, and what Advanced changed.
      const OS_FAMILY = { linux: 'linux', debian: 'linux', ubuntu: 'linux', fedora: 'linux', haos: 'linux', truenas: 'linux', freebsd: 'bsd', opnsense: 'bsd', windows11: 'windows', windows10: 'windows', winserver: 'windows', other: 'other' };
      const old = !body.os && { linux: ['linux', 'iso'], windows: ['windows11', 'iso'], import: ['linux', 'disk'] }[body.kind];
      const osId = old ? old[0] : body.os;
      if (!OS_FAMILY[osId]) throw err('Choose an operating system.');
      const media = old ? old[1] : body.media || (osId === 'haos' ? 'disk' : 'iso');
      if (media !== 'iso' && media !== 'disk') throw err('Choose an installation ISO or an existing disk.');
      if (body.firmware && !['uefi', 'bios', 'auto'].includes(body.firmware)) throw err('Choose UEFI or BIOS.');
      // Automatic (existing disk): like diskFirmware() in lib/vms.js; in the demo images with kali, opnsense or old in their name are BIOS-only.
      const detected = media === 'disk' && (body.firmware || 'auto') === 'auto' ? (/kali|opnsense|old/i.test(String(body.source)) ? 'bios' : 'uefi') : null;
      const firmware = detected || (body.firmware === 'bios' ? 'bios' : 'uefi');
      if (body.bus && !['virtio', 'sata'].includes(body.bus)) throw err('Choose VirtIO or SATA for the disk.');
      if (body.nic && !['virtio', 'e1000e', 'rtl8139'].includes(body.nic)) throw err('Choose a network card: VirtIO, e1000e or RTL8139.');
      const nicModel = body.nic || (['windows', 'other'].includes(OS_FAMILY[osId]) ? 'e1000e' : 'virtio');
      const srcPath = String(body.source || '');
      if (srcPath.startsWith('/')) vmTreeFile(srcPath, media);
      else {
        const f = (media === 'disk' ? opts.images : opts.isos).find((x) => x.name === srcPath);
        if (!f) throw err('Choose a file from /tank/isos.');
        if (f.usedBy && body.inPlace === true) throw err('This file is already the disk of the VM ' + f.usedBy + '. Choose another file, or turn off Use the file as it is to make a copy.', 409);
      }
      const inPlace = media === 'disk' && body.inPlace === true;
      if (inPlace && !/\.(qcow2|img|raw)$/i.test(srcPath)) throw err('Only a qcow2 or raw file can be used as it is (this one is ' + srcPath.split('.').pop() + '). Turn off Use the file as it is: MajaOS then makes a qcow2 copy.');
      const [ntype, nsrc] = String(body.network || opts.network).split(':');
      if (!(ntype === 'network' ? opts.networks : ntype === 'bridge' ? opts.bridges : []).some((x) => x.name === nsrc)) throw err('Choose a network for the VM.');
      const webui = demoWebui(body.webui);
      await wait(1200);
      vms.push({ name, state: 'RUNNING', vcpus: body.vcpus, memory: Math.round(body.memoryGb * 1024) * 1048576, diskGb: body.diskGb || 32,
        autostart: !!body.autostart, delay: body.autostart ? body.delay || 0 : 0, description: String(body.description || '').trim(),
        webui, base: [20, 60], ram: [0.2, 0.35], os: body.os || '' });
      vmHw[name] = { nics: [nic(ntype, nsrc, nicModel, '52:54:00:' + [0, 0, 0].map(() => Math.floor(rnd(16, 255)).toString(16)).join(':'))],
        extra: [], cdrom: media === 'disk' ? null : '/tank/isos/' + body.source, boot: media === 'disk' ? 'disk' : 'cdrom', hostdevs: [], cpuPins: [],
        firmware, secureBoot: firmware === 'bios' ? null : body.secureBoot == null ? OS_FAMILY[osId] === 'windows' : !!body.secureBoot, tpm: body.tpm == null ? OS_FAMILY[osId] === 'windows' : !!body.tpm };
      if (inPlace) { const img = vmImages.find((f) => f.name === srcPath); if (img) img.usedBy = name; }
      return { name, disk: inPlace ? (srcPath.startsWith('/') ? srcPath : sp.isos + '/' + srcPath) : '/tank/vms/' + slug(name) + '/' + slug(name) + '.qcow2', inPlace, firmware, firmwareDetected: detected };
    }
    m = path.match(/^\/api\/vms\/([^/]+)\/settings$/);
    if (m) {
      const v = findVm(m[1]);
      const newName = body.name != null ? String(body.name).trim() : v.name;
      // With pinned cores the number of vCPUs follows from them (the field is then disabled and not sent).
      if (Array.isArray(body.cpuPins) && body.cpuPins.length) body.vcpus = body.cpuPins.length; else if (body.vcpus == null) body.vcpus = v.vcpus;
      checkFields({ ...body, name: newName });
      const webui = body.webui !== undefined ? demoWebui(body.webui) : v.webui || '';
      if (newName !== v.name && v.state !== 'SHUTOFF') throw err('Turn the VM off first to change its name.', 409);
      if (newName !== v.name && vms.some((x) => x.name === newName)) throw err('A VM named ' + newName + ' already exists.', 409);
      const memory = Math.round(body.memoryGb * 1024) * 1048576;
      const hwChanged = demoSaveHw(v, body);
      const restartNeeded = v.state !== 'SHUTOFF' && (hwChanged || body.vcpus !== v.vcpus || memory !== v.memory);
      if (newName !== v.name) { VNC_PW[newName] = VNC_PW[v.name]; vmHw[newName] = hwOf(v); v.name = newName; }
      Object.assign(v, { vcpus: body.vcpus, memory, description: String(body.description || '').trim(),
        autostart: !!body.autostart, delay: body.autostart ? body.delay || 0 : v.delay, webui });
      return { name: v.name, restartNeeded };
    }
    m = path.match(/^\/api\/vms\/([^/]+)\/(start|stop|reboot|pause|resume|force-stop|reset)$/);
    if (m) {
      const v = findVm(m[1]);
      if (m[2] === 'start' || m[2] === 'force-stop') v.startsAt = null;
      v.state = m[2] === 'stop' || m[2] === 'force-stop' ? 'SHUTOFF' : m[2] === 'pause' ? 'PAUSED' : 'RUNNING';
      return { ok: true };
    }
    m = path.match(/^\/api\/ai\/models\/(.+)\/(load|unload)$/);
    if (m) {
      const md = models.find((x) => x.name === decodeURIComponent(m[1]));
      if (m[2] === 'load') { models.forEach((x) => { x.loaded = false; x.vram = null; }); md.loaded = true; md.vram = md.size * 1.15; }
      else { md.loaded = false; md.vram = null; }
      return { ok: true };
    }
    if (path === '/api/logout') { demoWho = { name: null, role: 'owner' }; return { ok: true }; }
    throw err('Unknown endpoint', 404);
  }

  async function del(path) {
    userGate('DELETE', path);
    if (path === '/api/jobs/history') { jobHist.list = []; jobHist.cleared = Date.now(); return { cleared: true }; }
    { const wm = path.match(/^\/api\/vm-install\/([^/]+)$/); if (wm) { const n = decodeURIComponent(wm[1]); if (!winJobs[n]) throw err('There is no installation for ' + n + '.', 404); delete winJobs[n]; return { name: n, removed: true }; } }
    if (/^\/api\/vm-media\/jobs\/[0-9a-f]{12}$/.test(path)) {
      const j = vmJobs[path.split('/').pop()]; if (!j) throw err('This download or unpacking is no longer known. Open the form again.', 404);
      if (j.state === 'running') { j.state = 'stopped'; j.finished = Date.now(); }
      return vmJobOut(j.id);
    }
    await wait(400);
    { const cm = path.match(/^\/api\/ai\/chats\/([^/]+)$/); if (cm) {
      const c = demoChat(cm[1]); demoChats.splice(demoChats.indexOf(c), 1); saveChats();
      return { removed: c.id };
    } }
    if (path.startsWith('/api/mixed-pools/')) { const r = mxRoute('DELETE', path); if (r !== undefined) return r; }
    if (path.startsWith('/api/pools/')) { const u = new URL(path, 'http://x'); const r = zpRoute('DELETE', u.pathname, null, u.searchParams); if (r !== undefined) return r; }
    { const lm = path.match(/^\/api\/share-links\/([0-9a-f]{8})$/); if (lm) {
      const i = demoLinks.findIndex((row) => row.id === lm[1]);
      if (i < 0) throw err('This link does not exist.', 404);
      demoLinks.splice(i, 1); return { removed: lm[1] };
    } }
    { const cm = path.match(/^\/api\/shortcuts\/([^/]+)$/); if (cm) return cutRemove(decodeURIComponent(cm[1])); }
    { const r = path.includes('/snapshots') ? snapRoute('DELETE', path) : path.startsWith('/api/sysbackups') ? sysRoute('DELETE', path) : /^\/api\/(peers|peer-backups)\//.test(path) ? peerRoute('DELETE', path) : undefined; if (r !== undefined) return r; }
    let m = path.match(/^\/api\/apps\/([^/?]+)(\?data=1)?$/);
    if (m) {
      const i = apps.findIndex((x) => x.id === decodeURIComponent(m[1]));
      if (i < 0) throw err('This app does not exist (anymore).', 404);
      if (!apps[i].storeId && !apps[i].custom) {
        if (/running|paused|restarting/i.test(apps[i].state)) throw err('Stop ' + apps[i].name + ' first. Then you can remove the container.', 409);
        const [a] = apps.splice(i, 1);
        return { removed: m[2] ? (a.dataDirs || []) : [], kept: [], container: true };
      }
      const [a] = apps.splice(i, 1);
      return { removed: m[2] ? a.dataDirs : [], kept: [] };
    }
    m = path.match(/^\/api\/vms\/([^/?]+)(\?disks=1)?$/);
    if (m) {
      const v = findVm(m[1]);
      if (v.state !== 'SHUTOFF') throw err('Turn the VM off first. Then you can remove it.', 409);
      vms.splice(vms.indexOf(v), 1);
      const s = slug(v.name);
      return { removed: m[2] ? ['/tank/vms/' + s + '/' + s + '.qcow2'] : [], kept: [] };
    }
    m = path.match(/^\/api\/docker-networks\/([^/]+)$/);
    if (m) return dnetDelete(decodeURIComponent(m[1]));
    m = path.match(/^\/api\/vm-networks\/([^/]+)$/);
    if (m) return vmNetDelete(decodeURIComponent(m[1]));
    if (path.startsWith('/api/backup/')) { const r = bkDel(path); if (r) return r; }
    { const q = parseFilesApi(path); if (q) { await wait(rnd(120, 280)); return filesRemove(q); } }
    m = path.match(/^\/api\/shares\/([^/]+)$/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      const i = shareList.findIndex((x) => x.name === name); if (i < 0) throw err('This shared folder no longer exists.', 404);
      shareList.splice(i, 1); delete shareTrees[name]; return { removed: name };
    }
    m = path.match(/^\/api\/share-users\/([^/]+)$/);
    if (m) return shareUserDelete(decodeURIComponent(m[1]));
    m = path.match(/^\/api\/share-groups\/([^/]+)$/);
    if (m) return shareGroupDelete(decodeURIComponent(m[1]));
    m = path.match(/^\/api\/ai\/models\/(.+)$/);
    if (m) { const i = models.findIndex((x) => x.name === decodeURIComponent(m[1])); if (i >= 0) models.splice(i, 1); return { ok: true }; }
    throw err('Unknown endpoint', 404);
  }

  async function stream(path, body, onLine, { signal } = {}) {
    const halt = () => { if (signal && signal.aborted) { const e = new Error('Stopped.'); e.name = 'AbortError'; throw e; } };
    if (path === '/api/ai/pull') {
      const total = rnd(1.8, 4.6) * GB;
      onLine({ status: 'pulling manifest' });
      await wait(500);
      for (let done = 0; done < total; done += total / 40) {
        onLine({ status: 'downloading', total, completed: Math.min(done, total) });
        await wait(110);
      }
      onLine({ status: 'verifying sha256 digest' }); await wait(400);
      onLine({ status: 'success' });
      if (!models.find((x) => x.name === body.name)) {
        models.push({ name: body.name.includes(':') ? body.name : body.name + ':latest', size: total, family: body.name.split(/[:/]/)[0],
          params: '?', quant: 'Q4_K_M', loaded: false, vram: null });
      }
      return;
    }
    if (path === '/api/ai/chat') {
      const cfg = demoAiCfg();
      if (cfg.enabled === false) throw err('AI is turned off. Turn it on in Settings.', 409);
      if (cfg.provider === 'off') throw err('No AI is connected yet. Choose one in Settings.', 409);
      // A saved chat: only the new question comes along; the chat is the context.
      const saved = body.chat ? demoChat(body.chat) : null;
      const q = saved ? String(body.content || '').trim() : (body.messages[body.messages.length - 1] || {}).content || '';
      if (!q) throw err('Type a question first.', 400);
      const earlier = saved ? saved.messages.filter((x) => x.content && !x.error).length : 0;
      const model = body.model || (saved && saved.model) || '';
      const turn = { content: '', thinking: '', tools: [], from: 0, secs: 0 };
      const send = onLine;
      onLine = (l) => {
        if (l.thinking) { if (!turn.from) turn.from = Date.now(); turn.thinking += l.thinking; }
        if (l.message && l.message.content) { if (turn.from && !turn.secs) turn.secs = Math.max(1, Math.round((Date.now() - turn.from) / 1000)); turn.content += l.message.content; }
        if (l.tool) turn.tools.push(l.tool.name);
        send(l);
      };
      const keep = (extra) => {
        if (!saved || !demoChats.includes(saved)) return;
        const at = new Date().toISOString();
        saved.messages.push({ role: 'user', content: q, at }, { role: 'assistant', content: turn.content, ...(turn.thinking ? { thinking: turn.thinking, secs: turn.secs || 1 } : {}),
          ...(turn.tools.length ? { tools: turn.tools } : {}), ...extra, at });
        if (!saved.title) saved.title = chatTitle(q);
        saved.model = model; saved.updated = at; saveChats();
      };
      try {
      let tool = '';
      if (/vm|virtual|virtuele/i.test(q)) tool = 'vms_list';
      else if (/file|bestand|map/i.test(q)) tool = 'files_places';
      else if (/opslag|storage|disk|schijf|pool/i.test(q)) tool = 'storage';
      else if (/app|container|jellyfin/i.test(q)) tool = 'apps_list';
      if (cfg.tools === false) tool = '';
      if (/qwen3|deepseek-r1|gpt-oss|magistral/i.test(model)) {
        const thought = 'The user asks: "' + q.slice(0, 60) + (q.length > 60 ? '…' : '') + '". ' + (tool ? 'I should look this up on the server first with ' + tool + '. ' : '')
          + 'This is the demo, so I will explain that and keep the answer short.';
        await wait(500);
        for (const word of thought.split(/(\s+)/)) { halt(); onLine({ thinking: word }); await wait(35); }
      }
      if (tool) { halt(); onLine({ tool: { name: tool } }); await wait(220); }
      const reply = (tool ? 'I looked that up on the sample server. ' : '') + 'This is demo mode, so I am not really running on your GPU. On your own server ' + model +
        ' would answer this here: "' + q.slice(0, 80) + (q.length > 80 ? '…' : '') + '".'
        + (earlier ? ' I also remember the ' + earlier + ' earlier messages in this chat.' : '') + ' With an RTX 3060 Ti an 8B model gets roughly 60 to 70 tokens per second.';
      await wait(350);
      for (const word of reply.split(/(\s+)/)) { halt(); onLine({ message: { content: word }, done: false }); await wait(28); }
      onLine({ done: true });
      keep({});
      } catch (e) { keep(e.name === 'AbortError' ? { stopped: true } : { error: e.message }); throw e; }
      return;
    }
    throw err('Unknown endpoint', 404);
  }

  async function put(path, body) {
    userGate('PUT', path);
    await wait(rnd(80, 220));
    if (path.startsWith('/api/vm-media/upload?')) {
      const name = vmMediaName(new URLSearchParams(path.split('?')[1]).get('name'));
      vmCheckNew(name);
      const size = (body && body.size) || 0;
      if (!/\.(xz|gz|bz2|zip)$/i.test(name)) { vmAdd(name, size); return { name, size }; }
      const id = vmJob({ kind: 'unpack', file: name, size, phase: 'unpack', name });
      return { name, size, job: vmJobOut(id) };
    }
    const q = parseFilesApi(path);
    if (!q) throw err('Unknown endpoint', 404);
    return filesPut(q, body);
  }
  // An upload with progress: about 60 MB/s, at most 6 seconds per file.
  function upload(path, file, { onProgress = () => {}, signal } = {}) {
    try { userGate('PUT', path); } catch (e) { return Promise.reject(e); }
    if (path.startsWith('/api/vm-media/upload?')) {
      try { vmCheckNew(vmMediaName(new URLSearchParams(path.split('?')[1]).get('name'))); } catch (e) { return Promise.reject(e); }
    }
    return new Promise((resolve, reject) => {
      const size = file.size || 0, secs = Math.min(6, Math.max(0.6, size / 60e6)), start = Date.now();
      const timer = setInterval(() => {
        const f = Math.min(1, (Date.now() - start) / 1000 / secs);
        onProgress(Math.round(size * f), size);
        if (f >= 1) { clearInterval(timer); put(path, file).then(resolve, reject); }
      }, 150);
      if (signal) signal.addEventListener('abort', () => { clearInterval(timer); const e = err('The upload was stopped.', 499); reject(e); }, { once: true });
    });
  }
  async function download(path) {
    await wait(rnd(80, 180));
    const q = parseFilesApi(path);
    if (!q) throw err('Unknown endpoint', 404);
    return filesDownload(q);
  }

  window.MajaOSDemo = { get, post, del, stream, put, upload, download, user: () => acct.user };
})();

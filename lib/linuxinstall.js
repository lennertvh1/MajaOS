'use strict';
/* Linux (Debian, Ubuntu Desktop/Server, Fedora) and Home Assistant OS installed by themselves, like Windows in
   lib/wininstall.js, whose job list, steps, reports and watching they share (`kind` on the job).

   - Debian: the netinst/DVD ISO with a preseed file, injected into the installer's initrd (virt-install --location
     + --initrd-inject), so it asks nothing.
   - Ubuntu (24.04 and later, server and desktop ISO): autoinstall from a small CIDATA disc (cloud-init nocloud),
     with `autoinstall` on the kernel line so it doesn't ask for a confirmation.
   - Fedora: the Everything/Server installer ISO with a kickstart file in the initrd (the Workstation Live ISO can't
     install from a kickstart, so it is refused with what to use instead).
   - Home Assistant OS: no installer at all: MajaOS downloads the newest disk image from GitHub and makes the VM.

   Every installed system tells MajaOS two things through http://<server>/api/vm-install/report/<token>/…:
   `specialize` at the end of the installation (late command / %post) and `done` at its first start (a one-shot
   systemd unit that removes itself). The password is only stored as a SHA-512 crypt hash in the answer files. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { run, httpError } = require('./system');

const RUN_DIR = '/run/majaos';
const SYSTEMS = ['debian', 'ubuntu', 'ubuntu-server', 'fedora'];

// The region choices of the wizard (the same ids as Windows' WIN_LOCALES): locale and keyboard of the installed system.
const LOCALES = {
  'nl-BE': { locale: 'nl_BE.UTF-8', keyboard: 'be' }, 'fr-BE': { locale: 'fr_BE.UTF-8', keyboard: 'be' },
  'nl-NL': { locale: 'nl_NL.UTF-8', keyboard: 'us' }, 'fr-FR': { locale: 'fr_FR.UTF-8', keyboard: 'fr' },
  'de-DE': { locale: 'de_DE.UTF-8', keyboard: 'de' }, 'en-GB': { locale: 'en_GB.UTF-8', keyboard: 'gb' },
  'en-US': { locale: 'en_US.UTF-8', keyboard: 'us' }, 'es-ES': { locale: 'es_ES.UTF-8', keyboard: 'es' },
};
// The least each system needs (vCPUs, GB memory, GB disk).
const MINIMUM = {
  debian: { server: [1, 1, 10], desktop: [2, 2, 20] },
  ubuntu: { server: [2, 2, 15], desktop: [2, 4, 25] },
  fedora: { server: [2, 2, 15], desktop: [2, 4, 25] },
  haos: { server: [2, 2, 0], desktop: [2, 2, 0] },
};
const RESERVED = ['root', 'daemon', 'bin', 'sys', 'sync', 'games', 'man', 'lp', 'mail', 'news', 'uucp', 'proxy', 'www-data', 'backup',
  'list', 'irc', 'nobody', 'admin', 'adm', 'sudo', 'wheel', 'systemd', 'messagebus', 'sshd', 'ubuntu', 'debian', 'fedora', 'user'];

const family = (os_) => (os_ === 'ubuntu-server' ? 'ubuntu' : os_);

// {os, user, password, profile} → {user, profile}, or a 400 with what is wrong.
function validateRequest(body) {
  const sys = String(body.os || '');
  if (!SYSTEMS.includes(sys)) throw httpError('Choose Debian, Ubuntu or Fedora.', 400);
  const user = String(body.user || '').trim();
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(user)) throw httpError('Choose a user name of 1 to 32 characters: lowercase letters, digits, - and _, starting with a letter.', 400);
  if (RESERVED.includes(user)) throw httpError('The user name ' + user + ' is used by the system. Choose another one.', 400);
  const password = String(body.password || '');
  if (password.length < 8) throw httpError('Choose a password of at least 8 characters.', 400);
  if (/[\x00-\x1f\x7f]/.test(password)) throw httpError('The password can\'t contain control characters.', 400);
  const profile = sys === 'ubuntu-server' ? 'server' : sys === 'ubuntu' ? 'desktop' : body.profile === 'server' ? 'server' : 'desktop';
  return { user, password, profile };
}

// The host name: the VM name in lowercase letters, digits and dashes.
function hostName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'vm';
}

// SHA-512 crypt hash (what /etc/shadow, preseed, autoinstall and kickstart all take). The password goes through stdin.
async function cryptPassword(password) {
  const out = await run('openssl', ['passwd', '-6', '-stdin'], { input: password + '\n', timeout: 15000 });
  const hash = out.trim();
  if (!/^\$6\$/.test(hash)) throw httpError('MajaOS couldn\'t make the password hash (openssl passwd -6).', 500);
  return hash;
}

/* ------------------------------------------------------------ the ISO */

// What is on the ISO: {distro: debian|ubuntu|fedora|mint|unknown, flavor: server|desktop, label, kernel, initrd, live}.
function detectTree(has, info) {
  const text = String(info || '');
  if (/linux mint/i.test(text)) return { distro: 'mint' };
  if (has('install.amd/vmlinuz') && /debian/i.test(text)) return { distro: 'debian', kernel: 'install.amd/vmlinuz', initrd: 'install.amd/initrd.gz' };
  if (has('casper/vmlinuz') && /ubuntu/i.test(text)) {
    return { distro: 'ubuntu', flavor: /server/i.test(text) ? 'server' : 'desktop', kernel: 'casper/vmlinuz', initrd: has('casper/initrd') ? 'casper/initrd' : 'casper/initrd.lz' };
  }
  if (has('images/pxeboot/vmlinuz')) return { distro: 'fedora', live: !has('images/install.img'), kernel: 'images/pxeboot/vmlinuz', initrd: 'images/pxeboot/initrd.img' };
  return { distro: 'unknown' };
}
async function inspectIso(file) {
  const label = (await run('blkid', ['-p', '-o', 'value', '-s', 'LABEL', file], { timeout: 15000 }).catch(() => '')).trim();
  fs.mkdirSync(RUN_DIR, { recursive: true });
  const dir = fs.mkdtempSync(path.join(RUN_DIR, 'linuxiso-'));
  try {
    await run('mount', ['-o', 'ro,loop', file, dir], { timeout: 30000 });
    try {
      const has = (f) => fs.existsSync(path.join(dir, f));
      let info = '';
      for (const f of ['.disk/info', '.treeinfo', '.discinfo']) { try { info += fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 4000) + '\n'; } catch { /* not there */ } }
      if (/fedora/i.test(info) === false && /fedora/i.test(label)) info += 'Fedora';
      return { label, ...detectTree(has, info) };
    } finally { await run('umount', [dir], { timeout: 30000 }).catch(() => {}); }
  } catch (e) {
    if (e.status) throw e;
    throw httpError('MajaOS can\'t read this ISO: ' + e.message, 400);
  } finally { try { fs.rmdirSync(dir); } catch { /* still mounted */ } }
}
// The ISO must belong to the system chosen in the wizard.
function checkIso(sys, iso) {
  const want = family(sys);
  const names = { debian: 'Debian', ubuntu: 'Ubuntu', fedora: 'Fedora' };
  if (iso.distro === 'mint') throw httpError('Linux Mint can\'t install by itself yet. Choose Other system and install it in the console.', 400);
  if (iso.distro !== want) throw httpError('This ISO is not an installation disc of ' + names[want] + '. Choose the ISO of ' + names[want] + '.', 400);
  if (want === 'fedora' && iso.live) throw httpError('The Fedora Workstation Live ISO can\'t install by itself. Use the Fedora Everything (netinstall) or Server ISO: MajaOS installs the desktop from there.', 400);
}

/* ------------------------------------------------------------ the answer files */

// The one-shot unit that says `done` at the first start, then removes itself. Tries for 5 minutes (the network
// may come up a bit later).
function reportUnit(report) {
  const done = report + '/done';
  return `[Unit]
Description=Tell MajaOS that the installation is ready
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'for i in $(seq 1 30); do curl -fsS -m 10 -X POST ${done} >/dev/null 2>&1 && break; wget -q -O /dev/null --post-data= ${done} && break; sleep 10; done; systemctl disable majaos-report.service; rm -f /etc/systemd/system/majaos-report.service'

[Install]
WantedBy=multi-user.target
`;
}

// Debian: a preseed for debian-installer. o: {host, user, hash, locale, keyboard, timezone, profile, report}
function buildPreseed(o) {
  const tasks = ['standard', 'ssh-server', ...(o.profile === 'desktop' ? ['desktop', 'gnome-desktop'] : [])].join(', ');
  const late = o.report
    ? 'cp /majaos-report.service /target/etc/systemd/system/majaos-report.service; in-target systemctl enable majaos-report.service; '
      + `wget -q -O /dev/null --post-data= ${o.report}/specialize || true`
    : 'true';
  return `# MajaOS: Debian installs by itself
d-i debian-installer/locale string ${o.locale}
d-i debian-installer/language string ${o.locale.slice(0, 2)}
d-i keyboard-configuration/xkb-keymap select ${o.keyboard}
d-i netcfg/choose_interface select auto
d-i netcfg/get_hostname string ${o.host}
d-i netcfg/get_domain string local
d-i netcfg/hostname string ${o.host}
d-i hw-detect/load_firmware boolean true
d-i mirror/country string manual
d-i mirror/http/hostname string deb.debian.org
d-i mirror/http/directory string /debian
d-i mirror/http/proxy string
d-i passwd/root-login boolean false
d-i passwd/user-fullname string ${o.user}
d-i passwd/username string ${o.user}
d-i passwd/user-password-crypted password ${o.hash}
d-i clock-setup/utc boolean true
d-i time/zone string ${o.timezone || 'Etc/UTC'}
d-i clock-setup/ntp boolean true
d-i partman-auto/method string regular
d-i partman-auto/choose_recipe select atomic
d-i partman-lvm/device_remove_lvm boolean true
d-i partman-md/device_remove_md boolean true
d-i partman-partitioning/confirm_write_new_label boolean true
d-i partman/choose_partition select finish
d-i partman/confirm boolean true
d-i partman/confirm_nooverwrite boolean true
d-i partman-efi/non_efi_system boolean true
d-i apt-setup/cdrom/set-first boolean false
d-i apt-setup/non-free-firmware boolean true
d-i apt-setup/contrib boolean true
tasksel tasksel/first multiselect ${tasks}
d-i pkgsel/include string curl qemu-guest-agent${o.profile === 'desktop' ? ' spice-vdagent' : ''}
d-i pkgsel/upgrade select full-upgrade
popularity-contest popularity-contest/participate boolean false
d-i grub-installer/only_debian boolean true
d-i grub-installer/bootdev string default
d-i preseed/late_command string ${late}
d-i finish-install/reboot_in_progress note
`;
}

// Ubuntu: autoinstall as cloud-init user-data (JSON is YAML too, so nothing needs quoting).
function buildUserData(o) {
  const late = o.report ? [
    `curl -fsS -m 10 -X POST ${o.report}/specialize || true`,
    `echo ${Buffer.from(reportUnit(o.report)).toString('base64')} | base64 -d > /target/etc/systemd/system/majaos-report.service`,
    'curtin in-target -- systemctl enable majaos-report.service',
  ] : [];
  const packages = ['qemu-guest-agent', 'curl', ...(o.profile === 'desktop' ? ['spice-vdagent'] : []), ...(o.profile === 'desktop' && o.flavor === 'server' ? ['ubuntu-desktop-minimal'] : [])];
  const autoinstall = {
    version: 1,
    locale: o.locale,
    keyboard: { layout: o.keyboard },
    timezone: o.timezone || 'Etc/UTC',
    identity: { hostname: o.host, username: o.user, realname: o.user, password: o.hash },
    ssh: { 'install-server': true, 'allow-pw': true },
    storage: { layout: { name: 'direct' } },
    updates: 'security',
    packages,
    'late-commands': late,
    shutdown: 'reboot',
  };
  return '#cloud-config\n' + JSON.stringify({ autoinstall }, null, 2) + '\n';
}

// Fedora: a kickstart for Anaconda.
function buildKickstart(o) {
  const env = o.profile === 'desktop' ? '@^workstation-product-environment' : '@^server-product-environment';
  const post = o.report ? `%post
cat > /etc/systemd/system/majaos-report.service <<'MAJAOS_EOF'
${reportUnit(o.report)}MAJAOS_EOF
systemctl enable majaos-report.service
curl -fsS -m 10 -X POST ${o.report}/specialize || true
%end
` : '';
  return `# MajaOS: Fedora installs by itself
text
lang ${o.locale}
keyboard --xlayouts=${o.keyboard}
timezone ${o.timezone || 'Etc/UTC'} --utc
network --bootproto=dhcp --hostname=${o.host} --activate
rootpw --lock
user --name=${o.user} --groups=wheel --password=${o.hash} --iscrypted
zerombr
clearpart --all --initlabel
autopart
bootloader
firstboot --disable
reboot

%packages
${env}
qemu-guest-agent
curl
${o.profile === 'desktop' ? 'spice-vdagent\n' : ''}%end

${post}`;
}

// A small ISO with the given files at its root.
async function makeDisc(file, files, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-answer-'));
  try {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text, { mode: 0o600 });
    await run('xorriso', ['-as', 'mkisofs', '-quiet', '-J', '-r', '-V', label, '-o', file, dir], { timeout: 60000 });
    fs.chmodSync(file, 0o600);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* ------------------------------------------------------------ starting */

function checkSizes(key, profile, body) {
  const [cpu, mem, disk] = MINIMUM[key][profile];
  if (Number(body.vcpus) < cpu || Number(body.memoryGb) < mem || (disk && Number(body.diskGb) < disk)) {
    throw httpError(disk ? `This system needs at least ${cpu} vCPUs, ${mem} GB memory and a disk of ${disk} GB.` : `This system needs at least ${cpu} vCPUs and ${mem} GB memory.`, 400);
  }
}

// body: {os, name, source, user, password, profile, locale, network, vcpus, memoryGb, diskGb, pool, hostdevs}
async function start(body) {
  const win = require('./wininstall');
  const vms = require('./vms');
  const sys = String(body.os || '');
  const who = validateRequest(body);
  const name = String(body.name || '').trim();
  win.checkFree(name);
  const opts = await vms.vmOptions();
  const source = String(body.source || '');
  let iso;
  if (path.isAbsolute(source)) iso = await require('./vmmedia').checkSource(source, 'iso');
  else {
    if (!opts.isos.some((f) => f.name === source)) throw httpError('Choose the installation ISO.', 400);
    iso = path.join(opts.isoDir, source);
  }
  vms.hostdevArgs(body.hostdevs, opts);
  checkSizes(family(sys), who.profile, body);
  if (opts.vmDirMissing) throw httpError('The folder for VM disks (' + opts.vmDir + ') does not exist. Create a pool in Storage first, or choose a folder in Settings → Storage.', 503);
  const tree = await inspectIso(iso);
  checkIso(sys, tree);

  const token = crypto.randomBytes(16).toString('hex');
  const network = String(body.network || opts.network);
  const report = await win.reportBase(network, token);
  const region = LOCALES[body.locale] || LOCALES['en-US'];
  const o = { host: hostName(name), user: who.user, hash: await cryptPassword(who.password), profile: who.profile, flavor: tree.flavor,
    locale: region.locale, keyboard: region.keyboard, timezone: require('./datetime').hostTimezone(), report };
  const dir = path.join(await vms.diskDirFor(body.pool ? String(body.pool) : null, opts), vms.slugify(name));
  fs.mkdirSync(dir, { recursive: true });

  // What virt-install gets: the installer's kernel from the ISO, the answer file in its initrd or on a CIDATA disc.
  const location = { kernel: tree.kernel, initrd: tree.initrd, args: '', inject: [] };
  const extraCdroms = [];
  const answer = [];
  if (sys === 'debian') {
    const pre = path.join(dir, 'preseed.cfg'), unit = path.join(dir, 'majaos-report.service');
    fs.writeFileSync(pre, buildPreseed(o), { mode: 0o600 });
    location.inject.push(pre); answer.push(pre);
    if (report) { fs.writeFileSync(unit, reportUnit(report), { mode: 0o600 }); location.inject.push(unit); answer.push(unit); }
    location.args = `auto=true priority=critical preseed/file=/preseed.cfg locale=${o.locale} keyboard-configuration/xkb-keymap=${o.keyboard} hostname=${o.host} domain=local`;
  } else if (family(sys) === 'ubuntu') {
    const disc = path.join(dir, 'cidata.iso');
    await makeDisc(disc, { 'user-data': buildUserData(o), 'meta-data': `instance-id: majaos-${token.slice(0, 8)}\nlocal-hostname: ${o.host}\n` }, 'CIDATA');
    extraCdroms.push(disc); answer.push(disc);
    location.args = 'autoinstall';
  } else {
    const ks = path.join(dir, 'ks.cfg');
    fs.writeFileSync(ks, buildKickstart(o), { mode: 0o600 });
    location.inject.push(ks); answer.push(ks);
    location.args = `inst.ks=file:/ks.cfg inst.stage2=hd:LABEL=${tree.label.replace(/ /g, '\\x20')}`;
  }
  const osId = family(sys) === 'ubuntu' ? 'ubuntu' : sys;
  let created;
  try {
    created = await vms.createVm({ name, os: osId, media: 'iso', source, network, vcpus: body.vcpus, memoryGb: body.memoryGb, diskGb: body.diskGb,
      pool: body.pool, hostdevs: body.hostdevs, description: body.description || '' }, { extraCdroms, location });
  } catch (e) {
    for (const f of answer) fs.rmSync(f, { force: true });
    try { fs.rmdirSync(dir); } catch { /* the VM's disk is there */ }
    throw e;
  }
  win.register(name, { kind: sys, token, network, reports: !!report, answers: answer, user: who.user, profile: who.profile });
  return { name, disk: created.disk, reports: !!report };
}

/* ------------------------------------------------------------ Ubuntu releases to download */

const UBUNTU_META = 'https://changelogs.ubuntu.com/meta-release';
const UBUNTU_RELEASES = 'https://releases.ubuntu.com/';
// The blocks of Ubuntu's meta-release file (Dist, Name, Version, Supported, …), the supported ones, newest first.
function parseMetaRelease(text) {
  const out = [];
  for (const block of String(text || '').split(/\n\s*\n/)) {
    const f = {};
    for (const line of block.split('\n')) { const m = line.match(/^([A-Za-z-]+):\s*(.*)$/); if (m) f[m[1]] = m[2].trim(); }
    const v = (f.Version || '').match(/^(\d{2}\.\d{2})(\.\d+)?(\s+LTS)?/);
    if (!f.Dist || !v || f.Supported !== '1') continue;
    out.push({ codename: f.Dist, name: f.Name || f.Dist, series: v[1], version: v[1] + (v[2] || ''), lts: !!v[3] });
  }
  return out.sort((a, b) => b.series.localeCompare(a.series));
}
// The ISOs in a release folder's SHA256SUMS: {desktop, server} = the file names for amd64.
function parseSums(text) {
  const r = { desktop: null, server: null };
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^[0-9a-f]{64}\s+\*?(ubuntu-[\d.]+-(desktop|live-server)-amd64\.iso)\s*$/);
    if (m) r[m[2] === 'desktop' ? 'desktop' : 'server'] = m[1];
  }
  return r;
}
let ubuntuCache = null;
async function getText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'MajaOS' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(url + ' answered ' + res.status);
  return res.text();
}
// The supported Ubuntu versions with their ISOs (kept 6 hours).
async function ubuntuVersions() {
  if (ubuntuCache && Date.now() - ubuntuCache.at < 6 * 3600e3) return { versions: ubuntuCache.versions };
  let list;
  try { list = parseMetaRelease(await getText(UBUNTU_META)); }
  catch (e) { throw httpError('MajaOS can\'t read the Ubuntu versions: ' + e.message + '. Check the server\'s internet connection.', 502); }
  const versions = [];
  for (const v of list.slice(0, 6)) {
    let isos;
    try { isos = parseSums(await getText(UBUNTU_RELEASES + v.series + '/SHA256SUMS')); } catch { continue; }
    if (!isos.desktop && !isos.server) continue;
    const ver = (isos.desktop || isos.server).match(/^ubuntu-([\d.]+)-/)[1];
    const file = (n) => (n ? { name: n, url: UBUNTU_RELEASES + v.series + '/' + n } : null);
    versions.push({ ...v, version: ver, desktop: file(isos.desktop), server: file(isos.server) });
  }
  if (!versions.length) throw httpError('MajaOS can\'t find any Ubuntu ISO on releases.ubuntu.com. Try again later.', 502);
  ubuntuCache = { at: Date.now(), versions };
  return { versions };
}
// Download one of those ISOs into the ISO folder (a job of lib/vmmedia.js). body: {version, flavor: desktop|server}
async function downloadUbuntu(body) {
  const { versions } = await ubuntuVersions();
  const v = versions.find((x) => x.version === String(body.version || '') || x.series === String(body.version || ''));
  if (!v) throw httpError('Ubuntu ' + body.version + ' isn\'t a version MajaOS can download. Choose another version.', 400);
  const iso = body.flavor === 'server' ? v.server : v.desktop;
  if (!iso) throw httpError('Ubuntu ' + v.version + ' has no ' + (body.flavor === 'server' ? 'server' : 'desktop') + ' ISO. Choose another version.', 400);
  const opts = await require('./vms').vmOptions();
  if (opts.isos.some((f) => f.name === iso.name)) return { name: iso.name, exists: true };
  return require('./vmmedia').download({ url: iso.url });
}

/* ------------------------------------------------------------ Home Assistant OS */

const HAOS_RELEASES = 'https://api.github.com/repos/home-assistant/operating-system/releases/latest';
// The asset of the KVM image in a release: haos_ova-<version>.qcow2.xz.
function haosAsset(release) {
  const a = (release && release.assets || []).find((x) => /^haos_ova-[\d.]+\.qcow2\.xz$/.test(x.name || ''));
  return a ? { name: a.name, url: a.browser_download_url, version: release.tag_name || null } : null;
}

// body: {name, network, vcpus, memoryGb, pool, hostdevs, autostart, source (an own image: a name in the ISO folder or a full path; else the newest is downloaded)}
async function startHaos(body) {
  const win = require('./wininstall');
  const vms = require('./vms');
  const name = String(body.name || '').trim();
  win.checkFree(name);
  const opts = await vms.vmOptions();
  vms.hostdevArgs(body.hostdevs, opts);
  checkSizes('haos', 'server', body);
  if (opts.vmDirMissing) throw httpError('The folder for VM disks (' + opts.vmDir + ') does not exist. Create a pool in Storage first, or choose a folder in Settings → Storage.', 503);
  if (await vms.exists(name)) throw httpError('A VM named ' + name + ' already exists.', 409);
  const vm = { name, network: String(body.network || opts.network), vcpus: body.vcpus, memoryGb: body.memoryGb, pool: body.pool || null,
    hostdevs: body.hostdevs || [], autostart: body.autostart !== false };
  // An image of the user's own: a disk file in the ISO folder or a full path on a pool.
  if (body.source) {
    const src = String(body.source);
    if (src.startsWith('/')) await require('./vmmedia').checkSource(src, 'disk');
    else {
      const f = opts.images.find((x) => x.name === src);
      if (!f) throw httpError('The image ' + src + ' isn\'t in the ISO folder. Choose another image.', 400);
      if (f.usedBy) throw httpError('The image ' + src + ' is the disk of the VM ' + f.usedBy + '. Choose another image.', 409);
    }
    win.register(name, { kind: 'haos', network: vm.network, reports: false, media: null, image: src, version: null, own: true, spec: vm });
    return { name, version: null, downloading: false };
  }
  let release;
  try {
    const res = await fetch(HAOS_RELEASES, { headers: { 'User-Agent': 'MajaOS', Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('GitHub answered ' + res.status);
    release = await res.json();
  } catch (e) { throw httpError('MajaOS can\'t find the newest Home Assistant OS: ' + e.message + '. Check the server\'s internet connection.', 502); }
  const asset = haosAsset(release);
  if (!asset) throw httpError('The newest release of Home Assistant OS has no image for VMs. Try again later.', 502);
  const image = asset.name.replace(/\.xz$/, '');
  const ready = opts.images.some((f) => f.name === image && !f.usedBy);
  let media = null;
  if (!ready && !opts.images.some((f) => f.name === image)) media = await require('./vmmedia').download({ url: asset.url });
  win.register(name, { kind: 'haos', network: vm.network, reports: false, media: media ? media.id : null, image, version: asset.version, spec: vm });
  return { name, version: asset.version, downloading: !!media };
}

// Every tick of lib/wininstall.js for a Home Assistant OS job: wait for the download, make the VM, wait for its address.
async function tickHaos(j, win) {
  const vms = require('./vms');
  if (j.step === 'prepare') {
    if (j.media) {
      let m;
      try { m = require('./vmmedia').getJob(j.media); } catch { m = { state: 'failed', error: 'The download is no longer known.' }; }
      j.downloaded = m.bytes || 0; j.total = m.total || null; j.phase = m.phase;
      if (m.state === 'running') return;
      if (m.state !== 'done') { j.error = 'Downloading Home Assistant OS failed: ' + (m.error || m.state); win.setStep(j, 'prepare', 'failed'); return; }
      j.image = m.name || j.image;
    }
    win.setStep(j, 'prepare', 'done'); win.setStep(j, 'boot', 'running');
    try {
      await vms.createVm({ ...j.spec, os: 'haos', media: 'disk', source: j.image, webui: 'http://[IP]:8123', delay: 0 });
    } catch (e) { j.error = e.message; win.setStep(j, 'boot', 'failed'); }
    return;
  }
  if (j.step === 'boot') {
    const v = (await vms.listVms().catch(() => [])).find((x) => x.name === j.vm);
    if (!v) { j.error = 'The VM is gone.'; win.setStep(j, 'boot', 'failed'); return; }
    if (v.ips && v.ips.length) { j.address = v.ips[0]; win.setStep(j, 'boot', 'done'); win.setStep(j, 'ready', 'done'); j.done = Date.now(); }
  }
}

module.exports = { SYSTEMS, LOCALES, MINIMUM, validateRequest, hostName, cryptPassword, detectTree, checkIso, reportUnit, buildPreseed,
  buildUserData, buildKickstart, haosAsset, parseMetaRelease, parseSums, ubuntuVersions, downloadUbuntu, start, startHaos, tickHaos };

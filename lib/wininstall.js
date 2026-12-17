/* Windows installed by itself (New VM → Windows, installed automatically): the user gives a Windows 10/11 ISO, a user
   name, a password and a network; MajaOS writes an answer file (autounattend.xml) on a small second disc, creates the
   VM, presses a key for "Press any key to boot from CD", and follows the installation:
     prepare → boot → copy (Windows Setup copies its files) → setup (devices, settings, the account) → ready.
   Windows reports itself through a one-time address (report): from the specialize pass and at the first sign-in.
   virt-install's first boot ends with on_reboot=destroy, so the VM goes off once when Setup has copied its files:
   MajaOS starts it again (tick) and that ends the copy step, also without reports. Without reports (a network the VM
   can't reach the server from) the last steps can't be seen; the browser says so and the console shows where it is. The password is only in the answer file, which is removed at the end. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { run, httpError, wait } = require('./system');

const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const STATE = path.join(DATA_DIR, 'wininstall.json');
const RUN_DIR = '/run/majaos';
const CONN = 'qemu:///system';
const virsh = (args, o = {}) => run('virsh', ['-c', CONN, ...args], { timeout: 30000, ...o });

const STEPS = ['prepare', 'boot', 'copy', 'setup', 'ready'];
// Linux installations (lib/linuxinstall.js) share these jobs (`kind` on the job; without one: windows).
// Home Assistant OS has no installer: download, start, ready.
const STEPS_FOR = { haos: ['prepare', 'boot', 'ready'] };
const stepsOf = (j) => STEPS_FOR[j.kind] || STEPS;

// Windows' own generic setup keys: they choose the edition and don't activate anything.
const EDITIONS = { pro: 'VK7JG-NPHTM-C97JM-9MPGT-3V66T', home: 'YTMG3-N6DKC-DKB77-7M9GH-8HVX7' };
// Keyboard and region (locale names Windows takes for InputLocale, SystemLocale and UserLocale).
const LOCALES = ['nl-BE', 'fr-BE', 'nl-NL', 'fr-FR', 'de-DE', 'en-GB', 'en-US', 'es-ES'];
// The server's time zone → Windows' name for it. Other zones: Windows keeps its own default.
const TIMEZONES = {
  'Europe/Brussels': 'Romance Standard Time', 'Europe/Paris': 'Romance Standard Time', 'Europe/Madrid': 'Romance Standard Time',
  'Europe/Copenhagen': 'Romance Standard Time', 'Europe/Amsterdam': 'W. Europe Standard Time', 'Europe/Berlin': 'W. Europe Standard Time',
  'Europe/Luxembourg': 'W. Europe Standard Time', 'Europe/Rome': 'W. Europe Standard Time', 'Europe/Vienna': 'W. Europe Standard Time',
  'Europe/Zurich': 'W. Europe Standard Time', 'Europe/Stockholm': 'W. Europe Standard Time', 'Europe/Oslo': 'W. Europe Standard Time',
  'Europe/London': 'GMT Standard Time', 'Europe/Dublin': 'GMT Standard Time', 'Europe/Lisbon': 'GMT Standard Time',
  'Europe/Warsaw': 'Central European Standard Time', 'Europe/Prague': 'Central Europe Standard Time', 'Europe/Budapest': 'Central Europe Standard Time',
  'Europe/Helsinki': 'FLE Standard Time', 'Europe/Athens': 'GTB Standard Time',
  'America/New_York': 'Eastern Standard Time', 'America/Chicago': 'Central Standard Time', 'America/Denver': 'Mountain Standard Time',
  'America/Los_Angeles': 'Pacific Standard Time', UTC: 'UTC', 'Etc/UTC': 'UTC',
};

/* ------------------------------------------------------------ checks */

// lang.ini of the ISO (sources/lang.ini): the languages under [Available UI Languages], as Windows writes them (nl-NL).
function parseLangIni(text) {
  const out = [];
  let inList = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.trim();
    if (/^\[.*\]$/.test(l)) { inList = /^\[available ui languages\]$/i.test(l); continue; }
    const m = inList && l.match(/^([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\s*=/);
    if (m) out.push(langName(m[1]));
  }
  return out;
}
// nl-nl → nl-NL, sr-latn-rs → sr-Latn-RS.
function langName(s) {
  return String(s).split('-').map((p, i) => (i === 0 ? p.toLowerCase() : p.length === 4 ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p.toUpperCase())).join('-');
}
// The ISO's label says what it is: CCCOMA_X64FRE_NL-NL_DV9 (Windows 11), SSS_X64FREE_… (Server), …_A64FRE… (ARM).
function labelKind(label) {
  const l = String(label || '').toUpperCase();
  if (/^SSS_|SERVER/.test(l)) return 'server';
  if (/_A64/.test(l)) return 'arm';
  return 'client';
}

const USER_BAD = /["/\\[\]:;|=,+*?<>@%]/;
const RESERVED = ['administrator', 'guest', 'defaultaccount', 'wdagutilityaccount', 'system', 'none'];
// Everything the form sends, checked; the ISO is checked separately (inspectIso).
function validateRequest(body) {
  const user = String(body.user || '').trim();
  if (!user) throw httpError('Fill in a user name for Windows.', 400);
  if (user.length > 20) throw httpError('A Windows user name has at most 20 characters.', 400);
  if (USER_BAD.test(user) || /[\x00-\x1f]/.test(user) || /\.$/.test(user)) throw httpError('A Windows user name can\'t contain " / \\ [ ] : ; | = , + * ? < > @ % or end with a dot.', 400);
  if (RESERVED.includes(user.toLowerCase())) throw httpError('Windows already uses the name ' + user + '. Choose another user name.', 400);
  const password = String(body.password == null ? '' : body.password);
  if (password.length > 127) throw httpError('A Windows password has at most 127 characters.', 400);
  if (/[\x00-\x1f\x7f]/.test(password)) throw httpError('The password can\'t contain control characters.', 400);
  const edition = String(body.edition || 'pro');
  if (!EDITIONS[edition]) throw httpError('Choose Windows Pro or Home.', 400);
  const locale = String(body.locale || 'en-US');
  if (!LOCALES.includes(locale)) throw httpError('Choose a keyboard and region from the list.', 400);
  return { user, password, edition, locale };
}

// The VM's name as a Windows computer name: letters, digits and -, at most 15, not only digits.
function computerName(name) {
  const n = String(name || '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 15).replace(/-+$/, '');
  return !n || /^\d+$/.test(n) ? 'WINDOWS' : n.toUpperCase();
}

/* ------------------------------------------------------------ the answer file */

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const COMPONENT = (name) => `<component name="${name}" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">`;
// A command that tells MajaOS a step was reached. curl.exe is part of Windows 10 (1803) and 11; a failure never stops setup.
const reportCommand = (url) => `cmd /c "curl.exe -s -m 10 --retry 12 --retry-delay 5 --retry-connrefused -X POST ${url} || exit /b 0"`;

// o: {lang (the ISO's language, e.g. nl-NL), locale, user, password ('' = an account without a password, which then
//   always signs in by itself), edition, computer, timezone (Windows name or null), report (base address or null)}
// Remote Desktop on (Pro only: Home can't be an RDP host). The firewall group by its resource id, so it works in every language.
const RDP_ON = 'reg add "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server" /v fDenyTSConnections /t REG_DWORD /d 0 /f';
const RDP_FIREWALL = 'netsh advfirewall firewall set rule group="@FirewallAPI.dll,-28752" new enable=Yes';
function buildUnattend(o) {
  const locales = (ui) => `<InputLocale>${xml(o.locale)}</InputLocale>
      ${ui ? `<SetupUILanguage><UILanguage>${xml(o.lang)}</UILanguage></SetupUILanguage>\n      ` : ''}<SystemLocale>${xml(o.locale)}</SystemLocale>
      <UILanguage>${xml(o.lang)}</UILanguage>
      <UserLocale>${xml(o.locale)}</UserLocale>`;
  const run = (order, cmd) => `<RunSynchronousCommand wcm:action="add"><Order>${order}</Order><Path>${xml(cmd)}</Path></RunSynchronousCommand>`;
  const lab = ['BypassTPMCheck', 'BypassSecureBootCheck', 'BypassRAMCheck']
    .map((k, i) => run(i + 1, `reg add HKLM\\SYSTEM\\Setup\\LabConfig /v ${k} /t REG_DWORD /d 1 /f`)).join('\n        ');
  const part = (order, type, extra) => `<CreatePartition wcm:action="add"><Order>${order}</Order><Type>${type}</Type>${extra}</CreatePartition>`;
  const fmt = (order, extra) => `<ModifyPartition wcm:action="add"><Order>${order}</Order><PartitionID>${order}</PartitionID>${extra}</ModifyPartition>`;
  const pw = `<Password><Value>${xml(o.password)}</Value><PlainText>true</PlainText></Password>`;
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by MajaOS for an automatic installation. -->
<unattend xmlns="urn:schemas-microsoft-com:unattend" xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <settings pass="windowsPE">
    ${COMPONENT('Microsoft-Windows-International-Core-WinPE')}
      ${locales(true)}
    </component>
    ${COMPONENT('Microsoft-Windows-Setup')}
      <DiskConfiguration>
        <Disk wcm:action="add">
          <DiskID>0</DiskID>
          <WillWipeDisk>true</WillWipeDisk>
          <CreatePartitions>
            ${part(1, 'EFI', '<Size>300</Size>')}
            ${part(2, 'MSR', '<Size>16</Size>')}
            ${part(3, 'Primary', '<Extend>true</Extend>')}
          </CreatePartitions>
          <ModifyPartitions>
            ${fmt(1, '<Format>FAT32</Format><Label>System</Label>')}
            ${fmt(2, '')}
            ${fmt(3, '<Format>NTFS</Format><Label>Windows</Label><Letter>C</Letter>')}
          </ModifyPartitions>
        </Disk>
      </DiskConfiguration>
      <ImageInstall><OSImage><InstallTo><DiskID>0</DiskID><PartitionID>3</PartitionID></InstallTo></OSImage></ImageInstall>
      <RunSynchronous>
        ${lab}
      </RunSynchronous>
      <UserData>
        <AcceptEula>true</AcceptEula>
        <ProductKey><Key>${EDITIONS[o.edition]}</Key><WillShowUI>OnError</WillShowUI></ProductKey>
      </UserData>
    </component>
  </settings>
  <settings pass="specialize">
    ${COMPONENT('Microsoft-Windows-Shell-Setup')}
      <ComputerName>${xml(o.computer)}</ComputerName>
      ${o.timezone ? `<TimeZone>${xml(o.timezone)}</TimeZone>` : ''}
    </component>
    ${COMPONENT('Microsoft-Windows-Deployment')}
      <RunSynchronous>
        ${run(1, 'reg add HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\OOBE /v BypassNRO /t REG_DWORD /d 1 /f')}
        ${o.edition === 'pro' ? run(2, RDP_ON) + run(3, RDP_FIREWALL) : ''}
        ${o.report ? run(4, reportCommand(o.report + '/specialize')) : ''}
      </RunSynchronous>
    </component>
  </settings>
  <settings pass="oobeSystem">
    ${COMPONENT('Microsoft-Windows-International-Core')}
      ${locales(false)}
    </component>
    ${COMPONENT('Microsoft-Windows-Shell-Setup')}
      <AutoLogon>
        ${pw}
        <Enabled>true</Enabled>
        ${o.password ? '<LogonCount>1</LogonCount>' : ''}
        <Username>${xml(o.user)}</Username>
      </AutoLogon>
      ${o.report ? `<FirstLogonCommands>
        <SynchronousCommand wcm:action="add"><Order>1</Order><CommandLine>${xml(reportCommand(o.report + '/done'))}</CommandLine><Description>Tell MajaOS that Windows is ready</Description></SynchronousCommand>
      </FirstLogonCommands>` : ''}
      <OOBE>
        <HideEULAPage>true</HideEULAPage>
        <HideLocalAccountScreen>true</HideLocalAccountScreen>
        <HideOEMRegistrationScreen>true</HideOEMRegistrationScreen>
        <HideOnlineAccountScreens>true</HideOnlineAccountScreens>
        <HideWirelessSetupInOOBE>true</HideWirelessSetupInOOBE>
        <ProtectYourPC>3</ProtectYourPC>
      </OOBE>
      ${o.timezone ? `<TimeZone>${xml(o.timezone)}</TimeZone>` : ''}
      <UserAccounts>
        <LocalAccounts>
          <LocalAccount wcm:action="add">
            ${pw}
            <Description>${xml(o.user)}</Description>
            <DisplayName>${xml(o.user)}</DisplayName>
            <Group>Administrators</Group>
            <Name>${xml(o.user)}</Name>
          </LocalAccount>
        </LocalAccounts>
      </UserAccounts>
    </component>
  </settings>
</unattend>
`;
}

/* ------------------------------------------------------------ the ISO and the answer disc */

// Windows ISOs are UDF (the ISO 9660 part only holds a README), so the ISO is mounted read-only to look inside.
async function inspectIso(file) {
  const label = (await run('blkid', ['-p', '-o', 'value', '-s', 'LABEL', file], { timeout: 15000 }).catch(() => '')).trim();
  const kind = labelKind(label);
  if (kind === 'server') throw httpError('This is a Windows Server ISO. The automatic installation is for Windows 10 and 11.', 400);
  if (kind === 'arm') throw httpError('This ISO is for ARM computers. Choose the x64 ISO of Windows.', 400);
  fs.mkdirSync(RUN_DIR, { recursive: true });
  const dir = fs.mkdtempSync(path.join(RUN_DIR, 'winiso-'));
  try {
    await run('mount', ['-o', 'ro,loop', file, dir], { timeout: 30000 });
    try {
      const has = (f) => fs.existsSync(path.join(dir, 'sources', f));
      if (!has('install.wim') && !has('install.esd') && !has('install.swm')) throw httpError('This ISO is not a Windows installation disc (it has no sources/install.wim or install.esd).', 400);
      let langs = [];
      try { langs = parseLangIni(fs.readFileSync(path.join(dir, 'sources', 'lang.ini'), 'latin1')); } catch { /* older media */ }
      return { label, language: langs[0] || 'en-US', languages: langs };
    } finally { await run('umount', [dir], { timeout: 30000 }).catch(() => {}); }
  } catch (e) {
    if (e.status) throw e;
    throw httpError('MajaOS can\'t read this ISO: ' + e.message, 400);
  } finally { try { fs.rmdirSync(dir); } catch { /* still mounted */ } }
}

// The answer file on a small ISO with only autounattend.xml (Joliet keeps its name): Windows Setup looks for it
// at the root of every disc.
async function makeAnswerDisc(file, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-unattend-'));
  try {
    fs.writeFileSync(path.join(dir, 'autounattend.xml'), text, { mode: 0o600 });
    await run('xorriso', ['-as', 'mkisofs', '-quiet', '-J', '-r', '-V', 'MAJAOS_ANSWER', '-o', file, dir], { timeout: 60000 });
    fs.chmodSync(file, 0o600);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* ------------------------------------------------------------ jobs */

let jobs = null;
const load = () => { if (!jobs) { try { jobs = JSON.parse(fs.readFileSync(STATE, 'utf8')).jobs || {}; } catch { jobs = {}; } } return jobs; };
const save = () => { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ jobs: load() }, null, 2), { mode: 0o600 }); } catch { /* best effort */ } };
const now = () => Date.now();
function setStep(j, id, state) {
  j.steps[id] = { state, at: now() };
  if (state === 'running') j.step = id;
}

// Where the VM can reach MajaOS: the server's address on the VM's bridge, or the host side of a libvirt network.
async function reportBase(network, token) {
  const [kind, name] = String(network || '').split(':');
  let host = null;
  try {
    const nets = await require('./vmnet').listVmNetworks();
    if (kind === 'bridge') host = ((nets.bridges.find((b) => b.name === name) || {}).address || '').replace(/\/\d+$/, '');
    else if (kind === 'network') host = (nets.networks.find((n) => n.name === name) || {}).address || null;
  } catch { /* fall back below */ }
  if (!host && kind === 'bridge') host = require('./issue').homeIpv4();
  if (!host) return null;
  const port = require('./settings').listenPort();
  return `http://${host}${port === 80 ? '' : ':' + port}/api/vm-install/report/${token}`;
}

// No second installation for a VM that is still being installed.
function checkFree(name) {
  if (load()[name] && !load()[name].done && !load()[name].error) throw httpError('An installation for ' + name + ' is already running.', 409);
}
// A new job (also from lib/linuxinstall.js): {kind, token, network, reports, answers, user, …}.
function register(name, fields) {
  const j = { vm: name, started: now(), steps: {}, step: null, written: 0, ...fields };
  if (j.kind === 'haos') setStep(j, 'prepare', 'running');
  else { setStep(j, 'prepare', 'done'); setStep(j, 'boot', 'running'); }
  load()[name] = j; save();
  return j;
}

// body: {name, source, user, password, edition, locale, network, vcpus, memoryGb, diskGb, pool, hostdevs}
async function start(body) {
  const vms = require('./vms');
  const who = validateRequest(body);
  const name = String(body.name || '').trim();
  checkFree(name);
  const opts = await vms.vmOptions();
  const source = String(body.source || '');
  let iso;
  if (path.isAbsolute(source)) iso = await require('./vmmedia').checkSource(source, 'iso');
  else {
    if (!opts.isos.some((f) => f.name === source)) throw httpError('Choose the Windows ISO.', 400);
    iso = path.join(opts.isoDir, source);
  }
  vms.hostdevArgs(body.hostdevs, opts); // the devices are checked before anything is made
  if (Number(body.vcpus) < 2 || Number(body.memoryGb) < 4 || Number(body.diskGb) < 64) throw httpError('Windows 11 needs at least 2 vCPUs, 4 GB memory and a disk of 64 GB.', 400);
  const info = await inspectIso(iso);
  if (opts.vmDirMissing) throw httpError('The folder for VM disks (' + opts.vmDir + ') does not exist. Create a pool in Storage first, or choose a folder in Settings → Storage.', 503);
  const token = crypto.randomBytes(16).toString('hex');
  const network = String(body.network || opts.network);
  const report = await reportBase(network, token);
  const dir = path.join(await vms.diskDirFor(body.pool ? String(body.pool) : null, opts), vms.slugify(name));
  const answer = path.join(dir, 'autounattend.iso');
  fs.mkdirSync(dir, { recursive: true });
  await makeAnswerDisc(answer, buildUnattend({
    ...who, lang: info.language, computer: computerName(name), report,
    timezone: TIMEZONES[require('./datetime').hostTimezone()] || null,
  }));
  let created;
  try {
    created = await vms.createVm({ name, os: 'windows11', media: 'iso', source, network, vcpus: body.vcpus, memoryGb: body.memoryGb, diskGb: body.diskGb,
      pool: body.pool, hostdevs: body.hostdevs, description: body.description || '' }, { extraCdroms: [answer] });
  } catch (e) {
    fs.rmSync(answer, { force: true }); try { fs.rmdirSync(dir); } catch { /* the VM's disk is there */ }
    throw e;
  }
  const j = { vm: name, token, started: now(), network, reports: !!report, answer, language: info.language, user: who.user, steps: {}, step: null, written: 0 };
  setStep(j, 'prepare', 'done'); setStep(j, 'boot', 'running');
  load()[name] = j; save();
  pressKeys(name);
  return { name, disk: created.disk, language: info.language, reports: !!report };
}

// "Press any key to boot from CD or DVD…": Enter every second, but only until Windows Setup reads its own files
// from the disc (boot.wim, hundreds of MB): an Enter that reaches Setup itself asks whether to quit it. Before the
// key only the boot manager is read (a few MB). At most 40 s.
const SETUP_READING = 64 * 1024 * 1024;
async function pressKeys(name) {
  const j0 = load()[name];
  let target = null;
  for (let i = 0; i < 40; i++) {
    if (!target) {
      try { const d = parseBlkList(await virsh(['domblklist', name, '--details'], { timeout: 5000 })).find((x) => x.device === 'cdrom' && x.source !== (j0 && j0.answer)); target = d ? d.target : null; } catch { /* not started yet */ }
    }
    if (target && i >= 2) {
      const read = await virsh(['domblkstat', name, target], { timeout: 5000 }).then(parseRead, () => null);
      if (read != null && read > SETUP_READING) break;
    }
    await virsh(['send-key', name, 'KEY_ENTER'], { timeout: 5000 }).catch(() => {});
    await wait(1000);
  }
  const j = load()[name];
  if (j && j.steps.boot && j.steps.boot.state === 'running') { setStep(j, 'boot', 'done'); setStep(j, 'copy', 'running'); save(); }
}

// virsh domblklist --details: [{type, device, target, source}].
function parseBlkList(text) {
  return String(text || '').split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 4 && /^(disk|cdrom)$/.test(c[1]))
    .map((c) => ({ type: c[0], device: c[1], target: c[2], source: c.slice(3).join(' ') }));
}
// virsh domblkstat <vm> <target>: "sda wr_bytes 123" → bytes written.
function parseWritten(text) { const m = String(text || '').match(/wr_bytes\s+(\d+)/); return m ? Number(m[1]) : null; }
function parseRead(text) { const m = String(text || '').match(/rd_bytes\s+(\d+)/); return m ? Number(m[1]) : null; }

async function domState(name) { return (await virsh(['domstate', name], { timeout: 10000 })).trim().toLowerCase(); }

// Every 5 s: the VM still runs, and how much setup wrote to the disk.
async function tick() {
  for (const j of Object.values(load())) {
    if (j.done || (j.error && !j.paused)) continue;
    if (j.kind === 'haos') { await require('./linuxinstall').tickHaos(j, { setStep }).catch((e) => { j.error = e.message; }); continue; }
    const linux = j.kind && j.kind !== 'windows';
    let state;
    try { state = await domState(j.vm); }
    catch { j.error = 'The VM is gone.'; setStep(j, j.step || 'copy', 'failed'); save(); continue; }
    // virt-install's first boot ends with on_reboot=destroy: when Setup restarts after copying its files the VM goes
    // off once. Start it again: from now on it starts from its own disk, and copying is done.
    // Linux: the installer ends with a reboot too (virt-install's --location install has on_reboot=destroy), often
    // after it reported the end of the installation (setup).
    if (state === 'shut off' && !j.restarted && (j.step === 'copy' || (linux && j.step === 'setup'))) {
      j.restarted = now(); if (j.step === 'copy') setStep(j, 'copy', 'done'); setStep(j, 'setup', 'running'); save();
      await virsh(['start', j.vm], { timeout: 60000 }).catch((e) => { j.error = 'MajaOS couldn\'t start the VM again after the first restart: ' + e.message; j.paused = true; });
      continue;
    }
    if (state === 'shut off' && j.steps.boot && j.steps.boot.state === 'done') {
      if (j.paused) continue;
      j.error = linux ? 'The VM was turned off before the installation was ready. Start it again: it goes on where it was.'
        : 'The VM was turned off before Windows was ready. Start it again: the installation goes on where it was.';
      j.paused = true; save(); continue;
    }
    if (state === 'running' && j.paused) { delete j.paused; delete j.error; save(); }
    // Linux has no key to press: the installer runs as soon as it has written to the disk.
    if (linux && j.step === 'boot' && (j.written || 0) > 100 * 1024 * 1024) { setStep(j, 'boot', 'done'); setStep(j, 'copy', 'running'); save(); }
    // Without reports (the VM can't reach MajaOS): ready 10 minutes after the first start from its own disk.
    if (!j.reports && j.restarted && state === 'running' && now() - j.restarted > 10 * 60000) {
      setStep(j, 'setup', 'done'); setStep(j, 'ready', 'running'); await finish(j); continue;
    }
    try {
      const disks = parseBlkList(await virsh(['domblklist', j.vm, '--details'], { timeout: 10000 }));
      const d = disks.find((x) => x.device === 'disk');
      if (d) { const w = parseWritten(await virsh(['domblkstat', j.vm, d.target], { timeout: 10000 })); if (w != null) j.written = Math.max(j.written || 0, w); }
    } catch { /* next time */ }
  }
}
function forgetOld() {
  const list = load();
  for (const [k, j] of Object.entries(list)) if (j.done && now() - j.done > 24 * 3600000) delete list[k];
}

// Windows says a step was reached (from the VM, without sign-in). Unknown tokens: null.
async function report(token, step) {
  const j = Object.values(load()).find((x) => x.token && x.token.length === String(token).length && crypto.timingSafeEqual(Buffer.from(x.token), Buffer.from(String(token))));
  if (!j || !/^(specialize|done)$/.test(step)) return null;
  if (j.done) return { ok: true };
  for (const id of ['boot', 'copy']) if (!j.steps[id] || j.steps[id].state !== 'done') setStep(j, id, 'done');
  if (step === 'specialize') { if (!j.steps.setup || j.steps.setup.state !== 'running') setStep(j, 'setup', 'running'); save(); return { ok: true }; }
  setStep(j, 'setup', 'done'); setStep(j, 'ready', 'running'); save();
  await finish(j);
  return { ok: true };
}

// Windows is ready: take out both discs and remove the answer file (it holds the password).
async function finish(j) {
  try {
    const disks = parseBlkList(await virsh(['domblklist', j.vm, '--details'], { timeout: 10000 }));
    for (const d of disks.filter((x) => x.device === 'cdrom' && x.source && x.source !== '-')) {
      await virsh(['change-media', j.vm, d.target, '--eject', '--live', '--config', '--force']).catch(() => {});
    }
  } catch { /* the discs stay; the answer file goes anyway */ }
  removeAnswer(j);
  setStep(j, 'ready', 'done');
  j.done = now(); delete j.error; save();
}
function removeAnswer(j) {
  for (const f of [j.answer, ...(j.answers || [])].filter(Boolean)) fs.rmSync(f, { force: true });
  delete j.answer; delete j.answers;
}

// Stop following: the answer disc is taken out and removed (after the copy step Windows has its own copy of it).
async function dismiss(name) {
  const j = load()[name];
  if (!j) throw httpError('There is no installation for ' + name + '.', 404);
  const files = [j.answer, ...(j.answers || [])].filter(Boolean);
  if (files.length) {
    try {
      const disks = parseBlkList(await virsh(['domblklist', name, '--details'], { timeout: 10000 }));
      for (const d of disks.filter((x) => files.includes(x.source))) await virsh(['change-media', name, d.target, '--eject', '--live', '--config', '--force']).catch(() => {});
    } catch { /* the VM is gone */ }
    removeAnswer(j);
  }
  delete load()[name]; save();
  return { name, removed: true };
}

// For the browser: the job without its token.
function view(j) {
  if (!j) return null;
  const { token, answer, answers, spec, ...rest } = j;
  return { ...rest, kind: j.kind || 'windows', steps: stepsOf(j).map((id) => ({ id, state: (j.steps[id] || {}).state || 'waiting', at: (j.steps[id] || {}).at || null })), quiet: !j.done && !j.error && j.step === 'copy' && now() - j.started > 2 * 3600000 };
}
// Every installation MajaOS follows (for the Jobs list in the header).
function all() { return Object.values(load()).map(view); }
function progress(name) { const j = load()[name]; if (!j) throw httpError('There is no installation for ' + name + '.', 404); return view(j); }
// A short line for /api/vms.
function summary(name) {
  const j = load()[name];
  if (!j) return null;
  return { step: j.done ? 'ready' : j.step, done: !!j.done, failed: !!j.error && !j.paused, paused: !!j.paused, user: j.user || null, kind: j.kind || 'windows' };
}

let timer = null;
function watch() {
  if (timer) return;
  timer = setInterval(() => { forgetOld(); tick().then(save, () => {}); }, 5000);
  timer.unref();
}

module.exports = { checkFree, register, setStep, reportBase, STEPS_FOR, STEPS, EDITIONS, LOCALES, TIMEZONES, parseLangIni, langName, labelKind, validateRequest, computerName, buildUnattend,
  parseBlkList, parseWritten, parseRead, inspectIso, start, report, progress, summary, dismiss, watch, view, all };

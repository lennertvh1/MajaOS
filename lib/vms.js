'use strict';
/* Virtual machines via libvirt: virsh for management, virt-install to create them. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { run, num, httpError, wait, uptime } = require('./system');
const hw = require('./vmhw');
const vmnet = require('./vmnet');

const CONN = 'qemu:///system';
const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const RUN_DIR = process.env.RUN_DIR || '/run/majaos';
const paths = require('./paths');
// Set in Settings → Storage, or automatically on the first pool (previously VM_DIR and ISO_DIR).
const VM_DIR = () => paths.shown('vms');
const ISO_DIR = () => paths.shown('isos');
const VM_NETWORK = /^(network|bridge)=[\w.-]+$/.test(process.env.VM_NETWORK || '') ? process.env.VM_NETWORK : 'network=default';
// br0 is the default for new VMs whenever the server has it. Keep an explicitly configured
// non-default network, and fall back to libvirt NAT on servers without a host bridge.
function defaultVmNetwork(bridges, networks, configured = VM_NETWORK) {
  const [kind, name] = configured.split('=');
  if (configured !== 'network=default' && (kind === 'bridge' ? bridges : networks).some((n) => n.name === name)) return kind + ':' + name;
  if (bridges.some((b) => b.name === 'br0')) return 'bridge:br0';
  if (networks.some((n) => n.name === 'default')) return 'network:default';
  if (bridges.length) return 'bridge:' + bridges[0].name;
  if (networks.length) return 'network:' + networks[0].name;
  return 'network:default';
}
const CFG_FILE = path.join(DATA_DIR, 'vms.json');

const virsh = (args, opts) => run('virsh', ['-c', CONN, ...args], opts);
const STATES = ['NOSTATE', 'RUNNING', 'IDLE', 'PAUSED', 'SHUTDOWN', 'SHUTOFF', 'CRASHED', 'PMSUSPENDED'];
// virt-install refuses a space in a guest name ("can not contain ' ' character").
const NAME = /^[A-Za-z0-9][A-Za-z0-9._()-]{0,62}$/;
const NAME_HELP = 'Choose a name of 1 to 63 characters without spaces: letters, digits and . _ - ( ).';

/* ---- own settings per VM (automatic start + delay, web interface) */
function readCfg() { try { return JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch { return {}; } }
function writeCfg(cfg) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CFG_FILE + '.tmp', JSON.stringify(cfg, null, 2));
  fs.renameSync(CFG_FILE + '.tmp', CFG_FILE);
}

/* ---- parsers (testable on their own) */
function parseDomstats(text) {
  const out = []; let cur = null;
  for (const line of text.split('\n')) {
    const m = line.match(/^Domain: '(.*)'\s*$/);
    if (m) { cur = { name: m[1] }; out.push(cur); continue; }
    const kv = line.trim().match(/^([\w.]+)=(.*)$/);
    if (kv && cur) cur[kv[1]] = kv[2];
  }
  return out;
}

const xmlUnescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const UNIT = { b: 1, bytes: 1, k: 1024, kib: 1024, kb: 1000, m: 1048576, mib: 1048576, mb: 1e6, g: 1073741824, gib: 1073741824, gb: 1e9 };
function memBytes(xml, tag) {
  const m = xml.match(new RegExp('<' + tag + '(?=[\\s>])([^>]*)>(\\d+)</' + tag + '>'));
  if (!m) return null;
  const unit = (attr(m[1], 'unit') || 'KiB').toLowerCase();
  return Number(m[2]) * (UNIT[unit] || 1024);
}
function attr(tag, name) { const m = tag.match(new RegExp('\\b' + name + "=(['\"])(.*?)\\1")); return m ? xmlUnescape(m[2]) : null; }
function setAttrs(tag, values) {
  let t = tag;
  for (const [k, v] of Object.entries(values)) t = t.replace(new RegExp('\\b' + k + "=(['\"])[^'\"]*\\1"), k + "='" + v + "'");
  return t;
}

function parseDomainXml(xml) {
  const name = xml.match(/<name>([\s\S]*?)<\/name>/);
  const vcpu = xml.match(/<vcpu\b([^>]*)>(\d+)<\/vcpu>/);
  const desc = xml.match(/<description>([\s\S]*?)<\/description>/);
  const disks = [];
  for (const m of xml.matchAll(/<disk\b([^>]*)>([\s\S]*?)<\/disk>/g)) {
    const src = m[2].match(/<source\b[^>]*>/), tgt = m[2].match(/<target\b[^>]*>/);
    disks.push({
      device: attr(m[1], 'device') || 'disk',
      source: src ? attr(src[0], 'file') || attr(src[0], 'dev') : null,
      target: tgt ? attr(tgt[0], 'dev') : null, bus: tgt ? attr(tgt[0], 'bus') : null,
    });
  }
  const g = xml.match(/<graphics\b[^>]*type=['"]vnc['"][^>]*>/);
  const macs = [...xml.matchAll(/<interface\b[^>]*>[\s\S]*?<mac\b[^>]*address=['"]([0-9a-f:]+)['"]/gi)].map((m) => m[1].toLowerCase());
  return {
    name: name ? xmlUnescape(name[1]) : null,
    vcpus: vcpu ? Number(attr(vcpu[1], 'current') || vcpu[2]) : null,
    memory: memBytes(xml, 'currentMemory') || memBytes(xml, 'memory'),
    description: desc ? xmlUnescape(desc[1]) : '',
    firmware: /<os\b[^>]*firmware=['"]efi['"]/.test(xml) || /<loader\b/.test(xml) ? 'uefi' : 'bios',
    // Windows: the osinfo id virt-install wrote, or Hyper-V enlightenments (only Windows gets those).
    windows: /<libosinfo:os\b[^>]*id=['"]http:\/\/microsoft\.com\/win/.test(xml) || /<hyperv\b/.test(xml),
    disks, macs,
    vnc: g ? { port: num(attr(g[0], 'port')), password: attr(g[0], 'passwd') } : null,
  };
}

// Change vCPUs, memory and description in the domain XML. The rest stays unchanged.
function editDomainXml(xml, { vcpus, memory, description }) {
  let out = xml;
  if (memory != null) {
    const kib = Math.round(memory / 1024);
    out = out.replace(/<memory(?=[\s>])[^>]*>\d+<\/memory>/, `<memory unit='KiB'>${kib}</memory>`)
      .replace(/<currentMemory(?=[\s>])[^>]*>\d+<\/currentMemory>/, `<currentMemory unit='KiB'>${kib}</currentMemory>`);
  }
  if (vcpus != null) {
    out = out.replace(/<vcpu\b([^>]*)>\d+<\/vcpu>/, (_, a) => `<vcpu${a.replace(/\s*current=(['"])\d+\1/, '')}>${vcpus}</vcpu>`);
    // A fixed CPU topology must match the number of vCPUs.
    out = out.replace(/<topology\b[^>]*\/>/, (t) => setAttrs(t, { sockets: 1, dies: 1, clusters: 1, cores: vcpus, threads: 1 }));
  }
  if (description != null) {
    const d = description.trim();
    if (/<description>[\s\S]*?<\/description>/.test(out)) {
      out = out.replace(/\s*<description>[\s\S]*?<\/description>/, d ? `\n  <description>${xmlEscape(d)}</description>` : '');
    } else if (d) out = out.replace(/<\/name>/, `</name>\n  <description>${xmlEscape(d)}</description>`);
  }
  return out;
}

// CPU in % of the VM's own vCPUs (100% = all vCPUs fully busy).
function cpuPercent(prev, cpuTimeNs, now, vcpus) {
  if (!prev || cpuTimeNs == null || !vcpus || now <= prev.at) return null;
  return Math.max(0, Math.min(100, ((cpuTimeNs - prev.t) / ((now - prev.at) * 1e6 * vcpus)) * 100));
}
// Used memory: preferably what the guest itself reports (balloon driver), otherwise what QEMU takes on the host.
function memUsed(s, assigned) {
  const avail = num(s['balloon.available']), usable = num(s['balloon.usable']), unused = num(s['balloon.unused']), rss = num(s['balloon.rss']);
  const kib = avail != null && usable != null ? avail - usable : avail != null && unused != null ? avail - unused : rss;
  return kib == null ? null : Math.min(assigned || Infinity, kib * 1024);
}

/* ---- libvirt */
const DOMSTATE = { running: 'RUNNING', idle: 'IDLE', blocked: 'IDLE', paused: 'PAUSED', 'in shutdown': 'SHUTDOWN',
  'shut off': 'SHUTOFF', crashed: 'CRASHED', pmsuspended: 'PMSUSPENDED' };
async function domState(name) {
  try { return DOMSTATE[(await virsh(['domstate', name])).trim().toLowerCase()] || 'NOSTATE'; }
  catch (e) {
    if (/failed to get domain|not found/i.test(e.message)) throw httpError('This VM does not exist (anymore).', 404);
    throw e;
  }
}
const exists = (name) => domState(name).then(() => true, (e) => (e.status === 404 ? false : Promise.reject(e)));

async function define(xml) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'define-' + crypto.randomBytes(4).toString('hex') + '.xml');
  fs.writeFileSync(file, xml, { mode: 0o600 });
  try { await virsh(['define', file]); } finally { fs.rmSync(file, { force: true }); }
}

const xmlCache = new Map(); // name → { at, info }
async function configInfo(name) {
  const c = xmlCache.get(name);
  if (c && Date.now() - c.at < 60000) return c.info;
  const info = parseDomainXml(await virsh(['dumpxml', '--inactive', name]));
  xmlCache.set(name, { at: Date.now(), info });
  return info;
}

const domstats = async () => parseDomstats(await virsh(['domstats', '--state', '--cpu-total', '--balloon', '--vcpu']));
const prevCpu = new Map(); // name → { t, at, pct }
const pending = new Map(); // name → { at, timer }  (waiting for automatic start)

// `virsh domifaddr`: per card the MAC address and the IP addresses. A card's further addresses come on lines with "-"
// for the name and MAC: they belong to the card above.
function parseDomifaddr(text) {
  let iface = null, mac = null;
  return String(text).split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 4 && /^ipv[46]$/.test(c[2]))
    .map(([name, m, proto, address]) => {
      if (name !== '-') { iface = name; mac = m === '-' ? null : m.toLowerCase(); }
      return { iface, mac, proto, address: address.split('/')[0] };
    });
}
// Inside the guest, bridges that only live there (Docker's docker0, Home Assistant's hassio, br-…, veth…, libvirt's virbr…).
const GUEST_INTERNAL = /^(docker\d*|hassio|br-[0-9a-f]+|veth|virbr|cni|flannel|cali|podman|lxc|tailscale|zt)/;
// Usable addresses: IPv4 only (the interface shows those), no loopback or link-local. `macs` (the VM's own network cards): when the guest agent
// names cards, only the addresses on those cards count, so the networks that only exist inside the guest stay out.
function usableIps(list, macs = []) {
  let ok = list.filter((a) => !/^(127\.|169\.254\.|::1$|fe80:)/i.test(a.address) && a.iface !== 'lo');
  const own = new Set(macs.map((m) => String(m).toLowerCase()));
  const onOwn = own.size ? ok.filter((a) => a.mac && own.has(a.mac)) : [];
  ok = onOwn.length ? onOwn : ok.filter((a) => !GUEST_INTERNAL.test(a.iface || ''));
  return [...new Set(ok.filter((a) => a.proto === 'ipv4').map((a) => a.address))];
}
// IP addresses of a running VM. First the guest agent (knows everything), then libvirt's DHCP (NAT), then the ARP table (bridge).
const ipCache = new Map(); // name → { at, ips }
async function vmIps(name, macs = []) {
  const c = ipCache.get(name);
  if (c && Date.now() - c.at < 30000) return c.ips;
  let ips = [];
  for (const source of ['agent', 'lease', 'arp']) {
    const out = await virsh(['domifaddr', name, '--source', source], { timeout: 4000 }).catch(() => '');
    ips = usableIps(parseDomifaddr(out), macs);
    if (ips.length) break;
  }
  ipCache.set(name, { at: Date.now(), ips });
  return ips;
}

async function listVms() {
  let stats = await domstats();
  // First reading for a running VM: wait briefly and measure again, so there is a CPU value right away.
  const fresh = (p) => p && Date.now() - p.at < 60000;
  if (stats.some((s) => s['state.state'] === '1' && !fresh(prevCpu.get(s.name)))) {
    stats.forEach((s) => { if (s['cpu.time']) prevCpu.set(s.name, { t: Number(s['cpu.time']), at: Date.now(), pct: null }); });
    await wait(500);
    stats = await domstats();
  }
  const [autoNames, infos] = await Promise.all([
    virsh(['list', '--all', '--autostart', '--name']).then((t) => new Set(t.split('\n').map((x) => x.trim()).filter(Boolean)), () => new Set()),
    Promise.all(stats.map((s) => configInfo(s.name).catch(() => ({})))),
  ]);
  const cfg = readCfg(); const now = Date.now();
  const ips = await Promise.all(stats.map((s, i) => (s['state.state'] === '1' || s['state.state'] === '3' ? vmIps(s.name, infos[i] && infos[i].macs) : [])));
  return stats.map((s, i) => {
    const state = STATES[Number(s['state.state'])] || 'NOSTATE';
    const info = infos[i];
    const vcpus = num(s['vcpu.current']) || info.vcpus || null;
    const on = state === 'RUNNING' || state === 'IDLE' || state === 'PAUSED';
    const memory = num(s['balloon.current']) ? num(s['balloon.current']) * 1024 : info.memory || null;
    const t = num(s['cpu.time']), prev = prevCpu.get(s.name);
    let cpu = null;
    if (on && prev && now - prev.at < 400) cpu = prev.pct; // two requests shortly after each other: previous value
    else if (on) { cpu = cpuPercent(prev, t, now, vcpus); if (t != null) prevCpu.set(s.name, { t, at: now, pct: cpu }); }
    const c = cfg[s.name] || {};
    const p = pending.get(s.name);
    return {
      id: s.name, name: s.name, state, vcpus, memory,
      memUsed: on ? memUsed(s, memory) : null, cpu: cpu == null ? null : Math.round(cpu * 10) / 10,
      autostart: c.autostart != null ? !!c.autostart : autoNames.has(s.name), delay: c.delay || 0,
      startsAt: p ? p.at : null, description: info.description || '', ips: ips[i],
      webui: c.webui || '', webuiUrl: on ? webuiUrl(c.webui, ips[i]) : null, windows: !!info.windows,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

async function diskInfo(d) {
  try {
    const j = JSON.parse(await run('qemu-img', ['info', '--output=json', '-U', d.source], { timeout: 8000 }));
    return { ...d, size: num(j['virtual-size']), used: num(j['actual-size']), format: j.format };
  } catch { return { ...d, size: null, used: null, format: null }; }
}

async function vmDetails(name) {
  const vm = (await listVms()).find((v) => v.name === name);
  if (!vm) throw httpError('This VM does not exist (anymore).', 404);
  // Saved settings (they apply at the next start), with the VNC password.
  const xmlFull = await virsh(['dumpxml', '--inactive', '--security-info', name]);
  const info = parseDomainXml(xmlFull);
  let vnc = info.vnc;
  if (vnc) {
    vnc = { ...vnc, port: null };
    if (vm.state !== 'SHUTOFF') {
      const live = parseDomainXml(await virsh(['dumpxml', name]).catch(() => ''));
      if (live.vnc && live.vnc.port > 0) vnc.port = live.vnc.port;
    }
  }
  const h = hw.parseHardware(xmlFull);
  return {
    ...vm, vcpus: info.vcpus, memory: info.memory, description: info.description, firmware: info.firmware, vnc,
    disks: await Promise.all(h.disks.filter((d) => d.source).map(diskInfo)),
    cdroms: h.cdroms.filter((d) => d.source).map((d) => d.source),
    cdromDrive: h.cdroms.length > 0, nics: h.nics, boot: h.boot, hostdevs: h.hostdevs, cpuPins: h.cpuPins, clipboard: h.clipboard,
    firmware: h.firmware, secureBoot: h.secureBoot, tpm: h.tpm,
  };
}

const ACTIONS = { start: 'start', stop: 'shutdown', reboot: 'reboot', pause: 'suspend', resume: 'resume', 'force-stop': 'destroy', reset: 'reset' };
async function vmAction(name, action) {
  await domState(name);
  if (action === 'start' || action === 'force-stop') cancelPending(name);
  await virsh([ACTIONS[action], name], { timeout: 60000 });
}

/* ---- input checks */
function int(v, min, max, label) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) throw httpError(label + ' must be between ' + min + ' and ' + max + '.', 400);
  return n;
}
function memoryFromGb(v) {
  const maxGb = Math.floor(os.totalmem() / 1073741824);
  const gb = Number(v);
  if (!Number.isFinite(gb) || gb < 0.25 || gb > maxGb) throw httpError('Memory must be between 0.25 and ' + maxGb + ' GB.', 400);
  return Math.round(gb * 1024) * 1048576; // rounded to whole MiB
}
function autostartFrom(body) {
  return { autostart: !!body.autostart, delay: body.delay == null || body.delay === '' ? 0 : int(body.delay, 0, 3600, 'The start delay') };
}
// The VM's web interface: an address with [IP] for the VM's own address (its first IPv4), e.g. http://[IP]:8123.
// '' or null = none. Returns the stored text or null.
function webuiFrom(value) {
  const v = String(value == null ? '' : value).trim();
  if (!v) return null;
  let ok = v.length <= 500 && /^https?:\/\//i.test(v) && !/[\s<>"]/.test(v);
  if (ok) { try { new URL(v.replace(/\[IP\]/gi, '192.0.2.1')); } catch { ok = false; } }
  if (!ok) throw httpError('Fill in a web address that starts with http:// or https://, e.g. http://[IP]:8123.', 400);
  return v;
}
// The address to open: [IP] filled in with the VM's address. null when it needs [IP] and the VM has no address (yet).
function webuiUrl(template, ips = []) {
  if (!template) return null;
  if (!/\[IP\]/i.test(template)) return template;
  const ip = (ips || []).find((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a));
  return ip ? template.replace(/\[IP\]/gi, ip) : null;
}

async function saveSettings(name, body) {
  const state = await domState(name);
  const xml = await virsh(['dumpxml', '--inactive', '--security-info', name]); // with passwords, otherwise they get lost
  const cur = parseDomainXml(xml);
  let vcpus = body.vcpus != null ? int(body.vcpus, 1, os.cpus().length, "The number of vCPUs") : cur.vcpus;
  const memory = body.memoryGb != null ? memoryFromGb(body.memoryGb) : cur.memory;
  const description = body.description != null ? String(body.description).slice(0, 2000).trim() : cur.description;
  const auto = autostartFrom(body);
  const webui = body.webui !== undefined ? webuiFrom(body.webui) : (readCfg()[name] || {}).webui || null;
  const newName = body.name != null ? String(body.name).trim() : name;
  if (newName !== name) {
    if (!NAME.test(newName)) throw httpError(NAME_HELP, 400);
    if (state !== 'SHUTOFF') throw httpError('Turn the VM off first to change its name.', 409);
    if (await exists(newName)) throw httpError('A VM named ' + newName + ' already exists.', 409);
  }

  // Hardware: network, disks, cd-rom, boot, devices and pinned cores.
  const curHw = hw.parseHardware(xml);
  const hasHw = ['nics', 'boot', 'cdrom', 'hostdevs', 'cpuPins', 'addDisks', 'removeDisks', 'resizeDisks', 'clipboard', 'secureBoot', 'firmware', 'tpm', 'diskBus'].some((k) => body[k] !== undefined);
  const opts = hasHw ? await vmOptions() : null;
  const change = hasHw ? hw.validateHardware(body, opts, curHw) : {};
  if (change.firmware && state !== 'SHUTOFF') throw httpError('Shut the VM down first to switch between UEFI and BIOS.', 409);
  if (change.secureBoot !== undefined && state !== 'SHUTOFF') throw httpError('Shut the VM down first to turn Secure Boot on or off.', 409);
  if (change.tpm !== undefined && state !== 'SHUTOFF') throw httpError('Shut the VM down first to add or remove the TPM.', 409);
  if (change.diskBus && state !== 'SHUTOFF') throw httpError('Shut the VM down first to change the interface of a disk.', 409);
  if (change.cpuPins && change.cpuPins.length) vcpus = change.cpuPins.length;
  else if (!change.cpuPins && curHw.cpuPins.length && vcpus !== curHw.cpuPins.length) throw httpError('This VM has pinned cores. Choose the cores again to change the number of vCPUs.', 400);
  const disks = hasHw ? await diskChanges(name, body, curHw, state) : { add: [], remove: [], resize: [] };
  if (disks.remove.length) change.removeDisks = disks.remove;
  if (disks.add.length) change.addDisks = disks.add;

  const hwChanged = vcpus !== cur.vcpus || memory !== cur.memory;
  const devChanged = Object.keys(change).some((k) => k !== 'cdrom') || (change.cdrom !== undefined && !(state !== 'SHUTOFF' && curHw.cdroms.length));
  try {
    if (hwChanged || description !== cur.description || Object.keys(change).length) {
      await define(hw.applyHardware(editDomainXml(xml, { vcpus, memory, description }), change));
    }
  } catch (e) {
    disks.add.forEach((d) => fs.rmSync(d.file, { force: true })); // clean up the new disks again
    throw e;
  }
  // Other firmware: the old UEFI variables don't belong to it. libvirt makes new ones from the template at the next start
  // (the boot entries go too; the firmware then finds the system on the disk by itself).
  if ((change.secureBoot !== undefined || change.firmware) && curHw.nvram && curHw.nvram.startsWith(NVRAM_DIR + '/')) fs.rmSync(curHw.nvram, { force: true });
  // Swapping an ISO works right away, also while the VM runs (e.g. during an installation).
  if (change.cdrom !== undefined && state !== 'SHUTOFF' && curHw.cdroms.length) {
    const tgt = curHw.cdroms[0].target;
    await virsh(change.cdrom ? ['change-media', name, tgt, change.cdrom, '--live', '--insert', '--force'] : ['change-media', name, tgt, '--live', '--eject', '--force']).catch(() => {});
  }
  for (const r of disks.resize) {
    if (state === 'SHUTOFF') await run('qemu-img', ['resize', r.source, r.sizeGb + 'G'], { timeout: 120000 });
    else await virsh(['blockresize', name, r.target, r.sizeGb + 'G']);
  }
  if (newName !== name) await virsh(['domrename', name, newName]);

  const cfg = readCfg(); delete cfg[name]; cfg[newName] = { ...auto, ...(webui ? { webui } : {}) }; writeCfg(cfg);
  // MajaOS starts the VM itself (with a delay), so libvirt mustn't do that as well.
  await virsh(['autostart', '--disable', newName]).catch(() => {});
  xmlCache.delete(name); xmlCache.delete(newName);
  if (newName !== name) { prevCpu.delete(name); cancelPending(name); }
  return { name: newName, restartNeeded: (hwChanged || devChanged) && state !== 'SHUTOFF' };
}

// Add disks, detach them (the file stays) or make them larger.
async function diskChanges(name, body, curHw, state) {
  const out = { add: [], remove: [], resize: [] };
  const targets = new Set(curHw.disks.map((d) => d.target));
  for (const t of body.removeDisks || []) {
    if (!targets.has(t)) throw httpError('This disk no longer belongs to the VM.', 400);
    out.remove.push(t);
  }
  for (const r of body.resizeDisks || []) {
    const d = curHw.disks.find((x) => x.target === r.target);
    if (!d || !d.source || out.remove.includes(r.target)) throw httpError('This disk no longer belongs to the VM.', 400);
    const sizeGb = int(r.sizeGb, 1, 16384, 'The disk size (GB)');
    const info = await diskInfo(d);
    if (info.size != null && sizeGb * 1073741824 < info.size) throw httpError(`A disk can only grow. ${d.target} is now ${Math.ceil(info.size / 1073741824)} GB.`, 400);
    if (info.size == null || sizeGb * 1073741824 > info.size) out.resize.push({ target: d.target, source: d.source, sizeGb });
  }
  if ((body.addDisks || []).length) {
    if (body.addDisks.length > 4) throw httpError('Add at most 4 disks at a time.', 400);
    if (!fs.existsSync(VM_DIR())) throw httpError('The folder for VM disks (' + VM_DIR() + ') does not exist. Create a pool in Storage first, or choose a folder in Settings → Storage.', 503);
    const dir = path.join(VM_DIR(), slugify(name));
    fs.mkdirSync(dir, { recursive: true });
    let n = 2;
    try {
      for (const a of body.addDisks) {
        const sizeGb = int(a.sizeGb, 1, 16384, 'The disk size (GB)');
        const bus = a.bus === 'sata' ? 'sata' : 'virtio';
        let file; do { file = path.join(dir, slugify(name) + '-' + n++ + '.qcow2'); } while (fs.existsSync(file));
        await run('qemu-img', ['create', '-f', 'qcow2', file, sizeGb + 'G'], { timeout: 60000 });
        out.add.push({ file, bus, format: 'qcow2' });
      }
    } catch (e) { out.add.forEach((d) => fs.rmSync(d.file, { force: true })); throw e; }
  }
  return out;
}

// Port of a running VM's VNC screen, for the console in the browser.
async function vncPort(name) {
  const state = await domState(name);
  if (state === 'SHUTOFF') throw httpError('The VM is off. Start it to see its screen.', 409);
  const info = parseDomainXml(await virsh(['dumpxml', name]));
  if (!info.vnc) throw httpError('This VM has no VNC screen.', 404);
  if (!(info.vnc.port > 0)) throw httpError('This VM\'s screen is not ready yet. Try again in a moment.', 409);
  return info.vnc.port;
}

/* ---- media and creating */
function listDir(dir, re) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && re.test(d.name))
      .map((d) => ({ name: d.name, size: fs.statSync(path.join(dir, d.name)).size })).sort((a, b) => a.name.localeCompare(b.name));
  } catch { return null; }
}
// Every disk file the VMs use (with the files their snapshots build on) → the VM's name. A file used as it is
// (Use the file as it is) must not become a second VM's disk.
async function usedFiles() {
  const names = (await virsh(['list', '--all', '--name'], { timeout: 10000 }).catch(() => '')).split('\n').map((x) => x.trim()).filter(Boolean);
  const map = new Map();
  for (const n of names) {
    let info;
    try { info = parseDomainXml(await virsh(['dumpxml', '--inactive', n], { timeout: 10000 })); } catch { continue; }
    for (const d of info.disks.filter((x) => x.device === 'disk' && x.source)) {
      for (const f of await backingChain(d.source)) if (!map.has(f)) map.set(f, n);
    }
  }
  return map;
}
async function diskFormat(file) {
  try { return JSON.parse(await run('qemu-img', ['info', '--output=json', '-U', file], { timeout: 15000 })).format || null; }
  catch (e) { throw httpError('qemu-img can\'t read ' + file + ': ' + e.message, 400); }
}

// Everything you can choose in the VM forms: files, networks and the server's hardware.
// What uses the server's memory now, for the memory slider: Docker apps, the running VMs (what they were given)
// and the rest (the system and other programs). The ZFS cache isn't counted: the kernel gives it back when needed.
async function memoryUse() {
  const sys = require('./system');
  const m = sys.memory();
  if (!m) return null;
  const all = (await listVms().catch(() => [])).filter((v) => v.memory);
  const on = (v) => ['RUNNING', 'IDLE', 'PAUSED'].includes(v.state);
  const vms = all.filter(on).map((v) => ({ name: v.name, memory: v.memory }));
  // VMs that are off use nothing now, but take their memory again when they start (autostart: with the server).
  const stopped = all.filter((v) => !on(v)).map((v) => ({ name: v.name, memory: v.memory, autostart: !!v.autostart }));
  const apps = sys.dockerMemory();
  const inVms = vms.reduce((s, v) => s + v.memory, 0);
  return { total: m.total, used: m.used, apps, vms, stopped, zfsCache: m.zfsCache, system: Math.max(0, m.used - apps - inVms) };
}

async function vmOptions() {
  const isos = listDir(ISO_DIR(), /\.iso$/i);
  const [nets, usb, pci, used, pools, memUse] = await Promise.all([
    vmnet.listVmNetworks().catch(() => ({ networks: [], bridges: [] })), hw.usbDevices(), hw.pciDevices(), usedFiles().catch(() => new Map()),
    paths.pools().catch(() => []), memoryUse().catch(() => null)]);
  const images = (listDir(ISO_DIR(), /\.(qcow2|img|raw|vmdk|vhdx|vdi)$/i) || []).map((f) => ({ ...f, usedBy: used.get(path.join(ISO_DIR(), f.name)) || null }));
  return {
    isos: isos || [], images,
    isoDir: ISO_DIR(), isoDirMissing: isos === null, vmDir: VM_DIR(), vmDirMissing: !fs.existsSync(VM_DIR()),
    network: defaultVmNetwork(nets.bridges, nets.networks), maxVcpus: os.cpus().length, maxMemory: os.totalmem(), memoryUse: memUse,
    networks: nets.networks.map((n) => ({ name: n.name, mode: n.mode, subnet: n.subnet, active: n.active })),
    bridges: nets.bridges.map((b) => ({ name: b.name, address: b.address })),
    usb, pci: pci.pci, iommu: pci.iommu, cpus: hw.cpuTopology(),
    // Where a new VM's disk can go: every pool, and the one the VM folder is on (the default).
    pools: pools.map((p) => ({ name: p.name, mountpoint: p.mountpoint, free: p.free })),
    vmPool: (pools.find((p) => VM_DIR() === p.mountpoint || VM_DIR().startsWith(p.mountpoint.replace(/\/$/, '') + '/')) || {}).name || null,
  };
}

// The folder for a new VM's disk on a chosen pool: the VM folder when it is on that pool, else <pool>/vms (a dataset
// on a ZFS pool, a plain folder on a pool with mixed disks; made when it isn't there yet).
async function diskDirFor(pool, opts) {
  if (!pool || pool === opts.vmPool) return VM_DIR();
  const p = opts.pools.find((x) => x.name === pool);
  if (!p) throw httpError('Choose a pool for the disk.', 400);
  const sets = await paths.datasets().catch(() => []);
  const own = sets.find((d) => d.name === pool + '/vms');
  if (own) return own.mountpoint;
  const isZfs = sets.some((d) => d.name === pool && !require('./mixed').status().some((m) => m.name === pool));
  if (isZfs) {
    await run('zfs', ['create', pool + '/vms'], { timeout: 30000 }).catch((e) => { if (!/already exists/i.test(e.message)) throw httpError('Making the folder for VM disks on ' + pool + ' failed: ' + e.message, 502); });
    const mp = (await run('zfs', ['get', '-H', '-o', 'value', 'mountpoint', pool + '/vms'], { timeout: 8000 }).catch(() => '')).trim();
    if (mp.startsWith('/')) return mp;
  }
  const dir = path.join(p.mountpoint, 'vms');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
// Folders whose files Delete may erase: the VM folder and the vms folder of every pool.
async function vmRoots() {
  const pools = await paths.pools().catch(() => []);
  return [VM_DIR(), ...pools.map((p) => path.join(p.mountpoint, 'vms'))].filter(Boolean).map((d) => path.resolve(d));
}

// USB and PCI devices for a new VM (keys like the edit window's: usb:vvvv:pppp, pci:0000:0a:00.0) → virt-install --hostdev.
function hostdevArgs(list, opts) {
  const keys = [...new Set((Array.isArray(list) ? list : []).map(String))];
  const out = [];
  for (const k of keys) {
    if (k.startsWith('usb:')) {
      if (!opts.usb.some((u) => u.key === k)) throw httpError('This USB device is not plugged in (anymore). Plug it in and open the window again.', 400);
      const [, v, pr] = k.split(':');
      out.push('--hostdev', '0x' + v + ':0x' + pr);
    } else if (k.startsWith('pci:')) {
      if (!opts.iommu) throw httpError('Passing through PCI devices needs IOMMU. Turn on AMD-Vi (IOMMU) in the BIOS and restart the server.', 400);
      if (!opts.pci.some((p) => p.key === k)) throw httpError('This PCI device does not exist on the server.', 400);
      out.push('--hostdev', 'pci_' + k.slice(4).replace(/[:.]/g, '_'));
    } else throw httpError('Unknown device.', 400);
  }
  return out;
}

// Operating systems for a new VM: the osinfo name virt-install uses for its defaults, and the family that decides the
// hardware the installer understands. An osinfo name Debian's osinfo-db doesn't know falls back to the family's (createVm).
// Keep the ids the same as VM_OS in public/app.js.
const OS = {
  linux: { family: 'linux', osinfo: 'linux2022' },
  debian: { family: 'linux', osinfo: 'debian13' },
  ubuntu: { family: 'linux', osinfo: 'ubuntu24.04' },
  fedora: { family: 'linux', osinfo: 'fedora-unknown' },
  haos: { family: 'linux', osinfo: 'linux2022', media: 'disk' }, // Home Assistant OS comes as a disk image
  truenas: { family: 'linux', osinfo: 'debian12' }, // TrueNAS SCALE is Debian underneath
  freebsd: { family: 'bsd', osinfo: 'freebsd14.0' },
  opnsense: { family: 'bsd', osinfo: 'freebsd14.0' }, // OPNsense and pfSense are FreeBSD
  windows11: { family: 'windows', osinfo: 'win11', tpm: true },
  windows10: { family: 'windows', osinfo: 'win10' },
  winserver: { family: 'windows', osinfo: 'win2k22', tpm: true },
  other: { family: 'other', osinfo: 'detect=on,require=off' },
};
// The Windows installer doesn't know virtio; for an unknown system SATA and an Intel card work almost everywhere.
const FAMILY = {
  linux: { osinfo: 'linux2022', bus: 'virtio', nic: 'virtio' },
  bsd: { osinfo: 'detect=on,require=off', bus: 'virtio', nic: 'virtio' },
  windows: { osinfo: 'win10', bus: 'sata', nic: 'e1000e' },
  other: { osinfo: 'detect=on,require=off', bus: 'sata', nic: 'e1000e' },
};
// Requests from before the list of systems: kind linux | windows | import.
const OLD_KINDS = { linux: { os: 'linux', media: 'iso' }, windows: { os: 'windows11', media: 'iso' }, import: { os: 'linux', media: 'disk' } };

// What virt-install gets for this request: the system's defaults, with what the user changed under Advanced.
function vmHardware(body) {
  const old = !body.os && OLD_KINDS[body.kind];
  const id = old ? old.os : String(body.os || '');
  const sys = Object.prototype.hasOwnProperty.call(OS, id) ? OS[id] : null;
  if (!sys) throw httpError('Choose an operating system.', 400);
  const fam = FAMILY[sys.family];
  const media = old ? old.media : String(body.media || sys.media || 'iso');
  if (media !== 'iso' && media !== 'disk') throw httpError('Choose an installation ISO or an existing disk.', 400);
  // An existing disk: 'auto' (the default) looks at the disk for an EFI partition when the VM is created (diskFirmware).
  let firmware = String(body.firmware || (media === 'disk' ? 'auto' : 'uefi'));
  if (firmware === 'auto' && media !== 'disk') firmware = 'uefi';
  if (!['uefi', 'bios', 'auto'].includes(firmware)) throw httpError('Choose UEFI or BIOS.', 400);
  const bus = String(body.bus || fam.bus);
  if (bus !== 'virtio' && bus !== 'sata') throw httpError('Choose VirtIO or SATA for the disk.', 400);
  const nic = String(body.nic || fam.nic);
  if (!['virtio', 'e1000e', 'rtl8139'].includes(nic)) throw httpError('Choose a network card: VirtIO, e1000e or RTL8139.', 400);
  const tpm = body.tpm == null ? !!sys.tpm : !!body.tpm;
  const secureBoot = firmware !== 'bios' && (body.secureBoot == null ? sys.family === 'windows' : !!body.secureBoot);
  return { os: id, media, osinfo: sys.osinfo, fallback: fam.osinfo, firmware, bus, nic, tpm, secureBoot };
}
// UEFI with Secure Boot only for Windows. Otherwise libvirt may pick the firmware with Microsoft's keys, which refuses
// Home Assistant OS, OPNsense, FreeBSD and most images ("no bootable device").
const NVRAM_DIR = '/var/lib/libvirt/qemu/nvram';
function uefiBoot(hw) {
  const on = hw.secureBoot ? 'yes' : 'no';
  return `uefi,firmware.feature0.name=secure-boot,firmware.feature0.enabled=${on},firmware.feature1.name=enrolled-keys,firmware.feature1.enabled=${on}`;
}
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'vm';

// How a disk starts, from its partition table (the first MiB, as raw bytes): 'uefi' when it has an EFI system
// partition (GPT type C12A7328-F81F-11D2-BA4B-00A0C93EC93B or MBR type 0xEF), 'bios' when it has partitions but no
// EFI partition, null when there is no partition table to read (empty disk, or a file system without one).
const ESP_GUID = Buffer.from('28732ac11ff8d211ba4b00a0c93ec93b', 'hex');
function parseBootSectors(buf) {
  if (!buf || buf.length < 1024 || buf[510] !== 0x55 || buf[511] !== 0xaa) return null;
  const types = [0, 1, 2, 3].map((i) => buf[446 + i * 16 + 4]);
  if (types.includes(0xee)) {
    // Protective MBR: the GPT header is in LBA 1 (sector size 512, or 4096 for 4Kn images).
    for (const sector of [512, 4096]) {
      if (buf.length < sector + 92 || buf.toString('latin1', sector, sector + 8) !== 'EFI PART') continue;
      const start = Number(buf.readBigUInt64LE(sector + 72)) * sector, count = buf.readUInt32LE(sector + 80), size = buf.readUInt32LE(sector + 84);
      if (size < 128 || size > 4096) return null;
      let any = false;
      for (let i = 0; i < Math.min(count, 256); i++) {
        const at = start + i * size;
        if (at + 16 > buf.length) break;
        const type = buf.subarray(at, at + 16);
        if (type.every((x) => x === 0)) continue;
        any = true;
        if (type.equals(ESP_GUID)) return 'uefi';
      }
      return any ? 'bios' : null;
    }
    return null;
  }
  if (types.includes(0xef)) return 'uefi';
  return types.some((x) => x !== 0) ? 'bios' : null;
}
async function diskFirmware(file) {
  const tmp = path.join(os.tmpdir(), 'majaos-boot-' + crypto.randomBytes(6).toString('hex') + '.raw');
  try {
    const format = await diskFormat(file).catch(() => null);
    await run('qemu-img', ['dd', ...(format ? ['-f', format] : []), '-O', 'raw', 'bs=512', 'count=2048', 'if=' + file, 'of=' + tmp], { timeout: 30000 });
    return parseBootSectors(fs.readFileSync(tmp));
  } catch { return null; } finally { fs.rmSync(tmp, { force: true }); }
}

// sourcePath (internal, e.g. a VM taken over from Unraid): a disk file anywhere on the server instead of one from ISO_DIR.
// extraCdroms (internal): more ISO files as SATA cd-roms, e.g. the answer disc of an automatic Windows installation.
// location (internal, lib/linuxinstall.js): boot the installer's own kernel from the ISO ({kernel, initrd, args, inject}),
// so an answer file can go into its initrd and the kernel line, as virt-install --location does.
async function createVm(body, { sourcePath = null, extraCdroms = [], location = null } = {}) {
  const name = String(body.name || '').trim();
  if (!NAME.test(name)) throw httpError(NAME_HELP, 400);
  const hw = vmHardware(body);
  const fromDisk = hw.media === 'disk';
  const vcpus = int(body.vcpus, 1, os.cpus().length, "The number of vCPUs");
  const memory = memoryFromGb(body.memoryGb);
  const diskGb = fromDisk ? null : int(body.diskGb, 4, 16384, 'The disk size (GB)');
  const auto = autostartFrom(body);
  const webui = webuiFrom(body.webui);
  const opts = await vmOptions();
  // Network: "network:default" (libvirt network) or "bridge:br0" (a bridge of the server).
  const [ntype, nsrc] = String(body.network || opts.network).split(':');
  if (!(ntype === 'network' ? opts.networks : ntype === 'bridge' ? opts.bridges : []).some((x) => x.name === nsrc)) {
    throw httpError('Choose a network for the VM.', 400);
  }
  // The file: a name in the ISO folder, or a full path to a file on one of the pools (Browse the server).
  const source = String(body.source || '');
  let src;
  if (fromDisk && sourcePath) src = sourcePath;
  else if (path.isAbsolute(source)) src = await require('./vmmedia').checkSource(source, fromDisk ? 'disk' : 'iso');
  else {
    const choices = fromDisk ? opts.images : opts.isos;
    if (!choices.some((f) => f.name === source)) {
      throw httpError(fromDisk ? 'Choose a disk file from ' + ISO_DIR() + '.' : 'Choose an installation ISO from ' + ISO_DIR() + '.', 400);
    }
    src = path.join(ISO_DIR(), source);
  }
  // Use the file as it is: that file becomes the VM's disk (no copy). Only qcow2 and raw, and never a disk another VM uses.
  const inPlace = fromDisk && !sourcePath && body.inPlace === true;
  let format = 'qcow2';
  if (fromDisk && !sourcePath) {
    const user = (await usedFiles()).get(src);
    if (user && inPlace) throw httpError('This file is already the disk of the VM ' + user + '. Choose another file, or turn off Use the file as it is to make a copy.', 409);
    if (user && (await domState(user).catch(() => '')) !== 'SHUTOFF') throw httpError('This file is the disk of the VM ' + user + ', which is running. Turn it off first to make a copy.', 409);
  }
  if (inPlace) {
    format = await diskFormat(src);
    if (format !== 'qcow2' && format !== 'raw') throw httpError('Only a qcow2 or raw file can be used as it is (this one is ' + (format || 'unknown') + '). Turn off Use the file as it is: MajaOS then makes a qcow2 copy.', 400);
  }
  if (opts.vmDirMissing) throw httpError('The folder for VM disks (' + VM_DIR() + ') does not exist. Create a pool in Storage first, or choose a folder in Settings → Storage.', 503);
  if (await exists(name)) throw httpError('A VM named ' + name + ' already exists.', 409);
  // Automatic firmware: BIOS for a disk without an EFI partition (otherwise UEFI only finds its own shell).
  let detected = null;
  if (hw.firmware === 'auto') {
    detected = await diskFirmware(src);
    hw.firmware = detected || 'uefi';
    if (hw.firmware === 'bios') hw.secureBoot = false;
  }

  const devArgs = hostdevArgs(body.hostdevs, opts);
  const dir = path.join(inPlace ? VM_DIR() : await diskDirFor(body.pool ? String(body.pool) : null, opts), slugify(name));
  const disk = inPlace ? src : path.join(dir, slugify(name) + '.qcow2');
  if (!inPlace) {
    if (fs.existsSync(disk)) throw httpError('There is already a disk file at ' + disk + '. Choose another name or clean up that file.', 409);
    fs.mkdirSync(dir, { recursive: true });
  }

  const password = crypto.randomBytes(6).toString('base64url').slice(0, 8); // VNC knows at most 8 characters
  const args = (osinfo) => ['--connect', CONN, '--name', name, '--memory', String(memory / 1048576), '--vcpus', String(vcpus),
    '--cpu', 'host-passthrough', '--osinfo', osinfo, ...(hw.firmware === 'uefi' ? ['--boot', uefiBoot(hw)] : []),
    '--network', ntype + '=' + nsrc + ',model=' + hw.nic,
    '--graphics', 'vnc,listen=0.0.0.0,password=' + password, '--noautoconsole',
    ...(hw.tpm ? ['--tpm', 'emulator'] : []),
    ...(fromDisk ? ['--import', '--disk', `path=${disk},format=${format},bus=${hw.bus}`]
      : [...(location ? ['--location', `${src},kernel=${location.kernel},initrd=${location.initrd}`, ...(location.args ? ['--extra-args', location.args] : []),
        ...(location.inject || []).flatMap((f) => ['--initrd-inject', f])] : ['--cdrom', src]),
      '--disk', `path=${disk},size=${diskGb},format=qcow2,bus=${hw.bus}`]),
    ...extraCdroms.flatMap((f) => ['--disk', `path=${f},device=cdrom,bus=sata,readonly=on`]), ...devArgs];
  try {
    // Make a copy, so the original file stays untouched (unless the user chose to use the file as it is).
    if (fromDisk && !inPlace) await run('qemu-img', ['convert', '-O', 'qcow2', src, disk], { timeout: 60 * 60000 });
    try { await run('virt-install', args(hw.osinfo), { timeout: 180000 }); }
    catch (e) {
      // An osinfo-db without this system (older or newer than its name): the same VM with the family's defaults.
      if (hw.osinfo === hw.fallback || !/unknown os|osinfo|os-variant/i.test(e.message || '') || await exists(name).catch(() => true)) throw e;
      await run('virt-install', args(hw.fallback), { timeout: 180000 });
    }
  } catch (e) {
    if (!inPlace && !(await exists(name).catch(() => true))) { fs.rmSync(disk, { force: true }); try { fs.rmdirSync(dir); } catch { /* not empty */ } }
    throw httpError('Creating failed: ' + e.message, e.status || 502);
  }

  const description = String(body.description || '').slice(0, 2000).trim();
  if (description) await virsh(['desc', name, '--config', '--live', '--new-desc', description]).catch(() => {});
  // Let the balloon driver report every 5 s how much memory the guest really uses.
  await virsh(['dommemstat', name, '--period', '5', '--config', '--live']).catch(() => {});
  await virsh(['autostart', '--disable', name]).catch(() => {});
  const cfg = readCfg(); cfg[name] = { ...auto, ...(webui ? { webui } : {}) }; writeCfg(cfg);
  return { name, disk, dir, inPlace, firmware: hw.firmware, firmwareDetected: detected };
}

// A disk and everything it builds on (backing files), according to qemu-img. If that fails: only the disk itself.
async function backingChain(file) {
  try {
    const list = JSON.parse(await run('qemu-img', ['info', '--backing-chain', '--output=json', '-U', file], { timeout: 15000 }));
    return (Array.isArray(list) ? list : [list]).map((x) => x.filename).filter(Boolean);
  } catch { return [file]; }
}

async function deleteVm(name, removeDisks) {
  if ((await domState(name)) !== 'SHUTOFF') throw httpError('Turn the VM off first. Then you can remove it.', 409);
  const info = parseDomainXml(await virsh(['dumpxml', '--inactive', name]));
  await virsh(['undefine', '--nvram', '--snapshots-metadata', name]);
  cancelPending(name); xmlCache.delete(name); prevCpu.delete(name);
  const cfg = readCfg(); delete cfg[name]; writeCfg(cfg);

  const removed = [], kept = [];
  if (removeDisks) {
    // With snapshots the disk is a chain of files (overlay on overlay): all of them, plus the snapshots' memory.
    const files = [];
    for (const d of info.disks.filter((x) => x.device === 'disk' && x.source)) {
      files.push(...(await backingChain(d.source)));
      const base = path.basename(d.source).replace(/\.[^.]+$/, '');
      try { fs.readdirSync(path.dirname(d.source)).filter((f) => f.startsWith(base + '.') && f.endsWith('.mem')).forEach((f) => files.push(path.join(path.dirname(d.source), f))); } catch { /* folder gone */ }
    }
    const roots = await vmRoots();
    for (const f of [...new Set(files.map((x) => path.resolve(x)))]) {
      // Only erase files inside the VM folder or a pool's vms folder; everything else stays.
      const root = roots.find((r) => f.startsWith(r + path.sep));
      if (!root) { kept.push(f); continue; }
      try {
        fs.rmSync(f, { force: true }); removed.push(f);
        if (path.dirname(f) !== root) { try { fs.rmdirSync(path.dirname(f)); } catch { /* folder not empty */ } }
      } catch { kept.push(f); }
    }
  }
  return { removed, kept };
}

/* ---- automatic start with a delay after the server boots */
function cancelPending(name) { const p = pending.get(name); if (p) { clearTimeout(p.timer); pending.delete(name); } }

function bootAutostart(log = console.log) {
  // The marker is in /run, so it only disappears when the server reboots.
  const marker = path.join(RUN_DIR, 'autostart-gedaan');
  if (fs.existsSync(marker)) return;
  try { fs.mkdirSync(RUN_DIR, { recursive: true }); fs.writeFileSync(marker, new Date().toISOString()); } catch { /* carry on anyway */ }
  const up = uptime() || 0;
  if (up > 15 * 60) return; // not just booted, e.g. after an installation or update
  for (const [name, c] of Object.entries(readCfg())) {
    if (!c.autostart) continue;
    const ms = Math.max(0, (c.delay || 0) - up) * 1000; // the delay counts from the server's boot
    const timer = setTimeout(async () => {
      pending.delete(name);
      try {
        if ((await domState(name)) === 'SHUTOFF') { await virsh(['start', name], { timeout: 60000 }); log('VM started automatically: ' + name); }
      } catch (e) { log('Automatic start of VM ' + name + ' failed: ' + e.message); }
    }, ms);
    pending.set(name, { at: Date.now() + ms, timer });
  }
  if (pending.size) log('Automatic start scheduled for ' + pending.size + ' VM(s).');
}

module.exports = { exists, vmHardware, VM_OS_IDS: Object.keys(OS), diskDirFor, hostdevArgs,
  backingChain, usedFiles, parseBootSectors, listVms, vmDetails, vmAction, saveSettings, createVm, deleteVm, vmOptions, bootAutostart, vncPort,
  parseDomstats, parseDomainXml, editDomainXml, webuiFrom, webuiUrl, cpuPercent, memUsed, slugify, parseDomifaddr, usableIps, defaultVmNetwork,
};

'use strict';
/* Installation discs to download, per system and version: the wizard's and the New VM form's *Download…*.
   Every list comes from the system's own site (release files, checksum lists, folder listings);
   the address of a download always comes from that list, never from the browser. */
const { httpError } = require('./system');

const KEEP = 6 * 3600e3;
const cache = new Map(); // os → {at, versions}

async function getText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'MajaOS', Accept: '*/*' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(new URL(url).host + ' answered ' + res.status);
  return res.text();
}
const numSort = (a, b) => {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
  return 0;
};
// The version folders in a web server's folder listing: href="22.2/".
function parseListing(html, re = /^\d+(\.\d+)*$/) {
  const out = new Set();
  for (const m of String(html || '').matchAll(/href="([^"/?#]+)\/"/g)) if (re.test(m[1])) out.add(m[1]);
  return [...out].sort(numSort);
}
// File names in a checksum list: "<hash> *name" or "<hash>  name" or "SHA256 (name) = <hash>".
function sumNames(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^[0-9a-f]{64}\s+\*?(\S+)\s*$/i) || line.match(/^SHA256\s+\((\S+)\)\s*=\s*[0-9a-f]{64}/i);
    if (m) out.push(m[1]);
  }
  return out;
}

/* ---------------------------------------------------------------- Ubuntu */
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
  for (const n of sumNames(text)) {
    const m = n.match(/^ubuntu-[\d.]+-(desktop|live-server)-amd64\.iso$/);
    if (m) r[m[1] === 'desktop' ? 'desktop' : 'server'] = n;
  }
  return r;
}
async function ubuntu(flavor) {
  const versions = [];
  for (const v of parseMetaRelease(await getText(UBUNTU_META)).slice(0, 6)) {
    let isos;
    try { isos = parseSums(await getText(UBUNTU_RELEASES + v.series + '/SHA256SUMS')); } catch { continue; }
    const name = isos[flavor];
    if (!name) continue;
    const ver = name.match(/^ubuntu-([\d.]+)-/)[1];
    versions.push({ version: ver, label: 'Ubuntu ' + ver + (v.lts ? ' LTS' : '') + ' (' + v.name + ')', lts: v.lts,
      files: [{ flavor, name, url: UBUNTU_RELEASES + v.series + '/' + name }] });
  }
  return versions;
}

/* ---------------------------------------------------------------- Debian */
const DEBIAN = [['https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/', true],
  ['https://cdimage.debian.org/cdimage/archive/latest-oldstable/amd64/iso-cd/', false]];
const DEBIAN_NAMES = { 11: 'bullseye', 12: 'bookworm', 13: 'trixie', 14: 'forky', 15: 'duke' };
// The netinst ISO in Debian's SHA256SUMS: debian-13.2.0-amd64-netinst.iso.
function parseDebianSums(text) {
  const n = sumNames(text).find((x) => /^debian-\d+\.\d+(\.\d+)?-amd64-netinst\.iso$/.test(x));
  return n ? { name: n, version: n.match(/^debian-([\d.]+)-/)[1] } : null;
}
async function debian() {
  const versions = [];
  for (const [base, stable] of DEBIAN) {
    let f;
    try { f = parseDebianSums(await getText(base + 'SHA256SUMS')); } catch (e) { if (stable) throw e; continue; }
    if (!f) continue;
    const code = DEBIAN_NAMES[f.version.split('.')[0]];
    versions.push({ version: f.version, label: 'Debian ' + f.version + (code ? ' (' + code + ')' : ''), lts: stable,
      files: [{ flavor: 'netinst', name: f.name, url: base + f.name }] });
  }
  return versions;
}

/* ---------------------------------------------------------------- Fedora */
const FEDORA = 'https://fedoraproject.org/releases.json';
// fedoraproject.org/releases.json: the Everything netinstall ISO per version (it installs Workstation and Server alike).
function parseFedora(json) {
  const by = new Map();
  for (const r of Array.isArray(json) ? json : []) {
    if (r.arch !== 'x86_64' || r.variant !== 'Everything' || !/^\d+$/.test(String(r.version)) || !/\/Fedora-Everything-netinst-x86_64-[^/]+\.iso$/.test(r.link || '')) continue;
    if (!/^https:\/\/download\.fedoraproject\.org\//.test(r.link)) continue;
    by.set(String(r.version), { flavor: 'netinst', name: r.link.split('/').pop(), url: r.link });
  }
  return [...by.keys()].sort(numSort).slice(0, 3).map((v, i) => ({ version: v, label: 'Fedora ' + v, lts: i === 0, files: [by.get(v)] }));
}
async function fedora() { return parseFedora(JSON.parse(await getText(FEDORA))); }

/* ---------------------------------------------------------------- Linux Mint */
const MINT = 'https://mirrors.edge.kernel.org/linuxmint/stable/';
const MINT_FLAVORS = { cinnamon: 'Cinnamon', mate: 'MATE', xfce: 'Xfce' };
function parseMintSums(text, version) {
  const out = [];
  for (const n of sumNames(text)) {
    const m = n.match(/^linuxmint-([\d.]+)-(cinnamon|mate|xfce)-64bit\.iso$/);
    if (m && m[1] === version) out.push({ flavor: m[2], label: MINT_FLAVORS[m[2]], name: n });
  }
  return out.sort((a, b) => Object.keys(MINT_FLAVORS).indexOf(a.flavor) - Object.keys(MINT_FLAVORS).indexOf(b.flavor));
}
async function mint() {
  const versions = [];
  for (const v of parseListing(await getText(MINT)).slice(0, 4)) {
    let files;
    try { files = parseMintSums(await getText(MINT + v + '/sha256sum.txt'), v); } catch { continue; }
    if (files.length) versions.push({ version: v, label: 'Linux Mint ' + v, lts: !versions.length, files: files.map((f) => ({ ...f, url: MINT + v + '/' + f.name })) });
  }
  return versions;
}

/* ---------------------------------------------------------------- OPNsense */
const OPNSENSE = 'https://pkg.opnsense.org/releases/';
function parseOpnsenseSums(text) {
  return sumNames(text).find((n) => /^OPNsense-[\d.]+-dvd-amd64\.iso\.bz2$/.test(n)) || null;
}
async function opnsense() {
  const versions = [];
  for (const v of parseListing(await getText(OPNSENSE), /^\d{2}\.\d+$/).slice(0, 3)) {
    let name;
    try { name = parseOpnsenseSums(await getText(OPNSENSE + v + '/OPNsense-' + v + '-checksums-amd64.sha256')); } catch { continue; }
    if (name) versions.push({ version: v, label: 'OPNsense ' + v, lts: !versions.length, files: [{ flavor: 'dvd', name, url: OPNSENSE + v + '/' + name }] });
  }
  return versions;
}

/* ---------------------------------------------------------------- Home Assistant OS */
const HAOS = 'https://api.github.com/repos/home-assistant/operating-system/releases?per_page=30';
// The releases with a KVM image (haos_ova-<version>.qcow2.xz), no drafts or pre-releases, newest first.
function parseHaos(json) {
  const out = [];
  for (const r of Array.isArray(json) ? json : []) {
    if (r.draft || r.prerelease) continue;
    const a = (r.assets || []).find((x) => /^haos_ova-[\d.]+\.qcow2\.xz$/.test(x.name || ''));
    if (!a || !/^https:\/\/github\.com\//.test(a.browser_download_url || '')) continue;
    out.push({ version: String(r.tag_name), label: 'Home Assistant OS ' + r.tag_name, lts: !out.length, files: [{ flavor: 'kvm', name: a.name, url: a.browser_download_url }] });
  }
  return out.slice(0, 12);
}
async function haos() {
  const res = await fetch(HAOS, { headers: { 'User-Agent': 'MajaOS', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('GitHub answered ' + res.status);
  return parseHaos(await res.json());
}

const SOURCES = {
  ubuntu: { label: 'Ubuntu Desktop', get: () => ubuntu('desktop') },
  'ubuntu-server': { label: 'Ubuntu Server', get: () => ubuntu('server') },
  debian: { label: 'Debian', get: debian },
  fedora: { label: 'Fedora', get: fedora },
  mint: { label: 'Linux Mint', get: mint },
  opnsense: { label: 'OPNsense', get: opnsense },
  haos: { label: 'Home Assistant OS', get: haos },
};

// GET: the versions of one system (kept 6 hours).
async function versions(os) {
  const src = SOURCES[os];
  if (!src) throw httpError('MajaOS can\'t download ' + os + ' by itself. Upload the ISO instead.', 400);
  const c = cache.get(os);
  if (c && Date.now() - c.at < KEEP) return { os, versions: c.versions };
  let list;
  try { list = await src.get(); }
  catch (e) { throw httpError('MajaOS can\'t read the versions of ' + src.label + ': ' + (e.cause && e.cause.code === 'ENOTFOUND' ? 'the address can\'t be found' : e.message) + '. Check the server\'s internet connection.', 502); }
  if (!list.length) throw httpError('MajaOS can\'t find a version of ' + src.label + ' to download. Try again later.', 502);
  cache.set(os, { at: Date.now(), versions: list });
  return { os, versions: list };
}
// The file of one version (and flavor) from that list.
async function fileFor(os, version, flavor) {
  const { versions: list } = await versions(os);
  const v = list.find((x) => x.version === String(version || '')) || (version ? null : list[0]);
  if (!v) throw httpError(SOURCES[os].label + ' ' + version + ' isn\'t a version MajaOS can download. Choose another version.', 400);
  const f = v.files.find((x) => x.flavor === flavor) || (flavor ? null : v.files[0]);
  if (!f) throw httpError(v.label + ' has no download of that kind. Choose another one.', 400);
  return { ...f, version: v.version };
}
// POST: download that file into the ISO folder (a job of lib/vmmedia.js), or {name, exists} when it is there already.
async function download(body) {
  const f = await fileFor(String(body.os || ''), body.version, body.flavor);
  const vmmedia = require('./vmmedia');
  const opts = await require('./vms').vmOptions();
  const have = (n) => opts.isos.concat(opts.images).some((x) => x.name === n);
  if (have(f.name) || have(vmmedia.unpackedName(f.name) || '')) return { name: have(f.name) ? f.name : vmmedia.unpackedName(f.name), exists: true };
  return vmmedia.download({ url: f.url });
}

module.exports = { versions, download, fileFor, parseMetaRelease, parseSums, parseListing, sumNames, parseDebianSums, parseFedora, parseMintSums,
  parseOpnsenseSums, parseHaos, SOURCES };

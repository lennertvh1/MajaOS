'use strict';
/* The installation discs MajaOS can download: the parsers of each system's release lists. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/isocatalog');

test('isocatalog: the Home Assistant OS releases with an image for VMs', () => {
  const r = { tag_name: '16.3', assets: [{ name: 'haos_rpi5-64-16.3.img.xz', browser_download_url: 'x' },
    { name: 'haos_ova-16.3.qcow2.xz', browser_download_url: 'https://github.com/home-assistant/operating-system/releases/download/16.3/haos_ova-16.3.qcow2.xz' }] };
  const list = C.parseHaos([{ tag_name: '16.4', prerelease: true, assets: r.assets }, r, { tag_name: '16.2', assets: [] }]);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].files[0], { flavor: 'kvm', name: 'haos_ova-16.3.qcow2.xz', url: r.assets[1].browser_download_url });
  assert.equal(list[0].version, '16.3');
});

test('isocatalog: Ubuntu versions from meta-release and SHA256SUMS', () => {
  const meta = `Dist: jammy
Name: Jammy Jellyfish
Version: 22.04.5 LTS
Date: Thu, 21 April 2022 22:04:00 UTC
Supported: 1
Description: This is the 22.04 release
Release-File: http://archive.ubuntu.com/ubuntu/dists/jammy-updates/Release

Dist: mantic
Name: Mantic Minotaur
Version: 23.10
Supported: 0

Dist: noble
Name: Noble Numbat
Version: 24.04.3 LTS
Supported: 1

Dist: questing
Name: Questing Quokka
Version: 25.10
Supported: 1
`;
  const list = C.parseMetaRelease(meta);
  assert.deepEqual(list.map((v) => v.series), ['25.10', '24.04', '22.04']);
  assert.deepEqual(list[1], { codename: 'noble', name: 'Noble Numbat', series: '24.04', version: '24.04.3', lts: true });
  assert.equal(list[0].lts, false);
  const sums = C.parseSums(`${'a'.repeat(64)} *ubuntu-24.04.3-desktop-amd64.iso
${'b'.repeat(64)} *ubuntu-24.04.3-live-server-amd64.iso
${'c'.repeat(64)} *ubuntu-24.04.3-live-server-arm64.iso
`);
  assert.deepEqual(sums, { desktop: 'ubuntu-24.04.3-desktop-amd64.iso', server: 'ubuntu-24.04.3-live-server-amd64.iso' });
  assert.deepEqual(C.parseSums(''), { desktop: null, server: null });
});

test('isocatalog: Debian, Fedora, Linux Mint and OPNsense', () => {
  const h = (c) => c.repeat(64);
  assert.deepEqual(C.parseDebianSums(`${h('a')}  debian-13.2.0-amd64-netinst.iso\n${h('b')}  debian-edu-13.2.0-amd64-netinst.iso\n`), { name: 'debian-13.2.0-amd64-netinst.iso', version: '13.2.0' });
  assert.equal(C.parseDebianSums(''), null);
  const rel = (v, variant, file) => ({ version: v, arch: 'x86_64', variant, link: `https://download.fedoraproject.org/pub/fedora/linux/releases/${v}/${variant}/x86_64/iso/${file}` });
  const fed = C.parseFedora([rel('42', 'Everything', 'Fedora-Everything-netinst-x86_64-42-1.1.iso'), rel('42', 'Server', 'Fedora-Server-dvd-x86_64-42-1.1.iso'),
    rel('43', 'Everything', 'Fedora-Everything-netinst-x86_64-43-1.6.iso'), rel('43 Beta', 'Everything', 'Fedora-Everything-netinst-x86_64-43_Beta-1.1.iso'),
    { ...rel('43', 'Everything', 'Fedora-Everything-netinst-x86_64-43-1.6.iso'), arch: 'aarch64' }]);
  assert.deepEqual(fed.map((v) => v.version), ['43', '42']);
  assert.equal(fed[0].files[0].name, 'Fedora-Everything-netinst-x86_64-43-1.6.iso');
  assert.deepEqual(C.parseListing('<a href="../">../</a><a href="21.3/">21.3/</a> <a href="22/">22/</a> <a href="22.2/">22.2/</a> <a href="LMDE/">x</a>'), ['22.2', '22', '21.3']);
  const mint = C.parseMintSums(`${h('a')} *linuxmint-22.2-xfce-64bit.iso\n${h('b')} *linuxmint-22.2-cinnamon-64bit.iso\n${h('c')} *linuxmint-22.2-mate-64bit.iso\n`, '22.2');
  assert.deepEqual(mint.map((f) => f.flavor), ['cinnamon', 'mate', 'xfce']);
  assert.equal(C.parseOpnsenseSums(`SHA256 (OPNsense-25.7-nano-amd64.img.bz2) = ${h('a')}\nSHA256 (OPNsense-25.7-dvd-amd64.iso.bz2) = ${h('b')}\n`), 'OPNsense-25.7-dvd-amd64.iso.bz2');
});

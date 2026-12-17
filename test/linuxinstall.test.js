'use strict';
/* Linux and Home Assistant OS installing by themselves: the answer files, the ISO check and the request. */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib/linuxinstall');

const base = { host: 'debian', user: 'lennert', hash: '$6$salt$hash', locale: 'nl_BE.UTF-8', keyboard: 'be', timezone: 'Europe/Brussels', report: 'http://192.168.1.10/api/vm-install/report/abc' };

test('linuxinstall: the request needs a Linux user name and a password of 8 characters', () => {
  assert.throws(() => L.validateRequest({ os: 'arch', user: 'a', password: '12345678' }), /Debian, Ubuntu or Fedora/);
  assert.throws(() => L.validateRequest({ os: 'debian', user: 'Lennert', password: '12345678' }), /lowercase/);
  assert.throws(() => L.validateRequest({ os: 'debian', user: 'root', password: '12345678' }), /used by the system/);
  assert.throws(() => L.validateRequest({ os: 'debian', user: 'lennert', password: 'short' }), /8 characters/);
  assert.deepEqual(L.validateRequest({ os: 'ubuntu-server', user: 'lennert', password: '12345678', profile: 'desktop' }).profile, 'server');
  assert.equal(L.validateRequest({ os: 'debian', user: 'lennert', password: '12345678', profile: 'server' }).profile, 'server');
  assert.equal(L.hostName('Ubuntu-Server (test)'), 'ubuntu-server-test');
});

test('linuxinstall: the ISO says which system it is', () => {
  const has = (files) => (f) => files.includes(f);
  assert.equal(L.detectTree(has(['install.amd/vmlinuz']), 'Debian GNU/Linux 13.1.0 "Trixie" - Official amd64 NETINST').distro, 'debian');
  const u = L.detectTree(has(['casper/vmlinuz', 'casper/initrd']), 'Ubuntu-Server 26.04 LTS "Resolute Raccoon" - Release amd64');
  assert.deepEqual([u.distro, u.flavor, u.initrd], ['ubuntu', 'server', 'casper/initrd']);
  assert.equal(L.detectTree(has(['casper/vmlinuz', 'casper/initrd']), 'Ubuntu 26.04 LTS - Release amd64').flavor, 'desktop');
  assert.equal(L.detectTree(has(['casper/vmlinuz']), 'Linux Mint 22.2 "Zara"').distro, 'mint');
  assert.equal(L.detectTree(has(['images/pxeboot/vmlinuz', 'images/install.img']), '[general]\nfamily = Fedora').live, false);
  assert.equal(L.detectTree(has(['images/pxeboot/vmlinuz']), 'Fedora').live, true);
  assert.throws(() => L.checkIso('fedora', { distro: 'fedora', live: true }), /Everything/);
  assert.throws(() => L.checkIso('ubuntu', { distro: 'debian' }), /not an installation disc of Ubuntu/);
  assert.throws(() => L.checkIso('debian', { distro: 'mint' }), /Linux Mint/);
  L.checkIso('ubuntu-server', { distro: 'ubuntu', flavor: 'desktop' });
});

test('linuxinstall: Debian gets a preseed that asks nothing and reports at the end', () => {
  const p = L.buildPreseed({ ...base, profile: 'desktop' });
  assert.match(p, /passwd\/user-password-crypted password \$6\$salt\$hash/);
  assert.match(p, /passwd\/root-login boolean false/);
  assert.match(p, /tasksel\/first multiselect standard, ssh-server, desktop, gnome-desktop/);
  assert.match(p, /time\/zone string Europe\/Brussels/);
  assert.match(p, /late_command string cp \/majaos-report\.service .*report\/abc\/specialize/);
  assert.doesNotMatch(L.buildPreseed({ ...base, profile: 'server', report: null }), /majaos-report|gnome/);
  assert.equal(p.split('\n').filter((l) => /late_command/.test(l)).length, 1, 'the late command is one line');
});

test('linuxinstall: Ubuntu gets autoinstall user-data, Fedora a kickstart', () => {
  const ud = L.buildUserData({ ...base, profile: 'desktop', flavor: 'server' });
  assert.ok(ud.startsWith('#cloud-config\n'));
  const a = JSON.parse(ud.slice(ud.indexOf('\n') + 1)).autoinstall;
  assert.equal(a.identity.password, '$6$salt$hash');
  assert.equal(a.keyboard.layout, 'be');
  assert.ok(a.packages.includes('ubuntu-desktop-minimal'), 'the server ISO gets a desktop when asked');
  assert.match(Buffer.from(a['late-commands'][1].split(' ')[1], 'base64').toString(), /report\/abc\/done/);
  assert.ok(!L.buildUserData({ ...base, profile: 'server', flavor: 'server' }).includes('ubuntu-desktop-minimal'));
  const ks = L.buildKickstart({ ...base, profile: 'server' });
  assert.match(ks, /user --name=lennert --groups=wheel --password=\$6\$salt\$hash --iscrypted/);
  assert.match(ks, /@\^server-product-environment/);
  assert.match(ks, /rootpw --lock/);
  assert.match(ks, /systemctl enable majaos-report\.service/);
  assert.match(L.reportUnit(base.report), /report\/abc\/done/);
});

test('linuxinstall: the Home Assistant OS image for VMs is found in a release', () => {
  const r = { tag_name: '16.3', assets: [{ name: 'haos_rpi5-64-16.3.img.xz', browser_download_url: 'x' },
    { name: 'haos_ova-16.3.qcow2.xz', browser_download_url: 'https://github.com/home-assistant/operating-system/releases/download/16.3/haos_ova-16.3.qcow2.xz' }] };
  assert.deepEqual(L.haosAsset(r), { name: 'haos_ova-16.3.qcow2.xz', url: r.assets[1].browser_download_url, version: '16.3' });
  assert.equal(L.haosAsset({ assets: [] }), null);
});

test('Ubuntu versions from meta-release and SHA256SUMS', () => {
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
  const list = L.parseMetaRelease(meta);
  assert.deepEqual(list.map((v) => v.series), ['25.10', '24.04', '22.04']);
  assert.deepEqual(list[1], { codename: 'noble', name: 'Noble Numbat', series: '24.04', version: '24.04.3', lts: true });
  assert.equal(list[0].lts, false);
  const sums = L.parseSums(`${'a'.repeat(64)} *ubuntu-24.04.3-desktop-amd64.iso
${'b'.repeat(64)} *ubuntu-24.04.3-live-server-amd64.iso
${'c'.repeat(64)} *ubuntu-24.04.3-live-server-arm64.iso
`);
  assert.deepEqual(sums, { desktop: 'ubuntu-24.04.3-desktop-amd64.iso', server: 'ubuntu-24.04.3-live-server-amd64.iso' });
  assert.deepEqual(L.parseSums(''), { desktop: null, server: null });
});

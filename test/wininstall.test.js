const test = require('node:test');
const assert = require('node:assert');
const w = require('../lib/wininstall');

test('lang.ini gives the languages of the ISO, as Windows writes them', () => {
  const ini = '[Available UI Languages]\r\nnl-nl = 3\r\n\r\n[Fallback Languages]\r\nnl-nl = en-us\r\n';
  assert.deepStrictEqual(w.parseLangIni(ini), ['nl-NL']);
  assert.deepStrictEqual(w.parseLangIni('[Available UI Languages]\nen-us = 3\nsr-latn-rs = 0\n'), ['en-US', 'sr-Latn-RS']);
  assert.deepStrictEqual(w.parseLangIni(''), []);
});

test('the ISO label says whether it is Windows for PCs, Server or ARM', () => {
  assert.strictEqual(w.labelKind('CCCOMA_X64FRE_NL-NL_DV9'), 'client');
  assert.strictEqual(w.labelKind('SSS_X64FREE_EN-US_DV9'), 'server');
  assert.strictEqual(w.labelKind('CCCOMA_A64FRE_EN-US_DV9'), 'arm');
  assert.strictEqual(w.labelKind(''), 'client');
});

test('the user name, password, edition and region are checked', () => {
  assert.deepStrictEqual(w.validateRequest({ user: ' Lennert ', password: 'geheim', locale: 'nl-BE' }), { user: 'Lennert', password: 'geheim', edition: 'pro', locale: 'nl-BE' });
  assert.throws(() => w.validateRequest({ password: 'x' }), /user name/);
  assert.throws(() => w.validateRequest({ user: 'a/b', password: 'x' }), /can't contain/);
  assert.throws(() => w.validateRequest({ user: 'Administrator', password: 'x' }), /already uses/);
  assert.throws(() => w.validateRequest({ user: 'x'.repeat(21), password: 'x' }), /20 characters/);
  assert.strictEqual(w.validateRequest({ user: 'lennert', password: '' }).password, '');
  assert.throws(() => w.validateRequest({ user: 'lennert', password: 'x', edition: 'enterprise' }), /Pro or Home/);
  assert.throws(() => w.validateRequest({ user: 'lennert', password: 'x', locale: 'xx-XX' }), /keyboard/);
});

test('the VM name becomes a valid Windows computer name', () => {
  assert.strictEqual(w.computerName('Windows 11 (test)'), 'WINDOWS-11-TEST');
  assert.strictEqual(w.computerName('a-very-long-name-for-a-vm'), 'A-VERY-LONG-NAM');
  assert.strictEqual(w.computerName('1234'), 'WINDOWS');
  assert.strictEqual(w.computerName('___'), 'WINDOWS');
});

test('the answer file has the account, the language and the reports, with everything escaped', () => {
  const x = w.buildUnattend({ lang: 'nl-NL', locale: 'nl-BE', user: 'Jan & Piet', password: 'a<b>"c\'d', edition: 'home', computer: 'PC',
    timezone: 'Romance Standard Time', report: 'http://192.168.1.10/api/vm-install/report/abc' });
  assert.match(x, /<UILanguage>nl-NL<\/UILanguage>/);
  assert.match(x, /<InputLocale>nl-BE<\/InputLocale>/);
  assert.match(x, /<Name>Jan &amp; Piet<\/Name>/);
  assert.match(x, /<Value>a&lt;b&gt;&quot;c&apos;d<\/Value>/);
  assert.ok(!x.includes('a<b>'), 'the password is escaped');
  assert.match(x, new RegExp(w.EDITIONS.home));
  assert.match(x, /report\/abc\/specialize/);
  assert.match(x, /report\/abc\/done/);
  assert.match(x, /<TimeZone>Romance Standard Time<\/TimeZone>/);
  assert.match(x, /<ComputerName>PC<\/ComputerName>/);
  // Every opened element is closed (a cheap well-formedness check without an XML parser).
  const bare = x.replace(/"[^"]*"/g, '""');
  const open = (bare.match(/<[A-Za-z][^/!?>]*>/g) || []).length, close = (bare.match(/<\/[A-Za-z][^>]*>/g) || []).length;
  assert.strictEqual(open, close);
});

test('without a way to report, the answer file has no report commands', () => {
  const x = w.buildUnattend({ lang: 'en-US', locale: 'en-US', user: 'u', password: 'p', edition: 'pro', computer: 'PC', timezone: null, report: null });
  assert.ok(!x.includes('curl.exe'));
  assert.ok(!x.includes('FirstLogonCommands'));
  assert.ok(!x.includes('<TimeZone>'));
});

test('virsh domblklist and domblkstat are read', () => {
  const list = ` Type   Device   Target   Source
------------------------------------------------
 file   disk     sda      /SSD/vms/win/win.qcow2
 file   cdrom    sdb      /HDD_POOL/isos/Win11_24H2_Dutch_x64.iso
 file   cdrom    sdc      /SSD/vms/win/autounattend.iso
 file   cdrom    sdd      -
`;
  const d = w.parseBlkList(list);
  assert.strictEqual(d.length, 4);
  assert.deepStrictEqual(d[0], { type: 'file', device: 'disk', target: 'sda', source: '/SSD/vms/win/win.qcow2' });
  assert.strictEqual(d[2].source, '/SSD/vms/win/autounattend.iso');
  assert.strictEqual(w.parseWritten('sda rd_req 10\nsda wr_bytes 1073741824\nsda wr_req 5\n'), 1073741824);
  assert.strictEqual(w.parseWritten(''), null);
});

test('USB and PCI devices of a new VM become virt-install --hostdev arguments', () => {
  const { hostdevArgs } = require('../lib/vms');
  const opts = { iommu: true, usb: [{ key: 'usb:10c4:ea60' }], pci: [{ key: 'pci:0000:0a:00.0' }] };
  assert.deepStrictEqual(hostdevArgs(['usb:10c4:ea60', 'pci:0000:0a:00.0', 'usb:10c4:ea60'], opts),
    ['--hostdev', '0x10c4:0xea60', '--hostdev', 'pci_0000_0a_00_0']);
  assert.deepStrictEqual(hostdevArgs(undefined, opts), []);
  assert.throws(() => hostdevArgs(['usb:1234:5678'], opts), /not plugged in/);
  assert.throws(() => hostdevArgs(['pci:0000:0a:00.0'], { ...opts, iommu: false }), /IOMMU/);
  assert.throws(() => hostdevArgs(['disk:sda'], opts), /Unknown device/);
});

test('an account without a password keeps signing in by itself', () => {
  const base = { lang: 'nl-NL', locale: 'nl-BE', user: 'Jan', edition: 'pro', computer: 'PC', timezone: null, report: null };
  const none = w.buildUnattend({ ...base, password: '' });
  assert.match(none, /<Password><Value><\/Value><PlainText>true<\/PlainText><\/Password>/);
  assert.doesNotMatch(none, /LogonCount/);
  assert.match(w.buildUnattend({ ...base, password: 'x' }), /<LogonCount>1<\/LogonCount>/);
});

test('the bytes read from the Windows disc tell when Setup has started (no more Enter then)', () => {
  assert.equal(w.parseRead('sdb rd_req 4096\nsdb rd_bytes 734003200\nsdb wr_bytes 0'), 734003200);
  assert.equal(w.parseRead(''), null);
});

test('wininstall: Remote Desktop is turned on for Pro, not for Home', () => {
  const base = { lang: 'en-US', locale: 'en-US', user: 'u', password: 'p', computer: 'PC', timezone: null, report: null };
  const pro = w.buildUnattend({ ...base, edition: 'pro' }), home = w.buildUnattend({ ...base, edition: 'home' });
  assert.match(pro, /fDenyTSConnections \/t REG_DWORD \/d 0/);
  assert.match(pro, /FirewallAPI\.dll,-28752/);
  assert.doesNotMatch(home, /fDenyTSConnections/);
});

test('vms: a Windows VM is recognised from its osinfo id or Hyper-V features', () => {
  const vms = require('../lib/vms');
  assert.strictEqual(vms.parseDomainXml(`<domain><name>w</name><metadata><libosinfo:libosinfo xmlns:libosinfo="http://libosinfo.org/xmlns/libvirt/domain/1.0"><libosinfo:os id="http://microsoft.com/win/11"/></libosinfo:libosinfo></metadata></domain>`).windows, true);
  assert.strictEqual(vms.parseDomainXml(`<domain><name>w</name><features><hyperv mode='custom'><relaxed state='on'/></hyperv></features></domain>`).windows, true);
  assert.strictEqual(vms.parseDomainXml(`<domain><name>ha</name><metadata><libosinfo:os id="http://libosinfo.org/linux/2022"/></metadata></domain>`).windows, false);
});

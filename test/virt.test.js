'use strict';
/* Tests for the check whether hardware virtualization is on (lib/virt.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVirt } = require('../lib/virt');

const amd = (flags) => `processor\t: 0\nvendor_id\t: AuthenticAMD\nflags\t\t: fpu vme ${flags} lm\n`;
const intel = (flags) => `processor\t: 0\nvendor_id\t: GenuineIntel\nflags\t\t: fpu ${flags} sse\n`;

test('virtualization is on when /dev/kvm exists', () => {
  assert.deepEqual(parseVirt({ cpuinfo: amd('svm'), kvm: true }), { enabled: true, vendor: 'amd', reason: null });
});

test('off in the BIOS: the flag is gone or the kernel says so', () => {
  assert.deepEqual(parseVirt({ cpuinfo: amd(''), kvm: false }), { enabled: false, vendor: 'amd', reason: 'bios' });
  assert.deepEqual(parseVirt({ cpuinfo: intel('vmx'), kvm: false, dmesg: 'kvm: disabled by bios' }), { enabled: false, vendor: 'intel', reason: 'bios' });
  assert.deepEqual(parseVirt({ cpuinfo: amd('svm'), kvm: false, dmesg: 'kvm_amd: SVM not supported by CPU 0, disabled by BIOS' }).reason, 'bios');
});

test('the flag is there but KVM is not loaded', () => {
  assert.deepEqual(parseVirt({ cpuinfo: intel('vmx'), kvm: false }), { enabled: false, vendor: 'intel', reason: 'module' });
});

test('not Linux: unknown, no warning', () => {
  assert.deepEqual(parseVirt({ cpuinfo: '', kvm: false }), { enabled: null, vendor: null, reason: null });
});

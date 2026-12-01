'use strict';
/*
 * Is hardware virtualization (AMD-V/SVM or Intel VT-x) on? VMs need it: without it libvirt can't start them.
 * When the BIOS turns it off, the kernel hides the svm/vmx flag (or kvm_amd/kvm_intel says "disabled by bios")
 * and /dev/kvm is missing. Shown in the welcome wizard and on the VM page.
 */
const fs = require('node:fs');
const { run } = require('./system');

const CPUINFO = process.env.CPUINFO_FILE || '/proc/cpuinfo';
const KVM_DEV = process.env.KVM_DEV || '/dev/kvm';

// flags: the CPU's flags line; kvm: /dev/kvm exists; dmesg: the kernel's messages (may be empty).
// → {enabled (null = unknown), vendor: amd|intel|null, reason: null|bios|module}
function parseVirt({ cpuinfo = '', kvm = false, dmesg = '' } = {}) {
  const vendorLine = (cpuinfo.match(/^vendor_id\s*:\s*(\S+)/m) || [])[1] || '';
  const vendor = /AMD/i.test(vendorLine) ? 'amd' : /Intel/i.test(vendorLine) ? 'intel' : null;
  if (kvm) return { enabled: true, vendor, reason: null };
  if (!cpuinfo.trim()) return { enabled: null, vendor, reason: null }; // not Linux: unknown, no warning
  const flags = ((cpuinfo.match(/^flags\s*:(.*)$/m) || [])[1] || '').split(/\s+/);
  const flag = flags.includes('svm') || flags.includes('vmx');
  const bios = /disabled by bios|SVM not supported|support for SVM is disabled|VMX not (supported|enabled)/i.test(dmesg);
  return { enabled: false, vendor, reason: bios || !flag ? 'bios' : 'module' };
}

let cache = null;
async function check() {
  if (cache && Date.now() - cache.at < 10 * 60000) return cache.value;
  let cpuinfo = '';
  try { cpuinfo = fs.readFileSync(CPUINFO, 'utf8'); } catch { /* not Linux */ }
  const kvm = fs.existsSync(KVM_DEV);
  const dmesg = kvm ? '' : await run('dmesg', [], { timeout: 5000 }).then((o) => o.split('\n').filter((l) => /kvm|svm|vmx/i.test(l)).join('\n')).catch(() => '');
  const value = parseVirt({ cpuinfo, kvm, dmesg });
  cache = { at: Date.now(), value };
  return value;
}

module.exports = { parseVirt, check };

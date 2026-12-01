'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('why an app stopped right after starting', () => {
  const { startError } = require('../lib/docker');
  assert.equal(startError(['Starting…', '\x1b[31mError: EACCES: permission denied, open \'/config/app.db\'\x1b[0m', 'exiting'], ''),
    'Error: EACCES: permission denied, open \'/config/app.db\'');
  assert.equal(startError(['booting', 'bye'], ''), 'bye');
  assert.equal(startError(['x'], 'error mounting "/tank/media": no such file or directory'), 'error mounting "/tank/media": no such file or directory');
  assert.equal(startError([], ''), '');
});

test('[Config:NAME] in an app\'s address takes the value of that environment variable', () => {
  const { webui } = require('../lib/docker');
  const labels = { 'majaos.webui': 'http://[IP]:[Config:PORT]/' };
  assert.equal(webui(labels, [], null, null, true, { PORT: '8002', TZ: 'Europe/Brussels' }), 'http://[IP]:8002/');
  assert.equal(webui(labels, [], null, null, true, { port: '9000' }), 'http://[IP]:9000/');
  // a setting the app doesn't have: the address comes from its published port
  assert.equal(webui(labels, [{ public: 8080, private: 80, type: 'tcp' }], null, null, false, {}), 'http://[IP]:8080/');
});

test('the network an app is in, for the list view', () => {
  const { networkOf } = require('../lib/docker');
  const drivers = { lan: 'macvlan', bridge: 'bridge', jellyfin_default: 'bridge', proxy: 'bridge' };
  assert.deepEqual(networkOf({ HostConfig: { NetworkMode: 'host' } }, drivers), { name: 'host', kind: 'host', ip: null });
  assert.deepEqual(networkOf({ HostConfig: { NetworkMode: 'jellyfin_default' }, NetworkSettings: { Networks: { jellyfin_default: { IPAddress: '172.18.0.2' } } } }, drivers),
    { name: 'jellyfin_default', kind: 'bridge', ip: '172.18.0.2', more: 0 });
  // an own address in the home network wins over the other networks the app is in
  assert.deepEqual(networkOf({ HostConfig: { NetworkMode: 'proxy' }, NetworkSettings: { Networks: { proxy: { IPAddress: '172.20.0.4' }, lan: { IPAddress: '10.10.10.53' } } } }, drivers),
    { name: 'lan', kind: 'own', ip: '10.10.10.53', more: 1 });
  assert.equal(networkOf({ HostConfig: {}, NetworkSettings: { Networks: {} } }, drivers), null);
});

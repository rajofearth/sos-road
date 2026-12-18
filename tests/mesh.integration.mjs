import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
// Run separate instances of the app store and services. Substitute only the
// platform boundaries so no test can call a real phone or access its location.
function phone(id) {
  const links = new Map();
  const packets = [];
  const texts = [];
  const radio = {
    available: true,
    start: async () => {}, stop: async () => {},
    getPeers: async () => [...links.keys()].map(deviceId => ({ deviceId, endpointId: deviceId })),
    async send(to, json) {
      if (!links.has(to)) return false;
      packets.push(JSON.parse(json));
      links.get(to).mesh.handleEvent({ type: 'message', endpointId: id, envelope: JSON.parse(json), bytes: json.length });
      return true;
    },
    async broadcast(json) {
      return (await Promise.all([...links.keys()].map(to => radio.send(to, json)))).filter(Boolean).length;
    },
  };
  const imports = {
    'react-native': { Platform: { OS: 'test' } },
    'expo-notifications': { getPermissionsAsync: async () => ({ granted: false }) },
    'expo-sms': { isAvailableAsync: async () => true, sendSMSAsync: async (...args) => { texts.push(args); return { result: 'unknown' }; } },
    '../lib/storage': { StorageKeys: {}, loadJSON: async (_, fallback) => fallback, saveJSON: async () => {} },
    '../i18n': { t: key => key },
    './nearby': { Nearby: radio, subscribeWithMock: () => () => {} },
    './deviceHealth': { deviceId: () => id, initializeDeviceId: async () => {}, getBattery: async () => ({ pct: 60, charging: false }) },
  };
  function load(path) {
    const output = ts.transpileModule(fs.readFileSync('src/' + path + '.ts', 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    const exports = {};
    new Function('exports', 'require', output.outputText)(exports, name => imports[name] ?? require(name));
    return exports;
  }
  imports['../lib/relay'] = load('lib/relay');
  imports['../lib/geo'] = load('lib/geo');
  imports['../store/useAppStore'] = load('store/useAppStore');
  imports['./sms'] = load('services/sms');
  const state = imports['../store/useAppStore'].useAppStore.getState;
  return { id, state, links, packets, texts, mesh: load('services/mesh'), sos: load('services/sos') };
}

function link(a, b) {
  a.links.set(b.id, b);
  b.links.set(a.id, a);
  for (const [from, to] of [[a,b], [b,a]]) {

    from.mesh.handleEvent({ type: 'connected', endpointId: to.id, deviceId: to.id, name: to.id });
  }
}

test('real SOS and receive handlers across three isolated stores, including echoes and dropped links', async t => {
  const [a,b,c] = ['A','B','C'].map(phone);
  for (const p of [a,b,c]) {
    await p.mesh.startMesh();
    t.after(() => p.mesh.stopMesh());
  }
  a.state().setFix({ lat: 19.87, lng: 75.34, timestamp: Date.now() });
  link(a,b);
  link(b,c);
  assert.equal(a.packets.find(p => p.kind === 'beacon').payload.fix, null);
  assert.equal(typeof a.state().peers[0].roundTripMs, 'number');
  a.state().setSettings({ sharePosition: true });
  a.mesh.updatePositionSharing();
  assert.equal(b.state().peers.find(p => p.deviceId === 'A').lastFix.lat, 19.87);
  await new Promise(resolve => setTimeout(resolve, 5));
  a.state().setSettings({ sharePosition: false });
  a.mesh.updatePositionSharing();
  assert.equal(b.state().peers.find(p => p.deviceId === 'A').lastFix, null);
  assert.match(await a.sos.sendSos('medical'), /queued/);
  assert.equal(a.state().alerts.length, 0);
  assert.equal(b.state().alerts.length, 1);
  assert.equal(c.state().alerts.length, 1);
  assert.equal(c.state().alerts[0].viaRelay, true);
  assert.equal(c.state().alerts[0].fromDeviceId, 'A');
  assert.equal(c.state().alerts[0].fix.lat, 19.87);
  const packet = a.packets.find(p => p.kind === 'sos');
  for (const envelope of [packet, { ...packet, sentAt: 1, payload: { ...packet.payload, fix: { lat: 'bad' } } }]) {
    b.mesh.handleEvent({ type: 'message', endpointId: 'A', envelope });
  }
  assert.equal(b.state().alerts.length, 1);
  b.links.delete('C');
  b.mesh.handleEvent({ type: 'disconnected', endpointId: 'C' });
  assert.equal(b.state().peers.length, 1);
  await new Promise(resolve => setTimeout(resolve, 5));
  a.state().setFix({ lat: 19.87, lng: 75.34, timestamp: 1 });
  await a.sos.sendSos('other');
  assert.equal(b.state().alerts.length, 2);
  assert.equal(b.state().alerts[0].fix, null);
  assert.equal(c.state().alerts.length, 1);
});

test('empty recipients and Android SMS uncertainty never become confirmed delivery', async () => {
  const a = phone('A');
  assert.match(await a.sos.sendSos('other'), /no_peer_send\nno_sms_contact\nno_fix/);
  a.state().setContacts([{ phone: '+910000000000', isSos: true }, { phone: '0000000000', isSos: false }]);
  assert.match(await a.sos.sendSos('other'), /sms_unknown/);
  assert.deepEqual(a.texts[0][0], ['+910000000000']);
  assert.equal(a.state().sosActive, false);
});

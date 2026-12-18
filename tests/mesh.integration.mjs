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
    '../i18n/emergency': { et: key => key },
    // Android direct SMS stand-in; tests swap `direct.impl` to script its reports.
    './directSms': { sendEmergencyTexts: (...args) => { direct.calls.push(args); return direct.impl(...args); } },
  };
  const direct = { calls: [], impl: async () => 'unsupported' };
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
  imports['./sosSession'] = load('services/sosSession');
  const state = imports['../store/useAppStore'].useAppStore.getState;
  const live = () => imports['./sosSession'].useSosSession.getState().session;
  return { id, state, live, direct, links, packets, texts, mesh: load('services/mesh'), sos: load('services/sos') };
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
  // SOS itself never opens Messages; the user taps Text contacts
  assert.match(await a.sos.sendSos('other'), /texts_tap/);
  assert.equal(a.texts.length, 0);
  await a.sos.openSosComposer();
  assert.deepEqual(a.texts[0][0], ['+910000000000']);
  assert.equal(a.live().texts.composer, 'opened');
  assert.ok(a.live().texts.recipients.every(r => r.state === 'waiting'));
  assert.equal(a.state().sosActive, false);
});

test('direct texts run only after opt-in and report each number honestly', async () => {
  const a = phone('A');
  a.state().setContacts([
    { id: '1', name: 'Asha', phone: '+911111111111', isSos: true },
    { id: '2', name: 'Ravi', phone: '+912222222222', isSos: true },
  ]);
  await a.sos.sendSos('accident');
  assert.equal(a.direct.calls.length, 0, 'no direct send without the setting');
  a.sos.endSos();

  a.state().setSettings({ directSms: true });
  let report;
  a.direct.impl = async (numbers, message, onUpdate) => { report = onUpdate; return 'started'; };
  assert.match(await a.sos.sendSos('accident'), /texts_direct/);
  assert.deepEqual(a.direct.calls[0][0], ['+911111111111', '+912222222222']);
  assert.match(a.direct.calls[0][1], /SOS from/);
  assert.doesNotMatch(a.direct.calls[0][1], /TEST/);
  assert.equal(a.texts.length, 0, 'Messages never opens by itself');
  report('+911111111111', 'sent');
  report('+911111111111', 'delivered');
  report('+911111111111', 'sent'); // late report cannot move it back
  report('+912222222222', 'failed');
  const states = Object.fromEntries(a.live().texts.recipients.map(r => [r.name, r.state]));
  assert.deepEqual(states, { Asha: 'delivered', Ravi: 'failed' });
  // the Messages fallback only targets people not confirmed sent
  await a.sos.openSosComposer();
  assert.deepEqual(a.texts[0][0], ['+912222222222']);
  a.sos.endSos();

  for (const outcome of ['denied', 'unsupported']) {
    a.direct.impl = async () => outcome;
    await a.sos.sendSos('other');
    assert.equal(a.live().texts.direct, outcome);
    assert.ok(a.live().texts.recipients.every(r => r.state === 'waiting'), outcome + ' leaves nobody marked sent');
    a.sos.endSos();
  }
  a.direct.impl = async () => { throw new Error('native crash'); };
  await a.sos.sendSos('other');
  assert.equal(a.live().texts.direct, 'error');
});

test('a test SOS sends nothing to anyone and labels every channel as skipped', async () => {
  const [a, b] = ['A', 'B'].map(phone);
  for (const p of [a, b]) { await p.mesh.startMesh(); }
  link(a, b);
  a.state().setContacts([{ id: '1', name: 'Asha', phone: '+911111111111', isSos: true }]);
  a.state().setSettings({ directSms: true, captureEvidence: true });
  const before = a.packets.filter(p => p.kind === 'sos').length;
  const summary = await a.sos.sendSos('other', { test: true });
  assert.equal(a.packets.filter(p => p.kind === 'sos').length, before, 'no radio packet');
  assert.equal(b.state().alerts.length, 0);
  assert.equal(a.direct.calls.length, 0, 'no direct texts');
  assert.equal(a.texts.length, 0);
  assert.match(summary, /radio_test\ntexts_test/);
  assert.equal(a.live().radio.state, 'test');
  assert.equal(a.live().radio.peersInRange, 1);
  assert.equal(a.live().evidence.enabled, true, 'evidence still captured for real in a test');
  await a.sos.resendNearby();
  assert.equal(a.packets.filter(p => p.kind === 'sos').length, before, 'resend stays silent in a test');
  // a user-tapped composer in a test is marked TEST and still needs Send
  await a.sos.openSosComposer();
  assert.match(a.texts[0][1], /^TEST ONLY/);
  for (const p of [a, b]) p.mesh.stopMesh();
});

test('the radio goes out at once and the session reports the real count', async () => {
  const [a, b] = ['A', 'B'].map(phone);
  for (const p of [a, b]) { await p.mesh.startMesh(); }
  link(a, b);
  a.state().setFix({ lat: 19.87, lng: 75.34, accuracyM: 12, timestamp: Date.now() });
  const started = Date.now();
  await a.sos.sendSos('medical');
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual([a.live().radio.state, a.live().radio.count], ['sent', 1]);
  assert.match(a.live().message, /within 12 m/);
  assert.match(a.live().message, /Battery: 60%/);
  b.links.delete('A');
  a.links.delete('B');
  await a.sos.resendNearby();
  assert.deepEqual([a.live().radio.state, a.live().radio.count], ['none', 0]);
  for (const p of [a, b]) p.mesh.stopMesh();
});

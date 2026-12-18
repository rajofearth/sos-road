import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);

// Load the real service with the platform swapped out, so no test can reach a phone.
function loadService() {
  const output = ts.transpileModule(fs.readFileSync('src/services/directSms.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const imports = {
    'react-native': { Platform: { OS: 'test' }, PermissionsAndroid: {} },
    'expo-modules-core': { requireOptionalNativeModule: () => null },
  };
  const exports = {};
  new Function('exports', 'require', output.outputText)(exports, (name) => imports[name] ?? require(name));
  return exports;
}

const service = loadService();

function harness({ capability = 'ready', sendResult = 'started', os = 'android', native = true } = {}) {
  let clock = 1_000;
  let timers = [];
  const calls = [];
  const listeners = new Set();
  const updates = [];
  const fake = {
    capability,
    directSmsCapability: () => fake.capability,
    async sendDirectSms(batchId, token, number, message) {
      calls.push({ batchId, token, number, message });
      if (sendResult instanceof Error) throw sendResult;
      return typeof sendResult === 'function' ? sendResult(number) : sendResult;
    },
    addListener(name, listener) {
      assert.equal(name, 'onSmsStatus');
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
  const sms = service.createDirectSms({
    os,
    native: native ? fake : null,
    requestPermission: async () => {
      fake.capability = 'ready';
      return true;
    },
    now: () => clock,
    setTimer: (fn, ms) => {
      const timer = { at: clock + ms, fn };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => {
      timers = timers.filter((t) => t !== timer);
    },
  });
  return {
    sms,
    fake,
    calls,
    listeners,
    updates,
    onUpdate: (number, state, detail) => updates.push([number, state, detail?.reason]),
    emit: (event) => [...listeners].forEach((l) => l(event)),
    advance(ms) {
      clock += ms;
      const due = timers.filter((t) => t.at <= clock);
      timers = timers.filter((t) => t.at > clock);
      due.forEach((t) => t.fn());
    },
    flush: () => new Promise((resolve) => setImmediate(resolve)),
  };
}

test('unsupported and denied send nothing and never prompt', async () => {
  for (const [opts, expected] of [
    [{ os: 'ios' }, 'unsupported'],
    [{ native: false }, 'unsupported'],
    [{ capability: 'noTelephony' }, 'unsupported'],
    [{ capability: 'noSim' }, 'unsupported'],
    [{ capability: 'denied' }, 'denied'],
  ]) {
    const h = harness(opts);
    assert.equal(await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate), expected);
    assert.equal(h.calls.length, 0);
    assert.equal(h.updates.length, 0);
    assert.equal(h.fake.capability, opts.capability ?? 'ready');
  }
});

test('an old native build without the SMS functions counts as unsupported', async () => {
  const h = harness();
  delete h.fake.sendDirectSms;
  assert.equal(await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate), 'unsupported');
  assert.equal(await h.sms.requestDirectSmsPermission(), false);
});

test('permission is only requested by the explicit call', async () => {
  const h = harness({ capability: 'denied' });
  assert.equal(await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate), 'denied');
  assert.equal(await h.sms.requestDirectSmsPermission(), true);
  assert.equal(await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate), 'started');
});

test('duplicates are merged, bad numbers fail locally, each number reports its own path', async () => {
  const h = harness();
  const result = await h.sms.sendEmergencyTexts(
    ['+91 12345 67890', '+911234567890', '12', '9876543210'],
    'help',
    h.onUpdate
  );
  assert.equal(result, 'started');
  await h.flush();
  assert.deepEqual(h.calls.map((c) => c.number), ['+91 12345 67890', '9876543210']);
  assert.deepEqual(h.updates, [
    ['12', 'failed', 'invalidNumber'],
    ['+91 12345 67890', 'sending', undefined],
    ['9876543210', 'sending', undefined],
  ]);
  const [a, b] = h.calls;
  h.emit({ batchId: a.batchId, token: a.token, state: 'sent' });
  h.emit({ batchId: b.batchId, token: b.token, state: 'failed', reason: 'noService' });
  h.emit({ batchId: a.batchId, token: a.token, state: 'delivered' });
  assert.deepEqual(h.updates.slice(3), [
    ['+91 12345 67890', 'sent', undefined],
    ['9876543210', 'failed', 'noService'],
    ['+91 12345 67890', 'delivered', undefined],
  ]);
});

test('no sent report becomes unknown, never sent or delivered; a late native report still wins', async () => {
  const h = harness();
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate);
  await h.flush();
  h.advance(service.SENT_TIMEOUT_MS);
  assert.deepEqual(h.updates.at(-1), ['+911234567890', 'unknown', 'timeout']);
  const [call] = h.calls;
  h.emit({ batchId: call.batchId, token: call.token, state: 'sent' });
  assert.deepEqual(h.updates.at(-1), ['+911234567890', 'sent', undefined]);
});

test('sent without a delivery report stays sent; reports after the window are ignored', async () => {
  const h = harness();
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate);
  await h.flush();
  const [call] = h.calls;
  h.emit({ batchId: call.batchId, token: call.token, state: 'sent' });
  h.advance(service.DELIVERY_WINDOW_MS);
  h.emit({ batchId: call.batchId, token: call.token, state: 'delivered' });
  assert.deepEqual(h.updates.map((u) => u[1]), ['sending', 'sent']);
  assert.equal(h.listeners.size, 0);
});

test('stale, foreign and backwards callbacks are ignored', async () => {
  const h = harness();
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate);
  await h.flush();
  const [call] = h.calls;
  h.emit({ batchId: 'old', token: 'bold0n0', state: 'failed' });
  h.emit({ batchId: call.batchId, token: call.token, state: 'delivered' });
  h.emit({ batchId: call.batchId, token: call.token, state: 'sent' });
  h.emit({ batchId: call.batchId, token: call.token, state: 'failed' });
  h.emit({ batchId: call.batchId, token: call.token, state: 'sending' });
  assert.deepEqual(h.updates.map((u) => u[1]), ['sending', 'delivered']);
});

test('a repeat call inside the window joins the first send instead of texting twice', async () => {
  const h = harness();
  const second = [];
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate);
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', (n, s) => second.push(s));
  await h.flush();
  assert.equal(h.calls.length, 1);
  const [call] = h.calls;
  h.emit({ batchId: call.batchId, token: call.token, state: 'sent' });
  assert.deepEqual(second, ['sending', 'sent']);

  await h.sms.sendEmergencyTexts(['+911234567890'], 'different text', h.onUpdate);
  h.advance(service.DUPLICATE_WINDOW_MS);
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate);
  await h.flush();
  assert.equal(h.calls.length, 3);
});

test('a failed text is not retried on its own; the user can send again', async () => {
  const h = harness({ sendResult: 'noSim' });
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate);
  await h.flush();
  h.advance(service.DELIVERY_WINDOW_MS);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.updates.map((u) => u.slice(1)), [['sending', undefined], ['failed', 'noSim']]);
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate);
  await h.flush();
  assert.equal(h.calls.length, 2);
});

test('a bridge error is reported as unknown, not failed or sent', async () => {
  const h = harness({ sendResult: new Error('bridge') });
  await h.sms.sendEmergencyTexts(['+911234567890'], 'help', h.onUpdate);
  await h.flush();
  assert.deepEqual(h.updates.at(-1), ['+911234567890', 'unknown', 'nativeError']);
});

test('an empty message fails each number without touching the radio', async () => {
  const h = harness();
  assert.equal(await h.sms.sendEmergencyTexts(['+911234567890'], '  ', h.onUpdate), 'started');
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.updates, [['+911234567890', 'failed', 'emptyMessage']]);
});

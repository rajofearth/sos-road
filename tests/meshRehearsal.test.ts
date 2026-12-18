/// <reference types="node" />

import { deepEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';

import { rehearse, rehearsals } from '../src/lib/meshRehearsal';

test('direct and relayed practice sends report their actual simulated paths', () => {
  deepEqual(rehearse('direct').at(-1)?.received, [
    { phone: 'B', hops: 0, hasLocation: true },
  ]);
  deepEqual(rehearse('relay').at(-1)?.received, [
    { phone: 'B', hops: 0, hasLocation: true },
    { phone: 'C', hops: 1, hasLocation: true },
  ]);
});

test('link loss and exhausted hop budget prevent the C receipt', () => {
  const dropped = rehearse('disconnected').at(-1);
  const limited = rehearse('limit').at(-1);
  deepEqual(dropped?.links, [['A', 'B']]);
  deepEqual(limited?.links, [['A', 'B'], ['B', 'C']]);
  deepEqual(dropped?.received.map((receipt) => receipt.phone), ['B']);
  deepEqual(limited?.received.map((receipt) => receipt.phone), ['B']);
});

test('the same packet produces one receipt and a missing fix stays missing', () => {
  deepEqual(rehearse('duplicate').at(-1)?.received, rehearse('direct').at(-1)?.received);
  deepEqual(rehearse('noFix').at(-1)?.received, [
    { phone: 'B', hops: 0, hasLocation: false },
  ]);
});

test('each run is repeatable with an ordered timeline', () => {
  for (const scenario of Object.keys(rehearsals) as (keyof typeof rehearsals)[]) {
    const frames = rehearse(scenario);
    deepEqual(frames, rehearse(scenario));
    ok(frames.every((frame, index) => index === 0 || frame.at > frames[index - 1].at));
  }
});

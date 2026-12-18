import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import ts from 'typescript';

const asset = JSON.parse(fs.readFileSync('src/assets/csn-directory.json', 'utf8'));
const KINDS = new Set(['police', 'hospital', 'ambulance', 'fire', 'garage', 'fuel', 'puncture', 'tow', 'railway',
  'bus', 'clinic', 'pharmacy', 'food', 'lodging', 'atm', 'shop', 'parking', 'toilet', 'water', 'transit']);

function load(path, imports) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(id => imports[id], module, module.exports);
  return module.exports;
}
const geo = load('src/lib/geo.ts', {});
const directory = load('src/services/directory.ts', { '../lib/geo': geo, '../assets/csn-directory.json': asset });

test('every row is a usable place inside the city box', () => {
  const [south, west, north, east] = asset.bbox;
  assert.equal(asset.n, asset.p.length);
  assert.ok(asset.p.length >= 3000, `only ${asset.p.length} places`);
  assert.equal(new Set(asset.p.map(r => r.i)).size, asset.p.length, 'duplicate ids');
  for (const r of asset.p) {
    assert.ok(KINDS.has(r.t), `${r.i} has kind ${r.t}`);
    assert.ok(r.n.trim().length > 0, `${r.i} has no name`);
    assert.ok(r.la >= south && r.la <= north && r.lo >= west && r.lo <= east, `${r.i} outside box`);
    assert.match(r.i, /^(node|way|relation|ovt)\//);
    if (r.p) assert.match(r.p, /^[+\d][\d\s()+\-/;,]{5,}$/, `${r.i} phone ${r.p}`);
  }
});

test('counts and credits match the rows', () => {
  const counts = {};
  for (const r of asset.p) counts[r.t] = (counts[r.t] ?? 0) + 1;
  assert.deepEqual(counts, asset.counts);
  assert.ok(counts.clinic > 100 && counts.hospital > 100, 'clinics and hospitals should both be well covered');
  for (const kind of ['pharmacy', 'food', 'lodging', 'atm', 'shop', 'fuel', 'police']) assert.ok(counts[kind] > 0, kind);
  const licenses = asset.sources.map(s => s.license);
  assert.ok(licenses.includes('ODbL-1.0'));
  for (const s of asset.sources) assert.ok(s.attribution && s.snapshot, s.name);
  assert.equal(asset.p.filter(r => r.i.startsWith('ovt/')).length, asset.sources.find(s => s.ids.startsWith('ovt'))?.rows ?? 0);
});

test('no row named like a hospital is filed as a clinic', () => {
  const wrong = asset.p.filter(r => r.t === 'clinic' && /hospital/i.test(r.n));
  assert.deepEqual(wrong.map(r => r.n), []);
});

test('places shipped in the last commit are still present', t => {
  let shipped;
  try {
    shipped = JSON.parse(execFileSync('git', ['show', 'HEAD:src/assets/csn-directory.json'], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  } catch {
    t.skip('no git history');
    return;
  }
  const ids = new Set(asset.p.map(r => r.i));
  assert.deepEqual(shipped.p.filter(r => !ids.has(r.i)).map(r => `${r.i} ${r.n}`), []);
});

test('cityServices returns the whole directory sorted by distance, and nothing far away', () => {
  const here = { lat: 19.8762, lng: 75.3433 };
  const list = directory.cityServices(here);
  assert.equal(list.length, asset.p.length);
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].distanceMeters <= list[i].distanceMeters);
  assert.equal(list[0].source, 'cache');
  assert.ok(list.some(s => s.enrichedBy === 'overture'));
  assert.deepEqual(directory.cityServices({ lat: 18.52, lng: 73.85 }), []);
  assert.ok(directory.DIRECTORY_SOURCES.length >= 1);
});

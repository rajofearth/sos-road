// Builds src/assets/csn-road-labels.json: named road lines for map labels, covering the same
// area as tools/city-roads.mjs (z12 tiles 2903-2906 x 1815-1818) but read at z14, the only
// zoom where OpenFreeMap (OpenMapTiles schema, OSM data, ODbL) carries local street names.
// Needs the same two dev-only packages: npm i --no-save pbf @mapbox/vector-tile
//   node tools/city-road-labels.mjs [out.json]
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { gunzipSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'src/assets/csn-road-labels.json';
const MIN_METERS = 120; // shorter pieces cannot fit a label
const RANK = { motorway: 0, trunk: 0, primary: 1, secondary: 1, tertiary: 2, minor: 3, residential: 3, unclassified: 3 };

const get = async url => {
  const res = await fetch(url, { headers: { 'User-Agent': 'SOSRoad-data-builder/1.0' } });
  if (!res.ok) throw Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};
const length = line => line.slice(1).reduce((sum, [x, y], i) => {
  const [px, py] = line[i];
  return sum + Math.hypot((x - px) * 104600, (y - py) * 111320);
}, 0);

const template = JSON.parse(await get('https://tiles.openfreemap.org/planet')).tiles[0];
const roads = [];
const Z = 14;
for (let x = 2903 * 4; x < 2907 * 4; x++) for (let y = 1815 * 4; y < 1819 * 4; y++) {
  const bytes = await get(template.replace('{z}', Z).replace('{x}', x).replace('{y}', y));
  const layer = new VectorTile(new PbfReader(bytes[0] === 31 ? gunzipSync(bytes) : bytes)).layers.transportation_name;
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const f = layer.feature(i);
    const p = f.properties;
    const name = p.name_en || p['name:latin'] || p.name;
    if (f.type !== 2 || !name || RANK[p.class] === undefined) continue;
    const g = f.toGeoJSON(x, y, Z).geometry;
    for (const line of g.type === 'MultiLineString' ? g.coordinates : [g.coordinates]) {
      if (length(line) < MIN_METERS) continue;
      const row = { n: name, c: RANK[p.class], l: line.map(([lng, lat]) => [+lng.toFixed(5), +lat.toFixed(5)]) };
      if (p.ref) row.r = p.ref;
      roads.push(row);
    }
  }
}
if (!roads.length) throw Error('No named roads');
roads.sort((a, b) => a.c - b.c || a.n.localeCompare(b.n));
const out = {
  source: template, license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors, OpenFreeMap, OpenMapTiles',
  rank: 'c: 0 highway, 1 main road, 2 tertiary, 3 local', roads,
};
writeFileSync(OUT, JSON.stringify(out));
console.log(JSON.stringify({ lines: roads.length, names: new Set(roads.map(r => r.n)).size,
  byRank: roads.reduce((m, r) => ({ ...m, [r.c]: (m[r.c] ?? 0) + 1 }), {}), bytes: JSON.stringify(out).length }));

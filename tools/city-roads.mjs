import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

// Small, city-centred OpenFreeMap extract. Run from the project root.
const get = url => execFileSync('curl', ['-fsSL', '--retry', '2', '--max-time', '15', url]);
const template = JSON.parse(get('https://tiles.openfreemap.org/planet')).tiles[0];
const data = { source: template, major: [], minor: [], water: [] };
for (let x = 2903; x <= 2906; x++) for (let y = 1815; y <= 1818; y++) {
  const bytes = get(template.replace('{z}', '12').replace('{x}', x).replace('{y}', y));
  const tile = new VectorTile(new PbfReader(bytes[0] === 31 ? gunzipSync(bytes) : bytes));
  for (const name of ['transportation', 'water']) {
    const layer = tile.layers[name];
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const f = layer.feature(i);
      const kind = f.properties.class;
      const key = name === 'water' ? 'water' :
        ['motorway','trunk','primary','secondary'].includes(kind) ? 'major' :
        ['tertiary','minor','residential','unclassified'].includes(kind) ? 'minor' : null;
      if (!key || f.type !== (key === 'water' ? 3 : 2)) continue;
      const g = f.toGeoJSON(x, y, 12).geometry;
      const lines = g.type.startsWith('Multi') ? g.coordinates : [g.coordinates];
      data[key].push(...lines);
    }
  }
}
if (!data.major.length) throw Error('Missing roads');
writeFileSync('src/assets/csn-roads.json', JSON.stringify(data, (_, v) => typeof v === 'number' ? +v.toFixed(5) : v));
console.log(template, data.major.length, data.minor.length, data.water.length);

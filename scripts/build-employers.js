#!/usr/bin/env node
/* Builds app/data/employers.json: every school, college, university, hospital, council and IT company within
 * 50 km of home, from OpenStreetMap. The web app opens it at once, so the map never waits for Overpass,
 * whose public servers are often at capacity.
 *   node scripts/build-employers.js                       fetch from Overpass (tries every mirror)
 *   node scripts/build-employers.js --from osm.json       use a saved Overpass answer
 *   node scripts/build-employers.js --home 51.872,0.159 --km 50 */
'use strict';
const fs = require('fs'), path = require('path');
const O = require('../lib/outreach.js');

const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : ''; };
const home = (arg('home') || '51.872,0.159').split(',').map(Number); // Bishop's Stortford
const radius = Number(arg('km')) || 50;
const out = path.join(__dirname, '..', 'app', 'data', 'employers.json');

(async () => {
  let d;
  if (arg('from')) d = JSON.parse(fs.readFileSync(arg('from'), 'utf8'));
  else {
    const q = O.overpassQuery(home[0], home[1], radius);
    // openstreetmap.fr refuses requests without a user agent
    const f = (url, o) => fetch(url, { ...o, headers: { ...o.headers, 'User-Agent': 'job-tracker-build/1.0' } });
    d = await O.fetchOsm(q, { fetch: f, timeoutMs: 200000, onStep: (i, n) => console.log(`Overpass server ${i}/${n}…`) });
  }
  const list = O.fromOsm(d.elements, home, { primary: true }).filter(e => e.km <= radius);
  list.sort((a, b) => a.km - b.km);
  const by = {};
  list.forEach(e => { const k = e.type + (e.level === 'primary' ? ' (primary)' : ''); by[k] = (by[k] || 0) + 1; });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ v: 1, at: new Date().toISOString().slice(0, 10), home, km: radius, cols: ['id', 'name', 'type', 'town', 'lat', 'lon', 'website', 'email', 'phone', 'postcode', 'street', 'level', 'size', 'trust', 'operator', 'indep'], rows: O.pack(list) }));
  console.log(`Wrote ${path.relative(process.cwd(), out)}: ${list.length} employers, ${Math.round(fs.statSync(out).size / 1024)} KB`);
  console.log(by);
})().catch(e => { console.error(e.message || e); process.exit(1); });

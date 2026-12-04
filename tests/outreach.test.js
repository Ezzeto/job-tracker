'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../lib/outreach.js');

const home = [51.872, 0.159]; // Bishop's Stortford
const el = (id, tags, lat, lon) => ({ type: 'node', id, lat, lon, tags });

test('OpenStreetMap: types, distance, contacts; primary schools and duplicates are left out', () => {
  const list = O.fromOsm([
    el(1, { amenity: 'college', name: 'Harlow College', website: 'harlow-college.ac.uk', email: 'it@harlow-college.ac.uk' }, 51.768, 0.095),
    el(2, { amenity: 'school', name: 'Thorley Hill Primary School' }, 51.86, 0.16),
    el(3, { amenity: 'school', name: 'Birchwood High School', 'addr:city': "Bishop's Stortford" }, 51.88, 0.18),
    el(4, { amenity: 'school', name: 'Birchwood High School', 'addr:city': "Bishop's Stortford" }, 51.88, 0.18),
    el(5, { office: 'it', name: 'Stortford IT Ltd' }, 51.87, 0.16),
    { type: 'way', id: 6, center: { lat: 51.77, lon: 0.09 }, tags: { amenity: 'hospital', name: 'Princess Alexandra Hospital' } },
  ], home);
  assert.deepEqual(list.map(e => e.type), ['college', 'school', 'it', 'hospital']);
  const c = list[0];
  assert.equal(c.website, 'https://harlow-college.ac.uk');
  assert.equal(c.email, 'it@harlow-college.ac.uk');
  assert.ok(c.km > 11 && c.km < 14, String(c.km));
  assert.equal(O.fromOsm([el(2, { amenity: 'school', name: 'Thorley Hill Primary School' }, 51.86, 0.16)], home, { primary: true }).length, 1);
});

test('today\'s five: promising and near first; contacted and skipped ones are not offered', () => {
  const list = [
    { id: 'a', type: 'computer', km: 2, status: 'todo' },
    { id: 'b', type: 'college', km: 9, status: 'todo' },
    { id: 'c', type: 'college', km: 3, status: 'sent' },
    { id: 'd', type: 'school', km: 4, status: 'todo', email: 'x@y.sch.uk' },
    { id: 'e', type: 'school', km: 4, status: 'todo', skip: true },
  ];
  // A college runs its own service desk: worth more than a school 5 km nearer
  assert.deepEqual(O.queue(list, 3).map(e => e.id), ['b', 'd', 'a']);
});

test('a second email is due 7 days after the first, once', () => {
  const now = Date.parse('2026-11-26T12:00:00Z');
  const list = [
    { id: 'a', status: 'sent', contactedAt: '2026-11-18' },
    { id: 'b', status: 'sent', contactedAt: '2026-11-22' },
    { id: 'c', status: 'sent', contactedAt: '2026-11-10', followedAt: '2026-11-18' },
    { id: 'd', status: 'replied', contactedAt: '2026-11-01' },
  ];
  assert.deepEqual(O.followUpsDue(list, now).map(e => e.id), ['a']);
});

test('merge keeps the later change; only touched employers go to the sheet; domains for replies', () => {
  const m = O.merge([{ id: 'x', status: 'todo', upd: 1 }, { id: 'y', status: 'sent', upd: 5 }], [{ id: 'x', status: 'sent', upd: 3 }, { id: 'y', status: 'todo', upd: 2 }]);
  assert.deepEqual(m.map(e => e.status), ['sent', 'sent']);
  assert.deepEqual(O.touched([{ id: 'a', status: 'todo', src: 'osm' }, { id: 'b', status: 'sent', src: 'osm' }, { id: 'c', status: 'todo', src: 'user' }]).map(e => e.id), ['b', 'c']);
  assert.equal(O.domainOf('IT Team <it@harlow-college.ac.uk>'.match(/<(.*)>/)[1]), 'harlow-college.ac.uk');
  assert.equal(O.domainOf('https://www.birchwoodhigh.org/vacancies'), 'birchwoodhigh.org');
  assert.equal(O.domainOf('someone@gmail.com'), '');
  assert.match(O.overpassQuery(51.87, 0.16, 30), /around:30000,51.87,0.16/);
});

test('fetchOsm: a busy server (502) moves on to the next mirror; all busy gives a clear message', async () => {
  const O = require('../lib/outreach.js');
  const hits = [];
  const fetch = async url => { hits.push(url); return url.includes('overpass-api.de') ? new Response(JSON.stringify({ elements: [{ id: 1 }] }), { status: 200 }) : new Response('busy', { status: 502 }); };
  const d = await O.fetchOsm('[out:json];', { fetch });
  assert.equal(d.elements.length, 1);
  assert.equal(hits.length, 2);
  await assert.rejects(O.fetchOsm('[out:json];', { fetch: async () => new Response('busy', { status: 504 }) }), /перегружен.*504/);
  const bad = []; await assert.rejects(O.fetchOsm('x', { fetch: async u => { bad.push(u); return new Response('bad', { status: 400 }); } }));
  assert.equal(bad.length, 1);
});

test('fetchOsm: a 200 answer with a runtime error remark is busy, not "nothing found"; queries are split in two', async () => {
  const O = require('../lib/outreach.js');
  const hits = [];
  const fetch = async url => { hits.push(url); return url.includes('openstreetmap.fr') ? new Response(JSON.stringify({ elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 26 seconds.' }), { status: 200 }) : new Response(JSON.stringify({ elements: [{ id: 7 }] }), { status: 200 }); };
  const d = await O.fetchOsm('[out:json];', { fetch });
  assert.equal(d.elements.length, 1);
  assert.equal(hits.length, 2);
  const qs = O.overpassQueries(51.87, 0.16, 15);
  assert.equal(qs.length, 2);
  assert.match(qs[0].q, /school\|college\|university/);
  assert.match(qs[0].q, /around:15000,51.87,0.16/);
  assert.match(qs[1].q, /hospital/);
});

test('worth writing to: a big trust secondary nearby beats a small primary and a far shop; reasons come with it', () => {
  const big = O.profit({ type: 'school', level: 'secondary', size: 1400, trust: 'Some Trust', km: 3, website: 'https://x.sch.uk' });
  const small = O.profit({ type: 'school', level: 'primary', size: 210, km: 3, website: 'https://y.sch.uk' });
  const shop = O.profit({ type: 'retail', km: 45 });
  assert.equal(big.level, 'high');
  assert.equal(small.level, 'low');
  assert.ok(big.score > O.profit({ type: 'college', km: 12 }).score - 20 && shop.score < 20);
  assert.ok(big.why.some(([s, t]) => s === '+' && /траст/.test(t)));
  assert.ok(small.why.some(([s, t]) => s === '−' && /аутсорс/.test(t)));
  assert.deepEqual(O.queue([{ id: 'p', ...{ type: 'school', level: 'primary', km: 1 }, status: 'todo' }, { id: 's', type: 'school', level: 'secondary', size: 1300, km: 6, status: 'todo' }], 1).map(e => e.id), ['s']);
});

test('OpenStreetMap: trust, size, level and address are kept; office=company only when it sounds like IT', () => {
  const list = O.fromOsm([
    el(1, { amenity: 'school', name: 'Leventhorpe', capacity: '1580', 'isced:level': '2;3', 'school:group:type': 'multi_academy_trust', operator: 'Leventhorpe Trust', 'addr:postcode': 'CM21 9BY' }, 51.81, 0.14),
    el(2, { office: 'company', name: 'Lewis Silkin' }, 51.8, 0.1),
    el(3, { office: 'company', name: 'Flux IT' }, 51.8, 0.1),
    el(4, { office: 'government', name: 'East Herts Council' }, 51.79, 0.07),
  ], home);
  assert.deepEqual(list.map(e => e.name), ['Leventhorpe', 'Flux IT', 'East Herts Council']);
  assert.equal(list[0].size, 1580); assert.equal(list[0].level, 'secondary'); assert.equal(list[0].trust, 'Leventhorpe Trust'); assert.equal(list[0].postcode, 'CM21 9BY');
  assert.equal(list[1].type, 'it'); assert.equal(list[2].type, 'council');
  const back = O.unpack(O.pack(list), home);
  assert.equal(back[0].size, 1580); assert.equal(back[0].status, 'todo'); assert.ok(back[0].km > 5);
});

test('a website\'s contacts: hidden and printed emails, named people with roles, the vacancies page', () => {
  const html = `<html><body><nav><a href="/page/?title=Careers+Advice&pid=4">Careers advice</a><a href="/vacancies/">Vacancies</a><a href="contact-us">Contact us</a><a href="https://other.org/jobs">Jobs elsewhere</a></nav>
    <p>Headteacher: Mrs Anna Smith</p><p>Mr J Dyke, Deputy Headteacher</p><p>Network Manager - Mr Tom Brown</p>
    <a href="/cdn-cgi/l/email-protection" data-cfemail="${hex('it@school.sch.uk')}">[email protected]</a>
    <a href="mailto:recruitment@school.sch.uk?subject=Jobs">Jobs</a> office [at] school.sch.uk safeguarding@school.sch.uk noreply@school.sch.uk t.brown@school.sch.uk
    <script>var x = "fake@tracker.com";</script></body></html>`;
  const c = O.extractContacts(html, 'https://www.school.sch.uk/index.html');
  assert.deepEqual(c.emails.sort(), ['it@school.sch.uk', 'noreply@school.sch.uk', 'office@school.sch.uk', 'recruitment@school.sch.uk', 'safeguarding@school.sch.uk', 't.brown@school.sch.uk']);
  assert.deepEqual(c.people.map(p => p.name + '/' + p.kind), ['Mrs Anna Smith/head', 'Mr Tom Brown/it']);
  assert.equal(c.links.vacancies, 'https://www.school.sch.uk/vacancies/');
  assert.equal(c.links.contact, 'https://www.school.sch.uk/contact-us');
  const r = O.rankEmails(c.emails, 'https://www.school.sch.uk', c.people);
  // The named network manager's own address first, then the IT team's
  assert.deepEqual(r.map(x => x.email), ['t.brown@school.sch.uk', 'it@school.sch.uk', 'recruitment@school.sch.uk', 'office@school.sch.uk']);
  assert.equal(r[0].person, 'Mr Tom Brown');
  assert.equal(O.greeting(O.bestPerson(c.people, r[0]), r[0], 'school'), 'Dear Mr Brown,');
  assert.equal(O.greeting(null, r[3], 'school'), 'Dear Headteacher,');
  assert.equal(O.greeting(null, r[2], 'school'), 'Dear Recruitment Team,');
  assert.equal(O.greeting({ name: 'Alasdair Mackenzie' }, null, 'school'), 'Dear Alasdair Mackenzie,');
  assert.equal(O.greeting(null, null, 'it'), 'Dear Hiring Team,');
});
function hex(s) { const k = 0x2a; return k.toString(16).padStart(2, '0') + [...s].map(c => (c.charCodeAt(0) ^ k).toString(16).padStart(2, '0')).join(''); }

'use strict';
// Pure helpers from google-sheets/Code.gs, loaded into a sandbox without the Apps Script services.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'google-sheets', 'Code.gs'), 'utf8');
const ctx = vm.createContext({});
vm.runInContext(code + '\n;this.G = { parseAlertHtml_, parseConfirmation_, tgShouldSend_, jobKey_, inboxKind_, tgIntent_, tgStats_, tgChartData_, tgMarket_ };', ctx);
const G0 = ctx.G;
// Arrays and objects from the sandbox have its own prototypes: compare plain copies
const G = new Proxy({}, { get: (o, k) => (...a) => JSON.parse(JSON.stringify(G0[k](...a))) });

test('alert emails: job links from LinkedIn, Indeed and Reed with title and the text after it', () => {
  const html = `<table><tr><td><a href="https://www.linkedin.com/comm/jobs/view/4123456789/?trackingId=x&amp;refId=y">IT Support Technician</a></td></tr>
    <tr><td>Harlow College · Harlow, England, United Kingdom</td></tr>
    <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4123456789/">View job</a></td></tr>
    <a href="https://uk.indeed.com/rc/clk/dl?jk=0123456789abcdef&amp;from=ja">Service Desk Analyst</a><p>Acme Ltd</p><p>Cambridge</p>
    <a href="https://www.reed.co.uk/jobs/1st-line-support/53123456?source=alert">1st Line Support</a> Reed Recruitment - Stansted
    <a href="https://www.linkedin.com/comm/jobs/search">See all jobs</a></table>`;
  const r = G.parseAlertHtml_(html);
  assert.deepEqual(r.map(x => x.key), ['li4123456789', 'in0123456789abcdef', 're53123456']);
  assert.equal(r[0].title, 'IT Support Technician');
  assert.equal(r[0].url, 'https://www.linkedin.com/jobs/view/4123456789/');
  assert.match(r[0].after, /^Harlow College/);
  assert.equal(r[1].url, 'https://uk.indeed.com/viewjob?jk=0123456789abcdef');
  assert.match(r[1].after, /Acme Ltd/);
});

test('confirmation emails: company and title from LinkedIn, Indeed and an employer', () => {
  const li = G.parseConfirmation_('Oleh, your application was sent to Cloudflare', 'LinkedIn <jobs-noreply@linkedin.com>', 'Your application was sent to Cloudflare. IT Operations Specialist I');
  assert.equal(li.company, 'Cloudflare'); assert.equal(li.platform, 'LinkedIn');
  const ind = G.parseConfirmation_('Indeed Application: IT Support Technician', 'Indeed <indeedapply@indeed.com>', 'Your application has been submitted to Hertford Regional College.');
  assert.equal(ind.title, 'IT Support Technician');
  const emp = G.parseConfirmation_('Thank you for applying', 'Harlow College Recruitment <recruitment@harlow-college.ac.uk>', 'Dear Oleh, thank you for your application for the position of IT Technician at Harlow College. We will be in touch.');
  assert.equal(emp.title, 'IT Technician');
  assert.equal(emp.company, 'Harlow College');
});

test('Telegram: quiet at night, only invitations and offers during Thursday and Friday classes, rejections never alone', () => {
  assert.equal(G.tgShouldSend_({ kind: 'interview' }, 23, 2), false);
  assert.equal(G.tgShouldSend_({ kind: 'interview' }, 11, 4), true);
  assert.equal(G.tgShouldSend_({ kind: 'employer' }, 11, 4), false);
  assert.equal(G.tgShouldSend_({ kind: 'employer' }, 18, 4), true);
  assert.equal(G.tgShouldSend_({ kind: 'rejected', human: true }, 12, 1), false);
  assert.equal(G.tgShouldSend_({ kind: 'vacancy' }, 9, 6), true);
});

test('inbox: newsletters and digests are not application emails; real ones are kept', () => {
  assert.equal(G.inboxKind_('Your weekly recommendations are ready', 'Take our skills assessment and prepare for your next interview', 'Scribd <hello@scribd.com>', false), null);
  assert.equal(G.inboxKind_('New jobs for you: IT Support', 'Interview tips inside', 'LinkedIn <jobs-noreply@linkedin.com>', false), null);
  assert.equal(G.inboxKind_('Hello from Acme', 'Book your free assessment today', 'Acme <news@acme.com>', false), null);
  assert.deepEqual(G.inboxKind_('Interview invitation: IT Support Technician', 'We would like to invite you', 'Jane Smith <jane@harlowcollege.ac.uk>', false), { kind: 'interview', human: true });
  assert.deepEqual(G.inboxKind_('Your application', 'Unfortunately we have decided not to progress', 'Harlow College <no-reply@workday.com>', true), { kind: 'rejected', human: false });
});

test('telegram: what a message asks for', () => {
  assert.deepEqual(G.tgIntent_('/stats'), { cmd: 'stats' });
  assert.deepEqual(G.tgIntent_('Что мне сделать сегодня?'), { cmd: 'today' });
  assert.deepEqual(G.tgIntent_('Покажи график по неделям'), { cmd: 'chart', kind: 'weeks' });
  assert.deepEqual(G.tgIntent_('график источников'), { cmd: 'chart', kind: 'sources' });
  assert.deepEqual(G.tgIntent_('/chart воронка'), { cmd: 'chart', kind: 'funnel' });
  assert.deepEqual(G.tgIntent_('Какую зарплату мне называть?'), { cmd: 'ask' });
});

test('telegram: stats and chart data are counted from the sheet rows', () => {
  const now = Date.parse('2026-11-27T12:00:00Z'), d = n => new Date(now - n * 864e5);
  const rows = [
    { appliedAt: d(1), status: 'Applied', workTypes: 'Part-time', title: 'IT Support', platform: 'LinkedIn', method: 'Easy Apply', salary: '£24,000' },
    { appliedAt: d(2), status: 'Screening', workTypes: 'Full-time', title: 'Service Desk', platform: 'Indeed', method: 'Company website', salary: '£30,000' },
    { appliedAt: d(40), status: 'Rejected', workTypes: '', title: 'IT Technician', platform: 'Reed', method: '', salary: '£12.50 per hour' },
  ];
  const s = G.tgStats_(rows, now);
  assert.match(s, /30 дней:<\/b> 2 откликов, ответили 1, скрининг\+ 1/);
  assert.match(s, /Всего:<\/b> 3 откликов, скринингов 1, отказов 1, ждут ответа 1/);
  assert.equal(G.tgMarket_(rows[1]), 'A');
  const f = G.tgChartData_(rows, 'funnel', now);
  assert.deepEqual(f.rows.slice(0, 3), [['Отклики', 3], ['Ответили', 2], ['Скрининг+', 1]]);
  const w = G.tgChartData_(rows, 'weeks', now);
  assert.equal(w.rows.length, 10);
  assert.equal(w.rows.reduce((t, r) => t + r[1], 0), 3);
  const sal = G.tgChartData_(rows, 'salary', now);
  assert.deepEqual(sal.rows.map(r => r[0]), ['£20k', '£30k']);
});

test('the website-contacts code in Code.gs is the same as in lib/outreach.js (run scripts/sync-gs.js)', () => {
  const lib = fs.readFileSync(path.join(__dirname, '..', 'lib', 'outreach.js'), 'utf8').replace(/\r\n/g, '\n');
  const part = s => (s.match(/\/\/ <web-contacts>[^\n]*\n([\s\S]*?)[ \t]*\/\/ <\/web-contacts>/) || [])[1] || '';
  const gs = code.replace(/\r\n/g, '\n');
  assert.ok(part(lib).length > 1000);
  assert.ok(part(gs).includes(part(lib)), 'Code.gs is out of date: node scripts/sync-gs.js');
  const c = vm.runInContext('WEB_.extractContacts(\'<p>Headteacher: Mr Ian Gray</p><a href="mailto:hr@x.sch.uk">x</a>\', "https://x.sch.uk/")', ctx);
  assert.equal(c.emails[0], 'hr@x.sch.uk');
  assert.equal(c.people[0].name, 'Mr Ian Gray');
});

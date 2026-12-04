// Employers nearby end to end: the ready list opens at once, today's five, "Find email" through a fake Apps
// Script (version 27), the letter with the greeting by name, "sent" and the map. Optional screenshots.
// Usage: node tests/e2e/employers.mjs [screenshot-dir]
//        deno run -A tests/e2e/employers.mjs [screenshot-dir]   (uses the installed Chrome)
// Needs playwright (Node) or downloads playwright-core (Deno); not run in CI.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const isDeno = typeof Deno !== 'undefined';
const { chromium, devices } = isDeno ? await import('npm:playwright-core@1.49.1') : await import('playwright');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = (isDeno ? Deno.args : process.argv.slice(2))[0];
const node = process.env.NODE_BIN || 'node';
execFileSync(node, [path.join(ROOT, 'scripts', 'build-app.js')]);
const DIST = path.join(ROOT, 'dist-app');
const wait = ms => new Promise(r => setTimeout(r, ms));
const CHROME = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => fs.existsSync(p));

const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
const errors = [], posts = [];
const fail = m => { errors.push(m); console.log('✗ ' + m); };
const ok = (c, m) => c ? console.log('✓ ' + m) : fail(m);

async function setup(device) {
  const ctx = await browser.newContext(device);
  await ctx.route('https://script.google.com/**', async r => {
    const req = r.request(), u = new URL(req.url());
    let body;
    if (req.method() === 'POST') {
      const b = JSON.parse(req.postData()); posts.push(b);
      if (b.findContact) {
        await wait(400);
        body = /birchwood/.test(b.findContact) ? { ok: true, emails: [{ email: 'admin@birchwoodhigh.org.uk', page: b.findContact }, { email: 'principal@birchwoodhigh.org.uk', page: b.findContact }, { email: 'safeguarding@birchwoodhigh.org.uk', page: b.findContact }], people: [{ name: 'Mr Tom Brown', role: 'Network Manager', kind: 'it' }], vacancies: 'https://www.birchwoodonline.co.uk/vacancies', pages: 4 }
          : { ok: true, emails: [{ email: 'office@school.sch.uk', page: b.findContact }], people: [{ name: 'Mrs Anna Smith', role: 'Headteacher', kind: 'head' }], vacancies: '', pages: 3 };
      } else body = { ok: true, version: 27 };
    } else if (u.searchParams.get('action') === 'ping') body = { ok: true, version: 27, name: 'Job search', rows: 0 };
    else if (u.searchParams.get('action') === 'profile') body = { ok: true, profile: { skills: { 'Microsoft 365': 'strong' }, home: "Bishop's Stortford", signName: 'Test Person', signPhone: '07000 000000' } };
    else if (u.searchParams.get('action') === 'inbox') body = { ok: true, items: [], alerts: [], added: 0 };
    else if (u.searchParams.get('action') === 'employers') body = { ok: true, employers: [] };
    else body = { ok: true, rows: [] };
    await r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  });
  await ctx.route('https://jt.example/**', r => {
    const f = new URL(r.request().url()).pathname.replace(/^\//, '') || 'index.html';
    const p = path.join(DIST, f);
    if (!fs.existsSync(p)) return r.fulfill({ status: 404, body: 'nf' });
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }[path.extname(p)] || 'text/plain';
    r.fulfill({ status: 200, contentType: type, body: fs.readFileSync(p) });
  });
  // Overpass must not be needed: the ready list is enough
  await ctx.route(/overpass/, r => r.fulfill({ status: 504, body: 'busy' }));
  await ctx.route('https://tile.openstreetmap.org/**', r => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64') }));
  const page = await ctx.newPage();
  page.on('pageerror', e => fail('page error: ' + String(e.stack || e).split('\n')[0]));
  page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|favicon|fetching the script/.test(m.text())) fail('console: ' + m.text()); });
  page.on('popup', p => p.close().catch(() => {}));
  await page.addInitScript(() => { window.open = () => null; });
  return { ctx, page };
}
const typePin = async page => { for (const d of '2580') await page.click(`[data-key="${d}"]`); await page.click('#pinGo'); await wait(900); };
async function unlock(page) {
  // First run: the connection link, then a new PIN twice
  const conn = Buffer.from(JSON.stringify({ u: 'https://script.google.com/macros/s/TEST/exec', t: 'secret' })).toString('base64');
  await page.goto('https://jt.example/index.html#connect=' + conn); await wait(800);
  await typePin(page); await typePin(page); await wait(800);
}
const shot = async (page, n) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, n + '.png'), fullPage: false }); } };

for (const [label, device] of [['laptop', { viewport: { width: 1440, height: 900 } }], ['phone', devices['Pixel 7']]]) {
  console.log(`— ${label}`);
  const { ctx, page } = await setup(device);
  await unlock(page);
  const t0 = Date.now();
  await page.goto('https://jt.example/index.html#employers'); await wait(300);
  if (await page.$('.lock')) await typePin(page);
  await page.waitForSelector('.emp-card', { timeout: 8000 }).catch(() => {});
  ok(await page.$$eval('.emp-card', l => l.length) === 5, `today's five shown in ${Date.now() - t0} ms without Overpass`);
  const names = await page.$$eval('.emp-card .emp-name', l => l.map(x => x.textContent.trim()));
  console.log('  five:', names.join(' | '));
  ok(await page.$eval('#empMap', el => !!el.querySelector('.leaflet-pane')), 'the map is drawn');
  await wait(400); await shot(page, label + '-1-today');
  // Find email for the first card
  const findBtn = await page.$('[data-emp-find]');
  ok(!!findBtn, 'a "Find email" button on a card without email');
  if (findBtn) {
    await findBtn.click(); await wait(100);
    ok(/Читаю сайт/.test(await page.textContent('.emp-list')), 'progress while the site is read');
    await page.waitForFunction(() => !document.querySelector('.emp-list .spinner'), null, { timeout: 5000 });
    const contact = await page.textContent('.emp-card .emp-contact');
    console.log('  found:', contact.trim().replace(/\s+/g, ' '));
    ok(/@/.test(contact), 'the email appears on the card');
    ok(posts.some(p => p.findContact), 'the request went to the sheet\'s script');
  }
  await shot(page, label + '-2-found');
  // Open the letter
  await page.click('[data-emp-letter]'); await wait(300);
  const body = await page.inputValue('#eBody');
  console.log('  greeting:', body.split('\n')[0]);
  ok(/^Dear (Mr|Mrs|Ms) \w+,|^Dear (Principal|Headteacher|IT Team|Recruitment Team),/.test(body), 'the letter starts with a greeting, not a placeholder');
  ok(!/\[[^\]]+\]/.test(body), 'no [placeholders] left');
  ok(/mail\.google\.com|^mailto:/.test(await page.getAttribute('#eSend', 'href')), 'the send button opens the mail');
  await shot(page, label + '-3-letter');
  await page.click('#eSend'); await wait(900);
  ok(await page.evaluate(() => window.JT_App.employers().some(e => e.status === 'sent')), 'marked as written after sending');
  // All tab, filters, the map popup
  await page.click('[data-emp-tab="all"]'); await wait(300);
  const rows = await page.$$eval('#empList .app-row', l => l.length);
  ok(rows >= 40, `"All" lists ${rows} rows`);
  await page.fill('#empQ', 'college'); await page.press('#empQ', 'Enter'); await wait(300);
  ok((await page.$$eval('#empList .app-row .t', l => l.map(x => x.textContent))).every(t => /college/i.test(t)), 'search filters the list');
  await shot(page, label + '-4-all');
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'no sideways scroll');
  const stored = await page.evaluate(() => (window.JT_App.st.local.employers || []).length);
  ok(stored < 20, `only touched employers are kept in the encrypted store (${stored})`);
  await ctx.close();
}
await browser.close();
console.log(errors.length ? `\n${errors.length} problem(s)` : '\nAll good');
if (isDeno) Deno.exit(errors.length ? 1 : 0); else process.exit(errors.length ? 1 : 0);

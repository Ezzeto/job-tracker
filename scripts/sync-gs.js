#!/usr/bin/env node
/* Copies the website-contacts code from lib/outreach.js into google-sheets/Code.gs (Apps Script cannot load
 * the extension's files). Run after changing the <web-contacts> part of lib/outreach.js. */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const RE = /[ \t]*\/\/ <web-contacts>[^\n]*\n([\s\S]*?)[ \t]*\/\/ <\/web-contacts>\n/;
const lib = fs.readFileSync(path.join(root, 'lib', 'outreach.js'), 'utf8').replace(/\r\n/g, '\n');
const part = lib.match(RE);
if (!part) throw new Error('No <web-contacts> part in lib/outreach.js');
const block = `// <web-contacts> — generated from lib/outreach.js by scripts/sync-gs.js: change it there\nconst WEB_ = (function () {\n  'use strict';\n${part[1]}  return { extractContacts, absUrl, domainOf };\n})();\n// </web-contacts>\n`;
const gsPath = path.join(root, 'google-sheets', 'Code.gs');
const gs = fs.readFileSync(gsPath, 'utf8').replace(/\r\n/g, '\n');
const GS = /\/\/ <web-contacts>[^\n]*\n[\s\S]*?\/\/ <\/web-contacts>\n/;
const next = GS.test(gs) ? gs.replace(GS, () => block) : gs.replace('// ---------- Telegram (22) ----------', () => block + '\n// ---------- Telegram (22) ----------');
if (next === gs) { console.log('Code.gs is up to date'); process.exit(0); }
fs.writeFileSync(gsPath, next);
console.log('Updated the <web-contacts> part of google-sheets/Code.gs');
module.exports = { RE };

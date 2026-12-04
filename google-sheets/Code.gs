/**
 * Job Tracker — Google Sheets sync.
 * Paste this file into Extensions → Apps Script inside your own sheet, run setup() once,
 * then deploy it as a web app. The extension talks to it with a token that setup()
 * generates and keeps in Script Properties (Job Tracker menu → Show sync token).
 */

const SCRIPT_VERSION = 27; // 27 = "Find email" for employers nearby (reads the employer's website), openstreetmap.fr first; 26 = the phone's employer search through the script when OpenStreetMap is busy; 25 = ask the tracker in Telegram (questions, /stats, charts as pictures), newsletters no longer read as job emails; 24 = the 'apply from the PC' list shared by the phone and the extension's application session; 23 = AI conclusions of the week from the phone in the Sunday email; 22 = jobs from alert emails, forgotten applications added from confirmations, free calendar slots, Telegram; 21 = employers you contacted (synced with the phone), their replies and vacancy pages watched; 20 = calendar events from voice notes on the phone; 19 = home lab tasks finished on the phone (learned skills); 18 = Precise Fit, Interview chance, CV type and Minutes columns; 17 = phone app: follow-ups recorded from the phone, status hints from Gmail (action=inbox); 16 = job links: other addresses and a pause when a site answers 429, 6-hour cache; 15 = weekly summary email on Sundays; 14 = a compact copy in Drive (JobTracker/job-tracker-latest.json) for the weekly summary; 13 = phone app: reads job ads by link, keeps your profile, quick status changes, Job ad column; 12 = 12 = how you applied, ad age, applicants, why rejected; 11 = Verdict column, bad 'Next step' dates ignored; 10 = merges a leftover pre-2.0 sheet; 9 = Type and Placement rules columns
const SHEET = 'Applications';
const SUMMARY = 'Summary';
const COLS = [
  ['id', 'ID'], ['ticket', 'Ticket'], ['title', 'Job title'], ['company', 'Company'], ['location', 'Location'],
  ['category', 'Role type'], ['workTypes', 'Work type'], ['salary', 'Salary'], ['platform', 'Source'],
  ['appliedAt', 'Applied on'], ['status', 'Status'], ['chance', 'Fit %'], ['nextDate', 'Next step'],
  ['notes', 'Notes'], ['missing', 'Missing skills'], ['tools', 'Tools'], ['details', 'Key details'],
  ['url', 'Link'], ['updated', '_updated'], ['benefits', 'Benefits'], ['contacts', 'Contacts'], ['followup', 'Follow-up'],
  ['track', 'Type'], ['placement', 'Placement rules'], ['verdict', 'Verdict'],
  ['method', 'Applied via'], ['cover', 'Cover letter'], ['cv', 'CV sent'], ['adAge', 'Ad age (days)'], ['applicants', 'Applicants'],
  ['rejDays', 'Days to rejection'], ['outcome', 'Why rejected'], ['reqs', 'Ad demands'], ['description', 'Job ad'],
  ['fit2', 'Precise Fit %'], ['predicted', 'Interview chance %'], ['cvKind', 'CV type'], ['minutes', 'Minutes spent'],
];
const C = {}; COLS.forEach(([k], i) => { C[k] = i + 1; });
// [status, status cell background, text colour, light tint for the whole row]
const STATUSES = [
  ['Applied', '#e3eaf2', '#3b4b5c', ''],
  ['Screening', '#bfe1f6', '#0b5d8a', '#f1f8fd'],
  ['Test task', '#c9d8fb', '#2a4fa0', '#f2f5fe'],
  ['Interview 1', '#e1d4f7', '#4b2a8a', '#f7f3fd'],
  ['Interview 2', '#d0baf1', '#4b2a8a', '#f5effc'],
  ['Interview 3', '#bb9ee9', '#3a1d73', '#f2eafb'],
  ['Offer', '#a8dfbd', '#0f5c32', '#ecf8f0'],
  ['Offer accepted', '#1e8e3e', '#ffffff', '#e1f3e7'],
  ['Offer declined', '#e6ebc8', '#5f6b2e', ''],
  ['Rejected', '#f4c2bd', '#a52714', '#fdf0ef'],
  ['No response', '#e8e8e8', '#757575', ''],
  ['Withdrawn', '#ede4d3', '#7a6a4a', ''],
];
const MUTED = ['No response', 'Withdrawn', 'Offer declined'];

// Sheets created by versions before 2.0 used Russian names and labels. setup() migrates them.
const LEGACY_SHEET = 'Заявки', LEGACY_SUMMARY = 'Сводка';
const LEGACY_STATUS = {
  'Подано': 'Applied', 'Ответили / скрининг': 'Screening', 'Тестовое задание': 'Test task',
  'Интервью 1': 'Interview 1', 'Интервью 2': 'Interview 2', 'Интервью 3': 'Interview 3',
  'Оффер': 'Offer', 'Оффер принят': 'Offer accepted', 'Оффер отклонён мной': 'Offer declined',
  'Отказ': 'Rejected', 'Нет ответа': 'No response', 'Отозвал заявку': 'Withdrawn',
};
const LEGACY_VALUE = { 'Другое': 'Other', 'Сайт компании': 'Company website', 'Рекрутер / агентство': 'Recruiter / agency' };

// ---------- Token ----------
function getToken_() {
  const props = PropertiesService.getScriptProperties();
  let t = props.getProperty('SYNC_TOKEN');
  if (!t) { t = Utilities.getUuid().replace(/-/g, ''); props.setProperty('SYNC_TOKEN', t); }
  return t;
}
function checkToken_(t) {
  const saved = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN');
  return !!saved && t === saved;
}
/** Menu: shows the token to paste into the extension settings. */
function showToken() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('Job Tracker sync token', getToken_() + '\n\nPaste it into Job Tracker → Skills & settings → Google Sheet. Treat it like a password.', ui.ButtonSet.OK);
}
/** Menu: creates a new token. The old one stops working at once. */
function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('SYNC_TOKEN');
  showToken();
}

/** The Job Tracker menu in the sheet. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Job Tracker')
    .addItem('Tidy up the sheet', 'setup')
    .addItem('Show sync token', 'showToken')
    .addItem('Save a copy to Drive now', 'snapshotNow')
    .addItem('Weekly email: turn on / change', 'setupWeeklyEmail')
    .addItem('Weekly email: send now', 'weeklyEmail')
    .addItem('Weekly email: turn off', 'stopWeeklyEmail')
    .addItem('Check job emails now (phone app hints)', 'scanInbox')
    .addItem('Telegram: connect', 'setupTelegram')
    .addItem('Telegram: AI key for questions', 'setupTelegramAi')
    .addItem('Telegram: turn off', 'stopTelegram')
    .addItem('Create a new sync token', 'resetToken')
    .addSeparator()
    .addItem('Expand all columns', 'expandAll')
    .addItem('Collapse details', 'collapseAll')
    .addToUi();
}

/** Run once by hand (or from the Job Tracker menu): formats the sheet and builds the summary. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  migrateLegacy_(ss);
  const sh = ss.getSheetByName(SHEET) || ss.insertSheet(SHEET, 0);
  formatSheet_(sh);
  fillType_(sh);
  buildSummary_(ss);
  // The empty default sheet only gets in the way
  ss.getSheets().forEach(x => { if (/^(Лист|Sheet)\s?1$/.test(x.getName()) && x.getLastRow() === 0 && ss.getSheets().length > 2) ss.deleteSheet(x); });
  getToken_();
  Logger.log('Setup done. Get the sync token from the Job Tracker menu → Show sync token.');
  return 'Done';
}

/**
 * Pre-2.0 sheets ("Заявки", "Сводка") used Russian labels.
 * Only the old sheet: it is renamed and its values translated.
 * Both old and new sheets: rows missing from the new sheet are copied over
 * (translated), then the old sheets are removed so there is one set of tabs.
 */
function migrateLegacy_(ss) {
  const old = ss.getSheetByName(LEGACY_SHEET);
  const cur = ss.getSheetByName(SHEET);
  if (old && !cur) {
    old.setName(SHEET);
    const last = old.getLastRow();
    if (last >= 2) {
      [[C.status, LEGACY_STATUS], [C.category, LEGACY_VALUE], [C.platform, LEGACY_VALUE]].forEach(([col, map]) => {
        const r = old.getRange(2, col, last - 1, 1);
        r.clearDataValidations();
        r.setValues(r.getValues().map(([v]) => [map[String(v).trim()] || v]));
      });
    }
  } else if (old && cur) {
    mergeLegacyRows_(old, cur);
    ss.deleteSheet(old);
  }
  const sm = ss.getSheetByName(LEGACY_SUMMARY);
  if (sm) ss.deleteSheet(sm);
}

function mergeLegacyRows_(old, cur) {
  const oLast = old.getLastRow();
  if (oLast < 2) return 0;
  const n = Math.min(old.getLastColumn(), COLS.length);
  const cLast = cur.getLastRow();
  const have = new Set(cLast >= 2 ? cur.getRange(2, C.id, cLast - 1, 1).getValues().map(r => String(r[0])) : []);
  const haveTicket = new Set(cLast >= 2 ? cur.getRange(2, C.ticket, cLast - 1, 1).getValues().map(r => String(r[0])) : []);
  const vals = old.getRange(2, 1, oLast - 1, n).getValues();
  const links = old.getRange(2, C.url, oLast - 1, 1).getRichTextValues();
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
  const add = [];
  vals.forEach((row, i) => {
    const id = String(row[C.id - 1] || ''), ticket = String(row[C.ticket - 1] || '');
    if (!id && !row[C.title - 1] && !row[C.company - 1]) return;
    if ((id && have.has(id)) || (!id && ticket && haveTicket.has(ticket))) return;
    const out = COLS.map((_, j) => j < n ? row[j] : '');
    out[C.status - 1] = LEGACY_STATUS[String(out[C.status - 1]).trim()] || out[C.status - 1];
    out[C.category - 1] = LEGACY_VALUE[String(out[C.category - 1]).trim()] || out[C.category - 1];
    out[C.platform - 1] = LEGACY_VALUE[String(out[C.platform - 1]).trim()] || out[C.platform - 1];
    ['appliedAt', 'nextDate'].forEach(k => {
      const v = out[C[k] - 1];
      if (v && !(v instanceof Date)) { const iso = toIsoDate_(v, tz); const [y, m, d] = iso.split('-').map(Number); if (y && m && d) out[C[k] - 1] = new Date(y, m - 1, d); }
    });
    const l = links[i][0] && links[i][0].getLinkUrl();
    if (l) out[C.url - 1] = l;
    if (!out[C.track - 1]) out[C.track - 1] = 'Job';
    add.push(out);
  });
  if (add.length) {
    const first = cur.getLastRow() + 1;
    cur.getRange(first, 1, add.length, COLS.length).setValues(add);
    decorateRows_(cur, first, add.length);
  }
  Logger.log(`Old sheet merged: ${add.length} rows copied, ${vals.length - add.length} were already there.`);
  return add.length;
}

/** Rows from before 2.1 have no Type: they are jobs. Does not touch _updated. */
function fillType_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return;
  const r = sh.getRange(2, C.track, last - 1, 1);
  const ids = sh.getRange(2, C.id, last - 1, 1).getValues();
  const v = r.getValues();
  let changed = false;
  v.forEach((x, i) => { if (!x[0] && ids[i][0]) { x[0] = 'Job'; changed = true; } });
  if (changed) r.setValues(v);
}

const ROW_H = 30;
// Column groups collapsed by default; the "+" above the sheet expands them.
// Long text stays hidden; a short version shows in the note on the job title.
const GROUPS = [['location', 'workTypes'], ['notes', 'details'], ['benefits', 'contacts'], ['cover', 'cv']];

function formatSheet_(sh) {
  const n = COLS.length;
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  const maxRows = Math.max(sh.getMaxRows(), 1000);
  if (sh.getMaxRows() < maxRows) sh.insertRowsAfter(sh.getMaxRows(), maxRows - sh.getMaxRows());
  const body = sh.getRange(2, 1, maxRows - 1, n);

  // Header
  sh.getRange(1, 1, 1, n).setValues([COLS.map(c => c[1])])
    .setFontWeight('bold').setBackground('#17324a').setFontColor('#ffffff')
    .setVerticalAlignment('middle').setWrap(true);
  sh.setRowHeight(1, 36);
  sh.setFrozenRows(1);
  sh.setFrozenColumns(C.title);
  sh.hideColumns(C.id); sh.hideColumns(C.updated); sh.hideColumns(C.description);

  // Text never stretches a row: long values are clipped and show in full when you click the cell
  body.setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setVerticalAlignment('middle').setFontSize(10);
  const last = sh.getLastRow();
  if (last >= 2) sh.setRowHeightsForced(2, last - 1, ROW_H);

  const widths = { ticket: 82, title: 230, company: 150, location: 120, category: 150, workTypes: 140, salary: 120,
    platform: 95, appliedAt: 92, status: 165, chance: 64, nextDate: 100, notes: 260, missing: 170, tools: 200, details: 260, url: 80, benefits: 260, contacts: 260, followup: 110, track: 95, placement: 110, verdict: 100,
    method: 150, cover: 120, cv: 160, adAge: 80, applicants: 85, rejDays: 90, outcome: 200, reqs: 240 };
  Object.keys(widths).forEach(k => sh.setColumnWidth(C[k], widths[k]));
  ['ticket', 'appliedAt', 'chance', 'nextDate', 'url', 'adAge', 'applicants', 'rejDays'].forEach(k => sh.getRange(2, C[k], maxRows - 1, 1).setHorizontalAlignment('center'));
  sh.getRange(2, C.appliedAt, maxRows - 1, 1).setNumberFormat('dd/mm/yyyy');
  sh.getRange(2, C.nextDate, maxRows - 1, 1).setNumberFormat('dd/mm/yyyy')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(true).build());
  sh.getRange(2, C.chance, maxRows - 1, 1).setNumberFormat('0');
  sh.getRange(2, C.title, maxRows - 1, 1).setFontWeight('bold');

  // Status: drop-down list
  const statusRange = sh.getRange(2, C.status, maxRows - 1, 1);
  statusRange.setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(STATUSES.map(s => s[0]), true).setAllowInvalid(false).build());
  statusRange.setFontWeight('bold').setHorizontalAlignment('center');
  sh.setConditionalFormatRules(colorRules_(sh, maxRows));
  // Banded rows and a filter for searching and sorting
  sh.getBandings().forEach(b => b.remove());
  sh.getRange(1, 1, maxRows, n).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false)
    .setHeaderRowColor('#17324a');
  if (sh.getFilter()) sh.getFilter().remove();
  sh.getRange(1, 1, maxRows, n).createFilter();

  // Collapsed column groups (old groups are removed and rebuilt)
  for (let c = 1; c <= n; c++) {
    const d = sh.getColumnGroupDepth(c);
    if (d > 0) { try { sh.getColumnGroup(c, d).expand(); } catch (e) { /* already expanded */ } }
  }
  for (let c = 1; c <= n; c++) { while (sh.getColumnGroupDepth(c) > 0) sh.getRange(1, c).shiftColumnGroupDepth(-1); }
  sh.showColumns(C.ticket, n - C.ticket + 1);
  sh.hideColumns(C.id); sh.hideColumns(C.updated); sh.hideColumns(C.description);
  GROUPS.forEach(([a, b]) => {
    if (sh.getColumnGroupDepth(C[a]) === 0) sh.getRange(1, C[a], 1, C[b] - C[a] + 1).shiftColumnGroupDepth(1);
    const g = sh.getColumnGroup(C[a], 1);
    if (g) g.collapse();
  });

  // Short links and notes for existing rows
  if (last >= 2) decorateRows_(sh, 2, last - 1);
}

/** Colours. Order matters: rules higher in the list win. */
function colorRules_(sh, maxRows) {
  const sep = detectSep_(sh);
  const col = k => sh.getRange(1, C[k]).getA1Notation().replace(/\d+/g, '');
  const K = '$' + col('status'), J = '$' + col('appliedAt'), M = '$' + col('nextDate');
  const range = k => sh.getRange(2, C[k], maxRows - 1, 1);
  const rows = sh.getRange(2, 2, maxRows - 1, COLS.length - 1);
  const R = [];
  const rule = () => SpreadsheetApp.newConditionalFormatRule();

  // 1. Status cell: a strong colour per stage
  STATUSES.forEach(([label, bg, fg]) => R.push(rule().whenTextEqualTo(label).setBackground(bg).setFontColor(fg).setRanges([range('status')]).build()));

  // 2. Fit: red → amber → green scale
  R.push(rule().setGradientMinpointWithValue('#f28b82', SpreadsheetApp.InterpolationType.NUMBER, '30')
    .setGradientMidpointWithValue('#fde68a', SpreadsheetApp.InterpolationType.NUMBER, '55')
    .setGradientMaxpointWithValue('#5bb974', SpreadsheetApp.InterpolationType.NUMBER, '80')
    .setRanges([range('chance')]).build());

  // 3. Next step: overdue in red, today to two days ahead in orange
  R.push(rule().whenFormulaSatisfied(`=AND(${M}2<>""${sep}${M}2<TODAY())`).setBackground('#f4c2bd').setFontColor('#a52714').setBold(true).setRanges([range('nextDate')]).build());
  R.push(rule().whenFormulaSatisfied(`=AND(${M}2<>""${sep}${M}2<=TODAY()+2)`).setBackground('#fcd9a8').setFontColor('#8a4b00').setBold(true).setRanges([range('nextDate')]).build());

  // 4. Applied more than 14 days ago: time to follow up
  R.push(rule().whenFormulaSatisfied(`=AND(${K}2="Applied"${sep}${J}2<>""${sep}${J}2<TODAY()-14)`).setBackground('#fde68a').setFontColor('#7a5510').setRanges([range('appliedAt')]).build());

  // 4b. Application type and placement rules
  R.push(rule().whenTextEqualTo('Internship').setBackground('#efe6fb').setFontColor('#4b2a8a').setBold(true).setRanges([range('track')]).build());
  R.push(rule().whenTextEqualTo('Fits').setBackground('#d3eedf').setFontColor('#0f5c32').setRanges([range('placement')]).build());
  R.push(rule().whenTextEqualTo('Check').setBackground('#fbeccc').setFontColor('#7a5510').setRanges([range('placement')]).build());
  R.push(rule().whenTextEqualTo('Breaks rules').setBackground('#f6d9d6').setFontColor('#8f2f26').setRanges([range('placement')]).build());

  // 5. Whole row: a light tint of the stage; closed applications in grey text
  STATUSES.forEach(([label, , , tint]) => {
    if (tint) R.push(rule().whenFormulaSatisfied(`=${K}2="${label}"`).setBackground(tint).setRanges([rows]).build());
  });
  MUTED.forEach(label => R.push(rule().whenFormulaSatisfied(`=${K}2="${label}"`).setFontColor('#9aa0a6').setRanges([rows]).build()));
  return R;
}

/** "Open" instead of a long URL, plus notes with the full key details. */
function decorateRows_(sh, start, count) {
  const urls = sh.getRange(start, C.url, count, 1);
  const uv = urls.getValues(), rt = urls.getRichTextValues();
  const newRt = uv.map((r, i) => {
    const link = (rt[i][0] && rt[i][0].getLinkUrl()) || (/^https?:/.test(String(r[0])) ? String(r[0]) : '');
    return [link ? SpreadsheetApp.newRichTextValue().setText('Open').setLinkUrl(link).build()
      : SpreadsheetApp.newRichTextValue().setText(String(r[0] || '')).build()];
  });
  urls.setRichTextValues(newRt);
  const det = sh.getRange(start, C.details, count, 1);
  det.setNotes(det.getValues().map(r => [r[0] ? '• ' + String(r[0]).split(' • ').join('\n• ') : '']));
  // Note on the job title: missing skills, notes, benefits
  const rows = sh.getRange(start, 1, count, COLS.length).getValues();
  sh.getRange(start, C.title, count, 1).setNotes(rows.map(r => {
    const miss = String(r[C.missing - 1] || ''), notes = String(r[C.notes - 1] || ''), ben = String(r[C.benefits - 1] || '');
    const parts = [];
    if (miss) parts.push('Missing: ' + miss);
    if (notes) parts.push(notes.length > 1500 ? notes.slice(0, 1500) + '…' : notes);
    if (ben) parts.push('Benefits:\n• ' + ben.split(' • ').join('\n• '));
    return [parts.join('\n\n')];
  }));
  const ben = sh.getRange(start, C.benefits, count, 1);
  ben.setNotes(ben.getValues().map(r => [r[0] ? '• ' + String(r[0]).split(' • ').join('\n• ') : '']));
  const notes = sh.getRange(start, C.notes, count, 1);
  notes.setNotes(notes.getValues().map(r => [String(r[0] || '').length > 40 ? String(r[0]) : '']));
}

function expandAll() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET);
  GROUPS.forEach(([a]) => { const g = sh.getColumnGroup(C[a], 1); if (g) g.expand(); });
}
function collapseAll() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET);
  GROUPS.forEach(([a]) => { const g = sh.getColumnGroup(C[a], 1); if (g) g.collapse(); });
}

// Some locales separate formula arguments with ";" instead of ",". Detect which one this sheet uses.
function detectSep_(sh) {
  const cell = sh.getRange('Z1');
  cell.setFormula('=SUM(1,2)');
  SpreadsheetApp.flush();
  const ok = cell.getDisplayValue() === '3';
  cell.clearContent();
  return ok ? ',' : ';';
}

function buildSummary_(ss) {
  const sm = ss.getSheetByName(SUMMARY) || ss.insertSheet(SUMMARY, 1);
  sm.clear();
  const s = detectSep_(sm);
  const R = `'${SHEET}'!`;
  const cnt = label => `COUNTIF(${R}K2:K${s}"${label}")`;
  const inList = labels => labels.map(cnt).join('+');
  const responded = ['Screening', 'Test task', 'Interview 1', 'Interview 2', 'Interview 3', 'Offer', 'Offer accepted', 'Offer declined', 'Rejected'];
  const interviews = ['Test task', 'Interview 1', 'Interview 2', 'Interview 3', 'Offer', 'Offer accepted', 'Offer declined'];
  const offers = ['Offer', 'Offer accepted', 'Offer declined'];
  const rows = [
    ['Applications summary', ''],
    ['Total applied', `=COUNTA(${R}A2:A)`],
    ['Last 7 days', `=COUNTIF(${R}J2:J${s}">="&(TODAY()-7))`],
    ['Responses', `=${inList(responded)}`],
    ['Interviews', `=${inList(interviews)}`],
    ['Offers', `=${inList(offers)}`],
    ['Average fit, %', `=IFERROR(ROUND(AVERAGE(${R}L2:L))${s}"—")`],
    ['', ''],
    ['By status', ''],
  ].concat(STATUSES.map(([l]) => [l, `=${cnt(l)}`]));
  sm.getRange(1, 1, rows.length, 2).setValues(rows.map(r => [r[0], '']));
  rows.forEach((r, i) => { if (r[1]) sm.getRange(i + 1, 2).setFormula(r[1]); });
  sm.getRange('A1').setFontSize(14).setFontWeight('bold');
  sm.getRange('A9').setFontWeight('bold');
  sm.getRange('A2:A7').setFontWeight('bold');
  sm.getRange('D1').setValue('By source').setFontWeight('bold');
  sm.getRange('D2').setFormula(`=IFERROR(QUERY(${R}I2:I${s}"select I, count(I) where I is not null group by I order by count(I) desc label count(I) ''"${s}0)${s}"")`);
  sm.setColumnWidth(1, 200); sm.setColumnWidth(4, 160);
  sm.getRange(1, 1, 1, 5).setBorder(false, false, true, false, false, false);
  STATUSES.forEach(([, bg, fg], i) => sm.getRange(10 + i, 1).setBackground(bg).setFontColor(fg).setFontWeight('bold'));
  const legend = [
    ['How to read the colours', ''],
    ['Status', 'The cell colour shows the stage: blue response, purple interview, green offer, red rejected, grey closed'],
    ['Row', 'A light tint of the same stage; grey text means the application is closed'],
    ['Fit %', 'Red below 40, amber around 55, green above 70'],
    ['Next step', 'Orange today or within two days, red overdue'],
    ['Applied on', 'Amber when applied more than 14 days ago with no reply: time to follow up'],
  ];
  sm.getRange(24, 1, legend.length, 2).setValues(legend);
  sm.getRange(24, 1).setFontWeight('bold');
  sm.getRange(25, 1, legend.length - 1, 1).setFontWeight('bold');
  sm.getRange(25, 2, legend.length - 1, 1).setFontColor('#5a6b7d');
  sm.getRange('A31').setValue(`Counts use the current status. Change statuses on the "${SHEET}" sheet and the extension picks them up.`).setFontColor('#5a6b7d');
}

/** When you edit the sheet (on your phone, say), record when the row changed. */
function onEdit(e) {
  const sh = e.range.getSheet();
  if (sh.getName() !== SHEET) return;
  const r0 = e.range.getRow(), n = e.range.getNumRows();
  if (r0 + n - 1 < 2) return;
  const start = Math.max(2, r0), count = r0 + n - start;
  const now = Date.now();
  sh.getRange(start, C.updated, count, 1).setValues(Array.from({ length: count }, () => [now]));
  if (count <= 20) { sh.setRowHeightsForced(start, count, ROW_H); decorateRows_(sh, start, count); }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function ensureSheet_() {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(SHEET);
  // First call after an update: old Russian tabs left over, or new columns without a header
  if (!sh || ss.getSheetByName(LEGACY_SHEET) || ss.getSheetByName(LEGACY_SUMMARY) || sh.getMaxColumns() < COLS.length || sh.getRange(1, COLS.length).getValue() !== COLS[COLS.length - 1][1]) setup();
  return ss.getSheetByName(SHEET);
}

function toIsoDate_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  if (!v) return '';
  const m = String(v).match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  return m ? `${m[3]}-${('0' + m[2]).slice(-2)}-${('0' + m[1]).slice(-2)}` : String(v);
}

/** GET: returns the sheet rows to the extension. */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!checkToken_(p.token)) return json_({ ok: false, error: 'Wrong token' });
  const ss = SpreadsheetApp.getActive();
  const sh = ensureSheet_();
  if (p.action === 'ping') return json_({ ok: true, version: SCRIPT_VERSION, name: ss.getName(), rows: Math.max(0, sh.getLastRow() - 1) });
  if (p.action === 'fetchJob') return json_(fetchJob_(p.url));
  if (p.action === 'profile') return json_({ ok: true, profile: readProfile_(), learned: readLearned_() });
  if (p.action === 'inbox') return json_(inbox_(p.force === '1'));
  if (p.action === 'employers') return json_({ ok: true, employers: readEmployers_() });
  if (p.action === 'later') return json_({ ok: true, later: readLater_() });
  if (p.action === 'slots') return json_(busy_(Math.min(21, Number(p.days) || 10)));

  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const tz = ss.getSpreadsheetTimeZone();
    const last = sh.getLastRow();
    if (last < 2) return json_({ ok: true, rows: [] });
    const values = sh.getRange(2, 1, last - 1, COLS.length).getValues();
    const links = sh.getRange(2, C.url, last - 1, 1).getRichTextValues();
    values.forEach((row, i) => { const l = links[i][0] && links[i][0].getLinkUrl(); if (l) row[C.url - 1] = l; });
    const out = [];
    values.forEach((row, i) => {
      if (!row[C.title - 1] && !row[C.company - 1] && !row[C.id - 1]) return;
      if (!row[C.id - 1]) { // a row added by hand in the sheet
        row[C.id - 1] = 's' + Date.now().toString(36) + i;
        row[C.updated - 1] = Date.now();
        sh.getRange(i + 2, C.id).setValue(row[C.id - 1]);
        sh.getRange(i + 2, C.updated).setValue(row[C.updated - 1]);
      }
      const o = {};
      COLS.forEach(([k], j) => { o[k] = row[j]; });
      o.appliedAt = toIsoDate_(o.appliedAt, tz);
      o.nextDate = toIsoDate_(o.nextDate, tz);
      o.updated = Number(o.updated) || 0;
      out.push(o);
    });
    return json_({ ok: true, rows: out });
  } finally { lock.releaseLock(); }
}

// ---------- Phone app (3.7) ----------
// Job boards the phone app may ask this script to read. The request comes from Google's servers,
// not from your browser, so a site's bot protection cannot block your own browser for it.
const JOB_HOSTS = /(^|\.)(linkedin\.com|indeed\.(com|co\.uk)|reed\.co\.uk|totaljobs\.com|cwjobs\.co\.uk|cv-library\.co\.uk|it-jobs\.co\.uk|jobs\.ac\.uk|adzuna\.co\.uk|glassdoor\.(com|co\.uk)|monster\.co\.uk|ziprecruiter\.co\.uk|brightnetwork\.co\.uk|gradcracker\.com|prospects\.ac\.uk|targetjobs\.co\.uk|findajob\.dwp\.gov\.uk|tes\.com|nhsjobs\.com|jobs\.nhs\.uk|myworkdayjobs\.com|greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|teamtailor\.com|bamboohr\.com|recruitee\.com|eteach\.com|jobsgopublic\.com)$/i;
function fetchJob_(url) {
  let u;
  try { u = String(url || '').trim(); if (!/^https:\/\//i.test(u)) throw new Error(); } catch (e) { return { ok: false, error: 'Not a link' }; }
  const host = u.replace(/^https:\/\/([^/?#]+).*/i, '$1').toLowerCase();
  if (!JOB_HOSTS.test(host)) return { ok: false, error: 'This site is not on the list of job boards the script reads. Paste the ad text instead.' };
  // LinkedIn shows a logged-out copy of each job at several addresses; when one answers 429
  // (too many requests from Google's servers) the next one often still works
  const li = u.match(/linkedin\.com\/.*?(?:currentJobId=|\/jobs\/view\/(?:[^/?#]*-)?)(\d{6,})/i);
  const canon = li ? 'https://www.linkedin.com/jobs/view/' + li[1] + '/' : u;
  const tries = li ? ['https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/' + li[1], 'https://uk.linkedin.com/jobs/view/' + li[1], 'https://www.linkedin.com/jobs/view/' + li[1] + '/'] : [u, u];
  // The same ad asked again within 6 hours comes from the cache, without asking the site
  const cache = CacheService.getScriptCache(), key = 'job:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, canon));
  const hit = cache.get(key);
  if (hit) return { ok: true, status: 200, url: canon, html: hit, cached: true };
  const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'en-GB,en;q=0.9', 'Accept': 'text/html,application/xhtml+xml' };
  let last = 0;
  for (let i = 0; i < tries.length; i++) {
    if (i) Utilities.sleep(1500 * i);
    try {
      const res = UrlFetchApp.fetch(tries[i], { muteHttpExceptions: true, followRedirects: true, headers });
      last = res.getResponseCode();
      if (last < 400) {
        const html = res.getContentText();
        // A sign-in wall is not the ad: try the next address
        if (/authwall|sign in to view|join linkedin/i.test(html.slice(0, 20000)) && !/description|show-more-less-html/i.test(html)) { last = 401; continue; }
        try { cache.put(key, html.slice(0, 95000), 6 * 3600); } catch (e) { /* too big to cache */ }
        return { ok: true, status: last, url: canon, html: html.slice(0, 900000) };
      }
      if (last !== 429 && last !== 999 && last !== 403 && last < 500) break;
    } catch (e) { last = -1; }
  }
  return { ok: false, status: last, error: last === 429 || last === 999 ? 'busy' : 'The site answered ' + last + '. Paste the ad text instead.' };
}
// Your skills and settings, sent by the extension, so the phone scores jobs the same way
const PROFILE_SHEET = '_profile';
function readProfile_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(PROFILE_SHEET);
  if (!sh) return null;
  try { return JSON.parse(sh.getRange(1, 1).getValue() || 'null'); } catch (e) { return null; }
}
function saveProfile_(profile) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(PROFILE_SHEET);
  if (!sh) { sh = ss.insertSheet(PROFILE_SHEET); sh.hideSheet(); }
  sh.getRange(1, 1).setValue(JSON.stringify(profile).slice(0, 49000));
}

// Employers you contacted from the phone (cold outreach), so the phone and the laptop see the same list
const EMPLOYERS_SHEET = '_employers';
function readEmployers_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(EMPLOYERS_SHEET);
  if (!sh) return [];
  try { return JSON.parse(sh.getRange(1, 1).getValue() || '[]'); } catch (e) { return []; }
}
function saveEmployers_(list) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(EMPLOYERS_SHEET);
  if (!sh) { sh = ss.insertSheet(EMPLOYERS_SHEET); sh.hideSheet(); }
  const keep = ['id', 'name', 'type', 'town', 'lat', 'lon', 'km', 'status', 'email', 'website', 'phone', 'watchUrl', 'note', 'contactedAt', 'followedAt', 'src', 'skip', 'upd'];
  const byId = {};
  readEmployers_().concat(list.slice(0, 400)).forEach(e => { if (!e || !e.id) return; const c = byId[e.id]; if (!c || (e.upd || 0) >= (c.upd || 0)) { const o = {}; keep.forEach(k => { if (e[k] != null && e[k] !== '') o[k] = typeof e[k] === 'string' ? e[k].slice(0, 500) : e[k]; }); byId[e.id] = o; } });
  sh.getRange(1, 1).setValue(JSON.stringify(Object.values(byId)).slice(0, 49000));
}
function domainOf_(x) {
  const s = String(x || '').trim().toLowerCase();
  const m = s.match(/@([a-z0-9.-]+\.[a-z]{2,})>?$/) || s.match(/^(?:https?:\/\/)?(?:www\.)?([a-z0-9.-]+\.[a-z]{2,})/);
  if (!m) return '';
  const d = m[1].replace(/^www\./, '');
  return /^(gmail|googlemail|outlook|hotmail|yahoo|icloud|live|aol)\./.test(d) ? '' : d;
}

// Events from voice notes on the phone (an interview on Tuesday at 10): added to your default calendar.
// Returns [{ ok, id?, error? }]. An event already there at the same time with the same title is not added twice.
function addEvents_(list) {
  let cal;
  try { cal = CalendarApp.getDefaultCalendar(); } catch (e) { return list.map(() => ({ ok: false, error: 'Calendar is not allowed yet: run scanInbox in Apps Script once and approve' })); }
  return list.map(ev => {
    try {
      const m = String(ev.date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return { ok: false, error: 'bad date' };
      const title = String(ev.title || 'Interview').slice(0, 120);
      const desc = String(ev.description || '').slice(0, 2000);
      const t = String(ev.time || '').match(/^(\d{2}):(\d{2})$/);
      if (!t) { const e = cal.createAllDayEvent(title, new Date(+m[1], +m[2] - 1, +m[3]), { description: desc }); return { ok: true, id: e.getId() }; }
      const start = new Date(+m[1], +m[2] - 1, +m[3], +t[1], +t[2]);
      const end = new Date(start.getTime() + Math.max(15, Math.min(480, Number(ev.minutes) || 60)) * 60000);
      if (cal.getEvents(start, end).some(x => x.getTitle() === title)) return { ok: true, duplicate: true };
      const e = cal.createEvent(title, start, end, { description: desc });
      if (ev.remindMinutes) e.addPopupReminder(Math.min(1440, Number(ev.remindMinutes)));
      return { ok: true, id: e.getId() };
    } catch (err) { return { ok: false, error: String(err.message || err) }; }
  });
}

// Skills practised in the home lab, marked on the phone: { tool: 'yyyy-mm-dd' }. The extension adds them
// to your skills as Basic, from a home lab, on its next sync.
const LEARNED_SHEET = '_learned';
function readLearned_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(LEARNED_SHEET);
  if (!sh) return {};
  try { return JSON.parse(sh.getRange(1, 1).getValue() || '{}'); } catch (e) { return {}; }
}
function saveLearned_(add) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(LEARNED_SHEET);
  if (!sh) { sh = ss.insertSheet(LEARNED_SHEET); sh.hideSheet(); }
  const cur = readLearned_();
  Object.keys(add).slice(0, 200).forEach(k => { const v = add[k]; if (v === null) delete cur[k]; else if (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) && k.length <= 60) cur[k] = String(v); });
  sh.getRange(1, 1).setValue(JSON.stringify(cur));
}

// ---------- Copy for the weekly summary (14) ----------
// JobTracker/job-tracker-latest.json in your Drive: the applications without ad texts, contacts or
// notes, so a scheduled Claude task can read the week without access to the sync token.
const SNAPSHOT_FOLDER = 'JobTracker', SNAPSHOT_FILE = 'job-tracker-latest.json';
const SNAPSHOT_KEYS = ['ticket', 'title', 'company', 'location', 'category', 'workTypes', 'salary', 'platform', 'appliedAt', 'status', 'chance', 'verdict', 'nextDate', 'followup', 'track', 'method', 'cover', 'cv', 'adAge', 'applicants', 'rejDays', 'outcome', 'reqs', 'missing', 'updated'];
function writeSnapshot_() {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(SHEET);
  if (!sh || sh.getLastRow() < 2) return 0;
  const tz = ss.getSpreadsheetTimeZone();
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).getValues();
  const apps = vals.filter(r => r[C.id - 1]).map(r => {
    const o = {};
    SNAPSHOT_KEYS.forEach(k => { let v = r[C[k] - 1]; if (v instanceof Date) v = Utilities.formatDate(v, tz, 'yyyy-MM-dd'); o[k] = v === '' ? null : v; });
    return o;
  });
  const json = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), timeZone: tz, apps });
  const it = DriveApp.getFoldersByName(SNAPSHOT_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(SNAPSHOT_FOLDER);
  const files = folder.getFilesByName(SNAPSHOT_FILE);
  if (files.hasNext()) files.next().setContent(json);
  else folder.createFile(SNAPSHOT_FILE, json, MimeType.PLAIN_TEXT);
  PropertiesService.getScriptProperties().setProperty('SNAPSHOT_AT', String(Date.now()));
  return apps.length;
}
/** Menu, or run once in the editor: asks Google for Drive access and writes the copy. */
function snapshotNow() {
  const n = writeSnapshot_();
  Logger.log('Saved ' + n + ' applications to ' + SNAPSHOT_FOLDER + '/' + SNAPSHOT_FILE);
  try { SpreadsheetApp.getUi().alert('Saved ' + n + ' applications to Drive: ' + SNAPSHOT_FOLDER + '/' + SNAPSHOT_FILE); } catch (e) { /* run from the editor */ }
}
// After a sync, at most every 10 minutes; a missing Drive permission never breaks the sync
function maybeSnapshot_() {
  try {
    const last = Number(PropertiesService.getScriptProperties().getProperty('SNAPSHOT_AT') || 0);
    if (Date.now() - last > 10 * 60e3) writeSnapshot_();
  } catch (e) { /* run snapshotNow once in the editor to allow Drive */ }
}

// ---------- Weekly summary email (15) ----------
// Every Sunday afternoon: the week's applications, replies and status changes, follow-ups due,
// next steps, job emails from your inbox and interviews in your calendar, sent to one address
// you choose (Script Properties, never in the code). Turn it on from the Job Tracker menu.
const WEEKLY_TO = 'WEEKLY_TO', WEEKLY_LINK = 'WEEKLY_LINK';
const RU_STATUS = { 'Applied': 'Отклик', 'Screening': 'Скрининг', 'Test task': 'Тестовое', 'Interview 1': 'Интервью 1', 'Interview 2': 'Интервью 2', 'Interview 3': 'Интервью 3', 'Offer': 'Оффер', 'Offer accepted': 'Принял оффер', 'Offer declined': 'Отказался', 'Rejected': 'Отказ', 'No response': 'Нет ответа', 'Withdrawn': 'Отозвал' };
const REPLIED_ST = ['Screening', 'Test task', 'Interview 1', 'Interview 2', 'Interview 3', 'Offer', 'Offer accepted', 'Offer declined', 'Rejected'];
const INTERVIEW_ST = ['Screening', 'Test task', 'Interview 1', 'Interview 2', 'Interview 3', 'Offer', 'Offer accepted'];
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const RU_DAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/** Menu: asks for the address and the summary page link, schedules Sundays at 14:00, sends one now. */
function setupWeeklyEmail() {
  const ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  const cur = props.getProperty(WEEKLY_TO) || Session.getEffectiveUser().getEmail();
  const a = ui.prompt('Weekly email', 'Send the weekly summary to (email address):\n' + (cur ? 'Now: ' + cur : ''), ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const to = (a.getResponseText().trim() || cur);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) { ui.alert('That is not an email address.'); return; }
  const l = ui.prompt('Weekly email', 'Optional: link to your summary page (https://claude.ai/artifact/…). Leave empty to skip.', ui.ButtonSet.OK_CANCEL);
  const link = l.getSelectedButton() === ui.Button.OK ? l.getResponseText().trim() : '';
  props.setProperty(WEEKLY_TO, to);
  if (/^https:\/\//.test(link)) props.setProperty(WEEKLY_LINK, link); else if (link === '') props.deleteProperty(WEEKLY_LINK);
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'weeklyEmail').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('weeklyEmail').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(14).inTimezone(SpreadsheetApp.getActive().getSpreadsheetTimeZone()).create();
  weeklyEmail();
  ui.alert('Done. A summary was just sent to ' + to + ', and it will come every Sunday around 14:00.');
}
function stopWeeklyEmail() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'weeklyEmail').forEach(t => ScriptApp.deleteTrigger(t));
  try { SpreadsheetApp.getUi().alert('Weekly email turned off.'); } catch (e) { /* from the editor */ }
}

// Last week's status of every application, so the email lists real changes and not every row
// the extension re-sent. Kept in a hidden sheet: Script Properties are too small for it.
const WEEKLY_SHEET = '_weekly';
function readBaseline_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(WEEKLY_SHEET);
  if (!sh) return null;
  try { return JSON.parse(sh.getRange(1, 1).getValue() || 'null'); } catch (e) { return null; }
}
function saveBaseline_(rows) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(WEEKLY_SHEET);
  if (!sh) { sh = ss.insertSheet(WEEKLY_SHEET); sh.hideSheet(); }
  const map = {}; rows.forEach(r => { map[r.id] = String(r.status); });
  sh.getRange(1, 1).setValue(JSON.stringify(map).slice(0, 49000));
}

/** Pure part: the week's numbers from the sheet rows (objects keyed by COLS). */
function weeklyStats_(rows, now, baseline) {
  const DAY = 864e5;
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  const start = new Date(end.getTime() - 7 * DAY + 1);
  const t = v => { if (v instanceof Date) return v.getTime(); const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12).getTime() : NaN; };
  const inWeek = x => x >= start.getTime() && x <= end.getTime();
  const isB = r => /part[- ]?time|term[- ]?time|weekend|temporary|shift|graduate \/ placement/i.test(String(r.workTypes || '') + ' ' + String(r.title || '')) || /part[- ]?time|weekend|saturday|term[- ]?time/i.test(String(r.title || ''));
  const applied = rows.filter(r => inWeek(t(r.appliedAt)));
  const real = r => String(r.title || '').trim() && String(r.company || '').trim();
  // With last week's statuses: every status that changed. The first time: replies to this week's applications only
  const changed = rows.filter(r => real(r) && String(r.status) !== 'Applied' && (baseline ? baseline[r.id] !== undefined ? baseline[r.id] !== String(r.status) : String(r.status) !== 'Applied' && inWeek(t(r.appliedAt)) : inWeek(t(r.appliedAt)) && REPLIED_ST.indexOf(String(r.status)) >= 0));
  const due = rows.filter(r => real(r) && String(r.status) === 'Applied' && !r.followup && now.getTime() - t(r.appliedAt) >= 7 * DAY);
  const soon = rows.filter(r => { const x = t(r.nextDate); return x >= now.getTime() - DAY && x <= now.getTime() + 8 * DAY; });
  const count = st => rows.filter(r => String(r.status) === st).length;
  const reached = rows.filter(r => INTERVIEW_ST.indexOf(String(r.status)) >= 0).length;
  const missing = {};
  applied.forEach(r => String(r.missing || '').split(',').map(s => s.trim()).filter(Boolean).forEach(s => { missing[s] = (missing[s] || 0) + 1; }));
  return {
    start, end, applied, changed, due, soon,
    B: applied.filter(isB).length, A: applied.filter(r => !isB(r)).length,
    replies: changed.filter(r => REPLIED_ST.indexOf(String(r.status)) >= 0).length, firstRun: !baseline,
    answered: rows.filter(r => REPLIED_ST.indexOf(String(r.status)) >= 0).length, interviews: changed.filter(r => INTERVIEW_ST.indexOf(String(r.status)) >= 0).length,
    total: rows.length, waiting: count('Applied'), rejected: count('Rejected'), noresponse: count('No response'), reached,
    missing: Object.keys(missing).sort((a, b) => missing[b] - missing[a]).slice(0, 4).map(k => k + (missing[k] > 1 ? ' ×' + missing[k] : '')),
  };
}

function weeklyEmail() {
  const props = PropertiesService.getScriptProperties();
  const to = props.getProperty(WEEKLY_TO);
  if (!to) return;
  const ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SHEET);
  const now = new Date();
  const vals = sh && sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).getValues() : [];
  const rows = vals.filter(r => r[C.id - 1]).map(r => { const o = {}; COLS.forEach(([k], j) => { o[k] = r[j]; }); return o; });
  const s = weeklyStats_(rows, now, readBaseline_());
  // Job emails and interviews: optional, a missing permission only leaves the section out
  let mails = [], events = [];
  try {
    mails = GmailApp.search('newer_than:7d -in:sent -category:promotions (application OR applying OR interview OR unfortunately OR "next steps" OR assessment OR shortlisted OR candidate)', 0, 12)
      .map(th => ({ subject: th.getFirstMessageSubject(), from: String(th.getMessages()[0].getFrom()).replace(/<.*>/, '').trim(), date: th.getLastMessageDate() }));
  } catch (e) { mails = null; }
  try {
    events = CalendarApp.getDefaultCalendar().getEvents(now, new Date(now.getTime() + 8 * 864e5))
      .filter(ev => /interview|call|screen|assessment|meeting with|собеседован/i.test(ev.getTitle())).slice(0, 8)
      .map(ev => ({ title: ev.getTitle(), at: ev.getStartTime() }));
  } catch (e) { events = null; }

  const h = x => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const d = x => x.getDate() + ' ' + RU_MONTHS[x.getMonth()];
  const dd = x => { const v = x instanceof Date ? x : new Date(x); return isNaN(v) ? '' : RU_DAYS[v.getDay()] + ', ' + v.getDate() + ' ' + RU_MONTHS[v.getMonth()].slice(0, 3) + '.'; };
  const range = (s.start.getMonth() === s.end.getMonth() ? s.start.getDate() : d(s.start)) + '–' + d(s.end) + ' ' + s.end.getFullYear();
  const link = props.getProperty(WEEKLY_LINK);
  const pct = (a, b) => Math.min(100, b ? Math.round(a / b * 100) : 0);
  const bar = (a, b, c) => `<div style="height:7px;background:#eef0f6;border-radius:9px;overflow:hidden;margin:4px 0 10px"><div style="height:7px;width:${pct(a, b)}%;background:${c}"></div></div>`;
  const tile = (n, l) => `<td style="background:#f4f5f9;border-radius:12px;padding:10px;text-align:center"><div style="font-size:24px;font-weight:bold">${n}</div><div style="font-size:12px;color:#646b85">${l}</div></td>`;
  const li = arr => arr.length ? '<ul style="margin:0 0 14px;padding-left:18px">' + arr.join('') + '</ul>' : '<p style="margin:0 0 14px;color:#646b85">Нет.</p>';
  const rate = s.total ? (Math.round(s.answered / s.total * 1000) / 10).toString().replace('.', ',') : '0';
  const advice = s.due.length >= 5 ? `Начни неделю с follow-up: ${s.due.length} заявок ждут ответа больше 7 дней.`
    : s.B < 6 ? `Добери отклики на рынке Б: ${s.B} из 6–8 за неделю, плюс 2–3 холодных письма местным компаниям.`
    : s.replies === 0 ? 'Ответов не было: попробуй прямые отклики в первые 48 часов и письмо hiring manager.'
    : 'Хороший темп — держи его и готовься к ответам работодателей.';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#0f1222;line-height:1.5">
<p style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#2b45e8;font-weight:bold;margin:0 0 4px">Еженедельная сводка</p>
<h1 style="font-size:22px;margin:0 0 12px">${h(range)}</h1>
<table role="presentation" style="width:100%;border-collapse:separate;border-spacing:6px 0;margin:0 0 14px"><tr>${tile(s.applied.length, 'откликов')}${tile(s.replies, 'ответов')}${tile(s.interviews, 'скринингов и интервью')}${tile(s.due.length, 'ждут follow-up')}</tr></table>
<p style="margin:0 0 6px;font-size:12px;color:#646b85">Рынок определён по типу работы в вакансии, примерно.</p><p style="margin:0"><b style="color:#0b958c">Рынок Б (с учёбой):</b> ${s.B} из 8 откликов</p>${bar(s.B, 8, '#0b958c')}
<p style="margin:0"><b style="color:#7c4dff">Рынок А (full-time):</b> ${s.A} из 10 откликов</p>${bar(s.A, 10, '#7c4dff')}
<p style="margin:0 0 14px;font-size:13px;color:#646b85">Всего заявок ${s.total} · ждут ответа ${s.waiting} · отказов ${s.rejected} · без ответа ${s.noresponse} · ответили ${rate}% · сейчас на интервью ${s.reached}</p>
${(() => { try { const n = JSON.parse(props.getProperty('WEEKLY_NOTE') || 'null'); return n && Date.now() - n.at < 8 * 864e5 ? `<h2 style="font-size:16px;margin:0 0 6px">Выводы недели (AI, с телефона)</h2><div style="white-space:pre-wrap;margin:0 0 14px;background:#f2f4ef;border-radius:12px;padding:10px 12px">${h(n.text)}</div>` : ''; } catch (e) { return ''; } })()}<h2 style="font-size:16px;margin:0 0 6px">Отклики недели</h2>${li(s.applied.slice(0, 15).map(r => `<li>${h(r.title)} — ${h(r.company)}${r.platform ? ' <span style="color:#646b85">· ' + h(r.platform) + '</span>' : ''}</li>`))}
<h2 style="font-size:16px;margin:0 0 6px">Ответы и смены статуса</h2>${s.firstRun ? '<p style="margin:0 0 6px;font-size:12px;color:#646b85">Первое письмо: здесь только ответы на отклики этой недели. Со следующего — все смены статуса за неделю.</p>' : ''}${li(s.changed.slice(0, 12).map(r => `<li><b>${h(RU_STATUS[r.status] || r.status)}</b>: ${h(r.title)} — ${h(r.company)}</li>`))}
${mails ? `<h2 style="font-size:16px;margin:0 0 6px">Письма о вакансиях за неделю</h2>${li(mails.map(m => `<li>${h(m.subject)} <span style="color:#646b85">· ${h(m.from)} · ${h(dd(m.date))}</span></li>`))}` : ''}
<h2 style="font-size:16px;margin:0 0 6px">На этой неделе</h2>${li([].concat(
    (events || []).map(e => `<li>📅 ${h(dd(e.at))}: ${h(e.title)}</li>`),
    s.soon.map(r => `<li>Следующий шаг ${h(dd(r.nextDate instanceof Date ? r.nextDate : new Date(String(r.nextDate) + 'T12:00:00')))}: ${h(r.title)} — ${h(r.company)}</li>`),
    s.due.slice(0, 6).map(r => `<li>Follow-up: ${h(r.title)} — ${h(r.company)}</li>`),
    s.due.length > 6 ? [`<li style="color:#646b85">и ещё ${s.due.length - 6} follow-up во вкладке Follow-ups</li>`] : []))}
${s.missing.length ? `<p style="margin:0 0 14px;font-size:13px"><b>Чаще всего просили, а у тебя нет:</b> ${h(s.missing.join(', '))}</p>` : ''}
<div style="background:#e6eaff;border-radius:14px;padding:14px;margin:0 0 16px"><div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#2b45e8;font-weight:bold">Совет недели</div><div style="font-weight:bold;margin-top:4px">${h(advice)}</div></div>
${link ? `<p style="text-align:center;margin:0 0 16px"><a href="${h(link)}" style="display:inline-block;background:#2b45e8;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px">Открыть сводку и отметить, что сделал</a></p>` : ''}
<p style="font-size:12px;color:#646b85;margin:0">Письмо собрано скриптом твоей Google Таблицы «${h(ss.getName())}». Выключить: меню Job Tracker → Weekly email: turn off.</p></div>`;
  const text = [`Неделя поиска · ${range}`, `Откликов ${s.applied.length} · ответов ${s.replies} · интервью ${s.interviews} · ждут follow-up ${s.due.length}`,
    `Рынок Б: ${s.B} из 8 · Рынок А: ${s.A} из 10`, '', 'Отклики недели:'].concat(s.applied.slice(0, 15).map(r => `- ${r.title} — ${r.company}`), ['', 'Совет: ' + advice], link ? ['', link] : []).join('\n');
  const pl = (n, one, few, many) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
  saveBaseline_(rows);
  MailApp.sendEmail({ to, subject: `Неделя поиска · ${range} — ${pl(s.applied.length, 'отклик', 'отклика', 'откликов')}, ${pl(s.replies, 'ответ', 'ответа', 'ответов')}`, htmlBody: html, body: text, name: 'Job Tracker' });
}

/** POST: the extension sends new or changed applications and the IDs it deleted. */
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Invalid JSON' }); }
  if (!checkToken_(body.token)) return json_({ ok: false, error: 'Wrong token' });
  // The phone's employer search when every public Overpass server is busy: the same query from Google's servers
  if (body.osmQuery) return json_(osm_(String(body.osmQuery)));
  // The phone's "Find email" for an employer nearby: reads the employer's website
  if (body.findContact) return json_(findContact_(String(body.findContact)));
  const sh = ensureSheet_();
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const last = sh.getLastRow();
    const ids = last >= 2 ? sh.getRange(2, C.id, last - 1, 1).getValues().map(r => String(r[0])) : [];
    const rowOf = {}; ids.forEach((id, i) => { if (id) rowOf[id] = i + 2; });

    const toRow = a => COLS.map(([k]) => {
      const v = a[k];
      if (k === 'appliedAt') return v ? new Date(v) : '';
      // Only a real yyyy-mm-dd date: ',' or '1970-01-01' used to land in the sheet as 1970 or a broken cell
      if (k === 'nextDate') { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m || +m[1] < 2000) return ''; return new Date(+m[1], +m[2] - 1, +m[3]); }
      if (k === 'description') return String(v || '').slice(0, 40000);
      if (k === 'chance' || k === 'adAge' || k === 'applicants' || k === 'rejDays' || k === 'fit2' || k === 'predicted' || k === 'minutes') return v === '' || v == null ? '' : Number(v);
      return v == null ? '' : v;
    });
    const appendRows = [];
    const touched = [];
    let updated = 0;
    (body.apps || []).forEach(a => {
      const r = rowOf[a.id];
      if (r) { sh.getRange(r, 1, 1, COLS.length).setValues([toRow(a)]); touched.push(r); updated++; }
      else appendRows.push(toRow(a));
    });
    if (appendRows.length) {
      const first = sh.getLastRow() + 1;
      sh.getRange(first, 1, appendRows.length, COLS.length).setValues(appendRows);
      sh.setRowHeightsForced(first, appendRows.length, ROW_H);
      decorateRows_(sh, first, appendRows.length);
    }
    touched.forEach(r => { sh.setRowHeightsForced(r, 1, ROW_H); decorateRows_(sh, r, 1); });

    // Quick changes from the phone: only the given cells change, and the row is marked as edited now
    let patched = 0;
    (body.patches || []).forEach(pt => {
      const r = rowOf[pt.id];
      if (!r) return;
      ['status', 'notes', 'nextDate', 'followup'].forEach(k => {
        if (pt[k] === undefined) return;
        let v = pt[k];
        if (k === 'nextDate') { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); v = m && +m[1] >= 2000 ? new Date(+m[1], +m[2] - 1, +m[3]) : ''; }
        sh.getRange(r, C[k]).setValue(v);
      });
      sh.getRange(r, C.updated).setValue(Date.now());
      decorateRows_(sh, r, 1);
      patched++;
    });
    if (body.profile && typeof body.profile === 'object') saveProfile_(body.profile);
    if (Array.isArray(body.inboxDismiss) && body.inboxDismiss.length) dismissInbox_(body.inboxDismiss);
    if (body.learned && typeof body.learned === 'object') saveLearned_(body.learned);
    const events = Array.isArray(body.events) ? addEvents_(body.events.slice(0, 5)) : [];
    if (Array.isArray(body.employers)) saveEmployers_(body.employers);
    if (Array.isArray(body.later)) saveLater_(body.later.slice(0, 60));
    if (Array.isArray(body.laterDone) && body.laterDone.length) saveLater_(readLater_().filter(x => !body.laterDone.includes(x.url) && !body.laterDone.includes(x.id)));
    if (typeof body.weeklyNote === 'string') PropertiesService.getScriptProperties().setProperty('WEEKLY_NOTE', JSON.stringify({ text: body.weeklyNote.slice(0, 6000), at: Date.now() }));

    const del = (body.deletes || []).map(id => rowOf[id]).filter(Boolean).sort((x, y) => y - x);
    del.forEach(r => sh.deleteRow(r));
    if (updated || patched || appendRows.length || del.length) maybeSnapshot_();
    return json_({ ok: true, version: SCRIPT_VERSION, updated, patched, added: appendRows.length, deleted: del.length, events });
  } finally { lock.releaseLock(); }
}


// ---------- Status hints from Gmail (17) ----------
// The phone app asks for action=inbox. Job emails of the last 10 days are read (read-only: nothing is
// sent, labelled or archived), sorted into rejection / interview / assessment / offer and matched to a
// row by company name. Nothing changes in the sheet by itself: the phone shows each hint and you
// confirm it with one tap. Kept in a hidden _inbox sheet; a scan runs at most every 30 minutes.
const INBOX_SHEET = '_inbox';
const INBOX_QUERY = 'newer_than:10d -in:sent -in:chats -category:promotions -category:social (unfortunately OR unsuccessful OR "other candidates" OR "not to progress" OR "decided not to" OR "not be progressing" OR "not been successful" OR "move forward with" OR interview OR invitation OR "next steps" OR assessment OR "phone screen" OR shortlisted OR offer)';
const INBOX_KIND = [
  ['rejected', /unfortunately|unsuccessful|other candidates|not to progress|decided not to|not be progressing|not been successful|will not be (moving|taking)|regret to inform|no longer (being )?considered|position has been filled|move forward with (other|another)/i],
  ['offer', /\boffer of employment\b|\bpleased to offer\b|\bjob offer\b|\boffer letter\b/i],
  ['interview', /\binterview\b|\bphone screen\b|\bscreening call\b|\bvideo call\b|\bshortlisted\b|\bmeet (with )?the team\b|\bavailability for a (call|chat)\b/i],
  ['assessment', /\bassessment\b|\bonline test\b|\btechnical test\b|\bcoding challenge\b|\bhirevue\b|\bpre-recorded\b/i],
];
const GENERIC_CO = /^(it|ltd|limited|group|the|uk|plc|services|solutions|support|recruitment|careers|jobs|talent|people|hr)$/i;
// Newsletters, digests and job alerts mention 'interview' or 'assessment' too: they are not about your applications
const DIGEST_RE = /\b(weekly|daily|monthly)\b.{0,30}\b(recommendations?|digest|picks|update|newsletter|jobs)\b|\brecommendations? (are|is) ready\b|\brecommended (for you|jobs)\b|\bjobs? (for|matching) you\b|\bjob alert\b|\bnew jobs\b|\bnewsletter\b|\btop picks\b|\bwebinar\b|\bcourse\b|\bsale\b|\b% off\b|\bsubscription\b|\btrial\b/i;
const BULK_FROM = /no-?reply|donotreply|notifications?@|jobs-noreply|talent@|careers@|recruit(ment|ing)@|hello@|hi@|info@|news(letter)?@|marketing@|updates?@|team@|digest@|mail@|support@|workday|greenhouse|lever|smartrecruiters|ashby|teamtailor|indeed|linkedin|reed\.co\.uk|totaljobs|glassdoor|scribd|medium|substack|coursera|udemy/i;
/**
 * What a job email is about, or null when it is not about an application. Pure.
 * A newsletter is skipped; an email that matches no application is kept only when the subject itself
 * says rejection / interview / assessment / offer (marketing mails say it only in the body).
 */
function inboxKind_(subject, body, from, matched) {
  const subj = String(subject || ''), text = subj + '\n' + String(body || '');
  if (DIGEST_RE.test(subj) || (!matched && DIGEST_RE.test(text.slice(0, 600)))) return null;
  const kind = (INBOX_KIND.find(([, re]) => re.test(text)) || [null])[0];
  if (!kind) return null;
  if (!matched && !INBOX_KIND.some(([k, re]) => k === kind && re.test(subj))) return null;
  return { kind, human: !BULK_FROM.test(String(from || '')) };
}

function readInbox_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(INBOX_SHEET);
  if (!sh) return { at: 0, items: [], dismissed: [] };
  try { return Object.assign({ at: 0, items: [], dismissed: [] }, JSON.parse(sh.getRange(1, 1).getValue() || '{}')); } catch (e) { return { at: 0, items: [], dismissed: [] }; }
}
function writeInbox_(o) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(INBOX_SHEET);
  if (!sh) { sh = ss.insertSheet(INBOX_SHEET); sh.hideSheet(); }
  o.dismissed = (o.dismissed || []).slice(-400);
  sh.getRange(1, 1).setValue(JSON.stringify(o).slice(0, 49000));
}
function dismissInbox_(ids) {
  const o = readInbox_();
  o.dismissed = [...new Set((o.dismissed || []).concat(ids.map(String)))];
  o.items = (o.items || []).filter(it => !o.dismissed.includes(it.id));
  writeInbox_(o);
}
/** Menu item and the phone's 'check now': reads job emails and refreshes the hints. */
function scanInbox() { return inbox_(true); }
function inbox_(force) {
  const o = readInbox_();
  if (!force && Date.now() - (o.at || 0) < 30 * 60e3) return { ok: true, at: o.at, items: o.items, alerts: readAlerts_().items, added: 0 };
  const sh = ensureSheet_();
  const last = sh.getLastRow();
  const rows = last >= 2 ? sh.getRange(2, 1, last - 1, COLS.length).getValues().map(r => { const x = {}; COLS.forEach(([k], j) => { x[k] = r[j]; }); return x; }).filter(x => x.id && x.company) : [];
  const norm = v => String(v || '').toLowerCase().replace(/\b(ltd|limited|plc|llp|group|uk|inc)\b/g, ' ').replace(/[^a-z0-9&]+/g, ' ').trim();
  const companies = rows.map(r => ({ r, c: norm(r.company) })).filter(x => x.c.length >= 3 && !GENERIC_CO.test(x.c));
  let threads = [];
  try { threads = GmailApp.search(INBOX_QUERY, 0, 40); }
  catch (e) { return { ok: false, error: 'Gmail is not allowed yet: in Apps Script run scanInbox once and approve the access, then deploy a new version.' }; }
  const items = [];
  threads.forEach(th => {
    const id = th.getId();
    if ((o.dismissed || []).includes(id)) return;
    const msgs = th.getMessages();
    const m = msgs[msgs.length - 1];
    const subject = th.getFirstMessageSubject() || '';
    const from = String(m.getFrom() || '');
    const body = String(m.getPlainBody() || '').slice(0, 4000);
    const hay = ' ' + norm(from + ' ' + subject + ' ' + body.slice(0, 1500)) + ' ';
    const hits = companies.filter(x => hay.includes(' ' + x.c + ' '));
    // The most recent application to that company that is still open
    const open = ['Applied', 'Screening', 'Test task', 'Interview 1', 'Interview 2', 'Interview 3', 'No response'];
    hits.sort((a, b) => (open.includes(String(b.r.status)) - open.includes(String(a.r.status))) || (new Date(b.r.appliedAt) - new Date(a.r.appliedAt)));
    const row = hits[0] && hits[0].r;
    const k = inboxKind_(subject, body, from, !!row);
    if (!k) return;
    const kind = k.kind, human = k.human;
    items.push({
      id, kind, subject: subject.slice(0, 200), from: from.replace(/<.*>/, '').replace(/"/g, '').trim().slice(0, 80),
      date: th.getLastMessageDate().toISOString(), snippet: body.replace(/\s+/g, ' ').slice(0, 280),
      rowId: row ? String(row.id) : '', company: row ? String(row.company) : '', title: row ? String(row.title) : '', status: row ? String(row.status) : '',
      human, link: 'https://mail.google.com/mail/#all/' + id, fromEmail: (from.match(/<([^>]+)>/) || [, from])[1].trim().slice(0, 120),
    });
  });
  // Replies from employers you wrote to (matched by the domain of their email or website)
  try {
    const emps = readEmployers_().filter(e => e.status === 'sent' || e.status === 'replied');
    const byDomain = {};
    emps.forEach(e => { [e.email, e.website, e.contact].forEach(x => { const d = domainOf_(x); if (d) byDomain[d] = e; }); });
    const doms = Object.keys(byDomain).slice(0, 25);
    if (doms.length) {
      GmailApp.search('newer_than:14d -in:sent -in:chats from:(' + doms.map(d => '@' + d).join(' OR ') + ')', 0, 20).forEach(th => {
        const id = th.getId();
        if ((o.dismissed || []).includes(id)) return;
        const msgs = th.getMessages(), m = msgs[msgs.length - 1];
        const d = domainOf_(m.getFrom()), e = byDomain[d];
        if (!e) return;
        items.push({ id, kind: 'employer', employerId: e.id, subject: (th.getFirstMessageSubject() || '').slice(0, 200), from: String(m.getFrom()).replace(/<.*>/, '').replace(/"/g, '').trim().slice(0, 80), date: th.getLastMessageDate().toISOString(), link: 'https://mail.google.com/mail/#all/' + id });
      });
    }
  } catch (e) { /* replies are optional */ }
  // Vacancy pages you asked to watch: checked at most every 12 hours, a change becomes a hint
  try {
    const props = PropertiesService.getScriptProperties();
    const seen = JSON.parse(props.getProperty('WATCH') || '{}');
    readEmployers_().filter(e => /^https?:\/\//.test(e.watchUrl || '')).slice(0, 25).forEach(e => {
      const w = seen[e.id] || {};
      if (w.url === e.watchUrl && Date.now() - (w.at || 0) < 12 * 3600e3) { if (w.changed && !(o.dismissed || []).includes(w.changed)) items.push({ id: w.changed, kind: 'vacancy', employerId: e.id, subject: 'Страница вакансий изменилась', from: e.name, date: new Date(w.at).toISOString(), link: e.watchUrl }); return; }
      let text = '';
      try { const r = UrlFetchApp.fetch(e.watchUrl, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (job tracker page watcher)' } }); if (r.getResponseCode() !== 200) return; text = r.getContentText(); } catch (err) { return; }
      // Only the words of links and headings, digits removed: dates and tokens change on every load
      const parts = (text.match(/<(a|h[1-4])\b[^>]*>[\s\S]*?<\/\1>/gi) || []).map(x => x.replace(/<[^>]+>/g, ' ').replace(/\d+/g, '').replace(/\s+/g, ' ').trim()).filter(x => x.length > 3);
      const h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, parts.join('|')));
      const changed = w.url === e.watchUrl && w.h && w.h !== h ? 'w' + e.id + Date.now().toString(36) : (w.url === e.watchUrl ? w.changed || '' : '');
      seen[e.id] = { url: e.watchUrl, h, at: Date.now(), changed };
      if (changed && !(o.dismissed || []).includes(changed)) items.push({ id: changed, kind: 'vacancy', employerId: e.id, subject: 'Страница вакансий изменилась', from: e.name, date: new Date().toISOString(), link: e.watchUrl });
    });
    props.setProperty('WATCH', JSON.stringify(seen).slice(0, 8000));
  } catch (e) { /* watching is optional */ }
  let added = 0;
  try { added = confirmations_(items, o, rows); } catch (e) { /* optional */ }
  try { scanAlerts_(); } catch (e) { /* optional */ }
  o.at = Date.now(); o.items = items;
  writeInbox_(o);
  return { ok: true, at: o.at, items, alerts: readAlerts_().items, added };
}


// ---------- Jobs from alert emails (22) ----------
// LinkedIn, Indeed, Reed and other boards already email you new jobs. Their links are read from those
// emails (no job board is fetched), kept for 7 days in a hidden _alerts sheet and ranked on the phone.
const ALERT_QUERY = 'newer_than:3d -in:sent (from:linkedin.com OR from:indeed.com OR from:indeedemail.com OR from:reed.co.uk OR from:totaljobs.com OR from:cv-library.co.uk OR from:cwjobs.co.uk OR from:adzuna.co.uk OR from:jobs.ac.uk) (subject:job OR subject:jobs OR subject:alert OR subject:vacancies OR subject:vacancy OR subject:roles)';
const ALERTS_SHEET = '_alerts';
function jobKey_(href) {
  const h = String(href || '');
  let m;
  if ((m = h.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[\w-]*?-)?(\d{6,})/))) return { key: 'li' + m[1], url: 'https://www.linkedin.com/jobs/view/' + m[1] + '/', source: 'LinkedIn' };
  if ((m = h.match(/indeed\.[\w.]+\/.*?[?&]jk=([0-9a-f]{16})/i))) return { key: 'in' + m[1], url: 'https://uk.indeed.com/viewjob?jk=' + m[1], source: 'Indeed' };
  if ((m = h.match(/reed\.co\.uk\/jobs\/[\w-]+\/(\d{6,})/))) return { key: 're' + m[1], url: 'https://www.reed.co.uk/jobs/job/' + m[1], source: 'Reed' };
  if ((m = h.match(/(totaljobs|cwjobs)\.co(?:m|\.uk)\/job\/[\w-]*?(\d{7,})/))) return { key: m[1].slice(0, 2) + m[2], url: h.split('?')[0], source: m[1] === 'cwjobs' ? 'CWJobs' : 'Totaljobs' };
  if ((m = h.match(/cv-library\.co\.uk\/job\/(\d{6,})/))) return { key: 'cv' + m[1], url: 'https://www.cv-library.co.uk/job/' + m[1], source: 'CV-Library' };
  if ((m = h.match(/adzuna\.co\.uk\/(?:details|land\/ad)\/(\d{6,})/))) return { key: 'ad' + m[1], url: 'https://www.adzuna.co.uk/details/' + m[1], source: 'Adzuna' };
  if ((m = h.match(/jobs\.ac\.uk\/job\/([A-Z0-9]{5,})/))) return { key: 'ac' + m[1], url: 'https://www.jobs.ac.uk/job/' + m[1], source: 'jobs.ac.uk' };
  return null;
}
const strip_ = h => String(h || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|td|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&pound;/g, '£').replace(/&middot;/g, '·').replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
/** Job links in one alert email: [{ key, url, source, title, after }]. Pure. */
function parseAlertHtml_(html) {
  const out = [], seen = {};
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const k = jobKey_(m[1].replace(/&amp;/g, '&'));
    if (!k) continue;
    const title = strip_(m[2]).replace(/\n+/g, ' ').trim();
    if (title.length < 4 || title.length > 120 || /^(view|see|apply|more|search|unsubscribe|manage|settings|show|jobs? like)/i.test(title)) continue;
    if (seen[k.key]) { if (!seen[k.key].title) seen[k.key].title = title; continue; }
    const rest = html.slice(re.lastIndex, re.lastIndex + 1600);
    const stop = rest.search(/<a\b[^>]*href=["'][^"']*(jobs\/view\/\d|[?&]jk=|reed\.co\.uk\/jobs\/|\/job\/)/i);
    const after = strip_(stop > 0 ? rest.slice(0, stop) : rest).split('\n').map(x => x.trim()).filter(x => x && x.length < 120 && !/^(view|apply|easy apply|see|actively|promoted|new|be an early)/i.test(x)).slice(0, 3).join(' · ');
    const item = { key: k.key, url: k.url, source: k.source, title, after: after.slice(0, 220) };
    seen[k.key] = item; out.push(item);
  }
  return out.slice(0, 40);
}
function readAlerts_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(ALERTS_SHEET);
  if (!sh) return { items: [], at: 0 };
  try { return Object.assign({ items: [], at: 0 }, JSON.parse(sh.getRange(1, 1).getValue() || '{}')); } catch (e) { return { items: [], at: 0 }; }
}
function scanAlerts_() {
  const o = readAlerts_();
  const have = {}; o.items.forEach(x => { have[x.key] = 1; });
  GmailApp.search(ALERT_QUERY, 0, 25).forEach(th => {
    th.getMessages().slice(-3).forEach(msg => {
      const date = msg.getDate().toISOString();
      parseAlertHtml_(msg.getBody()).forEach(x => { if (!have[x.key]) { have[x.key] = 1; o.items.push(Object.assign(x, { date })); } });
    });
  });
  const weekAgo = Date.now() - 7 * 864e5;
  o.items = o.items.filter(x => Date.parse(x.date) > weekAgo).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200);
  o.at = Date.now();
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(ALERTS_SHEET);
  if (!sh) { sh = ss.insertSheet(ALERTS_SHEET); sh.hideSheet(); }
  let json = JSON.stringify(o);
  while (json.length > 49000 && o.items.length) { o.items.pop(); json = JSON.stringify(o); }
  sh.getRange(1, 1).setValue(json);
  return o;
}

// ---------- Forgotten applications (22) ----------
// "Thank you for applying" emails for jobs that are not in the sheet: with a company and a job title
// the row is added (Status Applied, a note says where it came from); with only a company it becomes a hint.
const CONFIRM_QUERY = 'newer_than:4d -in:sent ("thank you for applying" OR "thanks for applying" OR "application received" OR "received your application" OR "your application was sent" OR "application has been submitted" OR "successfully applied" OR "application submitted" OR subject:"Indeed Application")';
const PLATFORM_FROM = /linkedin|indeed|reed|totaljobs|cv-library|cwjobs|workday|myworkday|greenhouse|lever|smartrecruiters|ashby|teamtailor|workable|bamboohr|icims|taleo|successfactors|jobvite|recruitee|tes\.com|eteach|nhs|jobs\.ac\.uk|applytojob|no-?reply|careers|recruitment|talent/i;
/** { company, title, platform } from a confirmation email. Pure. */
function parseConfirmation_(subject, from, body) {
  const sub = String(subject || '').trim(), b = String(body || '').replace(/\s+/g, ' ').slice(0, 3000);
  const name = String(from || '').replace(/<.*>/, '').replace(/"/g, '').trim();
  const fromAddr = (String(from || '').match(/<([^>]+)>/) || [, String(from || '')])[1];
  const platform = /linkedin/i.test(fromAddr) ? 'LinkedIn' : /indeed/i.test(fromAddr) ? 'Indeed' : /reed\.co\.uk/i.test(fromAddr) ? 'Reed' : /totaljobs/i.test(fromAddr) ? 'Totaljobs' : /cv-library/i.test(fromAddr) ? 'CV-Library' : 'Company website';
  let company = '', title = '', m;
  const cut = x => String(x || '').replace(/^(the|a|an)\s+/i, '').replace(/[\s.,!:;-]+$/, '').trim();
  if ((m = sub.match(/your application was sent to (.+)$/i))) company = cut(m[1]);
  if ((m = sub.match(/^indeed application:\s*(.+)$/i))) title = cut(m[1]);
  if (!title && (m = (sub + ' ' + b).match(/(?:for the|for our|for)\s+(?:position|role|post|vacancy)?\s*(?:of\s+)?["“']?([A-Z][\w/&+(),' -]{2,70}?)["”']?\s+(?:role|position|post|vacancy|job)\b/))) title = cut(m[1]);
  if (!title && (m = (sub + ' ' + b).match(/(?:position|role|post|vacancy) of ["“']?([A-Z][\w/&+(),' -]{2,70}?)["”']?(?:[.,!]| at | with |$)/))) title = cut(m[1]);
  if (!company && (m = sub.match(/(?:applying|application|applied)\s+(?:to|at|with)\s+([A-Z][\w&.' -]{1,60})/))) company = cut(m[1]);
  if (!company && (m = (sub + ' ' + b).match(/(?:position|role|post|vacancy)\s+(?:of\s+)?[^.]{2,80}?\s+at\s+([A-Z][\w&.' -]{1,50}?)(?:[.,!]|\s+(?:we|and|is|has)\b|$)/))) company = cut(m[1]);
  if (!company && (m = b.match(/(?:interest in|applying to|applying at|application to|apply(?:ing)? with|joining)\s+([A-Z][\w&.' -]{1,50}?)(?:[.,!]| and | for |$)/))) company = cut(m[1]);
  const domain = (fromAddr.split('@')[1] || '').toLowerCase();
  if (!company && name && !PLATFORM_FROM.test(domain) && !/linkedin|indeed|workday|greenhouse|lever|no-?reply/i.test(name) && name.length <= 60) company = cut(name.replace(/\b(careers?|recruitment|talent|hr|jobs?|team)\b/gi, ''));
  if (/^(you|your|us|our|this|the role|the position)$/i.test(company)) company = '';
  if (title.length > 80) title = '';
  return { company, title, platform };
}
function confirmations_(items, o, rows) {
  const sh = ensureSheet_();
  const norm = v => String(v || '').toLowerCase().replace(/\b(ltd|limited|plc|llp|group|uk|inc)\b/g, ' ').replace(/[^a-z0-9&]+/g, ' ').trim();
  const known = (o.confirmed || []);
  let added = 0;
  GmailApp.search(CONFIRM_QUERY, 0, 20).forEach(th => {
    const id = th.getId();
    if (known.includes(id) || (o.dismissed || []).includes(id)) return;
    const m = th.getMessages()[0];
    const c = parseConfirmation_(th.getFirstMessageSubject(), m.getFrom(), m.getPlainBody());
    if (!c.company) return;
    const when = m.getDate();
    const nc = norm(c.company);
    const dup = rows.some(r => { const rc = norm(r.company); return rc && (rc === nc || (nc.length > 4 && (rc.includes(nc) || nc.includes(rc)))) && Math.abs(new Date(r.appliedAt) - when) < 21 * 864e5; });
    known.push(id);
    if (dup) return;
    if (c.title) {
      const last = sh.getLastRow();
      const tickets = last >= 2 ? sh.getRange(2, C.ticket, last - 1, 1).getValues().map(x => parseInt(String(x[0]).replace(/\D/g, ''), 10) || 0) : [];
      const row = { id: 'g' + id, ticket: 'APP-' + String(Math.max(0, ...tickets) + 1).padStart(4, '0'), title: c.title, company: c.company, platform: c.platform, appliedAt: when, status: 'Applied', notes: 'Добавлено из письма-подтверждения: ' + th.getFirstMessageSubject().slice(0, 120), updated: Date.now() };
      const vals = COLS.map(([k]) => row[k] == null ? '' : row[k]);
      sh.getRange(last + 1, 1, 1, COLS.length).setValues([vals]);
      sh.setRowHeightsForced(last + 1, 1, ROW_H);
      decorateRows_(sh, last + 1, 1);
      rows.push(row);
      added++;
      items.push({ id: 'a' + id, kind: 'added', subject: th.getFirstMessageSubject().slice(0, 200), from: c.company, company: c.company, title: c.title, rowId: row.id, date: when.toISOString(), link: 'https://mail.google.com/mail/#all/' + id });
    } else {
      items.push({ id, kind: 'applied', subject: th.getFirstMessageSubject().slice(0, 200), from: c.company, company: c.company, title: '', platform: c.platform, date: when.toISOString(), link: 'https://mail.google.com/mail/#all/' + id });
    }
  });
  o.confirmed = known.slice(-300);
  return added;
}

// ---------- Free time for interviews (22) ----------
/** Busy times in your default calendar for the next days, for the phone to suggest interview slots. */
function busy_(days) {
  try {
    const now = new Date(), end = new Date(now.getTime() + days * 864e5);
    const ev = CalendarApp.getDefaultCalendar().getEvents(now, end).map(e => ({ s: e.getStartTime().toISOString(), e: e.getEndTime().toISOString(), allDay: e.isAllDayEvent(), title: e.getTitle().slice(0, 60) }));
    return { ok: true, busy: ev, tz: Session.getScriptTimeZone() };
  } catch (e) { return { ok: false, error: 'Calendar is not allowed yet: run scanInbox in Apps Script once and approve' }; }
}

// ---------- Employers nearby: Overpass from Google's servers (26) ----------
function osm_(q) {
  if (q.length > 3000 || !/^\[out:json\]/.test(q)) return { ok: false, error: 'Bad query' };
  // openstreetmap.fr answers when the German servers are at capacity; it wants a user agent
  const hosts = ['https://overpass.openstreetmap.fr/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  for (let i = 0; i < hosts.length; i++) {
    try {
      const r = UrlFetchApp.fetch(hosts[i], { method: 'post', payload: { data: q }, muteHttpExceptions: true, headers: { 'User-Agent': 'job-tracker-sheet/1.0' } });
      if (r.getResponseCode() !== 200) continue;
      const d = JSON.parse(r.getContentText());
      if (d && Array.isArray(d.elements) && !(d.remark && /runtime error|timed? ?out/i.test(d.remark))) return { ok: true, osm: { elements: d.elements } };
    } catch (e) { /* next server */ }
  }
  return { ok: false, error: 'OpenStreetMap is busy' };
}

// ---------- Employers nearby: an email and a name from the employer's own website (27) ----------
// The phone cannot read other sites (the browser blocks it); Google's servers can. The home page first, then
// the contact, vacancies and staff pages it links to; common addresses only when nothing turned up. At most
// 7 pages, so it answers in 5–20 seconds. Nothing is guessed: only addresses printed on the site come back.
function findContact_(site) {
  let url = String(site || '').trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const m = url.match(/^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(:\d+)?/i);
  if (!m) return { ok: false, error: 'Bad address' };
  const root = m[0];
  const seen = {}, emails = [], people = [], links = {}, names = {};
  let pages = 0;
  const read = u => {
    if (!u || seen[u] || pages >= 7) return;
    seen[u] = 1;
    try {
      const r = UrlFetchApp.fetch(u, { muteHttpExceptions: true, followRedirects: true, validateHttpsCertificates: false, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JobTracker/1.0; +https://github.com)' } });
      if (r.getResponseCode() >= 400) return;
      const h = r.getHeaders(), ct = String(h['Content-Type'] || h['content-type'] || '');
      if (ct && !/html|text/i.test(ct)) return;
      pages++;
      const c = WEB_.extractContacts(r.getContentText().slice(0, 800000), u);
      c.emails.forEach(e => { if (!emails.some(x => x.email === e)) emails.push({ email: e, page: u }); });
      c.people.forEach(p => { const k = p.name.toLowerCase(); if (!names[k]) { names[k] = 1; people.push(p); } });
      Object.keys(c.links).forEach(k => { if (!links[k]) links[k] = c.links[k]; });
    } catch (e) { /* the next page */ }
  };
  read(url);
  if (url.replace(/\/$/, '') !== root) read(root + '/');
  [links.contact, links.vacancies, links.staff].forEach(read);
  if (!emails.length) ['/contact-us', '/contact', '/vacancies', '/about-us/contact-us'].forEach(p => read(root + p));
  return { ok: true, emails: emails.slice(0, 30), people: people.slice(0, 12), vacancies: links.vacancies || '', contactPage: links.contact || '', pages };
}

// <web-contacts> — generated from lib/outreach.js by scripts/sync-gs.js: change it there
const WEB_ = (function () {
  'use strict';
  /** The domain of an email address or a website, for matching replies. */
  function domainOf(x) {
    const s = String(x || '').trim().toLowerCase();
    const m = s.match(/@([a-z0-9.-]+\.[a-z]{2,})$/) || s.match(/^(?:https?:\/\/)?(?:www\.)?([a-z0-9.-]+\.[a-z]{2,})/);
    if (!m) return '';
    const d = m[1].replace(/^www\./, '');
    return /^(gmail|googlemail|outlook|hotmail|yahoo|icloud|live|aol)\./.test(d) ? '' : d;
  }

  // ---------- Contacts from a website (the sheet's script fetches the pages; the same code runs there) ----------
  const KIND = [
    ['it', /^(it|ict|itsupport|it[._-]?support|it[._-]?services|helpdesk|help[._-]?desk|servicedesk|service[._-]?desk|techsupport|tech|technician|network|networkmanager|computing|digital|systems)\b/],
    ['hr', /^(recruit\w*|hr|human[._-]?resources|jobs|vacanc\w*|people|personnel|employment|staffing|workforce)\b/],
    ['business', /^(bursar|business\w*|finance|operations|sbm|estates)\b/],
    ['head', /^(head\w*|principal|ceo)\b/],
    ['general', /^(office|admin\w*|enquir\w*|info|contact\w*|reception|hello|general|school|mail|post)\b/],
  ];
  // An unknown a.smith@ is less safe for a cold email than office@: it may be a teacher or a careers adviser
  const KIND_RANK = { it: 10, hr: 9, business: 6, head: 5, general: 3, person: 2 };
  const KIND_LABEL = { it: 'IT-отдел', hr: 'HR / вакансии', business: 'бизнес-менеджер', head: 'директор', person: 'сотрудник', general: 'общий адрес' };
  // Addresses for pupils' and parents' matters: never the right door for a job
  const JUNK = /^(no-?reply|donotreply|do-not-reply|postmaster|abuse|webmaster|privacy|gdpr|dpo|data\.?protection|safeguard|dsl|complaint|exam|attendance|\d?(6th|six|sixth)?form|absence|abscence|admission|senco|send\b|sen\b|inclusion|governor|chairofgov|clerk|pta|friends|alumni|press|media|marketing|newsletter|unsubscribe|example|test\b|user\b|name\b|email\b|your\.?name|firstname|guidance|careers|pastoral|wellbeing|lettings|catering|transport|uniform|parent|student|pupil|library|trips|music|sport|lunch|cashless|payments|fees)/;
  const BADDOM = /(example\.|sentry|wixpress|godaddy|domain\.com|email\.com|yourschool|schoolname|placeholder|\.png$|\.jpe?g$|\.gif$|\.webp$|\.svg$)/;
  /** Cloudflare hides emails on many school sites: data-cfemail="hex", xor with the first byte. */
  function cfDecode(hex) {
    try { const k = parseInt(hex.slice(0, 2), 16); let s = ''; for (let i = 2; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ k); return s; } catch (e) { return ''; }
  }
  const TITLE = '(?:Mr|Mrs|Ms|Miss|Mx|Dr|Dame|Sir|Prof)\\.?';
  const NAME = `(${TITLE}\\s+(?:[A-Z]\\.?\\s*)?[A-Z][a-zA-Z'’-]+(?:[ -][A-Z][a-zA-Z'’-]+)?|[A-Z][a-z'’-]+\\s+[A-Z][a-zA-Z'’-]+)`;
  const ROLE = '(Executive Head(?:teacher)?|Head ?teacher|Head of School|Principal(?: and CEO)?|CEO|Network Manager|IT Manager|ICT Manager|Head of IT|Head of ICT|IT Technician|ICT Technician|IT Support Manager|Digital Services Manager|Director of IT|School Business Manager|Business Manager|Bursar|HR Manager|Head of HR|HR Officer|Recruitment Officer|Recruitment Manager)';
  const ROLE_KIND = r => /network|it |ict|head of (it|ict)|digital|director of it|technician/i.test(r + ' ') ? 'it' : /hr|recruit/i.test(r) ? 'hr' : /business|bursar/i.test(r) ? 'business' : 'head';
  /**
   * Emails, named people with roles and links worth a look, from one page's HTML.
   * → { emails: [email], people: [{ name, role, kind }], links: { vacancies, contact, staff } }
   */
  function extractContacts(html, pageUrl) {
    const h = String(html || '');
    const emails = new Set();
    (h.match(/data-cfemail="([0-9a-f]+)"/gi) || []).forEach(m => { const d = cfDecode(m.split('"')[1]); if (/@/.test(d)) emails.add(d); });
    (h.match(/mailto:([^"'?>\s]+)/gi) || []).forEach(m => { try { emails.add(decodeURIComponent(m.slice(7))); } catch (e) { emails.add(m.slice(7)); } });
    const text = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#64;|&commat;/g, '@').replace(/\s+/g, ' ');
    (text.replace(/\s*[[(]\s*at\s*[\])]\s*/gi, '@').replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, '.').match(/[a-z0-9][a-z0-9._%+-]{0,40}@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).forEach(x => emails.add(x));
    const people = [], seenP = new Set();
    // Words next to a name on a page that are not part of it
    const STOP = /^(The|Our|Your|Dear|Meet|Welcome|Contact|Contacts|School|College|Academy|Trust|Head|Headteacher|Principal|Deputy|Assistant|Vice|Acting|Address|Telephone|Tel|Phone|Email|E-mail|Mail|Office|Beyond|About|Home|Read|More|Message|From|And|With|Executive|Business|Manager|Network|Senior|Leadership|Team|Staff|Governors?|Chair)$/;
    const addP = (name, role) => {
      const w = name.replace(/\s+/g, ' ').trim().split(' ');
      while (w.length > 1 && STOP.test(w[w.length - 1])) w.pop();
      const titled = new RegExp('^' + TITLE + '$').test(w[0]);
      if (w.length < 2 || (titled ? w.length < 2 : w.some(x => STOP.test(x)))) return;
      if (titled && w.length === 2 && /^[A-Z]\.?$/.test(w[1])) return;
      const n = w.join(' '), k = n.toLowerCase();
      if (seenP.has(k)) return; seenP.add(k);
      people.push({ name: n, role: role.replace(/\s+/g, ' ').trim(), kind: ROLE_KIND(role) });
    };
    let m;
    const r1 = new RegExp(ROLE + '\\s*[:\\-–—,]?\\s*' + NAME, 'g'), r2 = new RegExp(NAME + '\\s*[,\\-–—(]\\s*(?:the\\s+)?' + ROLE, 'g');
    const notDeputy = i => !/^(Deputy|Assistant|Vice|Associate|Acting|Interim|Former|Co)$/i.test(text.slice(Math.max(0, i - 14), i).trim().split(' ').pop() || '');
    // Step one character at a time: a rejected match must not swallow the next role on the page
    while ((m = r1.exec(text)) && people.length < 12) { r1.lastIndex = m.index + 1; if (notDeputy(m.index)) addP(m[2], m[1]); }
    while ((m = r2.exec(text)) && people.length < 12) if ((r2.lastIndex = m.index + 1) && !/\b(Deputy|Assistant|Vice|Associate|Acting)$/i.test(m[1].trim()) && !/^(Deputy|Assistant|Vice|Associate|Acting)\b/i.test(text.slice(m.index + m[0].length - m[2].length - 12, m.index + m[0].length - m[2].length).trim().split(' ').pop() || '')) addP(m[1], m[2]);
    const links = {};
    const base = String(pageUrl || '');
    (h.match(/<a\b[^>]*href="[^"#]+"[^>]*>[\s\S]{0,200}?<\/a>/gi) || []).forEach(a => {
      const href = (a.match(/href="([^"]+)"/i) || [])[1] || '', label = a.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').toLowerCase() + ' ' + href.toLowerCase();
      if (/^(mailto|tel|javascript):/i.test(href) || /\.(pdf|docx?|jpe?g|png)$/i.test(href)) return;
      const abs = absUrl(href, base); if (!abs || domainOf(abs) !== domainOf(base)) return;
      // "Careers" on a school site is careers advice for pupils, not jobs
      if (!links.vacancies && (/vacanc|\bjobs\b|work(ing)? (for|with|at) us|join (our|the) team|recruitment|employment opportunit|current opportunit/.test(label) || /careers/.test(label) && !/advice|guidance|education|programme|ceiag|information|pupil|student|gatsby|provider|pathway|universit|sixth|futures?\b/.test(label))) links.vacancies = abs;
      else if (!links.contact && /contact/.test(label)) links.contact = abs;
      else if (!links.staff && /staff|our team|who'?s who|leadership|governance|meet the|people/.test(label)) links.staff = abs;
    });
    return { emails: [...emails].map(x => x.trim().replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '').toLowerCase()).filter(x => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(x)), people, links };
  }
  // No URL class in Apps Script: the same code runs there
  function absUrl(href, base) {
    const hr = String(href || '').trim().replace(/&amp;/g, '&');
    if (/^https?:\/\//i.test(hr)) return hr;
    const m = String(base || '').match(/^(https?:)\/\/([^/?#]+)(\/[^?#]*)?/i);
    if (!m) return '';
    if (/^\/\//.test(hr)) return m[1] + hr;
    if (/^\//.test(hr)) return m[1] + '//' + m[2] + hr;
    if (/^[a-z]+:/i.test(hr)) return '';
    return m[1] + '//' + m[2] + (m[3] || '/').replace(/[^/]*$/, '') + hr;
  }
  return { extractContacts, absUrl, domainOf };
})();
// </web-contacts>

// ---------- Telegram (22) ----------
// Job Tracker → Telegram: connect. Create a bot with @BotFather, send it /start, paste its token.
// The token stays in Script Properties. Every 15 minutes: replies from people, invitations, offers,
// employers' replies and new vacancies on watched pages. 8:30: a morning digest. 18:00: tomorrow's interviews.
// Quiet from 22:00 to 8:00; on Thursdays and Fridays from 9:00 to 17:00 only invitations and offers come.
function tgApi_(method, payload) {
  const token = PropertiesService.getScriptProperties().getProperty('TG_TOKEN');
  if (!token) return null;
  const r = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, { method: 'post', contentType: 'application/json', payload: JSON.stringify(payload || {}), muteHttpExceptions: true });
  try { return JSON.parse(r.getContentText()); } catch (e) { return null; }
}
function tg_(html, buttons) {
  const chat = PropertiesService.getScriptProperties().getProperty('TG_CHAT');
  if (!chat) return;
  tgApi_('sendMessage', { chat_id: chat, text: html.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: buttons && buttons.length ? { inline_keyboard: [buttons.slice(0, 3).map(b => ({ text: b[0], url: b[1] }))] } : undefined });
}
const tgEsc_ = x => String(x == null ? '' : x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function appUrl_() { return PropertiesService.getScriptProperties().getProperty('APP_URL') || 'https://jobs.oleh-poratui.dev/'; }
function setupTelegram() {
  const ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  const a = ui.prompt('Telegram', '1. In Telegram open @BotFather, send /newbot and follow the steps.\n2. Open your new bot and send it /start.\n3. Paste the token BotFather gave you:', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const token = a.getResponseText().trim();
  if (!/^\d+:[\w-]{30,}$/.test(token)) { ui.alert('That does not look like a bot token (numbers, a colon, then letters).'); return; }
  props.setProperty('TG_TOKEN', token);
  const me = tgApi_('getMe');
  if (!me || !me.ok) { props.deleteProperty('TG_TOKEN'); ui.alert('Telegram did not accept the token.'); return; }
  const up = tgApi_('getUpdates', { limit: 20 });
  const msg = up && up.ok ? up.result.map(u => u.message).filter(Boolean).pop() : null;
  if (!msg) { ui.alert('Send /start to @' + me.result.username + ' in Telegram, then run Telegram: connect again.'); return; }
  props.setProperty('TG_CHAT', String(msg.chat.id));
  const u = ui.prompt('Telegram', 'Link to open the tracker from messages (Enter to keep ' + appUrl_() + '):', ui.ButtonSet.OK_CANCEL);
  if (u.getSelectedButton() === ui.Button.OK && /^https:\/\//.test(u.getResponseText().trim())) props.setProperty('APP_URL', u.getResponseText().trim());
  ScriptApp.getProjectTriggers().filter(t => /^telegram/.test(t.getHandlerFunction())).forEach(t => ScriptApp.deleteTrigger(t));
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
  ScriptApp.newTrigger('telegramTick').timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger('telegramChat').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('telegramMorning').timeBased().atHour(8).nearMinute(30).everyDays(1).inTimezone(tz).create();
  ScriptApp.newTrigger('telegramEvening').timeBased().atHour(18).nearMinute(0).everyDays(1).inTimezone(tz).create();
  tg_('<b>Job Tracker подключён.</b>\nСюда будут приходить ответы живых людей, приглашения, офферы, ответы работодателей и новые вакансии на страницах, за которыми ты следишь. Утром в 8:30 — сводка, в 18:00 — напоминание об интервью на завтра. Ночью тихо.', [['Открыть трекер', appUrl_()]]);
  ui.alert('Done: a test message was sent to Telegram. Write /help to the bot to see what it can do.');
}
function stopTelegram() {
  ScriptApp.getProjectTriggers().filter(t => /^telegram/.test(t.getHandlerFunction())).forEach(t => ScriptApp.deleteTrigger(t));
  ['TG_TOKEN', 'TG_CHAT', 'TG_SENT'].forEach(k => PropertiesService.getScriptProperties().deleteProperty(k));
  try { SpreadsheetApp.getUi().alert('Telegram turned off.'); } catch (e) { /* from the editor */ }
}
/** Which hints are worth a message now. Pure. hour: 0–23, dow: 0 = Sunday. */
function tgShouldSend_(it, hour, dow) {
  if (hour >= 22 || hour < 8) return false;
  const urgent = it.kind === 'offer' || (it.kind === 'interview' || it.kind === 'assessment');
  if ((dow === 4 || dow === 5) && hour >= 9 && hour < 17) return urgent;
  return urgent || it.kind === 'employer' || it.kind === 'vacancy' || (it.human && it.kind !== 'rejected');
}
function telegramTick() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TG_CHAT')) return;
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'telegramChat')) ScriptApp.newTrigger('telegramChat').timeBased().everyMinutes(1).create();
  const now = new Date(), hour = Number(Utilities.formatDate(now, Session.getScriptTimeZone(), 'H')), dow = Number(Utilities.formatDate(now, Session.getScriptTimeZone(), 'u')) % 7;
  if (hour >= 22 || hour < 8) return;
  const r = inbox_(true);
  const sent = JSON.parse(props.getProperty('TG_SENT') || '[]');
  const label = { interview: '📅 Приглашение', assessment: '📝 Тест / ассессмент', offer: '🎉 Оффер', employer: '✉️ Ответ работодателя', vacancy: '🔔 Новое на странице вакансий', added: '➕ Отклик добавлен из письма' };
  (r.items || []).forEach(it => {
    if (sent.includes(it.id) || !tgShouldSend_(it, hour, dow)) return;
    const who = it.company ? `${tgEsc_(it.company)}${it.title ? ' — ' + tgEsc_(it.title) : ''}` : tgEsc_(it.from);
    tg_(`<b>${label[it.kind] || '✉️ Письмо'}</b>${it.human ? ' · пишет человек, ответь' : ''}\n${who}\n<i>${tgEsc_(it.subject)}</i>`, [['Открыть', it.link], ['Трекер', appUrl_() + '#today']]);
    sent.push(it.id);
  });
  props.setProperty('TG_SENT', JSON.stringify(sent.slice(-300)));
}
function telegramMorning() {
  if (!PropertiesService.getScriptProperties().getProperty('TG_CHAT')) return;
  const sh = ensureSheet_(), tz = Session.getScriptTimeZone();
  const vals = sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).getValues() : [];
  const rows = vals.filter(r => r[C.id - 1]).map(r => { const o = {}; COLS.forEach(([k], j) => { o[k] = r[j]; }); return o; });
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const next = rows.filter(r => r.nextDate && Utilities.formatDate(new Date(r.nextDate), tz, 'yyyy-MM-dd') <= today && !/Rejected|No response|Withdrawn|declined|accepted/.test(String(r.status)));
  const waiting = rows.filter(r => String(r.status) === 'Applied' && r.appliedAt && (Date.now() - new Date(r.appliedAt)) / 864e5 >= 6 && !r.followup).length;
  const TARGET = /support|service desk|help ?desk|technician|1st line|first line|desktop|it operations|end user|it assistant|infrastructure|it analyst/i, NOT = /senior|lead|manager|head of|principal|architect|developer|software engineer|sales|recruit/i;
  const have = rows.map(r => String(r.url || ''));
  const jobs = (readAlerts_().items || []).filter(x => TARGET.test(x.title) && !NOT.test(x.title) && !have.some(u => u && u.indexOf(x.key.slice(2)) >= 0) && Date.now() - Date.parse(x.date) < 2 * 864e5).slice(0, 5);
  const rej = (readInbox_().items || []).filter(x => x.kind === 'rejected').length;
  const lines = ['<b>Доброе утро. План на сегодня</b>'];
  if (jobs.length) lines.push('\n<b>Новые вакансии из рассылок</b>\n' + jobs.map(x => `• <a href="${x.url}">${tgEsc_(x.title)}</a>${x.after ? ' — ' + tgEsc_(x.after.split(' · ')[0]) : ''}`).join('\n'));
  if (next.length) lines.push('\n<b>Следующий шаг сегодня</b>\n' + next.slice(0, 6).map(r => `• ${tgEsc_(r.company)} — ${tgEsc_(r.title)}`).join('\n'));
  if (waiting) lines.push(`\nFollow-up ждут: ${waiting}`);
  if (rej) lines.push(`Отказов в почте за последние дни: ${rej} — отметь их в трекере.`);
  if (lines.length === 1) lines.push('Срочных дел нет: разбери 1–2 вакансии рынка Б или напиши работодателю рядом.');
  tg_(lines.join('\n'), [['Открыть трекер', appUrl_() + '#today']]);
}
function telegramEvening() {
  if (!PropertiesService.getScriptProperties().getProperty('TG_CHAT')) return;
  const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(0, 0, 0, 0);
  const e = new Date(t.getTime() + 864e5);
  let ev = [];
  try { ev = CalendarApp.getDefaultCalendar().getEvents(t, e).filter(x => /interview|call|screen|assessment|собеседован|интервью/i.test(x.getTitle())); } catch (err) { return; }
  if (!ev.length) return;
  const tz = Session.getScriptTimeZone();
  tg_('<b>Завтра</b>\n' + ev.map(x => `• ${Utilities.formatDate(x.getStartTime(), tz, 'HH:mm')} — ${tgEsc_(x.getTitle())}`).join('\n') + '\n\nПроверь адрес или ссылку на звонок, подготовь 2–3 истории STAR и вопросы работодателю.', [['Открыть трекер', appUrl_() + '#apps']]);
}


// ---------- Telegram: ask the tracker (25) ----------
// Write to the bot: /today, /stats, /chart (weeks, sources, funnel), or any question in your own words.
// Numbers are counted here, by code; with an AI key (Job Tracker → Telegram: AI key for questions) the
// answer is written by AI from those numbers only. Only messages from your own chat are answered.
// Checked every minute (a time trigger reads new messages; nothing is exposed on the web).
const TG_OPEN = ['Applied', 'Screening', 'Test task', 'Interview 1', 'Interview 2', 'Interview 3', 'Offer'];
const TG_POS = ['Screening', 'Test task', 'Interview 1', 'Interview 2', 'Interview 3', 'Offer', 'Offer accepted', 'Offer declined'];
function tgRows_() {
  const sh = ensureSheet_();
  const vals = sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).getValues() : [];
  return vals.filter(r => r[C.id - 1]).map(r => { const o = {}; COLS.forEach(([k], j) => { o[k] = r[j]; }); return o; });
}
const tgIso_ = v => { const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? '' : d.toISOString(); };
/** Market B (alongside study) or A (full-time), from the work type and the ad. Pure. */
function tgMarket_(r) {
  const t = [r.title, r.workTypes, r.salary, String(r.description || '').slice(0, 3000)].join('\n');
  const part = /\bpart[- ]time\b|\bweekends?\b|\bterm[- ]time\b|\bzero[- ]hours?\b|\b(16|20|24|25|28|30)\s*hours\b|\b[1-4] days a week\b|\bpro[- ]rata\b|\bcasual\b|\btemp(orary)?\b/i.test(t);
  const full = /\bfull[- ]time\b|\bmonday to friday\b|\b37\.5\s*hours\b|\b40\s*hours\b/i.test(t);
  return part && !(full && !/\bpart[- ]time\b/i.test(t)) ? 'B' : full ? 'A' : 'B';
}
const tgReached_ = r => TG_POS.indexOf(String(r.status)) >= 0;
const tgReplied_ = r => tgReached_(r) || String(r.status) === 'Rejected';
const tgChannel_ = r => { const m = String(r.method || '').toLowerCase(); return /agency|recruit/.test(m) ? 'Агентство' : /easy|quick/.test(m) ? 'Easy Apply' : /email|cold|speculative/.test(m) ? 'Письмо' : /company|website|careers/.test(m) ? 'Сайт компании' : String(r.platform || 'Другое'); };
/** What a message asks for. Pure. */
function tgIntent_(text) {
  const t = String(text || '').trim();
  if (/^\/(start|help)\b/i.test(t)) return { cmd: 'help' };
  if (/^\/today\b|^сегодня\b|что (мне )?(делать|сделать) сегодня/i.test(t)) return { cmd: 'today' };
  if (/^\/stats?\b|^статистик/i.test(t)) return { cmd: 'stats' };
  const chart = /^\/chart\b|график|диаграмм|картинк|покажи.*(по неделям|воронк|источник|канал)/i.test(t);
  if (chart) return { cmd: 'chart', kind: /воронк|funnel|статус/i.test(t) ? 'funnel' : /источник|канал|сайт|source|channel/i.test(t) ? 'sources' : /зарплат|salary/i.test(t) ? 'salary' : 'weeks' };
  return { cmd: 'ask' };
}
/** The numbers, in words. Pure: rows from the sheet, now in ms. */
function tgStats_(rows, now, targets) {
  const DAY = 864e5, t = targets || { B: 7, A: 5, C: 3 };
  const mon = new Date(now); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - (mon.getDay() + 6) % 7);
  const at = r => Date.parse(tgIso_(r.appliedAt)) || 0;
  const wk = rows.filter(r => at(r) >= mon.getTime());
  const win = (a, b) => { const l = rows.filter(r => at(r) >= a && at(r) < b); return { n: l.length, r: l.filter(tgReplied_).length, s: l.filter(tgReached_).length }; };
  const c = win(now - 30 * DAY, now + DAY), p = win(now - 60 * DAY, now - 30 * DAY);
  const ch = {};
  rows.forEach(r => { const k = tgChannel_(r); const x = ch[k] = ch[k] || { n: 0, r: 0 }; x.n++; if (tgReplied_(r)) x.r++; });
  const best = Object.keys(ch).filter(k => ch[k].n >= 5).sort((a, b) => ch[b].r / ch[b].n - ch[a].r / ch[a].n);
  return [
    `<b>Неделя:</b> рынок Б ${wk.filter(r => tgMarket_(r) === 'B').length}/${t.B}, рынок А ${wk.filter(r => tgMarket_(r) === 'A').length}/${t.A}`,
    `<b>30 дней:</b> ${c.n} откликов, ответили ${c.r}, скрининг+ ${c.s} (до этого: ${p.n} / ${p.r} / ${p.s})`,
    `<b>Всего:</b> ${rows.length} откликов, скринингов ${rows.filter(tgReached_).length}, отказов ${rows.filter(r => String(r.status) === 'Rejected').length}, ждут ответа ${rows.filter(r => String(r.status) === 'Applied').length}`,
    best.length ? `<b>Чаще отвечают:</b> ${best.slice(0, 3).map(k => `${k} ${Math.round(ch[k].r / ch[k].n * 100)}% (${ch[k].n})`).join(', ')}` : '',
  ].filter(Boolean).join('\n');
}
/** Data for a chart. Pure: { title, cols: [label, series…], rows: [[…]] } */
function tgChartData_(rows, kind, now) {
  const DAY = 864e5, at = r => Date.parse(tgIso_(r.appliedAt)) || 0;
  if (kind === 'funnel') {
    const n = rows.length, rep = rows.filter(tgReplied_).length, s = rows.filter(tgReached_).length;
    const i = rows.filter(r => /^Interview|^Offer/.test(String(r.status))).length, o = rows.filter(r => /^Offer/.test(String(r.status))).length;
    return { title: 'Воронка: все отклики', cols: ['Этап', 'Откликов'], rows: [['Отклики', n], ['Ответили', rep], ['Скрининг+', s], ['Интервью+', i], ['Оффер', o]] };
  }
  if (kind === 'sources') {
    const g = {};
    rows.forEach(r => { const k = tgChannel_(r); const x = g[k] = g[k] || [k, 0, 0]; x[1]++; if (tgReplied_(r)) x[2]++; });
    return { title: 'Источники: отклики и ответы', cols: ['Источник', 'Откликов', 'Ответили'], rows: Object.keys(g).map(k => g[k]).sort((a, b) => b[1] - a[1]).slice(0, 8) };
  }
  if (kind === 'salary') {
    const b = {};
    rows.forEach(r => { const m = String(r.salary || '').replace(/,/g, '').match(/£\s?(\d+(?:\.\d+)?)\s?(k)?/i); if (!m) return; let v = Number(m[1]) * (m[2] ? 1000 : 1); if (v < 100) v = v * 37.5 * 52; if (v < 12000 || v > 120000) return; const k = '£' + Math.floor(v / 5000) * 5 + 'k'; b[k] = (b[k] || 0) + 1; });
    return { title: 'Зарплаты в твоих вакансиях (в год)', cols: ['Зарплата', 'Вакансий'], rows: Object.keys(b).sort((x, y) => parseInt(x.slice(1), 10) - parseInt(y.slice(1), 10)).map(k => [k, b[k]]) };
  }
  const mon = new Date(now); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - (mon.getDay() + 6) % 7);
  const out = [];
  for (let w = 9; w >= 0; w--) {
    const s = mon.getTime() - w * 7 * DAY, e = s + 7 * DAY, l = rows.filter(r => at(r) >= s && at(r) < e);
    const d = new Date(s);
    out.push([d.getDate() + '.' + (d.getMonth() + 1), l.length, l.filter(tgReplied_).length]);
  }
  return { title: 'Отклики по неделям', cols: ['Неделя', 'Откликов', 'Ответили'], rows: out };
}
function tgPhoto_(blob, caption) {
  const props = PropertiesService.getScriptProperties(), token = props.getProperty('TG_TOKEN'), chat = props.getProperty('TG_CHAT');
  if (!token || !chat) return;
  UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendPhoto', { method: 'post', payload: { chat_id: chat, photo: blob, caption: String(caption || '').slice(0, 1000) }, muteHttpExceptions: true });
}
function tgChart_(rows, kind) {
  const d = tgChartData_(rows, kind, Date.now());
  if (!d.rows.length) { tg_('Для этого графика пока нет данных.'); return; }
  let dt = Charts.newDataTable().addColumn(Charts.ColumnType.STRING, d.cols[0]);
  d.cols.slice(1).forEach(c => { dt = dt.addColumn(Charts.ColumnType.NUMBER, c); });
  d.rows.forEach(r => { dt = dt.addRow(r); });
  const chart = (kind === 'funnel' || kind === 'sources' ? Charts.newBarChart() : Charts.newColumnChart())
    .setDataTable(dt.build()).setTitle(d.title).setColors(['#1d6b4f', '#e0a43a']).setDimensions(900, 520).setLegendPosition(Charts.Position.BOTTOM).build();
  tgPhoto_(chart.getAs('image/png').setName('chart.png'), d.title);
}
/** AI from a key stored in this script (Groq, Gemini or OpenRouter, by the key's prefix). */
function tgAi_(system, user) {
  const key = PropertiesService.getScriptProperties().getProperty('AI_KEY');
  if (!key) return null;
  const pv = /^AIza/.test(key) ? ['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', 'gemini-2.5-flash'] : /^sk-or-/.test(key) ? ['https://openrouter.ai/api/v1/chat/completions', 'openai/gpt-oss-120b:free'] : ['https://api.groq.com/openai/v1/chat/completions', 'openai/gpt-oss-120b'];
  const r = UrlFetchApp.fetch(pv[0], { method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + key }, muteHttpExceptions: true,
    payload: JSON.stringify({ model: pv[1], temperature: 0.3, max_tokens: 700, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
  try { const d = JSON.parse(r.getContentText()); return d.choices && d.choices[0] ? String(d.choices[0].message.content || '').trim() : 'AI: ' + (d.error && d.error.message || r.getResponseCode()); } catch (e) { return 'AI не ответил (' + r.getResponseCode() + ')'; }
}
function tgAsk_(rows, question) {
  const now = Date.now();
  const recent = rows.slice().sort((a, b) => tgIso_(b.appliedAt).localeCompare(tgIso_(a.appliedAt))).slice(0, 40)
    .map(r => `${tgIso_(r.appliedAt).slice(0, 10)} | ${r.title} | ${r.company} | ${r.status} | ${tgChannel_(r)} | рынок ${tgMarket_(r)} | ${String(r.salary || '').slice(0, 30)}`).join('\n');
  const data = tgStats_(rows, now).replace(/<\/?b>/g, '') + '\nЖдут follow-up (6+ дней без ответа): ' + rows.filter(r => String(r.status) === 'Applied' && (now - Date.parse(tgIso_(r.appliedAt))) / 864e5 >= 6 && !r.followup).length + '\nПоследние 40 откликов (дата | должность | компания | статус | канал | рынок | зарплата):\n' + recent;
  const sys = 'Ты — помощник по поиску работы внутри трекера кандидата (студент Computing в Великобритании, ищет начальную IT support работу; рынок Б — подработка с учёбой, главный; рынок А — full-time, только если стоит академа). Отвечай ТОЛЬКО по данным ниже, ничего не выдумывай; если данных нет — так и скажи. По-русски, коротко (до 120 слов), конкретно, с действиями. Для зарплаты опирайся на зарплаты в данных.';
  const ans = tgAi_(sys, 'ДАННЫЕ:\n' + data + '\n\nВОПРОС: ' + question);
  return ans || 'Чтобы я отвечал на вопросы своими словами, добавь ключ AI: в таблице меню Job Tracker → «Telegram: AI key for questions». Пока могу: /today, /stats, /chart (недели, источники, воронка, зарплаты).';
}
function telegramChat() {
  const props = PropertiesService.getScriptProperties(), chat = props.getProperty('TG_CHAT');
  if (!chat) return;
  const lock = LockService.getScriptLock(); if (!lock.tryLock(1000)) return;
  try {
    const off = Number(props.getProperty('TG_OFFSET') || 0);
    const up = tgApi_('getUpdates', { offset: off ? off + 1 : undefined, limit: 10, timeout: 0 });
    if (!up || !up.ok || !up.result.length) return;
    props.setProperty('TG_OFFSET', String(up.result[up.result.length - 1].update_id));
    const msgs = up.result.map(u => u.message).filter(m => m && m.text && String(m.chat.id) === String(chat));
    if (!msgs.length) return;
    const rows = tgRows_();
    msgs.forEach(m => {
      const it = tgIntent_(m.text);
      try {
        if (it.cmd === 'help') tg_('<b>Что я умею</b>\n/today — план на сегодня\n/stats — цифры за неделю и 30 дней\n/chart — график: «график по неделям», «график источников», «воронка», «зарплаты»\nИли просто спроси своими словами: «какую зарплату называть?», «что делать на этой неделе?», «кто не ответил больше 2 недель?»');
        else if (it.cmd === 'today') telegramMorning();
        else if (it.cmd === 'stats') tg_(tgStats_(rows, Date.now()), [['Открыть трекер', appUrl_() + '#stats']]);
        else if (it.cmd === 'chart') tgChart_(rows, it.kind);
        else { tgApi_('sendChatAction', { chat_id: chat, action: 'typing' }); tg_(tgEsc_(tgAsk_(rows, m.text))); }
      } catch (e) { tg_('Не получилось: ' + tgEsc_(String(e.message || e)).slice(0, 300)); }
    });
  } finally { lock.releaseLock(); }
}
function setupTelegramAi() {
  const ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  const a = ui.prompt('Telegram: AI key for questions', 'The bot answers questions in your own words with an AI key (Groq gsk_…, Gemini AIza… or OpenRouter sk-or-…). It is kept in this script\'s properties, visible only from your Google account. Empty to remove:', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const k = a.getResponseText().trim();
  if (!k) { props.deleteProperty('AI_KEY'); ui.alert('AI key removed: the bot answers /today, /stats and /chart only.'); return; }
  props.setProperty('AI_KEY', k);
  const t = tgAi_('Answer with one word.', 'Say OK');
  ui.alert(t && !/^AI/.test(t) ? 'Done: the bot answers questions with AI.' : 'The key did not work: ' + t);
}

// ---------- Apply from the PC (24) ----------
// Jobs saved on the phone with "For later": the extension's application session prepares a pack for each
// (CV, letter, answers) and opens them one by one. Applied ones are removed. Hidden _later sheet.
const LATER_SHEET = '_later';
function readLater_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(LATER_SHEET);
  if (!sh) return [];
  try { return JSON.parse(sh.getRange(1, 1).getValue() || '[]'); } catch (e) { return []; }
}
function saveLater_(list) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(LATER_SHEET);
  if (!sh) { sh = ss.insertSheet(LATER_SHEET); sh.hideSheet(); }
  const keep = list.filter(x => x && (x.url || x.title)).map(x => ({ id: String(x.id || '').slice(0, 40), at: String(x.at || '').slice(0, 10), title: String(x.title || '').slice(0, 200), company: String(x.company || '').slice(0, 120), url: String(x.url || '').slice(0, 500), location: String(x.location || '').slice(0, 120), platform: String(x.platform || '').slice(0, 40), market: x.market === 'A' ? 'A' : 'B', score: Number(x.score) || '', description: String(x.description || '').slice(0, 6000) }));
  let json = JSON.stringify(keep);
  while (json.length > 49000 && keep.length) { keep.pop(); json = JSON.stringify(keep); }
  sh.getRange(1, 1).setValue(json);
}

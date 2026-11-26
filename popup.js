(async function () {
  const A = JT_Analyzer, S = JT_Store;
  const $ = id => document.getElementById(id);
  // Text set after the page is translated; the page's own watcher handles the rest
  const tr = s => (globalThis.JT_I18n && JT_I18n.lang === 'ru' ? JT_I18n.tr(s) : s);
  const SCRIPTS = ['lib/quality.js', 'lib/analyzer.js', 'lib/store.js', 'lib/extract.js', 'lib/insights.js', 'lib/cv.js', 'content.js'];
  const openDash = hash => chrome.runtime.sendMessage(hash ? { type: 'openDashboard', hash } : { type: 'openDashboard' });

  // Status badges: a small face and a colour per stage of the application
  const GROUP = { applied: 'sent', screening: 'talk', test: 'talk', interview1: 'talk', interview2: 'talk', interview3: 'talk', offer: 'win', accepted: 'win', declined: 'closed', rejected: 'lost', withdrawn: 'closed', noresponse: 'wait' };
  const FACE = {
    wait: '<circle cx="8" cy="8" r="6.5" stroke-dasharray="2 2"/><path d="M5.5 10h5"/><circle cx="6" cy="7" r=".6" fill="currentColor"/><circle cx="10" cy="7" r=".6" fill="currentColor"/>',
    sent: '<circle cx="8" cy="8" r="6.5"/><path d="M5.5 9.5q2.5 1.5 5 0"/><circle cx="6" cy="6.8" r=".7" fill="currentColor"/><circle cx="10" cy="6.8" r=".7" fill="currentColor"/>',
    talk: '<circle cx="8" cy="8" r="6.5"/><circle cx="8" cy="10.4" r="1.3"/><circle cx="6" cy="6.5" r=".8" fill="currentColor"/><circle cx="10" cy="6.5" r=".8" fill="currentColor"/>',
    win: '<circle cx="8" cy="8" r="6.5"/><path d="M4.8 8.8q3.2 3.6 6.4 0z" fill="currentColor"/><path d="M5 6.6q1-1 2 0M9 6.6q1-1 2 0"/>',
    closed: '<circle cx="8" cy="8" r="6.5"/><path d="M5.6 10.4h4.8"/><path d="M5 7h2M9 7h2"/>',
    lost: '<circle cx="8" cy="8" r="6.5"/><path d="M5.5 11q2.5-1.6 5 0"/><path d="M5.2 6.2l1.6 1M10.8 6.2l-1.6 1"/>',
  };
  function badge(status) {
    const g = GROUP[status] || 'wait';
    const el = document.createElement('span');
    el.className = 'badge b-' + g;
    el.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true">${FACE[g]}</svg><span></span>`;
    el.lastChild.textContent = A.statusLabel(status);
    return el;
  }

  // ---------- Stats, internships, settings, recent ----------
  const apps = await S.getApps();
  const profile = await S.getProfile();
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const weekAgo = Date.now() - 7 * 864e5;
  $('sToday').textContent = apps.filter(a => new Date(a.appliedAt) >= startToday).length;
  $('sWeek').textContent = apps.filter(a => new Date(a.appliedAt).getTime() >= weekAgo).length;
  $('sTotal').textContent = apps.length;
  $('sInt').textContent = apps.filter(a => S.everReached(a, A.INTERVIEW)).length;
  $('auto').checked = profile.autoDetect !== false;
  const ints = apps.filter(a => a.track === 'intern');
  const next = (((profile.intern || {}).placement || {}).deadlines || []).filter(d => d.date && new Date(d.date + 'T23:59:59') >= new Date()).sort((x, y) => x.date < y.date ? -1 : 1)[0];
  if (ints.length || next) {
    const left = next ? Math.ceil((new Date(next.date + 'T23:59:59') - Date.now()) / 864e5) : null;
    $('plLine').textContent = `Internships: ${ints.length}` + (ints.length ? ` · fit your rules: ${ints.filter(a => a.placement && a.placement.verdict === 'ok').length}` : '') + (next ? ` · ${next.label}: ${left === 0 ? 'today' : 'in ' + left + ' day' + (left === 1 ? '' : 's')}` : '');
  }
  $('auto').onchange = async () => { const p = await S.getProfile(); p.autoDetect = $('auto').checked; await S.saveProfile(p); };

  const ul = $('recent');
  if (!apps.length) ul.innerHTML = '<li class="empty">Nothing yet. Press Apply on a job board or add a job by hand.</li>';
  apps.slice().sort((x, y) => new Date(y.appliedAt) - new Date(x.appliedAt)).slice(0, 4).forEach(a => {
    const li = document.createElement('li');
    li.tabIndex = 0;
    li.innerHTML = '<div class="tx"><span class="t"></span><span class="m"></span></div>';
    li.querySelector('.t').textContent = a.company || a.title || 'Untitled';
    li.querySelector('.m').textContent = [a.company ? a.title : '', new Date(a.appliedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })].filter(Boolean).join(' · ');
    li.appendChild(badge(a.status));
    li.onclick = () => openDash('#app=' + a.id);
    li.onkeydown = e => { if (e.key === 'Enter') li.onclick(); };
    ul.appendChild(li);
  });
  $('dash').onclick = () => openDash();
  $('all').onclick = () => openDash('#apps');

  // ---------- The open tab: score the job before you apply ----------
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const webPage = !!(tab && /^https?:/.test(tab.url || ''));
  if (webPage) { try { $('host').textContent = new URL(tab.url).hostname.replace(/^www\./, ''); } catch (e) { /* no host */ } }

  const show = state => {
    $('card').dataset.state = state;
    $('loading').hidden = state !== 'loading';
    $('job').hidden = state !== 'job';
    $('none').hidden = state !== 'none';
  };
  const fail = text => { $('msg').textContent = text; };

  async function inject() {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: SCRIPTS });
  }
  async function send(type) {
    await inject();
    return chrome.tabs.sendMessage(tab.id, { type });
  }

  function renderJob(j) {
    $('jRole').textContent = j.title;
    $('jMeta').textContent = [j.company, j.location, j.salaryText].filter(Boolean).join(' · ');
    const pct = /%$/.test(j.text);
    $('jNum').textContent = pct ? j.text.slice(0, -1) : j.text;
    if (pct) { const s = document.createElement('small'); s.textContent = '%'; $('jNum').appendChild(s); }
    const v = $('jVerdict');
    v.textContent = tr(j.label || '');
    v.className = 'verdict' + (j.verdict ? ' v-' + j.verdict : '');
    v.hidden = !j.label;
    const sub = [];
    if (j.existing) sub.push(j.existing.elsewhere ? tr('Already applied via') + ' ' + (j.existing.platform || tr('another site')) : tr('In your tracker'));
    else if (j.hint) sub.push(tr(j.hint));
    if (j.daysAgo != null) sub.push(j.daysAgo === 0 ? tr('posted today') : tr('posted') + ' ' + j.daysAgo + ' ' + tr(j.daysAgo === 1 ? 'day ago' : 'days ago'));
    if (j.track === 'intern') sub.push(tr('internship'));
    $('jSub').textContent = sub.join(' · ');
    $('jBlock').hidden = !j.blocks.length;
    $('jBlock').textContent = j.blocks[0] || '';

    const chips = $('jChips'); chips.textContent = '';
    const add = (t, cls) => { const c = document.createElement('span'); c.className = 'chip' + (cls ? ' ' + cls : ''); c.textContent = t; chips.appendChild(c); };
    j.matched.slice(0, 5).forEach(t => add(t));
    if (j.matched.length > 5) add('+' + (j.matched.length - 5), 'more');
    j.missing.slice(0, 3).forEach(t => add(tr('missing') + ' ' + t, 'miss'));

    const cta = $('add');
    if (j.existing && !j.existing.elsewhere) {
      cta.textContent = tr('Open in tracker');
      cta.classList.add('blue');
      cta.onclick = () => openDash('#app=' + j.existing.id);
    } else {
      cta.textContent = tr('Add to tracker');
      cta.classList.toggle('ghost', j.verdict === 'skip'); // a job that rules you out gets a quieter button
      cta.onclick = () => addJob(cta);
    }
    show('job');
  }

  async function addJob(btn) {
    if (!webPage) { fail(tr('Can\'t add from this page. Open a job page, or add the application in the dashboard.')); return; }
    btn.disabled = true;
    try { await send('manualAdd'); window.close(); }
    catch (e) { btn.disabled = false; fail(tr('Couldn\'t read this page. Add the application by hand in the dashboard.')); }
  }

  $('check').onclick = async () => {
    try { await send('preview'); window.close(); } catch (e) { fail(tr('Couldn\'t read this page.')); }
  };
  $('addManual').onclick = () => addJob($('addManual'));

  if (!webPage) {
    $('noneTitle').textContent = tr('No job on this tab');
    $('addManual').hidden = true;
    show('none');
    return;
  }
  try {
    const timeout = new Promise(res => setTimeout(() => res({ ok: false, timeout: true }), 6000));
    const r = await Promise.race([send('summary'), timeout]);
    if (r && r.ok && r.job) renderJob(r.job);
    else show('none');
  } catch (e) {
    $('noneTitle').textContent = tr('Can\'t read this page');
    $('none').querySelector('span:not(.none-ico)').textContent = tr('This site blocks extensions. Add the application in the dashboard.');
    $('addManual').hidden = true;
    show('none');
  }
})();

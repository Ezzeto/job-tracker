/* Job Tracker — content script: catches Apply clicks, reads the job and shows the side panel. */
(function () {
  'use strict';
  if (window.__jtLoaded) return;
  window.__jtLoaded = true;

  const A = globalThis.JT_Analyzer;
  const S = globalThis.JT_Store;

  const E = globalThis.JT_Extract;
  const I = globalThis.JT_Insights;

  // ---------- Reading the job ----------
  const txt = el => (el ? (el.innerText || el.textContent || '').trim() : '');
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 50 && r.height > 50 && getComputedStyle(el).visibility !== 'hidden'; };

  // The open job: right-hand pane (LinkedIn, Indeed), side drawer (Reed) or the block around the button
  const isBadHead = t => !t || t.length < 3 || t.length > 140 || E.BAD_TITLE.test(t);
  function scopeFromDescription(site) {
    if (!site.desc) return null;
    const d = E.q(site.desc, document);
    if (!d || !visible(d)) return null;
    let n = d.parentElement;
    for (let i = 0; n && i < 12 && n !== document.body; i++, n = n.parentElement) {
      const heads = [...n.querySelectorAll('h1, h2')].filter(h => (h.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING) && !isBadHead((h.textContent || '').trim()));
      if (heads.length) return n;
    }
    return null;
  }

  function findScope(originEl, site) {
    if (site.name === 'indeed') { const s = scopeFromDescription(site); if (s) return s; }
    if (site.pane) {
      const p = [...document.querySelectorAll(site.pane)].find(el => visible(el) && txt(el).length > 300);
      if (p) return p;
    }
    const cands = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], [data-qa*="drawer" i], [data-qa*="modal" i], [class*="drawer" i], [class*="Drawer"], [class*="job-details" i], [data-qa*="job-details" i]')]
      .filter(el => visible(el) && el.querySelector('h1, h2') && txt(el).length > 600 && !el.querySelector('input[type="file"]'));
    cands.sort((a, b) => txt(b).length - txt(a).length);
    if (cands[0]) return cands[0];
    if (originEl && site.name === 'other') {
      let n = originEl.parentElement;
      while (n && n !== document.body && n !== document.documentElement) {
        if (n.querySelector('h1, h2') && txt(n).length > 600) return n;
        n = n.parentElement;
      }
    }
    return null;
  }

  // Job link next to the pressed button (a card in the list) or in the open pane
  function findJobLink(originEl, scope, site) {
    if (!site.cardLink) return null;
    const ok = h => site.cardLink.test(h);
    if (originEl) {
      let n = originEl;
      for (let i = 0; n && i < 12; i++, n = n.parentElement) {
        if (n.tagName === 'A' && ok(n.href)) return n.href;
        const links = n.querySelectorAll ? [...n.querySelectorAll('a[href]')].map(a => a.href).filter(ok) : [];
        const uniq = [...new Set(links.map(h => h.match(site.cardLink)[1]))];
        if (uniq.length === 1) return links[0];
        if (uniq.length > 1) break;
      }
    }
    if (scope) { const a = [...scope.querySelectorAll('a[href]')].map(x => x.href).find(ok); if (a) return a; }
    return null;
  }

  // CV-Library's split view (also it-jobs.co.uk, which runs on the same platform): the open job is ?jobId=… in the address, shown in a pane on the right.
  // The pane has no JSON-LD, so the job page itself is fetched (same site, same cookies).
  function paneJobLink(originEl, site) {
    if (site.name !== 'cvlibrary') return null;
    const id = new URL(location.href).searchParams.get('jobId');
    if (!id || !/^\d{5,}$/.test(id)) return null;
    const inPane = !originEl || originEl.closest('[class*="JobDetailPane"], [class*="JobView_"]');
    if (!inPane) return null;
    const card = document.querySelector(`a[href*="/job/${id}/"]`);
    return card ? card.href : `${location.origin}/job/${id}`;
  }

  const isJobPage = site => {
    if (site.name === 'reed') return /\/jobs\/[^/?#]+\/\d+/.test(location.pathname);
    if (site.name === 'totaljobs') return /\/job\//.test(location.pathname);
    if (site.name === 'cvlibrary') return /\/job\/\d+/.test(location.pathname);
    return true;
  };

  const fetchCache = new Map();

  // The highlighted card in the list is the most reliable source of title, company and town
  function fixFromCard(job, site) {
    const bad = t => !t || t.length < 3 || E.BAD_TITLE.test(t);
    const m = location.href.match(/[?&](?:vjk|jk)=([a-f0-9]{8,})/i);
    if (!m) return;
    const id = m[1];
    const anchor = document.querySelector(`[data-jk="${id}"], a[id="job_${id}"], a[href*="jk=${id}"]`);
    const card = anchor && (anchor.closest(site.cardSel) || anchor.closest('li'));
    if (!card) return;
    const tEl = card.querySelector(site.cardTitle) || anchor;
    const title = ((tEl.querySelector('[title]') || {}).title || tEl.textContent || '').replace(/\s+/g, ' ').trim();
    if (!bad(title)) job.title = title;
    const after = E.linesAfterTitle(card.innerText || '', title || job.title);
    if (after[0]) job.company = E.cleanTitleCompany(job.title, after[0]).company || job.company;
    if (after[1] && after[1].length < 60) job.location = after[1];
    if (id) job.url = S.cleanUrl(`${location.origin}/viewjob?jk=${id}`);
  }

  // LinkedIn changes its markup often. If the title is missing or is a section heading
  // ('About the job'), fall back to the tab title or the public version of this one job.
  async function fixLinkedIn(job) {
    const bad = t => !t || t.length < 3 || E.BAD_TITLE.test(t);
    const m = location.href.match(/currentJobId=(\d+)/) || location.href.match(/\/jobs\/view\/(\d+)/);
    const id = m && m[1];
    if (bad(job.title)) {
      // 1) The active card in the left-hand list
      if (id) {
        const card = document.querySelector(`[data-occludable-job-id="${id}"], [data-job-id="${id}"]`);
        const a = card && card.querySelector('a[href*="/jobs/view/"]');
        const t = a && (a.getAttribute('aria-label') || a.textContent || '').replace(/\s+/g, ' ').replace(/\s+with verification$/i, '').trim();
        if (t && !bad(t)) job.title = t;
      }
    }
    if (bad(job.title)) {
      // 2) Tab title: '(3) Title | Company | LinkedIn'
      const parts = document.title.replace(/^\(\d+\)\s*/, '').split(/\s+\|\s+/);
      if (parts.length >= 3 && !bad(parts[0])) { job.title = parts[0]; if (!job.company) job.company = parts[1]; }
    }
    if ((bad(job.title) || !job.company || !job.description || job.description.length < 200) && id) {
      // 3) Public version of the job the user is viewing (one request, same origin)
      try {
        const key = 'li:' + id;
        if (!fetchCache.has(key)) fetchCache.set(key, E.fetchAndParse(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`, `https://www.linkedin.com/jobs/view/${id}/`));
        const g = await fetchCache.get(key);
        if (bad(job.title) && !bad(g.title)) job.title = g.title;
        if (!job.company && g.company) job.company = g.company;
        if (!job.location && g.location) job.location = g.location;
        if ((job.description || '').length < 200 && g.description) job.description = g.description;
        if (!job.salaryText && g.salaryText) job.salaryText = g.salaryText;
      } catch (e) { /* offline: keep what we have */ }
    }
    if (bad(job.title)) job.title = '';
    if (id) job.url = `https://www.linkedin.com/jobs/view/${id}/`;
  }
  // Returns the job, or null when the page has no single open job
  async function extractJob(originEl) {
    const site = E.siteFor(location.hostname);
    const scope = findScope(originEl, site);
    const needFetch = ['reed', 'totaljobs', 'cvlibrary'].includes(site.name) && !isJobPage(site);
    // Sites with strict bot protection: read the open drawer or the ad seen just before, never fetch
    if (needFetch && site.noFetch) {
      if (scope) return E.parse(scope, document, site, location.href, { useLd: false, fallbackText: E.blockText(scope) });
      const prev = await E.recentJob(location.hostname).catch(() => null);
      const link = originEl && findJobLink(originEl, null, site);
      // Apply pressed on a result card: the card is the job, unless it is the ad seen just before
      if (link && !(prev && prev.url && S.normUrl(prev.url) === S.normUrl(link))) {
        let card = originEl;
        for (let i = 0; card && i < 8 && !(card.querySelector && card.querySelector('a[href]') && txt(card).length > 80); i++) card = card.parentElement;
        const text = card ? E.blockText(card) : '';
        const title = (text.split('\n').find(l => l.trim().length > 3) || '').trim();
        return { title, company: (E.linesAfterTitle(text, title)[0] || ''), location: '', description: text, url: S.cleanUrl(link), platform: S.platformFromUrl(link) };
      }
      return prev;
    }
    if (needFetch) {
      const link = paneJobLink(originEl, site) || findJobLink(originEl, scope, site);
      if (link) {
        const key = S.cleanUrl(link);
        // A failed fetch is remembered for 10 minutes: the page changes often, and retrying on
        // every change would hammer a site that is already refusing (Totaljobs 'Access Denied')
        if (!fetchCache.has(key)) fetchCache.set(key, E.fetchAndParse(link, link).catch(e => { setTimeout(() => fetchCache.delete(key), 10 * 60e3); throw e; }));
        try { return await fetchCache.get(key); } catch (e) { console.warn('[Job Tracker] fetch', e); }
      }
      if (!scope) return null;
    }
    // Indeed sometimes shows the job inside a same-site iframe
    if (site.frame && window.top === window && (!scope || !(scope.innerText || '').trim() || (scope.innerText || '').length < 300)) {
      const fr = [...document.querySelectorAll(site.frame)].find(f => { try { return f.contentDocument && f.contentDocument.body; } catch (e) { return false; } });
      if (fr) {
        const d = fr.contentDocument;
        const j = E.parse(d, d, site, fr.contentWindow.location.href || fr.src, { useLd: true });
        if (j.description && j.description.length > 200) return j;
      }
    }
    const rootEl = scope || document;
    const job = E.parse(rootEl, document, site, location.href, { useLd: !scope || site.ldFirst, fallbackText: scope ? E.blockText(scope) : '' });
    if (site.name === 'linkedin') await fixLinkedIn(job);
    if (site.name === 'indeed') fixFromCard(job, site);
    if (!job.description || job.description.length < 200) {
      // Last resort: the largest block of text
      let best = '', len = 0;
      document.querySelectorAll('main section, main div, article, [class*="description"], [id*="description"]').forEach(el => {
        const t = el.innerText || '';
        if (t.length > len && t.length < 20000 && el.querySelectorAll('a').length < 40) { best = t; len = t.length; }
      });
      const Q = globalThis.JT_Quality;
      const usable = t => !Q || (!Q.looksLikeResultsList(t) && !Q.looksLikeApplicationForm(t));
      if (best.length > (job.description || '').length && usable(best)) job.description = best.slice(0, 15000);
    }
    return job;
  }

  // Text near the job header: 'Reposted 2 weeks ago · Over 100 people clicked apply'
  const TOP_CARD = '.job-details-jobs-unified-top-card__tertiary-description-container, .job-details-jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__subtitle-primary-grouping, .jobs-unified-top-card, .job-details-jobs-unified-top-card__container--two-pane, [data-testid="jobsearch-JobInfoHeader-title"] ~ div, .jobsearch-JobMetadataFooter, [data-testid="myJobsStateDate"], .job-header, [class*="jobHeader" i], [class*="job-header" i]';
  function postingText(originEl, job) {
    const parts = [];
    document.querySelectorAll(TOP_CARD).forEach(el => { if (parts.length < 6) parts.push(txt(el).slice(0, 600)); });
    const scope = findScope(originEl, E.siteFor(location.hostname));
    if (scope) parts.push(txt(scope).slice(0, 4000));
    if (job.headText) parts.push(job.headText);
    return parts.join(' · ');
  }
  function postingFor(originEl, job) {
    if (!I) return null;
    const m = I.postingMeta(postingText(originEl, job));
    let daysAgo = m.postedDaysAgo;
    const ld = job.datePosted && new Date(job.datePosted);
    if (daysAgo == null && ld && !isNaN(ld) && ld <= new Date()) daysAgo = Math.floor((Date.now() - ld) / 864e5);
    if (daysAgo == null && m.applicants == null) return null;
    return { daysAgo, reposted: m.reposted, applicants: m.applicants, applicantsText: m.applicantsText, seenAt: new Date().toISOString() };
  }

  async function buildRecord(originEl, how) {
    let job = await extractJob(originEl);
    if (!job) return null;
    const Q = globalThis.JT_Quality;
    // An application form instead of an ad: use the ad opened on this site in the last 45 minutes
    if (Q && (Q.looksLikeApplicationForm(job.description || '') || ((!job.title || Q.isJunkTitle(job.title)) && /apply|application/i.test(location.pathname)))) {
      const prev = await E.recentJob(location.hostname).catch(() => null);
      if (prev) job = { ...job, ...prev, contacts: E.mergeContacts(prev.contacts || [], job.contacts || []) };
    }
    // A search heading or form title instead of the job title: look for the real one in the text
    if (Q && (!job.title || Q.isJunkTitle(job.title))) {
      const raw = job.description || '';
      const h = (Q.looksLikeApplicationForm(raw) && Q.headerFromForm(raw)) || Q.recoverHeader(Q.cleanDescription(raw).text) || Q.recoverHeader(raw);
      if (h && h.title) { job.title = h.title; if (h.company && !job.company) job.company = h.company; }
    }
    const profile = await S.getProfile();
    const an = A.analyze(job, profile);
    const pageContacts = E.contactsFromDom(document);
    let atsMatch = null, cvLabel = '';
    try {
      const { cvs } = await S.get('cvs');
      const cv = cvs && cvs[an.track];
      if (cv && cv.name) cvLabel = cv.name + (cv.at ? ' (' + new Date(cv.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ')' : '');
      const skills = an.track === 'intern' ? profile.intern.skills : profile.skills;
      if (cv && cv.text && globalThis.JT_CV) atsMatch = JT_CV.jobMatch(cv.text, job, skills);
    } catch (e) { /* no CV loaded */ }
    // A CV made on the Tailor CV page for this job in the last 30 days
    let tailored = null;
    try {
      const { tailoredCvs = [] } = await S.get('tailoredCvs');
      const key = job.url ? S.normUrl(job.url) : '';
      tailored = key && tailoredCvs.slice().reverse().find(t => t.urlKey === key && Date.now() - Date.parse(t.at) < 30 * 864e5);
    } catch (e) { /* nothing tailored */ }
    return {
      track: an.track, placement: an.placement, atsMatch,
      contacts: E.mergeContacts(job.contacts || [], pageContacts),
      notes: an.notes, benefits: an.benefits,
      title: job.title, company: job.company, location: job.location, url: job.url, platform: job.platform,
      description: an.description || job.description, category: an.category, workTypes: an.workTypes,
      salaryText: (an.salary && an.salary.text) || job.salaryText || '', salary: an.salary,
      tools: an.chance.tools, details: an.details, chance: an.chance,
      posting: postingFor(originEl, job),
      reqs: I ? I.requirements(an.description || job.description) : null,
      apply: {
        method: I && how ? I.methodFromButton(how.text, job.platform, how.yes) : 'unknown',
        button: how && how.text ? how.text.slice(0, 40) : '',
        cover: (profile.applyDefaults && profile.applyDefaults.cover) || 'none',
        cv: tailored && tailored.file ? tailored.file : cvLabel,
        ...(tailored && tailored.file ? { cvTailored: true } : {}),
        ...(tailored && tailored.cover ? { cover: 'tailored' } : {}),
      },
    };
  }

  // ---------- Panel (Shadow DOM) ----------
  let host = null, shadow = null;
  const CSS = `
  :host{all:initial}
  .jt{position:fixed;top:16px;right:16px;z-index:2147483646;width:360px;max-height:calc(100vh - 32px);overflow:auto;
    background:#fbfcfd;color:#1c2733;border:1px solid #cfd8e1;border-radius:10px;box-shadow:0 12px 32px rgba(20,40,60,.22);
    font:13px/1.45 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif}
  .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#1d3b53;color:#fff;border-radius:9px 9px 0 0}
  .hd b{font-size:13px;font-weight:600;flex:1}
  .tk{font:600 11px/1 "Cascadia Mono",Consolas,monospace;background:#2f5877;padding:4px 6px;border-radius:4px}
  .x{background:none;border:0;color:#fff;font-size:18px;cursor:pointer;line-height:1;padding:0 4px}
  .bd{padding:12px}
  label{display:block;font-size:11px;color:#5a6b7d;margin:8px 0 3px}
  input,select,textarea{width:100%;box-sizing:border-box;border:1px solid #cfd8e1;border-radius:6px;padding:6px 8px;font:inherit;color:inherit;background:#fff}
  input:focus,select:focus,textarea:focus{outline:2px solid #2f7fb5;outline-offset:0;border-color:#2f7fb5}
  textarea{resize:vertical;min-height:44px}
  .row{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .chips{display:flex;flex-wrap:wrap;gap:4px}
  .chip{border:1px solid #cfd8e1;border-radius:12px;padding:2px 8px;font-size:11px;cursor:pointer;background:#fff;user-select:none}
  .chip.on{background:#1d3b53;color:#fff;border-color:#1d3b53}
  .score{display:flex;align-items:center;gap:10px;margin:4px 0 2px;padding:8px 10px;border-radius:8px;background:#eef3f7}
  .score .n{font:700 22px/1 "Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums}
  .tools{margin-top:6px;display:flex;flex-wrap:wrap;gap:4px}
  .t{font-size:11px;padding:1px 7px;border-radius:10px}
  .t.s{background:#dcefe3;color:#1d6b40}.t.b{background:#fbeccc;color:#7a5510}.t.m{background:#f7dcd9;color:#8f2f26}
  .ft{display:flex;gap:8px;padding:10px 12px;border-top:1px solid #e3e9ef;position:sticky;bottom:0;background:#fbfcfd}
  button.p{flex:1;background:#1f6fa8;color:#fff;border:0;border-radius:6px;padding:8px;font-weight:600;font-size:13px;line-height:1;cursor:pointer}
  button.s{background:#fff;color:#8f2f26;border:1px solid #e0b8b3;border-radius:6px;padding:8px 10px;font:inherit;cursor:pointer}
  button:focus-visible{outline:2px solid #2f7fb5;outline-offset:2px}
  .note{font-size:11px;color:#5a6b7d;margin-top:6px}
  .ap{margin:8px 0 2px;border:1px solid #d6dee6;border-radius:8px;padding:6px 8px;background:#fff}
  .ap .v{font-weight:600;font-size:12.5px;margin-bottom:3px}
  .ap ul{list-style:none;margin:0;padding:0;font-size:11.5px}
  .ap li{display:flex;gap:6px;padding:1px 0}
  .ap li i{font-style:normal;flex:none;width:14px;text-align:center}
  .trk{display:inline-block;font-size:10.5px;font-weight:600;background:#efe6fb;color:#4b2a8a;border-radius:8px;padding:2px 7px;margin-left:6px;vertical-align:middle}
  .badge{position:fixed;right:18px;bottom:18px;z-index:2147483645;display:flex;align-items:center;gap:8px;cursor:pointer;
    background:#fbfcfd;color:#1c2733;border:1px solid #cfd8e1;border-radius:22px;padding:6px 12px 6px 6px;
    box-shadow:0 6px 18px rgba(20,40,60,.18);font:600 13px/1 "Segoe UI",system-ui,sans-serif}
  .badge:hover{border-color:#8fa9bf}
  .badge .pc{color:#fff;border-radius:16px;padding:6px 9px;font-variant-numeric:tabular-nums}
  .badge .hide{border:0;background:none;color:#8a96a3;font-size:15px;cursor:pointer;padding:0 0 0 2px;line-height:1}
  .reasons{list-style:none;margin:8px 0 0;padding:0;font-size:12px}
  .reasons li{display:flex;justify-content:space-between;gap:8px;padding:2px 0}
  .reasons b{font-variant-numeric:tabular-nums;white-space:nowrap}
  .det{margin:4px 0 0;padding-left:16px;font-size:12px}
  .det li{margin:2px 0}
  h4{font-size:12px;color:#5a6b7d;margin:12px 0 4px;font-weight:600}
  .toast{position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#1d3b53;color:#fff;padding:10px 14px;border-radius:8px;
    font:13px/1.4 "Segoe UI",system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:320px}
  .toast a{color:#9fd3ff;cursor:pointer;text-decoration:underline;margin-left:6px}
  `;

  function ensureHost() {
    if (host && document.documentElement.contains(host)) return;
    host = document.createElement('div');
    host.id = 'job-tracker-host';
    shadow = host.attachShadow({ mode: 'open' });
    if (globalThis.JT_I18n) JT_I18n.watch(shadow);
    shadow.innerHTML = `<style>${CSS}</style><div id="root"></div>`;
    document.documentElement.appendChild(host);
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function toast(msg, linkText, onLink, ms = 4500) {
    ensureHost();
    const root = shadow.getElementById('root');
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = esc(msg) + (linkText ? `<a>${esc(linkText)}</a>` : '');
    if (linkText) t.querySelector('a').onclick = onLink;
    root.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  function scoreColor(n) { return n >= 70 ? '#23905a' : n >= 50 ? '#b47a12' : '#c0463b'; }
  // Colour by verdict, not by the number: a 70% job you are ruled out of is red
  const VCOL = { apply: '#23905a', tailor: '#2f7fb5', ask: '#b47a12', skip: '#c0463b', incomplete: '#7a8794' };
  const vColor = c => (c && c.verdict ? VCOL[c.verdict] : scoreColor((c && c.score) || 0));
  function verdictHtml(c, sub) {
    const d = A.display ? A.display(c) : { text: c.score + '%', label: c.label, hint: '' };
    const g = (c && c.gates) || { blocks: [], asks: [] };
    const q = c && c.quality && !c.quality.ok ? c.quality.issues.filter(i => i.hard) : [];
    const conf = c && c.verdict !== 'incomplete' && c.confidence ? { high: 'confident', medium: 'fairly sure', low: 'rough guess' }[c.confidence] : '';
    return `<div class="score"><span class="n" style="color:${vColor(c)}">${esc(d.text)}</span><div><b style="color:${vColor(c)}">${esc(d.label)}</b>${conf ? ` <span class="note" style="margin:0">· ${conf}</span>` : ''}<div class="note" style="margin:0">${esc(sub || d.hint || '')}</div></div></div>
      ${q.length || g.blocks.length || g.asks.length ? `<div class="ap"><ul>${q.map(i => `<li><i style="color:#7a8794">?</i><span>${esc(i.text)}</span></li>`).join('')}${g.blocks.map(b => `<li><i style="color:#c0463b">✕</i><span>${esc(b.text)}</span></li>`).join('')}${g.asks.map(b => `<li><i style="color:#b47a12">!</i><span>${esc(b.text)}</span></li>`).join('')}</ul></div>` : ''}`;
  }

  function showPanel(app, { isNew }) {
    ensureHost();
    const root = shadow.getElementById('root');
    root.querySelector('.jt') && root.querySelector('.jt').remove();
    const c = app.chance || { score: 0, label: '—', matched: [], basic: [], missing: [] };
    const opt = (list, cur) => list.map(v => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
    const stOpt = A.STATUSES.map(s => `<option value="${s.id}" ${s.id === app.status ? 'selected' : ''}>${esc(s.label)}</option>`).join('');
    const platforms = S.PLATFORMS.includes(app.platform) ? S.PLATFORMS : [app.platform].concat(S.PLATFORMS);
    const box = document.createElement('div');
    box.className = 'jt';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Application saved to Job Tracker');
    box.innerHTML = `
      <div class="hd"><span class="tk">${esc(app.ticket)}</span><b>${isNew ? 'Application saved' : 'Already in your tracker'}${app.track === 'intern' ? '<span class="trk">Internship</span>' : ''}</b><button class="x" title="Close" aria-label="Close">×</button></div>
      <div class="bd">
        ${verdictHtml(c)}
        ${isNew && c.verdict === 'skip' ? `<div class="ap" style="border-color:#8f2f26;background:#fdf1f0"><div class="v" style="color:#8f2f26">This job was marked Skip</div><div style="font-size:12px">If you only opened the form, press <b>Undo</b>. If you sent it, write in Notes why it was worth it: it helps check whether the verdicts are right.</div></div>` : ''}
        <div class="tools">${c.matched.map(t => `<span class="t s">${esc(t)}</span>`).join('')}${c.basic.map(t => `<span class="t b">${esc(t)}</span>`).join('')}${c.missing.map(t => `<span class="t m">${esc(t)}</span>`).join('')}</div>
        ${placementHtml(app.placement, true)}
        ${atsHtml(app.atsMatch)}
        <label>Application type</label><select id="track"><option value="job" ${app.track !== 'intern' ? 'selected' : ''}>Job</option><option value="intern" ${app.track === 'intern' ? 'selected' : ''}>Internship / placement</option></select>
        <label>Job title</label><input id="title" value="${esc(app.title)}">
        <div class="row"><div><label>Company</label><input id="company" value="${esc(app.company)}"></div>
          <div><label>Location</label><input id="location" value="${esc(app.location)}"></div></div>
        <div class="row"><div><label>Source</label><select id="platform">${opt(platforms, app.platform)}</select></div>
          <div><label>Status</label><select id="status">${stOpt}</select></div></div>
        ${I ? `<div class="row"><div><label>How you applied</label><select id="method">${I.METHODS.map(m => `<option value="${m.id}" ${m.id === ((app.apply && app.apply.method) || 'unknown') ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div>
          <div><label>Cover letter</label><select id="cover">${I.COVERS.map(m => `<option value="${m.id}" ${m.id === ((app.apply && app.apply.cover) || 'unknown') ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div></div>
        <div class="note">${esc(postingLine(app))}</div>` : ''}
        <label style="display:flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" id="cvTailored" style="width:auto;margin:0" ${app.apply && app.apply.cvTailored ? 'checked' : ''}> I changed my CV for this job</label>
        <label>Role type</label><select id="category">${opt(A.CATEGORY_NAMES, app.category)}</select>
        <label>Work type</label><div class="chips" id="wt">${A.WORK_TYPES.map(w => `<span class="chip ${app.workTypes.includes(w) ? 'on' : ''}" data-v="${esc(w)}" role="checkbox" tabindex="0" aria-checked="${app.workTypes.includes(w)}">${esc(w)}</span>`).join('')}</div>
        <label>Salary</label><input id="salaryText" value="${esc(app.salaryText)}" placeholder="Not listed. Add it if you find out">
        ${(app.benefits || []).length ? `<label>Benefits</label><ul class="det">${app.benefits.slice(0, 8).map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
        <label>Notes (key points from the ad; add your own)</label><textarea id="notes" rows="6" placeholder="Recruiter contact, what to prepare…">${esc(app.notes)}</textarea>
        <div class="note">Check the fields: job sites change their layout, so something may be off. The full description and key details are in the dashboard.</div>
      </div>
      <div class="ft"><button class="p" id="save">Save changes</button><button class="s" id="undo">${isNew ? 'Undo' : 'Delete'}</button></div>`;
    root.appendChild(box);
    const $ = id => box.querySelector('#' + id);
    box.querySelector('.x').onclick = () => box.remove();
    box.querySelectorAll('.chip').forEach(ch => {
      const toggle = () => { ch.classList.toggle('on'); ch.setAttribute('aria-checked', ch.classList.contains('on')); };
      ch.onclick = toggle;
      ch.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } };
    });
    $('save').onclick = async () => {
      const salaryText = $('salaryText').value.trim();
      const track = $('track').value;
      let re = {};
      if (track !== (app.track || 'job')) {
        const an = A.analyze({ ...app, title: $('title').value.trim(), location: $('location').value.trim(), track, category: '' }, await S.getProfile());
        re = { chance: an.chance, placement: an.placement, tools: an.chance.tools };
      }
      await S.updateApp(app.id, { track, ...re,
        title: $('title').value.trim(), company: $('company').value.trim(), location: $('location').value.trim(),
        platform: $('platform').value, status: $('status').value, category: $('category').value,
        workTypes: [...box.querySelectorAll('.chip.on')].map(x => x.dataset.v),
        salaryText, salary: A.parseSalary(salaryText) || (salaryText ? { text: salaryText } : null),
        notes: $('notes').value,
        ...(I ? { apply: { ...(app.apply || {}), method: $('method').value, cover: $('cover').value, cvTailored: $('cvTailored').checked } } : { apply: { ...(app.apply || {}), cvTailored: $('cvTailored').checked } }),
      });
      box.remove();
      toast('Saved', 'Open dashboard', openDashboard, 3000);
    };
    $('undo').onclick = async () => {
      await S.deleteApp(app.id);
      box.remove();
      toast('Removed from your tracker', null, null, 2500);
    };
  }

  function openDashboard() { chrome.runtime.sendMessage({ type: 'openDashboard' }); }
  function postingLine(app) {
    const p = app.posting || {}, out = [];
    if (p.daysAgo != null) out.push((p.reposted ? 'Reposted ' : 'Ad posted ') + (p.daysAgo === 0 ? 'today' : p.daysAgo + ' day' + (p.daysAgo === 1 ? '' : 's') + ' ago'));
    if (p.applicants != null) out.push(p.applicantsText || p.applicants + ' applicants');
    if (app.apply && app.apply.cv) out.push('CV: ' + app.apply.cv);
    return out.length ? out.join(' · ') : 'Ad age and applicant count not shown on this page';
  }

  // ---------- Fit before applying ----------
  const reasonsHtml = c => `<ul class="reasons">${(c.reasons || []).map(r => `<li><span>${esc(r.text)}</span><b style="color:${r.delta == null ? '#5a6b7d' : r.delta > 0 ? '#23905a' : r.delta < 0 ? '#c0463b' : '#5a6b7d'}">${r.delta == null ? 'base' : r.delta > 0 ? '+' + r.delta : r.delta === 0 ? 'tip' : r.delta}</b></li>`).join('')}</ul>`;
  const toolsHtml = c => `<div class="tools">${c.matched.map(t => `<span class="t s">${esc(t)}</span>`).join('')}${c.basic.map(t => `<span class="t b">${esc(t)}</span>`).join('')}${c.missing.map(t => `<span class="t m">${esc(t)}</span>`).join('')}</div>`;

  const PL_ICON = { ok: ['✓', '#23905a'], warn: ['!', '#b47a12'], fail: ['✕', '#c0463b'], unknown: ['?', '#7a8794'], info: ['i', '#1f6fa8'] };
  const PL_HEAD = { ok: ['Fits your placement rules', '#1d6b40'], warn: ['Placement rules: check with the employer', '#7a5510'], unknown: ['Placement rules: the ad does not say, ask', '#5a6b7d'], fail: ['Breaks your placement rules', '#8f2f26'] };
  const placementHtml = (pl, compact) => {
    if (!pl) return '';
    const items = compact ? pl.items.filter(i => i.state !== 'ok') : pl.items;
    return `<div class="ap"><div class="v" style="color:${PL_HEAD[pl.verdict][1]}">${PL_HEAD[pl.verdict][0]}</div><ul>${items.map(i => `<li title="${esc(i.label)}"><i style="color:${PL_ICON[i.state][1]}">${PL_ICON[i.state][0]}</i><span><b>${esc(i.label.replace(/\s*\(.*\)/, ''))}:</b> ${esc(i.text)}</span></li>`).join('')}</ul></div>`;
  };
  const atsHtml = m => m ? `<div class="note" style="margin-top:6px"><b>ATS match with your CV: ${m.score}%</b>${m.addable.length ? `. You have these but your CV doesn't say so: ${m.addable.map(esc).join(', ')}` : ''}${m.missing.length ? `. Not in your CV or skills: ${m.missing.slice(0, 5).map(esc).join(', ')}` : ''}</div>` : '';
  const plMark = pl => pl ? ({ ok: ' · rules ✓', warn: ' · rules !', unknown: ' · rules ?', fail: ' · rules ✕' })[pl.verdict] : '';

  let previewSig = '', previewRec = null, previewHidden = false;

  function looksLikeJobPage(rec) {
    if (!(rec && rec.title && rec.title.length > 3 && (rec.description || '').length > 300)) return false;
    const issues = (rec.chance && rec.chance.quality && rec.chance.quality.issues) || [];
    return !issues.some(i => ['junk-title', 'results-page', 'form-page', 'no-title'].includes(i.code));
  }

  // What to do with this job before pressing Apply, and how many you have sent today.
  // Ten careful applications beat forty identical ones: the counter is a nudge, nothing is blocked.
  function adviceHtml(c, day, profile) {
    const limit = (profile && profile.dailyLimit) || 5;
    const v = c && c.verdict;
    const box = (col, bg, head, body) => `<div class="ap" style="border-color:${col};background:${bg}"><div class="v" style="color:${col}">${head}</div><div style="font-size:12px">${body}</div></div>`;
    let out = '';
    if (v === 'skip') out += box('#8f2f26', '#fdf1f0', 'Better not to apply', 'Something above rules you out, so the CV screen will most likely say no. Spend the time on a Tailor CV or Apply job instead.');
    else if (v === 'tailor') out += box('#1f5f8a', '#eef6fb', 'Tailor the CV first', 'Press <b>Tailor CV</b> below: your CV reordered for this ad, as a Word or PDF file. The application is marked “CV tailored” when you apply.');
    else if (v === 'ask') out += box('#7a5510', '#fff8ec', 'Check the open questions first', 'Ask the recruiter or look them up before you send the CV: a quick message often gets a faster answer than the form.');
    if (day) {
      const over = day.n >= limit;
      out += `<div class="note" style="margin:6px 0 0;${over ? 'color:#8f2f26;font-weight:600' : ''}">Today: ${day.n} sent${day.tailored ? `, ${day.tailored} with a tailored CV` : ''}${day.skip ? `, ${day.skip} to Skip jobs` : ''} · your daily target is ${limit} careful ones${over ? '. Target reached: follow up on older ones instead' : ''}</div>`;
    }
    return out;
  }

  const fmtDay = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
  const WHY = { ref: 'same job reference', text: 'same ad text', title: 'same title and company' };
  async function showPreviewPanel(rec, existing, elsewhere) {
    ensureHost();
    const root = shadow.getElementById('root');
    root.querySelector('.jt') && root.querySelector('.jt').remove();
    const c = rec.chance;
    let dayHtml = '';
    try { if (!existing) dayHtml = adviceHtml(c, I ? I.today(await S.getApps()) : null, await S.getProfile()); } catch (e) { /* the panel works without it */ }
    const box = document.createElement('div');
    box.className = 'jt';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Fit for this job');
    box.innerHTML = `
      <div class="hd">${existing ? `<span class="tk">${esc(existing.ticket)}</span>` : ''}<b>${existing ? 'In your tracker · ' + esc(A.statusLabel(existing.status)) : 'Fit before you apply'}</b><button class="x" aria-label="Close">×</button></div>
      <div class="bd">
        ${elsewhere ? `<div class="ap" style="border-color:#b47a12;background:#fff8ec"><div class="v" style="color:#7a5510">You already applied for this job</div><div style="font-size:12px">${esc(existing.ticket)} · via ${esc(existing.platform || 'another site')}${existing.appliedAt ? ' on ' + esc(fmtDay(existing.appliedAt)) : ''} · ${esc(A.statusLabel(existing.status))}<br><span class="note" style="margin:0">Matched by ${esc(WHY[elsewhere.why])}. Applying again through another site usually reaches the same recruiter twice.</span></div></div>` : ''}
        <div style="font-weight:600;margin-bottom:6px">${esc(rec.title)}${rec.company ? ' — ' + esc(rec.company) : ''}${rec.track === 'intern' ? '<span class="trk">Internship</span>' : ''}</div>
        ${verdictHtml(c, [rec.location, rec.salaryText].filter(Boolean).join(' · '))}
        ${dayHtml}
        ${reasonsHtml(c)}
        ${placementHtml(rec.placement)}
        ${atsHtml(rec.atsMatch)}
        <h4>Tools in this ad</h4>
        ${c.tools.length ? toolsHtml(c) : '<div class="note">None found in the description.</div>'}
        ${c.missing.length ? `<div class="note">Worth preparing: ${c.missing.map(esc).join(', ')}.</div>` : ''}
        ${(rec.benefits || []).length ? `<h4>Benefits</h4><ul class="det">${rec.benefits.slice(0, 6).map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
        ${(rec.details || []).length ? `<h4>Key details</h4><ul class="det">${rec.details.slice(0, 7).map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
        <div class="note">The application is saved automatically when you press Apply. <a id="wrong" style="color:#1f6fa8;cursor:pointer;text-decoration:underline">Wrong verdict?</a></div>
        <div id="fb" hidden style="margin-top:8px;border:1px solid #d6dee6;border-radius:8px;padding:8px;background:#fff">
          <label style="margin-top:0">What should it be?</label>
          <select id="fbV"><option value="apply">Apply</option><option value="tailor">Tailor CV</option><option value="ask">Check first</option><option value="skip">Skip</option><option value="notjob">Not a job / not IT</option></select>
          <label>Why (optional)</label><input id="fbN" placeholder="e.g. needs a car, too far, admin role">
          <div style="display:flex;gap:6px;margin-top:8px"><button class="p" id="fbSave" style="flex:none;padding:6px 12px">Save</button></div>
        </div>
      </div>
      <div class="ft"><button class="p" id="tailor" title="Your CV reordered for this ad, and a cover letter, as Word or PDF files">Tailor CV + letter</button><button class="s" id="close">Got it</button><button class="s" id="hide" style="color:#5a6b7d;border-color:#cfd8e1">Hide</button></div>`;
    root.appendChild(box);
    box.querySelector('.x').onclick = () => box.remove();
    box.querySelector('#close').onclick = () => box.remove();
    box.querySelector('#tailor').onclick = () => {
      chrome.runtime.sendMessage({ type: 'openTailor', job: { title: rec.title, company: rec.company, location: rec.location, url: rec.url || location.href, platform: rec.platform, track: rec.track, description: rec.description } });
    };
    box.querySelector('#hide').onclick = () => { previewHidden = true; box.remove(); removeBadge(); };
    // A wrong verdict is kept with the ad text, so it can become a test for the next version
    box.querySelector('#wrong').onclick = () => { const f = box.querySelector('#fb'); f.hidden = !f.hidden; };
    box.querySelector('#fbSave').onclick = async () => {
      const { verdictFeedback = [] } = await S.get('verdictFeedback');
      verdictFeedback.push({
        at: new Date().toISOString(), version: chrome.runtime.getManifest().version, url: rec.url, title: rec.title, company: rec.company, location: rec.location,
        salaryText: rec.salaryText, verdict: c.verdict, score: c.score, expected: box.querySelector('#fbV').value, note: box.querySelector('#fbN').value.trim(),
        description: String(rec.description || '').slice(0, 8000),
      });
      await S.set({ verdictFeedback: verdictFeedback.slice(-200) });
      box.querySelector('#fb').innerHTML = '<div class="note" style="margin:0">Saved. Download the list from Data → Wrong verdicts and send it over.</div>';
    };
  }

  function removeBadge() { if (shadow) { const b = shadow.getElementById('root').querySelector('.badge'); if (b) b.remove(); } }

  async function refreshPreview(force) {
    if (window.top !== window) return; // no badge inside iframes: the top page shows it
    try {
      const profile = await S.getProfile();
      if (!force && (profile.showPreview === false || previewHidden)) { removeBadge(); return; }
      const rec = await buildRecord();
      if (!looksLikeJobPage(rec)) { removeBadge(); previewSig = ''; return force ? null : undefined; }
      E.rememberJob(location.hostname, rec);
      const sig = rec.title + '|' + rec.company + '|' + Math.round(rec.description.length / 200);
      let existing = await S.findByUrl(rec.url), elsewhere = null;
      if (!existing) { const s = await S.findSameJob(rec); if (s) { existing = s.app; elsewhere = s; } }
      if (sig === previewSig && !force) return;
      previewSig = sig; previewRec = rec;
      ensureHost();
      const root = shadow.getElementById('root');
      removeBadge();
      const c = rec.chance;
      const b = document.createElement('div');
      b.className = 'badge';
      b.setAttribute('role', 'button');
      b.setAttribute('tabindex', '0');
      b.title = 'Why this score';
      const d = A.display(c);
      b.innerHTML = `<span class="pc" style="background:${vColor(c)}">${esc(d.text)}</span><span>${existing ? (elsewhere ? 'Already applied via ' + esc(existing.platform || 'another site') : esc(A.statusLabel(existing.status))) : esc(d.label) + (rec.track === 'intern' ? ' · internship' : '') + plMark(rec.placement)}</span><button class="hide" aria-label="Hide">×</button>`;
      b.onclick = e => { if (e.target.closest('.hide')) { previewHidden = true; b.remove(); return; } showPreviewPanel(previewRec, existing, elsewhere); };
      b.onkeydown = e => { if (e.key === 'Enter') showPreviewPanel(previewRec, existing, elsewhere); };
      root.appendChild(b);
      if (force) showPreviewPanel(rec, existing, elsewhere);
    } catch (e) {
      if (!String(e).includes('Extension context invalidated')) console.warn('[Job Tracker]', e);
    }
  }

  // Watch for job changes (LinkedIn and Indeed switch jobs without reloading the page)
  let lastUrl = location.href, previewTimer = null;
  const schedulePreview = (ms = 900) => { clearTimeout(previewTimer); previewTimer = setTimeout(() => refreshPreview(false), ms); };
  new MutationObserver(() => {
    if (location.href !== lastUrl) { lastUrl = location.href; previewHidden = false; previewSig = ''; schedulePreview(1200); }
    else schedulePreview(1500);
  }).observe(document.documentElement, { childList: true, subtree: true });
  schedulePreview(1200);
  // Indeed's job iframe changes its URL without changing the main page
  new MutationObserver(() => { previewSig = ''; schedulePreview(1500); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['src'], subtree: true });
  document.addEventListener('load', e => { if (e.target && e.target.tagName === 'IFRAME') { previewSig = ''; schedulePreview(800); } }, true);

  let busy = false;
  async function captureApplication(source, originEl, how) {
    if (busy) return;
    busy = true;
    try {
      const rec = await buildRecord(originEl, how);
      if (!rec) { toast('Couldn\'t find a job on this page', 'Add by hand', openDashboard, 6000); return; }
      const issues = ((rec.chance && rec.chance.quality && rec.chance.quality.issues) || []).map(i => i.code);
      // An application form or a page without a real title belongs to the job saved from its ad;
      // a real ad with a new link is saved (Re-check flags it if it repeats an older one)
      const notAnAd = issues.some(c => ['form-page', 'junk-title', 'no-title', 'results-page'].includes(c));
      let existing = (await S.findByUrl(rec.url)) || (notAnAd ? await S.findSimilar(rec.title, rec.company) : null);
      let elsewhere = null;
      if (!existing && !notAnAd) { elsewhere = await S.findSameJob(rec); if (elsewhere) existing = elsewhere.app; }
      if (!existing && (issues.includes('results-page') || issues.includes('junk-title') || issues.includes('no-title'))) {
        toast('This looks like a list of jobs, not one ad: open the job itself and press Apply there', 'Add by hand', openDashboard, 7000);
        return;
      }
      if (existing) {
        if (source === 'manual') showPanel(existing, { isNew: false });
        else toast(elsewhere ? `You already applied for this job via ${existing.platform || 'another site'}: ${existing.ticket} · ${A.statusLabel(existing.status)}` : `Already in your tracker: ${existing.ticket} · ${A.statusLabel(existing.status)}`, 'Show', () => showPanel(existing, { isNew: false }), 8000);
        return;
      }
      const app = await S.addApp(rec);
      showPanel(app, { isNew: true });
      previewSig = '';
      setTimeout(() => refreshPreview(false), 500);
    } catch (e) {
      if (String(e).includes('Extension context invalidated')) toast('Job Tracker was updated. Reload the page.');
      else console.warn('[Job Tracker]', e);
    } finally {
      setTimeout(() => { busy = false; }, 1500);
    }
  }

  // ---------- Catching the Apply button ----------
  // The Russian and Ukrainian phrases match job sites shown in those languages.
  const APPLY_RE = /^(easy apply|apply|apply now|quick apply|apply on (the )?company (site|website)|apply on employer site|continue to apply|continue applying|apply externally|apply for (this )?job|apply with (indeed|cv)|submit application|send application|подать заявку|откликнуться|податися|податись)\b/i;
  const NOT_RE = /(filter|applied|already|save|alert|show results|sign in|clear)/i;

  const APPLY_ATTR = '.jobs-apply-button, [data-live-test-job-apply-button], [data-control-name*="apply" i], [id*="applyButton" i], [id^="jobsearch-ApplyButton"], [data-testid*="apply-button" i], [data-testid*="applyButton" i], [data-qa*="apply" i], [data-at*="apply-button" i], [class*="apply-button" i], [class*="applyButton" i]';

  // After you return from a company site, LinkedIn asks 'Did you apply?'. 'Yes' counts as applying too
  function isDidApplyYes(el) {
    const inner = ((el.innerText || '') + ' ' + (el.getAttribute('aria-label') || '')).trim();
    if (!/^(yes|да|так)\b/i.test(inner)) return false;
    const box = el.closest('[role="dialog"], [role="alertdialog"], .artdeco-modal, .jobs-post-apply-modal, [class*="modal" i], [class*="toast" i], [class*="banner" i]') || el.parentElement && el.parentElement.parentElement;
    return !!box && /did you (apply|finish applying)|applied\?|вы подали|ви подали/i.test(box.innerText || '');
  }

  function isApplyButton(el) {
    if (el.matches && el.matches(APPLY_ATTR) && !/applied|save|filter/i.test(el.innerText || '')) return true;
    const inner = ((el.innerText || el.value || '') + '').replace(/\s+/g, ' ').trim();
    const aria = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (inner.length > 60) return false;
    if (inner && NOT_RE.test(inner)) return false;
    return (inner && APPLY_RE.test(inner)) || (aria && APPLY_RE.test(aria) && !NOT_RE.test(aria.slice(0, 20)));
  }

  function findClickable(e) {
    const path = e.composedPath ? e.composedPath() : [e.target];
    for (const n of path) {
      if (!n || n.nodeType !== 1) continue;
      if (host && n === host) return null;
      if (n.matches && n.matches('button, a, [role="button"], [role="link"], input[type="submit"], ' + APPLY_ATTR)) return n;
    }
    return null;
  }

  let lastHit = 0;
  async function onPress(e) {
    if (e.type === 'auxclick' && e.button !== 1) return;
    const el = findClickable(e);
    if (!el) return;
    const apply = isApplyButton(el), yes = !apply && isDidApplyYes(el);
    if (!apply && !yes) return;
    if (Date.now() - lastHit < 1500) return;
    lastHit = Date.now();
    let auto = true;
    try { auto = (await S.getProfile()).autoDetect !== false; } catch (err) { return; }
    const text = ((el.innerText || el.value || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
    if (auto) captureApplication('click', el, { text, yes });
  }
  // pointerdown fires before the site opens a new tab or navigates away
  window.addEventListener('pointerdown', e => { if (e.button === 0 || e.button === 1) onPress(e); }, true);
  window.addEventListener('click', onPress, true);
  window.addEventListener('auxclick', onPress, true);
  window.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') onPress(e); }, true);

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg && msg.type === 'manualAdd') { captureApplication('manual'); reply({ ok: true }); }
    if (msg && msg.type === 'ping') reply({ ok: true });
    // The popup's job card: a short summary of the open job, without the page panel
    if (msg && msg.type === 'summary') {
      (async () => {
        const rec = await buildRecord();
        if (!looksLikeJobPage(rec)) return null;
        let existing = await S.findByUrl(rec.url), elsewhere = false;
        if (!existing) { const s = await S.findSameJob(rec); if (s) { existing = s.app; elsewhere = true; } }
        const c = rec.chance || {}, d = A.display(c);
        return {
          title: rec.title, company: rec.company, location: rec.location, salaryText: rec.salaryText, workTypes: rec.workTypes, track: rec.track,
          score: c.score, text: d.text, verdict: d.verdict, label: d.label, hint: d.hint, sure: d.sure,
          matched: (c.matched || []).concat(c.basic || []), missing: c.keyMissing && c.keyMissing.length ? c.keyMissing : (c.missing || []),
          blocks: ((c.gates && c.gates.blocks) || []).map(b => b.text || String(b)),
          daysAgo: rec.posting ? rec.posting.daysAgo : null,
          existing: existing ? { id: existing.id, status: existing.status, platform: existing.platform, elsewhere } : null,
        };
      })().then(r => reply({ ok: true, job: r }), e => reply({ ok: false, error: String(e) }));
      return true;
    }
    if (msg && msg.type === 'preview') {
      previewHidden = false;
      refreshPreview(true).then(r => { if (r === null) toast('No job description found on this page'); });
      reply({ ok: true });
    }
  });
})();

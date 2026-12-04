/* Job Tracker — cold outreach to employers nearby (market B).
 * Employers come from a ready list shipped with the app (OpenStreetMap, built by scripts/build-employers.js),
 * from a live OpenStreetMap refresh and from what you add. This file is pure: it builds the Overpass query,
 * turns its answer into employers, says how worth writing to each one is, who to write to today and who is
 * due a second email, and picks the best address and greeting from what a website shows.
 * The web app draws the map and sends nothing by itself. */
(function (root) {
  'use strict';
  const DAY = 864e5;

  // Label and base weight for part-time IT support
  const TYPES = {
    college: ['Колледж', 3], university: ['Университет', 3], school: ['Школа', 2.4], it: ['IT-компания', 2.6],
    computer: ['Ремонт и продажа ПК', 1.8], hospital: ['Больница', 1.6], council: ['Совет', 1.6], public: ['Госорган', 1.4],
    retail: ['Ритейл', 1.2], other: ['Другое', 1],
  };
  const PRIMARY = /\b(primary|infant|junior school|nursery|pre-?school|first school|kindergarten|montessori|playgroup)\b/i;
  // office=company is mostly law firms and estate agents: keep only names that sound like IT
  const ITNAME = /\b(I\.?T\.?|ICT|tech|technolog\w*|computer\w*|computing|software|digital|network\w*|cyber|cloud|data|systems|telecom\w*|comms|hosting|managed services|MSP|helpdesk|it support|web)\b/i;

  /** Two light queries instead of one heavy one: education first (what matters most), then the rest. */
  function overpassQueries(lat, lon, km) {
    const r = Math.round(Math.max(3, Math.min(50, km || 15)) * 1000);
    const a = `(around:${r},${lat},${lon})`;
    const q = body => `[out:json][timeout:25];(${body});out center tags 1500;`;
    return [
      { label: 'школы, колледжи и университеты', q: q(`nwr["amenity"~"^(school|college|university)$"]["name"]${a};`) },
      { label: 'IT-компании, больницы и советы', q: q(`nwr["office"~"^(it|telecommunication|company)$"]["name"]${a};nwr["shop"="computer"]["name"]${a};nwr["amenity"="hospital"]["name"]${a};nwr["office"="government"]["name"]${a};`) },
    ];
  }
  function overpassQuery(lat, lon, km) {
    const r = Math.round(Math.max(5, Math.min(60, km || 30)) * 1000);
    const a = `(around:${r},${lat},${lon})`;
    return `[out:json][timeout:180];(nwr["amenity"~"^(school|college|university|hospital)$"]["name"]${a};nwr["office"~"^(it|telecommunication|company|government|educational_institution)$"]["name"]${a};nwr["shop"~"^(computer|electronics)$"]["name"]${a};);out center tags;`;
  }

  // Overpass is free and often overloaded. openstreetmap.fr answered when the others were at capacity
  // (Dec 2026). A busy answer (429, 502–504), an error page, a timeout or a network error moves on to the
  // next; a bad query (400) does not. onStep tells the page which server it is trying.
  const MIRRORS = ['https://overpass.openstreetmap.fr/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  async function fetchOsm(query, opts = {}) {
    const f = opts.fetch || root.fetch.bind(root), mirrors = opts.mirrors || MIRRORS, ms = opts.timeoutMs || 25000;
    let last = '';
    for (let i = 0; i < mirrors.length; i++) {
      const url = mirrors[i];
      if (opts.signal && opts.signal.aborted) throw new Error('Остановлено');
      if (opts.onStep) opts.onStep(i + 1, mirrors.length);
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), ms) : null;
      const stop = () => ctl && ctl.abort();
      if (opts.signal) opts.signal.addEventListener('abort', stop);
      try {
        const res = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query), signal: ctl ? ctl.signal : undefined });
        // A busy server answers 200 with no elements and a 'runtime error' remark: that is not 'nothing found'
        if (res.ok) { const d = await res.json(); if (d && Array.isArray(d.elements) && !(d.remark && /runtime error|timed? ?out|out of memory|rate_limited/i.test(d.remark))) return d; last = d && d.remark ? 'busy' : 'empty answer'; continue; }
        last = String(res.status);
        if (res.status === 400) break;
      } catch (e) { last = e && e.name === 'AbortError' ? 'timeout' : String(e && e.message || e); }
      finally { if (timer) clearTimeout(timer); if (opts.signal) opts.signal.removeEventListener('abort', stop); }
    }
    if (opts.signal && opts.signal.aborted) throw new Error('Остановлено');
    throw new Error('OpenStreetMap сейчас перегружен (все серверы заняты' + (last ? ', ' + last : '') + '). Список и карта работают из готовой базы; обновить можно позже.');
  }

  const LEVEL = t => {
    const l = String(t['isced:level'] || '') + ' ' + String(t.school || t['school:level'] || '');
    if (/\b(2|3)\b|secondary|sixth/i.test(l)) return /\b1\b|primary|all.through/i.test(l) ? 'all' : 'secondary';
    if (/\b(0|1)\b|primary|infant|junior/i.test(l)) return 'primary';
    return '';
  };
  /** Overpass elements → employers. Primary schools are left out unless asked for. */
  function fromOsm(elements, home, opts = {}) {
    const out = [], seen = new Set();
    (elements || []).forEach(el => {
      const t = el.tags || {};
      const name = String(t.name || '').trim();
      const lat = el.lat != null ? el.lat : el.center && el.center.lat, lon = el.lon != null ? el.lon : el.center && el.center.lon;
      if (!name || lat == null) return;
      let type = t.amenity === 'university' ? 'university' : t.amenity === 'college' ? 'college' : t.amenity === 'school' ? 'school'
        : t.amenity === 'hospital' || t.healthcare === 'hospital' ? 'hospital' : /^(it|telecommunication)$/.test(t.office || '') ? 'it'
        : t.office === 'company' ? (ITNAME.test(name) ? 'it' : '') : t.shop === 'computer' ? 'computer'
        : t.office === 'government' ? (/council/i.test(name) ? 'council' : 'public') : t.office === 'educational_institution' ? 'other'
        : t.shop === 'electronics' ? (/currys|apple|pc world|cex/i.test(name) ? 'retail' : '') : '';
      if (!type) return;
      const level = type === 'school' ? LEVEL(t) || (PRIMARY.test(name) ? 'primary' : /\b(high|secondary|academy|grammar|upper|sixth)\b/i.test(name) ? 'secondary' : '') : '';
      if (type === 'school' && !opts.primary && (level === 'primary' || PRIMARY.test(name))) return;
      if (type === 'school' && /sixth form college|further education/i.test(name)) type = 'college';
      const town = t['addr:city'] || t['addr:town'] || t['addr:village'] || t['addr:suburb'] || '';
      const key = (name + '|' + town).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const site = t.website || t['contact:website'] || t.url || '';
      const op = String(t.operator || '').trim();
      const e = {
        id: 'o' + el.type[0] + el.id, name, type, town, lat: +(+lat).toFixed(5), lon: +(+lon).toFixed(5), km: home ? Math.round(km(home, [lat, lon]) * 10) / 10 : null,
        website: /^https?:\/\//.test(site) ? site : site ? 'https://' + site : '', email: t.email || t['contact:email'] || '', phone: t.phone || t['contact:phone'] || '',
        status: 'todo', src: 'osm',
      };
      if (t['addr:postcode']) e.postcode = t['addr:postcode'];
      if (t['addr:street']) e.street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
      if (level) e.level = level;
      if (+t.capacity > 0) e.size = +t.capacity;
      if (t['school:group:type'] === 'multi_academy_trust' || /\btrust\b/i.test(op) && type === 'school') e.trust = op || 'траст';
      else if (op && op.length < 80 && op.toLowerCase() !== name.toLowerCase()) e.operator = op;
      if (t['operator:type'] === 'private' && type === 'school' && !e.trust || /independent/i.test(t['school:type'] || '')) e.indep = 1;
      out.push(e);
    });
    return out;
  }
  // Straight-line distance in km
  function km(a, b) {
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  /**
   * How worth writing to: 0–100 with the reasons, from what an IT support job there usually looks like.
   * Colleges and universities run their own service desks; a big secondary school or a trust has an IT
   * team; a small primary buys IT in. Distance matters because the job is part-time alongside study.
   */
  const BASE = { university: 66, college: 68, it: 62, school: 50, hospital: 46, council: 46, public: 36, computer: 42, retail: 28, other: 24 };
  function profit(e) {
    const why = [];
    let s = BASE[e.type] != null ? BASE[e.type] : 24;
    if (e.type === 'college' || e.type === 'university') why.push(['+', 'свой сервис-деск, много студентов и устройств']);
    if (e.type === 'it') why.push(['+', 'IT — их основная работа: прямой опыт 1st line']);
    if (e.type === 'school') {
      if (e.level === 'primary') { s -= 22; why.push(['−', 'начальная школа: IT обычно на аутсорсе']); }
      else if (e.level === 'secondary' || e.level === 'all') { s += 4; why.push(['+', 'средняя школа: часто есть IT-техник']); }
      if (e.size >= 1200) { s += 12; why.push(['+', `большая (${e.size} учеников): обычно свой IT-отдел`]); }
      else if (e.size >= 800) { s += 6; why.push(['+', `${e.size} учеников`]); }
      else if (e.size && e.size < 300) { s -= 8; why.push(['−', `маленькая (${e.size} учеников)`]); }
      if (e.trust) { s += 10; why.push(['+', 'входит в траст: общий IT-отдел на несколько школ']); }
      if (e.indep) { s += 6; why.push(['+', 'частная: свой IT-штат, платят выше']); }
    }
    if (e.type === 'hospital' || e.type === 'council') why.push(['+', 'большой сервис-деск, но набор через формальные вакансии']);
    if (e.type === 'retail' || e.type === 'computer') why.push(['−', 'скорее продажи и ремонт, чем IT support']);
    if (e.km != null) {
      if (e.km <= 5) { s += 10; why.push(['+', 'близко к дому']); }
      else if (e.km <= 12) s += 5;
      else if (e.km > 40) { s -= 18; why.push(['−', `далеко (${Math.round(e.km)} км): дорога съест день`]); }
      else if (e.km > 25) { s -= 9; why.push(['−', `${Math.round(e.km)} км от дома`]); }
    }
    if (e.email) { s += 5; why.push(['+', 'есть email']); }
    else if (!e.website) { s -= 8; why.push(['−', 'нет сайта: контакт искать вручную']); }
    if (e.status === 'replied') why.unshift(['+', 'уже ответили']);
    const score = Math.max(3, Math.min(98, Math.round(s)));
    return { score, level: score >= 65 ? 'high' : score >= 45 ? 'mid' : 'low', why };
  }

  /** Higher is better. */
  function priority(e) { return profit(e).score; }

  /** Who to write to today: not contacted yet, best first. */
  function queue(list, n) {
    return (list || []).filter(e => e.status === 'todo' && !e.skip).sort((a, b) => priority(b) - priority(a)).slice(0, n || 5);
  }

  /** Sent 7+ days ago with no reply and no second email yet. */
  function followUpsDue(list, now) {
    const t = now || Date.now();
    return (list || []).filter(e => e.status === 'sent' && e.contactedAt && !e.followedAt && (t - Date.parse(e.contactedAt + 'T12:00:00')) / DAY >= 7);
  }

  /** Merges employers from two places (device and sheet): the later change wins per employer. */
  function merge(a, b) {
    const map = new Map();
    (a || []).concat(b || []).forEach(e => { const cur = map.get(e.id); if (!cur || (e.upd || 0) > (cur.upd || 0)) map.set(e.id, e); });
    return [...map.values()];
  }
  /** Only what you touched goes to the sheet: the OpenStreetMap list stays on the device. */
  const touched = list => (list || []).filter(e => e.status !== 'todo' || e.contact || e.email && e.src === 'user' || e.watchUrl || e.note || e.src === 'user' || e.skip || e.found);

  // <web-contacts> — copied into google-sheets/Code.gs by scripts/sync-gs.js; tests/gs.test.js checks they match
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
  // </web-contacts>
  /** The addresses ranked: IT and recruitment first, the employer's own domain before strangers, junk out. */
  function rankEmails(list, website, people) {
    const dom = domainOf(website);
    const ppl = people || [];
    const out = new Map();
    (list || []).forEach(raw => {
      const email = String(raw.email || raw).toLowerCase().trim(), page = raw.page || '';
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) || BADDOM.test(email)) return;
      const [user, d] = email.split('@');
      if (JUNK.test(user)) return;
      let kind = (KIND.find(([, re]) => re.test(user)) || ['person'])[0];
      // a.smith@ or anna.smith@: a person; match them with the names found on the site
      const who = ppl.find(p => { const last = p.name.split(' ').pop().toLowerCase().replace(/[^a-z]/g, ''); return last.length > 2 && user.replace(/[^a-z]/g, '').includes(last); });
      if (kind === 'person' && who) kind = who.kind;
      if (kind === 'person' && !/[._-]/.test(user) && user.length > 14) kind = 'general';
      let score = KIND_RANK[kind] + (dom && (d === dom || d.endsWith('.' + dom) || dom.endsWith('.' + d)) ? 3 : 0) - (/^(gmail|outlook|hotmail|yahoo|icloud)\./.test(d) ? 4 : 0);
      if (who && /it|hr/.test(who.kind)) score += 1;
      const cur = out.get(email);
      if (!cur || cur.score < score) out.set(email, { email, kind, label: KIND_LABEL[kind], score, person: who ? who.name : '', role: who ? who.role : '', page });
    });
    return [...out.values()].sort((a, b) => b.score - a.score);
  }
  /** The person to name in the letter: the one tied to the chosen email, else IT, HR, business, the head. */
  function bestPerson(people, chosen) {
    const p = people || [];
    if (chosen && chosen.person) return p.find(x => x.name === chosen.person) || { name: chosen.person, role: chosen.role || '' };
    const k = chosen && chosen.kind;
    const order = k === 'it' ? ['it', 'business', 'head'] : k === 'hr' ? ['hr', 'business', 'head'] : ['it', 'hr', 'business', 'head'];
    for (const o of order) { const x = p.find(y => y.kind === o); if (x) return x; }
    return null;
  }
  /** "Dear Mrs Smith," / "Dear Anna," / "Dear IT Team," — never a placeholder. */
  function greeting(person, chosen, type) {
    const n = person && String(person.name || '').trim();
    if (n) {
      const t = n.match(new RegExp('^(' + TITLE + ')\\s+(?:[A-Z]\\.?\\s*)?(?:[A-Z][a-zA-Z\'’-]+\\s+)?([A-Z][a-zA-Z\'’-]+)$'));
      if (t) return `Dear ${t[1].replace(/\.$/, '')} ${t[2]},`;
      // No title on the site: the full name is the polite choice in a first email
      const parts = n.split(/\s+/);
      if (parts.length >= 2 && /^[A-Z][a-z]/.test(parts[0])) return `Dear ${parts.slice(0, 3).join(' ')},`;
    }
    const k = chosen && chosen.kind;
    if (k === 'it') return 'Dear IT Team,';
    if (k === 'hr') return 'Dear Recruitment Team,';
    if (k === 'business') return 'Dear Business Manager,';
    if (k === 'head' && /^principal/.test(chosen.email || '')) return 'Dear Principal,';
    if (type === 'school') return 'Dear Headteacher,';
    return 'Dear Hiring Team,';
  }

  /** Compact rows of the shipped list ↔ employers. */
  const PACK = ['id', 'name', 'type', 'town', 'lat', 'lon', 'website', 'email', 'phone', 'postcode', 'street', 'level', 'size', 'trust', 'operator', 'indep'];
  const pack = list => (list || []).map(e => PACK.map(k => e[k] == null || e[k] === '' ? 0 : e[k]));
  const unpack = (rows, home) => (rows || []).map(r => {
    const e = { status: 'todo', src: 'osm' };
    PACK.forEach((k, i) => { if (r[i] !== 0 && r[i] != null) e[k] = r[i]; });
    if (!e.town) e.town = '';
    if (home && e.lat != null) e.km = Math.round(km(home, [e.lat, e.lon]) * 10) / 10;
    return e;
  });

  const api = { TYPES, overpassQuery, overpassQueries, fetchOsm, MIRRORS, fromOsm, km, profit, priority, queue, followUpsDue, merge, touched, domainOf, PRIMARY, extractContacts, rankEmails, bestPerson, greeting, cfDecode, pack, unpack, KIND_LABEL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JT_Outreach = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

/* Job Tracker — pay for a job: what the ad says, what similar jobs you saved paid, an AI estimate when the ad
 * says nothing (marked as an estimate), and the figure to name in forms and interviews. Pure functions.
 * Money is compared per year; a part-time (market B) figure is also given per hour. */
(function (root) {
  'use strict';
  const A = () => root.JT_Analyzer;
  const HOURS_YEAR = 37.5 * 52;
  const round = (v, step) => Math.round(v / step) * step;
  const money = v => '£' + Math.round(v).toLocaleString('en-GB');
  const hourly = v => '£' + (Math.round(v / HOURS_YEAR * 20) / 20).toFixed(2);
  const WORDS = /support|technician|service desk|help ?desk|1st line|first line|2nd line|desktop|it assistant|analyst|engineer|developer|administrator|apprentice|operations|infrastructure|network|data|systems?/gi;
  const words = t => new Set((String(t || '').toLowerCase().match(WORDS) || []).map(w => w.replace(/\s+/g, ' ')));

  /** Annual figures of one job: { lo, hi } or null. */
  function annual(s) {
    if (!s || !s.annualMin) return null;
    const lo = s.annualMin, hi = s.annualMax || s.annualMin;
    return lo >= 8000 && hi <= 250000 ? { lo, hi } : null;
  }
  const median = xs => { const a = xs.slice().sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };

  /** Median pay of saved jobs like this one (same kind of role words). apps: [{ title, salaryText, salary }] */
  function similar(job, apps) {
    const mine = words(job.title);
    const P = A() && A().parseSalary;
    const xs = (apps || []).map(a => {
      const s = annual(a.salary && a.salary.annualMin ? a.salary : P ? P(a.salaryText || '') : null);
      if (!s) return null;
      const w = words(a.title);
      const share = mine.size ? [...mine].filter(x => w.has(x)).length / mine.size : 0;
      return share >= 0.5 ? (s.lo + s.hi) / 2 : null;
    }).filter(v => v != null);
    return xs.length >= 3 ? { median: median(xs), n: xs.length } : null;
  }

  /**
   * job: { title, salary (parsed), salaryText }, apps: saved jobs, profile: { salaryA, salaryB, salaryThresholdA },
   * ai: { payEstimate: { min, max, period } } | null, market: 'A' | 'B'
   * Returns { ad, similar, ai, ask: { annual, text, why } }
   */
  function estimate(job, apps, profile, ai, market) {
    const p = profile || {};
    const ad = annual(job.salary);
    const sim = similar(job, apps);
    let est = null;
    const pe = ai && ai.payEstimate;
    if (pe && pe.min) {
      const k = pe.period === 'hour' ? HOURS_YEAR : 1;
      const lo = pe.min * k, hi = (pe.max || pe.min) * k;
      if (lo >= 8000 && hi <= 250000 && hi >= lo) est = { lo, hi };
    }
    const own = Number(String(market === 'A' ? p.salaryA || '' : p.salaryB || '').replace(/[^\d.]/g, '')) || 0;
    const ownAnnual = own && own < 100 ? own * HOURS_YEAR : own;
    let value, why;
    if (ad) {
      // Within the advertised range: the top for full-time, the middle-to-top for part-time
      value = ad.hi > ad.lo ? (market === 'A' ? ad.hi : ad.lo + (ad.hi - ad.lo) * 0.75) : ad.lo;
      why = ad.hi > ad.lo ? 'top end of the advertised range' : 'the advertised pay';
    } else {
      const base = [sim && sim.median, est && (est.lo + est.hi) / 2].filter(Boolean);
      value = base.length ? Math.max(median(base), ownAnnual || 0) : ownAnnual || null;
      why = sim && est ? 'similar jobs you saved and the AI estimate' : sim ? 'similar jobs you saved' : est ? 'the AI estimate' : own ? 'your salary expectation in Settings' : '';
    }
    if (value && market === 'A') value = Math.max(value, Number(p.salaryThresholdA) || 0);
    const ask = value ? { annual: round(value, 500), text: market === 'B' ? `${hourly(value)} an hour (${money(round(value, 500))} a year pro rata)` : money(round(value, 500)), why } : null;
    return { ad, similar: sim, ai: est, ask };
  }

  const fmt = r => r ? (r.hi > r.lo ? `${money(round(r.lo, 500))}–${money(round(r.hi, 500))}` : money(round(r.lo, 500))) : '';
  const api = { estimate, similar, fmt, money, hourly };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JT_Salary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

'use strict';
// Data layer: token, download, validation and the display rules shared with the Mac app.
// No DOM here. Usage numbers come from a PRIVATE repo; this file is the only code that touches the token.
(() => {
  const URL_USAGE = 'https://api.github.com/repos/jnpechardo-stack/ai-watch-data/contents/usage.json';
  const KEY_TOKEN = 'aiwatch.token', KEY_CACHE = 'aiwatch.cache';
  const STALE_AFTER = 30 * 60, FIVE_H = 5 * 3600, SEVEN_D = 7 * 86400, MAX_BYTES = 200000;

  // ---------- validation: everything downloaded or cached passes through here ----------
  const obj = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const time = (v) => { const n = num(v); return n !== null && n > 0 && n < 1e11 ? n : null; };
  const count = (v) => { const n = num(v); return n !== null && n >= 0 ? Math.floor(n) : 0; };
  const win = (v) => { const o = obj(v), u = o && num(o.used_percentage); return o && u !== null ? { used_percentage: u, resets_at: time(o.resets_at) } : null; };
  const FAMILY = /^(gemini|claude|gpt)[a-z0-9._-]{0,60}$/;
  const models = (v) => (Array.isArray(v) ? v : []).slice(0, 40)
    .filter((m) => obj(m) && typeof m.family === 'string' && FAMILY.test(m.family))
    .map((m) => ({ family: m.family, calls: count(m.calls), input_tokens: count(m.input_tokens), output_tokens: count(m.output_tokens), cache_read_tokens: count(m.cache_read_tokens) }));
  const section = (v, keys) => {
    const o = obj(v); if (!o) return null;
    const out = { saved_at: time(o.saved_at) };
    for (const k of keys) out[k] = win(o[k]);
    return out;
  };
  function sanitize(raw) {
    const o = obj(raw); if (!o || o.schema !== 1 || time(o.published_at) === null) return null;
    const m = obj(o.models);
    return {
      schema: 1, published_at: o.published_at,
      claude: section(o.claude, ['five_hour', 'seven_day']),
      agy: section(o.agy, ['gemini_5h', 'gemini_7d', 'other_5h', 'other_7d']),
      models: m ? { saved_at: time(m.saved_at), five_hour: models(m.five_hour), seven_day: models(m.seven_day) } : null,
    };
  }

  // ---------- token and cache (this browser only) ----------
  // Only characters GitHub tokens use, so a pasted value can never inject another HTTP header.
  const isPlausibleToken = (s) => typeof s === 'string' && /^[A-Za-z0-9_]{20,255}$/.test(s);
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
  const remove = (k) => { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } };
  const getToken = () => { const t = read(KEY_TOKEN); return isPlausibleToken(t) ? t : null; };
  function setToken(raw) {
    const t = String(raw).trim();
    if (!isPlausibleToken(t)) return false;
    remove(KEY_CACHE);
    return write(KEY_TOKEN, t);
  }
  const clearToken = () => { remove(KEY_TOKEN); remove(KEY_CACHE); };
  function getCache() { try { return sanitize(JSON.parse(read(KEY_CACHE))); } catch { return null; } }

  // ---------- download ----------
  const fail = (code, message) => ({ ok: false, code, message });
  async function refresh() {
    const token = getToken();
    if (!token) return fail('no-token', 'Add your GitHub token to see your numbers.');
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 15000);
    let res, text;
    try {
      res = await fetch(URL_USAGE, {
        headers: { Accept: 'application/vnd.github.raw+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28' },
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: abort.signal,
      });
      text = res.ok ? await res.text() : '';
    } catch {
      return fail('offline', 'Could not reach GitHub. Showing saved numbers.');
    } finally { clearTimeout(timer); }
    // The token was removed or replaced while this request was in flight: discard the answer.
    if (getToken() !== token) return fail('changed', '');
    if (res.status === 401) return fail('auth', 'GitHub rejected the token. It may have expired: replace it in Settings.');
    if (res.status === 403 || res.status === 429) return fail('denied', 'GitHub refused the request (permission or rate limit). Try again later.');
    if (res.status === 404) return fail('missing', 'No usage file found. Check the token can read ai-watch-data.');
    if (!res.ok) return fail('http', 'GitHub returned error ' + res.status + '.');
    let payload = null;
    if (text.length <= MAX_BYTES) { try { payload = sanitize(JSON.parse(text)); } catch { /* not JSON */ } }
    if (!payload) return fail('format', 'The usage file could not be read.');
    write(KEY_CACHE, JSON.stringify(payload));
    return { ok: true, payload };
  }

  // ---------- display rules (same as the Mac and iPhone apps) ----------
  function duration(seconds) {
    const mins = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds / 60) : 0;
    if (mins < 1) return '<1m';
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    return d >= 1 ? `${d}d ${h}h` : h >= 1 ? `${h}h ${m}m` : `${m}m`;
  }
  const countdown = (resetsAt, now) => (!resetsAt ? 'no data' : resetsAt <= now ? 'reset due' : 'resets ' + duration(resetsAt - now));
  function tokens(count_) {
    const n = Math.max(0, count_);
    if (n < 1000) return String(n);
    if (n < 99950) return (n / 1e3).toFixed(1) + 'k';
    if (n < 999500) return (n / 1e3).toFixed(0) + 'k';
    if (n < 99950000) return (n / 1e6).toFixed(1) + 'M';
    if (n < 999500000) return (n / 1e6).toFixed(0) + 'M';
    return (n / 1e9).toFixed(1) + 'B';
  }
  const isStale = (savedAt, now) => !savedAt || now - savedAt > STALE_AFTER;
  const usageLevel = (pct) => (pct >= 90 ? 'critical' : pct >= 70 ? 'caution' : 'ok');
  // Would the current rate hit 100% before the reset? The rate is measured when the reading was taken.
  function pace(window_, length, asOf, now) {
    const none = { elapsed: null, text: '', level: 'ok' };
    if (!window_ || !window_.resets_at) return none;
    const remaining = window_.resets_at - now;
    if (remaining <= 0 || length <= 0) return none;
    const fraction = Math.min(Math.max(length - remaining, 0), length) / length;
    const out = (text, level) => ({ elapsed: fraction, text, level });
    const used = window_.used_percentage;
    if (used >= 100) return out('limit reached', 'critical');
    const readAt = Math.min(asOf || now, now), leftAtReading = window_.resets_at - readAt;
    const spent = Math.min(Math.max(length - leftAtReading, 0), length);
    if (spent / length < 0.05) return out('', 'ok');
    if (used < 1) return out('on track', 'ok');
    const toLimit = (100 - used) / (used / spent);
    if (toLimit >= leftAtReading) return out('on track', 'ok');
    return out('limit in ' + duration(Math.max(toLimit - (now - readAt), 0)), toLimit / leftAtReading < 0.9 ? 'critical' : 'caution');
  }
  // One entry per ring. `percent` is null when there is no reading or the stored one is past its reset.
  function meters(p, now) {
    const make = (id, provider, title, span, window_, length, asOf) => {
      const passed = !!(window_ && window_.resets_at && window_.resets_at <= now);
      const percent = window_ && !passed ? Math.min(Math.max(window_.used_percentage, 0), 100) : null;
      return { id, provider, title, span, percent, level: percent === null ? 'ok' : usageLevel(percent),
        countdown: window_ && !window_.resets_at && window_.used_percentage === 0 ? 'not started' : countdown(window_ && window_.resets_at, now), pace: pace(window_, length, asOf, now), stale: isStale(asOf, now), asOf };
    };
    const c = (p && p.claude) || {}, a = (p && p.agy) || {};
    return [
      make('claude5', 'claude', 'Claude', '5h', c.five_hour, FIVE_H, c.saved_at),
      make('claude7', 'claude', 'Claude', '7d', c.seven_day, SEVEN_D, c.saved_at),
      make('gemini5', 'gemini', 'Gemini', '5h', a.gemini_5h, FIVE_H, a.saved_at),
      make('gemini7', 'gemini', 'Gemini', '7d', a.gemini_7d, SEVEN_D, a.saved_at),
      make('other5', 'other', 'agy Claude/GPT', '5h', a.other_5h, FIVE_H, a.saved_at),
      make('other7', 'other', 'agy Claude/GPT', '7d', a.other_7d, SEVEN_D, a.saved_at),
    ];
  }

  // ---------- model identity: maker = hue family, tier = shade + texture ----------
  const TIERS = {
    claude: ['fable', 'opus', 'sonnet', 'haiku'],
    gemini: ['argon', 'carbon', 'neon', 'hydrogen', 'flash', 'orchestrator'],
  };
  const MAKERS = { claude: 'Claude', gemini: 'Gemini', gpt: 'GPT' };
  function modelName(family) {
    const out = []; let digits = false;
    for (const part of family.split('-').filter(Boolean)) {
      const isNum = /^[0-9]+$/.test(part);
      if (isNum && digits) out[out.length - 1] += '.' + part;
      else if (isNum) out.push(part);
      else out.push(part === 'gpt' ? 'GPT' : part === 'oss' ? 'OSS' : part[0].toUpperCase() + part.slice(1).toLowerCase());
      digits = isNum;
    }
    return out.join(' ');
  }
  function modelInfo(family) {
    const maker = family.startsWith('claude') ? 'claude' : family.startsWith('gemini') ? 'gemini' : 'gpt';
    const parts = family.split('-');
    const tier = (TIERS[maker] || []).slice().reverse().find((t) => parts.includes(t)) || 'base';
    return { maker, tier, key: `${maker}-${tier}`, name: modelName(family) };
  }
  // Rows for one window, grouped by maker (Claude, Gemini, GPT), biggest first inside each group.
  function modelGroups(p, windowKey) {
    const list = (p && p.models && p.models[windowKey]) || [];
    const rows = list.map((m) => ({ ...modelInfo(m.family), family: m.family, calls: m.calls, total: m.input_tokens + m.output_tokens }));
    const max = Math.max(1, ...rows.map((r) => r.total)), sum = rows.reduce((s, r) => s + r.total, 0);
    for (const r of rows) { r.tokens = tokens(r.total); r.relative = r.total / max; r.share = sum ? r.total / sum : 0; }
    return Object.keys(MAKERS).map((maker) => {
      const mine = rows.filter((r) => r.maker === maker).sort((a, b) => b.total - a.total);
      const total = mine.reduce((s, r) => s + r.total, 0);
      return { maker, label: MAKERS[maker], total, tokens: tokens(total), share: sum ? total / sum : 0, rows: mine };
    }).filter((g) => g.rows.length);
  }

  // Made-up numbers for ?demo=1 and tests only.
  function sample(now) {
    const w = (u, s) => ({ used_percentage: u, resets_at: now + s });
    const m = (family, calls, i, o) => ({ family, calls, input_tokens: i, output_tokens: o, cache_read_tokens: 0 });
    const list = [m('gemini-4-neon', 305, 3764758, 1758481), m('gemini-4-hydrogen', 180, 2042251, 604450), m('gemini-4-carbon', 26, 395260, 166917),
      m('gemini-4-argon', 9, 119297, 20000), m('gemini-3.8-flash', 31, 210000, 52000), m('claude-sonnet-5-5', 57, 990549, 271316),
      m('claude-opus-5-5', 14, 393234, 145777), m('gpt-oss-120b', 21, 74223, 3996)];
    return sanitize({ schema: 1, published_at: now - 60,
      claude: { saved_at: now - 60, five_hour: w(34, 2.4 * 3600), seven_day: w(76, 2.5 * 86400) },
      agy: { saved_at: now - 120, gemini_5h: w(93, 3 * 3600), gemini_7d: w(40, 4 * 86400), other_5h: w(12, 3 * 3600), other_7d: w(43, 3 * 86400) },
      models: { saved_at: now - 120, five_hour: list.slice(0, 3), seven_day: list } });
  }

  const api = { URL_USAGE, KEY_TOKEN, KEY_CACHE, sanitize, isPlausibleToken, getToken, setToken, clearToken, getCache, refresh,
    duration, countdown, tokens, isStale, usageLevel, pace, meters, modelName, modelInfo, modelGroups, sample };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.AW = api;
})();

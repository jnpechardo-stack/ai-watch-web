'use strict';
// Data layer: token, download, validation and the display rules shared with the Mac app.
// No DOM here. Usage numbers come from a PRIVATE repo; this file is the only code that touches the token.
(() => {
  const URL_USAGE = 'https://api.github.com/repos/jnpechardo-stack/ai-watch-data/contents/usage.json';
  const URL_AGENTS = 'https://api.github.com/repos/jnpechardo-stack/ai-watch-data/contents/agents.json';
  const KEY_TOKEN = 'aiwatch.token', KEY_CACHE = 'aiwatch.cache', KEY_AGENTS_CACHE = 'aicorner.cache';
  const STALE_AFTER = 30 * 60, AGENTS_STALE_AFTER = 7 * 60, FIVE_H = 5 * 3600, SEVEN_D = 7 * 86400, MAX_BYTES = 200000;

  // ---------- validation: everything downloaded or cached passes through here ----------
  const obj = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const time = (v) => { const n = num(v); return n !== null && n > 0 && n < 1e11 ? n : null; };
  const count = (v) => { const n = num(v); return n !== null && n >= 0 ? Math.floor(n) : 0; };
  const win = (v) => { const o = obj(v), u = o && num(o.used_percentage); return o && u !== null ? { used_percentage: u, resets_at: time(o.resets_at), likely_resets_at: time(o.likely_resets_at) } : null; };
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

  const MOOD_ORDER = { waiting: 0, working: 1, cheering: 2, sleeping: 3, resting: 4 };
  const REMOTE_RE = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{8,64}$/;
  // Agents with invalid species (outside 0-12), palette (outside 0-5), or non-string name are dropped.
  function sanitizeAgents(raw) {
    const o = obj(raw); if (!o || o.schema !== 1 || time(o.published_at) === null || !Array.isArray(o.agents)) return null;
    const agents = [];
    for (const item of o.agents.slice(0, 40)) {
      const a = obj(item); if (!a || typeof a.name !== 'string') continue;
      if (!Number.isInteger(a.species) || a.species < 0 || a.species > 12) continue;
      if (!Number.isInteger(a.palette) || a.palette < 0 || a.palette > 5) continue;
      const mood = typeof a.mood === 'string' && Object.prototype.hasOwnProperty.call(MOOD_ORDER, a.mood) ? a.mood : 'resting';
      const title = typeof a.title === 'string' ? a.title.slice(0, 80) : '';
      const folder = typeof a.folder === 'string' ? a.folder.slice(0, 40) : '';
      const remote = typeof a.remote === 'string' && REMOTE_RE.test(a.remote) ? a.remote : null;
      agents.push({ name: a.name.slice(0, 24), species: a.species, palette: a.palette, mood, title, folder, remote, background: a.background === true });
    }
    return { schema: 1, published_at: o.published_at, agents };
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
    remove(KEY_AGENTS_CACHE);
    return write(KEY_TOKEN, t);
  }
  const clearToken = () => { remove(KEY_TOKEN); remove(KEY_CACHE); remove(KEY_AGENTS_CACHE); };
  function getCache() { try { return sanitize(JSON.parse(read(KEY_CACHE))); } catch { return null; } }
  function getAgentsCache() { try { return sanitizeAgents(JSON.parse(read(KEY_AGENTS_CACHE))); } catch { return null; } }

  // ---------- download ----------
  const fail = (code, message) => ({ ok: false, code, message });
  async function fetchFeed(url, parseFn, cacheKey, msg) {
    const token = getToken();
    if (!token) return fail('no-token', msg.noToken);
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 15000);
    let res, text;
    try {
      res = await fetch(url, {
        headers: { Accept: 'application/vnd.github.raw+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28' },
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: abort.signal,
      });
      text = res.ok ? await res.text() : '';
    } catch {
      return fail('offline', msg.offline);
    } finally { clearTimeout(timer); }
    // The token was removed or replaced while this request was in flight: discard the answer.
    if (getToken() !== token) return fail('changed', '');
    if (res.status === 401) return fail('auth', msg.auth);
    if (res.status === 403 || res.status === 429) return fail('denied', msg.denied);
    if (res.status === 404) return fail('missing', msg.missing);
    if (!res.ok) return fail('http', 'GitHub returned error ' + res.status + '.');
    let payload = null;
    if (text.length <= MAX_BYTES) { try { payload = parseFn(JSON.parse(text)); } catch { /* not JSON */ } }
    if (!payload) return fail('format', msg.format);
    write(cacheKey, JSON.stringify(payload));
    return { ok: true, payload };
  }
  const refresh = () => fetchFeed(URL_USAGE, sanitize, KEY_CACHE, {
    noToken: 'Add your GitHub token to see your numbers.',
    offline: 'Could not reach GitHub. Showing saved numbers.',
    auth: 'GitHub rejected the token. It may have expired: replace it in Settings.',
    denied: 'GitHub refused the request (permission or rate limit). Try again later.',
    missing: 'No usage file found. Check the token can read ai-watch-data.',
    format: 'The usage file could not be read.',
  });
  const refreshAgents = () => fetchFeed(URL_AGENTS, sanitizeAgents, KEY_AGENTS_CACHE, {
    noToken: 'Add your GitHub token in AI Watch to see your sessions.',
    offline: 'Could not reach GitHub. Showing last known sessions.',
    auth: 'GitHub rejected the token. It may have expired: replace it in AI Watch Settings.',
    denied: 'GitHub refused the request (permission or rate limit). Try again later.',
    missing: 'No agents file found. Check the token can read ai-watch-data.',
    format: 'The agents file could not be read.',
  });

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
  // Reset time as weekday and 24-hour clock in the phone's time zone, e.g. "Tue 13:34".
  const when = (t) => (t ? new Date(t * 1000).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '') : '');
  // agy reports a reset 7 days after first use, but its windows have ended after 3-5 days;
  // the Mac adds likely_resets_at (ai-usage/agy_window.py). Unused agy windows report
  // "now + window", which moves on every reading, so there is no reset to show.
  // agy prints remaining percent rounded down (99.9% left prints as 99%), so an unused window
  // can arrive as 1% used; a reset exactly one window after the reading is the reliable sign.
  // It also prints under 1% used as 0%, so 0% decides only when there is no reset time.
  function agyUnused(window_, length, asOf) {
    if (!(window_.resets_at > 0 && asOf)) return window_.used_percentage <= 0;
    return Math.abs(window_.resets_at - asOf - length) <= 120;
  }
  // Percent text; agy's rounded-down reading of 1% means "above 0, up to 1".
  function percentText(provider, percent) {
    if (percent === null) return '–';
    if (provider !== 'claude' && percent > 0 && percent <= 1) return '<1%';
    return Math.round(percent) + '%';
  }
  function resetInfo(provider, window_, length, now, asOf) {
    if (!window_) return { countdown: 'no data', when: '', note: '', end: null, length };
    if (!window_.resets_at && window_.used_percentage === 0) return { countdown: 'not started', when: '', note: '', end: null, length };
    const agy = provider !== 'claude';
    if (agy && agyUnused(window_, length, asOf)) return { countdown: 'starts on first use', when: '', note: '', end: null, length };
    const likely = agy && window_.likely_resets_at && window_.resets_at && window_.likely_resets_at < window_.resets_at ? window_.likely_resets_at : null;
    if (!likely) return { countdown: countdown(window_.resets_at, now), when: when(window_.resets_at), note: '', end: window_.resets_at, length };
    return { countdown: likely <= now ? 'reset due any time' : 'likely in ' + duration(likely - now), when: when(likely),
      note: 'agy says ' + when(window_.resets_at), end: likely, length: likely - (window_.resets_at - length) };
  }
  // One entry per ring. `percent` is null when there is no reading or the stored one is past its reset.
  function meters(p, now) {
    const make = (id, provider, title, span, window_, length, asOf) => {
      const passed = !!(window_ && window_.resets_at && window_.resets_at <= now);
      const percent = window_ && !passed ? Math.min(Math.max(window_.used_percentage, 0), 100) : null;
      const r = resetInfo(provider, window_, length, now, asOf);
      const paceWindow = window_ && r.end ? { used_percentage: window_.used_percentage, resets_at: r.end } : null;
      return { id, provider, title, span, percent, shown: percentText(provider, percent), level: percent === null ? 'ok' : usageLevel(percent),
        countdown: r.countdown, when: r.when, note: r.note, pace: pace(paceWindow, r.length, asOf, now), stale: isStale(asOf, now), asOf };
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
      agy: { saved_at: now - 120, gemini_5h: w(93, 3 * 3600), gemini_7d: w(40, 4 * 86400), other_5h: w(12, 3 * 3600), other_7d: { used_percentage: 43, resets_at: now + 3 * 86400, likely_resets_at: now + 1.2 * 86400 } },
      models: { saved_at: now - 120, five_hour: list.slice(0, 3), seven_day: list } });
  }

  // ---------- agent corner rules ----------
  function sortAgents(list) {
    if (!Array.isArray(list)) return [];
    return list.map((a, i) => ({ a, i }))
      .sort((x, y) => {
        const dx = Object.prototype.hasOwnProperty.call(MOOD_ORDER, x.a.mood) ? MOOD_ORDER[x.a.mood] : 4;
        const dy = Object.prototype.hasOwnProperty.call(MOOD_ORDER, y.a.mood) ? MOOD_ORDER[y.a.mood] : 4;
        return dx !== dy ? dx - dy : x.i - y.i;
      })
      .map((x) => x.a);
  }
  function formatClock12(unixSec) {
    const d = new Date(unixSec * 1000);
    const h24 = d.getHours();
    const h12 = h24 % 12 || 12;
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${h12}:${mm} ${h24 >= 12 ? 'PM' : 'AM'}`;
  }
  function agentsUpdated(publishedAt, now) {
    if (!publishedAt) return { stale: false, text: '' };
    const age = Math.max(0, Math.floor(now - publishedAt));
    if (age > AGENTS_STALE_AFTER) {
      return { stale: true, text: `Mac offline since ${formatClock12(publishedAt)} — showing last known` };
    }
    if (age < 60) return { stale: false, text: `Updated ${age} s ago` };
    return { stale: false, text: `Updated ${Math.floor(age / 60)}m ${age % 60}s ago` };
  }
  function sampleAgents(now) {
    const r = (id) => `https://claude.ai/code/session_${id}`;
    return sanitizeAgents({
      schema: 1,
      published_at: now - 12,
      agents: [
        { name: 'Pixel', species: 0, palette: 0, mood: 'waiting', title: 'Approve database migration before running tests', folder: 'payments-api', remote: r('Demo0001a'), background: false },
        { name: 'Mochi', species: 1, palette: 1, mood: 'working', title: 'Refactor sprite canvas renderer for high-DPI screens', folder: 'ai-watch-web', remote: r('Demo0002b'), background: false },
        { name: 'Bramble', species: 2, palette: 2, mood: 'cheering', title: 'All 48 integration tests passing on main', folder: 'sync-engine', remote: r('Demo0003c'), background: false },
        { name: 'Nori', species: 3, palette: 3, mood: 'sleeping', title: 'Waiting for next prompt on docs cleanup', folder: 'handbook', remote: null, background: false },
        { name: 'Clover', species: 4, palette: 4, mood: 'resting', title: 'Idle shell ready in staging workspace', folder: 'infra-ops', remote: r('Demo0005e'), background: false },
        { name: 'Sprout', species: 5, palette: 5, mood: 'working', title: 'Indexing repository symbols in background', folder: 'search-core', remote: r('Demo0006f'), background: true },
        { name: 'Pebble', species: 6, palette: 0, mood: 'waiting', title: 'Choose between OAuth PKCE or device flow', folder: 'auth-kit', remote: r('Demo0007g'), background: false },
        { name: 'Saffron', species: 7, palette: 1, mood: 'working', title: 'Profiling memory spikes in worker queue', folder: 'job-runner', remote: r('Demo0008h'), background: false },
        { name: 'Pip', species: 8, palette: 2, mood: 'cheering', title: 'Generated release notes for v2.4.0', folder: 'cli-tools', remote: r('Demo0009i'), background: false },
        { name: 'Biscuit', species: 9, palette: 3, mood: 'sleeping', title: 'Drafted schema changes for billing ledger', folder: 'billing', remote: r('Demo0010j'), background: false },
        { name: 'Tofu', species: 10, palette: 4, mood: 'resting', title: 'Checked bundle size after tree-shaking', folder: 'web-client', remote: r('Demo0011k'), background: true },
        { name: 'Yuzu', species: 11, palette: 5, mood: 'working', title: 'Writing unit tests for webhook signature check', folder: 'webhooks', remote: r('Demo0012l'), background: false },
        { name: 'Maple', species: 12, palette: 0, mood: 'resting', title: 'Standing by for next feature branch', folder: 'design-sys', remote: r('Demo0013m'), background: false },
      ],
    });
  }

  const api = { URL_USAGE, URL_AGENTS, KEY_TOKEN, KEY_CACHE, KEY_AGENTS_CACHE, sanitize, sanitizeAgents, isPlausibleToken,
    getToken, setToken, clearToken, getCache, getAgentsCache, refresh, refreshAgents, duration, countdown, tokens, isStale,
    usageLevel, pace, meters, modelName, modelInfo, modelGroups, sample, sortAgents, agentsUpdated, sampleAgents };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.AW = api;
})();

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

let passed = 0;
let failed = 0;

const origConsole = {
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  info: console.info.bind(console),
  debug: console.debug.bind(console),
};

function ok(name, condition, extra) {
  if (condition) {
    passed++;
  } else {
    failed++;
    origConsole.error('FAIL:', name, extra !== undefined ? extra : '');
  }
}

function makeStorage(initial) {
  const store = new Map(initial ? Object.entries(initial) : []);
  return {
    _map: store,
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); },
  };
}

function makeThrowingStorage() {
  const boom = () => { throw new Error('storage unavailable'); };
  return { getItem: boom, setItem: boom, removeItem: boom };
}

function spyConsole() {
  const calls = [];
  for (const m of ['log', 'warn', 'error', 'info', 'debug']) {
    console[m] = (...args) => { calls.push([m, ...args]); };
  }
  return {
    calls,
    restore() {
      for (const m of ['log', 'warn', 'error', 'info', 'debug']) {
        console[m] = origConsole[m];
      }
    },
  };
}

async function testCore() {
  globalThis.localStorage = makeStorage();
  globalThis.fetch = async () => { throw new Error('unexpected fetch'); };
  const core = require(path.join(ROOT, 'core.js'));
  const NOW = 1700000000;
  const VALID_PAT = 'github_pat_' + 'A1b2_'.repeat(8);
  const OTHER_PAT = 'github_pat_' + 'Z9y8_'.repeat(8);

  // A.1 sanitize
  ok('sanitize rejects null', core.sanitize(null) === null);
  ok('sanitize rejects array', core.sanitize([]) === null);
  ok('sanitize rejects string', core.sanitize('hello') === null);
  ok('sanitize rejects wrong schema', core.sanitize({ schema: 2, published_at: NOW }) === null);
  ok('sanitize rejects missing published_at', core.sanitize({ schema: 1 }) === null);
  ok('sanitize rejects ms published_at', core.sanitize({ schema: 1, published_at: NOW * 1000 }) === null);

  const dirty = {
    schema: 1,
    published_at: NOW,
    token: 'secret_a',
    cost_usd: 12.34,
    session: 'sess_1',
    prompt: 'prompt_1',
    claude: {
      saved_at: NOW - 10,
      token: 'secret_b',
      five_hour: { used_percentage: 25, resets_at: NOW + 3600, cost_usd: 1.5, prompt: 'p_in' },
      seven_day: { used_percentage: 50, resets_at: NOW + 86400, session: 'sess_2' },
    },
    agy: {
      saved_at: NOW - 20,
      session: 'sess_3',
      gemini_5h: { used_percentage: 10, resets_at: NOW + 1000, token: 'secret_c' },
      gemini_7d: { used_percentage: 20, resets_at: NOW + 2000, cost_usd: 2.2 },
      other_5h: { used_percentage: 30, resets_at: NOW + 3000, prompt: 'p_in2' },
      other_7d: { used_percentage: 40, resets_at: NOW + 4000, token: 'secret_d' },
    },
    models: {
      saved_at: NOW - 30,
      prompt: 'p_in3',
      five_hour: [{
        family: 'claude-sonnet-5-5',
        calls: 3,
        input_tokens: 100,
        output_tokens: 50,
        cache_read_tokens: 10,
        token: 'secret_e',
        cost_usd: 3.3,
        session: 'sess_4',
        prompt: 'p_in4',
      }],
      seven_day: [{
        family: 'gemini-4-neon',
        calls: 5,
        input_tokens: 200,
        output_tokens: 100,
        cache_read_tokens: 20,
        cost_usd: 4.4,
      }],
    },
  };
  const cleaned = core.sanitize(dirty);
  const cleanedJson = JSON.stringify(cleaned);
  for (const key of ['token', 'cost_usd', 'session', 'prompt']) {
    ok(`sanitize drops unknown key ${key}`, cleaned !== null && !cleanedJson.includes(`"${key}":`), cleanedJson);
  }
  ok('sanitize drops injected values', !/secret_|sess_|p_in/.test(cleanedJson), cleanedJson);

  const badWins = core.sanitize({
    schema: 1,
    published_at: NOW,
    claude: {
      saved_at: NOW,
      five_hour: { used_percentage: NaN, resets_at: NOW + 100 },
      seven_day: { used_percentage: '50', resets_at: NOW + 100 },
    },
    agy: {
      saved_at: NOW,
      gemini_5h: { used_percentage: Infinity, resets_at: NOW + 100 },
      gemini_7d: { used_percentage: -Infinity, resets_at: NOW + 100 },
    },
  });
  ok('sanitize NaN pct -> null window', badWins.claude.five_hour === null);
  ok('sanitize string pct -> null window', badWins.claude.seven_day === null);
  ok('sanitize Infinity pct -> null window', badWins.agy.gemini_5h === null);
  ok('sanitize -Infinity pct -> null window', badWins.agy.gemini_7d === null);

  const badModelsPayload = JSON.parse(JSON.stringify({
    schema: 1,
    published_at: NOW,
    models: {
      saved_at: NOW,
      five_hour: [
        { family: '<img>', calls: 1 },
        { family: 'claude-' + 'a'.repeat(100), calls: 1 },
        { family: 'Claude-Sonnet', calls: 1 },
        { family: 'claude-sonnet-5-5', calls: -5, input_tokens: '10', output_tokens: -1, cache_read_tokens: 'bad' },
      ],
      seven_day: Array.from({ length: 50 }, (_, i) => ({
        family: 'gemini-4-neon',
        calls: i,
        input_tokens: 10,
        output_tokens: 5,
        cache_read_tokens: 0,
      })),
    },
  }));
  badModelsPayload.models.five_hour.unshift(JSON.parse('{"family":"__proto__","calls":1}'));
  const sanitizedModels = core.sanitize(badModelsPayload);
  ok('sanitize drops bad model families', sanitizedModels.models.five_hour.length === 1 && sanitizedModels.models.five_hour[0].family === 'claude-sonnet-5-5');
  ok('sanitize negative/string counts -> 0',
    sanitizedModels.models.five_hour[0].calls === 0 &&
    sanitizedModels.models.five_hour[0].input_tokens === 0 &&
    sanitizedModels.models.five_hour[0].output_tokens === 0 &&
    sanitizedModels.models.five_hour[0].cache_read_tokens === 0);
  ok('sanitize caps model list at 40', sanitizedModels.models.seven_day.length === 40);

  const msTimes = core.sanitize({
    schema: 1,
    published_at: NOW,
    claude: { saved_at: NOW * 1000, five_hour: { used_percentage: 10, resets_at: 1e11 + 1 } },
    models: { saved_at: 2e11 },
  });
  ok('sanitize ms saved_at -> null', msTimes.claude.saved_at === null);
  ok('sanitize ms resets_at -> null', msTimes.claude.five_hour.resets_at === null);
  ok('sanitize ms models.saved_at -> null', msTimes.models.saved_at === null);

  // A.2 isPlausibleToken
  ok('isPlausibleToken accepts github_pat_ + 40 word chars', core.isPlausibleToken(VALID_PAT) === true);
  ok('isPlausibleToken accepts 255 chars', core.isPlausibleToken('a'.repeat(255)) === true);
  ok('isPlausibleToken rejects short', core.isPlausibleToken('a'.repeat(19)) === false);
  ok('isPlausibleToken rejects 256 chars', core.isPlausibleToken('a'.repeat(256)) === false);
  ok('isPlausibleToken rejects spaces', core.isPlausibleToken('github_pat_ ' + 'a'.repeat(30)) === false);
  ok('isPlausibleToken rejects CRLF inside', core.isPlausibleToken('github_pat_' + 'a'.repeat(20) + '\r\n' + 'a'.repeat(20)) === false);
  ok('isPlausibleToken rejects non-strings',
    core.isPlausibleToken(null) === false &&
    core.isPlausibleToken(undefined) === false &&
    core.isPlausibleToken(12345) === false &&
    core.isPlausibleToken({}) === false);

  // A.3 setToken, clearToken, getCache, throwing storage
  const storage = makeStorage();
  globalThis.localStorage = storage;
  storage.setItem(core.KEY_CACHE, JSON.stringify(core.sample(NOW)));
  ok('setToken trims and returns true', core.setToken('  ' + VALID_PAT + '\n ') === true);
  ok('setToken stores trimmed token', core.getToken() === VALID_PAT);
  ok('setToken clears cache', storage.getItem(core.KEY_CACHE) === null);

  storage.setItem(core.KEY_CACHE, JSON.stringify(core.sample(NOW)));
  ok('setToken refuses bad input', core.setToken('bad') === false);
  ok('setToken bad input leaves stored token unchanged', core.getToken() === VALID_PAT);

  core.clearToken();
  ok('clearToken removes both keys', storage.getItem(core.KEY_TOKEN) === null && storage.getItem(core.KEY_CACHE) === null);

  storage.setItem(core.KEY_CACHE, 'not json');
  ok('getCache returns null for junk', core.getCache() === null);
  storage.setItem(core.KEY_CACHE, JSON.stringify({ schema: 2, published_at: NOW }));
  ok('getCache returns null for wrong schema', core.getCache() === null);
  storage.setItem(core.KEY_CACHE, JSON.stringify({
    schema: 1,
    published_at: NOW,
    token: 'leaked',
    claude: { saved_at: NOW, extraKey: 'bad', five_hour: { used_percentage: 12, resets_at: NOW + 100, cost_usd: 9 } },
  }));
  const cachedSanitized = core.getCache();
  const cachedStr = JSON.stringify(cachedSanitized);
  ok('getCache sanitizes tampered cache', cachedSanitized !== null && !cachedStr.includes('leaked') && !cachedStr.includes('extraKey') && !cachedStr.includes('cost_usd'));

  globalThis.localStorage = makeThrowingStorage();
  let threw = false;
  let gt, st, gc;
  try {
    gt = core.getToken();
    st = core.setToken(VALID_PAT);
    core.clearToken();
    gc = core.getCache();
  } catch {
    threw = true;
  }
  ok('throwing storage never throws', !threw);
  ok('throwing storage getToken -> null', gt === null);
  ok('throwing storage setToken -> false', st === false);
  ok('throwing storage getCache -> null', gc === null);

  // A.4 refresh
  globalThis.localStorage = storage;
  storage.clear();
  const spy = spyConsole();
  try {
    let fetchCalls = 0;
    globalThis.fetch = async () => { fetchCalls++; return { ok: true, status: 200, text: async () => '{}' }; };
    const noTokRes = await core.refresh();
    ok('refresh without token -> no-token', noTokRes.ok === false && noTokRes.code === 'no-token');
    ok('refresh without token never calls fetch', fetchCalls === 0);

    core.setToken(VALID_PAT);
    let capturedUrl = null;
    let capturedOpts = null;
    fetchCalls = 0;
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      capturedUrl = url;
      capturedOpts = opts;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ...core.sample(NOW), token: VALID_PAT, cost_usd: 55 }),
      };
    };
    const okRes = await core.refresh();
    ok('refresh with token calls fetch once', fetchCalls === 1);
    const parsedUrl = new URL(capturedUrl);
    ok('refresh calls URL_USAGE on api.github.com https',
      capturedUrl === core.URL_USAGE && parsedUrl.protocol === 'https:' && parsedUrl.hostname === 'api.github.com');
    ok('refresh sends Authorization Bearer header',
      capturedOpts && capturedOpts.headers && capturedOpts.headers.Authorization === 'Bearer ' + VALID_PAT);
    ok('refresh sets security fetch options',
      capturedOpts.cache === 'no-store' &&
      capturedOpts.credentials === 'omit' &&
      capturedOpts.redirect === 'error' &&
      capturedOpts.referrerPolicy === 'no-referrer');
    ok('refresh does not put token in URL', !capturedUrl.includes(VALID_PAT));
    ok('refresh 200 returns ok', okRes.ok === true && okRes.payload && okRes.payload.schema === 1);
    const rawCached = storage.getItem(core.KEY_CACHE);
    ok('refresh 200 writes sanitized cache without token',
      rawCached !== null && !rawCached.includes(VALID_PAT) && !rawCached.includes('cost_usd'));

    const sentinelCache = JSON.stringify(core.sample(NOW - 5));
    const failureCases = [
      ['401 -> auth', 'auth', async () => ({ ok: false, status: 401, text: async () => '' })],
      ['403 -> denied', 'denied', async () => ({ ok: false, status: 403, text: async () => '' })],
      ['429 -> denied', 'denied', async () => ({ ok: false, status: 429, text: async () => '' })],
      ['404 -> missing', 'missing', async () => ({ ok: false, status: 404, text: async () => '' })],
      ['500 -> http', 'http', async () => ({ ok: false, status: 500, text: async () => '' })],
      ['reject -> offline', 'offline', async () => { throw new Error('network error'); }],
      ['non-JSON -> format', 'format', async () => ({ ok: true, status: 200, text: async () => '<html>bad</html>' })],
      ['wrong schema -> format', 'format', async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ schema: 2, published_at: NOW }) })],
      ['>200000 chars -> format', 'format', async () => ({ ok: true, status: 200, text: async () => JSON.stringify(core.sample(NOW)) + ' '.repeat(200005) })],
    ];
    for (const [label, expectedCode, fn] of failureCases) {
      storage.setItem(core.KEY_CACHE, sentinelCache);
      globalThis.fetch = fn;
      const r = await core.refresh();
      ok(`refresh ${label}`, r.ok === false && r.code === expectedCode, r);
      ok(`refresh ${label} leaves cache untouched`, storage.getItem(core.KEY_CACHE) === sentinelCache);
      ok(`refresh ${label} message excludes token`, !(r.message || '').includes(VALID_PAT));
    }

    // Token removed while fetch pending
    storage.setItem(core.KEY_CACHE, sentinelCache);
    globalThis.fetch = async () => {
      storage.removeItem(core.KEY_TOKEN);
      return { ok: true, status: 200, text: async () => JSON.stringify(core.sample(NOW)) };
    };
    const removedRes = await core.refresh();
    ok('refresh token removed mid-flight -> changed', removedRes.ok === false && removedRes.code === 'changed');
    ok('refresh token removed mid-flight writes no cache', storage.getItem(core.KEY_CACHE) === sentinelCache);

    // Token replaced while fetch pending
    core.setToken(VALID_PAT);
    storage.setItem(core.KEY_CACHE, sentinelCache);
    globalThis.fetch = async () => {
      storage.setItem(core.KEY_TOKEN, OTHER_PAT);
      return { ok: true, status: 200, text: async () => JSON.stringify(core.sample(NOW)) };
    };
    const replacedRes = await core.refresh();
    ok('refresh token replaced mid-flight -> changed', replacedRes.ok === false && replacedRes.code === 'changed');
    ok('refresh token replaced mid-flight writes no cache', storage.getItem(core.KEY_CACHE) === sentinelCache);
    ok('refresh changed message excludes tokens',
      !(replacedRes.message || '').includes(VALID_PAT) && !(replacedRes.message || '').includes(OTHER_PAT));

    ok('core refresh never calls console.*', spy.calls.length === 0, spy.calls);
  } finally {
    spy.restore();
  }

  // A.5 Rules
  ok('duration(0)', core.duration(0) === '<1m');
  ok('duration(59)', core.duration(59) === '<1m');
  ok('duration(60)', core.duration(60) === '1m');
  ok('duration(3700)', core.duration(3700) === '1h 1m');
  ok('duration(90000)', core.duration(90000) === '1d 1h');

  ok('countdown null -> no data', core.countdown(null, 1000) === 'no data');
  ok('countdown 0 -> no data', core.countdown(0, 1000) === 'no data');
  ok('countdown equal -> reset due', core.countdown(1000, 1000) === 'reset due');
  ok('countdown past -> reset due', core.countdown(900, 1000) === 'reset due');
  ok('countdown future -> resets ...', core.countdown(1360, 1000) === 'resets 6m');

  ok('tokens(999)', core.tokens(999) === '999');
  ok('tokens(1000)', core.tokens(1000) === '1.0k');
  ok('tokens(99949)', core.tokens(99949) === '99.9k');
  ok('tokens(99950)', core.tokens(99950) === '100k');
  ok('tokens(999500)', core.tokens(999500) === '1.0M');
  ok('tokens(99950000)', core.tokens(99950000) === '100M');
  ok('tokens(999500000)', core.tokens(999500000) === '1.0B');

  ok('usageLevel(69.9)', core.usageLevel(69.9) === 'ok');
  ok('usageLevel(70)', core.usageLevel(70) === 'caution');
  ok('usageLevel(89.9)', core.usageLevel(89.9) === 'caution');
  ok('usageLevel(90)', core.usageLevel(90) === 'critical');

  ok('isStale 1800 -> false', core.isStale(1000, 2800) === false);
  ok('isStale 1801 -> true', core.isStale(1000, 2801) === true);
  ok('isStale null -> true', core.isStale(null, 2800) === true);

  // A.6 pace
  const LEN = 10000;
  const pace100 = core.pace({ used_percentage: 100, resets_at: NOW + 5000 }, LEN, NOW, NOW);
  ok('pace limit reached at 100', pace100.text === 'limit reached' && pace100.level === 'critical');

  const paceEarly = core.pace({ used_percentage: 20, resets_at: NOW + 9600 }, LEN, NOW, NOW);
  ok('pace empty text in first 5%', paceEarly.text === '' && paceEarly.level === 'ok' && paceEarly.elapsed !== null);

  const paceSlow = core.pace({ used_percentage: 20, resets_at: NOW + 5000 }, LEN, NOW, NOW);
  ok('pace on track when slow', paceSlow.text === 'on track' && paceSlow.level === 'ok');

  const paceFast = core.pace({ used_percentage: 80, resets_at: NOW + 5000 }, LEN, NOW, NOW);
  ok('pace critical limit in ... when fast', paceFast.level === 'critical' && paceFast.text.startsWith('limit in '));

  const paceCaution = core.pace({ used_percentage: 51, resets_at: NOW + 5000 }, LEN, NOW, NOW);
  ok('pace caution when slightly early', paceCaution.level === 'caution' && paceCaution.text.startsWith('limit in '));

  const pacePassed = core.pace({ used_percentage: 50, resets_at: NOW }, LEN, NOW, NOW);
  ok('pace no text when reset passed', pacePassed.text === '' && pacePassed.elapsed === null);

  const paceNoReset = core.pace({ used_percentage: 50, resets_at: null }, LEN, NOW, NOW);
  ok('pace no text when no reset time', paceNoReset.text === '' && paceNoReset.elapsed === null);

  // A.7 meters
  const sampleMeters = core.meters(core.sample(NOW), NOW);
  ok('meters returns 6 entries in order',
    JSON.stringify(sampleMeters.map((m) => m.id)) === JSON.stringify(['claude5', 'claude7', 'gemini5', 'gemini7', 'other5', 'other7']));

  const edgeMeters = core.meters({
    schema: 1,
    published_at: NOW,
    claude: { saved_at: NOW, five_hour: { used_percentage: 140, resets_at: NOW + 1000 }, seven_day: { used_percentage: 50, resets_at: NOW - 1 } },
    agy: { saved_at: NOW, gemini_5h: { used_percentage: -5, resets_at: NOW + 1000 }, gemini_7d: null, other_5h: { used_percentage: 20, resets_at: NOW }, other_7d: null },
  }, NOW);
  ok('meters clamps 140->100', edgeMeters[0].percent === 100);
  ok('meters reset passed -> null', edgeMeters[1].percent === null && edgeMeters[4].percent === null);
  ok('meters clamps -5->0', edgeMeters[2].percent === 0);
  ok('meters missing window -> null', edgeMeters[3].percent === null && edgeMeters[5].percent === null);

  const nullMeters = core.meters(null, NOW);
  ok('meters(null, now) works', nullMeters.length === 6 && nullMeters.every((m) => m.percent === null));

  // A.8 modelName, modelInfo, modelGroups, theme.css
  ok('modelName claude-sonnet-5-5', core.modelName('claude-sonnet-5-5') === 'Claude Sonnet 5.5');
  ok('modelName gemini-3.8-flash', core.modelName('gemini-3.8-flash') === 'Gemini 3.8 Flash');
  ok('modelName gpt-oss-120b', core.modelName('gpt-oss-120b') === 'GPT OSS 120b');

  const expectedInfos = [
    ['claude-opus-5-5', 'claude-opus'],
    ['claude-sonnet-5-5', 'claude-sonnet'],
    ['claude-haiku-5-5', 'claude-haiku'],
    ['claude-fable-1', 'claude-fable'],
    ['gemini-4-neon', 'gemini-neon'],
    ['gemini-4-carbon', 'gemini-carbon'],
    ['gemini-4-hydrogen', 'gemini-hydrogen'],
    ['gemini-4-argon', 'gemini-argon'],
    ['gemini-3.8-flash', 'gemini-flash'],
    ['gemini-pro-orchestrator-neon', 'gemini-orchestrator'],
    ['gpt-oss-120b', 'gpt-base'],
    ['claude-unknown-1', 'claude-base'],
    ['gemini-unknown-1', 'gemini-base'],
  ];
  const themeCss = fs.readFileSync(path.join(ROOT, 'theme.css'), 'utf8');
  for (const [family, expectedKey] of expectedInfos) {
    const info = core.modelInfo(family);
    ok(`modelInfo(${family}) -> ${expectedKey}`, info.key === expectedKey, info);
    const ruleRe = new RegExp('\\.m-' + info.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
    ok(`theme.css has .m-${info.key}`, ruleRe.test(themeCss));
  }

  ok('modelGroups null -> []', core.modelGroups(null, 'seven_day').length === 0);
  ok('modelGroups empty -> []', core.modelGroups({ schema: 1, published_at: NOW, models: { saved_at: NOW, five_hour: [], seven_day: [] } }, 'seven_day').length === 0);

  const groups = core.modelGroups(core.sample(NOW), 'seven_day');
  ok('modelGroups order Claude, Gemini, GPT',
    JSON.stringify(groups.map((g) => g.maker)) === JSON.stringify(['claude', 'gemini', 'gpt']));
  ok('modelGroups rows sorted by tokens desc', groups.every((g) => g.rows.every((r, i) => i === 0 || g.rows[i - 1].total >= r.total)));
  const groupShareSum = groups.reduce((s, g) => s + g.share, 0);
  const rowShareSum = groups.reduce((s, g) => s + g.rows.reduce((rs, r) => rs + r.share, 0), 0);
  ok('modelGroups shares sum to 1', Math.abs(groupShareSum - 1) < 1e-9 && Math.abs(rowShareSum - 1) < 1e-9);
}

async function runWidget(options) {
  const scriptFile = options.file || 'widget/AIWatchWidget.js';
  const src = fs.readFileSync(path.join(ROOT, scriptFile), 'utf8');
  const keychainMap = options.keychain || new Map();
  const filesMap = options.files || new Map();
  const requests = [];
  const addedTexts = [];
  const drawnTexts = [];
  const fillRects = [];
  const allStacks = [];
  const consoleCalls = [];
  let setWidgetCalls = 0;
  let completeCalls = 0;
  let setWidgetResult = null;

  class Point { constructor(x, y) { this.x = x; this.y = y; } }
  class Size { constructor(w, h) { this.width = w; this.height = h; } }
  class Rect { constructor(x, y, w, h) { this.x = x; this.y = y; this.width = w; this.height = h; } }
  class Color {
    constructor(hex, alpha = 1) { this.hex = hex; this.alpha = alpha; }
    static white() { return new Color('#FFFFFF'); }
    static dynamic(light, dark) { return { light, dark }; }
  }
  class Path {
    constructor() { this.lines = []; }
    addLines(dots) { this.lines.push(dots); }
  }
  class LinearGradient {
    constructor() { this.colors = []; this.locations = []; this.startPoint = null; this.endPoint = null; }
  }
  class DateFormatter {
    constructor() { this.dateFormat = ''; }
    string(d) { return d.toISOString().slice(11, 16); }
  }
  const Font = {
    semiboldRoundedSystemFont: (n) => ({ style: 'semiboldRounded', size: n }),
    mediumSystemFont: (n) => ({ style: 'medium', size: n }),
    semiboldSystemFont: (n) => ({ style: 'semibold', size: n }),
    systemFont: (n) => ({ style: 'regular', size: n }),
  };
  class DrawContext {
    constructor() { this.size = null; this.opaque = false; this.respectScreenScale = false; }
    setLineWidth() {}
    setStrokeColor() {}
    strokeEllipse() {}
    addPath() {}
    strokePath() {}
    setFillColor() {}
    fillEllipse() {}
    fillRect(r) { fillRects.push(r); }
    setTextAlignedCenter() {}
    setTextColor() {}
    setFont() {}
    drawTextInRect(str) { drawnTexts.push(String(str)); }
    getImage() { return { image: true }; }
  }
  function makeText(val, owner) {
    addedTexts.push(String(val));
    const t = { text: String(val), font: null, textColor: null, textOpacity: 1, lineLimit: 0, minimumScaleFactor: 1, centerAlignText() {} };
    if (owner) owner.texts.push(t);
    return t;
  }
  function makeImage(img, owner) {
    const i = { image: img, imageSize: null, imageOpacity: 1, centerAlignImage() {} };
    if (owner) owner.images.push(i);
    return i;
  }
  function makeStack() {
    const s = {
      size: null,
      url: undefined,
      stacks: [],
      texts: [],
      images: [],
      layoutVertically() {},
      centerAlignContent() {},
      topAlignContent() {},
      items: [],
      addSpacer(n) { s.items.push(n === undefined ? 'flex' : 'gap'); },
      addStack() { const child = makeStack(); s.stacks.push(child); s.items.push('stack'); return child; },
      addImage(img) { s.items.push('image'); return makeImage(img, s); },
      addText(val) { s.items.push('text'); return makeText(val, s); },
    };
    allStacks.push(s);
    return s;
  }
  class ListWidget {
    constructor() {
      this.refreshAfterDate = null;
      this.addAccessoryWidgetBackground = false;
      this.backgroundGradient = null;
      this.backgroundColor = null;
      this.url = undefined;
      this.stacks = [];
      this.texts = [];
      this.images = [];
    }
    setPadding() {}
    addText(val) { return makeText(val, this); }
    addSpacer() {}
    addStack() { const child = makeStack(); this.stacks.push(child); return child; }
    addImage(img) { return makeImage(img, this); }
    async presentSmall() {}
    async presentMedium() {}
    async presentLarge() {}
    async presentAccessoryRectangular() {}
  }
  class Request {
    constructor(url) {
      this.url = url;
      this.headers = {};
      this.timeoutInterval = 0;
      this.onRedirect = null;
      this.response = { statusCode: 200 };
      requests.push(this);
    }
    async loadString() {
      if (options.onRequest) return await options.onRequest(this);
      return '';
    }
  }
  class Alert {
    constructor() {
      this.title = '';
      this.message = '';
      this.actions = [];
      this._fieldValue = '';
    }
    addSecureTextField() {}
    addAction(label) { this.actions.push(label); }
    addCancelAction(label) { this.actions.push(label); }
    addDestructiveAction(label) { this.actions.push(label); }
    textFieldValue() { return this._fieldValue; }
    async presentAlert() { return options.onPresentAlert ? await options.onPresentAlert(this) : 0; }
    async presentSheet() { return options.onPresentSheet ? await options.onPresentSheet(this) : -1; }
  }
  const Keychain = {
    contains: (k) => keychainMap.has(k),
    get: (k) => keychainMap.get(k),
    set: (k, v) => { keychainMap.set(k, String(v)); },
    remove: (k) => { keychainMap.delete(k); },
  };
  const FileManager = {
    local: () => ({
      documentsDirectory: () => '/docs',
      joinPath: (a, b) => `${a}/${b}`,
      fileExists: (p) => filesMap.has(p),
      readString: (p) => filesMap.get(p),
      writeString: (p, s) => { filesMap.set(p, String(s)); },
      remove: (p) => { filesMap.delete(p); },
    }),
  };
  const Script = {
    setWidget(w) { setWidgetCalls++; setWidgetResult = w; },
    complete() { completeCalls++; },
  };
  const spyCon = {};
  for (const m of ['log', 'warn', 'error', 'info', 'debug']) {
    spyCon[m] = (...a) => { consoleCalls.push([m, ...a]); };
  }

  const sandbox = {
    ...(options.device ? { Device: options.device } : {}),
    Keychain,
    FileManager,
    Request,
    ListWidget,
    DrawContext,
    Path,
    Point,
    Size,
    Rect,
    Color,
    Font,
    LinearGradient,
    DateFormatter,
    Alert,
    Script,
    config: { runsInApp: !!options.runsInApp, widgetFamily: options.widgetFamily },
    args: { widgetParameter: options.widgetParameter || '' },
    console: spyCon,
  };

  await vm.runInNewContext('(async () => {\n' + src + '\n})()', sandbox, { filename: scriptFile });
  return { keychainMap, filesMap, requests, addedTexts, drawnTexts, fillRects, allStacks, consoleCalls, setWidgetCalls, completeCalls, setWidgetResult };
}

async function testWidget() {
  const NOW = Math.floor(Date.now() / 1000);
  const VALID_PAT = 'github_pat_' + 'A1b2_'.repeat(8);
  const CACHE_PATH = '/docs/aiwatch-cache.json';
  const sampleBody = (extra = {}) => JSON.stringify({
    schema: 1,
    published_at: NOW - 60,
    claude: { saved_at: NOW - 60, five_hour: { used_percentage: 42, resets_at: NOW + 3600 }, seven_day: { used_percentage: 75, resets_at: NOW + 86400 } },
    agy: { saved_at: NOW - 60, gemini_5h: { used_percentage: 91, resets_at: NOW + 3600 }, gemini_7d: { used_percentage: 20, resets_at: NOW + 86400 }, other_5h: { used_percentage: 10, resets_at: NOW + 3600 } },
    models: { saved_at: NOW - 60, five_hour: [] },
    ...extra,
  });

  // Families
  const families = ['small', 'medium', 'large', 'accessoryCircular', 'accessoryRectangular', 'accessoryInline'];
  for (const fam of families) {
    let err = null;
    let res = null;
    try {
      res = await runWidget({
        widgetFamily: fam,
        widgetParameter: fam === 'accessoryCircular' ? 'gemini' : '',
        keychain: new Map([['aiwatch.token', VALID_PAT]]),
        onRequest: async (req) => { req.response = { statusCode: 200 }; return sampleBody(); },
      });
    } catch (e) {
      err = e;
    }
    ok(`widget family ${fam} runs without error`, err === null, err);
    ok(`widget family ${fam} calls setWidget & complete`, res && res.setWidgetCalls === 1 && res.completeCalls === 1);
  }

  // agy reset times: likely (≈), unused (first use), all three pools drawn
  const resets = await runWidget({
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: async (req) => { req.response = { statusCode: 200 }; return sampleBody({ agy: { saved_at: NOW - 60,
      gemini_5h: { used_percentage: 0, resets_at: NOW + 5 * 3600 }, gemini_7d: { used_percentage: 0, resets_at: NOW + 7 * 86400 },
      other_5h: { used_percentage: 10, resets_at: NOW + 3600 }, other_7d: { used_percentage: 60, resets_at: NOW + 3 * 86400, likely_resets_at: NOW + 86400 + 600 } } }); },
  });
  const rt = resets.addedTexts;
  ok('widget medium groups Claude, Gemini and agy C/G', ['Claude', 'Gemini', 'agy C/G'].every((g) => rt.includes(g)), rt);
  ok('widget home rings are 5h only: no 7d text or ring', !rt.some((x) => /7d$/.test(x)) && resets.setWidgetResult.stacks[0].stacks.length === 3, rt);
  ok('widget unused agy 5h window says first use', rt.filter((x) => x === 'first use').length === 1, rt);
  ok('widget 5h reset is a plain time, not marked ≈', rt.filter((x) => x.startsWith('≈')).length === 0, rt);
  ok('widget tap opens the app', resets.setWidgetResult.url === 'https://jnpechardo-stack.github.io/ai-watch-web/', resets.setWidgetResult.url);
  ok('widget reported resets have no marker in medium', rt.some((t) => /^(\w{3} )?\d\d:\d\d$/.test(t)), rt);

  // Large: all six rings; agy rounding (1% -> <1) and an unused window detected by its reset time
  const large = await runWidget({
    widgetFamily: 'large',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: async (req) => { req.response = { statusCode: 200 }; return sampleBody({ agy: { saved_at: NOW - 60,
      gemini_5h: { used_percentage: 1, resets_at: NOW + 4 * 3600 }, gemini_7d: { used_percentage: 1, resets_at: NOW - 60 + 7 * 86400 },
      other_5h: { used_percentage: 0, resets_at: null }, other_7d: { used_percentage: 68, resets_at: NOW + 4 * 86400, likely_resets_at: NOW + 86400 } } }); },
  });
  const lt = large.addedTexts;
  ok('widget large shows 5h and 7d for every pool', ['5h', '7d'].every((s) => lt.filter((x) => x.endsWith(s)).length === 3), lt);
  ok('widget large groups Claude, Gemini and agy C/G', ['Claude', 'Gemini', 'agy C/G'].every((g) => lt.includes(g)), lt);
  ok('widget agy 1% reads as <1', lt.filter((x) => x === '<1').length === 2, lt);
  ok('widget agy window resetting exactly 7d after reading says first use', lt.filter((x) => x === 'first use').length === 2, lt);
  ok('widget large marks the likely agy reset with ≈', lt.some((x) => x.startsWith('≈')), lt);
  ok('widget large keeps Claude percent whole', lt.includes('42') && lt.includes('75'), lt);

  // No token
  const noTok = await runWidget({ widgetFamily: 'small' });
  ok('widget no token makes no request', noTok.requests.length === 0);
  ok('widget no token asks to open Scriptable', noTok.addedTexts.some((t) => /open scriptable/i.test(t)), noTok.addedTexts);

  // With token: URL, redirect, cache sanitization, no token in text/console
  const withTok = await runWidget({
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: async (req) => {
      req.response = { statusCode: 200 };
      return sampleBody({ token: VALID_PAT, cost_usd: 99, session: 's', prompt: 'p' });
    },
  });
  ok('widget with token makes one request', withTok.requests.length === 1);
  const reqUrl = new URL(withTok.requests[0].url);
  ok('widget requests api.github.com https', reqUrl.protocol === 'https:' && reqUrl.hostname === 'api.github.com');
  ok('widget onRedirect() returns null', typeof withTok.requests[0].onRedirect === 'function' && withTok.requests[0].onRedirect() === null);
  const wCacheStr = withTok.filesMap.get(CACHE_PATH);
  const wCacheObj = wCacheStr ? JSON.parse(wCacheStr) : null;
  const hasOnlyKeys = (o, allowed) => o && typeof o === 'object' && Object.keys(o).every((k) => allowed.includes(k));
  ok('widget cache excludes token & extra keys',
    typeof wCacheStr === 'string' &&
    !wCacheStr.includes(VALID_PAT) &&
    hasOnlyKeys(wCacheObj, ['schema', 'claude', 'agy']) &&
    hasOnlyKeys(wCacheObj.claude, ['saved_at', 'five_hour', 'seven_day']) &&
    hasOnlyKeys(wCacheObj.agy, ['saved_at', 'gemini_5h', 'gemini_7d', 'other_5h', 'other_7d']));
  ok('widget text excludes token',
    !withTok.addedTexts.some((t) => t.includes(VALID_PAT)) && !withTok.drawnTexts.some((t) => t.includes(VALID_PAT)));
  ok('widget console never receives token', !JSON.stringify(withTok.consoleCalls).includes(VALID_PAT));

  // 401 shows Token rejected
  const auth401 = await runWidget({
    widgetFamily: 'small',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: async (req) => { req.response = { statusCode: 401 }; return ''; },
  });
  ok('widget 401 shows Token rejected', auth401.addedTexts.some((t) => t.includes('Token rejected')), auth401.addedTexts);

  // Thrown request shows saved numbers
  const savedCache = JSON.stringify({
    schema: 1,
    claude: { saved_at: NOW - 60, five_hour: { used_percentage: 42, resets_at: NOW + 3600 }, seven_day: { used_percentage: 15, resets_at: NOW + 86400 } },
    agy: { saved_at: NOW - 60, gemini_5h: { used_percentage: 33, resets_at: NOW + 3600 }, gemini_7d: { used_percentage: 10, resets_at: NOW + 86400 } },
  });
  const thrownMed = await runWidget({
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    files: new Map([[CACHE_PATH, savedCache]]),
    onRequest: async () => { throw new Error('offline'); },
  });
  ok('widget thrown request draws saved numbers (medium)', thrownMed.addedTexts.includes('42') && thrownMed.addedTexts.includes('33'), thrownMed.addedTexts);
  const thrownRect = await runWidget({
    widgetFamily: 'accessoryRectangular',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    files: new Map([[CACHE_PATH, savedCache]]),
    onRequest: async () => { throw new Error('offline'); },
  });
  ok('widget thrown request shows saved numbers (accessoryRectangular)',
    thrownRect.addedTexts.some((t) => t.includes('42%')) && thrownRect.addedTexts.some((t) => t.includes('33%')),
    thrownRect.addedTexts);

  // In app (runsInApp)
  const saveGood = await runWidget({
    runsInApp: true,
    files: new Map([[CACHE_PATH, savedCache]]),
    onPresentAlert: async (a) => {
      if (a.title === 'GitHub token') a._fieldValue = '  ' + VALID_PAT + '  ';
      return 0;
    },
    onPresentSheet: async () => -1,
  });
  ok('widget runsInApp plausible token stored', saveGood.keychainMap.get('aiwatch.token') === VALID_PAT);
  ok('widget runsInApp plausible token clears cache', !saveGood.filesMap.has(CACHE_PATH));

  let badAlertShown = false;
  const saveBad = await runWidget({
    runsInApp: true,
    files: new Map([[CACHE_PATH, savedCache]]),
    onPresentAlert: async (a) => {
      if (a.title === 'GitHub token') { a._fieldValue = 'too_short'; return 0; }
      badAlertShown = true;
      return 0;
    },
  });
  ok('widget runsInApp implausible token not stored', !saveBad.keychainMap.has('aiwatch.token') && badAlertShown);

  const removeTok = await runWidget({
    runsInApp: true,
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    files: new Map([[CACHE_PATH, savedCache]]),
    onPresentSheet: async (a) => a.actions.indexOf('Remove token'),
  });
  ok('widget runsInApp Remove token removes key and cache',
    !removeTok.keychainMap.has('aiwatch.token') && !removeTok.filesMap.has(CACHE_PATH));
}

async function testAgentCornerWidget() {
  const NOW = Math.floor(Date.now() / 1000);
  const VALID_PAT = 'github_pat_' + 'A1b2_'.repeat(8);
  const FILE = 'widget/AgentCornerWidget.js';
  // A cell keeps each item in its own centred row: gather texts and images from those rows.
  const cell = (c) => ({ ...c, texts: [...c.texts, ...c.stacks.flatMap((r) => r.texts)],
    images: [...c.images, ...c.stacks.flatMap((r) => r.images)] });
  const cellsOf = (row) => row.stacks.map(cell);
  const SPRITES_CACHE_PATH = '/docs/agentcorner-sprites.json';
  const spritesRaw = fs.readFileSync(path.join(ROOT, 'agents/sprites.json'), 'utf8');

  const R_WAIT = 'https://claude.ai/code/session_Wait0002b';
  const R_WORK = 'https://claude.ai/code/session_Work0001a';
  const R_CHEER = 'https://claude.ai/code/session_Cheer003c';
  const R_REST = 'https://claude.ai/code/session_Rest0004d';

  const makeFeed = (publishedAt, agents) => JSON.stringify({
    schema: 1,
    published_at: publishedAt,
    agents,
  });

  const fiveAgents = [
    { name: 'Mochi', species: 1, palette: 1, mood: 'working', title: 'Build widget', folder: 'ai-watch-web', remote: R_WORK, background: false },
    { name: 'Nori', species: 3, palette: 3, mood: 'working', title: 'Write docs', folder: 'handbook', remote: null, background: false },
    { name: 'Pixel', species: 0, palette: 0, mood: 'waiting', title: 'Approve migration', folder: 'payments-api', remote: R_WAIT, background: false },
    { name: 'Bramble', species: 2, palette: 2, mood: 'cheering', title: 'All tests green', folder: 'sync-engine', remote: R_CHEER, background: false },
    { name: 'Clover', species: 4, palette: 4, mood: 'resting', title: 'Standing by', folder: 'infra-ops', remote: R_REST, background: false },
  ];

  const route = (feedStr) => async (req) => {
    req.response = { statusCode: 200 };
    if (req.url.includes('sprites.json')) return spritesRaw;
    return feedStr;
  };

  // Static check: no console logging in AgentCornerWidget.js
  const acSrc = fs.readFileSync(path.join(ROOT, FILE), 'utf8');
  ok('AgentCornerWidget.js has no console logging', !/\bconsole\s*\./.test(acSrc));

  // Small layout: first (waiting) agent only, widget url = its remote, auth header checks
  const sm = await runWidget({
    file: FILE,
    widgetFamily: 'small',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 180, fiveAgents)),
  });
  ok('ac widget small calls setWidget & complete', sm.setWidgetCalls === 1 && sm.completeCalls === 1);
  ok('ac widget small puts waiting agent first with remote url',
    sm.setWidgetResult.url === R_WAIT &&
    sm.addedTexts.includes('Pixel') &&
    sm.addedTexts.includes('Needs you') &&
    !sm.addedTexts.includes('Mochi'),
    { url: sm.setWidgetResult.url, texts: sm.addedTexts });
  ok('ac widget small draws sprite rects', sm.fillRects.length > 0);
  const feedReq = sm.requests.find((r) => r.url.includes('agents.json'));
  const spritesReq = sm.requests.find((r) => r.url.includes('sprites.json'));
  ok('ac widget feed request has Authorization header and blocks redirects',
    feedReq &&
    feedReq.headers.Authorization === 'Bearer ' + VALID_PAT &&
    typeof feedReq.onRedirect === 'function' && feedReq.onRedirect() === null);
  ok('ac widget sprites request has NO Authorization header',
    spritesReq &&
    !Object.keys(spritesReq.headers || {}).some((k) => k.toLowerCase() === 'authorization'));
  ok('ac widget console never receives token', !JSON.stringify(sm.consoleCalls).includes(VALID_PAT));

  // Medium layout: 1 row of 4, per-stack urls, no-remote stack has no url & 45% opacity, waiting first, +1
  const med = await runWidget({
    file: FILE,
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 180, fiveAgents)),
  });
  ok('ac widget medium has 1 row with 4 agent stacks, then the footer row',
    med.setWidgetResult.stacks.length === 2 && med.setWidgetResult.stacks[0].stacks.length === 4);
  const medCells = cellsOf(med.setWidgetResult.stacks[0]);
  ok('ac widget cells centre sprite, name and status: each in a row with flexible space both sides',
    medCells.every((c) => c.stacks.length >= 3 &&
      c.stacks.every((r) => JSON.stringify(r.items) === '["flex","image","flex"]' || JSON.stringify(r.items) === '["flex","text","flex"]')) &&
    medCells.every((c) => c.size && c.size.width > 60 && c.size.height > 80),
    medCells.map((c) => c.stacks.map((r) => r.items)));
  {
    // One link per character, on its outer stack only: links nested inside each other do not
    // work in a widget (the tap opens Scriptable).
    const raw = med.setWidgetResult.stacks[0].stacks;
    const inner = (c) => [...c.stacks.map((r) => r.url), ...c.stacks.flatMap((r) => [...r.images, ...r.texts].map((x) => x.url))];
    ok('ac widget each character has exactly one link, on its outer stack, none nested inside',
      raw[0].url === R_WAIT && raw[1].url === R_WORK && raw[3].url === R_CHEER &&
      raw.every((c) => inner(c).every((u) => !u)), raw.map((c) => [c.url, ...inner(c)]));
    ok('ac widget cell without a session has no link', !raw[2].url, raw[2].url);
    ok('ac widget linked cells get a near-invisible fill so the whole cell is tappable',
      raw[0].backgroundColor && raw[0].backgroundColor.alpha === 0.01 && !raw[2].backgroundColor, [raw[0].backgroundColor, raw[2].backgroundColor]);
  }
  ok('ac widget medium orders waiting first',
    JSON.stringify(medCells.map((c) => c.texts[0].text)) === JSON.stringify(['Pixel', 'Mochi', 'Nori', 'Bramble']),
    medCells.map((c) => c.texts.map((t) => t.text)));
  ok('ac widget medium per-stack urls match remotes and no-remote has no url',
    medCells[0].url === R_WAIT &&
    medCells[1].url === R_WORK &&
    !medCells[2].url &&
    medCells[3].url === R_CHEER,
    medCells.map((c) => c.url));
  ok('ac widget medium no-remote stack dimmed to 45%',
    medCells[2].images[0].imageOpacity === 0.45 &&
    medCells[2].texts.every((t) => t.textOpacity === 0.45));
  {
    // Scriptable lets a widget-wide link override its parts, so with characters shown there is none;
    // the footer row (and its text) opens the Agents page instead.
    const foot = med.setWidgetResult.stacks[1];
    ok('ac widget medium has no widget-wide link; the footer opens the Agents page',
      !med.setWidgetResult.url && foot.url === 'https://jnpechardo-stack.github.io/ai-watch-web/agents/' && !foot.texts[0].url &&
      foot.texts[0].text.endsWith('Open Agent Corner ›'), [med.setWidgetResult.url, foot.url, foot.texts.map((t) => t.text)]);
  }
  ok('ac widget medium: idle agent left out only for lack of room (+1 more), shows Updated 3m ago',
    !medCells.some((c) => c.texts[0].text === 'Clover') &&
    !med.addedTexts.some((t) => t.includes('idle')) &&
    med.addedTexts.some((t) => t.includes('+1 more')) &&
    med.addedTexts.some((t) => t.includes('Updated 3m ago')),
    med.addedTexts);

  // Large layout: active agents first, then idle ones fill spare slots (3 columns, 2 rows), titles, per-stack urls
  const lg = await runWidget({
    file: FILE,
    widgetFamily: 'large',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 180, fiveAgents)),
  });
  const lgRows = lg.setWidgetResult.stacks.slice(0, -1); // last stack is the footer
  const lgCells = lgRows.flatMap(cellsOf).filter((c) => c.texts.length);
  ok('ac widget large: 3 x 2 grid, active agents first, idle one fills a spare slot, short row padded to 3',
    lgRows.length === 2 && lgRows.every((r) => r.stacks.length === 3) && lgCells.length === 5 &&
    lgCells[4].texts[0].text === 'Clover', lgRows.map((r) => r.stacks.length));
  ok('ac widget large: 3 touching cells per row fill the width, rows share the height, no gaps between them',
    lgRows.every((r) => r.items.filter((i) => i === 'stack').length === 3 &&
      JSON.stringify(r.items) === '["flex","stack","stack","stack","flex"]') &&
    lgCells.every((c) => c.size && c.size.width >= 90 && c.size.height >= 120), lgRows.map((r) => r.items));
  {
    // Phone sizes: cells fit the content width and rows plus footer fit the widget height.
    const REAL = { 375: [321, 324], 390: [338, 354], 430: [364, 382] };
    for (const [sw, [ww, wh]] of Object.entries(REAL)) {
      const r = await runWidget({ file: FILE, widgetFamily: 'large', device: { screenSize: () => ({ width: +sw, height: 844 }) },
        keychain: new Map([['aiwatch.token', VALID_PAT]]), onRequest: route(makeFeed(NOW - 60, fiveAgents)) });
      const cell = r.setWidgetResult.stacks[0].stacks[0].size;
      ok('ac widget large fits a ' + sw + ' pt phone (' + ww + 'x' + wh + ')',
        cell.width * 3 <= ww - 20 && cell.height * 2 + 24 + 18 <= wh, [cell.width, cell.height]);
    }
    for (const [name, dev] of [['landscape', { screenSize: () => ({ width: 844, height: 390 }) }],
      ['iPad', { screenSize: () => ({ width: 1024, height: 1366 }) }], ['throwing', { screenSize: () => { throw new Error('x'); } }]]) {
      const r = await runWidget({ file: FILE, widgetFamily: 'large', device: dev, keychain: new Map([['aiwatch.token', VALID_PAT]]),
        onRequest: route(makeFeed(NOW - 60, fiveAgents)) });
      const cell = r.setWidgetResult.stacks[0].stacks[0].size;
      ok('ac widget large grid sizes stay phone-sized with Device ' + name, cell.width <= 104 && cell.height * 2 + 24 + 18 <= 382, [cell.width, cell.height]);
    }
  }
  ok('ac widget footer row has a size and a near-invisible fill, so its whole strip is tappable',
    lg.setWidgetResult.stacks[2].size.height > 0 && lg.setWidgetResult.stacks[2].backgroundColor.alpha === 0.01);
  ok('ac widget large: no widget-wide link; empty pad cell and footer open the Agents page',
    !lg.setWidgetResult.url && lgRows[1].stacks[2].url === 'https://jnpechardo-stack.github.io/ai-watch-web/agents/' &&
    lg.setWidgetResult.stacks[2].url === 'https://jnpechardo-stack.github.io/ai-watch-web/agents/' && lg.addedTexts.includes('Open Agent Corner ›'), lg.addedTexts);
  ok('ac widget large: no titles, no Updated or idle text, per-stack urls',
    !lg.addedTexts.includes('Approve migration') && !lg.addedTexts.some((t) => /Updated|idle/.test(t)) &&
    lgCells[0].url === R_WAIT && !lgCells[2].url && lgCells[3].url === R_CHEER, lg.addedTexts);
  {
    // 14 agents (10 working, 4 idle): 6 slots, all working; the 8 left out counted in the footer
    const lots = Array.from({ length: 14 }, (_, i) => ({ name: 'A' + i, species: i % 7, palette: i % 6,
      mood: i < 10 ? 'working' : 'resting', title: 't' + i, folder: 'f', remote: 'https://claude.ai/code/session_Lots' + String(i).padStart(4, '0') + 'z', background: false }));
    const big = await runWidget({ file: FILE, widgetFamily: 'large', keychain: new Map([['aiwatch.token', VALID_PAT]]), onRequest: route(makeFeed(NOW - 60, lots)) });
    const rows = big.setWidgetResult.stacks.slice(0, -1);
    ok('ac widget large shows 6 agents in 2 rows of 3', rows.length === 2 && rows.every((r) => r.stacks.length === 3), rows.map((r) => r.stacks.length));
    ok('ac widget large footer shows only agents left out', big.addedTexts.includes('+8 more · Open Agent Corner ›'), big.addedTexts);
  }

  // More active agents than slots: needs-you first, then working, then done; idle only fill spare slots
  const R_X = (n) => 'https://claude.ai/code/session_Many000' + n + 'z';
  const many = [
    { name: 'IdleA', species: 0, palette: 0, mood: 'resting', title: '', folder: 'a', remote: R_X(1), background: false },
    { name: 'IdleB', species: 1, palette: 1, mood: 'sleeping', title: '', folder: 'b', remote: R_X(2), background: false },
    { name: 'DoneA', species: 2, palette: 2, mood: 'cheering', title: '', folder: 'c', remote: R_X(3), background: false },
    { name: 'WorkA', species: 3, palette: 3, mood: 'working', title: '', folder: 'd', remote: R_X(4), background: false },
    { name: 'WorkB', species: 4, palette: 4, mood: 'working', title: '', folder: 'e', remote: R_X(5), background: false },
    { name: 'WaitA', species: 5, palette: 5, mood: 'waiting', title: '', folder: 'f', remote: R_X(6), background: false },
    { name: 'WorkC', species: 6, palette: 0, mood: 'working', title: '', folder: 'g', remote: R_X(7), background: false },
  ];
  const manyMed = await runWidget({
    file: FILE,
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 60, many)),
  });
  ok('ac widget medium picks needs-you then working agents over done and idle',
    JSON.stringify(cellsOf(manyMed.setWidgetResult.stacks[0]).map((c) => c.texts[0].text)) ===
      JSON.stringify(['WaitA', 'WorkA', 'WorkB', 'WorkC']),
    cellsOf(manyMed.setWidgetResult.stacks[0]).map((c) => c.texts[0].text));
  ok('ac widget medium footer counts every agent left out',
    manyMed.addedTexts.some((t) => t.includes('+3 more') && !t.includes('idle')), manyMed.addedTexts);
  const manySm = await runWidget({
    file: FILE,
    widgetFamily: 'small',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 60, many)),
  });
  ok('ac widget small shows the agent that needs you', manySm.setWidgetResult.url === R_X(6));
  ok('ac widget small counts the other agents as +N more', manySm.addedTexts.some((t) => t.includes('+6 more')), manySm.addedTexts);

  // Sessions open but none active: idle agents still show; no sessions at all: "No Claude sessions open"
  const idleOnly = await runWidget({
    file: FILE,
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 60, many.slice(0, 2))),
  });
  const idleCells = idleOnly.setWidgetResult.stacks.length ? cellsOf(idleOnly.setWidgetResult.stacks[0]) : [];
  ok('ac widget all-idle still shows the idle agents (at least one)',
    !idleOnly.addedTexts.includes('No Claude sessions open') &&
    JSON.stringify(idleCells.map((c) => c.texts[0].text)) === JSON.stringify(['IdleB', 'IdleA']) &&
    idleCells[0].texts.some((t) => t.text === 'Idle'),
    idleCells.map((c) => c.texts.map((t) => t.text)));
  const idleSm = await runWidget({ file: FILE, widgetFamily: 'small', keychain: new Map([['aiwatch.token', VALID_PAT]]), onRequest: route(makeFeed(NOW - 60, many.slice(0, 2))) });
  ok('ac widget small all-idle shows one idle agent', idleSm.addedTexts.includes('IdleB') && idleSm.setWidgetResult.url === R_X(2), idleSm.addedTexts);
  const none = await runWidget({
    file: FILE,
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 60, [])),
  });
  ok('ac widget no sessions shows No Claude sessions open',
    none.addedTexts.includes('No Claude sessions open'), none.addedTexts);
  ok('ac widget no sessions: whole widget opens the Agents page', none.setWidgetResult.url === 'https://jnpechardo-stack.github.io/ai-watch-web/agents/');

  // Stale feed (>7m) shows "Mac offline" and dims all characters to 45%
  const stale = await runWidget({
    file: FILE,
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 600, fiveAgents)),
  });
  ok('ac widget stale feed shows Mac offline', stale.addedTexts.some((t) => t.includes('Mac offline')), stale.addedTexts);
  {
    // GitHub refuses the token while a saved feed exists: say "Token rejected", not "Mac offline"
    const saved = new Map([['/docs/agentcorner-cache.json', makeFeed(NOW - 3600, fiveAgents)]]);
    const rej = await runWidget({
      file: FILE, widgetFamily: 'medium', files: saved,
      keychain: new Map([['aiwatch.token', VALID_PAT]]),
      onRequest: async (req) => {
        if (String(req.url).includes('agents.json')) { req.response = { statusCode: 401 }; return '{}'; }
        return route(makeFeed(NOW - 60, fiveAgents))(req);
      },
    });
    ok('ac widget failed fetch with saved feed names the problem, not Mac offline',
      rej.addedTexts.some((t) => t.startsWith('Token rejected · saved')) && !rej.addedTexts.some((t) => t.includes('Mac offline')), rej.addedTexts);
  }
  ok('ac widget stale feed dims all characters to 45%',
    cellsOf(stale.setWidgetResult.stacks[0]).every((c) =>
      c.images[0].imageOpacity === 0.45 && c.texts.every((t) => t.textOpacity === 0.45)));

  // Unsafe remote: javascript:alert(1) yields no url
  const badRemoteAgents = [
    { name: 'Evil', species: 0, palette: 0, mood: 'waiting', title: 'XSS', folder: 'x', remote: 'javascript:alert(1)', background: false },
  ];
  const badRemoteMed = await runWidget({
    file: FILE,
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 60, badRemoteAgents)),
  });
  ok('ac widget javascript: remote yields no url (medium)', !badRemoteMed.setWidgetResult.stacks[0].stacks[0].url);
  const badRemoteSm = await runWidget({
    file: FILE,
    widgetFamily: 'small',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    onRequest: route(makeFeed(NOW - 60, badRemoteAgents)),
  });
  ok('ac widget javascript: remote falls back to the Agents page (small)', badRemoteSm.setWidgetResult.url === 'https://jnpechardo-stack.github.io/ai-watch-web/agents/');

  // No token
  const noTok = await runWidget({ file: FILE, widgetFamily: 'medium' });
  ok('ac widget no token makes no request', noTok.requests.length === 0);
  ok('ac widget no token asks to open Scriptable', noTok.addedTexts.some((t) => /open scriptable/i.test(t)), noTok.addedTexts);

  // Invalid sprites cache is re-fetched; valid fresh sprites cache is reused without fetching
  const badCacheFiles = new Map([[SPRITES_CACHE_PATH, '{"invalid":true}']]);
  const refetch = await runWidget({
    file: FILE,
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    files: badCacheFiles,
    onRequest: route(makeFeed(NOW - 60, fiveAgents)),
  });
  ok('ac widget invalid sprites cache is re-fetched',
    refetch.requests.some((r) => r.url.includes('sprites.json')) &&
    refetch.fillRects.length > 0);
  const reuse = await runWidget({
    file: FILE,
    widgetFamily: 'medium',
    keychain: new Map([['aiwatch.token', VALID_PAT]]),
    files: refetch.filesMap,
    onRequest: route(makeFeed(NOW - 60, fiveAgents)),
  });
  ok('ac widget valid fresh sprites cache avoids re-fetch',
    !reuse.requests.some((r) => r.url.includes('sprites.json')) &&
    reuse.fillRects.length > 0);
}

function getTrackedFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' });
    return out.split('\0').filter(Boolean);
  } catch {
    const out = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else out.push(path.relative(ROOT, full));
      }
    };
    walk(ROOT);
    return out;
  }
}

async function testNotStarted() {
  const core = require(path.join(ROOT, 'core.js'));
  const p = core.sanitize({ schema: 1, published_at: 1700000000, agy: { saved_at: 1700000000, other_5h: { used_percentage: 0, resets_at: 0 } } });
  const m = core.meters(p, 1700000000).find((x) => x.id === 'other5');
  ok('meters: a window that has not begun says so', m.percent === 0 && m.countdown === 'not started', m);

  {
    const T = 1700000000, D = 86400;
    const w = (u, r, l) => ({ used_percentage: u, resets_at: r, likely_resets_at: l });
    const pl = { schema: 1, published_at: T, claude: { saved_at: T, five_hour: null, seven_day: w(40, T + 2 * D, T + D) },
      agy: { saved_at: T, gemini_5h: w(0, T + 5 * 3600), gemini_7d: w(0, T + 7 * D),
        other_5h: w(10, T + 3600), other_7d: w(60, T + 4 * D, T + D) } };
    const by = Object.fromEntries(core.meters(core.sanitize(pl), T).map((x) => [x.id, x]));
    ok('reset: unused agy window says starts on first use', by.gemini7.countdown === 'starts on first use' && by.gemini7.when === '' && by.gemini5.countdown === 'starts on first use', by.gemini7);
    ok('reset: agy likely reset shown with what agy says', by.other7.countdown === 'likely in 1d 0h' && by.other7.note.startsWith('agy says ') && by.other7.when !== '', by.other7);
    ok('reset: Claude ignores likely_resets_at', by.claude7.countdown === 'resets 2d 0h' && by.claude7.note === '' && /^[A-Z][a-z]{2} \d\d:\d\d$/.test(by.claude7.when), by.claude7);
    ok('reset: agy without likely uses reported', by.other5.countdown === 'resets 1h 0m' && by.other5.note === '', by.other5);
    const past = core.meters(core.sanitize(pl), T + D + 60).find((x) => x.id === 'other7');
    ok('reset: past likely reset says due any time', past.countdown === 'reset due any time' && past.percent === 60, past);
    ok('reset: pace measured against likely window', by.other7.pace.text.startsWith('limit in') || by.other7.pace.text === 'on track', by.other7.pace);
  }
  {
    // agy prints remaining rounded down: 1% used may be ~0.1%; reset = reading + window means unused
    const T = 1700000000, D = 86400;
    const pl = { schema: 1, published_at: T, claude: { saved_at: T, five_hour: { used_percentage: 1, resets_at: T + 3600 } },
      agy: { saved_at: T, gemini_7d: { used_percentage: 1, resets_at: T + 7 * D }, gemini_5h: { used_percentage: 1, resets_at: T + 3600 } } };
    const by = Object.fromEntries(core.meters(core.sanitize(pl), T + 30).map((x) => [x.id, x]));
    ok('rounding: agy 1% shows <1%', by.gemini7.shown === '<1%' && by.gemini5.shown === '<1%', [by.gemini7.shown, by.gemini5.shown]);
    ok('rounding: Claude 1% stays 1%', by.claude5.shown === '1%', by.claude5.shown);
    ok('unused: agy reset exactly 7d after reading says starts on first use', by.gemini7.countdown === 'starts on first use', by.gemini7);
    ok('unused: agy 1% with an earlier reset has started', by.gemini5.countdown.startsWith('resets'), by.gemini5);
  }
  {
    // agy prints <1% used as 0%: a reset well inside the window means it started (seen 2026-12-07)
    const T = 1700000000, D = 86400;
    const pl = { schema: 1, published_at: T, claude: { saved_at: T, five_hour: null },
      agy: { saved_at: T, gemini_7d: { used_percentage: 0, resets_at: T + 6 * D + 9 * 3600, likely_resets_at: T + 3 * D } } };
    const g = core.meters(core.sanitize(pl), T).find((x) => x.id === 'gemini7');
    ok('unused: agy 0% with an earlier reset has started', g.countdown === 'likely in 3d 0h' && g.note.startsWith('agy says '), g);
  }}

async function testBadJson() {
  const src = fs.readFileSync(path.join(ROOT, 'widget', 'AIWatchWidget.js'), 'utf8');
  ok('widget: unreadable 200 response is not reported as offline', /try \{ data = sanitize\(JSON\.parse\(text\)\); \} catch/.test(src));
}

function testStatic() {
  // index.html
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const cspTag = html.match(/<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i);
  const cspContent = cspTag ? (cspTag[0].match(/content="([^"]*)"/i) || [])[1] || '' : '';
  ok("index.html CSP contains default-src 'none'", cspContent.includes("default-src 'none'"));
  ok("index.html CSP contains connect-src 'self' https://api.github.com", cspContent.includes("connect-src 'self' https://api.github.com"));
  ok('index.html CSP has no unsafe-', !cspContent.includes('unsafe-'));
  const scriptMatches = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  const scriptOpenCount = (html.match(/<script\b/gi) || []).length;
  ok('index.html has no inline <script> body',
    scriptMatches.length === scriptOpenCount && scriptMatches.every((m) => m[1].trim() === ''));
  ok('index.html has no style= attribute', !/\sstyle\s*=/i.test(html));

  // app.js & agents/agents.js
  const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'eval(', 'localStorage', 'console.', "setAttribute('style'", 'setAttribute("style"']) {
    ok(`app.js has no ${forbidden}`, !appJs.includes(forbidden));
  }
  const agentsHtml = fs.readFileSync(path.join(ROOT, 'agents/index.html'), 'utf8');
  const aCspTag = agentsHtml.match(/<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i);
  const aCspContent = aCspTag ? (aCspTag[0].match(/content="([^"]*)"/i) || [])[1] || '' : '';
  ok("agents/index.html CSP contains default-src 'none'", aCspContent.includes("default-src 'none'"));
  ok("agents/index.html CSP contains connect-src 'self' https://api.github.com", aCspContent.includes("connect-src 'self' https://api.github.com"));
  ok('agents/index.html CSP has no unsafe-', !aCspContent.includes('unsafe-'));
  const aScriptMatches = [...agentsHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  const aScriptOpenCount = (agentsHtml.match(/<script\b/gi) || []).length;
  ok('agents/index.html has no inline <script> body',
    aScriptMatches.length === aScriptOpenCount && aScriptMatches.every((m) => m[1].trim() === ''));
  ok('agents/index.html has no style= attribute', !/\sstyle\s*=/i.test(agentsHtml));

  const agentsJs = fs.readFileSync(path.join(ROOT, 'agents/agents.js'), 'utf8');
  for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'localStorage', 'console.', "setAttribute('style'", 'setAttribute("style"']) {
    ok(`agents/agents.js has no ${forbidden}`, !agentsJs.includes(forbidden));
  }

  // sw.js FILES & VERSION
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const filesBlock = swSrc.match(/const FILES = \[([\s\S]*?)\];/);
  const filesList = filesBlock ? filesBlock[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1)) : [];
  ok('sw.js FILES non-empty', filesList.length > 0);
  for (const f of filesList) {
    ok(`sw.js FILE exists: ${f}`, fs.existsSync(path.join(ROOT, f)));
  }
  const swVersion = (swSrc.match(/const VERSION = '([^']*)';/) || [])[1];
  const expectedVersion = require(path.join(ROOT, 'test/stamp.js')).version();
  ok('sw.js VERSION equals stamp.version()', swVersion === expectedVersion, `${swVersion} !== ${expectedVersion}`);

  // No tracked file contains real GitHub token
  const patRe = /github_pat_[A-Za-z0-9_]{50,}/;
  const ghRe = /gh[pousr]_[A-Za-z0-9]{30,}/;
  const tracked = getTrackedFiles();
  ok('tracked files list non-empty', tracked.length > 0);
  for (const rel of tracked) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    ok(`no token literal in ${rel}`, !patRe.test(content) && !ghRe.test(content));
  }
}

async function testServiceWorker() {
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const listeners = {};
  const BASE = 'https://example.com/ai-watch/';

  class MockRequest {
    constructor(url, init = {}) {
      this.url = new URL(url, BASE).href;
      this.method = (init.method || 'GET').toUpperCase();
    }
  }
  const mockCache = { addAll: async () => {}, match: async () => undefined };
  const mockSelf = {
    location: { href: BASE },
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const mockCaches = {
    open: async () => mockCache,
    keys: async () => [],
    delete: async () => true,
  };

  vm.runInNewContext(swSrc, {
    self: mockSelf,
    caches: mockCaches,
    Request: MockRequest,
    URL,
    Set,
    Promise,
    fetch: async () => ({ ok: true, status: 200 }),
  }, { filename: 'sw.js' });

  ok('sw.js registers fetch handler', typeof listeners.fetch === 'function');

  async function dispatch(url, method = 'GET') {
    let called = false;
    let promise = null;
    listeners.fetch({
      request: new MockRequest(url, { method }),
      respondWith(p) { called = true; promise = p; },
    });
    if (promise) await promise;
    return called;
  }

  ok('sw ignores api.github.com', (await dispatch('https://api.github.com/repos/jnpechardo-stack/ai-watch-data/contents/usage.json')) === false);
  ok('sw ignores api.github.com agents.json', (await dispatch('https://api.github.com/repos/jnpechardo-stack/ai-watch-data/contents/agents.json')) === false);
  ok('sw ignores POST', (await dispatch('theme.css', 'POST')) === false);
  ok('sw ignores unlisted same-origin path', (await dispatch('unlisted-file.json')) === false);
  ok('sw caches theme.css', (await dispatch('theme.css')) === true);
  ok('sw caches ./?demo=1', (await dispatch('./?demo=1')) === true);
  ok('sw caches agents/', (await dispatch('agents/')) === true);
  ok('sw caches agents/?demo=1', (await dispatch('agents/?demo=1')) === true);
  ok('sw caches agents/agents.js', (await dispatch('agents/agents.js')) === true);
  ok('sw caches widget/AgentCornerWidget.js', (await dispatch('widget/AgentCornerWidget.js')) === true);
  ok('sw ignores agents/sprites.json', (await dispatch('agents/sprites.json')) === false);
}

async function testAgents() {
  const storage = makeStorage();
  globalThis.localStorage = storage;
  globalThis.fetch = async () => { throw new Error('unexpected fetch'); };
  const core = require(path.join(ROOT, 'core.js'));
  const NOW = 1700000000;
  const VALID_PAT = 'github_pat_' + 'A1b2_'.repeat(8);
  const OTHER_PAT = 'github_pat_' + 'Z9y8_'.repeat(8);

  const validRemote = 'https://claude.ai/code/session_AbCd1234EfGh';
  const goodFeed = {
    schema: 1,
    published_at: NOW - 12,
    extraTop: 'drop',
    agents: [
      { name: 'Pixel', species: 0, palette: 0, mood: 'working', title: 'Build page', folder: 'ai-watch-web', remote: validRemote, background: false, secret: 'nope' },
    ],
  };
  const cleanGood = core.sanitizeAgents(goodFeed);
  ok('sanitizeAgents accepts good feed',
    cleanGood !== null &&
    cleanGood.schema === 1 &&
    cleanGood.published_at === NOW - 12 &&
    cleanGood.agents.length === 1 &&
    cleanGood.agents[0].name === 'Pixel' &&
    cleanGood.agents[0].remote === validRemote &&
    !JSON.stringify(cleanGood).includes('extraTop') &&
    !JSON.stringify(cleanGood).includes('secret'));

  ok('sanitizeAgents rejects bad schema', core.sanitizeAgents({ schema: 2, published_at: NOW, agents: [] }) === null);
  ok('sanitizeAgents rejects missing published_at', core.sanitizeAgents({ schema: 1, agents: [] }) === null);
  ok('sanitizeAgents rejects non-array agents (object)', core.sanitizeAgents({ schema: 1, published_at: NOW, agents: {} }) === null);
  ok('sanitizeAgents rejects non-array agents (null)', core.sanitizeAgents({ schema: 1, published_at: NOW, agents: null }) === null);
  ok('sanitizeAgents rejects non-array agents (string)', core.sanitizeAgents({ schema: 1, published_at: NOW, agents: 'none' }) === null);

  const badRemotes = core.sanitizeAgents({
    schema: 1,
    published_at: NOW,
    agents: [
      { name: 'a1', species: 1, palette: 1, mood: 'waiting', title: 't', folder: 'f', remote: 'javascript:alert(1)', background: false },
      { name: 'a2', species: 2, palette: 2, mood: 'working', title: 't', folder: 'f', remote: 'https://claude.ai.evil.com/code/session_abcdefgh', background: false },
      { name: 'a3', species: 3, palette: 3, mood: 'unknown_mood', title: 't', folder: 'f', remote: 'https://claude.ai/code/session_abc/../x', background: true },
    ],
  });
  ok('sanitizeAgents rejects javascript: remote -> null', badRemotes.agents[0].remote === null);
  ok('sanitizeAgents rejects evil subdomain remote -> null', badRemotes.agents[1].remote === null);
  ok('sanitizeAgents rejects path traversal remote -> null', badRemotes.agents[2].remote === null);
  ok('sanitizeAgents unknown mood -> resting', badRemotes.agents[2].mood === 'resting');
  ok('sanitizeAgents background boolean', badRemotes.agents[0].background === false && badRemotes.agents[2].background === true);

  const badSpecies = core.sanitizeAgents({
    schema: 1,
    published_at: NOW,
    agents: [
      { name: 'badSp', species: 13, palette: 0, mood: 'working', title: 't', folder: 'f', remote: null, background: false },
      { name: 'badPal', species: 0, palette: 6, mood: 'working', title: 't', folder: 'f', remote: null, background: false },
      { name: 'good', species: 12, palette: 5, mood: 'working', title: 't', folder: 'f', remote: null, background: false },
    ],
  });
  ok('sanitizeAgents drops species 13 and palette 6',
    badSpecies.agents.length === 1 && badSpecies.agents[0].name === 'good');

  const longStrings = core.sanitizeAgents({
    schema: 1,
    published_at: NOW,
    agents: [
      { name: 'n'.repeat(50), species: 0, palette: 0, mood: 'working', title: 't'.repeat(500), folder: 'f'.repeat(100), remote: null, background: false },
    ],
  });
  ok('sanitizeAgents cuts name/title/folder to 24/80/40',
    longStrings.agents[0].name.length === 24 &&
    longStrings.agents[0].title.length === 80 &&
    longStrings.agents[0].folder.length === 40);

  const sixty = core.sanitizeAgents({
    schema: 1,
    published_at: NOW,
    agents: Array.from({ length: 60 }, (_, i) => ({
      name: 'a' + i, species: i % 13, palette: i % 6, mood: 'working', title: 'task', folder: 'repo', remote: null, background: false,
    })),
  });
  ok('sanitizeAgents caps 60 agents to 40', sixty.agents.length === 40);

  // Sort order: waiting, working, cheering, sleeping, resting; tie-break feed order
  const sorted = core.sortAgents([
    { name: 'r1', mood: 'resting' },
    { name: 's1', mood: 'sleeping' },
    { name: 'w1', mood: 'working' },
    { name: 'wait1', mood: 'waiting' },
    { name: 'c1', mood: 'cheering' },
    { name: 'w2', mood: 'working' },
    { name: 'wait2', mood: 'waiting' },
  ]);
  ok('sortAgents orders moods and preserves feed order',
    JSON.stringify(sorted.map((a) => a.name)) === JSON.stringify(['wait1', 'wait2', 'w1', 'w2', 'c1', 's1', 'r1']),
    sorted.map((a) => a.name));

  // Staleness text
  const u12 = core.agentsUpdated(NOW - 12, NOW);
  ok('agentsUpdated 12s ago', u12.stale === false && u12.text === 'Updated 12 s ago', u12);
  const u420 = core.agentsUpdated(NOW - 420, NOW);
  ok('agentsUpdated 420s not stale', u420.stale === false && u420.text === 'Updated 7m 0s ago', u420);
  const u421 = core.agentsUpdated(NOW - 421, NOW);
  ok('agentsUpdated >7m is stale with clock time',
    u421.stale === true && /^Mac offline since \d{1,2}:\d{2} (AM|PM) — showing last known$/.test(u421.text), u421);

  // Cache & token clearing + refreshAgents
  core.setToken(VALID_PAT);
  let capturedUrl = null;
  let capturedOpts = null;
  globalThis.fetch = async (url, opts) => {
    capturedUrl = url;
    capturedOpts = opts;
    return { ok: true, status: 200, text: async () => JSON.stringify(goodFeed) };
  };
  const res = await core.refreshAgents();
  ok('refreshAgents calls URL_AGENTS with security opts',
    res.ok === true &&
    capturedUrl === core.URL_AGENTS &&
    capturedOpts.headers.Authorization === 'Bearer ' + VALID_PAT &&
    capturedOpts.cache === 'no-store' &&
    capturedOpts.credentials === 'omit' &&
    capturedOpts.referrerPolicy === 'no-referrer' &&
    capturedOpts.redirect === 'error');
  ok('refreshAgents caches in aicorner.cache',
    storage.getItem(core.KEY_AGENTS_CACHE) !== null && core.getAgentsCache().agents.length === 1);

  // Mid-flight token change discards response
  globalThis.fetch = async () => {
    storage.setItem(core.KEY_TOKEN, OTHER_PAT);
    return { ok: true, status: 200, text: async () => JSON.stringify(goodFeed) };
  };
  const midRes = await core.refreshAgents();
  ok('refreshAgents discards response on token change', midRes.ok === false && midRes.code === 'changed');

  core.clearToken();
  ok('clearToken removes aicorner.cache', storage.getItem(core.KEY_AGENTS_CACHE) === null);

  // Demo sampleAgents coverage
  const demo = core.sampleAgents(NOW);
  const demoSpecies = new Set(demo.agents.map((a) => a.species));
  const demoMoods = new Set(demo.agents.map((a) => a.mood));
  ok('sampleAgents covers all 13 species', demoSpecies.size === 13);
  ok('sampleAgents covers all 5 moods', demoMoods.size === 5);
  ok('sampleAgents includes at least one without remote', demo.agents.some((a) => a.remote === null));
}

async function main() {
  await testCore();
  await testAgents();
  await testWidget();
  await testAgentCornerWidget();
  await testBadJson();
  await testNotStarted();
  testStatic();
  await testServiceWorker();
}

main().then(() => {
  origConsole.log(`${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}, (err) => {
  origConsole.error('Test runner error:', err);
  process.exit(1);
});

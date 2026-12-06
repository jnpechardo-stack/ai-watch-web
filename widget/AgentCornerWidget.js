// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-gray; icon-glyph: robot;

// Agent Corner widget for the free Scriptable app. Uses the same token as AI Watch.
// The token is kept in the iPhone keychain and sent only to api.github.com.

const URL_AGENTS = 'https://api.github.com/repos/jnpechardo-stack/ai-watch-data/contents/agents.json';
const URL_SPRITES = 'https://jnpechardo-stack.github.io/ai-watch-web/agents/sprites.json';
const KEY = 'aiwatch.token';
const files = FileManager.local();
const CACHE = files.joinPath(files.documentsDirectory(), 'agentcorner-cache.json');
const SPRITES_CACHE = files.joinPath(files.documentsDirectory(), 'agentcorner-sprites.json');
const now = Math.floor(Date.now() / 1000);
const MAX_BYTES = 200000;
const STALE_AFTER = 7 * 60;
const SPRITES_MAX_AGE = 7 * 86400;

const MOOD_ORDER = { waiting: 0, working: 1, cheering: 2, sleeping: 3, resting: 4 };
const MOODS = Object.keys(MOOD_ORDER);
// Tapping the widget outside a character opens the full Agent Corner page.
const PAGE_URL = 'https://jnpechardo-stack.github.io/ai-watch-web/agents/';
const REMOTE_RE = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{8,64}$/;
const HEX_RE = /^#[0-9a-f]{6}$/;

const BG = Color.dynamic(new Color('#F2F2F7'), new Color('#000000'));
const INK = Color.dynamic(new Color('#1B1D22'), new Color('#F3F5F8'));
const MUTED = Color.dynamic(new Color('#6B7280'), new Color('#A9ADB6'));
const MOOD_INFO = {
  waiting: { label: 'Needs you', color: new Color('#FC7A14') },
  working: { label: 'Working', color: Color.dynamic(new Color('#1C57C4'), new Color('#5E9BFF')) },
  cheering: { label: 'Done!', color: Color.dynamic(new Color('#137A47'), new Color('#5CD69A')) },
  sleeping: { label: 'Idle', color: MUTED },
  resting: { label: 'Resting', color: MUTED },
};

// ---------- token and data ----------
const isPlausible = (t) => typeof t === 'string' && /^[A-Za-z0-9_]{20,255}$/.test(t);
const getToken = () => (Keychain.contains(KEY) && isPlausible(Keychain.get(KEY)) ? Keychain.get(KEY) : null);
const clearCache = () => { if (files.fileExists(CACHE)) files.remove(CACHE); };

const obj = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (v) => { const n = num(v); return n !== null && n > 0 && n < 1e11 ? n : null; };

function sanitizeAgents(raw) {
  const o = obj(raw);
  if (!o || o.schema !== 1 || time(o.published_at) === null || !Array.isArray(o.agents)) return null;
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

function validateSprites(raw) {
  const o = obj(raw);
  if (!o || !Array.isArray(o.palettes) || o.palettes.length !== 6) return null;
  if (!Array.isArray(o.species) || o.species.length !== 13) return null;
  const palettes = [];
  for (const p of o.palettes) {
    const po = obj(p); if (!po) return null;
    const clean = {};
    for (const [k, v] of Object.entries(po)) {
      if (typeof v !== 'string' || !HEX_RE.test(v)) return null;
      clean[k] = v;
    }
    palettes.push(clean);
  }
  const species = [];
  for (const s of o.species) {
    const so = obj(s); if (!so) return null;
    const clean = {};
    for (const m of MOODS) {
      const frames = so[m];
      if (!Array.isArray(frames) || !frames.length) return null;
      for (const f of frames) {
        if (typeof f !== 'string' || f.length !== 400) return null;
      }
      clean[m] = [frames[0]];
    }
    species.push(clean);
  }
  return { palettes, species };
}

function cachedFeed() {
  try { return files.fileExists(CACHE) ? sanitizeAgents(JSON.parse(files.readString(CACHE))) : null; } catch (e) { return null; }
}

function readSpritesCache() {
  if (!files.fileExists(SPRITES_CACHE)) return { sprites: null, fresh: false };
  try {
    const parsed = JSON.parse(files.readString(SPRITES_CACHE));
    const o = obj(parsed);
    if (o && o.sprites && time(o.cached_at) !== null) {
      const valid = validateSprites(o.sprites);
      if (valid) return { sprites: valid, fresh: now - o.cached_at <= SPRITES_MAX_AGE };
    }
    const direct = validateSprites(parsed);
    if (direct) {
      let fresh = false;
      if (typeof files.modificationDate === 'function') {
        const mod = files.modificationDate(SPRITES_CACHE);
        if (mod instanceof Date) fresh = (Date.now() - mod.getTime()) / 1000 <= SPRITES_MAX_AGE;
      }
      return { sprites: direct, fresh };
    }
  } catch (e) { /* invalid cache */ }
  return { sprites: null, fresh: false };
}

async function loadSprites() {
  const hit = readSpritesCache();
  if (hit.sprites && hit.fresh) return hit.sprites;
  try {
    const req = new Request(URL_SPRITES);
    req.timeoutInterval = 15;
    const text = await req.loadString();
    if (req.response.statusCode === 200) {
      let valid = null;
      try { valid = validateSprites(JSON.parse(text)); } catch (e) { /* not JSON */ }
      if (valid) {
        files.writeString(SPRITES_CACHE, JSON.stringify({ cached_at: now, sprites: valid }));
        return valid;
      }
    }
  } catch (e) { /* keep cached sprites if any */ }
  return hit.sprites;
}

async function loadFeed(token) {
  let problem = 'Offline';
  try {
    const req = new Request(URL_AGENTS);
    req.headers = { Accept: 'application/vnd.github.raw+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28' };
    req.timeoutInterval = 15;
    req.onRedirect = () => null; // never forward the token anywhere else
    const text = await req.loadString();
    const status = req.response.statusCode;
    if (status === 200) {
      let data = null;
      if (text.length <= MAX_BYTES) {
        try { data = sanitizeAgents(JSON.parse(text)); } catch (e) { /* not JSON */ }
      }
      if (data) { files.writeString(CACHE, JSON.stringify(data)); return { data, problem: null }; }
      problem = 'Bad agents file';
    } else problem = status === 401 ? 'Token rejected' : 'GitHub error ' + status;
  } catch (e) { /* keep saved sessions; never print the request */ }
  return { data: cachedFeed(), problem };
}

async function load() {
  const token = getToken();
  if (!token) return { data: null, sprites: null, problem: 'Open Scriptable to add token' };
  const [feed, sprites] = await Promise.all([loadFeed(token), loadSprites()]);
  return { data: feed.data, sprites, problem: feed.problem };
}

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

// ---------- drawing ----------
function drawSprite(sprites, speciesIdx, paletteIdx, mood, scale) {
  if (!sprites) return null;
  const sp = sprites.species[speciesIdx];
  const pal = sprites.palettes[paletteIdx];
  if (!sp || !pal) return null;
  const frames = sp[mood] || sp.resting;
  if (!frames || !frames.length) return null;
  const str = frames[0];
  const ctx = new DrawContext();
  ctx.size = new Size(20 * scale, 20 * scale);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  for (let y = 0; y < 20; y++) {
    const row = y * 20;
    for (let x = 0; x < 20; x++) {
      const ch = str[row + x];
      if (!ch || ch === '.') continue;
      const hex = pal[ch];
      if (!hex) continue;
      ctx.setFillColor(new Color(hex));
      ctx.fillRect(new Rect(x * scale, y * scale, scale, scale));
    }
  }
  return ctx.getImage();
}

function addText(parent, value, size, color, opts) {
  const o = opts || {};
  const t = parent.addText(value);
  t.font = o.bold ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = o.lines || 1;
  t.minimumScaleFactor = 0.7;
  if (o.dim) t.textOpacity = 0.45;
  if (o.center) t.centerAlignText();
  return t;
}

function footerText(data, problem) {
  if (!data || !data.published_at) return problem || 'Agent Corner';
  const age = Math.max(0, Math.floor(now - data.published_at));
  const f = new DateFormatter();
  f.dateFormat = 'HH:mm';
  const at = f.string(new Date(data.published_at * 1000));
  // A failed fetch (token rejected, no network) shows saved data: say why, not "Mac offline".
  if (problem) return age > STALE_AFTER ? problem + ' · saved ' + at : problem;
  if (age > STALE_AFTER) return 'Mac offline since ' + at;
  if (age < 60) return 'Updated <1m ago';
  return 'Updated ' + Math.floor(age / 60) + 'm ago';
}

// Scriptable does not centre items in a vertical stack reliably: put each one in its own
// row with flexible space on both sides.
function centredRow(col) {
  const row = col.addStack(); // stacks are horizontal by default
  row.addSpacer();
  return row;
}

// Cell sizes for the grid, from the phone's screen width: home screen widgets are about 52-54 pt
// narrower than the screen, minus the 10 pt side padding. Cells touch each other and fill
// their share of the widget, so a tap anywhere in the grid lands on a link, not on Scriptable.
function gridSize(family, cols) {
  let screenW = 390;
  try {
    if (typeof Device !== 'undefined') {
      const d = Device.screenSize();
      screenW = Math.min(d.width, d.height) || 390; // portrait width even if read in landscape
    }
  } catch (e) { /* keep 390 */ }
  screenW = Math.min(Math.max(screenW, 320), 430); // phones only: never size for an iPad or Mac
  const widgetW = screenW - 54; // real widgets are 52-54 pt narrower than the screen
  // Sizes are kept at or under the real widget size on every iPhone (e.g. 321 x 324 on a 375 pt
  // phone, 338 x 354 on 390, 364 x 382 on 430), so nothing is clipped.
  const widgetH = family === 'large' ? Math.min(widgetW, 352) : Math.round(widgetW * 0.45);
  const rows = family === 'large' ? 2 : 1;
  const FOOT = 24, PAD_V = 28; // padding 18 + slack so nothing is clipped
  return { cell: Math.min(family === 'large' ? 104 : 80, Math.floor((widgetW - 20) / cols)),
    rowH: Math.floor((widgetH - PAD_V - FOOT) / rows), foot: FOOT };
}

// One link per character, on its outer stack only. Links nested inside each other (cell, row,
// sprite, text) do not work in a widget: the tap then falls through and opens Scriptable.
function addAgentCell(parent, agent, sprites, opts) {
  const col = parent.addStack();
  col.layoutVertically();
  col.centerAlignContent();
  if (opts.width) col.size = new Size(opts.width, opts.height || 0);
  if (agent.remote) {
    col.url = agent.remote;
    // A nearly invisible fill makes the whole cell count as the link, not just the drawn pixels.
    col.backgroundColor = new Color('#000000', 0.01);
  }
  const dim = opts.offline || !agent.remote;
  col.addSpacer(); // centres the sprite, name and status vertically in a taller cell
  const line = (value, size, color, o) => {
    const r = centredRow(col);
    addText(r, value, size, color, o);
    r.addSpacer();
  };
  // Whole-number scale so pixel art stays sharp (drawn size = shown size).
  const img = drawSprite(sprites, agent.species, agent.palette, agent.mood, opts.imgSize / 20);
  if (img) {
    const r = centredRow(col);
    const iw = r.addImage(img);
    iw.imageSize = new Size(opts.imgSize, opts.imgSize);
    iw.centerAlignImage();
    if (dim) iw.imageOpacity = 0.45;
    r.addSpacer();
  }
  col.addSpacer(3);
  line(agent.name, opts.nameSize, INK, { bold: true, dim, center: true });
  if (opts.showTitle && agent.title) {
    col.addSpacer(1);
    line(agent.title, 9, MUTED, { lines: opts.titleLines || 2, dim, center: true });
  }
  const meta = MOOD_INFO[agent.mood] || MOOD_INFO.resting;
  line(meta.label, opts.statusSize, meta.color, { bold: agent.mood === 'waiting', dim, center: true });
  col.addSpacer();
  return col;
}

function build(family, result) {
  const w = new ListWidget();
  w.backgroundColor = BG;
  w.setPadding(10, 10, 8, 10);
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  // A link on the whole widget overrides the links on its parts in Scriptable, so it is set
  // only where there are no characters to tap (and on small, which has one tap target).

  if (!result.data) {
    w.url = PAGE_URL;
    w.addSpacer();
    addText(w, 'Agent Corner', 14, INK, { bold: true, center: true });
    w.addSpacer(4);
    addText(w, result.problem || 'No data yet', 11, MUTED, { lines: 3, center: true });
    w.addSpacer();
    return w;
  }

  // Active sessions first (needs you, working, just done), then idle ones fill spare slots,
  // so an open session always shows even while it waits for your next message.
  const sorted = sortAgents(result.data.agents);
  const offline = Math.max(0, Math.floor(now - result.data.published_at)) > STALE_AFTER;

  if (!sorted.length) {
    w.url = PAGE_URL;
    w.addSpacer();
    addText(w, 'No Claude sessions open', 13, MUTED, { lines: 2, center: true });
    w.addSpacer();
    if (offline || result.problem) addText(w, footerText(result.data, result.problem), 9, MUTED, { center: true });
    return w;
  }

  let extra = 0;
  w.addSpacer();
  if (family === 'small') {
    const first = sorted[0];
    extra = sorted.length - 1;
    w.url = first.remote || PAGE_URL;
    const dim = offline || !first.remote;
    const img = drawSprite(result.sprites, first.species, first.palette, first.mood, 3);
    if (img) {
      const iw = w.addImage(img);
      iw.imageSize = new Size(60, 60);
      iw.centerAlignImage();
      if (dim) iw.imageOpacity = 0.45;
    }
    w.addSpacer(4);
    addText(w, first.name, 13, INK, { bold: true, dim, center: true });
    const meta = MOOD_INFO[first.mood] || MOOD_INFO.resting;
    addText(w, meta.label, 10, meta.color, { bold: first.mood === 'waiting', dim, center: true });
  } else if (family === 'large') {
    // Up to 6 agents on a fixed 3 x 2 grid: sprite, name and status only.
    // Fixed cell widths, and empty cells pad a short row, so the columns line up.
    const SLOTS = 6, COLS = 3;
    const g = gridSize('large', COLS);
    const shown = sorted.slice(0, SLOTS);
    extra = Math.max(0, sorted.length - SLOTS);
    for (let r = 0; r < shown.length; r += COLS) {
      const row = w.addStack();
      row.addSpacer(); // only the left and right margins are left over
      const cells = shown.slice(r, r + COLS);
      for (let c = 0; c < COLS; c++) {
        if (cells[c]) addAgentCell(row, cells[c], result.sprites, { offline, imgSize: 60, nameSize: 13, statusSize: 11, width: g.cell, height: g.rowH });
        else { const pad = row.addStack(); pad.size = new Size(g.cell, g.rowH); pad.url = PAGE_URL; pad.backgroundColor = new Color('#000000', 0.01); }
      }
      row.addSpacer();
    }
  } else {
    const shown = sorted.slice(0, 4);
    extra = Math.max(0, sorted.length - 4);
    const g = gridSize('medium', 4);
    const row = w.addStack();
    row.addSpacer();
    for (const agent of shown) {
      addAgentCell(row, agent, result.sprites, { offline, imgSize: 40, nameSize: 11, statusSize: 9, showTitle: false, width: g.cell, height: g.rowH });
    }
    row.addSpacer();
  }
  w.addSpacer();

  // Large keeps only what needs attention: offline/problem, or agents that did not fit.
  let foot;
  if (family === 'large') {
    const parts = [];
    if (offline || result.problem) parts.push(footerText(result.data, result.problem));
    if (extra > 0) parts.push('+' + extra + ' more');
    foot = parts.join(' · ');
  } else {
    foot = footerText(result.data, result.problem);
    if (extra > 0) foot += ' · +' + extra + ' more';
  }
  if (family === 'small') { addText(w, foot, 9, MUTED, { center: true }); return w; }
  // The footer is the tap target for the full Agent Corner page.
  const row = w.addStack();
  row.url = PAGE_URL;
  row.backgroundColor = new Color('#000000', 0.01);
  row.size = new Size(0, gridSize(family, 1).foot);
  row.centerAlignContent();
  row.addSpacer();
  addText(row, (foot ? foot + ' · ' : '') + 'Open Agent Corner ›', 9, MUTED, { center: true });
  row.addSpacer();
  return w;
}

// ---------- run ----------
async function askToken() {
  const a = new Alert();
  a.title = 'GitHub token';
  a.message = 'Fine-grained token, repository ai-watch-data only, Contents: Read-only.';
  a.addSecureTextField('Paste token');
  a.addAction('Save'); a.addCancelAction('Cancel');
  if ((await a.presentAlert()) !== 0) return false;
  const t = a.textFieldValue(0).trim();
  if (!isPlausible(t)) {
    const bad = new Alert(); bad.title = 'That does not look like a GitHub token'; bad.addAction('OK');
    await bad.presentAlert();
    return false;
  }
  clearCache(); Keychain.set(KEY, t);
  return true;
}

async function menu() {
  if (!getToken() && !(await askToken())) return;
  const a = new Alert();
  a.title = 'Agent Corner';
  a.addAction('Preview medium');
  a.addAction('Preview large');
  a.addAction('Replace token');
  a.addDestructiveAction('Remove token');
  a.addCancelAction('Close');
  const pick = await a.presentSheet();
  if (pick === 0) await build('medium', await load()).presentMedium();
  else if (pick === 1) await build('large', await load()).presentLarge();
  else if (pick === 2) await askToken();
  else if (pick === 3) { if (Keychain.contains(KEY)) Keychain.remove(KEY); clearCache(); }
}

if (config.runsInApp) await menu();
else Script.setWidget(build(config.widgetFamily || 'medium', await load()));
Script.complete();

// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-gray; icon-glyph: circle-notch;

// AI Watch widget for the free Scriptable app. Run it once inside Scriptable to save your token.
// The token is kept in the iPhone keychain and sent only to api.github.com.
// Widget parameter for the round lock screen widget: "claude" (default) or "gemini".

const URL_USAGE = 'https://api.github.com/repos/jnpechardo-stack/ai-watch-data/contents/usage.json';
const KEY = 'aiwatch.token';
const files = FileManager.local();
const CACHE = files.joinPath(files.documentsDirectory(), 'aiwatch-cache.json');
const now = Math.floor(Date.now() / 1000);

const INK = new Color('#F2F2F4'), SOFT = new Color('#A9ADB6');
const COLORS = { claude5: '#E8957A', claude7: '#D97757', gemini5: '#4E8DF5', gemini7: '#A66BE8' };

// ---------- token and data ----------
const isPlausible = (t) => typeof t === 'string' && /^[A-Za-z0-9_]{20,255}$/.test(t);
const getToken = () => (Keychain.contains(KEY) && isPlausible(Keychain.get(KEY)) ? Keychain.get(KEY) : null);
const clearCache = () => { if (files.fileExists(CACHE)) files.remove(CACHE); };

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (v) => { const n = num(v); return n !== null && n > 0 && n < 1e11 ? n : null; };
const win = (v) => (v && num(v.used_percentage) !== null ? { used_percentage: v.used_percentage, resets_at: time(v.resets_at) } : null);
// Keeps only the numbers this widget draws.
function sanitize(raw) {
  if (!raw || raw.schema !== 1) return null;
  const c = raw.claude || {}, a = raw.agy || {};
  return { schema: 1,
    claude: { saved_at: time(c.saved_at), five_hour: win(c.five_hour), seven_day: win(c.seven_day) },
    agy: { saved_at: time(a.saved_at), gemini_5h: win(a.gemini_5h), gemini_7d: win(a.gemini_7d) } };
}
function cached() {
  try { return files.fileExists(CACHE) ? sanitize(JSON.parse(files.readString(CACHE))) : null; } catch (e) { return null; }
}
async function load() {
  const token = getToken();
  if (!token) return { data: null, problem: 'Open Scriptable to add token' };
  let problem = 'Offline';
  try {
    const req = new Request(URL_USAGE);
    req.headers = { Accept: 'application/vnd.github.raw+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28' };
    req.timeoutInterval = 15;
    req.onRedirect = () => null; // never forward the token anywhere else
    const text = await req.loadString();
    const status = req.response.statusCode;
    if (status === 200) {
      let data = null;
      try { data = sanitize(JSON.parse(text)); } catch (e) { /* not JSON */ }
      if (data) { files.writeString(CACHE, JSON.stringify(data)); return { data, problem: null }; }
      problem = 'Bad usage file';
    } else problem = status === 401 ? 'Token rejected' : 'GitHub error ' + status;
  } catch (e) { /* keep the saved numbers; never print the request */ }
  return { data: cached(), problem };
}

function meters(d) {
  const c = (d && d.claude) || {}, a = (d && d.agy) || {};
  return [['claude5', 'Claude 5h', 'C5', c.five_hour, c.saved_at], ['claude7', 'Claude 7d', 'C7', c.seven_day, c.saved_at],
    ['gemini5', 'Gemini 5h', 'G5', a.gemini_5h, a.saved_at], ['gemini7', 'Gemini 7d', 'G7', a.gemini_7d, a.saved_at]]
    .map(([id, title, short, w, asOf]) => {
      const passed = !!(w && w.resets_at && w.resets_at <= now);
      const percent = w && !passed ? Math.min(Math.max(w.used_percentage, 0), 100) : null;
      return { id, title, short, percent, resetsAt: w && !passed ? w.resets_at : null, passed, stale: !asOf || now - asOf > 1800,
        mark: percent >= 90 ? '● ' : percent >= 70 ? '▲ ' : '', shown: percent === null ? '–' : Math.round(percent) + '%' };
    });
}
// A clock time stays correct however late iOS refreshes the widget (a countdown would not).
function resetText(m) {
  if (m.passed) return 'reset due';
  if (!m.resetsAt) return m.percent === 0 ? 'not started' : 'no data';
  const f = new DateFormatter();
  f.dateFormat = m.resetsAt - now < 86400 ? 'HH:mm' : 'EEE HH:mm';
  return '↻ ' + f.string(new Date(m.resetsAt * 1000));
}

// ---------- drawing ----------
function ring(m, size, color, label) {
  const ctx = new DrawContext();
  ctx.size = new Size(size, size); ctx.opaque = false; ctx.respectScreenScale = true;
  const width = size * 0.11, r = (size - width) / 2, mid = size / 2;
  ctx.setLineWidth(width);
  ctx.setStrokeColor(new Color(color, 0.22));
  ctx.strokeEllipse(new Rect(width / 2, width / 2, size - width, size - width));
  if (m.percent > 0) {
    const steps = Math.max(2, Math.ceil(m.percent * 1.2)), path = new Path(), dots = [];
    for (let i = 0; i <= steps; i++) {
      const angle = -Math.PI / 2 + (2 * Math.PI * m.percent / 100) * (i / steps);
      dots.push(new Point(mid + r * Math.cos(angle), mid + r * Math.sin(angle)));
    }
    path.addLines(dots);
    const paint = new Color(color, m.stale ? 0.5 : 1);
    ctx.addPath(path); ctx.setStrokeColor(paint); ctx.strokePath();
    ctx.setFillColor(paint); // round ends
    for (const p of [dots[0], dots[dots.length - 1]]) ctx.fillEllipse(new Rect(p.x - width / 2, p.y - width / 2, width, width));
  }
  ctx.setTextAlignedCenter(); ctx.setTextColor(new Color('#F2F2F4'));
  const font = size * (label ? 0.23 : 0.25);
  ctx.setFont(Font.semiboldRoundedSystemFont(font));
  ctx.drawTextInRect(m.percent === null ? '–' : String(Math.round(m.percent)), new Rect(0, mid - font * (label ? 0.95 : 0.62), size, font * 1.3));
  if (label) {
    ctx.setFont(Font.mediumSystemFont(size * 0.15));
    ctx.drawTextInRect(m.mark + label, new Rect(0, mid + size * 0.05, size, size * 0.22));
  }
  return ctx.getImage();
}
function text(parent, value, size, color, bold) {
  const t = parent.addText(value);
  t.font = bold ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = color; t.lineLimit = 1; t.minimumScaleFactor = 0.6;
  return t;
}
function image(parent, img, size) { const i = parent.addImage(img); i.imageSize = new Size(size, size); return i; }

function footer(w, result, list) {
  const stale = list.some((m) => m.stale);
  text(w, result.problem || (stale ? 'Stale: is the Mac awake?' : 'AI Watch'), 9, SOFT).centerAlignText();
}

function build(family, result) {
  const w = new ListWidget(), list = meters(result.data);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const [c5, c7, g5, g7] = list;
  if (String(family).startsWith('accessory')) {
    w.addAccessoryWidgetBackground = family === 'accessoryCircular';
    if (!result.data) text(w, 'AI Watch', 12, Color.white(), true);
    else if (family === 'accessoryCircular') {
      const m = String(args.widgetParameter || '').trim().toLowerCase() === 'gemini' ? g5 : c5;
      image(w, ring(m, 120, '#FFFFFF', m.short), 58).centerAlignImage();
    } else if (family === 'accessoryInline') text(w, `Claude ${c5.shown} · Gemini ${g5.shown}`, 12, Color.white());
    else {
      text(w, `${c5.mark}Claude  ${c5.shown} · ${c7.shown}`, 13, Color.white(), true);
      text(w, `${g5.mark}Gemini  ${g5.shown} · ${g7.shown}`, 13, Color.white(), true);
      text(w, result.problem || (c5.stale ? 'stale' : 'Claude 5h ' + resetText(c5)), 11, Color.white());
    }
    return w;
  }
  // Space black, like the Mac Pro.
  const bg = new LinearGradient();
  bg.colors = [new Color('#34363C'), new Color('#16171A'), new Color('#0B0C0E')];
  bg.locations = [0, 0.45, 1]; bg.startPoint = new Point(0, 0); bg.endPoint = new Point(1, 1);
  w.backgroundGradient = bg; w.setPadding(10, 10, 8, 10);
  if (!result.data) {
    text(w, 'AI Watch', 15, INK, true); w.addSpacer(6);
    text(w, result.problem || 'No data yet', 11, SOFT).lineLimit = 3;
    return w;
  }
  w.addSpacer();
  if (family === 'small') {
    for (const pair of [[c5, c7], [g5, g7]]) {
      const row = w.addStack(); row.addSpacer();
      pair.forEach((m, i) => { if (i) row.addSpacer(10); image(row, ring(m, 180, COLORS[m.id], m.short), 60); });
      row.addSpacer(); w.addSpacer(4);
    }
  } else {
    const row = w.addStack();
    for (const m of list) {
      row.addSpacer();
      const col = row.addStack(); col.layoutVertically(); col.centerAlignContent();
      image(col, ring(m, 180, COLORS[m.id], null), 62);
      col.addSpacer(4);
      for (const [value, color, bold] of [[m.mark + m.title, INK, true], [resetText(m), SOFT, false]]) {
        const line = col.addStack(); line.size = new Size(68, 0);
        line.addSpacer(); text(line, value, 10, color, bold); line.addSpacer();
      }
    }
    row.addSpacer();
  }
  w.addSpacer();
  footer(w, result, list);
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
  a.title = 'AI Watch';
  const choices = [['Preview small', 'small', 'presentSmall'], ['Preview medium', 'medium', 'presentMedium'],
    ['Preview lock screen', 'accessoryRectangular', 'presentAccessoryRectangular']];
  for (const c of choices) a.addAction(c[0]);
  a.addAction('Replace token'); a.addDestructiveAction('Remove token'); a.addCancelAction('Close');
  const pick = await a.presentSheet();
  if (pick >= 0 && pick < choices.length) await build(choices[pick][1], await load())[choices[pick][2]]();
  else if (pick === choices.length) await askToken();
  else if (pick === choices.length + 1) { if (Keychain.contains(KEY)) Keychain.remove(KEY); clearCache(); }
}

if (config.runsInApp) await menu();
else Script.setWidget(build(config.widgetFamily || 'small', await load()));
Script.complete();

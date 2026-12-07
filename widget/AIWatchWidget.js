// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-gray; icon-glyph: circle-notch;

// AI Watch widget for the free Scriptable app. Run it once inside Scriptable to save your token.
// The token is kept in the iPhone keychain and sent only to api.github.com.
// Home screen sizes: small and medium show the three 5h rings; large shows all six (5h and 7d).
// Widget parameter for the round lock screen widget: "claude" (default), "gemini" or "agy" (agy Claude/GPT).
// Reset times: ↻ = reported, ≈ = likely (agy windows end early), "first use" = agy window not started.

const URL_USAGE = 'https://api.github.com/repos/jnpechardo-stack/ai-watch-data/contents/usage.json';
const KEY = 'aiwatch.token';
const files = FileManager.local();
const CACHE = files.joinPath(files.documentsDirectory(), 'aiwatch-cache.json');
const now = Math.floor(Date.now() / 1000);

// Light or dark with the phone, same colours as the Agent Corner widget.
const BG = Color.dynamic(new Color('#F2F2F7'), new Color('#000000'));
const INK = Color.dynamic(new Color('#1B1D22'), new Color('#F3F5F8'));
const SOFT = Color.dynamic(new Color('#6B7280'), new Color('#A9ADB6'));
const APP_URL = 'https://jnpechardo-stack.github.io/ai-watch-web/';
const COLORS = { claude5: '#E8957A', claude7: '#D97757', gemini5: '#4E8DF5', gemini7: '#A66BE8', other5: '#3FB8A9', other7: '#1F8F82' };

// ---------- token and data ----------
const isPlausible = (t) => typeof t === 'string' && /^[A-Za-z0-9_]{20,255}$/.test(t);
const getToken = () => (Keychain.contains(KEY) && isPlausible(Keychain.get(KEY)) ? Keychain.get(KEY) : null);
const clearCache = () => { if (files.fileExists(CACHE)) files.remove(CACHE); };

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (v) => { const n = num(v); return n !== null && n > 0 && n < 1e11 ? n : null; };
const win = (v) => (v && num(v.used_percentage) !== null ? { used_percentage: v.used_percentage, resets_at: time(v.resets_at), likely_resets_at: time(v.likely_resets_at) } : null);
// Keeps only the numbers this widget draws.
function sanitize(raw) {
  if (!raw || raw.schema !== 1) return null;
  const c = raw.claude || {}, a = raw.agy || {};
  return { schema: 1,
    claude: { saved_at: time(c.saved_at), five_hour: win(c.five_hour), seven_day: win(c.seven_day) },
    agy: { saved_at: time(a.saved_at), gemini_5h: win(a.gemini_5h), gemini_7d: win(a.gemini_7d), other_5h: win(a.other_5h), other_7d: win(a.other_7d) } };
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
    ['gemini5', 'Gemini 5h', 'G5', a.gemini_5h, a.saved_at], ['gemini7', 'Gemini 7d', 'G7', a.gemini_7d, a.saved_at],
    ['other5', 'agy C/G 5h', 'A5', a.other_5h, a.saved_at], ['other7', 'agy C/G 7d', 'A7', a.other_7d, a.saved_at]]
    .map(([id, title, short, w, asOf]) => {
      const passed = !!(w && w.resets_at && w.resets_at <= now);
      const percent = w && !passed ? Math.min(Math.max(w.used_percentage, 0), 100) : null;
      // agy: an unused window reports "now + window" (no real reset yet), and a started one
      // has ended 3-5 days in, not at the reported 7; the Mac sends likely_resets_at.
      const agy = !id.startsWith('claude');
      // agy prints remaining percent rounded down, so an unused window can arrive as 1% used;
      // a reset exactly one window after the reading is the reliable sign.
      const length = title.endsWith('5h') ? 5 * 3600 : 7 * 86400;
      const unused = agy && percent !== null && (w.resets_at > 0 && asOf ? Math.abs(w.resets_at - asOf - length) <= 120 : percent === 0); // 0% alone can be <1% used
      const num = percent === null ? '–' : agy && percent > 0 && percent <= 1 ? '<1' : String(Math.round(percent));
      const likely = agy && w && w.likely_resets_at && w.resets_at && w.likely_resets_at < w.resets_at ? w.likely_resets_at : null;
      return { id, title, short, span: title.slice(-2), percent, resetsAt: w && !passed && !unused ? (likely || w.resets_at) : null, likely: !!likely, unused, passed, stale: !asOf || now - asOf > 1800,
        mark: percent >= 90 ? '● ' : percent >= 70 ? '▲ ' : '', num, shown: percent === null ? '–' : num + '%' };
    });
}
// A clock time stays correct however late iOS refreshes the widget (a countdown would not).
function resetText(m, compact) {
  if (m.passed) return 'reset due';
  if (m.unused) return 'first use';
  if (!m.resetsAt) return m.percent === 0 ? 'not started' : 'no data';
  if (m.likely && m.resetsAt <= now) return '≈ due now';
  const f = new DateFormatter();
  f.dateFormat = m.resetsAt - now < 86400 ? 'HH:mm' : 'EEE HH:mm';
  const at = f.string(new Date(m.resetsAt * 1000));
  return compact ? (m.likely ? '≈' : '') + at : (m.likely ? '≈ ' : '↻ ') + at;
}

// ---------- drawing ----------
// Drawn images cannot follow light and dark mode, so home screen rings carry no text;
// dial() puts the number on top as widget text. Lock screen rings (textColor given) keep it drawn.
function ring(m, size, color, label, textColor) {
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
  if (!textColor) return ctx.getImage();
  ctx.setTextAlignedCenter(); ctx.setTextColor(new Color(textColor));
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
// One centred line: a vertical stack does not centre its text, so each line gets spacers.
function centred(parent, value, font, color) {
  const line = parent.addStack(); line.addSpacer();
  const t = line.addText(value); t.font = font; t.textColor = color; t.lineLimit = 1; t.minimumScaleFactor = 0.6;
  line.addSpacer();
  return t;
}
function dial(parent, m, color, label, size) {
  const s = parent.addStack(); s.size = new Size(size, size);
  s.backgroundImage = ring(m, 180, color);
  s.layoutVertically(); s.addSpacer();
  centred(s, m.num, Font.semiboldRoundedSystemFont(size * (label ? 0.27 : 0.3)), INK);
  if (label) centred(s, m.mark + label, Font.mediumSystemFont(size * 0.18), INK);
  s.addSpacer();
  return s;
}
function image(parent, img, size) { const i = parent.addImage(img); i.imageSize = new Size(size, size); return i; }

function footer(w, result, list) {
  const stale = list.some((m) => m.stale);
  text(w, result.problem || (stale ? 'Stale: is the Mac awake?' : 'AI Watch'), 9, SOFT).centerAlignText();
}

function build(family, result) {
  const w = new ListWidget(), list = meters(result.data);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const [c5, c7, g5, g7, o5, o7] = list;
  if (String(family).startsWith('accessory')) {
    w.addAccessoryWidgetBackground = family === 'accessoryCircular';
    if (!result.data) text(w, 'AI Watch', 12, Color.white(), true);
    else if (family === 'accessoryCircular') {
      const param = String(args.widgetParameter || '').trim().toLowerCase();
      const m = param === 'gemini' ? g5 : param === 'agy' || param === 'other' ? o5 : c5;
      image(w, ring(m, 120, '#FFFFFF', m.short, '#F2F2F4'), 58).centerAlignImage();
    } else if (family === 'accessoryInline') text(w, `C ${c5.shown} · G ${g7.shown} · A ${o7.shown}`, 12, Color.white());
    else {
      text(w, `${c5.mark}Claude  ${c5.shown} · ${c7.shown}`, 13, Color.white(), true);
      text(w, `${g5.mark}Gemini  ${g5.shown} · ${g7.shown}`, 13, Color.white(), true);
      text(w, `${o5.mark}agy C/G  ${o5.shown} · ${o7.shown}`, 13, Color.white(), true);
      if (result.problem || c5.stale) text(w, result.problem || 'stale', 11, Color.white());
    }
    return w;
  }
  w.backgroundColor = BG; w.setPadding(10, 10, 8, 10);
  if (!result.data) {
    text(w, 'AI Watch', 15, INK, true); w.addSpacer(6);
    text(w, result.problem || 'No data yet', 11, SOFT).lineLimit = 3;
    return w;
  }
  w.url = APP_URL;
  if (family === 'large') return buildLarge(w, result, list);
  w.addSpacer();
  // Home screen: only the three 5h rings. The 7-day rings are in the app; tapping the widget opens it.
  w.url = APP_URL;
  const small = family === 'small', size = small ? 44 : 66, colWidth = small ? 46 : 84;
  const row = w.addStack(); row.centerAlignContent();
  for (const [name, m] of [['Claude', c5], ['Gemini', g5], ['agy C/G', o5]]) {
    row.addSpacer();
    const col = row.addStack(); col.layoutVertically(); col.size = new Size(colWidth, 0);
    const ringRow = col.addStack(); ringRow.addSpacer(); dial(ringRow, m, COLORS[m.id], null, size); ringRow.addSpacer();
    col.addSpacer(4);
    centred(col, name, small ? Font.semiboldSystemFont(9) : Font.semiboldSystemFont(11), INK);
    centred(col, resetText(m, true), Font.systemFont(small ? 8 : 10), SOFT);
  }
  row.addSpacer();
  w.addSpacer();
  footer(w, result, list);
  return w;
}

// Large: all six rings. One column per pool (Claude, Gemini, agy Claude/GPT), 5h above 7d,
// each ring with its reset time below.
function buildLarge(w, result, list) {
  const [c5, c7, g5, g7, o5, o7] = list;
  w.setPadding(14, 8, 10, 8);
  text(w, 'AI Watch', 13, INK, true).centerAlignText();
  w.addSpacer();
  const row = w.addStack(); row.topAlignContent();
  for (const [name, pair] of [['Claude', [c5, c7]], ['Gemini', [g5, g7]], ['agy C/G', [o5, o7]]]) {
    row.addSpacer();
    const col = row.addStack(); col.layoutVertically(); col.size = new Size(98, 0);
    centred(col, name, Font.semiboldSystemFont(13), INK);
    pair.forEach((m) => {
      col.addSpacer(8);
      const ringRow = col.addStack(); ringRow.addSpacer(); dial(ringRow, m, COLORS[m.id], m.span, 74); ringRow.addSpacer();
      col.addSpacer(4);
      centred(col, resetText(m, true), Font.systemFont(11), SOFT);
    });
  }
  row.addSpacer();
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
    ['Preview large', 'large', 'presentLarge'],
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

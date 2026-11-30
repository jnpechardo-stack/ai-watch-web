# UI slice: write `app.js`, `theme.css`, `lattice.svg`

Read `index.html` and `core.js` first. **Do not edit them.** No libraries, no web fonts, no network
resources. Do not run shell commands.

## Hard rules (security; a violation fails the task)
- Strict CSP: `style-src 'self'`. Never use `style="..."` attributes or `setAttribute('style', ...)`.
  Dynamic sizes are set with `element.style.width = ...` / `element.style.setProperty(...)`, or SVG
  presentation attributes (`stroke-dasharray`, etc).
- Never use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`. Build DOM with
  `createElement` / `createElementNS` and `textContent`.
- `app.js` never touches `localStorage`, never calls `fetch` with a token, never logs anything. Token
  work goes only through `AW.setToken`, `AW.getToken`, `AW.clearToken`, `AW.refresh`.

## `app.js` (`'use strict'`, wrapped in an IIFE, uses `window.AW`)
- Demo mode when the URL has `?demo=1`: payload = `AW.sample(now)`, no refresh calls, banner
  "Demo numbers, not your real usage". Settings button hidden.
- `now` is always Unix **seconds** (`Math.floor(Date.now() / 1000)`).
- State: no token and not demo → show `#setup`, hide `#dash`, `#refresh`, `#settings-btn`.
  With token → hide setup, show refresh and settings buttons; render `AW.getCache()` at once, then
  `await AW.refresh()`.
- Refresh result: ok → render, hide banner. `code === 'changed'` or `'no-token'` → just re-evaluate
  state. Otherwise show `message` in `#banner` and keep the cached numbers. Only one refresh at a time;
  disable the refresh button (add class `spinning`) while running. If a refresh is requested while one
  runs and the token has changed, run once more afterwards.
- Refresh on load, on the refresh button, when the page becomes visible, and every 60 s while visible.
  Re-render countdowns every 30 s from the cached payload (no network).
- Token form: on submit `preventDefault`; if `AW.setToken(value)` is false show `#token-error`;
  else clear the input, hide the error, switch state, refresh. Always clear the input after saving.
  Never put a saved token back into the input.
- `#install-hint` visible only on iOS/iPadOS when not standalone (see `navigator.standalone` and
  `matchMedia('(display-mode: standalone)')`).
- Settings: `#settings-btn` → `showModal()`; `#close-settings` closes. `#replace-token`: close dialog
  and show the setup screen (old token stays until a new one is saved). `#remove-token`: `confirm()`,
  then `AW.clearToken()`, forget the in-memory payload, empty the dashboard containers and banner, close,
  show setup. `#copy-widget`: copy the text of `widget/AIWatchWidget.js` to the clipboard. On iOS the
  clipboard write must start synchronously inside the click, so use
  `navigator.clipboard.write([new ClipboardItem({'text/plain': fetch('widget/AIWatchWidget.js').then(r => { if (!r.ok) throw new Error(); return r.text(); }).then(t => new Blob([t], {type: 'text/plain'}))})])`,
  and report success or failure in `#copy-status`. (That same-origin fetch is allowed; it has no token.)
- Register `sw.js` on load if supported (`.catch(() => {})`).

### Rendering
1. `#meters`: two cards `section.glass.provider.claude` and `.provider.gemini`. Card heading is the
   provider name ("Claude" with subtitle "Claude Pro"; "Gemini" with subtitle "agy quota") with a small
   inline SVG mark (Claude: an 8-ray burst; Gemini: a four-point sparkle). Inside, two rings side by
   side (5h, 7d) from `AW.meters(payload, now)`: SVG ring, track, progress arc from 12 o'clock
   clockwise with round caps (`class="arc claude5"` etc.), a small tick at `pace.elapsed` of the circle
   when not null, centre text `NN%` (rounded) or `–`. No arc at all when percent is null or 0.
   Gemini arcs use an SVG `linearGradient` (stops with classes `g1`,`g2`,`g3`); gradient ids must be
   unique per ring. Under each ring: "5 hour" / "7 day", countdown, pace text. Status is never colour
   alone: level `caution` shows a badge "▲ High", `critical` shows "● Critical" (classes
   `badge caution` / `badge critical`); a pace level other than ok gets the same ▲/● prefix. Stale ring:
   class `stale` plus a "stale" tag. Each ring has `role="img"` and an `aria-label` with title, span,
   percent and countdown.
2. `#pool-body`: two rows (meters `other5`, `other7`): label "5 hour"/"7 day", horizontal bar
   (class `track` containing `fill pool`), percent or `–`, countdown, same badges and stale tag.
3. `#models-body`: window from the segmented control (default `seven_day`; update `aria-pressed`).
   `AW.modelGroups(payload, windowKey)`. If empty: "No agy calls in this window." Otherwise:
   - a stacked share bar `.share`: one segment `span.fill.m-{row.key}` per row with share > 0, width =
     share%, 2px gaps, `title` = name and percent, in group order.
   - per group: heading `.group.{maker}` with label, total tokens and share %; then per row: a swatch
     `span.swatch.fill.m-{row.key}`, name, "N calls", tokens, and a bar `.track > .fill.m-{row.key}`
     with width = `relative`*100% (minimum 2% when total > 0).
4. `#updated`: "Updated 4m ago" from `published_at` ("Updated just now" under 1 min); `#asof`: "Claude
   read HH:MM · agy read HH:MM · Mac upload HH:MM" (local time, add the date if not today; `–` if
   missing). If `published_at` is stale per `AW.isStale`, add "Mac may be asleep" to `#updated`.
- Re-rendering must not duplicate nodes (use `replaceChildren`). With payload null (token saved, nothing
  yet) show a single "Waiting for numbers…" glass card in `#meters` and hide `#pool` and `#models`.

## `theme.css`: Mac Pro style with glass
- Look: Apple Mac Pro. Dark (default): space-black brushed aluminium, the Mac Pro "lattice" (hex-packed
  overlapping circular holes with depth) as a fixed background texture, stainless-steel accents (the
  `.chassis` header looks like the polished steel frame handle: metallic gradient bar, rounded). Light
  (`prefers-color-scheme: light`): silver aluminium version of the same. Text must stay at WCAG AA
  contrast on every surface.
- `.glass`: translucent panel, `backdrop-filter: blur(24px) saturate(160%)` plus `-webkit-` prefix,
  1px light edge, inner top highlight, soft deep shadow, radius ~20px. Keep the lattice visible through
  it. Provide an opaque fallback under `@media (prefers-reduced-transparency: reduce)`.
- Font `-apple-system, BlinkMacSystemFont, 'SF Pro Display', system-ui, sans-serif`; tabular numbers.
- iPhone first (390px wide): provider cards stack, rings side by side. At >= 760px the two provider
  cards sit side by side and the page max width is ~920px. Safe-area insets on all sides. No horizontal
  scroll at 320px. Tap targets >= 44px. Input font size >= 16px. `[hidden]{display:none!important}`.
- `dialog` styled as a glass sheet with a dimmed blurred backdrop. Respect `prefers-reduced-motion`.
- Provider identity: `.provider.claude` warm Claude scheme (coral #D97757, cream accents, subtle warm
  glow); `.provider.gemini` Gemini scheme (blue #2F76F0 → violet #8B4FD6 → rose #E2679E gradient, subtle
  cool glow). Ring arcs: `.arc.claude5` #E8957A, `.arc.claude7` #D97757; Gemini arcs use the gradient
  stops above. Pool bar: Claude coral and GPT teal #17A581 diagonal blend.
- Status colours (badges only): caution #FFB020, critical #FF5257; darker equivalents in light mode for
  contrast.
- Model fills. `.fill` paints `var(--c)` with a texture overlay `var(--tx)`:
  `.fill{background-color:var(--c);background-image:var(--tx,none);background-size:var(--ts,auto)}`.
  Textures are pure CSS gradients, clearly visible even on a 10px tall bar and a 14px swatch.

| class | colour | texture |
|---|---|---|
| m-claude-opus | #A8432C | solid |
| m-claude-sonnet | #D97757 | 45° diagonal stripes |
| m-claude-haiku | #F2B391 | dots |
| m-claude-fable | #E3A21A | crosshatch |
| m-claude-base | #C4856F | solid |
| m-gemini-carbon | #8B4FD6 | solid |
| m-gemini-neon | #2F76F0 | -45° diagonal stripes |
| m-gemini-hydrogen | #48CBE0 | dots |
| m-gemini-argon | #E2679E | crosshatch |
| m-gemini-flash | #A9C4FF | horizontal lines |
| m-gemini-orchestrator | #C7B2F5 | vertical lines |
| m-gemini-base | #6D93E8 | solid |
| m-gpt-base | #17A581 | horizontal lines |

## `lattice.svg`
A seamless tile of the Mac Pro lattice (hex-packed circular holes, each with an offset inner circle for
depth, radial gradients), semi-transparent so it works over both the dark and light backgrounds.
Reference it from `theme.css` with `url("lattice.svg")`. No scripts, no external references, no `style`
attributes or `<style>` element inside the SVG.

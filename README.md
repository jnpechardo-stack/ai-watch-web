# AI Watch (web)

Claude and Gemini (`agy`) usage on the iPhone home screen, with no server and no Xcode.

- **App:** <https://jnpechardo-stack.github.io/ai-watch-web/> (`?demo=1` shows made-up numbers).
- **Widget:** `widget/AIWatchWidget.js`, for the free [Scriptable](https://apps.apple.com/app/scriptable/id1405459188) app.

This repository is public and holds app files only. **Never add usage data or tokens.** The numbers live in
the private repo `ai-watch-data`, uploaded by the Mac app, and each device reads them with its own token.

## iPhone setup
1. GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token.
   Repository access: **only** `ai-watch-data`. Permission: **Contents: Read-only**. Set an expiry.
2. Open the app link in Safari → Share → **Add to Home Screen**.
3. Open AI Watch from the new icon and paste the token (the installed app has its own storage).

## Widget setup
1. Install Scriptable. In AI Watch → ⚙ → **Copy widget script**.
2. In Scriptable tap **+**, paste, name it `AI Watch`, run it, and paste the token.
3. Home screen: add a Scriptable widget (small or medium) → Edit Widget → Script: `AI Watch`.
4. Lock screen: add a Scriptable widget the same way. For the round one, parameter `claude`, `gemini` or `agy` (agy Claude/GPT).

iOS decides when widgets refresh (15 minutes is a request), so widgets show reset **clock times**.
To update the widget after a change here, copy the script again and paste it over the old one.

## Agent Corner widget
1. Install Scriptable. Open **Agent Corner** (`/agents/`) and tap **Copy widget script**.
2. In Scriptable tap **+**, paste, and name it `Agent Corner`. It shares the same saved GitHub token as the AI Watch widget (if you have not added one yet, run it once to paste the token).
3. Home screen: add a Scriptable widget (**medium** size recommended; small and large are also supported) → Edit Widget → Script: `Agent Corner`.
4. Tap any character to open that session's Remote Control link.

## Colours
Warm shades are Claude, cool blue to rose are Gemini, teal is GPT. Each model also has its own texture and a
text label, so identity never depends on colour alone.

## Where the token goes
- Web app: this browser's local storage; widget: the iPhone keychain. It is sent only to `api.github.com`.
- All apps on `jnpechardo-stack.github.io` share one browser origin. Keep every app there free of
  third-party scripts and of untrusted text written as HTML. The token can only read the usage numbers.
- Other scripts inside Scriptable can read its keychain, so only install scripts you trust.
- Lost phone: revoke the token on GitHub.

## Change it
- Data and rules: `core.js`. Screen: `app.js`, `theme.css`.
- After changing any app file run `node test/stamp.js`, or installed apps keep the old copy.
- Test: `node test/test.js`. Preview: `python3 -m http.server 8000`.

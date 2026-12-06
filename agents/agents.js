'use strict';
(() => {
  const AW = window.AW;
  const SPRITES = window.AC_SPRITES;

  const elUpdated = document.getElementById('updated');
  const elRefresh = document.getElementById('refresh');
  const elBanner = document.getElementById('banner');
  const elNoToken = document.getElementById('no-token');
  const elStage = document.getElementById('stage');
  const elGrid = document.getElementById('grid');
  const elCopyWidget = document.getElementById('copy-widget');
  const elSettingsBtn = document.getElementById('settings-btn');
  const elSettings = document.getElementById('settings');
  const elCloseSettings = document.getElementById('close-settings');
  const elCopyStatus = document.getElementById('copy-status');

  const isDemo = new URLSearchParams(window.location.search).get('demo') === '1';
  const CSS_SCALE = 4; // 4 CSS px per sprite pixel -> 80x80 CSS px
  const MOOD_LABELS = {
    waiting: 'Needs you',
    working: 'Working',
    cheering: 'Done!',
    sleeping: 'Idle',
    resting: 'Resting',
  };
  const NO_REMOTE_TEXT = 'Remote Control is off for this session. Turn it on in that session on the Mac.';

  const reducedMotionQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  let currentPayload = null;
  let refreshing = false;
  let refreshAgain = false;
  let inflightToken = null;
  let activeCanvases = [];
  let rafId = 0;
  let openNoteKey = null;

  const nowSec = () => Math.floor(Date.now() / 1000);
  const isReducedMotion = () => !!(reducedMotionQuery && reducedMotionQuery.matches);

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function showBanner(msg) {
    elBanner.textContent = msg;
    elBanner.hidden = false;
  }

  function hideBanner() {
    elBanner.textContent = '';
    elBanner.hidden = true;
  }

  function drawFrame(canvas, speciesIdx, paletteIdx, mood, frameIdx) {
    if (!SPRITES) return;
    const sp = SPRITES.species[speciesIdx];
    const pal = SPRITES.palettes[paletteIdx];
    if (!sp || !pal) return;
    const frames = sp[mood] || sp.resting;
    if (!frames || !frames.length) return;
    const str = frames[frameIdx % frames.length];
    if (typeof str !== 'string') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = canvas.width;
    const cell = size / 20;
    ctx.clearRect(0, 0, size, size);
    for (let y = 0; y < 20; y++) {
      const row = y * 20;
      for (let x = 0; x < 20; x++) {
        const ch = str[row + x];
        if (!ch || ch === '.') continue;
        const color = pal[ch];
        if (!color) continue;
        ctx.fillStyle = color;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  }

  function stopAnim() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function stepAnim() {
    rafId = 0;
    if (!activeCanvases.length || document.visibilityState !== 'visible') return;
    const reduced = isReducedMotion();
    const nowMs = Date.now();
    const moods = (SPRITES && SPRITES.moods) || {};
    for (const item of activeCanvases) {
      let frame = 0;
      if (!reduced) {
        const info = moods[item.mood] || moods.resting || { ms: 667, frames: 1 };
        frame = Math.floor(nowMs / info.ms) % info.frames;
      }
      if (frame !== item.lastFrame) {
        drawFrame(item.canvas, item.species, item.palette, item.mood, frame);
        item.lastFrame = frame;
      }
    }
    if (!reduced) {
      rafId = window.requestAnimationFrame(stepAnim);
    }
  }

  function startAnim() {
    stopAnim();
    if (!activeCanvases.length) return;
    if (document.visibilityState === 'visible') {
      stepAnim();
    }
  }

  function updateHeader() {
    if (!currentPayload) {
      elUpdated.textContent = '';
      elGrid.classList.remove('offline');
      return;
    }
    const info = AW.agentsUpdated(currentPayload.published_at, nowSec());
    elUpdated.textContent = info.text;
    elGrid.classList.toggle('offline', info.stale);
  }

  function makeCanvas(agent) {
    const dpr = Math.max(1, Math.round(window.devicePixelRatio || 1));
    const px = 20 * CSS_SCALE * dpr;
    const canvas = h('canvas', 'sprite');
    canvas.width = px;
    canvas.height = px;
    canvas.setAttribute('aria-hidden', 'true');
    activeCanvases.push({
      canvas,
      species: agent.species,
      palette: agent.palette,
      mood: agent.mood,
      lastFrame: -1,
    });
    return canvas;
  }

  function buildCard(agent, index) {
    const hasRemote = !!agent.remote;
    const card = hasRemote
      ? h('a', 'glass agent-card has-remote')
      : h('button', 'glass agent-card no-remote');

    if (hasRemote) {
      card.href = agent.remote;
      card.rel = 'noopener noreferrer';
    } else {
      card.type = 'button';
    }

    card.appendChild(makeCanvas(agent));
    card.appendChild(h('div', 'agent-name', agent.name));
    card.appendChild(h('div', 'agent-title', agent.title));
    card.appendChild(h('div', 'agent-folder muted small', agent.folder));

    const chips = h('div', 'agent-chips');
    const label = MOOD_LABELS[agent.mood] || MOOD_LABELS.resting;
    chips.appendChild(h('span', `chip chip-${agent.mood}`, label));
    if (agent.background) {
      chips.appendChild(h('span', 'chip chip-bg', 'bg'));
    }
    card.appendChild(chips);

    if (!hasRemote) {
      const noteKey = `${agent.name}\0${agent.folder}\0${index}`;
      const note = h('p', 'remote-note', NO_REMOTE_TEXT);
      note.hidden = openNoteKey !== noteKey;
      card.appendChild(note);
      card.addEventListener('click', () => {
        const nextOpen = note.hidden;
        openNoteKey = nextOpen ? noteKey : null;
        for (const other of elGrid.querySelectorAll('.remote-note')) {
          other.hidden = true;
        }
        note.hidden = !nextOpen;
      });
    }

    return card;
  }

  function render() {
    stopAnim();
    activeCanvases = [];

    if (!currentPayload) {
      elUpdated.textContent = '';
      elGrid.classList.remove('offline');
      elGrid.replaceChildren(h('section', 'glass empty', 'Waiting for sessions…'));
      return;
    }

    updateHeader();
    const sorted = AW.sortAgents(currentPayload.agents);
    if (!sorted.length) {
      elGrid.replaceChildren(h('section', 'glass empty', 'No sessions running.'));
      return;
    }

    const cards = sorted.map((agent, idx) => buildCard(agent, idx));
    elGrid.replaceChildren(...cards);
    startAnim();
  }

  function evaluateState() {
    if (isDemo) {
      elNoToken.hidden = true;
      elStage.hidden = false;
      elRefresh.hidden = true;
      showBanner('Demo sessions, not your real Mac');
      if (!currentPayload) currentPayload = AW.sampleAgents(nowSec());
      render();
      return;
    }

    const hasToken = !!AW.getToken();
    if (!hasToken) {
      stopAnim();
      activeCanvases = [];
      currentPayload = null;
      openNoteKey = null;
      elGrid.replaceChildren();
      elUpdated.textContent = '';
      hideBanner();
      elNoToken.hidden = false;
      elStage.hidden = true;
      elRefresh.hidden = true;
      return;
    }

    elNoToken.hidden = true;
    elStage.hidden = false;
    elRefresh.hidden = false;
    if (!currentPayload) {
      currentPayload = AW.getAgentsCache();
    }
    render();
  }

  async function doRefresh() {
    if (isDemo) return;
    const tok = AW.getToken();
    if (!tok) {
      evaluateState();
      return;
    }
    if (refreshing) {
      if (tok !== inflightToken) {
        refreshAgain = true;
      }
      return;
    }

    refreshing = true;
    refreshAgain = false;
    inflightToken = tok;
    elRefresh.disabled = true;
    elRefresh.classList.add('spinning');

    let res;
    try {
      res = await AW.refreshAgents();
    } finally {
      refreshing = false;
      inflightToken = null;
      elRefresh.disabled = false;
      elRefresh.classList.remove('spinning');
    }

    if (res && res.ok) {
      currentPayload = res.payload;
      hideBanner();
      if (AW.getToken()) {
        render();
      } else {
        evaluateState();
      }
    } else if (res && (res.code === 'changed' || res.code === 'no-token')) {
      evaluateState();
    } else {
      showBanner((res && res.message) || 'Could not refresh sessions.');
      if (AW.getToken()) {
        updateHeader();
      }
    }

    if (refreshAgain && AW.getToken()) {
      refreshAgain = false;
      doRefresh();
    }
  }

  elRefresh.addEventListener('click', () => {
    doRefresh();
  });

  // Settings (⚙): holds Copy widget script, as on the AI Watch page.
  if (elSettingsBtn && elSettings && elCloseSettings) {
    elSettingsBtn.addEventListener('click', () => elSettings.showModal());
    elCloseSettings.addEventListener('click', () => elSettings.close());
  }

  if (elCopyWidget && elCopyStatus) {
    elCopyWidget.addEventListener('click', () => {
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
        elCopyStatus.textContent = 'Clipboard copy is not available in this browser.';
        return;
      }
      const item = new ClipboardItem({
        'text/plain': fetch('../widget/AgentCornerWidget.js')
          .then((r) => {
            if (!r.ok) throw new Error();
            return r.text();
          })
          .then((t) => new Blob([t], { type: 'text/plain' })),
      });
      navigator.clipboard.write([item]).then(
        () => {
          elCopyStatus.textContent = 'Copied widget script. Paste it into Scriptable.';
        },
        () => {
          elCopyStatus.textContent = 'Could not copy the widget script.';
        }
      );
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') {
      stopAnim();
      return;
    }
    if (currentPayload) updateHeader();
    startAnim();
    if (!isDemo) {
      if (!AW.getToken()) {
        evaluateState();
      } else {
        doRefresh();
      }
    }
  });

  if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === 'function') {
    reducedMotionQuery.addEventListener('change', () => {
      for (const item of activeCanvases) item.lastFrame = -1;
      startAnim();
    });
  }

  window.addEventListener('storage', (e) => {
    if (isDemo || (e.key !== null && e.key !== AW.KEY_TOKEN)) return;
    currentPayload = null;
    openNoteKey = null;
    hideBanner();
    evaluateState();
    doRefresh();
  });

  window.setInterval(() => {
    if (document.visibilityState === 'visible' && !isDemo && AW.getToken()) {
      doRefresh();
    }
  }, 15000);

  window.setInterval(() => {
    if (document.visibilityState === 'visible' && currentPayload) {
      updateHeader();
    }
  }, 1000);

  if ('serviceWorker' in navigator) {
    // A new version takes over as soon as it is installed; reload once so this screen uses it too.
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) window.location.reload();
      hadController = true;
    });
    navigator.serviceWorker.register('../sw.js', { scope: '../' }).then((reg) => {
      // Home Screen apps stay alive in the background: look for a new version each time it comes back.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
  }

  evaluateState();
  if (!isDemo && AW.getToken()) {
    doRefresh();
  }
})();

'use strict';
(() => {
  const AW = window.AW;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const elUpdated = document.getElementById('updated');
  const elRefresh = document.getElementById('refresh');
  const elSettingsBtn = document.getElementById('settings-btn');
  const elBanner = document.getElementById('banner');
  const elSetup = document.getElementById('setup');
  const elInstallHint = document.getElementById('install-hint');
  const elTokenForm = document.getElementById('token-form');
  const elTokenInput = document.getElementById('token');
  const elTokenError = document.getElementById('token-error');
  const elCancelSetup = document.getElementById('cancel-setup');
  const elDash = document.getElementById('dash');
  const elMeters = document.getElementById('meters');
  const elPool = document.getElementById('pool');
  const elPoolBody = document.getElementById('pool-body');
  const elModels = document.getElementById('models');
  const elModelsBody = document.getElementById('models-body');
  const elAsof = document.getElementById('asof');
  const elSettings = document.getElementById('settings');
  const elCopyWidget = document.getElementById('copy-widget');
  const elCopyStatus = document.getElementById('copy-status');
  const elReplaceToken = document.getElementById('replace-token');
  const elRemoveToken = document.getElementById('remove-token');
  const elCloseSettings = document.getElementById('close-settings');
  const segButtons = Array.from(document.querySelectorAll('.segmented button[data-window]'));

  const isDemo = new URLSearchParams(window.location.search).get('demo') === '1';

  let currentPayload = null;
  let currentWindow = 'seven_day';
  let setupMode = false;
  let refreshing = false;
  let refreshAgain = false;
  let inflightToken = null;

  const now = () => Math.floor(Date.now() / 1000);

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
    }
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

  function isIOS() {
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function isStandalone() {
    return navigator.standalone === true ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
  }

  function updateInstallHint() {
    elInstallHint.hidden = !(isIOS() && !isStandalone());
  }

  function clearDash() {
    elMeters.replaceChildren();
    elPoolBody.replaceChildren();
    elModelsBody.replaceChildren();
    elUpdated.textContent = '';
    elAsof.textContent = '';
  }

  function spanLabel(span) {
    return span === '5h' ? '5 hour' : '7 day';
  }

  function makeBadge(level) {
    if (level === 'caution') return h('span', 'badge caution', '▲ High');
    if (level === 'critical') return h('span', 'badge critical', '● Critical');
    return null;
  }

  function formatPaceText(pace) {
    if (!pace || !pace.text) return '';
    if (pace.level === 'caution') return '▲ ' + pace.text;
    if (pace.level === 'critical') return '● ' + pace.text;
    return pace.text;
  }

  function makeProviderMark(provider) {
    const svg = svgEl('svg', {
      class: 'provider-mark',
      viewBox: '0 0 24 24',
      'aria-hidden': 'true',
      focusable: 'false',
    });
    if (provider === 'claude') {
      const rays = [
        [12, 2.5, 12, 21.5],
        [2.5, 12, 21.5, 12],
        [5.3, 5.3, 18.7, 18.7],
        [18.7, 5.3, 5.3, 18.7],
      ];
      for (const [x1, y1, x2, y2] of rays) {
        svg.appendChild(svgEl('line', {
          x1, y1, x2, y2,
          stroke: 'currentColor',
          'stroke-width': '2.3',
          'stroke-linecap': 'round',
        }));
      }
    } else {
      const defs = svgEl('defs');
      const grad = svgEl('linearGradient', { id: 'mark-gemini', x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
      grad.appendChild(svgEl('stop', { offset: '0%', class: 'g1' }));
      grad.appendChild(svgEl('stop', { offset: '50%', class: 'g2' }));
      grad.appendChild(svgEl('stop', { offset: '100%', class: 'g3' }));
      defs.appendChild(grad);
      svg.appendChild(defs);
      svg.appendChild(svgEl('path', {
        d: 'M12 2 C12.9 7.8 16.2 11.1 22 12 C16.2 12.9 12.9 16.2 12 22 C11.1 16.2 7.8 12.9 2 12 C7.8 11.1 11.1 7.8 12 2 Z',
        fill: 'url(#mark-gemini)',
      }));
    }
    return svg;
  }

  function buildRing(meter) {
    const wrap = h('div', meter.stale ? 'ring stale' : 'ring');
    const r = 46;
    const cx = 60;
    const cy = 60;
    const circ = 2 * Math.PI * r;
    const pctText = meter.percent !== null ? Math.round(meter.percent) + '%' : '–';
    const ariaPct = meter.percent !== null ? Math.round(meter.percent) + '%' : 'no data';

    const svg = svgEl('svg', {
      class: 'ring-svg',
      viewBox: '0 0 120 120',
      role: 'img',
      'aria-label': `${meter.title} ${meter.span}: ${ariaPct}, ${resetText(meter)}${meter.note ? ', ' + meter.note : ''}`,
    });

    let gradId = null;
    if (meter.provider === 'gemini') {
      gradId = 'grad-' + meter.id;
      const defs = svgEl('defs');
      // The arc is rotated -90 degrees: this runs blue (top left) to rose (bottom right) on screen.
      const grad = svgEl('linearGradient', { id: gradId, x1: '100%', y1: '0%', x2: '0%', y2: '100%' });
      grad.appendChild(svgEl('stop', { offset: '0%', class: 'g1' }));
      grad.appendChild(svgEl('stop', { offset: '50%', class: 'g2' }));
      grad.appendChild(svgEl('stop', { offset: '100%', class: 'g3' }));
      defs.appendChild(grad);
      svg.appendChild(defs);
    }

    svg.appendChild(svgEl('circle', {
      class: 'ring-track',
      cx, cy, r,
      fill: 'none',
    }));

    if (meter.percent !== null && meter.percent > 0) {
      const arcLen = (meter.percent / 100) * circ;
      const arcAttrs = {
        class: 'arc ' + meter.id,
        cx, cy, r,
        fill: 'none',
        'stroke-linecap': 'round',
        'stroke-dasharray': `${arcLen.toFixed(2)} ${circ.toFixed(2)}`,
        'stroke-dashoffset': '0',
        transform: `rotate(-90 ${cx} ${cy})`,
      };
      if (gradId) arcAttrs.stroke = `url(#${gradId})`;
      svg.appendChild(svgEl('circle', arcAttrs));
    }

    if (meter.pace && meter.pace.elapsed !== null) {
      const angle = -Math.PI / 2 + meter.pace.elapsed * 2 * Math.PI;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      svg.appendChild(svgEl('line', {
        class: 'pace-tick',
        x1: (cx + (r - 7) * cos).toFixed(2),
        y1: (cy + (r - 7) * sin).toFixed(2),
        x2: (cx + (r + 7) * cos).toFixed(2),
        y2: (cy + (r + 7) * sin).toFixed(2),
        'stroke-linecap': 'round',
      }));
    }

    const txt = svgEl('text', {
      class: 'ring-pct',
      x: cx,
      y: cy,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    txt.textContent = pctText;
    svg.appendChild(txt);
    wrap.appendChild(svg);

    const labelRow = h('div', 'ring-label');
    labelRow.appendChild(h('span', null, spanLabel(meter.span)));
    const badge = makeBadge(meter.level);
    if (badge) labelRow.appendChild(badge);
    if (meter.stale) labelRow.appendChild(h('span', 'badge stale-tag', 'stale'));
    wrap.appendChild(labelRow);

    wrap.appendChild(h('div', 'ring-meta', resetText(meter)));
    if (meter.note) wrap.appendChild(h('div', 'ring-meta note', meter.note));

    const paceStr = formatPaceText(meter.pace);
    if (paceStr) {
      wrap.appendChild(h('div', 'pace ' + meter.pace.level, paceStr));
    }

    return wrap;
  }

  // "resets 2d 3h · Tue 13:34": countdown plus the reset as a day and time.
  function resetText(meter) {
    return meter.when ? `${meter.countdown} · ${meter.when}` : meter.countdown;
  }

  function buildProviderCard(provider, title, subtitle, pair) {
    const card = h('section', `glass provider ${provider}`);
    const head = h('div', 'provider-head');
    head.appendChild(makeProviderMark(provider));
    const titleWrap = h('div');
    titleWrap.appendChild(h('h2', null, title));
    titleWrap.appendChild(h('p', 'provider-sub', subtitle));
    head.appendChild(titleWrap);
    card.appendChild(head);

    const rings = h('div', 'rings');
    for (const m of pair) {
      rings.appendChild(buildRing(m));
    }
    card.appendChild(rings);
    return card;
  }

  function renderPool(otherMeters) {
    const rows = otherMeters.map((m) => {
      const row = h('div', m.stale ? 'pool-row stale' : 'pool-row');
      const top = h('div', 'pool-top');
      const left = h('div', 'pool-left');
      left.appendChild(h('span', null, spanLabel(m.span)));
      const badge = makeBadge(m.level);
      if (badge) left.appendChild(badge);
      if (m.stale) left.appendChild(h('span', 'badge stale-tag', 'stale'));
      top.appendChild(left);
      top.appendChild(h('span', 'pool-pct', m.percent !== null ? Math.round(m.percent) + '%' : '–'));
      row.appendChild(top);

      const track = h('div', 'track');
      const fill = h('div', 'fill pool');
      fill.style.width = (m.percent !== null ? m.percent : 0).toFixed(2) + '%';
      track.appendChild(fill);
      row.appendChild(track);

      const sub = h('div', 'pool-sub');
      sub.appendChild(h('span', null, resetText(m) + (m.note ? ' (' + m.note + ')' : '')));
      const paceStr = formatPaceText(m.pace);
      if (paceStr) {
        sub.appendChild(h('span', 'pace ' + m.pace.level, paceStr));
      }
      row.appendChild(sub);
      return row;
    });
    elPoolBody.replaceChildren(...rows);
  }

  function renderModels(payload) {
    const groups = AW.modelGroups(payload, currentWindow);
    if (!groups.length) {
      elModelsBody.replaceChildren(h('p', 'muted small', 'No agy calls in this window.'));
      return;
    }

    const nodes = [];
    const shareBar = h('div', 'share');
    for (const g of groups) {
      for (const row of g.rows) {
        if (row.share <= 0) continue;
        const seg = h('span', `fill m-${row.key}`);
        seg.style.width = (row.share * 100).toFixed(2) + '%';
        seg.title = `${row.name}: ${Math.round(row.share * 100)}%`;
        shareBar.appendChild(seg);
      }
    }
    if (shareBar.childNodes.length) {
      nodes.push(shareBar);
    }

    for (const g of groups) {
      const groupEl = h('div', 'model-group');
      const heading = h('div', `group ${g.maker}`);
      heading.appendChild(h('span', null, g.label));
      heading.appendChild(h('span', 'group-totals', `${g.tokens} · ${Math.round(g.share * 100)}%`));
      groupEl.appendChild(heading);

      for (const row of g.rows) {
        const rowEl = h('div', 'model-row');
        const meta = h('div', 'model-meta');

        const left = h('div', 'model-left');
        const swatch = h('span', `swatch fill m-${row.key}`);
        swatch.setAttribute('aria-hidden', 'true');
        left.appendChild(swatch);
        left.appendChild(h('span', 'model-name', row.name));
        meta.appendChild(left);

        const right = h('div', 'model-right');
        right.appendChild(h('span', 'model-calls', `${row.calls} ${row.calls === 1 ? 'call' : 'calls'}`));
        right.appendChild(h('span', 'model-tokens', row.tokens));
        meta.appendChild(right);
        rowEl.appendChild(meta);

        const track = h('div', 'track');
        const fill = h('div', `fill m-${row.key}`);
        const widthPct = row.total > 0 ? Math.max(2, row.relative * 100) : 0;
        fill.style.width = widthPct.toFixed(2) + '%';
        track.appendChild(fill);
        rowEl.appendChild(track);

        groupEl.appendChild(rowEl);
      }
      nodes.push(groupEl);
    }

    elModelsBody.replaceChildren(...nodes);
  }

  function formatLocalTime(unixSec, nowSec) {
    if (!unixSec) return '–';
    const d = new Date(unixSec * 1000);
    const n = new Date(nowSec * 1000);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const timeStr = `${hh}:${mm}`;
    const sameDay =
      d.getFullYear() === n.getFullYear() &&
      d.getMonth() === n.getMonth() &&
      d.getDate() === n.getDate();
    if (sameDay) return timeStr;
    const dateStr = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return `${dateStr} ${timeStr}`;
  }

  function renderTimestamps(payload, t) {
    const pub = payload.published_at;
    const age = Math.max(0, t - pub);
    let updatedText = age < 60 ? 'Updated just now' : `Updated ${AW.duration(age)} ago`;
    if (AW.isStale(pub, t)) {
      updatedText += ' · Mac may be asleep';
    }
    elUpdated.textContent = updatedText;

    const claudeAt = formatLocalTime(payload.claude && payload.claude.saved_at, t);
    const agyAt = formatLocalTime(payload.agy && payload.agy.saved_at, t);
    const pubAt = formatLocalTime(pub, t);
    elAsof.textContent = `Claude read ${claudeAt} · agy read ${agyAt} · Mac upload ${pubAt}`;
  }

  function render() {
    if (!currentPayload) {
      elPool.hidden = true;
      elModels.hidden = true;
      elPoolBody.replaceChildren();
      elModelsBody.replaceChildren();
      elUpdated.textContent = '';
      elAsof.textContent = '';
      elMeters.replaceChildren(h('section', 'glass waiting', 'Waiting for numbers…'));
      return;
    }

    const t = now();
    elPool.hidden = false;
    elModels.hidden = false;

    const list = AW.meters(currentPayload, t);
    const byId = Object.fromEntries(list.map((m) => [m.id, m]));

    elMeters.replaceChildren(
      buildProviderCard('claude', 'Claude', 'Claude Pro', [byId.claude5, byId.claude7]),
      buildProviderCard('gemini', 'Gemini', 'agy quota', [byId.gemini5, byId.gemini7])
    );

    renderPool([byId.other5, byId.other7]);
    renderModels(currentPayload);
    renderTimestamps(currentPayload, t);
  }

  function evaluateState() {
    if (isDemo) {
      elSetup.hidden = true;
      elDash.hidden = false;
      elRefresh.hidden = true;
      elSettingsBtn.hidden = true;
      showBanner('Demo numbers, not your real usage');
      if (!currentPayload) currentPayload = AW.sample(now());
      render();
      return;
    }

    const hasToken = !!AW.getToken();
    if (!hasToken || setupMode) {
      elSetup.hidden = false;
      elDash.hidden = true;
      elRefresh.hidden = true;
      elSettingsBtn.hidden = true;
      if (!hasToken) {
        currentPayload = null;
        clearDash();
        hideBanner();
      }
      elCancelSetup.hidden = !hasToken;
      updateInstallHint();
      return;
    }

    elSetup.hidden = true;
    elDash.hidden = false;
    elRefresh.hidden = false;
    elSettingsBtn.hidden = false;
    if (!currentPayload) {
      currentPayload = AW.getCache();
    }
    render();
  }

  async function doRefresh() {
    if (isDemo || setupMode) return;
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
      res = await AW.refresh();
    } finally {
      refreshing = false;
      inflightToken = null;
      elRefresh.disabled = false;
      elRefresh.classList.remove('spinning');
    }

    if (res && res.ok) {
      currentPayload = res.payload;
      hideBanner();
      if (!setupMode && AW.getToken()) {
        render();
      } else {
        evaluateState();
      }
    } else if (res && (res.code === 'changed' || res.code === 'no-token')) {
      evaluateState();
    } else {
      showBanner((res && res.message) || 'Could not refresh usage.');
      if (!setupMode && AW.getToken()) {
        render();
      }
    }

    if (refreshAgain && !setupMode && AW.getToken()) {
      refreshAgain = false;
      doRefresh();
    }
  }

  // Event listeners
  elTokenForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const ok = AW.setToken(elTokenInput.value);
    if (!ok) {
      elTokenError.hidden = false;
      return;
    }
    elTokenInput.value = '';
    elTokenError.hidden = true;
    setupMode = false;
    currentPayload = AW.getCache();
    hideBanner();
    evaluateState();
    doRefresh();
  });

  elCancelSetup.addEventListener('click', () => {
    setupMode = false;
    elTokenInput.value = '';
    elTokenError.hidden = true;
    evaluateState();
    doRefresh();
  });

  elRefresh.addEventListener('click', () => {
    doRefresh();
  });

  elSettingsBtn.addEventListener('click', () => {
    elSettings.showModal();
  });

  elCloseSettings.addEventListener('click', () => {
    elSettings.close();
  });

  elReplaceToken.addEventListener('click', () => {
    elSettings.close();
    setupMode = true;
    elTokenInput.value = '';
    elTokenError.hidden = true;
    evaluateState();
  });

  elRemoveToken.addEventListener('click', () => {
    if (!window.confirm('Remove the saved GitHub token from this device?')) return;
    AW.clearToken();
    currentPayload = null;
    setupMode = false;
    clearDash();
    hideBanner();
    elSettings.close();
    evaluateState();
  });

  elCopyWidget.addEventListener('click', () => {
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
      elCopyStatus.textContent = 'Clipboard copy is not available in this browser.';
      return;
    }
    const item = new ClipboardItem({
      'text/plain': fetch('widget/AIWatchWidget.js')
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

  for (const btn of segButtons) {
    btn.addEventListener('click', () => {
      currentWindow = btn.dataset.window;
      for (const b of segButtons) {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      }
      if (currentPayload) {
        renderModels(currentPayload);
      }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (isDemo) {
      render();
    } else if (!AW.getToken()) {
      evaluateState();
    } else if (!setupMode) {
      doRefresh();
    }
  });

  // Another tab removed or replaced the token: drop what is on screen straight away.
  window.addEventListener('storage', (e) => {
    if (isDemo || (e.key !== null && e.key !== AW.KEY_TOKEN)) return;
    currentPayload = null;
    clearDash();
    hideBanner();
    evaluateState();
    doRefresh();
  });

  window.setInterval(() => {
    if (document.visibilityState === 'visible' && !isDemo && !setupMode && AW.getToken()) {
      doRefresh();
    }
  }, 60000);

  window.setInterval(() => {
    if (document.visibilityState === 'visible' && !setupMode && (isDemo || AW.getToken()) && currentPayload) {
      render();
    }
  }, 30000);

  if ('serviceWorker' in navigator) {
    // A new version takes over as soon as it is installed; reload once so this screen uses it too.
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) window.location.reload();
      hadController = true;
    });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      // Home Screen apps stay alive in the background: look for a new version each time it comes back.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
  }

  // Initial boot
  evaluateState();
  if (!isDemo && AW.getToken()) {
    doRefresh();
  }
})();

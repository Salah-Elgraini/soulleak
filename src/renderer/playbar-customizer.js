// Playbar Customizer & Pop-up Volume Slider
// Gives Soulleak a vertical pop-up volume slider and Apple Safari-style
// drag-and-drop customization for everything in the bottom playbar.
(function () {
  'use strict';

  const Model = window.PlaybarLayoutModel;
  if (!Model) return;

  let config = loadConfig();
  let isEditing = false;
  let activeTab = 'items';
  const itemNodes = new Map(); // catalog id -> DOM Element
  const repeatingNodes = new Map(); // divider:N / spacer:N -> DOM Element
  let stashEl = null;
  let backdropEl = null;
  let sheetEl = null;
  let ctxMenuEl = null;
  let volOpenTimer = 0;

  // Drag state (pointer-event driven so it never conflicts with Electron file drop)
  let drag = null;
  let dropIndicator = null;

  function loadConfig() {
    try {
      const raw = localStorage.getItem(Model.STORAGE_KEY);
      if (raw) return Model.sanitizeConfig(JSON.parse(raw));
    } catch (_) {}
    return Model.createDefaultConfig();
  }

  function saveConfig() {
    try {
      localStorage.setItem(Model.STORAGE_KEY, JSON.stringify(config));
    } catch (_) {}
  }

  function getPlaybar() {
    return document.getElementById('playbar');
  }

  function getZoneContainers() {
    const pb = getPlaybar();
    if (!pb) return null;
    const left = pb.querySelector('.playbar-left');
    const centerWrap = pb.querySelector('.playbar-center');
    const center = centerWrap ? centerWrap.querySelector('.playback-controls') : null;
    const right = pb.querySelector('.playbar-right');
    if (!left || !center || !right) return null;
    return { pb, left, centerWrap, center, right };
  }

  function ensureStash(pb) {
    if (stashEl && stashEl.isConnected) return stashEl;
    stashEl = document.getElementById('pb-dock-stash');
    if (!stashEl) {
      stashEl = document.createElement('div');
      stashEl.id = 'pb-dock-stash';
      stashEl.setAttribute('hidden', '');
      pb.appendChild(stashEl);
    }
    return stashEl;
  }

  function ensureSyntheticCustomizeButton() {
    let btn = document.getElementById('btn-pb-customize');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-icon-pill';
      btn.id = 'btn-pb-customize';
      btn.title = 'Customize Playbar';
      btn.setAttribute('aria-label', 'Customize Playbar');
      btn.innerHTML = Model.ITEM_CATALOG['customize-btn'].icon;
      btn.addEventListener('click', (e) => {
        if (isEditing) return;
        e.stopPropagation();
        openCustomizer();
      });
    }
    return btn;
  }

  function collectOriginalNodes(pb) {
    for (const [id, meta] of Object.entries(Model.ITEM_CATALOG)) {
      if (itemNodes.has(id)) continue;
      let node = pb.querySelector(meta.selector);
      if (!node && meta.synthetic && id === 'customize-btn') {
        node = ensureSyntheticCustomizeButton();
      }
      if (node) {
        node.dataset.pbItem = id;
        itemNodes.set(id, node);
      }
    }
  }

  function getNodeForId(id) {
    if (itemNodes.has(id)) return itemNodes.get(id);
    const kind = Model.getRepeatingKind(id);
    if (!kind) return null;
    if (repeatingNodes.has(id)) return repeatingNodes.get(id);
    const el = document.createElement('div');
    el.className = kind === 'divider' ? 'pb-divider' : 'pb-spacer';
    el.dataset.pbItem = id;
    el.title = kind === 'divider' ? 'Divider' : 'Flexible Space';
    el.setAttribute('aria-hidden', 'true');
    repeatingNodes.set(id, el);
    return el;
  }

  function ensureRemoveBadge(node, id) {
    let badge = node.querySelector(':scope > .pb-item-remove');
    if (!badge) {
      badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'pb-item-remove';
      badge.title = 'Remove from playbar';
      badge.textContent = '×';
      badge.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      });
      badge.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!isEditing) return;
        config = Model.removeItem(config, id);
        saveConfig();
        applyAll();
        renderPalette();
      });
      node.appendChild(badge);
    }
  }

  // ---- Pop-up Volume Slider Setup ----
  function setupVolumePopup() {
    const volSlider = document.getElementById('volume-slider');
    const volGroup = volSlider ? volSlider.closest('.volume-control-group') : null;
    const volWrap = volSlider ? volSlider.closest('.volume-slider-wrapper') : null;
    const muteBtn = document.getElementById('btn-volume-mute');
    const mutedIcon = document.getElementById('volume-muted-icon');
    if (!volSlider || !volGroup || !volWrap) return;

    if (!volWrap.querySelector('.pb-vol-vtrack-wrap')) {
      const vWrap = document.createElement('div');
      vWrap.className = 'pb-vol-vtrack-wrap';
      vWrap.innerHTML =
        '<span class="pb-vol-pct" id="pb-vol-pct">85%</span>' +
        '<div class="pb-vol-vtrack" id="pb-vol-vtrack" role="slider" aria-label="Volume" aria-valuemin="0" aria-valuemax="100" aria-valuenow="85" tabindex="0">' +
          '<div class="pb-vol-vrail"><div class="pb-vol-vfill"></div></div>' +
          '<div class="pb-vol-vthumb"></div>' +
        '</div>';
      volWrap.appendChild(vWrap);

      const hPct = document.createElement('span');
      hPct.className = 'pb-vol-pct pb-vol-hpct';
      hPct.id = 'pb-vol-hpct';
      hPct.textContent = '85%';
      volWrap.appendChild(hPct);
    }

    const vTrack = document.getElementById('pb-vol-vtrack');
    const pctEl = document.getElementById('pb-vol-pct');
    const hPctEl = document.getElementById('pb-vol-hpct');

    function isMutedNow() {
      return Boolean(mutedIcon && !mutedIcon.classList.contains('hidden'));
    }

    function syncVolumeUI() {
      const raw = parseFloat(volSlider.value);
      const val = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.85;
      const effective = isMutedNow() ? 0 : val;
      const pct = Math.round(effective * 100);
      volGroup.style.setProperty('--pb-vol', String(effective));
      if (pctEl) pctEl.textContent = isMutedNow() ? 'Mute' : (pct + '%');
      if (hPctEl) hPctEl.textContent = isMutedNow() ? 'Mute' : (pct + '%');
      if (vTrack) vTrack.setAttribute('aria-valuenow', String(pct));
    }

    function setVolumeFromClientY(clientY) {
      const rect = vTrack.getBoundingClientRect();
      if (rect.height <= 0) return;
      const ratio = 1 - (clientY - rect.top) / rect.height;
      const clamped = Math.max(0, Math.min(1, Math.round(ratio * 100) / 100));
      volSlider.value = String(clamped);
      volSlider.dispatchEvent(new Event('input', { bubbles: true }));
      syncVolumeUI();
    }

    if (vTrack && !vTrack.dataset.pbBound) {
      vTrack.dataset.pbBound = '1';
      let draggingVol = false;

      vTrack.addEventListener('pointerdown', (e) => {
        if (isEditing) return;
        e.preventDefault();
        e.stopPropagation();
        draggingVol = true;
        volGroup.classList.add('pb-vol-dragging');
        if (vTrack.setPointerCapture) {
          try { vTrack.setPointerCapture(e.pointerId); } catch (_) {}
        }
        setVolumeFromClientY(e.clientY);
      });

      vTrack.addEventListener('pointermove', (e) => {
        if (!draggingVol) return;
        e.preventDefault();
        setVolumeFromClientY(e.clientY);
      });

      const endVolDrag = (e) => {
        if (!draggingVol) return;
        draggingVol = false;
        volGroup.classList.remove('pb-vol-dragging');
        if (e && vTrack.releasePointerCapture) {
          try { vTrack.releasePointerCapture(e.pointerId); } catch (_) {}
        }
      };
      vTrack.addEventListener('pointerup', endVolDrag);
      vTrack.addEventListener('pointercancel', endVolDrag);

      vTrack.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
          e.preventDefault();
          const next = Math.min(1, Math.round((parseFloat(volSlider.value || '0') + 0.05) * 100) / 100);
          volSlider.value = String(next);
          volSlider.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = Math.max(0, Math.round((parseFloat(volSlider.value || '0') - 0.05) * 100) / 100);
          volSlider.value = String(next);
          volSlider.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    }

    // Pop open briefly when scrolling wheel over the volume button
    if (!volGroup.dataset.pbWheelBound) {
      volGroup.dataset.pbWheelBound = '1';
      volGroup.addEventListener('wheel', () => {
        if (isEditing) return;
        volGroup.classList.add('pb-vol-open');
        clearTimeout(volOpenTimer);
        volOpenTimer = setTimeout(() => volGroup.classList.remove('pb-vol-open'), 1200);
        setTimeout(syncVolumeUI, 0);
      }, { passive: true });
    }

    volSlider.addEventListener('input', syncVolumeUI);
    volSlider.addEventListener('change', syncVolumeUI);
    if (muteBtn) muteBtn.addEventListener('click', () => setTimeout(syncVolumeUI, 0));

    // Watch muted icon class changes & keyboard shortcuts (Ctrl+Up/Down)
    if (mutedIcon && typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver(syncVolumeUI);
      mo.observe(mutedIcon, { attributes: true, attributeFilter: ['class'] });
    }
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        setTimeout(() => {
          syncVolumeUI();
          volGroup.classList.add('pb-vol-open');
          clearTimeout(volOpenTimer);
          volOpenTimer = setTimeout(() => volGroup.classList.remove('pb-vol-open'), 1100);
        }, 20);
      }
    });

    syncVolumeUI();
  }

  // ---- Apply Layout & Options to the Live Playbar ----
  function applyAll() {
    const z = getZoneContainers();
    if (!z) return;
    const { pb, left, centerWrap, center, right } = z;
    collectOriginalNodes(pb);
    const stash = ensureStash(pb);
    const opt = config.options;

    // 1. Place items in zones if customized (or always keep DOM in sync with config.zones)
    const activeIds = Model.getActiveItemIds(config);

    // Move unused catalog items to stash
    for (const [id, node] of itemNodes.entries()) {
      if (!activeIds.has(id)) {
        if (node.parentElement !== stash) stash.appendChild(node);
      }
    }
    // Remove unused repeating nodes
    for (const [id, node] of repeatingNodes.entries()) {
      if (!activeIds.has(id)) {
        if (node.parentElement) node.parentElement.removeChild(node);
      }
    }

    const zoneHostMap = { left, center, right };
    for (const zoneName of Model.ZONES) {
      const host = zoneHostMap[zoneName];
      const list = config.zones[zoneName] || [];
      for (const id of list) {
        const node = getNodeForId(id);
        if (!node) continue;
        host.appendChild(node);
        ensureRemoveBadge(node, id);
      }
    }

    // 2. Zone order
    const order = opt.zoneOrder || ['left', 'center', 'right'];
    const sectionMap = { left, center: centerWrap, right };
    const colSizes = { left: 'minmax(150px, 1fr)', center: 'auto', right: 'max-content' };
    order.forEach((zoneName, idx) => {
      const sec = sectionMap[zoneName];
      if (sec) sec.style.order = String(idx + 1);
    });
    if (order.join(',') !== 'left,center,right') {
      pb.style.gridTemplateColumns = order.map((zn) => colSizes[zn]).join(' ');
    } else {
      pb.style.gridTemplateColumns = '';
    }

    // 3. Volume mode classes
    pb.classList.remove(
      'pb-vol-popup-vertical',
      'pb-vol-popup-horizontal',
      'pb-vol-inline-hover',
      'pb-vol-inline-always',
      'pb-vol-hide-pct'
    );
    pb.classList.add('pb-vol-' + opt.volumeMode);
    if (!opt.showVolumePercent) pb.classList.add('pb-vol-hide-pct');

    // 4. Custom layout flag
    pb.classList.toggle('pb-custom-active', Boolean(config.customized));

    // 5. Track actions visibility
    const actionsInDefaultHover =
      opt.trackActionsMode === 'hover-title' ||
      (opt.trackActionsMode === 'auto' && !config.customized);
    pb.classList.toggle('pb-track-actions-visible', !actionsInDefaultHover);

    // 6. Seekbar position & timestamps
    pb.classList.remove('pb-seek-top', 'pb-seek-below', 'pb-seek-above', 'pb-seek-hidden');
    if (opt.seekbarPosition !== 'auto') {
      pb.classList.add('pb-seek-' + opt.seekbarPosition);
    }
    pb.classList.toggle('pb-always-timestamps', Boolean(opt.alwaysShowTimestamps));

    // 7. Bar style
    pb.classList.remove('pb-style-floating', 'pb-style-docked', 'pb-style-pill');
    pb.classList.add('pb-style-' + opt.barStyle);

    // 8. Play/Pause button shape
    pb.classList.remove('pb-playshape-circle', 'pb-playshape-rounded', 'pb-playshape-pill');
    if (opt.playButtonShape !== 'auto') {
      pb.classList.add('pb-playshape-' + opt.playButtonShape);
    }

    // 9. Numeric custom CSS properties
    setNumericVar(pb, 'pb-has-height', '--pb-height', opt.barHeight > 0 ? opt.barHeight + 'px' : null);
    setNumericVar(
      pb,
      'pb-has-maxwidth',
      '--pb-max-width',
      opt.barMaxWidth === -1 ? 'none' : (opt.barMaxWidth > 0 ? opt.barMaxWidth + 'px' : null)
    );
    setNumericVar(pb, 'pb-has-radius', '--pb-radius', opt.barRadius >= 0 ? opt.barRadius + 'px' : null);
    setNumericVar(pb, 'pb-has-btnsize', '--pb-btn-size', opt.buttonSize > 0 ? opt.buttonSize + 'px' : null);
    setNumericVar(pb, 'pb-has-playsize', '--pb-play-size', opt.playButtonSize > 0 ? opt.playButtonSize + 'px' : null);
    setNumericVar(pb, 'pb-has-gap', '--pb-gap', opt.controlGap >= 0 ? opt.controlGap + 'px' : null);
    setNumericVar(pb, 'pb-has-artsize', '--pb-art-size', opt.artworkSize > 0 ? opt.artworkSize + 'px' : null);
    setNumericVar(pb, 'pb-has-opacity', '--pb-opacity', opt.barOpacity < 100 ? opt.barOpacity + '%' : null);
  }

  function setNumericVar(el, cls, cssVar, value) {
    if (value !== null) {
      el.classList.add(cls);
      el.style.setProperty(cssVar, value);
    } else {
      el.classList.remove(cls);
      el.style.removeProperty(cssVar);
    }
  }

  // ---- Safari-Style Floating Customize Sheet ----
  function ensureCustomizeUI() {
    if (!backdropEl) {
      backdropEl = document.createElement('div');
      backdropEl.id = 'pb-customize-backdrop';
      backdropEl.addEventListener('click', closeCustomizer);
      document.body.appendChild(backdropEl);
    }
    if (!sheetEl) {
      sheetEl = document.createElement('div');
      sheetEl.id = 'pb-customize-sheet';
      sheetEl.setAttribute('role', 'dialog');
      sheetEl.setAttribute('aria-label', 'Customize Playbar');
      sheetEl.innerHTML = buildSheetHTML();
      document.body.appendChild(sheetEl);
      bindSheetEvents();
    }
  }

  function buildSheetHTML() {
    return `
      <div class="pb-sheet-header">
        <div class="pb-sheet-title-wrap">
          <h3>Customize Playbar</h3>
          <p>Drag controls directly onto, off, or anywhere across the bottom bar below — just like Safari.</p>
        </div>
        <div class="pb-sheet-actions">
          <button type="button" class="pb-btn" id="pb-btn-reset">Reset Default</button>
          <button type="button" class="pb-btn pb-btn-primary" id="pb-btn-done">Done</button>
        </div>
      </div>
      <div class="pb-sheet-tabs">
        <button type="button" class="pb-tab-btn active" data-pb-tab="items">Items &amp; Presets</button>
        <button type="button" class="pb-tab-btn" data-pb-tab="volume">Volume &amp; Seekbar</button>
        <button type="button" class="pb-tab-btn" data-pb-tab="style">Size &amp; Style</button>
        <button type="button" class="pb-tab-btn" data-pb-tab="io">Import / Export</button>
      </div>
      <div class="pb-sheet-body">
        <div class="pb-tab-pane active" data-pb-pane="items">
          <div>
            <div class="pb-group-label">Quick Presets</div>
            <div class="pb-presets-row" id="pb-presets-row"></div>
          </div>
          <div>
            <div class="pb-group-label">Section Order</div>
            <div class="pb-seg-group" id="pb-zone-order-group">
              <button type="button" class="pb-seg-btn" data-zone-order="left,center,right">Left · Center · Right</button>
              <button type="button" class="pb-seg-btn" data-zone-order="center,left,right">Center · Left · Right</button>
              <button type="button" class="pb-seg-btn" data-zone-order="right,center,left">Right · Center · Left</button>
              <button type="button" class="pb-seg-btn" data-zone-order="left,right,center">Left · Right · Center</button>
            </div>
          </div>
          <div>
            <div class="pb-group-label">Available Controls — Drag onto the bar (or click to add)</div>
            <div class="pb-palette-grid" id="pb-palette-grid"></div>
          </div>
        </div>

        <div class="pb-tab-pane" data-pb-pane="volume">
          <div class="pb-controls-grid">
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Volume Slider Style</span></div>
              <div class="pb-seg-group" data-opt-seg="volumeMode">
                <button type="button" class="pb-seg-btn" data-val="popup-vertical">Pop-up Vertical</button>
                <button type="button" class="pb-seg-btn" data-val="popup-horizontal">Pop-up Horizontal</button>
                <button type="button" class="pb-seg-btn" data-val="inline-hover">Inline Hover</button>
                <button type="button" class="pb-seg-btn" data-val="inline-always">Inline Always</button>
              </div>
            </div>
            <div class="pb-control-card">
              <div class="pb-toggle-row">
                <div>
                  <div class="pb-control-label">Show Volume Percentage</div>
                  <div style="font-size:11px;opacity:0.65">Display live % readout inside the volume pop-up</div>
                </div>
                <button type="button" class="pb-switch" data-opt-toggle="showVolumePercent"></button>
              </div>
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Seekbar Position</span></div>
              <div class="pb-seg-group" data-opt-seg="seekbarPosition">
                <button type="button" class="pb-seg-btn" data-val="auto">Auto</button>
                <button type="button" class="pb-seg-btn" data-val="top">Top Edge</button>
                <button type="button" class="pb-seg-btn" data-val="below">Below</button>
                <button type="button" class="pb-seg-btn" data-val="above">Above</button>
                <button type="button" class="pb-seg-btn" data-val="hidden">Hidden</button>
              </div>
            </div>
            <div class="pb-control-card">
              <div class="pb-toggle-row">
                <div>
                  <div class="pb-control-label">Always Show Timestamps</div>
                  <div style="font-size:11px;opacity:0.65">Keep elapsed &amp; total time visible at all times</div>
                </div>
                <button type="button" class="pb-switch" data-opt-toggle="alwaysShowTimestamps"></button>
              </div>
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Edit / Download / Share Buttons</span></div>
              <div class="pb-seg-group" data-opt-seg="trackActionsMode">
                <button type="button" class="pb-seg-btn" data-val="auto">Auto</button>
                <button type="button" class="pb-seg-btn" data-val="visible">Always Visible</button>
                <button type="button" class="pb-seg-btn" data-val="hover-title">Hover Over Title</button>
              </div>
            </div>
          </div>
        </div>

        <div class="pb-tab-pane" data-pb-pane="style">
          <div class="pb-controls-grid">
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Bar Style</span></div>
              <div class="pb-seg-group" data-opt-seg="barStyle">
                <button type="button" class="pb-seg-btn" data-val="floating">Floating Dock</button>
                <button type="button" class="pb-seg-btn" data-val="docked">Full-Width Docked</button>
                <button type="button" class="pb-seg-btn" data-val="pill">Pill</button>
              </div>
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Play / Pause Shape</span></div>
              <div class="pb-seg-group" data-opt-seg="playButtonShape">
                <button type="button" class="pb-seg-btn" data-val="auto">Auto</button>
                <button type="button" class="pb-seg-btn" data-val="circle">Circle</button>
                <button type="button" class="pb-seg-btn" data-val="rounded">Rounded</button>
                <button type="button" class="pb-seg-btn" data-val="pill">Pill</button>
              </div>
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Bar Height</span><span class="pb-control-val" data-val-for="barHeight">Auto</span></div>
              <input type="range" class="pb-range" data-opt-range="barHeight" min="54" max="108" step="2" value="54">
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Bar Max Width</span><span class="pb-control-val" data-val-for="barMaxWidth">Auto</span></div>
              <input type="range" class="pb-range" data-opt-range="barMaxWidth" min="620" max="1620" step="20" value="620">
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Corner Radius</span><span class="pb-control-val" data-val-for="barRadius">Auto</span></div>
              <input type="range" class="pb-range" data-opt-range="barRadius" min="-1" max="36" step="1" value="-1">
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Button Size</span><span class="pb-control-val" data-val-for="buttonSize">Auto</span></div>
              <input type="range" class="pb-range" data-opt-range="buttonSize" min="24" max="44" step="1" value="24">
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Play/Pause Button Size</span><span class="pb-control-val" data-val-for="playButtonSize">Auto</span></div>
              <input type="range" class="pb-range" data-opt-range="playButtonSize" min="32" max="58" step="1" value="32">
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Control Spacing (Gap)</span><span class="pb-control-val" data-val-for="controlGap">Auto</span></div>
              <input type="range" class="pb-range" data-opt-range="controlGap" min="-1" max="20" step="1" value="-1">
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Artwork Size</span><span class="pb-control-val" data-val-for="artworkSize">Auto</span></div>
              <input type="range" class="pb-range" data-opt-range="artworkSize" min="34" max="76" step="2" value="34">
            </div>
            <div class="pb-control-card">
              <div class="pb-control-top"><span class="pb-control-label">Background Opacity</span><span class="pb-control-val" data-val-for="barOpacity">100%</span></div>
              <input type="range" class="pb-range" data-opt-range="barOpacity" min="55" max="100" step="1" value="100">
            </div>
          </div>
        </div>

        <div class="pb-tab-pane" data-pb-pane="io">
          <div class="pb-group-label">Share or Back Up Your Playbar Configuration (JSON)</div>
          <textarea class="pb-json-box" id="pb-json-box" spellcheck="false"></textarea>
          <div class="pb-json-status" id="pb-json-status"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="pb-btn" id="pb-btn-copy-json">Copy JSON</button>
            <button type="button" class="pb-btn pb-btn-primary" id="pb-btn-import-json">Apply JSON</button>
          </div>
        </div>
      </div>
    `;
  }

  function bindSheetEvents() {
    sheetEl.querySelector('#pb-btn-done').addEventListener('click', closeCustomizer);
    sheetEl.querySelector('#pb-btn-reset').addEventListener('click', () => {
      config = Model.createDefaultConfig();
      saveConfig();
      applyAll();
      syncSheetUI();
    });

    // Tabs
    sheetEl.querySelectorAll('.pb-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.pbTab;
        sheetEl.querySelectorAll('.pb-tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        sheetEl.querySelectorAll('.pb-tab-pane').forEach((p) => p.classList.toggle('active', p.dataset.pbPane === activeTab));
        if (activeTab === 'io') {
          const box = sheetEl.querySelector('#pb-json-box');
          if (box) box.value = Model.exportConfigJSON(config);
        }
      });
    });

    // Presets
    const presetsRow = sheetEl.querySelector('#pb-presets-row');
    presetsRow.innerHTML = '';
    for (const [key, preset] of Object.entries(Model.PRESETS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pb-preset-chip';
      btn.innerHTML = `<strong>${preset.name}</strong><span>${preset.description}</span>`;
      btn.addEventListener('click', () => {
        config = Model.applyPreset(key);
        saveConfig();
        applyAll();
        syncSheetUI();
      });
      presetsRow.appendChild(btn);
    }

    // Zone Order
    sheetEl.querySelectorAll('#pb-zone-order-group .pb-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        config.options.zoneOrder = btn.dataset.zoneOrder.split(',');
        config.customized = true;
        saveConfig();
        applyAll();
        syncSheetUI();
      });
    });

    // Segmented controls
    sheetEl.querySelectorAll('[data-opt-seg]').forEach((group) => {
      const optKey = group.dataset.optSeg;
      group.querySelectorAll('.pb-seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          config.options[optKey] = btn.dataset.val;
          saveConfig();
          applyAll();
          syncSheetUI();
        });
      });
    });

    // Toggle switches
    sheetEl.querySelectorAll('[data-opt-toggle]').forEach((btn) => {
      const optKey = btn.dataset.optToggle;
      btn.addEventListener('click', () => {
        config.options[optKey] = !config.options[optKey];
        saveConfig();
        applyAll();
        syncSheetUI();
      });
    });

    // Range sliders
    sheetEl.querySelectorAll('[data-opt-range]').forEach((input) => {
      const optKey = input.dataset.optRange;
      input.addEventListener('input', () => {
        const raw = Number(input.value);
        if (optKey === 'barHeight') config.options.barHeight = raw <= 54 ? 0 : raw;
        else if (optKey === 'barMaxWidth') config.options.barMaxWidth = raw <= 620 ? 0 : (raw >= 1620 ? -1 : raw);
        else if (optKey === 'buttonSize') config.options.buttonSize = raw <= 24 ? 0 : raw;
        else if (optKey === 'playButtonSize') config.options.playButtonSize = raw <= 32 ? 0 : raw;
        else if (optKey === 'artworkSize') config.options.artworkSize = raw <= 34 ? 0 : raw;
        else config.options[optKey] = raw;
        saveConfig();
        applyAll();
        syncRangeLabels();
      });
    });

    // Copy & Import JSON
    sheetEl.querySelector('#pb-btn-copy-json').addEventListener('click', () => {
      const box = sheetEl.querySelector('#pb-json-box');
      const status = sheetEl.querySelector('#pb-json-status');
      box.value = Model.exportConfigJSON(config);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(box.value).then(() => {
          status.classList.remove('is-error');
          status.textContent = 'Copied layout JSON to clipboard!';
        }).catch(() => {});
      }
    });
    sheetEl.querySelector('#pb-btn-import-json').addEventListener('click', () => {
      const box = sheetEl.querySelector('#pb-json-box');
      const status = sheetEl.querySelector('#pb-json-status');
      const res = Model.importConfigJSON(box.value);
      if (!res.ok) {
        status.classList.add('is-error');
        status.textContent = res.error;
        return;
      }
      config = res.config;
      saveConfig();
      applyAll();
      syncSheetUI();
      status.classList.remove('is-error');
      status.textContent = 'Layout applied!';
    });
  }

  function renderPalette() {
    if (!sheetEl) return;
    const grid = sheetEl.querySelector('#pb-palette-grid');
    if (!grid) return;
    const activeIds = Model.getActiveItemIds(config);
    grid.innerHTML = '';

    // Repeating Safari utility items first (Divider & Flexible Space)
    for (const [kind, meta] of Object.entries(Model.REPEATING_TYPES)) {
      const tile = document.createElement('div');
      tile.className = 'pb-palette-item';
      tile.dataset.pbPaletteRepeating = kind;
      tile.innerHTML = `${meta.icon}<span>${meta.label}</span><span class="pb-chip-badge">+</span>`;
      bindPaletteTileDrag(tile, { kind: 'repeating', repeatingKind: kind, label: meta.label, icon: meta.icon });
      grid.appendChild(tile);
    }

    // All catalog items
    for (const [id, meta] of Object.entries(Model.ITEM_CATALOG)) {
      const onBar = activeIds.has(id);
      const tile = document.createElement('div');
      tile.className = 'pb-palette-item' + (onBar ? ' is-on-bar' : '');
      tile.dataset.pbPaletteId = id;
      tile.innerHTML = `${meta.icon}<span>${meta.label}</span>${onBar ? '<span class="pb-chip-badge">On bar</span>' : ''}`;
      bindPaletteTileDrag(tile, { kind: 'catalog', itemId: id, label: meta.label, icon: meta.icon, defaultZone: meta.defaultZone });
      grid.appendChild(tile);
    }
  }

  function syncRangeLabels() {
    if (!sheetEl) return;
    const opt = config.options;
    const setVal = (key, rangeVal, label) => {
      const r = sheetEl.querySelector(`[data-opt-range="${key}"]`);
      const v = sheetEl.querySelector(`[data-val-for="${key}"]`);
      if (r) r.value = String(rangeVal);
      if (v) v.textContent = label;
    };
    setVal('barHeight', opt.barHeight === 0 ? 54 : opt.barHeight, opt.barHeight === 0 ? 'Auto' : opt.barHeight + 'px');
    setVal('barMaxWidth', opt.barMaxWidth === 0 ? 620 : (opt.barMaxWidth === -1 ? 1620 : opt.barMaxWidth), opt.barMaxWidth === 0 ? 'Auto' : (opt.barMaxWidth === -1 ? '100%' : opt.barMaxWidth + 'px'));
    setVal('barRadius', opt.barRadius, opt.barRadius < 0 ? 'Auto' : opt.barRadius + 'px');
    setVal('buttonSize', opt.buttonSize === 0 ? 24 : opt.buttonSize, opt.buttonSize === 0 ? 'Auto' : opt.buttonSize + 'px');
    setVal('playButtonSize', opt.playButtonSize === 0 ? 32 : opt.playButtonSize, opt.playButtonSize === 0 ? 'Auto' : opt.playButtonSize + 'px');
    setVal('controlGap', opt.controlGap, opt.controlGap < 0 ? 'Auto' : opt.controlGap + 'px');
    setVal('artworkSize', opt.artworkSize === 0 ? 34 : opt.artworkSize, opt.artworkSize === 0 ? 'Auto' : opt.artworkSize + 'px');
    setVal('barOpacity', opt.barOpacity, opt.barOpacity + '%');
  }

  function syncSheetUI() {
    if (!sheetEl) return;
    renderPalette();
    const opt = config.options;

    const orderStr = (opt.zoneOrder || ['left', 'center', 'right']).join(',');
    sheetEl.querySelectorAll('#pb-zone-order-group .pb-seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.zoneOrder === orderStr);
    });

    sheetEl.querySelectorAll('[data-opt-seg]').forEach((group) => {
      const optKey = group.dataset.optSeg;
      group.querySelectorAll('.pb-seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.val === String(opt[optKey]));
      });
    });

    sheetEl.querySelectorAll('[data-opt-toggle]').forEach((btn) => {
      const optKey = btn.dataset.optToggle;
      btn.classList.toggle('active', Boolean(opt[optKey]));
    });

    syncRangeLabels();
    if (activeTab === 'io') {
      const box = sheetEl.querySelector('#pb-json-box');
      if (box) box.value = Model.exportConfigJSON(config);
    }
  }

  // ---- Pointer-Driven Safari Drag-and-Drop Engine ----
  function getItemMeta(itemId) {
    if (Model.ITEM_CATALOG[itemId]) return Model.ITEM_CATALOG[itemId];
    const kind = Model.getRepeatingKind(itemId);
    if (kind && Model.REPEATING_TYPES[kind]) return Model.REPEATING_TYPES[kind];
    return { label: itemId, icon: '' };
  }

  function ensureDropIndicator() {
    if (!dropIndicator) {
      dropIndicator = document.createElement('div');
      dropIndicator.className = 'pb-drop-indicator';
    }
    return dropIndicator;
  }

  function clearDropVisuals() {
    if (dropIndicator && dropIndicator.parentElement) {
      dropIndicator.parentElement.removeChild(dropIndicator);
    }
    const z = getZoneContainers();
    if (z) {
      z.left.classList.remove('pb-zone-over');
      z.center.classList.remove('pb-zone-over');
      z.right.classList.remove('pb-zone-over');
    }
    if (sheetEl) sheetEl.classList.remove('pb-drop-remove-over');
  }

  function startPointerDrag(e, descriptor) {
    if (e.button !== 0) return;
    e.preventDefault();
    drag = {
      ...descriptor,
      startX: e.clientX,
      startY: e.clientY,
      started: false,
      ghost: null,
      targetZone: null,
      targetIndex: -1,
      overRemoveSheet: false,
    };
    window.addEventListener('pointermove', onDragMove, true);
    window.addEventListener('pointerup', onDragEnd, true);
    window.addEventListener('pointercancel', onDragEnd, true);
  }

  function bindPaletteTileDrag(tile, info) {
    tile.addEventListener('pointerdown', (e) => {
      startPointerDrag(e, {
        source: 'palette',
        ...info,
      });
    });
  }

  function onPlaybarPointerDown(e) {
    if (!isEditing || e.button !== 0) return;
    if (e.target.closest('.pb-item-remove')) return;
    const itemEl = e.target.closest('[data-pb-item]');
    if (!itemEl) return;
    const itemId = itemEl.dataset.pbItem;
    const meta = getItemMeta(itemId);
    startPointerDrag(e, {
      source: 'bar',
      itemId,
      sourceEl: itemEl,
      label: meta.label,
      icon: meta.icon,
    });
  }

  function computeDropTarget(clientX, clientY) {
    const z = getZoneContainers();
    if (!z) return null;
    const zones = [
      { name: 'left', el: z.left },
      { name: 'center', el: z.center },
      { name: 'right', el: z.right },
    ];
    const pbRect = z.pb.getBoundingClientRect();
    // Generous vertical tolerance around the playbar
    if (clientY < pbRect.top - 36 || clientY > pbRect.bottom + 36) return null;

    // Pick closest zone horizontally
    let best = null;
    let bestDist = Infinity;
    for (const zn of zones) {
      const r = zn.el.getBoundingClientRect();
      const dx = clientX < r.left ? r.left - clientX : (clientX > r.right ? clientX - r.right : 0);
      if (dx < bestDist) {
        bestDist = dx;
        best = zn;
      }
    }
    if (!best) return null;

    // Find insertion index among direct [data-pb-item] children
    const children = Array.from(best.el.children).filter(
      (c) => c.dataset && c.dataset.pbItem && c !== drag.sourceEl
    );
    let insertIdx = children.length;
    let beforeNode = null;
    for (let i = 0; i < children.length; i++) {
      const r = children[i].getBoundingClientRect();
      const mid = r.left + r.width / 2;
      if (clientX < mid) {
        insertIdx = i;
        beforeNode = children[i];
        break;
      }
    }
    return { zone: best.name, host: best.el, index: insertIdx, beforeNode };
  }

  function onDragMove(e) {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.started) {
      if (Math.hypot(dx, dy) < 5) return;
      drag.started = true;
      if (drag.sourceEl) drag.sourceEl.classList.add('pb-dragging-source');
      const ghost = document.createElement('div');
      ghost.className = 'pb-drag-ghost';
      ghost.innerHTML = `${drag.icon || ''}<span>${drag.label || ''}</span>`;
      document.body.appendChild(ghost);
      drag.ghost = ghost;
    }

    if (drag.ghost) {
      drag.ghost.style.left = e.clientX + 'px';
      drag.ghost.style.top = e.clientY + 'px';
    }

    clearDropVisuals();
    const hit = computeDropTarget(e.clientX, e.clientY);
    if (hit) {
      drag.targetZone = hit.zone;
      drag.targetIndex = hit.index;
      drag.overRemoveSheet = false;
      hit.host.classList.add('pb-zone-over');
      const ind = ensureDropIndicator();
      if (hit.beforeNode) hit.host.insertBefore(ind, hit.beforeNode);
      else hit.host.appendChild(ind);
      return;
    }

    drag.targetZone = null;
    drag.targetIndex = -1;
    // Check if dragging a bar item back over the sheet to remove it
    if (drag.source === 'bar' && sheetEl) {
      const sr = sheetEl.getBoundingClientRect();
      const overSheet = e.clientX >= sr.left && e.clientX <= sr.right && e.clientY >= sr.top && e.clientY <= sr.bottom;
      drag.overRemoveSheet = overSheet;
      sheetEl.classList.toggle('pb-drop-remove-over', overSheet);
    }
  }

  function onDragEnd() {
    window.removeEventListener('pointermove', onDragMove, true);
    window.removeEventListener('pointerup', onDragEnd, true);
    window.removeEventListener('pointercancel', onDragEnd, true);
    if (!drag) return;

    const finished = drag;
    drag = null;

    if (finished.ghost && finished.ghost.parentElement) {
      finished.ghost.parentElement.removeChild(finished.ghost);
    }
    if (finished.sourceEl) {
      finished.sourceEl.classList.remove('pb-dragging-source');
    }
    clearDropVisuals();

    // Click (didn't drag) on a palette tile -> quick-add to its default zone
    if (!finished.started && finished.source === 'palette') {
      if (finished.kind === 'repeating') {
        const newId = Model.createRepeatingId(finished.repeatingKind, config);
        if (newId) {
          config = Model.moveItem(config, newId, 'right');
          saveConfig();
          applyAll();
          renderPalette();
        }
      } else if (finished.itemId) {
        const active = Model.getActiveItemIds(config);
        if (!active.has(finished.itemId)) {
          config = Model.moveItem(config, finished.itemId, finished.defaultZone || 'right');
          saveConfig();
          applyAll();
          renderPalette();
        }
      }
      return;
    }

    if (!finished.started) return;

    // Dropped onto a playbar zone
    if (finished.targetZone) {
      let itemId = finished.itemId;
      if (finished.kind === 'repeating') {
        itemId = Model.createRepeatingId(finished.repeatingKind, config);
      }
      if (itemId) {
        config = Model.moveItem(config, itemId, finished.targetZone, finished.targetIndex);
        saveConfig();
        applyAll();
        renderPalette();
      }
      return;
    }

    // Dropped back onto the sheet -> remove from bar
    if (finished.source === 'bar' && finished.overRemoveSheet && finished.itemId) {
      config = Model.removeItem(config, finished.itemId);
      saveConfig();
      applyAll();
      renderPalette();
    }
  }

  // ---- Open / Close Customize Mode ----
  function openCustomizer() {
    const pb = getPlaybar();
    if (!pb) return;
    closeContextMenu();
    ensureCustomizeUI();
    isEditing = true;
    pb.classList.add('pb-editing');
    applyAll();
    syncSheetUI();

    // Position sheet cleanly above the playbar
    const rect = pb.getBoundingClientRect();
    const bottomGap = Math.max(108, window.innerHeight - rect.top + 16);
    sheetEl.style.bottom = bottomGap + 'px';

    requestAnimationFrame(() => {
      backdropEl.classList.add('open');
      sheetEl.classList.add('open');
    });
  }

  function closeCustomizer() {
    const pb = getPlaybar();
    isEditing = false;
    if (pb) pb.classList.remove('pb-editing');
    if (backdropEl) backdropEl.classList.remove('open');
    if (sheetEl) sheetEl.classList.remove('open');
    clearDropVisuals();
    applyAll();
  }

  // ---- Right-Click Context Menu on the Playbar ----
  function closeContextMenu() {
    if (ctxMenuEl && ctxMenuEl.parentElement) {
      ctxMenuEl.parentElement.removeChild(ctxMenuEl);
    }
    ctxMenuEl = null;
  }

  function openPlaybarContextMenu(e) {
    closeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'pb-context-menu';
    menu.innerHTML = `
      <button type="button" class="pb-ctx-item" data-act="customize">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="13" width="7" height="7" rx="1.5"/><path d="M17.5 13.5v6M14.5 16.5h6"/></svg>
        <span>Customize Playbar…</span>
      </button>
      <div class="pb-ctx-sep"></div>
      <button type="button" class="pb-ctx-item" data-act="vol-popup-vertical">
        <span>${config.options.volumeMode === 'popup-vertical' ? '✓ ' : ''}Volume: Pop-up Vertical</span>
      </button>
      <button type="button" class="pb-ctx-item" data-act="vol-popup-horizontal">
        <span>${config.options.volumeMode === 'popup-horizontal' ? '✓ ' : ''}Volume: Pop-up Horizontal</span>
      </button>
      <button type="button" class="pb-ctx-item" data-act="vol-inline-hover">
        <span>${config.options.volumeMode === 'inline-hover' ? '✓ ' : ''}Volume: Inline Hover</span>
      </button>
      <button type="button" class="pb-ctx-item" data-act="vol-inline-always">
        <span>${config.options.volumeMode === 'inline-always' ? '✓ ' : ''}Volume: Inline Always</span>
      </button>
      <div class="pb-ctx-sep"></div>
      <button type="button" class="pb-ctx-item" data-act="reset">
        <span>Reset Playbar to Default</span>
      </button>
    `;
    document.body.appendChild(menu);
    ctxMenuEl = menu;

    const r = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(e.clientX, window.innerWidth - r.width - 8));
    const top = Math.max(8, e.clientY - r.height - 6);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    menu.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      closeContextMenu();
      if (act === 'customize') {
        openCustomizer();
      } else if (act.startsWith('vol-')) {
        config.options.volumeMode = act.slice(4);
        saveConfig();
        applyAll();
      } else if (act === 'reset') {
        config = Model.createDefaultConfig();
        saveConfig();
        applyAll();
      }
    });
  }

  // ---- Init ----
  function init() {
    const pb = getPlaybar();
    if (!pb) return;

    setupVolumePopup();
    applyAll();

    // Prevent normal button clicks while in Customize Edit Mode
    pb.addEventListener('click', (e) => {
      if (!isEditing) return;
      if (e.target.closest('.pb-item-remove')) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);

    pb.addEventListener('pointerdown', onPlaybarPointerDown);

    // Right-click playbar -> Customize Playbar menu
    pb.addEventListener('contextmenu', (e) => {
      if (isEditing) {
        e.preventDefault();
        return;
      }
      // Keep track context menu when right-clicking title/artwork with a track playing
      const onTrackInfo = Boolean(e.target.closest('.track-meta, #playbar-artwork-wrapper'));
      const titleEl = document.getElementById('playbar-title');
      const hasTrack = titleEl && titleEl.dataset && titleEl.dataset.origTitle;
      if (onTrackInfo && hasTrack) return;
      e.preventDefault();
      e.stopPropagation();
      openPlaybarContextMenu(e);
    }, true);

    document.addEventListener('click', (e) => {
      if (ctxMenuEl && !ctxMenuEl.contains(e.target)) closeContextMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (ctxMenuEl) closeContextMenu();
        else if (isEditing) closeCustomizer();
      }
    });

    // Wire Settings -> Interface "Customize Playbar..." button if present
    const settingsBtn = document.getElementById('btn-open-playbar-customizer');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', () => {
        const settingsModal = document.getElementById('view-settings');
        if (settingsModal && settingsModal.classList.contains('modal-open')) {
          const closeBtn = document.getElementById('btn-close-settings');
          if (closeBtn) closeBtn.click();
        }
        setTimeout(openCustomizer, 120);
      });
    }
  }

  // Public API
  window.openPlaybarCustomizer = openCustomizer;
  window.closePlaybarCustomizer = closeCustomizer;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

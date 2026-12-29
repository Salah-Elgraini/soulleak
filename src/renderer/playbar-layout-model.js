(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PlaybarLayoutModel = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'soulleak_playbar_config_v1';
  const ZONES = ['left', 'center', 'right'];

  // Catalog of every controllable element in the bottom playbar.
  const ITEM_CATALOG = {
    'artwork': {
      id: 'artwork',
      selector: '#playbar-artwork-wrapper',
      label: 'Album Art',
      category: 'track',
      defaultZone: 'left',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
    },
    'track-meta': {
      id: 'track-meta',
      selector: '.track-meta',
      label: 'Title & Artist',
      category: 'track',
      defaultZone: 'left',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h12M4 12h16M4 17h9"/></svg>',
    },
    'fav': {
      id: 'fav',
      selector: '#btn-toggle-fav',
      label: 'Favorite',
      category: 'track',
      defaultZone: 'left',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>',
    },
    'add-to-playlist': {
      id: 'add-to-playlist',
      selector: '#btn-ob-addto',
      label: 'Add to Playlist',
      category: 'track',
      defaultZone: 'left',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h12M3 12h9M3 18h6"/><path d="M18 12v8M14 16h8"/></svg>',
    },
    'edit-track': {
      id: 'edit-track',
      selector: '#btn-edit-current-track',
      label: 'Edit Track',
      category: 'track',
      defaultZone: 'left',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>',
    },
    'download': {
      id: 'download',
      selector: '#btn-playbar-more',
      label: 'Download',
      category: 'track',
      defaultZone: 'left',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    },
    'share': {
      id: 'share',
      selector: '#btn-playbar-share',
      label: 'Share Link',
      category: 'track',
      defaultZone: 'left',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
    },
    'shuffle': {
      id: 'shuffle',
      selector: '#btn-shuffle',
      label: 'Shuffle',
      category: 'playback',
      defaultZone: 'center',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
    },
    'prev': {
      id: 'prev',
      selector: '#btn-prev',
      label: 'Previous',
      category: 'playback',
      defaultZone: 'center',
      icon: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5" stroke="currentColor" stroke-width="2.5"/></svg>',
    },
    'play-pause': {
      id: 'play-pause',
      selector: '.play-pause-wrapper',
      label: 'Play / Pause',
      category: 'playback',
      defaultZone: 'center',
      icon: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="7 5 19 12 7 19 7 5"/></svg>',
    },
    'next': {
      id: 'next',
      selector: '#btn-next',
      label: 'Next',
      category: 'playback',
      defaultZone: 'center',
      icon: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="2.5"/></svg>',
    },
    'repeat': {
      id: 'repeat',
      selector: '#btn-repeat',
      label: 'Repeat',
      category: 'playback',
      defaultZone: 'center',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    },
    'visualizer-mini': {
      id: 'visualizer-mini',
      selector: '#visualizer-container',
      label: 'Mini Visualizer',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 14v-4M8 17V7M12 19V5M16 16V8M20 13v-2"/></svg>',
    },
    'fullscreen-viz': {
      id: 'fullscreen-viz',
      selector: '#btn-ob-visualizer',
      label: 'Fullscreen Visualizer',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8V3h5M21 8V3h-5M3 16v5h5M21 16v5h-5"/><path d="M8 14v-4M12 16V8M16 13v-2"/></svg>',
    },
    'presets': {
      id: 'presets',
      selector: '#btn-ob-presets',
      label: 'Audio Presets',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3.5l1.7 4.3L18 9.5l-4.3 1.7L12 15.5l-1.7-4.3L6 9.5l4.3-1.7z"/></svg>',
    },
    'up-next': {
      id: 'up-next',
      selector: '#btn-ob-upnext',
      label: 'Up Next',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h11M3 12h11M3 18h7"/><path d="M17 15.5V7l4 2"/><circle cx="15" cy="16.5" r="2.5"/></svg>',
    },
    'listen-together': {
      id: 'listen-together',
      selector: '#btn-ob-together',
      label: 'Listen Together',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="2" y="14" width="4" height="6" rx="1.5"/><rect x="18" y="14" width="4" height="6" rx="1.5"/></svg>',
    },
    'mini-player': {
      id: 'mini-player',
      selector: '#btn-ob-miniplayer',
      label: 'Mini Player',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor" stroke="none"/></svg>',
    },
    'queue-panel': {
      id: 'queue-panel',
      selector: '#btn-toggle-queue-panel',
      label: 'Queue Panel',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/></svg>',
    },
    'lyrics': {
      id: 'lyrics',
      selector: '#btn-toggle-lyrics-panel',
      label: 'Lyrics',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    },
    'audio-settings': {
      id: 'audio-settings',
      selector: '#btn-open-settings',
      label: 'Audio / EQ',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
    },
    'volume': {
      id: 'volume',
      selector: '.volume-control-group',
      label: 'Volume',
      category: 'tools',
      defaultZone: 'right',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    },
    'customize-btn': {
      id: 'customize-btn',
      selector: '#btn-pb-customize',
      label: 'Customize Bar',
      category: 'utility',
      defaultZone: 'right',
      synthetic: true,
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="13" width="7" height="7" rx="1.5"/><path d="M17.5 13.5v6M14.5 16.5h6"/></svg>',
    },
  };

  const REPEATING_TYPES = {
    divider: {
      prefix: 'divider:',
      label: 'Divider',
      category: 'utility',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="4" x2="12" y2="20"/></svg>',
    },
    spacer: {
      prefix: 'spacer:',
      label: 'Flexible Space',
      category: 'utility',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="7 8 3 12 7 16"/><polyline points="17 8 21 12 17 16"/><line x1="3" y1="12" x2="21" y2="12"/></svg>',
    },
  };

  const DEFAULT_ZONES = {
    left: ['artwork', 'track-meta', 'fav', 'add-to-playlist', 'edit-track', 'download', 'share'],
    center: ['shuffle', 'prev', 'play-pause', 'next', 'repeat'],
    right: [
      'visualizer-mini',
      'fullscreen-viz',
      'presets',
      'up-next',
      'listen-together',
      'mini-player',
      'queue-panel',
      'lyrics',
      'audio-settings',
      'volume',
    ],
  };

  const DEFAULT_OPTIONS = {
    volumeMode: 'popup-vertical', // 'popup-vertical' | 'popup-horizontal' | 'inline-hover' | 'inline-always'
    showVolumePercent: true,
    seekbarPosition: 'auto', // 'auto' | 'top' | 'below' | 'above' | 'hidden'
    alwaysShowTimestamps: false,
    trackActionsMode: 'auto', // 'auto' | 'visible' | 'hover-title'
    barStyle: 'floating', // 'floating' | 'docked' | 'pill'
    zoneOrder: ['left', 'center', 'right'],
    barHeight: 0, // 0 = theme default, otherwise px (56..108)
    barMaxWidth: 0, // 0 = theme default, otherwise px (640..1600) or -1 for 100%
    barRadius: -1, // -1 = theme default, otherwise px (0..36)
    buttonSize: 0, // 0 = theme default, otherwise px (26..44)
    playButtonSize: 0, // 0 = theme default, otherwise px (34..58)
    controlGap: -1, // -1 = theme default, otherwise px (2..20)
    artworkSize: 0, // 0 = theme default, otherwise px (36..76)
    barOpacity: 100, // 55..100
    playButtonShape: 'auto', // 'auto' | 'circle' | 'rounded' | 'pill'
  };

  const PRESETS = {
    default: {
      name: 'Default',
      description: 'Standard Soulleak layout with pop-up volume',
      zones: cloneZones(DEFAULT_ZONES),
      options: { ...DEFAULT_OPTIONS },
    },
    minimal: {
      name: 'Minimal',
      description: 'Clean essentials only — art, title, transport, volume',
      zones: {
        left: ['artwork', 'track-meta', 'fav'],
        center: ['prev', 'play-pause', 'next'],
        right: ['lyrics', 'up-next', 'volume'],
      },
      options: {
        ...DEFAULT_OPTIONS,
        volumeMode: 'popup-vertical',
        barStyle: 'pill',
        barMaxWidth: 780,
      },
    },
    controlsLeft: {
      name: 'Controls Left',
      description: 'Playback controls on the left, track info centered (Apple Music style)',
      zones: {
        left: ['shuffle', 'prev', 'play-pause', 'next', 'repeat'],
        center: ['artwork', 'track-meta', 'fav'],
        right: ['lyrics', 'up-next', 'audio-settings', 'volume'],
      },
      options: {
        ...DEFAULT_OPTIONS,
        volumeMode: 'popup-vertical',
        trackActionsMode: 'visible',
      },
    },
    studio: {
      name: 'Studio / DJ',
      description: 'All audio tools, presets, visualizers and inline volume',
      zones: {
        left: ['artwork', 'track-meta', 'fav', 'add-to-playlist', 'download'],
        center: ['shuffle', 'prev', 'play-pause', 'next', 'repeat'],
        right: ['visualizer-mini', 'fullscreen-viz', 'presets', 'divider:studio1', 'audio-settings', 'lyrics', 'up-next', 'listen-together', 'divider:studio2', 'volume'],
      },
      options: {
        ...DEFAULT_OPTIONS,
        volumeMode: 'popup-vertical',
        barStyle: 'docked',
        barMaxWidth: -1,
        alwaysShowTimestamps: true,
        trackActionsMode: 'visible',
      },
    },
    mirrored: {
      name: 'Mirrored',
      description: 'Track info on the right, tools & volume on the left',
      zones: {
        left: ['volume', 'audio-settings', 'lyrics', 'up-next', 'presets'],
        center: ['shuffle', 'prev', 'play-pause', 'next', 'repeat'],
        right: ['fav', 'add-to-playlist', 'track-meta', 'artwork'],
      },
      options: {
        ...DEFAULT_OPTIONS,
        volumeMode: 'popup-vertical',
        trackActionsMode: 'visible',
      },
    },
  };

  function cloneZones(z) {
    return {
      left: Array.isArray(z && z.left) ? z.left.slice() : [],
      center: Array.isArray(z && z.center) ? z.center.slice() : [],
      right: Array.isArray(z && z.right) ? z.right.slice() : [],
    };
  }

  function isRepeatingId(id) {
    if (typeof id !== 'string') return false;
    return id.startsWith(REPEATING_TYPES.divider.prefix) || id.startsWith(REPEATING_TYPES.spacer.prefix);
  }

  function getRepeatingKind(id) {
    if (typeof id !== 'string') return null;
    if (id.startsWith(REPEATING_TYPES.divider.prefix)) return 'divider';
    if (id.startsWith(REPEATING_TYPES.spacer.prefix)) return 'spacer';
    return null;
  }

  function isValidItemId(id) {
    if (typeof id !== 'string' || !id) return false;
    return Boolean(ITEM_CATALOG[id]) || isRepeatingId(id);
  }

  function createRepeatingId(kind, existingConfig) {
    const type = REPEATING_TYPES[kind];
    if (!type) return null;
    const used = new Set();
    if (existingConfig && existingConfig.zones) {
      for (const z of ZONES) {
        for (const id of existingConfig.zones[z] || []) used.add(id);
      }
    }
    let n = 1;
    while (used.has(type.prefix + n)) n++;
    return type.prefix + n;
  }

  function clamp(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function normalizeZoneOrder(order) {
    if (!Array.isArray(order) || order.length !== 3) return ['left', 'center', 'right'];
    const set = new Set(order);
    if (set.size === 3 && ZONES.every((z) => set.has(z))) return order.slice();
    return ['left', 'center', 'right'];
  }

  function createDefaultConfig() {
    return {
      version: 1,
      customized: false,
      zones: cloneZones(DEFAULT_ZONES),
      options: { ...DEFAULT_OPTIONS, zoneOrder: DEFAULT_OPTIONS.zoneOrder.slice() },
    };
  }

  function sanitizeConfig(raw) {
    const def = createDefaultConfig();
    if (!raw || typeof raw !== 'object') return def;

    const seen = new Set();
    const zones = { left: [], center: [], right: [] };
    const rawZones = raw.zones && typeof raw.zones === 'object' ? raw.zones : def.zones;

    for (const z of ZONES) {
      const list = Array.isArray(rawZones[z]) ? rawZones[z] : [];
      for (const id of list) {
        if (!isValidItemId(id)) continue;
        if (seen.has(id)) continue;
        seen.add(id);
        zones[z].push(id);
      }
    }

    const rawOpt = raw.options && typeof raw.options === 'object' ? raw.options : {};
    const validVolModes = ['popup-vertical', 'popup-horizontal', 'inline-hover', 'inline-always'];
    const validSeekPos = ['auto', 'top', 'below', 'above', 'hidden'];
    const validTrackActions = ['auto', 'visible', 'hover-title'];
    const validBarStyles = ['floating', 'docked', 'pill'];
    const validPlayShapes = ['auto', 'circle', 'rounded', 'pill'];

    const options = {
      volumeMode: validVolModes.includes(rawOpt.volumeMode) ? rawOpt.volumeMode : DEFAULT_OPTIONS.volumeMode,
      showVolumePercent: typeof rawOpt.showVolumePercent === 'boolean' ? rawOpt.showVolumePercent : DEFAULT_OPTIONS.showVolumePercent,
      seekbarPosition: validSeekPos.includes(rawOpt.seekbarPosition) ? rawOpt.seekbarPosition : DEFAULT_OPTIONS.seekbarPosition,
      alwaysShowTimestamps: typeof rawOpt.alwaysShowTimestamps === 'boolean' ? rawOpt.alwaysShowTimestamps : DEFAULT_OPTIONS.alwaysShowTimestamps,
      trackActionsMode: validTrackActions.includes(rawOpt.trackActionsMode) ? rawOpt.trackActionsMode : DEFAULT_OPTIONS.trackActionsMode,
      barStyle: validBarStyles.includes(rawOpt.barStyle) ? rawOpt.barStyle : DEFAULT_OPTIONS.barStyle,
      zoneOrder: normalizeZoneOrder(rawOpt.zoneOrder),
      barHeight: rawOpt.barHeight === 0 ? 0 : clamp(rawOpt.barHeight, 56, 108, 0),
      barMaxWidth: (rawOpt.barMaxWidth === 0 || rawOpt.barMaxWidth === -1) ? rawOpt.barMaxWidth : clamp(rawOpt.barMaxWidth, 640, 1600, 0),
      barRadius: rawOpt.barRadius === -1 ? -1 : clamp(rawOpt.barRadius, 0, 36, -1),
      buttonSize: rawOpt.buttonSize === 0 ? 0 : clamp(rawOpt.buttonSize, 26, 44, 0),
      playButtonSize: rawOpt.playButtonSize === 0 ? 0 : clamp(rawOpt.playButtonSize, 34, 58, 0),
      controlGap: rawOpt.controlGap === -1 ? -1 : clamp(rawOpt.controlGap, 2, 20, -1),
      artworkSize: rawOpt.artworkSize === 0 ? 0 : clamp(rawOpt.artworkSize, 36, 76, 0),
      barOpacity: clamp(rawOpt.barOpacity, 55, 100, 100),
      playButtonShape: validPlayShapes.includes(rawOpt.playButtonShape) ? rawOpt.playButtonShape : DEFAULT_OPTIONS.playButtonShape,
    };

    return {
      version: 1,
      customized: Boolean(raw.customized),
      zones,
      options,
    };
  }

  function findItemZone(config, itemId) {
    for (const z of ZONES) {
      const idx = config.zones[z].indexOf(itemId);
      if (idx !== -1) return { zone: z, index: idx };
    }
    return null;
  }

  function moveItem(config, itemId, targetZone, targetIndex) {
    if (!ZONES.includes(targetZone) || !isValidItemId(itemId)) return config;
    const next = sanitizeConfig(config);
    const prev = findItemZone(next, itemId);
    let insertIdx = typeof targetIndex === 'number' && Number.isFinite(targetIndex)
      ? Math.max(0, Math.min(targetIndex, next.zones[targetZone].length))
      : next.zones[targetZone].length;

    if (prev) {
      next.zones[prev.zone].splice(prev.index, 1);
      if (prev.zone === targetZone && prev.index < insertIdx) {
        insertIdx = Math.max(0, insertIdx - 1);
      }
    }

    insertIdx = Math.max(0, Math.min(insertIdx, next.zones[targetZone].length));
    next.zones[targetZone].splice(insertIdx, 0, itemId);
    next.customized = true;
    return next;
  }

  function removeItem(config, itemId) {
    const next = sanitizeConfig(config);
    for (const z of ZONES) {
      const idx = next.zones[z].indexOf(itemId);
      if (idx !== -1) {
        next.zones[z].splice(idx, 1);
        next.customized = true;
        break;
      }
    }
    return next;
  }

  function getActiveItemIds(config) {
    const active = new Set();
    for (const z of ZONES) {
      for (const id of config.zones[z] || []) active.add(id);
    }
    return active;
  }

  function getUnusedCatalogIds(config) {
    const active = getActiveItemIds(config);
    return Object.keys(ITEM_CATALOG).filter((id) => !active.has(id));
  }

  function applyPreset(presetKey) {
    const p = PRESETS[presetKey] || PRESETS.default;
    return sanitizeConfig({
      version: 1,
      customized: presetKey !== 'default',
      zones: cloneZones(p.zones),
      options: { ...p.options, zoneOrder: (p.options.zoneOrder || ['left', 'center', 'right']).slice() },
    });
  }

  function exportConfigJSON(config) {
    return JSON.stringify(sanitizeConfig(config), null, 2);
  }

  function importConfigJSON(jsonStr) {
    if (typeof jsonStr !== 'string' || !jsonStr.trim()) {
      return { ok: false, error: 'Empty layout JSON' };
    }
    try {
      const parsed = JSON.parse(jsonStr);
      if (!parsed || typeof parsed !== 'object' || !parsed.zones) {
        return { ok: false, error: 'Invalid layout format: missing zones' };
      }
      const clean = sanitizeConfig({ ...parsed, customized: true });
      return { ok: true, config: clean };
    } catch (err) {
      return { ok: false, error: 'Invalid JSON: ' + err.message };
    }
  }

  return {
    STORAGE_KEY,
    ZONES,
    ITEM_CATALOG,
    REPEATING_TYPES,
    DEFAULT_ZONES,
    DEFAULT_OPTIONS,
    PRESETS,
    isRepeatingId,
    getRepeatingKind,
    isValidItemId,
    createRepeatingId,
    createDefaultConfig,
    sanitizeConfig,
    findItemZone,
    moveItem,
    removeItem,
    getActiveItemIds,
    getUnusedCatalogIds,
    applyPreset,
    exportConfigJSON,
    importConfigJSON,
  };
}));

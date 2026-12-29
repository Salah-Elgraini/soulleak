const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../src/renderer/playbar-layout-model.js');

test('default config uses vertical pop-up volume slider and all default zones', () => {
  const cfg = model.createDefaultConfig();
  assert.equal(cfg.options.volumeMode, 'popup-vertical');
  assert.equal(cfg.options.showVolumePercent, true);
  assert.deepEqual(cfg.options.zoneOrder, ['left', 'center', 'right']);
  assert.ok(cfg.zones.left.includes('artwork'));
  assert.ok(cfg.zones.center.includes('play-pause'));
  assert.ok(cfg.zones.right.includes('volume'));
});

test('moveItem reorders within a zone and moves across zones without duplicates', () => {
  let cfg = model.createDefaultConfig();
  // Move volume from right to left at index 0
  cfg = model.moveItem(cfg, 'volume', 'left', 0);
  assert.equal(cfg.zones.left[0], 'volume');
  assert.equal(cfg.zones.right.includes('volume'), false);
  assert.equal(cfg.customized, true);

  // Move play-pause after repeat inside center
  const repeatIdx = cfg.zones.center.indexOf('repeat');
  cfg = model.moveItem(cfg, 'play-pause', 'center', repeatIdx + 1);
  assert.equal(cfg.zones.center[cfg.zones.center.length - 1], 'play-pause');
  assert.equal(cfg.zones.center.filter((x) => x === 'play-pause').length, 1);
});

test('removeItem removes from bar and marks as unused in catalog', () => {
  let cfg = model.createDefaultConfig();
  assert.equal(model.getUnusedCatalogIds(cfg).includes('lyrics'), false);
  cfg = model.removeItem(cfg, 'lyrics');
  assert.equal(cfg.zones.right.includes('lyrics'), false);
  assert.equal(model.getUnusedCatalogIds(cfg).includes('lyrics'), true);
});

test('dividers and flexible spacers can be created repeatedly with unique IDs', () => {
  let cfg = model.createDefaultConfig();
  const d1 = model.createRepeatingId('divider', cfg);
  cfg = model.moveItem(cfg, d1, 'right', 1);
  const d2 = model.createRepeatingId('divider', cfg);
  cfg = model.moveItem(cfg, d2, 'right', 3);
  const s1 = model.createRepeatingId('spacer', cfg);
  cfg = model.moveItem(cfg, s1, 'left', 2);

  assert.equal(d1, 'divider:1');
  assert.equal(d2, 'divider:2');
  assert.equal(s1, 'spacer:1');
  assert.equal(model.getRepeatingKind(d2), 'divider');
  assert.equal(model.getRepeatingKind(s1), 'spacer');
});

test('presets produce valid sanitized configs', () => {
  for (const key of Object.keys(model.PRESETS)) {
    const cfg = model.applyPreset(key);
    assert.equal(cfg.version, 1);
    assert.ok(Array.isArray(cfg.zones.left));
    assert.ok(Array.isArray(cfg.zones.center));
    assert.ok(Array.isArray(cfg.zones.right));
  }
});

test('sanitizeConfig drops invalid IDs, deduplicates, and clamps out-of-range numeric options', () => {
  const dirty = {
    customized: true,
    zones: {
      left: ['artwork', 'not-real-id', 'artwork'],
      center: ['play-pause', 'artwork'],
      right: ['volume', 'divider:1'],
    },
    options: {
      volumeMode: 'bogus',
      barHeight: 999,
      barRadius: -50,
      buttonSize: 10,
      barOpacity: 10,
      zoneOrder: ['left', 'left', 'right'],
    },
  };
  const clean = model.sanitizeConfig(dirty);
  assert.deepEqual(clean.zones.left, ['artwork']);
  assert.deepEqual(clean.zones.center, ['play-pause']);
  assert.deepEqual(clean.zones.right, ['volume', 'divider:1']);
  assert.equal(clean.options.volumeMode, 'popup-vertical');
  assert.equal(clean.options.barHeight, 108);
  assert.equal(clean.options.barRadius, 0);
  assert.equal(clean.options.buttonSize, 26);
  assert.equal(clean.options.barOpacity, 55);
  assert.deepEqual(clean.options.zoneOrder, ['left', 'center', 'right']);
});

test('exportConfigJSON and importConfigJSON roundtrip cleanly and reject invalid JSON', () => {
  let cfg = model.applyPreset('controlsLeft');
  cfg.options.barRadius = 24;
  const json = model.exportConfigJSON(cfg);
  const res = model.importConfigJSON(json);
  assert.equal(res.ok, true);
  assert.equal(res.config.options.barRadius, 24);
  assert.deepEqual(res.config.zones, cfg.zones);

  assert.equal(model.importConfigJSON('not json').ok, false);
  assert.equal(model.importConfigJSON('{}').ok, false);
});

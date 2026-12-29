// Ranks, badges and "play it twice and it saves" count real listening only: not paused, not muted, not at volume 0.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
const start = source.indexOf('  let lastStatsTrack = null;'), end = source.indexOf('}, 1000);', start) + 9;

function secondsCounted(state, audio = { paused: false, currentTime: 10 }) {
  assert.ok(start > 0 && end > start, 'the once-a-second counter is still in app.js');
  let tick, counted = 0;
  vm.runInNewContext(source.slice(start, end), {
    state: { isPlaying: true, isMuted: false, volume: 0.8, currentTrack: { id: 'a', title: 'Song' }, ...state }, el: { nativeAudio: audio },
    setInterval: (f) => { tick = f; }, flushStats() {}, primaryArtist: () => 'Artist', getTrackCanonicalId: (t) => t.id, tickOffline() {}, window: {}, statsTicks: 0, renderListenLevel() {}, badgesPageOpen: () => false,
    bumpStat: (key, s) => { if (key === 'total') counted += s; }
  });
  tick(); tick();
  return counted;
}

test('playing out loud counts', () => assert.strictEqual(secondsCounted({}), 2));
test('muted time does not count', () => assert.strictEqual(secondsCounted({ isMuted: true }), 0));
test('volume 0 does not count', () => assert.strictEqual(secondsCounted({ volume: 0 }), 0));
test('paused time does not count', () => assert.strictEqual(secondsCounted({}, { paused: true, currentTime: 10 }), 0));

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createMockAudioContext() {
  const makeParam = (initial = 0) => ({
    value: initial,
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
    cancelScheduledValues() {},
    cancelAndHoldAtTime() {}
  });
  const makeNode = (kind, extra = {}) => {
    const connections = new Set();
    return {
      kind,
      connections,
      connect(dest) { connections.add(dest); return dest; },
      disconnect(dest) {
        if (dest) connections.delete(dest);
        else connections.clear();
      },
      ...extra
    };
  };
  const ctx = {
    sampleRate: 48000,
    currentTime: 0,
    state: 'running',
    destination: makeNode('destination'),
    resume: () => Promise.resolve(),
    suspend: () => Promise.resolve(),
    createMediaElementSource: () => makeNode('mediaSource'),
    createGain: () => makeNode('gain', { gain: makeParam(1) }),
    createDynamicsCompressor: () => makeNode('compressor', {
      threshold: makeParam(-24),
      knee: makeParam(30),
      ratio: makeParam(12),
      attack: makeParam(0.003),
      release: makeParam(0.25)
    }),
    createBiquadFilter: () => makeNode('biquad', {
      type: 'lowpass',
      frequency: makeParam(350),
      Q: makeParam(1),
      gain: makeParam(0)
    }),
    createWaveShaper: () => makeNode('waveshaper', { curve: null, oversample: 'none' }),
    createDelay: () => makeNode('delay', { delayTime: makeParam(0) }),
    createConvolver: () => makeNode('convolver', { buffer: null }),
    createAnalyser: () => makeNode('analyser', {
      fftSize: 128,
      smoothingTimeConstant: 0.8,
      getFloatTimeDomainData(buf) { buf.fill(0); },
      getByteFrequencyData(buf) { buf.fill(0); },
      getByteTimeDomainData(buf) { buf.fill(0); }
    }),
    createChannelSplitter: () => makeNode('splitter'),
    createChannelMerger: () => makeNode('merger'),
    createPanner: () => makeNode('panner', {
      panningModel: 'HRTF',
      distanceModel: 'inverse',
      refDistance: 1,
      positionX: makeParam(0),
      positionY: makeParam(0),
      positionZ: makeParam(0)
    }),
    createOscillator: () => makeNode('oscillator', {
      type: 'sine',
      frequency: makeParam(440),
      setPeriodicWave() {},
      start() {},
      stop() {}
    }),
    createPeriodicWave: () => ({}),
    createBufferSource: () => makeNode('bufferSource', {
      buffer: null,
      loop: false,
      playbackRate: makeParam(1),
      start() {},
      stop() {}
    }),
    createBuffer: (channels, length, sampleRate) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (ch) => data[ch]
      };
    }
  };
  return ctx;
}

function loadAudioEngine() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'audio.js'), 'utf8');
  const mockCtx = createMockAudioContext();
  const sandbox = {
    window: {
      AudioContext: function AudioContext() { return mockCtx; }
    },
    console,
    setTimeout,
    clearTimeout,
    Float32Array,
    Math,
    Number,
    Array,
    Object,
    Blob: class Blob {}
  };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(src, sandbox);
  return { RiffAudioEngine: sandbox.window.RiffAudioEngine, mockCtx };
}

test('Bass Enhance is the first slider in the Audio FX panel', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  const panelStart = html.indexOf('data-audio-panel="effects"');
  assert.ok(panelStart !== -1, 'effects panel should exist');
  const panelEnd = html.indexOf('data-audio-panel="eq"', panelStart);
  const panelHtml = html.slice(panelStart, panelEnd);
  const sliderIds = [...panelHtml.matchAll(/id="(slider-[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sliderIds, ['slider-bass-enhance', 'slider-reverb', 'slider-distortion', 'slider-echo']);
});

test('RiffAudioEngine activates Bass Enhance and keeps it active alongside presets and other FX', () => {
  const { RiffAudioEngine } = loadAudioEngine();
  const engine = new RiffAudioEngine();
  const fakeAudioEl = {
    paused: false,
    volume: 1,
    muted: false,
    playbackRate: 1,
    addEventListener() {}
  };

  engine.init(fakeAudioEl);
  assert.equal(engine.audioSettings.bassEnhance, 0);
  assert.equal(engine.isModified(), false);
  assert.equal(engine._bass, null);
  assert.equal(engine.bassDry.gain.value, 1);

  // Turn on Bass Enhance
  engine.setAudioSettings({ bassEnhance: 80 });
  assert.equal(engine.isModified(), true);
  assert.ok(engine._bass, 'bass enhance chain should be created');
  assert.equal(engine._bass.wet.gain.value, 1);
  assert.equal(engine.bassDry.gain.value, 0);
  assert.ok(engine._bass.params.shelf.gain.value > 8);
  assert.ok(engine._bass.params.punch.gain.value > 3);
  assert.ok(engine._bass.params.mud.gain.value < 0);
  assert.ok(engine._bass.params.excWet.gain.value > 0);
  assert.ok(engine.bassIn.connections.has(engine._bass.input));
  assert.ok(engine._bass.wet.connections.has(engine.normLimiter));

  // Turn on other effects (Soulbleed signature, Reverb, Distortion, Echo, 8D, Remaster)
  engine.setRemaster('punch');
  engine.setAudioSettings({
    reverb: 45,
    distortion: 30,
    echo: 25,
    spatial8d: 1,
    signature: 'soulbleed'
  });

  // Bass Enhance must still be on and connected!
  assert.equal(engine.audioSettings.bassEnhance, 80);
  assert.ok(engine._bass);
  assert.equal(engine._bass.wet.gain.value, 1);
  assert.equal(engine.bassDry.gain.value, 0);
  assert.ok(engine.bassIn.connections.has(engine._bass.input));
  assert.ok(engine._bass.wet.connections.has(engine.normLimiter));

  // Turn Bass Enhance back to 0 -> dry restored
  engine.setAudioSettings({ bassEnhance: 0 });
  assert.equal(engine.bassDry.gain.value, 1);
  assert.equal(engine._bass.wet.gain.value, 0);
  clearTimeout(engine._bassTeardown);
});

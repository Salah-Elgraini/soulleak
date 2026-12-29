// The preset demo's sound. The effect chains and numbers are the ones in the Windows app
// (src/renderer/audio.js and the default presets in app.js), so what you hear here is what the app does.
(function () {
  'use strict';

  const PRESETS = {
    original: { rate: 1 },
    slowed: { rate: 0.82, reverb: 0.65, echo: 0.15 },
    nightcore: { rate: 1.25, reverb: 0.2 },
    '8d': { rate: 1, reverb: 0.12, orbit: true },
    bathroom: { rate: 1, chain: 'bathroom' },
    ethereal: { rate: 1, chain: 'ethereal' },
    soulbleed: { rate: 1, chain: 'soulbleed' },
    vhs: { rate: 1, chain: 'vhs' }
  };
  const FADE = 0.35;

  // ---- The loop: eight bars at 78 BPM, written for this page, kept in assets/demo.js ----
  const LOOP_S = 32 * 60 / 78, LEAD_S = 0.1;
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;

  async function loadLoop() {
    await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = './assets/demo.js'; s.onload = ok; s.onerror = no;
      document.head.append(s);
    });
    const file = await new Offline(2, 1, 32000).decodeAudioData(await (await fetch(window.SOULLEAK_DEMO)).arrayBuffer());
    // MP3 adds a little silence at both ends, so the file is longer than the loop. Any stretch of exactly one loop repeats cleanly.
    const from = Math.round(LEAD_S * file.sampleRate), length = Math.round(LOOP_S * file.sampleRate);
    const loop = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: file.sampleRate });
    for (let ch = 0; ch < 2; ch++) loop.copyToChannel(file.getChannelData(ch).subarray(from, from + length), ch);
    return loop;
  }

  // ---- Effect chains ----
  const irCache = {};
  function impulse(ctx, seconds, variant) {
    const k = seconds + variant;
    if (irCache[k]) return irCache[k];
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    const smooth = { dark: 0.82, room: 0.35, plain: 0, hall: 0.55 }[variant];
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        lp = lp * smooth + (Math.random() * 2 - 1) * (1 - smooth);
        const early = variant === 'room' && i < rate * 0.03 && Math.random() < 0.002 ? (Math.random() * 2 - 1) * 4 : 0;
        d[i] = (lp + early) * Math.exp(variant === 'plain' ? -i / (rate * 0.15) : -6.9 * i / len);
      }
    }
    return (irCache[k] = buf);
  }
  function curve(n, fn) {
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) c[i] = fn((i * 2) / (n - 1) - 1);
    return c;
  }
  function vcrCurve(k) {
    const off = Math.tanh(k * 0.12);
    const norm = Math.max(Math.abs(Math.tanh(k * 1.12) - off), Math.abs(Math.tanh(k * -0.88) - off)) || 1;
    return curve(4096, (x) => Math.round((Math.tanh(k * (x + 0.12)) - off) / norm * 2048) / 2048);
  }
  function hissBuffer(ctx) {
    if (irCache.hiss) return irCache.hiss;
    const rate = ctx.sampleRate;
    const buf = ctx.createBuffer(2, rate * 4, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let prev = 0, hp = 0, lp = 0;
      for (let i = 0; i < d.length; i++) {
        const n = Math.random() * 2 - 1;
        hp = 0.97 * (hp + n - prev); prev = n;
        lp = lp * 0.45 + hp * 0.55;
        const t = 2 * Math.PI * i / rate;
        d[i] = lp * 0.55 + 0.32 * Math.sin(60 * t) + 0.14 * Math.sin(120 * t) + 0.07 * Math.sin(180 * t);
      }
    }
    return (irCache.hiss = buf);
  }

  function buildChain(ctx, id, dial) {
    const p = PRESETS[id];
    const nodes = [], sources = [];
    const N = (n) => { nodes.push(n); return n; };
    const gain = (v) => { const g = N(ctx.createGain()); g.gain.value = v; return g; };
    const biquad = (type, f, q, g) => { const b = N(ctx.createBiquadFilter()); b.type = type; b.frequency.value = f; if (q) b.Q.value = q; if (g) b.gain.value = g; return b; };
    const delay = (t, max) => { const d = N(ctx.createDelay(max || 0.1)); d.delayTime.value = t; return d; };
    const conv = (s, v) => { const c = N(ctx.createConvolver()); c.buffer = impulse(ctx, s, v); return c; };
    const shaper = (c) => { const w = N(ctx.createWaveShaper()); w.curve = c; w.oversample = '2x'; return w; };
    const lfo = (type, f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; sources.push(o); return o; };
    const split = () => N(ctx.createChannelSplitter(2));
    const merge = () => N(ctx.createChannelMerger(2));
    const wire = (...list) => { for (let i = 1; i < list.length; i++) list[i - 1].connect(list[i]); };
    const input = gain(1), output = gain(1);
    let setDial = null;

    if (p.chain === 'bathroom') {
      const lp = biquad('lowpass', 290, 1.4), thump = biquad('peaking', 68, 1.8, 7);
      const dry = gain(0.65), wet = gain(0.35), sum = gain(1), room = conv(0.45, 'room');
      wire(input, lp, thump, dry, sum); wire(thump, room, wet, sum);
      const s = split(), m = merge(), haas = delay(0.012);
      sum.connect(s); s.connect(m, 0, 0); s.connect(haas, 1); haas.connect(m, 0, 1); m.connect(output);
      setDial = (d) => {
        const now = ctx.currentTime, w = 0.35 * (1 - d);
        lp.frequency.setTargetAtTime(Math.min(290 * Math.pow(20000 / 290, d), ctx.sampleRate / 2.1), now, 0.05);
        wet.gain.setTargetAtTime(w, now, 0.05);
        dry.gain.setTargetAtTime(1 - w, now, 0.05);
      };
    } else if (p.chain === 'ethereal') {
      wire(input, gain(0.7), output);
      const tape = shaper(curve(1024, (x) => Math.tanh(1.6 * x) / 1.6));
      const s = split(), m = merge(), dl = delay(0.018), dr = delay(0.018), o = lfo('sine', 0.35);
      wire(o, gain(0.0035), dl.delayTime); wire(o, gain(-0.0035), dr.delayTime);
      wire(input, tape, s); s.connect(dl, 0); s.connect(dr, 1); dl.connect(m, 0, 0); dr.connect(m, 0, 1);
      const wet = gain(0.75);
      wire(m, conv(4.2, 'hall'), biquad('highshelf', 6000, 0, 6), wet, output); wire(m, gain(0.45), wet);
    } else if (p.chain === 'soulbleed') {
      const s = split(), m = merge(), mid = gain(0.5), side = gain(0.5), inv = gain(-1);
      input.connect(s); s.connect(mid, 0); s.connect(mid, 1); s.connect(side, 0); s.connect(inv, 1); inv.connect(side);
      const up = gain(Math.pow(10, 4.5 / 20)), midOut = gain(1), high = biquad('highpass', 300, 0.707), neg = gain(-1);
      side.connect(up); wire(mid, biquad('lowpass', 300, 0.707), midOut); wire(mid, high, gain(Math.pow(10, -8 / 20)), midOut);
      up.connect(neg); midOut.connect(m, 0, 0); midOut.connect(m, 0, 1); up.connect(m, 0, 0); neg.connect(m, 0, 1); m.connect(output);
      const tap = delay(0.27, 1), fb = gain(0.32);
      wire(tap, fb, tap); wire(high, tap, biquad('lowpass', 2400, 0.707), conv(2.4, 'dark'), gain(0.45), output);
    } else if (p.chain === 'vhs') {
      const s = split(), m = merge(), ll = gain(0.575), rr = gain(0.575), lr = gain(0.425), rl = gain(0.425);
      input.connect(s); s.connect(ll, 0); s.connect(lr, 0); s.connect(rr, 1); s.connect(rl, 1);
      ll.connect(m, 0, 0); rl.connect(m, 0, 0); rr.connect(m, 0, 1); lr.connect(m, 0, 1);
      const bite = biquad('peaking', 2150, 1.6, 7.5), pre = shaper(vcrCurve(3.8)), tape = delay(0.015, 0.1);
      const wow = gain(0.0028), flutter = gain(0.00045), hiss = gain(0);
      wire(m, biquad('highpass', 250, 0.9), biquad('peaking', 340, 2.2, 4.5), bite, biquad('lowpass', 3900, 1.2), pre, gain(0.68), tape, output);
      wire(lfo('sine', 0.65), wow, tape.delayTime); wire(lfo('triangle', 7.5), flutter, tape.delayTime);
      const src = ctx.createBufferSource(); src.buffer = hissBuffer(ctx); src.loop = true; sources.push(src);
      wire(src, hiss, output);
      setDial = (w) => {
        const now = ctx.currentTime;
        pre.curve = vcrCurve(1.5 + 4.6 * w);
        wow.gain.setTargetAtTime(0.0056 * w, now, 0.02);
        flutter.gain.setTargetAtTime(0.0009 * w, now, 0.02);
        bite.gain.setTargetAtTime(4.5 + 6 * w, now, 0.02);
        hiss.gain.setTargetAtTime(0.016 * (0.4 + 1.2 * w), now, 0.15);
      };
    } else {
      const sum = gain(1);
      input.connect(sum);
      if (p.reverb) wire(input, conv(0.6, 'plain'), gain(p.reverb), sum);
      if (p.echo) { const d = delay(0.3, 1), fb = gain(0.35); wire(input, d, gain(p.echo), sum); wire(d, fb, d); }
      if (p.orbit) {
        // One circle around the head every ten seconds: sine on X, cosine on Z.
        const pan = N(ctx.createPanner());
        pan.panningModel = 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = 1;
        const x = lfo('sine', 0.1), z = lfo('sine', 0.1);
        z.setPeriodicWave(ctx.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0])));
        if (pan.positionX) { wire(x, gain(2.2), pan.positionX); wire(z, gain(2.2), pan.positionZ); wire(sum, pan, gain(1.6), output); }
        else sum.connect(output);
      } else sum.connect(output);
    }
    if (setDial && dial !== undefined) setDial(dial);
    sources.forEach((o) => o.start());
    return {
      input, output, setDial,
      stop() { sources.forEach((o) => { try { o.stop(); } catch (_) {} o.disconnect(); }); nodes.forEach((n) => n.disconnect()); }
    };
  }

  // ---- Player: one source, one effect chain at a time ----
  let ctx = null, loop = null, song = null, rendering = null, analyser = null, master = null, bus = null;
  let source = null, chain = null, preset = 'original', playing = false, position = 0, stamp = 0, stopTimer = 0, wanted = false;
  const dials = { bathroom: 0, vhs: 0.5 };

  function setup() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('no Web Audio');
    ctx = new AC();
    bus = ctx.createGain();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.6;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4; limiter.ratio.value = 12; limiter.attack.value = 0.003; limiter.release.value = 0.15;
    master = ctx.createGain();
    analyser.connect(limiter).connect(master).connect(ctx.destination);
  }
  function track() {
    const now = ctx.currentTime;
    if (source) position = (position + (now - stamp) * source.playbackRate.value) % source.buffer.duration;
    stamp = now;
  }
  function plug() {
    const next = buildChain(ctx, preset, dials[preset]);
    const old = chain, now = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.setValueAtTime(0, now + 0.02); // delay lines fill before they are heard
    g.gain.linearRampToValueAtTime(1, now + 0.02 + FADE);
    bus.connect(next.input); next.output.connect(g); g.connect(analyser);
    chain = { fx: next, gain: g };
    if (old) unplug(old, FADE);
  }
  function unplug(c, fade) {
    const now = ctx.currentTime;
    c.gain.gain.cancelScheduledValues(now);
    c.gain.gain.setValueAtTime(c.gain.gain.value, now);
    c.gain.gain.linearRampToValueAtTime(0, now + fade);
    setTimeout(() => { bus.disconnect(c.fx.input); c.fx.stop(); c.gain.disconnect(); }, fade * 1000 + 60);
  }
  function finishStop() {
    clearTimeout(stopTimer); stopTimer = 0;
    if (source) { try { source.stop(); } catch (_) {} source.disconnect(); source = null; }
    if (chain) { unplug(chain, 0); chain = null; }
  }

  // Loads the loop ahead of time, so the first press is instant. Makes no sound and needs no click.
  function prepare() {
    rendering = rendering || loadLoop().then((b) => (loop = b)).catch((e) => { rendering = null; throw e; });
    return rendering;
  }

  function startSource() {
    source = ctx.createBufferSource();
    source.buffer = song || loop; source.loop = true;
    source.playbackRate.value = PRESETS[preset].rate;
    source.connect(bus);
    bus.gain.value = song ? 0.7 : 1; // finished songs are mastered louder than the demo
    stamp = ctx.currentTime;
    source.start(0, position);
  }

  // Call from a click: the context is created and resumed before anything is awaited (Safari and phones need that).
  async function play() {
    wanted = true;
    if (!ctx) setup();
    const resumed = ctx.resume();
    if (!song) await prepare();
    await resumed;
    if (!wanted || playing) return;
    finishStop();
    startSource();
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setValueAtTime(0.85, ctx.currentTime);
    plug();
    playing = true;
  }

  // Like closing the app: speed and pitch sink together while the volume fades.
  function pause(ms = 1100) {
    wanted = false;
    if (!playing) return;
    playing = false;
    track();
    const now = ctx.currentTime, s = ms / 1000, from = source.playbackRate.value;
    source.playbackRate.cancelScheduledValues(now);
    source.playbackRate.setValueCurveAtTime(Float32Array.from({ length: 64 }, (_, i) => Math.max(0.07, from * Math.pow(1 - i / 63, 1.25))), now, s);
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.setTargetAtTime(0, now, s / 3);
    stopTimer = setTimeout(() => { finishStop(); if (!wanted) ctx.suspend(); }, ms + 80);
  }

  function setPreset(id) {
    if (!PRESETS[id] || id === preset) return;
    preset = id;
    if (!playing) return;
    track();
    const now = ctx.currentTime, r = source.playbackRate;
    r.cancelScheduledValues(now);
    r.setValueAtTime(r.value, now);
    r.linearRampToValueAtTime(PRESETS[id].rate, now + FADE);
    plug();
  }
  function setDial(id, v) {
    dials[id] = v;
    if (playing && preset === id && chain.fx.setDial) chain.fx.setDial(v);
  }

  // The visitor's own file, decoded in this page. It is never sent anywhere.
  async function decode(file) {
    const url = URL.createObjectURL(file);
    try {
      const seconds = await new Promise((ok, no) => {
        // Plays audio too, and shows when a video was renamed to .mp3.
        // shortcut: a video format this browser can't show passes as audio (only its sound plays), read the file header if that ever matters
        const probe = document.createElement('video');
        probe.preload = 'metadata';
        probe.onloadedmetadata = () => (probe.videoWidth ? no(new Error('video')) : ok(probe.duration));
        probe.onerror = () => no(new Error('unreadable'));
        probe.src = url;
      });
      // shortcut: the whole song is unpacked in memory (about 20 MB a minute), stream it if longer files are ever needed
      if (!(seconds <= 900)) throw new Error('long');
    } finally { URL.revokeObjectURL(url); }
    return new Offline(2, 1, 44100).decodeAudioData(await file.arrayBuffer());
  }
  // A decoded song, or null for the demo.
  function setSong(buffer) {
    song = buffer;
    position = 0;
    if (!playing) return;
    source.stop(); source.disconnect();
    startSource();
  }
  // Safari only starts sound from a click, and by the time a file is picked the click is over.
  function unlock() { if (!ctx) setup(); ctx.resume(); }

  window.SoulleakAudio = {
    prepare, play, decode, setSong, unlock, pause, setPreset, setDial,
    get analyser() { return analyser; },
    get ready() { return !!(song || loop); },
    get playing() { return playing; },
    get sounding() { return !!source; },
    get time() { return ctx ? ctx.currentTime : 0; }
  };
})();

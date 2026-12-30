// From the desktop app (src/renderer/hellwake-rite.js), with small changes for the phone.
// Hellwake's unlock ceremony: shown once, the moment a listener reaches 150 h.
//   0.0 s  darkness; a heart beats, faster and faster. Every beat spreads the cracks and lights a rune
//   4.7 s  everything is sucked in, then silence
//   5.0 s  the eruption; the eye snaps open, searches, then finds you
//   6.6 s  the ring catches fire, "RANK UNLOCKED", HELLWAKE
//   8.3 s  everything settles, the buttons appear
// Shown once per account (localStorage 'soulleak:rank_acknowledged:<account>:hellwake'). It waits while Soulleak is hidden,
// starting, in Performance mode, in the gaming mini-player or behind another dialog, and only counts as seen once it
// has settled or been skipped. Colours come from the FLAME setting in hellwake.js.
(function () {
  'use strict';

  const NAME = 'HELLWAKE';
  const LINE = 'Everyone else went to bed. You played one more song.';
  const BEATS = [500, 1400, 2200, 2900, 3480, 3960, 4340]; // the recording (hellwake-rite.ogg) is cut to these times
  const HUSH = 4720;
  const ERUPT = 5000;
  const OVER = 6600;
  const TITLE = 6950;
  const SUB = 7550;
  const SETTLE = 8300;
  const MAX_BITS = 300;
  const BLEED = 32; // the canvas reaches past every edge, so the shake never shows a gap

  let app = null;
  let open = null;
  let sound = null;
  let waiting = 0;

  const key = () => `soulleak:rank_acknowledged:${app ? app.account() : 'main'}:hellwake`;
  const seen = () => !!localStorage.getItem(key());
  const mini = () => document.getElementById('btn-ob-miniplayer');
  const gaming = () => document.body.classList.contains('perf') || !!(mini() && mini().classList.contains('active'));
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('force-reduced-motion');

  // How hard the heart is beating right now: 1 on a beat, fading to 0 before the next.
  const pulse = (t) => BEATS.reduce((v, b) => (t < b ? v : Math.exp((b - t) / 230)), 0);

  // ---------- sound: 11 s ----------

  // The rumble and the blow are made in code. The heart, the rising tension, the ignition and the fire are recordings
  // (hellwake-rite.ogg), all public domain (CC0) from Freesound through Openverse: "Heavy Heartbeat" by MickBoere,
  // "Tension riser" by xkeril, "Roaring House Fire Wall Fall In" by 7778, "S31-09 Flare whoosh" by craigsmith and
  // "fire roar and crackle" by laptaper. The roar under the name is "Jaguar XK revs" by victormalloy fused with
  // "angry-tiger" by schots. Its breath in and the thud under the name were made with Earshot (MIT).
  const recording = () => fetch('sound/hellwake-rite.ogg').then((r) => r.arrayBuffer()).then((b) => new OfflineAudioContext(2, 1, 48000).decodeAudioData(b)).catch(() => null);

  // Every voice -> bus -> limiter -> volume -> speakers. Its own AudioContext, so the player's effects never touch it.
  function score(ctx, fire) {
    const nodes = [];
    const t0 = ctx.currentTime + 0.03;
    const make = (n, set = {}) => { Object.entries(set).forEach(([k, v]) => { if (n[k] instanceof AudioParam) n[k].value = v; else n[k] = v; }); nodes.push(n); return n; };
    const curve = (param, points) => points.forEach(([t, v], i) => (i ? param.exponentialRampToValueAtTime(v, t0 + t) : param.setValueAtTime(v, t0 + t)));
    const chain = (...n) => n.reduce((a, b) => { a.connect(b); return b; });
    const buffer = (seconds, channels, fill) => { const b = ctx.createBuffer(channels, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate); for (let c = 0; c < channels; c++) fill(b.getChannelData(c), c); return b; };
    const play = (b, from, to, loop) => { const n = make(ctx.createBufferSource(), { buffer: b, loop: !!loop }); n.start(t0 + from); n.stop(t0 + to); return n; };
    const tone = (type, from, to, freqs) => { const o = make(ctx.createOscillator(), { type }); curve(o.frequency, freqs); o.start(t0 + from); o.stop(t0 + to); return o; };
    const gain = (points) => { const g = make(ctx.createGain()); curve(g.gain, points); return g; };
    const filter = (type, frequency, Q) => make(ctx.createBiquadFilter(), { type, frequency, Q });

    const bus = make(ctx.createGain(), { gain: 0.8 });
    const limiter = make(ctx.createDynamicsCompressor(), { threshold: -9, knee: 4, ratio: 16, attack: 0.002, release: 0.2 });
    const out = make(ctx.createGain(), { gain: 0 });
    chain(bus, limiter, out, ctx.destination);

    const brown = buffer(3, 2, (d) => { let v = 0; for (let i = 0; i < d.length; i++) { v = (v + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = v * 3.5; } });
    const pink = buffer(3, 2, (d) => { let a = 0; let b = 0; let c = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; a = 0.99765 * a + w * 0.099; b = 0.963 * b + w * 0.2965; c = 0.57 * c + w * 1.0527; d[i] = (a + b + c + w * 0.1848) * 0.2; } });

    // The build-up: a rising sub and a brown rumble that stop dead in the hush.
    chain(tone('sine', 0, 4.8, [[0, 35], [4.7, 70]]), gain([[0, 0.001], [1, 0.05], [4.6, 0.22], [4.75, 0.001]]), bus);
    chain(play(brown, 0, 10.8, true), filter('lowpass', 150, 0.7), gain([[0, 0.001], [0.5, 0.08], [4.6, 0.32], [4.75, 0.01], [4.98, 0.01], [5.15, 1.3], [6.8, 0.45], [8.3, 0.3], [10.8, 0.001]]), bus);
    // The blow.
    chain(tone('sine', 5, 6.1, [[5, 120], [5.5, 34]]), gain([[5, 0.001], [5.015, 1], [6.1, 0.001]]), bus);
    chain(play(pink, 5, 5.5), filter('lowpass', 2600, 0.7), gain([[5, 0.001], [5.01, 0.8], [5.48, 0.001]]), bus);
    if (fire) chain(play(fire, 0, 11), bus);
    return { nodes, out, end: 11.1 };
  }

  function stopSound() { if (sound) sound(); }
  function playSound(fire) {
    stopSound(); // never two at once
    const volume = () => (app ? app.volume() : 0);
    let ctx;
    try { ctx = new AudioContext(); } catch (_) { return; }
    ctx.resume().catch(() => {});
    const { nodes, out, end } = score(ctx, fire);
    out.gain.setValueAtTime(volume(), ctx.currentTime);
    const follow = setInterval(() => out.gain.setTargetAtTime(volume(), ctx.currentTime, 0.05), 200); // mute and the volume slider still work
    if (volume() && app.duck) app.duck(8.5);
    const free = () => { nodes.forEach((n) => { try { if (n.stop) n.stop(); } catch (_) {} n.disconnect(); }); ctx.close().catch(() => {}); };
    const last = setTimeout(() => stopSound(), end * 1000 + 100);
    sound = () => {
      sound = null;
      clearInterval(follow);
      clearTimeout(last);
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.025); // a short fade, so a skip does not click
      setTimeout(free, 140);
    };
  }

  // ---------- picture ----------

  // Eight Elder Futhark letters as strokes, on a 10 x 16 grid.
  const RUNES = ['M2 0V16M2 5 9 1M2 10 9 6', 'M2 16V0L8 6V16', 'M2 0V16M2 4 8 8 2 12', 'M2 0V16M2 0 9 5M2 6 9 11', 'M2 16V0L8 4 2 8 9 16', 'M8 1 2 8 8 15', 'M5 0V16M1 5 9 11', 'M2 16V3L5 0 8 3V16M2 3 8 9M8 3 2 9'].map((d) => new Path2D(d));

  function painter(canvas, place) {
    const K = window.SoulleakHellwake.kit();
    const { N, smooth, clamp, rnd } = K;
    const g = canvas.getContext('2d');
    let W = 0; let H = 0; let scale = 1; let cx = 0; let cy = 0; let size = 0;
    let burst = null; // the fire burst is worked out on a coarse grid and scaled up
    let cracks = [];
    let bits = [];
    let owed = 0;
    let load = 16; // smoothed frame time: on a slow computer fewer particles are born

    const puff = (colour) => { // one torn, soft shape
      const c = document.createElement('canvas'); c.width = c.height = 96;
      const p = c.getContext('2d'); const img = p.createImageData(96, 96); const [r, gg, b] = K.hex(colour); const o = Math.random() * 200;
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) { const d = Math.hypot(x - 48, y - 48) / 48; const i = (y * 96 + x) * 4; img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255 * smooth(0.25, 0.85, (1 - d) * 0.9 + (N(x * 0.9 + o, y * 0.9) - 0.5) * 1.1) * smooth(1, 0.7, d); }
      p.putImageData(img, 0, 0);
      return c;
    };
    const HEAT = [K.flame.core, K.flame.hot, K.flame.deep].map(puff);
    const SMOKE = puff(K.flame.smoke);
    const HALO = document.createElement('canvas'); HALO.width = HALO.height = 128;
    { const h = HALO.getContext('2d'); const [r, gg, b] = K.hex(K.flame.hot); const f = h.createRadialGradient(64, 64, 0, 64, 64, 64); [[0, 0.5], [0.25, 0.26], [0.6, 0.06], [1, 0]].forEach(([at, a]) => f.addColorStop(at, `rgba(${r}, ${gg}, ${b}, ${a})`)); h.fillStyle = f; h.fillRect(0, 0, 128, 128); }

    function resize() {
      W = innerWidth + BLEED * 2; H = innerHeight + BLEED * 2;
      scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.6e6 / (W * H))); // sharp, but never more than 3.6 million pixels
      canvas.width = W * scale; canvas.height = H * scale;
      size = place.offsetWidth; cx = place.offsetLeft + size / 2 + BLEED; cy = place.offsetTop + size * 0.516 + BLEED;
      const gw = 320; const gh = Math.ceil(gw * H / W); const small = document.createElement('canvas'); small.width = gw; small.height = gh;
      const cells = new Float32Array(gw * gh * 3);
      for (let y = 0, i = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const dx = ((x + 0.5) / gw * W - cx) / H; const dy = ((y + 0.5) / gh * H - cy) / H; const r = Math.hypot(dx, dy); cells[i++] = r * (1 + 0.22 * dy / (r + 0.05)); cells[i++] = Math.atan2(dx, dy) * 256 / Math.PI; cells[i++] = r; }
      burst = { small, ctx: small.getContext('2d'), cells, img: new ImageData(gw, gh) };
      cracks = [];
      const grow = (x, y, a, from, left, w) => {
        const pts = [[x, y, from]];
        while (left > 0) {
          const step = rnd(0.02, 0.06) * H; a += rnd(-0.55, 0.55);
          x += Math.cos(a) * step; y += Math.sin(a) * step; from += step; left -= step; pts.push([x, y, from]);
          if (w > 0.6 && Math.random() < 0.3) grow(x, y, a + rnd(0.5, 1) * (Math.random() < 0.5 ? -1 : 1), from, left * 0.5, w * 0.5);
        }
        cracks.push({ pts, w });
      };
      for (let i = 0; i < 9; i++) grow(cx, cy, (i + rnd(-0.3, 0.3)) * Math.PI * 2 / 9, 0, rnd(0.28, 0.6) * H, 1);
    }

    function drawCracks(t) {
      const n = BEATS.filter((b) => b <= t).length;
      const p = n && (n - (1 - Math.min(1, (t - BEATS[n - 1]) / 190)) ** 3) / BEATS.length; // one jump further on every beat
      const fade = t < HUSH ? 0.55 + 0.45 * pulse(t) : t < ERUPT ? Math.max(0.1, 0.6 - (t - HUSH) / 160) : 1 - (t - ERUPT) / 450;
      if (fade <= 0 || !n) return;
      const reach = p * 0.75 * H;
      g.globalCompositeOperation = 'lighter';
      if (t < ERUPT) { const w = H * (0.7 + 0.9 * p); g.globalAlpha = (0.35 + 0.65 * p) * fade * (0.25 + 0.75 * pulse(t)); g.drawImage(HALO, cx - w / 2, cy - w / 2, w, w); }
      g.lineJoin = 'round';
      const path = (c) => { g.beginPath(); c.pts.forEach(([x, y, d], i) => { if (!i) g.moveTo(x, y); else if (d <= reach) g.lineTo(x, y); }); g.stroke(); };
      const beat = 0.75 + 0.25 * Math.sin(t / 38) * Math.sin(t / 91);
      [[K.flame.deep, 22, 0.5], [K.flame.hot, 6, 0.4], [K.flame.core, 1.7, 0.95]].forEach(([colour, width, a]) => { g.strokeStyle = colour; g.globalAlpha = a * fade * beat * (0.6 + 0.4 * p); cracks.forEach((c) => { g.lineWidth = width * c.w * (0.4 + p); path(c); }); });
      g.strokeStyle = K.flame.hot;
      RUNES.forEach((rune, i) => {
        const lit = smooth(0, 260, t - BEATS[Math.min(i, BEATS.length - 1)]) * fade;
        if (!lit) return;
        const a = i * Math.PI / 4 - Math.PI / 2;
        g.save();
        g.translate(cx + Math.cos(a) * size * 0.62, cy + Math.sin(a) * size * 0.62); g.scale(size / 170, size / 170); g.translate(-5, -8);
        g.globalAlpha = lit * 0.3 * beat; g.lineWidth = 5; g.stroke(rune); g.globalAlpha = lit * beat; g.lineWidth = 1.4; g.stroke(rune);
        g.restore();
      });
    }

    function drawBurst(age) { // seconds since the eruption
      const { small, ctx, cells, img } = burst; const px = img.data;
      const front = 1.25 * (1 - Math.exp(-age * 1.9));
      const fade = 1 - smooth(0.75, 2.1, age);
      for (let i = 0, p = 0; i < cells.length; i += 3, p += 4) {
        const r = cells[i]; const a = cells[i + 1];
        const edge = front * (0.5 + 0.55 * N(a + 60, age * 9 + r * 18) + 0.5 * N(a * 3 + 17, r * 60 - age * 40));
        let heat = 0;
        if (r < edge) {
          const swirl = (N(a + 90, r * 70 - age * 50) - 0.5) * 34;
          const n = N(a * 2 + swirl * 2 + r * 40, r * 120 - age * 150); const m = N(a * 5 + swirl * 3 + 31, r * 260 - age * 260);
          const q = r / edge;
          heat = clamp((1.25 * n * n + 0.12 + (m - 0.45) * 0.7) * smooth(1, 0.6, q) * (0.3 + 0.9 * smooth(0.02 + age * 0.42, 0.25 + age * 0.62, q + 0.28 * (1 - Math.min(1, age * 1.6)))) * fade, 0, 1);
        }
        const c = (heat * 255 | 0) * 4;
        px[p] = K.ramp[c]; px[p + 1] = K.ramp[c + 1]; px[p + 2] = K.ramp[c + 2]; px[p + 3] = K.ramp[c + 3] * 255;
      }
      ctx.putImageData(img, 0, 0);
      g.globalCompositeOperation = 'screen'; g.globalAlpha = 1;
      g.drawImage(small, 0, 0, W, H);
    }

    // kind: puff (flame turning to smoke), smoke, ember (rises), cinder (falls), pull (drawn into the eye)
    function add(kind, n, make) { for (let i = 0; i < n * (load > 24 ? 0.5 : 1) && bits.length < MAX_BITS; i++) bits.push({ kind, age: 0, seed: Math.random() * 99, ...make() }); }
    const around = (r) => { const a = Math.random() * 7; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.cos(a), Math.sin(a)]; };
    function erupt() {
      add('puff', 34, () => { const [x, y, ax, ay] = around(size * 0.2); const v = rnd(0.35, 1.5) * H; return { x, y, vx: ax * v, vy: ay * v, life: rnd(0.7, 1.7), size: rnd(0.1, 0.24) * H }; });
      add('ember', 130, () => { const [x, y, ax, ay] = around(size * 0.25); const v = rnd(0.3, 2.4) * H; return { x, y, vx: ax * v, vy: ay * v, life: rnd(1.1, 3.2), size: rnd(2.5, 7) }; });
      add('smoke', 22, () => { const [x, y, ax, ay] = around(size * 0.4); const v = rnd(0.2, 0.7) * H; return { x, y, vx: ax * v, vy: ay * v, life: rnd(1.8, 3.6), size: rnd(0.16, 0.34) * H }; });
    }

    function drawBits(dt, t) {
      const s = dt / 1000;
      if (t > BEATS[0] && t < HUSH - 250) { // sparks are drawn in, more and more of them
        owed += s * (8 + 110 * (t / HUSH) ** 2);
        add('pull', owed | 0, () => { const [x, y, ax, ay] = around(rnd(0.45, 0.95) * H); return { x, y, vx: -ay * 90, vy: ax * 90, life: 3, size: rnd(2, 5) }; });
        owed %= 1;
      }
      if (t > ERUPT + 500) {
        owed += s * (t < SETTLE ? 26 : 9);
        add('cinder', owed | 0, () => ({ x: rnd(-0.05, 1.05) * W, y: -10, vx: rnd(-12, 12), vy: rnd(28, 85), life: H / 50, size: rnd(1.6, 5) }));
        owed %= 1;
      }
      bits = bits.filter((b) => {
        b.age += s;
        const u = b.age / b.life;
        if (u >= 1 || b.y > H + 20) return false;
        if (b.kind === 'pull') {
          const dx = cx - b.x; const dy = cy - b.y; const d = Math.hypot(dx, dy); const force = H * (0.25 + 1.6 * (t / HUSH) ** 3) * s / d;
          if (d < size * 0.22 || t > ERUPT) return false;
          b.vx += dx * force; b.vy += dy * force;
        }
        const drag = Math.exp(-s * ({ cinder: 0, ember: 1.5, pull: 0.7 }[b.kind] ?? 2.4));
        b.vx = b.vx * drag + Math.sin(b.y * 0.011 + t / 700 + b.seed) * s * ({ cinder: 14, pull: 0 }[b.kind] ?? 90);
        b.vy = b.vy * drag - s * ({ puff: 150, smoke: 60, ember: 55 }[b.kind] || 0);
        b.x += b.vx * s; b.y += b.vy * s;
        const fade = Math.min(1, u * 9) * (1 - u);
        if (b.kind === 'puff' || b.kind === 'smoke') {
          const w = b.size * (0.6 + u * 1.3); const turn = b.seed + b.age * 0.7;
          g.setTransform(Math.cos(turn) * w * scale, Math.sin(turn) * w * scale, -Math.sin(turn) * w * scale, Math.cos(turn) * w * scale, b.x * scale, b.y * scale);
          if (t > ERUPT + 750 && (b.kind === 'smoke' || u > 0.55)) { // smoke only shows once the white heat is gone
            g.globalCompositeOperation = 'source-over'; g.globalAlpha = fade * 0.5; g.drawImage(SMOKE, -0.5, -0.5, 1, 1); }
          if (b.kind === 'puff') { // white core, vermilion, burgundy, then only smoke
            const h = Math.min(1.999, u * 2.6); const i = h | 0;
            g.globalCompositeOperation = 'lighter';
            g.globalAlpha = fade * (1 - (h - i)) * (i ? 0.55 : 0.22); g.drawImage(HEAT[i], -0.5, -0.5, 1, 1);
            g.globalAlpha = fade * (h - i) * 0.55; g.drawImage(HEAT[i + 1], -0.5, -0.5, 1, 1);
          }
        } else {
          const v = Math.hypot(b.vx, b.vy); const w = b.size * 2.4 * scale; const long = 1 + Math.min(5, v / 170);
          const c = b.vx / (v || 1); const d = b.vy / (v || 1);
          g.setTransform(c * w * long, d * w * long, -d * w, c * w, b.x * scale, b.y * scale);
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = (b.kind === 'cinder' ? Math.min(1, b.age * 2) * smooth(H * 0.98, H * 0.6, b.y) * 0.75 : Math.min(1, fade * 1.6)) * (0.72 + 0.28 * Math.sin(t / 45 + b.seed));
          g.drawImage(K.glow, -0.5, -0.5, 1, 1);
        }
        return true;
      });
    }

    resize();
    return {
      resize,
      erupt,
      frame(t, dt) {
        load += (dt - load) * 0.05;
        g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
        g.clearRect(0, 0, canvas.width, canvas.height);
        g.setTransform(scale, 0, 0, scale, 0, 0);
        const age = (t - ERUPT) / 1000;
        if (age > 0 && age < 2.1) drawBurst(age);
        drawCracks(t);
        drawBits(dt, t);
      }
    };
  }

  // ---------- the ceremony ----------

  function play(preview) {
    if (open || !app) return;
    const still = calm();
    const year = app.playbackYear();
    const before = document.activeElement;
    const el = document.createElement('div');
    el.className = `vr${still ? ' is-calm' : ''}`;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', `Rank unlocked: Hellwake. ${LINE}`);
    el.innerHTML = `<div class="vr-stage"><canvas class="vr-fx"></canvas><div class="vr-card">
      <div class="vr-badge"></div>
      <div class="vr-text"><div class="vr-over">RANK UNLOCKED</div>
        <h1 class="vr-name" aria-label="Hellwake">${[...NAME].map((c, i) => `<span style="--i:${i}" aria-hidden="true">${c}</span>`).join('')}</h1>
        <p class="vr-line">${LINE}</p>
        <div class="vr-actions"><button type="button" class="vr-btn is-main" data-vr="claim">Claim rank</button>${year ? `<button type="button" class="vr-btn" data-vr="year">See my ${year} playback</button>` : ''}</div>
      </div></div></div>`;
    document.body.appendChild(el);
    document.body.classList.add('hellwake-rite'); // any other living badge rests meanwhile
    const $ = (q) => el.querySelector(q);
    const badge = $('.vr-badge');
    const hero = window.SoulleakHellwake.hero(badge);
    const fx = still ? null : painter($('.vr-fx'), badge);
    let raf = 0;
    let t = 0;
    let last = 0;
    let done = false;
    const cues = [ // each plays once, in order
      [100, () => hero.play('sleep')],
      [ERUPT, () => fx.erupt()],
      [ERUPT + 60, () => { el.classList.add('is-lit'); hero.play('rise'); }],
      [OVER, () => { el.classList.add('is-over'); hero.play('ignite'); }],
      [TITLE, () => el.classList.add('is-name')],
      [SUB, () => el.classList.add('is-line')],
      [SETTLE, settle]
    ];

    function settle() {
      done = true;
      if (!preview) localStorage.setItem(key(), String(Date.now()));
      el.classList.add('is-lit', 'is-over', 'is-name', 'is-line', 'is-done');
      $('.vr-stage').style.transform = '';
      $('[data-vr="claim"]').focus({ preventScroll: true });
    }

    function frame(now) {
      const gone = now - (last || now);
      const dt = Math.min(50, gone);
      last = now;
      t += gone; // real time, so a slow computer still lands on the sound
      while (cues.length && t >= cues[0][0]) cues.shift()[1]();
      if (!done) {
        const power = t > HUSH && t < ERUPT ? 0 : t < ERUPT ? 2.5 * t / ERUPT + pulse(t) * (2 + 9 * t / ERUPT) : 24 * Math.exp(-(t - ERUPT) / 850);
        const n = (a, b) => Math.sin(t / a) * 0.6 + Math.sin(t / b + 2) * 0.4;
        $('.vr-stage').style.transform = `translate(${(n(17, 29) * power).toFixed(1)}px, ${(n(21, 13) * power).toFixed(1)}px) rotate(${(n(37, 23) * power * 0.045).toFixed(3)}deg) scale(${(1 + 0.07 * (t < ERUPT ? (t / ERUPT) ** 2 : Math.exp((ERUPT - t) / 200))).toFixed(4)})`; // it leans in, then lets go
      }
      const u = Math.min(1, Math.max(0, (t - ERUPT - 60) / 520));
      if (!u && !done) { // asleep in the dark: each beat shows a little more of it
        const k = t / ERUPT;
        badge.style.opacity = t > HUSH ? 0.05 : Math.min(0.08, Math.max(0, t - 200) / 3000) + k * 0.14 + pulse(t) * (0.34 + 0.42 * k);
        badge.style.transform = `scale(${(0.8 + 0.14 * k + 0.03 * pulse(t)).toFixed(3)})`;
      } else if (u < 1 || badge.style.transform) { // bursts in a little too large, then sits
        badge.style.opacity = Math.min(1, u * 4);
        badge.style.transform = u < 1 ? `scale(${(1 + 2.4 * (u - 1) ** 3 + 1.4 * (u - 1) ** 2).toFixed(3)})` : '';
      }
      fx.frame(t, dt);
      raf = requestAnimationFrame(frame);
    }

    function skip() { // the first press jumps to the end, the next one closes
      if (done) { close(); return; }
      stopSound();
      hero.play('wake'); // it may still be asleep
      hero.play('ignite');
      cues.length = 0;
      t = Math.max(t, SETTLE);
      settle();
    }

    function close() {
      if (!open) return;
      open = null;
      cancelAnimationFrame(raf);
      stopSound();
      hero.destroy();
      watch.disconnect();
      document.removeEventListener('visibilitychange', halt);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      document.body.classList.remove('hellwake-rite');
      el.classList.add('is-out');
      setTimeout(() => el.remove(), document.hidden ? 0 : 360);
      if (before && before.isConnected) before.focus({ preventScroll: true });
      if (!preview && !seen()) check(true); // cut short before it settled: it waits and plays again
    }
    const halt = () => { if (document.hidden || gaming()) close(); };
    const watch = new MutationObserver(halt);
    const onResize = () => { if (fx) fx.resize(); };
    const onKey = (e) => {
      const buttons = [...el.querySelectorAll('.vr-btn')];
      e.stopImmediatePropagation(); // nothing behind the ceremony reacts to keys
      if (e.key === 'Tab') { e.preventDefault(); if (done) buttons[(buttons.indexOf(document.activeElement) + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus(); return; }
      if (e.repeat) return;
      if (e.key === 'Escape' || (e.key === 'Enter' && !buttons.includes(document.activeElement))) { e.preventDefault(); skip(); }
    };
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-vr]');
      if (b) { close(); if (b.dataset.vr === 'year') app.openPlayback(); return; }
      if (!done || !e.target.closest('.vr-badge, .vr-text')) skip();
    });
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', halt);
    [document.body, mini()].filter(Boolean).forEach((n) => watch.observe(n, { attributes: true, attributeFilter: ['class'] }));
    const me = { close, skip };
    open = me;
    void el.offsetWidth;
    el.classList.add('is-in');
    if (still) { settle(); return; } // reduced motion: a quiet fade to the badge, no fire, shake or rumble
    recording().then((fire) => {
      if (open !== me) return;
      if (!done) playSound(fire);
      raf = requestAnimationFrame(frame);
    });
  }

  const blocked = () => document.hidden || gaming() || document.body.classList.contains('mini') || app.busy()
    || !!document.querySelector('#new-year[open]');

  // app.js calls this whenever the rank card refreshes.
  function check(reached) {
    if (!reached || open || waiting || seen()) return;
    if (!blocked()) { play(false); return; }
    waiting = setTimeout(() => { waiting = 0; check(true); }, 2000);
  }

  // Console only. 'fire-unlock' is a preview: it never uses up the real one.
  window.__soulleakRankTest = (mode) => {
    if (mode === 'sound-only') { recording().then(playSound); return 'sound-only: playing'; }
    if (mode === 'reset-rank') { if (open) open.close(); stopSound(); localStorage.removeItem(key()); return 'reset-rank: the ceremony will play again once the rank is reached'; }
    if (mode !== 'fire-unlock') return "Use 'fire-unlock', 'sound-only' or 'reset-rank'";
    if (gaming()) return 'Turn off Performance mode and the gaming mini-player first';
    if (open) open.close();
    play(true);
    return 'fire-unlock: playing (preview)';
  };

  // The button in Settings > Badges. A preview, so it never uses up the real one.
  function replay() {
    if (gaming()) { app.toast('Close the floating player to replay this', 'info'); return; }
    if (!open) play(true);
  }

  // The phone's Back button: first to the end, then out.
  const back = () => { if (open) { open.skip(); return true; } return false; };

  window.SoulleakHellwakeRite = { attach(adapter) { app = adapter; }, check, replay, back };
})();

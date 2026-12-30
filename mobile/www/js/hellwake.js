// From the desktop app (src/renderer/hellwake.js), with small changes for the phone.
// Hellwake, the top rank (150 h): its badge.
//   SoulleakHellwake.badge({ locked })  -> HTML string. Still, one flat drawing: small sizes, the rank strip, the locked badge.
//   SoulleakHellwake.hero(box)          -> puts the living badge (120 px and up) in `box`; returns { play, destroy }.
// The living badge runs on one requestAnimationFrame loop and no timers. It stops, and the eye rests open, while hidden,
// off screen, in Performance mode, with the gaming mini-player open, or with reduced motion on.
(function () {
  'use strict';

  // The fire. Change this one word to 'helheim-frost' for the icy version.
  const FLAME = 'blood-ember';
  const FLAMES = {
    'blood-ember': { deep: '#4a050b', hot: '#ff3b1f', core: '#ffd4b8', smoke: '#4a2c30', ash: '#7a5a56' },
    'helheim-frost': { deep: '#06302f', hot: '#1ca39c', core: '#c9fff6', smoke: '#2a4144', ash: '#6b8583' }
  };

  const LIVE = { plane: ['#f7a08b', '#ffe2d2', '#d27f6e', '#a84536'], lid: ['#f08a76', '#b23a2e'], lip: '#5c0a17', line: '#ff7a66', rim: '#ff8f7a', moon: '#fff1e6', red: '#b01c2f', deep: '#33050f', white: ['#3a0b14', '#12040a'], iris: ['#ff8a4a', '#d3221c', '#3a0410'], pupil: '#080103', disc: '#14060a', horn: ['#fff4ea', '#ff6a55'] };
  const GREY = { plane: ['#25232e', '#2f2d39', '#201e28', '#191820'], lid: ['#201e28', '#16151c'], lip: '#0f0e13', line: '#3a3746', rim: '#3a3746', moon: '#3a3746', red: '#2a2834', deep: '#121118', white: ['#0c0d11', '#0c0d11'], iris: ['#2f2c3a', '#2f2c3a', '#121118'], pupil: '#0c0d11', disc: '#0c0d11', horn: ['#2a2834', '#121118'] };

  // Every drawing gets its own gradient ids, so badges on one page can never borrow each other's.
  let seq = 0;
  const newId = () => `vmp${++seq}-`;
  const lin = (id, a, b) => `<linearGradient id="${id}" x1="0.15" y1="0" x2="0.7" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  const svg = (cls, body, defs) => `<svg class="vmp-l ${cls}" viewBox="0 0 64 64" aria-hidden="true">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;

  // ---------- the drawing ----------

  const MOONS = [...Array(8)].map((_, i) => { const a = (i * 45 - 90) * Math.PI / 180; return [32 + 29 * Math.cos(a), 33 + 29 * Math.sin(a)]; }); // from the top, clockwise
  const RAYS = ['M13.5 21.5 7.5 15 17.5 18.5Z', 'M20.5 17 16 7.5 25 14Z', 'M43.5 17 48 7.5 39 14Z', 'M50.5 21.5 56.5 15 46.5 18.5Z']; // left to right
  const CRESCENT = 'M26 5A6.3 6.3 0 1 0 38 5A6.5 5.2 0 0 1 26 5Z';

  function ring(c) { // full moon at the top, fading to new at the bottom and back
    const r = 2.3;
    return `<circle cx="32" cy="33" r="29" fill="none" stroke="${c.line}" stroke-opacity="0.45" stroke-width="0.8"/>` + MOONS.map(([x, y], i) => {
      const lit = [1, 0.45, 0, -0.45, -1, -0.45, 0, 0.45][i];
      const right = i <= 4 ? 0 : 1;
      const part = lit === 1 ? `<circle cx="${x}" cy="${y}" r="${r}" fill="${c.moon}"/>`
        : lit === -1 ? '' : `<path d="M${x} ${y - r}A${r} ${r} 0 0 ${right} ${x} ${y + r}A${Math.abs(lit) * r} ${r} 0 0 ${(lit > 0) === (right === 1) ? 1 : 0} ${x} ${y - r}Z" fill="${c.moon}"/>`;
      return `<circle cx="${x}" cy="${y}" r="${r}" fill="${c.disc}" stroke="${c.rim}" stroke-width="0.7"/>${part}`;
    }).join('');
  }
  const crown = (c, u) => `<path d="${RAYS.join('')}${CRESCENT}" fill="url(#${u}h)"/>`;
  const sclera = (u) => `<path d="M7 33.5 18 25 32 22 46 25 57 33.5 46 43 32 47 18 43Z" fill="url(#${u}w)"/>`;
  const FIBRES = [...Array(30)].map((_, i) => { const a = i * Math.PI / 15; const r = 4.4 + (i * 7 % 5) * 0.35; const R = 6.4 + (i * 11 % 4) * 0.35; return `M${(32 + r * Math.cos(a)).toFixed(2)} ${(34 + r * Math.sin(a)).toFixed(2)}L${(32 + R * Math.cos(a)).toFixed(2)} ${(34 + R * Math.sin(a)).toFixed(2)}`; }).join('');
  const iris = (c, u, live) => `<circle cx="32" cy="34" r="8.1" fill="url(#${u}i)" stroke="${c.pupil}" stroke-width="0.8"/>${live ? `<path d="${FIBRES}" stroke="#ffab78" stroke-opacity="0.32" stroke-width="0.28"/>` : ''}`;
  const PUPIL = 'M32 26.9C32.7 30.4 35.3 33.6 35.3 36.9A3.3 3.5 0 0 1 28.7 36.9C28.7 33.6 31.3 30.4 32 26.9Z';
  const pupil = (c, live) => `<path d="${PUPIL}" fill="${c.pupil}"${live ? ' stroke="#ffb070" stroke-opacity="0.75" stroke-width="0.45"' : ''}/>`;
  const GLINT = '<path d="M35.2 28.6A6.4 6.4 0 0 1 38.1 32.2A8.6 8.6 0 0 0 35.2 28.6Z" fill="#ffe2d2" stroke="#ffe2d2" stroke-width="0.5" stroke-linejoin="round" opacity="0.72"/>';
  const under = (c, u) => `<path d="M7 33.5 18 45.5 32 50.5 46 45.5 57 33.5 45.5 40.5 32 44 18.5 40.5Z" fill="url(#${u}d)"/>
    <path d="M7 33.5 18 45.5 32 50.5 46 45.5 57 33.5" fill="none" stroke="${c.line}" stroke-width="1" stroke-linejoin="round"/>
    <path d="M21 52 32 56 43 52" fill="none" stroke="${c.line}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  // Four cut planes and, along their lower edge, the crease: one dark bevel that follows the contour.
  const brow = (c) => `<path d="M7 33.5 18 20.5 32 15.5 46 20.5 57 33.5 46 26.8 32 24.4 18 26.8Z" fill="${c.plane[2]}"/>
    <path d="M7 33.5 18 20.5 18 26.8Z" fill="${c.plane[0]}"/><path d="M18 20.5 32 15.5 32 24.4 18 26.8Z" fill="${c.plane[1]}"/><path d="M46 20.5 57 33.5 46 26.8Z" fill="${c.plane[3]}"/>
    <path d="M7 33.5 18 25.3 32 22.8 46 25.3 57 33.5 46 27 32 24.6 18 27Z" fill="${c.lip}"/>`;
  const drawingGrads = (c, u) => lin(`${u}h`, ...c.horn) + lin(`${u}w`, ...c.white);
  const irisGrad = (c, u) => `<radialGradient id="${u}i" cx="0.5" cy="0.6" r="0.58"><stop offset="0.25" stop-color="${c.iris[0]}"/><stop offset="0.6" stop-color="${c.iris[1]}"/><stop offset="1" stop-color="${c.iris[2]}"/></radialGradient>`;
  // Dark towards the edges of the socket, so the eye sits deep under the brow.
  const DEPTH = '<path d="M7 33.5 18 24 32 21 46 24 57 33.5 46 44 32 48 18 44Z" fill="url(#SOCKET)"/>';
  const depthGrad = (id) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(32 35) scale(24 11.5)"><stop offset="0.45" stop-color="#050103" stop-opacity="0"/><stop offset="0.8" stop-color="#050103" stop-opacity="0.62"/><stop offset="1" stop-color="#050103" stop-opacity="0.95"/></radialGradient>`;
  const LOCK = '<circle cx="32" cy="35" r="11" fill="#0b0a10" opacity="0.85"/><path d="M28 34v-3a4 4 0 0 1 8 0v3" fill="none" stroke="#8c86a0" stroke-width="2.4"/><rect x="25.5" y="33.5" width="13" height="9.5" rx="2" fill="#8c86a0"/>';

  // ---------- the lids ----------

  // The lid edges from corner to corner, at rest (0) and shut (1); below 0 the lid is pulled up. The corners never move and
  // nothing is squashed. Shut, both edges meet in a pointed slit and overlap, so nothing behind them can show.
  const EDGE = {
    upper: [[7, 33.5, 33.5], [18, 28.4, 38.3], [32, 26.8, 41.5], [46, 28.4, 38.3], [57, 33.5, 33.5]],
    lower: [[7, 33.5, 33.5], [18.5, 40.9, 37.2], [32, 44.4, 40.3], [45.5, 40.9, 37.2], [57, 33.5, 33.5]]
  };
  const edge = (lid, p, down = 0) => EDGE[lid].map(([x, open, shut], i) => `${x} ${(open + (shut - open) * p + (i % 4 ? down : 0)).toFixed(2)}`);
  const LIDS = {
    cast: (p) => `M${edge('upper', p).join('L')}L${edge('upper', p, 2.6).reverse().join('L')}Z`,
    lower: (p) => `M${edge('lower', Math.max(0, p)).join('L')}L57 50L7 50Z`,
    upper: (p) => `M${edge('upper', p).join('L')}L57 20L7 20Z`,
    shade: (p) => `M${edge('upper', p).slice(2).join('L')}L57 20L32 20Z`,
    lip: (p) => `M${edge('upper', p).join('L')}`
  };
  const lids = (c, u) => `<path data-lid="cast" d="${LIDS.cast(0)}" fill="#050103" opacity="0.55"/><path data-lid="lower" d="${LIDS.lower(0)}" fill="url(#${u}d)"/><path data-lid="upper" d="${LIDS.upper(0)}" fill="${c.lid[0]}"/><path data-lid="shade" d="${LIDS.shade(0)}" fill="${c.lid[1]}"/><path data-lid="lip" d="${LIDS.lip(0)}" fill="none" stroke="${c.lip}" stroke-width="0.9" stroke-linejoin="round"/>`;

  function badge({ locked = false } = {}) {
    const c = locked ? GREY : LIVE;
    const u = newId();
    return `<span class="ob-emblem vmp${locked ? ' is-locked' : ''}" data-rank="hellwake">${locked ? '' : '<i class="vmp-aura"></i>'}${
      svg('', ring(c) + crown(c, u) + `<g clip-path="url(#${u}c)">` + sclera(u) + iris(c, u) + pupil(c) + (locked ? '' : GLINT) + lids(c, u) + '</g>' + under(c, u) + brow(c) + (locked ? LOCK : ''),
        drawingGrads(c, u) + irisGrad(c, u) + lin(`${u}d`, c.red, c.deep) + `<clipPath id="${u}c"><path d="M7 33.5 18 26 32 23.5 46 26 57 33.5 45.5 41.7 32 45.4 18.5 41.7Z"/></clipPath>`)}</span>`;
  }

  function living() {
    const c = LIVE;
    const u = newId();
    const at = ([x, y]) => `left:${(x / 0.64).toFixed(2)}%;top:${(y / 0.64).toFixed(2)}%`;
    return `<span class="ob-emblem vmp vmp-hero" data-rank="hellwake"><i class="vmp-aura"></i><canvas class="vmp-fire" width="${GRID}" height="${GRID}"></canvas><i class="vmp-hollow"></i>
      ${svg('', ring(c) + crown(c, u) + sclera(u), drawingGrads(c, u))}
      ${MOONS.map((m) => `<i class="vmp-moon" style="${at(m)}"></i>`).join('')}${RAYS.map((d) => svg('vmp-ray', `<path d="${d}" fill="#fff4ea"/>`)).join('')}
      <span class="vmp-eye"><span class="vmp-gaze">${svg('', iris(c, u, true), irisGrad(c, u))}<i class="vmp-heat"></i>${svg('vmp-pupil', pupil(c, true))}</span>${svg('vmp-glint', GLINT)}
        ${svg('', DEPTH.replace('SOCKET', `${u}s`), depthGrad(`${u}s`))}${svg('', lids(c, u), lin(`${u}d`, c.red, c.deep))}</span>
      ${svg('', under(c, `${u}b`) + brow(c), lin(`${u}bd`, c.red, c.deep))}
      <canvas class="vmp-embers"></canvas></span>`;
  }

  // ---------- the fire ----------

  // Both canvases cover FIELD x FIELD drawing units around the badge: 41 above the ring, 21 below, 28 to each side.
  const FIELD = 120;
  const LEFT = -28;
  const TOP = -37;
  const GRID = 216; // the back fire is worked out on this coarse grid and scaled up by the browser: soft flames, little work
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const rnd = (a, b) => a + Math.random() * (b - a);

  let noise = null; // 256 x 256, four octaves, seamless at the edges
  function makeNoise() {
    noise = new Float32Array(65536);
    let lo = 9;
    let hi = -9;
    for (let cells = 8, amp = 1; cells <= 64; cells *= 2, amp /= 2) {
      const v = Float32Array.from({ length: cells * cells }, Math.random);
      const step = 256 / cells;
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        const gx = x / step; const gy = y / step; const x0 = gx | 0; const y0 = gy | 0;
        const fx = smooth(0, 1, gx - x0); const fy = smooth(0, 1, gy - y0);
        const x1 = (x0 + 1) % cells; const y1 = ((y0 + 1) % cells) * cells; const r = y0 * cells;
        noise[y * 256 + x] += amp * ((v[r + x0] * (1 - fx) + v[r + x1] * fx) * (1 - fy) + (v[y1 + x0] * (1 - fx) + v[y1 + x1] * fx) * fy);
      }
    }
    for (const n of noise) { if (n < lo) lo = n; if (n > hi) hi = n; }
    for (let i = 0; i < noise.length; i++) noise[i] = (noise[i] - lo) / (hi - lo);
  }
  function N(x, y) {
    const x0 = Math.floor(x); const y0 = Math.floor(y); const fx = x - x0; const fy = y - y0;
    const a = (y0 & 255) << 8; const b = ((y0 + 1) & 255) << 8; const c = x0 & 255; const d = (x0 + 1) & 255;
    return (noise[a + c] * (1 - fx) + noise[a + d] * fx) * (1 - fy) + (noise[b + c] * (1 - fx) + noise[b + d] * fx) * fy;
  }

  // Everything about a grid point that never changes: worked out once.
  let cells = null;
  function makeCells() {
    cells = [];
    const bump = (x, at, w) => Math.exp(-(((x - at) / w) ** 2));
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const x = LEFT + (i + 0.5) * FIELD / GRID - 32;
      const y = 33 - (TOP + (j + 0.5) * FIELD / GRID); // up is positive
      const ax = Math.abs(x);
      const rho = Math.hypot(x, y);
      const frame = smooth(0, 9, Math.min(x - LEFT + 32, LEFT + FIELD - 32 - x, 33 - TOP - y, y - 33 + TOP + FIELD));
      const h = y - (ax < 29.5 ? Math.sqrt(870.25 - x * x) : -7); // above the ring's edge
      const side = (ax < 29.5 ? 1 : Math.exp(-(((ax - 29.5) / 4.5) ** 2))) * smooth(-9, 5, y); // thins out down the flanks instead of ending in a cut
      const tall = 9 + 13 * bump(x, 0, 7) + 11 * bump(ax, 13, 5) + 9 * bump(ax, 23, 5) + 10 * bump(ax, 30, 4);
      const inside = h < 0 ? smooth(-9, 0, h) : 1;
      const mist = smooth(27, 34, rho) * (1 - smooth(40, 57, rho)) * smooth(-46, -24, y);
      if (frame > 0 && ((side * inside > 0.02 && h < 44) || mist > 0.02)) cells.push([j * GRID + i, x, y, h, tall, frame * side * inside, mist * frame, Math.atan2(x, y) * 256 / Math.PI, rho]);
    }
    cells = Float32Array.from(cells.flat());
  }

  function makeRamp(f) { // heat 0..255 -> colour and strength
    const stops = [[0, hex(f.deep), 0], [0.3, hex(f.deep), 0.6], [0.66, hex(f.hot), 0.95], [1, hex(f.core), 1]];
    const ramp = new Float32Array(1024);
    for (let i = 0; i < 256; i++) {
      const v = i / 255;
      const k = v < 0.3 ? 0 : v < 0.66 ? 1 : 2;
      const [a, ca, aa] = stops[k]; const [b, cb, ab] = stops[k + 1]; const t = (v - a) / (b - a);
      for (let n = 0; n < 3; n++) ramp[i * 4 + n] = ca[n] + (cb[n] - ca[n]) * t;
      ramp[i * 4 + 3] = aa + (ab - aa) * t;
    }
    return ramp;
  }

  function drawFire(ctx, img, ramp, smoke, t, surge) {
    const px = img.data;
    const lift = 1 + surge * 0.75;
    for (let k = 0; k < cells.length; k += 9) {
      const x = cells[k + 1]; const y = cells[k + 2]; const h = cells[k + 3]; const fire = cells[k + 5]; const mist = cells[k + 6];
      let heat = 0;
      if (fire > 0.02) {
        const up = h > 0 ? h : 0;
        const bend = (N(x * 2.2 + 40, y * 2.4 - t * 34) - 0.5) * (3 + up * 0.75); // the higher, the more it curls
        const tongue = N((x + bend) * 5.2, y * 1.7 - t * 62);
        const lick = N((x + bend) * 9 + 90, y * 4.2 - t * 105);
        const reach = cells[k + 4] * lift * (0.4 + 1.7 * tongue * tongue);
        const body = 1 - up / (reach + 0.5);
        if (body > 0) heat = clamp((Math.sqrt(body) * (0.35 + 0.85 * tongue) + (lick - 0.55) * 0.75) * fire * (0.92 + surge * 0.35), 0, 1);
      }
      let haze = 0;
      if (mist > 0.02) {
        const rho = cells[k + 8];
        haze = smooth(0.46, 0.8, N(cells[k + 7] + rho * 1.5 + t * 5, rho * 2.6 - t * 9) * 0.7 + N(x * 3 - t * 4, y * 3 - t * 14) * 0.35) * mist * 0.62;
      }
      const r = (heat * 255 | 0) * 4;
      const a = ramp[r + 3];
      const all = a + haze * (1 - a);
      const p = cells[k] * 4;
      const s = all > 0 ? haze * (1 - a) / all : 0;
      px[p] = ramp[r] * (1 - s) + smoke[0] * s;
      px[p + 1] = ramp[r + 1] * (1 - s) + smoke[1] * s;
      px[p + 2] = ramp[r + 2] * (1 - s) + smoke[2] * s;
      px[p + 3] = all * 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  function stamps(f) { // soft shapes drawn once, then only copied
    const make = (paint) => { const c = document.createElement('canvas'); c.width = c.height = 48; paint(c.getContext('2d')); return c; };
    const glow = make((g) => {
      const r = g.createRadialGradient(24, 24, 0, 24, 24, 24);
      const [a, b] = [hex(f.hot), hex(f.core)];
      r.addColorStop(0, `rgba(${b},1)`); r.addColorStop(0.16, `rgba(${b},0.9)`); r.addColorStop(0.34, `rgba(${a},0.55)`); r.addColorStop(1, `rgba(${a},0)`);
      g.fillStyle = r; g.fillRect(0, 0, 48, 48);
    });
    const ash = make((g) => { g.fillStyle = f.ash; g.beginPath(); [[8, 20], [22, 9], [40, 16], [36, 30], [24, 38], [13, 33]].forEach(([x, y]) => g.lineTo(x, y)); g.fill(); });
    return { glow, ash };
  }

  // ---------- the living eye ----------

  // How far the eye may travel, in drawing units. The opening is 50 wide and 18 tall: 14% of its width, 12% of its height.
  const REACH_X = 7;
  const REACH_Y = 2.2;
  const LOOKS = [[-1, 0.1], [1, 0.1], [-0.95, -0.7], [0.95, -0.7], [0, -1], [-0.8, 0.9], [0.8, 0.9], [0.1, 1], [-0.55, 0], [0.55, 0]];

  const EASE = { in: (u) => u * u, out: (u) => 1 - (1 - u) ** 3, both: (u) => u * u * (3 - 2 * u) };
  // [milliseconds to get there, how shut, easing]
  const single = () => [[rnd(70, 95), 1, 'in'], [rnd(35, 55), 1, 'in'], [rnd(140, 190), 0, 'out']];
  const BLINKS = {
    blink: single,
    double: () => [...single(), [rnd(70, 160), 0, 'in'], ...single()],
    sleep: () => [[1, 1, 'in'], [6e4, 1, 'in']],
    wake: () => [[1, 1, 'in'], [330, 1, 'in'], [95, 0, 'out']],
    squint: () => [[130, 0.42, 'out'], [rnd(700, 1300), 0.46, 'both'], [260, 0, 'both']],
    drowsy: () => [[620, 0.5, 'both'], [rnd(380, 560), 0.56, 'both'], [280, 1, 'in'], [rnd(180, 220), 1, 'in'], [640, 0, 'both']]
  };

  const homes = new WeakMap(); // one living badge per box, so drawing into it again can never leave a second loop behind

  function hero(box) {
    if (homes.has(box)) homes.get(box).destroy();
    if (!noise) makeNoise();
    if (!cells) makeCells();
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const mini = document.getElementById('btn-ob-miniplayer');
    let el = null;
    let parts = null;
    let onScreen = false;
    let raf = 0;
    let flame = null;
    let s = null; // everything that moves

    function setFlame(name) {
      const f = FLAMES[name];
      flame = { ramp: makeRamp(f), smoke: hex(f.smoke), hot: f.hot, ...stamps(f) };
      el.style.setProperty('--vmp-hot', f.hot);
      el.style.setProperty('--vmp-core', f.core);
    }

    function show(locked) {
      box.innerHTML = locked ? badge({ locked: true }) : living();
      el = box.firstElementChild;
      parts = null;
      sizer.disconnect();
      if (locked) return;
      const all = (q) => [...el.querySelectorAll(q)];
      const [fire, embers] = all('canvas');
      parts = { fire: fire.getContext('2d'), embers: embers.getContext('2d'), gaze: all('.vmp-gaze')[0], glint: all('.vmp-glint')[0], pupil: all('.vmp-pupil')[0], heat: all('.vmp-heat')[0], moons: all('.vmp-moon'), rays: all('.vmp-ray'), lids: all('[data-lid]') };
      parts.img = parts.fire.createImageData(GRID, GRID);
      setFlame(FLAME);
      sizer.observe(el);
      el.addEventListener('click', () => { if (raf && s.surge < 0.5) { blink('blink'); burst(); } }); // fast clicks do not pile up
    }

    const sizer = new ResizeObserver(() => {
      if (!parts) return;
      const size = Math.round(el.clientWidth * FIELD / 64 * Math.min(2, devicePixelRatio || 1));
      if (parts.embers.canvas.width !== size) parts.embers.canvas.width = parts.embers.canvas.height = size;
    });

    const mayLive = () => !!parts && onScreen && !document.hidden && !calm.matches
      && !document.documentElement.classList.contains('force-reduced-motion')
      && (!document.body.classList.contains('hellwake-rite') || !!box.closest('.vr')) // during the unlock only the badge on stage lives
      && !document.body.classList.contains('perf') && !(mini && mini.classList.contains('active'));

    // ----- eye -----

    const blink = (kind) => { if (s.asleep && kind !== 'wake') return; s.asleep = kind === 'sleep'; s.blink = { from: s.now, steps: BLINKS[kind]() }; };
    const burst = () => { s.surge = 1; s.wave = s.now; spawn(26, true); };

    function look(x, y, ms, hold) { s.move = { x0: s.x, y0: s.y, x: x * REACH_X, y: y * REACH_Y, from: s.now, ms }; s.until = s.now + ms + hold; }
    function lockOn() { s.lock = s.now + 2000; look(0, 0, 60, 2000); burst(); }
    function wander() {
      if (s.now < s.frenzy) { look(rnd(-1, 1), rnd(-1, 1), rnd(45, 60), rnd(90, 240)); return; }
      if (s.frenzy) { s.frenzy = 0; lockOn(); return; }
      const r = Math.random();
      if (r < 0.15) { lockOn(); return; }
      if (r < 0.27) { const side = s.x > 0 ? -1 : 1; look(side, 0.15, rnd(1100, 1700), rnd(500, 900)); return; } // slow stalking sweep
      let to;
      do to = LOOKS[Math.random() * LOOKS.length | 0]; while (Math.hypot(to[0] * REACH_X - s.x, to[1] * REACH_Y - s.y) < 2.5);
      look(to[0], to[1], rnd(45, 80), rnd(600, 2000));
    }

    function moveEye(dt) {
      const p = s.pointer;
      const locked = s.now < s.lock;
      if (p && s.now - p.at > 2500) { s.pointer = null; s.until = 0; }
      if (s.pointer && !locked && !s.frenzy) {
        if (s.now - s.measured > 250) { s.rect = el.getBoundingClientRect(); s.measured = s.now; }
        let dx = (p.x - s.rect.left - s.rect.width / 2) / (s.rect.width * 0.8);
        let dy = (p.y - s.rect.top - s.rect.height / 2) / (s.rect.height * 0.8);
        const far = Math.max(1, Math.hypot(dx, dy)); dx /= far; dy /= far;
        const k = 1 - Math.exp(-dt / 70);
        s.x += (dx * REACH_X - s.x) * k;
        s.y += (dy * REACH_Y - s.y) * k;
        s.move = null;
      } else {
        if (s.now > s.until) wander();
        const m = s.move;
        if (m) { const u = clamp((s.now - m.from) / m.ms, 0, 1); const e = m.ms > 200 ? EASE.both(u) : EASE.out(u); s.x = m.x0 + (m.x - m.x0) * e; s.y = m.y0 + (m.y - m.y0) * e; }
      }
      if (s.now > s.nextTremor) { s.nextTremor = s.now + rnd(60, 220); s.tx = rnd(-0.16, 0.16); s.ty = rnd(-0.12, 0.12); }

      // Lids: follow the gaze, squint when locked on, blink over the top.
      const ease = 1 - Math.exp(-dt / 60);
      const rest = (s.y < 0 ? 0.17 : 0.13) * s.y / REACH_Y + (locked ? 0.27 : 0);
      s.lid += (rest - s.lid) * ease;
      let shut = s.lid;
      if (s.blink) {
        let t = s.now - s.blink.from; let was = 0; let v = null;
        for (const [ms, to, how] of s.blink.steps) { if (t < ms) { v = was + (to - was) * EASE[how](Math.max(0, t) / ms); break; } t -= ms; was = to; }
        if (v === null) { s.blink = null; s.nextBlink = s.now + rnd(2800, 7500); } else shut = s.lid + (1 - s.lid) * v;
      } else if (s.now > s.nextBlink) {
        const r = Math.random();
        blink(r < 0.5 ? 'blink' : r < 0.72 ? 'double' : r < 0.87 ? 'squint' : 'drowsy');
      }
      if (Math.abs(shut - s.shut) > 0.002) { s.shut = shut; parts.lids.forEach((n) => n.setAttribute('d', LIDS[n.dataset.lid](shut))); }

      // Pupil: breathes slowly, snaps narrow when locked on.
      const wide = locked ? 0.5 : 0.92 + 0.13 * Math.sin(s.now / 1900) - s.surge * 0.2;
      s.wide += (wide - s.wide) * (1 - Math.exp(-dt / (locked ? 35 : 260)));
      const x = clamp(s.x + s.tx, -REACH_X, REACH_X) / 0.64;
      const y = clamp(s.y + s.ty, -REACH_Y, REACH_Y) / 0.64;
      parts.gaze.style.transform = `translate(${x.toFixed(2)}%, ${y.toFixed(2)}%)`;
      parts.glint.style.transform = `translate(${(x * 0.72).toFixed(2)}%, ${(y * 0.72).toFixed(2)}%)`; // the light stays put, so its reflection lags
      parts.pupil.style.transform = `scale(${s.wide.toFixed(3)}, ${(1 + (1 - s.wide) * 0.12).toFixed(3)})`;
      parts.heat.style.opacity = (0.14 + 0.08 * Math.sin(s.now / 830) + s.surge * 0.7).toFixed(2);
    }

    function moveRing() {
      const hand = (s.now / 1100) % 8; // the burn goes round the eight moons in about 9 s
      const flick = (i) => 0.75 + 0.25 * Math.sin(s.now / 47 + i * 9) * Math.sin(s.now / 113 + i * 5);
      parts.moons.forEach((n, i) => {
        const behind = (hand - i + 8) % 8;
        const seen = Math.max(0, ((MOONS[i][0] - 32) * s.x / REACH_X + (MOONS[i][1] - 33) * s.y / REACH_Y * 0.6) / 29 - 0.35);
        n.style.opacity = clamp((Math.exp(-behind * 0.9) + seen * 1.5 + s.surge * 0.8 + s.burn * 1.3) * flick(i), 0, 1).toFixed(2);
      });
      parts.rays.forEach((n, i) => { n.style.opacity = clamp((0.12 + s.surge * 0.8 + s.burn + 0.18 * Math.sin(s.now / 640 + i * 1.3)) * flick(i + 8), 0, 0.9).toFixed(2); });
    }

    // ----- embers and ash -----

    function spawn(count, hard) {
      for (let n = 0; n < count && s.bits.length < 110; n++) {
        const a = (hard ? rnd(-1.9, 1.9) : rnd(-1.75, 1.75)); // from the top of the ring round both flanks
        const depth = Math.random();
        const ash = !hard && Math.random() < 0.24;
        const r = 28 + rnd(0, 5);
        const push = hard ? rnd(9, 26) : rnd(1, 5);
        s.bits.push({ ash, x: 32 + r * Math.sin(a), y: 33 - r * Math.cos(a), vx: Math.sin(a) * push, vy: -Math.cos(a) * push * 0.6 - rnd(4, 11) * (ash ? 0.5 : 1), age: 0, life: ash ? rnd(2.6, 4.6) : rnd(0.9, 2.6), size: (ash ? 0.7 : 0.55) + depth * (ash ? 1 : 1.15), glow: 0.45 + depth * 0.55, seed: Math.random() * 99, spin: rnd(-2, 2) });
      }
    }

    function drawEmbers(dt) {
      const g = parts.embers;
      const k = g.canvas.width / FIELD;
      const t = s.now / 1000;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, g.canvas.width, g.canvas.height);
      s.owed += dt / 1000 * (22 + s.surge * 50);
      spawn(s.owed | 0); s.owed %= 1;
      s.bits = s.bits.filter((b) => {
        b.age += dt / 1000;
        if (b.age > b.life) return false;
        const sway = b.ash ? 5 : 11;
        b.vx += (Math.sin(b.y * 0.32 + t * 2.1 + b.seed) + Math.sin(b.y * 0.13 - t * 1.3 + b.seed * 2)) * sway * dt / 1000;
        b.vy -= (b.ash ? 2.2 : 9) * dt / 1000;
        b.x += b.vx * dt / 1000;
        b.y += b.vy * dt / 1000;
        const u = b.age / b.life;
        const overEye = 1 - Math.hypot((b.x - 32) / 27, (b.y - 34) / 17); // nothing passes in front of the eye
        const edge = smooth(4, 12, Math.min(b.x - LEFT, LEFT + FIELD - b.x, b.y - TOP, TOP + FIELD - b.y));
        const alpha = Math.min(1, u * 8) * (1 - u) ** 0.8 * b.glow * edge * (overEye > 0 ? 0 : 1) * (b.ash ? 0.8 : 0.8 + 0.2 * Math.sin(t * 31 + b.seed));
        if (alpha < 0.01) return true;
        const angle = b.ash ? b.seed + t * b.spin : Math.atan2(b.vy, b.vx);
        const long = b.ash ? 1 : 1 + Math.min(3.2, Math.hypot(b.vx, b.vy) * 0.13); // fast ones stretch into streaks
        const w = b.size * (b.ash ? 1 : 2.1 * (1 - u * 0.5)) * k;
        g.setTransform(Math.cos(angle) * w * long, Math.sin(angle) * w * long, -Math.sin(angle) * w, Math.cos(angle) * w, (b.x - LEFT) * k, (b.y - TOP) * k);
        g.globalCompositeOperation = b.ash ? 'source-over' : 'lighter';
        g.globalAlpha = alpha;
        g.drawImage(b.ash ? flame.ash : flame.glow, -0.5, -0.5, 1, 1);
        return true;
      });
      const w = (s.now - s.wave) / 700;
      if (w < 1) {
        g.setTransform(k, 0, 0, k, -LEFT * k, -TOP * k);
        g.globalCompositeOperation = 'lighter';
        g.strokeStyle = flame.hot;
        [[2.2, 0.16], [0.5, 0.6]].forEach(([width, a]) => { g.globalAlpha = a * (1 - w) ** 2; g.lineWidth = width; g.beginPath(); g.arc(32, 33, 29 + EASE.out(w) * 15, 0, 7); g.stroke(); });
      }
      g.globalAlpha = 1;
    }

    // ----- start and stop -----

    function frame(now) {
      raf = 0;
      if (!box.isConnected) { destroy(); return; }
      const dt = clamp(now - (s.now || now), 0, 50);
      s.now = now;
      s.surge *= Math.exp(-dt / 620);
      s.burn *= Math.exp(-dt / 1500);
      if (now < s.lock) s.surge = Math.max(s.surge, 0.45);
      moveEye(dt);
      moveRing();
      drawEmbers(dt);
      if (now - s.fireAt >= 32) { s.fireAt = now; s.fireTime += Math.min(0.1, (now - (s.firePrev || now)) / 1000) * (1 + s.surge * 0.5); s.firePrev = now; drawFire(parts.fire, parts.img, flame.ramp, flame.smoke, s.fireTime, s.surge); }
      raf = requestAnimationFrame(frame);
    }

    const onPointer = (e) => { s.pointer = { x: e.clientX, y: e.clientY, at: s.now }; };

    function start() {
      const now = performance.now();
      s = { now, x: 0, y: 0, tx: 0, ty: 0, wide: 1, lid: 0, shut: 0, surge: 0, burn: 0, lock: 0, frenzy: 0, until: now + 500, nextTremor: 0, nextBlink: now + rnd(1500, 4000), wave: -1e9, bits: [], owed: 0, fireAt: 0, fireTime: rnd(0, 90), measured: -1e9 };
      el.classList.add('is-live');
      window.addEventListener('pointermove', onPointer, { passive: true });
      raf = requestAnimationFrame(frame);
    }
    function stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener('pointermove', onPointer);
      if (!parts) return;
      el.classList.remove('is-live');
      [parts.gaze, parts.glint, parts.pupil].forEach((n) => { n.style.transform = ''; });
      [parts.heat, ...parts.moons, ...parts.rays].forEach((n) => { n.style.opacity = ''; });
      parts.lids.forEach((n) => n.setAttribute('d', LIDS[n.dataset.lid](0)));
      [parts.fire, parts.embers].forEach((g) => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, g.canvas.width, g.canvas.height); });
    }
    function update() {
      if (!box.isConnected) { destroy(); return; }
      const next = mayLive();
      if (next && !raf) start();
      else if (!next && raf) stop();
    }

    const io = new IntersectionObserver((e) => { onScreen = e[e.length - 1].isIntersecting; update(); });
    const mo = new MutationObserver(update);
    function destroy() {
      stop();
      [io, mo, sizer].forEach((o) => o.disconnect());
      document.removeEventListener('visibilitychange', update);
      calm.removeEventListener('change', update);
      homes.delete(box);
      if (window.__soulleakHellwakeTest === play) delete window.__soulleakHellwakeTest;
    }

    // Console only.
    const PLAY = {
      wander: () => { s.pointer = null; s.lock = 0; const side = s.x > 0 ? -1 : 1; look(side, rnd(-0.6, 0.6), 60, 1500); },
      lockon: () => { s.pointer = null; lockOn(); },
      surge: burst,
      rise: () => { s.until = 0; s.lock = 0; s.frenzy = s.now + 1500; blink('wake'); burst(); }, // the lid snaps open, the eye searches, then finds you
      ignite: () => { s.burn = 1; burst(); },
      frost: () => setFlame('helheim-frost'),
      blood: () => setFlame('blood-ember')
    };
    Object.keys(BLINKS).forEach((k) => { PLAY[k] = () => blink(k); });
    function play(mode) {
      if (mode === 'locked' || mode === 'reset') { stop(); show(mode === 'locked'); update(); return mode === 'locked' ? 'locked: fully still' : 'reset'; }
      if (!Object.hasOwn(PLAY, mode)) return `Use ${[...Object.keys(PLAY), 'locked', 'reset'].map((k) => `'${k}'`).join(', ')}`;
      if (!raf) return 'The badge is still right now: locked, hidden, off screen, Performance mode, mini-player or reduced motion';
      PLAY[mode]();
      return `${mode}: played`;
    }

    const me = { play, destroy };
    homes.set(box, me);
    window.__soulleakHellwakeTest = play;
    show(false);
    io.observe(box);
    [document.body, document.documentElement, mini].filter(Boolean).forEach((n) => mo.observe(n, { attributes: true, attributeFilter: ['class'] }));
    document.addEventListener('visibilitychange', update);
    calm.addEventListener('change', update);
    return me;
  }

  // What the unlock ceremony (hellwake-rite.js) shares: the same noise, colours and soft shapes.
  const kit = () => { if (!noise) makeNoise(); const f = FLAMES[FLAME]; return { N, smooth, clamp, rnd, hex, flame: f, ramp: makeRamp(f), ...stamps(f) }; };

  window.SoulleakHellwake = { badge, hero, kit };
})();

// The ink. A small particle fluid (double-density relaxation, Clavet 2005) that pours out of the header, collides
// with the real shape of the giant word, and is drawn as one glossy surface. No library.
window.createInk = function createInk(canvas, word) {
  'use strict';
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;

  // How the ink behaves in each preset. fall: how fast a stream lets go after a note, g: gravity, flow: how much pours, thick: viscosity, stick: grip on the letters,
  // sway: pushes left and right with the 8D pan, drift: weightless currents, tear: tape glitches.
  const LAWS = {
    original: { fall: 0.14, g: 0.2, flow: 1, thick: 0.12, stick: 0.12 },
    slowed: { fall: 0.05, g: 0.085, flow: 0.55, thick: 0.6, stick: 0.3 },
    nightcore: { fall: 0.24, g: 0.42, flow: 1.7, thick: 0.03, stick: 0.03 },
    '8d': { fall: 0.12, g: 0.13, flow: 1, thick: 0.1, stick: 0.05, sway: 0.34 },
    bathroom: { fall: 0.08, g: 0.09, flow: 0.7, thick: 0.3, stick: 0.25 },
    ethereal: { fall: 0.045, g: 0.018, flow: 0.45, thick: 0.25, stick: 0.05, drift: 0.09 },
    soulbleed: { fall: 0.07, g: 0.12, flow: 1.2, thick: 0.45, stick: 0.42 },
    vhs: { fall: 0.16, g: 0.2, flow: 1, thick: 0.12, stick: 0.12, tear: 1 }
  };
  const MAX = 1000, STREAMS = 7;
  const X = new Float32Array(MAX), Y = new Float32Array(MAX), PX = new Float32Array(MAX), PY = new Float32Array(MAX);
  const VX = new Float32Array(MAX), VY = new Float32Array(MAX), S = new Float32Array(MAX);
  const F = new Uint8Array(MAX); // 1: this drop runs down the face of the letters instead of around them
  const RHO = new Float32Array(MAX), NEAR = new Float32Array(MAX), data = new Float32Array((MAX + 900) * 3);
  const PA = new Uint16Array(60000), PB = new Uint16Array(60000), Q = new Float32Array(60000);
  let n = 0, W = 1, H = 1, R = 24, law = LAWS.original, clock = 0, swell = new Float32Array(STREAMS), owed = new Float32Array(STREAMS), len = new Float32Array(STREAMS);
  const pace = window.InkGL.pace(1, 0.5);
  let thump = 0, busy = 0, ox = 0, oy = 0, solid = null, tint = [0.36, 0.18, 0.84], lost = false;

  // ---- The word as an obstacle: a grid holding the distance to the nearest letter edge (negative inside) ----
  const CELL = 4, PAD = 48;
  function shape() {
    const letters = [...word.querySelectorAll('.l')];
    if (!letters.length || !word.clientWidth) { solid = null; return; }
    const w = Math.ceil((word.clientWidth + PAD * 2) / CELL), h = Math.ceil((word.clientHeight * 1.3 + PAD * 2) / CELL);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }), css = getComputedStyle(word);
    g.scale(1 / CELL, 1 / CELL);
    g.font = `800 ${css.fontSize} ${css.fontFamily}`;
    const m = g.measureText('S'), line = parseFloat(css.lineHeight);
    const base = PAD + (line - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent;
    letters.forEach((l) => g.fillText(l.textContent, PAD + l.offsetLeft, base));
    const a = g.getImageData(0, 0, w, h).data, out = new Float32Array(w * h), inn = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) { const on = a[i * 4 + 3] > 127; out[i] = on ? 0 : 1e4; inn[i] = on ? 1e4 : 0; }
    for (const d of [out, inn]) { // two-pass chamfer distance
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (x) d[i] = Math.min(d[i], d[i - 1] + 1);
        if (y) { d[i] = Math.min(d[i], d[i - w] + 1); if (x) d[i] = Math.min(d[i], d[i - w - 1] + 1.414); if (x < w - 1) d[i] = Math.min(d[i], d[i - w + 1] + 1.414); }
      }
      for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        if (x < w - 1) d[i] = Math.min(d[i], d[i + 1] + 1);
        if (y < h - 1) { d[i] = Math.min(d[i], d[i + w] + 1); if (x) d[i] = Math.min(d[i], d[i + w - 1] + 1.414); if (x < w - 1) d[i] = Math.min(d[i], d[i + w + 1] + 1.414); }
      }
    }
    for (let i = 0; i < w * h; i++) out[i] = (out[i] - inn[i]) * CELL;
    solid = { d: out, w, h };
  }
  function dist(x, y) {
    const gx = (x - ox + PAD) / CELL - 0.5, gy = (y - oy + PAD) / CELL - 0.5, i = Math.floor(gx), j = Math.floor(gy);
    if (i < 0 || j < 0 || i >= solid.w - 1 || j >= solid.h - 1) return 999;
    const fx = gx - i, fy = gy - j, k = j * solid.w + i, d = solid.d;
    return (d[k] * (1 - fx) + d[k + 1] * fx) * (1 - fy) + (d[k + solid.w] * (1 - fx) + d[k + solid.w + 1] * fx) * fy;
  }

  // ---- One 1/60 s step ----
  function add(x, y, vx, vy, front) {
    if (n >= MAX) return;
    X[n] = x; Y[n] = y; VX[n] = vx; VY[n] = vy; S[n] = 1; F[n] = front; n++;
  }
  let heads = new Int32Array(1); const next = new Int32Array(MAX);
  // No two streams alike: where each one is, how thick, how far it reaches.
  const PLACE = [0.06, 0.185, 0.33, 0.47, 0.6, 0.79, 0.94], THICK = [0.95, 1.3, 0.8, 1.15, 0.75, 1.25, 0.9], REACH = [0.5, 0.85, 0.4, 0.7, 0.95, 0.55, 0.75];
  const spot = (s) => PLACE[s] * W;
  // Where a stream hangs at height y: a slow sway, so it never looks like a bar on a chart.
  const hang = (s, y) => spot(s) + Math.sin(y / R * 0.5 + clock * 1.7 + s * 2) * R * 0.22 * Math.min(1, y / (R * 4));
  function step(input) {
    clock += 1 / 60;
    const unit = R / 24, turn = input.turn || 0, snare = input.snare || 0, gap = oy;
    // Beats that come fast each push less, so a frantic song churns the ink instead of shaking it.
    busy = busy * 0.985 + (input.kick || 0);
    const calmer = 1 / (1 + Math.max(0, busy - 1.6) * 0.55), kick = (input.kick || 0) * calmer;
    thump = Math.max(thump * 0.88, thump + (kick - thump) * 0.6);
    for (let s = 0; s < STREAMS; s++) {
      const pour = input.levels ? input.levels[s] : 0, long = gap * REACH[s], to = pour * long, was = len[s];
      swell[s] += (pour - swell[s]) * 0.3;
      // Down at once with the note, back up slowly: the eye reads the start of a movement as the beat.
      len[s] += (to - was) * (to > was ? 0.24 + 0.26 * calmer : law.fall * (0.35 + 0.65 * calmer));
      // A stream that shoots down throws drops off its tip.
      const throwing = len[s] - was;
      owed[s] += law.flow * THICK[s] * (pour * pour * 0.3 + kick * 1.5 + Math.max(0, throwing) / long * 1.5) * Math.min(1, W / (R * 58)); // narrow screens get less, or the word drowns
      if (snare && s % 4 === Math.floor(clock * 7) % 4 && len[s] > R && n < MAX) { add(hang(s, len[s]), len[s] + R * 0.4, (Math.random() - 0.5) * 9 * unit * snare, 1.5 * unit, 1); S[n - 1] = 0.7; }
      while (owed[s] > 1) { owed[s]--; add(hang(s, len[s]) + (Math.random() - 0.5) * R * 0.6, len[s] + R * 0.4, 0, (1.5 + kick * 3) * unit, Math.sin(s * 5 + clock * 0.8) > 0.35 ? 1 : 0); }
    }
    const p = input.pointer, reach = R * 4.2;
    for (let i = 0; i < n; i++) {
      VY[i] += law.g * unit;
      if (law.sway) VX[i] += turn * law.sway * unit;
      if (law.drift) {
        VX[i] += Math.sin(Y[i] * 0.017 + clock * 0.7) * law.drift * unit;
        VY[i] += Math.cos(X[i] * 0.013 + clock * 0.5) * law.drift * unit;
      }
      if (kick && Y[i] > oy - R * 2) { VY[i] -= kick * (3.4 + 1.4 * Math.sin(X[i] / R * 0.35 + clock * 9)) * unit; VX[i] += Math.sin(X[i] / R * 0.6 + clock * 5) * kick * 1.2 * unit; } // the beat lifts the ink in one wave, so it stays liquid
      if (p) {
        const dx = X[i] - p.x, dy = Y[i] - p.y, r = Math.hypot(dx, dy) || 1;
        if (r < reach) { const f = (1 - r / reach) ** 2; VX[i] += (dx / r * 1.3 * unit + p.vx * 0.22) * f; VY[i] += (dy / r * 1.3 * unit + p.vy * 0.22) * f; }
      }
    }
    // Neighbours, from a grid of cells one radius wide.
    const cw = Math.ceil(W / R) + 3, ch = Math.ceil(H / R) + 4;
    if (heads.length < cw * ch) heads = new Int32Array(cw * ch);
    heads.fill(-1);
    let m = 0;
    for (let i = 0; i < n; i++) {
      const cx = Math.min(cw - 2, Math.max(1, Math.floor(X[i] / R) + 1)), cy = Math.min(ch - 2, Math.max(1, Math.floor(Y[i] / R) + 1));
      for (let yy = cy - 1; yy <= cy + 1; yy++) for (let xx = cx - 1; xx <= cx + 1; xx++) {
        for (let j = heads[yy * cw + xx]; j >= 0; j = next[j]) {
          const dx = X[j] - X[i], dy = Y[j] - Y[i], r2 = dx * dx + dy * dy;
          if (r2 < R * R && m < 60000) { PA[m] = i; PB[m] = j; Q[m] = 1 - Math.sqrt(r2) / R; m++; }
        }
      }
      next[i] = heads[cy * cw + cx]; heads[cy * cw + cx] = i;
    }
    for (let k = 0; k < m; k++) { // viscosity: neighbours share their speed
      const i = PA[k], j = PB[k], f = Q[k] * law.thick * 0.5;
      const ax = (VX[j] - VX[i]) * f, ay = (VY[j] - VY[i]) * f;
      VX[i] += ax; VY[i] += ay; VX[j] -= ax; VY[j] -= ay;
    }
    for (let i = 0; i < n; i++) { PX[i] = X[i]; PY[i] = Y[i]; X[i] += VX[i]; Y[i] += VY[i]; RHO[i] = 0; NEAR[i] = 0; }
    for (let k = 0; k < m; k++) {
      const i = PA[k], j = PB[k], r = Math.hypot(X[j] - X[i], Y[j] - Y[i]), q = Math.max(0, 1 - r / R);
      Q[k] = q; RHO[i] += q * q; RHO[j] += q * q; NEAR[i] += q * q * q; NEAR[j] += q * q * q;
    }
    for (let k = 0; k < m; k++) { // pressure pushes crowded ink apart, and pulls loose ink together
      const i = PA[k], j = PB[k], q = Q[k]; if (!q) continue;
      const dx = X[j] - X[i], dy = Y[j] - Y[i], r = Math.hypot(dx, dy) || 0.01;
      const f = ((RHO[i] + RHO[j] - 3.2) * 0.12 * q + (NEAR[i] + NEAR[j]) * 0.6 * q * q) * unit;
      const ax = dx / r * f * 0.5, ay = dy / r * f * 0.5;
      X[i] -= ax; Y[i] -= ay; X[j] += ax; Y[j] += ay;
    }
    const skin = R * 0.3, wet = R * 1.1, top = R * 0.7, low = H - R * 2.6;
    let energy = 0;
    for (let i = n - 1; i >= 0; i--) {
      let grip = 0;
      if (solid) {
        const d = dist(X[i], Y[i]);
        if (F[i]) { if (d < 0) grip = 0.1 + law.stick * 0.35; }
        else if (d < wet) {
          let gx = dist(X[i] + 3, Y[i]) - dist(X[i] - 3, Y[i]), gy = dist(X[i], Y[i] + 3) - dist(X[i], Y[i] - 3);
          const l = Math.hypot(gx, gy) || 1; gx /= l; gy /= l;
          if (d < skin) { const out = Math.min(skin - d, R * 0.6); X[i] += gx * out; Y[i] += gy * out; grip = law.stick; }
          else { X[i] -= gx * 0.16 * unit; Y[i] -= gy * 0.16 * unit; grip = law.stick * 0.35; } // ink clings to what it touches
        }
      }
      const cap = R * 0.55;
      VX[i] = Math.max(-cap, Math.min(cap, (X[i] - PX[i]) * (1 - grip))) * 0.997;
      VY[i] = Math.max(-cap, Math.min(cap, (Y[i] - PY[i]) * (1 - grip))) * 0.997;
      if (Y[i] < top * 0.3) { Y[i] = top * 0.3; VY[i] = Math.abs(VY[i]) * 0.2; }
      energy += Math.abs(VX[i]) + Math.abs(VY[i]);
      // Drops thin out below the word, before they reach the text under it.
      if (Y[i] > low) S[i] -= 0.055;
      if (S[i] <= 0 || X[i] < -R * 2 || X[i] > W + R * 2) {
        n--; X[i] = X[n]; Y[i] = Y[n]; VX[i] = VX[n]; VY[i] = VY[n]; PX[i] = PX[n]; PY[i] = PY[n]; S[i] = S[n]; F[i] = F[n];
      }
    }
    if (p) { p.vx *= 0.8; p.vy *= 0.8; }
    return n ? energy / n / unit : 0;
  }

  // ---- Drawing: soft dots are summed into a small texture, then lit as one surface ----
  const program = (vs, fs) => window.InkGL.program(gl, vs, fs, ['size', 'r', 't', 'tear', 'tint', 'swell', 'spots']);
  let dots, surface, tex, fbo, buf, U;
  try {
    dots = program(
      'in vec3 a; uniform vec2 size; uniform float r; void main(){ gl_Position = vec4(a.x/size.x*2.-1., 1.-a.y/size.y*2., 0., 1.); gl_PointSize = r*max(a.z,.0); }',
      'out vec4 o; void main(){ vec2 c = gl_PointCoord*2.-1.; float d = max(0., 1.-dot(c,c)); o = vec4(d*d*d); }');
    surface = program(
      'out vec2 v; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); v = p; gl_Position = vec4(p*2.-1., 0., 1.); }',
      `in vec2 v; out vec4 o; uniform sampler2D ink; uniform vec2 size; uniform float r, t, tear; uniform vec3 tint; uniform float swell[${STREAMS}], spots[${STREAMS}];
      float hash(float x){ return fract(sin(x*91.7)*43758.5); }
      float field(vec2 p){
        // The film the ink hangs from: uneven, and swollen where a stream is about to pour.
        float edge = r*.42 + r*.2*sin(p.x/r*.45 + 1.) + r*.14*sin(p.x/r*1.1 + t*.3);
        for (int i=0;i<${STREAMS};i++){ float d=(p.x-spots[i])/(r*1.5); edge += r*(.55+swell[i]*1.1)*exp(-d*d); }
        float film = clamp(1.-(p.y-edge)/(r*.95), 0., 2.2);
        float end = smoothstep(size.y-r*2.2, size.y-r*.3, p.y); // the last drops shrink away, never a straight cut
        return texture(ink, vec2(p.x/size.x, 1.-p.y/size.y)).r + film*film*.62 - end*2.;
      }
      void main(){
        vec2 p = vec2(v.x, 1.-v.y)*size;
        if (tear > 0.) { float row = floor(p.y/9.), beat = floor(t*11.); if (hash(row+beat*7.) > .9) p.x += (hash(row*3.+beat)-.5)*r*3.*tear; }
        float e = 1.5, f = field(p);
        if (f < .2) { o = vec4(0.); return; }
        vec2 g = vec2(field(p+vec2(e,0.))-field(p-vec2(e,0.)), field(p+vec2(0.,e))-field(p-vec2(0.,e)))/(2.*e);
        const float T = .5;
        float a = clamp((f-T)/max(length(g),.004)/1.2+.5, 0., 1.);
        float h = clamp((f-T)/.75, 0., 1.);                 // 0 at the edge, 1 in the thick middle
        float w = r*.2;                                     // a wider look gives smooth, rounded light
        vec2 n2 = vec2(field(p+vec2(w,0.))-field(p-vec2(w,0.)), field(p+vec2(0.,w))-field(p-vec2(0.,w)))/(2.*w);
        vec3 nrm = normalize(vec3(-n2*r*1.5/(.45+f*.55), 1.));
        vec3 l = reflect(vec3(0.,0.,-1.), nrm);             // y points down, so light from above is -y
        float lamp = smoothstep(.34,.5,-l.y)*smoothstep(.95,.8,-l.y)*smoothstep(.62,.3,abs(l.x+.1)); // a softbox above
        float bounce = smoothstep(.45,.95,l.y);             // the page color, reflected from below
        float glint = pow(max(dot(l, normalize(vec3(-.55,-.62,.56))),0.), 70.);
        float deep = smoothstep(r*.15, r*1.3, p.y);         // flat black where it joins the header
        vec3 col = vec3(.02,.02,.031) + deep*(lamp*mix(tint,vec3(1.),.6)*.8 + glint*.95 + bounce*tint*.55);
        o = vec4(col*a, a);
      }`);
    U = { size: dots.u.size, r: dots.u.r, size2: surface.u.size, r2: surface.u.r, t: surface.u.t, tear: surface.u.tear, tint: surface.u.tint, swell: surface.u.swell, spots: surface.u.spots };
    buf = gl.createBuffer(); tex = gl.createTexture(); fbo = gl.createFramebuffer();
  } catch (e) { console.warn('Ink is off:', e.message); return null; }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; canvas.hidden = true; });

  let tw = 1, th = 1;
  function size() {
    W = canvas.clientWidth || 1; H = canvas.clientHeight || 1;
    R = Math.max(13, Math.min(27, word.clientHeight * 0.105));
    const k = Math.min(devicePixelRatio || 1, 1.5) * pace.quality;
    canvas.width = Math.round(W * k); canvas.height = Math.round(H * k);
    tw = Math.round(W / 2); th = Math.round(H / 2);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, tw, th, 0, gl.RGBA, gl.HALF_FLOAT, null);
    for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    shape();
  }
  function draw() {
    if (lost) return;
    const fat = 1 + thump * 0.22; // all the ink swells on the beat
    let m = 0;
    const dot = (x, y, s) => { data[m * 3] = x; data[m * 3 + 1] = y; data[m * 3 + 2] = s; m++; };
    for (let i = 0; i < n; i++) dot(X[i], Y[i], S[i] * fat);
    for (let s = 0; s < STREAMS; s++) {
      if (len[s] < R * 0.6) continue;
      const count = Math.min(70, Math.ceil(len[s] / (R * 0.3)));
      for (let i = 0; i <= count; i++) { const f = i / count, y = f * len[s]; dot(hang(s, y), y, (i === count ? 1.15 : 1.1 - 0.35 * f) * THICK[s] * fat); }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, tw, th); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(dots.p); gl.uniform2f(U.size, W, H); gl.uniform1f(U.r, R * 1.05);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, m * 3), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    if (m) gl.drawArrays(gl.POINTS, 0, m);
    gl.disable(gl.BLEND); gl.disableVertexAttribArray(0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(surface.p); gl.uniform2f(U.size2, W, H); gl.uniform1f(U.r2, R); gl.uniform1f(U.t, clock); gl.uniform1f(U.tear, law.tear || 0);
    gl.uniform3fv(U.tint, tint); gl.uniform1fv(U.swell, swell); gl.uniform1fv(U.spots, Array.from({ length: STREAMS }, (_, s) => spot(s)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  const held = { kick: 0, snare: 0 };
  let late = 0;
  return {
    size, draw, shape,
    streams: STREAMS,
    get count() { return n; },
    preset(name, color) {
      law = LAWS[name] || LAWS.original;
      tint = window.InkGL.rgb(color);
    },
    // Moves the ink on by dt seconds and draws it. Returns how fast it still moves.
    run(dt, input) {
      const c = canvas.getBoundingClientRect(), w = word.getBoundingClientRect();
      ox = w.left - c.left; oy = w.top - c.top; // the word slides in, and pushes the ink with it
      late = Math.min(late + dt * 60, 2.5);
      let speed = 1;
      // A beat between two steps waits for the next one instead of getting lost.
      held.kick = Math.max(held.kick, input.kick || 0); held.snare = Math.max(held.snare, input.snare || 0);
      while (late >= 1) { late--; speed = step({ ...input, ...held }); held.kick = held.snare = 0; }
      draw();
      pace.check(dt, () => { size(); draw(); });
      return speed;
    }
  };
};

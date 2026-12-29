// A canvas painted by one shader, with everything the ink scenes share: lights, color, size, and staying fast.
// body: GLSL with a main() that sets o from q (-1..1). set(gl, U): sends the scene's own uniforms before each picture.
window.createInkView = function createInkView(canvas, body, names, set) {
  'use strict';
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const VS = 'out vec2 q; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); q = p*2.-1.; gl_Position = vec4(q, 0., 1.); }';
  const FS = `
  in vec2 q; out vec4 o; uniform vec2 size;
  ${window.INK_LIGHT}${body}`;
  let U;
  try {
    const { p, u } = window.InkGL.program(gl, VS, FS, ['size', 'tint', ...names]);
    gl.useProgram(p); U = u;
  } catch (e) { console.warn('3D ink is off:', e.message); return null; }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); canvas.hidden = true; });
  let tint = null, goal = [0, 0, 0];
  const pace = window.InkGL.pace(1, 0.4);
  function draw() {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.size, canvas.width, canvas.height); gl.uniform3fv(U.tint, tint || goal);
    set(gl, U);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function size() {
    const k = Math.min(devicePixelRatio || 1, 1.5) * pace.quality;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * k)); canvas.height = Math.max(1, Math.round(canvas.clientHeight * k));
  }
  return {
    size, draw,
    color(c, still) { goal = window.InkGL.rgb(c); if (!tint || still) tint = [...goal]; },
    run(dt) {
      tint = tint.map((x, i) => x + (goal[i] - x) * (1 - Math.exp(-dt * 4)));
      draw();
      pace.check(dt, () => { size(); draw(); });
    }
  };
};

// "What else it does": one body of ink that turns into each feature as you scroll. Drawn as a distance field, so it can
// split, merge and stretch like liquid. Uses the lights from drop.js. No library.
window.createStory = function createStory(canvas) {
  'use strict';
  const N = 18;
  const BODY = `
  uniform vec4 balls[${N}], gem; uniform vec3 disc, tint, gemColor; uniform mat3 view; uniform float melt;
  float join(float a, float b, float k){ float h = max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
  float ink(vec3 p){
    float d = 9.;
    for (int i=0;i<${N};i++) d = join(d, length(p-balls[i].xyz)-balls[i].w, melt);
    if (disc.x > .05) { vec2 e = vec2(length(p.xy)-disc.x, abs(p.z)-disc.y); d = join(d, min(max(e.x,e.y),0.)+length(max(e,0.))-.045, melt*.6); }
    return d;
  }
  float map(vec3 p){ return min(ink(p), length(p-gem.xyz)-gem.w); }
  void main(){
    vec2 s = q*size/min(size.x,size.y);
    vec3 ro = view*vec3(0.,0.,6.), rd = view*normalize(vec3(s*.285,-1.));
    float t = 3.6, near = 9., tn = t, px = 1.1/min(size.x,size.y);
    for (int i=0;i<64;i++) {
      float d = map(ro+rd*t);
      if (d/t < near) { near = d/t; tn = t; }
      if (d < .001 || t > 8.4) break;
      t += d*.92;
    }
    float a = 1.-smoothstep(0., px, near-.0004);
    if (a <= 0.) { o = vec4(0.); return; }
    vec3 p = ro+rd*tn; vec2 e = vec2(.003,-.003);
    vec3 n = normalize(e.xyy*map(p+e.xyy)+e.yyx*map(p+e.yyx)+e.yxy*map(p+e.yxy)+e.xxx*map(p+e.xxx));
    float isGem = step(length(p-gem.xyz)-gem.w, ink(p));
    float r = length(p.xy), groove = disc.z*smoothstep(.36,.4,r)*smoothstep(.0,.04,disc.x-r)*smoothstep(.6,.95,abs(n.z));
    n = normalize(n + vec3(p.xy/max(r,.01),0.)*sin(r*150.)*.16*groove);
    float label = disc.z*smoothstep(.37,.355,r)*step(.5,abs(n.z));
    vec3 V = -rd, w = transpose(view)*reflect(rd,n);
    vec3 c = coat(n, V, w, w, p, tint);
    c = mix(c, mix(tint,vec3(1.),.35)*(.55+.45*max(0.,dot(n,view*normalize(vec3(-.4,.7,.6))))), label);
    c = mix(c, gemColor*(.35+.75*max(0.,dot(n,view*normalize(vec3(-.4,.7,.6)))))+pow(max(0.,dot(w,normalize(vec3(-.4,.7,.6)))),30.)*.6, isGem);
    o = vec4(c*a, a);
  }`;
  // Every shape is the same list of numbers, so any two can be mixed: 18 balls, a coloured gem, a disc (radius, thickness, grooves), melt, turn, tilt.
  const all = (f) => Array.from({ length: N }, (_, i) => f(i)).flat();
  const { sin, cos, PI } = Math;
  const SHAPES = [
    // Soul Search: a magnifying glass.
    (t) => [...all((i) => {
      if (i > 13) { const k = i - 13; return [0.22 + k * 0.23, -0.22 - k * 0.23, 0, 0.15 + k * 0.014]; }
      const a = i / 14 * 2 * PI;
      return [-0.3 + cos(a) * 0.74, 0.3 + sin(a) * 0.74, 0, 0.15 + 0.03 * sin(a * 2 - t * 1.4)];
    }), 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0.34, sin(t * 0.5) * 0.45, 0.1],
    // Listen Together: two listeners and the six characters of the room code between them, moving as one.
    (t) => { const b = 1 + sin(t * 1.6) * 0.05; return [...all((i) => {
      if (i < 6) return [-0.5 + i * 0.2, sin(i * 1.1 - t * 1.6) * 0.09, 0, 0.075];
      const side = i % 2 ? 1 : -1, k = i >> 1;
      return [side * (1.02 + 0.07 * cos(k * 2 + t * 0.7)), 0.09 * sin(k * 2 + t * 0.7), 0.05 * cos(k * 3), 0.47 * b];
    }), 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0.13, sin(t * 0.4) * 0.35, 0.15]; },
    // Bring your playlists: six services running into one.
    (t) => [...all((i) => {
      if (i > 5) return [0.13 * cos(i * 2.4 + t * 0.6), 0.13 * sin(i * 2.4 + t * 0.6), 0.1 * sin(i * 4 + t * 0.4), 0.6];
      const f = (t * 0.11 + i / 6) % 1, a = i / 6 * 2 * PI + f * 0.9, d = 1.65 - f * 1.25;
      return [cos(a) * d, sin(a) * d, 0.2 * sin(i * 2), 0.21 * Math.min(1, f * 6)];
    }), 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0.42, 0, 0.1],
    // Discord status: an avatar wearing the Soulleak drop, and its green dot.
    (t) => [...all((i) => { const k = i / (N - 1), r = 0.035 + 0.27 * Math.pow(sin(k * PI * 0.62), 1.6); return [0, 0.62 - k * 0.8, 0.24, r]; }),
      0.78, -0.74, 0.2, 0.25 + 0.012 * sin(t * 2), 0.14, 0.72, 0.36, 1.02, 0.16, 0, 0.05, sin(t * 0.6) * 0.5, 0.06],
    // A proper goodbye: a record that plays, winds down, stops, and starts again.
    (t) => { const u = t % 7, x = (u - 3.5) / 2, a = -4 / 3 * PI * (u < 3.5 ? u : 3.5 + (u < 5.5 ? 2 * (x - x * x / 2) : 1)); // three full turns, so it restarts where it stopped
      return [...all((i) => {
      if (i === 0) return [1.28, 0.95, 0.2, 0.16];
      const k = (i - 1) / (N - 2); return [1.28 - 0.62 * k, 0.95 - 1.0 * k, 0.24 - 0.04 * k, i === N - 1 ? 0.075 : 0.04];
    }), cos(a) * 0.22, sin(a) * 0.22, 0.075, 0.055, 1, 1, 1, 1.2, 0.025, 1, 0.05, -0.18, 0.75 + sin(t * 0.3) * 0.04]; }
  ];
  let t = 3, at = 0, to = 0;
  const view = window.createInkView(canvas, BODY, ['balls', 'gem', 'disc', 'gemColor', 'view', 'melt'], (gl, U) => {
    const i = Math.min(SHAPES.length - 2, Math.floor(at)), f = Math.max(0, Math.min(1, at - i)), m = f * f * (3 - 2 * f);
    const A = SHAPES[i](t), B = SHAPES[i + 1](t), v = A.map((a, j) => a + (B[j] - a) * m), g = N * 4;
    const yaw = v[g + 11], tilt = v[g + 12], cy = cos(yaw), sy = sin(yaw), cx = cos(tilt), sx = sin(tilt);
    gl.uniform4fv(U.balls, v.slice(0, g)); gl.uniform4fv(U.gem, v.slice(g, g + 4)); gl.uniform3fv(U.gemColor, v.slice(g + 4, g + 7));
    gl.uniform3fv(U.disc, v.slice(g + 7, g + 10)); gl.uniform1f(U.melt, v[g + 10] + sin(m * PI) * 0.35); // it melts on the way from one shape to the next
    gl.uniformMatrix3fv(U.view, false, [cy, 0, -sy, sy * sx, cx, cy * sx, sy * cx, -sx, cy * cx]);
  });
  if (!view) return null;
  return {
    ...view,
    // Which feature to be: 0 is the first, 1.5 is halfway between the second and the third.
    go(where, still) { to = where; if (still) { at = to; view.draw(); } },
    run(dt) {
      t += dt;
      at += (to - at) * (1 - Math.exp(-dt * 7));
      view.run(dt);
    }
  };
};

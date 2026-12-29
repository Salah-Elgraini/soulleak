// The Soulleak drop, modelled: a dense, slightly twisted mesh in three layers (tinted ink, pearl flakes, clear coat), with beads
// of ink circling it. Drag to turn it. No library.

// The lights and the three layers, shared with story.js. N: normal, V: to the eye, R: reflection, L: the same reflection as the
// lights see it. The lamps stand all around, so some light is always on the ink, and it slides over it when the ink turns.
window.INK_LIGHT = `
  float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); }
  vec3 studio(vec3 d, float front, vec3 tint){
    float a = atan(d.x, d.z);
    float lamp = smoothstep(.12,.34,d.y)*smoothstep(.94,.68,d.y)*smoothstep(-.1,.5,cos(a*3.+1.1));
    float low = smoothstep(.0,.8,cos(a*2.-1.))*smoothstep(-.75,-.4,d.y)*smoothstep(-.05,-.3,d.y);
    return vec3(1.)*lamp*1.2*front + mix(tint,vec3(1.),.35)*low*.35*front + tint*smoothstep(.0,-.9,d.y)*.8 + mix(tint,vec3(1.),.2)*.05;
  }
  vec3 coat(vec3 N, vec3 V, vec3 R, vec3 L, vec3 m, vec3 tint){
    float nv = clamp(dot(N,V),0.,1.);
    // 1. Ink: black where it is thick, the preset's color glowing through where it is thin.
    vec3 c = mix(tint*1.05, vec3(.012,.01,.022), smoothstep(.02,.62,nv));
    // 2. Pearl flakes, each tilted its own way, so they wink as the ink turns.
    vec3 cell = floor(m*70.); float h = hash(cell);
    vec3 F = normalize(N + (vec3(hash(cell+1.),hash(cell+2.),hash(cell+3.))-.5)*.9);
    c += mix(tint,vec3(1.),.65)*pow(max(0., dot(reflect(-V,F), normalize(vec3(-.45,.7,.55)))), 60.)*step(.72,h)*.9;
    // 3. Clear coat, with a thin film that shifts color towards the edge.
    float fr = .055+.945*pow(1.-nv,5.);
    vec3 film = .5+.5*cos(6.2831*(vec3(0.,.33,.67)+nv*1.6));
    c += studio(L, smoothstep(-.75,-.1,R.z), tint)*(fr+.42)*mix(vec3(1.),film,.22*(1.-nv)+.06);
    return c/(1.+max(c-.8,0.));
  }`;
window.createDrop = function createDrop(canvas) {
  'use strict';
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) return null;
  const COLS = 256, ROWS = 180, BEADS = 420; // 92,160 triangles
  const VIEW = `uniform float asp, t; uniform vec2 lean, born;
  mat3 turn(){ float a=lean.x, b=lean.y; mat3 y=mat3(cos(a),0.,-sin(a), 0.,1.,0., sin(a),0.,cos(a)); mat3 x=mat3(1.,0.,0., 0.,cos(b),sin(b), 0.,-sin(b),cos(b)); return x*y; }
  vec4 lens(vec3 p){ float d=5.2-p.z, f=3.1; return vec4(p.x*f/max(asp,.01)*min(asp,1.), p.y*f*min(asp,1.), (d-5.2)*.25*d, d); }`;
  const program = (vs, fs) => window.InkGL.program(gl, vs, fs, ['asp', 't', 'lean', 'born', 'tint', 'px']);
  let body, beads;
  try {
    body = program(`layout(location=0) in vec2 g; ${VIEW}
      out vec3 n, w, m;
      vec3 skin(vec2 g){
        float a = g.x*6.2831853, th = g.y*3.14159265;
        float r = sin(th)*pow(sin(th*.5), 1.35)*1.12;           // the logo's outline, spun around
        vec3 p = vec3(cos(a)*r, cos(th)*1.18-.08, sin(a)*r);
        float body = smoothstep(0., .5, g.y);
        float wave = sin(a*2.+p.y*3.2)*.03 + sin(a*3.-p.y*4.+t*.8)*.012; // a lazy twist, so you can see it turn
        p.xz *= 1. + wave*body*2.; p.y -= wave*body*.4;
        return p;
      }
      void main(){
        vec2 q = vec2(g.x, clamp(g.y,.002,.998));
        vec3 mid = vec3(0.,-.08,0.), p = skin(q), dx = skin(q+vec2(.002,0.))-p, dy = skin(q+vec2(0.,.0015))-p;
        mat3 k = turn(); m = p; w = k*(mid+(p-mid)*born.x); n = k*normalize(cross(dx, dy)); gl_Position = lens(w);
      }`, `in vec3 n, w, m; out vec4 o; uniform vec3 tint; uniform float t;
      ${window.INK_LIGHT}
      ${VIEW.replace('uniform float asp, t;', 'uniform float asp;')}
      void main(){
        vec3 N = normalize(n), V = normalize(vec3(0.,0.,5.2)-w), R = reflect(-V, N);
        o = vec4(coat(N, V, R, transpose(turn())*R, m, tint), 1.);
      }`);
    beads = program(`${VIEW} uniform float px; out float fade;
      float h(float x){ return fract(sin(x*78.233)*43758.5453); }
      void main(){
        float i = float(gl_VertexID), s = h(i+1.), z = h(i+2.), life = fract(t*(.03+.05*s)+z);
        float r = 1.05+.95*h(i+3.)*h(i+3.); float a = i*2.399+t*(.15+.3*s)*(s>.5?1.:-1.);
        vec3 p = turn()*vec3(cos(a)*r, -1.35+life*2.9, sin(a)*r)*born.y;
        fade = smoothstep(0.,.15,life)*smoothstep(1.,.8,life)*smoothstep(.05,.5,born.y);
        gl_Position = lens(p); gl_PointSize = px*(.006+.03*pow(h(i+4.),5.))*fade*5.2/(5.2-p.z);
      }`, `in float fade; out vec4 o; uniform vec3 tint;
      void main(){
        vec2 c = gl_PointCoord*2.-1.; float d = dot(c,c); if (d>1. || fade<.02) discard;
        vec3 N = vec3(c.x,-c.y,sqrt(1.-d));
        float key = smoothstep(.35,.6,N.y*.8-N.x*.35)*smoothstep(1.,.8,N.y);
        vec3 col = vec3(.015,.012,.025)+tint*.8*pow(1.-N.z,2.)+key*.75;
        o = vec4(col,1.);
      }`);
  } catch (e) { console.warn('Drop is off:', e.message); return null; }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); canvas.hidden = true; });

  const grid = new Float32Array((COLS + 1) * (ROWS + 1) * 2), index = new Uint32Array(COLS * ROWS * 6);
  for (let y = 0, k = 0; y <= ROWS; y++) for (let x = 0; x <= COLS; x++) { grid[k++] = x / COLS; grid[k++] = y / ROWS; }
  for (let y = 0, k = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const a = y * (COLS + 1) + x, b = a + COLS + 1;
    index.set([a, a + 1, b, b, a + 1, b + 1], k); k += 6;
  }
  const mesh = gl.createVertexArray(), none = gl.createVertexArray();
  gl.bindVertexArray(mesh);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, grid, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.DEPTH_TEST);

  let tint = null, goal = [0, 0, 0], t = 8, x = 0, y = 0, vx = 0, held = null, born = [1, 1];
  const speed = window.InkGL.pace(1, 0.5);
  function draw() {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    for (const s of [body, beads]) {
      gl.useProgram(s.p);
      gl.uniform1f(s.u.asp, canvas.width / canvas.height); gl.uniform1f(s.u.t, t);
      gl.uniform2f(s.u.lean, x, y); gl.uniform2fv(s.u.born, born); gl.uniform3fv(s.u.tint, tint || goal); gl.uniform1f(s.u.px, Math.min(canvas.width, canvas.height));
      gl.bindVertexArray(s === body ? mesh : none);
      if (s === body) gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_INT, 0);
      else gl.drawArrays(gl.POINTS, 0, BEADS);
    }
  }
  function size() {
    const k = Math.min(devicePixelRatio || 1, 2) * speed.quality;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * k)); canvas.height = Math.max(1, Math.round(canvas.clientHeight * k));
  }
  canvas.addEventListener('pointerdown', (e) => { held = { x: e.clientX, y: e.clientY, at: e.timeStamp }; vx = 0; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!held) return;
    const dx = (e.clientX - held.x) * 0.011, s = Math.max(0.004, (e.timeStamp - held.at) / 1000);
    x += dx; y = Math.max(-0.9, Math.min(0.9, y + (e.clientY - held.y) * 0.008));
    vx += (Math.max(-9, Math.min(9, dx / s)) - vx) * 0.4;
    held = { x: e.clientX, y: e.clientY, at: e.timeStamp };
  });
  for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { held = null; });
  return {
    size, draw,
    // For js/fall.js: how big the drop is, 1 being full size, and how far its beads have spread.
    grow(body, spread) { born = [body, spread]; },
    color(c, still) { goal = window.InkGL.rgb(c); if (!tint || still) tint = [...goal]; },
    run(dt) {
      const ease = (r) => 1 - Math.exp(-dt * r);
      t = (t + dt) % 3600;
      if (!held) { vx += (0.35 - vx) * ease(1.2); x += vx * dt; y += (0.08 - y) * ease(1.5); } // let go, it spins on, then drifts again
      tint = tint.map((v, i) => v + (goal[i] - v) * ease(4));
      draw();
      speed.check(dt, () => { size(); draw(); });
    }
  };
};

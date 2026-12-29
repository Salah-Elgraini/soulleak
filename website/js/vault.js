// The Offline Vault: a glass Soulleak drop that fills with ink as you scroll. Songs drip in, a cut-off one bounces away, and the
// line on the glass is the limit you set. The ink stays level when the glass tilts, and sloshes. Needs story.js. No library.
window.createVault = function createVault(canvas) {
  'use strict';
  const { sin, cos, exp, abs, max, min } = Math, DROPS = 4, LIMIT = 0.62;
  let t = 2, at = 0, to = 0, level = -0.86, rise = 0, tilt = 0, spin = 0, lean = 0, slope = 0, flow = 0;
  const view = window.createInkView(canvas, `
  uniform vec4 drops[${DROPS}], half_; uniform vec2 tilt; uniform vec3 tint; uniform float level, slope, wave, limit, t;
  // A round cone (after Inigo Quilez): a ball drawn out to a point, which is exactly the logo.
  float cone(vec3 p, float r){
    const float b = .4706, a = .8824, h = 1.7;
    vec2 q = vec2(length(p.xz), p.y); float k = dot(q, vec2(-b,a));
    if (k < 0.) return length(q)-.85-r;
    if (k > a*h) return length(q-vec2(0.,h))-.05-r;
    return dot(q, vec2(a,b))-.85-r;
  }
  vec3 inGlass(vec3 p){ return vec3(tilt.x*p.x+tilt.y*p.y, -tilt.y*p.x+tilt.x*p.y, p.z); }
  float ink(vec3 p){
    float top = p.y-level-slope*p.x-wave*(sin(p.x*7.+t*3.1)+sin(p.z*6.-t*2.3)*.7);
    float d = max(cone(inGlass(p), -.075), top*.85);
    for (int i=0;i<${DROPS};i++) { float b = length(p-drops[i].xyz)-drops[i].w, h = max(.16-abs(d-b),0.)/.16; d = min(d,b)-h*h*.04*step(.001,drops[i].w); }
    return d;
  }
  float cut(vec3 p){ if (half_.w < .01) return 9.; vec3 v = p-half_.xyz; float a = t*2.4; return max(length(v)-half_.w, dot(v, vec3(cos(a),sin(a),.25))*.97); }
  float ring(vec3 p){ if (limit < .01) return 9.; vec3 g = inGlass(p); return max(abs(cone(g,.012))-.014, abs(g.y-${LIMIT})-.016*limit); }
  float map(vec3 p){ return min(min(ink(p), cut(p)), ring(p)); }
  void main(){
    vec2 s = q*size/min(size.x,size.y);
    vec3 ro = vec3(0.,1.15,5.9), f = normalize(vec3(0.,.58,0.)-ro), u = normalize(cross(vec3(1.,0.,0.),f)), rd = normalize(f+s.x*.27*vec3(1.,0.,0.)+s.y*.27*u);
    float px = 1.1/min(size.x,size.y), x = 3.6, near = 9., hit = x;
    for (int i=0;i<72;i++) { float d = map(ro+rd*x); if (d/x < near) { near = d/x; hit = x; } if (d < .001 || x > 8.2) break; x += d*.85; }
    float a = 1.-smoothstep(0., px, near-.0004); vec3 c = vec3(0.); vec2 e = vec2(.003,-.003);
    if (a > 0.) {
      vec3 p = ro+rd*hit, n = normalize(e.xyy*map(p+e.xyy)+e.yyx*map(p+e.yyx)+e.yxy*map(p+e.yxy)+e.xxx*map(p+e.xxx)), r = reflect(rd,n);
      float di = ink(p), dc = cut(p), dr = ring(p);
      if (dr <= min(di,dc)) c = tint;
      else if (dc < di) c = dot(n, vec3(cos(t*2.4),sin(t*2.4),.25)) > .9 ? vec3(1.,.3,.26) : coat(n,-rd,r,r,p,tint);
      else c = coat(n,-rd,r,r,p,tint);
    }
    float xg = 3.6, ng = 9., hg = xg;
    for (int i=0;i<48;i++) { float d = cone(inGlass(ro+rd*xg), 0.); if (d/xg < ng) { ng = d/xg; hg = xg; } if (d < .001 || xg > 8.2) break; xg += d; }
    float ag = 1.-smoothstep(0., px, ng-.0004);
    vec4 col = vec4(c*a, a);
    if (ag > 0. && (a < .5 || hg < hit+.03)) {
      vec3 p = ro+rd*hg, n = normalize(e.xyy*cone(inGlass(p+e.xyy),0.)+e.yyx*cone(inGlass(p+e.yyx),0.)+e.yxy*cone(inGlass(p+e.yxy),0.)+e.xxx*cone(inGlass(p+e.xxx),0.));
      vec3 r = reflect(rd,n); float nv = clamp(dot(n,-rd),0.,1.), rim = pow(1.-nv,2.4);
      // Thick glass is darkest near its edge, with a bright line just inside.
      vec3 g = mix(mix(tint,vec3(1.),.25), vec3(.07,.05,.14), .55*rim);
      float ga = .05+.62*rim-.3*smoothstep(.2,.27,nv)*smoothstep(.38,.29,nv);
      float shine = clamp(studio(r, 1., vec3(0.)).r*(.3+.5*pow(1.-nv,2.)), 0., .85);
      vec4 glass = vec4(g*ga, ga); glass = vec4(vec3(1.),1.)*shine+glass*(1.-shine);
      col = mix(col, glass+col*(1.-glass.a), ag);
    }
    o = col;
  }`, ['drops', 'half_', 'tilt', 'level', 'slope', 'wave', 'limit', 't'], (gl, U) => {
    const cs = cos(tilt), sn = sin(tilt), put = (y, r) => [-sn * y, cs * y, 0, r]; // y along the glass
    const drops = Array.from({ length: DROPS }, (_, i) => {
      const f = (t * 0.32 + i / DROPS) % 1, y = 2.1 - f * f * 2.85;
      // It squeezes through the tip, and is gone once it meets the ink.
      return y < level + 0.02 ? [0, 9, 0, 0] : put(y, min(f * 8, 1) * (0.085 - 0.05 * exp(-((y - 1.68) ** 2) * 30)));
    }).flat();
    const show = max(0, 1 - abs(at - 1) * 1.8), u = (t * 0.34) % 1, b = max(0, u - 0.4) / 0.6;
    const y = u < 0.4 ? 1.92 - u * u * 0.3 : 1.872 + b * 0.7 - b * b * 2.9;
    gl.uniform4fv(U.drops, drops);
    gl.uniform4f(U.half_, -sn * 1.8 + b * 1.35, y, 0.05, 0.17 * show * min(1, u * 8) * min(1, (1 - u) * 6));
    gl.uniform2f(U.tilt, cs, sn);
    gl.uniform1f(U.level, level); gl.uniform1f(U.slope, slope); gl.uniform1f(U.wave, 0.006 + min(0.02, abs(rise) * 0.03 + abs(flow) * 0.012)); gl.uniform1f(U.t, t);
    gl.uniform1f(U.limit, max(0, min(1, (at - 1.25) * 2.2)));
  });
  if (!view) return null;
  const goal = () => -0.42 + Math.min(1, at / 2) * (LIMIT + 0.36);
  canvas.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); lean = ((e.clientX - r.left) / r.width - 0.5) * -0.8; });
  for (const end of ['pointerleave', 'pointercancel']) canvas.addEventListener(end, () => { lean = 0; });
  return {
    ...view,
    // 0, 1, 2: which of the three texts is being read.
    go(where, still) { to = where; if (still) { at = to; level = goal(); view.draw(); } },
    run(dt) {
      t += dt;
      at += (to - at) * (1 - exp(-dt * 6));
      const was = level, pull = (lean + sin(t * 0.6) * 0.05 - tilt) * 30 - spin * 7;
      level += (goal() - level) * (1 - exp(-dt * 2.2));
      rise = (level - was) / dt;
      spin += pull * dt; tilt += spin * dt;
      flow += (-pull * 0.35 - slope * 70 - flow * 2.4) * dt; // the ink lags behind the glass, then swings back
      slope = max(-0.5, min(0.5, slope + flow * dt));
      view.run(dt);
    }
  };
};

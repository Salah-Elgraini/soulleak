// The rank stairs: a drop of ink hops from rank to rank, and each one it reaches is pushed up on a pillar in its own color.
// The last rank is different: every pillar throws a drop into it, it bursts up, the others bounce, and beads circle its emblem.
// Needs story.js. No library. ladder: the list of ranks. onRank(i): called when another rank becomes the current one.
window.createStairs = function createStairs(canvas, ladder, onRank) {
  'use strict';
  const items = [...ladder.children], N = items.length, { max, min, PI, sin } = Math, FLOOR = 88; // the pool is deep enough for the small player to float in front of it
  const colors = items.flatMap((li) => { const c = getComputedStyle(li).getPropertyValue('--c').trim(); return [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16) / 255); });
  const up = items.map((_, i) => (i ? 0 : 1)), speed = items.map(() => 0);
  const TOP = N - 1, emblem = items[TOP].querySelector('img');
  let t = 0, at = 0, to = 0, now = -1, left = 0, step = 1, won = 0, lift = 0; // won: seconds since the last rank was reached
  // How far a rank is raised: it starts when the drop lands, a little over halfway through the hop.
  const goal = (i) => (i ? max(0, min(1, (at - i + 0.45) / 0.45)) : 1);
  const tall = (i) => FLOOR + (canvas.clientHeight - FLOOR) * (0.02 + i * 0.092) * up[i];
  const view = window.createInkView(canvas, `
  uniform vec2 box, cols[${N}]; uniform vec3 colors[${N}], drops[${N}], dropColors[${N}]; uniform float w, t; uniform vec3 tint;
  float join(float a, float b, float k){ float h = max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
  float pillar(vec2 p, int i){ vec2 c = cols[i], e = abs(p-vec2(c.x,c.y*.5-60.))-vec2(w,c.y*.5+60.)+w*.55; return min(max(e.x,e.y),0.)+length(max(e,0.))-w*.55; }
  float map(vec2 p){
    float d = p.y-${FLOOR - 14}.-3.*sin(p.x*.012+t*1.1)-2.*sin(p.x*.031-t*1.7);
    for (int i=0;i<${N};i++) d = join(d, pillar(p,i), w*.45);
    for (int i=0;i<${N};i++) if (drops[i].z > .5) d = join(d, length(p-drops[i].xy)-drops[i].z, min(w*.6, drops[i].z*2.));
    return d;
  }
  void main(){
    vec2 p = (q*.5+.5)*box; float d = map(p), a = 1.-smoothstep(-.7, .7, d);
    if (a <= 0.) { o = vec4(0.); return; }
    vec3 c = vec3(0.); float sum = 0., bead = 0.;
    for (int i=0;i<${N};i++) { float k = exp(-max(pillar(p,i),0.)/(w*.3))+1e-5; c += k*colors[i]*smoothstep(${FLOOR}.,${FLOOR + 30}.,cols[i].y+14.); sum += k; }
    for (int i=0;i<${N};i++) if (drops[i].z > .5) { float k = 3.*exp(-max(length(p-drops[i].xy)-drops[i].z,0.)/(w*.12)); c += k*dropColors[i]; sum += k; if (drops[i].z < w*.12) bead = max(bead, step(length(p-drops[i].xy), drops[i].z)); } // beads are too small for reflections
    c /= sum;
    vec2 g = vec2(map(p+vec2(1.,0.))-map(p-vec2(1.,0.)), map(p+vec2(0.,1.))-map(p-vec2(0.,1.)));
    float k = clamp(-d/(w*.85), 0., 1.), z = sqrt(k*(2.-k));
    vec3 n = normalize(vec3(g/max(length(g),1e-3)*(1.-k), z+.02)), v = vec3(0.,0.,1.), r = reflect(-v,n);
    vec3 ink = coat(n, v, r, r, vec3(p/w*.9, z), c);
    o = vec4(ink*(1.-bead)+c*(bead*.5+.2+.34*pow(1.-z,1.5)+.16*max(n.y,0.)), 1.)*a;
  }`, ['box', 'cols', 'colors', 'drops', 'dropColors', 'w', 't'], (gl, U) => {
    const x = (i) => left + (i + 0.5) * step, i = min(N - 2, Math.floor(at)), f = min(1, (at - i) / 0.6), last = i === TOP - 1;
    gl.uniform2f(U.box, canvas.clientWidth, canvas.clientHeight);
    gl.uniform2fv(U.cols, items.flatMap((_, k) => [x(k), tall(k)])); gl.uniform3fv(U.colors, colors);
    // A drop leaves one pillar, flies in a curve, and is gone once it has landed in the next.
    const hop = (from, f, size, arc) => {
      const r = step * size * min(1, f * 8);
      return [x(from) + step * (i + 1 - from) * f, tall(from) - r + (tall(i + 1) - tall(from)) * f + sin(f * PI) * step * arc, f > 0 && f < 1 ? r : 0];
    };
    const out = max(0, won - 0.3), wide = (emblem.offsetWidth / 2 + 11) * (1 - Math.exp(-out * 3));
    gl.uniform3fv(U.drops, items.flatMap((_, k) => {
      if (won) { const a = k / N * 2 * PI + t * 0.7 + 5 * Math.exp(-out * 2); return [x(TOP) + Math.cos(a) * wide, tall(TOP) + lift + sin(a) * wide, out ? emblem.offsetWidth * 0.045 : 0]; }
      if (last && k < TOP) return hop(k, max(0, min(1, f * 1.5 - (TOP - 1 - k) * 0.1)), 0.16, 0.8 + (TOP - 1 - k) * 0.22);
      return k ? [0, 0, 0] : hop(i, f, 0.2, 0.75);
    }));
    gl.uniform3fv(U.dropColors, won || last ? colors : items.flatMap(() => colors.slice(i * 3, i * 3 + 3)));
    gl.uniform1f(U.w, step * 0.42); gl.uniform1f(U.t, t);
    items.forEach((li, k) => { li.style.setProperty('--up', `${-tall(k)}px`); });
    const rank = max(0, min(N - 1, Math.floor(at + 0.45)));
    if (rank !== now) { now = rank; items.forEach((li, k) => li.classList.toggle('got', k <= rank)); onRank(rank); }
  });
  if (!view) return null;
  return {
    ...view,
    size() { view.size(); const r = ladder.getBoundingClientRect(); lift = items[TOP].offsetHeight - emblem.offsetTop - emblem.offsetHeight / 2; left = r.left - canvas.getBoundingClientRect().left; step = r.width / N; },
    // Which rank to hop to. The drop always finishes its hop, so it never rests behind a name.
    go(where) { to = where; },
    run(dt) {
      t += dt;
      const go = to - at, most = (go > 0 && at >= TOP - 1 ? 0.75 : max(1.9, Math.abs(go) * 3)) * dt; // the last hop takes its time
      at += max(-most, min(most, go));
      const was = won;
      won = at > TOP - 0.4 ? won + dt : 0;
      if (won && !was && emblem.animate) emblem.animate([{ transform: 'scale(0.3) rotateY(0deg)' }, { transform: 'scale(1.35) rotateY(900deg)', offset: 0.6 }, { transform: 'scale(1) rotateY(1080deg)' }], { duration: 1500, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
      items.forEach((_, i) => {
        const late = (TOP - i) * 0.08; // the landing travels back down the stairs
        if (i < TOP && was < late && won >= late) speed[i] += 2.4;
        speed[i] += ((goal(i) - up[i]) * 130 - speed[i] * (i === TOP ? 10 : 13)) * dt; up[i] += speed[i] * dt;
      });
      view.run(dt);
    }
  };
};

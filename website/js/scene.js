// The room behind the giant word. Every preset has its own, always moving at its own steady pace, and its own way of taking over from the last one.
window.createScene = function createScene(canvas) {
  'use strict';
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  if (!gl) return null;
  const IDS = ['original', 'slowed', 'nightcore', '8d', 'bathroom', 'ethereal', 'soulbleed', 'vhs'];
  const TAKES = [0.9, 1.8, 0.5, 1.2, 1.1, 1.7, 1.5, 0.75]; // seconds each one needs to take over
  const VS = 'out vec2 q; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); q = vec2(p.x, 1.-p.y); gl_Position = vec4(p*2.-1., 0., 1.); }';
  const FS = `
  in vec2 q; out vec4 o;                     // q: 0..1, y down
  uniform float asp, t, turn, dial, k; uniform int a, b; uniform vec3 ca, cb;
  float hash(float x){ return fract(sin(x*127.1)*43758.5453); }
  float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x), mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x), f.y); }
  // Specks drifting through the air: one in each cell of a moving grid, some cells empty.
  float specks(vec2 p, float n, float size){
    vec2 g = p*n, c = floor(g); float h = hash2(c);
    vec2 at = vec2(hash2(c+3.1),hash2(c+7.7))*.6+.2;
    return smoothstep(size, size*.3, length(g-c-at))*step(.55,h)*(.4+.6*sin(t*(.6+h*2.)+h*40.));
  }
  // Light (+) or shadow (-) laid over the preset's color.
  float room(int id, vec2 p){
    if (id==0) {                             // rings from a drop
      float d = length((p-vec2(asp*.36,.36))*vec2(1.,1.5));
      return sin(d*24.-t*3.)*exp(-d*1.3)*.5;
    } else if (id==1) {                      // folds of syrup
      float w = noise(p*vec2(1.1,.7)+vec2(0.,-t*.07));
      w = noise(p*vec2(1.5,.8)+w*2.2-vec2(t*.03,t*.11));
      return sin(w*13.)*.75;
    } else if (id==2) {                      // speed lines
      float row = floor((p.y+p.x*.22)*34.), r = hash(row);
      float s = smoothstep(.62,1.,fract(p.x*(.25+r*.35)+t*(.9+r*1.8)+r*9.))*step(.42,hash(row+7.));
      return s*.8-.12 + max(0.,specks(p+vec2(t*.55,-t*.12),7.,.09))*1.4;
    } else if (id==3) {                      // rings around a source that circles the head
      vec2 c = vec2(asp*(.5+.42*sin(turn)), .38+.2*cos(turn));
      float d = length((p-c)*vec2(1.,1.4));
      return sin(d*30.-t*5.)*.5*exp(-d*.7)*.9 + .7*exp(-d*3.2);
    } else if (id==4) {                      // tiles, and the light from behind the door
      vec2 g = abs(fract(p*8.)-.5);
      float line = smoothstep(.455,.485,max(g.x,g.y)), open = .05+dial*.95;
      float x = (asp-p.x)/(.25+p.y*.9);
      float light = smoothstep(open*1.5+.12, open*1.5-.05, abs(x-.35));
      return -line*.6 + light*.65 + (hash2(floor(p*8.))-.5)*.16;
    } else if (id==5) {                      // light through high windows
      float s = (p.x-asp*.62)/(p.y+.55);
      return (noise(vec2(s*8.+t*.06, t*.13))-.35)*1.5*(1.-q.y*.5) + (noise(p*2.+t*.08)-.5)*.7 + .08
        + max(0.,specks(p+vec2(sin(t*.2)*.1,t*.035),9.,.07))*1.6 + max(0.,specks(p+vec2(2.,t*.06),5.,.06))*1.6;
    } else if (id==6) {                      // the wall bleeds
      float n = noise(vec2(p.x*10., 2.))*.7 + noise(vec2(p.x*31., 5.))*.3;
      float edge = n*1.15 + .05*sin(t*.5+n*30.);
      return -smoothstep(edge+.012, edge-.012, q.y)*(.55+.45*q.y/max(edge,.1)) + .16*exp(-pow((q.x-.4)*3.,2.));
    }
    float y = fract(q.y*1.1-t*.17), bar = smoothstep(0.,.02,y)*smoothstep(.2,.13,y); // a worn tape
    float n = hash2(floor(p*vec2(70.,200.))+floor(t*24.));
    return bar*(n*1.5-.25) + (n-.5)*.22 + (hash(floor(q.y*22.)+floor(t*9.))>.93 ? .5 : 0.)*.5;
  }
  // How much of the new preset has arrived at this spot.
  float arrive(int id, vec2 p){
    float e = .004;
    if (id==0) { float d = length(p-vec2(asp*.36,.36)); return smoothstep(e,-e, d-k*asp*1.15); }
    if (id==1) return smoothstep(e,-e, q.y-(k*1.5-.35+.33*noise(vec2(p.x*2.4,1.))));                     // pours down, thick
    if (id==2) { float u = q.x+(q.y-.5)*.3+(hash(floor(q.y*11.))-.5)*.5; return smoothstep(-e,e, u-(1.45-k*2.)); } // slashes in
    if (id==3) { float r = atan(p.x-asp*.5, .45-p.y)/6.28318; return smoothstep(e,-e, fract(r+1.)-k*1.01); }  // goes around once
    if (id==4) return smoothstep(-e,e, q.x-(1.-k*(1.02+.3*q.y*(1.-k))));                                 // a door swings open
    if (id==5) return smoothstep(0.,.3, k*1.35-.05-noise(p*2.6)*.7-noise(p*7.)*.3);                      // fog
    if (id==6) { float n = noise(vec2(p.x*10.,2.))*.7+noise(vec2(p.x*31.,5.))*.3; return smoothstep(e,-e, q.y-k*(.25+n*1.1)*(1.+k*3.2)); } // runs down the wall
    return step(hash(floor(q.y*26.)+floor(k*9.)*3.), k*1.08-.04);                                         // bad tracking
  }
  vec3 paint(int id, vec3 c, vec2 p){
    float s = clamp(room(id,p),-1.,1.2);
    // Calm behind the text, so it always stays readable.
    s *= mix(.36, .1, smoothstep(.44,.6,q.y));
    return s > 0. ? mix(c, vec3(1.), s) : mix(c, c*.12, -s*1.5);
  }
  void main(){
    vec2 p = vec2(q.x*asp, q.y);
    vec3 c = paint(b, cb, p);
    if (k < 1.) c = mix(paint(a, ca, p), c, arrive(b,p));
    o = vec4(c + (hash2(gl_FragCoord.xy)-.5)/200., 1.);
  }`;
  let U;
  try {
    const { p, u } = window.InkGL.program(gl, VS, FS, ['asp', 't', 'turn', 'dial', 'k', 'a', 'b', 'ca', 'cb']);
    gl.useProgram(p); U = u;
  } catch (e) { console.warn('Scene is off:', e.message); return null; }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); canvas.hidden = true; });

  const pace = window.InkGL.pace(0.7, 0.3);
  let from = 0, to = 0, cFrom = [0, 0, 0], cTo = [0, 0, 0], k = 1, t = 20;

  function draw(turn = 0, dial = 0) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1f(U.asp, canvas.width / canvas.height); gl.uniform1f(U.t, t);
    gl.uniform1f(U.turn, turn); gl.uniform1f(U.dial, dial);
    gl.uniform1f(U.k, k); gl.uniform1i(U.a, from); gl.uniform1i(U.b, to); gl.uniform3fv(U.ca, cFrom); gl.uniform3fv(U.cb, cTo);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function size() {
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * pace.quality)); canvas.height = Math.max(1, Math.round(canvas.clientHeight * pace.quality));
  }
  return {
    size, draw,
    get moving() { return k < 1; },
    preset(id, color, still) {
      const next = IDS.indexOf(id), c = window.InkGL.rgb(color);
      if (next !== to) { from = to; cFrom = cTo; to = next; k = still ? 1 : 0; }
      cTo = c;
    },
    run(dt, input) {
      t = (t + dt) % 3600;
      if (k < 1) k = Math.min(1, k + dt / TAKES[to]);
      draw(input.angle, input.dial);
      pace.check(dt, () => { size(); draw(input.angle, input.dial); });
    }
  };
};

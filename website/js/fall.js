// One drop leaks from the header, runs down the edge of the page as you scroll, then lets go by the downloads and grows into
// the 3D logo. Only moves while something changes. el: holds the thread and the drop. canvas: where the logo will be.
window.createFall = function createFall(el, canvas) {
  'use strict';
  const [thread, drop] = el.children, { max, min, exp, abs, sin, PI } = Math, TOP = 64; // the header's height
  let y = 0, v = 0, land = 0, grown = 0, speed = 0, id = 0, before = 0, on = false;
  let big = null; // the 3D drop from drop.js, once it has been made
  const unit = () => min(1, canvas.clientWidth / canvas.clientHeight) * canvas.clientHeight * 0.298; // pixels for one unit of its model
  function frame(now) {
    const dt = before ? min((now - before) / 1000, 0.05) : 1 / 60;
    before = now;
    const wide = document.documentElement.clientWidth, high = innerHeight, r = canvas.getBoundingClientRect();
    const edge = (wide - min(1216, wide - (wide > 820 ? 48 : 40))) / 2, w = min(26, edge * 0.62), h = w * 76 / 52;
    // Lands once the logo's place is well in view, or the page has no more to scroll.
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2 + unit() * 0.08, ahead = cy - high * 0.74;
    const there = big && (ahead <= 0 || scrollY + high >= document.documentElement.scrollHeight - 2);
    const goal = TOP + h * 0.75 + (high * 0.8 - TOP - h) * min(1, scrollY / max(1, scrollY + ahead)), was = y;
    y = y ? y + (goal - y) * (1 - exp(-dt * 9)) : goal;
    v += ((y - was) / dt - v) * (1 - exp(-dt * 14));
    // Going back up, the logo shrinks to a drop first, then flies home.
    land = there ? min(1, land + dt / 0.85) : grown < 0.03 ? max(0, land - dt / 0.6) : land;
    const full = there && land === 1 ? 1 : 0;
    speed += ((full - grown) * 90 - speed * (full ? 9 : 19)) * dt; grown = max(0, grown + speed * dt);
    if (!full && grown < 0.03) { grown = 0; speed = 0; }
    const f = land * land * (3 - 2 * land), pull = max(-0.3, min(0.55, v / 2200)) * (1 - f), x = wide - edge / 2;
    drop.style.width = `${w}px`;
    drop.style.transform = `translate(${x + (cx - x) * f - w / 2}px, ${y + (cy - y) * f - sin(f * PI) * high * 0.12 - h / 2}px) rotate(${sin(f * PI) * 65}deg) scale(${1 - pull * 0.4}, ${1 + pull})`;
    thread.style.transform = `translate(${x - 2}px, ${TOP}px) scaleY(${max(0, y - h * 0.4 - TOP) * max(0, 1 - land * 4)})`;
    el.style.visibility = land === 1 ? 'hidden' : ''; canvas.style.visibility = land === 1 ? '' : 'hidden';
    const small = h / (unit() * 2.36);
    if (big) big.grow(small + (1 - small) * grown, grown);
    const still = abs(goal - y) < 0.3 && abs(v) < 3 && (there ? land === 1 : land === 0) && abs(full - grown) < 0.002 && abs(speed) < 0.02;
    id = still ? 0 : requestAnimationFrame(frame);
  }
  const wake = () => { if (on && !id) { before = 0; id = requestAnimationFrame(frame); } };
  addEventListener('scroll', wake, { passive: true });
  addEventListener('resize', wake);
  // Switched off, the logo simply stands in its place.
  return {
    become(drop3d) { big = drop3d; if (on) { big.grow(0, 0); wake(); } },
    on(yes) {
      on = yes; el.hidden = !yes;
      if (on) return wake();
      cancelAnimationFrame(id); id = 0;
      canvas.style.visibility = '';
      if (big) { big.grow(1, 1); big.draw(); }
    }
  };
};

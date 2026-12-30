// New Year countdown (on Home) and the one-time thank-you card at local midnight. From the desktop app
// (src/renderer/new-year.js), changed for the phone and to work every year instead of only for 2027.
// The time left always comes from the clock, never from a counter, so sleep or a clock change can't make it drift.
(function () {
  'use strict';

  const LEAD_DAYS = 7;
  const GRACE_DAYS = 7;
  const SETTLE_MS = 5000; // same quiet start as the Android notice
  const DAY = 86400000;
  const HOUR = 3600000;

  // Built from local date parts each time: right across daylight saving and a time zone change while the app is open.
  const dayOf = (year, offset) => new Date(year, 0, 1 + offset, 0, 0, 0, 0).getTime();
  // The year being counted down to or celebrated: this one until the card's days are over, then the next.
  const yearAt = (now) => { const y = new Date(now).getFullYear(); return now < dayOf(y, GRACE_DAYS) ? y : y + 1; };

  function phaseAt(now) {
    const y = yearAt(now);
    if (now < dayOf(y, -LEAD_DAYS)) return 'before';
    return now < dayOf(y, 0) ? 'countdown' : 'celebrate';
  }

  function format(left) {
    const two = (n) => String(n).padStart(2, '0');
    if (left > DAY) {
      const m = Math.ceil(left / 60000);
      return `${Math.floor(m / 1440)}d ${two(Math.floor(m / 60) % 24)}h ${two(m % 60)}m`;
    }
    const s = Math.max(0, Math.ceil(left / 1000));
    if (s <= 10) return String(s);
    const tail = `${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
    return left > HOUR ? `${two(Math.floor(s / 3600))}:${tail}` : (s === 3600 ? '60:00' : tail);
  }

  if (typeof module !== 'undefined') { module.exports = { yearAt, dayOf, phaseAt, format }; return; }

  const SL = window.SL;
  const $ = (id) => document.getElementById(id);
  const pill = $('new-year-pill');
  const time = $('new-year-time');
  const ring = $('new-year-ring');
  const live = $('new-year-live');
  const label = pill.querySelector('.sl-ny-label');
  const dialog = $('new-year');
  const card = dialog.querySelector('.sl-ny-card');
  const canvas = dialog.querySelector('canvas');

  let skew = 0; // the console preview moves the clock, nothing else
  let preview = false;
  let settled = false;
  let timer = null;
  let closing = null;
  let raf = 0;

  const now = () => Date.now() + skew;
  const seenKey = () => `soulleak:newyear:${yearAt(now())}:seen:${SL.activeAccount}`;
  // A preview has its own flag, so trying it never uses up the real celebration.
  const flag = () => seenKey() + (preview ? ':preview' : '');

  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Fullscreen lyrics are fine to appear over; another sheet, a ceremony, the floating player or typing is not.
  const waiting = () => document.hidden || !settled || SL.ceremonyBusy() || !!document.querySelector('.vr');

  function tick() {
    clearTimeout(timer);
    const phase = phaseAt(now());
    const year = yearAt(now());
    const left = dayOf(year, 0) - now();
    pill.hidden = phase !== 'countdown';
    if (phase === 'countdown') { label.textContent = `To ${year}`; showTime(left, year); }
    if (phase !== 'celebrate') close();
    if (phase === 'celebrate' && !dialog.open && !localStorage.getItem(flag()) && !waiting()) open(year);

    if (document.hidden) return; // coming back to the window ticks again
    let wait = HOUR;
    if (phase === 'before') wait = Math.min(HOUR, dayOf(year, -LEAD_DAYS) - now());
    if (phase === 'countdown') { const unit = left > DAY ? 60000 : 1000; wait = left % unit || unit; }
    if (phase === 'celebrate' && !localStorage.getItem(flag())) wait = 1000;
    timer = setTimeout(tick, wait);
  }

  const SPOKEN = { 3600: '1 hour', 600: '10 minutes', 60: '1 minute', 10: '10 seconds' };
  function showTime(left, year) {
    const text = format(left);
    if (time.textContent === text) return;
    time.textContent = text;
    const s = Math.ceil(left / 1000);
    if (SPOKEN[s]) live.textContent = `${SPOKEN[s]} to ${year}`;
    pill.classList.toggle('last', s <= 10);
    if (s > 10 || calm()) return;
    const power = (11 - s) / 10; // each second lands a little harder than the one before
    const timing = { duration: 850, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
    ring.animate([{ transform: 'scale(0.6)', opacity: 0.35 + 0.6 * power }, { transform: `scale(${1.3 + 1.2 * power})`, opacity: 0 }], timing);
    time.animate([{ transform: `scale(${1 + 0.35 * power})` }, { transform: 'none' }], timing);
  }

  function open(year) {
    localStorage.setItem(flag(), '1');
    clearTimeout(closing);
    dialog.classList.remove('closing');
    $('new-year-title').textContent = `Happy New Year ${year}`;
    dialog.querySelector('.sl-ny-btn').textContent = `Here’s to ${year}`;
    const rank = SL.RANKS[SL.rankIndexFor(SL.stats.total)];
    $('new-year-rank').hidden = false;
    $('new-year-emblem').innerHTML = window.SoulleakRankEmblems.emblem(rank.id, false);
    $('new-year-rank-name').textContent = rank.title;
    dialog.showModal(); // the browser's top layer: above fullscreen lyrics too, and it gives focus back on close
    if (!calm()) burst();
  }

  function close() {
    if (!dialog.open || dialog.classList.contains('closing')) return;
    stopBurst();
    dialog.classList.add('closing');
    closing = setTimeout(() => { dialog.close(); dialog.classList.remove('closing'); }, 180);
  }

  // Keys stay in the card: no play/pause, seeking or volume behind it.
  function onKey(e) {
    if (!dialog.open) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const buttons = ['.sl-ny-btn', '.sl-ny-close'].map((c) => dialog.querySelector(c));
    const at = buttons.indexOf(document.activeElement);
    if (e.key === 'Tab') buttons[at === 0 ? 1 : 0].focus();
    if (e.key === 'Escape' || ((e.key === 'Enter' || e.key === ' ') && at >= 0)) close();
  }

  // ---------- particles ----------

  function stopBurst() {
    cancelAnimationFrame(raf);
    raf = 0;
    canvas.width = canvas.height = 0;
  }

  // Soft shapes are drawn once and stamped: a live canvas blur or gradient per piece would be slow.
  function stamp(size, draw) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'));
    return c;
  }

  function burst() {
    stopBurst();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = dialog.clientWidth;
    const h = dialog.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    const violet = getComputedStyle(canvas).color;
    const tones = [[violet, '#d6c8ff'], ['#5b5768', '#dcdae6'], [violet, '#d6c8ff'], ['#a98f5c', '#f0dfb4']]; // [shade, shine]
    const blurred = tones.map(([shade]) => stamp(96, (c) => { c.filter = 'blur(7px)'; c.fillStyle = shade; c.fillRect(34, 22, 28, 52); }));
    const glows = tones.map(([, shine]) => stamp(64, (c) => {
      const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, shine);
      g.addColorStop(0.18, shine);
      g.addColorStop(1, `${shine}00`);
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    }));
    const rnd = (a, b) => a + Math.random() * (b - a);
    const halfW = card.offsetWidth / 2;
    const halfH = card.offsetHeight / 2;
    const bits = [];
    for (let i = 0; i < 128; i++) { // ribbons in three depths: far, middle, and a few close and out of focus
      const side = i % 2 ? 1 : -1;
      const near = i % 13 === 0;
      const depth = near ? rnd(1.7, 2.3) : rnd(0.5, 1.2);
      const angle = -Math.PI / 2 + side * rnd(-0.2, 1.15);
      const speed = rnd(620, 1500) * (near ? 1.1 : 0.55 + depth * 0.45);
      bits.push({ x: w / 2 + side * (halfW + rnd(-24, 56)), y: h / 2 + rnd(-0.6, 1) * halfH,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, pull: 340 + 130 * depth,
        at: rnd(0, 0.35), life: rnd(4.2, 5.5), drag: rnd(1.2, 1.9), w: rnd(4, 8) * depth, h: rnd(8, 18) * depth,
        alpha: near ? rnd(0.35, 0.5) : Math.min(1, 0.25 + depth * 0.7), near,
        turn: rnd(0, 6.3), spin: rnd(-2.5, 2.5), flip: rnd(0, 6.3), flipSpeed: rnd(3, 9), tone: Math.floor(rnd(0, tones.length)) });
    }
    for (let i = 0; i < 46; i++) { // embers drift up one by one from around the card, each on its own path and time
      const angle = rnd(0, Math.PI * 2);
      const heading = -Math.PI / 2 + rnd(-1.1, 1.1);
      const speed = rnd(90, 420);
      bits.push({ ember: true, x: w / 2 + Math.cos(angle) * (halfW + rnd(0, 90)), y: h / 2 + Math.sin(angle) * (halfH + rnd(0, 50)),
        vx: Math.cos(heading) * speed, vy: Math.sin(heading) * speed, pull: rnd(-20, 90), at: rnd(0, 2.4) ** 1.2,
        life: rnd(1.1, 2.8), drag: rnd(0.8, 1.8), size: rnd(4, 13), tail: i % 3 ? 0 : rnd(0.06, 0.14), alpha: rnd(0.45, 0.95),
        beat: rnd(5, 11), tone: i % 4 === 0 ? 0 : (i % 4 === 1 ? 1 : 3) });
    }
    let start = 0;
    let last = 0;
    raf = requestAnimationFrame(function newYearFrame(t) {
      if (document.hidden) { stopBurst(); return; }
      if (!start) start = last = t;
      const age = (t - start) / 1000;
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      let alive = false;
      for (const p of bits) {
        const own = age - p.at;
        if (own > p.life) continue;
        alive = true;
        if (own < 0) continue;
        const slow = Math.exp(-p.drag * dt);
        p.vx *= slow;
        p.vy = p.vy * slow + p.pull * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const fade = Math.min(1, (p.life - own) / 1.2);
        if (p.ember) {
          const glow = p.alpha * fade * Math.min(1, own * 6) * (0.8 + 0.2 * Math.sin(own * p.beat));
          for (let k = p.tail ? 7 : 0; k >= 0; k--) { // the trail: the same soft dot, smaller and fainter behind it
            const back = (k / 7) * p.tail;
            const size = p.size * (1 - k * 0.1);
            ctx.globalAlpha = glow * (1 - k / 8) ** 2;
            ctx.drawImage(glows[p.tone], p.x - p.vx * back - size / 2, p.y - p.vy * back - size / 2, size, size);
          }
          continue;
        }
        const face = Math.cos(p.flip += p.flipSpeed * dt);
        ctx.save();
        ctx.globalAlpha = p.alpha * fade;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.turn += p.spin * dt);
        ctx.scale(Math.max(0.12, Math.abs(face)), 1);
        if (p.near) ctx.drawImage(blurred[p.tone], -p.w * 1.7, -p.h * 0.95, p.w * 3.4, p.h * 1.9);
        else {
          ctx.fillStyle = tones[p.tone][face > 0.55 ? 1 : 0]; // catches the light as it turns, like foil
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        }
        ctx.restore();
      }
      if (alive) raf = requestAnimationFrame(newYearFrame);
      else stopBurst();
    });
  }

  // ---------- start ----------

  window.addEventListener('keydown', onKey, true); // added before app.js loads, so it runs before the app's shortcuts
  dialog.addEventListener('click', (e) => { if (!e.target.closest('.sl-ny-card') || e.target.closest('button')) close(); });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopBurst(); tick(); });
  window.addEventListener('focus', tick);

  SL.hooks.closeNewYear = () => { if (!dialog.open) return false; close(); return true; };
  // Home is redrawn often; the same countdown moves into the new one.
  SL.hooks.homeTop = (home) => home.prepend(pill);
  SL.hooks.homeTop($('view-home'));
  setTimeout(() => { settled = true; tick(); }, SETTLE_MS);
  tick();

  // For testing: '10s' | 'now' | 'reset'.
  window.SoulNewYear = (mode) => {
    const y = yearAt(Date.now());
    clearTimeout(closing);
    dialog.classList.remove('closing');
    if (dialog.open) dialog.close();
    preview = mode !== 'reset';
    skew = mode === '10s' ? dayOf(y, 0) - 10400 - Date.now() : mode === 'now' ? dayOf(y, 0) - Date.now() : 0;
    localStorage.removeItem(`${seenKey()}:preview`);
    tick();
  };
})();

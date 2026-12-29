(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const audio = window.SoulleakAudio;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const mouse = matchMedia('(hover: hover) and (pointer: fine)');

  // ---- Menu (a <dialog>, so focus and Escape are the browser's job) ----
  const menu = $('menu');
  $('menu-open').addEventListener('click', () => menu.showModal());
  menu.addEventListener('click', (e) => { if (e.target === menu || e.target.closest('a, button')) menu.close(); });
  matchMedia('(min-width: 821px)').addEventListener('change', (e) => { if (e.matches && menu.open) menu.close(); });

  // ---- The giant word: the brand at rest, then the name of the preset. Decoration, so screen readers skip it. ----
  const word = $('word');
  let letters = [];
  const canvas = $('leak'), hero = canvas.parentElement;
  const scene = window.createScene($('scene')); // null without WebGL 2: the plain color behind it shows instead
  const ink = window.createInk(canvas, word); // null without WebGL 2: the header then simply ends in a straight edge
  const WORDS = { original: 'Soulleak', slowed: 'Slowed', nightcore: 'Nightcore', '8d': '8D', bathroom: 'Bathroom', ethereal: 'Ethereal', soulbleed: 'Soulbleed', vhs: 'VHS' };
  function fitWord() {
    word.style.fontSize = '';
    const w = word.firstElementChild, max = word.clientWidth;
    if (w.offsetWidth > max) word.style.fontSize = `${parseFloat(getComputedStyle(word).fontSize) * max / w.offsetWidth}px`;
    // Where each letter stands, so the mouse can pull on the nearest ones.
    letters = [...w.children].map((el) => ({ el, x: el.offsetLeft + el.offsetWidth / 2, pull: 0 }));
  }
  function showWord(id) {
    const w = document.createElement('span');
    w.className = 'w';
    w.append(...[...WORDS[id]].map((c, i) => {
      const l = document.createElement('span');
      l.className = 'l'; l.textContent = c;
      l.style.setProperty('--i', i); l.style.setProperty('--r', ((i * 7 + 3) % 11) / 10);
      return l;
    }));
    word.replaceChildren(w);
    fitWord();
    if (ink) ink.shape();
  }
  // The old name leaves quickly; the new one arrives the way its preset sounds.
  const ENTER = {
    original: [700, 25, [{ transform: 'translateY(0.35em) scaleY(0.6)', opacity: 0 }, { transform: 'none', opacity: 1 }]],
    slowed: [1900, 130, [{ transform: 'translateY(-0.9em) scaleY(1.7)', opacity: 0 }, { transform: 'translateY(0.04em) scaleY(1.1)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }]],
    nightcore: [260, 22, [{ transform: 'translateX(2.4em) skewX(-32deg)', opacity: 0 }, { transform: 'translateX(-0.05em) skewX(9deg)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }]],
    '8d': [1200, 140, [{ transform: 'rotateY(-200deg) scale(0.4)', opacity: 0 }, { transform: 'none', opacity: 1 }]],
    bathroom: [1100, 0, [{ filter: 'blur(26px)', opacity: 0 }, { filter: 'blur(0)', opacity: 1 }]],
    ethereal: [1800, 110, [{ transform: 'translateY(0.5em) rotate(8deg)', filter: 'blur(14px)', opacity: 0 }, { transform: 'none', filter: 'blur(0)', opacity: 1 }]],
    soulbleed: [1100, 90, [{ transform: 'scaleY(0)', transformOrigin: '50% 0', opacity: 1 }, { transform: 'scaleY(1.12)', transformOrigin: '50% 0', opacity: 1, offset: 0.75 }, { transform: 'none', transformOrigin: '50% 0', opacity: 1 }]],
    vhs: [520, 35, [{ transform: 'translateX(-0.5em) skewX(30deg)', opacity: 1, easing: 'steps(1)' }, { transform: 'translateX(0.3em) skewX(-20deg)', opacity: 0.3, easing: 'steps(1)' }, { transform: 'translateX(-0.1em)', opacity: 1, easing: 'steps(1)' }, { transform: 'none', opacity: 1 }]]
  };
  function swapWord(id) {
    const old = word.firstElementChild;
    showWord(id);
    if (calm.matches) return;
    old.classList.replace('w', 'old');
    word.append(old);
    const away = old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
    away.onfinish = () => old.remove();
    const [duration, gap, steps] = ENTER[id];
    letters.forEach((l, i) => {
      const how = { duration, delay: i * gap, fill: 'backwards', easing: 'cubic-bezier(0.22, 0.8, 0.3, 1)' };
      // Added on top of the letter's own steady motion, so it never jumps when the entrance ends.
      l.el.animate(steps.map(({ opacity, filter, ...move }) => move), { ...how, composite: 'add' });
      l.el.animate(steps.map(({ opacity = 1, filter = 'blur(0)', offset = null, easing }) => ({ opacity, filter, offset, ...(easing && { easing }) })), how);
    });
  }
  const slide = (el, from, to, ms) => { if (!calm.matches) el.animate([{ transform: `translateX(${from})` }, { transform: `translateX(${to})` }], { duration: ms, easing: 'cubic-bezier(0.22, 0.8, 0.3, 1)' }); };
  showWord('original');
  slide(word, '14%', '0', 900);
  new ResizeObserver(fitWord).observe(word);
  document.fonts.ready.then(fitWord);

  // ---- Presets ----
  const NOTES = {
    original: 'The song, left alone',
    slowed: '18% slower, lower, and further away',
    nightcore: '25% faster and higher',
    '8d': 'Circles your head. Wear headphones',
    bathroom: 'The party is behind the door. Open it',
    ethereal: 'A cathedral with the lights off',
    soulbleed: 'The middle drains out, the ghost stays',
    vhs: 'A worn tape on a 90s TV'
  };
  const DIALS = { bathroom: ['Door', 0], vhs: ['Tape Wear', 50] };
  const play = $('play'), strip = $('strip'), pick = $('strip-preset'), note = $('deck-note'), dial = $('dial'), dialIn = $('dial-in');
  const inkColor = []; // called when the preset's color changes
  let preset = 'original', used = false, deckSeen = true;
  const showStrip = () => { strip.hidden = !used || deckSeen; };
  new IntersectionObserver(([e]) => { deckSeen = e.isIntersecting; showStrip(); }).observe($('presets'));

  function setPlaying(on) {
    root.classList.toggle('on', on);
    for (const b of [play, $('strip-play')]) b.setAttribute('aria-label', on ? 'Pause' : 'Play');
    if (on) used = true;
    showStrip();
    if (on) wake();
  }
  async function start() {
    setPlaying(true);
    if (!audio.ready) note.textContent = 'Warming up the band…';
    try {
      await audio.play();
      note.textContent = NOTES[preset];
      wake();
    } catch (err) {
      setPlaying(false);
      note.textContent = 'This browser can’t play the demo. The app still can';
    }
  }
  function showDial() {
    const d = DIALS[preset];
    dial.hidden = !d;
    if (!d) return;
    $('dial-name').textContent = d[0];
    dialIn.value = d[1];
    applyDial();
  }
  function applyDial() {
    DIALS[preset][1] = Number(dialIn.value);
    $('dial-out').textContent = `${dialIn.value}%`;
    root.style.setProperty('--dial', dialIn.value / 100);
    audio.setDial(preset, dialIn.value / 100);
    if (ink) ink.preset(preset, color());
    if (scene) { scene.preset(preset, color(), calm.matches); if (calm.matches) scene.draw(0, dialIn.value / 100); }
    wake();
  }
  dialIn.addEventListener('input', applyDial);
  for (const b of [play, $('strip-play')]) b.addEventListener('click', () => {
    if (root.classList.contains('on')) { audio.pause(); setPlaying(false); } else start();
  });
  function choose(id) {
    if (id !== preset) swapWord(id);
    preset = pick.value = id;
    root.dataset.fx = preset;
    if (scene) { scene.preset(preset, color(), calm.matches); if (calm.matches) scene.draw(0, dialIn.value / 100); }
    if (ink) { ink.preset(preset, color()); if (calm.matches) ink.draw(); }
    wake();
    inkColor.forEach((f) => f());
    for (const x of $('presets').children) x.setAttribute('aria-pressed', x.dataset.preset === id);
    note.textContent = NOTES[preset];
    audio.setPreset(preset);
    showDial();
    if (!root.classList.contains('on')) start();
  }
  for (const b of $('presets').children) pick.add(new Option(b.textContent, b.dataset.preset));
  $('presets').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) choose(b.dataset.preset); });
  pick.addEventListener('change', () => choose(pick.value));

  // ---- The visitor's own song. The file is read here and never uploaded. ----
  const ownNote = $('own-note'), ownHint = ownNote.textContent, file = $('own-file');
  const NOT_AUDIO = 'Only audio files work here: MP3, WAV, M4A, AAC, FLAC, OGG or OPUS.';
  let asked = 0;
  async function useSong(f) {
    // The file picker can be switched to "All files", and dropping a file skips it.
    if (!/\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(f.name)) { ownNote.textContent = NOT_AUDIO; return; }
    const ask = ++asked;
    ownNote.textContent = 'Opening your song…';
    try {
      const song = await audio.decode(f);
      if (ask !== asked) return; // another file was picked meanwhile
      audio.setSong(song);
      const name = f.name.replace(/\.[^.]+$/, '');
      $('own-label').textContent = $('strip-name').textContent = name;
      ownNote.textContent = 'Now pick a preset. The file stays on your device.';
      $('own-off').hidden = false;
      if (root.classList.contains('on')) return;
      // Browsers keep a page silent until its first click, and dropping a file doesn't count as one.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) ownNote.textContent = 'Your song is ready. Press play.';
      else start();
    } catch (err) {
      if (ask === asked) ownNote.textContent = err.message === 'video' ? NOT_AUDIO : err.message === 'long' ? 'That one is too long for the page. Pick a song under 15 minutes.' : 'This browser can’t read that file. Try an MP3, M4A or WAV.';
    }
  }
  $('own-pick').addEventListener('click', () => { audio.unlock(); file.click(); });
  file.addEventListener('change', () => { if (file.files[0]) useSong(file.files[0]); file.value = ''; });
  $('own-off').addEventListener('click', async () => {
    asked++;
    await audio.prepare();
    audio.setSong(null);
    $('own-label').textContent = 'Use your own song';
    $('strip-name').textContent = 'Demo loop';
    ownNote.textContent = ownHint;
    $('own-off').hidden = true;
    $('own-pick').focus();
    if (!root.classList.contains('on')) start();
  });
  const hasFile = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  addEventListener('dragover', (e) => { if (hasFile(e)) { e.preventDefault(); root.classList.add('dropping'); } });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) root.classList.remove('dropping'); });
  addEventListener('drop', (e) => {
    if (!hasFile(e)) return;
    e.preventDefault();
    root.classList.remove('dropping');
    if (e.dataTransfer.files[0]) useSong(e.dataTransfer.files[0]);
  });

  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 600));
  addEventListener('load', () => idle(() => audio.prepare().catch(() => {})));

  // ---- The ink: poured by the music, stirred by the mouse, and it lands on the giant word (see liquid.js) ----
  let pointer = null, listen = null, raf = 0, last = 0, seen = true, opening = 0, calmSince = 0, inkReady = false;

  const hear = (dt) => (listen = listen || window.createListener(audio.analyser, ink.streams))(dt);

  function frame(now) {
    raf = 0;
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60;
    last = now;
    const live = audio.sounding && audio.analyser;
    const input = { pointer, turn: Math.sin(audio.time * 0.2 * Math.PI) };
    if (live && ink) {
      Object.assign(input, hear(dt));
    } else if (opening > 0) {
      opening -= dt;
      input.levels = Array.from({ length: ink.streams }, (_, s) => Math.max(0, Math.sin(opening * 5 + s * 2.4)) * 0.8);
    }
    const speed = inkReady ? ink.run(dt, input) : 0;
    if (scene) scene.run(dt, { angle: audio.time * 0.2 * Math.PI, dial: dialIn.value / 100 });
    pullLetters();
    // Rest when nothing pours and the ink has settled, or after 5 seconds at the latest.
    const busy = live || opening > 0 || (scene && scene.moving);
    if (busy) calmSince = now;
    if (busy || (now - calmSince < 5000 && speed > 0.03)) wake(true);
  }
  // Letters near the mouse stretch up towards it. `scale` stacks with the preset's own transform.
  function pullLetters() {
    const at = pointer && word.getBoundingClientRect(), c = canvas.getBoundingClientRect();
    letters.forEach((l) => {
      const over = pointer && pointer.y + c.top > at.top - 60 && pointer.y + c.top < at.bottom + 40;
      l.pull += ((over ? Math.exp(-((pointer.x + c.left - at.left - l.x) ** 2) / 14000) : 0) - l.pull) * 0.14;
      l.el.style.scale = `1 ${(1 + l.pull * 0.12).toFixed(4)}`;
    });
  }
  // The loop only runs while there is something to move, on screen, in a visible tab.
  function wake(going) {
    if (!(ink || scene) || raf || !seen || document.hidden || calm.matches) return;
    if (going !== true) { last = 0; calmSince = performance.now(); }
    raf = requestAnimationFrame(frame);
  }
  function rest() { cancelAnimationFrame(raf); raf = 0; }
  const color = () => getComputedStyle(hero).backgroundColor;
  if (scene) {
    scene.preset(preset, color(), true);
    new ResizeObserver(() => { scene.size(); scene.draw(0, dialIn.value / 100); }).observe($('scene'));
  }
  // Watches the hero, not a canvas: the background goes on when the ink can't run.
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; seen ? wake() : rest(); }).observe(hero);
  document.addEventListener('visibilitychange', () => (document.hidden ? rest() : wake()));
  calm.addEventListener('change', () => { rest(); wake(); });
  if (ink) {
    hero.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      pointer = { x, y, vx: pointer ? x - pointer.x : 0, vy: pointer ? y - pointer.y : 0 };
      wake(); calmSince = performance.now();
    }, { passive: true });
    for (const off of ['pointerleave', 'pointercancel']) hero.addEventListener(off, () => { pointer = null; });
    // Without motion: let the ink fall unseen, then show one still picture of it.
    const still = () => { for (let i = 0; i < 170; i++) ink.run(1 / 60, { levels: i < 120 ? Array.from({ length: ink.streams }, (_, s) => Math.max(0, Math.sin(i * 0.09 + s * 2.4)) * 0.8) : null }); };
    document.fonts.ready.then(() => {
      new ResizeObserver(() => { ink.size(); ink.draw(); wake(); }).observe(canvas);
      ink.preset(preset, color());
      ink.size();
      inkReady = true;
      if (calm.matches) still(); else { opening = 2.4; wake(); }
    });
  }

  // ---- The 3D ink further down: the drop by the downloads, and the shapes in "What else it does". Steady, never tied to the
  // music, and only moving while on screen. ----
  // Starting a scene keeps the page busy for a moment, so each one waits until it is about a screen and a half away.
  function near(el, start) {
    const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) { watch.disconnect(); start(); } }, { rootMargin: '150% 0px' });
    watch.observe(el);
  }
  function show(canvas, thing) {
    canvas.hidden = !thing; // no empty gap without WebGL 2
    if (!thing) return;
    let id = 0, before = 0, visible = false;
    const tick = (now) => {
      id = requestAnimationFrame(tick);
      thing.run(before ? Math.min((now - before) / 1000, 0.05) : 1 / 60);
      before = now;
    };
    const wakeUp = () => {
      cancelAnimationFrame(id); before = 0;
      if (visible && !document.hidden && !calm.matches) id = requestAnimationFrame(tick);
    };
    const paint = () => { thing.color(color(), calm.matches); if (calm.matches) thing.draw(); };
    inkColor.push(paint);
    paint();
    new ResizeObserver(() => { thing.size(); thing.draw(); }).observe(canvas);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; wakeUp(); }).observe(canvas);
    document.addEventListener('visibilitychange', wakeUp);
    calm.addEventListener('change', wakeUp);
  }
  // The falling drop runs from the start; the logo it turns into comes later. No scene means no WebGL 2, so no logo either.
  const fall = window.createFall($('fall'), $('soul')), setFall = () => fall.on(!!scene && !calm.matches && !$('soul').hidden);
  calm.addEventListener('change', setFall);
  setFall();
  near($('soul'), () => {
    const soul = window.createDrop($('soul'));
    if (soul) fall.become(soul);
    show($('soul'), soul);
    $('soul').addEventListener('webglcontextlost', setFall); // added after drop.js's own, which hides the logo first
    setFall();
  });
  // The text beside a scene decides what it shows. hold: how long each stop lasts before it moves on to the next one.
  const guide = (canvas, make, marks, hold) => near(canvas, () => {
    const thing = make(canvas);
    show(canvas, thing);
    if (!thing) return;
    const follow = () => {
      // On phones the text reads below the picture, so a feature becomes current lower on the screen.
      const line = innerHeight * (innerWidth > 820 ? 0.5 : 0.58), mid = marks.map((f) => { const r = f.getBoundingClientRect(); return r.top + r.height / 2 - line; });
      let i = mid.findIndex((y) => y > 0);
      if (i === -1) i = mid.length;
      const f = i && i < mid.length ? -mid[i - 1] / (mid[i] - mid[i - 1]) : 0;
      thing.go(i ? i - 1 + Math.max(0, Math.min(1, (f - hold) / (1 - 2 * hold))) : 0, calm.matches);
    };
    addEventListener('scroll', follow, { passive: true });
    addEventListener('resize', follow);
    follow();
  });
  guide($('shape'), window.createStory, [...$('facts').querySelectorAll('dt')], 0.32);
  guide($('vault'), window.createVault, [...$('saves').querySelectorAll('h2, h3')], 0.1);

  // ---- Ranks: the page holds still while the ink climbs. Without motion or room for it, the plain ladder stays. ----
  {
    const label = $('rank-now'), ranks = [...$('ladder').children], tone = (i) => getComputedStyle(ranks[i % ranks.length]).getPropertyValue('--c').trim();
    const make = () => window.createStairs($('stairs'), $('ladder'), (i) => {
      const name = ranks[i].querySelector('b').textContent, top = i === ranks.length - 1;
      label.firstChild.textContent = name;
      label.lastChild.textContent = i ? `${ranks[i].querySelector('span').textContent} of listening` : 'Where everyone starts';
      label.style.setProperty('--c', tone(i));
      label.getAnimations({ subtree: true }).forEach((a) => a.cancel());
      if (top) {
        // The top rank arrives letter by letter, each one in another rank's color before they all turn the same.
        label.firstChild.replaceChildren(...[...name].map((c, k) => {
          const s = document.createElement('span');
          s.textContent = c;
          s.animate([{ transform: 'translateY(-0.35em) scaleY(1.25)', opacity: 0, color: tone(k) }, { transform: 'translateY(0.06em) scaleY(0.86)', opacity: 1, color: tone(k), offset: 0.45 }, { transform: 'none', color: tone(k), offset: 0.7 }, { transform: 'none', color: tone(ranks.length - 1) }], { duration: 1300, delay: k * 55, easing: 'cubic-bezier(0.3, 0, 0.3, 1)', fill: 'backwards' });
          return s;
        }));
      } else label.firstChild.animate([{ transform: 'translateY(0.25em)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    });
    let stairs, wide, close = false;
    const climbs = () => $('ranks').classList.contains('climbs');
    const climb = () => {
      if (!stairs || !climbs()) return;
      const r = $('climb').getBoundingClientRect(), p = Math.max(0, Math.min(1, -r.top / (r.height - innerHeight))) * ranks.length;
      stairs.go(Math.min(ranks.length - 1, Math.floor(p)));
    };
    const arrange = () => {
      wide = innerWidth;
      const room = !calm.matches && innerHeight >= 600, was = climbs(), r = $('climb').getBoundingClientRect();
      if (room && close && scene && stairs === undefined) {
        show($('stairs'), stairs = make());
        $('stairs').addEventListener('webglcontextlost', arrange); // added after story.js's own, which hides the canvas first
      }
      const on = room && !!scene && !$('stairs').hidden; // hidden: no WebGL 2, or the browser took it away
      if (on !== was) {
        $('ranks').classList.toggle('climbs', on);
        if (r.top <= 0 && r.bottom > 0) $('ranks').scrollIntoView({ behavior: 'instant' }); // the section just changed height around the reader
      }
      climb();
    };
    // A phone's address bar changes only the height, all the time. That must not rebuild the section.
    addEventListener('resize', () => (innerWidth !== wide || mouse.matches ? arrange() : climb()));
    addEventListener('scroll', climb, { passive: true });
    calm.addEventListener('change', arrange);
    arrange();
    near($('climb'), () => { close = true; arrange(); });
  }

  // ---- Pictures lean towards the mouse ----
  document.querySelectorAll('.shot img, .mini > img').forEach((img) => {
    const set = (rx, ry, zoom) => { img.style.setProperty('--rx', `${rx}deg`); img.style.setProperty('--ry', `${ry}deg`); img.style.setProperty('--zoom', zoom); };
    // Measured on the parent, which stays still while the picture tilts.
    img.addEventListener('pointermove', (e) => {
      if (!mouse.matches || calm.matches) return;
      const r = img.parentElement.getBoundingClientRect();
      set(-((e.clientY - r.top) / r.height - 0.5) * 7, ((e.clientX - r.left) / r.width - 0.5) * 9, 1.015);
    });
    img.addEventListener('pointerleave', () => set(0, 0, 1));
  });

  // ---- Sections rise into view once ----
  if (!calm.matches) {
    const seenOnce = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      seenOnce.unobserve(e.target);
      e.target.classList.remove('low');
      setTimeout(() => e.target.classList.remove('rise'), 1600); // hand transitions back to the hover styles
    }), { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('main section:not(.hero) h2, .split-head p, .shot, .mini > img, .ranks:not(.climbs) .ladder li, .phone-cols > div, .badges > div, .gets > div').forEach((el) => {
      if (el.getBoundingClientRect().top < innerHeight) return;
      el.style.setProperty('--wait', `${Math.min(6, [...el.parentElement.children].indexOf(el)) * 0.07}s`);
      el.classList.add('rise', 'low');
      seenOnce.observe(el);
    });
  }

  // ---- Lyrics text lights up word by word as you scroll, like the app does with the song ----
  const lit = $('lit');
  lit.innerHTML = lit.textContent.split(' ').map((w) => `<span>${w}</span>`).join(' ');
  function light() {
    const r = lit.getBoundingClientRect(), p = calm.matches ? 1 : (innerHeight * 0.92 - r.top) / (innerHeight * 0.4);
    [...lit.children].forEach((s, i, all) => { s.style.opacity = Math.min(1, Math.max(0.55, p * (all.length + 3) - i)); });
  }
  addEventListener('scroll', light, { passive: true });
  addEventListener('resize', light);
  calm.addEventListener('change', light);
  light();

  // ---- Your rank on this page: real seconds of the demo, kept in this browser ----
  const steps = [...$('ladder').children].map((li) => ({ name: li.querySelector('b').textContent, at: li.dataset.min * 60 }));
  let heard = 0;
  try { heard = Number(localStorage.getItem('soulleak-site-heard')) || 0; } catch (_) {}
  const span = (s) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`);
  function showRank() {
    if (!heard) return;
    const next = steps.find((r) => r.at > heard);
    const now = steps[next ? steps.indexOf(next) - 1 : steps.length - 1];
    $('yours').textContent = `You’ve listened for ${span(heard)} on this page. That makes you a ${now.name}` + (next ? `, ${span(next.at - heard)} from ${next.name}.` : '. Please go outside.');
    $('meter').style.transform = `scaleX(${next ? (heard - now.at) / (next.at - now.at) : 1})`;
  }
  setInterval(() => {
    if (!audio.playing) return;
    heard += 1;
    showRank();
    try { localStorage.setItem('soulleak-site-heard', heard); } catch (_) {}
  }, 1000);
  showRank();

  // ---- Downloads: newest installer and APK, straight from the two release pages. Links work without any of this. ----
  const SOURCES = {
    win: { repo: 'AliHayani/soulleak', file: /^soulleak-[\d.]+-win-x64\.exe$/i },
    android: { repo: 'Salah-Elgraini/soulleak', file: /^soulleak-[\d.]+\.apk$/i }
  };
  const TTL = 10 * 60 * 1000;
  async function latest(kind) {
    const { repo, file } = SOURCES[kind], key = `soulleak-dl-${kind}`;
    try {
      const hit = JSON.parse(sessionStorage.getItem(key));
      if (hit && Date.now() - hit.at < TTL) return hit;
    } catch (_) {}
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    for (const rel of await res.json()) {
      if (rel.draft || rel.prerelease) continue;
      const a = rel.assets.find((x) => file.test(x.name) && x.browser_download_url.startsWith(`https://github.com/${repo}/releases/download/`));
      if (!a) continue;
      const found = { at: Date.now(), url: a.browser_download_url, name: a.name, sum: /^sha256:[0-9a-f]{64}$/.test(a.digest) ? a.digest.slice(7) : '', version: a.name.match(/\d+(\.\d+)+/)[0], mb: Math.round(a.size / 1048576), date: rel.published_at };
      try { sessionStorage.setItem(key, JSON.stringify(found)); } catch (_) {}
      return found;
    }
    throw new Error('no file found');
  }
  Object.keys(SOURCES).forEach((kind) => latest(kind).then((d) => {
    document.querySelectorAll(`[data-dl="${kind}"]`).forEach((a) => { a.href = d.url; });
    const day = Date.parse(d.date), sum = document.querySelector(`[data-sum="${kind}"]`);
    document.querySelector(`[data-ver="${kind}"]`).textContent = `Version ${d.version}, ${d.mb} MB${day ? `, ${new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(day)}` : ''}`;
    sum.hidden = !d.sum;
    sum.querySelector('span').textContent = d.name;
    sum.querySelector('code').textContent = d.sum;
  }).catch(() => { /* rate-limited or offline: the buttons already lead to the release pages */ }));
})();

// A stand-in for the native "Soul" plugin, used only when the page runs in a normal browser
// (for UI work without a phone). It fakes search results and simulates playback with a timer.
(function () {
  'use strict';
  if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) return;

  const listeners = {};
  const emit = (name, data) => (listeners[name] || []).forEach((cb) => { try { cb(data); } catch (e) { console.error(e); } });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const ARTISTS = ['Lana Del Rey', 'Frank Ocean', 'The Weeknd', 'Joji', 'Kavinsky', 'SZA', 'Crystal Castles', 'Phonk District', 'Tame Impala', 'Burial'];
  const WORDS = ['Midnight', 'Neon', 'Soul', 'Drive', 'Echoes', 'Velvet', 'Afterglow', 'Static', 'Ghost', 'Ritual', 'Leak', 'Gravity', 'Bloom', 'Haze'];
  const HUES = [265, 290, 220, 330, 190, 20, 250, 300];

  function cover(seed) {
    const h = HUES[seed % HUES.length];
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='hsl(${h},80%,62%)'/><stop offset='1' stop-color='hsl(${(h + 60) % 360},70%,22%)'/></linearGradient></defs><rect width='100' height='100' fill='url(#g)'/><circle cx='${30 + (seed * 7) % 40}' cy='${30 + (seed * 13) % 40}' r='${14 + seed % 18}' fill='rgba(255,255,255,0.18)'/></svg>`;
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  function fakeTrack(i, q, source) {
    const seed = (q || '').length * 31 + i * 7;
    const title = `${WORDS[seed % WORDS.length]} ${WORDS[(seed * 3 + 1) % WORDS.length]}`;
    const artist = ARTISTS[(seed + i) % ARTISTS.length];
    const id = `mock:${source}:${(q || 'x').replace(/\s+/g, '-')}:${i}`;
    return { type: 'track', id, url: `https://example.com/watch?v=${encodeURIComponent(id)}`, title, artist, duration: 150 + (seed % 120), thumb: cover(seed), source: source === 'soundcloud' ? 'soundcloud' : 'youtube' };
  }

  function fakePlaylist(i, q) {
    const seed = (q || '').length * 17 + i * 11;
    return { type: 'playlist', id: `mockpl:${q}:${i}`, url: `https://example.com/playlist?list=${encodeURIComponent(q)}-${i}`, title: `${q} ${['mix', 'radio', 'essentials', 'vibes', 'after dark'][i % 5]}`, artist: ['Soulleak', 'YouTube Music', 'Community'][i % 3], count: 20 + seed % 60, thumb: cover(seed), source: 'youtube' };
  }

  const pages = {};
  const saved = {};
  // playback simulation
  let queue = [];
  let index = -1;
  let playing = false;
  let position = 0;
  let repeat = 'off';
  let speed = 1;
  let timer = null;

  function state(withQueue) {
    const t = queue[index] || null;
    const s = { index, length: queue.length, track: t, playing, buffering: false, ended: false, position, duration: t ? t.duration * 1000 : 0, repeat, autoplay: true };
    if (withQueue) s.queue = queue.slice();
    return s;
  }
  function loop() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (!playing || index < 0) return;
      position += 1000 * speed;
      const dur = queue[index].duration * 1000;
      if (position >= dur) {
        if (repeat === 'one') { position = 0; }
        else if (index + 1 < queue.length) { index += 1; position = 0; emit('track', state()); }
        else if (repeat === 'all') { index = 0; position = 0; emit('track', state()); }
        else { playing = false; position = dur; emit('state', state()); return; }
      }
      emit('progress', { position, duration: dur, buffered: Math.min(dur, position + 30000), playing: true, listened: 1000, speed, id: queue[index].id });
    }, 1000);
  }

  window.MockSoul = {
    addListener(name, cb) { (listeners[name] = listeners[name] || []).push(cb); return Promise.resolve({ remove() {} }); },
    async search({ query, source }) {
      await wait(450);
      const isList = source === 'ytalbums' || source === 'ytplaylists' || source === 'scplaylists' || source === 'ytvideolists';
      const items = Array.from({ length: isList ? 10 : 20 }, (_, i) => (isList ? fakePlaylist(i, query) : fakeTrack(i, query, source)));
      const token = 'p' + Math.random().toString(36).slice(2);
      pages[token] = { query, source, n: 1 };
      return { items, next: token };
    },
    async more({ token }) {
      await wait(400);
      const p = pages[token];
      if (!p || p.n > 3) return { items: [] };
      p.n += 1;
      const items = Array.from({ length: 15 }, (_, i) => fakeTrack(p.n * 20 + i, p.query, p.source));
      const next = 'p' + Math.random().toString(36).slice(2);
      pages[next] = p;
      return { items, next };
    },
    async playlist({ url }) {
      await wait(500);
      const q = decodeURIComponent((url.split('list=')[1] || 'mix'));
      return { title: q.replace(/-\d+$/, '') + ' mix', artist: 'Soulleak', thumb: cover(q.length), items: Array.from({ length: 24 }, (_, i) => fakeTrack(i, q, 'ytmusic')) };
    },
    async suggestions({ query }) {
      await wait(120);
      if (!query) return { items: [] };
      return { items: ['', ' remix', ' slowed', ' live', ' lyrics', ' sped up'].map((s) => query + s) };
    },
    async setQueue({ tracks, index: i, play, position: pos }) {
      queue = tracks.slice(); index = i; playing = play !== false; position = (pos || 0) * 1000;
      emit('track', state()); loop();
      setTimeout(() => emit('state', state()), 50);
      return state();
    },
    async updateQueue({ tracks, index: i }) { queue = tracks.slice(); index = i; emit('state', state()); return state(); },
    async playIndex({ index: i }) { index = i; position = 0; playing = true; emit('track', state()); return state(); },
    async play() { playing = true; emit('state', state()); return state(); },
    async pause() { playing = false; emit('state', state()); return state(); },
    async toggle() { playing = !playing; emit('state', state()); return state(); },
    async next() { if (index + 1 < queue.length) { index += 1; position = 0; emit('track', state()); } return state(); },
    async previous() { if (position > 3000 || index <= 0) position = 0; else { index -= 1; position = 0; } emit('track', state()); return state(); },
    async seek({ position: p }) { position = p * 1000; emit('state', state()); return state(); },
    async stop() { queue = []; index = -1; playing = false; emit('state', state()); return state(); },
    async setRepeat({ mode }) { repeat = mode; emit('state', state()); return state(); },
    async setAutoplay() { return state(); },
    async setEffects({ speed: s }) { speed = s || 1; return { unsupported: [] }; },
    async setSleepTimer() { return state(); },
    async setSongData(d) { window.__songData = d; return state(); },
    async setCrossfade(d) { window.__crossfade = d; return state(); },
    async setHold(d) { window.__hold = d.enabled; return state(); },
    async levels() { const b = playing ? Math.abs(Math.sin(position / 260 + performance.now() / 260)) : 0; return { low: b, mid: b * 0.6, high: 0.3 * Math.random() }; },
    async quit() { playing = false; return state(); },
    async pip() { return {}; },
    async download({ track }) { for (let i = 1; i <= 4; i++) { await wait(80); emit('download', { id: track.id, fraction: i / 4 }); } const s = Object.assign({}, track, { bytes: 4200000, savedAt: Date.now() }); saved[track.url] = s; return s; },
    async removeDownload({ url }) { delete saved[url]; return this.downloads(); },
    async downloads() { const items = Object.values(saved); return { items, bytes: items.length * 4200000 }; },
    async localMusic() { return { items: [1, 2, 3].map((i) => ({ type: 'track', id: 'local:' + i, url: 'content://media/' + i, title: 'My file ' + i, artist: 'Me', duration: 100 + i, thumb: '', source: 'local' })) }; },
    async getState() { return state(true); }
  };

  // ---- a pretend Soulleak Cloud, kept in this browser: localStorage.mock_cloud = { users, rows, session, offline }
  const cl = () => JSON.parse(localStorage.getItem('mock_cloud') || '{"users":{},"rows":{},"session":null}');
  const clSave = (c) => localStorage.setItem('mock_cloud', JSON.stringify(c));
  const clUser = (n) => ({ ok: true, signedIn: true, username: n, userId: 'u_' + n });
  const clNeed = (fn) => async (a) => { await wait(30); const c = cl(); if (c.offline) return { ok: false, offline: true, error: 'offline' }; if (!c.session) return { ok: false, signedOut: true, error: 'Not signed in' }; return fn(c, a || {}, c.rows[c.session]); };
  Object.assign(window.MockSoul, {
    async cloudStatus() { const c = cl(); return c.session ? clUser(c.session) : { ok: true, signedIn: false }; },
    async cloudSignIn({ username, password }) { const c = cl(); if (c.users[username] !== password) return { ok: false, error: 'Wrong username or password.' }; c.session = username; clSave(c); return clUser(username); },
    async cloudSignUp({ username, password }) { const c = cl(); if (c.users[username]) return { ok: false, error: 'That username is taken.' }; c.users[username] = password; c.session = username; clSave(c); return clUser(username); },
    async cloudRecoveryNew() { const c = cl(); if (!c.session) return { ok: false, signedOut: true, error: 'Signed out' }; c.codes = c.codes || {}; const code = 'ABCD2345EFGH6789JK' + String(Object.keys(c.codes).length + 22); c.codes[c.session] = code; clSave(c); return { ok: true, code }; },
    async cloudRecoveryReset({ username, code, password }) { const c = cl(); if (!c.codes || c.codes[username] !== code.replace(/-/g, '').toUpperCase()) return { ok: false, error: 'Wrong username or recovery code.' }; c.users[username] = password; c.session = username; c.codes[username] = 'NEWC2345EFGH6789JKLM'; clSave(c); return Object.assign(clUser(username), { code: c.codes[username] }); },
    async cloudSignOut() { const c = cl(); c.session = null; clSave(c); return { ok: true, signedIn: false }; },
    cloudPull: clNeed((c, a, r) => ({ ok: true, text: JSON.stringify(r ? [r] : []) })),
    cloudHead: clNeed((c, a, r) => ({ ok: true, text: JSON.stringify(r ? [{ updated_at: r.updated_at }] : []) })),
    cloudPush: clNeed((c, a, r) => {
      if ((r ? r.updated_at : '') !== a.expected) return { ok: true, conflict: true };
      if (window.__cloudBeforePush) { const f = window.__cloudBeforePush; window.__cloudBeforePush = null; f(); }
      c.n = (c.n || 0) + 1; c.rows[c.session] = { vault_data: JSON.parse(a.vault), updated_at: 't' + c.n + '-' + Date.now() }; clSave(c);
      return { ok: true, updatedAt: c.rows[c.session].updated_at };
    }),
    async appInfo() { return { version: localStorage.getItem('mock_version') || '1.3.0', quietUpdates: !!window.__quiet }; },
    async installUpdate(a) { window.__installed = a; for (let i = 1; i <= 5; i++) { await wait(60); emit('update', { fraction: i / 5 }); } if (window.__updateFails) throw new Error(window.__updateFails); const need = !window.__allowed; window.__allowed = true; return { needsPermission: need }; },
    async duck(a) { window.__duck = a; },
    async shareImage(a) { window.__shared = a.data; },
    async image() { throw new Error('no cover'); },
    async soundcloudKey() { return { id: 'mockclientid' }; }
  });
})();

// Soulleak for Android: the web UI. Search, extraction and playback run natively (SoulPlugin);
// this file owns the library, the listening stats/ranks, lyrics and every screen.
(function () {
  'use strict';

  // ================================================================ platform
  const Cap = window.Capacitor;
  const NATIVE = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  // registerPlugin comes from js/capacitor.js; fall back to the bridge's plugin table if it's missing.
  const plugin = (name) => (typeof Cap.registerPlugin === 'function' ? Cap.registerPlugin(name) : (Cap.Plugins || {})[name]);
  const Soul = (NATIVE && plugin('Soul')) || window.MockSoul;
  const AppPlugin = NATIVE ? plugin('App') || null : null;
  if (NATIVE && Soul === window.MockSoul) console.error('Soulleak: native player plugin not found, using the mock');
  const { icon, hydrate } = window.Icons;
  const emblem = (id, locked) => window.SoulleakRankEmblems.emblem(id, locked);

  // ================================================================ helpers
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const uid = () => Math.random().toString(36).slice(2, 10);
  const songs = (n) => `${n} song${n === 1 ? '' : 's'}`;
  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }
  function hours(sec) {
    const h = sec / 3600;
    if (h < 1) return `${Math.floor(sec / 60)} min`;
    return `${h < 10 ? h.toFixed(1) : Math.round(h)} h`;
  }
  // %27 for quotes: this string is also dropped into an inline onerror='…' handler.
  const PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><rect width='100' height='100' fill='#1c1925'/><path transform='translate(36 28) scale(0.44)' d='M32 2C32 2 6 30 6 52A26 26 0 0 0 58 52C58 30 32 2 32 2Z' fill='#3a3448'/></svg>").replace(/'/g, '%27');
  // Ask the CDNs for artwork big enough for the screen.
  function art(url, size) {
    size = size || 544;
    if (!url) return PLACEHOLDER;
    if (/^(content|file):/.test(url)) return NATIVE && Cap.convertFileSrc ? Cap.convertFileSrc(url) : PLACEHOLDER;
    if (/googleusercontent\.com|ggpht\.com/.test(url)) return url.replace(/=w\d+-h\d+[^/]*$/, `=w${size}-h${size}-l90-rj`).replace(/=s\d+[^/]*$/, `=s${size}`);
    if (/sndcdn\.com/.test(url)) return url.replace(/-(large|t\d+x\d+|small|badge|tiny|crop|original)\./, '-t500x500.');
    return url;
  }
  const img = (url, cls, size) => `<img class="${cls || 'art'}" src="${esc(art(url, size))}" loading="lazy" alt="" onerror="this.onerror=null;this.src='${PLACEHOLDER}'">`;
  function shuffleArr(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  // The few fields every stored track keeps.
  const slim = (t) => Object.assign({ id: t.id, url: t.url, title: t.title || '', artist: t.artist || '', duration: t.duration || 0, thumb: t.thumb || '', source: t.source || 'youtube' }, t.addedAt ? { addedAt: t.addedAt } : null);
  // A song being put in a list now. For several at once, the first counts as the newest (like desktop).
  const added = (t, i) => Object.assign(slim(t), { addedAt: Date.now() - (i || 0) });

  let toastTimer;
  function toast(html, cls) {
    const el = $('#toast');
    el.className = 'toast' + (cls ? ' ' + cls : '');
    el.innerHTML = String(html).replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ''); // these flip the rest of the sentence backwards
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), cls === 'rank' ? 4200 : 2200);
  }

  // ================================================================ store + accounts
  // Several accounts on one phone, like desktop: each keeps its own library, history, stats and rank.
  // The first ("main") account uses the original sl_<key> names, so existing data stays where it is;
  // others are stored as sl_<accountId>__<key>. Settings (theme, effects) and Spotify are shared.
  const ACCOUNT_KEYS = ['liked', 'playlists', 'albums', 'history', 'searches', 'stats', 'progress', 'queue', 'playback', 'songfx', 'trims', 'likedsort'];
  const raw = {
    get(name, fallback) { try { const v = localStorage.getItem(name); return v == null ? fallback : JSON.parse(v); } catch (_) { return fallback; } },
    set(name, value) { try { localStorage.setItem(name, JSON.stringify(value)); return true; } catch (_) { return false; } },
    del(name) { try { localStorage.removeItem(name); } catch (_) { /* ignore */ } }
  };
  let accounts = raw.get('sl_accounts', null);
  if (!Array.isArray(accounts) || !accounts.length) accounts = [{ id: 'main', name: 'Main account', created: Date.now() }];
  let activeAccount = raw.get('sl_active_account', 'main');
  if (!accounts.some((a) => a.id === activeAccount)) activeAccount = accounts[0].id;
  const keyFor = (key, acc) => {
    acc = acc || activeAccount;
    return !ACCOUNT_KEYS.includes(key) || acc === 'main' ? 'sl_' + key : `sl_${acc}__${key}`;
  };
  const store = {
    get(key, fallback, acc) { return raw.get(keyFor(key, acc), fallback); },
    frozen: false, // set while switching accounts, so nothing late lands in the wrong one
    set(key, value, acc) {
      if (store.frozen) return;
      if (!raw.set(keyFor(key, acc), value)) toast('Phone storage is full: couldn’t save');
    }
  };
  // Desktop gives songs it imported from Spotify, Deezer, Apple… placeholder ids ("sp_k3x9f2ab"). Some are 11
  // characters long, just like a YouTube id, but there is no such video: those songs are found by name.
  const PLACEHOLDER_ID = /^(?:cand_|dz_|it_|sp_|ym_|alb_|local_|track_)/i;
  const isVideoId = (x) => typeof x === 'string' && /^[\w-]{11}$/.test(x) && !PLACEHOLDER_ID.test(x);
  // Earlier versions mistook them for videos. Repairs every account's saved songs, and what is keyed by them.
  (function repairPlaceholderIds() {
    const bad = (k) => typeof k === 'string' && k.startsWith('yt:') && PLACEHOLDER_ID.test(k.slice(3));
    accounts.forEach((acc) => {
      const names = ACCOUNT_KEYS.map((k) => keyFor(k, acc.id));
      const data = {}, renamed = {};
      names.forEach((n) => { const v = localStorage.getItem(n); if (v && /"yt:(?:cand_|dz_|it_|sp_|ym_|alb_)/i.test(v)) data[n] = raw.get(n, null); });
      const fixSongs = (o) => {
        if (!o || typeof o !== 'object') return;
        if (bad(o.id) && o.title) {
          const id = 'm:' + ((o.artist || '') + '|' + o.title).toLowerCase();
          renamed[o.id] = id; o.id = id; o.url = matchUrl(o.artist, o.title, o.duration); delete o.playUrl;
          if (/ytimg\.com\/vi\/(?:cand_|dz_|it_|sp_|ym_)/i.test(o.thumb || '')) o.thumb = '';
        }
        Object.values(o).forEach(fixSongs);
      };
      const fixKeys = (o) => {
        if (!o || typeof o !== 'object') return;
        if (!Array.isArray(o)) Object.keys(o).filter((k) => renamed[k]).forEach((k) => { const n = renamed[k]; o[n] = typeof o[n] === 'number' ? o[n] + o[k] : o[n] || o[k]; delete o[k]; });
        Object.values(o).forEach(fixKeys);
      };
      Object.values(data).forEach(fixSongs); Object.values(data).forEach(fixKeys);
      Object.entries(data).forEach(([n, v]) => raw.set(n, v));
    });
  })();
  const saveAccounts = () => { raw.set('sl_accounts', accounts); raw.set('sl_active_account', activeAccount); };
  const currentAccount = () => accounts.find((a) => a.id === activeAccount) || accounts[0];
  const lib = {
    liked: store.get('liked', []),
    playlists: store.get('playlists', []),
    albums: store.get('albums', []),
    history: store.get('history', []),
    searches: store.get('searches', [])
  };
  const settings = Object.assign({ theme: 'midnight', autoplay: true, source: 'ytmusic', fx: {} }, store.get('settings', {}));
  const FX_ZERO = { preset: 'normal', speed: 1, pitch: 1, reverb: 0, bass: 0, bassEnhance: 0, spatial: 0, echo: 0, distortion: 0, eq3: [0, 0, 0], eq10: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const fxOf = (o) => { const f = Object.assign(JSON.parse(JSON.stringify(FX_ZERO)), JSON.parse(JSON.stringify(o || {}))); return f; };
  settings.fx = fxOf(settings.fx);
  if (!Array.isArray(settings.presets)) settings.presets = [];
  // Per-song extras of the active account: effects and trims, keyed by track id.
  let songFx = store.get('songfx', {}) || {};
  let trims = store.get('trims', {}) || {};
  // js/extras.js and js/listen-together.js plug in here.
  const hooks = { track: [], state: [], listen: [], seek: [], detail: {}, menu: [], ready: [] };
  const fire = (name, ...a) => hooks[name].forEach((f) => { try { f(...a); } catch (e) { console.error(e); } });
  const saveLib = (k) => { store.set(k, lib[k]); if (hooks.libChanged) hooks.libChanged(k); };
  const saveSettings = () => store.set('settings', settings);
  const isLiked = (id) => lib.liked.some((t) => t.id === id);
  function toggleLike(t) {
    if (!t) return;
    const i = lib.liked.findIndex((x) => x.id === t.id);
    if (i >= 0) { lib.liked.splice(i, 1); toast('Removed from Liked songs'); }
    else { lib.liked.unshift(added(t)); toast('Added to Liked songs'); }
    saveLib('liked');
    refreshLikes();
  }

  // ================================================================ ranks + stats
  // Same ladder as the desktop app; `at` is cumulative listening minutes.
  const RANKS = [
    { id: 'spawn', title: 'Spawn', at: 0, accent: '#9aa3b4' },
    { id: 'wanderer', title: 'Wanderer', at: 30, accent: '#d7dde6' },
    { id: 'aux-owner', title: 'Aux Owner', at: 90, accent: '#ffc94d' },
    { id: 'gatekeeper', title: 'Gatekeeper', at: 210, accent: '#3ee6c1' },
    { id: 'scrobbler', title: 'Scrobbler', at: 420, accent: '#8fb0ff' },
    { id: 'soul-leaker', title: 'Soul Leaker', at: 1440, accent: '#c084fc' },
    { id: 'true-larper', title: 'True Larper', at: 3000, accent: '#f472b6' },
    { id: 'hellwake', title: 'Hellwake', at: 9000, accent: '#ff7a66' }
  ];
  const LARPER = RANKS.findIndex((r) => r.id === 'true-larper');
  const rankNo = (i) => RANKS.length - i;
  const BADGES = [
    { id: 'parasocial', name: 'Parasocial', need: '10 h on one artist', goal: 10 * 3600, best: () => top(stats.artists), icon: '<path d="M5 5h14v6a7 7 0 0 1-14 0z"/><path d="M9 10h.01M15 10h.01"/><path d="M9.5 14a3.5 3.5 0 0 0 5 0"/>' },
    { id: 'hyperfixated', name: 'Hyperfixated', need: '2 h looping one song', goal: 2 * 3600, best: () => top(stats.songs), icon: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/>' },
    { id: 'terminally-online', name: 'Terminally Online', need: '100 h listening', goal: 100 * 3600, best: () => ({ key: 'total', sec: stats.total }), icon: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18"/>' }
  ];
  const stats = Object.assign({ total: 0, plays: 0, artists: {}, songs: {} }, store.get('stats', {}));
  const progressFlags = Object.assign({ rank: 0, badges: [], ascended: false }, store.get('progress', {}));
  function top(map) { let key = null, sec = 0; for (const k in map) if (map[k] > sec) { sec = map[k]; key = k; } return key ? { key, sec } : null; }
  function rankIndex() { const min = stats.total / 60; let r = 0; RANKS.forEach((x, i) => { if (min >= x.at) r = i; }); return r; }
  function rankProgress() {
    const i = rankIndex();
    const cur = RANKS[i], nxt = RANKS[i + 1];
    if (!nxt) return { i, cur, nxt: null, pct: 100, left: 0 };
    const min = stats.total / 60;
    return { i, cur, nxt, pct: clamp(((min - cur.at) / (nxt.at - cur.at)) * 100, 0, 100), left: (nxt.at - min) * 60 };
  }
  let statsDirty = false;
  function addListening(ms, track) {
    if (!ms || !track) return;
    const s = ms / 1000;
    stats.total += s;
    if (track.artist) stats.artists[track.artist] = (stats.artists[track.artist] || 0) + s;
    if (track.id) stats.songs[track.id] = (stats.songs[track.id] || 0) + s;
    statsDirty = true;
    checkUnlocks();
  }
  setInterval(() => { if (statsDirty) { statsDirty = false; pruneStats(); store.set('stats', stats); } }, 10000);
  function pruneStats() {
    // Keep the per-song/per-artist maps from growing forever.
    ['songs', 'artists'].forEach((k) => {
      const keys = Object.keys(stats[k]);
      if (keys.length > 1500) keys.sort((a, b) => stats[k][a] - stats[k][b]).slice(0, keys.length - 1200).forEach((x) => delete stats[k][x]);
    });
  }
  // Something is on screen that a ceremony shouldn't cover: a sheet, a multi-select, typing, the floating player.
  const ceremonyBusy = () => sheetOpen() || !$('#ascend').classList.contains('hidden') || !!(hooks.selecting && hooks.selecting()) || window.innerWidth < 260 || window.innerHeight < 320 || /^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName);
  const checkHellwake = () => window.SoulleakHellwakeRite.check(RANKS[rankIndex()].id === 'hellwake');
  function checkUnlocks() {
    const r = rankIndex();
    checkHellwake();
    if (r > progressFlags.rank) {
      progressFlags.rank = r;
      store.set('progress', progressFlags);
      renderRankChip();
      if (r === LARPER && !progressFlags.ascended) ascend();
      else if (RANKS[r].id !== 'hellwake') toast(`<span class="em">${emblem(RANKS[r].id)}</span><div><b>Rank up: ${esc(RANKS[r].title)}</b><div class="sub">Rank ${rankNo(r)} of ${RANKS.length}</div></div>`, 'rank');
    }
    BADGES.forEach((b) => {
      const best = b.best();
      if (best && best.sec >= b.goal && !progressFlags.badges.includes(b.id)) {
        progressFlags.badges.push(b.id);
        store.set('progress', progressFlags);
        toast(`<span class="em" style="display:grid;place-items:center;color:var(--accent)"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${b.icon}</svg></span><div><b>Badge unlocked: ${esc(b.name)}</b><div class="sub">${esc(b.need)}</div></div>`, 'rank');
      }
    });
  }
  function ascend(again) {
    if (!again) progressFlags.ascended = true;
    store.set('progress', progressFlags);
    const el = $('#ascend');
    el.innerHTML = `<span class="em">${emblem('true-larper')}</span><h2>True Larper</h2><p>Congratulations on reaching 50 hours. Keep larping — music is what feeds our Soul.</p><button class="btn primary" id="ascend-ok">Continue</button>`;
    el.classList.remove('hidden');
    $('#ascend-ok').onclick = () => el.classList.add('hidden');
    renderRankChip();
  }
  function renderRankChip() {
    const r = RANKS[rankIndex()];
    $('#rank-chip').innerHTML = `<span class="em">${emblem(r.id)}</span><span style="color:${r.accent}">${esc(r.title)}</span>`;
  }

  // ================================================================ player state
  const Q = { tracks: [], index: -1, from: '', shuffle: false, original: null, restore: null };
  const P = { playing: false, buffering: false, position: 0, duration: 0, buffered: 0, repeat: 'off', at: performance.now(), speed: 1 };
  const current = () => Q.tracks[Q.index] || null;
  const livePos = () => P.position + (P.playing && !P.buffering ? (performance.now() - P.at) * P.speed : 0);
  const saveQueue = debounce(() => store.set('queue', { tracks: Q.tracks.slice(0, 300).map(slim), index: Q.index, from: Q.from, position: Math.floor(livePos() / 1000) }), 800);

  function applyState(s) {
    if (!s) return;
    if (typeof s.index === 'number' && s.index >= 0) Q.index = s.index;
    if (s.track && Q.index >= 0) {
      // Native fills in what search results lacked (duration, artwork).
      Q.tracks[Q.index] = Object.assign({}, Q.tracks[Q.index] || {}, s.track);
    }
    if (typeof s.playing === 'boolean') P.playing = s.playing;
    if (typeof s.buffering === 'boolean') P.buffering = s.buffering;
    P.ended = !!s.ended;
    if (typeof s.position === 'number') { P.position = s.position; P.at = performance.now(); }
    if (typeof s.duration === 'number' && s.duration > 0) P.duration = s.duration;
    if (s.repeat) P.repeat = s.repeat;
    if (s.length === 0 && s.index === -1) { Q.tracks = []; Q.index = -1; }
  }

  let lastHistoryId = null;
  function onTrackChanged() {
    const t = current();
    P.position = 0; P.at = performance.now(); P.duration = t && t.duration ? t.duration * 1000 : 0;
    if (t && t.id !== lastHistoryId) {
      lastHistoryId = t.id;
      lib.history = [Object.assign(slim(t), { at: Date.now() })].concat(lib.history.filter((x) => x.id !== t.id)).slice(0, 200);
      saveLib('history');
      stats.plays += 1; statsDirty = true;
    }
    lyricsState.forId = null;
    renderPlayer(true);
    markPlayingRows();
    saveQueue();
    if (sheetKind === 'queue') openQueue();
  }

  Soul.addListener('track', (s) => { applyState(s); onTrackChanged(); fire('track', current()); });
  Soul.addListener('state', (s) => { applyState(s); renderPlayer(false); markPlayingRows(); saveQueue(); fire('state'); });
  Soul.addListener('progress', (p) => {
    P.position = p.position; P.duration = p.duration || P.duration; P.buffered = p.buffered || 0;
    P.playing = p.playing; P.buffering = false; P.at = performance.now(); P.speed = p.speed || 1;
    const t = current();
    if (p.listened && t && (!p.id || p.id === t.id)) { addListening(p.listened, t); fire('listen', p.listened, t, p.position); }
    renderProgress();
    saveQueue();
  });
  Soul.addListener('autoplay', (d) => {
    if (d && d.track) { Q.tracks.push(d.track); if (Q.original) Q.original.push(d.track); if (sheetKind === 'queue') openQueue(); }
  });
  Soul.addListener('error', (d) => {
    const t = d && d.track;
    toast(`Couldn't play ${t ? '“' + esc(t.title) + '”' : 'this song'}${d && d.message ? ' — ' + esc(String(d.message).slice(0, 180)) : ''}`);
  });
  Soul.addListener('sleep', () => { sleepUntil = 0; toast('Sleep timer: paused'); });

  async function call(method, args) {
    try { return await Soul[method](args || {}); }
    catch (e) { console.warn(method, e); toast(e && e.message ? esc(e.message) : 'Something went wrong'); return null; }
  }

  function playList(tracks, i, from, opts) {
    tracks = (tracks || []).filter((t) => t && t.url);
    if (!tracks.length) return;
    i = clamp(i || 0, 0, tracks.length - 1);
    Q.restore = null;
    Q.from = from || '';
    if (opts && opts.shuffle) {
      Q.shuffle = true; Q.original = tracks.slice();
      const first = tracks[i];
      const rest = shuffleArr(tracks.filter((_, k) => k !== i));
      tracks = opts.randomStart ? shuffleArr(tracks.slice()) : [first].concat(rest);
      i = 0;
    } else if (Q.shuffle) {
      Q.original = tracks.slice();
      const first = tracks[i];
      tracks = [first].concat(shuffleArr(tracks.filter((_, k) => k !== i)));
      i = 0;
    } else {
      Q.original = null;
    }
    Q.tracks = tracks.map((t) => Object.assign({}, t));
    Q.index = i;
    onTrackChanged();
    call('setQueue', { tracks: Q.tracks, index: i, play: true });
  }
  function pushQueue() { call('updateQueue', { tracks: Q.tracks, index: Q.index }); saveQueue(); if (sheetKind === 'queue') openQueue(); }
  // Like Spotify: songs you queue play after the current one, in the order you added them, before the playlist goes on.
  function queueSongs(list, front) {
    list = list.filter((t) => t && t.url).map((t) => Object.assign({}, t, { queued: true }));
    if (!list.length) return;
    if (Q.index < 0) return playList(list, 0, 'Queue');
    let at = Q.index + 1;
    if (!front) while (at < Q.tracks.length && Q.tracks[at].queued) at++;
    Q.tracks.splice(at, 0, ...list);
    if (Q.original) { const cur = current(); const k = Q.original.findIndex((x) => cur && x.id === cur.id); Q.original.splice(k + 1 || Q.original.length, 0, ...list); }
    pushQueue();
  }
  function playNext(t) { const had = Q.index >= 0; queueSongs([t], true); if (had) toast('Playing next'); }
  function addToQueue(t) { const had = Q.index >= 0; queueSongs([t]); if (had) toast('Added to queue'); }
  function removeFromQueue(i) {
    if (i === Q.index || i < 0 || i >= Q.tracks.length) return;
    Q.tracks.splice(i, 1);
    if (i < Q.index) Q.index -= 1;
    pushQueue();
  }
  function toggleShuffle() {
    const cur = current();
    if (!cur) { Q.shuffle = !Q.shuffle; renderPlayer(false); return; }
    if (!Q.shuffle) {
      Q.original = Q.tracks.slice();
      const ahead = Q.tracks.filter((t, i) => i > Q.index && t.queued); // songs you queued stay first
      const rest = shuffleArr(Q.tracks.filter((t, i) => i !== Q.index && !ahead.includes(t)));
      Q.tracks = [cur].concat(ahead, rest);
      Q.index = 0;
    } else {
      const orig = Q.original || Q.tracks;
      Q.tracks = orig.slice();
      const k = Q.tracks.findIndex((t) => t.id === cur.id);
      if (k >= 0) Q.index = k; else { Q.tracks.unshift(cur); Q.index = 0; }
      Q.original = null;
    }
    Q.shuffle = !Q.shuffle;
    pushQueue();
    renderPlayer(false);
    toast(Q.shuffle ? 'Shuffle on' : 'Shuffle off');
  }
  function cycleRepeat() {
    const next = { off: 'all', all: 'one', one: 'off' }[P.repeat] || 'off';
    P.repeat = next;
    call('setRepeat', { mode: next });
    renderPlayer(false);
    toast({ off: 'Repeat off', all: 'Repeat queue', one: 'Repeat this song' }[next]);
  }
  function togglePlay() {
    if (Q.restore) {
      const r = Q.restore; Q.restore = null;
      Q.tracks = r.tracks.map((t) => Object.assign({}, t));
      Q.index = r.index;
      lastHistoryId = null;
      call('setQueue', { tracks: Q.tracks, index: r.index, play: true, position: r.position || 0 });
      P.playing = true; renderPlayer(false);
      return;
    }
    if (!current()) return;
    P.playing = !P.playing; P.at = performance.now();
    renderPlayer(false);
    call('toggle');
  }

  // ================================================================ track rows
  const lists = {};
  function trackRows(tracks, listId, opts) {
    opts = opts || {};
    lists[listId] = { tracks, from: opts.from || '', ctx: opts.ctx || null };
    const cur = current();
    return `<div class="rows" data-list="${listId}">${tracks.map((t, i) => {
      const playing = cur && cur.id === t.id;
      return `<div class="row${playing ? ' playing' : ''}${playing && !P.playing ? ' paused' : ''}${t.autoplay ? ' autoplay' : ''}" data-i="${i}" data-id="${esc(t.id)}">
        ${opts.numbered ? `<span class="num">${i + 1}</span>` : ''}
        <div class="art-wrap">${img(t.thumb, 'art', 120)}<div class="eq"><i></i><i></i><i></i></div></div>
        <div class="meta"><div class="t">${esc(t.title)}</div><div class="a">${t.source === 'soundcloud' ? '<span class="src sc">SC</span>' : t.source === 'spotify' ? '<span class="src sp">SP</span>' : ''}${hooks.badge ? hooks.badge(t) : ''}${esc(t.artist)}${t.duration ? ' · ' + fmt(t.duration) : ''}</div></div>
        <button class="more" data-more="${i}" aria-label="More">${icon('more')}</button>
      </div>`;
    }).join('')}</div>`;
  }
  function markPlayingRows() {
    const cur = current();
    $$('.row[data-id]').forEach((r) => {
      const on = !!cur && r.dataset.id === cur.id;
      r.classList.toggle('playing', on);
      r.classList.toggle('paused', on && !P.playing);
    });
  }
  document.addEventListener('click', (e) => {
    const more = e.target.closest('[data-more]');
    const row = e.target.closest('.row[data-i]');
    if (!row) return;
    const list = lists[row.parentElement.dataset.list];
    if (!list) return;
    const i = Number(row.dataset.i);
    if (hooks.rowTap && hooks.rowTap(row, list, i)) { e.stopPropagation(); return; }
    if (more) { e.stopPropagation(); openTrackMenu(list.tracks[i], { list, i }); return; }
    const cur = current();
    if (cur && cur.id === list.tracks[i].id && list.ctx !== 'queue') { openPlayer(); return; }
    if (list.ctx === 'queue') { call('playIndex', { index: list.queueOffset + i }); return; }
    if (list.all) playList(list.all, Math.max(0, list.all.indexOf(list.tracks[i])), list.from); // found by searching: the list goes on from there
    // The other search results are mostly covers and songs with the same name: go on with songs like it instead.
    else if (row.parentElement.dataset.list === 'search' && settings.autoplay) playList([list.tracks[i]], 0, `${list.tracks[i].title} radio`);
    else playList(list.tracks, i, list.from);
  });
  // long-press a row = its menu
  (function longPress() {
    let timer = null, startX = 0, startY = 0;
    document.addEventListener('touchstart', (e) => {
      const row = e.target.closest('.row[data-i]');
      if (!row || e.target.closest('[data-more]') || (hooks.selecting && hooks.selecting())) return;
      startX = e.touches[0].clientX; startY = e.touches[0].clientY;
      timer = setTimeout(() => {
        const list = lists[row.parentElement.dataset.list];
        if (list) { if (navigator.vibrate) navigator.vibrate(12); openTrackMenu(list.tracks[Number(row.dataset.i)], { list, i: Number(row.dataset.i) }); suppressClick = true; }
      }, 480);
    }, { passive: true });
    document.addEventListener('touchmove', (e) => { if (timer && (Math.abs(e.touches[0].clientX - startX) > 8 || Math.abs(e.touches[0].clientY - startY) > 8)) { clearTimeout(timer); timer = null; } }, { passive: true });
    document.addEventListener('touchend', () => { clearTimeout(timer); timer = null; }, { passive: true });
  })();
  let suppressClick = false;
  document.addEventListener('click', (e) => { if (suppressClick) { suppressClick = false; e.stopPropagation(); e.preventDefault(); } }, true);

  function cards(items, opts) {
    opts = opts || {};
    return items.map((it, i) => `<button class="card" data-card="${opts.key}" data-ci="${i}">${img(it.thumb, 'art', 320)}<div class="t">${esc(it.title)}</div><div class="a">${esc(opts.sub ? opts.sub(it) : it.artist || '')}</div></button>`).join('');
  }
  const cardSets = {};
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-card]');
    if (!c) return;
    const set = cardSets[c.dataset.card];
    if (set) set(Number(c.dataset.ci));
  });

  // ================================================================ navigation
  const nav = { tab: 'home', stack: [] };
  const TITLES = { home: '', search: 'Search', library: 'Your library', you: 'You' };
  function showTab(tab) {
    if (hooks.stopSelect) hooks.stopSelect();
    nav.tab = tab;
    nav.stack = [];
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $$('.view').forEach((v) => v.classList.toggle('active', v.dataset.tab === tab));
    RENDER[tab]();
    updateTopbar();
  }
  function pushDetail(d) {
    const v = $('#view-detail');
    if (nav.stack.length) nav.stack[nav.stack.length - 1].scroll = v.scrollTop;
    else { const root = $(`#view-${nav.tab}`); root.dataset.scroll = root.scrollTop; }
    nav.stack.push(d);
    showDetail();
  }
  function showDetail() {
    if (hooks.stopSelect) hooks.stopSelect();
    const d = nav.stack[nav.stack.length - 1];
    $$('.view').forEach((v) => v.classList.remove('active'));
    const v = $('#view-detail');
    v.classList.add('active');
    v.innerHTML = '';
    v.scrollTop = 0;
    renderDetail(d, v);
    updateTopbar();
  }
  function goBack() {
    if (window.SoulleakHellwakeRite.back() || (hooks.closeNewYear && hooks.closeNewYear())) return true;
    if (!$('#ascend').classList.contains('hidden')) { $('#ascend').classList.add('hidden'); return true; }
    if (sheetOpen()) { closeSheet(); return true; }
    if (hooks.stopSelect && hooks.stopSelect()) return true;
    if ((hooks.closeFull && hooks.closeFull()) || (hooks.closeTogether && hooks.closeTogether())) return true;
    if ($('#player').classList.contains('open')) { closePlayer(); return true; }
    if (nav.stack.length) {
      nav.stack.pop();
      if (nav.stack.length) { const d = nav.stack[nav.stack.length - 1]; showDetail(); $('#view-detail').scrollTop = d.scroll || 0; }
      else {
        $$('.view').forEach((v) => v.classList.toggle('active', v.dataset.tab === nav.tab));
        const root = $(`#view-${nav.tab}`);
        RENDER[nav.tab]();
        root.scrollTop = Number(root.dataset.scroll || 0);
        updateTopbar();
      }
      return true;
    }
    if (nav.tab !== 'home') { showTab('home'); return true; }
    return false;
  }
  function updateTopbar() {
    const d = nav.stack[nav.stack.length - 1];
    const title = d ? d.title : TITLES[nav.tab];
    $('#top-title').textContent = title || '';
    $('#topbar').classList.toggle('titled', !!title);
    $('#back').classList.toggle('hidden', !d);
  }
  $$('.tab').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.tab === nav.tab && !nav.stack.length) { $(`#view-${nav.tab}`).scrollTo({ top: 0, behavior: 'smooth' }); if (nav.tab === 'search') { const i = $('#search-input'); if (i) i.focus(); } return; }
    showTab(b.dataset.tab);
  }));
  $('#back').innerHTML = icon('back');
  $('#back').addEventListener('click', goBack);
  $('#rank-chip').addEventListener('click', () => showTab('you'));
  if (AppPlugin) {
    AppPlugin.addListener('backButton', () => { if (!goBack()) AppPlugin.minimizeApp(); });
    // Spotify's sign-in page sends the browser back to com.soulleak.mobile://spotify-callback?code=…
    AppPlugin.addListener('appUrlOpen', (e) => { if (e && e.url && e.url.startsWith(SPOTIFY_REDIRECT)) spotifyCallback(e.url); });
    AppPlugin.addListener('resume', () => call('getState').then((s) => { if (s && s.length) { if (s.queue) Q.tracks = s.queue; applyState(s); renderPlayer(true); markPlayingRows(); } }));
  }
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') goBack(); });

  // ================================================================ home
  const MOODS = ['late night drive', 'studying', 'ranked grind', 'gym', 'sad hours', 'phonk', 'lofi', 'throwbacks', 'main character', 'rainy day'];
  function greeting() { const h = new Date().getHours(); return h < 5 ? 'Up late?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }
  let quickPicks = null;
  function renderHome() {
    const v = $('#view-home');
    const rp = rankProgress();
    const recent = lib.history.slice(0, 14);
    const tiles = [
      `<button class="tile" data-go="liked"><span class="glyph">${icon('heartFill')}</span><span>Liked songs</span></button>`,
      `<button class="tile" data-go="history"><span class="glyph" style="background:var(--surface-3);color:var(--accent)">${icon('clock')}</span><span>Recently played</span></button>`
    ].concat(lib.playlists.slice(0, 4).map((p) => `<button class="tile" data-go="pl:${esc(p.id)}">${img(p.cover || (p.tracks[0] && p.tracks[0].thumb), 'art', 120)}<span>${esc(p.name)}</span></button>`));
    v.innerHTML = `
      <div class="hero">
        <div class="kicker">${esc(greeting())} · Soul Search</div>
        <div class="h1">How do you feel tonight?</div>
        <form class="mood-box" id="mood-form"><input id="mood-input" placeholder="late night drive, ranked grind…" enterkeyhint="search" autocomplete="off"><button type="submit">Leak it</button></form>
        <div class="chips">${MOODS.map((m) => `<button class="chip" data-mood="${esc(m)}">${esc(m)}</button>`).join('')}</div>
      </div>
      <button class="rank-card" id="home-rank" style="width:100%;text-align:left">
        <span class="em">${emblem(rp.cur.id)}</span>
        <div class="grow">
          <div class="kicker" style="color:${rp.cur.accent}">Rank ${rankNo(rp.i)} of ${RANKS.length}</div>
          <div class="rank-name">${esc(rp.cur.title)}</div>
          <div class="bar"><span style="width:${rp.pct}%"></span></div>
          <div class="rank-meta">${rp.nxt ? `${hours(rp.left)} to ${esc(rp.nxt.title)}` : 'You reached the top. Keep larping.'}</div>
        </div>
      </button>
      ${hooks.homeCard ? hooks.homeCard() : ''}
      <div class="h2" style="margin-top:22px">Your stuff</div>
      <div class="tiles">${tiles.join('')}</div>
      ${recent.length ? `<div class="h2">Jump back in</div><div class="rail">${cards(recent, { key: 'recent' })}</div>` : ''}
      ${lib.albums.length ? `<div class="h2">Saved albums & playlists</div><div class="rail">${cards(lib.albums, { key: 'albums' })}</div>` : ''}
      <div class="h2">${esc(quickPickTitle())}</div>
      <div id="quick">${quickPicks ? trackRows(quickPicks.slice(0, 12), 'quick', { from: quickPickTitle() }) : '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>'}</div>`;
    if (hooks.homeTop) hooks.homeTop(v);
    cardSets.recent = (i) => playList(recent, i, 'Recently played');
    cardSets.albums = (i) => openRemote(lib.albums[i]);
    $('#mood-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#mood-input').value.trim(); if (q) openMood(q); });
    $$('[data-mood]', v).forEach((b) => b.addEventListener('click', () => openMood(b.dataset.mood)));
    $('#home-rank').addEventListener('click', () => showTab('you'));
    bindGo(v);
    if (!quickPicks) loadQuickPicks();
  }
  function topArtist() { const t = top(stats.artists); return t && t.sec > 600 ? t.key : null; }
  function quickPickTitle() { const a = topArtist(); return a ? `More like ${a}` : 'Quick picks'; }
  async function loadQuickPicks() {
    const a = topArtist();
    const r = await Soul.search({ query: a ? `${a} mix` : 'top hits this week', source: 'ytmusic' }).catch(() => null);
    quickPicks = (r && r.items || []).filter((x) => x.type === 'track');
    const box = $('#quick');
    if (box) box.innerHTML = quickPicks.length ? trackRows(quickPicks.slice(0, 12), 'quick', { from: quickPickTitle() }) : '<div class="sub">Couldn’t load suggestions. Check your connection.</div>';
  }
  function bindGo(root) {
    $$('[data-go]', root).forEach((b) => b.addEventListener('click', () => {
      const g = b.dataset.go;
      if (g === 'liked') pushDetail({ type: 'liked', title: 'Liked songs' });
      else if (g === 'history') pushDetail({ type: 'history', title: 'Recently played' });
      else if (g.startsWith('pl:')) { const p = lib.playlists.find((x) => x.id === g.slice(3)); if (p) pushDetail({ type: 'local', id: p.id, title: p.name }); }
      else if (g.startsWith('page:')) pushDetail({ type: g.slice(5), title: b.dataset.title || '' });
      else if (g.startsWith('al:')) openRemote(lib.albums[Number(g.slice(3))]);
    }));
  }
  function openMood(q) { pushDetail({ type: 'mood', q, title: q }); }
  function openRemote(it) { if (it) pushDetail({ type: 'remote', url: it.url, title: it.title, item: it }); }

  // ================================================================ search
  const S = { q: '', source: settings.source || 'ytmusic', results: null, next: null, loading: false, failed: null, token: 0, cache: {} };
  // Four search engines, and what each one can look for. The last choice is remembered.
  const ENGINES = [
    { id: 'ytmusic', name: 'YouTube Music', icon: 'note', color: '#ff0033', kinds: [['ytmusic', 'Songs'], ['ytalbums', 'Albums'], ['ytplaylists', 'Playlists']] },
    { id: 'youtube', name: 'YouTube', icon: 'play', color: '#ff0033', kinds: [['youtube', 'Videos'], ['ytvideolists', 'Playlists']] },
    { id: 'soundcloud', name: 'SoundCloud', icon: 'cloud', color: '#ff5500', kinds: [['soundcloud', 'Songs'], ['scplaylists', 'Playlists']] },
    { id: 'spotify', name: 'Spotify', icon: 'radio', color: '#1ed760', kinds: [['spotify', 'Songs'], ['spplaylists', 'Playlists']] }
  ];
  const engineOf = (src) => ENGINES.find((e) => e.kinds.some((k) => k[0] === src)) || ENGINES[0];
  const isListSource = (s) => ['ytalbums', 'ytplaylists', 'ytvideolists', 'scplaylists', 'spplaylists'].includes(s);
  const isSpotifySource = (s) => s === 'spotify' || s === 'spplaylists';
  const logo = (e) => `<span class="eng-logo" style="background:${e.color}">${icon(e.icon)}</span>`;
  function setSource(src) {
    S.source = src; settings.source = src; saveSettings();
    S.results = null; S.next = null; S.failed = null;
    paintSources();
  }
  function paintSources() {
    const box = $('#search-sources'); if (!box) return;
    const e = engineOf(S.source);
    $$('[data-eng]').forEach((b) => { const on = b.dataset.eng === e.id; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    box.innerHTML = e.kinds.map(([k, n]) => `<button class="chip${k === S.source ? ' active' : ''}" data-src="${k}">${n}</button>`).join('');
    $('#search-input').placeholder = 'Search ' + e.name;
  }
  // From anywhere in the app: search for this with the chosen engine.
  function searchFor(q) {
    let e = engineOf(S.source); if (e.id === 'spotify' && !spConnected()) e = ENGINES[0];
    if (S.source !== e.kinds[0][0]) setSource(e.kinds[0][0]);
    S.q = q; S.results = null; showTab('search'); $('#search-input').value = q; $('#search-clear').classList.remove('hidden'); runSearch(q);
  }
  function openEngines() {
    openSheet(`<div class="sheet-title">Search with</div>` + ENGINES.map((e) => `<button class="menu-item" data-e="${e.id}">${logo(e)}<span>${e.name}</span>${engineOf(S.source) === e ? `<span style="margin-left:auto;color:var(--accent)">${icon('check')}</span>` : ''}</button>`).join(''), 'menu');
    $$('[data-e]', $('#sheet-body')).forEach((b) => b.addEventListener('click', () => { const e = ENGINES.find((x) => x.id === b.dataset.e); setSource(e.kinds[0][0]); closeSheet(); if (nav.tab === 'you') { const v = $('#view-you'), y = v.scrollTop; renderYou(); v.scrollTop = y; } }));
  }
  function renderSearch() {
    const v = $('#view-search');
    if (!$('#search-input', v)) {
      v.innerHTML = `
        <div class="search-head">
          <form class="search-box" id="search-form">${icon('search')}<input id="search-input" type="search" placeholder="Songs, artists, albums" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="icon-btn hidden" id="search-clear" aria-label="Clear">${icon('x')}</button></form>
          <div class="engines">${ENGINES.map((e) => `<button type="button" data-eng="${e.id}">${logo(e)}<span>${e.name}</span></button>`).join('')}</div>
          <div class="chips" id="search-sources"></div>
        </div>
        <div id="search-body"></div>`;
      const input = $('#search-input');
      input.value = S.q;
      input.addEventListener('input', () => { $('#search-clear').classList.toggle('hidden', !input.value); suggest(input.value); });
      $('#search-form').addEventListener('submit', (e) => { e.preventDefault(); input.blur(); runSearch(input.value); });
      $('#search-clear').addEventListener('click', () => { input.value = ''; S.q = ''; S.results = null; S.failed = null; S.loading = false; S.token += 1; $('#search-clear').classList.add('hidden'); renderSearchBody(); input.focus(); });
      const pick = (src) => { if (src === S.source) return; setSource(src); if (S.q) runSearch(S.q); else renderSearchBody(); };
      $$('[data-eng]', v).forEach((b) => b.addEventListener('click', () => { const e = ENGINES.find((x) => x.id === b.dataset.eng); if (e !== engineOf(S.source)) pick(e.kinds[0][0]); }));
      $('#search-sources').addEventListener('click', (e) => { const b = e.target.closest('[data-src]'); if (b) pick(b.dataset.src); });
    }
    $('#search-clear').classList.toggle('hidden', !S.q);
    paintSources();
    renderSearchBody();
  }
  function renderSearchBody(suggestions) {
    const body = $('#search-body');
    if (!body) return;
    if (suggestions) {
      body.innerHTML = `<div class="suggest">${suggestions.map((s) => `<button data-sq="${esc(s)}">${icon('search')}<span>${esc(s)}</span></button>`).join('')}</div>`;
    } else if (isSpotifySource(S.source) && !spConnected()) {
      body.innerHTML = `<div class="empty">${icon('note')}<b>Connect Spotify to search it</b>Songs you pick play from YouTube Music. You can also import a playlist by link without connecting.<div class="btn-row" style="justify-content:center;margin-top:16px"><button class="btn primary" id="sp-connect">Connect Spotify</button><button class="btn" id="sp-link">Import by link</button></div></div>`;
      $('#sp-connect').addEventListener('click', openSpotifySheet);
      $('#sp-link').addEventListener('click', openSpotifyImport);
      return;
    } else if (S.loading && !S.results) {
      body.innerHTML = '<div class="skeleton"></div>'.repeat(7);
    } else if (S.failed) {
      const name = engineOf(S.source).name;
      body.innerHTML = `<div class="empty">${icon('search')}<b>${S.failed.net ? 'Couldn’t reach ' + name : 'Search failed'}</b>${S.failed.net ? 'Your network may be blocking it. Check your connection, then try again.' : esc(S.failed.say)}<div class="btn-row" style="justify-content:center;margin-top:16px"><button class="btn primary" id="search-again">Try again</button></div></div>`;
      $('#search-again').addEventListener('click', () => runSearch(S.q));
      return;
    } else if (S.results) {
      if (!S.results.length) body.innerHTML = `<div class="empty">${icon('search')}<b>Nothing found</b>Try other words or another search engine.</div>`;
      else if (isListSource(S.source)) {
        body.innerHTML = `<div class="grid">${cards(S.results, { key: 'search', sub: (it) => [it.artist, it.count ? it.count + ' songs' : ''].filter(Boolean).join(' · ') })}</div><div id="search-more"></div>`;
        cardSets.search = (i) => openRemote(S.results[i]);
      } else {
        body.innerHTML = trackRows(S.results, 'search', { from: `“${S.q}”` }) + '<div id="search-more"></div>';
      }
      watchMore();
    } else {
      body.innerHTML = `${lib.searches.length ? `<div class="h2" style="margin-top:12px">Recent searches <button class="link" id="clear-searches">Clear</button></div><div class="suggest">${lib.searches.map((s) => `<button data-sq="${esc(s)}">${icon('clock')}<span>${esc(s)}</span></button>`).join('')}</div>` : ''}
        <div class="h2">Browse by mood</div><div class="grid" style="grid-template-columns:1fr 1fr">${MOODS.map((m, i) => `<button class="tile" data-mood="${esc(m)}" style="height:64px;padding:0 14px;background:linear-gradient(135deg, color-mix(in srgb, var(--accent) ${18 + (i % 4) * 8}%, var(--surface-2)), var(--surface-2))"><span style="font-family:var(--display);font-size:15px">${esc(m)}</span></button>`).join('')}</div>`;
      const c = $('#clear-searches');
      if (c) c.addEventListener('click', () => { lib.searches = []; saveLib('searches'); renderSearchBody(); });
      $$('[data-mood]', body).forEach((b) => b.addEventListener('click', () => openMood(b.dataset.mood)));
    }
    $$('[data-sq]', body).forEach((b) => b.addEventListener('click', () => { $('#search-input').value = b.dataset.sq; runSearch(b.dataset.sq); }));
  }
  const suggest = debounce(async (q) => {
    q = q.trim();
    if (!q) { renderSearchBody(); return; }
    const r = await Soul.suggestions({ query: q, source: engineOf(S.source).id === 'soundcloud' ? 'soundcloud' : 'ytmusic' }).catch(() => null);
    if ($('#search-input') && $('#search-input').value.trim() === q && document.activeElement === $('#search-input')) {
      const items = (r && r.items || []).slice(0, 8);
      renderSearchBody(items.length ? items : [q]);
    }
  }, 220);
  // The service gave no answer: no connection, or a network that blocks it.
  const noAnswer = (e) => !navigator.onLine || !!e && (e.code === 'NETWORK' || /failed to fetch|networkerror/i.test(e.message || ''));
  async function runSearch(q) {
    q = (q || '').trim();
    if (!q) return;
    S.q = q; S.failed = null;
    const token = ++S.token;
    lib.searches = [q].concat(lib.searches.filter((x) => x.toLowerCase() !== q.toLowerCase())).slice(0, 12);
    saveLib('searches');
    const key = S.source + '|' + q.toLowerCase();
    if (S.cache[key]) { S.results = S.cache[key].items; S.next = S.cache[key].next; S.loading = false; renderSearchBody(); return; }
    if (isSpotifySource(S.source) && !spConnected()) { S.results = null; S.loading = false; renderSearchBody(); return; }
    S.results = null; S.next = null; S.loading = true;
    renderSearchBody();
    const src = S.source;
    const r = await (src === 'spotify' ? spotifySearch(q, 0) : src === 'spplaylists' ? spotifyPlaylists(q, true).then((items) => ({ items })) : Soul.search({ query: q, source: src }))
      .catch((e) => ({ failed: { net: noAnswer(e), say: e && e.message || 'Something went wrong.' } }));
    if (S.token !== token || S.q !== q || S.source !== src) return; // another search has started since
    S.loading = false;
    if (r && r.failed) { S.failed = r.failed; renderSearchBody(); return; } // not remembered, so trying again really tries
    S.results = (r && r.items || []).filter((x) => isListSource(S.source) ? x.type === 'playlist' : x.type === 'track');
    S.next = r && r.next;
    S.cache[key] = { items: S.results, next: S.next };
    renderSearchBody();
  }
  let moreObserver;
  function watchMore() {
    const el = $('#search-more');
    if (!el || !S.next) return;
    if (moreObserver) moreObserver.disconnect();
    moreObserver = new IntersectionObserver(async (entries) => {
      if (!entries[0].isIntersecting || S.loading || !S.next) return;
      S.loading = true;
      el.innerHTML = '<div class="loader"><div class="spin"></div></div>';
      const q = S.q, src = S.source, token = S.token;
      const r = await (String(S.next).startsWith('sp:') ? spotifySearch(q, Number(String(S.next).slice(3))) : Soul.more({ token: S.next })).catch(() => ({ failed: true }));
      if (S.token !== token) return; // another search has started since: leave it alone
      S.loading = false;
      if (S.q !== q || S.source !== src || !S.results) return;
      if (r && r.failed) {
        moreObserver.disconnect();
        const box = $('#search-more'); if (!box) return;
        box.innerHTML = '<div class="loader"><button class="btn" id="more-again">Couldn’t load more. Try again</button></div>';
        $('#more-again').addEventListener('click', () => { box.innerHTML = ''; watchMore(); });
        return;
      }
      const add = (r && r.items || []).filter((x) => isListSource(src) ? x.type === 'playlist' : x.type === 'track');
      const seen = new Set(S.results.map((x) => x.id));
      S.results = S.results.concat(add.filter((x) => !seen.has(x.id)));
      S.next = r && r.next;
      S.cache[src + '|' + q.toLowerCase()] = { items: S.results, next: S.next };
      if (!$('#search-more')) return; // the page shows something else now
      const scroll = $('#view-search').scrollTop;
      renderSearchBody();
      $('#view-search').scrollTop = scroll;
    }, { root: $('#view-search'), rootMargin: '400px' });
    moreObserver.observe(el);
  }

  // ================================================================ Spotify
  // Spotify can't be streamed: its songs are matched to the same recording on YouTube Music when they play
  // (native side, "soulmatch://" addresses). Search and Soul Search need a sign-in with the user's own
  // Spotify developer Client ID, exactly like desktop. Importing a public playlist or album by link
  // works without signing in (first 100 songs, read from Spotify's embed page).
  const SPOTIFY_REDIRECT = 'com.soulleak.mobile://spotify-callback';
  const SPOTIFY_SCOPES = 'playlist-read-private playlist-read-collaborative user-library-read';
  const spAuth = Object.assign({ clientId: '', access: '', refresh: '', expires: 0, user: '' }, raw.get('sl_spotify', {}));
  const spConnected = () => !!(spAuth.clientId && spAuth.refresh);
  const saveSp = () => raw.set('sl_spotify', spAuth);
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function matchUrl(artist, title, dur) {
    // Search by the main artist and the plain title, like desktop: guests are often listed differently.
    artist = String(artist || '').split(/[,;]|\s(?:feat|ft)\.?\s/i)[0].trim();
    title = String(title || '').replace(/\s*[([]\s*(?:feat|ft|prod|featuring)\b[^)\]]*[)\]]/gi, '').trim();
    return 'soulmatch://track?' + new URLSearchParams({ q: `${artist || ''} ${title || ''}`.trim(), d: String(Math.round(dur || 0)) }).toString();
  }
  function spTrack(t, cover) {
    if (!t || !t.name) return null;
    const artist = (t.artists || []).map((a) => a && a.name).filter(Boolean).join(', ');
    const dur = Math.round((t.duration_ms || 0) / 1000);
    const imgs = (t.album && t.album.images) || [];
    return { type: 'track', id: 'sp:' + (t.id || (artist + '|' + t.name).toLowerCase()), url: matchUrl((t.artists && t.artists[0] && t.artists[0].name) || artist, t.name, dur), title: t.name, artist, duration: dur, thumb: (imgs[0] && imgs[0].url) || cover || '', source: 'spotify' };
  }
  async function spotifyConnect(clientId) {
    clientId = (clientId || '').trim();
    if (!/^[0-9a-f]{32}$/i.test(clientId)) { toast('That doesn’t look like a Spotify Client ID (32 letters and numbers)'); return; }
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const state = uid() + uid();
    raw.set('sl_spotify_pending', { verifier, state, clientId, at: Date.now() });
    window.location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: clientId, scope: SPOTIFY_SCOPES, redirect_uri: SPOTIFY_REDIRECT,
      state, code_challenge_method: 'S256', code_challenge: challenge
    }).toString();
  }
  async function spToken(params) {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString()
    });
    let j = {};
    try { j = await r.json(); } catch (_) { /* empty body */ }
    if (!r.ok) throw new Error(j.error_description || j.error || `Spotify sign-in failed (${r.status})`);
    spAuth.access = j.access_token;
    if (j.refresh_token) spAuth.refresh = j.refresh_token;
    spAuth.expires = Date.now() + Math.max(60, (j.expires_in || 3600) - 60) * 1000;
    saveSp();
  }
  async function spotifyCallback(url) {
    let u;
    try { u = new URL(url); } catch (_) { return; }
    const pending = raw.get('sl_spotify_pending', null);
    raw.del('sl_spotify_pending');
    const err = u.searchParams.get('error');
    if (err) { toast(err === 'access_denied' ? 'Spotify sign-in was cancelled' : 'Spotify sign-in failed: ' + esc(err)); return; }
    if (!pending || pending.state !== u.searchParams.get('state')) { toast('Spotify sign-in expired. Try connecting again.'); return; }
    try {
      spAuth.clientId = pending.clientId;
      await spToken({ grant_type: 'authorization_code', code: u.searchParams.get('code'), redirect_uri: SPOTIFY_REDIRECT, client_id: pending.clientId, code_verifier: pending.verifier });
      const me = await spGet('/me').catch(() => null);
      spAuth.user = (me && (me.display_name || me.id)) || '';
      saveSp();
      toast('Spotify connected' + (spAuth.user ? ' as ' + esc(spAuth.user) : ''));
      if (nav.tab === 'you' && !nav.stack.length) renderYou();
      if (sheetKind === 'spotify') openSpotifySheet();
    } catch (e) {
      spAuth.refresh = ''; saveSp();
      toast(esc(e.message || 'Spotify sign-in failed'));
    }
  }
  function spotifyDisconnect() { spAuth.access = ''; spAuth.refresh = ''; spAuth.expires = 0; spAuth.user = ''; saveSp(); }
  async function spAccess(force) {
    if (!spConnected()) throw new Error('Connect Spotify first (You → Spotify)');
    if (force || !spAuth.access || Date.now() > spAuth.expires) await spToken({ grant_type: 'refresh_token', refresh_token: spAuth.refresh, client_id: spAuth.clientId });
    return spAuth.access;
  }
  async function spGet(path) {
    const url = path.startsWith('http') ? path : 'https://api.spotify.com/v1' + path;
    let r = await fetch(url, { headers: { Authorization: 'Bearer ' + await spAccess() } });
    if (r.status === 401) r = await fetch(url, { headers: { Authorization: 'Bearer ' + await spAccess(true) } });
    if (r.status === 429) throw new Error('Spotify is busy. Try again in a minute.');
    if (!r.ok) {
      const why = await r.json().then((j) => j && j.error && j.error.message).catch(() => '');
      const e = new Error(`Spotify returned ${r.status}${why ? ` (${why})` : ''}`); e.status = r.status; throw e;
    }
    return r.json();
  }
  // Spotify gives at most 10 results per request (since February 2026), so two pages are fetched at once.
  async function spotifySearch(q, offset) {
    offset = offset || 0;
    const page = (at) => spGet(`/search?type=track&limit=10&offset=${at}&q=${encodeURIComponent(q)}`);
    const [a, b] = await Promise.all([page(offset), page(offset + 10).catch(() => null)]);
    const seen = new Set(), items = [];
    [a, b].forEach((j) => ((j && j.tracks && j.tracks.items) || []).forEach((t) => { const x = spTrack(t); if (x && !seen.has(x.id)) { seen.add(x.id); items.push(x); } }));
    const last = (b || a).tracks;
    return { items, next: last && last.next && offset < 180 ? 'sp:' + (offset + (b ? 20 : 10)) : null };
  }
  async function spotifyPlaylists(q, tell) {
    if (!spConnected()) return [];
    try {
      const j = await spGet(`/search?type=playlist&limit=10&q=${encodeURIComponent(q)}`);
      return ((j.playlists && j.playlists.items) || [])
        .filter((p) => p && p.id && p.name && !(p.owner && p.owner.id === 'spotify'))
        .map((p) => ({ type: 'playlist', id: 'sppl:' + p.id, url: (p.external_urls && p.external_urls.spotify) || `https://open.spotify.com/playlist/${p.id}`, title: p.name, artist: (p.owner && p.owner.display_name) || '', count: ((p.items || p.tracks) && (p.items || p.tracks).total) || 0, thumb: (p.images && p.images[0] && p.images[0].url) || '', source: 'spotify' }));
    } catch (e) { if (tell) throw e; return []; }
  }
  function parseSpotifyLink(s) {
    const m = String(s || '').match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?|spotify:)(playlist|album|track)[/:]([A-Za-z0-9]{22})/);
    return m ? { kind: m[1], id: m[2] } : null;
  }
  // A playlist, album or song from a Spotify link: { title, artist, thumb, tracks, limited }
  async function spotifyList(link) {
    const ref = parseSpotifyLink(link);
    if (!ref) throw new Error('That isn’t a Spotify playlist, album or song link');
    if (spConnected()) {
      try {
        if (ref.kind === 'track') {
          const t = await spGet(`/tracks/${ref.id}`);
          const tr = spTrack(t);
          return { title: t.name, artist: tr ? tr.artist : '', thumb: tr ? tr.thumb : '', tracks: tr ? [tr] : [] };
        }
        if (ref.kind === 'album') {
          const a = await spGet(`/albums/${ref.id}`);
          const cover = (a.images && a.images[0] && a.images[0].url) || '';
          let tracks = ((a.tracks && a.tracks.items) || []).map((t) => spTrack(t, cover)).filter(Boolean);
          let next = a.tracks && a.tracks.next;
          while (next && tracks.length < 500) { const pg = await spGet(next); tracks = tracks.concat((pg.items || []).map((t) => spTrack(t, cover)).filter(Boolean)); next = pg.next; }
          return { title: a.name, artist: (a.artists || []).map((x) => x.name).join(', '), thumb: cover, tracks };
        }
        const p = await spGet(`/playlists/${ref.id}?fields=name,owner(display_name),images`);
        let tracks = [];
        let next = `/playlists/${ref.id}/items?limit=50`;
        while (next && tracks.length < 1000) {
          const pg = await spGet(next).catch((e) => { if (e.status === 404 && !tracks.length && next.includes('/items')) return spGet(`/playlists/${ref.id}/tracks?limit=50`); throw e; }); // older name
          (pg.items || []).forEach((it) => {
            const x = it && (it.item || it.track), t = x && (!x.type || x.type === 'track') ? spTrack(x) : null;
            if (!t) return;
            const at = Date.parse(it.added_at || ''); if (at > 0) t.addedAt = at;
            tracks.push(t);
          });
          next = pg.next;
        }
        return { title: p.name, artist: (p.owner && p.owner.display_name) || '', thumb: (p.images && p.images[0] && p.images[0].url) || '', tracks };
      } catch (e) {
        if (![400, 403, 404].includes(e.status)) throw e; // Spotify hides some playlists from new apps: try the embed page
      }
    }
    return spotifyEmbed(ref);
  }
  async function spotifyEmbed(ref) {
    const r = await fetch(`https://open.spotify.com/embed/${ref.kind}/${ref.id}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' }
    });
    if (r.status === 404) throw new Error('Spotify couldn’t find that. Is it public?');
    if (!r.ok) throw new Error(`Spotify returned ${r.status}`);
    const html = await r.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) throw new Error('Spotify changed its page; this link can’t be read right now');
    const pp = ((JSON.parse(m[1]) || {}).props || {}).pageProps || {};
    const entity = (((pp.state || {}).data || {}).entity) || {};
    const cover = (entity.coverArt && entity.coverArt.sources && entity.coverArt.sources[0] && entity.coverArt.sources[0].url) || (entity.images && entity.images[0] && entity.images[0].url) || entity.image || '';
    const list = Array.isArray(entity.trackList) ? entity.trackList : (ref.kind === 'track' ? [entity] : []);
    const tracks = list.slice(0, 100).map((t) => {
      const title = String(t.title || t.name || '').trim();
      if (!title) return null;
      const artist = String(t.subtitle || (t.artists || []).map((a) => a.name).join(', ') || '').trim();
      const dur = Math.round((typeof t.duration === 'number' ? t.duration : (t.duration_ms || 0)) / 1000);
      const id = String(t.uri || '').split(':').pop() || (artist + '|' + title).toLowerCase();
      return { type: 'track', id: 'sp:' + id, url: matchUrl(artist.split(',')[0], title, dur), title, artist, duration: dur, thumb: (t.coverArt && t.coverArt.sources && t.coverArt.sources[0] && t.coverArt.sources[0].url) || (ref.kind === 'playlist' ? '' : cover), source: 'spotify' };
    }).filter(Boolean);
    return { title: entity.name || entity.title || 'Spotify', artist: entity.subtitle || '', thumb: cover, tracks, limited: list.length >= 100 };
  }
  // Spotify's link page has no picture per song, only the playlist's own. Each song's cover is fetched
  // separately, a few at a time, and remembered so it is only ever asked for once.
  const spCovers = raw.get('sl_covers', {}) || {};
  const spId = (t) => (/^sp:([A-Za-z0-9]{22})$/.exec((t && t.id) || '') || [])[1];
  const bigCover = (u) => String(u || '').replace(/ab67616d(?:00001e02|00004851)/, 'ab67616d0000b273');
  async function spotifyCover(id) {
    const r = await fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent('https://open.spotify.com/track/' + id));
    if (r.status === 404) return '';
    if (r.ok) { const j = await r.json(); if (j && /^https:/.test(j.thumbnail_url || '')) return bigCover(j.thumbnail_url); }
    if (r.status === 429) throw new Error('Spotify is busy');
    const e = await fetch('https://open.spotify.com/embed/track/' + id);
    if (!e.ok) throw new Error('Spotify returned ' + e.status);
    const m = (await e.text()).match(/https:\/\/[\w.-]+\/image\/ab67616d[0-9a-f]+/);
    return m ? bigCover(m[0]) : '';
  }
  // Every list on screen or saved that can hold Spotify songs.
  const coverLists = () => {
    const all = [lib.liked, lib.history, Q.tracks, (Q.restore && Q.restore.tracks) || []];
    lib.playlists.forEach((p) => { all.push(p.tracks); (p.mergedFrom || []).forEach((m) => all.push(m.tracks || [])); });
    nav.stack.forEach((d) => { if (d.tracks) all.push(d.tracks); });
    return all;
  };
  function applyCovers() {
    let changed = false;
    coverLists().forEach((l) => l.forEach((t) => { const c = spCovers[spId(t)]; if (c && t.thumb !== c) { t.thumb = c; changed = true; } }));
    if (!changed) return;
    ['liked', 'history', 'playlists'].forEach(saveLib);
    saveQueue();
    // Swap the pictures in place, so a list being scrolled doesn't jump.
    $$('.row[data-id]').forEach((r) => {
      const c = spCovers[(/^sp:(.+)$/.exec(r.dataset.id) || [])[1]]; const el = $('.art-wrap img', r);
      if (c && el && el.getAttribute('src') !== c) el.src = c;
    });
    if (current() || Q.restore) renderPlayer(true);
  }
  let coversBusy = false, coversAgain = false;
  async function fillCovers() {
    if (coversBusy) { coversAgain = true; return; }
    coversBusy = true;
    try {
      // Earlier versions gave every song the playlist's picture: keep that one for the playlist itself.
      lib.playlists.forEach((p) => {
        const n = {}; let sp = 0;
        p.tracks.forEach((t) => { if (spId(t)) { sp++; if (t.thumb) n[t.thumb] = (n[t.thumb] || 0) + 1; } });
        const top = Object.keys(n).sort((a, b) => n[b] - n[a])[0];
        if (!p.cover && top && sp > 1 && n[top] === sp) { p.cover = top; saveLib('playlists'); }
      });
      const wrong = new Set(lib.playlists.map((p) => p.cover).filter(Boolean));
      const want = new Set();
      coverLists().forEach((l) => l.forEach((t) => { const id = spId(t); if (id && !(id in spCovers) && (!t.thumb || wrong.has(t.thumb))) want.add(id); }));
      applyCovers();
      const ids = Array.from(want); let done = 0, failed = 0;
      const flush = () => { raw.set('sl_covers', spCovers); applyCovers(); };
      const worker = async () => {
        while (ids.length && failed < 4) {
          const id = ids.shift();
          try { spCovers[id] = await spotifyCover(id); if (++done % 8 === 0) flush(); } catch (_) { failed++; } // tried again next time
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (done) flush();
    } finally { coversBusy = false; }
    if (coversAgain) { coversAgain = false; fillCovers(); }
  }
  function openSpotifySheet() {
    if (spConnected()) {
      openSheet(`<div class="sheet-title">Spotify</div>
        <div class="sheet-track"><span class="acc-av" style="background:#1ed760;color:#04130a">${icon('check')}</span><div><div class="t">Connected${spAuth.user ? ' as ' + esc(spAuth.user) : ''}</div><div class="a">Spotify search, Spotify playlists in Soul Search, and full playlist imports are on.</div></div></div>
        ${item('import', 'download', 'Import a Spotify playlist or album')}
        ${item('off', 'x', 'Disconnect Spotify', 'danger')}`, 'spotify');
      $('[data-mi="import"]', $('#sheet-body')).addEventListener('click', openSpotifyImport);
      $('[data-mi="off"]', $('#sheet-body')).addEventListener('click', () => { spotifyDisconnect(); closeSheet(); toast('Spotify disconnected'); if (nav.tab === 'you') renderYou(); });
      return;
    }
    openSheet(`<div class="sheet-title">Connect Spotify</div>
      <div class="sub" style="line-height:1.55">Like on desktop, Spotify needs your own free developer key. It takes two minutes, once:</div>
      <ol class="steps">
        <li>Open the <b>Spotify developer dashboard</b> and sign in. <button class="link-btn" id="sp-dash">Open it</button></li>
        <li>Click <b>Create app</b>. Any name works. Tick <b>Web API</b>.</li>
        <li>Under <b>Redirect URIs</b>, add exactly:<div class="codebox"><code>${SPOTIFY_REDIRECT}</code><button class="link-btn" id="sp-copy">Copy</button></div></li>
        <li>Save, then copy the app’s <b>Client ID</b> into the box below.</li>
      </ol>
      <input class="field" id="sp-id" placeholder="Client ID" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(spAuth.clientId)}">
      <div class="btn-row" style="margin-top:14px;justify-content:flex-end"><button class="btn" id="sp-import">Import by link instead</button><button class="btn primary" id="sp-go">Connect</button></div>
      <div class="note-line">Importing a public playlist by link works without connecting (up to 100 songs).</div>`, 'spotify');
    $('#sp-dash').addEventListener('click', () => { window.location.href = 'https://developer.spotify.com/dashboard'; });
    $('#sp-copy').addEventListener('click', () => copyText(SPOTIFY_REDIRECT).then((ok) => toast(ok ? 'Copied' : 'Couldn’t copy')));
    $('#sp-go').addEventListener('click', () => spotifyConnect($('#sp-id').value));
    $('#sp-import').addEventListener('click', openSpotifyImport);
  }
  function openSpotifyImport() {
    openSheet(`<div class="sheet-title">Import from Spotify</div>
      <form id="spi-form"><input class="field" id="spi-link" placeholder="Paste a Spotify playlist or album link" autocomplete="off" autocapitalize="off" spellcheck="false">
      <div class="note-line">${spConnected() ? 'The whole playlist comes over. Songs play from YouTube Music.' : 'Without connecting Spotify, the first 100 songs come over. Songs play from YouTube Music.'}</div>
      <div class="btn-row" style="margin-top:14px;justify-content:flex-end"><button type="button" class="btn" id="spi-cancel">Cancel</button><button class="btn primary" type="submit" id="spi-go">Import</button></div></form>`, 'prompt');
    setTimeout(() => $('#spi-link') && $('#spi-link').focus(), 300);
    $('#spi-cancel').addEventListener('click', closeSheet);
    $('#spi-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#spi-go');
      btn.disabled = true; btn.textContent = 'Importing…';
      try {
        const res = await spotifyList($('#spi-link').value);
        if (!res.tracks.length) throw new Error('No songs found in that link');
        const p = { id: uid(), name: res.title || 'Spotify import', tracks: res.tracks.map((t, i) => (t.addedAt ? slim(t) : added(t, i))), created: Date.now(), from: 'spotify', cover: res.thumb || '' };
        lib.playlists.unshift(p);
        saveLib('playlists');
        closeSheet();
        toast(`Imported ${esc(p.name)} · ${songs(p.tracks.length)}${res.limited ? ' (first 100)' : ''}`);
        if (nav.tab === 'library' && !nav.stack.length) renderLibrary();
        pushDetail({ type: 'local', id: p.id, title: p.name });
        fillCovers();
      } catch (err) {
        btn.disabled = false; btn.textContent = 'Import';
        toast(esc(err.message || 'Import failed'));
      }
    });
  }

  // ================================================================ accounts
  function accountSummary(id) {
    const liked = (store.get('liked', [], id) || []).length;
    const st = store.get('stats', {}, id) || {};
    return `${songs(liked)} liked · ${hours(st.total || 0)} listened`;
  }
  function flushAccount() {
    pruneStats();
    store.set('stats', stats);
    store.set('progress', progressFlags);
    store.set('queue', { tracks: Q.tracks.slice(0, 300).map(slim), index: Q.index, from: Q.from, position: Math.floor(livePos() / 1000) });
  }
  async function switchAccount(id) {
    if (id === activeAccount || !accounts.some((a) => a.id === id)) return;
    flushAccount();
    if (hooks.flush) hooks.flush();
    store.frozen = true;
    activeAccount = id;
    saveAccounts();
    try { await Soul.stop({}); } catch (_) { /* player may not be running */ }
    location.reload();
  }
  function addAccount(name) {
    const a = { id: 'acc_' + uid(), name: (name || 'New account').slice(0, 40), created: Date.now() };
    accounts.push(a);
    saveAccounts();
    return a;
  }
  function deleteAccount(id) {
    if (id === activeAccount) return;
    ACCOUNT_KEYS.forEach((k) => raw.del(keyFor(k, id)));
    accounts = accounts.filter((a) => a.id !== id);
    saveAccounts();
  }
  function promptAccountName(existing) {
    openSheet(`<div class="sheet-title">${existing ? 'Rename account' : 'New account'}</div>
      <form id="acc-form"><input class="field" id="acc-name" placeholder="Account name" maxlength="40" value="${esc(existing ? existing.name : '')}" autocomplete="off">
      ${existing ? '' : '<div class="note-line">A new account starts empty: its own library, history, stats and rank.</div>'}
      <div class="btn-row" style="margin-top:14px;justify-content:flex-end"><button type="button" class="btn" id="acc-cancel">Cancel</button><button class="btn primary" type="submit">${existing ? 'Save' : 'Create'}</button></div></form>`, 'prompt');
    setTimeout(() => $('#acc-name') && $('#acc-name').focus(), 300);
    $('#acc-cancel').addEventListener('click', closeSheet);
    $('#acc-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#acc-name').value.trim();
      if (!name) return;
      if (existing) { existing.name = name.slice(0, 40); saveAccounts(); closeSheet(); toast('Renamed'); renderYou(); return; }
      const a = addAccount(name);
      offerSwitch(a, `Created ${esc(a.name)}`);
    });
  }
  function offerSwitch(a, title, detail) {
    renderYou();
    openSheet(`<div class="sheet-title">${title}</div>${detail ? `<div class="sub" style="margin-bottom:14px">${detail}</div>` : ''}
      <div class="btn-row" style="justify-content:flex-end"><button class="btn" id="sw-later">Not now</button><button class="btn primary" id="sw-go">Switch to it</button></div>`, 'prompt');
    $('#sw-later').addEventListener('click', closeSheet);
    $('#sw-go').addEventListener('click', () => switchAccount(a.id));
  }
  function openAccountMenu(a) {
    const active = a.id === activeAccount;
    openSheet(`<div class="sheet-title">${esc(a.name)}</div><div class="sub" style="margin:-6px 0 8px">${esc(accountSummary(a.id))}</div>` +
      (active ? '' : item('switch', 'user', 'Switch to this account')) +
      item('rename', 'edit', 'Rename') +
      item('photo', 'user', a.avatar ? 'Change picture' : 'Add a picture') + (a.avatar ? item('nophoto', 'x', 'Remove picture') : '') +
      item('export', 'share', 'Export as .rfacc (for the PC app)') +
      (active ? '' : item('delete', 'trash', 'Delete account', 'danger')), 'menu');
    $$('[data-mi]', $('#sheet-body')).forEach((b) => b.addEventListener('click', () => {
      const act = b.dataset.mi;
      if (act === 'switch') switchAccount(a.id);
      else if (act === 'rename') promptAccountName(a);
      else if (act === 'photo') { closeSheet(); hooks.pickAvatar(a); }
      else if (act === 'nophoto') { delete a.avatar; saveAccounts(); closeSheet(); renderYou(); }
      else if (act === 'export') { closeSheet(); hooks.exportRfacc(a); }
      else if (act === 'delete') {
        openSheet(`<div class="sheet-title">Delete ${esc(a.name)}?</div><div class="sub" style="margin-bottom:14px">Its playlists, liked songs, history, stats and rank are removed from this phone. This can’t be undone.</div>
          <div class="btn-row" style="justify-content:flex-end"><button class="btn" id="del-no">Cancel</button><button class="btn danger" id="del-yes">Delete</button></div>`, 'prompt');
        $('#del-no').addEventListener('click', closeSheet);
        $('#del-yes').addEventListener('click', () => { deleteAccount(a.id); closeSheet(); toast('Account deleted'); renderYou(); });
      }
    }));
  }

  // ---- desktop .rfacc import (AES-256-GCM with the desktop app's fixed key, deflate-compressed JSON)
  async function decodeRfacc(buf) {
    const b = new Uint8Array(buf);
    if (b.length < 33 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'RFAC') throw new Error('That isn’t a Soulleak account file (.rfacc)');
    if (!(window.crypto && crypto.subtle) || typeof DecompressionStream === 'undefined') throw new Error('Update Android System WebView to import account files');
    const iv = b.slice(4, 16), tag = b.slice(16, 32), enc = b.slice(32);
    const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('riff-account-key-v1'));
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
    const joined = new Uint8Array(enc.length + tag.length);
    joined.set(enc); joined.set(tag, enc.length);
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, joined); }
    catch (_) { throw new Error('This account file is damaged or from a different app'); }
    const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return JSON.parse(await new Response(stream).text());
  }
  function parseDur(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.round(v > 36000 ? v / 1000 : v);
    const parts = String(v || '').split(':').map(Number);
    if (!parts.length || parts.some((n) => !isFinite(n))) return 0;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }
  function fromDesktopTrack(t) {
    const out = convertDesktopTrack(t), at = t && (typeof t.addedAt === 'number' ? t.addedAt : t.track && t.track.addedAt);
    if (out && at > 0) out.addedAt = at;
    return out;
  }
  function convertDesktopTrack(t) {
    if (!t || typeof t !== 'object') return null;
    if (t.track && typeof t.track === 'object' && !t.title) t = t.track;
    const plat = String(t.platform || t.source || 'yt').toLowerCase();
    if (plat === 'local' || t.isLocal || t.filePath || t.path) return null; // local files stay on the PC
    const title = String(t.title || t.name || '').trim();
    if (!title) return null;
    const artist = String(t.artist || t.author || t.uploader || t.channel || '').trim().replace(/\s*-\s*Topic$/i, '');
    const duration = parseDur(t.duration);
    const thumb = t.thumbnail || t.cover || t.thumb || t.image || t.artwork || '';
    const url = String(t.url || t.webpage_url || t.permalink_url || '');
    if (/^https?:\/\/(www\.|m\.)?soundcloud\.com\//.test(url)) {
      return { id: url.replace(/^https?:\/\/(www\.|m\.)?/, ''), url, title, artist, duration, thumb, source: 'soundcloud' };
    }
    const vid = [t.videoId, t.id, (url.match(/[?&]v=([\w-]{11})/) || [])[1], (url.match(/youtu\.be\/([\w-]{11})/) || [])[1]]
      .find(isVideoId);
    if (vid && !plat.startsWith('s')) {
      return { id: 'yt:' + vid, url: 'https://music.youtube.com/watch?v=' + vid, title, artist, duration, thumb: thumb || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, source: 'youtube' };
    }
    const sp = [t.spotifyId, String(t.id || '').replace(/^sp_/i, '')].find((x) => /^[A-Za-z0-9]{22}$/.test(x || ''));
    if (sp) return { id: 'sp:' + sp, url: matchUrl(artist, title, duration), title, artist, duration, thumb, source: 'spotify' };
    // No usable link (e.g. a SoundCloud id without its page): find the song by name when it plays.
    return { id: 'm:' + (artist + '|' + title).toLowerCase(), url: matchUrl(artist, title, duration), title, artist, duration, thumb, source: 'youtube' };
  }
  function dedupeTracks(list) {
    const seen = new Set();
    return list.filter((t) => t && !seen.has(t.id) && seen.add(t.id));
  }
  function rankIndexFor(totalSec) { const min = totalSec / 60; let r = 0; RANKS.forEach((x, i) => { if (min >= x.at) r = i; }); return r; }
  function convertDesktopAccount(data, fileName) {
    const ls = (data && typeof data.localStorage === 'object' && data.localStorage) || {};
    const parse = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (_) { return null; } };
    const arr = (v) => (Array.isArray(v) ? v : []);
    const liked = dedupeTracks(arr(parse(ls.devsize_favorites)).map(fromDesktopTrack));
    const playlists = arr(parse(ls.devsize_playlists)).map((p) => ({
      id: uid(), name: String((p && (p.name || p.title)) || 'Playlist').slice(0, 60),
      tracks: dedupeTracks(arr(p && p.tracks).map(fromDesktopTrack)).map(slim), created: Date.now(), from: 'desktop'
    })).filter((p) => p.tracks.length);
    const history = dedupeTracks(arr(parse(ls.devsize_history)).map(fromDesktopTrack)).slice(0, 200).map(slim);
    const st = { total: 0, plays: 0, artists: {}, songs: {} };
    arr(data && data.indexedDB && data.indexedDB.stats).forEach((row) => {
      if (!row || typeof row.key !== 'string') return;
      const sec = Number(row.seconds != null ? row.seconds : row.value) || 0;
      if (row.key === 'total') st.total = sec;
      else if (row.key.startsWith('artist:')) st.artists[row.key.slice(7)] = sec;
      else if (row.key.startsWith('song:')) { const id = row.key.slice(5); const m = id.match(/^(?:(?:yt|youtube|ytmusic):)?([\w-]{11})$/); const k = m && isVideoId(m[1]) ? 'yt:' + m[1] : id; st.songs[k] = (st.songs[k] || 0) + sec; }
    });
    if (!st.total) st.total = parseInt(ls.soulleak_listen_seconds || '0', 10) || 0;
    st.plays = history.length;
    const topSec = (m) => Object.values(m).reduce((a, b) => Math.max(a, b), 0);
    const badges = [];
    if (topSec(st.artists) >= 10 * 3600) badges.push('parasocial');
    if (topSec(st.songs) >= 2 * 3600) badges.push('hyperfixated');
    if (st.total >= 100 * 3600) badges.push('terminally-online');
    const rank = rankIndexFor(st.total);
    const nick = String(ls.riff_user_nickname || '').trim();
    const name = (nick && nick !== 'User' ? nick : String(fileName || '').replace(/\.rfacc$/i, '')) || 'Desktop account';
    return {
      name: name.slice(0, 40),
      data: { liked: liked.map(slim), playlists, history, stats: st, progress: { rank, badges, ascended: rank >= LARPER }, albums: [], searches: [], trims: hooks.importTrims ? hooks.importTrims(parse(ls.riff_track_trims)) : {}, playback: hooks.importRecap ? hooks.importRecap(data && data.indexedDB && data.indexedDB.playback) : {} },
      avatar: /^data:image\//.test(ls.riff_user_avatar || '') && ls.riff_user_avatar.length < 400000 ? ls.riff_user_avatar : ''
    };
  }
  async function importRfacc(file) {
    if (!file) return;
    toast('Reading account…');
    try {
      const data = await decodeRfacc(await file.arrayBuffer());
      $('#toast').classList.remove('show');
      const conv = convertDesktopAccount(data, file.name);
      const a = addAccount(conv.name);
      if (conv.avatar) { a.avatar = conv.avatar; saveAccounts(); }
      Object.entries(conv.data).forEach(([k, v]) => store.set(k, v, a.id));
      const d = conv.data;
      offerSwitch(a, `Imported ${esc(a.name)}`,
        `${songs(d.liked.length)} liked · ${d.playlists.length} playlist${d.playlists.length === 1 ? '' : 's'} · ${hours(d.stats.total)} listened · ${esc(RANKS[d.progress.rank].title)}. Local files from your PC aren’t included.`);
    } catch (e) {
      toast(esc(e.message || 'Couldn’t import that file'));
    }
  }

  // ================================================================ library
  function renderLibrary() {
    const v = $('#view-library');
    v.innerHTML = `
      <div class="btn-row" style="margin:6px 0 12px"><button class="btn" id="new-pl">${icon('plus')} New playlist</button><button class="btn" id="sp-imp">${icon('download')} Import</button></div>
      <button class="lib-row" data-go="liked"><span class="glyph">${icon('heartFill')}</span><div><div class="t">Liked songs</div><div class="a">${songs(lib.liked.length)}</div></div></button>
      <button class="lib-row" data-go="history"><span class="glyph dim">${icon('clock')}</span><div><div class="t">Recently played</div><div class="a">${songs(lib.history.length)}</div></div></button>
      <button class="lib-row" data-go="page:downloads" data-title="Downloads"><span class="glyph dim">${icon('download')}</span><div><div class="t">Downloads</div><div class="a">${songs(hooks.downloadCount ? hooks.downloadCount() : 0)}</div></div></button>
      <button class="lib-row" data-go="page:phone" data-title="On this phone"><span class="glyph dim">${icon('note')}</span><div><div class="t">On this phone</div><div class="a">Music files you already have</div></div></button>
      ${lib.playlists.map((p) => `<button class="lib-row" data-go="pl:${esc(p.id)}">${p.tracks[0] ? img(p.cover || p.tracks[0].thumb, 'art', 160) : `<span class="glyph dim">${icon('list')}</span>`}<div><div class="t">${esc(p.name)}</div><div class="a">Playlist · ${songs(p.tracks.length)}</div></div></button>`).join('')}
      ${lib.albums.map((a, i) => `<button class="lib-row" data-go="al:${i}">${img(a.thumb, 'art', 160)}<div><div class="t">${esc(a.title)}</div><div class="a">${esc(a.artist || 'Saved')}</div></div></button>`).join('')}
      ${!lib.playlists.length && !lib.albums.length && !lib.liked.length ? `<div class="empty">${icon('library')}<b>Build your library</b>Like songs, make playlists, and save albums from search.</div>` : ''}`;
    $('#new-pl').addEventListener('click', () => promptPlaylist());
    $('#sp-imp').addEventListener('click', () => (hooks.openImport || openSpotifyImport)());
    bindGo(v);
  }

  // ================================================================ detail pages
  function detailHead(opts) {
    return `<div class="detail-head">
      ${opts.glyph ? `<div class="glyph-art">${icon(opts.glyph)}</div>` : img(opts.thumb, 'art', 544)}
      <div class="h1">${esc(opts.title)}</div>
      <div class="sub">${esc(opts.sub || '')}</div>
    </div>
    <div class="detail-actions">
      <button class="btn primary" data-act="play">${icon('play')} Play</button>
      <button class="btn" data-act="shuffle">${icon('shuffle')} Shuffle</button>
      ${opts.extra || ''}
    </div>`;
  }
  const selectBtn = (tracks) => (tracks.length ? `<button class="btn" data-act="select" aria-label="Select songs">${icon('select')}</button>` : '');
  function bindDetailActions(v, getTracks, from) {
    const sel = $('[data-act="select"]', v);
    if (sel) sel.addEventListener('click', () => hooks.startSelect && hooks.startSelect($('.rows[data-list]', v)));
    const p = $('[data-act="play"]', v), s = $('[data-act="shuffle"]', v);
    if (p) p.addEventListener('click', () => { const t = getTracks(); if (t.length) playList(t, 0, from, { shuffle: false }); });
    if (s) s.addEventListener('click', () => { const t = getTracks(); if (t.length) playList(t, 0, from, { shuffle: true, randomStart: true }); });
  }
  // ---- search inside a list, and its order. The order is only how this phone shows and plays it: nothing is moved.
  const SORTS = { manual: 'Playlist order', added: 'Date added', title: 'Song name', artist: 'Artist' };
  const collate = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const plain = (s) => String(s || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
  const bare = (s) => String(s || '').replace(/^[^\p{L}\p{N}]+/u, '') || String(s || '');
  function sortTracks(tracks, sort, newestFirst) {
    const by = sort && sort.by; if (!by || by === 'manual' || !SORTS[by]) return tracks;
    const pos = new Map(tracks.map((t, i) => [t, newestFirst ? -i : i])); // songs without a date: where they stand tells their age
    const name = (a, b) => collate.compare(bare(a.title), bare(b.title));
    const cmp = by === 'added' ? (a, b) => (a.addedAt || 0) - (b.addedAt || 0) || pos.get(a) - pos.get(b)
      : by === 'title' ? (a, b) => name(a, b) || collate.compare(bare(a.artist), bare(b.artist))
        : (a, b) => collate.compare(bare(a.artist), bare(b.artist)) || name(a, b) * (sort.desc ? -1 : 1);
    return tracks.slice().sort((a, b) => cmp(a, b) * (sort.desc ? -1 : 1));
  }
  const findTracks = (tracks, q) => { const w = plain(q).split(/\s+/).filter(Boolean); return w.length ? tracks.filter((t) => { const x = plain(t.title + ' ' + t.artist); return w.every((k) => x.includes(k)); }) : tracks; };
  const sortName = (s) => (!s || !SORTS[s.by] || s.by === 'manual' ? SORTS.manual : s.by === 'added' ? (s.desc ? 'Newest first' : 'Oldest first') : `${SORTS[s.by]} ${s.desc ? 'Z–A' : 'A–Z'}`);
  // o = { key, tracks(), from, ctx, getSort, setSort, newestFirst, place }
  function songList(d, v, o) {
    const box = $('.song-list', v);
    const ordered = () => sortTracks(o.tracks(), o.getSort && o.getSort(), o.newestFirst);
    const shown = () => findTracks(ordered(), d.find);
    box.innerHTML = `<div class="list-tools"><label class="find">${icon('search')}<input type="search" enterkeyhint="search" placeholder="Search in ${esc(o.place)}" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(d.find || '')}"></label>
      ${o.getSort ? `<button class="btn sm" data-act="sort">${icon('sort')}<span></span></button>` : ''}</div><div class="list-body"></div>`;
    const input = $('input', box), body = $('.list-body', box), sortBtn = $('[data-act="sort"]', box);
    const paint = () => {
      const list = shown();
      body.innerHTML = list.length ? trackRows(list, o.key, { from: o.from, ctx: o.ctx }) : `<div class="empty">${icon('search')}<b>No match for “${esc(d.find)}”</b>It searches song names and artists here.</div>`;
      if (lists[o.key]) lists[o.key].all = ordered();
      if (sortBtn) $('span', sortBtn).textContent = sortName(o.getSort());
    };
    d.paint = paint;
    input.addEventListener('input', () => { if (hooks.stopSelect) hooks.stopSelect(); d.find = input.value; paint(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    if (sortBtn) sortBtn.addEventListener('click', () => {
      const now = o.getSort() || { by: 'manual' };
      const ways = [['manual', false, SORTS.manual], ['added', true, 'Date added, newest first'], ['added', false, 'Date added, oldest first'], ['title', false, 'Song name, A–Z'], ['title', true, 'Song name, Z–A'], ['artist', false, 'Artist, A–Z'], ['artist', true, 'Artist, Z–A']];
      openSheet('<div class="sheet-title">Sort by</div>' + ways.map(([by, desc, n], i) => `<button class="menu-item" data-w="${i}">${icon(by === 'added' ? 'clock' : by === 'artist' ? 'user' : by === 'title' ? 'note' : 'list')}<span>${n}</span>${(now.by || 'manual') === by && !!now.desc === desc ? `<span style="margin-left:auto;color:var(--accent)">${icon('check')}</span>` : ''}</button>`).join(''), 'menu');
      $$('[data-w]', $('#sheet-body')).forEach((b) => b.addEventListener('click', () => { const [by, desc] = ways[b.dataset.w]; if (hooks.stopSelect) hooks.stopSelect(); o.setSort(by === 'manual' ? null : { by, desc }); closeSheet(); paint(); }));
    });
    paint();
    return shown;
  }
  function renderDetail(d, v) {
    if (d.type === 'liked') {
      v.innerHTML = detailHead({ glyph: 'heartFill', title: 'Liked songs', sub: songs(lib.liked.length), extra: selectBtn(lib.liked) }) +
        (lib.liked.length ? '<div class="song-list"></div>' : `<div class="empty">${icon('heart')}<b>No liked songs yet</b>Tap the heart on anything you love.</div>`);
      const shown = lib.liked.length ? songList(d, v, { key: 'liked', tracks: () => lib.liked, from: 'Liked songs', ctx: 'liked', newestFirst: true, place: 'liked songs', getSort: () => store.get('likedsort', null), setSort: (x) => store.set('likedsort', x) }) : () => [];
      bindDetailActions(v, shown, 'Liked songs');
    } else if (d.type === 'history') {
      v.innerHTML = detailHead({ glyph: 'clock', title: 'Recently played', sub: songs(lib.history.length), extra: lib.history.length ? `${selectBtn(lib.history)}<button class="btn" data-act="clear" aria-label="Clear">${icon('trash')}</button>` : '' }) +
        (lib.history.length ? '<div class="song-list"></div>' : `<div class="empty">${icon('clock')}<b>Nothing yet</b>Songs you play show up here.</div>`);
      const shown = lib.history.length ? songList(d, v, { key: 'history', tracks: () => lib.history, from: 'Recently played', place: 'recently played' }) : () => [];
      bindDetailActions(v, shown, 'Recently played');
      const c = $('[data-act="clear"]', v);
      if (c) c.addEventListener('click', () => { lib.history = []; saveLib('history'); showDetail(); toast('History cleared'); });
    } else if (d.type === 'local') {
      const p = lib.playlists.find((x) => x.id === d.id);
      if (!p) { v.innerHTML = '<div class="empty"><b>Playlist not found</b></div>'; return; }
      v.innerHTML = detailHead({ thumb: p.cover || (p.tracks[0] && p.tracks[0].thumb), glyph: p.tracks[0] ? null : 'list', title: p.name, sub: `Playlist · ${songs(p.tracks.length)}`, extra: `${selectBtn(p.tracks)}<button class="btn" data-act="plmenu" aria-label="More">${icon('more')}</button>` }) +
        (p.tracks.length ? '<div class="song-list"></div>' : `<div class="empty">${icon('note')}<b>Empty playlist</b>Add songs from any song’s menu.</div>`);
      const shown = p.tracks.length ? songList(d, v, { key: 'local:' + p.id, tracks: () => p.tracks, from: p.name, ctx: { playlist: p.id }, place: 'this playlist', getSort: () => p.sort, setSort: (x) => { if (x) p.sort = x; else delete p.sort; store.set('playlists', lib.playlists); } }) : () => [];
      bindDetailActions(v, shown, p.name);
      $('[data-act="plmenu"]', v).addEventListener('click', () => openPlaylistMenu(p));
    } else if (d.type === 'remote') {
      v.innerHTML = detailHead({ thumb: d.item && d.item.thumb, title: d.title, sub: d.item && d.item.artist || '', extra: `<button class="btn" data-act="save">${icon(lib.albums.some((a) => a.url === d.url) ? 'check' : 'plus')}</button>` }) + '<div id="remote-rows"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div><div id="remote-more"></div>';
      bindDetailActions(v, () => (d.tracks || []), d.title);
      $('[data-act="save"]', v).addEventListener('click', (e) => {
        const i = lib.albums.findIndex((a) => a.url === d.url);
        if (i >= 0) { lib.albums.splice(i, 1); toast('Removed from library'); }
        else { lib.albums.unshift({ url: d.url, title: d.title, artist: d.item && d.item.artist || '', thumb: (d.item && d.item.thumb) || (d.tracks && d.tracks[0] && d.tracks[0].thumb) || '' }); toast('Saved to library'); }
        saveLib('albums');
        e.currentTarget.innerHTML = icon(i >= 0 ? 'plus' : 'check');
      });
      loadRemote(d);
    } else if (d.type === 'mood') {
      v.innerHTML = `<div class="hero" style="margin-bottom:6px"><div class="kicker">Soul Search</div><div class="h1">${esc(d.q)}</div><div class="sub">The most-played community playlists and songs for this mood.</div></div>
        <div class="h2">Playlists</div><div id="mood-lists"><div class="rail">${'<div class="card"><div class="art skeleton" style="height:138px"></div></div>'.repeat(3)}</div></div>
        <div class="h2">Songs <button class="link" id="mood-play">Play all</button></div><div id="mood-songs"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>`;
      loadMood(d);
    } else if (hooks.detail[d.type]) {
      hooks.detail[d.type](d, v);
    }
  }
  async function loadRemote(d) {
    if (!d.tracks && /open\.spotify\.com/.test(d.url)) {
      const r = await spotifyList(d.url).catch((e) => { toast('Couldn’t open: ' + esc(e && e.message || '')); return null; });
      if (!r) { const box = $('#remote-rows'); if (box) box.innerHTML = '<div class="empty"><b>Couldn’t load this list</b></div>'; return; }
      d.tracks = r.tracks; d.next = null;
      d.item = Object.assign({ thumb: r.thumb, artist: r.artist }, d.item || {});
      setTimeout(fillCovers, 0);
    }
    if (!d.tracks) {
      const r = await Soul.playlist({ url: d.url }).catch((e) => { toast('Couldn’t open: ' + esc(e && e.message || '')); return null; });
      if (!r) { const box = $('#remote-rows'); if (box) box.innerHTML = '<div class="empty"><b>Couldn’t load this list</b></div>'; return; }
      d.tracks = (r.items || []).filter((x) => x.type === 'track');
      d.next = r.next;
      d.item = Object.assign({ thumb: r.thumb, artist: r.artist }, d.item || {});
    }
    if (nav.stack[nav.stack.length - 1] !== d) return;
    const box = $('#remote-rows');
    box.innerHTML = d.tracks.length ? trackRows(d.tracks, 'remote', { from: d.title, numbered: true }) : '<div class="empty"><b>This list is empty</b></div>';
    const sub = $('.detail-head .sub');
    if (sub) sub.textContent = [d.item && d.item.artist, d.tracks.length + (d.next ? '+' : '') + ' songs'].filter(Boolean).join(' · ');
    const more = $('#remote-more');
    if (d.next && more) {
      const ob = new IntersectionObserver(async (en) => {
        if (!en[0].isIntersecting || d.loading || !d.next) return;
        d.loading = true; more.innerHTML = '<div class="loader"><div class="spin"></div></div>';
        const r = await Soul.more({ token: d.next }).catch(() => null);
        d.loading = false;
        d.tracks = d.tracks.concat((r && r.items || []).filter((x) => x.type === 'track'));
        d.next = r && r.next;
        ob.disconnect();
        if (nav.stack[nav.stack.length - 1] === d) { const sc = $('#view-detail').scrollTop; loadRemote(d); $('#view-detail').scrollTop = sc; }
      }, { root: $('#view-detail'), rootMargin: '400px' });
      ob.observe(more);
    } else if (more) more.innerHTML = '';
  }
  async function loadMood(d) {
    // Community playlists from YouTube, SoundCloud and (when connected) Spotify, like desktop Soul Search.
    const [yt, sc, sp, songs] = await Promise.all([
      Soul.search({ query: d.q, source: 'ytplaylists' }).catch(() => null),
      Soul.search({ query: d.q, source: 'scplaylists' }).catch(() => null),
      spotifyPlaylists(d.q),
      Soul.search({ query: d.q, source: 'ytmusic' }).catch(() => null)
    ]);
    if (nav.stack[nav.stack.length - 1] !== d) return;
    const pick = (r) => (r && r.items || []).filter((x) => x.type === 'playlist');
    const groups = [pick(yt).slice(0, 8), pick(sc).map((x) => Object.assign(x, { source: 'soundcloud' })).slice(0, 6), sp.slice(0, 6)];
    const pls = [];
    for (let i = 0; pls.length < 18 && groups.some((g) => g.length > i); i++) groups.forEach((g) => { if (g[i]) pls.push(g[i]); });
    const trs = (songs && songs.items || []).filter((x) => x.type === 'track');
    $('#mood-lists').innerHTML = pls.length ? `<div class="rail">${cards(pls, { key: 'moodpl', sub: (it) => [{ youtube: 'YouTube', soundcloud: 'SoundCloud', spotify: 'Spotify' }[it.source] || '', it.count ? `${it.count} songs` : it.artist].filter(Boolean).join(' · ') })}</div>` : '<div class="sub">No playlists found.</div>';
    cardSets.moodpl = (i) => openRemote(pls[i]);
    $('#mood-songs').innerHTML = trs.length ? trackRows(trs, 'mood', { from: d.q }) : '<div class="sub">No songs found.</div>';
    $('#mood-play').addEventListener('click', () => playList(trs, 0, d.q));
  }

  // ================================================================ you
  let hellwakeBox = null;
  function renderYou() {
    const v = $('#view-you');
    const rp = rankProgress();
    const ta = top(stats.artists);
    const THEMES = [['midnight', '#9a6bff', '#6366f1'], ['lilac', '#a77dff', '#7b4ff0'], ['blurple', '#6874f5', '#4a55e0'], ['aurora', '#16d6a4', '#3f8fd0'], ['ocean', '#1e88e5', '#1557b0'], ['sunset', '#ff6b62', '#ff3d7f'], ['ember', '#ff5a1f', '#7a1d06'], ['chrome', '#d6dade', '#2d2d33'], ['ink', '#e9e3f2', '#6c6478']];
    v.innerHTML = `
      <div class="you-hero">
        <span class="em" id="you-emblem">${emblem(rp.cur.id)}</span>
        <div class="kicker" style="color:${rp.cur.accent};margin-top:10px">Rank ${rankNo(rp.i)} of ${RANKS.length}</div>
        <div class="rank-name">${esc(rp.cur.title)}</div>
        <div class="bar"><span style="width:${rp.pct}%"></span></div>
        <div class="rank-meta" style="margin-top:6px">${rp.nxt ? `${hours(rp.left)} of listening to ${esc(rp.nxt.title)}` : 'The pinnacle. Music is what feeds our Soul.'}</div>
      </div>
      <div class="stat-grid">
        <div class="stat"><b>${hours(stats.total)}</b><span>listened</span></div>
        <div class="stat"><b>${stats.plays}</b><span>plays</span></div>
        <div class="stat"><b style="font-size:15px;line-height:24px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ta ? ta.key : '—')}</b><span>top artist</span></div>
      </div>
      <div class="h2">Rank ladder</div>
      <div class="ladder">${RANKS.map((r, i) => `<div class="ladder-row${i > rp.i ? ' locked' : ''}${i === rp.i ? ' current' : ''}" data-rank="${r.id}"><span class="em">${emblem(r.id, i > rp.i)}</span><div class="grow"><div class="no">Rank ${rankNo(i)}</div><div class="nm" style="color:${i <= rp.i ? r.accent : 'inherit'}">${esc(r.title)}</div></div><div class="req">${r.at === 0 ? 'Start' : (r.at / 60) + ' h'}</div>${i <= rp.i && i >= LARPER ? `<button class="replay" data-replay="${r.id}">Replay</button>` : ''}</div>`).slice().reverse().join('')}</div>
      <div class="h2">Badges</div>
      <div class="badges">${BADGES.map((b) => { const best = b.best(); const pct = clamp(((best && best.sec) || 0) / b.goal * 100, 0, 100); const earned = progressFlags.badges.includes(b.id) || pct >= 100; return `<div class="badge${earned ? ' earned' : ''}"><div class="medal"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${b.icon}</svg></div><div class="nm">${esc(b.name)}</div><div class="need">${esc(b.need)}</div><div class="bar"><span style="width:${pct}%"></span></div></div>`; }).join('')}</div>
      <div class="h2">Accounts</div>
      <div class="settings cloud-card" id="cloud-card"></div>
      <div class="settings">
        ${accounts.map((a) => `<div class="set-row acc-row${a.id === activeAccount ? ' active' : ''}" data-acc="${esc(a.id)}" role="button">${a.avatar ? `<img class="acc-av" src="${esc(a.avatar)}" alt="">` : `<span class="acc-av">${esc((a.name || '?').trim().charAt(0).toUpperCase() || '?')}</span>`}<div class="grow"><div class="t">${esc(a.name)}${a.id === activeAccount ? ' <span class="pill">Active</span>' : ''}</div><div class="d">${esc(accountSummary(a.id))}</div></div><button class="icon-btn" data-accmore="${esc(a.id)}" aria-label="Account options">${icon('more')}</button></div>`).join('')}
        <button class="set-row" id="acc-add"><div class="grow"><div class="t">Add account</div><div class="d">Its own library, history, stats and rank</div></div>${icon('plus')}</button>
        <button class="set-row" id="acc-import"><div class="grow"><div class="t">Import desktop account</div><div class="d">A .rfacc file exported from Soulleak on PC</div></div>${icon('download')}</button>
        <input type="file" id="acc-file" hidden>
      </div>
      <div class="h2">Look</div>
      <div class="settings"><button class="set-row" data-go="page:look" data-title="Look"><div class="grow"><div class="t">Customize</div><div class="d">Your own color, wallpaper, lyrics style, custom CSS</div></div>${icon('edit')}</button><div class="swatches">${THEMES.map(([k, a, b]) => `<button class="swatch${settings.theme === k ? ' active' : ''}" data-theme="${k}" style="background:linear-gradient(135deg, ${a}, ${b})" aria-label="${k}"></button>`).join('')}</div></div>
      <div class="h2">Playback</div>
      <div class="settings">
        <button class="set-row" id="set-engine">${logo(engineOf(S.source))}<div class="grow"><div class="t">Search engine</div><div class="d">${engineOf(S.source).name}</div></div>${icon('next')}</button>
        <button class="set-row" id="set-autoplay"><div class="grow"><div class="t">Autoplay</div><div class="d">Keep playing similar songs when your queue ends</div></div><span class="switch${settings.autoplay ? ' on' : ''}"></span></button>
        <div class="set-row"><div class="grow"><div class="t">Crossfade</div><div class="d">The end of a song blends into the next one</div><input type="range" id="set-cf" min="0" max="12" step="1" value="${settings.crossfade || 0}" style="--p:${(settings.crossfade || 0) / 12 * 100}%"></div><span class="sub" id="cf-val">${settings.crossfade ? settings.crossfade + ' s' : 'Off'}</span></div>
        <button class="set-row" id="set-fx"><div class="grow"><div class="t">Audio effects</div><div class="d">${esc(fxLabel())}</div></div>${icon('sliders')}</button>
      </div>
      <div class="h2">Connections</div>
      <div class="settings">
        <button class="set-row" id="set-lt"><span class="acc-av">${icon('radio')}</span><div class="grow"><div class="t">Listen Together</div><div class="d">Hear the same song at the same moment as friends, on phone or PC</div></div>${icon('next')}</button>
        <button class="set-row" data-go="page:connections" data-title="Connections"><span class="acc-av">${icon('link')}</span><div class="grow"><div class="t">SoundCloud, Last.fm and more</div><div class="d">Connect accounts and bring your playlists over</div></div>${icon('next')}</button>
        <button class="set-row" id="set-spotify"><span class="acc-av" style="background:#1ed760;color:#04130a">${icon('note')}</span><div class="grow"><div class="t">Spotify</div><div class="d">${spConnected() ? 'Connected' + (spAuth.user ? ' as ' + esc(spAuth.user) : '') : 'Search Spotify and import playlists'}</div></div>${spConnected() ? icon('check') : icon('plus')}</button>
      </div>
      <div class="h2">App</div>
      <div class="settings">
        <button class="set-row" data-go="page:plugins" data-title="Plugins"><div class="grow"><div class="t">Plugins</div><div class="d">Small scripts that add to Soulleak</div></div>${icon('sparkles')}</button>
        <button class="set-row" id="set-update"><div class="grow"><div class="t">Check for updates</div><div class="d" id="up-version">${hooks.appVersion && hooks.appVersion() ? 'You have ' + esc(hooks.appVersion()) : 'See if there’s a newer version'}</div></div>${icon('download')}</button>
        <button class="set-row" id="set-lang"><div class="grow"><div class="t">Language</div><div class="d">${{ en: 'English', ru: 'Русский', uk: 'Українська' }[settings.lang || 'en']}</div></div>${icon('edit')}</button>
        <button class="set-row" id="set-pip"><div class="grow"><div class="t">Floating mini player</div><div class="d">A small window over your game or any other app</div></div>${icon('copy')}</button>
        <button class="set-row" id="set-quit"><div class="grow"><div class="t">Quit Soulleak</div><div class="d">The song winds down like a record stopping</div></div>${icon('moon')}</button>
      </div>
      <div class="h2">Your data</div>
      <div class="settings">
        <button class="set-row" id="set-export"><div class="grow"><div class="t">Copy backup</div><div class="d">Library, playlists, stats and ranks as text</div></div>${icon('copy')}</button>
        <button class="set-row" id="set-import"><div class="grow"><div class="t">Restore backup</div><div class="d">Paste a backup from this or another phone</div></div>${icon('download')}</button>
        <button class="set-row" id="set-clear"><div class="grow"><div class="t" style="color:var(--danger)">Clear listening history</div><div class="d">Stats and ranks are kept</div></div>${icon('trash')}</button>
      </div>
      <p class="about">Soulleak for Android ${NATIVE ? '' : '(browser preview)'}<br>Based on Soulleak by Ali Hayani Mounir and Riff by rootscripts.<br>Streams through NewPipeExtractor (GPLv3). Stats stay on this phone.</p>`;
    if (rp.cur.id === 'hellwake') { // the living badge moves into the new page instead of starting over
      if (!hellwakeBox) { hellwakeBox = document.createElement('span'); hellwakeBox.className = 'em is-hellwake'; }
      $('#you-emblem').replaceWith(hellwakeBox);
      if (!hellwakeBox.firstChild) window.SoulleakHellwake.hero(hellwakeBox);
    }
    $$('[data-replay]', v).forEach((b) => b.addEventListener('click', () => (b.dataset.replay === 'hellwake' ? window.SoulleakHellwakeRite.replay() : ascend(true))));
    $$('[data-theme]', v).forEach((b) => b.addEventListener('click', () => { if (settings.look) settings.look.accent = ''; setTheme(b.dataset.theme); $$('[data-theme]', v).forEach((x) => x.classList.toggle('active', x === b)); }));
    $('#set-autoplay').addEventListener('click', (e) => { settings.autoplay = !settings.autoplay; saveSettings(); e.currentTarget.querySelector('.switch').classList.toggle('on', settings.autoplay); call('setAutoplay', { enabled: settings.autoplay }); });
    $('#set-fx').addEventListener('click', openEffects);
    $('#set-engine').addEventListener('click', openEngines);
    if (hooks.cloudCard) hooks.cloudCard();
    $('#set-spotify').addEventListener('click', openSpotifySheet);
    bindGo(v);
    $('#set-lt').addEventListener('click', () => hooks.openTogether());
    $('#set-update').addEventListener('click', () => hooks.checkUpdate());
    $('#set-lang').addEventListener('click', () => hooks.openLanguage());
    $('#set-pip').addEventListener('click', () => hooks.pip());
    $('#set-quit').addEventListener('click', () => hooks.quit());
    $('#set-cf').addEventListener('input', (e) => { const n = Number(e.target.value); settings.crossfade = n; e.target.style.setProperty('--p', (n / 12 * 100) + '%'); $('#cf-val').textContent = n ? n + ' s' : 'Off'; saveSettings(); pushCrossfade(); });
    $$('[data-accmore]', v).forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); const a = accounts.find((x) => x.id === b.dataset.accmore); if (a) openAccountMenu(a); }));
    $$('.acc-row', v).forEach((r) => r.addEventListener('click', () => { const a = accounts.find((x) => x.id === r.dataset.acc); if (!a) return; if (a.id === activeAccount) openAccountMenu(a); else offerSwitch(a, `Switch to ${esc(a.name)}?`, esc(accountSummary(a.id))); }));
    $('#acc-add').addEventListener('click', () => promptAccountName());
    $('#acc-import').addEventListener('click', () => $('#acc-file').click());
    $('#acc-file').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; importRfacc(f); });
    $('#set-export').addEventListener('click', exportBackup);
    $('#set-import').addEventListener('click', importBackup);
    $('#set-clear').addEventListener('click', () => { lib.history = []; saveLib('history'); toast('History cleared'); });
  }
  const pushCrossfade = debounce(() => call('setCrossfade', { seconds: settings.crossfade || 0 }), 250);
  function setTheme(t) {
    settings.theme = t; saveSettings();
    if (t === 'midnight') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
    if (hooks.look) hooks.look();
  }

  const RENDER = { home: renderHome, search: renderSearch, library: renderLibrary, you: renderYou };

  // ================================================================ now playing
  const player = $('#player');
  function openPlayer() {
    if (!current() && !Q.restore) return;
    player.classList.add('open');
    player.setAttribute('aria-hidden', 'false');
    renderPlayer(true);
    startClock();
  }
  function closePlayer() {
    player.classList.remove('open');
    player.setAttribute('aria-hidden', 'true');
  }
  $('#mini').addEventListener('click', (e) => { if (e.target.isConnected && !e.target.closest('button')) openPlayer(); });
  $('#mini-play').addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); });
  $('#mini-like').addEventListener('click', (e) => { e.stopPropagation(); toggleLike(current() || (Q.restore && Q.restore.tracks[Q.restore.index])); });
  $('#player-close').innerHTML = icon('down');
  $('#player-more').innerHTML = icon('more');
  $('#player-close').addEventListener('click', closePlayer);
  $('#player-more').addEventListener('click', () => openTrackMenu(current(), { fromPlayer: true }));
  $('#btn-prev').innerHTML = icon('prev');
  $('#btn-next').innerHTML = icon('next');
  $('#btn-prev').addEventListener('click', () => { P.position = 0; P.at = performance.now(); call('previous'); });
  $('#btn-next').addEventListener('click', () => call('next'));
  $('#btn-play').addEventListener('click', togglePlay);
  $('#btn-shuffle').innerHTML = icon('shuffle');
  $('#btn-shuffle').addEventListener('click', toggleShuffle);
  $('#btn-repeat').addEventListener('click', cycleRepeat);
  $('#player-like').addEventListener('click', () => toggleLike(current()));
  $('#tool-lyrics').addEventListener('click', toggleLyrics);
  $('#tool-fx').addEventListener('click', openEffects);
  $('#tool-sleep').addEventListener('click', openSleep);
  $('#tool-queue').addEventListener('click', openQueue);

  // swipe the player down to close it
  (function swipe() {
    let y0 = null, dy = 0;
    const zone = (e) => e.target.closest('.player-top, .cover-wrap, .player-meta');
    player.addEventListener('touchstart', (e) => { if (!zone(e)) return; y0 = e.touches[0].clientY; dy = 0; }, { passive: true });
    player.addEventListener('touchmove', (e) => {
      if (y0 == null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      if (dy > 6) { player.classList.add('dragging'); player.style.transform = `translateY(${dy}px)`; }
    }, { passive: true });
    player.addEventListener('touchend', () => {
      if (y0 == null) return;
      player.classList.remove('dragging'); player.style.transform = '';
      if (dy > 120) closePlayer();
      y0 = null;
    });
  })();

  // A title too long for the player slides to its end and back, so all of it can be read.
  function fitSlide(el) {
    const s = el.firstElementChild; if (!s) return;
    const extra = s.scrollWidth - el.clientWidth;
    const on = el.clientWidth > 0 && extra > 1;
    el.classList.toggle('slides', on);
    if (on) { el.style.setProperty('--slide', `-${extra}px`); el.style.setProperty('--slide-t', `${Math.max(6, 4 + extra / 40).toFixed(1)}s`); }
  }
  const slideWatch = new ResizeObserver((list) => list.forEach((e) => fitSlide(e.target)));
  function slideText(el, text) {
    text = text || '';
    if (el.firstElementChild && el.textContent === text) return; // same song: don't jump back to the start
    const s = document.createElement('span'); s.textContent = text;
    el.classList.remove('slides'); el.replaceChildren(s);
    fitSlide(el); slideWatch.observe(el);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitSlide(el));
  }
  let lastCoverUrl = null;
  function renderPlayer(full) {
    const t = current() || (Q.restore && Q.restore.tracks[Q.restore.index]);
    const mini = $('#mini');
    if (!t) { mini.classList.add('hidden'); closePlayer(); return; }
    mini.classList.remove('hidden');
    const playing = P.playing;
    const playIcon = icon(playing ? 'pause' : 'play');
    if (full || $('#mini-title').textContent !== t.title) {
      const cover = art(t.thumb, 720);
      $('#mini-cover').src = art(t.thumb, 120);
      $('#mini-title').textContent = t.title || '';
      $('#mini-artist').textContent = t.artist || '';
      slideText($('#player-title'), t.title);
      slideText($('#player-artist'), t.artist);
      $('#player-from').textContent = Q.from || (t.autoplay ? 'Autoplay' : 'Your queue');
      if (cover !== lastCoverUrl) {
        lastCoverUrl = cover;
        $('#player-cover').src = cover;
        const glow = $('#player-glow');
        if (t.thumb) { glow.classList.add('art'); glow.style.backgroundImage = `url("${cover.replace(/"/g, '%22')}")`; }
        else { glow.classList.remove('art'); glow.style.backgroundImage = ''; }
      }
      $('#t-dur').textContent = fmt((P.duration || (t.duration || 0) * 1000) / 1000);
      if (player.classList.contains('lyrics-on')) loadLyrics();
    }
    $('#mini-play').innerHTML = playIcon;
    $('#btn-play').innerHTML = playIcon;
    player.classList.toggle('is-playing', playing);
    $('#cover-spinner').classList.toggle('hidden', !(P.buffering && playing));
    $('#btn-shuffle').classList.toggle('on', Q.shuffle);
    $('#btn-repeat').innerHTML = icon(P.repeat === 'one' ? 'repeat1' : 'repeat');
    $('#btn-repeat').classList.toggle('on', P.repeat !== 'off');
    $('#tool-sleep').classList.toggle('on', sleepUntil > Date.now());
    const fx = currentFx();
    $('#tool-fx').classList.toggle('on', fxOn(fx));
    $('#fx-tags').innerHTML = fxOn(fx) ? `<span>${esc(fxLabel(fx))}</span>${trims[t.id] ? '<span>Trimmed</span>' : ''}` : trims[t.id] ? '<span>Trimmed</span>' : '';
    refreshLikes();
    renderProgress();
  }
  function refreshLikes() {
    const t = current() || (Q.restore && Q.restore.tracks[Q.restore.index]);
    const on = !!t && isLiked(t.id);
    $('#player-like').innerHTML = icon(on ? 'heartFill' : 'heart');
    $('#player-like').classList.toggle('on', on);
    $('#mini-like').innerHTML = icon(on ? 'heartFill' : 'heart');
    $('#mini-like').classList.toggle('on', on);
  }
  let seeking = null;
  function renderProgress() {
    const dur = P.duration || ((current() && current().duration) || 0) * 1000;
    const pos = seeking != null ? seeking : livePos();
    const pct = dur ? clamp(pos / dur * 100, 0, 100) : 0;
    $('#mini-bar').style.width = pct + '%';
    if (!player.classList.contains('open')) return;
    $('#seek-fill').style.width = pct + '%';
    $('#seek-knob').style.left = pct + '%';
    $('#seek-buffer').style.width = (dur ? clamp(P.buffered / dur * 100, 0, 100) : 0) + '%';
    $('#t-pos').textContent = fmt(pos / 1000);
    $('#t-dur').textContent = fmt(dur / 1000);
    syncLyrics(pos);
  }
  let clockRunning = false;
  function startClock() {
    if (clockRunning) return;
    clockRunning = true;
    const step = () => {
      if (!player.classList.contains('open') || document.hidden) { clockRunning = false; return; }
      renderProgress();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && player.classList.contains('open')) startClock(); });
  (function seekBar() {
    const el = $('#seek');
    const posAt = (x) => { const r = $('.seek-track', el).getBoundingClientRect(); return clamp((x - r.left) / r.width, 0, 1); };
    el.addEventListener('pointerdown', (e) => {
      const dur = P.duration || ((current() && current().duration) || 0) * 1000;
      if (!dur) return;
      el.setPointerCapture(e.pointerId);
      el.classList.add('active');
      seeking = posAt(e.clientX) * dur;
      renderProgress();
      const move = (ev) => { seeking = posAt(ev.clientX) * dur; renderProgress(); };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.classList.remove('active');
        const ms = seeking; seeking = null;
        P.position = ms; P.at = performance.now();
        call('seek', { position: ms / 1000 });
        fire('seek');
        renderProgress();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up, { once: true });
      el.addEventListener('pointercancel', up, { once: true });
    });
  })();

  // ================================================================ lyrics (LRCLIB, same source as desktop)
  const lyricsState = { forId: null, lines: null, synced: false, active: -1 };
  const lyricsCache = new Map();
  function toggleLyrics() {
    const on = !player.classList.contains('lyrics-on');
    player.classList.toggle('lyrics-on', on);
    $('#lyrics').classList.toggle('hidden', !on);
    $('#tool-lyrics').classList.toggle('on', on);
    if (on) loadLyrics();
  }
  function cleanForLyrics(t) {
    let title = (t.title || '').replace(/\s*[([](official|lyric|lyrics|audio|video|visualizer|hd|4k|mv|music video|explicit|clean|remaster(ed)?)[^)\]]*[)\]]/gi, '')
      .replace(/\s*[([]?\s*(ft\.?|feat\.?|featuring)\s[^)\]]*[)\]]?/gi, '').trim();
    let artist = (t.artist || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
    const dash = title.match(/^(.+?)\s[-–—]\s(.+)$/);
    if (dash && (!artist || dash[1].toLowerCase().includes(artist.toLowerCase()) || artist.toLowerCase().includes(dash[1].toLowerCase()))) { artist = dash[1].trim(); title = dash[2].trim(); }
    return { title, artist };
  }
  function parseLrc(text) {
    const out = [];
    text.split(/\r?\n/).forEach((line) => {
      const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!tags.length) return;
      const words = line.replace(/\[[^\]]*\]/g, '').trim();
      tags.forEach((m) => out.push({ t: (Number(m[1]) * 60 + Number(m[2])) * 1000, text: words }));
    });
    return out.sort((a, b) => a.t - b.t);
  }
  async function fetchLyrics(t) {
    if (lyricsCache.has(t.id)) return lyricsCache.get(t.id);
    const c = cleanForLyrics(t);
    const base = 'https://lrclib.net/api';
    const get = async (u) => { try { const r = await fetch(u, { headers: { 'Lrclib-Client': 'Soulleak Android (https://github.com/AliHayani/soulleak)' } }); if (!r.ok) return null; return await r.json(); } catch (_) { return null; } };
    let hit = null;
    if (c.artist) hit = await get(`${base}/get?track_name=${encodeURIComponent(c.title)}&artist_name=${encodeURIComponent(c.artist)}${t.duration ? '&duration=' + Math.round(t.duration) : ''}`);
    if (!hit || (!hit.syncedLyrics && !hit.plainLyrics)) {
      const list = await get(`${base}/search?q=${encodeURIComponent((c.artist + ' ' + c.title).trim())}`);
      if (Array.isArray(list) && list.length) {
        const near = (x) => !t.duration || !x.duration || Math.abs(x.duration - t.duration) < 8;
        hit = list.find((x) => x.syncedLyrics && near(x)) || list.find((x) => x.syncedLyrics) || list.find((x) => x.plainLyrics) || null;
      }
    }
    const res = hit ? { synced: hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : null, plain: hit.plainLyrics || null, instrumental: !!hit.instrumental } : null;
    lyricsCache.set(t.id, res);
    return res;
  }
  async function loadLyrics() {
    const t = current();
    const box = $('#lyrics');
    if (!t) return;
    if (lyricsState.forId === t.id) return;
    lyricsState.forId = t.id; lyricsState.lines = null; lyricsState.active = -1;
    box.className = 'lyrics';
    box.innerHTML = '<div class="note"><div class="spin" style="margin:0 auto"></div></div>';
    const res = await fetchLyrics(t);
    if (!current() || current().id !== t.id) return;
    const rtl = (s) => /[\u0590-\u08FF]/.test(s || '');
    if (res && res.synced && res.synced.length) {
      lyricsState.lines = res.synced; lyricsState.synced = true;
      box.innerHTML = res.synced.map((l, i) => `<button class="lyric" data-l="${i}">${esc(l.text || '♪')}</button>`).join('');
      box.dir = rtl(res.synced.map((l) => l.text).join(' ')) ? 'rtl' : 'ltr';
      $$('.lyric', box).forEach((b) => b.addEventListener('click', () => { const ms = lyricsState.lines[Number(b.dataset.l)].t; P.position = ms; P.at = performance.now(); call('seek', { position: ms / 1000 }); }));
    } else if (res && res.plain) {
      lyricsState.lines = null; lyricsState.synced = false;
      box.classList.add('plain');
      box.dir = rtl(res.plain) ? 'rtl' : 'ltr';
      box.innerHTML = res.plain.split(/\r?\n/).map((l) => `<div class="lyric">${esc(l) || '&nbsp;'}</div>`).join('');
    } else {
      box.innerHTML = `<div class="note">${res && res.instrumental ? 'Instrumental — just vibe.' : 'No lyrics found for this one.'}</div>`;
    }
  }
  function syncLyrics(pos) {
    if (!lyricsState.synced || !lyricsState.lines || !player.classList.contains('lyrics-on')) return;
    const lines = lyricsState.lines;
    let i = -1;
    for (let k = 0; k < lines.length; k++) { if (lines[k].t <= pos + 250) i = k; else break; }
    if (i === lyricsState.active) return;
    lyricsState.active = i;
    const box = $('#lyrics');
    $$('.lyric', box).forEach((el, k) => { el.classList.toggle('on', k === i); el.classList.toggle('past', k < i); });
    const el = box.children[i];
    if (el) box.scrollTo({ top: el.offsetTop - box.clientHeight * 0.38, behavior: 'smooth' });
  }

  // ================================================================ sheets
  let sheetKind = null;
  const sheetOpen = () => $('#sheet').classList.contains('open');
  function openSheet(html, kind) {
    sheetKind = kind || 'menu';
    $('#sheet-body').innerHTML = html;
    $('#sheet-body').scrollTop = 0;
    $('#scrim').classList.add('open');
    $('#sheet').classList.add('open');
  }
  function closeSheet() {
    sheetKind = null;
    $('#scrim').classList.remove('open');
    $('#sheet').classList.remove('open');
    if (document.activeElement) document.activeElement.blur();
  }
  $('#scrim').addEventListener('click', closeSheet);
  (function sheetSwipe() {
    const sheet = $('#sheet');
    let y0 = null, dy = 0;
    sheet.addEventListener('touchstart', (e) => { if (e.target.closest('.eqb, input[type=range], textarea')) return; if ($('#sheet-body').scrollTop > 0 && !e.target.closest('.sheet-grip')) return; y0 = e.touches[0].clientY; dy = 0; }, { passive: true });
    sheet.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = e.touches[0].clientY - y0; if (dy > 0) { sheet.style.transition = 'none'; sheet.style.transform = `translateY(${dy}px)`; } }, { passive: true });
    sheet.addEventListener('touchend', () => { if (y0 == null) return; sheet.style.transition = ''; sheet.style.transform = ''; if (dy > 90) closeSheet(); y0 = null; });
  })();
  const item = (id, ic, label, cls) => `<button class="menu-item${cls ? ' ' + cls : ''}" data-mi="${id}">${icon(ic)}<span>${esc(label)}</span></button>`;
  function sheetTrack(t) { return `<div class="sheet-track">${img(t.thumb, 'art', 120)}<div style="min-width:0"><div class="t">${esc(t.title)}</div><div class="a">${esc(t.artist)}</div></div></div>`; }

  function openTrackMenu(t, ctx) {
    if (!t) return;
    ctx = ctx || {};
    const inPlaylist = ctx.list && ctx.list.ctx && ctx.list.ctx.playlist;
    const inQueue = ctx.list && ctx.list.ctx === 'queue';
    openSheet(sheetTrack(t) +
      (ctx.fromPlayer ? '' : item('next', 'playNext', 'Play next') + item('queue', 'addQueue', 'Add to queue')) +
      item('like', isLiked(t.id) ? 'heartFill' : 'heart', isLiked(t.id) ? 'Remove from Liked songs' : 'Add to Liked songs') +
      item('playlist', 'plus', 'Add to playlist') +
      (ctx.list && !inQueue ? item('select', 'select', 'Select songs') : '') +
      item('radio', 'radio', 'Start radio') +
      item('search', 'search', `More from ${t.artist || 'this artist'}`) +
      hooks.menu.map((m) => { const x = m(t, ctx); return x ? item(x.id, x.icon, x.label) : ''; }).join('') +
      (/^https?:/.test(t.url) ? item('copy', 'share', 'Copy link') : '') +
      (inPlaylist ? item('rmpl', 'trash', 'Remove from this playlist', 'danger') : '') +
      (inQueue ? item('rmq', 'x', 'Remove from queue', 'danger') : ''), 'menu');
    $$('[data-mi]', $('#sheet-body')).forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.mi;
      if (a === 'playlist') { openAddToPlaylist(t); return; }
      if (a === 'select') { closeSheet(); const key = Object.keys(lists).find((k) => lists[k] === ctx.list); hooks.startSelect($$('.view.active .rows[data-list]').find((r) => r.dataset.list === key), ctx.i); return; }
      const extra = hooks.menu.map((m) => m(t, ctx)).find((x) => x && x.id === a);
      if (extra) { closeSheet(); extra.run(); return; }
      closeSheet();
      if (a === 'next') playNext(t);
      else if (a === 'queue') addToQueue(t);
      else if (a === 'like') toggleLike(t);
      else if (a === 'radio') { settings.autoplay = true; saveSettings(); call('setAutoplay', { enabled: true }); playList([t], 0, `${t.title} radio`); toast('Radio: similar songs will follow'); }
      else if (a === 'search') { closePlayer(); searchFor(t.artist || t.title); }
      else if (a === 'copy') { copyText(t.url).then((ok) => toast(ok ? 'Link copied' : 'Couldn’t copy')); }
      else if (a === 'rmpl') { const p = lib.playlists.find((x) => x.id === inPlaylist); const at = p ? p.tracks.findIndex((x) => x.id === t.id) : -1; if (at >= 0) { p.tracks.splice(at, 1); saveLib('playlists'); const y = $('#view-detail').scrollTop; showDetail(); $('#view-detail').scrollTop = y; toast('Removed'); } }
      else if (a === 'rmq') removeFromQueue(ctx.list.queueOffset + ctx.i);
    }));
  }
  async function copyText(s) {
    try { await navigator.clipboard.writeText(s); return true; }
    catch (_) {
      const ta = document.createElement('textarea'); ta.value = s; document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (__) { ok = false; }
      ta.remove(); return ok;
    }
  }
  function openAddToPlaylist(t, done) {
    const list = Array.isArray(t) ? t : [t];
    openSheet(`<div class="sheet-title">${list.length > 1 ? `Add ${songs(list.length)} to…` : 'Add to playlist'}</div>` + item('new', 'plus', 'New playlist') +
      lib.playlists.map((p) => `<button class="menu-item" data-pl="${esc(p.id)}">${icon('list')}<span>${esc(p.name)}</span><span class="sub" style="margin-left:auto">${p.tracks.length}</span></button>`).join(''), 'menu');
    $('[data-mi="new"]', $('#sheet-body')).addEventListener('click', () => promptPlaylist(list, null, done));
    $$('[data-pl]', $('#sheet-body')).forEach((b) => b.addEventListener('click', () => {
      const p = lib.playlists.find((x) => x.id === b.dataset.pl);
      if (!p) return;
      const have = new Set(p.tracks.map((x) => x.id));
      const fresh = list.filter((x) => !have.has(x.id) && have.add(x.id));
      if (!fresh.length) toast('Already in ' + esc(p.name));
      else { p.tracks.unshift(...fresh.map(added)); saveLib('playlists'); toast(`${fresh.length > 1 ? songs(fresh.length) + ' added' : 'Added'} to ${esc(p.name)}${fresh.length < list.length ? `. ${list.length - fresh.length} already there` : ''}`); }
      closeSheet();
      if (done) done();
    }));
  }
  function promptPlaylist(withTrack, existing, done) {
    const first = withTrack ? [].concat(withTrack) : [];
    openSheet(`<div class="sheet-title">${existing ? 'Rename playlist' : 'New playlist'}</div>
      <form id="pl-form"><input class="field" id="pl-name" placeholder="Playlist name" maxlength="60" value="${esc(existing ? existing.name : '')}" autocomplete="off">
      <div class="btn-row" style="margin-top:14px;justify-content:flex-end"><button type="button" class="btn" id="pl-cancel">Cancel</button><button class="btn primary" type="submit">${existing ? 'Save' : 'Create'}</button></div></form>`, 'prompt');
    setTimeout(() => $('#pl-name').focus(), 300);
    $('#pl-cancel').addEventListener('click', closeSheet);
    $('#pl-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#pl-name').value.trim();
      if (!name) return;
      if (existing) { existing.name = name; }
      else { lib.playlists.unshift({ id: uid(), name, tracks: first.map(added), created: Date.now() }); }
      saveLib('playlists');
      closeSheet();
      if (done) done();
      toast(existing ? 'Renamed' : first.length ? `Added to ${esc(name)}` : `Created ${esc(name)}`);
      if (existing && nav.stack.length) { nav.stack[nav.stack.length - 1].title = name; showDetail(); }
      else if (!nav.stack.length && RENDER[nav.tab]) RENDER[nav.tab]();
    });
  }
  function openPlaylistMenu(p) {
    openSheet(`<div class="sheet-title">${esc(p.name)}</div>` + item('queue', 'addQueue', 'Add all to queue') + item('dlall', 'download', 'Download all') + item('merge', 'list', 'Merge with another playlist') + (p.mergedFrom ? item('unmerge', 'x', 'Split back into the originals') : '') + item('json', 'share', 'Export as JSON') + item('rename', 'edit', 'Rename') + item('delete', 'trash', 'Delete playlist', 'danger'), 'menu');
    $$('[data-mi]', $('#sheet-body')).forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.mi;
      if (a === 'rename') { promptPlaylist(null, p); return; }
      if (a === 'merge') { hooks.mergeSheet(p); return; }
      closeSheet();
      if (a === 'dlall') { hooks.downloadAll(p.tracks); return; }
      if (a === 'unmerge') { hooks.unmerge(p); return; }
      if (a === 'json') { hooks.exportJson([p], p.name); return; }
      if (a === 'queue') { if (Q.index < 0) playList(p.tracks, 0, p.name); else { queueSongs(p.tracks); toast('Added to queue'); } }
      else if (a === 'delete') { lib.playlists = lib.playlists.filter((x) => x.id !== p.id); saveLib('playlists'); goBack(); toast('Playlist deleted'); }
    }));
  }

  function openQueue() {
    const t = current();
    if (!t) { toast('Nothing playing'); return; }
    const upcoming = Q.tracks.slice(Q.index + 1);
    openSheet(`<div class="sheet-title">Up next</div>
      <div class="queue-now">${img(t.thumb, 'art', 120)}<div style="min-width:0;flex:1"><div class="t">${esc(t.title)}</div><div class="a">${esc(t.artist)}</div></div></div>
      <div class="q-label"><span>${Q.from ? 'Next from ' + esc(Q.from) : 'Next up'}</span>${upcoming.length ? '<button id="q-clear">Clear</button>' : ''}</div>
      ${upcoming.length ? trackRows(upcoming, 'queue', { ctx: 'queue' }) : `<div class="sub" style="padding:10px 0">${settings.autoplay ? 'Autoplay will pick similar songs.' : 'Your queue ends here.'}</div>`}`, 'queue');
    lists.queue.queueOffset = Q.index + 1;
    const c = $('#q-clear');
    if (c) c.addEventListener('click', () => { Q.tracks = Q.tracks.slice(0, Q.index + 1); if (Q.original) Q.original = Q.tracks.slice(); pushQueue(); });
  }

  // ---- effects (desktop presets, native ExoPlayer + Android audio effects)
  const PRESETS = {
    normal: { name: 'Normal', d: 'As released', speed: 1, pitch: 1, reverb: 0, bass: 0 },
    eightd: { name: '8D audio', d: 'Circles your head', speed: 1, pitch: 1, reverb: 0.2, bass: 0, spatial: 1 },
    slowed: { name: 'Slowed + reverb', d: 'Slower, deeper, roomy', speed: 0.85, pitch: 0.85, reverb: 0.45, bass: 0 },
    nightcore: { name: 'Nightcore', d: 'Faster and higher', speed: 1.25, pitch: 1.25, reverb: 0, bass: 0 },
    spedup: { name: 'Sped up', d: 'Faster, same key', speed: 1.18, pitch: 1, reverb: 0, bass: 0 },
    daycore: { name: 'Daycore', d: 'Slow and dreamy', speed: 0.78, pitch: 0.82, reverb: 0.25, bass: 0.2 },
    bass: { name: 'Bass boosted', d: 'Hits harder', speed: 1, pitch: 1, reverb: 0, bass: 0.85 }
  };
  const currentFx = () => { const t = current(); return (t && songFx[t.id]) || settings.fx; };
  const fxOn = (f) => f.preset !== 'normal' || f.bassEnhance > 0;
  function fxLabel(f) {
    f = f || settings.fx;
    if (f.bassEnhance > 0) { const l = fxLabel(Object.assign({}, f, { bassEnhance: 0 })); return f.preset === 'normal' ? 'Bass Enhance' : l + ' + bass'; }
    if (f.preset === 'custom') return 'Custom';
    const own = settings.presets.find((p) => p.id === f.preset);
    return own ? own.name : (PRESETS[f.preset] || PRESETS.normal).name;
  }
  const pushSongData = () => call('setSongData', { fx: songFx, trims });
  async function applyFx(silent) {
    const r = await call('setEffects', settings.fx);
    if (!silent && r && r.unsupported && r.unsupported.length) toast(`Your phone doesn't support ${r.unsupported.join(' and ')}`);
    renderPlayer(false);
  }
  let fxForSong = false;
  function openEffects(e, keep) {
    const t = current();
    if (!keep) fxForSong = !!(t && songFx[t.id]);
    if (!t) fxForSong = false;
    const f = fxForSong ? fxOf(songFx[t.id] || settings.fx) : settings.fx;
    const commit = () => {
      if (fxForSong) { songFx[t.id] = f; store.set('songfx', songFx); pushSongData(); renderPlayer(false); }
      else { settings.fx = f; saveSettings(); applyFx(); }
    };
    const pct = (v) => Math.round(v * 100) + '%';
    const x = (v) => Number(v).toFixed(2) + '×';
    const SL = [['bassEnhance', 'Bass Enhance', 0, 1, pct], ['speed', 'Speed', 0.5, 1.5, x], ['pitch', 'Pitch', 0.5, 1.5, x], ['reverb', 'Reverb', 0, 1, pct], ['bass', 'Bass boost', 0, 1, pct], ['spatial', '8D orbit', 0, 1, pct], ['echo', 'Echo', 0, 1, pct], ['distortion', 'Distortion', 0, 1, pct]];
    const all = Object.entries(PRESETS).map(([k, p]) => ({ id: k, name: p.name, d: p.d })).concat(settings.presets.map((p) => ({ id: p.id, name: p.name, d: 'Yours · hold to delete' })));
    const scroll = keep ? $('#sheet-body').scrollTop : 0;
    openSheet(`<div class="sheet-title">Audio effects</div>
      ${t ? `<div class="seg"><button data-seg="0" class="${fxForSong ? '' : 'on'}">All songs</button><button data-seg="1" class="${fxForSong ? 'on' : ''}">Only this song</button></div>` : ''}
      ${fxForSong && songFx[t.id] ? '<button class="link-btn" id="fx-unset" style="margin:0 0 12px">Remove this song’s own effects</button>' : ''}
      <div class="presets">${all.map((p) => `<button class="preset${f.preset === p.id ? ' active' : ''}" data-preset="${esc(p.id)}"><b>${esc(p.name)}</b><span>${esc(p.d)}</span></button>`).join('')}</div>
      <div class="btn-row" style="margin-top:12px"><button class="btn" id="fx-eq">${icon('sliders')} Equalizer</button><button class="btn" id="fx-save">${icon('plus')} Save as preset</button></div>
      ${SL.map(([k, label, min, max, show]) => `<div class="slider-row"><label>${label}<span id="fxv-${k}">${show(f[k])}</span></label><input type="range" id="fx-${k}" min="${min}" max="${max}" step="0.01" value="${f[k]}" style="--p:${(f[k] - min) / (max - min) * 100}%"></div>`).join('')}
      <div class="note-line">${fxForSong ? 'These play whenever this song does. Other songs keep their own.' : 'Effects apply to everything you play until you switch back to Normal. Bass Enhance stays on with any preset.'}</div>`, 'fx');
    $('#sheet-body').scrollTop = scroll;
    $$('[data-seg]').forEach((b) => b.addEventListener('click', () => { fxForSong = b.dataset.seg === '1'; openEffects(null, true); }));
    const un = $('#fx-unset');
    if (un) un.addEventListener('click', () => { delete songFx[t.id]; store.set('songfx', songFx); pushSongData(); fxForSong = false; openEffects(null, true); renderPlayer(false); });
    $$('[data-preset]', $('#sheet-body')).forEach((b) => {
      const own = settings.presets.find((p) => p.id === b.dataset.preset);
      let timer, held = false;
      b.addEventListener('click', () => {
        if (held) { held = false; return; }
        Object.assign(f, fxOf(own ? own.fx : PRESETS[b.dataset.preset]), { preset: b.dataset.preset, bassEnhance: f.bassEnhance }); // Bass Enhance stays, whatever the preset
        delete f.name; delete f.d;
        commit(); openEffects(null, true);
      });
      if (own) {
        b.addEventListener('pointerdown', () => { held = false; timer = setTimeout(() => { held = true; settings.presets = settings.presets.filter((p) => p !== own); if (settings.fx.preset === own.id) settings.fx.preset = 'custom'; saveSettings(); toast('Preset deleted'); openEffects(null, true); }, 700); });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => b.addEventListener(n, () => clearTimeout(timer)));
      }
    });
    const push = debounce(commit, 150);
    SL.forEach(([k, , , , show]) => {
      const inp = $('#fx-' + k);
      inp.addEventListener('input', () => {
        f[k] = Number(inp.value);
        if (k !== 'bassEnhance') f.preset = 'custom';
        inp.style.setProperty('--p', ((inp.value - inp.min) / (inp.max - inp.min) * 100) + '%');
        $('#fxv-' + k).textContent = show(inp.value);
        if (k !== 'bassEnhance') $$('[data-preset]', $('#sheet-body')).forEach((b) => b.classList.remove('active'));
        push();
      });
    });
    $('#fx-eq').addEventListener('click', () => openEq(f, commit));
    $('#fx-save').addEventListener('click', () => {
      openSheet(`<div class="sheet-title">Save as preset</div><form id="ps-form"><input class="field" id="ps-name" maxlength="24" placeholder="Preset name" autocomplete="off"><div class="btn-row" style="margin-top:14px;justify-content:flex-end"><button class="btn primary" type="submit">Save</button></div></form>`, 'prompt');
      setTimeout(() => $('#ps-name') && $('#ps-name').focus(), 300);
      $('#ps-form').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const name = $('#ps-name').value.trim();
        if (!name) return;
        const p = { id: 'my_' + uid(), name, fx: Object.assign(fxOf(f), { bassEnhance: 0 }) };
        settings.presets.push(p); saveSettings();
        f.preset = p.id; commit(); toast('Preset saved'); openEffects(null, true);
      });
    });
  }
  function openEq(f, commit) {
    const TEN = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
    const bar = (group, i, label) => `<div class="eqb" data-g="${group}" data-i="${i}"><b></b><div class="eqb-track"><i></i></div><span>${label}</span></div>`;
    openSheet(`<div class="sheet-title">Equalizer</div>
      <div class="q-label"><span>10 bands</span></div><div class="eqs">${TEN.map((l, i) => bar('eq10', i, l)).join('')}</div>
      <div class="q-label" style="margin-top:18px"><span>Bass, mids, treble</span></div><div class="eqs three">${['Bass', 'Mids', 'Treble'].map((l, i) => bar('eq3', i, l)).join('')}</div>
      <div class="btn-row" style="margin-top:16px;justify-content:space-between"><button class="btn" id="eq-reset">Flat</button><button class="btn primary" id="eq-back">Done</button></div>`, 'eq');
    const push = debounce(commit, 80);
    const draw = (el) => { const v = f[el.dataset.g][el.dataset.i]; $('b', el).textContent = (v > 0 ? '+' : '') + Math.round(v); const k = $('i', el); k.style.bottom = (v < 0 ? 50 + v / 24 * 100 : 50) + '%'; k.style.height = Math.max(1, Math.abs(v) / 24 * 100) + '%'; };
    $$('.eqb').forEach((el) => {
      draw(el);
      const track = $('.eqb-track', el);
      const set = (e) => { const r = track.getBoundingClientRect(); let v = clamp((0.5 - (e.clientY - r.top) / r.height) * 24, -12, 12); if (Math.abs(v) < 0.7) v = 0; f[el.dataset.g][el.dataset.i] = Math.round(v * 2) / 2; f.preset = 'custom'; draw(el); push(); };
      track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); set(e); track.onpointermove = set; });
      ['pointerup', 'pointercancel'].forEach((n) => track.addEventListener(n, () => { track.onpointermove = null; }));
    });
    $('#eq-reset').addEventListener('click', () => { f.eq3 = [0, 0, 0]; f.eq10 = FX_ZERO.eq10.slice(); $$('.eqb').forEach(draw); commit(); });
    $('#eq-back').addEventListener('click', () => { commit(); openEffects(null, true); });
  }

  // ---- sleep timer
  let sleepUntil = 0;
  function openSleep() {
    const left = sleepUntil > Date.now() ? Math.ceil((sleepUntil - Date.now()) / 60000) : 0;
    openSheet(`<div class="sheet-title">Sleep timer${left ? ` · ${left} min left` : ''}</div>` +
      [5, 15, 30, 45, 60, 90].map((m) => item('m' + m, 'moon', `${m} minutes`)).join('') + (left ? item('off', 'x', 'Turn off', 'danger') : ''), 'menu');
    $$('[data-mi]', $('#sheet-body')).forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.mi;
      const m = a === 'off' ? 0 : Number(a.slice(1));
      sleepUntil = m ? Date.now() + m * 60000 : 0;
      call('setSleepTimer', { minutes: m });
      closeSheet();
      toast(m ? `Music pauses in ${m} minutes` : 'Sleep timer off');
      renderPlayer(false);
    }));
  }

  // ---- backup
  function exportBackup() {
    const data = { app: 'soulleak-android', v: 1, at: new Date().toISOString(), liked: lib.liked, playlists: lib.playlists, albums: lib.albums, history: lib.history.slice(0, 100), stats, progress: progressFlags, settings, songfx: songFx, trims, playback: store.get('playback', {}) };
    copyText(JSON.stringify(data)).then((ok) => toast(ok ? 'Backup copied. Paste it somewhere safe.' : 'Couldn’t copy the backup'));
  }
  function importBackup() {
    openSheet(`<div class="sheet-title">Restore backup</div><textarea class="field" id="bk" placeholder="Paste your backup here"></textarea>
      <div class="note-line">Playlists and liked songs are merged. Stats keep whichever is higher.</div>
      <div class="btn-row" style="margin-top:14px;justify-content:flex-end"><button class="btn" id="bk-cancel">Cancel</button><button class="btn primary" id="bk-go">Restore</button></div>`, 'prompt');
    $('#bk-cancel').addEventListener('click', closeSheet);
    $('#bk-go').addEventListener('click', () => {
      let d;
      try { d = JSON.parse($('#bk').value); } catch (_) { toast('That doesn’t look like a backup'); return; }
      if (!d || d.app !== 'soulleak-android') { toast('That doesn’t look like a backup'); return; }
      const merge = (a, b, key) => { const seen = new Set(a.map((x) => x[key])); return a.concat((b || []).filter((x) => x && !seen.has(x[key]))); };
      lib.liked = merge(lib.liked, d.liked, 'id');
      lib.albums = merge(lib.albums, d.albums, 'url');
      lib.playlists = merge(lib.playlists, d.playlists, 'id');
      lib.history = merge(lib.history, d.history, 'id').slice(0, 200);
      ['liked', 'albums', 'playlists', 'history'].forEach(saveLib);
      if (d.stats && d.stats.total > stats.total) { Object.assign(stats, d.stats); store.set('stats', stats); }
      if (d.progress) { progressFlags.rank = Math.max(progressFlags.rank, d.progress.rank || 0); progressFlags.badges = Array.from(new Set(progressFlags.badges.concat(d.progress.badges || []))); progressFlags.ascended = progressFlags.ascended || !!d.progress.ascended; store.set('progress', progressFlags); }
      if (d.songfx) { songFx = Object.assign({}, d.songfx, songFx); store.set('songfx', songFx); }
      if (d.trims) { trims = Object.assign({}, d.trims, trims); store.set('trims', trims); }
      if (d.playback) { store.set('playback', Object.assign({}, d.playback, store.get('playback', {}))); if (hooks.reloadRecap) hooks.reloadRecap(); }
      pushSongData();
      closeSheet(); toast('Backup restored'); renderRankChip(); renderYou();
    });
  }

  // ================================================================ boot
  async function boot() {
    hydrate();
    setTheme(settings.theme || 'midnight');
    renderRankChip();
    showTab('home');

    // If the player service is already running (app reopened mid-song), adopt its queue;
    // otherwise show the last session's queue, ready to resume on Play.
    const s = await Soul.getState().catch(() => null);
    if (s && s.length > 0 && s.queue) {
      Q.tracks = s.queue; applyState(s);
      const saved = store.get('queue', null);
      if (saved && saved.from) Q.from = saved.from;
      lastHistoryId = current() && current().id;
      renderPlayer(true);
    } else {
      const saved = store.get('queue', null);
      if (saved && saved.tracks && saved.tracks.length && saved.index >= 0) {
        Q.restore = { tracks: saved.tracks, index: clamp(saved.index, 0, saved.tracks.length - 1), position: saved.position || 0 };
        Q.from = saved.from || '';
        P.position = (saved.position || 0) * 1000;
        P.duration = (Q.restore.tracks[Q.restore.index].duration || 0) * 1000;
        renderPlayer(true);
      }
    }
    if (!settings.autoplay) call('setAutoplay', { enabled: false });
    // If Android closed Soulleak while you were signing in to Spotify, the return link arrives at launch.
    if (AppPlugin && AppPlugin.getLaunchUrl) {
      AppPlugin.getLaunchUrl().then((r) => { if (r && r.url && r.url.startsWith(SPOTIFY_REDIRECT) && raw.get('sl_spotify_pending', null)) spotifyCallback(r.url); }).catch(() => {});
    }
    if (fxOn(settings.fx)) applyFx(true);
    if (Object.keys(songFx).length || Object.keys(trims).length) pushSongData();
    if (settings.crossfade) call('setCrossfade', { seconds: settings.crossfade });
    markPlayingRows();
    setTimeout(fillCovers, 1500);
  }
  function playInserted(t) {
    if (!Q.tracks.length || Q.index < 0) return playList([t], 0, 'Listen Together');
    let i = Q.tracks.findIndex((x) => x.id === t.id);
    if (i < 0) { i = Q.index + 1; Q.tracks.splice(i, 0, Object.assign({}, t)); }
    Q.index = i;
    onTrackChanged();
    P.buffering = true; P.playing = true;
    return call('setQueue', { tracks: Q.tracks, index: i, play: true });
  }
  window.SL = {
    Soul, Cap, NATIVE, $, $$, esc, icon, clamp, debounce, uid, fmt, hours, songs, art, img, slim, toast, raw, store, lib, saveLib, settings, saveSettings, stats,
    LARPER, ceremonyBusy, checkHellwake, activeAccount, hooks, call, current, livePos, P, Q, playList, playInserted, addToQueue, togglePlay, trackRows, lists, detailHead, bindDetailActions, pushDetail, showDetail, goBack, showTab, nav,
    openSheet, closeSheet, item, copyText, openPlayer, closePlayer, openTrackMenu, renderYou, renderLibrary, renderPlayer, renderHome, fetchLyrics, matchUrl, fromDesktopTrack, spotifyList, parseSpotifyLink,
    spConnected, spGet, spTrack, openSpotifySheet, toggleLike, ACCOUNT_KEYS, RANKS, addAccount, saveAccounts, currentAccount, runSearch, S, isVideoId, fillCovers, queueSongs, openAddToPlaylist, added, searchFor, sortTracks, findTracks, activeAccountId: () => activeAccount, accounts: () => accounts, switchAccount, progress: progressFlags, rankIndexFor, renderRankChip, isLiked, refreshLikes, sheetOpen, slimAt: (t) => Object.assign(slim(t), t.at ? { at: t.at } : {}),
    muteClick() { suppressClick = true; setTimeout(() => { suppressClick = false; }, 350); },
    replaceTrims(o) { trims = o; store.set('trims', trims); pushSongData(); },
    trims: () => trims, setTrim(id, v) { if (v) trims[id] = v; else delete trims[id]; store.set('trims', trims); if (hooks.libChanged) hooks.libChanged('trims'); pushSongData(); renderPlayer(false); }
  };
  window.addEventListener('load', () => boot());
})();

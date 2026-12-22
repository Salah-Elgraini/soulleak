// Connections, like Settings > Integrations on desktop: Last.fm scrobbling, your SoundCloud profile, and imports from
// every platform. (Spotify's sign-in is in app.js; Discord status needs the Discord app on a PC.)
(function () {
  'use strict';
  const SL = window.SL;
  const { $, $$, esc, icon, toast, raw, hooks, songs, Soul, openSheet, closeSheet } = SL;
  const { importLink, addPlaylist, match } = hooks.imports;

  // ---------------------------------------------------------------- Last.fm
  // The same Last.fm app the desktop version uses.
  const LFM = { key: '4b4f73bda181868353f9b438604adf52', secret: '716cc0a784bb62835de5bd674e65eb57', url: 'https://ws.audioscrobbler.com/2.0/' };
  const fm = Object.assign({ sk: '', user: '', on: true, token: '', tokenAt: 0, waiting: [] }, raw.get('sl_lastfm', {}));
  const saveFm = () => raw.set('sl_lastfm', fm);
  function md5(str) {
    const b = new TextEncoder().encode(str), n = b.length, w = new Int32Array(((n + 8 >> 6) + 1) * 16);
    for (let i = 0; i < n; i++) w[i >> 2] |= b[i] << (i % 4 * 8);
    w[n >> 2] |= 0x80 << (n % 4 * 8); w[w.length - 2] = n * 8;
    const R = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21], K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0);
    let A = 0x67452301, B = 0xefcdab89 | 0, C = 0x98badcfe | 0, D = 0x10325476;
    for (let o = 0; o < w.length; o += 16) {
      let a = A, c = C, d = D, x = B;
      for (let i = 0; i < 64; i++) {
        const r = i >> 4;
        const f = r === 0 ? (x & c) | (~x & d) : r === 1 ? (d & x) | (~d & c) : r === 2 ? x ^ c ^ d : c ^ (x | ~d);
        const g = r === 0 ? i : r === 1 ? (5 * i + 1) % 16 : r === 2 ? (3 * i + 5) % 16 : 7 * i % 16;
        const t = (a + f + K[i] + w[o + g]) | 0, k = R[r * 4 + i % 4];
        a = d; d = c; c = x; x = (x + (t << k | t >>> 32 - k)) | 0;
      }
      A = A + a | 0; B = B + x | 0; C = C + c | 0; D = D + d | 0;
    }
    return [A, B, C, D].map((v) => [0, 8, 16, 24].map((k) => (v >>> k & 255).toString(16).padStart(2, '0')).join('')).join('');
  }
  async function lastfm(params, post) {
    const p = Object.assign({ api_key: LFM.key }, params);
    p.api_sig = md5(Object.keys(p).sort().map((k) => k + p[k]).join('') + LFM.secret);
    p.format = 'json';
    const q = new URLSearchParams(p).toString();
    const r = await fetch(post ? LFM.url : LFM.url + '?' + q, post ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: q } : {});
    const j = await r.json();
    if (j && j.error) { const e = new Error(j.message || 'Last.fm refused that'); e.code = j.error; throw e; }
    return j;
  }
  const NOISE = /\s*[([]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|lyrics?|audio|hd|hq|4k|remastered|explicit|clean|visualizer|mv|clip\s*officiel|slowed(?:\s*\+\s*reverb)?|sped\s*up|nightcore)\s*[)\]]/gi;
  function meta(t) {
    let title = String(t.title || '').replace(NOISE, '').trim(), artist = String(t.artist || '').replace(/VEVO$/i, '').replace(/\s*-\s*Topic$/i, '').trim();
    if (title.includes(' - ')) {
      const [l, ...r] = title.split(' - '), left = l.trim(), right = r.join(' - ').trim();
      if (left && right && !artist.toLowerCase().includes(left.toLowerCase())) { artist = left; title = right; }
    }
    return { artist: artist.split(/,|;|&| feat\.? | ft\.? /i)[0].trim(), track: title };
  }
  let lp = null;
  hooks.listen.push((ms, t, pos) => {
    if (!fm.on || !fm.sk || !t) return;
    const at = (pos || 0) / 1000;
    if (!lp || lp.id !== t.id || (lp.done && at < 3 && lp.sec > 25)) lp = { id: t.id, sec: 0, start: Math.floor(Date.now() / 1000), done: false, said: false };
    lp.sec += ms / 1000;
    const m = meta(t), dur = Math.round((SL.P.duration || 0) / 1000) || t.duration || 0;
    if (!m.artist || !m.track) return;
    const len = dur > 0 ? { duration: String(dur) } : {};
    if (!lp.said && lp.sec >= 1) { lp.said = true; lastfm(Object.assign({ method: 'track.updateNowPlaying', sk: fm.sk }, m, len), true).catch(lost); }
    if (lp.done || (dur && dur < 25)) return;
    if (lp.sec >= Math.min(240, Math.max(25, (dur || 180) * 0.5))) { // half the song, or 4 minutes: Last.fm's own rule
      lp.done = true;
      fm.waiting.push(Object.assign({ timestamp: String(lp.start) }, m, len)); if (fm.waiting.length > 200) fm.waiting.shift();
      saveFm(); sendPlays();
    }
  });
  function lost(e) { if (e && e.code === 9) { fm.sk = ''; saveFm(); refresh(); toast('Last.fm signed you out. Connect it again.'); } }
  let sending = false;
  async function sendPlays() { // plays from offline wait here
    if (sending || !fm.sk || !fm.waiting.length) return;
    sending = true;
    try {
      while (fm.waiting.length) {
        const some = fm.waiting.slice(0, 20), p = { method: 'track.scrobble', sk: fm.sk };
        some.forEach((x, i) => Object.entries(x).forEach(([k, v]) => { p[`${k}[${i}]`] = v; }));
        try { await lastfm(p, true); } catch (e) { if (!e.code || [8, 9, 11, 16, 29].includes(e.code)) throw e; } // anything else won't work later either
        fm.waiting.splice(0, some.length); saveFm();
      }
    } catch (e) { lost(e); } finally { sending = false; }
  }
  window.addEventListener('online', sendPlays);
  async function connectFm() {
    try {
      const r = await lastfm({ method: 'auth.getToken' });
      fm.token = r.token; fm.tokenAt = Date.now(); saveFm(); refresh();
      toast('Allow Soulleak on the Last.fm page, then come back here');
      window.location.href = `https://www.last.fm/api/auth/?api_key=${LFM.key}&token=${encodeURIComponent(r.token)}`;
    } catch (e) { toast('Couldn’t reach Last.fm: ' + esc(e.message)); }
  }
  async function finishFm(say) {
    if (!fm.token || fm.sk) return;
    if (Date.now() - fm.tokenAt > 55 * 60000) { fm.token = ''; saveFm(); refresh(); return; }
    try {
      const r = await lastfm({ method: 'auth.getSession', token: fm.token });
      fm.sk = r.session.key; fm.user = r.session.name; fm.token = ''; fm.on = true; saveFm(); refresh();
      toast('Connected to Last.fm as ' + esc(fm.user));
    } catch (e) { if (say) toast(e.code === 14 ? 'Last.fm hasn’t got your OK yet. Press “Yes, allow access” there.' : esc(e.message)); }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && fm.token) setTimeout(() => finishFm(false), 600); });

  // ---------------------------------------------------------------- SoundCloud profile
  let sc = raw.get('sl_soundcloud', null); // { id, name, url, avatar }
  const bigArt = (u) => String(u || '').replace(/-large\./, '-t500x500.');
  async function scGet(path) {
    for (const fresh of [false, true]) {
      const { id } = await Soul.soundcloudKey({ fresh });
      const url = path.startsWith('http') ? path : 'https://api-v2.soundcloud.com' + path;
      const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'client_id=' + id);
      if ((r.status === 401 || r.status === 403) && !fresh) continue;
      if (r.status === 404) throw new Error('SoundCloud couldn’t find that. Is it public?');
      if (!r.ok) throw new Error(`SoundCloud returned ${r.status}`);
      return r.json();
    }
  }
  async function scAll(path, max) {
    let next = path, all = [];
    while (next && all.length < max) { const j = await scGet(next); all = all.concat(j.collection || []); next = j.next_href; }
    return all;
  }
  const scUser = (u) => ({ id: u.id, name: u.username, url: u.permalink_url, avatar: bigArt(u.avatar_url) });
  async function scResolve(text) {
    text = String(text || '').trim().replace(/^@/, '');
    let url = (text.match(/https?:\/\/\S+/) || [])[0] || 'https://soundcloud.com/' + text.replace(/^(?:www\.|m\.)?soundcloud\.com\//, '');
    if (/on\.soundcloud\.com|soundcloud\.app\.goo/.test(url)) { const r = await fetch(url); url = r.url && r.url !== url ? r.url : ((await r.text()).match(/https:\/\/soundcloud\.com\/[\w-]+/) || [url])[0]; }
    url = url.replace(/[?#].*$/, '').replace(/^(https:\/\/)(?:www\.|m\.)?soundcloud\.com\/([^/]+).*$/, '$1soundcloud.com/$2');
    const u = await scGet('/resolve?url=' + encodeURIComponent(url));
    if (!u || u.kind !== 'user') throw new Error('That isn’t a SoundCloud profile');
    return scUser(u);
  }
  const scTrack = (t) => (t && t.permalink_url && t.title ? { type: 'track', id: t.permalink_url.replace(/^https?:\/\/(www\.|m\.)?/, ''), url: t.permalink_url, title: t.title, artist: (t.user && t.user.username) || '', duration: Math.round((t.full_duration || t.duration || 0) / 1000), thumb: bigArt(t.artwork_url || (t.user && t.user.avatar_url)), source: 'soundcloud' } : null);
  async function scLikes(u) {
    const l = await scAll(`/users/${u.id}/likes?limit=200`, 5000);
    return { title: `${u.name} - Likes`, thumb: u.avatar, tracks: l.map((x) => scTrack(x && x.track)).filter(Boolean) };
  }

  // ---------------------------------------------------------------- Yandex Music
  async function yandex(link) {
    const get = async (path, body) => {
      const r = await fetch('https://api.music.yandex.net' + path, { method: body ? 'POST' : 'GET', headers: Object.assign({ 'X-Yandex-Music-Client': 'YandexMusicAndroid/24023231', Accept: 'application/json' }, body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), body });
      if (r.status === 401 || r.status === 403) throw new Error('That Yandex Music playlist is private');
      if (r.status === 404) throw new Error('Yandex Music couldn’t find that. Is it public?');
      if (!r.ok) throw new Error(`Yandex Music returned ${r.status}`);
      return (await r.json()).result;
    };
    const byIds = async (ids) => { let out = []; for (let i = 0; i < ids.length; i += 100) out = out.concat(await get('/tracks', new URLSearchParams({ 'track-ids': ids.slice(i, i + 100).join(',') }).toString()) || []); return out; };
    const pic = (u) => (u && typeof u === 'string' ? (/^https?:/.test(u) ? u : 'https://' + u).replace('%%', '400x400') : '');
    const song = (t, al) => {
      if (!t || !t.title) return null;
      const v = t.version && !t.title.toLowerCase().includes(t.version.toLowerCase()) ? ` (${t.version})` : '', a = (t.albums && t.albums[0]) || al || {};
      return match({ title: t.title + v, artist: (t.artists || []).map((x) => x.name).filter(Boolean).join(', '), duration: (t.durationMs || 0) / 1000, thumb: pic(t.ogImage || t.coverUri || a.coverUri) });
    };
    let m = link.match(/users\/([^/?#]+)\/playlists\/(\d+)/i), path = m && `/users/${m[1]}/playlists/${m[2]}`;
    if (!path) { m = link.match(/playlists\/((?:lk\.)?[a-f0-9-]{8,})/i); path = m && `/playlist/${m[1]}`; }
    if (path) {
      const r = await get(path), items = r.tracks || [];
      const missing = items.filter((x) => x && !x.track && !x.title && x.id != null).map((x) => (x.albumId != null ? `${x.id}:${x.albumId}` : String(x.id)));
      const found = new Map((missing.length ? await byIds(missing) : []).map((t) => [String(t.id), t]));
      return { title: r.title || 'Yandex Music playlist', thumb: pic(r.ogImage || (r.cover && r.cover.uri)), tracks: items.map((x) => song(x && (x.track || (x.title ? x : found.get(String(x.id)))))).filter(Boolean) };
    }
    m = link.match(/track\/(\d+)/i);
    if (m) { const al = (link.match(/album\/(\d+)/i) || [])[1], l = (await byIds([al ? `${m[1]}:${al}` : m[1]])).map((t) => song(t)).filter(Boolean); return { title: l[0] ? l[0].title : 'Yandex Music', tracks: l }; }
    m = link.match(/album\/(\d+)/i);
    if (m) { const r = await get(`/albums/${m[1]}/with-tracks`); return { title: r.title, thumb: pic(r.ogImage || r.coverUri), tracks: [].concat(...(r.volumes || [])).map((t) => song(t, r)).filter(Boolean) }; }
    throw new Error('That isn’t a Yandex Music playlist, album or song link');
  }
  hooks.linkImport = (link) => {
    if (/music\.yandex\./.test(link)) return yandex(link);
    if (/soundcloud\.com\/[^/?#]+\/likes/.test(link)) return scResolve(link).then(scLikes);
    return null;
  };

  // ---------------------------------------------------------------- the page
  const PLATFORMS = [
    ['Spotify', '#1ed760', 'Paste a Spotify playlist or album link'], ['SoundCloud', '#ff5500', 'Paste a SoundCloud playlist, likes or song link'],
    ['YouTube Music', '#ff0033', 'Paste a YouTube Music playlist link'], ['YouTube', '#ff0033', 'Paste a YouTube playlist link'],
    ['Apple Music', '#fa243c', 'Paste an Apple Music playlist or album link'], ['Deezer', '#a238ff', 'Paste a Deezer playlist or album link'],
    ['Yandex Music', '#ffcc00', 'Paste a Yandex Music playlist, album or song link']
  ];
  const dot = (c, t) => `<span class="acc-av conn" style="background:${c}">${t}</span>`;
  const onPage = () => { const d = SL.nav.stack[SL.nav.stack.length - 1]; return d && (d.type === 'connections' || d.type === 'soundcloud') ? d : null; };
  function refresh() { if (onPage()) { const v = $('#view-detail'), y = v.scrollTop; SL.showDetail(); v.scrollTop = y; } }
  hooks.detail.connections = (d, v) => {
    const sp = SL.spConnected();
    v.innerHTML = `<div class="h2" style="margin-top:8px">Your accounts</div><div class="settings">
      <button class="set-row" id="cn-fm">${dot('#d51007', 'fm')}<div class="grow"><div class="t">Last.fm</div><div class="d">${fm.sk ? (fm.on ? 'Scrobbling as ' : 'Paused, ') + esc(fm.user) : fm.token ? 'Tap here once you’ve allowed it on Last.fm' : 'Save every song you play to your Last.fm profile'}</div></div>${fm.sk ? `<span class="switch${fm.on ? ' on' : ''}"></span>` : `<span class="btn sm">${fm.token ? 'Finish' : 'Connect'}</span>`}</button>
      ${fm.sk ? `<button class="set-row" id="cn-fmout"><div class="grow"><div class="t" style="color:var(--danger)">Disconnect Last.fm</div></div></button>` : ''}
      <button class="set-row" id="cn-sc">${sc && sc.avatar ? `<img class="acc-av" src="${esc(sc.avatar)}" alt="">` : dot('#ff5500', 'SC')}<div class="grow"><div class="t">SoundCloud</div><div class="d">${sc ? esc(sc.name) + ' · likes and playlists' : 'Add your profile to bring over its likes and playlists'}</div></div>${sc ? icon('next') : '<span class="btn sm">Connect</span>'}</button>
      <button class="set-row" id="cn-sp">${dot('#1ed760', 'SP')}<div class="grow"><div class="t">Spotify</div><div class="d">${sp ? 'Connected' : 'Spotify search, Liked Songs and full playlists'}</div></div>${sp ? icon('next') : '<span class="btn sm">Connect</span>'}</button>
    </div>
    <div class="h2">Bring playlists over</div><div class="settings">
      ${PLATFORMS.map(([n, c], i) => `<button class="set-row" data-im="${i}">${dot(c, n.split(' ').map((w) => w[0]).join(''))}<div class="grow"><div class="t">${n}</div></div><span class="btn sm">Import</span></button>`).join('')}
      <button class="set-row" id="cn-json">${dot('#4a4656', '{ }')}<div class="grow"><div class="t">Playlist file</div><div class="d">A .json file exported from Soulleak</div></div><span class="btn sm">Import</span></button>
    </div><p class="about">Discord status only works on PC: it needs the Discord desktop app.</p>`;
    $('#cn-fm').addEventListener('click', () => { if (fm.sk) { fm.on = !fm.on; saveFm(); refresh(); } else if (fm.token) finishFm(true); else connectFm(); });
    const out = $('#cn-fmout'); if (out) out.addEventListener('click', () => { fm.sk = fm.user = fm.token = ''; fm.waiting = []; saveFm(); refresh(); toast('Last.fm disconnected'); });
    $('#cn-sc').addEventListener('click', () => (sc ? SL.pushDetail({ type: 'soundcloud', title: 'SoundCloud' }) : askSc()));
    $('#cn-sp').addEventListener('click', SL.openSpotifySheet);
    $$('[data-im]', v).forEach((b) => b.addEventListener('click', () => { const [n, , h] = PLATFORMS[b.dataset.im]; hooks.openImport(n, h); }));
    $('#cn-json').addEventListener('click', () => { hooks.openImport(); hooks.importJson(); });
  };
  function askSc() {
    openSheet(`<div class="sheet-title">Your SoundCloud profile</div><form id="sc-form"><input class="field" id="sc-in" placeholder="Profile link or username" autocomplete="off" autocapitalize="off" spellcheck="false">
      <div class="note-line">In the SoundCloud app: your profile → Share → Copy link. Soulleak sees what’s public there: your likes and public playlists. No password needed.</div>
      <div class="btn-row" style="margin-top:14px;justify-content:flex-end"><button type="button" class="btn" id="sc-no">Cancel</button><button class="btn primary" type="submit" id="sc-go">Connect</button></div></form>`, 'prompt');
    $('#sc-no').addEventListener('click', closeSheet);
    $('#sc-form').addEventListener('submit', async (e) => {
      e.preventDefault(); const t = $('#sc-in').value.trim(); if (!t) return;
      const b = $('#sc-go'); b.disabled = true; b.textContent = 'Looking…';
      try { sc = await scResolve(t); raw.set('sl_soundcloud', sc); closeSheet(); refresh(); SL.pushDetail({ type: 'soundcloud', title: 'SoundCloud' }); }
      catch (x) { b.disabled = false; b.textContent = 'Connect'; toast(esc(x.message)); }
    });
  }
  hooks.detail.soundcloud = async (d, v) => {
    if (!sc) { SL.goBack(); return; }
    const head = SL.detailHead({ thumb: sc.avatar, title: sc.name, sub: 'SoundCloud' }).replace(/<div class="detail-actions">[\s\S]*$/, '');
    v.innerHTML = head + '<div id="sc-body"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>';
    if (!d.lists) {
      try { d.lists = (await scAll(`/users/${sc.id}/playlists?limit=50`, 300)).filter((p) => p && p.permalink_url); }
      catch (e) { const b = $('#sc-body'); if (b) b.innerHTML = `<div class="empty"><b>Couldn’t load your playlists</b>${esc(e.message)}</div>`; }
    }
    const box = $('#sc-body'); if (!box || onPage() !== d) return;
    const l = d.lists || [];
    box.innerHTML = `<div class="settings"><button class="set-row" data-sc="likes"><span class="acc-av" style="background:#ff5500">${icon('heartFill')}</span><div class="grow"><div class="t">Likes</div><div class="d">Every song you’ve liked</div></div><span class="btn sm">Import</span></button>
      ${l.map((p, i) => `<button class="set-row" data-sc="${i}">${SL.img(bigArt(p.artwork_url || (p.tracks && p.tracks[0] && p.tracks[0].artwork_url)), 'acc-av', 120)}<div class="grow"><div class="t">${esc(p.title)}</div><div class="d">${songs(p.track_count || 0)}</div></div><span class="btn sm">Import</span></button>`).join('')}</div>
      <button class="btn danger" id="sc-off" style="margin:18px auto;display:block">Disconnect</button>`;
    $$('[data-sc]', box).forEach((b) => b.addEventListener('click', async () => {
      const go = $('.btn', b); if (go.textContent !== 'Import') return; go.textContent = '…';
      try {
        const p = l[b.dataset.sc], r = p ? await importLink(p.permalink_url) : await scLikes(sc);
        const n = addPlaylist((p && p.title) || r.title, r.tracks); go.textContent = 'Done'; toast(`Imported ${esc(n.name)} · ${songs(n.tracks.length)}`);
      } catch (e) { go.textContent = 'Import'; toast(esc(e.message || 'Import failed')); }
    }));
    $('#sc-off').addEventListener('click', () => { sc = null; raw.del('sl_soundcloud'); SL.goBack(); toast('SoundCloud disconnected'); });
  };
  window.addEventListener('load', () => { finishFm(false); sendPlays(); });
  hooks._lfm = { md5, meta, fm };
})();

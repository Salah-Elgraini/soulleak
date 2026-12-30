// Soulleak for Android: the features that sit on top of the core app (js/app.js), which shares what they
// need as window.SL. Recap, downloads, local music, trims, imports/exports, look, fullscreen, plugins.
(function () {
  'use strict';
  const SL = window.SL;
  const { $, $$, esc, icon, clamp, debounce, uid, fmt, songs, img, slim, toast, raw, store, lib, saveLib, settings, saveSettings, hooks, call, current, item, openSheet, closeSheet, Soul, Cap, NATIVE } = SL;
  const sheet = () => $('#sheet-body');
  const onItems = (fn) => $$('[data-mi]', sheet()).forEach((b) => b.addEventListener('click', () => fn(b.dataset.mi)));
  const safeName = (s) => String(s || 'soulleak').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'soulleak';

  // ================================================================ files in and out
  function toBase64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
  async function saveFile(name, mime, bytes) {
    if (typeof bytes === 'string') bytes = new TextEncoder().encode(bytes);
    if (NATIVE) { const r = await call('saveFile', { name, mime, data: toBase64(bytes) }); if (r && r.saved) toast('Saved ' + esc(name)); return r; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: mime })); a.download = name; a.click();
    return { saved: true };
  }
  function pickFile(accept) {
    return new Promise((resolve) => {
      const i = document.createElement('input'); i.type = 'file'; if (accept) i.accept = accept; i.id = 'picker'; i.style.display = 'none';
      document.body.appendChild(i);
      i.addEventListener('change', () => { resolve(i.files[0] || null); i.remove(); });
      i.addEventListener('cancel', () => { resolve(null); i.remove(); });
      i.click();
    });
  }
  async function shrinkImage(file, w, h, quality) { // center-cropped to w×h
    const url = URL.createObjectURL(file);
    try {
      const im = await new Promise((res, rej) => { const x = new Image(); x.onload = () => res(x); x.onerror = () => rej(new Error('That picture couldn’t be read')); x.src = url; });
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const k = Math.max(w / im.width, h / im.height);
      c.getContext('2d').drawImage(im, (w - im.width * k) / 2, (h - im.height * k) / 2, im.width * k, im.height * k);
      return c.toDataURL('image/jpeg', quality);
    } finally { URL.revokeObjectURL(url); }
  }
  hooks.pickAvatar = async (a) => {
    const f = await pickFile('image/*'); if (!f) return;
    try { a.avatar = await shrinkImage(f, 192, 192, 0.85); SL.saveAccounts(); SL.renderYou(); } catch (e) { toast(esc(e.message)); }
  };

  // ================================================================ the desktop app's track format
  const firstName = (a) => String(a || '').split(/[,;&/]|feat\.?|ft\.?/i)[0].trim();
  function toDesktopTrack(t) {
    if (!t) return null;
    const base = { title: t.title || '', artist: t.artist || '', duration: t.duration || 0, thumbnail: /^https:/.test(t.thumb || '') ? t.thumb : '', cover: /^https:/.test(t.thumb || '') ? t.thumb : '' };
    if (t.source === 'local' || /^content:/.test(t.url || '')) return Object.assign(base, { id: t.id, platform: 'local' });
    if (t.lt) return Object.assign(base, { id: t.lt.id, platform: t.lt.platform, url: t.lt.url || '' });
    const sp = (String(t.id).match(/^sp:([A-Za-z0-9]{22})$/) || [])[1];
    const q = `${firstName(base.artist)} ${base.title.replace(/\s*[([]\s*(?:feat|ft|prod|featuring)\b[^)\]]*[)\]]/gi, '')}`.trim();
    if (sp) return Object.assign(base, { id: 'sp_' + sp, spotifyId: sp, spotifyUrl: 'https://open.spotify.com/track/' + sp, platform: 'ytmusic', url: '', searchQuery: q, unmatched: true });
    const link = [t.playUrl, t.url].find((u) => /[?&]v=[\w-]{11}|youtu\.be\//.test(u || '')) || '';
    const vid = (String(t.id).match(/^yt:([\w-]{11})$/) || link.match(/(?:[?&]v=|youtu\.be\/)([\w-]{11})/) || [])[1];
    if (vid) return Object.assign(base, { id: vid, platform: 'ytmusic', url: 'https://music.youtube.com/watch?v=' + vid });
    if (/soundcloud\.com\//.test(t.url || '')) return Object.assign(base, { id: String(t.id).replace(/[^\w\-:.]/g, ':').slice(0, 128), platform: 'soundcloud', url: t.url });
    return Object.assign(base, { id: 'sp_' + uid(), platform: 'ytmusic', url: '', searchQuery: q, unmatched: true });
  }
  const desktopKey = (id) => (/^yt:[\w-]{11}$/.test(id) ? 'ytmusic:' + id.slice(3) : /^soundcloud\.com\//.test(id) ? 'soundcloud:' + id.replace(/[^\w\-:.]/g, ':') : id);
  const fromDesktopKey = (k) => { const m = String(k).match(/^(?:(?:yt|youtube|ytmusic):)?([\w-]{11})$/); return m && SL.isVideoId(m[1]) ? 'yt:' + m[1] : k; };

  hooks.desktop = { toDesktopTrack, desktopKey, fromDesktopKey };

  // ================================================================ Soul Playback: the monthly recap
  // Same counting as desktop: seconds always count, a play counts after 30 s of one listen.
  let recap = store.get('playback', {}) || {};
  hooks.recap = () => recap;
  hooks.setRecap = (r) => { recap = r; recapDirty = true; flushRecap(); };
  hooks.reloadRecap = () => { recap = store.get('playback', {}) || {}; };
  const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const locale = () => ({ ru: 'ru-RU', uk: 'uk-UA' }[settings.lang] || 'en-US');
  const monthName = (k, year) => (/^\d{4}$/.test(k) ? k : new Date(+k.slice(0, 4), +k.slice(5) - 1, 1).toLocaleDateString(locale(), year ? { month: 'long', year: 'numeric' } : { month: 'long' }));
  const emptyMonth = () => ({ totalSeconds: 0, tracks: {}, artists: {} });
  const firstArtist = (a) => String(a || '').split(/,|&| feat\.? | ft\.? /i)[0].trim();
  let listen = null, recapDirty = false;
  hooks.listen.push((ms, t, pos) => {
    const s = ms / 1000, at = (pos || 0) / 1000;
    if (!listen || listen.id !== t.id || (at + 3 < listen.pos && at < 5 && listen.sec >= 30)) listen = { id: t.id, sec: 0, counted: false, pos: at };
    listen.sec += s; listen.pos = at;
    const b = recap[monthKey(new Date())] || (recap[monthKey(new Date())] = emptyMonth());
    b.totalSeconds += s;
    const te = b.tracks[t.id] || (b.tracks[t.id] = Object.assign(slim(t), { plays: 0, sec: 0 }));
    te.sec += s; if (t.thumb) te.thumb = t.thumb;
    const name = firstArtist(t.artist);
    const ae = name ? b.artists[name.toLowerCase()] || (b.artists[name.toLowerCase()] = { name, thumb: t.thumb || '', plays: 0, sec: 0 }) : null;
    if (ae) ae.sec += s;
    if (!listen.counted && listen.sec >= 30) { listen.counted = true; te.plays += 1; if (ae) ae.plays += 1; }
    recapDirty = true;
  });
  function flushRecap() {
    if (!recapDirty) return;
    recapDirty = false;
    Object.values(recap).forEach((b) => { // keep months small: songs barely touched are dropped first
      const ids = Object.keys(b.tracks);
      if (ids.length > 500) ids.sort((x, y) => b.tracks[x].sec - b.tracks[y].sec).slice(0, ids.length - 400).forEach((x) => delete b.tracks[x]);
    });
    store.set('playback', recap);
  }
  hooks.flush = flushRecap;
  setInterval(flushRecap, 15000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushRecap(); });
  function bucket(key) {
    if (!/^\d{4}$/.test(key)) return recap[key] || emptyMonth();
    const out = emptyMonth();
    Object.keys(recap).filter((m) => m.startsWith(key)).forEach((m) => {
      out.totalSeconds += recap[m].totalSeconds; if (recap[m].seeded) out.seeded = true;
      ['tracks', 'artists'].forEach((k) => Object.entries(recap[m][k]).forEach(([id, x]) => { const c = out[k][id]; if (c) { c.plays += x.plays; c.sec += x.sec; } else out[k][id] = Object.assign({}, x); }));
    });
    return out;
  }
  const byTime = (a, b) => b.sec - a.sec || b.plays - a.plays; // listening time decides, as on desktop since 1.1.30
  const topOf = (o) => Object.values(o).filter((x) => x.plays > 0).sort(byTime).slice(0, 10);
  const span = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h} h ${String(m).padStart(2, '0')} min` : m ? `${m} min` : `${s} s`; };
  const plays = (n) => `${n} ${n === 1 ? 'play' : 'plays'}`;
  hooks.homeCard = () => {
    const k = monthKey(new Date()), b = bucket(k), t = topOf(b.tracks)[0];
    if (!t) return '';
    return `<button class="recap-card" data-go="page:recap" data-title="Soul Playback">${img(t.thumb, 'art', 160)}<div class="grow"><div class="kicker">Soul Playback</div><div class="rank-name">${esc(monthName(k))}</div><div class="rank-meta">${esc(span(b.totalSeconds))} · ${esc(t.title)}</div></div></button>`;
  };
  hooks.detail.recap = (d, v) => {
    const now = monthKey(new Date());
    d.key = d.key || now;
    const months = Array.from(new Set([now].concat(Object.keys(recap)))).sort().reverse();
    const keys = months.concat(Array.from(new Set(months.map((m) => m.slice(0, 4)))));
    const b = bucket(d.key), tr = topOf(b.tracks), ar = topOf(b.artists);
    ar.forEach((a) => { const best = Object.values(b.tracks).filter((t) => t.plays > 0 && firstArtist(t.artist).toLowerCase() === a.name.toLowerCase()).sort(byTime)[0]; if (best) a.thumb = best.thumb; });
    const played = Object.values(b.tracks).filter((t) => t.plays > 0), total = played.reduce((n, t) => n + t.plays, 0);
    const year = /^\d{4}$/.test(d.key), Y = window.SoulYear;
    const y = year ? { year: d.key, totalSeconds: b.totalSeconds, seeded: b.seeded, monthSeconds: Array.from({ length: 12 }, (_, i) => (recap[`${d.key}-${String(i + 1).padStart(2, '0')}`] || {}).totalSeconds || 0) } : null;
    const peak = y ? Y.peak(y) : -1, mkey = (i) => `${d.key}-${String(i + 1).padStart(2, '0')}`;
    v.innerHTML = `<div class="chips" style="margin-top:4px">${keys.map((k) => `<button class="chip${k === d.key ? ' active' : ''}" data-k="${k}">${esc(monthName(k, k.slice(0, 4) !== now.slice(0, 4)))}</button>`).join('')}</div>
      <div class="recap-head"><div class="kicker">Soul Playback</div><div class="h1">${esc(monthName(d.key))}</div>
        <div class="recap-big">${esc(span(b.totalSeconds))}</div>
        <div class="sub">${tr.length ? `${plays(total)} · ${songs(played.length)}` : 'A song counts once you’ve listened to it for 30 seconds.'}</div>
        ${tr.length ? `<div class="btn-row" style="margin-top:16px"><button class="btn primary" id="rc-play">${icon('play')} Play top ${tr.length}</button><button class="btn" id="rc-save">${icon('plus')} Save as playlist</button>${y ? `<button class="btn" id="rc-share">${icon('share')} Share card</button>` : ''}</div>` : ''}
        ${y && peak >= 0 ? `<dl class="recap-facts">${[['Peak month', `${monthName(mkey(peak))}, ${span(y.monthSeconds[peak])}`], ['Songs', played.length], ['Artists', Object.values(b.artists).filter((a) => a.plays > 0).length]].concat(tr[0] ? [['Longest on one song', span(tr[0].sec)]] : []).map(([k, x]) => `<div><dt>${k}</dt><dd>${esc(x)}</dd></div>`).join('')}</dl>` : ''}</div>
      ${tr.length ? `<div class="recap-feats"><button class="recap-feat" id="rc-song">${img(tr[0].thumb, 'art', 400)}<div class="kicker">${year ? 'Song of the year' : 'Song of the month'}</div><div class="t">${esc(tr[0].title)}</div><div class="a">${esc(tr[0].artist)}</div></button>
        ${ar[0] ? `<button class="recap-feat round" data-artist="${esc(ar[0].name)}">${img(ar[0].thumb, 'art', 400)}<div class="kicker">${year ? 'Artist of the year' : 'Artist of the month'}</div><div class="t">${esc(ar[0].name)}</div><div class="a">${plays(ar[0].plays)}</div></button>` : ''}</div>
      <div class="h2">Top songs</div>${SL.trackRows(tr, 'recap', { from: 'Soul Playback', numbered: true })}
      <div class="h2">Top artists</div>${ar.map((a, i) => `<button class="lib-row" data-artist="${esc(a.name)}"><span class="num">${i + 1}</span>${img(a.thumb, 'art round', 160)}<div class="row" style="padding:0;min-height:0"><div class="meta"><div class="t">${esc(a.name)}</div><div class="a">${plays(a.plays)} · ${esc(span(a.sec))}</div></div></div></button>`).join('')}` : ''}
      ${y && peak >= 0 ? `<div class="h2">Month by month</div><div class="recap-bars">${y.monthSeconds.map((x, i) => `<button class="${i === peak ? 'peak' : ''}" ${x ? `data-k="${mkey(i)}"` : 'disabled'} aria-label="${esc(monthName(mkey(i)))}: ${esc(span(x))}"><span><i style="height:${x ? Math.max(4, x / y.monthSeconds[peak] * 100).toFixed(1) : 0}%"></i></span>${esc(monthName(mkey(i)).slice(0, 3))}</button>`).join('')}</div>` : ''}
      ${b.seeded ? '<div class="note-line">Some of this came from your PC, where plays from before Soul Playback were estimated.</div>' : ''}`;
    $$('#view-detail .rows[data-list=recap] .row').forEach((r, i) => { $('.a', r).textContent = `${tr[i].artist} · ${plays(tr[i].plays)} · ${span(tr[i].sec)}`; });
    $$('[data-k]', v).forEach((c) => c.addEventListener('click', () => { d.key = c.dataset.k; SL.showDetail(); }));
    $$('[data-artist]', v).forEach((c) => c.addEventListener('click', () => SL.searchFor(c.dataset.artist)));
    const list = tr.map(slim);
    if (!tr.length) return;
    $('#rc-play').addEventListener('click', () => SL.playList(list, 0, 'Soul Playback'));
    $('#rc-song').addEventListener('click', () => SL.playList(list, 0, 'Soul Playback'));
    if (y) $('#rc-share').addEventListener('click', (e) => shareYear(e.currentTarget, y, tr, ar));
    $('#rc-save').addEventListener('click', () => {
      const name = `Soul Playback · ${monthName(d.key, true)}`;
      const old = lib.playlists.find((p) => p.name === name);
      if (old) old.tracks = list; else lib.playlists.unshift({ id: uid(), name, tracks: list, created: Date.now() });
      saveLib('playlists'); toast(`${old ? 'Updated' : 'Saved'} “${esc(name)}”`);
    });
  };
  // The year as a picture for stories. Covers come through the app, because the web view can't read them for a drawing.
  async function shareYear(btn, y, tr, ar) {
    btn.disabled = true;
    try {
      const row = async (x) => {
        let artwork = x.thumb || '';
        if (NATIVE && /^https:/.test(artwork)) artwork = await Soul.image({ url: artwork }).then((r) => r.data, () => '');
        return { title: x.title, artist: x.artist, name: x.name, artwork, secondsListened: x.sec };
      };
      const [songs5, artists3] = await Promise.all([Promise.all(tr.slice(0, 5).map(row)), Promise.all(ar.slice(0, 3).map(row))]);
      const blob = await window.SoulYear.card(y, songs5, artists3), bytes = new Uint8Array(await blob.arrayBuffer());
      if (NATIVE) await Soul.shareImage({ data: toBase64(bytes) }); else await saveFile(`soul-playback-${y.year}.png`, 'image/png', bytes);
    } catch (e) { toast('Couldn’t make the share card. Please try again.'); } finally { btn.disabled = false; }
  }
  // Both rank ceremonies get what they need from here (js/hellwake-rite.js).
  window.SoulleakHellwakeRite.attach({
    account: () => SL.activeAccount, volume: () => 1, busy: SL.ceremonyBusy, toast: (m) => toast(esc(m)),
    duck: (seconds) => { Soul.duck({ seconds }).catch(() => {}); },
    playbackYear: () => { const y = String(new Date().getFullYear()); return bucket(y).totalSeconds > 0 ? y : ''; },
    openPlayback: () => { if (hooks.closeFull) hooks.closeFull(); $('#player').classList.contains('open') && SL.goBack(); SL.pushDetail({ type: 'recap', title: 'Soul Playback', key: String(new Date().getFullYear()) }); }
  });
  setTimeout(SL.checkHellwake, 5000);

  hooks.importRecap = (rows) => {
    const out = {};
    (Array.isArray(rows) ? rows : []).forEach((r) => {
      if (!r || !/^\d{4}-\d\d$/.test(r.month)) return;
      const b = out[r.month] = emptyMonth();
      b.totalSeconds = Number(r.totalSeconds) || 0; if (r.seeded) b.seeded = true;
      Object.values(r.tracks || {}).forEach((x) => {
        const t = SL.fromDesktopTrack(Object.assign({ id: x.id, title: x.title, artist: x.artist, platform: x.platform, url: x.sourceUrl, thumbnail: x.artwork }, x.track && x.track.id ? x.track : {}));
        if (t) b.tracks[t.id] = Object.assign(slim(t), { plays: x.playCount || 0, sec: x.secondsListened || 0 });
      });
      Object.values(r.artists || {}).forEach((a) => { if (a && a.name) b.artists[a.name.toLowerCase()] = { name: a.name, thumb: a.artwork || '', plays: a.playCount || 0, sec: a.secondsListened || 0 }; });
    });
    return out;
  };
  hooks.importTrims = (o) => { const out = {}; Object.entries(o || {}).forEach(([k, v]) => { if (v && (v.start || v.end)) out[fromDesktopKey(k)] = { start: +v.start || 0, end: +v.end || 0 }; }); return out; };

  // ================================================================ downloads
  const dl = { saved: {}, busy: {}, bytes: 0 };
  const applyList = (r) => { if (!r) return; dl.saved = {}; (r.items || []).forEach((x) => { dl.saved[x.id] = x; }); dl.bytes = r.bytes || 0; };
  const mb = (n) => (n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB');
  hooks.downloadCount = () => Object.keys(dl.saved).length;
  hooks.download = download;
  hooks.removeDownload = async (t) => applyList(await call('removeDownload', { url: t.url }));
  hooks.isSaved = (id) => !!dl.saved[id];
  hooks.badge = (t) => (dl.saved[t.id] ? '<span class="src dl">✓</span>' : '');
  async function download(t, quiet, failed) {
    if (!t || dl.saved[t.id] || dl.busy[t.id] != null) return !!dl.saved[t.id];
    dl.busy[t.id] = 0;
    if (!quiet) toast('Downloading ' + esc(t.title));
    paintDownloads();
    try {
      const saved = await Soul.download({ track: Object.assign({ type: 'track' }, slim(t)) });
      dl.saved[t.id] = saved; dl.bytes += saved.bytes || 0;
      if (!quiet) toast('Downloaded ' + esc(t.title));
      return true;
    } catch (e) {
      const why = (e && e.message) || 'Network error';
      if (failed) failed.push({ t, why, busy: !!e && e.code === 'BUSY' }); else toast(`Couldn’t download “${esc(t.title)}”: ${esc(why)}`);
      return false;
    }
    finally { delete dl.busy[t.id]; paintDownloads(true); }
  }
  hooks.downloadAll = async (list) => {
    const todo = list.filter((t) => t.source !== 'local' && !dl.saved[t.id]);
    if (!todo.length) { toast('Everything here is already on your phone'); return; }
    toast(`Downloading ${songs(todo.length)}. Keep Soulleak open.`);
    let ok = 0, refused = 0; const failed = [];
    for (const t of todo) {
      const n = failed.length;
      if (await download(t, true, failed)) { ok += 1; refused = 0; } else if (failed.length > n && failed[n].busy) refused += 1; else refused = 0;
      if (refused >= 5) break; // no point in asking for hundreds more now
    }
    const busy = failed.some((f) => f.busy);
    if (!failed.length || SL.sheetOpen()) { toast(`Downloaded ${ok} of ${songs(todo.length)}${busy ? '. SoundCloud wants a break: try the rest later' : ''}`); return; }
    const lost = failed.filter((f) => !f.busy);
    requestAnimationFrame(() => $('#toast').classList.remove('show')); // it would cover the list
    SL.openSheet(`<div class="sheet-title">Downloaded ${ok} of ${songs(todo.length)}</div>
      ${busy ? '<div class="sub">SoundCloud is limiting requests right now, so the rest will have to wait. Use Download all again in an hour or so: it only gets what’s missing.</div>' : ''}
      ${lost.length ? `<div class="sub" style="margin-top:10px">${lost.length === 1 ? 'This one' : 'These'} couldn’t be saved:</div>${lost.slice(0, 100).map((f) => `<div class="fail"><b>${esc(f.t.title)}</b><span>${esc(f.why)}</span></div>`).join('')}` : ''}`, 'menu');
  };
  Soul.addListener('download', (p) => { if (dl.busy[p.id] != null) { dl.busy[p.id] = p.fraction; paintDownloads(); } });
  const onPage = (type) => { const d = SL.nav.stack[SL.nav.stack.length - 1]; return d && d.type === type; };
  function paintDownloads(full) {
    if (!onPage('downloads')) return;
    if (full) { const v = $('#view-detail'), y = v.scrollTop; SL.showDetail(); v.scrollTop = y; return; }
    const box = $('#dl-busy');
    const ids = Object.keys(dl.busy);
    if (box) box.innerHTML = ids.length ? `<div class="sub">Downloading ${songs(ids.length)}… ${Math.round(ids.reduce((n, i) => n + dl.busy[i], 0) / ids.length * 100)}%</div><div class="bar"><span style="width:${ids.reduce((n, i) => n + dl.busy[i], 0) / ids.length * 100}%"></span></div>` : '';
  }
  hooks.detail.downloads = (d, v) => {
    const list = Object.values(dl.saved).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)).map((x) => Object.assign(slim(x), { thumb: x.cover || x.thumb }));
    v.innerHTML = SL.detailHead({ glyph: 'download', title: 'Downloads', sub: list.length ? `${songs(list.length)} · ${mb(dl.bytes)}` : '', extra: list.length ? `<button class="btn" data-act="select" aria-label="Select songs">${icon('select')}</button>` : '' }) + '<div id="dl-busy" style="margin-bottom:12px"></div>' +
      (list.length ? SL.trackRows(list, 'downloads', { from: 'Downloads' }) : `<div class="empty">${icon('download')}<b>Nothing downloaded yet</b>Use “Download” in any song’s menu, or “Download all” in a playlist’s menu. Downloaded songs play without internet.</div>`);
    SL.bindDetailActions(v, () => list, 'Downloads');
    paintDownloads();
  };
  hooks.menu.push((t) => {
    if (t.source === 'local') return null;
    if (dl.saved[t.id]) return { id: 'undl', icon: 'trash', label: 'Remove download', run: async () => { applyList(await call('removeDownload', { url: t.url })); toast('Download removed'); paintDownloads(true); } };
    return { id: 'dl', icon: 'download', label: 'Download', run: () => download(t) };
  });

  // ================================================================ music files on the phone
  let localTracks = null;
  hooks.detail.phone = async (d, v) => {
    if (!localTracks) {
      v.innerHTML = '<div class="loader"><div class="spin"></div></div>';
      try { const r = await Soul.localMusic(); localTracks = r.items || []; }
      catch (e) {
        v.innerHTML = `<div class="empty">${icon('note')}<b>Can’t see your music</b>${esc(e && e.message || '')}<div class="btn-row" style="justify-content:center;margin-top:16px"><button class="btn primary" id="lm-again">Try again</button></div></div>`;
        $('#lm-again').addEventListener('click', () => SL.showDetail()); return;
      }
      if (!onPage('phone')) return;
    }
    v.innerHTML = SL.detailHead({ glyph: 'note', title: 'On this phone', sub: songs(localTracks.length), extra: `<button class="btn" id="lm-scan">${icon('repeat')}</button>` }) +
      `<input class="field" id="lm-q" placeholder="Search your files" autocomplete="off" style="margin-bottom:8px"><div id="lm-rows"></div>`;
    let shown = localTracks;
    const draw = () => { const q = $('#lm-q').value.trim().toLowerCase(); shown = localTracks.filter((t) => !q || `${t.title} ${t.artist}`.toLowerCase().includes(q)); $('#lm-rows').innerHTML = shown.length ? SL.trackRows(shown.slice(0, 500), 'local', { from: 'On this phone' }) : '<div class="empty"><b>No music files found</b></div>'; };
    $('#lm-q').addEventListener('input', debounce(draw, 150));
    $('#lm-scan').addEventListener('click', () => { localTracks = null; SL.showDetail(); });
    SL.bindDetailActions(v, () => shown, 'On this phone');
    draw();
  };

  // ================================================================ trims
  function openTrim(t) {
    const dur = Math.round(SL.P.duration / 1000) && current() && current().id === t.id ? Math.round(SL.P.duration / 1000) : t.duration || 0;
    const full = Math.max(dur, t.duration || 0);
    if (!full) { toast('Play the song once first, so Soulleak knows its length'); return; }
    const old = SL.trims()[t.id] || {};
    let a = old.start || 0, b = old.end || full;
    openSheet(`<div class="sheet-title">Trim song</div><div class="sub">Skip an intro or cut an ending. The song always plays this way until you change it.</div>
      ${[['tr-a', 'Start', a], ['tr-b', 'End', b]].map(([id, l, v]) => `<div class="slider-row"><label>${l}<span id="${id}-v"></span></label><input type="range" id="${id}" min="0" max="${full}" step="0.5" value="${v}"><button class="link-btn" data-now="${id}">Use the current moment</button></div>`).join('')}
      <div class="btn-row" style="margin-top:18px;justify-content:flex-end">${old.start || old.end ? '<button class="btn danger" id="tr-off">Remove trim</button>' : ''}<button class="btn primary" id="tr-ok">Save</button></div>`, 'trim');
    const A = $('#tr-a'), B = $('#tr-b');
    const paint = () => { [A, B].forEach((x) => { x.style.setProperty('--p', x.value / full * 100 + '%'); $('#' + x.id + '-v').textContent = fmt(x.value); }); };
    A.addEventListener('input', () => { A.value = Math.min(+A.value, +B.value - 5); paint(); });
    B.addEventListener('input', () => { B.value = Math.max(+B.value, +A.value + 5); paint(); });
    $$('[data-now]', sheet()).forEach((x) => x.addEventListener('click', () => { if (!current() || current().id !== t.id) { toast('Play this song first'); return; } const i = $('#' + x.dataset.now); i.value = SL.livePos() / 1000; i.dispatchEvent(new Event('input')); }));
    paint();
    $('#tr-ok').addEventListener('click', () => { a = +A.value; b = +B.value; SL.setTrim(t.id, a <= 0.15 && b >= full - 0.25 ? null : { start: a, end: b >= full - 0.25 ? 0 : b }); closeSheet(); toast('Trim saved'); });
    const off = $('#tr-off'); if (off) off.addEventListener('click', () => { SL.setTrim(t.id, null); closeSheet(); toast('Trim removed'); });
  }
  hooks.menu.push((t) => ({ id: 'trim', icon: 'edit', label: 'Trim song', run: () => openTrim(t) }));
  hooks.menu.push((t, ctx) => (ctx.fromPlayer ? { id: 'lt', icon: 'radio', label: 'Listen Together', run: () => hooks.openTogether() } : null));

  // ================================================================ imports
  const match = (t) => { const title = String(t.title || '').trim(); if (!title) return null; const artist = String(t.artist || '').trim(); return { id: 'm:' + (artist + '|' + title).toLowerCase(), url: SL.matchUrl(artist, title, t.duration), title, artist, duration: Math.round(t.duration || 0), thumb: t.thumb || '', source: 'youtube' }; };
  const uniq = (l) => { const seen = new Set(); return l.filter((t) => t && !seen.has(t.id) && seen.add(t.id)); };
  const getJson = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`The site answered ${r.status}`); return r.json(); };
  async function deezerList(link) {
    let m = link.match(/deezer\.com\/(?:[a-z]{2}\/)?(playlist|album)\/(\d+)/);
    if (!m && /link\.deezer\.com|deezer\.page\.link/.test(link)) { const r = await fetch(link); m = ((r.url || '') + ' ' + await r.text()).match(/deezer\.com\/(?:[a-z]{2}\/)?(playlist|album)\/(\d+)/); }
    if (!m) throw new Error('That isn’t a Deezer playlist or album link');
    const p = await getJson(`https://api.deezer.com/${m[1]}/${m[2]}`);
    if (!p || p.error) throw new Error('Deezer couldn’t find that. Is it public?');
    let items = (p.tracks && p.tracks.data) || [], next = p.tracks && p.tracks.next;
    if (items.length < (p.nb_tracks || 0) && !next) next = `https://api.deezer.com/${m[1]}/${m[2]}/tracks?index=${items.length}&limit=100`;
    while (next && items.length < 2000) { const g = await getJson(next); if (!g.data || !g.data.length) break; items = items.concat(g.data); next = g.next; }
    const cover = p.picture_xl || p.cover_xl || '';
    return { title: p.title, tracks: items.map((t) => match({ title: t.title, artist: t.artist && t.artist.name, duration: t.duration, thumb: (t.album && (t.album.cover_xl || t.album.cover_big)) || cover })) };
  }
  function parseApple(html) {
    const m = html.match(/<script[^>]*id=["']serialized-server-data["'][^>]*>([\s\S]*?)<\/script>/i) || html.match(/<script[^>]*id=["']?schema:music-playlist["']?[^>]*>([\s\S]*?)<\/script>/i);
    if (!m) throw new Error('Apple Music didn’t show that playlist. Is it public?');
    const tracks = [], seen = new Set(); let title = '';
    const pic = (n) => String((n.artwork && ((n.artwork.dictionary && n.artwork.dictionary.url) || n.artwork.url)) || '').replace('{w}x{h}bb.{f}', '600x600bb.jpg').replace('{w}x{h}', '600x600').replace('{f}', 'jpg');
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      const kind = n.contentDescriptor && n.contentDescriptor.kind;
      if (!title && (kind === 'playlist' || n['@type'] === 'MusicPlaylist')) title = n.title || n.name || '';
      const song = n['@type'] === 'MusicRecording' || kind === 'song' || kind === 'music-video' || n.type === 'songs';
      const name = String(typeof n.title === 'string' ? n.title : song && typeof n.name === 'string' ? n.name : '').trim();
      const artist = String(n.artistName || (typeof n.artist === 'string' ? n.artist : '') || (n.byArtist && n.byArtist.name) || '').trim();
      const d = n.durationInMillis || n.duration;
      if (name && artist && (song || d || n.audioTraits)) {
        const k = (name + '|' + artist).toLowerCase();
        const iso = typeof d === 'string' && d.match(/PT(?:(\d+)M)?(?:(\d+)S)?/);
        if (!seen.has(k)) { seen.add(k); tracks.push(match({ title: name, artist, duration: typeof d === 'number' ? (d > 1000 ? d / 1000 : d) : iso ? (+iso[1] || 0) * 60 + (+iso[2] || 0) : 0, thumb: pic(n) })); }
        return;
      }
      Object.values(n).forEach(walk);
    })(JSON.parse(m[1]));
    return { title: title || 'Apple Music playlist', tracks };
  }
  async function appleList(link) {
    const al = link.match(/music\.apple\.com\/(?:([a-z]{2})\/)?album\/(?:[^/]+\/)?(\d+)/);
    if (al) {
      const r = await getJson(`https://itunes.apple.com/lookup?id=${al[2]}&entity=song&limit=200&country=${al[1] || 'us'}`);
      const album = (r.results || [])[0];
      if (!album) throw new Error('Apple Music couldn’t find that album');
      return { title: album.collectionName || 'Album', tracks: r.results.filter((x) => x.wrapperType === 'track').map((x) => match({ title: x.trackName, artist: x.artistName, duration: (x.trackTimeMillis || 0) / 1000, thumb: String(x.artworkUrl100 || '').replace('100x100', '600x600') })) };
    }
    if (!/music\.apple\.com\/.*pl\./.test(link)) throw new Error('That isn’t an Apple Music playlist or album link');
    const r = await fetch(link, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
    if (!r.ok) throw new Error(r.status === 404 ? 'Apple Music couldn’t find that. Is it public?' : `Apple Music returned ${r.status}`);
    return parseApple(await r.text());
  }
  async function nativeList(link) {
    const r = await Soul.playlist({ url: link });
    let items = r.items || [], next = r.next;
    while (next && items.length < 2000) { const g = await Soul.more({ token: next }); items = items.concat(g.items || []); next = g.next; }
    return { title: r.title, tracks: items.filter((x) => x.type === 'track') };
  }
  function importLink(link) {
    link = (link.match(/(?:https?:\/\/|spotify:)\S+/) || [''])[0];
    if (/spotify/.test(link)) return SL.spotifyList(link);
    if (/deezer/.test(link)) return deezerList(link);
    if (/music\.apple\.com/.test(link)) return appleList(link);
    if (hooks.linkImport) { const r = hooks.linkImport(link); if (r) return r; }
    if (/youtube\.com|youtu\.be|soundcloud\.com/.test(link)) return nativeList(link);
    throw new Error('Paste a playlist link from Spotify, SoundCloud, YouTube, Apple Music, Deezer or Yandex Music');
  }
  function addPlaylist(name, tracks, extra) {
    const p = Object.assign({ id: uid(), name: String(name || 'Imported playlist').slice(0, 60), tracks: uniq(tracks).map((t, i) => (t.addedAt ? slim(t) : SL.added(t, i))), created: Date.now() }, extra);
    if (!p.tracks.length) throw new Error('No songs found in there');
    lib.playlists.unshift(p); saveLib('playlists');
    return p;
  }
  function parseJsonPlaylists(text) {
    let j; try { j = JSON.parse(text); } catch (_) { throw new Error('That file isn’t a playlist export'); }
    let list = Array.isArray(j) ? (j[0] && (j[0].tracks ? j : [{ name: 'Imported playlist', tracks: j }])) || [] : Array.isArray(j.playlists) ? j.playlists : j.tracks ? [j] : [];
    list = list.map((p) => ({ name: p.name || p.title, tracks: (p.tracks || []).map((t) => SL.fromDesktopTrack(Object.assign({}, t, { platform: t.platform || t.source }))).filter(Boolean) })).filter((p) => p.tracks.length);
    if (!list.length) throw new Error('No playlists found in that file');
    return list;
  }
  hooks.imports = { importLink, addPlaylist, match, getJson, nativeList };
  hooks.importJson = () => $('#sheet-body [data-mi="json"]') && $('#sheet-body [data-mi="json"]').click();
  hooks.openImport = (title, hint) => {
    openSheet(`<div class="sheet-title">${title ? 'Import from ' + esc(title) : 'Import a playlist'}</div>
      <form id="im-form"><input class="field" id="im-link" placeholder="${esc(hint || 'Paste a playlist link')}" autocomplete="off" autocapitalize="off" spellcheck="false">
      <div class="note-line">Spotify, SoundCloud, YouTube, Apple Music, Deezer and Yandex Music. Songs from services that can’t be streamed play from YouTube Music.${SL.spConnected() ? '' : ' Spotify gives the first 100 songs until you connect it.'}</div>
      <div class="btn-row" style="margin:14px 0 8px;justify-content:flex-end"><button class="btn primary" type="submit" id="im-go">Import</button></div></form>` +
      item('liked', 'heart', SL.spConnected() ? 'Your Spotify Liked Songs' : 'Your Spotify Liked Songs (connect first)') + item('json', 'list', 'A playlist file (.json)'), 'prompt');
    $('#im-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = $('#im-go'); b.disabled = true; b.textContent = 'Importing…';
      try { const r = await importLink($('#im-link').value); const p = addPlaylist(r.title, r.tracks, /spotify/.test($('#im-link').value) && r.thumb ? { cover: r.thumb } : undefined); SL.fillCovers(); closeSheet(); toast(`Imported ${esc(p.name)} · ${songs(p.tracks.length)}${r.limited ? ' (first 100)' : ''}`); SL.pushDetail({ type: 'local', id: p.id, title: p.name }); }
      catch (err) { b.disabled = false; b.textContent = 'Import'; toast(esc(err && err.message || 'Import failed')); }
    });
    onItems(async (a) => {
      try {
        if (a === 'json') {
          const f = await pickFile('application/json,.json'); if (!f) return;
          const l = parseJsonPlaylists(await f.text()); l.slice().reverse().forEach((p) => addPlaylist(p.name, p.tracks));
          closeSheet(); toast(`Imported ${l.length} playlist${l.length === 1 ? '' : 's'}`); SL.showTab('library');
        } else {
          if (!SL.spConnected()) { SL.openSpotifySheet(); return; }
          closeSheet(); toast('Reading your Spotify Liked Songs…');
          let next = '/me/tracks?limit=50', all = [];
          while (next && all.length < 5000) { const g = await SL.spGet(next); all = all.concat((g.items || []).map((x) => SL.spTrack(x && (x.item || x.track))).filter(Boolean)); next = g.next; }
          const have = new Set(lib.liked.map((t) => t.id)); const fresh = uniq(all).filter((t) => !have.has(t.id)).map(slim);
          lib.liked = lib.liked.concat(fresh); saveLib('liked'); toast(`Added ${songs(fresh.length)} to Liked songs`); SL.renderLibrary();
        }
      } catch (err) { toast(esc(err && err.message || 'Import failed')); }
    });
  };

  // ================================================================ playlist export and merge
  hooks.exportJson = (list, name) => saveFile(safeName(name) + '.json', 'application/json', JSON.stringify({
    app: 'Soulleak', appVersion: 'android', exportedAt: new Date().toISOString(),
    playlists: list.map((p) => ({ name: p.name, description: '', tracks: p.tracks.map((t) => { const d = toDesktopTrack(t); return { title: d.title, artist: d.artist, album: '', duration: d.duration, source: d.platform, platform: d.platform, id: d.unmatched ? '' : d.id, url: d.url || '', cover: d.cover }; }) }))
  }, null, 2));
  hooks.mergeSheet = (p) => {
    const others = lib.playlists.filter((x) => x !== p);
    if (!others.length) { closeSheet(); toast('You need a second playlist to merge with'); return; }
    openSheet(`<div class="sheet-title">Merge ${esc(p.name)} with…</div>` + others.map((x) => item(x.id, 'list', x.name)).join(''), 'menu');
    onItems((id) => {
      const o = lib.playlists.find((x) => x.id === id); if (!o) return;
      const parts = (x) => (x.mergedFrom ? x.mergedFrom : [JSON.parse(JSON.stringify(x))]);
      const m = { id: uid(), name: `${p.name} + ${o.name}`.slice(0, 60), tracks: uniq(p.tracks.concat(o.tracks)), created: Date.now(), mergedFrom: parts(p).concat(parts(o)) };
      lib.playlists = lib.playlists.filter((x) => x !== p && x !== o); lib.playlists.unshift(m); saveLib('playlists');
      closeSheet(); SL.goBack(); SL.pushDetail({ type: 'local', id: m.id, title: m.name }); toast('Merged. You can split them again from the playlist’s menu.');
    });
  };
  hooks.unmerge = (p) => { const i = lib.playlists.indexOf(p); lib.playlists.splice(i, 1, ...p.mergedFrom); saveLib('playlists'); SL.goBack(); toast('Split back into the originals'); };

  // ================================================================ .rfacc export, for the desktop app
  async function encodeRfacc(obj) {
    const packed = new Uint8Array(await new Response(new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode('riff-account-key-v1')), { name: 'AES-GCM' }, false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const enc = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, packed)); // ciphertext + 16-byte tag
    const out = new Uint8Array(32 + enc.length - 16);
    out.set([82, 70, 65, 67]); out.set(iv, 4); out.set(enc.subarray(enc.length - 16), 16); out.set(enc.subarray(0, enc.length - 16), 32);
    return out;
  }
  hooks.exportRfacc = async (a) => {
    flushRecap();
    const g = (k, d) => (a.id === SL.currentAccount().id && k === 'stats' ? SL.stats : store.get(k, d, a.id)) || d;
    const portable = (l) => l.map(toDesktopTrack).filter((t) => t.platform !== 'local').map((t) => { delete t.unmatched; return t; });
    const st = g('stats', {}), rows = [{ key: 'total', seconds: Math.round(st.total || 0) }];
    Object.entries(st.artists || {}).forEach(([k, v]) => rows.push({ key: 'artist:' + k, seconds: Math.round(v) }));
    Object.entries(st.songs || {}).forEach(([k, v]) => rows.push({ key: 'song:' + desktopKey(k), seconds: Math.round(v) }));
    const cuts = {}; Object.entries(g('trims', {})).forEach(([k, v]) => { cuts[desktopKey(k)] = { start: v.start || 0, end: v.end || 0, updatedAt: Date.now() }; });
    const months = Object.entries(g('playback', {})).map(([month, b]) => {
      const m = { month, totalSeconds: Math.round(b.totalSeconds), tracks: {}, artists: {} }; if (b.seeded) m.seeded = true;
      Object.values(b.tracks).forEach((t) => { const d = toDesktopTrack(t); if (d.platform === 'local') return; delete d.unmatched; const id = `${d.platform}:${d.id}`; m.tracks[id] = { id, title: d.title, artist: d.artist, artwork: d.thumbnail, sourceUrl: d.url, platform: d.platform, playCount: t.plays, secondsListened: Math.round(t.sec), track: d }; });
      Object.entries(b.artists).forEach(([k, x]) => { m.artists[k] = { name: x.name, artwork: /^https:/.test(x.thumb) ? x.thumb : '', playCount: x.plays, secondsListened: Math.round(x.sec) }; });
      return m;
    });
    const ls = {
      riff_user_nickname: a.name, devsize_favorites: JSON.stringify(portable(g('liked', []))),
      devsize_playlists: JSON.stringify(g('playlists', []).map((p) => ({ id: 'pl_' + p.id, name: p.name, tracks: portable(p.tracks) }))),
      devsize_history: JSON.stringify(portable(g('history', []))), riff_track_trims: JSON.stringify(cuts), soulleak_listen_seconds: String(Math.round(st.total || 0))
    };
    if (a.avatar) ls.riff_user_avatar = a.avatar;
    if (months.length) { ls.soulleak_playback_since = String(Date.now()); ls.soulleak_playback_seeded_v1 = String(Date.now()); }
    try { await saveFile(safeName(a.name) + '.rfacc', 'application/octet-stream', await encodeRfacc({ app: 'Soulleak', version: '1.1', exportedAt: Date.now(), localStorage: ls, indexedDB: { stats: rows, playback: months } })); }
    catch (e) { toast(esc(e.message || 'Export failed')); }
  };

  // ================================================================ look
  const LYRIC_FONTS = { display: ['Bold', "'Bricolage Grotesque', sans-serif"], sans: ['Clean', "'Instrument Sans', sans-serif"], serif: ['Serif', "'Noto Serif', Georgia, serif"], mono: ['Mono', "ui-monospace, 'Roboto Mono', monospace"], hand: ['Script', "'Dancing Script', cursive"] };
  const look = settings.look = Object.assign({ accent: '', glow: 1, bright: 0, font: 'display', lyric: '#ffffff', dim: 0.6, blur: 0, css: '' }, settings.look);
  const wallEl = document.createElement('div'); wallEl.id = 'wall'; $('#app').prepend(wallEl);
  const cssEl = document.createElement('style'); cssEl.id = 'user-css'; document.head.appendChild(cssEl);
  const readable = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) > 150 ? '#0b0a10' : '#ffffff'; };
  hooks.look = () => {
    const r = document.documentElement, st = r.style, set = (k, v) => (v ? st.setProperty(k, v) : st.removeProperty(k));
    const c = /^#[0-9a-f]{6}$/i.test(look.accent) ? look.accent : '';
    set('--accent', c); set('--accent-2', c && `color-mix(in oklab, ${c} 70%, #1a1040)`); set('--accent-soft', c && `color-mix(in srgb, ${c} 35%, white)`); set('--on-accent', c && readable(c));
    set('--glow', String(look.glow));
    [['--surface', 0], ['--surface-2', 0], ['--surface-3', 0]].forEach(([k], i) => set(k, look.bright ? `color-mix(in srgb, white ${Math.round(look.bright * 100) / 10}%, ${['#0b0a10', '#131119', '#1c1925'][i]})` : ''));
    set('--lyric-font', LYRIC_FONTS[look.font][1]); set('--lyric-color', look.lyric);
    const w = raw.get('sl_wallpaper', '');
    r.classList.toggle('has-wall', !!w);
    wallEl.style.backgroundImage = w ? `linear-gradient(rgba(0,0,0,${look.dim}), rgba(0,0,0,${look.dim})), url("${w}")` : '';
    wallEl.style.filter = look.blur ? `blur(${look.blur}px)` : '';
    cssEl.textContent = look.css || '';
  };
  hooks.detail.look = (d, v) => {
    const slider = (k, l, min, max, step, show) => `<div class="slider-row"><label>${l}<span id="lk-${k}-v">${show(look[k])}</span></label><input type="range" id="lk-${k}" min="${min}" max="${max}" step="${step}" value="${look[k]}" style="--p:${(look[k] - min) / (max - min) * 100}%"></div>`;
    const pct = (x) => Math.round(x * 100) + '%', px = (x) => x + ' px';
    const sliders = { glow: [0, 2, 0.05, pct], bright: [0, 1, 0.05, pct], dim: [0, 0.95, 0.05, pct], blur: [0, 30, 1, px] };
    v.innerHTML = `<div class="h2">Colors</div><div class="settings pad"><div class="look-row"><span>Your own accent color</span><input type="color" id="lk-accent" value="${look.accent || '#9a6bff'}"></div>${look.accent ? '<button class="link-btn" id="lk-acc-off">Back to the theme’s color</button>' : ''}
        ${slider('glow', 'Glow', ...sliders.glow)}${slider('bright', 'Panel brightness', ...sliders.bright)}</div>
      <div class="h2">Wallpaper</div><div class="settings pad"><div class="btn-row"><button class="btn" id="lk-wall">${icon('plus')} Choose a picture</button>${raw.get('sl_wallpaper', '') ? '<button class="btn danger" id="lk-wall-off">Remove</button>' : ''}</div>${slider('dim', 'Darken', ...sliders.dim)}${slider('blur', 'Blur', ...sliders.blur)}</div>
      <div class="h2">Lyrics</div><div class="settings pad"><div class="chips" style="margin:0">${Object.entries(LYRIC_FONTS).map(([k, f]) => `<button class="chip${look.font === k ? ' active' : ''}" data-font="${k}" style="font-family:${f[1].replace(/"/g, "'")}">${f[0]}</button>`).join('')}</div><div class="look-row"><span>Color</span><input type="color" id="lk-lyric" value="${look.lyric}"></div></div>
      <div class="h2">Custom CSS</div><div class="settings pad"><textarea class="field" id="lk-css" spellcheck="false" autocapitalize="off" placeholder=".topbar { … }"></textarea><div class="note-line">After you apply, tap Keep within 15 seconds or it switches back, so a mistake can’t lock you out.</div><div class="btn-row" style="margin-top:12px"><button class="btn primary" id="lk-css-go">Apply</button>${look.css ? '<button class="btn danger" id="lk-css-off">Remove</button>' : ''}</div></div>`;
    const save = () => { saveSettings(); hooks.look(); };
    const again = () => { const y = v.scrollTop; SL.showDetail(); v.scrollTop = y; };
    Object.entries(sliders).forEach(([k, [min, max, , show]]) => $('#lk-' + k).addEventListener('input', (e) => { look[k] = +e.target.value; e.target.style.setProperty('--p', (look[k] - min) / (max - min) * 100 + '%'); $(`#lk-${k}-v`).textContent = show(look[k]); save(); }));
    $('#lk-accent').addEventListener('change', (e) => { look.accent = e.target.value; save(); again(); });
    $('#lk-lyric').addEventListener('input', (e) => { look.lyric = e.target.value; save(); });
    if ($('#lk-acc-off')) $('#lk-acc-off').addEventListener('click', () => { look.accent = ''; save(); again(); });
    $$('[data-font]', v).forEach((b) => b.addEventListener('click', () => { look.font = b.dataset.font; save(); again(); }));
    $('#lk-wall').addEventListener('click', async () => {
      const f = await pickFile('image/*'); if (!f) return;
      try { const h = clamp(Math.round(900 * innerHeight / innerWidth), 900, 2100); if (!raw.set('sl_wallpaper', await shrinkImage(f, 900, h, 0.75))) toast('Phone storage is full: couldn’t save'); hooks.look(); again(); } catch (e) { toast(esc(e.message)); }
    });
    if ($('#lk-wall-off')) $('#lk-wall-off').addEventListener('click', () => { raw.del('sl_wallpaper'); hooks.look(); again(); });
    const box = $('#lk-css'); box.value = look.css;
    $('#lk-css-go').addEventListener('click', () => tryCss(box.value, again));
    if ($('#lk-css-off')) $('#lk-css-off').addEventListener('click', () => { look.css = ''; save(); again(); });
  };
  function tryCss(css, done) {
    cssEl.textContent = css; // not saved until it is kept, so restarting the app also undoes it
    const bar = document.createElement('div');
    bar.setAttribute('style', 'all:initial;position:fixed;z-index:2147483647;left:12px;right:12px;bottom:90px;display:flex;gap:10px;align-items:center;padding:12px 14px;border-radius:14px;background:#fff;color:#111;font:600 14px sans-serif');
    bar.innerHTML = '<span style="flex:1">Keep these styles? <span id="css-n">15</span></span><button id="css-keep" style="all:initial;font:700 14px sans-serif;color:#fff;background:#6d3df0;padding:9px 16px;border-radius:10px">Keep</button>';
    document.documentElement.appendChild(bar); // outside <body>, away from most selectors
    let n = 15;
    const end = (keep) => { clearInterval(t); bar.remove(); if (keep) { look.css = css; saveSettings(); toast('Styles saved'); } hooks.look(); done(); };
    const t = setInterval(() => { n -= 1; bar.querySelector('#css-n').textContent = n; if (n <= 0) end(false); }, 1000);
    bar.querySelector('#css-keep').addEventListener('click', () => end(true));
  }

  // ================================================================ fullscreen: cover, beat wave, big lyrics
  const full = document.createElement('div'); full.id = 'immersive'; full.innerHTML = `<div class="im-bg"></div><canvas id="im-wave"></canvas>
    <div class="im-top"><img class="im-cover" alt=""><div class="im-meta"><div class="im-title"></div><div class="im-artist"></div></div><button class="icon-btn" id="im-style" aria-label="Lyrics style">Aa</button><button class="icon-btn" id="im-close" aria-label="Close">${icon('down')}</button></div>
    <div class="im-lyrics"></div><div class="im-ctl"><button class="icon-btn big" id="im-prev" aria-label="Previous">${icon('prev')}</button><button class="play-btn" id="im-play" aria-label="Play"></button><button class="icon-btn big" id="im-next" aria-label="Next">${icon('next')}</button></div>
    <div class="im-pill hidden">${Object.entries(LYRIC_FONTS).map(([k, f]) => `<button data-f="${k}" style="font-family:${f[1].replace(/"/g, "'")}">Aa</button>`).join('')}<input type="color" aria-label="Lyrics color"></div>`;
  $('#app').appendChild(full);
  const im = { open: false, lines: null, at: -1, id: null, lv: { low: 0, mid: 0, high: 0 }, cur: { low: 0, mid: 0, high: 0 } };
  const bars = (hide) => { if (!NATIVE) return; try { const p = Cap.registerPlugin('SystemBars'); (hide ? p.hide({}) : p.show({})).catch(() => {}); } catch (_) { /* older system */ } };
  async function imTrack() {
    const t = current(); if (!im.open || !t || im.id === t.id) return;
    im.id = t.id; im.lines = null; im.at = -1;
    $('.im-cover', full).src = SL.art(t.thumb, 720); $('.im-bg', full).style.backgroundImage = `url("${SL.art(t.thumb, 720).replace(/"/g, '%22')}")`;
    $('.im-title', full).textContent = t.title; $('.im-artist', full).textContent = t.artist;
    const box = $('.im-lyrics', full); box.innerHTML = '';
    const r = await SL.fetchLyrics(t).catch(() => null);
    if (im.id !== t.id) return;
    full.classList.toggle('no-lyrics', !(r && ((r.synced && r.synced.length) || r.plain)));
    if (r && r.synced && r.synced.length) { im.lines = r.synced; box.innerHTML = r.synced.map((l) => `<div class="im-line">${esc(l.text || '♪')}</div>`).join(''); }
    else if (r && r.plain) box.innerHTML = r.plain.split(/\r?\n/).map((l) => `<div class="im-line on">${esc(l) || '&nbsp;'}</div>`).join('');
    box.dir = /[\u0590-\u08FF]/.test(box.textContent) ? 'rtl' : 'ltr';
    box.scrollTop = 0;
  }
  function imFrame(ts) {
    if (!im.open) return;
    requestAnimationFrame(imFrame);
    if (im.lines) {
      const pos = SL.livePos() + 250; let i = -1;
      while (i + 1 < im.lines.length && im.lines[i + 1].t <= pos) i += 1;
      if (i !== im.at) { im.at = i; const box = $('.im-lyrics', full); Array.from(box.children).forEach((e, k) => { e.classList.toggle('on', k === i); }); const e = box.children[Math.max(0, i)]; if (e) box.scrollTo({ top: e.offsetTop - box.clientHeight * 0.4, behavior: 'smooth' }); }
    }
    const c = $('#im-wave'), g = c.getContext('2d'), w = c.width = c.clientWidth, h = c.height = c.clientHeight;
    ['low', 'mid', 'high'].forEach((k) => { im.cur[k] += (im.lv[k] - im.cur[k]) * (im.lv[k] > im.cur[k] ? 0.35 : 0.08); });
    g.globalCompositeOperation = 'lighter';
    [['low', 1.3, 0.0011, 0.5], ['mid', 2.4, 0.0017, 0.32], ['high', 4.1, 0.0026, 0.22]].forEach(([k, waves, speed, alpha]) => {
      const amp = (0.06 + im.cur[k] * 0.8) * h * 0.5;
      g.beginPath(); g.moveTo(0, h);
      for (let x = 0; x <= w; x += 6) { const u = x / w; g.lineTo(x, h * 0.62 - Math.sin(u * waves * 6.283 + ts * speed) * Math.sin(u * 3.1416) * amp - amp * 0.4); }
      g.lineTo(w, h); g.closePath(); g.globalAlpha = alpha; g.fillStyle = look.lyric === '#ffffff' ? getComputedStyle(document.documentElement).getPropertyValue('--accent') : look.lyric; g.fill();
    });
    full.style.setProperty('--beat', im.cur.low.toFixed(3));
  }
  function openFull() {
    if (!current()) { toast('Nothing playing'); return; }
    im.open = true; im.id = null; full.classList.add('open'); bars(true); imState(); imTrack(); requestAnimationFrame(imFrame);
    clearInterval(im.poll); im.poll = setInterval(async () => { if (document.hidden) return; const l = SL.P.playing ? await Soul.levels().catch(() => null) : null; im.lv = l || { low: 0, mid: 0, high: 0 }; }, 70);
  }
  function closeFull() { im.open = false; full.classList.remove('open'); clearInterval(im.poll); bars(false); }
  const imState = () => { if (im.open) $('#im-play').innerHTML = icon(SL.P.playing ? 'pause' : 'play'); };
  hooks.track.push(() => { imTrack(); imState(); }); hooks.state.push(imState);
  hooks.closeFull = () => { if (!im.open) return false; closeFull(); return true; };
  $('#im-close').addEventListener('click', closeFull);
  $('#im-play').addEventListener('click', () => { SL.togglePlay(); imState(); });
  $('#im-prev').addEventListener('click', () => call('previous')); $('#im-next').addEventListener('click', () => call('next'));
  $('#im-style').addEventListener('click', () => $('.im-pill', full).classList.toggle('hidden'));
  $$('[data-f]', full).forEach((b) => b.addEventListener('click', () => { look.font = b.dataset.f; saveSettings(); hooks.look(); }));
  const imColor = $('.im-pill input', full); imColor.value = look.lyric; imColor.addEventListener('input', () => { look.lyric = imColor.value; saveSettings(); hooks.look(); });
  $('#tool-full').addEventListener('click', openFull);

  // ================================================================ floating window, quit
  hooks.pip = () => { if (!current()) { toast('Play something first'); return; } closeSheet(); call('pip'); };
  hooks.quit = async () => {
    flushRecap(); store.set('stats', SL.stats); closeSheet(); SL.closePlayer();
    const e = document.createElement('div'); e.id = 'goodbye'; e.innerHTML = '<svg viewBox="0 0 64 80"><path d="M32 2C32 2 6 30 6 52A26 26 0 0 0 58 52C58 30 32 2 32 2Z" fill="currentColor"/></svg>';
    document.body.appendChild(e);
    await call('quit'); if (!NATIVE) setTimeout(() => e.remove(), 2200);
  };

  // ================================================================ plugins (the desktop plugin API, minus its PC-only parts)
  let plugins = raw.get('sl_plugins', []); const running = new Map(); let subs = [];
  const emitPlugin = (ev, data) => subs.filter((s) => s.ev === ev).forEach((s) => { try { s.cb(data); } catch (e) { pluginError(s.id, e); } });
  const pluginError = (id, e) => { console.error('[plugin]', e); const p = plugins.find((x) => x.id === id); toast(`Plugin ${esc(p ? p.name : '')} failed: ${esc(e && e.message || e)}`); };
  const pTrack = (t) => { const d = toDesktopTrack(t); if (d) d.source = t.source; return d; };
  function pluginApi(p) {
    const pre = `sl_plugin_${p.id}_`;
    return {
      plugin: { file: p.file, name: p.name, author: p.author, version: p.version },
      on(ev, cb) { const s = { ev, cb, id: p.id }; subs.push(s); return () => { subs = subs.filter((x) => x !== s); }; },
      toast: (m) => toast(esc(String(m))),
      addStyle(css) { const s = document.createElement('style'); s.dataset.plugin = p.id; s.textContent = css; document.head.appendChild(s); return () => s.remove(); },
      storage: { get: (k, d) => raw.get(pre + k, d), set: (k, v) => raw.set(pre + k, v) },
      getTrack: () => (current() ? pTrack(current()) : null), isPlaying: () => SL.P.playing, query: (q) => document.querySelector(q),
      sameTrack: (a, b) => !!a && !!b && a.id === b.id && a.platform === b.platform,
      queue: { get: () => SL.Q.tracks.map(pTrack), getIndex: () => SL.Q.index, append: (l) => (l || []).map((t) => SL.fromDesktopTrack(t)).filter(Boolean).map((t) => { SL.addToQueue(t); return t; }) },
      library: { favorites: () => lib.liked.map(pTrack), history: () => lib.history.map(pTrack) },
      api: { search: async (q, o) => ((await Soul.search({ query: q, source: o && o.platform === 'soundcloud' ? 'soundcloud' : 'ytmusic' })).items || []).filter((t) => t.type === 'track').slice(0, (o && o.limit) || 10).map(pTrack) }
    };
  }
  function startPlugin(p) { if (running.has(p.id)) return; try { const api = pluginApi(p); const r = new Function('Soulleak', 'Riff', 'plugin', p.code)(api, api, api.plugin); running.set(p.id, r); } catch (e) { pluginError(p.id, e); } }
  function stopPlugin(p) { const r = running.get(p.id); running.delete(p.id); try { if (r && r.stop) r.stop(); } catch (e) { pluginError(p.id, e); } subs = subs.filter((s) => s.id !== p.id); $$(`style[data-plugin="${p.id}"]`).forEach((s) => s.remove()); }
  hooks.track.push((t) => { if (t) emitPlugin('trackchange', pTrack(t)); });
  let wasPlaying = false; hooks.state.push(() => { if (SL.P.playing !== wasPlaying) { wasPlaying = SL.P.playing; emitPlugin(wasPlaying ? 'play' : 'pause'); } });
  hooks.detail.plugins = (d, v) => {
    v.innerHTML = `<div class="sub" style="margin:4px 0 14px">Plugins made for Soulleak on PC work here if they stick to the player, queue, library and styles. A plugin can see and change everything in the app, so only add ones you trust.</div>
      <button class="btn primary" id="pg-add">${icon('plus')} Add a plugin (.js)</button>
      <div class="settings" style="margin-top:16px">${plugins.map((p) => `<div class="set-row"><div class="grow"><div class="t">${esc(p.name)}</div><div class="d">${esc([p.version && 'v' + p.version, p.author, p.description].filter(Boolean).join(' · '))}</div></div><button class="icon-btn" data-del="${p.id}" aria-label="Delete">${icon('trash')}</button><button class="switch${p.on ? ' on' : ''}" data-on="${p.id}" aria-label="Turn on or off"></button></div>`).join('') || '<div class="set-row"><div class="d">No plugins yet</div></div>'}</div>`;
    const save = () => { raw.set('sl_plugins', plugins); SL.showDetail(); };
    $('#pg-add').addEventListener('click', async () => {
      const f = await pickFile(); if (!f) return;
      if (!/\.js$/i.test(f.name) || f.size > 1048576) { toast('Pick a .js plugin file under 1 MB'); return; }
      const code = await f.text(), head = (code.match(/\/\*[\s\S]*?\*\//) || [''])[0], get = (k) => ((head.match(new RegExp('@' + k + '[ \\t]+([^\\r\\n*]+)')) || [])[1] || '').trim();
      const old = plugins.find((x) => x.file === f.name); if (old) { stopPlugin(old); plugins = plugins.filter((x) => x !== old); }
      plugins.push({ id: uid(), file: f.name, name: get('name') || f.name, author: get('author'), version: get('version'), description: get('description'), code, on: false });
      save(); toast('Added. Turn it on to try it.');
    });
    $$('[data-on]', v).forEach((b) => b.addEventListener('click', () => { const p = plugins.find((x) => x.id === b.dataset.on); p.on = !p.on; if (p.on) startPlugin(p); else stopPlugin(p); save(); }));
    $$('[data-del]', v).forEach((b) => b.addEventListener('click', () => { const p = plugins.find((x) => x.id === b.dataset.del); stopPlugin(p); plugins = plugins.filter((x) => x !== p); save(); }));
  };

  // ================================================================ Listen Together (js/listen-together.js is the desktop module)
  const LT = window.SoulleakLT;
  const el = new EventTarget();
  Object.defineProperties(el, {
    currentTime: { get: () => SL.livePos() / 1000, set: (v) => { SL.P.position = v * 1000; SL.P.at = performance.now(); call('seek', { position: v }); } },
    playbackRate: { get: () => SL.P.speed || 1 }, duration: { get: () => SL.P.duration / 1000 }, readyState: { get: () => (SL.P.buffering ? 1 : 4) }
  });
  const ltPing = () => { ['timeupdate', 'playing'].forEach((n) => el.dispatchEvent(new Event(n))); LT.notify('state'); };
  hooks.track.push(ltPing); hooks.state.push(ltPing); hooks.seek.push(() => el.dispatchEvent(new Event('seeked')));
  let held = false;
  // Songs without a link of their own (from Spotify, Deezer, Apple Music) are shared by name, and each app finds them.
  // Their id must stay the same while the song loads, or the room would take it for a new song each time.
  function ltTrack(t) {
    if (!t) return null;
    if (t.lt || !/^m:|^sp:/.test(t.id || '')) { const d = toDesktopTrack(t); if (!d.unmatched) return d; }
    const d = toDesktopTrack(Object.assign({}, t, { playUrl: '', url: '' })); delete d.unmatched;
    if (!/^sp:/.test(t.id || '')) { let h = 2166136261; for (const c of String(t.id || t.title)) h = Math.imul(h ^ c.codePointAt(0), 16777619); d.id = 'sp_m' + (h >>> 0).toString(16).padStart(8, '0'); }
    return d;
  }
  // A SoundCloud song from the desktop app may only have its number.
  function ltSoundCloud(d) {
    const n = d.platform === 'soundcloud' && ((String(d.url || '').match(/tracks(?:\/|:|%3A)+(\d{5,})/i) || [])[1] || (!d.url && /^\d{5,}$/.test(d.id) && d.id));
    return n ? { id: 'api.soundcloud.com/tracks/' + n, url: 'https://api.soundcloud.com/tracks/' + n, title: d.title || '', artist: d.artist || '', duration: Number(d.duration) || 0, thumb: d.thumbnail || d.cover || '', source: 'soundcloud' } : null;
  }
  LT.attach({
    audio: () => el,
    nickname: () => { const a = SL.currentAccount(); return a && a.name !== 'Main account' ? a.name : ''; },
    getTrack: () => ltTrack(current()),
    isPlaying: () => SL.P.playing || SL.P.ended, // a guest whose song just ended is waiting for the host, not paused
    isLoading: () => SL.P.buffering,
    playTrack: (d) => {
      const t = ltSoundCloud(d) || SL.fromDesktopTrack(d); if (!t) return null;
      t.lt = { id: String(d.id), platform: d.platform, url: d.url || '' };
      // Already in the queue: it goes by the room's name for it from now on, or the two apps would never agree.
      const i = SL.Q.tracks.findIndex((x) => x.id === t.id); if (i >= 0) SL.Q.tracks[i] = Object.assign({}, SL.Q.tracks[i], { lt: t.lt });
      return SL.playInserted(t);
    },
    play: () => { SL.P.playing = true; return call('play'); }, pause: () => { SL.P.playing = false; call('pause'); },
    toast: (m) => toast(esc(m)),
    onRoom: (guest) => { if (guest !== held) { held = guest; call('setHold', { enabled: guest }); } }
  });
  hooks.openTogether = () => { SL.closePlayer(); closeSheet(); $('#btn-ob-together').click(); };
  hooks.closeTogether = () => { if (!$('#ob-lt').classList.contains('open')) return false; $('#ob-lt-close').click(); return true; };

  // ================================================================ start
  hooks.openLanguage = () => {
    openSheet('<div class="sheet-title">Language</div>' + [['en', 'English'], ['ru', 'Русский'], ['uk', 'Українська']].map(([k, n]) => item(k, (settings.lang || 'en') === k ? 'check' : 'lyrics', n)).join(''), 'menu');
    onItems((k) => { settings.lang = k; saveSettings(); location.reload(); });
  };
  hooks.look();
  window.addEventListener('load', () => { Soul.downloads().then(applyList).catch(() => {}); plugins.filter((p) => p.on).forEach(startPlugin); emitPlugin('ready'); });
  SL.test = { parseApple, importLink, toDesktopTrack, encodeRfacc, parseJsonPlaylists, recap: () => recap, dl };
})();

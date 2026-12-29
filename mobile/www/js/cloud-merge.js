// Soulleak Cloud, phone side: turning what changed on this phone into changes to the cloud library.
//
// The cloud holds the desktop app's own format, with things the phone has no use for (local files, song order,
// covers, settings). So the phone never uploads "its version" of the library. It remembers what it had after the
// last sync (the snapshot), works out what was added, removed or renamed here since, and makes only those changes
// to the cloud copy. Everything else in the cloud goes back exactly as it came.
//
// Without a snapshot (first sync, or one that can't be trusted) nothing is ever removed: it is a plain union.
(function (root) {
  'use strict';
  const arr = (x) => (Array.isArray(x) ? x.filter((v) => v != null) : []);
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const parse = (s) => { try { return obj(JSON.parse(s)); } catch (_) { return {}; } };
  const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[([]\s*(?:feat|ft|prod|with)\b[^)\]]*[)\]]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const firstArtist = (a) => String(a || '').split(/,|;|&| feat\.? | ft\.? /i)[0].trim();
  const loose = (t) => norm(t.title) + '|' + norm(firstArtist(t.artist));
  const canon = (t) => (t.id ? `${t.platform || 'ytmusic'}:${t.id}` : '');
  const isLocal = (t) => t.source === 'local' || /^(?:content|file):/.test(t.url || '');

  // Whatever is stored, the code below gets lists where it expects lists. Unknown fields are kept.
  function readVault(v) {
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    v = Object.assign({}, obj(v));
    v.playlists = arr(v.playlists).filter((p) => typeof p === 'object').map((p) => Object.assign({}, p, { tracks: arr(p.tracks).filter((t) => typeof t === 'object') }));
    ['favorites', 'history'].forEach((k) => { v[k] = arr(v[k]).filter((t) => typeof t === 'object'); });
    v.stats = arr(v.stats).filter((r) => r.key != null);
    v.playback = arr(v.playback).filter((r) => r.month);
    v.prefs = obj(v.prefs);
    return v;
  }
  const hasLibrary = (v) => !!v && (arr(v.playlists).length > 0 || arr(v.favorites).length > 0);
  const hasData = (v) => hasLibrary(v) || (!!v && arr(v.stats).some((r) => r.key === 'total' && r.seconds > 0));

  // The phone's numbers, flat: { total, a:<artist>, s:<song id> } -> seconds.
  function flatStats(st) {
    const out = { total: Number(st.total) || 0 };
    Object.entries(obj(st.artists)).forEach(([k, v]) => { const a = firstArtist(k).toLowerCase(); if (a) out['a:' + a] = (out['a:' + a] || 0) + (Number(v) || 0); });
    Object.entries(obj(st.songs)).forEach(([k, v]) => { out['s:' + k] = Number(v) || 0; });
    return out;
  }
  function flatMonths(recap) {
    const out = {};
    Object.entries(obj(recap)).forEach(([m, b]) => {
      const f = out[m] = { total: Number(b.totalSeconds) || 0, t: {}, a: {} };
      Object.entries(obj(b.tracks)).forEach(([k, x]) => { f.t[k] = [x.plays || 0, x.sec || 0]; });
      Object.entries(obj(b.artists)).forEach(([k, x]) => { f.a[k] = [x.plays || 0, x.sec || 0]; });
    });
    return out;
  }
  const idsOf = (list) => arr(list).filter((t) => !isLocal(t)).map((t) => t.id);

  // What this phone has right now, in the shape the next sync compares against.
  function snapshotOf(phone, now) {
    const playlists = {};
    arr(phone.playlists).forEach((p) => { if (p.cid) playlists[p.cid] = { name: p.name, ids: idsOf(p.tracks) }; });
    return { at: now, playlists, liked: idsOf(phone.liked), history: arr(phone.history).length, stats: flatStats(obj(phone.stats)), months: flatMonths(phone.recap), trims: clone(obj(phone.trims)) };
  }

  // Ties cloud songs to phone songs. `conv` = { fromDesktop, toDesktop, desktopKey, fromDesktopKey }.
  function indexVaults(conv, vaults) {
    const original = new Map(), toPhone = new Map(), toCloud = new Map();
    const add = (t) => {
      const p = conv.fromDesktop(t); if (!p) return;
      const k = canon(t);
      if (!original.has(p.id)) original.set(p.id, t);
      if (k) { if (!toPhone.has(k)) toPhone.set(k, p.id); if (!toCloud.has(p.id)) toCloud.set(p.id, k); }
    };
    vaults.forEach((v) => {
      if (!v) return;
      v.playlists.forEach((p) => { p.tracks.forEach(add); arr(p.mergedFrom).forEach((m) => arr(m && m.tracks).forEach(add)); });
      v.favorites.forEach(add); v.history.forEach(add);
      v.playback.forEach((m) => Object.values(obj(m.tracks)).forEach((x) => { if (x && x.track && x.track.id) add(x.track); }));
    });
    return {
      phoneId: (t) => { const p = conv.fromDesktop(t); return p ? p.id : null; },
      // The cloud's own copy of a song when it has one, so nothing about it is lost; else a new entry.
      song: (t, addedAt) => {
        const o = original.get(t.id);
        const d = o ? clone(o) : conv.toDesktop(t);
        delete d.playedAt; delete d.unmatched;
        d.addedAt = addedAt;
        return d;
      },
      cloudKey: (id) => toCloud.get(id) || conv.desktopKey(id),
      phoneKey: (k) => toPhone.get(k) || conv.fromDesktopKey(k)
    };
  }

  /**
   * Applies this phone's changes to the cloud library.
   * @returns { vault, changed, removed, known, sent }: removed = songs that would leave the cloud, of `known`.
   *          Phone playlists get their cloud id in `cid`.
   */
  function push(cloudIn, base, snap, phone, conv, now) {
    let cloud = readVault(cloudIn);
    if (base) {
      // A list that is suddenly empty in the cloud is a damaged row, not "the PC deleted everything" (same rule as desktop).
      base = readVault(base);
      cloud = Object.assign({}, cloud);
      let healed = false;
      ['playlists', 'favorites'].forEach((k) => { if (base[k].length && !cloud[k].length) { cloud[k] = clone(base[k]); healed = true; } });
      cloud._healed = healed;
    }
    const out = clone(cloud);
    let changed = !!cloud._healed; delete out._healed;
    const ix = indexVaults(conv, [cloud, base]);
    let removed = 0, known = snap ? snap.liked.length : 0;
    if (snap) Object.values(snap.playlists).forEach((p) => { known += p.ids.length; });

    const editSongs = (list, had, nowTracks, newFirst) => {
      const nowIds = new Set(nowTracks.map((t) => t.id));
      let kept = list;
      if (had) {
        const gone = new Set(had.filter((id) => !nowIds.has(id)));
        if (gone.size) { kept = list.filter((t) => !gone.has(ix.phoneId(t))); if (kept.length !== list.length) { changed = true; removed += list.length - kept.length; } }
      }
      const hadIds = new Set(had || []);
      const there = new Set(kept.map(ix.phoneId));
      const thereLoose = had ? null : new Set(kept.map(loose));
      const fresh = nowTracks.filter((t) => !hadIds.has(t.id) && !there.has(t.id) && !(thereLoose && thereLoose.has(loose(t))));
      if (!fresh.length) return kept;
      changed = true;
      const added = fresh.map((t, i) => ix.song(t, t.addedAt || now - i));
      return newFirst ? added.concat(kept) : kept.concat(added);
    };

    // ---- playlists
    const byId = () => new Map(out.playlists.filter((p) => p.id).map((p) => [p.id, p]));
    const own = arr(phone.playlists);
    if (snap) {
      const here = new Set(own.map((p) => p.cid).filter(Boolean));
      Object.keys(snap.playlists).forEach((cid) => {
        if (here.has(cid)) return;
        const i = out.playlists.findIndex((p) => p.id === cid);
        if (i >= 0) { removed += out.playlists[i].tracks.length; out.playlists.splice(i, 1); changed = true; }
      });
    }
    const newPlaylist = (p) => {
      const d = { id: p.cid || 'pl_' + now.toString(36) + String(p.id).replace(/\W/g, ''), name: p.name, tracks: arr(p.tracks).filter((t) => !isLocal(t)).map((t, i) => ix.song(t, t.addedAt || now - i)) };
      if (/^https:/.test(p.cover || '')) d.cover = p.cover;
      if (arr(p.mergedFrom).length) d.mergedFrom = p.mergedFrom.map(newPlaylist);
      return d;
    };
    const dropped = [];
    const taken = new Set(own.map((p) => p.cid).filter(Boolean));
    own.forEach((p) => {
      let c = p.cid && byId().get(p.cid);
      const s = snap && p.cid && snap.playlists[p.cid];
      if (!c && s) { dropped.push(p.cid); return; } // deleted on the PC since the last sync
      if (!c && !snap) { // first sync: the same playlist may be here already, from an account file
        c = out.playlists.find((x) => x.id && !taken.has(x.id) && norm(x.name) && norm(x.name) === norm(p.name));
        if (c) { p.cid = c.id; taken.add(c.id); }
      }
      if (!c) { const d = newPlaylist(p); p.cid = d.id; out.playlists.push(d); changed = true; return; }
      if (s && p.name !== s.name && p.name !== c.name) { c.name = p.name; changed = true; }
      c.tracks = editSongs(c.tracks, s ? s.ids : null, arr(p.tracks).filter((t) => !isLocal(t)), true); // new songs go on top, like desktop 1.1.25
    });
    // ---- liked songs (newest first)
    out.favorites = editSongs(out.favorites, snap ? snap.liked : null, arr(phone.liked).filter((t) => !isLocal(t)), true);

    // ---- history
    if (snap && snap.history && !arr(phone.history).length) {
      const left = out.history.filter((t) => (t.playedAt || 0) > snap.at);
      if (left.length !== out.history.length) { out.history = left; changed = true; }
    }
    arr(phone.history).filter((t) => t.at && !isLocal(t) && (!snap || t.at > snap.at)).reverse().forEach((t) => {
      const old = out.history.find((x) => ix.phoneId(x) === t.id);
      if (old && (old.playedAt || 0) >= t.at) return;
      const d = ix.song(t, now); delete d.addedAt; d.playedAt = t.at;
      out.history = [d].concat(out.history.filter((x) => x !== old));
      changed = true;
    });
    out.history.sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0));
    if (out.history.length > 100) out.history.length = 100;

    // ---- listening time: what was heard here since the last sync is added on top
    const cur = flatStats(obj(phone.stats)), sent = {};
    const rows = new Map(out.stats.map((r) => [r.key, r]));
    const titles = new Map();
    arr(phone.history).concat(arr(phone.liked), ...own.map((p) => arr(p.tracks))).forEach((t) => titles.set(t.id, t));
    Object.entries(cur).forEach(([k, v]) => {
      const key = k === 'total' ? 'total' : k[0] === 'a' ? 'artist:' + k.slice(2) : 'song:' + ix.cloudKey(k.slice(2));
      const row = rows.get(key), had = row ? Number(row.seconds) || 0 : 0;
      const add = snap ? Math.floor(v - (snap.stats[k] || 0)) : Math.floor(v) - had;
      if (!(add >= 1)) return;
      sent[k] = add;
      if (row) row.seconds = had + add;
      else {
        const t = k[0] === 's' && titles.get(k.slice(2));
        const label = k === 'total' ? 'All listening' : k[0] === 'a' ? k.slice(2) : t ? `${t.title}${t.artist ? ' by ' + firstArtist(t.artist) : ''}` : '';
        const n = { key, seconds: add, label }; rows.set(key, n); out.stats.push(n);
      }
      changed = true;
    });

    // ---- Soul Playback months, the same way
    Object.entries(flatMonths(phone.recap)).forEach(([m, f]) => {
      const s = (snap && snap.months[m]) || { total: 0, t: {}, a: {} };
      let row = out.playback.find((r) => r.month === m);
      if (!snap && row && (row.totalSeconds || 0) >= f.total) return;
      if (!snap && row) { out.playback = out.playback.filter((r) => r !== row); row = null; }
      if (!(f.total - s.total >= 1)) return;
      if (!row) { row = { month: m, totalSeconds: 0, tracks: {}, artists: {} }; out.playback.push(row); }
      row.tracks = obj(row.tracks); row.artists = obj(row.artists);
      row.totalSeconds = Math.round((row.totalSeconds || 0) + f.total - s.total);
      const src = phone.recap[m];
      Object.entries(f.t).forEach(([id, [pl, sec]]) => {
        const o = s.t[id] || [0, 0], dp = Math.max(0, pl - o[0]), ds = Math.max(0, Math.round(sec - o[1]));
        if (!dp && !ds) return;
        const k = ix.cloudKey(id), t = src.tracks[id];
        if (isLocal(t)) return;
        const d = ix.song(t, now); delete d.addedAt;
        const x = row.tracks[k] || (row.tracks[k] = { id: k, title: d.title, artist: d.artist, artwork: /^https:/.test(d.thumbnail || '') ? d.thumbnail : '', sourceUrl: d.url || '', platform: d.platform, playCount: 0, secondsListened: 0, track: d });
        x.playCount = (x.playCount || 0) + dp; x.secondsListened = (x.secondsListened || 0) + ds;
      });
      Object.entries(f.a).forEach(([k, [pl, sec]]) => {
        const o = s.a[k] || [0, 0], dp = Math.max(0, pl - o[0]), ds = Math.max(0, Math.round(sec - o[1]));
        if (!dp && !ds) return;
        const a = src.artists[k], x = row.artists[k] || (row.artists[k] = { name: a.name, artwork: /^https:/.test(a.thumb || '') ? a.thumb : '', playCount: 0, secondsListened: 0 });
        x.playCount = (x.playCount || 0) + dp; x.secondsListened = (x.secondsListened || 0) + ds;
      });
      changed = true;
    });

    // ---- trims
    const cuts = parse(out.prefs.riff_track_trims), mine = obj(phone.trims), was = snap ? snap.trims : {};
    let cutsChanged = false;
    new Set([...Object.keys(mine), ...Object.keys(was)]).forEach((id) => {
      if (/^(?:content|file|local):/.test(id)) return;
      const a = mine[id], b = was[id], k = ix.cloudKey(id);
      if (a && b && a.start === b.start && a.end === b.end) return;
      if (a) { if (!snap && cuts[k]) return; cuts[k] = { start: a.start || 0, end: a.end || 0, updatedAt: now }; cutsChanged = true; }
      else if (cuts[k]) { delete cuts[k]; cutsChanged = true; }
    });
    if (cutsChanged) { out.prefs.riff_track_trims = JSON.stringify(cuts); changed = true; }

    return { vault: out, changed, removed, known, sent, dropped };
  }

  /** The library as this phone should have it, from the cloud copy. Songs the phone already has keep their own details. */
  function pull(vaultIn, phone, conv) {
    const v = readVault(vaultIn), ix = indexVaults(conv, [v]);
    const mine = new Map();
    const note = (t) => { if (t && t.id && !mine.has(t.id)) mine.set(t.id, t); };
    arr(phone.playlists).forEach((p) => arr(p.tracks).forEach(note)); arr(phone.liked).forEach(note);
    const songs = (list, extra) => {
      const seen = new Set(), out = [];
      list.forEach((d) => {
        const t = conv.fromDesktop(d);
        if (!t || seen.has(t.id)) return;
        seen.add(t.id);
        const have = mine.get(t.id);
        const s = conv.slim(have || t); if (!s.thumb) s.thumb = t.thumb || '';
        delete s.addedAt; if (typeof d.addedAt === 'number') s.addedAt = d.addedAt; // the date belongs to this list
        out.push(s);
      });
      return out.concat(arr(extra).filter(isLocal));
    };
    const old = new Map(arr(phone.playlists).filter((p) => p.cid).map((p) => [p.cid, p]));
    const cover = (c, was) => (/^https?:/.test(c || '') || (/^data:image\//.test(c || '') && c.length < 60000) ? c : (was && was.cover) || '');
    const part = (p) => ({ id: conv.uid(), cid: p.id, name: String(p.name || 'Playlist'), cover: cover(p.cover), tracks: songs(arr(p.tracks)), created: Date.now() });
    const made = v.playlists.filter((p) => p.id).map((p) => {
      const was = old.get(p.id);
      const n = Object.assign({ id: conv.uid(), created: Date.now(), from: 'cloud' }, was || {}, { cid: p.id, name: String(p.name || p.title || 'Playlist'), cover: cover(p.cover, was), tracks: songs(p.tracks, was && was.tracks) });
      if (arr(p.mergedFrom).length) n.mergedFrom = (was && was.mergedFrom) || p.mergedFrom.map(part); else delete n.mergedFrom;
      return n;
    });
    // Playlists keep the place they have on this phone; new ones from the PC follow.
    const place = new Map(arr(phone.playlists).map((p, i) => [p.cid, i]));
    made.sort((a, b) => (place.has(a.cid) ? place.get(a.cid) : 1e6) - (place.has(b.cid) ? place.get(b.cid) : 1e6));

    const history = [], seen = new Set();
    v.history.forEach((d) => { const t = conv.fromDesktop(d); if (t && !seen.has(t.id)) { seen.add(t.id); history.push(Object.assign(conv.slim(mine.get(t.id) || t), { at: d.playedAt || 0 })); } });
    arr(phone.history).filter(isLocal).forEach((t) => history.push(t));
    history.sort((a, b) => (b.at || 0) - (a.at || 0));

    const stats = { total: 0, artists: {}, songs: {} };
    v.stats.forEach((r) => {
      const s = Number(r.seconds) || 0, k = String(r.key);
      if (k === 'total') stats.total = s;
      else if (k.startsWith('artist:')) stats.artists[k.slice(7)] = s;
      else if (k.startsWith('song:')) { const id = ix.phoneKey(k.slice(5)); stats.songs[id] = (stats.songs[id] || 0) + s; }
    });
    const trims = {};
    Object.entries(obj(phone.trims)).forEach(([k, x]) => { if (/^(?:content|file|local):/.test(k)) trims[k] = x; });
    Object.entries(parse(v.prefs.riff_track_trims)).forEach(([k, x]) => { if (x && (x.start || x.end)) trims[ix.phoneKey(k)] = { start: +x.start || 0, end: +x.end || 0 }; });
    return { playlists: made, liked: songs(v.favorites, arr(phone.liked).filter(isLocal)), history, stats, trims, recap: conv.importRecap(v.playback), avatar: v.prefs.riff_user_avatar || '' };
  }

  const api = { push, pull, snapshotOf, flatStats, flatMonths, readVault, hasLibrary, hasData, idsOf };
  root.SoulCloudMerge = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

// Swipe a song right to queue it, and pick several songs at once.
(function () {
  'use strict';
  const SL = window.SL;
  const { $, $$, esc, icon, toast, lib, saveLib, slim, songs, hooks, call } = SL;

  // ================================================================ swipe right = add to queue (like Spotify)
  const GO = 76;
  let s = null;
  document.addEventListener('touchstart', (e) => {
    s = null;
    if (e.touches.length !== 1 || hooks.selecting()) return;
    const row = e.target.closest('.row[data-i]');
    if (!row || !row.parentElement.dataset.list || row.closest('.sheet')) return;
    s = { row, x: e.touches[0].clientX, y: e.touches[0].clientY, on: false, dx: 0 };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!s) return;
    const dx = e.touches[0].clientX - s.x, dy = e.touches[0].clientY - s.y;
    if (!s.on) {
      if (Math.abs(dy) > 10 || dx < -10) { s = null; return; }
      if (dx < 12 || dx < Math.abs(dy) * 1.4) return;
      s.on = true;
      s.bg = document.createElement('div'); s.bg.className = 'swipe-bg'; s.bg.innerHTML = icon('addQueue');
      s.bg.style.top = s.row.offsetTop + 'px'; s.bg.style.height = s.row.offsetHeight + 'px';
      s.row.parentElement.appendChild(s.bg); s.row.classList.add('swiping');
    }
    if (e.cancelable) e.preventDefault();
    s.dx = Math.max(0, dx - 12);
    const x = s.dx < 110 ? s.dx : 110 + (s.dx - 110) * 0.2;
    s.row.style.transform = `translateX(${x}px)`;
    const ready = s.dx >= GO;
    if (ready !== s.ready) { s.ready = ready; s.bg.classList.toggle('ready', ready); if (ready && navigator.vibrate) navigator.vibrate(10); }
  }, { passive: false });
  const end = (cancel) => {
    if (!s || !s.on) { s = null; return; }
    const { row, bg, ready } = s; s = null;
    SL.muteClick();
    row.style.transition = 'transform 0.22s var(--ease)'; row.style.transform = '';
    setTimeout(() => { row.style.transition = ''; row.classList.remove('swiping'); bg.remove(); }, 230);
    if (!ready || cancel) return;
    const l = SL.lists[row.parentElement.dataset.list], t = l && l.tracks[Number(row.dataset.i)];
    if (t) SL.addToQueue(t);
  };
  document.addEventListener('touchend', () => end(false), { passive: true });
  document.addEventListener('touchcancel', () => end(true), { passive: true });

  // ================================================================ select songs
  let sel = null; // { box, list, picked:Set of positions }
  const bar = document.createElement('div'); bar.id = 'selbar'; bar.className = 'hidden'; $('#app').appendChild(bar);
  hooks.selecting = () => !!sel;
  hooks.startSelect = (box, first) => {
    const list = box && SL.lists[box.dataset.list];
    if (!list || !list.tracks.length) return;
    sel = { box, list, tracks: list.tracks.slice(), picked: new Set() };
    box.classList.add('selecting'); document.body.classList.add('sel-on');
    if (first != null) sel.picked.add(first);
    paint(true);
  };
  hooks.stopSelect = () => {
    if (!sel) return false;
    sel.box.classList.remove('selecting'); $$('.row.picked', sel.box).forEach((r) => r.classList.remove('picked'));
    sel = null; bar.classList.add('hidden'); document.body.classList.remove('sel-on');
    return true;
  };
  hooks.rowTap = (row, list, i) => {
    if (!sel || list !== sel.list) return false;
    if (sel.picked.has(i)) sel.picked.delete(i); else sel.picked.add(i);
    paint();
    return true;
  };
  const chosen = () => Array.from(sel.picked).sort((a, b) => a - b).map((i) => sel.tracks[i]).filter(Boolean);
  function paint(build) {
    const n = sel.picked.size, all = n === sel.tracks.length, ctx = sel.list.ctx, key = sel.box.dataset.list;
    $$('.row[data-i]', sel.box).forEach((r) => r.classList.toggle('picked', sel.picked.has(Number(r.dataset.i))));
    const canRemove = (ctx && ctx.playlist) || key === 'liked' || key === 'history' || key === 'downloads';
    if (build) {
      bar.innerHTML = `<div class="sel-top"><button class="icon-btn" data-s="x" aria-label="Done">${icon('x')}</button><b></b><button class="btn sm" data-s="all"></button></div>
        <div class="sel-acts">${[['queue', 'addQueue', 'Queue'], ['next', 'playNext', 'Play next'], ['pl', 'plus', 'Playlist'], ['like', 'heart', 'Like'], ['dl', 'download', 'Download'], canRemove && ['rm', 'trash', 'Remove']].filter(Boolean).map(([id, ic, t]) => `<button data-s="${id}"${id === 'rm' ? ' class="danger"' : ''}>${icon(ic)}<span>${t}</span></button>`).join('')}</div>`;
      bar.classList.remove('hidden');
    }
    $('b', bar).textContent = n ? `${songs(n)} selected` : 'Tap songs to select them';
    $('[data-s="all"]', bar).textContent = all ? 'Select none' : 'Select all';
    $$('.sel-acts button', bar).forEach((b) => { b.disabled = !n; });
  }
  bar.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-s]'); if (!b || !sel) return;
    const a = b.dataset.s;
    if (a === 'x') { hooks.stopSelect(); return; }
    if (a === 'all') { if (sel.picked.size === sel.tracks.length) sel.picked.clear(); else sel.tracks.forEach((_, i) => sel.picked.add(i)); paint(); return; }
    const list = chosen(); if (!list.length) return;
    const had = SL.Q.index >= 0;
    if (a === 'queue' || a === 'next') { SL.queueSongs(list, a === 'next'); if (had) toast(a === 'next' ? `${songs(list.length)} playing next` : `${songs(list.length)} added to queue`); hooks.stopSelect(); }
    else if (a === 'pl') SL.openAddToPlaylist(list, () => hooks.stopSelect());
    else if (a === 'like') {
      const have = new Set(lib.liked.map((t) => t.id)), fresh = list.filter((t) => !have.has(t.id) && have.add(t.id));
      if (fresh.length) { lib.liked = fresh.map(SL.added).concat(lib.liked); saveLib('liked'); SL.refreshLikes(); }
      toast(fresh.length ? `Added ${songs(fresh.length)} to Liked songs` : 'Already in Liked songs'); hooks.stopSelect();
    } else if (a === 'dl') { hooks.stopSelect(); hooks.downloadAll(list); }
    else if (a === 'rm') remove(list);
  });
  function remove(list) {
    const key = sel.box.dataset.list, ctx = sel.list.ctx, y = $('#view-detail').scrollTop;
    const pl = ctx && ctx.playlist && lib.playlists.find((p) => p.id === ctx.playlist);
    const where = pl ? `“${esc(pl.name)}”` : key === 'liked' ? 'Liked songs' : key === 'history' ? 'Recently played' : 'your downloads';
    const run = async () => {
      const gone = new Set(list.map((t) => t.id)), stay = (l) => l.filter((t) => !gone.has(t.id));
      hooks.stopSelect();
      if (pl) { pl.tracks = stay(pl.tracks); saveLib('playlists'); }
      else if (key === 'liked') { lib.liked = stay(lib.liked); saveLib('liked'); SL.refreshLikes(); }
      else if (key === 'history') { lib.history = stay(lib.history); saveLib('history'); }
      else { for (const t of list) await hooks.removeDownload(t); }
      SL.showDetail(); $('#view-detail').scrollTop = y;
      toast(`Removed ${songs(list.length)}`);
    };
    if (list.length < 5) { run(); return; }
    SL.openSheet(`<div class="sheet-title">Remove ${songs(list.length)} from ${where}?</div><div class="sub" style="margin-bottom:14px">${key === 'downloads' ? 'They stay in your library and can be downloaded again.' : 'This can’t be undone.'}</div>
      <div class="btn-row" style="justify-content:flex-end"><button class="btn" id="sel-no">Cancel</button><button class="btn danger" id="sel-yes">Remove</button></div>`, 'prompt');
    $('#sel-no').addEventListener('click', SL.closeSheet);
    $('#sel-yes').addEventListener('click', () => { SL.closeSheet(); run(); });
  }
})();

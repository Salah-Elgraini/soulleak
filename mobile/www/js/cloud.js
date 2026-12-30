// Soulleak Cloud on the phone: the same username and password as the desktop app (1.1.22 and later). Playlists, liked
// songs, history, listening time (rank), Soul Playback and trims stay in step with the PC.
//
// The login lives on the native side (CloudClient.java), which keeps the session encrypted; this page never sees it.
// cloud-merge.js decides what changes. Everything keeps working offline and catches up later.
(function () {
  'use strict';
  const SL = window.SL, M = window.SoulCloudMerge;
  const { Soul, $, $$, esc, icon, toast, lib, stats, hooks, raw, store, slim, songs, openSheet, closeSheet, uid } = SL;
  const LINK = 'sl_cloud_link', DEBOUNCE = 5000, PERIODIC = 10 * 60000, CHECK = 2 * 60000;
  const conv = {
    uid, slim, fromDesktop: SL.fromDesktopTrack, toDesktop: hooks.desktop.toDesktopTrack,
    desktopKey: hooks.desktop.desktopKey, fromDesktopKey: hooks.desktop.fromDesktopKey, importRecap: hooks.importRecap
  };
  let user = null;                       // { username, userId } when signed in
  let link = raw.get(LINK, null);        // { userId, accountId, last }: which account on this phone it belongs to
  let busy = false, again = false, error = '', offline = false, applying = false, dirty = false;
  let lastHead = null, lastFull = 0, lastCheck = 0, timer = null, waitingAnswer = false;
  let recovery = '', afterCode = null;   // a recovery code not saved yet: only ever in memory

  // ---------------------------------------------------------------- what the last sync looked like (IndexedDB)
  function db(mode, fn) {
    return new Promise((res, rej) => {
      const o = indexedDB.open('soulleak-cloud', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('state');
      o.onerror = () => rej(o.error);
      o.onsuccess = () => {
        const tx = o.result.transaction('state', mode), r = fn(tx.objectStore('state'));
        tx.oncomplete = () => { o.result.close(); res(r && r.result); };
        tx.onerror = tx.onabort = () => { o.result.close(); rej(tx.error); };
      };
    });
  }
  const stateKey = () => `${user.userId}|${SL.activeAccountId()}`;
  const genKey = () => 'sl_cloud_gen__' + SL.activeAccountId();
  async function loadState() {
    const s = await db('readonly', (o) => o.get(stateKey())).catch(() => null);
    // The library and this mark are written together. If Android lost the last writes, the marks differ, and what
    // is missing here must not be read as "deleted on the phone".
    return s && s.snap && s.gen === raw.get(genKey(), null) ? s : s ? { vault: s.vault } : null;
  }
  async function saveState(vault, snap) {
    const gen = uid() + uid();
    if (!raw.set(genKey(), gen)) throw new Error('Phone storage is full');
    await db('readwrite', (o) => o.put({ vault, snap, gen }, stateKey()));
  }

  // ---------------------------------------------------------------- syncing
  const linked = () => !!user && !!link && link.userId === user.userId && link.accountId === SL.activeAccountId();
  const phoneNow = () => { if (hooks.flush) hooks.flush(); return { playlists: lib.playlists, liked: lib.liked, history: lib.history, stats: JSON.parse(JSON.stringify(stats)), recap: JSON.parse(JSON.stringify(hooks.recap())), trims: SL.trims() }; };
  const signature = () => JSON.stringify([lib.playlists.map((p) => [p.id, p.name, p.tracks.map((t) => t.id)]), lib.liked.map((t) => t.id), lib.history.length ? 1 : 0, SL.trims()]);
  const freshOnly = (p) => ({ playlists: JSON.parse(JSON.stringify(p.playlists)), liked: p.liked.slice(), history: p.history.slice(), stats: p.stats, recap: p.recap, trims: JSON.parse(JSON.stringify(p.trims)) });
  const native = async (method, args) => {
    const r = await Soul[method](args || {});
    if (!r || r.ok === false) { const e = new Error((r && r.error) || 'Soulleak Cloud didn’t answer'); Object.assign(e, r || {}); throw e; }
    return r;
  };
  const readRows = (text) => { const rows = JSON.parse(text || '[]'); const row = Array.isArray(rows) ? rows[0] : null; return row ? { vault: row.vault_data || null, updatedAt: row.updated_at || null } : { vault: null, updatedAt: null }; };

  function schedule(ms) {
    if (!linked()) return;
    clearTimeout(timer);
    timer = setTimeout(() => sync('change'), ms == null ? DEBOUNCE : ms);
  }
  hooks.libChanged = () => { if (applying) return; dirty = true; schedule(); };

  async function sync(reason, choice) {
    if (!linked()) return false;
    if (busy) { again = true; return false; }
    if (waitingAnswer && reason !== 'answer') return false;
    busy = true; error = ''; clearTimeout(timer); card();
    let retry = 0;
    try {
      const got = readRows((await native('cloudPull')).text);
      const state = await loadState();
      const now = Date.now(), before = signature(), phone = freshOnly(phoneNow());
      const cloudHas = M.hasData(M.readVault(got.vault)), base = state && state.vault;
      // Nothing here at all: a new or wiped phone. The cloud library is restored, never emptied.
      const empty = !phone.playlists.length && !phone.liked.length;
      const snap = choice === 'restore' || empty ? null : state && state.snap;
      const plan = M.push(cloudHas ? got.vault : base || got.vault, cloudHas ? base : null, snap, phone, conv, now);
      plan.from = state && state.snap ? state.snap.stats.total || 0 : null;
      if (empty && state && state.snap && snap === null) { // keep listening time from being counted twice on a restore
        const only = M.push(cloudHas ? got.vault : base || got.vault, null, Object.assign({}, state.snap, { playlists: {}, liked: [], history: 0 }), Object.assign({}, phone, { history: [] }), conv, now);
        plan.vault = only.vault; plan.changed = only.changed; plan.sent = only.sent;
      }
      if (!cloudHas && base) plan.changed = true;

      if (snap && choice !== 'remove' && plan.removed > 30 && plan.removed > plan.known / 2) { askRemoval(plan.removed); return false; }

      if (plan.changed || !got.vault) {
        const v = Object.assign({ v: 1 }, plan.vault, { savedAt: new Date(now).toISOString(), app: 'android' });
        const r = await native('cloudPush', { vault: JSON.stringify(v), expected: got.updatedAt || '' });
        if (r.conflict) { retry = 800; return false; } // the PC saved something in between: start over with that
        lastHead = r.updatedAt || null;
      } else lastHead = got.updatedAt;

      if (signature() !== before) { // edited while the cloud was answering: note what was sent, fetch the rest next time
        const s = M.snapshotOf(phone, now);
        if (snap) Object.entries(plan.sent).forEach(([k, n]) => { s.stats[k] = (snap.stats[k] || 0) + n; });
        phone.playlists.forEach((p) => { const own = lib.playlists.find((x) => x.id === p.id); if (own && p.cid) own.cid = p.cid; });
        applying = true; try { store.set('playlists', lib.playlists); } finally { applying = false; }
        await saveState(plan.vault, s);
        retry = 500;
        return false;
      }
      await apply(plan, phone, now);
      dirty = false; offline = false; lastFull = Date.now();
      link.last = Date.now(); raw.set(LINK, link);
      if (reason === 'manual') toast('Soulleak Cloud is up to date');
      if (reason === 'restore') toast(`Your library is here: ${songs(lib.playlists.reduce((n, p) => n + p.tracks.length, 0))} in ${lib.playlists.length} playlists`);
      return true;
    } catch (e) {
      offline = !!e.offline; error = offline ? '' : e.message || 'Sync failed';
      if (e.signedOut) { user = null; error = 'You were signed out. Sign in again.'; }
      if (reason === 'manual' || reason === 'restore') toast(esc(offline ? 'You’re offline. It syncs when you’re back.' : error));
      return false;
    } finally {
      busy = false; card();
      if (retry || again) { again = false; schedule(retry || 1500); }
    }
  }

  // Puts the synced library in place: all of it or, if the phone's storage is full, none of it.
  async function apply(plan, phone, now) {
    const next = M.pull(plan.vault, { playlists: lib.playlists.map((p, i) => Object.assign({}, p, { cid: (phone.playlists[i] && phone.playlists[i].id === p.id && phone.playlists[i].cid) || p.cid })), liked: lib.liked, history: lib.history, trims: SL.trims() }, conv);
    const heard = lib.history.filter((t) => (t.at || 0) > now); // played while this was running
    const old = { playlists: lib.playlists, liked: lib.liked, history: lib.history };
    const news = { playlists: next.playlists, liked: next.liked, history: heard.concat(next.history.filter((t) => !heard.some((h) => h.id === t.id))).slice(0, 200) };
    const look = (l) => JSON.stringify([l.playlists.map((p) => [p.id, p.name, p.cover, p.tracks]), l.liked]);
    const changed = look(old) !== look(news);
    // Playlists stay the same objects, so an open menu or page keeps pointing at the real one.
    const byCid = new Map(old.playlists.map((p) => [p.id, p]));
    applying = true;
    try {
      const keys = ['playlists', 'liked', 'history'];
      const full = keys.some((k) => { store.set(k, news[k]); return JSON.stringify(store.get(k, null)) !== JSON.stringify(news[k]); });
      if (full) { keys.forEach((k) => store.set(k, old[k])); throw new Error('This phone doesn’t have room for the whole library'); }
      news.playlists = news.playlists.map((n) => { const o = byCid.get(n.id); if (!o) return n; if (!n.mergedFrom) delete o.mergedFrom; return Object.assign(o, n); });
      Object.assign(lib, news);
      // Listening time: the cloud's total, plus the seconds that haven't been sent yet.
      const cloudFlat = M.flatStats(next.stats), sentUpTo = M.flatStats(phone.stats), live = M.flatStats(stats);
      const rest = plan.from == null ? 0 : Math.min(1, Math.max(0, sentUpTo.total - plan.from - (plan.sent.total || 0)));
      const left = Math.max(0, live.total - sentUpTo.total) + rest;
      stats.total = next.stats.total + left;
      const label = {}; Object.keys(stats.artists).forEach((k) => { label[k.split(/,|&| feat\.? | ft\.? /i)[0].trim().toLowerCase()] = k.split(/,|&| feat\.? | ft\.? /i)[0].trim(); });
      stats.artists = {}; Object.entries(next.stats.artists).forEach(([k, v]) => { stats.artists[label[k] || k] = v; });
      stats.songs = next.stats.songs;
      Object.entries(live).forEach(([k, v]) => { // seconds heard while syncing
        const more = v - (sentUpTo[k] || 0); if (!(more > 0) || k === 'total') return;
        const map = k[0] === 'a' ? stats.artists : stats.songs, id = k[0] === 'a' ? label[k.slice(2)] || k.slice(2) : k.slice(2);
        map[id] = (map[id] || 0) + more;
      });
      store.set('stats', stats);
      const months = next.recap, was = phone.recap, is = hooks.recap();
      Object.entries(is).forEach(([m, b]) => { // the same for this month's recap
        const extra = b.totalSeconds - ((was[m] && was[m].totalSeconds) || 0);
        if (extra > 0) { if (months[m]) months[m].totalSeconds += extra; else months[m] = b; }
        else if (!months[m] && b.totalSeconds < 1) months[m] = b;
      });
      hooks.setRecap(months);
      SL.replaceTrims(next.trims);
      const p = SL.progress, r = SL.rankIndexFor(stats.total);
      if (r > p.rank) { p.rank = r; if (r >= SL.LARPER) p.ascended = true; store.set('progress', p); }
      SL.checkHellwake();
      const me = SL.currentAccount();
      if (next.avatar && !me.avatar && /^data:image\//.test(next.avatar) && next.avatar.length < 400000) { me.avatar = next.avatar; SL.saveAccounts(); }
      const snap = M.snapshotOf({ playlists: lib.playlists, liked: lib.liked, history: lib.history, stats: next.stats, recap: hooks.importRecap(plan.vault.playback), trims: SL.trims() }, now);
      snap.stats = cloudFlat;
      await saveState(plan.vault, snap);
    } finally { applying = false; }
    SL.renderRankChip();
    if (changed) refreshView();
  }
  function refreshView() {
    if (hooks.selecting && hooks.selecting()) return;
    const d = SL.nav.stack[SL.nav.stack.length - 1];
    if (d && d.paint && document.activeElement && document.activeElement.closest('.list-tools')) { d.paint(); return; } // typing: only the songs change
    if (d) {
      if (!['local', 'liked', 'history'].includes(d.type)) return;
      const v = $('#view-detail'), y = v.scrollTop;
      if (d.type === 'local' && !lib.playlists.some((p) => p.id === d.id)) { SL.goBack(); return; }
      SL.showDetail(); v.scrollTop = y;
    } else if (SL.nav.tab === 'library') SL.renderLibrary();
    else if (SL.nav.tab === 'home') SL.renderHome();
    else if (SL.nav.tab === 'you') { const v = $('#view-you'), y = v.scrollTop; SL.renderYou(); v.scrollTop = y; }
    SL.refreshLikes();
  }
  function askRemoval(n) {
    waitingAnswer = true;
    openSheet(`<div class="sheet-title">Remove ${songs(n)} from your cloud?</div>
      <div class="sub" style="margin-bottom:14px">That’s more than half of your library, and they would disappear from your PC too. If you didn’t delete them, bring them back.</div>
      <div class="btn-row" style="justify-content:flex-end"><button class="btn danger" id="cl-rm">Remove them</button><button class="btn primary" id="cl-back">Bring them back</button></div>`, 'prompt');
    const go = (c) => { waitingAnswer = false; closeSheet(); sync('answer', c); };
    $('#cl-rm').addEventListener('click', () => go('remove'));
    $('#cl-back').addEventListener('click', () => go('restore'));
  }

  // Cheap check when the app is opened again and every 2 minutes: a full sync only when something changed.
  async function check(reason) {
    if (!linked() || busy || document.hidden) return;
    if (waitingAnswer && !SL.sheetOpen()) waitingAnswer = false; // the question was dismissed: ask again
    if (reason === 'open' && Date.now() - lastCheck < 15000) return;
    lastCheck = Date.now();
    if (dirty || error || !lastFull || Date.now() - lastFull > PERIODIC) { sync(reason); return; }
    try {
      const h = readRows((await native('cloudHead')).text);
      if (offline) { offline = false; card(); }
      if (h.updatedAt !== lastHead) sync(reason);
    } catch (e) { if (e.offline && !offline) { offline = true; card(); } }
  }
  setInterval(() => check('timer'), CHECK);
  setInterval(() => { if (user && !busy) card(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (dirty) sync('hidden'); } else check('open'); });
  window.addEventListener('online', () => sync('online'));

  // ---------------------------------------------------------------- card (You > Accounts)
  function ago(ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    return s < 10 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(ts).toLocaleDateString();
  }
  function statusLine() {
    if (!linked()) { const a = link && SL.accounts().find((x) => x.id === link.accountId); return ['warn', a ? `Syncs with “${a.name}” on this phone, not this account` : 'Not linked to an account on this phone']; }
    if (busy) return ['busy', 'Syncing…'];
    if (offline) return ['warn', 'Offline. Changes sync when you’re back.'];
    if (error) return ['bad', error];
    return link.last ? ['ok', `Cloud synced · ${ago(link.last)}`] : ['busy', 'Not synced yet'];
  }
  function card() {
    const box = $('#cloud-card'); if (!box) return;
    if (!user) {
      box.innerHTML = `<button class="set-row" id="cl-in"><span class="acc-av cloud-av">${icon('cloud')}</span><div class="grow"><div class="t">Soulleak Cloud</div><div class="d">${error ? esc(error) : 'Sign in with your desktop username and password to sync playlists'}</div></div>${icon('next')}</button>`;
      $('#cl-in').addEventListener('click', () => openLogin());
      return;
    }
    const [cls, text] = recovery ? ['warn', 'Save your recovery code'] : statusLine();
    box.innerHTML = `<div class="set-row"><span class="acc-av cloud-av">${icon('cloud')}</span><div class="grow"><div class="t">${esc(user.username)}</div><div class="d cloud-st ${cls}"><i></i>${esc(text)}</div></div></div>
      <div class="cloud-act">${recovery ? '<button class="btn primary" id="cl-show">Show code</button>' : !link ? '<button class="btn primary" id="cl-link">Finish setup</button>' : `<button class="btn primary" id="cl-sync"${busy || !linked() ? ' disabled' : ''}>${busy ? 'Syncing…' : 'Sync now'}</button><button class="btn" id="cl-code">Recovery code</button>`}<button class="btn" id="cl-out">Log out</button></div>`;
    const on = (id, f) => { const b = $(id); if (b) b.addEventListener('click', f); };
    on('#cl-sync', () => { waitingAnswer = false; sync('manual'); });
    on('#cl-show', () => showCode());
    on('#cl-link', () => afterLogin().catch((e) => toast(esc(e.message))));
    on('#cl-code', askNewCode);
    $('#cl-out').addEventListener('click', logout);
  }
  hooks.cloudCard = card;

  // Accounts have no email, so a forgotten password is reset with a recovery code (desktop 1.1.24 and later).
  const pretty = (c) => c.replace(/(.{4})(?=.)/g, '$1-');
  function showCode(code, then) {
    if (code) { recovery = code; afterCode = then || null; card(); }
    openSheet(`<div class="sheet-title">Your recovery code</div>
      <output class="cloud-code">${esc(pretty(recovery))}</output>
      <div class="sub" style="margin-bottom:14px">Save it now: it won’t be shown again. It’s the only way back in if you forget your password. It works once, replaces any older code, and anyone who has it can open your account.</div>
      <div class="btn-row" style="justify-content:flex-end"><button class="btn" id="cl-copy">Copy</button><button class="btn primary" id="cl-saved">I saved it</button></div>`, 'prompt');
    requestAnimationFrame(() => $('#toast').classList.remove('show')); // it would cover the code
    $('#cl-copy').addEventListener('click', () => navigator.clipboard.writeText(pretty(recovery)).then(() => toast('Recovery code copied'), () => toast('Couldn’t copy. Write the code down instead.')));
    $('#cl-saved').addEventListener('click', async () => {
      const next = afterCode; recovery = ''; afterCode = null; closeSheet(); card();
      if (next) try { await next(); } catch (e) { toast(esc(e.message)); }
    });
  }
  async function newCode() {
    try { const r = await native('cloudRecoveryNew'); if (r.code) { showCode(r.code); return; } throw new Error('Try again in a moment.'); }
    catch (e) { toast('No recovery code yet. ' + esc(e.message)); }
  }
  function askNewCode() {
    openSheet(`<div class="sheet-title">Get a recovery code?</div>
      <div class="sub" style="margin-bottom:14px">It lets you set a new password if you forget yours. If you saved a code before, that one stops working.</div>
      <div class="btn-row" style="justify-content:flex-end"><button class="btn" id="cl-no">Cancel</button><button class="btn primary" id="cl-yes">Get a code</button></div>`, 'prompt');
    $('#cl-no').addEventListener('click', closeSheet);
    $('#cl-yes').addEventListener('click', async (e) => { e.currentTarget.disabled = true; closeSheet(); await newCode(); });
  }

  function openLogin(mode, name, message) {
    const up = mode === 'up', rec = mode === 'rec', act = up ? 'Create account' : rec ? 'Set new password' : 'Sign in';
    openSheet(`<div class="sheet-title">Soulleak Cloud</div>
      <div class="seg cloud-seg"><button type="button" data-m="in" class="${up ? '' : 'active'}">Sign in</button><button type="button" data-m="up" class="${up ? 'active' : ''}">Create account</button></div>
      <form id="cl-form"><input class="field" id="cl-user" name="username" placeholder="Username" maxlength="60" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" value="${esc(name || '')}">
      ${rec ? '<input class="field" id="cl-rec" placeholder="Recovery code" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" style="margin-top:10px">' : ''}
      <input class="field" id="cl-pass" name="password" type="password" placeholder="${up ? 'Password (at least 6 characters)' : rec ? 'New password (at least 6 characters)' : 'Password'}" autocomplete="${up || rec ? 'new-password' : 'current-password'}" style="margin-top:10px">
      <div class="note-line">${up ? 'Usernames use a-z, 0-9 and _. Next you get a recovery code: without an email, it’s the only way to reset a forgotten password.' : rec ? 'This signs out your other devices. No code? If you’re still signed in somewhere else, get one there.' : 'The same username and password as in the desktop app (version 1.1.22 or newer).'}</div>
      <div class="cloud-err" id="cl-err">${esc(message || '')}</div>
      ${up ? '' : `<button type="button" class="link-btn" id="cl-forgot">${rec ? 'Back to sign in' : 'Forgot password?'}</button>`}
      <div class="btn-row" style="margin-top:12px;justify-content:flex-end"><button type="button" class="btn" id="cl-cancel">Cancel</button><button class="btn primary" type="submit" id="cl-go">${act}</button></div></form>`, 'prompt');
    $$('[data-m]', $('#sheet-body')).forEach((b) => b.addEventListener('click', () => openLogin(b.dataset.m, $('#cl-user').value)));
    if (!up) $('#cl-forgot').addEventListener('click', () => openLogin(rec ? 'in' : 'rec', $('#cl-user').value));
    $('#cl-cancel').addEventListener('click', closeSheet);
    $('#cl-user').addEventListener('input', (e) => { const l = e.target.value.toLowerCase(); if (l !== e.target.value) e.target.value = l; });
    $('#cl-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = $('#cl-user').value.trim().toLowerCase(), password = $('#cl-pass').value, b = $('#cl-go'), err = $('#cl-err'), code = rec ? $('#cl-rec').value.trim() : '';
      if (!username || !password || (rec && !code)) { err.textContent = rec ? 'Enter your username, recovery code and a new password.' : 'Enter your username and password.'; return; }
      b.disabled = true; b.textContent = 'Please wait…'; err.textContent = '';
      try {
        const r = await native(up ? 'cloudSignUp' : rec ? 'cloudRecoveryReset' : 'cloudSignIn', rec ? { username, password, code } : { username, password });
        const next = r.code || ''; delete r.code;
        user = r.signedIn === false ? null : r;
        $('#cl-pass').value = '';
        if (rec) { error = ''; toast('Your password was changed'); showCode(next, user ? () => afterLogin() : () => openLogin('in', username, 'Sign in with your new password.')); return; }
        await afterLogin(up);
        if (up) await newCode();
      } catch (x) { user = null; b.disabled = false; b.textContent = act; err.textContent = x.message; card(); }
    });
  }

  const setLink = (accountId) => { link = { userId: user.userId, accountId, last: 0 }; raw.set(LINK, link); error = ''; };
  async function afterLogin(quiet) {
    const got = M.readVault(readRows((await native('cloudPull')).text).vault);
    const here = lib.playlists.length || lib.liked.length || stats.total > 60;
    const known = await loadState().catch(() => null);
    if (!M.hasData(got) || !here || (known && known.snap)) { // nothing to choose between, or synced here before
      setLink(SL.activeAccountId()); closeSheet(); card();
      await sync(quiet ? 'start' : here ? 'manual' : 'restore');
      return;
    }
    const n = got.playlists.reduce((x, p) => x + p.tracks.length, 0), me = SL.currentAccount();
    openSheet(`<div class="sheet-title">Welcome, ${esc(user.username)}</div>
      <div class="sub" style="margin-bottom:14px">Your cloud has ${got.playlists.length} playlists (${songs(n)}). This phone already has its own library in “${esc(me.name)}”.</div>
      <button class="choice" id="cl-own"><b>Keep them apart</b><span>Your cloud library opens as a new account on this phone. “${esc(me.name)}” stays as it is.</span></button>
      <button class="choice" id="cl-mix"><b>Combine them</b><span>What’s in “${esc(me.name)}” is added to your cloud, and to your PC too. Nothing is removed.</span></button>`, 'prompt');
    $('#cl-own').addEventListener('click', async () => {
      const a = SL.addAccount(user.username);
      setLink(a.id); raw.set('sl_cloud_restore', 1);
      closeSheet(); toast('Opening your cloud library…');
      SL.switchAccount(a.id);
    });
    $('#cl-mix').addEventListener('click', () => { setLink(SL.activeAccountId()); closeSheet(); card(); sync('manual'); });
  }
  async function logout() {
    if (linked() && dirty) await sync('logout');
    try { await native('cloudSignOut'); } catch (_) { /* the session is dropped on this phone either way */ }
    user = null; link = null; raw.del(LINK); error = ''; offline = false; recovery = ''; afterCode = null;
    card(); toast('Logged out. Your library stays on this phone.');
  }

  window.SoulCloud = { _conv: conv, sync, status: () => ({ user, link, busy, error, offline, dirty }), check };
  window.addEventListener('load', async () => {
    try { const s = await native('cloudStatus'); user = s.signedIn ? s : null; } catch (_) { user = null; }
    if (user && link && !SL.accounts().some((a) => a.id === link.accountId)) { link = null; raw.del(LINK); } // that account was deleted here
    card();
    if (!linked()) return;
    const first = raw.get('sl_cloud_restore', 0); raw.del('sl_cloud_restore');
    if (first) toast('Getting your library…');
    setTimeout(() => sync(first ? 'restore' : 'start'), first ? 200 : 3000);
  });
})();

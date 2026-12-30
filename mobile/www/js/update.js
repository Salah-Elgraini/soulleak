// Tells you when a newer Soulleak for Android is out, downloads it and installs it.
// Versions come from the GitHub releases of this repo tagged android-v1.2.3, each with one .apk attached.
(function () {
  'use strict';
  const SL = window.SL, REPO = 'Salah-Elgraini/soulleak';
  const { Soul, $, esc, toast, raw, openSheet, closeSheet, hooks } = SL;
  const HOURS = 3600000, FILES = `https://github.com/${REPO}/releases/download/`;
  const st = Object.assign({ checked: 0, later: 0, laterFor: '' }, raw.get('sl_update', {}));
  const save = () => raw.set('sl_update', st);
  let mine = '', quiet = false, busy = false, checking = false;

  const parts = (v) => (String(v).match(/^(\d+)\.(\d+)\.(\d+)$/) || []).slice(1).map(Number);
  function newer(a, b) {
    const x = parts(a), y = parts(b); if (x.length !== 3 || y.length !== 3) return false;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return false;
  }
  function pick(list) {
    let best = null;
    (Array.isArray(list) ? list : []).forEach((r) => {
      const v = (String(r && r.tag_name).match(/^android-v(\d+\.\d+\.\d+)$/) || [])[1];
      if (!v || r.draft || r.prerelease || (best && !newer(v, best.version))) return;
      const f = (r.assets || []).find((x) => /\.apk$/i.test(x.name || '') && String(x.browser_download_url).startsWith(FILES));
      const sum = f && (String(f.digest || '').match(/^sha256:([0-9a-f]{64})$/i) || [])[1];
      if (sum) best = { version: v, url: f.browser_download_url, sha256: sum.toLowerCase(), size: f.size || 0, notes: r.body || '' };
    });
    return best;
  }
  // The "What's new" list of the release notes, as plain text.
  function news(md) {
    const all = String(md).split(/\r?\n/), from = all.findIndex((l) => /what.s new/i.test(l));
    const out = [];
    for (const l of from < 0 ? [] : all.slice(from + 1)) {
      const m = l.match(/^\s*[-*]\s+(.*)/);
      if (m) out.push(m[1].replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').slice(0, 200)); else if (l.trim() && out.length) break;
    }
    return out.slice(0, 8);
  }

  const info = async () => { const i = await Soul.appInfo(); mine = i.version || ''; quiet = !!i.quietUpdates; };
  async function check(asked) {
    if (checking || busy) return; checking = true;
    try {
      if (!mine) await info();
      if (!asked && Date.now() - st.checked < 6 * HOURS) return;
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub is busy. Try again later.' : `GitHub returned ${r.status}`);
      const u = pick(await r.json());
      if (!u || !newer(u.version, mine)) { st.checked = Date.now(); save(); if (asked) toast(`You have the latest version (${esc(mine)})`); return; }
      if (!asked) {
        if (st.laterFor === u.version && Date.now() < st.later) return;
        if (SL.sheetOpen() || document.hidden || (hooks.selecting && hooks.selecting()) || /^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName)) return; // not in the middle of something: it asks a little later
      }
      st.checked = Date.now(); save();
      show(u);
    } catch (e) { if (asked) toast('Couldn’t check for updates: ' + esc(e && e.message || 'no connection')); } finally { checking = false; }
  }
  const mb = (n) => (n ? ` · ${(n / 1048576).toFixed(0)} MB` : '');
  function show(u) {
    const l = news(u.notes);
    openSheet(`<div class="sheet-title">Soulleak ${esc(u.version)} is out</div><div class="sub">You have ${esc(mine)}${mb(u.size)}. Your library and settings stay.</div>
      ${l.length ? `<ul class="news">${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <div class="up-bar hidden" id="up-bar"><div class="bar"><span style="width:0"></span></div></div><div class="note-line" id="up-say"></div>
      <div class="btn-row" style="margin-top:14px;justify-content:flex-end"><button class="btn" id="up-later">Later</button><button class="btn primary" id="up-go">Update</button></div>`, 'prompt');
    $('#up-later').addEventListener('click', () => { st.laterFor = u.version; st.later = Date.now() + 24 * HOURS; save(); closeSheet(); });
    $('#up-go').addEventListener('click', () => install(u));
  }
  async function install(u) {
    if (busy) return; busy = true;
    const el = (id) => $('#' + id), say = (t) => { const s = el('up-say'); if (s) s.textContent = t; }, go = el('up-go');
    if (go) { go.disabled = true; go.textContent = 'Downloading…'; }
    if (el('up-bar')) el('up-bar').classList.remove('hidden');
    say(quiet ? 'You can keep listening while it downloads. Then Soulleak closes to update: open it again after a few seconds.' : 'You can keep listening while it downloads.');
    let label = 'Update';
    try {
      const r = await Soul.installUpdate({ url: u.url, sha256: u.sha256 });
      if (r.needsPermission) { label = 'Install'; say('Android asks once: turn on “Allow from this source” for Soulleak, come back here, then tap Install.'); }
      else { label = 'Install'; say(quiet ? 'Installing. Soulleak closes by itself: open it again after a few seconds. If Android asks, tap Update.' : 'Android’s installer is open. Tap Update there. The music stops for a moment.'); }
    } catch (e) { say((e && e.message) || 'The download failed. Try again.'); } finally {
      busy = false; const b = el('up-go'); if (b) { b.disabled = false; b.textContent = label; }
    }
  }
  Soul.addListener('update', (p) => { const b = $('#up-bar .bar span'); if (b) b.style.width = Math.round((p.fraction || 0) * 100) + '%'; });

  // The first start after an update says so. (1.3.0 didn't note its version, but it did note when it checked.)
  function welcome() {
    const was = raw.get('sl_version', st.checked ? '1.3.0' : '');
    raw.set('sl_version', mine);
    if (was && newer(mine, was)) setTimeout(() => toast(`Soulleak is now ${esc(mine)}`), 1500);
  }

  hooks.checkUpdate = () => check(true);
  hooks.appVersion = () => mine;
  window.addEventListener('load', () => {
    info().then(() => { const d = $('#up-version'); if (d) d.textContent = 'You have ' + mine; welcome(); }).catch(() => {});
    setTimeout(() => check(false), 6000);
    setInterval(() => { if (!document.hidden) check(false); }, 5 * 60000);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => check(false), 3000); });
  window.SoulUpdate = { newer, pick, news };
})();

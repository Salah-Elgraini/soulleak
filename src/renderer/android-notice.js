// One-time notice that Soulleak Mobile is out on Android, and the same link in Settings > About.
// It waits for a quiet moment after startup and never opens on top of another window. Whether it was seen is kept by
// the main process (src/main/android-notice.js), outside everything that syncs.
(function () {
  'use strict';

  const FORK_URL = 'https://github.com/Salah-Elgraini/soulleak/releases/tag/android-v1.3.3'; // clipboard backup only
  const SETTLE_MS = 5000; // the startup file check and the first cloud sync (3 s) come first
  const RETRY_MS = 1000;
  const IPC_TIMEOUT_MS = 8000;

  const api = window.electronAPI || {};
  const modal = document.getElementById('android-notice-modal');
  let app = null;
  let seen = false;
  let timer = null;

  // Any dialog, or anything fixed that covers most of the window (Settings, fullscreen player, ceremonies, splash).
  function somethingOpen() {
    if (document.querySelector('.modal-backdrop:not(.hidden), [role="dialog"].open, [role="alertdialog"]')) return true;
    return [...document.body.children].some((n) => {
      if (n === modal) return false;
      const s = getComputedStyle(n);
      if (s.position !== 'fixed' || s.display === 'none' || s.visibility === 'hidden' || s.pointerEvents === 'none' || Number(s.opacity) === 0) return false;
      const r = n.getBoundingClientRect();
      return r.width * r.height > innerWidth * innerHeight * 0.6;
    });
  }

  function showWhenQuiet() {
    timer = null;
    if (seen) return;
    const cloudBusy = window.SoulleakCloud && window.SoulleakCloud.busy();
    if (document.hidden || cloudBusy || somethingOpen()) {
      timer = setTimeout(showWhenQuiet, RETRY_MS);
      return;
    }
    window.addEventListener('keydown', onKey, true);
    app.openModal(modal);
    modal.querySelector('.sl-an-card').focus({ preventScroll: true });
  }

  function dismiss() {
    if (seen) return;
    seen = true;
    clearTimeout(timer);
    window.removeEventListener('keydown', onKey, true);
    app.closeModal(modal);
    if (modal.contains(document.activeElement)) document.activeElement.blur();
    if (api.androidNoticeDismiss) api.androidNoticeDismiss().catch(() => {});
  }

  // Keys stay in the notice: no play/pause, seeking or volume behind it.
  function onKey(e) {
    e.stopImmediatePropagation();
    if (e.key === 'Enter' && e.target.closest('#android-notice-modal button')) return;
    e.preventDefault();
    if (e.key === 'Escape') dismiss();
    if (e.key === 'Tab') {
      const buttons = [...modal.querySelectorAll('button')];
      const step = e.shiftKey ? -1 : 1;
      const at = buttons.indexOf(document.activeElement);
      buttons[at < 0 ? 0 : (at + step + buttons.length) % buttons.length].focus();
    }
  }

  async function openFork(button) {
    if (button.disabled) return;
    button.disabled = true;
    let timeout;
    let res = null;
    try {
      res = await Promise.race([
        api.openAndroidFork(),
        new Promise((r) => { timeout = setTimeout(r, IPC_TIMEOUT_MS); }),
      ]);
    } catch (_) {} finally {
      clearTimeout(timeout);
      button.disabled = false;
    }
    if (res && res.ok) {
      app.toast('Opening GitHub in your browser... (link copied to clipboard)', 'success');
      return;
    }
    let copied = false;
    try { await navigator.clipboard.writeText(FORK_URL); copied = true; } catch (_) {}
    app.toast(`Couldn't open GitHub. ${copied ? 'The link is copied to your clipboard' : 'Please try again from Settings > About'}`, 'error');
  }

  async function attach(adapter) {
    app = adapter;
    document.querySelectorAll('[data-sl-android]').forEach((b) => b.addEventListener('click', async () => {
      await openFork(b);
      dismiss();
    }));
    modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-an-close]')) dismiss(); });

    try { seen = await api.androidNoticeSeen(); } catch (_) { seen = true; }
    if (seen) return;
    const settle = () => { timer = setTimeout(showWhenQuiet, SETTLE_MS); };
    if (window.__riffSplashDone) settle();
    else window.addEventListener('riff-splash-done', settle, { once: true });
  }

  window.SoulleakAndroidNotice = { attach };
})();

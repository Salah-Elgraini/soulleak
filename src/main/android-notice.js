// "Soulleak Mobile is out on Android": opens the fork's page and remembers that the one-time notice was seen.
// The seen flag has its own file in userData (like ignored-update.json), never storage.json: it is not library data,
// so it must not reach Soulleak Cloud, the backups or an account export.
const fs = require('fs');

const NOTICE_ID = 'android-fork-v1';
const ANDROID_FORK_URL = 'https://github.com/Salah-Elgraini/soulleak/releases/tag/android-v1.3.3';

function isGithubUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname === 'www.github.com');
  } catch (_) {
    return false;
  }
}

function initAndroidNotice({ ipcMain, shell, clipboard, file, url = ANDROID_FORK_URL }) {
  let seen = false;
  try { seen = JSON.parse(fs.readFileSync(file, 'utf8')).seen.includes(NOTICE_ID); } catch (_) {}

  for (const channel of ['android-notice-seen', 'android-notice-dismiss', 'open-android-fork']) ipcMain.removeHandler(channel);

  ipcMain.handle('android-notice-seen', () => seen);

  ipcMain.handle('android-notice-dismiss', () => {
    seen = true; // holds for this session even when the disk refuses the file
    try {
      fs.writeFileSync(file, JSON.stringify({ seen: [NOTICE_ID] }));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // Fixed address only: the page can't pass one.
  ipcMain.handle('open-android-fork', async () => {
    try {
      if (!isGithubUrl(url)) throw new Error('Blocked address');
      clipboard.writeText(url);
      await shell.openExternal(url);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

module.exports = { initAndroidNotice, isGithubUrl, ANDROID_FORK_URL };

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { initAndroidNotice, isGithubUrl, ANDROID_FORK_URL } = require('../src/main/android-notice');

function start(options = {}) {
  const handlers = new Map();
  const calls = { opened: [], copied: [] };
  initAndroidNotice({
    ipcMain: { removeHandler: (c) => handlers.delete(c), handle: (c, fn) => handlers.set(c, fn) },
    shell: { openExternal: async (u) => { if (options.openFails) throw new Error('no browser'); calls.opened.push(u); } },
    clipboard: { writeText: (t) => calls.copied.push(t) },
    file: options.file,
    ...(options.url ? { url: options.url } : {})
  });
  return { calls, invoke: (channel, ...args) => handlers.get(channel)({}, ...args) };
}

test('only https GitHub addresses pass', () => {
  assert.ok(isGithubUrl(ANDROID_FORK_URL));
  assert.ok(isGithubUrl('https://www.github.com/x'));
  for (const bad of ['http://github.com/x', 'https://github.com.evil.test/x', 'https://evil.test/github.com', 'https://github.com@evil.test/', 'https://gist.github.com/x', 'file:///C:/x', 'javascript:alert(1)', 'nope', undefined]) {
    assert.strictEqual(isGithubUrl(bad), false, String(bad));
  }
});

test('opening ignores any address the page sends, and reports failures instead of throwing', async () => {
  const good = start();
  assert.deepStrictEqual(await good.invoke('open-android-fork', 'https://evil.test/'), { ok: true });
  assert.deepStrictEqual(good.calls, { opened: [ANDROID_FORK_URL], copied: [ANDROID_FORK_URL] });

  const failing = start({ openFails: true });
  assert.deepStrictEqual(await failing.invoke('open-android-fork'), { ok: false, error: 'no browser' });
  assert.deepStrictEqual(failing.calls.copied, [ANDROID_FORK_URL]);

  const blocked = start({ url: 'http://github.com/x' });
  assert.strictEqual((await blocked.invoke('open-android-fork')).ok, false);
  assert.deepStrictEqual(blocked.calls, { opened: [], copied: [] });
});

test('seen is remembered after a restart, and for the session when the disk refuses it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soulleak-notice-'));
  try {
    const file = path.join(dir, 'notices.json');
    const first = start({ file });
    assert.strictEqual(first.invoke('android-notice-seen'), false);
    assert.strictEqual(first.invoke('android-notice-dismiss').ok, true);
    assert.strictEqual(start({ file }).invoke('android-notice-seen'), true);
    assert.deepStrictEqual(fs.readdirSync(dir), ['notices.json']);

    const broken = start({ file: path.join(dir, 'missing', 'notices.json') });
    assert.strictEqual(broken.invoke('android-notice-dismiss').ok, false);
    assert.strictEqual(broken.invoke('android-notice-seen'), true);

    fs.writeFileSync(file, '{broken');
    assert.strictEqual(start({ file }).invoke('android-notice-seen'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

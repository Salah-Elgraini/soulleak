'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const CLOUD = require.resolve('../src/main/cloud');
const SYNC = fs.readFileSync(path.join(__dirname, '../src/renderer/cloud-sync.js'), 'utf8');
const ids = (list) => Array.from(list, (t) => t.id).sort();

// A stand-in for Supabase: sign-in, and one vault row with the filters the app uses.
function fakeSupabase() {
  const db = { row: null };
  db.fetch = async (input, { method, headers, body }) => {
    const url = new URL(input);
    const reply = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
    if (url.pathname.startsWith('/auth/')) return reply(200, { access_token: 'a', refresh_token: 'r', expires_in: 3600, user: { id: 'u1', email: 'x@soulleak.local' } });
    const when = url.searchParams.get('updated_at');
    const hit = db.row && (!when || (when === 'is.null' ? db.row.updated_at === null : when === 'eq.' + db.row.updated_at));
    if (method === 'GET') return reply(200, hit ? [db.row] : []);
    const data = JSON.parse(body);
    if (method === 'PATCH') { if (hit) db.row = data; return reply(200, hit ? [db.row] : []); }
    if (db.row && !/merge-duplicates/.test(headers.Prefer || '')) return reply(409, { code: '23505', message: 'duplicate key' });
    db.row = data;
    return reply(201, [db.row]);
  };
  return db;
}

// One PC: the real main-process module and the real page script, joined the way preload.js joins them.
async function makePc(t, favorites) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soulleak-cloud-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const handlers = {};
  const electron = {
    app: { getPath: () => dir, isReady: () => true, whenReady: async () => {}, isPackaged: true, on() {} },
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; }, removeHandler() {} },
    safeStorage: { isEncryptionAvailable: () => false },
  };
  const load = Module._load;
  Module._load = function (name, ...rest) { return name === 'electron' ? electron : load.call(this, name, ...rest); };
  try { delete require.cache[CLOUD]; require(CLOUD).initCloud(); } finally { Module._load = load; delete require.cache[CLOUD]; }
  const ipc = (name) => (...args) => handlers[name]({}, ...args);
  await ipc('cloud-sign-in')({ username: 'soul', password: 'secret1' });

  const lib = { playlists: [], favorites: favorites.map((id) => ({ id })), history: [], stats: [], playback: [] };
  class Storage { getItem() { return null; } setItem() {} removeItem() {} key() { return null; } get length() { return 0; } }
  const cloud = { status: ipc('cloud-status'), pull: ipc('cloud-pull'), head: ipc('cloud-head'), push: ipc('cloud-push'), getBase: ipc('cloud-base-get'), setBase: ipc('cloud-base-set'), resetPassword: ipc('cloud-recovery-reset'), signOut: ipc('cloud-sign-out') };
  const window = { electronAPI: { cloud }, addEventListener() {}, localStorage: new Storage() };
  const timer = (fn, ms) => (ms <= 200 ? setTimeout(fn, ms) : 0); // background syncs stay off: the test decides when
  vm.runInNewContext(SYNC, {
    window, Storage, localStorage: window.localStorage, sessionStorage: new Storage(), console,
    document: { readyState: 'complete', addEventListener() {}, getElementById: () => null },
    setTimeout: timer, clearTimeout, setInterval: () => 0,
  });
  window.SoulleakCloud.attach({ library: () => lib, apply: (next) => Object.assign(lib, next), toast() {} });
  await new Promise((resolve) => setTimeout(resolve, 10));
  return { lib, cloud, sync: window.SoulleakCloud.syncNow };
}

test('two PCs that sync at the same moment both keep their songs', async (t) => {
  const db = fakeSupabase();
  const realFetch = globalThis.fetch;
  globalThis.fetch = db.fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  const a = await makePc(t, ['old']);
  const b = await makePc(t, ['old']);
  assert.equal((await a.sync()).ok, true);
  assert.equal((await b.sync()).ok, true);

  a.lib.favorites = [{ id: 'songA' }, ...a.lib.favorites];
  b.lib.favorites = [{ id: 'songB' }, ...b.lib.favorites];
  // A saves after B downloaded the cloud copy and before B uploads its own.
  const push = b.cloud.push;
  b.cloud.push = async (...args) => { b.cloud.push = push; assert.equal((await a.sync()).ok, true); return push(...args); };
  await b.sync();
  assert.deepEqual(ids(db.row.vault_data.favorites), ['old', 'songA'], "B must not overwrite A's save");

  await b.sync();
  await a.sync();
  for (const list of [a.lib.favorites, b.lib.favorites, db.row.vault_data.favorites]) assert.deepEqual(ids(list), ['old', 'songA', 'songB']);

  // A real delete still reaches the other PC.
  a.lib.favorites = Array.from(a.lib.favorites).filter((x) => x.id !== 'old');
  await a.sync();
  await b.sync();
  assert.deepEqual(ids(b.lib.favorites), ['songA', 'songB']);
});

test('two PCs that create the first cloud copy at the same moment both keep their songs', async (t) => {
  const db = fakeSupabase();
  const realFetch = globalThis.fetch;
  globalThis.fetch = db.fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  const a = await makePc(t, ['songA']);
  const b = await makePc(t, ['songB']);
  const push = b.cloud.push;
  b.cloud.push = async (...args) => { b.cloud.push = push; await a.sync(); return push(...args); };
  await b.sync();
  await b.sync();
  await a.sync();
  for (const list of [a.lib.favorites, b.lib.favorites, db.row.vault_data.favorites]) assert.deepEqual(ids(list), ['songA', 'songB']);
});

test('an API key an older version uploaded is removed from the cloud', async (t) => {
  const db = fakeSupabase();
  const realFetch = globalThis.fetch;
  globalThis.fetch = db.fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  const a = await makePc(t, ['song']);
  await a.sync();
  db.row.vault_data.prefs = { riff_deepl_api_key: 'KEY', riff_proxy_list: '[{"url":"socks5://bob:s3cret@1.2.3.4:1"}]', riff_theme_accent: '#fff' };
  assert.equal((await a.sync()).ok, true);
  assert.deepEqual(Object.keys(db.row.vault_data.prefs), ['riff_theme_accent']);
  assert.deepEqual(Object.keys(a.lib.prefs || {}), ['riff_theme_accent'], 'the key must not be copied to this PC either');

  // Also when the key is the only difference between the PC and the cloud.
  db.row.vault_data.prefs = { riff_deepl_api_key: 'KEY' };
  await a.sync();
  assert.deepEqual(Object.keys(db.row.vault_data.prefs), []);
});

test('a password reset always hands over the next recovery code, and explains every failure', async (t) => {
  const db = fakeSupabase();
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = db.fetch;
  const { cloud } = await makePc(t, []);
  await cloud.signOut();

  const reply = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
  let rpc = () => reply(200, 'NEXTCODE');
  let signInWorks = true;
  let sent = null;
  globalThis.fetch = async (input, o) => {
    if (/soulleak_reset_password/.test(input)) { sent = JSON.parse(o.body); return rpc(); }
    if (/grant_type=password/.test(input) && !signInWorks) return reply(500, { msg: 'down' });
    return db.fetch(input, o);
  };
  const reset = (over) => cloud.resetPassword({ username: ' Soul ', code: 'AAAA-BBBB', password: 'newpass', ...over });

  const good = await reset();
  assert.deepEqual([good.ok, good.signedIn, good.username, good.code], [true, true, 'soul', 'NEXTCODE']);
  assert.deepEqual(sent, { p_username: 'soul', p_code: 'AAAA-BBBB', p_password: 'newpass' });

  // The old code is used up by now: losing the new one here would lock the user out next time.
  await cloud.signOut();
  signInWorks = false;
  const half = await reset();
  assert.deepEqual([half.ok, half.signedIn, half.code], [true, false, 'NEXTCODE']);

  rpc = () => reply(200, null);
  assert.match((await reset()).error, /Wrong username or recovery code/);
  rpc = () => reply(404, { code: 'PGRST202', message: 'Could not find the function' });
  assert.match((await reset()).error, /isn't switched on/);
  rpc = () => { throw new Error('timeout'); };
  assert.match((await reset()).error, /signing in with your new password/);
  sent = null;
  assert.match((await reset({ password: '123' })).error, /longer password/);
  assert.match((await reset({ password: 'é'.repeat(40) })).error, /shorter password/);
  assert.equal(sent, null);
});

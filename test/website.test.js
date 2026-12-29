'use strict';
// Opens the website in the project's own Electron, hidden and muted, with GitHub's answers faked, and uses it like a visitor.
// Node starts this same file again inside Electron: the first half is the test, the second half runs in there.

const path = require('node:path');

if (!process.versions.electron) {
  const test = require('node:test');
  const assert = require('node:assert');
  const fs = require('node:fs');
  const os = require('node:os');
  const { execFile } = require('node:child_process');

  test('search engines get one address and valid app data', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'website', f), 'utf8');
    const html = read('index.html'), home = html.match(/rel="canonical" href="([^"]+)"/)[1];
    const app = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.deepStrictEqual([app.url, html.match(/og:url" content="([^"]+)"/)[1], read('sitemap.xml').match(/<loc>(.*?)<\/loc>/)[1]], [home, home, home]);
    assert.ok(!/noindex/.test(html));
  });

  test('the website works like a visitor expects', { timeout: 120000 }, async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'soulleak-site-'));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      const out = await new Promise((resolve, reject) => execFile(require('electron'), [__filename, `--user-data-dir=${profile}`], { env, timeout: 100000 },
        (err, stdout, stderr) => (stdout.includes('RESULT ') ? resolve(stdout) : reject(new Error(`the page never finished: ${err} ${stderr.slice(-800)}`)))));
      const { failed, passed } = JSON.parse(out.split('RESULT ')[1].split('\n')[0]);
      assert.deepStrictEqual(failed, []);
      assert.ok(passed >= 15, `only ${passed} checks ran`);
    } finally {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
} else {
  const { app, BrowserWindow, net, session } = require('electron');
  const { pathToFileURL } = require('node:url');
  const site = path.join(__dirname, '..', 'website');
  const failed = [];
  let passed = 0;
  const check = (ok, what) => { if (ok) passed++; else failed.push(what); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const online = 'https://alihayani.github.io/soulleak/';
  const exe = 'https://github.com/AliHayani/soulleak/releases/download/v9/soulleak-9.8.7-win-x64.exe';
  const apk = 'https://github.com/Salah-Elgraini/soulleak/releases/download/a9/Soulleak-9.8.7.apk';

  async function open(width, height, url, before) {
    const win = new BrowserWindow({ show: false, frame: false, useContentSize: true, width, height, webPreferences: { backgroundThrottling: false } });
    const page = win.webContents;
    page.setAudioMuted(true);
    page.on('console-message', (e) => { if (e.level === 'error' || /Content Security Policy directive/.test(e.message)) failed.push(`console: ${e.message}`); });
    await page.loadURL('about:blank');
    page.debugger.attach();
    await page.debugger.sendCommand('Page.enable');
    if (before) await page.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: before });
    await page.loadURL(url);
    const run = (code) => page.executeJavaScript(code, true);
    const until = async (code, what) => {
      for (let i = 0; i < 80; i++) { if (await run(code)) return check(true, what); await wait(100); }
      check(false, what);
    };
    return { win, run, until };
  }
  const pick = (id) => `document.querySelector('[data-preset="${id}"]').click()`;
  const climbs = "document.getElementById('ranks').classList.contains('climbs')";
  const lose = (id) => `document.getElementById('${id}').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`;

  async function visitor() {
    const { win, run, until } = await open(1280, 800, online);
    for (const [kind, link] of [['win', exe], ['android', apk]]) await until(`document.querySelector('[data-dl="${kind}"]').href === '${link}'`, `the ${kind} button gets the newest file`);
    await until("document.querySelector('[data-sum=\"win\"] code').textContent === 'ab'.repeat(32) && !document.querySelector('[data-sum=\"win\"]').hidden", 'the checksum shows');
    check(await run("['shape', 'vault', 'stairs', 'soul'].every((id) => document.getElementById(id).width === 300)"), 'the 3D further down has not started yet');
    for (const id of ['slowed', 'nightcore', '8d', 'bathroom', 'ethereal', 'soulbleed', 'vhs', 'original']) {
      await run(pick(id));
      await until(`SoulleakAudio.playing && document.documentElement.dataset.fx === '${id}' && document.querySelectorAll('#presets [aria-pressed="true"]').length === 1 && document.querySelector('[data-preset="${id}"]').ariaPressed === 'true'`, `${id} plays`);
    }
    await until('(() => { const d = new Uint8Array(1024); SoulleakAudio.analyser.getByteTimeDomainData(d); return Math.max(...d) > 140; })()', 'the demo can be heard');

    // A visitor's own song: one second of a tone, then a file that isn't music.
    const giving = (name, bytes) => `(() => { const t = new DataTransfer(); t.items.add(new File([${bytes}], '${name}')); const f = document.getElementById('own-file'); f.files = t.files; f.dispatchEvent(new Event('change')); })()`, give = (name, bytes) => run(giving(name, bytes));
    const tone = '(() => { const n = 8000, d = new DataView(new ArrayBuffer(44 + n * 2)), s = (o, x) => [...x].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0))); s(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); s(8, "WAVEfmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, n, true); d.setUint32(28, n * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); s(36, "data"); d.setUint32(40, n * 2, true); for (let i = 0; i < n; i++) d.setInt16(44 + i * 2, Math.sin(i / 3) * 9000, true); return d.buffer; })()';
    await give('My song.wav', tone);
    await until("document.getElementById('own-label').textContent === 'My song'", 'an own song opens');
    await give('notes.mp3', '"not music"');
    await until("/can’t read/.test(document.getElementById('own-note').textContent) && document.getElementById('own-label').textContent === 'My song'", 'a broken file is refused and the song stays');

    await give('clip.mp4', tone);
    await until("/Only audio files/.test(document.getElementById('own-note').textContent) && document.getElementById('own-label').textContent === 'My song'", 'a file that is not audio is refused and the song stays');

    await run(`${giving('Second.wav', tone)}; ${giving('photo.png', '"x"')}`);
    await until("document.getElementById('own-label').textContent === 'Second'", 'a refused file does not cancel the song that is opening');
    await give('video.mp3', "Uint8Array.from(atob('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAG6EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggEiTbuMU6uEHFO7a1OsggGk7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEBZAAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAX14QDgkLCBELqBEJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC4xMDAwMDAwMDAAH0O2dajngQCjo4EAAIAQAgCdASoQABAAAEcIhYWIhYSIAgIADA1gAP7/q1CAHFO7a5G7j7OBALeK94EB8YIBd/CBAw=='), (c) => c.charCodeAt(0))");
    await until("/Only audio files/.test(document.getElementById('own-note').textContent) && document.getElementById('own-label').textContent === 'Second'", 'a video renamed to .mp3 is refused');

    // Each scene starts on the way down.
    for (const id of ['shape', 'vault', 'stairs', 'soul']) {
      await run(`document.getElementById('${id}').scrollIntoView({ behavior: 'instant', block: 'center' })`);
      await until(`document.getElementById('${id}').width !== 300`, `the ${id} scene starts when it is near`);
    }

    // The browser takes the 3D away: the plain ladder and no falling drop.
    check(await run(climbs), 'the stairs show on a normal screen');
    await run(`${lose('stairs')}; ${lose('soul')}`);
    await until(`!${climbs} && document.getElementById('fall').hidden`, 'without 3D the plain ladder shows and the falling drop is gone');
    win.destroy();
  }

  async function phone() {
    const { win, run, until } = await open(390, 844, online);
    check(await run(climbs), 'the stairs show on an upright phone');
    win.setContentSize(844, 390);
    await until(`innerWidth > 800 && !${climbs}`, 'a phone on its side gets the plain ladder');
    win.setContentSize(390, 844);
    await until(`innerWidth < 420 && ${climbs}`, 'and the stairs again when it is turned back');
    win.destroy();
  }

  async function noInk() {
    const { win, run, until } = await open(1280, 800, pathToFileURL(path.join(site, 'index.html')).href, "{ const g = WebGL2RenderingContext.prototype.getExtension; WebGL2RenderingContext.prototype.getExtension = function (n) { return n === 'EXT_color_buffer_float' ? null : g.call(this, n); }; }");
    await run(pick('ethereal'));
    await until(`document.querySelector('[data-dl="win"]').href === '${exe}'`, 'the direct download also works from disk');
    await until('SoulleakAudio.playing', 'the demo also plays when the page is opened from disk');
    // The left edge of the painted background against the color the text was chosen for.
    await until(`new Promise((done) => requestAnimationFrame(() => {
      const c = document.createElement('canvas').getContext('2d'), s = document.getElementById('scene');
      c.drawImage(s, 0, 0, 1, 1); const a = c.getImageData(0, 0, 1, 1).data;
      c.fillStyle = getComputedStyle(document.getElementById('top')).backgroundColor; c.fillRect(0, 0, 1, 1); const b = c.getImageData(0, 0, 1, 1).data;
      done([0, 1, 2].every((i) => Math.abs(a[i] - b[i]) < 45));
    }))`, 'without ink the background still follows the preset');
    win.destroy();
  }

  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    session.defaultSession.protocol.handle('https', (q) => {
      if (q.url.startsWith(online)) return net.fetch(pathToFileURL(path.join(site, new URL(q.url).pathname.replace('/soulleak/', '') || 'index.html')).href);
      const android = q.url.includes('Salah-Elgraini'), url = android ? apk : exe;
      return new Response(q.url.startsWith('https://api.github.com/') ? JSON.stringify([{ draft: false, prerelease: false, published_at: '2026-12-01T00:00:00Z', assets: [{ name: url.split('/').pop(), size: 1e8, digest: `sha256:${'ab'.repeat(32)}`, browser_download_url: url }] }]) : '', { headers: { 'access-control-allow-origin': '*' } });
    });
    await Promise.all([visitor, phone, noInk].map((part) => part().catch((e) => failed.push(`${part.name}: ${e.message}`))));
    process.stdout.write(`RESULT ${JSON.stringify({ failed, passed })}\n`, () => app.exit(0));
  });
}

'use strict';
// What a new user meets first: the default look, the tools download, and a search while the connection is down.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { explain } = require('../src/server/tools');

test('setup starts on Dark, on the card and in what it saves', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/welcome.html'), 'utf8');
  assert.deepStrictEqual([...html.matchAll(/class="theme-card active" data-preset="([^"]+)"/g)].map((m) => m[1]), ['dark']);
  assert.match(html, /themeState = \{ preset: 'dark'/);
  assert.deepStrictEqual([...html.matchAll(/applyPreset\('([^']+)'\)/g)].map((m) => m[1]), [], 'nothing switches it afterwards');
});

test('a failed tools download is explained in plain words', () => {
  const err = (code, message) => Object.assign(new Error(message), { code });
  assert.match(explain(err('ENOTFOUND', 'getaddrinfo ENOTFOUND github.com')), /internet connection/);
  assert.match(explain(new Error('HTTP 503 for https://github.com/x')), /internet connection/);
  assert.match(explain(err('ENOSPC', 'ENOSPC: no space left on device, write')), /disk is full/);
  assert.match(explain(err('EPERM', 'EPERM: operation not permitted, rename')), /antivirus/);
  assert.strictEqual(explain(new Error('yt-dlp checksum mismatch')), 'yt-dlp checksum mismatch');
});

test('a search made while the connection is down is tried again next time', async () => {
  const dns = require('node:dns'), http = require('node:http');
  const { startServer, stopServer, getServerToken } = require('../src/server/server');
  const lookup = dns.lookup, realFetch = globalThis.fetch;
  let tries = 0;
  const fail = () => { tries++; return Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }); };
  const port = await startServer(0);
  dns.lookup = (host, opts, cb) => (host === '127.0.0.1' ? lookup(host, opts, cb) : process.nextTick(cb || opts, fail()));
  globalThis.fetch = async () => { throw fail(); };
  const search = () => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/api/search?q=first%20run%20test', headers: { 'x-riff-token': getServerToken() } }, (res) => {
    let body = '';
    res.on('data', (c) => (body += c));
    res.on('end', () => resolve(JSON.parse(body)));
  }).on('error', reject));
  try {
    assert.deepStrictEqual((await search()).tracks, []);
    const first = tries;
    await search();
    assert.ok(first > 0 && tries > first, `it asked the internet again (${first} then ${tries})`);
  } finally {
    dns.lookup = lookup;
    globalThis.fetch = realFetch;
    await stopServer();
  }
});

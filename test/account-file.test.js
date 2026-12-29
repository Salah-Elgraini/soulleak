'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { shareable } = require('../src/main/account-file');

test('an exported account keeps the proxies but not their logins, and no keys', () => {
  const urls = ['socks5://bob:s3cret@1.2.3.4:1080', 'http://bob:p@ss/w@proxy.example:8080', 'bob:s3cret@5.6.7.8:9', 'http://9.9.9.9:3128'];
  const out = shareable({
    riff_proxy_list: JSON.stringify(urls.map((url, i) => ({ id: 'p' + i, url, ping: 5 }))),
    riff_proxy_active_id: 'p1', riff_lastfm_sk: 'x', riff_deepl_api_key: 'x', devsize_playlists: '[1]',
  });
  assert.deepEqual(JSON.parse(out.riff_proxy_list), [
    { id: 'p0', url: 'socks5://1.2.3.4:1080', ping: 5 }, { id: 'p1', url: 'http://proxy.example:8080', ping: 5 },
    { id: 'p2', url: '5.6.7.8:9', ping: 5 }, { id: 'p3', url: 'http://9.9.9.9:3128', ping: 5 },
  ]);
  assert.deepEqual(Object.keys(out).sort(), ['devsize_playlists', 'riff_proxy_active_id', 'riff_proxy_list']);
  assert.deepEqual(shareable({ riff_proxy_list: 'bob:s3cret broken' }), {});
  assert.deepEqual(shareable(undefined), {});
});

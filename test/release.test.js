'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { releaseFiles, checkContents, newer } = require('../scripts/release');

test('a release is refused without its installer, relay file or matching update info', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soulleak-release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  const exe = 'soulleak-1.1.24-win-x64.exe';
  const sha = crypto.createHash('sha512').update('installer').digest('base64');

  put('latest.yml', `version: 1.1.24\nsha512: ${sha}\n`);
  put(`${exe}.blockmap`, 'map');
  assert.throws(() => releaseFiles(dir, '1.1.24'), /win-x64\.exe is missing/);
  put(exe, 'installer');
  assert.equal(releaseFiles(dir, '1.1.24').length, 3);
  put(exe, 'another build');
  assert.throws(() => releaseFiles(dir, '1.1.24'), /does not match the installer/);
  put(exe, 'installer');
  put('latest.yml', `version: 1.1.23\nsha512: ${sha}\n`);
  assert.throws(() => releaseFiles(dir, '1.1.24'), /not for 1\.1\.24/);

  const relay = '\\src\\renderer\\lt-relay.js';
  checkContents([relay, '\\src\\main\\main.js']);
  assert.throws(() => checkContents(['\\src\\main\\main.js']), /no Listen Together relay/);
  assert.throws(() => checkContents([relay, '\\src\\storage.backup.json']), /Private files/);

  assert.deepEqual([newer('1.1.24', '1.1.23'), newer('1.1.24', '1.1.24'), newer('1.1.9', '1.1.10'), newer('1.2.0', '1.1.24')], [true, false, false, true]);
});

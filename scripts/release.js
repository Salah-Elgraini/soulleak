// Releases Soulleak for Windows without the ways it has gone wrong before (no relay file, no tests, no installer).
//
//   npm run release                 check everything and build into dist/. Nothing leaves this PC.
//   npm run release -- --publish    the same, then publish on GitHub.
//
// Before: commit the new version number (package.json) and write dist/release-notes-<version>.md.
// The GitHub release stays a private draft until all three files are uploaded and match the build.
// Publishing signs in with the GitHub login Git already uses on this PC; it is only sent to GitHub.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const BRANCH = 'soulleak';
const RELAY = 'src/renderer/lt-relay.js';
const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;
const hash = (file, algo, enc) => crypto.createHash(algo).update(fs.readFileSync(file)).digest(enc);
const need = (ok, message) => { if (!ok) throw new Error(message); };

// The three files the updater needs. Throws when one is missing or doesn't belong to this build.
function releaseFiles(dir, version) {
  const exe = `soulleak-${version}-win-x64.exe`;
  const names = [exe, `${exe}.blockmap`, 'latest.yml'];
  for (const n of names) need(fs.existsSync(path.join(dir, n)), `${n} is missing from the build.`);
  const yml = fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8');
  need(yml.split(/\r?\n/).includes(`version: ${version}`), `latest.yml is not for ${version}.`);
  need(yml.includes(hash(path.join(dir, exe), 'sha512', 'base64')), 'latest.yml does not match the installer.');
  return names;
}

// What must and must not be inside the packaged app.
function checkContents(list) {
  const files = list.map((f) => f.replace(/\\/g, '/').replace(/^\//, ''));
  need(files.includes(RELAY), 'The packaged app has no Listen Together relay file.');
  const priv = files.filter((f) => /^src\/storage[^/]*$|\.rfacc$/.test(f));
  need(!priv.length, `Private files were packaged: ${priv.join(', ')}`);
}

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const step = (text) => console.log(`\n> ${text}`);

async function main() {
  const publish = process.argv.includes('--publish');
  const { version, updateRepo: repo } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const tag = `soulleak-v${version}`;
  const notesFile = path.join(DIST, `release-notes-${version}.md`);

  step(`Checking ${tag}`);
  need(fs.existsSync(path.join(ROOT, RELAY)), `${RELAY} is missing: some people couldn't connect in Listen Together.`);
  need(fs.existsSync(notesFile), `Write the release notes first: ${notesFile}`);
  need(git('branch', '--show-current') === BRANCH, `Switch to the ${BRANCH} branch first.`);
  need(!git('status', '--porcelain'), 'Commit your changes first: the release must match the code on GitHub.');
  git('fetch', '-q', 'origin', BRANCH);
  need(git('rev-list', '--count', `HEAD..origin/${BRANCH}`) === '0', 'GitHub has newer commits. Pull them first.');
  const locked = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')).packages;
  for (const p of ['node_modules/electron', 'node_modules/electron-updater']) {
    need(JSON.parse(fs.readFileSync(path.join(ROOT, p, 'package.json'), 'utf8')).version === locked[p].version, 'Installed packages are out of date. Close Soulleak and run: npm ci');
  }
  const tags = git('ls-remote', '--tags', '--refs', 'origin', 'soulleak-v*').split('\n').map((l) => l.split('soulleak-v')[1]).filter(Boolean);
  const old = tags.find((t) => !newer(version, t));
  need(!old, `${old} is already on GitHub. Raise the version in package.json first.`);

  step('Running the tests');
  execFileSync(process.execPath, ['--test'], { cwd: ROOT, stdio: 'inherit' });

  step('Building');
  for (const f of ['latest.yml', `soulleak-${version}-win-x64.exe`]) fs.rmSync(path.join(DIST, f), { force: true });
  execFileSync(process.execPath, [require.resolve('electron-builder/cli.js'), '--win', '--publish', 'never'], { cwd: ROOT, stdio: 'inherit' });
  const names = releaseFiles(DIST, version);
  checkContents(require('@electron/asar').listPackage(path.join(DIST, 'win-unpacked/resources/app.asar')));

  if (!publish) { console.log(`\n${tag} is ready in dist/. To publish it: npm run release -- --publish`); return; }

  step('Uploading to a private draft');
  const login = execFileSync('git', ['credential', 'fill'], { cwd: ROOT, encoding: 'utf8', input: `protocol=https\nhost=github.com\npath=${repo}.git\n\n` });
  const token = (/^password=(.+)$/m.exec(login) || [])[1];
  need(token, 'Git has no saved GitHub login on this PC.');
  const github = async (url, method = 'GET', body = undefined, type = 'application/json') => {
    const res = await fetch(url, { method, body, headers: { Authorization: `Bearer ${token.trim()}`, Accept: 'application/vnd.github+json', 'User-Agent': 'soulleak-release', ...(body ? { 'Content-Type': type } : {}) } });
    const data = await res.json();
    need(res.ok, `GitHub said ${res.status}: ${data.message}`);
    return data;
  };
  const api = `https://api.github.com/repos/${repo}/releases`;
  const draft = await github(api, 'POST', JSON.stringify({ tag_name: tag, target_commitish: BRANCH, name: `Soulleak ${version}`, body: fs.readFileSync(notesFile, 'utf8'), draft: true }));
  try {
    for (const n of names) {
      const file = path.join(DIST, n);
      const up = await github(`https://uploads.github.com/repos/${repo}/releases/${draft.id}/assets?name=${encodeURIComponent(n)}`, 'POST', fs.readFileSync(file), 'application/octet-stream');
      need(up.state === 'uploaded' && up.digest === `sha256:${hash(file, 'sha256', 'hex')}`, `${n} did not upload correctly.`);
      console.log(`  ${n}`);
    }
    step('Publishing');
    git('tag', '-f', tag);
    git('push', '--atomic', 'origin', BRANCH, `refs/tags/${tag}`);
    const live = await github(`${api}/${draft.id}`, 'PATCH', JSON.stringify({ draft: false, make_latest: 'true' }));
    console.log(`\n${tag} is live: ${live.html_url}`);
  } catch (e) {
    console.error(`\nThe release is still a private draft. Delete it on https://github.com/${repo}/releases before trying again.`);
    throw e;
  }
}

if (require.main === module) main().catch((e) => { console.error(`\nNot released: ${e.message}`); process.exit(1); });
module.exports = { releaseFiles, checkContents, newer };

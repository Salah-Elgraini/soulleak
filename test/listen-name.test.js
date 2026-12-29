// Listen Together never invents a name: it uses the one you typed or your nickname, and asks when there is neither.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '../src/renderer/listen-together.js'), 'utf8');
const start = source.indexOf('  // Your name in a room'), end = source.indexOf('  function keyOf(');

function enter(saved, typed = '') {
  assert.ok(start > 0 && end > start, 'the name code is still in listen-together.js');
  const store = { ...saved }, box = { value: typed, focused: false, focus() { this.focused = true; } };
  const name = vm.runInNewContext(`${source.slice(start, end)}; dropAutoName(); needName()`, {
    NAME_KEY: 'soulleak_lt_name', toast() {}, document: { getElementById: () => box },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } }
  });
  return { name, asked: box.focused };
}

test('no name: asks instead of inventing one', () => assert.deepStrictEqual(enter({ riff_user_nickname: 'User' }), { name: '', asked: true }));
test('an old automatic name is dropped', () => assert.deepStrictEqual(enter({ soulleak_lt_name: 'Soul4821' }), { name: '', asked: true }));
test('a typed name like the old automatic ones is kept', () => assert.deepStrictEqual(enter({}, 'Soul2024'), { name: 'Soul2024', asked: false }));
test('and is still there after a restart', () => assert.deepStrictEqual(enter({ soulleak_lt_name: 'Soul2024', soulleak_lt_auto_name_dropped: '1' }, 'Soul2024'), { name: 'Soul2024', asked: false }));
test('the typed name is used', () => assert.deepStrictEqual(enter({}, ' Ali '), { name: 'Ali', asked: false }));
test('otherwise your nickname', () => assert.deepStrictEqual(enter({ riff_user_nickname: 'Nour' }), { name: 'Nour', asked: false }));

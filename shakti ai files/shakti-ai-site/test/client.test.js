const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const get = id => html.match(new RegExp('<script id="' + id + '">([\\s\\S]*?)</script>'))[1];
test('client unit tests all pass', () => {
  const R = new Function(get('core') + get('tests') + '\nreturn runTests();')();
  assert.deepEqual(R.filter(r => !r[1]), []); assert.ok(R.length >= 35);
});
test('client app script has no syntax errors', () => { new Function(get('core') + get('tests') + get('app')); });
test('client calls /api/chat and never contains an API key', () => { assert.ok(html.includes("'/api/chat'")); assert.ok(!/sk-ant-/.test(html)); });

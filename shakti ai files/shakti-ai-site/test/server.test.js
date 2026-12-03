const test = require('node:test'), assert = require('node:assert');
const H = require('../lib/handler');
const good = { mode: 'text', messages: [{ role: 'user', content: 'hi' }] };
const env = { ANTHROPIC_API_KEY: 'k' };
const okFetch = async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'world' }] }) });
let n = 0; const ip = () => 'ip' + (++n);
test('405 on GET', async () => assert.equal((await H.handle({ method: 'GET', ip: ip() }, env)).status, 405));
test('500 without API key', async () => assert.equal((await H.handle({ method: 'POST', body: good, ip: ip() }, {})).status, 500));
test('401 when access code wrong/missing', async () => {
  const e = { ...env, ACCESS_CODE: 'abc' };
  assert.equal((await H.handle({ method: 'POST', body: good, headers: {}, ip: ip() }, e, okFetch)).status, 401);
  assert.equal((await H.handle({ method: 'POST', body: good, headers: { 'x-access-code': 'abd' }, ip: ip() }, e, okFetch)).status, 401);
});
test('200 with correct access code', async () => {
  const r = await H.handle({ method: 'POST', body: good, headers: { 'x-access-code': 'abc' }, ip: ip() }, { ...env, ACCESS_CODE: 'abc' }, okFetch);
  assert.equal(r.status, 200); assert.equal(r.json.text, 'Hello world');
});
test('sends key + version headers and model to Anthropic', async () => {
  let seen; await H.handle({ method: 'POST', body: good, ip: ip() }, { ...env, ANTHROPIC_MODEL: 'm1' }, async (u, o) => { seen = { u, o }; return okFetch(); });
  assert.equal(seen.u, 'https://api.anthropic.com/v1/messages');
  assert.equal(seen.o.headers['x-api-key'], 'k'); assert.equal(seen.o.headers['anthropic-version'], '2023-06-01');
  assert.equal(JSON.parse(seen.o.body).model, 'm1');
});
test('default model', () => assert.equal(H.buildRequest(H.validate(good).value, {}).model, 'claude-sonnet-5-5'));
test('image mode uses SVG system prompt and bigger budget', () => {
  const r = H.buildRequest(H.validate({ mode: 'image', messages: [{ role: 'user', content: 'a fox' }] }).value, {});
  assert.ok(r.system.includes('SVG')); assert.equal(r.max_tokens, 8000); assert.equal(r.messages.length, 1);
});
test('instructions appended to text system prompt', () => assert.ok(H.buildRequest(H.validate({ ...good, instructions: 'be brief' }).value, {}).system.includes('be brief')));
test('400 invalid inputs', async () => {
  for (const b of [null, {}, { mode: 'x', messages: good.messages }, { mode: 'text', messages: [] }, { mode: 'text', messages: [{ role: 'system', content: 'a' }] },
    { mode: 'text', messages: [{ role: 'user', content: 'x'.repeat(9000) }] }, { mode: 'text', messages: [{ role: 'assistant', content: 'a' }] },
    { mode: 'text', messages: Array(31).fill({ role: 'user', content: 'a' }) }, { mode: 'text', messages: [{ role: 'user', content: '  ' }] }])
    assert.equal((await H.handle({ method: 'POST', body: b, ip: ip() }, env, okFetch)).status, 400);
});
test('502 on upstream error without leaking details', async () => {
  const r = await H.handle({ method: 'POST', body: good, ip: ip() }, env, async () => ({ ok: false, status: 529, json: async () => ({ error: 'secret' }) }));
  assert.equal(r.status, 502); assert.ok(!JSON.stringify(r.json).includes('secret'));
});
test('502 on network failure', async () => assert.equal((await H.handle({ method: 'POST', body: good, ip: ip() }, env, async () => { throw new Error('x'); })).status, 502));
test('rate limit blocks after 20/min then recovers', () => {
  const t0 = 1e6; for (let i = 0; i < 20; i++) assert.equal(H.rateLimited('rl', t0 + i), false);
  assert.equal(H.rateLimited('rl', t0 + 21), true); assert.equal(H.rateLimited('rl', t0 + 61000), false);
});
test('safeEq', () => { assert.ok(H.safeEq('a', 'a')); assert.ok(!H.safeEq('a', 'b')); assert.ok(!H.safeEq('a', undefined)); });

const IMG = { media_type: 'image/jpeg', data: 'A'.repeat(100) };
test('edit mode: requires photo, builds image block, small token budget', () => {
  assert.equal(H.validate({ mode: 'edit', messages: good.messages }).ok, false);
  const r = H.buildRequest(H.validate({ mode: 'edit', messages: good.messages, image: IMG }).value, {});
  assert.equal(r.max_tokens, 600); assert.ok(r.system.includes('photo-editing'));
  assert.equal(r.messages[0].content[0].type, 'image'); assert.equal(r.messages[0].content[1].text, 'hi');
});
test('text mode with image attaches it to last user message only', () => {
  const v = H.validate({ mode: 'text', messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'what is this?' }], image: IMG }).value;
  const r = H.buildRequest(v, {}); assert.equal(typeof r.messages[0].content, 'string'); assert.ok(Array.isArray(r.messages[2].content));
});
test('video mode: no image, JSON planner prompt', () => {
  const v = H.validate({ mode: 'video', messages: good.messages, image: IMG }).value;
  assert.equal(v.image, null); assert.ok(H.buildRequest(v, {}).system.includes('video-editing'));
});
test('invalid images rejected', () => {
  for (const im of [{ media_type: 'image/svg+xml', data: 'A'.repeat(100) }, { media_type: 'image/jpeg', data: 'not base64!!' + 'A'.repeat(30) }, { media_type: 'image/jpeg', data: 'A'.repeat(3500001) }, { media_type: 'image/jpeg', data: 'AA' }, 'str'])
    assert.equal(H.validate({ mode: 'text', messages: good.messages, image: im }).ok, false);
});
test('handler passes image through to Anthropic', async () => {
  let body; await H.handle({ method: 'POST', body: { mode: 'edit', messages: good.messages, image: IMG }, ip: ip() }, env, async (u, o) => { body = JSON.parse(o.body); return okFetch(); });
  assert.equal(body.messages[0].content[0].source.data, IMG.data);
});

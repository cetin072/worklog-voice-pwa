import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../netlify/functions/voice-title.mts';

function setup(t) {
  const env = {
    SUPABASE_URL: 'https://auth.invalid', SUPABASE_PUBLISHABLE_KEY: 'test-public',
    LUNA_ALLOWED_USER_ID: 'owner', OPENAI_API_KEY: 'test-secret',
  };
  const old = globalThis.Netlify;
  globalThis.Netlify = { env: { get: key => env[key] } };
  t.after(() => { globalThis.Netlify = old; });
  const calls = [];
  const state = { env, calls, user: 'owner', title: '애터미 치약 재고 확인', status: 'completed' };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init });
    if (url === 'https://auth.invalid/auth/v1/user') {
      return Response.json({ id: state.user }, { status: state.user ? 200 : 401 });
    }
    if (state.failure) throw new Error('private upstream failure');
    const content = [{ type: 'output_text', text: JSON.stringify({ title: state.title }) }];
    return Response.json({ status: state.status, output: [{ type: 'message', content }] });
  });
  return state;
}

function post(body, authorization = 'Bearer session') {
  return handler(new Request('https://app.invalid/api/voice-title', {
    method: 'POST', headers: { authorization }, body: JSON.stringify(body),
  }));
}

test('only the verified owner can request a suggestion, with no workspace writes', async t => {
  const { calls } = setup(t);
  const title = '에터미 치약 재고 확인';
  const response = await post({ title });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { title: '애터미 치약 재고 확인' });
  assert.deepEqual(calls.map(call => call.url), ['https://auth.invalid/auth/v1/user','https://api.openai.com/v1/responses']);
  assert.equal(calls[0].init.headers.authorization, 'Bearer session');
  const { init } = calls[1];
  assert.equal(init.headers.authorization, 'Bearer test-secret');
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal instanceof AbortSignal);
  const body = JSON.parse(init.body);
  assert.deepEqual(JSON.parse(body.input), { title });
  assert.equal(body.model, 'gpt-6-luna');
  assert.equal(body.store, false);
  assert.equal(body.reasoning.effort, 'none');
  assert.equal(body.text.format.strict, true);
  assert.ok(body.max_output_tokens <= 512);
  assert.doesNotMatch(init.body, /session|test-secret/);
});

test('requests fail closed before model use on missing configuration or wrong user', async t => {
  const state = setup(t);
  const input = { title: '테스트' };
  assert.equal((await post(input, '')).status, 401);
  for (const key of ['OPENAI_API_KEY', 'LUNA_ALLOWED_USER_ID']) {
    const old = state.env[key];
    state.env[key] = '';
    assert.equal((await post(input)).status, 503);
    state.env[key] = old;
  }
  assert.equal(state.calls.length, 0);
  state.user = 'other';
  assert.equal((await post(input)).status, 403);
  state.user = '';
  assert.equal((await post(input)).status, 401);
  assert.equal(state.calls.length, 2);
  assert.ok(state.calls.every(call => call.url === 'https://auth.invalid/auth/v1/user'));
});

test('rejects oversized, empty and overbroad input before any network calls', async t => {
  const { calls } = setup(t);
  for (const body of [null, { title: ' ' }, { title: '가'.repeat(301) }, { title: '업무', date: 'today' }]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal((await post({ title: '가'.repeat(4097) })).status, 413);
  assert.equal(calls.length, 0);
});

test('incomplete, malformed and failed model results never leak raw data', async t => {
  const state = setup(t);
  for (const patch of [{ title: 'x\ny' }, { title: ' ' }, { title: '가'.repeat(161) },
    { title: '업무', status: 'incomplete' }, { failure: true }]) {
    Object.assign(state, patch);
    const result = await post({ title: '개인 업무' });
    assert.equal(result.status, 502);
    assert.deepEqual(await result.json(), { error: 'TITLE_SUGGESTION_FAILED' });
  }
});

test('accepts 300 input characters and the edit limit of 160 output characters', async t => {
  const state = setup(t);
  state.title = '가'.repeat(160);
  const result = await post({ title: '나'.repeat(300) });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { title: state.title });
});

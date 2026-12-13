import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { nativeComponentHarness, nativeNodes, nativeWords } from './helpers/native-component-harness.mjs';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { suggestVoiceTitle } = await import('../mobile/src/platform/worklog-api.ts');
const client = { auth: { getSession: async () => ({
  data: { session: { user: { id: 'owner' }, access_token: 'session' } },
}) } };

function panel() {
  return nativeComponentHarness('mobile/src/features/work/work-record-edit-sheet.tsx', 'TitleSuggestion', {
    '@react-native-community/datetimepicker': { __esModule: true, default: 'DateTimePicker' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/src/ui/theme': { mobileTheme: { colors: {}, size: {}, radius: {} } },
    './work-folders-store': {},
  });
}
const button = (tree, text) => nativeNodes(tree).find(node =>
  node.type === 'Pressable' && nativeWords(node).trim() === text);

test('Luna sends only the title on demand and changes the draft only on explicit selection', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).pathname, '/api/voice-title');
    assert.equal(init.headers.authorization, 'Bearer session');
    assert.deepEqual(JSON.parse(init.body), { title: '에터미 재고' });
    return Response.json({ title: '애터미 재고', date: '2099-12-01' });
  });
  const h = panel();
  const onApply = t.mock.fn();
  const props = { title: '에터미 재고', request: title => suggestVoiceTitle(client, 'owner', title), onApply };
  const initial = h.render(props);
  await h.effects();
  assert.match(nativeWords(initial), /업무명만 OpenAI/);
  assert.equal(fetch.mock.callCount(), 0);
  await button(initial, 'Luna로 업무명 보정').props.onPress();
  const proposal = h.render(props);
  assert.match(nativeWords(proposal), /애터미 재고/);
  assert.equal(onApply.mock.callCount(), 0);
  button(proposal, '업무명에 반영').props.onPress();
  assert.deepEqual(onApply.mock.calls[0].arguments, ['애터미 재고']);
});

test('double tap sends once and a late reply cannot populate a dismissed panel', async t => {
  const h = panel();
  const deferred = Promise.withResolvers();
  const request = t.mock.fn(() => deferred.promise);
  const props = { title: '원문', request, onApply: assert.fail };
  const ask = button(h.render(props), 'Luna로 업무명 보정').props.onPress;
  await h.effects();
  const first = ask();
  await ask();
  assert.equal(request.mock.callCount(), 1);
  h.close();
  deferred.resolve('늦은 결과');
  await first;
  assert.doesNotMatch(nativeWords(h.render(props)), /늦은 결과/);
});

test('disabled service and oversized suggestions leave the editor unchanged', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(suggestVoiceTitle(client, 'old-owner', '원문'), /Session changed/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(suggestVoiceTitle(client, 'owner', '원문'), /LUNA_UNAVAILABLE/);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  await assert.rejects(suggestVoiceTitle(client, 'owner', '원문'), /LUNA_UNAVAILABLE/);
  fetch.mock.mockImplementation(async () => Response.json({ title: '가'.repeat(161) }));
  await assert.rejects(suggestVoiceTitle(client, 'owner', '원문'), /Invalid title response/);
  await assert.rejects(suggestVoiceTitle(client, 'owner', '가'.repeat(301)), /Invalid title request/);
  assert.equal(fetch.mock.callCount(), 3);
});

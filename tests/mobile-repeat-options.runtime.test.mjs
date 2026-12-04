import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const model = await import('../mobile/src/features/recurring/recurrence-model.ts');
const { nativeComponentHarness, nativeNodes, nativeWords } = await import('./helpers/native-component-harness.mjs');

test('매월 옵션에서 순서와 요일을 고르고 기존 날짜 기준으로 돌아간다', () => {
  const harness = nativeComponentHarness(
    new URL('../mobile/src/features/recurring/repeat-options.tsx', import.meta.url),
    'RepeatOptions',
    { './recurrence-model': model },
  );
  let value = null;
  const anchor = '2026-12-24';
  const render = () => harness.render({ value, anchor, onChange: next => { value = next; } });
  const button = label => nativeNodes(render()).find(node => node.type === 'Pressable'
    && (node.props.accessibilityLabel === label || nativeWords(node.props.children).replace(/\s+/g, ' ').trim() === label));
  const press = label => {
    const node = button(label);
    assert.ok(node, label);
    node.props.onPress();
  };

  press('반복 없음 ⌄');
  press('매월');
  assert.equal(value.kind, 'monthly');
  press('몇째 요일');
  assert.equal(value.ordinal, 4);
  assert.deepEqual(value.weekdays, [4]);
  press('다섯째');
  press('반복 수요일');
  assert.equal(button('다섯째').props.accessibilityState.selected, true);
  assert.equal(button('반복 목요일').props.accessibilityState.selected, false);
  assert.ok(nativeWords(render()).includes('매월 다섯째 수요일'));
  assert.deepEqual(model.validateRule(value), {
    kind: 'monthly-weekday', interval: 1, anchor, weekdays: [3], ordinal: 5, unit: 'day',
  });
  press('같은 날짜');
  assert.equal(value.kind, 'monthly');
  assert.equal(value.ordinal, undefined);
  assert.equal(button('다섯째'), undefined);
});

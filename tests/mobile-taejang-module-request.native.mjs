import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import test from 'node:test';
import { loadTaejangMenu } from './helpers/taejang-menu-native.mjs';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { mobileTheme } = await import('../mobile/src/ui/theme.ts');
const { workspaceStyles } = await import('../mobile/src/ui/workspace-styles.ts');
const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const React = requireMobile('react');
const { act, create } = requireMobile('react-test-renderer');
const ts = requireMobile('typescript');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const app = readFileSync(new URL('../mobile/app/index.tsx', import.meta.url), 'utf8');
const source = readFileSync(new URL('../mobile/src/features/taejang/module-request.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
}).outputText;

async function mount(t, share) {
  const native = Object.fromEntries(
    ['ActivityIndicator', 'KeyboardAvoidingView', 'Modal', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'].map(tag => [tag, tag]),
  );
  native.StyleSheet = { create: value => value };
  native.Platform = { OS: 'android' };
  native.Share = { share };
  native.useWindowDimensions = () => ({ width: 320, fontScale: 1 });
  const imports = {
    react: React, 'react-native': native,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 16 }) },
    '../../ui/taejang-menu': loadTaejangMenu(ts, React, native, mobileTheme),
    '../../ui/theme': { mobileTheme }, '../../ui/workspace-styles': { workspaceStyles },
  };
  const exports = {};
  new Function('React', 'require', 'exports', code)(React, name => imports[name], exports);
  let renderer;
  await act(() => { renderer = create(React.createElement(exports.TaejangModuleRequest)); });
  t.after(() => act(() => renderer.unmount()));
  const text = node => typeof node === 'string' ? node : node.children.map(text).join('');
  const button = name => renderer.root.findAllByType('Pressable').find(node => text(node).includes(name));
  return {
    button,
    modal: () => renderer.root.findAllByType('Modal')[0],
    form: () => renderer.root.findByType('TextInput'),
    content: () => renderer.root.findAllByType('Text').map(text).join('\n'),
    tap: name => act(async () => { button(name).props.onPress(); }),
    type: value => act(() => renderer.root.findByType('TextInput').props.onChangeText(value)),
  };
}

test('module requests are shown inside the authorized Taejang tab grid', () => {
  const block = app.match(/screen === 'taejang' && canOpenTaejang \?([\s\S]*?)<\/TaejangMenuGrid>/)?.[1];
  assert.match(block, /<TaejangMenuGrid>[\s\S]*<TaejangModuleRequest/);
});

test('module requests open a dedicated form and share only the entered text on demand', async t => {
  const sent = [];
  const ui = await mount(t, async payload => { sent.push(payload); });
  assert.equal(ui.modal(), undefined);
  await ui.tap('모듈 추가');
  assert.equal(ui.modal().props.presentationStyle, 'fullScreen');
  assert.match(ui.content(), /새 모듈 제작 의뢰/);
  assert.equal(ui.button('요청 내용 공유').props.disabled, true);
  await ui.type('  ');
  assert.equal(ui.button('요청 내용 공유').props.disabled, true);
  assert.deepEqual(sent, []);
  await ui.type('  출고 일정 메뉴가 필요해요.  ');
  assert.equal(ui.button('요청 내용 공유').props.disabled, false);
  await ui.tap('요청 내용 공유');
  assert.deepEqual(sent, [{ title: '새 모듈 제작 의뢰', message: '새 모듈 제작 의뢰\n\n출고 일정 메뉴가 필요해요.' }]);
});

test('a rejected share retains the request and closing returns to the tile', async t => {
  const ui = await mount(t, async () => { throw Error('sharing unavailable'); });
  await ui.tap('모듈 추가');
  await ui.type('담당별 메뉴 요청');
  await ui.tap('요청 내용 공유');
  assert.match(ui.content(), /공유를 열지 못했습니다/);
  assert.equal(ui.form().props.value, '담당별 메뉴 요청');
  await act(() => ui.modal().props.onRequestClose());
  assert.equal(ui.modal(), undefined);
  await ui.tap('모듈 추가');
  assert.equal(ui.form().props.value, '담당별 메뉴 요청');
});

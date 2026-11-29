import { mobileUiMock } from './helpers/mobile-ui-mock.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import test from 'node:test';
import { loadTaejangMenu } from './helpers/taejang-menu-native.mjs';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { mobileThemeForMode } = await import('../mobile/src/ui/theme.ts');const mobileTheme = mobileThemeForMode('light');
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

async function mount(t, { launch, copy = async () => true, platform = 'android', fontScale = 1 }) {
  const native = Object.fromEntries(
    ['ActivityIndicator', 'KeyboardAvoidingView', 'Modal', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'].map(tag => [tag, tag]),
  );
  native.StyleSheet = { create: value => value };
  native.Platform = { OS: platform };
  native.useWindowDimensions = () => ({ width: 320, fontScale });
  const imports = {
    react: React, 'react-native': native,
    'expo-clipboard': { setStringAsync: copy },
    'expo-intent-launcher': { startActivityAsync: launch },
    'expo-linking': { openURL: launch },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 16 }) },
    '../../ui/taejang-menu': loadTaejangMenu(ts, React, native, mobileTheme),
    '../../ui/theme': { mobileTheme }, '../../ui/workspace-styles': { workspaceStyles },
  };
  const exports = {};
  new Function('React', 'require', 'exports', code)(React, name => mobileUiMock(name, native, imports[name]) ?? imports[name], exports);
  function FormHarness() {
    const [description, onChangeDescription] = React.useState('');
    return React.createElement(exports.TaejangModuleRequest, { description, onChangeDescription });
  }
  let renderer;
  await act(() => { renderer = create(React.createElement(FormHarness)); });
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

test('all four cards share a surface, keep distinct icons and switch to one column at large font sizes', async () => {
  let dimensions = { width: 320, fontScale: 1 };
  const native = {
    ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Text: 'Text', View: 'View',
    StyleSheet: { create: value => value }, useWindowDimensions: () => dimensions,
  };
  const { TaejangMenuGrid, TaejangMenuTile, taejangMenuTitles } = loadTaejangMenu(ts, React, native, mobileTheme);
  const renderTiles = () => React.createElement(TaejangMenuGrid, null, Object.keys(taejangMenuTitles).map(kind =>
    React.createElement(TaejangMenuTile, { kind, key: kind, onPress() {} })));
  let renderer;
  await act(() => { renderer = create(renderTiles()); });
  try {
    const buttons = () => renderer.root.findAllByType('Pressable');
    const cardStyle = button => Object.assign({}, ...button.props.style({ pressed: false }).filter(Boolean));
    assert.deepEqual(buttons().map(button => button.props.accessibilityLabel), Object.values(taejangMenuTitles));
    assert.ok(buttons().every(button => cardStyle(button).width === '48%' && cardStyle(button).height === undefined));
    assert.ok(buttons().every(button => cardStyle(button).backgroundColor === mobileTheme.colors.surface));
    const iconBackground = button => button.findAllByType('View')[0].props.style.at(-1).backgroundColor;
    assert.equal(new Set(buttons().map(iconBackground)).size, 4);
    dimensions = { width: 320, fontScale: 2 };
    await act(() => renderer.update(renderTiles()));
    assert.ok(buttons().every(button => cardStyle(button).width === '100%' && cardStyle(button).height === undefined));
  } finally {
    await act(() => renderer.unmount());
  }
});

test('module requests open an email draft with an exact recipient, subject and multiline body', async t => {
  const opened = [];
  const ui = await mount(t, { launch: async (...args) => { opened.push(args); } });
  assert.equal(ui.modal(), undefined);
  await ui.tap('모듈 추가');
  assert.equal(ui.modal().props.presentationStyle, 'fullScreen');
  assert.match(ui.content(), /새 모듈 제작 의뢰/);
  assert.equal(ui.button('메일로 의뢰하기').props.disabled, true);
  await ui.type('  ');
  assert.equal(ui.button('메일로 의뢰하기').props.disabled, true);
  assert.deepEqual(opened, []);
  const request = '  출고 일정 메뉴가 필요해요.\n\n예: 납품 & 검수 + 현황?  ';
  await ui.type(request);
  assert.equal(ui.button('메일로 의뢰하기').props.disabled, false);
  await ui.tap('메일로 의뢰하기');
  assert.equal(opened.length, 1);
  assert.equal(opened[0][0], 'android.intent.action.SENDTO');
  const url = new URL(opened[0][1].data);
  assert.equal(url.protocol, 'mailto:');
  assert.equal(url.pathname, 'cetin072072@gmail.com');
  assert.deepEqual([...url.searchParams], [
    ['subject', '[태장 업무수첩] 모듈 제작 의뢰'],
    ['body', request.replaceAll('\n', '\r\n')],
  ]);
  assert.ok(url.href.includes('%0D%0A%0D%0A'));
  assert.equal(ui.form().props.value, request);
  assert.doesNotMatch(ui.content(), /전송 완료|접수 완료/);
});

test('a missing email app offers separate copies and preserves the request across closing', async t => {
  const copies = [];
  const ui = await mount(t, {
    launch: async () => { throw Error('mail unavailable'); },
    copy: async value => { copies.push(value); return true; },
    fontScale: 2,
  });
  await ui.tap('모듈 추가');
  const request = '담당별 메뉴 요청\n두 번째 줄';
  await ui.type(request);
  await ui.tap('메일로 의뢰하기');
  assert.match(ui.content(), /메일 작성창을 열지 못했습니다/);
  await ui.tap('받는 주소 복사');
  await ui.tap('요청 내용 복사');
  assert.deepEqual(copies, ['cetin072072@gmail.com', request]);
  assert.equal(ui.form().props.value, request);
  await act(() => ui.modal().props.onRequestClose());
  assert.equal(ui.modal(), undefined);
  await ui.tap('모듈 추가');
  assert.equal(ui.form().props.value, request);
});

test('iOS opens the same mailto draft and leaves the form editable on return', async t => {
  const opened = [];
  const ui = await mount(t, { platform: 'ios', launch: async uri => { opened.push(uri); } });
  await ui.tap('모듈 추가');
  await ui.type('도움이 필요해요\n이어서 입력');
  await ui.tap('메일로 의뢰하기');
  assert.equal(opened.length, 1);
  assert.equal(new URL(opened[0]).searchParams.get('body'), '도움이 필요해요\r\n이어서 입력');
  assert.equal(ui.button('메일로 의뢰하기').props.disabled, false);
});

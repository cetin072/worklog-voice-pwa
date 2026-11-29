import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setImmediate as tick } from 'node:timers/promises';
import * as theme from '../mobile/src/ui/theme.ts';

const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const React = requireMobile('react');
const { act, create } = requireMobile('react-test-renderer');
const ts = requireMobile('typescript');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function load(file, modules) {
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  const exports = {};
  new Function('React', 'require', 'exports', code)(React, name => {
    assert.ok(name === 'react' || modules[name], 'Unexpected boundary ' + name);
    return name === 'react' ? React : modules[name];
  }, exports);
  return exports;
}

const nativeComponents = {
  View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable',
  StyleSheet: { create: styles => styles },
};

async function mount(storage, capture) {
  const nativeCalls = [];
  const native = { ...nativeComponents, Platform: { OS: 'android' }, Appearance: {
    setColorScheme(mode) { nativeCalls.push(mode); },
  } };
  const appearance = load('mobile/src/ui/appearance-provider.tsx', {
    'react-native': native, 'expo-secure-store': storage, './theme': theme,
  });
  const { AppearanceSettings } = load('mobile/src/features/settings/appearance-settings.tsx', {
    'react-native': native, '@/src/ui/appearance-provider': appearance, '@/src/ui/theme': theme,
  });
  const { ThemedTextInput } = load('mobile/src/ui/themed-controls.tsx', {
    'react-native': native, './appearance-provider': appearance, './theme': theme,
  });
  function Draft() {
    const [value, change] = React.useState('');
    const { mode, colors } = appearance.useMobileTheme();
    capture?.(mode);
    return React.createElement('View', { testID: 'work-screen', style: { backgroundColor: colors.background } },
      React.createElement(ThemedTextInput, { value, onChangeText: change }));
  }

  let renderer;
  await act(async () => {
    renderer = create(React.createElement(appearance.AppAppearanceProvider, null,
      React.createElement(Draft), React.createElement(AppearanceSettings)));
    await tick();
  });
  const radio = label => renderer.root.findByProps({ accessibilityRole: 'radio', accessibilityLabel: label });
  const input = () => renderer.root.findByType('TextInput');
  return {
    root: renderer.root, radio, input, nativeCalls,
    press: label => act(async () => { radio(label).props.onPress(); await tick(); }),
    close: () => act(() => renderer.unmount()),
  };
}

test('dark is the default; switching recolors existing screens without losing input and restores light on restart', async () => {
  let stored;
  const store = { getItemAsync: async () => stored, setItemAsync: async (_key, value) => { stored = value; } };
  const { colors: dark } = theme.mobileThemeForMode('dark');
  const { colors: light } = theme.mobileThemeForMode('light');
  const first = await mount(store);
  try {
    assert.equal(first.radio('다크 모드').props.accessibilityState.checked, true);
    assert.equal(first.root.findByProps({ testID: 'work-screen' }).props.style.backgroundColor, dark.background);
    assert.equal(first.input().props.placeholderTextColor, dark.textMuted);
    await act(() => first.input().props.onChangeText('작성 중인 업무'));
    await first.press('라이트 모드');
    assert.equal(first.radio('라이트 모드').props.accessibilityState.checked, true);
    assert.equal(first.root.findByProps({ testID: 'work-screen' }).props.style.backgroundColor, light.background);
    assert.equal(first.input().props.style[0].color, light.text);
    assert.equal(first.input().props.value, '작성 중인 업무');
    assert.deepEqual(first.nativeCalls, ['dark', 'light']);
    assert.equal(stored, 'light');
  } finally {
    await first.close();
  }
  const reopened = await mount(store);
  try {
    assert.equal(reopened.radio('라이트 모드').props.accessibilityState.checked, true);
    await reopened.press('다크 모드');
    assert.equal(stored, 'dark');
  } finally {
    await reopened.close();
  }
});

test('a late preference read cannot override the current selection and a failed save can be retried', async () => {
  let finishRead, stored, fail = true;
  const store = {
    getItemAsync: () => new Promise(resolve => { finishRead = resolve; }),
    setItemAsync: async (_key, value) => {
      if (fail) throw Error('fixture storage error');
      stored = value;
    },
  };
  const app = await mount(store);
  try {
    await app.press('라이트 모드');
    await act(async () => { finishRead('dark'); await tick(); });
    assert.equal(app.radio('라이트 모드').props.accessibilityState.checked, true);
    assert.match(app.root.findByProps({ accessibilityLiveRegion: 'polite' }).props.children, /저장하지 못했습니다/);
    fail = false;
    await app.press('라이트 모드');
    assert.equal(stored, 'light');
    assert.equal(app.root.findAllByProps({ accessibilityLiveRegion: 'polite' }).length, 0);
  } finally {
    await app.close();
  }
});

function luminance(hex) {
  const values = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

test('both Home-derived palettes provide readable text, actions, selection, and warning states', () => {
  const pairs = [
    ['text', 'background'], ['text', 'surface'], ['textMuted', 'surface'],
    ['link', 'surface'], ['link', 'selectionBackground'], ['primaryText', 'primary'],
    ['danger', 'dangerBackground'], ['success', 'successBackground'], ['warning', 'todayBackground'],
  ];
  for (const mode of ['dark', 'light']) {
    const { colors, palette, spacing, radius, size } = theme.mobileThemeForMode(mode);
    assert.equal(colors.background, palette.background);
    assert.equal(colors.surface, palette.surface);
    assert.equal(colors.link, palette.accent);
    assert.equal(spacing.page, 16);
    assert.ok(radius.card >= 12 && radius.card <= 16);
    assert.ok(size.touchTarget >= 48);
    for (const [fg, bg] of pairs) {
      const values = [luminance(colors[fg]), luminance(colors[bg])].sort((a, b) => b - a);
      assert.ok((values[0] + 0.05) / (values[1] + 0.05) >= 4.5, `${mode} ${fg} / ${bg}`);
    }
  }
});

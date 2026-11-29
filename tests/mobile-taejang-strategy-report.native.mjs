import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import test from 'node:test';
import { loadTaejangMenu } from './helpers/taejang-menu-native.mjs';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const api = await import('../mobile/src/features/strategy-reports/strategy-report-api.ts');
const { loadStrategyReportMonth, StrategyReportDenied } = api;
const { workspaceStyles } = await import('../mobile/src/ui/workspace-styles.ts');
const { mobileTheme } = await import('../mobile/src/ui/theme.ts');
const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const React = requireMobile('react');
const { act, create } = requireMobile('react-test-renderer');
const ts = requireMobile('typescript');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const ownerId = 'fixture-owner';
const access = (overrides = {}) => ({
  ownerId, current: () => true,
  config: { dataSchema: 'worklog', supabaseUrl: 'https://jgsxpdflgkqroecfjzxq.supabase.co' },
  client: { auth: {
    getSession: async () => ({ data: { session: { access_token: 'fixture-token' } } }),
    getUser: async () => ({ data: { user: { id: ownerId } } }),
  } },
  ...overrides,
});
const report = {
  id: '10000000-0000-4000-8000-000000000000', title: '저녁 보고', content: '첫 줄\n\n둘째 줄: 1,500원',
  date: '2026-11-29', slot: 'evening',
};
const month = '2026-11';
const allowed = (reports = [report]) => Response.json({ personalAccess: true, month, reports });
const componentSource = readFileSync(
  new URL('../mobile/src/features/strategy-reports/strategy-reports.tsx', import.meta.url), 'utf8',
);
const componentCode = ts.transpileModule(componentSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
}).outputText;

async function mount(t, transport) {
  const { client, config } = access();
  let authChange;
  client.auth.onAuthStateChange = listener => {
    authChange = listener;
    return { data: { subscription: { unsubscribe() {} } } };
  };
  const native = {
    Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: value => value },
    Modal: 'Modal', ScrollView: 'ScrollView',
    useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  };
  const imports = {
    react: React,
    'react-native': native,
    '../../ui/taejang-menu': loadTaejangMenu(ts, React, native, mobileTheme),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 16 }) },
    '../../ui/theme': { mobileTheme },
    '../../ui/workspace-styles': { workspaceStyles },
    '../home/home-calendar-model': { seoulDate: () => '2026-11-29' },
    './strategy-report-api': { ...api, loadStrategyReportMonth: (auth, date) => loadStrategyReportMonth(auth, date, transport) },
  };
  const exports = {};
  new Function('React', 'require', 'exports', componentCode)(React, name => imports[name], exports);
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(exports.TaejangStrategyReports, { client, config, ownerId }));
  });
  t.after(() => act(() => renderer.unmount()));
  const text = node => typeof node === 'string' ? node : node.children.map(text).join('');
  return {
    content: () => renderer.root.findAllByType('Text').map(text).join('\n'),
    screen: () => renderer.root.findAllByType('Modal')[0],
    back: () => act(() => renderer.root.findByType('Modal').props.onRequestClose()),
    press: label => act(() => {
      const button = renderer.root.findAllByType('Pressable').find(node => text(node).includes(label));
      assert.ok(button, label);
      button.props.onPress();
    }),
    signOut: () => act(() => authChange('SIGNED_OUT', null)),
  };
}

test('reads canonical report with the current session using only GET and preserves the exact body', async () => {
  const early = { ...report, id: '10000000-0000-4000-8000-000000000001', slot: 'morning' };
  const result = await loadStrategyReportMonth(access(), month, async (url, options) => {
    assert.equal(url, 'https://taejang.co.kr/api/strategy-reports?month=2026-11');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.authorization, 'Bearer fixture-token');
    assert.equal(options.body, undefined);
    return allowed([early, report]);
  });
  assert.deepEqual(result, { reports: [report, early], limited: false });
});

test('fails closed on the wrong project, switched account, and the server’s permission denial', async () => {
  const neverFetch = () => assert.fail('Unauthorized outbound request');
  await assert.rejects(loadStrategyReportMonth(access({ config: { dataSchema: 'worklog', supabaseUrl: 'https://other.invalid' } }), month, neverFetch), StrategyReportDenied);
  await assert.rejects(loadStrategyReportMonth(access({ ownerId: 'other-user' }), month, neverFetch), StrategyReportDenied);
  await assert.rejects(loadStrategyReportMonth(access(), month, async () => Response.json({ reports: [report] }, { status: 403 })), StrategyReportDenied);
  let current = true;
  await assert.rejects(loadStrategyReportMonth(access({ current: () => current }), month, async () => {
    current = false;
    return allowed();
  }), StrategyReportDenied);
});

test('rejects an incorrect month rather than rendering a neighboring report', async () => {
  await assert.rejects(loadStrategyReportMonth(access(), month, async () => allowed([{ ...report, date: '2026-10-29' }])),
    /STRATEGY_INVALID_RESPONSE/);
});

test('shows the private module only after the server confirms personal access', async t => {
  const response = Promise.withResolvers();
  const ui = await mount(t, () => response.promise);
  assert.equal(ui.content(), '');
  await act(async () => response.resolve(allowed()));
  assert.match(ui.content(), /내 전략보고/);
  await ui.press('내 전략보고');
  assert.match(ui.content(), /저녁 보고/);
  await ui.press(report.title);
  assert.ok(ui.content().includes(report.content));
  await ui.signOut();
  assert.equal(ui.content(), '');
});

test('opens a full-screen report list and renders only the selected report body', async t => {
  const earlier = {
    ...report, id: '10000000-0000-4000-8000-000000000001',
    title: '오전 보고', content: '별도의 오전 본문', slot: 'morning',
  };
  const ui = await mount(t, async () => allowed([report, earlier]));
  assert.equal(ui.screen(), undefined);
  assert.ok(!ui.content().includes(report.title));
  await ui.press('내 전략보고');
  assert.equal(ui.screen().props.presentationStyle, 'fullScreen');
  assert.ok(ui.content().includes(report.title));
  assert.ok(ui.content().includes(earlier.title));
  assert.ok(!ui.content().includes(report.content));
  assert.ok(!ui.content().includes(earlier.content));
  await ui.press(report.title);
  assert.ok(ui.content().includes(report.content));
  assert.ok(!ui.content().includes(earlier.title));
  assert.ok(!ui.content().includes(earlier.content));
  await ui.back();
  assert.ok(ui.content().includes(earlier.title));
  assert.ok(!ui.content().includes(report.content));
  await ui.press('닫기');
  assert.equal(ui.screen(), undefined);
  assert.equal(ui.content(), '내 전략보고');
  await ui.press('내 전략보고');
  await ui.back();
  assert.equal(ui.screen(), undefined);
});

test('the verified owner keeps the private menu while refreshing, including an initially empty month', async t => {
  const refresh = Promise.withResolvers();
  let reads = 0;
  const ui = await mount(t, () => ++reads === 1 ? Promise.resolve(allowed([])) : refresh.promise);
  assert.match(ui.content(), /내 전략보고/);
  await ui.press('내 전략보고');
  assert.match(ui.content(), /저장된 전략보고가 없습니다/);
  await ui.press('새로고침');
  assert.match(ui.content(), /전략보고를 불러오는 중입니다/);
  await act(async () => refresh.resolve(Response.json({}, { status: 403 })));
  assert.equal(ui.content(), '');
});

test('hides the shortcut and report data after the ERP denies access or the account signs out', async t => {
  await t.test('ERP denial', async t => {
    const response = Promise.withResolvers();
    const ui = await mount(t, () => response.promise);
    assert.equal(ui.content(), '');
    await act(async () => response.resolve(Response.json({ reports: [report] }, { status: 403 })));
    assert.equal(ui.content(), '');
  });

  await t.test('sign-out before the response', async t => {
    const response = Promise.withResolvers();
    const ui = await mount(t, () => response.promise);
    assert.equal(ui.content(), '');
    await ui.signOut();
    await act(async () => response.resolve(allowed()));
    assert.equal(ui.content(), '');
  });

  await t.test('older server response without an account grant', async t => {
    const ui = await mount(t, async () => Response.json({ month, reports: [report] }));
    assert.equal(ui.content(), '');
  });

  await t.test('initial server failure', async t => {
    const ui = await mount(t, async () => Response.json({}, { status: 503 }));
    assert.equal(ui.content(), '');
  });
});

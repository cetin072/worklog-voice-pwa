import { mobileUiMock } from './helpers/mobile-ui-mock.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import test from 'node:test';
import { loadTaejangMenu } from './helpers/taejang-menu-native.mjs';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const api = await import('../mobile/src/features/strategy-reports/strategy-report-api.ts');
const { loadStrategyReportMonth, StrategyReportDenied } = api;
const links = await import('../mobile/src/features/strategy-reports/strategy-report-links.ts');
const { workspaceStyles } = await import('../mobile/src/ui/workspace-styles.ts');
const { mobileThemeForMode } = await import('../mobile/src/ui/theme.ts');const mobileTheme = mobileThemeForMode('light');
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
    getSession: async () => ({ data: { session: { access_token: 'fixture-token', user: { id: ownerId } } } }),
    getUser: async () => assert.fail('A signed-in account should go directly to the verifying ERP server'),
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

async function mount(t, transport, { showTab = true, launchError = false } = {}) {
  const { client, config } = access();
  let authChange;
  let appChange;
  const openedLinks = [];
  const alerts = [];
  client.auth.onAuthStateChange = listener => {
    authChange = listener;
    return { data: { subscription: { unsubscribe() {} } } };
  };
  const native = {
    Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: value => value },
    Modal: 'Modal', ScrollView: 'ScrollView',
    useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
    AppState: { currentState: 'active', addEventListener: (_, listener) => {
      appChange = listener;
      return { remove() {} };
    } },
    Alert: { alert: message => alerts.push(message) },
  };
  const imports = {
    react: React,
    'react-native': native,
    'expo-linking': { openURL: async url => {
      openedLinks.push(url);
      if (launchError) throw Error('No app to open the link');
    } },
    './strategy-report-links': links,
    '../../ui/taejang-menu': loadTaejangMenu(ts, React, native, mobileTheme),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 16 }) },
    '../../ui/theme': { mobileTheme },
    '../../ui/workspace-styles': { workspaceStyles },
    '../home/home-calendar-model': { seoulDate: () => '2026-11-29' },
    './strategy-report-api': { ...api, loadStrategyReportMonth: (auth, date) => loadStrategyReportMonth(auth, date, transport) },
  };
  const exports = {};
  new Function('React', 'require', 'exports', componentCode)(React, name => mobileUiMock(name, native, imports[name]) ?? imports[name], exports);
  function SignedInHome({ show }) {
    const reportAccess = exports.useTaejangStrategyReportAccess(client, config, ownerId, show);
    return show && reportAccess.canRead
      ? React.createElement(exports.TaejangStrategyReports, { access: reportAccess }) : null;
  }
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(SignedInHome, { show: showTab }));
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
    showTab: show => act(() => renderer.update(React.createElement(SignedInHome, { show }))),
    changeAppState: next => act(() => {
      native.AppState.currentState = next;
      appChange(next);
    }),
    linkLabels: () => renderer.root.findAllByType('Text')
      .filter(node => node.props.accessibilityRole === 'link').map(text),
    pressLink: label => act(() => {
      const node = renderer.root.findAllByType('Text').find(item => item.props.accessibilityRole === 'link' && text(item) === label);
      assert.ok(node, label);
      node.props.onPress();
    }),
    openedLinks,
    alerts,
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
    assert.equal(options.headers['x-strategy-report-slots'], '3');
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

test('a signed-in account can load the report before opening the tab and reuse it across visits', async t => {
  const pending = Promise.withResolvers();
  let reads = 0;
  const ui = await mount(t, () => { reads++; return pending.promise; }, { showTab: false });
  assert.equal(reads, 1);
  assert.equal(ui.content(), '');
  await ui.showTab(true);
  assert.equal(ui.content(), '', 'no report tile before ERP permission');
  await ui.showTab(false);
  await act(async () => pending.resolve(allowed()));
  await ui.showTab(true);
  await ui.press('내 전략보고');
  assert.match(ui.content(), /저녁 보고/);
  assert.doesNotMatch(ui.content(), /불러오는 중/);
  await ui.showTab(false);
  await ui.showTab(true);
  await ui.press('내 전략보고');
  assert.match(ui.content(), /저녁 보고/);
  assert.equal(reads, 1, 'leaving the tab does not discard the verified response');
});

test('reentering with an older confirmed list shows it immediately and refreshes it in place', async t => {
  const next = Promise.withResolvers();
  let now = 10_000;
  t.mock.method(Date, 'now', () => now);
  let reads = 0;
  const ui = await mount(t, async () => ++reads === 1 ? allowed() : next.promise, { showTab: false });
  now += 61_000;
  await ui.showTab(true);
  await ui.press('내 전략보고');
  assert.match(ui.content(), /저녁 보고/);
  assert.match(ui.content(), /전략보고를 불러오는 중/);
  assert.equal(reads, 2);
  await act(async () => next.resolve(allowed([{ ...report, title: '갱신된 보고' }])));
  assert.match(ui.content(), /갱신된 보고/);
  assert.doesNotMatch(ui.content(), /저녁 보고|불러오는 중/);
});

test('opens plain and labeled report links, then returns to the same report after permission is rechecked', async t => {
  const next = Promise.withResolvers();
  let reads = 0;
  const item = { ...report, content: [
    '1. 핵심 요약',
    '□ [자료 보기](https://example.com/a(b)?x=1#section)',
    '○ (다음) 원문 (https://notion.so/worklog?id=7).',
    '[실행](javascript:alert(1)) <https://example.org/read> file:///tmp/report',
  ].join('\n') };
  const ui = await mount(t, async () => ++reads === 1 ? allowed([item]) : next.promise);
  await ui.press('내 전략보고');
  await ui.press(report.title);
  assert.deepEqual(ui.linkLabels(), ['자료 보기', 'https://notion.so/worklog?id=7', 'https://example.org/read']);
  assert.ok(ui.content().includes('[실행](javascript:alert(1))'));
  await ui.pressLink('자료 보기');
  await ui.pressLink('https://notion.so/worklog?id=7');
  assert.deepEqual(ui.openedLinks, ['https://example.com/a(b)?x=1#section', 'https://notion.so/worklog?id=7']);

  await ui.changeAppState('background');
  assert.doesNotMatch(ui.content(), /자료 보기/);
  await ui.changeAppState('active');
  assert.match(ui.content(), /전략보고를 불러오는 중/);
  await act(async () => next.resolve(allowed([item])));
  assert.match(ui.content(), /자료 보기/);
  assert.ok(ui.linkLabels().includes('https://notion.so/worklog?id=7'));
});

test('reports are readable when a web link cannot be opened and invalid links stay in the body', async t => {
  const item = { ...report, content: '구형 보고 https://example.com/read! https://name:secret@example.org/private' };
  const ui = await mount(t, async () => allowed([item]), { launchError: true });
  await ui.press('내 전략보고');
  await ui.press(report.title);
  assert.deepEqual(ui.linkLabels(), ['https://example.com/read']);
  await ui.pressLink('https://example.com/read');
  assert.deepEqual(ui.alerts, ['링크를 열 수 없습니다']);
  assert.ok(ui.content().includes(item.content));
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

test('opens the midday report in the existing private menu and keeps its body intact', async t => {
  const morning = { ...report, id: '10000000-0000-4000-8000-000000000004', slot: 'morning', title: '아침 보고' };
  const lunch = { ...report, id: '10000000-0000-4000-8000-000000000005', slot: 'midday', title: '오후 1시 경영보고', content: '합성 점심 진행 기록\n\n오후 결정 사항' };
  const response = [morning, lunch, report];
  const loaded = await loadStrategyReportMonth(access(), month, () => allowed(response));
  assert.deepEqual(loaded.reports.map(row => row.slot), ['evening', 'midday', 'morning']);
  const ui = await mount(t, () => allowed(response));
  await ui.press('내 전략보고');
  assert.match(ui.content(), /· 점심/);
  await ui.press(lunch.title);
  assert.ok(ui.content().includes(lunch.content));
});

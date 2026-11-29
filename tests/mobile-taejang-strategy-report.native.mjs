import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { loadStrategyReportMonth, StrategyReportDenied } = await import('../mobile/src/features/strategy-reports/strategy-report-api.ts');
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

test('reads canonical report with the current session using only GET and preserves the exact body', async () => {
  const early = { ...report, id: '10000000-0000-4000-8000-000000000001', slot: 'morning' };
  const result = await loadStrategyReportMonth(access(), month, async (url, options) => {
    assert.equal(url, 'https://taejang.co.kr/api/strategy-reports?month=2026-11');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.authorization, 'Bearer fixture-token');
    assert.equal(options.body, undefined);
    return Response.json({ month, reports: [early, report], replies: [{ content: '미표시' }] });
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
    return Response.json({ month, reports: [report] });
  }), StrategyReportDenied);
});

test('rejects an incorrect month rather than rendering a neighboring report', async () => {
  await assert.rejects(loadStrategyReportMonth(access(), month, async () => Response.json({
    month, reports: [{ ...report, date: '2026-10-29' }],
  })), /STRATEGY_INVALID_RESPONSE/);
});

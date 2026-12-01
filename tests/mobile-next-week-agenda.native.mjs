import assert from 'node:assert/strict';
import { createRequire, register } from 'node:module';
import test from 'node:test';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { calendarModules, calendarNative, calendarPlatform, calendarProps } = await import('./helpers/mobile-home-calendar-runtime.mjs');
const { newRepeatState } = await import('../mobile/src/features/recurring/recurrence-model.ts');
const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const React = requireMobile('react');
const { act, create } = requireMobile('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const event = (id, start, end = null, extra = {}) => ({ id, source: 'personal', title: id, starts_at: start, ends_at: end, all_day: false, status: 'confirmed', ...extra });

async function mountAgenda(t, props, request, getConnection) {
 const { HomeCalendar } = calendarModules(React, calendarNative, calendarPlatform(), request, getConnection);
 const render = () => React.createElement(HomeCalendar, { ...calendarProps(), ...props });
 let renderer;
 await act(async () => { renderer = create(render()); });
 t.after(() => act(() => renderer.unmount()));
 const screen = () => renderer.root.findByType('Modal');
 const text = node => typeof node === 'string' ? node : node.children.map(text).join('');
 return {
  screen, act,
  nextWeekButton: () => renderer.root.findByProps({ accessibilityRole: 'button', accessibilityLabel: '다음 주' }),
  modalCount: () => renderer.root.findAllByType('Modal').length,
  scrolls: () => screen().findAllByType('ScrollView'),
  rows: () => screen().findAllByType('Pressable').filter(node => /요일,/.test(node.props.accessibilityLabel ?? '')),
  press: label => act(async () => {
   const button = renderer.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === label || text(node) === label);
   assert.ok(button, label);
   button.props.onPress();
  }),
  update: patch => act(async () => { Object.assign(props, patch); renderer.update(render()); }),
  content: (node = screen()) => node.findAllByType('Text').map(text).join('\n'),
 };
}

test('Home next week opens seven dates, groups Google and recurring events, then opens one chronological day and returns', async t => {
 const local = event('거래처 미팅', '2026-12-08T14:00:00+09:00', '2026-12-08T14:30:00+09:00');
 const oldSeries = event('기존 반복 원본', '2026-12-08T15:00:00+09:00');
 const state = newRepeatState('주간 점검', { kind: 'weekly', anchor: '2026-12-01', interval: 1, weekdays: [2], unit: 'day' }, '15:00');
 state.revisions[0].sourceScheduleId = oldSeries.id;
 const calls = [];
 const google = {
  info: () => ({ expired: false, expiresAt: Date.now() + 60_000 }), status: () => ({ generation: 1 }),
  readEvents: async () => ({ limited: false, events: [
   event('external:new', '2026-12-08T16:00:00+09:00', null, { source: 'external', title: '현장 방문' }),
   { ...local, id: 'external:copy', source: 'external', linkedScheduleId: local.id },
  ] }),
 };
 const h = await mountAgenda(t, { repeatingWorks: [{ workRecordId: 'weekly', state, version: 0 }] }, async (_, name, args) => {
  assert.equal(name, 'get_my_calendar_month');
  calls.push(args.p_month);
  return { events: args.p_month === '2026-12-01' ? [oldSeries, local] : [], limited: false };
 }, () => google);
 await h.press('다음 주');
 assert.match(h.content(), /12월 6일 일요일 ~ 12월 12일 토요일/);
 assert.equal(h.rows().length, 7);
 const week = h.scrolls()[0];
 const label = '12월 8일 화요일, 14:00 거래처 미팅, 외 2건';
 await h.press(label);
 assert.match(h.content(), /12월 8일 화요일 일정/);
 assert.match(h.content(h.scrolls()[1]), /14:00\n거래처 미팅\n15:00\n↻ 주간 점검\n16:00\n현장 방문/);
 assert.doesNotMatch(h.content(h.scrolls()[1]), /기존 반복 원본/);
 assert.equal(week.props.importantForAccessibility, 'no-hide-descendants');
 await h.act(async () => h.screen().props.onRequestClose());
 assert.equal(h.scrolls()[0], week);
 assert.equal(week.props.importantForAccessibility, 'auto');
 await h.press('홈으로 돌아가기');
 assert.equal(h.modalCount(), 0);
 assert.deepEqual(calls, ['2026-11-01','2026-12-01']);
});

test('next week across years loads its months only on opening and distinguishes pending, partial and empty', async t => {
 const calls = [];
 const month = Promise.withResolvers();
 let restoring = true;
 const google = { info: () => null, status: () => ({ generation: 0, connecting: restoring }) };
 const h = await mountAgenda(t, { today: '2026-12-23', repeatingLoading: true }, async (_, _name, args) => {
  calls.push(args.p_month);
  return args.p_month === '2027-01-01' && calls.length === 3 ? month.promise : { events: [], limited: false };
 }, () => google);
 assert.deepEqual(calls, ['2026-12-01']);
 await h.press('다음 주');
 assert.deepEqual(calls, ['2026-12-01','2026-12-01','2027-01-01']);
 assert.match(h.content(), /일정 불러오는 중/);
 assert.doesNotMatch(h.content(), /일정 없음/);
 await h.act(async () => month.reject(Error('offline')));
 restoring = false;
 await h.update({ repeatingLoading: false });
 await h.press('1월 1일 금요일, 일정 확인 필요');
 assert.match(h.content(), /일정 조회 실패/);
 assert.doesNotMatch(h.content(), /일정 없음/);
 await h.press('다시 불러오기');
 assert.match(h.content(h.scrolls()[1]), /일정 없음/);
});

test('the home button shows the next week range and each Thursday keeps its own schedule', async t => {
 const thisThursday = event('이번 주 방문', '2026-12-03T14:00:00+09:00');
 const nextThursday = event('다음 주 방문', '2026-12-10T15:00:00+09:00');
 const h = await mountAgenda(t, { today: '2026-12-01' }, async (_, _name, args) => ({
  events: args.p_month === '2026-12-01' ? [thisThursday, nextThursday] : [], limited: false,
 }));
 await h.press('2026-12-03 일정 있음');
 assert.match(h.content(h.nextWeekButton()), /12\/6 ~ 12\/12/);
 await h.press('다음 주');
 assert.doesNotMatch(h.content(), /이번 주 방문/);
 await h.press('12월 10일 목요일, 15:00 다음 주 방문');
 assert.match(h.content(h.scrolls()[1]), /15:00\n다음 주 방문/);
});

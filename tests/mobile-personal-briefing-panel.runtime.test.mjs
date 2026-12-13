import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { nativeComponentHarness, nativeNodes, nativeWords } from './helpers/native-component-harness.mjs';
import { homeHarness, nodes } from './helpers/mobile-home-harness.mjs';
register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const model = await import('../mobile/src/features/home/personal-briefing.ts');
const { seoulDate } = await import('../mobile/src/features/home/home-calendar-model.ts');
const tasks = Array.from({ length: 8 }, (_, i) => ({ pageId: String(i), title: '합성 업무 ' + i, dueKey: '2026-12-14' }));
const structure = { today: tasks, overdue: [], upcoming: [], undated: [] };
const schedule = { title: '합성 회의', startsAt: '2026-12-13T16:00:00Z' };
const briefing = { today: '2026-12-14', structure, schedules: { today: [schedule] } };
const labels = new Map(tasks.map(t => [t.pageId, '개인 폴더']));
function panel(loadBriefingFolders) {
  const h = nativeComponentHarness('mobile/src/features/home/personal-briefing-panel.tsx', 'PersonalBriefingPanel', {
    './home-calendar-model': { seoulDate },
    './personal-briefing': { ...model, loadBriefingFolders }, '@/src/ui/theme': { homeControl: 48 },
  });
  const opened = [];
  const props = { client: {}, ownerId: 'a', briefing, structure, palette: {}, now: Date.parse('2026-12-13T15:00:00Z'),
    formatSchedule: () => '12월 14일 오전 1:00', onTask: t => opened.push(t), onSchedule: s => opened.push(s) };
  const render = () => h.render(props);
  const button = label => nativeNodes(render()).find(n => n.props.accessibilityLabel === label);
  return { ...h, props, render, button, opened };
}

test('next schedule and priorities appear before folders, expansion pages at five and the clock does not refetch', async t => {
  const load = t.mock.fn(async () => labels);
  const p = panel(load);
  t.after(p.close);
  assert.match(nativeWords(p.render()), /업무수첩 다음 일정.*합성 회의.*폴더 확인 중/s);
  assert.equal(nativeNodes(p.render()).filter(n => n.props.accessibilityLabel?.endsWith(' 열기')).length, 3);
  nativeNodes(p.render()).find(n => n.type === 'Pressable' && nativeWords(n).includes('합성 회의')).props.onPress();
  await p.effects();
  p.button('개인 폴더 8건').props.onPress();
  assert.ok(p.button('합성 업무 4 열기'));
  assert.equal(p.button('합성 업무 5 열기'), undefined);
  nativeNodes(p.render()).find(n => n.type === 'Pressable' && nativeWords(n).includes('더 보기')).props.onPress();
  p.button('합성 업무 7 열기').props.onPress();
  assert.deepEqual(p.opened, [schedule, tasks[7]]);
  p.button('개인 브리핑').props.onPress();
  assert.doesNotMatch(nativeWords(p.render()), /개인 폴더|합성 회의/);
  await p.effects();
  p.props.now = Date.parse(schedule.startsAt) + 1;
  p.button('개인 브리핑').props.onPress();
  assert.doesNotMatch(nativeWords(p.render()), /합성 회의/);
  await p.effects();
  assert.equal(load.mock.callCount(), 1);
});

test('cached briefing dates use the Seoul clock and retain years across New Year', t => {
  const p = panel(async () => labels);
  t.after(p.close);
  assert.match(nativeWords(p.button('합성 업무 0 열기')), /오늘/);
  p.props.now = Date.parse('2026-12-14T15:00:00Z');
  assert.match(nativeWords(p.button('합성 업무 0 열기')), /12\/14/);
  p.props.now = Date.parse('2026-12-31T15:00:00Z');
  assert.match(nativeWords(p.button('합성 업무 0 열기')), /2026-12-14/);
});

test('collapsed notification entry defers reads and late owner labels never leak after failed refresh', async t => {
  const deferred = Promise.withResolvers();
  const load = t.mock.fn(async (_, owner) => { if (owner === 'a') return deferred.promise; throw Error('private'); });
  const p = panel(load);
  t.after(p.close);
  p.props.startCollapsed = true;
  p.render(); await p.effects();
  assert.equal(load.mock.callCount(), 0);
  p.button('개인 브리핑').props.onPress();
  p.render(); await p.effects();
  p.props.ownerId = 'b';
  p.render(); await p.effects();
  deferred.resolve(labels); await p.effects();
  assert.match(nativeWords(p.render()), /폴더 확인 필요/);
  assert.doesNotMatch(nativeWords(p.render()), /미분류|개인 폴더|private/);
  assert.ok(p.button('합성 업무 0 열기'));
  load.mock.mockImplementationOnce(async () => new Map(tasks.map(t => [t.pageId, '새 계정 폴더'])));
  p.button('폴더 다시 불러오기').props.onPress();
  assert.match(nativeWords(p.render()), /폴더 확인 중/);
  await p.effects();
  assert.ok(p.button('새 계정 폴더 8건'));
  assert.equal(p.button('폴더 다시 불러오기'), undefined);
  assert.equal(load.mock.callCount(), 3);
  p.props.briefing = {}; p.props.structure = {};
  assert.match(nativeWords(p.render()), /표시할 업무가 없습니다/);
});

test('Home routes work, recurring and schedule taps to existing screens and keeps the focused calendar mounted', () => {
  const opened = [];
  const h = homeHarness({ briefing, structure, client: {}, config: { dataSchema: 'worklog' }, notificationScheduleId: 'focus',
    PersonalBriefingPanel: props => ({ type: 'panel', props }), repeatRow: task => task.pageId.startsWith('repeat:'),
    openTaskEditor: task => opened.push(task), openRepeat: task => opened.push(task), openPersonalCalendar: day => opened.push(day), seoulDate });
  const tree = nodes(h.render());
  const panel = tree.find(n => n.type === 'panel').props;
  assert.ok(panel.startCollapsed);
  assert.equal(tree.find(n => n.type === 'HomeCalendar').props.focusId, 'focus');
  const occurrence = { pageId: 'repeat:r:1' };
  panel.onTask(tasks[1]); panel.onTask(occurrence); panel.onSchedule(schedule);
  assert.deepEqual(opened, [tasks[1], occurrence, '2026-12-14']);
});

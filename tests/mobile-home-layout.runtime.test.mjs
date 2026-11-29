import test from 'node:test';
import assert from 'node:assert/strict';
import { homeHarness, nodes, words } from './helpers/mobile-home-harness.mjs';
import { register } from 'node:module';
register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { firstNonEmptyTaskBucket, homeOverview } = await import('../mobile/src/features/home/home-overview.ts');
export function fixture(kind) {
 const briefing = { today: '2026-10-26', scheduleEnabled: true, structure: {}, schedules: { today: [], upcoming: [] } };
 if (['overdue', 'mixed'].includes(kind)) briefing.structure.overdue = [{ pageId: 'task-1', title: '합성 지난 업무', dueKey: '2026-10-25' }];
 if (['populated', 'mixed'].includes(kind)) briefing.structure.today = [{ pageId: 'task-2', title: '합성 오늘 업무', dueKey: briefing.today }];
 if (['schedules', 'mixed'].includes(kind)) { briefing.schedules.today = [{ scheduleId: 's-1', title: '합성 오전 일정', startsAt: '2026-10-26T01:00:00Z' }]; briefing.schedules.upcoming = [{ scheduleId: 's-2', title: '합성 다음 일정', startsAt: '2026-10-27T01:00:00Z' }]; }
 const overview = homeOverview(briefing);
 return { briefing, overview, structure: overview.structure, activeFilter: firstNonEmptyTaskBucket(overview.structure) };
}
for (const kind of ['empty','populated','overdue','schedules','mixed']) test(`current home JSX renders ${kind} with one action row per filtered task`, () => {
 const h = homeHarness(fixture(kind));
 const text = words(h.render());
 assert.equal(nodes([h.render(),h.photo()]).filter(n => n.type === 'CaptureImportButton').length,1);
 assert.equal(nodes(h.render()).filter(n => n.type === 'CaptureImportButton' && n.props.label === '캡처 등록').length,0);
 assert.equal(h.photo().props.compact,true);assert.equal(h.photo(true).props.disabled,true);
 assert.match(text, /오늘 마감/);
 assert.doesNotMatch(text, /오늘 한눈에/);
 for (const key of ['today','overdue','upcoming','undated']) {
  h.context.setTaskFilter(key); const tree = h.render();
  assert.equal(nodes(tree).filter(n => n.props?.accessibilityLabel?.endsWith('완료 처리')).length, h.context.structure[key].length);
 }
 const calendar = nodes(h.render()).find(n => n.type === 'HomeCalendar');
 assert.ok(calendar);
 if (kind === 'mixed' || kind === 'schedules') assert.equal(calendar.props.fallback.length, 2);
});
test('task menu forwards a single delete action to the existing confirmation', () => {
 const h = homeHarness(fixture('populated'));
 const calls = [];
 h.context.confirmDeleteRecord = (...args) => calls.push(args);
 const tree = h.render();
 assert.equal(nodes(tree).filter(n => n.props?.accessibilityLabel?.endsWith(' 더보기')).length, 1);
 nodes(tree).find(n => n.props?.accessibilityLabel?.endsWith(' 더보기')).props.onPress();
 const remove = h.context.taskActions.filter(action => action.text === '삭제');
 assert.equal(remove.length, 1);
 assert.equal(remove[0].style, 'destructive');
 assert.deepEqual(calls, []);
 remove[0].onPress();
 assert.deepEqual(calls, [['task-2', '합성 오늘 업무', 'task']]);
});

test('an upcoming task opens details from the title and retains the dated summary', () => {
 const data = fixture('empty');
 data.structure.upcoming = [{pageId:'dated',title:'Friday visit',dueKey:'2026-11-13',dueTime:'09:30'}];
 const opened = [];
 const h = homeHarness({...data, activeFilter:'upcoming', setSelectedTask: task => opened.push(task), setScreen: screen => opened.push(screen)});
 const tree = h.render();
 const title = nodes(tree).find(n => n.props?.accessibilityLabel === 'Friday visit 상세 보기');
 assert.match(words(title), /Friday visit.*09:30.*2026-11-13/s);
 title.props.onPress();
 assert.deepEqual(opened, [{bucket:'upcoming',task:data.structure.upcoming[0]}, 'task']);
 assert.equal(nodes(tree).filter(n => n.props?.accessibilityLabel?.endsWith('완료 처리')).length, 1);
});

test('undated work and notes do not add duplicate Home lists or Work shortcuts', () => {
 const note = { pageId:'note-1', title:'Synthetic memo' };
 const h = homeHarness({...fixture('empty'), notes:[note], visibleNotes:[note]});
 assert.doesNotMatch(words(h.render()), /Synthetic memo|오늘 하기|오늘 끝낸 일|전체 업무/);
});

test('overview buttons keep counts separate and route to the selected section', () => {
 let agenda = 0;
 const h = homeHarness({...fixture('mixed'), focusTodayAgenda: () => agenda++});
 const button = label => nodes(h.render()).find(n => n.props?.accessibilityLabel === label);
 button('기한 지남 1건').props.onPress();
 assert.equal(h.context.activeFilter, 'overdue');
 button('오늘 마감 1건').props.onPress();
 assert.equal(h.context.activeFilter, 'today');
 button('오늘 일정 1건').props.onPress();
 assert.equal(agenda, 1);
});

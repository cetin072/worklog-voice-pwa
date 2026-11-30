import { mobileUiMock } from './helpers/mobile-ui-mock.mjs';
import { measureStartup } from '../mobile/src/features/startup/startup-timing.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { register, createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { externalCalendarHook, read } = await import('./helpers/external-calendar-hook.mjs');
const model = await import('../mobile/src/features/home/home-calendar-model.ts');
const recurringCalendar = await import('../mobile/src/features/recurring/recurrence-calendar.ts');
const { newRepeatState } = await import('../mobile/src/features/recurring/recurrence-model.ts');
const { homePalette, captureBlue } = await import('../mobile/src/ui/theme.ts');
const { homeHarness, nodes, words } = await import('./helpers/mobile-home-harness.mjs');
const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const ts = requireMobile('typescript');

test('Home focuses the recorded date immediately after a memo becomes a schedule',()=>{
 const id='converted', startsAt='2026-12-15T15:00:00+09:00';
 const h=homeHarness({
  notificationScheduleId:id, savedReminder:{target:{scheduleId:id},startsAt},
  briefing:{today:'2026-11-26',schedules:{upcoming:[{scheduleId:id,startsAt:'2026-11-28T10:00:00+09:00'}]}},
  structure:{today:[],overdue:[],upcoming:[],undated:[]},
 });
 const calendar=nodes(h.render()).find(node=>node.type==='HomeCalendar');
 assert.equal(calendar.props.focusId,id);
 assert.equal(calendar.props.focusDate,startsAt);
});
const event = (id, start, end = null, extra = {}) => ({ id, source: 'personal', title: id, starts_at: start, ends_at: end, all_day: false, status: 'confirmed', ...extra });
test('calendar dates use Seoul, Sunday weeks and complete leap/month/year boundaries', () => {
 assert.equal(model.seoulDate('2026-11-08T15:00:00Z'), '2026-11-09');
 assert.deepEqual(model.calendarDays('2026-11-01', false), ['2026-11-01','2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06','2026-11-07']);
 assert.equal(model.calendarDays('2024-02-10', true).filter(Boolean).length, 29);
 assert.deepEqual(model.calendarDays('2026-08-01', true).slice(0, 7), [null,null,null,null,null,null,'2026-08-01']);
 assert.equal(model.calendarDays('2026-08-01', true).length, 42);
 assert.equal(model.shiftMonth('2026-12-31', 1), '2027-01-01');
 assert.equal(model.calendarDays('2027-01-01', false)[0], '2026-12-27');
 const yearEnd = model.nextCalendarWeek('2026-12-23');
 assert.deepEqual(yearEnd, ['2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02']);
 assert.deepEqual(model.calendarMonths(yearEnd), ['2026-12','2027-01']);
});
test('duration overlap is end-exclusive, deduplicated and private; point events keep Seoul midnight', () => {
 const span = event('span', '2026-10-31T00:00:00+09:00', '2026-11-02T00:00:00+09:00', { all_day: true });
 const rows = [span, span, event('midnight','2026-10-31T15:00:00Z'), event('company','2026-11-01T10:00:00+09:00',null,{source:'notice'}), event('cancelled','2026-11-01T10:00:00+09:00',null,{status:'cancelled'}), event('bad','invalid')];
 assert.deepEqual(model.eventsOnDay(rows,'2026-11-01').map(r=>r.id), ['span','midnight']);
 assert.deepEqual(model.eventsOnDay(rows,'2026-11-02'), []);
 assert.equal(model.calendarTime(span,'2026-11-01'),'종일');
 assert.equal(model.calendarTime(event('span','2026-10-31T23:00+09:00','2026-11-02T01:00+09:00'),'2026-11-01'),'계속');
});
function calendarModules(React, native, platform, request, getConnection) {
 const imports = {
  react: React, 'react-native': native, 'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
  './home-calendar-model': model, '../calendar/use-external-calendar': externalCalendarHook(React, native, getConnection),
  '../calendar/calendar-read': read, '../recurring/recurrence-calendar': recurringCalendar,
  '../startup/startup-timing': { measureStartup }, '@/src/providers/platform-provider': { usePlatform: () => platform },
  '../calendar/personal-calendar-api': {
   readHomeCalendarMonth: (access, month) => request(access, 'get_my_calendar_month', { p_month: month + '-01' }),
   personalCalendarMessage: () => '일정 조회 실패',
  },
  '@/src/ui/line-icon': { LineIcon: 'LineIcon' },
  './schedule-reminder-label': { ScheduleReminderWarning: 'ScheduleReminderWarning' },
 };
 function compile(file) {
  const source = readFileSync(`mobile/src/features/home/${file}`, 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS } });
  const exports = {};
  new Function('React', 'require', 'exports', outputText)(React, name => mobileUiMock(name, native) ?? imports[name], exports);
  return exports;
 }
 imports['./use-home-calendar-data'] = compile('use-home-calendar-data.ts');
 imports['./next-week-agenda'] = compile('next-week-agenda.tsx');
 return compile('home-calendar.tsx');
}

const calendarNative = {
 ...Object.fromEntries(['ActivityIndicator','Modal','Pressable','ScrollView','Text','View'].map(name => [name, name])),
 StyleSheet: { create: styles => styles, hairlineWidth: 1 }, AppState: { addEventListener: () => ({ remove() {} }) },
};
const calendarPlatform = () => ({ client: {}, config: { dataSchema: 'worklog' }, session: { user: { id: 'owner' } } });
const calendarProps = () => ({ today: '2026-11-30', revision: 0, fallback: [], onOpenCalendar() {}, onTodayCount() {}, renderSchedule: schedule => schedule.title });

function calendarHarness(request, getConnection) {
 const slots=[], effects=[];let cursor=0, pending=[];
 const element=(type,props,...children)=>({type,props:{...props,children}});
 const React={createElement:element,useState(init){const i=cursor++;if(!(i in slots))slots[i]=typeof init==='function'?init():init;return[slots[i],v=>slots[i]=typeof v==='function'?v(slots[i]):v];},useRef(init){const i=cursor++;return slots[i]||=( {current:init} );},useEffect(fn,deps){const i=cursor++;if(!effects[i]||deps.some((v,j)=>v!==effects[i].deps[j]))pending.push(()=>{effects[i]?.cleanup?.();effects[i]={deps,cleanup:fn()};});}};
 const platform = calendarPlatform(), props = calendarProps();
 const { HomeCalendar } = calendarModules(React, calendarNative, platform, request, getConnection);
 return {props,platform,render(){cursor=0;const tree=HomeCalendar(props);const run=pending;pending=[];run.forEach(f=>f());return tree;},close(){effects.forEach(e=>e?.cleanup?.());}};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const eventButton = (h, title) => {
 const item = nodes(h.render()).find(node => node.props?.accessibilityHint === '일정 상세 열기' && words(node).includes(title));
 assert.ok(item, title);
 return item;
};
const button=(h,label)=>{const n=nodes(h.render()).find(n=>n.type==='Pressable'&&(n.props.accessibilityLabel===label||words(n).trim()===label));assert.ok(n,'button '+label);return n;};
test('actual Home calendar loads both months of a crossing week, selects dates, expands and rejects late owner results', async () => {
 const calls=[],waiting=[];const h=calendarHarness((access,name,body)=>new Promise(resolve=>{calls.push({access,name,body});waiting.push(resolve);}));
 let count;h.props.onTodayCount=value=>count=value;
 h.render();assert.deepEqual(calls.map(c=>c.body.p_month),['2026-11-01','2026-12-01']);
 waiting[0]({events:[event('seam','2026-11-30T10:00+09:00')],limited:false});waiting[1]({events:[event('dec','2026-12-01T10:00+09:00')],limited:false});await flush();h.render();h.render();assert.equal(count,1);assert.match(words(h.render()),/seam/);
 button(h,'2026-12-01 일정 있음').props.onPress();assert.match(words(h.render()),/dec/);assert.match(words(h.render()),/12월 1일 일정/);
 // Selecting inside the same week needs no new RPC.
 assert.equal(calls.length,2);
 button(h,'월 보기').props.onPress();h.render();assert.equal(calls.length,3);
 h.platform.session={user:{id:'other'}};h.render();assert.equal(calls[2].access.current(),false);
 waiting[2]({events:[event('old private','2026-12-01T10:00+09:00')],limited:false});await flush();assert.doesNotMatch(words(h.render()),/old private/);
 waiting[3]({events:[],limited:false});await flush();assert.match(words(h.render()),/등록된 일정이 없습니다/);h.close();
});
test('failed/limited month never claims complete emptiness; verified briefing remains usable and retry works', async () => {
 let fail=true;const h=calendarHarness(async()=>{if(fail)throw Error('offline');return {events:[],limited:true};});
 h.props.today='2026-11-09';h.props.fallback=[{scheduleId:'known',title:'known appointment',startsAt:'2026-11-09T10:00+09:00'}];
 h.render();await flush();assert.match(words(h.render()),/일정 조회 실패/);assert.match(words(h.render()),/known appointment/);assert.doesNotMatch(words(h.render()),/등록된 일정이 없습니다/);
 eventButton(h,'known appointment').props.onPress();assert.match(words(h.render()),/known appointment/);
 fail=false;button(h,'일정 다시 불러오기').props.onPress();h.render();await flush();assert.match(words(h.render()),/일부 일정을 표시할 수 없습니다/);assert.doesNotMatch(words(h.render()),/등록된 일정이 없습니다/);h.close();
});
test('Home puts the calendar before the task list and retains edit, complete, and undo', () => {
 const task = {pageId:'t',title:'견적서 검토',dueTime:'10:00'};
 let complete = 0, edit = 0, undo = 0;
 const h = homeHarness({
  briefing:{today:'2026-11-09'}, structure:{today:[task],overdue:[],upcoming:[],undated:[]},
  completeTaskInline:()=>complete++, openTaskEditor:()=>edit++, undoTask:{title:task.title}, undoCompletedTask:()=>undo++,
 });
 const tree = h.render();
 const all = nodes(tree);
 const action = label => all.find(n => n.props?.accessibilityLabel === label);
 assert.ok(all.indexOf(action('견적서 검토 완료 처리')) > all.findIndex(n => n.type === 'HomeCalendar'));
 assert.equal(action('견적서 검토 완료 처리').props.accessibilityRole,'checkbox');
 assert.ok(action('알림 확인 필요'));
 action('견적서 검토 더보기').props.onPress();
 h.context.taskActions.find(a => a.text === '수정').onPress();
 action('견적서 검토 완료 처리').props.onPress();
 all.find(n => n.type === 'Pressable' && words(n).trim() === '실행 취소').props.onPress();
 assert.deepEqual([edit,complete,undo],[1,1,1]);
});

test('다가오는 업무 날짜는 펼치지 않아도 작은 보조 글자로 보인다', () => {
 const task = {pageId:'future',title:'합성 방문 일정',dueKey:'2026-12-01',daysUntil:22};
 const h = homeHarness({briefing:{today:'2026-11-09'},structure:{today:[],overdue:[],upcoming:[task],undated:[]},activeFilter:'upcoming'});
 const date = nodes(h.render()).find(n => n.type === 'Text' && words(n).trim() === '2026-12-01 · 22일 후');
 assert.equal(date.props.style[0],'homeTaskMeta');
});

test('the add action sends the selected date to the personal calendar draft', async () => {
 const h = calendarHarness(async () => ({events:[],limited:false}));
 const opened = [];
 h.props.onOpenCalendar = (...args) => opened.push(args);
 h.render(); await flush();
 button(h, '2026-12-01').props.onPress();
 button(h, '일정 추가').props.onPress();
 assert.deepEqual(opened, [['2026-12-01', true]]);
 h.close();
});

test('native calendar aligns dates with weekday columns and colors weekends in both views', () => {
 const h=calendarHarness(async()=>({events:[],limited:false}));
 const textStyle = cell => Object.assign({}, ...[nodes(cell).find(node => node.type === 'Text').props.style].flat());
 const { sunday: danger, saturday: link, overviewText: primaryText, text, muted: textSecondary } = homePalette(false);
 for(const expanded of [false,true]) {
   if(expanded)button(h,'월 보기').props.onPress();
   const tree=h.render(),all=nodes(tree);
   const weeks=all.filter(n=>n.type==='View'&&n.props.style?.flexDirection==='row'&&!n.props.style.flexWrap&&Array.isArray(n.props.children?.[0])&&n.props.children[0].length===7);
   assert.equal(weeks.length,expanded?6:2,'weekday header plus complete date weeks');
   assert.deepEqual(weeks[0].props.children[0].map(cell=>words(cell).trim()), ['일','월','화','수','목','금','토']);
   assert.deepEqual(weeks[0].props.children[0].map(cell => textStyle(cell).color), [
     danger, textSecondary, textSecondary, textSecondary, textSecondary, textSecondary, link,
   ]);
   const [sunday, monday, , , , , saturday] = weeks[1].props.children[0];
   assert.equal(sunday.props.accessibilityLabel, expanded?'2026-11-01':'2026-11-29');
   assert.equal(monday.props.accessibilityLabel, expanded?'2026-11-02':'2026-11-30 오늘');
   assert.equal(saturday.props.accessibilityLabel, expanded?'2026-11-07':'2026-12-05');
   assert.equal(textStyle(sunday).color, danger);
   assert.equal(textStyle(monday).color, expanded ? text : primaryText);
   assert.equal(textStyle(saturday).color, link);
   for(const row of weeks)for(const cell of row.props.children[0]){assert.equal(cell.props.style.flex,1);assert.equal(cell.props.style.width,undefined);}
   const dates=all.filter(n=>n.type==='Pressable'&&/^2026-/.test(n.props.accessibilityLabel||''));
   assert.equal(dates.length,expanded?30:7);
   for(const date of dates){const text=nodes(date).find(n=>n.type==='Text');assert.equal(text.props.numberOfLines,1);}
   for (const weekend of [saturday, sunday]) {
     weekend.props.onPress();
     const selected = button(h, weekend.props.accessibilityLabel);
     assert.equal(selected.props.accessibilityState.selected, true);
     assert.equal(nodes(selected).find(n => n.type === 'View' && Array.isArray(n.props.style) && n.props.style.some(style => style?.backgroundColor === captureBlue))?.type, 'View');
     assert.equal(textStyle(selected).color, primaryText);
   }
 }
 h.close();
});

test('Google read hook feeds actual Home rows, day count and clean readonly detail; disconnect hides immediately', async () => {
 const { createCalendarConnection } = await import('../mobile/src/features/calendar/calendar-connection.ts');
 const external=event('external:google:primary:meeting','2026-11-17T09:00:00+09:00','2026-11-17T10:00:00+09:00',{source:'external',editable:false,title:'구글 원본 미팅',description:'원본 메모'});
 let calls=0,fail=false;
 const connection=createCalendarConnection({authorize:async()=>({target:{accountId:'google',calendarId:'primary'},email:'synthetic@example.invalid',expiresAt:Date.now()+60000,
  adapter:{list:async()=>{calls++;if(fail)throw Error('CALENDAR_OFFLINE');return{events:[external],limited:false};}}})});
 await connection.connect();
 const h=calendarHarness(async()=>({events:[],limited:false}),()=>connection);h.props.today='2026-11-17';let count;
 h.props.onTodayCount=value=>count=value;
 h.render();await flush();h.render();h.render();
 assert.match(words(h.render()),/구글 원본 미팅/);assert.doesNotMatch(words(h.render()),/읽기 전용|Google 새로고침|기본 캘린더/);assert.equal(count,1);
 eventButton(h,'구글 원본 미팅').props.onPress();assert.match(words(h.render()),/원본 메모/);assert.match(words(h.render()),/Google 캘린더 · 읽기 전용/);
 assert.doesNotMatch(words(h.render()),/내 캘린더에서 확인·수정/);
 button(h,'월 보기').props.onPress();h.render();await flush();
 button(h,'다음 달').props.onPress();h.render();await flush();h.render();assert.equal(count,null,'another month cannot confirm today Google count');
 button(h,'오늘 날짜로 이동').props.onPress();h.render();await flush();
 calls=0;fail=true;h.props.revision++;h.render();await flush();
 assert.match(words(h.render()),/일부 일정을 표시할 수 없습니다/);assert.doesNotMatch(words(h.render()),/등록된 일정이 없습니다/);assert.equal(calls,1);
 connection.disconnect();assert.doesNotMatch(words(h.render()),/구글 원본 미팅|Google · 읽기 전용/);h.close();
});

test('pending Google read from previous connection cannot appear after account replacement', async () => {
 let finish;
 const info={email:'synthetic@example.invalid',expired:false,expiresAt:Date.now()+60000};
 let connection={info:()=>info,status:()=>({generation:1}),readEvents:()=>new Promise(resolve=>finish=resolve)};
 const h=calendarHarness(async()=>({events:[],limited:false}),()=>connection);h.props.today='2026-11-17';h.render();await flush();
 connection={info:()=>info,status:()=>({generation:1}),readEvents:async()=>({events:[],limited:false})};h.render();
 finish({events:[event('external:old','2026-11-17T09:00:00+09:00',null,{source:'external',title:'다른 계정 비공개 일정'})],limited:false});await flush();
 assert.doesNotMatch(words(h.render()),/다른 계정 비공개 일정/);h.close();
});

test('restoring Google connection never claims the day is empty', async () => {
 let restoring=true;
 const connection={info:()=>null,status:()=>({generation:0,connecting:restoring})};
 const h=calendarHarness(async()=>({events:[],limited:false}),()=>connection);
 let count;h.props.onTodayCount=value=>count=value;
 h.render();await flush();h.render();
 assert.match(words(h.render()),/일정 불러오는 중/);
 assert.doesNotMatch(words(h.render()),/등록된 일정이 없습니다/);assert.equal(count,null);
 restoring=false;h.render();assert.match(words(h.render()),/등록된 일정이 없습니다/);h.close();
});

test('home labels personal-only results, keeps the count unknown, and retries the shared calendar',async()=>{
  let calls=0, lastCount='unknown';
  const h=calendarHarness(async()=>({events:[],limited:true,personalOnly:++calls>0}),()=>null);
  h.props.onTodayCount=count=>{lastCount=count;};
  h.render();await flush();
  assert.match(words(h.render()),/개인 일정은 표시 중/);
  assert.equal(lastCount,null);
  const prior=calls;button(h,'일정 다시 불러오기').props.onPress();h.render();await flush();
  assert.ok(calls>prior);h.close();
});

async function mountAgenda(t, props, request, getConnection) {
 const React = requireMobile('react');
 const { act, create } = requireMobile('react-test-renderer');
 globalThis.IS_REACT_ACT_ENVIRONMENT = true;
 const { HomeCalendar } = calendarModules(React, calendarNative, calendarPlatform(), request, getConnection);
 const render = () => React.createElement(HomeCalendar, { ...calendarProps(), ...props });
 let renderer;
 await act(async () => { renderer = create(render()); });
 t.after(() => act(() => renderer.unmount()));
 const screen = () => renderer.root.findByType('Modal');
 const text = node => typeof node === 'string' ? node : node.children.map(text).join('');
 return {
  screen, act,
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

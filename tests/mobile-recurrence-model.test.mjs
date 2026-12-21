import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const m = await import('../mobile/src/features/recurring/recurrence-model.ts');
const home = await import('../mobile/src/features/recurring/recurrence-home.ts');
const { recurringCalendarEvents } = await import('../mobile/src/features/recurring/recurrence-calendar.ts');
const { planRepeatReminders } = await import('../mobile/src/features/recurring/recurrence-reminder-plan.ts');
const rule = (patch={}) => ({kind:'weekly',anchor:'2026-11-06',interval:1,weekdays:[5],unit:'day',...patch});
const work = r => ({workRecordId:'w1',version:0,state:m.newRepeatState('청소',r)});
const dates = (w,from,to) => m.repeatOccurrences(w,from,to).map(r=>r.dueDate);
test('매주 금요일·2주 금요일·복수 요일·매일 계산, 90일 미리보기는 상태를 쓰지 않음',()=>{
 const w=work(rule());const before=JSON.stringify(w);
 assert.deepEqual(dates(w,'2026-11-01','2026-11-30'),['2026-11-06','2026-11-13','2026-11-20','2026-11-27']);
 assert.deepEqual(dates(work(rule({interval:2})),'2026-11-01','2026-11-30'),['2026-11-06','2026-11-20']);
 assert.deepEqual(dates(work(rule({weekdays:[1,5]})),'2026-11-06','2026-11-13'),['2026-11-06','2026-11-09','2026-11-13']);
 assert.equal(dates(work(rule({kind:'daily'})),'2026-11-06','2026-11-13').length,8);
 m.repeatOccurrences(w,'2026-11-01','2027-01-30');assert.equal(JSON.stringify(w),before);
});
test('매월31 말일 보정 후 복귀·윤년2/29와 연 반복',()=>{
 const w=work(rule({kind:'monthly',anchor:'2024-01-31'}));
 assert.deepEqual(dates(w,'2024-01-01','2024-05-31'),['2024-01-31','2024-02-29','2024-03-31','2024-04-30','2024-05-31']);
 const annual=work(rule({kind:'yearly',anchor:'2024-02-29'}));
 assert.deepEqual(dates(annual,'2025-02-01','2025-03-01'),['2025-02-28']);
 assert.deepEqual(dates(annual,'2028-02-01','2028-03-01'),['2028-02-29']);
});
test('매월 몇째 요일은 시작일, 월 간격, 연도 경계와 다섯째 요일이 없는 달을 반영한다', () => {
 const firstFriday = rule({kind:'monthly-weekday', anchor:'2026-11-07', ordinal:1});
 assert.deepEqual(dates(work(firstFriday),'2026-11-01','2027-02-28'),['2026-12-04','2027-01-01','2027-02-05']);
 const fourthThursday = rule({kind:'monthly-weekday', anchor:'2026-11-01', ordinal:4, weekdays:[4], interval:2});
 assert.deepEqual(dates(work(fourthThursday),'2026-11-01','2027-03-31'),['2026-11-26','2027-01-28','2027-03-25']);
 const fifthWednesday = rule({kind:'monthly-weekday', anchor:'2026-12-01', ordinal:5, weekdays:[3]});
 assert.deepEqual(dates(work(fifthWednesday),'2026-12-01','2027-03-31'),['2026-12-30','2027-03-31']);
 assert.equal(m.repeatRuleLabel(fifthWednesday),'매월 다섯째 수요일');
 for (const patch of [{ordinal:undefined},{ordinal:0},{ordinal:6},{ordinal:2.5},{weekdays:[]},{weekdays:[3,4]}]) {
   assert.throws(() => m.validateRule({...fifthWednesday,...patch}));
 }
});
test('다섯째 요일은 홈에서 다음 한 건만, 월간 달력과 시간 알림에는 실제 회차만 표시한다', () => {
 const w = work(rule({kind:'monthly-weekday', anchor:'2024-01-01', ordinal:5, weekdays:[3]}));
 w.state.revisions[0].time = '14:00';
 const today = '2024-02-01';
 const { structure } = home.recurringHomeProjection({today:[], overdue:[], upcoming:[], undated:[]}, [w], today);
 assert.deepEqual(structure.upcoming.map(row => row.dueKey), ['2024-05-29']);
 assert.deepEqual(recurringCalendarEvents([w], '2024-04'), []);
 assert.deepEqual(recurringCalendarEvents([w], '2024-05').map(row => row.starts_at), ['2024-05-29T14:00:00+09:00']);
 assert.deepEqual(planRepeatReminders([w], 'owner', '2024-05-01', Date.parse('2024-05-01T00:00:00+09:00')).map(row => row.at), ['2024-05-29T14:00:00+09:00']);
});
test('8주 미완료와 다음 회차 독립, 미래 예정은 미완료 집계 제외',()=>{
 const rows=m.repeatOccurrences(work(rule({anchor:'2026-09-04'})),'2026-09-04','2026-10-30');
 const s=m.repeatSummary(rows,'2026-10-30');assert.equal(s.missed,8);assert.equal(s.nextDate,'2026-10-30');assert.equal(rows.filter(r=>r.dueDate<'2026-10-30').slice(-3).length,3);
});
test('완료 14일 후, 지연 완료 30일 후, 건너뜀 다음일 지정·Undo',()=>{
 const w=work(rule({kind:'after-completion',anchor:'2026-11-05',interval:30}));
 const row=m.repeatOccurrences(w,'2026-11-01','2026-12-31')[0];
 w.state.occurrences[row.key]={...row,status:'completed',completedOn:'2026-11-08'};
 assert.deepEqual(dates(w,'2026-11-01','2026-12-31'),['2026-11-05','2026-12-08']);
 delete w.state.occurrences[row.key];assert.deepEqual(dates(w,'2026-11-01','2026-12-31'),['2026-11-05']);
 w.state.occurrences[row.key]={...row,status:'skipped',completedOn:null};assert.equal(dates(w,'2026-11-01','2026-12-31').length,1);
 w.state.occurrences[row.key].nextDate='2026-11-20';assert.deepEqual(dates(w,'2026-11-01','2026-12-31'),['2026-11-05','2026-11-20']);
});
test('회차 날짜 이동은 키 유지·다른 월 규칙 불변, 중지/재개 미소급·종료 이력 보존',()=>{
 const w=work(rule({kind:'monthly',anchor:'2026-11-10'}));
 const row=m.repeatOccurrences(w,'2026-12-01','2026-12-31')[0];w.state.occurrences[row.key]={...row,dueDate:'2027-01-02'};
 assert.deepEqual(dates(w,'2026-12-01','2026-12-31'),[]);
 assert.deepEqual(dates(w,'2027-01-01','2027-01-31'),['2027-01-02','2027-01-10']);
 const a=work(rule());a.state.pauses=[{from:'2026-11-13',to:'2026-11-25'}];
 assert.deepEqual(dates(a,'2026-11-01','2026-11-30'),['2026-11-06','2026-11-27']);
 a.state.endedOn='2026-11-26';assert.deepEqual(dates(a,'2026-11-01','2026-12-31'),['2026-11-06']);
});

test('실제 완료 2주 후와 중지 기간 다음 예정·미래 전체 수정은 과거 불변',()=>{
 const w=work(rule({kind:'after-completion',anchor:'2026-11-05',interval:2,unit:'week'}));
 const row=m.repeatOccurrences(w,'2026-11-01','2026-12-31')[0];w.state.occurrences[row.key]={...row,status:'completed',completedOn:'2026-11-08'};
 assert.deepEqual(dates(w,'2026-11-01','2026-12-31'),['2026-11-05','2026-11-22']);
 w.state.pauses=[{from:'2026-11-20',to:'2026-11-25'}];assert.deepEqual(dates(w,'2026-11-01','2026-12-31'),['2026-11-05','2026-11-25']);
 const fixed=work(rule({kind:'monthly',anchor:'2026-11-10'}));fixed.state.revisions.push({version:2,from:'2026-12-01',title:'새 청소',time:'',rule:rule({kind:'monthly',anchor:'2026-12-15'})});
 assert.deepEqual(dates(fixed,'2026-11-01','2027-01-31'),['2026-11-10','2026-12-15','2027-01-15']);
});


test('이번 회차 시간만 변경하면 다음 회차 시간 불변·논리 키 보존',()=>{
 const w=work(rule());w.state.revisions[0].time='09:00';
 const row=m.repeatOccurrences(w,'2026-11-01','2026-11-30')[0];
 w.state.occurrences[row.key]={...row,time:'15:30'};
 const rows=m.repeatOccurrences(w,'2026-11-01','2026-11-30');
 assert.equal(rows[0].key,row.key);assert.equal(rows[0].time,'15:30');assert.equal(rows[1].time,'09:00');
});

test('홈 다가오는 업무는 반복 업무별 다음 미완료 회차만 표시한다', () => {
 const { recurringHomeProjection } = home;
 const monthly = work(rule({kind:'monthly',anchor:'2026-10-30'}));
 const today = '2026-11-12';
 const daily = {...work(rule({kind:'daily',anchor:'2026-11-11'})),workRecordId:'w2'};
 const ordinary = {pageId:'ordinary',title:'단발 업무',dueKey:'2027-01-04'};
 const structure = {overdue:[],today:[],upcoming:[ordinary],undated:[]};
 const project = () => recurringHomeProjection(structure,[monthly,daily],today);
 const visible = result => result.structure.upcoming.map(row=>[row.pageId,row.dueKey]);
 const initial = project();
 assert.deepEqual(visible(initial),[
   ['repeat:w2:v1:2026-11-13','2026-11-13'],
   ['repeat:w1:v1:2026-11-30','2026-11-30'],
   ['ordinary','2027-01-04'],
 ]);
 assert.equal(initial.structure.today.length,1);
 assert.equal(initial.structure.overdue.length,2);
 assert.equal(initial.occurrences.size,5);
 const next = m.repeatOccurrences(monthly,'2026-11-30','2026-11-30')[0];
 monthly.state.occurrences[next.key] = {...next,status:'completed',completedOn:today};
 assert.deepEqual(visible(project()),[
   ['repeat:w2:v1:2026-11-13','2026-11-13'],
   ['repeat:w1:v1:2026-12-30','2026-12-30'],
   ['ordinary','2027-01-04'],
 ]);
 assert.equal(m.repeatOccurrences(monthly,'2026-11-30','2027-01-30').length,3);
});

test('요일 변경 주에 기존 예정 유지 또는 교체를 명시하고 달력·홈·알림은 같은 회차를 보여준다', () => {
 const w = work(rule({anchor:'2026-12-01',weekdays:[2]}));
 w.state.revisions[0].time = '09:00';
 const previous = m.repeatOccurrences(w,'2026-12-29','2026-12-29')[0];
 w.state.occurrences[previous.key] = {...previous,status:'completed',completedOn:previous.dueDate};
 const today = '2027-01-04';
 const next = {...w.state.revisions[0],version:2,from:'2027-01-07',rule:rule({anchor:'2027-01-07',weekdays:[4]})};
 const snapshot = JSON.stringify(w);
 const overlap = m.weeklyRevisionOverlap(w,next,today);
 assert.deepEqual(overlap,{oldDates:['2027-01-05'],newDates:['2027-01-07'],replaceFrom:'2027-01-05'});
 assert.equal(JSON.stringify(w),snapshot,'preview is read-only');
 const apply = from => ({...w,state:{...w.state,revisions:[...w.state.revisions,{...next,from}]}});
 const keep = apply(next.from), replace = apply(overlap.replaceFrom);
 assert.deepEqual(dates(keep,'2027-01-04','2027-01-10'),['2027-01-05','2027-01-07']);
 assert.deepEqual(dates(replace,'2027-01-04','2027-01-17'),['2027-01-07','2027-01-14']);
 assert.equal(m.repeatOccurrences(replace,'2026-12-29','2026-12-29')[0].status,'completed');
 assert.equal(recurringCalendarEvents([replace],'2027-01')[0].starts_at,'2027-01-07T09:00:00+09:00');
 assert.equal(home.recurringHomeProjection({today:[],overdue:[],upcoming:[],undated:[]},[replace],today).structure.upcoming[0].dueKey,'2027-01-07');
 assert.equal(planRepeatReminders([replace],'owner',today,Date.parse(today+'T00:00:00+09:00'))[0].at,'2027-01-07T09:00:00+09:00');
});

test('이미 완료/건너뛴 회차, 날짜 변경 예외, 의도적인 복수 요일과 지난 일정은 자동 대체하지 않는다', () => {
 const make = (weekdays=[2]) => work(rule({anchor:'2026-12-01',weekdays}));
 const today='2027-01-04';
 const nextFor = w => ({...w.state.revisions[0],version:2,from:'2027-01-07',rule:rule({anchor:'2027-01-07',weekdays:[4]})});
 for (const status of ['completed','skipped']) {
   const w = make(), old = m.repeatOccurrences(w,'2027-01-05','2027-01-05')[0];
   w.state.occurrences[old.key]={...old,status,completedOn:status==='completed'?old.dueDate:null};
   assert.equal(m.weeklyRevisionOverlap(w,nextFor(w),today),null);
 }
 const multi=make();
 assert.equal(m.weeklyRevisionOverlap(multi,{...nextFor(multi),rule:rule({anchor:'2027-01-07',weekdays:[2,4]})},today),null);
 assert.equal(m.weeklyRevisionOverlap(multi,nextFor(multi),'2027-01-06'),null);
 const retained=make([2,3]);
 const mixed={...nextFor(retained),rule:rule({anchor:'2027-01-07',weekdays:[3,4]})};
 assert.equal(m.weeklyRevisionOverlap(retained,mixed,today).replaceFrom,null,'retained Wednesday must not be removed');
 const edited=make(), old=m.repeatOccurrences(edited,'2027-01-05','2027-01-05')[0];
 edited.state.occurrences[old.key]={...old,time:'15:00'};
 assert.equal(m.weeklyRevisionOverlap(edited,nextFor(edited),today).replaceFrom,null);
 const moved=make([2,3]), wed=m.repeatOccurrences(moved,'2027-01-06','2027-01-06')[0];
 moved.state.occurrences[wed.key]={...wed,dueDate:'2027-02-01'};
 assert.equal(m.weeklyRevisionOverlap(moved,nextFor(moved),today).replaceFrom,null);
 const first=work(rule({anchor:'2027-01-05',weekdays:[2]}));
 assert.equal(m.weeklyRevisionOverlap(first,nextFor(first),today).replaceFrom,null,'server requires increasing revision effective dates');
 assert.equal(m.weeklyRevisionOverlap(multi,{...nextFor(multi),from:'2027-01-04',rule:rule({anchor:'2027-01-04',weekdays:[4]})},today),null);
});

test('주간 전환은 실제 새 회차가 같은 표시 주에 있을 때만 경고한다', () => {
 const w=work(rule({anchor:'2026-12-01',weekdays:[2]}));
 const next={...w.state.revisions[0],version:2,from:'2027-01-08',rule:rule({anchor:'2027-01-08',weekdays:[4]})};
 assert.equal(m.weeklyRevisionOverlap(w,next,'2027-01-04'),null,'Thursday already passed before anchor; next week is distinct');
 const sunday={...next,from:'2027-01-10',rule:rule({anchor:'2027-01-10',weekdays:[7]})};
 assert.equal(m.weeklyRevisionOverlap(w,sunday,'2027-01-04'),null,'Sunday begins a new displayed calendar week');
});

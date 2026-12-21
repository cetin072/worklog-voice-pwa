import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',W='33333333-3333-4333-8333-333333333333';
const W2='55555555-5555-4555-8555-555555555555';
const W3='66666666-6666-4666-8666-666666666666';
const W4='77777777-7777-4777-8777-777777777777',W5='88888888-8888-4888-8888-888888888888';
let next=0;
const request=()=>`44444444-4444-4444-8444-${String(++next).padStart(12,'0')}`;
test('반복 업무 실제 SQL: 원본 소유자·회차 검증·완료/Undo·중복 요청·버전 충돌·종료 이력',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon;create role authenticated;create schema auth;create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create table auth.users(id uuid primary key);insert into auth.users values('${A}'),('${B}');grant usage on schema auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;create schema worklog;grant usage on schema worklog to authenticated,anon;create table worklog.work_records(id uuid primary key,created_by_user_id uuid references auth.users(id) on delete set null,title text default '원본',status text default '진행중',due_at timestamptz,action_kind text default 'task',completed_at timestamptz,next_attention_at timestamptz);insert into worklog.work_records values('${W}','${A}'),('${W2}','${A}');alter table worklog.work_records enable row level security;grant select,update on worklog.work_records to authenticated;create policy owner on worklog.work_records for all to authenticated using(created_by_user_id=auth.uid() and coalesce(current_setting('qa.access',true),'')<>'revoked') with check(created_by_user_id=auth.uid());`);
  await db.exec(fs.readFileSync('supabase/migrations/20261110065316_repeating_work_v1.sql','utf8'));
  await db.query('insert into worklog.work_records (id,created_by_user_id) values ($1,$2),($3,$2),($4,$2)',[W3,A,W4,W5]);
  await db.exec(`set role authenticated;select set_config('request.jwt.claim.sub','${A}',false)`);
  const call=async(cmd,version,id=request(),workId=W)=>(await db.query('select worklog.mutate_repeating_work($1,$2,$3,$4) value',[workId,id,version,JSON.stringify(cmd)])).rows[0].value;
  await db.query("update worklog.work_records set title='원본 유지 확인' where id=$1",[W]);
  const rev={title:'청소',time:'',rule:{kind:'weekly',anchor:'2026-01-02',interval:1,weekdays:[5],unit:'day'}};
  const createId=request();let row=await call({op:'create',revision:rev},-1,createId);assert.equal(row.version,0);
  assert.deepEqual(await call({op:'create',revision:rev},-1,createId),row);
  assert.deepEqual(await call({op:'create',revision:rev},-1),row,'앱 재시작의 새 요청도 같은 원본에 중복 규칙을 만들지 않음');
  await assert.rejects(db.query("update worklog.work_records set status='완료' where id=$1",[W]),/REPEATING_WORK_USE_OCCURRENCE/,'이전 기기의 일반 완료는 반복 부모를 변경할 수 없음');
  await assert.rejects(db.query("update worklog.work_records set title='잘못된 일반 수정' where id=$1",[W]),/REPEATING_WORK_USE_OCCURRENCE/);
  const complete={op:'complete',key:'v1:2026-01-02',originalDate:'2026-01-02'};const id=request();row=await call(complete,0,id);assert.equal(row.version,1);assert.equal(row.state.occurrences[complete.key].status,'completed');
  for(let i=0;i<10;i++)assert.deepEqual(await call(complete,0,id),row);
  await assert.rejects(call({...complete,key:'v1:2026-01-03',originalDate:'2026-01-03'},1),/INVALID_OCCURRENCE/);
  await assert.rejects(call({...complete,op:'undo'},0),/VERSION_CONFLICT/);
  row=await call({...complete,op:'undo'},1);assert.equal(row.state.occurrences[complete.key].status,'pending');
  row=await call({...complete,op:'skip'},2);assert.equal(row.state.occurrences[complete.key].status,'skipped');
  row=await call({op:'end'},3);assert.equal(row.state.occurrences[complete.key].status,'skipped');
  const interval={op:'create',revision:{title:'방문',time:'',rule:{kind:'after-completion',anchor:'2026-01-02',interval:2,weekdays:[],unit:'week'}}};
  await call(interval,-1,request(),W2);
  const moved=await call({op:'move',key:'v1:i0',originalDate:'2026-01-02',dueDate:'2026-01-02',title:'방문 시간 수정',time:'15:30'},0,request(),W2);
  assert.equal(moved.state.occurrences['v1:i0'].time,'15:30');
  const firstInterval={op:'complete',key:'v1:i0',originalDate:'2026-01-02'};
  let intervalRow=await call(firstInterval,1,request(),W2);
  const completed=intervalRow.state.occurrences['v1:i0'].completedOn;
  const plus14=new Date(Date.parse(completed+'T12:00:00Z')+14*86400000).toISOString().slice(0,10);
  assert.equal((await db.query("select worklog.repeat_occurrence_date($1,'v1:i1')::text as next_key",[JSON.stringify(intervalRow.state)])).rows[0].next_key,plus14);
  intervalRow=await call({...firstInterval,op:'undo'},2,request(),W2);
  assert.equal((await db.query("select worklog.repeat_occurrence_date($1,'v1:i1')::text as next_key",[JSON.stringify(intervalRow.state)])).rows[0].next_key,null);
  intervalRow=await call({...firstInterval,op:'skip'},3,request(),W2);
  intervalRow=await call({...firstInterval,op:'next-date',nextDate:plus14},4,request(),W2);
  intervalRow=await call({op:'complete',key:'v1:i1',originalDate:plus14},5,request(),W2);
  await assert.rejects(call({...firstInterval,op:'undo'},6,request(),W2),/LATER_OCCURRENCE_EXISTS/);
  const previous = (await db.query('select * from worklog.repeating_work order by work_record_id')).rows;
  await db.exec('reset role');
  await db.exec(fs.readFileSync('supabase/migrations/20261204023000_repeating_work_monthly_weekday.sql','utf8'));
  await db.exec('set role authenticated');
  assert.deepEqual((await db.query('select * from worklog.repeating_work order by work_record_id')).rows, previous);
  const monthly = {title:'월간 점검', time:'14:00', rule:{kind:'monthly-weekday', anchor:'2026-12-01', interval:1, weekdays:[3], ordinal:5, unit:'day'}};
  for (const patch of [{ordinal:undefined},{ordinal:6},{ordinal:2.5},{ordinal:'5'},{weekdays:[3,4]},{weekdays:['3']}]) {
    await assert.rejects(call({op:'create',revision:{...monthly,rule:{...monthly.rule,...patch}}},-1,request(),W3),/INVALID_REPEAT_RULE/);
  }
  const registered = await call({op:'create',revision:monthly},-1,request(),W3);
  assert.deepEqual(registered.state.revisions[0].rule, monthly.rule);
  const calendar = async month => (await db.query('select worklog.get_my_repeating_work_month($1) value',[month])).rows[0].value.events
    .filter(event => event.work_record_id === W3);
  assert.deepEqual((await calendar('2026-12-01')).map(event => [event.date,event.time]), [['2026-12-30','14:00']]);
  assert.deepEqual(await calendar('2027-01-01'), []);
  assert.deepEqual(await calendar('2027-02-01'), []);
  assert.deepEqual((await calendar('2027-03-01')).map(event => event.date), ['2027-03-31']);
  await assert.rejects(call({op:'complete',key:'v1:2026-12-23',originalDate:'2026-12-23'},0,request(),W3),/INVALID_OCCURRENCE/);
  const monthlyDone = await call({op:'complete',key:'v1:2026-12-30',originalDate:'2026-12-30'},0,request(),W3);
  assert.equal(monthlyDone.state.occurrences['v1:2026-12-30'].status, 'completed');
  const nextMarch = `${new Date().getUTCFullYear()+1}-03-01`;
  const firstFriday = new Date(nextMarch+'T12:00:00Z');
  firstFriday.setUTCDate(1+(5-firstFriday.getUTCDay()+7)%7);
  const nextRevision = {...monthly, from:nextMarch, rule:{...monthly.rule, anchor:nextMarch, weekdays:[5], ordinal:1}};
  const revised = await call({op:'revise',revision:nextRevision},1,request(),W3);
  assert.equal(revised.state.occurrences['v1:2026-12-30'].status, 'completed');
  assert.deepEqual((await calendar(nextMarch)).map(event => event.date), [firstFriday.toISOString().slice(0,10)]);
  // Same-week transition uses the existing revision cutoff independently of the rule anchor.
  // Derive dates from SQL's current Seoul date so this remains valid on later CI runs.
  const seoulToday=(await db.query("select (now() at time zone 'Asia/Seoul')::date::text as seoul_day")).rows[0].seoul_day;
  const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
  const monday=shift(seoulToday,7-((new Date(seoulToday+'T12:00:00Z').getUTCDay()+6)%7));
  const oldDate=shift(monday,1), newDate=shift(monday,3), oldHistory=shift(oldDate,-7);
  const weekly={title:'주간 점검',time:'09:00',rule:{kind:'weekly',anchor:oldHistory,interval:1,weekdays:[2],unit:'day'}};
  for (const [workId,from] of [[W4,newDate],[W5,oldDate]]) {
    await call({op:'create',revision:weekly},-1,request(),workId);
    await call({op:'complete',key:'v1:'+oldHistory,originalDate:oldHistory},0,request(),workId);
    const revision={...weekly,from,rule:{...weekly.rule,anchor:newDate,weekdays:[4]}};
    const result=await call({op:'revise',revision},1,request(),workId);
    assert.equal(result.state.occurrences['v1:'+oldHistory].status,'completed');
  }
  const weekFeed=async workId => {
    const months=[...new Set([oldDate,newDate].map(day=>day.slice(0,7)+'-01'))];
    const data=await Promise.all(months.map(async month=>(await db.query('select worklog.get_my_repeating_work_month($1) value',[month])).rows[0].value.events));
    return data.flat().filter(event=>event.work_record_id===workId&&event.status==='pending'&&event.date>=oldDate&&event.date<=newDate).map(event=>event.date);
  };
  assert.deepEqual(await weekFeed(W4),[oldDate,newDate],'explicit keep preserves the old pending occurrence');
  assert.deepEqual(await weekFeed(W5),[newDate],'explicit replacement uses the cutover and does not rewrite the new anchor');
  const before=(await db.query('select count(*)::integer n from worklog.repeating_work_requests')).rows[0].n;
  const feed=(await db.query("select worklog.get_my_repeating_work_month('2026-01-01') value")).rows[0].value;
  assert.equal(feed.readonly,true);assert.ok(feed.events.length>0);assert.ok(feed.events.every(e=>e.editable===false&&e.app_path.startsWith('repeating-work?id=')));
  assert.equal((await db.query('select count(*)::integer n from worklog.repeating_work_requests')).rows[0].n,before,'달력 읽기는 회차를 저장하지 않음');
  await db.exec("select set_config('qa.access','revoked',false)");
  assert.equal((await db.query('select * from worklog.repeating_work')).rows.length,0);
  assert.equal((await db.query('select * from worklog.repeating_work_requests')).rows.length,0);
  assert.equal((await db.query("select worklog.get_my_repeating_work_month('2026-01-01') value")).rows[0].value.events.length,0);
  await db.exec("select set_config('qa.access','',false)");
  await db.exec(`select set_config('request.jwt.claim.sub','${B}',false)`);
  assert.equal((await db.query('select * from worklog.repeating_work')).rows.length,0);
  await assert.rejects(call({op:'end'},4),/RECORD_NOT_AVAILABLE/);
  await db.exec('reset role;set role anon;');await assert.rejects(db.query('select * from worklog.repeating_work'),/permission denied/);
  await db.exec('reset role');await db.query('delete from auth.users where id=$1',[A]);
  assert.equal((await db.query('select * from worklog.repeating_work')).rows.length,0);assert.equal((await db.query('select * from worklog.repeating_work_requests')).rows.length,0);
 } finally {await db.close();}
});

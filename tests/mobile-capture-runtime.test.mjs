import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import { captureScheduleInput } from '../netlify/shared/capture-schedule-input.mjs';
import { classifyWorklogAction } from '../netlify/shared/action-engine-v1.mjs';
import { worklogSchedule } from '../netlify/shared/manual-worklog-schedule.mjs';
import { quickWorklogSchedule } from '../netlify/shared/worklog-data-core-adapter.mjs';
import { isValidClientRequestId } from '../netlify/shared/core-logic.mjs';
register('./helpers/mobile-ts-loader.mjs',import.meta.url);
const {createCaptureInbox,isUndatedCaptureReview}=await import('../mobile/src/features/capture/capture-inbox.ts');
const ts=createRequire(new URL('../mobile/package.json',import.meta.url))('typescript');
function harness({ocrText='2099년 11월 3일 오후 3시 회사에서 회의',review=false,linkAfterEdit=false}={}) {
 let details=review?{title:'캡처 일정 확인 필요',dueDate:'',dueTime:''}:{title:'서버 회의 제목',dueDate:'2099-11-03',dueTime:'15:00'};
 const map=new Map(),remote=new Map(),calls=[],sid='11111111-1111-4111-8111-111111111111';let actor='alice',timeout=false,failOcr=false,switchToken=false,failReminder=false,failEdit=false,failEditReminder=false,failCancelReminder=false,staleLink=false;
 const storage={getItem:async k=>map.get(k)||null,setItem:async(k,v)=>{map.set(k,v);}};
 const cancelledRows=new Set(), missingImages=new Set();
 const client={auth:{getUser:async()=>({data:{user:{id:actor}}})},from:table=>{
  assert.equal(table,'work_records');let id;
  const query={select:()=>query,eq:(field,value)=>{if(field==='id')id=value;return query;},single:async()=>({data:{id,created_by_user_id:'alice',status:cancelledRows.has(id)?'cancelled':'needs_review'}})};return query;
 }};
 let nonce=0, imageCopy=0;
 const modules={
  'expo-crypto':{randomUUID:()=>`aaaaaaaa-aaaa-4aaa-8aaa-${String(++nonce).padStart(12,'0')}`},
  './capture-interpretation':{interpretCapture:async lines=>captureScheduleInput(lines.map(line=>line.text).join('\n'))},
  '@/src/platform/secure-storage':{secureSessionStorage:storage},'./capture-inbox':{createCaptureInbox,isUndatedCaptureReview},
  '@/src/features/schedule/worklog-reminder-adapter':{findWorklogReminder:async()=>({id:sid,status:'confirmed',title:details.title,startsAt:staleLink?'2099-11-01T07:00:00Z':`${details.dueDate}T${details.dueTime}:00+09:00`})},
  '@/src/platform/authenticated-access':{getFreshAccessToken:async()=>{if(switchToken)actor='bob';return actor+'-token';}},
  '@/src/features/schedule/schedule-reminder-snapshot':{reminderSessionEpoch:{capture:()=>()=>true},readOwnedReminderSnapshots:async()=>({rows:[{id:sid,title:'회의',startsAt:'2099-11-03T06:00:00Z',status:'confirmed',allDay:false}]})},
  './capture-files':{captureImageExists: uri => !missingImages.has(uri),
   removeCaptureImage:async uri=>{missingImages.add(uri);calls.push(['remove',uri]);}},
  './capture-ocr':{recognizeCaptureLines:async()=>{if(failOcr)throw Error('OCR');calls.push(['ocr']);return ocrText.split('\n').map(text=>({text}));}},
  '@/src/platform/worklog-api':{
   saveWorklog:async(token,text,options)=>{assert.ok(isValidClientRequestId(options.clientRequestId),'the production API accepts the request ID');calls.push(['save',token,text,options]);const calendar=(!review||options.type==='회의·통화')&&options.type!=='할 일';if(!remote.has(options.clientRequestId)){remote.set(options.clientRequestId,{pageId:remote.size===0?'record-a':`record-${remote.size+1}`,scheduleCreated:calendar,scheduleId:calendar?sid:undefined});if(options.type==='할 일')details={title:text,dueDate:options.dueDate,dueTime:''};}if(timeout){timeout=false;throw Error('connection lost after commit');}return remote.get(options.clientRequestId);},
   readWorklogDetails:async()=>({...details}),
   updateWorklogDetails:async(token,input)=>{calls.push(['edit',token,input]);if(failEdit)throw Error('서버에서 수정을 저장하지 못했습니다.');details={title:input.title,dueDate:input.dueDate,dueTime:input.dueTime};return{title:input.title,schedule:linkAfterEdit?null:{id:sid,status:'confirmed'}};},
   deleteWorklog:async(_client,id)=>{calls.push(['delete',id]);cancelledRows.add(id);return{cancelledScheduleIds:[sid]};},
  },
  '@/src/features/schedule/schedule-reminder-post-save':{
   synchronizeSavedScheduleReminders:async result=>{calls.push(['reminders',result]);if(failReminder)throw Error('permission');},
   synchronizeEditedWorklogReminder:async(_c,input)=>{calls.push(['edit-reminders',input]);if(failEditReminder)throw Error('alarm permission denied');return !input.dueTime?'no-time':linkAfterEdit?'created':'linked';},
   cancelSavedScheduleReminders:async ids=>{calls.push(['cancel-reminders',ids]);if(failCancelReminder)throw Error('native reminder cleanup failed');},
  },
 };
 const exports={};const code=ts.transpileModule(readFileSync('mobile/src/features/capture/capture-runtime.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require:n=>{assert.ok(modules[n],n);return modules[n];}});
 return{clearLocalInbox:()=>map.clear(),setDetails:value=>details=value,api:exports,client,calls,remote,owner:()=>actor,setTimeout:()=>timeout=true,failOcr:()=>failOcr=true,switchToken:()=>switchToken=true,failReminder:()=>failReminder=true,failEdit:()=>failEdit=true,setEditFailure:value=>failEdit=value,failEditReminder:()=>failEditReminder=true,failCancelReminder:()=>failCancelReminder=true,staleLink:()=>staleLink=true,setOcrText:value=>ocrText=value,forgetImage:uri=>missingImages.add(uri),receive:()=>exports.captureInbox.receive({hash:'a'.repeat(64),uri:`file:///private/capture-${++imageCopy}`},'alice')};
}
test('automatic save has no confirmation; two overlapping runs share the persisted receipt',async()=>{
 const h=harness(),entry=await h.receive();const [a,b]=await Promise.all([h.api.processCapture(entry,h.client,'alice'),h.api.processCapture(entry,h.client,'alice')]);
 assert.equal(a.saved.pageId,b.saved.pageId);assert.equal(h.calls.filter(x=>x[0]==='save').length,1);
 const call=h.calls.find(x=>x[0]==='save');assert.equal(call[3].sourceType,'capture');assert.ok(call[2].includes('약속:'));
 assert.equal(a.details.title,'서버 회의 제목');assert.equal(a.uri,undefined);
});
test('a labeled event reaches the existing server schedule path with its clean title and explicit start',async()=>{
 const h=harness({ocrText:'2099 지역 상생 포럼\n참가 신청이 접수되었습니다.\n■ 행사 일시: 2099년 11월 4일 14:00\n■ 등록 시간: 13:30부터\n■ 행사 장소: 시민회관 301호\n양식이 의심스러운가요? 보고서'});
 const result=await h.api.processCapture(await h.receive(),h.client,'alice');
 const [, , transcript, options]=h.calls.find(x=>x[0]==='save');
 assert.equal(result.decision.kind,'schedule');
 assert.equal(transcript,'2099 지역 상생 포럼');
 assert.equal(options.followUp,'시민회관 301호 · 등록 13:30부터');
 const schedule=worklogSchedule(transcript, options.recordedAt, options.dueDate, options.dueTime);
 assert.equal(classifyWorklogAction({transcript,recordedAt:options.recordedAt,explicitType:options.type,schedule}).kind,'schedule');
 const saved=quickWorklogSchedule({transcript,type:options.type,dueStart:schedule.dueStart},
   {title:schedule.text,dueAt:schedule.dueStart,recordType:'meeting_call'});
 assert.equal(saved.startsAt,'2099-11-04T14:00:00+09:00');
 assert.equal(saved.title,'2099 지역 상생 포럼');
 assert.equal(h.calls.filter(x=>x[0]==='save').length,1);
 assert.ok(h.calls.some(x=>x[0]==='reminders'));
});
test('one chat place persists its title and address through the existing schedule save', async () => {
  const h = harness({ ocrText: [
    '2099년 11월 2일 월요일', '내일 오전 11시', '경남 김해시 율하2로 123-4', '늘봄카페', '거기서 뵙겠습니다', '오후 4:42',
  ].join('\n') });
  const entry = await h.api.processCapture(await h.receive(), h.client, 'alice');
  const [, , title, options] = h.calls.find(call => call[0] === 'save');
  assert.equal(title, '늘봄카페 약속');
  assert.equal(options.followUp, '주소: 경남 김해시 율하2로 123-4');
  assert.equal(options.type, '회의·통화');
  const schedule = worklogSchedule(title, options.recordedAt, options.dueDate, options.dueTime);
  assert.equal(schedule.text, '늘봄카페 약속');
  assert.equal(schedule.dueStart, '2099-11-03T11:00:00+09:00');
  assert.ok(entry.saved.scheduleCreated);
});
test('mail capture and explicit re-registration keep the verified due date without a calendar write', async () => {
 const h = harness({ ocrText: '예시 명단 제출 요청 (12/4(금)까지)\n보낸사람 예시 발신자\n받는사람 예시 수신자\n2026년 12월 2일(수) 오후 4:33\n회신 기한: 12월 4일(금)까지' });
 const entry = await h.api.processCapture(await h.receive(), h.client, 'alice');
 const [, , transcript, options] = h.calls.find(call => call[0] === 'save');
 assert.equal(entry.decision.kind, 'task');
 assert.equal(options.type, '할 일');
 assert.equal(options.dueDate, '2026-12-04');
 assert.equal(options.dueTime, '');
 assert.equal(entry.details.dueDate, '2026-12-04');
 const schedule = worklogSchedule(transcript, options.recordedAt, options.dueDate, options.dueTime);
 assert.equal(classifyWorklogAction({ transcript, recordedAt: options.recordedAt, explicitType: options.type, schedule }).kind, 'task');
 assert.equal(quickWorklogSchedule({ transcript, type: options.type, dueStart: schedule.dueStart }, { title: schedule.text, dueAt: schedule.dueStart, recordType: 'task' }), null);
 const cancelled = await h.api.undoCapture(h.client, entry);
 const resumed = await h.api.processCapture(await h.api.restartCapture(h.client, cancelled), h.client, 'alice');
 assert.equal(resumed.details.dueDate, '2026-12-04');
 assert.equal(resumed.saved.scheduleCreated, false);
 assert.equal(h.calls.filter(call => call[0] === 'ocr').length, 1);
 assert.equal(h.calls.filter(call => call[0] === 'reminders' || call[0] === 'edit').length, 0);
});

for (const { kind, ocr, date, time } of [
  { kind: 'task', ocr: '예시 명단 제출 요청 (12/4(금)까지)\n보낸사람 담당자\n받는사람 예시 사용자\n2026년 12월 2일(수) 오후 4:33\n회신 기한: 12월 4일(금)까지', date: '2026-12-04', time: '' },
  { kind: 'schedule', ocr: '[Web발신]\n예약날짜:2099년 12월 7일\n예약시간:09시30분\n★변경/취소 요청은 콜센터로 꼭\n연락바랍니다.', date: '2099-12-07', time: '09:30' },
]) {
  test(`a shared ${kind} capture is read again and updates its original record`, async () => {
    const h = harness({ ocrText: '날짜 확인을 부탁드립니다', review: true, linkAfterEdit: true });
    const saved = await h.api.processCapture(await h.receive(), h.client, 'alice');
    assert.equal(saved.decision.kind, 'review');
    assert.equal(saved.uri, 'file:///private/capture-1');

    h.setOcrText(ocr);
    const shared = await h.receive();
    assert.equal(shared.requestId, saved.requestId);
    assert.equal(shared.uri, saved.uri);
    const [suggested] = await Promise.all([
      h.api.processCapture(shared, h.client, 'alice'), h.api.processCapture(shared, h.client, 'alice'),
    ]);
    assert.equal(h.calls.filter(call => call[0] === 'ocr').length, 2);
    assert.equal(suggested.saved.pageId, saved.saved.pageId);
    assert.equal(suggested.details.dueDate, '');
    assert.equal(suggested.suggestion.kind, kind);
    assert.equal(suggested.suggestion.date, date);
    assert.equal(suggested.suggestion.time, time);
    assert.equal(suggested.uri, saved.uri);

    const { entry: applied } = await h.api.applyCaptureSuggestion(h.client, suggested);
    assert.equal(h.remote.size, 1);
    assert.equal(h.calls.filter(call => call[0] === 'save').length, 1);
    assert.equal(applied.saved.pageId, saved.saved.pageId);
    assert.equal(applied.decision.kind, kind);
    assert.equal(applied.details.dueDate, date);
    assert.equal(applied.details.dueTime, time);
    assert.equal(applied.saved.scheduleCreated, kind === 'schedule');
    assert.equal(applied.suggestion, undefined);
    assert.equal(applied.uri, undefined);
    assert.ok(h.calls.some(call => call[0] === 'remove' && call[1] === saved.uri));
    const write = h.calls.filter(call => call[0] === 'edit').at(-1)[2];
    assert.equal(write.pageId, saved.saved.pageId);
    assert.equal(write.actionKind, kind === 'task' ? 'task' : undefined);
    assert.equal((await h.receive()).uri, undefined, 'a resolved capture still deduplicates');
  });
}

test('an accepted capture suggestion cannot replace a newer date or a cancelled record', async () => {
  const h = harness({ ocrText: '날짜 확인을 부탁드립니다', review: true, linkAfterEdit: true });
  await h.api.processCapture(await h.receive(), h.client, 'alice');
  h.setOcrText('예약날짜:2099년 12월 7일\n예약시간:09시30분');
  const suggested = await h.api.processCapture(await h.receive(), h.client, 'alice');
  const writes = () => h.calls.filter(call => call[0] === 'edit').length;
  const before = writes();
  h.setDetails({ title: '직접 변경한 예약', dueDate: '2099-12-08', dueTime: '14:00' });
  await assert.rejects(h.api.applyCaptureSuggestion(h.client, suggested), /이미 다른 날짜/);
  assert.equal(writes(), before);
  await h.api.undoCapture(h.client, suggested);
  await assert.rejects(h.api.applyCaptureSuggestion(h.client, suggested), /기록 상태가 바뀌었습니다/);
  assert.equal(writes(), before);
});
test('the reported relative-date capture is a saved undated review, and editing resolves canonical schedule status',async()=>{
 const h=harness({ocrText:'오늘 오후 13시 담당자 거래처 방문',review:true,linkAfterEdit:true}),changes=[];
 const unsubscribe=h.api.captureChanges.subscribe(change=>changes.push(change));
 const saved=await h.api.processCapture(await h.receive(),h.client,'alice');
 assert.equal(saved.details.title,'오늘 오후 13시 담당자 거래처 방문');assert.equal(saved.details.dueDate,'');assert.equal(saved.reviewContentApplied,true);
 assert.equal(saved.decision.kind,'review');assert.equal(saved.saved.scheduleCreated,false);
 const save=h.calls.find(x=>x[0]==='save');assert.equal(save[2],'캡처 일정 확인 필요');assert.match(save[3].followUp,/담당자/);
 assert.equal(changes[0].recordId,'record-a');assert.equal(changes[0].dueDate,'');
 const replay=[];const stopOther=h.api.captureChanges.subscribe(change=>replay.push(change),'bob');assert.equal(replay.length,0);
 const stopHome=h.api.captureChanges.subscribe(change=>replay.push(change),'alice');assert.equal(replay.length,1);assert.equal(replay[0].recordId,'record-a');stopOther();stopHome();
 const result=await h.api.editCapture(h.client,saved,{title:'담당자 거래처 방문',dueDate:'2099-11-04',dueTime:'13:00'});
 assert.equal(result.scheduleCreated,true);assert.equal(result.schedule.id,'11111111-1111-4111-8111-111111111111');
 assert.equal(changes.at(-1).dueDate,'2099-11-04');
 await h.api.undoCapture(h.client,saved);assert.equal(changes.at(-1).cancelled,true);unsubscribe();
});
test('uncertain response retries the exact request ID and creates only one remote record',async()=>{
 const h=harness(),entry=await h.receive();h.setTimeout();await assert.rejects(h.api.processCapture(entry,h.client,'alice'));
 const pending=await h.api.captureInbox.get(entry.hash,'alice');assert.ok(pending.uri);assert.ok(pending.decision);
 await h.api.processCapture(pending,h.client,'alice');const saves=h.calls.filter(x=>x[0]==='save');assert.equal(saves.length,2);assert.equal(saves[0][3].clientRequestId,saves[1][3].clientRequestId);assert.equal(h.remote.size,1);
});
test('post-save edit and undo consume the canonical response and clean related reminders',async()=>{
 const h=harness();let entry=await h.api.processCapture(await h.receive(),h.client,'alice');
 await h.api.editCapture(h.client,entry,{title:'변경된 회의',dueDate:'2099-11-04',dueTime:'16:00'});
 assert.equal(h.calls.find(x=>x[0]==='edit-reminders')[1].dueTime,'16:00');
 entry=await h.api.undoCapture(h.client,entry);assert.equal(entry.undone,true);
 assert.equal(h.calls.find(x=>x[0]==='cancel-reminders')[1][0],'11111111-1111-4111-8111-111111111111');
 await h.api.processCapture(entry,h.client,'alice');assert.equal(h.calls.filter(x=>x[0]==='save').length,1);
});
test('server-cancelled capture stays cancelled and recoverable when Android alarm cleanup fails',async()=>{
 const h=harness();const saved=await h.api.processCapture(await h.receive(),h.client,'alice');
 h.failCancelReminder();
 const cancelled=await h.api.undoCapture(h.client,saved);
 assert.equal(cancelled.undone,true);
 assert.match(cancelled.reminderWarning,/기록은 취소됐지만 기기 알림 정리/);
 const durable=await h.api.captureInbox.get(saved.hash,'alice');
 assert.equal(durable.undone,true,'server cancellation must be checkpointed before native cleanup');
 assert.match(durable.reminderWarning,/알림 설정/);
 const reopened=await h.api.processCapture(durable,h.client,'alice');
 assert.equal(reopened.undone,true);
 assert.equal(h.calls.filter(x=>x[0]==='delete').length,1);
 assert.equal(h.calls.filter(x=>x[0]==='save').length,1,'no duplicate insert after cancelled receipt');
 assert.equal(h.calls.filter(x=>x[0]==='cancel-reminders').length,1);
});

test('capture screen shows reminder cleanup warning even when cancellation succeeded',()=>{
 const view=readFileSync('mobile/app/capture.tsx','utf8');
 const start=view.indexOf('{visible?.saved ? <View style={styles.card}>');
 const end=view.indexOf('    </View> : null}',start);
 const savedCard=view.slice(start,end+22);
 assert.match(savedCard,/visible\.undone \?[\s\S]*등록을 취소했습니다/);
 assert.match(savedCard,/visible\.reminderWarning/);
 assert.ok(savedCard.lastIndexOf('visible.reminderWarning')>savedCard.indexOf('!visible.undone ?'),'warning must not hide inside !undone branch');
 assert.match(savedCard,/accessibilityLiveRegion="polite"/);
});

test('OCR failure retains image and account change before token submission cannot save to another account',async()=>{
 const h=harness(),entry=await h.receive();h.failOcr();await assert.rejects(h.api.processCapture(entry,h.client,'alice'));
 assert.ok((await h.api.captureInbox.get(entry.hash,'alice')).uri);assert.equal(h.calls.length,0);
 const h2=harness(),e2=await h2.receive();h2.switchToken();await assert.rejects(h2.api.processCapture(e2,h2.client,'alice'),/CAPTURE_ACCOUNT_CHANGED/);assert.equal(h2.remote.size,0);
 const h3=harness(),e3=await h3.api.processCapture(await h3.receive(),h3.client,'alice');h3.switchToken();
 await assert.rejects(h3.api.undoCapture(h3.client,e3),/CAPTURE_ACCOUNT_CHANGED/);assert.equal(h3.calls.filter(x=>x[0]==='delete').length,0);
});
test('reminder failure never reports record save failure and is visible separately',async()=>{
 const h=harness();h.failReminder();const saved=await h.api.processCapture(await h.receive(),h.client,'alice');
 assert.ok(saved.saved.pageId);assert.match(saved.reminderWarning,/알림/);assert.equal(h.remote.size,1);
});

test('reopening a legacy capture repairs only its placeholder title and preserves an edited date',async()=>{
 const h=harness({review:true});let entry=await h.receive();
 h.setDetails({title:'캡처 일정 확인 필요',dueDate:'2099-11-04',dueTime:'13:00'});
 entry={...entry,saved:{pageId:'record-a'},decision:{kind:'review',title:'캡처 일정 확인 필요',date:'',time:'',description:'담당자 거래처 방문',reason:'unknown',transcript:'캡처 일정 확인 필요',status:'확인필요',followUp:'담당자 거래처 방문'}};
 await h.api.captureInbox.put(entry);const result=await h.api.processCapture(entry,h.client,'alice');
 assert.equal(result.details.title,'담당자 거래처 방문');assert.equal(result.details.dueDate,'2099-11-04');assert.equal(result.details.dueTime,'13:00');
 assert.equal(h.calls.filter(c=>c[0]==='save').length,0);
 await h.api.processCapture(result,h.client,'alice');assert.equal(h.calls.filter(c=>c[0]==='edit').length,1);
});


test('committed capture edit survives alarm failure and reopening preserves the new title and date',async()=>{
 const h=harness({review:true,linkAfterEdit:true});const entry=await h.api.processCapture(await h.receive(),h.client,'alice');
 h.failEditReminder();const result=await h.api.editCapture(h.client,entry,{title:'수정한 방문 일정',dueDate:'2099-11-04',dueTime:'23:00'});
 assert.match(result.reminderWarning,/수정은 저장됐지만 알림/);assert.equal(result.scheduleCreated,true);
 assert.equal(result.entry.details.title,'수정한 방문 일정');assert.equal(result.entry.details.dueTime,'23:00');
 const durable=await h.api.captureInbox.get(entry.hash,'alice');assert.equal(durable.details.dueDate,'2099-11-04');assert.equal(durable.details.title,'수정한 방문 일정');
 const reopened=await h.api.processCapture(durable,h.client,'alice');assert.equal(reopened.details.dueTime,'23:00');
 assert.equal(h.calls.filter(c=>c[0]==='save').length,1);assert.equal(h.calls.filter(c=>c[0]==='edit'&&c[2].title==='수정한 방문 일정').length,1);
});
test('failed server edit keeps the existing receipt and never attempts alarm reservation',async()=>{
 const h=harness({review:true}),entry=await h.api.processCapture(await h.receive(),h.client,'alice');h.failEdit();
 await assert.rejects(h.api.editCapture(h.client,entry,{title:'보존할 입력',dueDate:'2099-11-04',dueTime:'23:00'}),/서버/);
 assert.equal(h.calls.filter(c=>c[0]==='edit-reminders').length,0);
 assert.equal((await h.api.captureInbox.get(entry.hash,'alice')).details.dueDate,'');
});

test('a stale linked Schedule cannot be advertised as the newly edited appointment',async()=>{
 const h=harness({review:true,linkAfterEdit:true}),entry=await h.api.processCapture(await h.receive(),h.client,'alice');h.failEditReminder();h.staleLink();
 const result=await h.api.editCapture(h.client,entry,{title:'새 방문 일정',dueDate:'2099-11-04',dueTime:'23:00'});
 assert.equal(result.scheduleCreated,false);assert.equal(result.schedule,null);assert.match(result.reminderWarning,/알림/);
 assert.equal(result.entry.details.dueDate,'2099-11-04');assert.equal(result.entry.details.dueTime,'23:00');
});


test('cancel then explicitly register the same capture creates one new record with edited fields',async()=>{
 const h=harness({review:true,linkAfterEdit:true});let entry=await h.api.processCapture(await h.receive(),h.client,'alice');
 const edited=await h.api.editCapture(h.client,entry,{title:'마지막으로 수정한 방문',dueDate:'2099-11-05',dueTime:'13:00'});
 entry=await h.api.undoCapture(h.client,edited.entry);const oldId=entry.saved.pageId;
 const unchanged=await h.api.processCapture(await h.receive(),h.client,'alice');assert.equal(unchanged.undone,true);assert.equal(h.remote.size,1);
 const [a,b]=await Promise.all([h.api.restartCapture(h.client,entry),h.api.restartCapture(h.client,entry)]);
 const [r1,r2]=await Promise.all([h.api.processCapture(a,h.client,'alice'),h.api.processCapture(b,h.client,'alice')]);
 assert.equal(h.remote.size,2);assert.notEqual(r1.saved.pageId,oldId);assert.equal(r1.saved.pageId,r2.saved.pageId);
 assert.equal(r1.details.title,'마지막으로 수정한 방문');assert.equal(r1.details.dueDate,'2099-11-05');assert.equal(r1.details.dueTime,'13:00');assert.equal(r1.restartDetails,undefined);
 assert.equal(h.calls.filter(c=>c[0]==='ocr').length,1);assert.equal(h.calls.filter(c=>c[0]==='delete').length,1);
 const writes=h.calls.filter(c=>c[0]==='save');assert.notEqual(writes[0][3].clientRequestId,writes[1][3].clientRequestId);
 const lastEdit=h.calls.filter(c=>c[0]==='edit').at(-1);assert.equal(lastEdit[2].pageId,r1.saved.pageId);
});
test('restart save response loss and edit failure resume the new request without another record',async()=>{
 const h=harness({review:true}),first=await h.api.processCapture(await h.receive(),h.client,'alice');
 const dated=await h.api.editCapture(h.client,first,{title:'확인한 예약',dueDate:'2099-11-05',dueTime:'13:00'});
 const cancelled=await h.api.undoCapture(h.client,dated.entry);const pending=await h.api.restartCapture(h.client,cancelled);h.setTimeout();
 await assert.rejects(h.api.processCapture(pending,h.client,'alice'));assert.equal(h.remote.size,2);
 h.failEdit();await assert.rejects(h.api.processCapture(await h.api.captureInbox.get(pending.hash,'alice'),h.client,'alice'));
 assert.ok((await h.api.captureInbox.get(pending.hash,'alice')).saved);
 h.setEditFailure(false);const result=await h.api.processCapture(await h.api.captureInbox.get(pending.hash,'alice'),h.client,'alice');
 assert.equal(h.remote.size,2);assert.equal(result.requestId,pending.requestId);assert.equal(result.restartDetails,undefined);
 const retries=h.calls.filter(c=>c[0]==='save').slice(1);assert.equal(retries[0][3].clientRequestId,retries[1][3].clientRequestId);
});

test('an unresolved capture keeps its original photo for explicit re-registration without another share', async () => {
  const h = harness({ ocrText: '날짜 확인을 부탁드립니다', review: true });
  const saved = await h.api.processCapture(await h.receive(), h.client, 'alice');
  const opened = await h.api.processCapture(saved, h.client, 'alice');
  assert.equal(opened.uri, 'file:///private/capture-1');
  assert.equal(h.calls.filter(call => call[0] === 'ocr').length, 1);
  assert.equal(h.calls.some(call => call[0] === 'remove'), false);
  const cancelled = await h.api.undoCapture(h.client, opened);
  h.setOcrText('예약날짜:2099년 12월 7일\n예약시간:09시30분');
  const pending = await h.api.restartCapture(h.client, cancelled);
  assert.equal(pending.uri, saved.uri);
  assert.equal(pending.decision, undefined);
  const result = await h.api.processCapture(pending, h.client, 'alice');
  assert.equal(result.decision.kind, 'schedule');
  assert.equal(result.decision.title, '방문 예약');
  assert.equal(result.decision.time, '09:30');
  assert.equal(result.uri, undefined);
  assert.equal(h.calls.filter(call => call[0] === 'ocr').length, 2);
  assert.equal(h.remote.size, 2);
});

test('legacy cancellation with no photo waits for re-sharing instead of restoring the old title', async () => {
  const h = harness({ ocrText: '날짜 확인을 부탁드립니다', review: true });
  const saved = { ...await h.api.processCapture(await h.receive(), h.client, 'alice'), uri: undefined };
  await h.api.captureInbox.put(saved);
  const cancelled = await h.api.undoCapture(h.client, saved);
  await assert.rejects(h.api.restartCapture(h.client, cancelled), /CAPTURE_IMAGE_MISSING/);
  assert.equal((await h.api.captureInbox.get(saved.hash, 'alice')).requestId, saved.requestId);
  assert.equal(h.remote.size, 1);
  h.setOcrText('예약날짜:2099년 12월 7일\n예약시간:09시30분');
  const shared = await h.api.processCapture(await h.receive(), h.client, 'alice');
  assert.equal(shared.undone, true);
  assert.equal(shared.saved.pageId, cancelled.saved.pageId);
  assert.equal(h.calls.filter(call => call[0] === 'save').length, 1);
  const pending = await h.api.restartCapture(h.client, shared);
  assert.equal(pending.uri, 'file:///private/capture-2');
  const result = await h.api.processCapture(pending, h.client, 'alice');
  assert.equal(result.decision.kind, 'schedule');
  assert.equal(result.decision.time, '09:30');
  assert.equal(result.saved.scheduleCreated, true);
  assert.equal(h.calls.filter(call => call[0] === 'ocr').length, 2);
  assert.equal(h.remote.size, 2);
});
test('re-sharing replaces a retained capture path whose file no longer exists', async () => {
  const h = harness({ ocrText: '날짜 확인을 부탁드립니다', review: true });
  const saved = await h.api.processCapture(await h.receive(), h.client, 'alice');
  h.forgetImage(saved.uri);
  const cancelled = await h.api.undoCapture(h.client, saved);
  await assert.rejects(h.api.restartCapture(h.client, cancelled), /CAPTURE_IMAGE_MISSING/);
  const shared = await h.receive();
  const pending = await h.api.restartCapture(h.client, shared);
  assert.equal(pending.uri, 'file:///private/capture-2');
  assert.equal(pending.decision, undefined);
});
test('account changes cannot explicitly restart another owner capture',async()=>{
 const h=harness({review:true}),entry=await h.api.processCapture(await h.receive(),h.client,'alice');const cancelled=await h.api.undoCapture(h.client,entry);h.switchToken();
 await assert.rejects(h.api.restartCapture(h.client,cancelled),/CAPTURE_ACCOUNT_CHANGED/);assert.equal((await h.api.captureInbox.get(entry.hash,'alice')).undone,true);
});


test('production fresh inbox recognizes a QA-cancelled server receipt and preserves the last edit',async()=>{
 const h=harness({review:true,linkAfterEdit:true});let entry=await h.api.processCapture(await h.receive(),h.client,'alice');
 entry=(await h.api.editCapture(h.client,entry,{title:'유지할 마지막 수정',dueDate:'2099-11-05',dueTime:'13:00'})).entry;
 await h.api.undoCapture(h.client,entry);h.clearLocalInbox();
 const before=h.calls.filter(c=>c[0]==='edit').length;
 const replay=await h.api.processCapture(await h.receive(),h.client,'alice');
 assert.equal(replay.undone,true);assert.equal(replay.details.title,'유지할 마지막 수정');assert.equal(replay.details.dueDate,'2099-11-05');
 assert.equal(h.remote.size,1);assert.equal(h.calls.filter(c=>c[0]==='edit').length,before);
 const next=await h.api.processCapture(await h.api.restartCapture(h.client,replay),h.client,'alice');
 assert.equal(h.remote.size,2);assert.notEqual(next.saved.pageId,replay.saved.pageId);assert.equal(next.details.dueTime,'13:00');
});


test('capture save receipt cannot announce an appointment without the canonical schedule ID', () => {
  const screen = readFileSync('mobile/app/capture.tsx', 'utf8');
  assert.match(screen, /const confirmedSchedule = Boolean\(visible\?\.saved\?\.scheduleCreated && visible\?\.saved\?\.scheduleId\?\.trim\(\)\)/);
  assert.match(screen, /confirmedSchedule \? '일정을 저장했습니다\.' : deadlineTask \? '할 일을 저장했습니다\.' : savedNote \? '메모를 저장했습니다\.' : '확인 필요 기록으로 저장했습니다\.'/);
  assert.match(screen, /availableDate \? '확인 가능일' : '기한'/);
});

test('capture distinguishes an uncertain server receipt from an image/OCR failure without requesting another insertion', () => {
  const screen = readFileSync('mobile/app/capture.tsx', 'utf8');
  assert.match(screen, /e\.message === 'CAPTURE_RECORD_UNCONFIRMED'/);
  assert.match(screen, /저장 응답은 받았지만 서버 기록을 확인하지 못했습니다/);
  assert.match(screen, /e\.message\.includes\('업무 저장 결과를 확인하지 못했습니다'\)/);
  assert.match(screen, /같은 캡처에서 다시 시도하면 기존 요청으로 확인합니다/);
  assert.match(screen, /action=\{\(\) => void receive\(\)\}/);
});

import { measureStartup } from '../mobile/src/features/startup/startup-timing.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { createSerialTaskQueue } = await import('../mobile/src/platform/serial-task-queue.ts');
const { updateWorklogStatus } = await import('../mobile/src/platform/worklog-api.ts');
const { createQuickVoiceSaveAttempt } = await import('../mobile/src/features/voice/quick-voice-flow.ts');
const ts = createRequire(new URL('../mobile/package.json', import.meta.url))('typescript');
const home = ts.createSourceFile('home.tsx', readFileSync('mobile/app/index.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const card = ts.createSourceFile('card.tsx', readFileSync('mobile/src/features/voice/voice-recorder-card.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function declaration(ast, name) {
  let result = '';
  function visit(n) { if (ts.isFunctionDeclaration(n) && n.name?.text === name) result = n.getText(ast); ts.forEachChild(n, visit); }
  visit(ast); return result;
}
function compile(code, scope) {
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  return new Function('scope', `with(scope) { ${js} }`)(scope);
}
function harness() {
  const state = { briefing: { title: 'previous snapshot' }, error: '', busy: false, reads: 0, calendarRevision: 0 };
  const scope = { measureStartup,
    session: {}, client: {}, briefingRefreshEpoch: { current: 1 }, briefingRefreshQueue: { current: createSerialTaskQueue() },
    editDetailsCache: { current: new Map() }, androidTouchSmoke: false, initialReminderRecovery: { current: Promise.resolve() },
    freshHomeAccessToken: async () => 'synthetic',
    loadHomeBriefing: async () => { state.reads++; throw new Error('synthetic offline'); },
    setHomeCalendarRevision: update => { state.calendarRevision = update(state.calendarRevision); },
    setBriefing: value => { state.briefing = value; }, setBriefingBusy: value => { state.busy = value; },
    setBriefingError: value => { state.error = value; }, messageOf: (e, fallback) => e instanceof Error ? e.message : fallback,
    synchronizeBriefingScheduleReminders: async () => {}, console,
  };
  // Read the callback actually passed by Home, including shorthand properties.
  let callback;
  function visit(n) {
    if (ts.isJsxAttribute(n) && n.name.getText(home) === 'quickVoice' && n.initializer?.expression && ts.isObjectLiteralExpression(n.initializer.expression)) {
      const p = n.initializer.expression.properties.find(p => p.name?.getText(home) === 'refreshBriefing');
      if (p) callback = ts.isShorthandPropertyAssignment(p) ? p.name.getText(home) : p.initializer.getText(home);
    }
    ts.forEachChild(n, visit);
  }
  visit(home); assert.ok(callback);
  const code = `${declaration(home, 'refreshBriefing')}\n${declaration(home, 'refreshQuickVoiceBriefing')}`;
  const api = compile(`${code}\nreturn { refreshBriefing, quickRefresh: ${callback} };`, scope);
  return { state, scope, ...api };
}

test('actual Home callback tells Quick Voice that save succeeded but list refresh failed, without another write', async () => {
  const h = harness(); let writes = 0;
  const attempt = createQuickVoiceSaveAttempt({
    transcript: { text: '합성 업무', createdAt: '2026-11-08T01:00:00Z' },
    clientRequestId: 'synthetic-voice', recordedAt: '2026-11-08T01:00:00Z',
    saveWorklog: async () => { writes++; return { recordId: 'saved' }; }, refreshBriefing: h.quickRefresh,
  });
  const saved = await attempt.save();
  assert.equal(saved.saveResult.recordId, 'saved');
  assert.ok(saved.briefingRefreshError, 'Home must propagate list failure to the existing voice recovery UI');
  assert.equal(h.state.error, 'synthetic offline');
  assert.equal(h.state.briefing.title, 'previous snapshot');
  assert.equal(h.state.busy, false);
  await attempt.save(); assert.equal(writes, 1);
  await assert.rejects(h.quickRefresh());
  h.scope.loadHomeBriefing = async () => ({ title: 'fresh snapshot', schedules: {} });
  await h.quickRefresh();
  assert.equal(h.state.briefing.title, 'fresh snapshot'); assert.equal(h.state.error, '');
  assert.equal(writes, 1);
});

test('actual voice list-only retry stays in recovery on failure and succeeds only after a fresh read', async () => {
  const h = harness(); const phases = [];
  const scope = { quickVoice: { refreshBriefing: h.quickRefresh }, inFlight: { current: false },
    setQuickPhase: value => phases.push(value), setError() {}, messageOf: e => e.message };
  const retry = compile(`${declaration(card, 'retryBriefing')}\nreturn retryBriefing;`, scope);
  await retry(); assert.deepEqual(phases, ['refreshing', 'refresh_error']); assert.equal(scope.inFlight.current, false);
  h.scope.loadHomeBriefing = async () => ({ schedules: {} });
  await retry(); assert.deepEqual(phases.slice(-2), ['refreshing', 'saved']);
});

test('background and manual Home refresh display errors without rejecting event handlers', async () => {
  const h = harness();
  await h.refreshBriefing();
  assert.equal(h.state.error, 'synthetic offline'); assert.equal(h.state.busy, false);
});

test('expired session epochs cannot report an old snapshot as a successful voice refresh', async () => {
  const h = harness(); let release;
  h.scope.loadHomeBriefing = () => new Promise(resolve => { release = resolve; });
  const pending = h.quickRefresh();
  await new Promise(resolve => setImmediate(resolve));
  h.scope.briefingRefreshEpoch.current++;
  release({ title: 'stale private snapshot', schedules: {} });
  await assert.rejects(pending);
  assert.equal(h.state.briefing.title, 'previous snapshot');
});

test('native reminder cleanup failure after a fresh list is separate from list retrieval failure', async () => {
  const h = harness(); h.scope.console = { warn() {} };
  h.scope.loadHomeBriefing = async () => ({ title: 'fresh', schedules: {} });
  h.scope.synchronizeBriefingScheduleReminders = async () => { throw new Error('native unavailable'); };
  await h.quickRefresh(); assert.equal(h.state.briefing.title, 'fresh'); assert.equal(h.state.error, '');
});

test('confirmed completion invalidates the Work list even while an older Home read is pending', async () => {
  const h = harness();
  let release;
  h.scope.loadHomeBriefing = () => new Promise(resolve => { release = resolve; });
  const olderRead = h.refreshBriefing();
  await new Promise(resolve => setImmediate(resolve));
  const removed = [];
  const scope = Object.assign(h.scope, {
    reminderSessionEpoch: { capture: () => () => true }, removeVisibleRecord: id => removed.push(id),
    taskBusyId: null, taskStatusInFlight: { current: false }, recordMutationInFlight: { current: false },
    getFreshAccessToken: async () => 'fresh', updateWorklogStatus: async () => {},
    setTaskBusyId: value => { scope.taskBusyId = value; },
    setUndoTask() {}, clearMessage() {}, showMessage() {}, refreshBriefing: h.refreshBriefing,
  });
  const complete = compile(`${declaration(home, 'completeTaskInline')}\n${declaration(home, 'refreshAfterTaskStatus')}\nreturn completeTaskInline;`, scope);
  assert.equal(await complete({ pageId: 'saved', status: '진행중' }), true);
  assert.equal(h.state.calendarRevision, 2);
  assert.equal(scope.taskBusyId, null);
  assert.deepEqual(removed, ['saved']);
  h.scope.loadHomeBriefing = async () => ({ title: 'fresh result', schedules: {} });
  release({ title: 'stale open task', schedules: {} });
  assert.equal(await olderRead, false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.state.briefing.title, 'fresh result');
});

test('status mutation requires the matching server receipt and supplies an abort signal', async t => {
  const recordId = 'task-1';
  const reply = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(init.body), { recordId, status: '완료' });
    return Response.json({ ok: true, recordId, status: '완료' });
  });
  await updateWorklogStatus('synthetic-token', recordId, '완료');
  for (const receipt of [{}, { ok: true, recordId: 'other', status: '완료' }, { ok: true, recordId, status: '진행중' }]) {
    reply.mock.mockImplementationOnce(async () => Response.json(receipt));
    await assert.rejects(updateWorklogStatus('synthetic-token', recordId, '완료'), /서버 저장 결과를 확인하지 못/);
  }
  reply.mock.mockImplementationOnce(async () => Response.json({ error: '변경할 업무를 찾지 못했거나 권한이 없습니다.' }, { status: 404 }));
  await assert.rejects(updateWorklogStatus('synthetic-token', recordId, '완료'), /권한이 없습니다/);
});

test('completion and undo keep their confirmed server result when list retrieval fails; only reads are retried', async () => {
  const h = harness(); const mutations = []; const messages = [];
  const scope = { measureStartup,
    reminderSessionEpoch: { capture: () => () => true }, removeVisibleRecord() {},
    session: {}, client: {}, taskBusyId: null, taskStatusInFlight: { current: false }, recordMutationInFlight: { current: false }, undoTask: null, refreshAfterTaskStatus() { void h.refreshBriefing(); },
    getFreshAccessToken: async () => 'synthetic', clearMessage() {},
    setTaskBusyId: value => { scope.taskBusyId = value; },
    setUndoTask: value => { scope.undoTask = value; },
    updateWorklogStatus: async (_token, id, status) => { mutations.push({ id, status }); },
    showMessage: (text, tone) => messages.push({ text, tone }), messageOf: e => e.message,
  };
  const api = compile(`${declaration(home, 'completeTaskInline')}\n${declaration(home, 'undoCompletedTask')}\nreturn { completeTaskInline, undoCompletedTask };`, scope);
  await api.completeTaskInline({ pageId: 'saved', title: '합성 업무', status: '대기' });
  assert.equal(scope.undoTask.status, '대기'); assert.equal(scope.taskBusyId, null);
  await h.refreshBriefing();
  assert.equal(h.state.error, 'synthetic offline'); assert.equal(mutations.length, 1);
  await api.undoCompletedTask();
  assert.deepEqual(mutations, [{ id: 'saved', status: '완료' }, { id: 'saved', status: '대기' }]);
  assert.equal(scope.undoTask, null); assert.equal(scope.taskBusyId, null);
  await h.refreshBriefing();
  assert.equal(messages.at(-1).tone, 'success'); assert.equal(h.state.error, 'synthetic offline');
});


test('completion and undo preserve a linked schedule and restore the separate task attention', async () => {
  const task = { pageId: 'linked', title: '협의', status: '대기', nextAttentionAt: '2026-12-13T15:30:00Z' };
  const schedules = { today: [{ id: 'meeting', workRecordId: 'linked', startsAt: '2026-12-13T16:00:00Z' }] };
  let briefing = { structure: { today: [task] }, schedules: structuredClone(schedules) };
  const writes = [];
  const scope = {
    session: {}, client: {}, reminderSessionEpoch: { capture: () => () => true },
    taskBusyId: null, taskStatusInFlight: { current: false }, recordMutationInFlight: { current: false },
    briefingBuckets: [{ key: 'today' }], setBriefing(update) { briefing = update(briefing); },
    setTaskBusyId() {}, undoTask: null, setUndoTask(value) { scope.undoTask = value; },
    clearMessage() {}, refreshAfterTaskStatus() {}, showMessage() {}, messageOf: e => e.message,
    getFreshAccessToken: async () => 'synthetic',
    updateWorklogStatus: async (...args) => writes.push(args),
    undoWorklogAttention: async (...args) => writes.push(args),
  };
  const code = ['completeTaskInline', 'undoCompletedTask', 'removeVisibleRecord'].map(name => declaration(home, name)).join('\n');
  const api = compile(code + '\nreturn { completeTaskInline, undoCompletedTask };', scope);
  assert.equal(await api.completeTaskInline(task), true);
  assert.deepEqual(briefing.structure.today, []);
  assert.deepEqual(briefing.schedules, schedules);
  await api.undoCompletedTask();
  assert.deepEqual(briefing.schedules, schedules);
  assert.deepEqual(writes, [
    ['synthetic', 'linked', '완료'], ['synthetic', 'linked', '대기'],
    ['synthetic', 'linked', null, task.nextAttentionAt],
  ]);
});

test('two rapid taps on the same task create only one completed-status write', async () => {
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  const calls = [];
  const scope = { measureStartup,
    reminderSessionEpoch: { capture: () => () => true }, removeVisibleRecord() {},
    session: {}, client: {}, taskBusyId: null, taskStatusInFlight: { current: false }, recordMutationInFlight: { current: false }, undoTask: null,
    getFreshAccessToken: async () => 'fresh',
    updateWorklogStatus: async (_token, id, status) => { calls.push({ id, status }); await barrier; },
    setTaskBusyId() {}, setUndoTask(value) { scope.undoTask = value; }, clearMessage() {},
    refreshAfterTaskStatus() {}, showMessage() {}, messageOf: e => e.message,
  };
  const complete = compile(`${declaration(home, 'completeTaskInline')}\nreturn completeTaskInline;`, scope);
  const task = { pageId: 'task-1', title: '합성 업무', status: '대기' };
  const first = complete(task);
  const second = complete(task); // before a React render updates taskBusyId
  await Promise.resolve();
  assert.deepEqual(calls, [{ id: 'task-1', status: '완료' }]);
  release();
  await Promise.all([first, second]);
  assert.equal(scope.taskStatusInFlight.current, false);
  assert.equal(scope.undoTask.status, '대기');
});

test('rapid Undo taps write one restoration and failed writes release the lock for retry', async () => {
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  const calls = [];
  const target = { pageId: 'task-2', title: '합성 업무', status: '진행중', previousAttentionAt: null };
  const scope = { measureStartup,
    reminderSessionEpoch: { capture: () => () => true }, removeVisibleRecord() {},
    session: {}, client: {}, taskBusyId: null, taskStatusInFlight: { current: false }, recordMutationInFlight: { current: false }, undoTask: target,
    getFreshAccessToken: async () => 'fresh',
    updateWorklogStatus: async (_token, id, status) => { calls.push({ id, status }); await barrier; },
    setTaskBusyId() {}, setUndoTask(value) { scope.undoTask = value; }, clearMessage() {},
    refreshAfterTaskStatus() {}, showMessage() {}, messageOf: e => e.message,
  };
  const undo = compile(`${declaration(home, 'undoCompletedTask')}\nreturn undoCompletedTask;`, scope);
  const first = undo(), second = undo();
  await Promise.resolve();
  assert.deepEqual(calls, [{ id: 'task-2', status: '진행중' }]);
  release();
  await Promise.all([first, second]);
  assert.equal(scope.undoTask, null);
  assert.equal(scope.taskStatusInFlight.current, false);

  let attempts = 0;
  scope.updateWorklogStatus = async () => { attempts++; if (attempts === 1) throw Error('offline'); };
  const complete = compile(`${declaration(home, 'completeTaskInline')}\nreturn completeTaskInline;`, scope);
  await complete({ pageId: 'task-3', title: '합성 업무', status: '대기' });
  assert.equal(scope.taskStatusInFlight.current, false);
  await complete({ pageId: 'task-3', title: '합성 업무', status: '대기' });
  assert.equal(attempts, 2);
  assert.equal(scope.taskStatusInFlight.current, false);
});

test('note acknowledge and Undo renew access token instead of reusing an expired session token', async () => {
  const calls = [];
  const scope = { measureStartup,
    session: { access_token: 'expired' }, client: {}, noteBusyId: null, undoNote: null,
    getFreshAccessToken: async () => 'fresh',
    updateBriefingNoteState: async (token, id, state) => { calls.push({ token, id, state }); },
    setNoteBusyId() {}, setUndoNote(value) { scope.undoNote = value; },
    removeVisibleNote() {}, refreshBriefing: async () => true,
    clearMessage() {}, showMessage() {}, messageOf: e => e.message,
  };
  const api = compile(`${declaration(home, 'acknowledgeNote')}\n${declaration(home, 'undoAcknowledgedNote')}\nreturn { acknowledgeNote, undoAcknowledgedNote };`, scope);
  await api.acknowledgeNote({ pageId: 'note-1', title: '합성 메모' });
  assert.equal(scope.undoNote.pageId, 'note-1');
  await api.undoAcknowledgedNote();
  assert.deepEqual(calls, [
    { token: 'fresh', id: 'note-1', state: 'acknowledged' },
    { token: 'fresh', id: 'note-1', state: 'active' },
  ]);
});

test('explicit Home refresh invalidates the calendar even if the briefing is offline', async () => {
  const h = harness();
  await h.refreshBriefing();
  assert.equal(h.state.calendarRevision, 1);
  await h.refreshBriefing();
  assert.equal(h.state.calendarRevision, 2);
  const source = readFileSync('mobile/app/index.tsx', 'utf8');
  assert.match(source, /revision=\{homeCalendarRevision\}/);
  assert.doesNotMatch(source, /revision=\{briefingNow\}/);
});

test('Home and briefing completion route a repeat only to its selected occurrence', async t => {
  const row = { workRecordId: 'master', key: 'one', originalDate: '2026-12-14' };
  const mutate = t.mock.fn(async () => true);
  const completeTaskInline = t.mock.fn(async () => true);
  const scope = {
    recurring: { mutate }, completeTaskInline,
    repeatRow: task => task.pageId === 'repeat:master:one' ? row : undefined,
    setUndoTask() {}, setRepeatUndo(value) { scope.repeatUndo = value; },
  };
  const complete = compile(declaration(home, 'completeHomeTask') + '\nreturn completeHomeTask;', scope);
  assert.equal(await complete({ pageId: 'repeat:master:one' }), true);
  assert.deepEqual(mutate.mock.calls[0].arguments, ['master', { op: 'complete', key: 'one', originalDate: row.originalDate }]);
  assert.equal(scope.repeatUndo, row);
  assert.equal(await complete({ pageId: 'repeat:master:stale' }), false);
  assert.equal(completeTaskInline.mock.callCount(), 0);
  assert.equal(await complete({ pageId: 'ordinary' }), true);
  assert.equal(completeTaskInline.mock.callCount(), 1);
  assert.equal(mutate.mock.callCount(), 1);
});

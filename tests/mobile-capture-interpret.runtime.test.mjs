import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { selectCaptureEvidence } from '../netlify/shared/capture-evidence.mjs';
import handler from '../netlify/functions/capture-interpret.mts';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { interpretCapture } = await import('../mobile/src/features/capture/capture-interpretation.ts');

const year = new Date().getUTCFullYear();
const mailedYear = year - 1;
const mail = [
  '이전 다음', '조회 대상자 명단 제출 요청 (12/4까지)',
  '보낸사람 담당자 <private-sender@example.invalid>', '받는사람 private-recipient@example.invalid',
  `${mailedYear}년 12월 2일 오후 4:33`, '직원별 신상 정보와 전화번호 010-1111-2222가 본문에 포함됨',
  '• 회신 기한:', '12월 4일까지', '회신 방법: 첨부된 엑셀 파일 형식 그대로 회신',
];
const makeLines = rows => rows.map((text, index) => ({ text, x: 10, y: index * 25 })).reverse();
const token = 'synthetic-session';

function endpoint(t, authStatus = 200) {
  const old = globalThis.Netlify;
  globalThis.Netlify = { env: { get: key => ({ SUPABASE_URL: 'https://capture-synthetic.invalid', SUPABASE_PUBLISHABLE_KEY: 'synthetic', WORKLOG_DATA_SCHEMA: 'worklog' })[key] } };
  t.after(() => { globalThis.Netlify = old; });
  const calls = [];
  let blocked = false;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    if (url.pathname === '/api/capture-interpret') {
      assert.equal(init.headers.authorization, `Bearer ${token}`);
      calls.push(JSON.parse(init.body));
      if (blocked) return Response.json({ error: 'missing' }, { status: 404 });
      return handler(new Request(url, init));
    }
    assert.equal(url.origin, 'https://capture-synthetic.invalid');
    assert.equal(url.pathname, '/auth/v1/user', 'interpretation must not invoke workspace bootstrap or a write API');
    assert.equal(init.headers.authorization, `Bearer ${token}`);
    return Response.json(authStatus === 200 ? { id: 'owner' } : {}, { status: authStatus });
  });
  return { calls, makeOldServer: () => { blocked = true; } };
}

test('mobile sends only mail evidence and layout, server sorts it and returns a date-only task', async t => {
  const { calls } = endpoint(t);
  const decision = await interpretCapture(makeLines(mail), token);
  assert.equal(decision.kind, 'task');
  assert.equal(decision.date, `${mailedYear}-12-04`);
  assert.equal(decision.time, '');
  assert.equal(decision.title, '조회 대상자 명단 제출 요청');
  assert.equal(decision.followUp, '첨부 엑셀 양식 그대로 회신');
  assert.equal(calls.length, 1);
  assert.doesNotMatch(JSON.stringify(calls), /example\.invalid|010-1111|신상 정보|file:\/\//);
  assert.ok(calls[0].lines.every(line => Number.isInteger(line.y)));
});

test('a conflicting mail deadline returns only candidate dates, while explicit notes stay undated', async t => {
  endpoint(t);
  const result = await interpretCapture(makeLines(mail.map(row => row === '12월 4일까지' ? '12월 7일까지' : row)), token);
  assert.equal(result.kind, 'review');
  assert.equal(result.date, '');
  assert.deepEqual(result.reviewDates, [`${mailedYear}-12-04`, `${mailedYear}-12-07`]);
  const note = await interpretCapture(makeLines(['메모: 견적서 양식 개선 아이디어']), token);
  assert.equal(note.kind, 'note');
  assert.equal(note.title, '견적서 양식 개선 아이디어');
  assert.equal(note.date, '');
});

test('mail evidence keeps a date whose year and month markers were misread by OCR', async t => {
  const { calls } = endpoint(t);
  const rows = ['명단 제출 요청 (12/4(금)까지)', '보낸사람', '받는사람', '202614 122! 2일(수) 오후 433', '회신 기한: 12월 4일(금)까지'];
  const accepted = await interpretCapture(makeLines(rows), token);
  assert.equal(accepted.kind, 'task');
  assert.equal(accepted.date, '2026-12-04');
  assert.equal(accepted.time, '');
  assert.ok(calls[0].lines.some(line => line.text.startsWith('202614')));
  const mismatched = await interpretCapture(makeLines(rows.map(line => line.replace('2일(수)', '2일(목)'))), token);
  assert.equal(mismatched.kind, 'review');
});

test('chat appointment keeps message time separate from the agreed start and retains cancellation cues', async t => {
  endpoint(t);
  const chat = ['2099년 11월 2일 월요일', '자료를 가져다 드리겠습니다', '오후 4:40', '내일 2시에 가지러 가겠습니다', '오후 4:41', '네, 내일 뵙겠습니다.', '오후 4:42'];
  const result = await interpretCapture(makeLines(chat), token);
  assert.equal(result.kind, 'schedule');
  assert.equal(result.startsAt, '2099-11-03T14:00:00+09:00');
  const cancelled = await interpretCapture(makeLines([...chat, '약속은 취소됐습니다.']), token);
  assert.equal(cancelled.kind, 'review');
});

test('a reservation SMS becomes a schedule with the evidence sent by the installed app', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-03T00:10:00Z') });
  const { calls } = endpoint(t);
  const sms = [
    '12월 3일 목요일', '[Web발신]', '예시 고객님!', '예약날짜:12월07일', '예약시간:09시30분',
    '★예약날짜와 시간을 확인해주세요!', '★변경/취소 요청은 콜센터로 꼭', '연락바랍니다.',
    '■주소: 예시시 중앙대로 606', '■주차: 건물 뒤편 우회 진입', '[예시 기관]', 'MMS', '오전 9:09',
    '입력할 수 없는 대화방입니다',
  ];
  const decision = await interpretCapture(makeLines(sms), token);
  assert.equal(decision.kind, 'schedule');
  assert.equal(decision.reason, 'labeled_event');
  assert.equal(decision.startsAt, '2026-12-07T09:30:00+09:00');
  assert.equal(decision.title, '방문 예약');
  assert.equal(decision.description, '주소: 예시시 중앙대로 606');
  assert.equal(calls.length, 1);
  assert.doesNotMatch(JSON.stringify(calls), /예시 고객님|예시 기관|주차/);

  for (const extra of ['예약이 취소되었습니다.', '예약시간:14시30분', '내일 오후 2시에 방문']) {
    const changed = await interpretCapture(makeLines([...sms.slice(0, -3), extra, ...sms.slice(-3)]), token);
    assert.equal(changed.kind, 'review', extra);
  }
});

test('offline or outdated server uses the installed interpretation, and ID records do not leave the device', async t => {
  const { calls, makeOldServer } = endpoint(t);
  makeOldServer();
  const plain = mail.map(text => ({ text }));
  assert.equal((await interpretCapture(plain, token)).date, `${mailedYear}-12-04`);
  const sensitive = [...plain, { text: '주민등록번호 000000-0000000' }];
  assert.deepEqual(selectCaptureEvidence(sensitive), []);
  await interpretCapture(sensitive, token);
  assert.equal(calls.length, 1);
});

test('interpretation endpoint rejects unauthenticated, malformed and oversized evidence without writing records', async t => {
  endpoint(t, 401);
  const url = 'https://example.invalid/api/capture-interpret';
  const request = (lines, authorization = `Bearer ${token}`) => new Request(url, {
    method: 'POST', headers: { authorization }, body: JSON.stringify({ lines }),
  });
  assert.equal((await handler(request([{ text: '업무 문서' }], ''))).status, 401);
  assert.equal((await handler(request([{ text: '업무 문서' }]))).status, 401);
  assert.equal((await handler(request([{ text: '주민등록번호 000000-0000000' }]))).status, 400);
  assert.equal((await handler(request([{ text: '자료'.repeat(17000) }]))).status, 413);
});

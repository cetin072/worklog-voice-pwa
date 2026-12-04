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

test('chat venue evidence stays selective and produces the same appointment online and on-device', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-04T21:00:00+09:00') });
  const { calls, makeOldServer } = endpoint(t);
  const start = ['2026년 12월 4일 금요일', '김예시', '지금 보낸 파일은 나중에 보세요', '내일 오전 11시'];
  const end = ['거기서 뵙겠습니다', '오후 8:55'];
  const address = '경남 김해시 율하2로 123-4';
  const examples = [
    { rows: [...start, address, '늘봄카페', ...end], title: '늘봄카페 약속', description: '주소: ' + address },
    { rows: [...start, '창원시 마산회원구 3·15대로 606', '장소명: 라르고', ...end], title: '라르고 약속', description: '주소: 창원시 마산회원구 3·15대로 606' },
    { rows: [...start, '율하역 앞에서', ...end], title: '율하역 앞 약속' },
    { rows: [...start, '별빛식당에서 뵙겠습니다 오후 8:55'], title: '별빛식당 약속' },
    { rows: [...start, address, '김예시', '늘봄카페', ...end], placeReview: true },
    { rows: [...start, address, '늘봄 카페', '늘봄카페', ...end], title: '늘봄카페 약속', description: '주소: ' + address },
    { rows: [...start, '늘봄카페', '별빛식당', ...end], placeReview: true },
    { rows: [...start, address, '늘봄카페', '김해시 중앙로 58', '늘봄카페', ...end], placeReview: true },
    { rows: [...start, '늘봄카페', ...end, '장소를 변경할게요'], placeReview: true },
    { rows: [...start, '늘봄카페', ...end, '늘봄카페 말고 별빛식당'], placeReview: true },
    { rows: [...start, '늘봄카페', ...end, '장소와 시간을 변경할게요'], reason: 'changed_or_multiple_conversations' },
    { rows: [...start, '늘봄카페', ...end, '장소 정정', '다음주로 미룰게요'], reason: 'changed_or_multiple_conversations' },
    { rows: [...start.slice(1), '늘봄카페', ...end], reason: 'conversation_date_unknown' },
  ];
  const observed = [];
  for (const item of examples) {
    const decision = await interpretCapture(makeLines(item.rows), token);
    observed.push(decision);
    const description = item.rows.join(' / ');
    if (item.title) {
      assert.equal(decision.kind, 'schedule', description);
      assert.equal(decision.title, item.title);
      assert.equal(decision.startsAt, '2026-12-05T11:00:00+09:00');
      assert.equal(decision.description, item.description || '');
      assert.equal(decision.followUp, decision.description);
    } else {
      assert.equal(decision.kind, 'review', description);
      assert.equal(decision.reason, item.reason || 'ambiguous_chat_place');
      assert.equal(decision.date, '');
      assert.equal(decision.time, '');
      if (item.placeReview) assert.deepEqual(decision.reviewHint, { date: '2026-12-05', time: '11:00' });
      else assert.equal(decision.reviewHint, undefined);
    }
  }
  assert.doesNotMatch(JSON.stringify(calls), /김예시|지금 보낸 파일/);
  assert.match(JSON.stringify(calls[0]), /율하2로 123-4.*늘봄카페/);
  makeOldServer();
  for (const [index, item] of examples.entries()) {
    assert.deepEqual(await interpretCapture(makeLines(item.rows), token), observed[index], item.rows.join(' / '));
  }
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

test('inspection notices use the allowed period end, preserve expiry context and exclude the plate', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-03T02:00:00Z') });
  const { calls } = endpoint(t);
  const rows = ['[예시 공단] 자동차검사 안내', '- 자동차번호: [123가1234]', '- 검사유효기 간만료 일 : 2027.01.11',
    '- 검사가능기간: 2026.10.13~2027.02.', '11', '- 준비물: 보험 가입증명서(전산 조회', '불가 시)'];
  const picked = await interpretCapture(makeLines(rows), token);
  assert.equal(picked.kind, 'task');
  assert.equal(picked.reason, 'inspection_deadline');
  assert.equal(picked.date, '2027-02-11');
  assert.equal(picked.time, '');
  assert.match(picked.description, /만료 2027-01-11/);
  assert.doesNotMatch(JSON.stringify(calls), /123가1234/);
  for (const invalid of [rows.map(row => row.replace('2027.02.', '2026.02.')), [...rows, '검사가능기간: 2026.10.13~2027.03.11']]) {
    assert.equal((await interpretCapture(makeLines(invalid), token)).kind, 'review');
  }
});

test('payment notice schedules a document check and ignores historical and estimated pay dates', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-03T02:00:00Z') });
  endpoint(t);
  const rows = ['123 3일 (목)', '올해 장려금은 기금이 소진되어 1월 중순에 지급될',
    '예정입니다 정확한 날짜는 알 수 없으나 작년 기준으로는 1',
    '월 13일에 지급되었습니다 지급결정통지서는 다음주 월요', '일 이후에 확인 가능하실겁니다', '오전 10:48'];
  const picked = await interpretCapture(makeLines(rows), token);
  assert.equal(picked.kind, 'task');
  assert.equal(picked.reason, 'notice_check_available');
  assert.equal(picked.date, '2026-12-07');
  assert.equal(picked.time, '');
  assert.match(picked.description, /1월 중순 예정/);
  assert.doesNotMatch(JSON.stringify(picked), /01-13|10:48/);
  for (const missing of [rows.slice(1), rows.map(row => row.replace('(목)', '(화)')), [...rows, '정정 안내']]) {
    assert.equal((await interpretCapture(makeLines(missing), token)).kind, 'review');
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

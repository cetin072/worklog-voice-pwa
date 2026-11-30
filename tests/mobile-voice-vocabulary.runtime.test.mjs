import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { buildVoiceVocabulary, suggestVoiceName } = await import('../mobile/src/features/voice/voice-vocabulary.ts');

test('recent corrections take priority, even one historical title contributes, and malformed hints are skipped', () => {
  const { names, hints } = buildVoiceVocabulary(['박하늘', '박하늘', '01012345678'], [
    '도담센터', '3수진 팀장 연락', '윤한결 원장 도담병원 일정', '안내: 01012345678',
  ], ['최별이 팀장 문의']);
  assert.deepEqual(names, ['최별이', '박하늘', '윤한결']);
  assert.deepEqual(hints.slice(0,3), names);
  assert.ok(hints.includes('도담센터'));
  assert.ok(hints.includes('도담병원'));
  assert.ok(!hints.some(hint => /[0-9]/.test(hint)));
});

test('name suggestion changes only the matching name, withholds ties and leaves exact names intact', () => {
  assert.deepEqual(suggestVoiceName('2수진 대표. 도담병원', ['이수진']), { name:'이수진', title:'이수진 대표. 도담병원' });
  assert.equal(suggestVoiceName('2수징 대표. 도담병원', ['이수진', '이수짐']), undefined);
  assert.equal(suggestVoiceName('이수진 대표 도담병원', ['이수진', '이수민']), undefined);
  assert.equal(suggestVoiceName('2수진 대표, 박하늘 팀장', ['이수진', '박하늘']), undefined);
});

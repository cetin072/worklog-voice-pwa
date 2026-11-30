import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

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

test('name-only ERP RPC preserves the source roster authorization under the SQL caller', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create function public.get_employee_management_context() returns jsonb language plpgsql as $$
      begin
        if current_setting('test.roster_allowed', true) is distinct from 'yes' then
          raise insufficient_privilege;
        end if;
        return '{"employees":[
          {"full_name":"정하늘","employment_status":"active","phone":"private"},
          {"full_name":"정하늘","employment_status":"active","employee_id":"internal"},
          {"full_name":"김가람","employment_status":"departed"},
          {"full_name":"백새봄","employment_status":"leave"}
        ]}'::jsonb;
      end; $$;
    `);
    await db.exec(readFileSync(new URL('../supabase/migrations/20261201000500_voice_employee_name_hints.sql', import.meta.url), 'utf8'));
    await db.exec('set role anon');
    await assert.rejects(db.query('select public.get_my_voice_employee_names()'), /permission denied/);
    await db.exec('set role authenticated');
    assert.deepEqual((await db.query('select public.get_my_voice_employee_names() as names')).rows, [{names:[]}]);
    await db.exec("set test.roster_allowed = 'yes'");
    assert.deepEqual((await db.query('select public.get_my_voice_employee_names() as names')).rows, [{names:['정하늘']}]);
  } finally {
    await db.close();
  }
});

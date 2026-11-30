import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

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

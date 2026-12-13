import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const owner = id(1), other = id(2), home = id(3), away = id(4);
const sql = name => readFileSync(`supabase/${name}.sql`, 'utf8').replaceAll('\r\n', '\n')
  .replaceAll('public.', 'worklog.').replaceAll('\nas $\n', () => '\nas $$\n').replaceAll('\n$;', () => '\n$$;');

test('only personal ChatGPT schedule tasks opt in to completion without changing calendar events', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create schema worklog; create schema worklog_private;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table auth.users(id uuid primary key); insert into auth.users values('${owner}'),('${other}');
      grant usage on schema auth,worklog to authenticated,anon,service_role;`);
    await db.exec(sql('schemas/01_data_core_v1'));
    await db.exec(sql('migrations/20260916003054_briefing_status_fast_path'));
    await db.exec(`create table worklog.repeating_work(work_record_id uuid primary key);
      grant select on worklog.repeating_work to authenticated;
      insert into worklog.workspaces(id,name,owner_user_id,created_by_user_id) values
        ('${home}','A','${owner}','${owner}'),('${away}','B','${other}','${other}');
      insert into worklog.workspace_members(workspace_id,user_id,role) values
        ('${home}','${owner}','owner'),('${home}','${other}','member'),('${away}','${other}','owner');`);
    for (const migration of ['20261117112533_personal_work_folders', '20261117162554_work_overview',
      '20261201083000_worklog_chatgpt_task_creator', '20261213090000_linked_chatgpt_work_overview']) {
      await db.exec(sql('migrations/' + migration));
    }

    const linked = { source: 'chatgpt', actionEngine: { kind: 'schedule' } };
    const cases = [
      { links: 2 }, { kind: 'task', metadata: { source: 'chatgpt' } },
      { metadata: { source: 'voice' } }, { kind: 'note' }, { author: other }, { assignee: other },
      { scheduleStatus: 'cancelled' }, { status: 'cancelled' }, { links: 0 }, { repeating: true },
      { scheduleOwner: other }, { author: null }, { scheduleWorkspace: away },
      { kind: 'task', links: 0, metadata: {} }, { kind: 'note', links: 0, metadata: {} },
      { kind: 'task', links: 0, metadata: { source: 'chatgpt' } },
      { kind: 'task', scheduleStatus: 'cancelled', metadata: { source: 'chatgpt' } },
      { kind: 'task', scheduleStatus: 'completed', metadata: { source: 'chatgpt' } },
      { kind: 'note', scheduleStatus: 'cancelled', metadata: { source: 'chatgpt' } },
    ];
    for (const [index, item] of cases.entries()) {
      const record = id(100 + index);
      await db.query(`insert into worklog.work_records(id,workspace_id,created_by_user_id,assigned_user_id,
          title,original_text,journal_date,action_kind,status,metadata)
        values($1,$2,$3,$4,'확인','원문 보존','2026-12-13',$5,$6,$7)`,
      [record, home, 'author' in item ? item.author : owner, item.assignee ?? null, item.kind ?? null,
        item.status ?? 'in_progress', JSON.stringify(item.metadata ?? linked)]);
      if (item.repeating) await db.query('insert into worklog.repeating_work values ($1)', [record]);
      for (let n = 0; n < (item.links ?? 1); n++) {
        await db.query(`insert into worklog.schedules(workspace_id,created_by_user_id,title,starts_at,status,metadata)
          values($1,$2,'일정','2030-01-02T12:00:00+09:00',$3,jsonb_build_object('workRecordId',$4::text))`,
        [item.scheduleWorkspace ?? home, item.scheduleOwner ?? owner, item.scheduleStatus ?? 'confirmed', record]);
      }
    }

    const login = user => db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${user}',false)`);
    const overview = async (section, rpc = 'get_my_work_overview_v2') =>
      (await db.query(`select worklog.${rpc}(true,null,$1,0) as result`, [section])).rows[0].result;
    const status = async (record, value) =>
      (await db.query('select * from worklog.update_my_work_record_status($1,$2)', [record, value])).rows;
    const events = async () => (await db.query('select * from worklog.schedules order by id')).rows;

    await db.exec('set role anon');
    await assert.rejects(overview('tasks'), { code: '42501' });
    await login(other);
    assert.equal((await overview('tasks')).total_count, 0);
    assert.deepEqual(await status(id(100), 'completed'), []);
    await login(owner);
    const before = await events();
    const legacy = await overview('tasks', 'get_my_work_overview');
    assert.deepEqual(legacy.records.map(r => r.id).sort(), [id(113), id(115), id(116)]);
    const tasks = await overview('tasks');
    assert.equal(tasks.all_tasks, 5);
    assert.equal(tasks.unclassified_tasks, 5);
    assert.deepEqual(tasks.records.map(r => [r.id, r.has_linked_schedule]).sort(), [
      [id(100), true], [id(101), true], [id(113), false], [id(115), false], [id(116), false],
    ]);
    assert.deepEqual((await overview('notes')).records.map(r => r.id).sort(), [id(114), id(118)]);
    for (const record of [id(100), id(101)]) {
      assert.deepEqual(await status(record, 'completed'), [{ record_id: record, status_value: 'completed' }]);
      assert.equal((await overview('tasks')).all_tasks, 4);
      const completed = (await overview('completed')).records;
      assert.equal(completed.length, 1);
      assert.equal(completed[0].id, record);
      assert.ok(completed[0].has_linked_schedule && completed[0].completed_at);
      assert.equal(completed[0].original_text, '원문 보존');
      assert.deepEqual(await events(), before);
      assert.deepEqual(await status(record, 'in_progress'), [{ record_id: record, status_value: 'in_progress' }]);
      assert.equal((await overview('completed')).total_count, 0);
      assert.deepEqual((await overview('tasks')).records, tasks.records);
      assert.deepEqual(await events(), before);
    }
  } finally { await db.close(); }
});

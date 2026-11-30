import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [company, google, newUser, blocked, unconfirmed, anotherAuthor] = [1, 2, 3, 4, 5, 6].map(id);
const sql = path => readFile(new URL('../supabase/' + path, import.meta.url), 'utf8');

test('confirmed personal signup and the individual report alias preserve account boundaries', async () => {
  const db = new PGlite({ extensions: { pg_trgm } });
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean not null default false, banned_until timestamptz);
      create table auth.identities(user_id uuid references auth.users, provider text, identity_data jsonb);
      create function auth.uid() returns uuid language sql stable as
        $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated;
      create table public.profiles(id uuid primary key references auth.users(id), account_status text, display_name text);
      create table public.roles(id int primary key, code text, active boolean);
      create table public.profile_roles(profile_id uuid, role_id int, revoked_at timestamptz);
      create table public.role_simulation_modes(profile_id uuid, expires_at timestamptz);
      create extension pg_trgm;
    `);
    for (const file of ['unified-worklog-catalog.sql', 'unified-worklog-rpcs.sql']) {
      await db.exec(await sql('rehearsal/' + file));
    }
    await db.exec(`
      create schema daily_work_private;
      create table daily_work_private.reports(
        id bigint generated always as identity, author_id uuid, author_name text, work_date date,
        morning boolean, afternoon boolean, work_done text, staff_notes text, other_notes text,
        revision int default 1, updated_at timestamptz default now(), imported_schedule_ids uuid[] default '{}',
        unique(author_id,work_date));
      create function daily_work_private.schedule_candidates(p_date date)
      returns table(id uuid,title text,starts_at timestamptz,updated_at timestamptz)
      language sql stable as $$select null::uuid, ''::text, now(), now() where false$$;
    `);
    await db.exec(await sql('migrations/20261130035000_worklog_personal_onboarding.sql'));
    await db.exec(await sql('migrations/20261130035100_daily_report_login_alias.sql'));
    await db.exec(`
      grant usage on schema daily_work_private to authenticated;
      grant execute on function daily_work_private.report_access(), daily_work_private.search_reports(date,date,text,integer),
        daily_work_private.save_with_schedules(date,boolean,boolean,text,text,text,integer,jsonb) to authenticated;
    `);
    for (const [person, status, name] of [
      [company, 'active', '기존 작성자'], [google, 'pending', 'Google 별명'],
      [newUser, 'pending', '업무수첩 가입자'], [blocked, 'suspended', '차단 계정'],
      [unconfirmed, 'pending', '미인증'], [anotherAuthor, 'active', '다른 작성자'],
    ]) {
      await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,$3)', [person, person + '@example.test', person === unconfirmed ? null : new Date()]);
      await db.query('insert into public.profiles values($1,$2,$3)', [person,status,name]);
    }
    await db.exec("insert into public.roles values(1,'promotion_lead',true),(2,'operations_manager',true)");
    await db.query('insert into public.profile_roles values($1,1,null),($2,1,null)', [company, anotherAuthor]);
    await db.query("insert into auth.identities values($1,'google',jsonb_build_object('email',$2::text))", [google,google + '@example.test']);
    await db.query('insert into daily_work_private.report_login_aliases values($1,$2)', [google,company]);

    const login = async user => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    };
    const bootstrap = async () => (await db.query('select * from worklog.bootstrap_personal_workspace()')).rows[0].workspace_id;
    const access = async () => (await db.query('select daily_work_private.report_access() as value')).rows[0].value;
    const reports = async () => (await db.query("select daily_work_private.search_reports(null,null,'',0) as value")).rows[0].value;
    const save = async (text, revision) => (await db.query("select daily_work_private.save_with_schedules('2099-11-30',true,false,$1,'','',$2,'[]') as value",[text,revision])).rows[0].value;

    await login(newUser);
    const personal = await bootstrap();
    assert.equal(await bootstrap(), personal);
    assert.equal((await db.query('select * from worklog.get_my_briefing_source()')).rows.length, 1);
    await assert.rejects(access(), /DAILY_WORK_FORBIDDEN/);
    await assert.rejects(db.query('select * from daily_work_private.report_login_aliases'), /permission denied/);
    for (const user of [unconfirmed,blocked]) {
      await login(user);
      await assert.rejects(bootstrap(), /WORKLOG_ACCESS_NOT_PROVISIONED/);
    }

    await login(company);
    const first = await save('사내 계정에서 작성',0);
    await login(anotherAuthor);
    await save('다른 작성자의 일지',0);
    await login(google);
    assert.notEqual(await bootstrap(), personal);
    assert.deepEqual(await access(), { author_name:'기존 작성자',can_read_all:false });
    assert.deepEqual((await reports()).map(row => [row.id,row.can_edit]), [[first.id,true]]);
    const changed = await save('Google 계정으로 수정',first.revision);
    assert.equal(changed.id,first.id);
    await login(company);
    assert.equal((await reports())[0].work_done,'Google 계정으로 수정');

    await db.exec('reset role');
    await db.query('insert into public.profile_roles values($1,2,null)', [company]);
    await login(google);
    assert.equal((await access()).can_read_all,false);
    await db.exec('reset role');
    await db.query('update public.profile_roles set revoked_at=now() where profile_id=$1',[company]);
    await login(google);
    await assert.rejects(access(), /DAILY_WORK_FORBIDDEN/);
    assert.ok(await bootstrap());
  } finally {
    await db.close();
  }
});

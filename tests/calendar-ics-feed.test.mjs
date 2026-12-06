import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createCalendarFeedHandler, renderCalendar } from '../netlify/shared/calendar/ics-feed.mjs';

const migration = new URL('../supabase/migrations/20261206065056_calendar_ics_feed.sql', import.meta.url);
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const personal = '33333333-3333-4333-8333-333333333333';
const shared = '44444444-4444-4444-8444-444444444444';
const oldToken = 'a'.repeat(64);
const newToken = 'b'.repeat(64);

test('calendar bearer reads only its owner’s three personal events; rotation and revocation invalidate it', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema worklog; create schema worklog_private;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated;
      create table public.profiles (id uuid primary key, account_status text);
      create table worklog.workspaces (id uuid, kind text, owner_user_id uuid, metadata jsonb);
      create table worklog.workspace_members (workspace_id uuid, user_id uuid, role text);
      create table worklog.schedules (id uuid default gen_random_uuid(), workspace_id uuid, created_by_user_id uuid,
        title text, starts_at timestamptz, ends_at timestamptz, all_day boolean default false,
        description text, location text, updated_at timestamptz default now(), status text default 'confirmed');
      create table worklog.work_records (id uuid, workspace_id uuid, created_by_user_id uuid, status text);
      create table worklog.repeating_work (work_record_id uuid, user_id uuid, version integer, state jsonb);
      create function worklog_private.is_workspace_owner(uuid) returns boolean language sql stable as
        $$select exists(select 1 from worklog.workspaces where id=$1 and owner_user_id=auth.uid())$$;
      insert into auth.users values ('${owner}'), ('${other}');
      insert into public.profiles values ('${owner}','active'), ('${other}','active');
      insert into worklog.workspaces values ('${personal}','personal','${owner}','{}'), ('${shared}','company','${owner}','{}');
      insert into worklog.schedules (workspace_id,created_by_user_id,title,starts_at,ends_at,status)
        values ('${personal}','${owner}','업무 미팅',now(),now()+interval '1h','confirmed'),
        ('${personal}','${owner}','현장 점검',now(),now()+interval '1h','confirmed'),
        ('${personal}','${owner}','월간 검토',now(),now()+interval '1h','tentative'),
        ('${personal}','${other}','다른 사람',now(),null,'confirmed'),
        ('${shared}','${owner}','회사 공유',now(),null,'confirmed'),
        ('${personal}','${owner}','취소된 일정',now(),null,'cancelled');
    `);
    await db.exec(await readFile(migration, 'utf8'));
    const rotate = async token => {
      await db.exec(`set role authenticated; set "request.jwt.claim.sub" = '${owner}'`);
      await db.query("select public.rotate_my_worklog_calendar_feed(case when $1::text is null then null else encode(sha256(convert_to($1,'UTF8')),'hex') end)", [token]);
      await db.exec('reset role; reset "request.jwt.claim.sub"');
    };
    const handler = createCalendarFeedHandler({ env: () => 'https://example.test', fetchImpl: async (_url, init) => {
      assert.equal(init.headers.Authorization, undefined);
      await db.exec('set role anon');
      try {
        return Response.json((await db.query('select public.read_worklog_calendar_feed($1) as feed', [JSON.parse(init.body).p_token])).rows[0].feed);
      } finally { await db.exec('reset role'); }
    } });
    const get = token => handler(new Request('https://example.test/api/calendar.ics?token=' + token));
    assert.equal((await get(oldToken)).status, 401);
    await rotate(oldToken);
    const response = await get(oldToken);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/calendar/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const ics = await response.text();
    assert.equal(ics.match(/BEGIN:VEVENT/g).length, 3);
    assert.doesNotMatch(ics, /다른 사람|회사 공유|취소된 일정/);
    assert.equal((await handler(new Request('https://example.test/api/calendar.ics?token=' + oldToken, { method: 'POST' }))).status, 405);
    await db.exec(`set role anon; set "request.jwt.claim.sub" = '${owner}'`);
    await assert.rejects(db.query('select public.rotate_my_worklog_calendar_feed(null)'), /permission denied/);
    await db.exec('reset role; reset "request.jwt.claim.sub"');
    await rotate(newToken);
    assert.equal((await get(oldToken)).status, 401);
    assert.equal((await get(newToken)).status, 200);
    await rotate(null);
    assert.equal((await get(newToken)).status, 401);
  } finally { await db.close(); }
});

test('Seoul dates, all-day end, last-day recurrence and text escaping survive serialization', () => {
  const args = {from:'2027-01-01',through:'2027-03-31',
    schedules:[{id:'a',title:'종일',starts_at:'2027-01-01T15:00:00Z',ends_at:null,all_day:true, description:'한'.repeat(100)+'\r\nRRULE:invalid;,\\'}],
    repeats:[{workRecordId:'b', state:{pauses:[],endedOn:null,occurrences:{},
      revisions:[{from:'2027-01-31',version:1,title:'월말',time:'09:00',rule:{kind:'monthly',anchor:'2027-01-31',interval:1,weekdays:[],unit:'day'}}]}}]};
  const ics = renderCalendar(args);
  assert.match(ics,/DTSTART;VALUE=DATE:20270102\r\nDTEND;VALUE=DATE:20270103/);
  assert.match(ics,/DTSTART;TZID=Asia\/Seoul:20270131T090000/);
  assert.match(ics,/RRULE:FREQ=MONTHLY;INTERVAL=1;COUNT=3;BYMONTHDAY=31,-1;BYSETPOS=1/);
  assert.ok(ics.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.match(ics.replace(/\r\n /g,''), /\\nRRULE:invalid\\;\\,\\\\/);
  args.repeats[0].state.pauses.push({from:'2027-02-01',to:'2027-03-01'});
  const withPause = renderCalendar(args);
  assert.doesNotMatch(withPause,/^RRULE:/m);
  assert.equal(withPause.match(/BEGIN:VEVENT/g).length,3);
});

-- One revocable credential per owner. Only its SHA-256 digest is stored.
create table worklog_private.calendar_feed_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$')
);
alter table worklog_private.calendar_feed_tokens enable row level security;
revoke all on worklog_private.calendar_feed_tokens from public, anon, authenticated;

create function public.rotate_my_worklog_calendar_feed(p_token_hash text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null then raise sqlstate '42501'; end if;
  if p_token_hash is null then
    delete from worklog_private.calendar_feed_tokens where user_id = actor;
    return;
  end if;
  if p_token_hash !~ '^[a-f0-9]{64}$' then raise sqlstate '22023'; end if;
  if not exists (
    select 1 from worklog.workspaces w where w.kind = 'personal' and w.owner_user_id = actor
      and worklog_private.is_workspace_owner(w.id)
  ) then raise sqlstate '42501'; end if;
  insert into worklog_private.calendar_feed_tokens (user_id, token_hash) values (actor, p_token_hash)
  on conflict (user_id) do update set token_hash = excluded.token_hash;
end $$;
revoke all on function public.rotate_my_worklog_calendar_feed(text) from public, anon, authenticated;
grant execute on function public.rotate_my_worklog_calendar_feed(text) to authenticated;

-- The feed bearer authorizes only this bounded SELECT. It conveys no Auth role.
create function public.read_worklog_calendar_feed(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid;
  day date := (now() at time zone 'Asia/Seoul')::date;
  from_day date := day - 30;
  to_day date := day + 335;
  schedules jsonb;
  repeats jsonb;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
  select t.user_id into actor from worklog_private.calendar_feed_tokens t
    where t.token_hash = encode(sha256(convert_to(p_token,'UTF8')), 'hex');
  if not found then return null; end if;
  if not exists (select 1 from public.profiles p where p.id = actor
    and p.account_status in ('active', 'pending')) then return null; end if;

  select coalesce(jsonb_agg(to_jsonb(s) order by s.starts_at, s.id), '[]'::jsonb) into schedules from (
    select s.id, s.title, s.starts_at, s.ends_at, s.all_day, s.description, s.location, s.updated_at, s.status
    from worklog.schedules s join worklog.workspaces w on w.id = s.workspace_id
    join public.profiles p on p.id = actor
    where w.kind = 'personal' and w.owner_user_id = actor and s.created_by_user_id = actor
      and (p.account_status = 'active' or (p.account_status = 'pending'
        and w.metadata @> '{"worklog_standalone_access":true}'::jsonb
        and exists (select 1 from worklog.workspace_members m
          where m.workspace_id = w.id and m.user_id = actor and m.role = 'owner')))
      and s.status in ('confirmed', 'tentative')
      and s.starts_at < ((to_day + 1)::timestamp at time zone 'Asia/Seoul')
      and (s.starts_at >= (from_day::timestamp at time zone 'Asia/Seoul')
        or s.ends_at > (from_day::timestamp at time zone 'Asia/Seoul'))
    order by s.starts_at, s.id limit 5001
  ) s;
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into repeats from (
    select r.work_record_id as "workRecordId", r.version, r.state
    from worklog.repeating_work r
    join worklog.work_records wr on wr.id = r.work_record_id
    join worklog.workspaces w on w.id = wr.workspace_id
    join public.profiles p on p.id = actor
    where w.kind = 'personal' and w.owner_user_id = actor and r.user_id = actor
      and wr.created_by_user_id = actor and wr.status <> 'cancelled'
      and (p.account_status = 'active' or (p.account_status = 'pending'
        and w.metadata @> '{"worklog_standalone_access":true}'::jsonb
        and exists (select 1 from worklog.workspace_members m
          where m.workspace_id = w.id and m.user_id = actor and m.role = 'owner')))
    order by r.work_record_id limit 501
  ) r;
  return jsonb_build_object('from', from_day, 'through', to_day, 'schedules', schedules, 'repeats', repeats);
end $$;
revoke all on function public.read_worklog_calendar_feed(text) from public, anon, authenticated;
grant execute on function public.read_worklog_calendar_feed(text) to anon, authenticated;

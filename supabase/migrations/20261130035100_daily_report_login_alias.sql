-- Optional login aliases for daily work reports only. ERP identity and roles are untouched.
create table daily_work_private.report_login_aliases (
  login_user_id uuid primary key references auth.users(id) on delete cascade,
  report_user_id uuid not null references public.profiles(id) on delete cascade,
  check (login_user_id <> report_user_id)
);
alter table daily_work_private.report_login_aliases enable row level security;
revoke all on daily_work_private.report_login_aliases from public, anon, authenticated;

create function daily_work_private.report_actor()
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((
    select a.report_user_id
    from daily_work_private.report_login_aliases a
    join public.profiles p on p.id = a.login_user_id
    join auth.users u on u.id = a.login_user_id
    where a.login_user_id = auth.uid()
      and p.account_status in ('active', 'pending')
      and not u.is_anonymous and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
      and exists (
        select 1 from auth.identities i
        where i.user_id = u.id and i.provider = 'google'
          and lower(i.identity_data->>'email') = lower(u.email)
      )
  ), auth.uid());
$$;

revoke all on function daily_work_private.report_actor() from public, anon, authenticated;

create or replace function daily_work_private.access()
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  actor uuid := daily_work_private.report_actor();
  eligible constant text[] := array['department_lead','promotion_lead','operations_manager','ceo'];
  oversight constant text[] := array['operations_manager','ceo'];
  assigned text[];
begin
  if caller is null
    or not exists (select 1 from public.profiles p where p.id=actor and p.account_status='active')
    or exists (select 1 from public.role_simulation_modes m where m.profile_id in (caller,actor) and m.expires_at > now())
  then raise exception 'DAILY_WORK_FORBIDDEN' using errcode='42501'; end if;

  select coalesce(array_agg(r.code),array[]::text[]) into assigned
  from public.profile_roles pr join public.roles r on r.id=pr.role_id
  where pr.profile_id=actor and pr.revoked_at is null and r.active;
  if not (assigned && eligible)
  then raise exception 'DAILY_WORK_FORBIDDEN' using errcode='42501'; end if;

  -- The secondary login can only use the canonical author's own daily reports.
  return caller=actor and assigned && oversight;
end;
$$;

-- Report authorship follows the alias. Schedule access remains scoped to the signed-in user's own calendar.
CREATE OR REPLACE FUNCTION daily_work_private.available_schedules(p_date date)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(to_jsonb(s) order by s.starts_at,s.id),'[]'::jsonb)
  from daily_work_private.schedule_candidates(p_date) s
  where not exists (
    select 1 from daily_work_private.reports j
    where j.author_id=daily_work_private.report_actor() and j.work_date=p_date and s.id=any(j.imported_schedule_ids)
  )
$function$;

CREATE OR REPLACE FUNCTION daily_work_private.report_access()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'can_read_all',daily_work_private.access(),
    'author_name',coalesce((select nullif(btrim(p.display_name),'') from public.profiles p where p.id=daily_work_private.report_actor()),'이름 미등록')
  )
$function$;

CREATE OR REPLACE FUNCTION daily_work_private.save_report(p_date date, p_morning boolean, p_afternoon boolean, p_work text, p_staff text, p_other text, p_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid:=daily_work_private.report_actor();
  name text;
  saved_report daily_work_private.reports%rowtype;
begin
  perform daily_work_private.access();
  if p_date is null or p_date<date '2000-01-01' or p_date>date '2100-12-31'
    or p_morning is null or p_afternoon is null or not (p_morning or p_afternoon)
    or p_revision is null or p_revision<0
    or p_work is null or length(btrim(p_work)) not between 1 and 8000
    or length(coalesce(p_staff,''))>8000 or length(coalesce(p_other,''))>8000
  then raise exception 'DAILY_WORK_INVALID' using errcode='22023'; end if;
  select coalesce(nullif(btrim(p.display_name),''),'이름 미등록') into name from public.profiles p where p.id=actor;
  if p_revision=0 then
    insert into daily_work_private.reports(author_id,author_name,work_date,morning,afternoon,work_done,staff_notes,other_notes)
    values(actor,name,p_date,p_morning,p_afternoon,btrim(p_work),coalesce(p_staff,''),coalesce(p_other,''))
    on conflict(author_id,work_date) do nothing returning * into saved_report;
  else
    update daily_work_private.reports j set
      morning=p_morning,afternoon=p_afternoon,work_done=btrim(p_work),staff_notes=coalesce(p_staff,''),
      other_notes=coalesce(p_other,''),revision=j.revision+1,updated_at=now()
    where j.author_id=actor and j.work_date=p_date and j.revision=p_revision returning * into saved_report;
  end if;
  if saved_report.id is null then raise exception 'DAILY_WORK_CONFLICT' using errcode='40001'; end if;
  return (to_jsonb(saved_report)-'author_id') || jsonb_build_object('can_edit',true);
end $function$;

CREATE OR REPLACE FUNCTION daily_work_private.save_with_schedules(p_date date, p_morning boolean, p_afternoon boolean, p_work text, p_staff text, p_other text, p_revision integer, p_schedules jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid:=daily_work_private.report_actor();
  existing daily_work_private.reports%rowtype;
  added_ids uuid[];
  expected_count integer;
  appended text;
  saved jsonb;
begin
  perform daily_work_private.access();
  if jsonb_typeof(p_schedules) is distinct from 'array' then
    raise exception 'DAILY_WORK_INVALID' using errcode='22023';
  end if;
  if jsonb_array_length(p_schedules)>100 then
    raise exception 'DAILY_WORK_INVALID' using errcode='22023';
  end if;
  if p_schedules='[]'::jsonb then
    return daily_work_private.save_report(p_date,p_morning,p_afternoon,p_work,p_staff,p_other,p_revision)-'imported_schedule_ids';
  end if;

  select * into existing from daily_work_private.reports j
  where j.author_id=actor and j.work_date=p_date for update;
  if p_revision is distinct from coalesce(existing.revision,0) then
    raise exception 'DAILY_WORK_CONFLICT' using errcode='40001';
  end if;

  with requested as (
    select distinct item.id,item.updated_at
    from jsonb_to_recordset(p_schedules) item(id uuid,updated_at timestamptz)
    where not coalesce(item.id=any(existing.imported_schedule_ids),false)
  )
  select (select count(*) from requested),
    array_agg(s.id order by s.starts_at,s.id),
    string_agg('- '||s.title,E'\n' order by s.starts_at,s.id)
  into expected_count,added_ids,appended
  from requested r join daily_work_private.schedule_candidates(p_date) s
    on s.id=r.id and s.updated_at=r.updated_at;
  if expected_count<>coalesce(cardinality(added_ids),0) then
    raise exception 'DAILY_WORK_SCHEDULE_CHANGED' using errcode='22023';
  end if;

  saved:=daily_work_private.save_report(p_date,p_morning,p_afternoon,
    concat_ws(E'\n',nullif(btrim(coalesce(p_work,'')),''),appended),
    p_staff,p_other,p_revision);
  if added_ids is not null then
    update daily_work_private.reports j set imported_schedule_ids=j.imported_schedule_ids||added_ids
    where j.author_id=actor and j.work_date=p_date;
  end if;
  return saved-'imported_schedule_ids';
end $function$;

CREATE OR REPLACE FUNCTION daily_work_private.search_reports(p_from date, p_to date, p_query text, p_page integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid:=daily_work_private.report_actor();
  can_oversee boolean:=daily_work_private.access();
  term text:=lower(btrim(coalesce(p_query,'')));
  result jsonb;
begin
  if length(term)>120 or p_page is null or p_page not between 0 and 1000 or p_from>p_to
  then raise exception 'DAILY_WORK_INVALID' using errcode='22023'; end if;
  select coalesce(jsonb_agg(to_jsonb(r)-'author_id'-'imported_schedule_ids'
            || jsonb_build_object('can_edit',r.author_id=actor)
            order by r.work_date desc,r.id desc),'[]'::jsonb) into result
  from (
    select j.* from daily_work_private.reports j
    where (can_oversee or j.author_id=actor)
      and (p_from is null or j.work_date>=p_from) and (p_to is null or j.work_date<=p_to)
      and (term='' or strpos(lower(concat_ws(' ',j.author_name,j.work_done,j.staff_notes,j.other_notes)),term)>0)
    order by j.work_date desc,j.id desc limit 51 offset p_page*50
  ) r;
  return result;
end $function$;

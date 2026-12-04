-- Extend the existing recurrence RPCs in place. Stored rules and their history need no rewrite.
create or replace function worklog.validate_repeat_revision(r jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare d date; n integer; w jsonb;
begin
  d := (r->'rule'->>'anchor')::date; n := (r->'rule'->>'interval')::integer;
  if jsonb_typeof(r->'title') is distinct from 'string' or (r->>'time' is not null and jsonb_typeof(r->'time') is distinct from 'string') or d is null or d < date '1900-01-01' or d > date '2199-12-31' or n is null or n not between 1 and 365
    or coalesce(r->'rule'->>'kind','') not in ('daily','weekly','monthly','monthly-weekday','yearly','after-completion')
    or coalesce(r->'rule'->>'unit','') not in ('day','week')
    or coalesce(jsonb_typeof(r->'rule'->'weekdays'),'') <> 'array'
    or coalesce(char_length(btrim(r->>'title')),0) not between 1 and 300
    or coalesce(r->>'time','') !~ '^$|^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
  for w in select * from jsonb_array_elements(r->'rule'->'weekdays') loop
    if (w#>>'{}')::integer not between 1 and 7 then return false; end if;
  end loop;
  if r->'rule'->>'kind' = 'monthly-weekday' then
    return jsonb_array_length(r->'rule'->'weekdays') = 1
      and jsonb_typeof(r->'rule'->'weekdays'->0) = 'number'
      and jsonb_typeof(r->'rule'->'ordinal') is not distinct from 'number'
      and (r->'rule'->>'ordinal')::integer between 1 and 5;
  end if;
  return r->'rule'->>'kind' <> 'weekly' or jsonb_array_length(r->'rule'->'weekdays') > 0;
exception when others then return false;
end $$;
revoke all on function worklog.validate_repeat_revision(jsonb) from public,anon;
grant execute on function worklog.validate_repeat_revision(jsonb) to authenticated;

-- Reconstruct the logical date to reject invented/moved occurrence identifiers.
create or replace function worklog.repeat_occurrence_date(s jsonb,k text) returns date
language plpgsql stable security invoker set search_path='' as $$
declare r jsonb; rule jsonb; d date; a date; n integer; step integer; i integer; previous jsonb; week_no integer; pause jsonb;
begin
  select value into r from jsonb_array_elements(s->'revisions') where 'v'||(value->>'version')=split_part(k,':',1);
  if r is null then return null; end if;
  rule:=r->'rule'; a:=(rule->>'anchor')::date; step:=(rule->>'interval')::integer;
  if rule->>'kind'='after-completion' then
    if split_part(k,':',2) !~ '^i[0-9]+$' then return null; end if;
    n:=substring(k from ':i([0-9]+)$')::integer;
    if n>(select count(*) from jsonb_object_keys(s->'occurrences')) then return null; end if;
    d:=a;
    if n>0 then for i in 0..n-1 loop
      previous:=s->'occurrences'->(split_part(k,':',1)||':i'||i);
      if previous->>'status'='completed' then d:=(previous->>'completedOn')::date + step * case when rule->>'unit'='week' then 7 else 1 end;
      elsif previous->>'status'='skipped' then d:=(previous->>'nextDate')::date;
      else return null; end if;
      if d is null then return null; end if;
    end loop; end if;
  else
    d:=split_part(k,':',2)::date;
    if d<a then return null; end if;
    if rule->>'kind'='daily' and (d-a)%step<>0 then return null;
    elsif rule->>'kind'='weekly' then
      week_no:=floor((d-(a-(extract(isodow from a)::integer-1)))::numeric/7)::integer;
      if week_no%step<>0 or not (rule->'weekdays' @> jsonb_build_array(extract(isodow from d)::integer)) then return null; end if;
    elsif rule->>'kind'='monthly-weekday' then
      if ((extract(year from d)::integer-extract(year from a)::integer)*12+extract(month from d)::integer-extract(month from a)::integer)%step<>0
        or (rule->>'ordinal')::integer is distinct from ((extract(day from d)::integer-1)/7+1)
        or not (rule->'weekdays' @> jsonb_build_array(extract(isodow from d)::integer)) then return null; end if;
    elsif rule->>'kind' in ('monthly','yearly') then
      if (rule->>'kind'='monthly' and ((extract(year from d)::integer-extract(year from a)::integer)*12+extract(month from d)::integer-extract(month from a)::integer)%step<>0)
        or (rule->>'kind'='yearly' and ((extract(year from d)::integer-extract(year from a)::integer)%step<>0 or extract(month from d)<>extract(month from a)))
        or extract(day from d)<>least(extract(day from a),extract(day from (date_trunc('month',d)+interval '1 month - 1 day'))) then return null; end if;
    end if;
  end if;
  if rule->>'kind'='after-completion' then
    for pause in select * from jsonb_array_elements(s->'pauses') loop
      if pause->>'to' is not null and d>=(pause->>'from')::date and d<(pause->>'to')::date then d:=(pause->>'to')::date; end if;
    end loop;
  end if;
  if d<(r->>'from')::date or exists(select 1 from jsonb_array_elements(s->'revisions') v where (v->>'version')::integer>(r->>'version')::integer and (v->>'from')::date<=d) then return null; end if;
  return d;
exception when others then return null;
end $$;
revoke all on function worklog.repeat_occurrence_date(jsonb,text) from public,anon;
grant execute on function worklog.repeat_occurrence_date(jsonb,text) to authenticated;

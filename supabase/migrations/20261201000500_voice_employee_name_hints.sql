-- Project the existing ERP roster under the caller's original authorization.
create function public.get_my_voice_employee_names()
returns text[]
language plpgsql stable security invoker set search_path = ''
as $$
declare
  roster jsonb;
begin
  roster := public.get_employee_management_context()->'employees';
  if jsonb_typeof(roster) is distinct from 'array' then
    return array[]::text[];
  end if;
  return array(
    select distinct btrim(employee->>'full_name')
    from jsonb_array_elements(roster) employee
    where employee->>'employment_status' = 'active'
      and char_length(btrim(employee->>'full_name')) between 2 and 48
    order by btrim(employee->>'full_name')
    limit 240
  );
exception when insufficient_privilege then
  return array[]::text[];
end;
$$;
revoke all on function public.get_my_voice_employee_names() from public, anon;
grant execute on function public.get_my_voice_employee_names() to authenticated;

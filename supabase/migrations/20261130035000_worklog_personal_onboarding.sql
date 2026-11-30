-- Preserve the deployed isolation: pending accounts can only use explicitly marked personal spaces.
CREATE OR REPLACE FUNCTION worklog_private.can_access_workspace(p_workspace_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from worklog.workspaces w
    join public.profiles p on p.id = auth.uid()
    where w.id = p_workspace_id
      and (
        (p.account_status = 'active' and (
          w.owner_user_id = p.id or exists (
            select 1 from worklog.workspace_members m
            where m.workspace_id = w.id and m.user_id = p.id
          )
        ))
        or (p.account_status = 'pending' and w.kind = 'personal'
          and w.owner_user_id = p.id
          and w.metadata @> '{"worklog_standalone_access":true}'::jsonb
          and exists (
            select 1 from worklog.workspace_members m
            where m.workspace_id = w.id and m.user_id = p.id and m.role = 'owner'
          )
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION worklog_private.is_workspace_owner(p_workspace_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from worklog.workspaces w
    where w.id = p_workspace_id and w.owner_user_id = auth.uid()
      and worklog_private.can_access_workspace(w.id)
  );
$function$;

-- Provision a verified account's personal workspace on its first Worklog request.
create or replace function worklog_private.ensure_current_user_personal_workspace()
returns table(workspace_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  account_id uuid := auth.uid();
  account_state text;
  personal_id uuid;
begin
  if account_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;

  select p.account_status into account_state
  from public.profiles p join auth.users u on u.id=p.id
  where p.id=account_id and p.account_status in ('active', 'pending')
    and u.email_confirmed_at is not null and not u.is_anonymous
    and (u.banned_until is null or u.banned_until <= now());
  if not found then raise exception 'WORKLOG_ACCESS_NOT_PROVISIONED'; end if;

  select w.id into personal_id from worklog.workspaces w
  where w.owner_user_id=account_id and w.kind='personal';
  if personal_id is null then
    insert into worklog.workspaces(name,kind,owner_user_id,created_by_user_id,metadata)
    values('개인 업무공간','personal',account_id,account_id,'{"worklog_standalone_access":true}'::jsonb)
    on conflict(owner_user_id) where kind='personal' do nothing
    returning id into personal_id;
    if found then
      insert into worklog.workspace_members(workspace_id,user_id,role) values(personal_id,account_id,'owner');
    end if;
  end if;

  return query
    select w.id from worklog.workspaces w join worklog.workspace_members m
      on m.workspace_id=w.id and m.user_id=account_id and m.role='owner'
    where w.kind='personal' and w.owner_user_id=account_id and worklog_private.is_workspace_owner(w.id);
  if not found then raise exception 'WORKLOG_ACCESS_NOT_PROVISIONED'; end if;
end;
$$;

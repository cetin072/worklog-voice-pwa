-- The external ChatGPT task writer can omit the creator. Personal workspaces
-- already identify the owner. Restore that invariant without relaxing RLS.
create function worklog_private.assign_chatgpt_task_creator()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  select w.owner_user_id into new.created_by_user_id
  from worklog.workspaces w
  where w.id = new.workspace_id
    and w.kind = 'personal'
    and (new.assigned_user_id is null or new.assigned_user_id = w.owner_user_id);
  return new;
end;
$$;

revoke all on function worklog_private.assign_chatgpt_task_creator() from public, anon, authenticated;

create trigger work_records_assign_chatgpt_task_creator
before insert on worklog.work_records
for each row
when (new.created_by_user_id is null and new.action_kind = 'task' and new.metadata->>'source' = 'chatgpt')
execute function worklog_private.assign_chatgpt_task_creator();

-- Backfill confirmed source and ownership only. Task status and content stay intact.
update worklog.work_records r
set created_by_user_id = w.owner_user_id
from worklog.workspaces w
where w.id = r.workspace_id
  and w.kind = 'personal'
  and r.created_by_user_id is null
  and r.action_kind = 'task'
  and r.metadata->>'source' = 'chatgpt'
  and (r.assigned_user_id is null or r.assigned_user_id = w.owner_user_id);

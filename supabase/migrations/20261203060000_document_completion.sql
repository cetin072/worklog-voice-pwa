alter table worklog.work_documents add column completed_at timestamptz;

create function worklog.list_my_work_documents_by_state(p_owner uuid, p_all boolean, p_folder uuid, p_query text, p_offset integer, p_completed boolean)
returns table(id uuid, folder_id uuid, title text, preview text, updated_at timestamptz, version integer)
language sql stable security invoker set search_path = '' as $$
  with recursive folders(id) as (
    select f.id from worklog.work_folders f where f.user_id = (select auth.uid()) and f.id = p_folder
    union
    select f.id from worklog.work_folders f join folders parent on f.parent_id = parent.id
    where f.user_id = (select auth.uid())
  ), search(term) as (select lower(btrim(left(coalesce(p_query, ''), 160))))
  select d.id, d.folder_id, d.title,
    substring(d.body from greatest(1, strpos(lower(d.body), search.term) - 30) for 160),
    coalesce(d.completed_at, d.updated_at), d.version
  from worklog.work_documents d cross join search
  where d.user_id = (select auth.uid()) and d.user_id = p_owner and (d.completed_at is not null) = p_completed
    and (p_all or (p_folder is null and d.folder_id is null) or d.folder_id in (select folders.id from folders))
    and (search.term = '' or strpos(lower(d.title), search.term) > 0 or strpos(lower(d.body), search.term) > 0)
  order by coalesce(d.completed_at, d.updated_at) desc, d.id limit 26 offset greatest(0, coalesce(p_offset, 0));
$$;

-- Installed clients continue to see only active documents.
create or replace function worklog.list_my_work_documents(p_owner uuid, p_all boolean, p_folder uuid, p_query text, p_offset integer)
returns table(id uuid, folder_id uuid, title text, preview text, updated_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.folder_id, d.title, d.preview, d.updated_at
  from worklog.list_my_work_documents_by_state(p_owner,p_all,p_folder,p_query,p_offset,false) d;
$$;

create function worklog.set_my_work_document_completed(p_owner uuid,p_id uuid,p_version integer,p_completed boolean)
returns integer language plpgsql security invoker set search_path = '' as $$
declare next_version integer;
begin
  if p_owner is distinct from auth.uid() or p_owner is null then
    raise exception using errcode='42501', message='Wrong document owner';
  end if;
  update worklog.work_documents d
     set completed_at = case when p_completed then now() end, updated_at = now(), version = d.version + 1
   where d.id=p_id and d.user_id=p_owner and d.version=p_version
     and (d.completed_at is not null) <> p_completed returning d.version into next_version;
  if next_version is null then
    select d.version into next_version from worklog.work_documents d
     where d.id=p_id and d.user_id=p_owner and d.version=p_version+1
       and (d.completed_at is not null)=p_completed;
  end if;
  if next_version is null then raise exception using errcode='PT409', message='Work document changed'; end if;
  return next_version;
end;
$$;
revoke all on function worklog.list_my_work_documents_by_state(uuid,boolean,uuid,text,integer,boolean),
 worklog.set_my_work_document_completed(uuid,uuid,integer,boolean) from public,anon;
grant execute on function worklog.list_my_work_documents_by_state(uuid,boolean,uuid,text,integer,boolean),
 worklog.set_my_work_document_completed(uuid,uuid,integer,boolean) to authenticated;

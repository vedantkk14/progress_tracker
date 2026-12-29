begin;
create table public.projects (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces on delete cascade,
 name text not null check (name=btrim(name) and char_length(name) between 1 and 80),
 created_at timestamptz not null default now(),
 unique(workspace_id,id)
);
create table public.tasks (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,
 project_id uuid not null,
 assignee_id uuid not null,
 name text not null check (name=btrim(name) and char_length(name) between 1 and 80),
 done boolean not null default false,
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 foreign key(workspace_id,project_id) references public.projects(workspace_id,id) on delete cascade,
 foreign key(workspace_id,assignee_id) references public.workspace_members(workspace_id,user_id),
 check(done=(completed_at is not null))
);
create index tasks_project on public.tasks(workspace_id,project_id);
create index tasks_assignee on public.tasks(workspace_id,assignee_id);
alter table public.projects enable row level security;
alter table public.tasks enable row level security;
revoke all on public.projects,public.tasks from public,anon,authenticated;
grant select on public.projects,public.tasks to authenticated;
grant insert(workspace_id,name),update(name) on public.projects to authenticated;
grant insert(workspace_id,project_id,name,assignee_id),update(name,assignee_id,done) on public.tasks to authenticated;
create policy read_projects on public.projects for select to authenticated using (worksync_private.role_for(workspace_id) is not null);
create policy create_projects on public.projects for insert to authenticated with check (worksync_private.role_for(workspace_id) in ('owner','admin'));
create policy rename_projects on public.projects for update to authenticated using (worksync_private.role_for(workspace_id) in ('owner','admin'));
create policy read_tasks on public.tasks for select to authenticated using (worksync_private.role_for(workspace_id) is not null);
create policy create_tasks on public.tasks for insert to authenticated with check (worksync_private.role_for(workspace_id) in ('owner','admin'));
create policy edit_tasks on public.tasks for update to authenticated using (
 worksync_private.role_for(workspace_id) in ('owner','admin') or (worksync_private.role_for(workspace_id)='member' and assignee_id=auth.uid())
);
create function worksync_private.validate_task() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' and worksync_private.role_for(new.workspace_id)='member'
 and (old.assignee_id<>new.assignee_id or old.name<>new.name) then
 raise exception 'Only managers may rename or reassign work';
 end if;
 if tg_op='INSERT' or old.assignee_id<>new.assignee_id then
 if not exists(select 1 from public.workspace_members where workspace_id=new.workspace_id and user_id=new.assignee_id and active)
 then raise exception 'Choose an active member'; end if;
 end if;
 if new.done and not old.done then new.completed_at:=clock_timestamp();
 elsif not new.done then new.completed_at:=null; end if;
 return new;
end $$;
revoke all on function worksync_private.validate_task() from public,anon,authenticated;
create trigger validate_task before insert or update on public.tasks for each row execute function worksync_private.validate_task();
commit;

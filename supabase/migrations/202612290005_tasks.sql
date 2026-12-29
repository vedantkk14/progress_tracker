begin;
-- Preserve existing UUIDs for relationships and URLs. Public codes are immutable snapshots.
drop trigger validate_task on public.tasks;
drop trigger check_project on public.tasks;
drop trigger project_history on public.tasks;
drop function worksync_private.validate_task();
drop policy create_tasks on public.tasks;
drop policy edit_tasks on public.tasks;
revoke all on public.tasks from public,anon,authenticated;
grant select on public.tasks to authenticated;
alter table public.tasks
 alter column feature_id drop not null,
 add column module_id uuid,
 add column task_code text,
 add column description text not null default '' check(char_length(description)<=10000),
 add column reviewer_id uuid,
 add column priority text not null default 'Medium' check(priority in ('Low','Medium','High','Urgent')),
 add column task_type text not null default 'Task' check(task_type in ('Task','Bug','Feature','Improvement','Research')),
 add column complexity text not null default 'Medium' check(complexity in ('Low','Medium','High')),
 add column points integer not null default 0 check(points between 0 and 1000),
 add column start_date date,
 add column original_deadline date,
 add column deadline date,
 add column progress integer not null default 0 check(progress between 0 and 100),
 add column status text not null default 'Backlog' check(status in ('Backlog','To Do','In Progress','Blocked','In Review','Completed','Cancelled')),
 add column blocker_reason text check(char_length(blocker_reason)<=2000),
 add column github_url text check(github_url ~ '^https://github[.]com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(/(issues|pull)/[0-9]+|/commit/[a-fA-F0-9]+)?/?$' and length(github_url)<=500),
 add column revision integer not null default 1,
 add column updated_at timestamptz not null default now(),
 add column created_by uuid references public.profiles(id) on delete set null,
 add constraint task_dates check(deadline>=start_date),
 add constraint task_reviewer check(reviewer_id<>assignee_id),
 add constraint task_review_required check(status<>'In Review' or reviewer_id is not null),
 add constraint task_blocker check((status='Blocked')=(nullif(btrim(blocker_reason),'') is not null)),
 add constraint task_module foreign key(workspace_id,project_id,module_id) references public.modules(workspace_id,project_id,id),
 add constraint task_review_member foreign key(workspace_id,project_id,reviewer_id) references public.project_members(workspace_id,project_id,user_id),
 add constraint task_identity unique(workspace_id,project_id,id);
alter table public.features add constraint feature_module_identity unique(workspace_id,project_id,module_id,id);
update public.tasks t set module_id=f.module_id,status=case when t.done then 'Completed' else 'To Do' end,
 progress=case when t.done then 100 else 0 end from public.features f where f.id=t.feature_id;
alter table public.tasks
 add constraint task_feature_module check(feature_id is null or module_id is not null),
 add constraint task_feature_path foreign key(workspace_id,project_id,module_id,feature_id) references public.features(workspace_id,project_id,module_id,id) on update cascade,
 drop constraint task_feature,
 drop column done;
alter table public.tasks add column done boolean generated always as (status='Completed') stored,
 add constraint task_completion_time check(done=(completed_at is not null));
create index tasks_module on public.tasks(workspace_id,project_id,module_id);
create index tasks_reviewer on public.tasks(workspace_id,reviewer_id,status);
create index tasks_deadline on public.tasks(workspace_id,deadline) where status not in ('Completed','Cancelled');

-- A per-workspace prefix counter survives project code changes and reuse.
create table worksync_private.task_numbers (
 workspace_id uuid references public.workspaces on delete cascade,
 prefix text not null,
 last_value bigint not null,
 primary key(workspace_id,prefix)
);
with numbered as (
 select t.id,p.code,row_number() over(partition by p.id order by t.created_at,t.id) as n
 from public.tasks t join public.projects p on p.id=t.project_id
)
update public.tasks t set task_code=n.code||'-'||lpad(n.n::text,greatest(3,length(n.n::text)),'0')
 from numbered n where t.id=n.id;
insert into worksync_private.task_numbers select t.workspace_id,p.code,count(*) from public.tasks t
 join public.projects p on p.id=t.project_id group by t.workspace_id,p.code;
alter table public.tasks alter column task_code set not null,add constraint task_code_unique unique(workspace_id,task_code);

create table public.task_contributors (
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,user_id uuid not null,
 primary key(workspace_id,project_id,task_id,user_id),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id),
 foreign key(workspace_id,project_id,user_id) references public.project_members(workspace_id,project_id,user_id)
);
create index task_contributors_user on public.task_contributors(workspace_id,user_id);
create table public.task_dependencies (
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,depends_on uuid not null,
 primary key(workspace_id,project_id,task_id,depends_on),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id),
 foreign key(workspace_id,project_id,depends_on) references public.tasks(workspace_id,project_id,id),
 check(task_id<>depends_on)
);
create index task_dependency_reverse on public.task_dependencies(workspace_id,project_id,depends_on);
create table public.task_checklist (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,
 label text not null check(char_length(btrim(label)) between 1 and 300),
 checked boolean not null default false,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id)
);
create table public.task_comments (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,
 author_id uuid not null default auth.uid() references public.profiles(id),
 body text not null check(char_length(btrim(body)) between 1 and 5000),
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id)
);
create table public.task_attachments (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,
 uploader_id uuid not null references public.profiles(id),
 path text not null unique,
 filename text not null check(char_length(btrim(filename)) between 1 and 255),
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id)
);
create table public.task_history (
 id bigint generated always as identity primary key,
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,
 actor_id uuid references public.profiles(id) on delete set null,
 action text not null, before_data jsonb, after_data jsonb,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id)
);
do $$
declare relation text;
begin
 foreach relation in array array['task_checklist','task_comments','task_attachments','task_history','task_contributors','task_dependencies'] loop
  execute format('alter table public.%I enable row level security',relation);
  execute format('revoke all on public.%I from public,anon,authenticated',relation);
  execute format('grant select on public.%I to authenticated',relation);
  execute format('create policy read_workspace on public.%I for select to authenticated using (worksync_private.role_for(workspace_id) is not null)',relation);
  if relation not in ('task_dependencies','task_contributors') then
   execute format('create index on public.%I(workspace_id,task_id,created_at)',relation);
  end if;
 end loop;
end $$;
insert into public.task_history(workspace_id,project_id,task_id,action,after_data)
 select workspace_id,project_id,id,'Imported',to_jsonb(t) from public.tasks t;

-- Only the controlled RPCs write task fields, assignments and dependency edges.
create function worksync_private.task_audit() returns trigger
language plpgsql security definer set search_path='' as $$
declare entry jsonb; previous jsonb; current_row jsonb; event text; task uuid;
begin
 if tg_op<>'INSERT' then previous:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then current_row:=to_jsonb(new); end if;
 entry:=coalesce(current_row,previous);
 task:=coalesce(entry->>'task_id',entry->>'id')::uuid;
 event:=case tg_table_name
 when 'tasks' then case when tg_op='INSERT' then 'Created' when previous->>'status'<>current_row->>'status' then 'Status changed' else 'Edited' end
 when 'task_comments' then 'Commented'
 when 'task_checklist' then case tg_op when 'INSERT' then 'Checklist item added' when 'DELETE' then 'Checklist item removed' else 'Checklist updated' end
 when 'task_attachments' then case when tg_op='INSERT' then 'File attached' else 'File removed' end
 when 'task_contributors' then case when tg_op='INSERT' then 'Contributor added' else 'Contributor removed' end
 else case when tg_op='INSERT' then 'Dependency added' else 'Dependency removed' end end;
 insert into public.task_history(workspace_id,project_id,task_id,actor_id,action,before_data,after_data)
 values((entry->>'workspace_id')::uuid,(entry->>'project_id')::uuid,task,auth.uid(),event,previous,current_row);
 return null;
end $$;
do $$
declare relation text;
begin
 foreach relation in array array['tasks','task_checklist','task_comments','task_attachments','task_contributors','task_dependencies'] loop
  execute format('create trigger task_audit after insert or update or delete on public.%I for each row execute function worksync_private.task_audit()',relation);
 end loop;
end $$;
create trigger project_history after insert or update on public.tasks for each row execute function worksync_private.record_project_activity();

create function worksync_private.task_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare prefix text; seq bigint; role text; actor uuid:=auth.uid(); manager boolean;
begin
 role:=worksync_private.role_for(new.workspace_id);
 manager:=role in ('owner','admin');
 if role is null then raise exception 'Workspace access required'; end if;
 select code into prefix from public.projects where id=new.project_id and workspace_id=new.workspace_id and status<>'Archived' for update;
 if not found then raise exception 'Project unavailable or archived'; end if;
 if tg_op='INSERT' then
  if not manager or new.status not in ('Backlog','To Do') then raise exception 'Start a task in Backlog or To Do'; end if;
  insert into worksync_private.task_numbers(workspace_id,prefix,last_value) values(new.workspace_id,prefix,1)
  on conflict on constraint task_numbers_pkey do update set last_value=worksync_private.task_numbers.last_value+1 returning last_value into seq;
  new.task_code:=prefix||'-'||lpad(seq::text,greatest(3,length(seq::text)),'0');
  new.created_by:=actor;
  new.original_deadline:=new.deadline;
 else
  if old.status='Completed' or new.status='Completed' then raise exception 'Final approval is reserved for the contribution workflow'; end if;
  if old.status='Cancelled' and new.status<>'Backlog' then raise exception 'Reopen cancelled work in Backlog first'; end if;
  if old.status='In Review' and new.status='In Review' then raise exception 'Return the task for changes before editing it'; end if;
  if new.status<>old.status then
   if new.status='Cancelled' or old.status='Cancelled' then
    if not manager then raise exception 'Only managers may cancel or reopen tasks'; end if;
   elsif old.status='In Review' then
    if new.status<>'In Progress' or not (manager or old.reviewer_id=actor) then raise exception 'Only the reviewer or a manager may return work for changes'; end if;
   elsif not (manager or old.assignee_id=actor) then raise exception 'Only the assignee or a manager may move this task';
   elsif new.status='In Review' and old.assignee_id<>actor then raise exception 'Only the assignee may submit work for review';
   elsif not ((old.status='Backlog' and new.status='To Do')
    or (old.status='To Do' and new.status in ('Backlog','In Progress','Blocked'))
    or (old.status='In Progress' and new.status in ('To Do','Blocked','In Review'))
    or (old.status='Blocked' and new.status in ('To Do','In Progress'))) then
    raise exception 'Invalid task transition';
   end if;
  end if;
  if new.status='In Review' then
   if not exists(select from public.workspace_members where workspace_id=new.workspace_id and user_id=new.reviewer_id and active) then raise exception 'Choose an active reviewer before submitting'; end if;
   if exists(select from public.task_checklist where task_id=new.id and not checked) then raise exception 'Finish the checklist before submitting'; end if;
   new.progress:=100;
  end if;
  new.original_deadline:=coalesce(old.original_deadline,new.deadline);
  new.revision:=old.revision+1;
  new.updated_at:=clock_timestamp();
 end if;
 if (tg_op='INSERT' or new.assignee_id is distinct from old.assignee_id) and not exists(
 select from public.workspace_members where workspace_id=new.workspace_id and user_id=new.assignee_id and active)
 then raise exception 'Choose an active assignee'; end if;
 if new.reviewer_id is not null and (tg_op='INSERT' or new.reviewer_id is distinct from old.reviewer_id) and not exists(
 select from public.workspace_members where workspace_id=new.workspace_id and user_id=new.reviewer_id and active)
 then raise exception 'Choose an active reviewer'; end if;
 if new.status in ('In Progress','In Review') and exists(select from public.task_dependencies d join public.tasks t on t.id=d.depends_on
  where d.task_id=new.id and t.status<>'Completed') then raise exception 'Complete or remove outstanding dependencies first'; end if;
 if new.status='Cancelled' and exists(select from public.task_dependencies where depends_on=new.id) then raise exception 'Remove dependent links before cancelling this task'; end if;
 if new.status<>'Blocked' then new.blocker_reason:=null; end if;
 return new;
end $$;
create trigger task_guard before insert or update on public.tasks for each row execute function worksync_private.task_guard();

create function public.save_task(w uuid,project uuid,task uuid,details jsonb,contributors uuid[],dependencies uuid[],expected_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare t public.tasks; saved uuid; role text:=worksync_private.role_for(w);
begin
 if role is null or role='member' then raise exception 'Only managers can create and edit task details'; end if;
 perform 1 from public.projects where workspace_id=w and id=project and status<>'Archived' for update;
 if not found then raise exception 'Project unavailable or archived'; end if;
 t:=jsonb_populate_record(null::public.tasks,details);
 contributors:=coalesce(contributors,'{}');
 dependencies:=coalesce(dependencies,'{}');
 if t.assignee_id=any(contributors) or t.reviewer_id=any(contributors) then raise exception 'Choose distinct assignee, reviewer and contributors'; end if;
 if task is null then
  insert into public.tasks(workspace_id,project_id,name,description,module_id,feature_id,assignee_id,reviewer_id,priority,task_type,complexity,points,start_date,deadline,progress,github_url,status)
  values(w,project,t.name,t.description,t.module_id,t.feature_id,t.assignee_id,t.reviewer_id,t.priority,t.task_type,t.complexity,t.points,t.start_date,t.deadline,t.progress,t.github_url,t.status) returning id into saved;
 else
  delete from public.task_dependencies where workspace_id=w and project_id=project and task_id=task and not depends_on=any(dependencies);
  update public.tasks set name=t.name,description=t.description,module_id=t.module_id,feature_id=t.feature_id,
   assignee_id=t.assignee_id,reviewer_id=t.reviewer_id,priority=t.priority,task_type=t.task_type,complexity=t.complexity,
   points=t.points,start_date=t.start_date,deadline=t.deadline,progress=t.progress,github_url=t.github_url,blocker_reason=t.blocker_reason
   where id=task and workspace_id=w and project_id=project and revision=expected_revision returning id into saved;
  if not found then raise exception 'Task changed. Reload it before saving.'; end if;
 end if;
 delete from public.task_contributors where task_id=saved and not user_id=any(contributors);
 if exists(select from unnest(contributors) person where not exists(select from public.workspace_members where user_id=person and workspace_id=w and active)
 and not exists(select from public.task_contributors where task_id=saved and user_id=person)) then raise exception 'Choose active contributors'; end if;
 insert into public.task_contributors(workspace_id,project_id,task_id,user_id)
 select w,project,saved,person from unnest(contributors) person on conflict do nothing;
 if exists(select from public.tasks where id=any(dependencies) and status='Cancelled') then raise exception 'Cancelled tasks cannot be dependencies'; end if;
 if exists(with recursive parents(id) as (
  select unnest(dependencies) union select d.depends_on from public.task_dependencies d join parents p on d.task_id=p.id where d.workspace_id=w and d.project_id=project
 ) select from parents where id=saved) then raise exception 'Circular dependency'; end if;
 if exists(select from public.tasks where id=saved and status='In Progress') and exists(
 select from public.tasks where id=any(dependencies) and status<>'Completed') then raise exception 'Move the task to To Do or Blocked before adding an outstanding dependency'; end if;
 insert into public.task_dependencies(workspace_id,project_id,task_id,depends_on)
 select w,project,saved,dep from unnest(dependencies) dep on conflict do nothing;
 return saved;
end $$;

create function public.move_task(w uuid,task uuid,next_status text,reason text,expected_revision integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.tasks set status=next_status,blocker_reason=nullif(btrim(reason),'')
 where id=task and workspace_id=w and revision=expected_revision and status<>next_status;
 if not found then raise exception 'Task changed. Reload it before moving.'; end if;
end $$;
create function public.set_task_progress(w uuid,task uuid,percent_done integer,expected_revision integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.tasks set progress=percent_done where id=task and workspace_id=w and revision=expected_revision
 and assignee_id=auth.uid() and status in ('To Do','In Progress','Blocked');
 if not found then raise exception 'Only the assignee can update progress on open work. Refresh the task.'; end if;
end $$;
revoke all on function worksync_private.task_guard(),worksync_private.task_audit(),public.save_task(uuid,uuid,uuid,jsonb,uuid[],uuid[],integer),public.move_task(uuid,uuid,text,text,integer),public.set_task_progress(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.save_task(uuid,uuid,uuid,jsonb,uuid[],uuid[],integer),public.move_task(uuid,uuid,text,text,integer),public.set_task_progress(uuid,uuid,integer,integer) to authenticated;
commit;

begin;
create table public.work_logs (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,
 project_id uuid not null,
 task_id uuid not null,
 author_id uuid not null references public.profiles(id),
 work_date date not null,
 category text check(category in ('Bug fix','Deployment','Client meeting','Code review','Integration issue','Additional work')),
 completed_work text not null check(char_length(btrim(completed_work)) between 1 and 5000),
 previous_progress integer not null check(previous_progress between 0 and 100),
 updated_progress integer not null check(updated_progress between 0 and 100),
 minutes integer check(minutes between 1 and 1440),
 blockers text not null default '' check(char_length(blockers)<=2000),
 tomorrow_plan text not null default '' check(char_length(tomorrow_plan)<=2000),
 github_url text check(length(github_url)<=500 and github_url ~ '^https://github[.]com/[A-Za-z0-9_.~/%?#=&+-]+$'),
 screenshot_path text unique,
 version integer not null default 1,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique(workspace_id,id),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id) deferrable initially deferred,
 foreign key(workspace_id,project_id,author_id) references public.project_members(workspace_id,project_id,user_id)
);
create index work_logs_daily on public.work_logs(workspace_id,work_date desc,author_id);
create index work_logs_project on public.work_logs(workspace_id,project_id,work_date desc);
create index work_logs_task on public.work_logs(task_id,created_at desc);
create unique index unplanned_task on public.work_logs(task_id) where category is not null;
create table public.work_log_history (
 workspace_id uuid not null,
 log_id uuid not null,
 version integer not null,
 request_id uuid not null,
 task_event_id bigint unique references public.task_history(id),
 before_data jsonb,
 after_data jsonb not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(log_id,version),
 unique(workspace_id,request_id),
 foreign key(workspace_id,log_id) references public.work_logs(workspace_id,id)
);
create index work_log_events on public.work_log_history(workspace_id,created_at desc);
create index task_history_activity on public.task_history(workspace_id,created_at desc);
alter table public.work_logs enable row level security;
alter table public.work_log_history enable row level security;
revoke all on public.work_logs,public.work_log_history from public,anon,authenticated;
grant select on public.work_logs,public.work_log_history to authenticated;
create policy work_log_read on public.work_logs for select to authenticated using (worksync_private.role_for(workspace_id) is not null);
create policy work_history_read on public.work_log_history for select to authenticated using (worksync_private.role_for(workspace_id) is not null);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('work-screenshots','work-screenshots',false,5242880,array['image/png','image/jpeg','image/webp']);
-- Only an active member can stage a screenshot. Once attached it is immutable.
create policy work_screenshot_upload on storage.objects for insert to authenticated with check (
 bucket_id='work-screenshots' and name ~ ('^[0-9a-f-]{36}/'||auth.uid()::text||'/[0-9a-f-]{36}$')
 and worksync_private.role_for(split_part(name,'/',1)::uuid) is not null
);
create policy work_screenshot_read on storage.objects for select to authenticated using (
 bucket_id='work-screenshots' and (exists(select from public.work_logs l where l.screenshot_path=objects.name)
 or (split_part(name,'/',2)=auth.uid()::text and worksync_private.role_for(split_part(name,'/',1)::uuid) is not null))
);
create policy work_screenshot_cleanup on storage.objects for delete to authenticated using (
 bucket_id='work-screenshots' and split_part(name,'/',2)=auth.uid()::text
 and worksync_private.role_for(split_part(name,'/',1)::uuid) is not null
 and not exists(select from public.work_logs l where l.screenshot_path=objects.name)
);

-- An unplanned submission creates one review task, already linked to its author and log.
create or replace function worksync_private.task_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare prefix text; seq bigint; role text; actor uuid:=auth.uid(); manager boolean;
begin
 role:=worksync_private.role_for(new.workspace_id);
 manager:=role in ('owner','admin');
 if role is null then raise exception 'Workspace access required'; end if;
 select code into prefix from public.projects where id=new.project_id and workspace_id=new.workspace_id and status<>'Archived' for update;
 if not found then raise exception 'Project unavailable or archived'; end if;
 if tg_op='INSERT' then
  if new.status='In Review' and new.assignee_id=actor and exists(
   select from public.work_logs l where l.task_id=new.id and l.author_id=actor and l.workspace_id=new.workspace_id
   and l.project_id=new.project_id and l.category is not null and l.updated_progress=100
  ) then
   if not exists(select from public.workspace_members where workspace_id=new.workspace_id and user_id=new.reviewer_id and active)
   then raise exception 'Choose an active reviewer before submitting'; end if;
   new.progress:=100;
  elsif not manager or new.status not in ('Backlog','To Do') then raise exception 'Start a task in Backlog or To Do'; end if;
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

create function public.log_work(w uuid, project uuid, task uuid, entry uuid, request_id uuid,
 details jsonb, expected_revision integer, expected_version integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); old_log public.work_logs; saved public.work_logs; input public.work_logs;
 current_task public.tasks; reviewer uuid; task_event bigint; existing uuid; target uuid; sync boolean;
begin
 if worksync_private.role_for(w) is null then raise exception 'Workspace access required'; end if;
 if request_id is null then raise exception 'A submission ID is required'; end if;
 perform 1 from public.projects where workspace_id=w and id=project and status<>'Archived' for update;
 if not found then raise exception 'Project unavailable or archived'; end if;
 select h.log_id into existing from public.work_log_history h join public.work_logs l on l.id=h.log_id
 where h.workspace_id=w and h.request_id=log_work.request_id and l.author_id=actor;
 if found then return existing; end if;
 input:=jsonb_populate_record(null::public.work_logs,details);
 if input.work_date is null or input.work_date>current_date+1 then raise exception 'Choose today or an earlier date'; end if;
 if input.screenshot_path is not null and (
 input.screenshot_path !~ ('^'||w::text||'/'||actor::text||'/[0-9a-f-]{36}$')
 or not exists(select from storage.objects where bucket_id='work-screenshots' and name=input.screenshot_path))
 then raise exception 'Screenshot unavailable'; end if;
 if entry is not null then
  select * into old_log from public.work_logs where id=entry and author_id=actor and workspace_id=w and project_id=project for update;
  if not found or old_log.version is distinct from expected_version then raise exception 'Entry changed or unavailable. Reload before editing.'; end if;
  if old_log.task_id is distinct from task or old_log.category is distinct from input.category then raise exception 'The linked task and category cannot change'; end if;
  input.screenshot_path:=coalesce(input.screenshot_path,old_log.screenshot_path);
  if input.screenshot_path is distinct from old_log.screenshot_path and old_log.screenshot_path is not null then raise exception 'Keep the original screenshot'; end if;
 end if;
 if entry is null and input.category is not null then
  if task is not null then raise exception 'Unplanned work creates a new task'; end if;
  reviewer:=(details->>'reviewer_id')::uuid;
  if reviewer is null or reviewer=actor then raise exception 'Choose a different project member to review this work'; end if;
  target:=gen_random_uuid();
  input.previous_progress:=0;
  input.updated_progress:=100;
  sync:=true;
 else
  select * into current_task from public.tasks where id=task and project_id=project and workspace_id=w for update;
  if not found then raise exception 'Choose a task in this project'; end if;
  target:=current_task.id;
  if entry is null then
   if current_task.assignee_id<>actor and not exists(select from public.task_contributors where task_id=task and user_id=actor)
   then raise exception 'Log work on a task assigned to you or one you contribute to'; end if;
   if current_task.status in ('Cancelled','Completed','In Review') then raise exception 'Choose an open task'; end if;
   input.previous_progress:=current_task.progress;
   sync:=input.updated_progress is distinct from current_task.progress;
  else
   input.previous_progress:=old_log.previous_progress;
   sync:=input.updated_progress is distinct from old_log.updated_progress;
   if sync and (old_log.category is not null or current_task.progress<>old_log.updated_progress
    or exists(select from public.work_logs l where l.task_id=task and (l.created_at,l.id)>(old_log.created_at,old_log.id))
    or exists(select from public.task_history h where h.task_id=task and h.created_at>old_log.created_at
      and h.before_data->>'progress'<>h.after_data->>'progress'
      and not exists(select from public.work_log_history v where v.log_id=entry and v.task_event_id=h.id)))
   then raise exception 'Newer progress exists. Edit the notes or log a new update.'; end if;
  end if;
  if entry is null or sync then
   if current_task.revision is distinct from expected_revision then raise exception 'Task changed. Refresh before logging progress.'; end if;
   if sync and (actor<>current_task.assignee_id or current_task.status not in ('To Do','In Progress','Blocked'))
   then raise exception 'Only the assignee can change progress on active work'; end if;
  end if;
 end if;
 if entry is null then
  insert into public.work_logs(workspace_id,project_id,task_id,author_id,work_date,category,completed_work,previous_progress,updated_progress,minutes,blockers,tomorrow_plan,github_url,screenshot_path)
  values(w,project,target,actor,input.work_date,input.category,btrim(input.completed_work),input.previous_progress,input.updated_progress,input.minutes,coalesce(input.blockers,''),coalesce(input.tomorrow_plan,''),input.github_url,input.screenshot_path)
  returning * into saved;
 else
  update public.work_logs set work_date=input.work_date,completed_work=btrim(input.completed_work),updated_progress=input.updated_progress,
  minutes=input.minutes,blockers=coalesce(input.blockers,''),tomorrow_plan=coalesce(input.tomorrow_plan,''),github_url=input.github_url,
  screenshot_path=input.screenshot_path,version=version+1,updated_at=clock_timestamp()
  where id=entry returning * into saved;
 end if;
 if entry is null and input.category is not null then
  insert into public.tasks(id,workspace_id,project_id,name,description,assignee_id,reviewer_id,task_type,status,start_date)
  values(target,w,project,left(input.category||' – '||btrim(input.completed_work),80),saved.completed_work,actor,reviewer,
  case when input.category in ('Bug fix','Integration issue') then 'Bug' else 'Task' end,'In Review',input.work_date);
 elsif sync then
  update public.tasks set progress=input.updated_progress where id=target;
 end if;
 if sync then
  select id into task_event from public.task_history where task_id=target order by id desc limit 1;
 end if;
 insert into public.work_log_history(workspace_id,log_id,version,request_id,task_event_id,before_data,after_data,created_at)
 values(w,saved.id,saved.version,request_id,task_event,case when entry is null then null else to_jsonb(old_log) end,to_jsonb(saved),saved.updated_at);
 return saved.id;
end $$;
revoke all on function public.log_work(uuid,uuid,uuid,uuid,uuid,jsonb,integer,integer) from public,anon,authenticated;
grant execute on function public.log_work(uuid,uuid,uuid,uuid,uuid,jsonb,integer,integer) to authenticated;

-- This view projects the two audit trails. A task change linked to a log is represented
-- by that log version alone. Multiple tags allow one event to match several filters.
create view public.team_activity with (security_invoker=true) as
select 'task-'||h.id as id,h.workspace_id,h.project_id,h.task_id,h.actor_id,
 case when h.action='Imported' then t.created_at else h.created_at end as created_at,
 case when h.action='Imported' then 'Created' else h.action end as action,
 array_remove(array[
 case when h.action in ('Created','Imported') then 'Task creation' end,
 case when h.action in ('Contributor added','Contributor removed') or h.before_data->>'assignee_id' is distinct from h.after_data->>'assignee_id'
 or h.before_data->>'reviewer_id' is distinct from h.after_data->>'reviewer_id' then 'Assignment' end,
 case when h.before_data->>'progress'<>h.after_data->>'progress' then 'Progress' end,
 case when h.before_data->>'deadline' is distinct from h.after_data->>'deadline' then 'Deadline' end,
 case when h.before_data->>'blocker_reason' is distinct from h.after_data->>'blocker_reason' then 'Blockers' end,
 case when h.action='Commented' then 'Comments' end,
 case when h.action='Status changed' and h.after_data->>'status'='In Review' then 'Review submission' end,
 case when h.action='Status changed' then 'Status' end,
 case when h.action='Edited' then 'Task edits' end,
 case when h.action like 'Checklist%' then 'Checklist' when h.action like 'File%' then 'Attachments' when h.action like 'Dependency%' then 'Dependencies' end
 ],null) as types,
 h.before_data,h.after_data,null::uuid as log_id
from public.task_history h join public.tasks t on t.id=h.task_id
where not exists(select from public.work_log_history l where l.task_event_id=h.id)
 and (h.before_data - 'revision' - 'updated_at') is distinct from (h.after_data - 'revision' - 'updated_at')
union all
select 'log-'||v.log_id||'-'||v.version,v.workspace_id,l.project_id,l.task_id,l.author_id,v.created_at,
 case when v.version>1 then 'Work log edited' when l.category is not null then 'Unplanned work submitted' else 'Work logged' end,
 array_remove(array[
 'Work logs',case when l.category is not null then 'Unplanned work' end,
 case when l.category is not null and v.version=1 then 'Task creation' end,
 case when l.category is not null and v.version=1 then 'Assignment' end,
 case when l.category is not null and v.version=1 then 'Review submission' end,
 case when v.task_event_id is not null then 'Progress' end,
 case when v.after_data->>'blockers'<>'' or coalesce(v.before_data->>'blockers','')<>'' then 'Blockers' end
 ],null),v.before_data,v.after_data,v.log_id
from public.work_log_history v join public.work_logs l on l.id=v.log_id;
revoke all on public.team_activity from public,anon,authenticated;
grant select on public.team_activity to authenticated;
commit;

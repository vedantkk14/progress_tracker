begin;
-- Points come only from complexity. The generated column leaves no way to set them directly.
-- Existing ratings map to the new scale, and any replaced value stays in the task history.
alter table public.tasks disable trigger user;
with mapped as (
 select t.id,case t.complexity when 'Low' then 'Easy' when 'High' then 'Hard' else 'Medium' end as complexity,
 case t.complexity when 'Low' then 2 when 'High' then 5 else 3 end as points from public.tasks t
)
insert into public.task_history(workspace_id,project_id,task_id,action,before_data,after_data)
 select t.workspace_id,t.project_id,t.id,'Edited',to_jsonb(t),to_jsonb(t)||jsonb_build_object('complexity',m.complexity,'points',m.points)
 from public.tasks t join mapped m using(id) where (t.complexity,t.points) is distinct from (m.complexity,m.points);
alter table public.tasks drop constraint tasks_complexity_check, drop column points, add column submitted_at timestamptz;
update public.tasks t set complexity=case t.complexity when 'Low' then 'Easy' when 'High' then 'Hard' else 'Medium' end,
 submitted_at=case when t.status='In Review' then coalesce((select max(h.created_at) from public.task_history h
 where h.task_id=t.id and h.after_data->>'status'='In Review' and h.before_data->>'status' is distinct from 'In Review'),t.updated_at) end;
alter table public.tasks
 add constraint task_complexity check(complexity in ('Very Easy','Easy','Medium','Hard','Very Hard','Large')),
 add column points integer generated always as (
 case complexity when 'Very Easy' then 1 when 'Easy' then 2 when 'Medium' then 3 when 'Hard' then 5 when 'Very Hard' then 8 when 'Large' then 13 end) stored;
alter table public.tasks enable trigger user;

-- Reviews and ownership name profiles, so records survive later changes to project membership.
create table public.task_reviews (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,
 reviewer_id uuid not null references public.profiles(id),
 decision text not null check(decision in ('Approved','Changes requested','Reopened')),
 comment text not null default '' check(char_length(comment)<=2000),
 points integer check(points>0),
 submitted_by uuid references public.profiles(id),
 submitted_at timestamptz,
 deadline date,
 revoked_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id),
 unique(workspace_id,project_id,task_id,id),
 check((decision='Approved')=(points is not null)),
 check(decision='Approved' or revoked_at is null),
 check(decision='Approved' or btrim(comment)<>''),
 check(reviewer_id<>submitted_by or decision<>'Approved')
);
-- At most one approval counts at a time, whatever the caller does.
create unique index task_active_approval on public.task_reviews(task_id) where decision='Approved' and revoked_at is null;
create index task_reviews_task on public.task_reviews(workspace_id,task_id,created_at);
-- An append-only ledger: corrections and reversals add signed entries.
create table public.point_awards (
 id bigint generated always as identity primary key,
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,review_id uuid not null,
 user_id uuid not null references public.profiles(id),
 points numeric(6,2) not null check(points<>0),
 kind text not null check(kind in ('Award','Correction','Reversal')),
 reason text not null default '' check(char_length(reason)<=2000),
 actor_id uuid not null references public.profiles(id),
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,project_id,task_id,review_id) references public.task_reviews(workspace_id,project_id,task_id,id),
 check(kind='Award' or btrim(reason)<>''),
 check(kind<>'Award' or (points>0 and user_id<>actor_id))
);
create index point_awards_review on public.point_awards(review_id,user_id);
create index point_awards_user on public.point_awards(workspace_id,project_id,user_id);
create index point_awards_task on public.point_awards(task_id);
create table public.task_reassignments (
 id bigint generated always as identity primary key,
 workspace_id uuid not null,project_id uuid not null,task_id uuid not null,
 previous_assignee uuid not null references public.profiles(id),
 new_assignee uuid not null references public.profiles(id),
 actor_id uuid references public.profiles(id),
 reason text not null check(char_length(btrim(reason)) between 1 and 2000),
 previous_progress integer not null check(previous_progress between 0 and 100),
 completed_work text not null default '' check(char_length(completed_work)<=5000),
 remaining_work text not null default '' check(char_length(remaining_work)<=5000),
 original_deadline date,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,project_id,task_id) references public.tasks(workspace_id,project_id,id),
 check(previous_assignee<>new_assignee)
);
create index task_reassignments_task on public.task_reassignments(task_id,id);
create index task_reassignments_person on public.task_reassignments(workspace_id,project_id,new_assignee);
insert into public.task_reassignments(workspace_id,project_id,task_id,previous_assignee,new_assignee,actor_id,reason,previous_progress,original_deadline,created_at)
 select workspace_id,project_id,task_id,(before_data->>'assignee_id')::uuid,(after_data->>'assignee_id')::uuid,actor_id,
 'Imported from task history',(before_data->>'progress')::integer,(before_data->>'original_deadline')::date,created_at
 from public.task_history where before_data->>'assignee_id'<>after_data->>'assignee_id' order by id;

create function worksync_private.keep_record() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_table_name='task_reviews' and tg_op='UPDATE' then
  if old.revoked_at is null and new.revoked_at is not null and to_jsonb(new)-'revoked_at'=to_jsonb(old)-'revoked_at' then return new; end if;
 end if;
 raise exception 'Contribution records are permanent. Add a correction instead.';
end $$;
create function worksync_private.check_award_total() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid:=coalesce(to_jsonb(new)->>'review_id',to_jsonb(new)->>'id'); expected numeric;
begin
 select case when revoked_at is null then points else 0 end into expected from public.task_reviews where id=target and decision='Approved';
 if not found then
  if tg_table_name='point_awards' then raise exception 'Only approved work can earn points'; end if;
  return null;
 end if;
 if (select coalesce(sum(points),0) from public.point_awards where review_id=target)<>expected
 or exists(select from public.point_awards where review_id=target group by user_id having sum(points)<0)
 then raise exception 'Distributed points must equal the approved points'; end if;
 return null;
end $$;
do $$
declare relation text;
begin
 foreach relation in array array['task_reviews','point_awards','task_reassignments'] loop
  execute format('alter table public.%I enable row level security',relation);
  execute format('revoke all on public.%I from public,anon,authenticated',relation);
  execute format('grant select on public.%I to authenticated',relation);
  execute format('create policy read_workspace on public.%I for select to authenticated using (worksync_private.role_for(workspace_id) is not null)',relation);
  execute format('create trigger keep_record before update or delete on public.%I for each row execute function worksync_private.keep_record()',relation);
 end loop;
end $$;
-- Checked at commit, after the approval and all of its shares are written.
create constraint trigger award_total after insert or update on public.task_reviews deferrable initially deferred for each row execute function worksync_private.check_award_total();
create constraint trigger award_total after insert on public.point_awards deferrable initially deferred for each row execute function worksync_private.check_award_total();

create or replace function worksync_private.task_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare prefix text; seq bigint; role text; actor uuid:=auth.uid(); manager boolean; approved boolean;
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
   new.submitted_at:=clock_timestamp();
  elsif not manager or new.status not in ('Backlog','To Do') then raise exception 'Start a task in Backlog or To Do'; end if;
  insert into worksync_private.task_numbers(workspace_id,prefix,last_value) values(new.workspace_id,prefix,1)
  on conflict on constraint task_numbers_pkey do update set last_value=worksync_private.task_numbers.last_value+1 returning last_value into seq;
  new.task_code:=prefix||'-'||lpad(seq::text,greatest(3,length(seq::text)),'0');
  new.created_by:=actor;
  new.original_deadline:=new.deadline;
 else
  approved:=exists(select from public.task_reviews where task_id=new.id and decision='Approved' and revoked_at is null);
  if old.status='Completed' and (approved or not manager or new.status not in ('To Do','In Progress')) then raise exception 'A manager must reopen completed work before it can change'; end if;
  if old.status<>'Completed' and new.status='Completed' and not (approved and old.status='In Review') then raise exception 'Final approval requires the review workflow'; end if;
  if old.status='Cancelled' and new.status<>'Backlog' then raise exception 'Reopen cancelled work in Backlog first'; end if;
  if old.status='In Review' and new.status='In Review' then raise exception 'Return the task for changes before editing it'; end if;
  if new.status<>old.status then
   if old.status='Completed' or new.status='Completed' then null; -- Checked above.
   elsif new.status='Cancelled' or old.status='Cancelled' then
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
   new.submitted_at:=clock_timestamp();
  end if;
  if new.status<>old.status then new.completed_at:=case when new.status='Completed' then clock_timestamp() end; end if;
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

create or replace function public.save_task(w uuid,project uuid,task uuid,details jsonb,contributors uuid[],dependencies uuid[],expected_revision integer) returns uuid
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
  insert into public.tasks(workspace_id,project_id,name,description,module_id,feature_id,assignee_id,reviewer_id,priority,task_type,complexity,start_date,deadline,progress,github_url,status)
  values(w,project,t.name,t.description,t.module_id,t.feature_id,t.assignee_id,t.reviewer_id,t.priority,t.task_type,t.complexity,t.start_date,t.deadline,t.progress,t.github_url,t.status) returning id into saved;
 else
  if exists(select from public.tasks where id=task and workspace_id=w and assignee_id is distinct from t.assignee_id)
  then raise exception 'Use Reassign to change the assignee'; end if;
  delete from public.task_dependencies where workspace_id=w and project_id=project and task_id=task and not depends_on=any(dependencies);
  update public.tasks set name=t.name,description=t.description,module_id=t.module_id,feature_id=t.feature_id,
   reviewer_id=t.reviewer_id,priority=t.priority,task_type=t.task_type,complexity=t.complexity,
   start_date=t.start_date,deadline=t.deadline,progress=t.progress,github_url=t.github_url,blocker_reason=t.blocker_reason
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

create or replace function public.move_task(w uuid,task uuid,next_status text,reason text,expected_revision integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 if exists(select from public.tasks where id=task and workspace_id=w and status='Completed') then raise exception 'Reopen completed work with a reason'; end if;
 if next_status='In Progress' and exists(select from public.tasks where id=task and workspace_id=w and status='In Review')
 then raise exception 'Request changes with a comment to return this work'; end if;
 update public.tasks set status=next_status,blocker_reason=nullif(btrim(reason),'')
 where id=task and workspace_id=w and revision=expected_revision and status<>next_status;
 if not found then raise exception 'Task changed. Reload it before moving.'; end if;
end $$;

-- Everyone who may receive points. "worked" narrows this to people with recorded involvement, who may not review.
create function worksync_private.task_people(task uuid,worked boolean) returns setof uuid
language sql stable security definer set search_path='' as $$
 select t.assignee_id from public.tasks t where t.id=task
 union select c.user_id from public.task_contributors c where c.task_id=task
 union select l.author_id from public.work_logs l where l.task_id=task
 union select r.previous_assignee from public.task_reassignments r where r.task_id=task and (not worked or r.previous_progress>0)
 union select a.user_id from public.point_awards a where a.task_id=task
$$;
-- Lock order is project, then task, matching save_task.
create function worksync_private.lock_task(w uuid,task uuid) returns public.tasks
language plpgsql security definer set search_path='' as $$
declare t public.tasks;
begin
 if worksync_private.role_for(w) is null then raise exception 'Workspace access required'; end if;
 perform 1 from public.projects p where p.workspace_id=w and p.status<>'Archived'
 and p.id=(select x.project_id from public.tasks x where x.id=task and x.workspace_id=w) for update;
 if not found then raise exception 'Task unavailable or project archived'; end if;
 select * into t from public.tasks x where x.id=task and x.workspace_id=w for update;
 return t;
end $$;
create function worksync_private.check_reviewer(t public.tasks) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not (worksync_private.role_for(t.workspace_id) in ('owner','admin') or t.reviewer_id is not distinct from auth.uid())
 then raise exception 'Only the assigned reviewer or a manager can award points'; end if;
 if auth.uid() in (select worksync_private.task_people(t.id,true))
 then raise exception 'You worked on this task. Another member must review it.'; end if;
end $$;
-- Moves the balance of one approval to the requested shares by appending the differences.
create function worksync_private.allocate_points(review public.task_reviews,shares jsonb,total numeric,entry_kind text,note text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if jsonb_typeof(shares) is distinct from 'array' then raise exception 'Distribute the approved points'; end if;
 if exists(select from jsonb_to_recordset(shares) s(user_id uuid,points numeric) where s.user_id is null or s.points is null or s.points<=0 or s.points<>round(s.points,2))
 then raise exception 'Enter positive points with up to two decimal places'; end if;
 if (select count(*)<>count(distinct s.user_id) from jsonb_to_recordset(shares) s(user_id uuid)) then raise exception 'List each contributor once'; end if;
 if (select coalesce(sum(s.points),0) from jsonb_to_recordset(shares) s(points numeric))<>total
 then raise exception 'Distributed points must total %',total; end if;
 if exists(select from jsonb_to_recordset(shares) s(user_id uuid) where s.user_id=auth.uid()) then raise exception 'You cannot award points to yourself'; end if;
 if exists(select from jsonb_to_recordset(shares) s(user_id uuid) where s.user_id not in (select worksync_private.task_people(review.task_id,false)))
 then raise exception 'Only people who worked on this task can receive points'; end if;
 insert into public.point_awards(workspace_id,project_id,task_id,review_id,user_id,points,kind,reason,actor_id)
 select review.workspace_id,review.project_id,review.task_id,review.id,coalesce(s.user_id,held.user_id),
 coalesce(s.points,0)-coalesce(held.points,0),entry_kind,note,auth.uid()
 from jsonb_to_recordset(shares) s(user_id uuid,points numeric)
 full join (select a.user_id,sum(a.points) as points from public.point_awards a where a.review_id=review.id group by a.user_id) held on held.user_id=s.user_id
 where coalesce(s.points,0)<>coalesce(held.points,0);
 if not found then raise exception 'The distribution has not changed'; end if;
end $$;

create function public.approve_task(w uuid,task uuid,shares jsonb,note text,expected_revision integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare t public.tasks:=worksync_private.lock_task(w,task); review public.task_reviews;
begin
 perform worksync_private.check_reviewer(t);
 if t.status='Completed' then raise exception 'This task is already approved'; end if;
 if t.status<>'In Review' then raise exception 'Only submitted work can be approved'; end if;
 if t.revision is distinct from expected_revision then raise exception 'Task changed. Reload it before approving.'; end if;
 insert into public.task_reviews(workspace_id,project_id,task_id,reviewer_id,decision,comment,points,submitted_by,submitted_at,deadline)
 values(w,t.project_id,t.id,auth.uid(),'Approved',btrim(coalesce(note,'')),t.points,t.assignee_id,t.submitted_at,t.deadline) returning * into review;
 perform worksync_private.allocate_points(review,shares,t.points,'Award','');
 update public.tasks set status='Completed' where id=t.id;
 return review.id;
end $$;
create function public.request_changes(w uuid,task uuid,note text,expected_revision integer) returns void
language plpgsql security definer set search_path='' as $$
declare t public.tasks:=worksync_private.lock_task(w,task);
begin
 if not (worksync_private.role_for(w) in ('owner','admin') or t.reviewer_id is not distinct from auth.uid()) then raise exception 'Only the reviewer or a manager may return work for changes'; end if;
 if t.status<>'In Review' or t.revision is distinct from expected_revision then raise exception 'Task changed. Reload it before reviewing.'; end if;
 if nullif(btrim(note),'') is null then raise exception 'Describe the changes needed'; end if;
 insert into public.task_reviews(workspace_id,project_id,task_id,reviewer_id,decision,comment,submitted_by,submitted_at,deadline)
 values(w,t.project_id,t.id,auth.uid(),'Changes requested',btrim(note),t.assignee_id,t.submitted_at,t.deadline);
 update public.tasks set status='In Progress' where id=t.id;
end $$;
create function public.correct_points(w uuid,task uuid,shares jsonb,note text,expected_entry bigint) returns void
language plpgsql security definer set search_path='' as $$
declare t public.tasks:=worksync_private.lock_task(w,task); review public.task_reviews;
begin
 perform worksync_private.check_reviewer(t);
 select * into review from public.task_reviews r where r.task_id=t.id and r.decision='Approved' and r.revoked_at is null;
 if not found then raise exception 'Only approved work has points to correct'; end if;
 if (select max(a.id) from public.point_awards a where a.review_id=review.id) is distinct from expected_entry
 then raise exception 'Points changed. Reload before correcting them.'; end if;
 if nullif(btrim(note),'') is null then raise exception 'Give a reason for the correction'; end if;
 perform worksync_private.allocate_points(review,shares,review.points,'Correction',btrim(note));
end $$;
create function public.reopen_task(w uuid,task uuid,note text,expected_revision integer) returns void
language plpgsql security definer set search_path='' as $$
declare t public.tasks:=worksync_private.lock_task(w,task); review public.task_reviews;
begin
 if worksync_private.role_for(w)='member' then raise exception 'Only managers may reopen completed work'; end if;
 if t.status<>'Completed' or t.revision is distinct from expected_revision then raise exception 'Task changed. Reload it before reopening.'; end if;
 if nullif(btrim(note),'') is null then raise exception 'Give a reason for reopening this task'; end if;
 if exists(select from public.task_dependencies d join public.tasks x on x.id=d.task_id where d.depends_on=t.id and x.status in ('In Progress','In Review'))
 then raise exception 'Pause dependent tasks that are in progress or in review before reopening this one'; end if;
 -- Work completed before reviews existed has no approval to reverse.
 update public.task_reviews r set revoked_at=clock_timestamp() where r.task_id=t.id and r.decision='Approved' and r.revoked_at is null returning * into review;
 if found then perform worksync_private.allocate_points(review,'[]',0,'Reversal',btrim(note)); end if;
 insert into public.task_reviews(workspace_id,project_id,task_id,reviewer_id,decision,comment)
 values(w,t.project_id,t.id,auth.uid(),'Reopened',btrim(note));
 update public.tasks set status=case when exists(select from public.task_dependencies d join public.tasks x on x.id=d.depends_on
 where d.task_id=t.id and x.status<>'Completed') then 'To Do' else 'In Progress' end where id=t.id;
end $$;
create function public.reassign_task(w uuid,task uuid,person uuid,note text,work_done text,work_left text,expected_revision integer) returns void
language plpgsql security definer set search_path='' as $$
declare t public.tasks:=worksync_private.lock_task(w,task);
begin
 if worksync_private.role_for(w)='member' then raise exception 'Only managers may reassign work'; end if;
 if t.status in ('In Review','Completed','Cancelled') then raise exception 'Only open work can be reassigned'; end if;
 if t.revision is distinct from expected_revision then raise exception 'Task changed. Reload it before reassigning.'; end if;
 if person is null or person=t.assignee_id then raise exception 'Choose a different assignee'; end if;
 if person=t.reviewer_id then raise exception 'Choose another reviewer before assigning this task to its reviewer'; end if;
 if not exists(select from public.project_members m where m.workspace_id=w and m.project_id=t.project_id and m.user_id=person)
 then raise exception 'Choose a member of this project'; end if;
 if nullif(btrim(note),'') is null then raise exception 'Give a reason for the reassignment'; end if;
 if nullif(btrim(work_left),'') is null then raise exception 'Describe the remaining work'; end if;
 if t.progress>0 and nullif(btrim(work_done),'') is null then raise exception 'Describe the work completed so far'; end if;
 insert into public.task_reassignments(workspace_id,project_id,task_id,previous_assignee,new_assignee,actor_id,reason,previous_progress,completed_work,remaining_work,original_deadline)
 values(w,t.project_id,t.id,t.assignee_id,person,auth.uid(),btrim(note),t.progress,btrim(coalesce(work_done,'')),btrim(work_left),t.original_deadline);
 delete from public.task_contributors c where c.task_id=t.id and c.user_id=person;
 update public.tasks set assignee_id=person where id=t.id;
end $$;

-- Unplanned work earns points but was never in the plan, so it stays out of progress on both sides.
create view public.task_points with (security_invoker=true) as
select t.id as task_id,t.workspace_id,t.project_id,t.module_id,t.feature_id,t.assignee_id,t.status,t.points,
 coalesce(r.points,0) as accepted,
 exists(select from public.work_logs l where l.task_id=t.id and l.category is not null) as unplanned
from public.tasks t left join public.task_reviews r on r.task_id=t.id and r.decision='Approved' and r.revoked_at is null;
create view public.progress_totals with (security_invoker=true) as
select workspace_id,project_id,module_id,feature_id,
 case when grouping(module_id)=1 then 'project' when grouping(feature_id)=1 then 'module' else 'feature' end as level,
 sum(points) as planned,sum(accepted) as accepted,round(100.0*sum(accepted)/sum(points),1) as percent
from public.task_points where not unplanned and status<>'Cancelled'
group by grouping sets((workspace_id,project_id),(workspace_id,project_id,module_id),(workspace_id,project_id,module_id,feature_id))
having (grouping(module_id)=1 or module_id is not null) and (grouping(feature_id)=1 or feature_id is not null);

-- One row per person for a project, or for the whole workspace when project is null.
create function public.contribution_report(w uuid,project uuid default null)
returns table(user_id uuid,accepted numeric,planned numeric,unplanned numeric,share numeric,remaining bigint,completed bigint,on_time bigint,with_deadline bigint,taken_over bigint)
language sql stable security invoker set search_path='' as $$
 with points as (
  select a.user_id,sum(a.points) as accepted,coalesce(sum(a.points) filter(where p.unplanned),0) as unplanned
  from public.point_awards a join public.task_points p on p.task_id=a.task_id
  where a.workspace_id=w and (project is null or a.project_id=project) group by a.user_id
 ), workload as (
  select p.assignee_id as user_id,sum(p.points) as remaining from public.task_points p join public.projects j on j.id=p.project_id
  where p.workspace_id=w and (project is null or p.project_id=project) and p.status not in ('Completed','Cancelled') and j.status<>'Archived' group by p.assignee_id
 ), finished as (
  -- Judged on submission, so a slow review never makes work late.
  select r.submitted_by as user_id,count(*) as completed,count(r.deadline) as with_deadline,
  count(*) filter(where (r.submitted_at at time zone 'UTC')::date<=r.deadline) as on_time
  from public.task_reviews r where r.workspace_id=w and (project is null or r.project_id=project)
  and r.decision='Approved' and r.revoked_at is null group by r.submitted_by
 ), takeovers as (
  select r.new_assignee as user_id,count(distinct r.task_id) as taken_over from public.task_reassignments r
  where r.workspace_id=w and (project is null or r.project_id=project) group by r.new_assignee
 ), people as (
  select m.user_id from public.project_members m where m.workspace_id=w and (project is null or m.project_id=project)
  union select x.user_id from points x union select x.user_id from workload x
  union select x.user_id from finished x union select x.user_id from takeovers x
 )
 select people.user_id,coalesce(p.accepted,0),coalesce(p.accepted-p.unplanned,0),coalesce(p.unplanned,0),
 coalesce(round(100*p.accepted/nullif(sum(p.accepted) over(),0),2),0),
 coalesce(l.remaining,0),coalesce(f.completed,0),coalesce(f.on_time,0),coalesce(f.with_deadline,0),coalesce(o.taken_over,0)
 from people left join points p on p.user_id=people.user_id left join workload l on l.user_id=people.user_id
 left join finished f on f.user_id=people.user_id left join takeovers o on o.user_id=people.user_id
 order by 2 desc,1
$$;
revoke all on public.task_points,public.progress_totals from public,anon,authenticated;
grant select on public.task_points,public.progress_totals to authenticated;
revoke all on function worksync_private.keep_record(),worksync_private.check_award_total(),worksync_private.task_people(uuid,boolean),worksync_private.lock_task(uuid,uuid),
 worksync_private.check_reviewer(public.tasks),worksync_private.allocate_points(public.task_reviews,jsonb,numeric,text,text),
 public.approve_task(uuid,uuid,jsonb,text,integer),public.request_changes(uuid,uuid,text,integer),public.correct_points(uuid,uuid,jsonb,text,bigint),
 public.reopen_task(uuid,uuid,text,integer),public.reassign_task(uuid,uuid,uuid,text,text,text,integer),public.contribution_report(uuid,uuid) from public,anon,authenticated;
grant execute on function public.approve_task(uuid,uuid,jsonb,text,integer),public.request_changes(uuid,uuid,text,integer),public.correct_points(uuid,uuid,jsonb,text,bigint),
 public.reopen_task(uuid,uuid,text,integer),public.reassign_task(uuid,uuid,uuid,text,text,text,integer),public.contribution_report(uuid,uuid) to authenticated;
commit;

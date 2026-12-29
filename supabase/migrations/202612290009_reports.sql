begin;
-- Working calendar. Days are always counted in the workspace timezone.
alter table public.workspaces
 add column timezone text not null default 'Asia/Kolkata',
 add column weekend smallint[] not null default '{0,6}',
 add constraint workspace_weekend check(weekend <@ array[0,1,2,3,4,5,6]::smallint[] and array_position(weekend,null) is null
 and not (weekend @> array[0,1,2,3,4,5,6]::smallint[]));
create function worksync_private.check_timezone() returns trigger
language plpgsql set search_path='' as $$
begin
 if not exists(select from pg_catalog.pg_timezone_names where name=new.timezone) then raise exception 'Choose a valid timezone'; end if;
 return new;
end $$;
create trigger check_timezone before insert or update of timezone on public.workspaces for each row execute function worksync_private.check_timezone();
grant update(timezone,weekend) on public.workspaces to authenticated;

create table public.holidays (
 workspace_id uuid not null references public.workspaces on delete cascade,
 day date not null,
 name text not null check(char_length(btrim(name)) between 1 and 80),
 primary key(workspace_id,day)
);
create table public.leave_requests (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,
 user_id uuid not null default auth.uid(),
 start_date date not null,
 end_date date not null,
 reason text not null default '' check(char_length(reason)<=500),
 status text not null default 'Pending' check(status in ('Pending','Approved','Declined')),
 decided_by uuid references public.profiles(id),
 decided_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade,
 check(end_date>=start_date and end_date-start_date<366),
 check((status='Pending')=(decided_at is null))
);
create index leave_person on public.leave_requests(workspace_id,user_id,start_date);
alter table public.holidays enable row level security;
alter table public.leave_requests enable row level security;
revoke all on public.holidays,public.leave_requests from public,anon,authenticated;
grant select,delete on public.holidays,public.leave_requests to authenticated;
grant insert(workspace_id,day,name) on public.holidays to authenticated;
grant insert(workspace_id,start_date,end_date,reason) on public.leave_requests to authenticated;
create policy holiday_read on public.holidays for select to authenticated using (worksync_private.role_for(workspace_id) is not null);
create policy holiday_add on public.holidays for insert to authenticated with check (worksync_private.role_for(workspace_id) in ('owner','admin'));
create policy holiday_remove on public.holidays for delete to authenticated using (worksync_private.role_for(workspace_id) in ('owner','admin'));
-- Reasons can be personal, so only the person and managers see requests.
create policy leave_read on public.leave_requests for select to authenticated using (
 worksync_private.role_for(workspace_id) in ('owner','admin') or (user_id=auth.uid() and worksync_private.role_for(workspace_id) is not null));
create policy leave_add on public.leave_requests for insert to authenticated with check (user_id=auth.uid() and worksync_private.role_for(workspace_id) is not null);
create policy leave_withdraw on public.leave_requests for delete to authenticated using (user_id=auth.uid() and status='Pending' and worksync_private.role_for(workspace_id) is not null);

create function public.decide_leave(w uuid,leave uuid,approve boolean) returns void
language plpgsql security definer set search_path='' as $$
declare actor text:=worksync_private.role_for(w);
begin
 if actor is null or actor='member' then raise exception 'Only managers can decide leave'; end if;
 if approve is null then raise exception 'Approve or decline this request'; end if;
 -- The owner has nobody above them. Admins need another manager.
 if actor<>'owner' and exists(select from public.leave_requests where id=leave and user_id=auth.uid()) then raise exception 'Another manager must decide your leave'; end if;
 update public.leave_requests set status=case when approve then 'Approved' else 'Declined' end,decided_by=auth.uid(),decided_at=clock_timestamp()
 where id=leave and workspace_id=w;
 if not found then raise exception 'Leave request unavailable'; end if;
end $$;
-- Approved dates without the reason, for streaks and availability.
create function worksync_private.leave_days(w uuid) returns table(user_id uuid,start_date date,end_date date)
language sql stable security definer set search_path='' as $$
 select l.user_id,l.start_date,l.end_date from public.leave_requests l
 where l.workspace_id=w and l.status='Approved' and worksync_private.role_for(w) is not null
$$;

-- Meaningful work only. Sign-ins are never recorded, and administrative edits, assignments and undone checklist items are left out.
-- A task change saved by a work log appears once, as the log. Review outcomes come from task_reviews.
create view public.member_activity with (security_invoker=true) as
select l.workspace_id,l.project_id,l.task_id,l.author_id as user_id,l.work_date as day,'Work log' as kind,l.id::text as ref,l.completed_work as detail,l.minutes,l.created_at
from public.work_logs l
union all
select r.workspace_id,r.project_id,r.task_id,r.reviewer_id,(r.created_at at time zone s.timezone)::date,'Review',r.id::text,
 r.decision||case when r.comment<>'' then ': '||r.comment else '' end,null,r.created_at
from public.task_reviews r join public.workspaces s on s.id=r.workspace_id
union all
select h.workspace_id,h.project_id,h.task_id,h.actor_id,(h.created_at at time zone s.timezone)::date,
 case h.action when 'Status changed' then 'Status change' when 'Commented' then 'Comment' when 'File attached' then 'File'
 when 'Checklist updated' then 'Checklist' when 'Created' then 'Task created' else 'Progress update' end,'',
 case h.action when 'Status changed' then (h.before_data->>'status')||' → '||(h.after_data->>'status') when 'Commented' then h.after_data->>'body'
 when 'File attached' then h.after_data->>'filename' when 'Checklist updated' then h.after_data->>'label' when 'Created' then ''
 else (h.before_data->>'progress')||'% → '||(h.after_data->>'progress')||'%' end,null,h.created_at
from public.task_history h join public.workspaces s on s.id=h.workspace_id
where h.actor_id is not null and not exists(select from public.work_log_history v where v.task_event_id=h.id) and (
 h.action in ('Created','Commented','File attached')
 or (h.action='Checklist updated' and h.after_data->>'checked'='true' and h.before_data->>'checked'='false')
 or (h.action='Status changed' and h.before_data->>'status' not in ('In Review','Completed'))
 or (h.action='Edited' and h.before_data->>'progress'<>h.after_data->>'progress'));
-- Repeating the same kind of change on one task counts once a day, so toggling cannot inflate totals.
create view public.member_days with (security_invoker=true) as
select workspace_id,project_id,user_id,day,count(distinct (task_id,kind,ref)) as items,
 count(*) filter(where kind='Work log') as logs,count(*) filter(where kind='Review') as reviews,
 coalesce(sum(minutes),0) as minutes,count(distinct task_id) as tasks
from public.member_activity group by workspace_id,project_id,user_id,day;

-- Counts active days between breaks. A working day without activity breaks a streak. Weekends, holidays and approved
-- leave neither break nor extend it, though work on those days counts. Today only counts once there is activity.
create function public.member_streaks(w uuid,person uuid) returns table(current_streak bigint,longest_streak bigint,working_days bigint)
language sql stable security invoker set search_path='' as $$
 with place as (select s.weekend,(now() at time zone s.timezone)::date as today from public.workspaces s where s.id=w),
 active as (select distinct d.day from public.member_days d,place where d.workspace_id=w and d.user_id=person and d.day<=place.today),
 calendar as (
  select g::date as day,a.day is not null as active,
  not (extract(dow from g)::smallint=any(place.weekend)) and not exists(select from public.holidays h where h.workspace_id=w and h.day=g::date)
  and not exists(select from worksync_private.leave_days(w) l where l.user_id=person and g::date between l.start_date and l.end_date) as working,
  g::date=place.today as is_today
  from place cross join lateral generate_series((select min(x.day) from active x)::timestamp,place.today::timestamp,interval '1 day') g
  left join active a on a.day=g::date
 ), runs as (select c.*,count(*) filter(where c.working and not c.active and not c.is_today) over(order by c.day) as run from calendar c),
 lengths as (select run,count(*) filter(where active) as days from runs group by run)
 select coalesce((select days from lengths order by run desc limit 1),0),coalesce((select max(days) from lengths),0),
 (select count(*) from calendar where active and working)
$$;

drop function public.contribution_report(uuid,uuid);
-- Date limits apply to approvals, handovers and logs. Remaining work is always the current amount.
create function public.contribution_report(w uuid,project uuid default null,from_day date default null,to_day date default null)
returns table(user_id uuid,accepted numeric,planned numeric,unplanned numeric,share numeric,remaining bigint,completed bigint,on_time bigint,with_deadline bigint,taken_over bigint,transferred bigint,minutes bigint)
language sql stable security invoker set search_path='' as $$
 with place as (select s.timezone from public.workspaces s where s.id=w),
 approvals as (
  select r.* from public.task_reviews r,place where r.workspace_id=w and (project is null or r.project_id=project) and r.decision='Approved' and r.revoked_at is null
  and (from_day is null or (r.created_at at time zone place.timezone)::date>=from_day) and (to_day is null or (r.created_at at time zone place.timezone)::date<=to_day)
 ), points as (
  select a.user_id,sum(a.points) as accepted,coalesce(sum(a.points) filter(where p.unplanned),0) as unplanned
  from public.point_awards a join approvals r on r.id=a.review_id join public.task_points p on p.task_id=a.task_id group by a.user_id
 ), workload as (
  select p.assignee_id as user_id,sum(p.points) as remaining from public.task_points p join public.projects j on j.id=p.project_id
  where p.workspace_id=w and (project is null or p.project_id=project) and p.status not in ('Completed','Cancelled') and j.status<>'Archived' group by p.assignee_id
 ), finished as (
  -- Judged on submission, so a slow review never makes work late.
  select r.submitted_by as user_id,count(*) as completed,count(r.deadline) as with_deadline,
  count(*) filter(where (r.submitted_at at time zone place.timezone)::date<=r.deadline) as on_time
  from approvals r,place group by r.submitted_by
 ), handovers as (
  select r.* from public.task_reassignments r,place where r.workspace_id=w and (project is null or r.project_id=project)
  and (from_day is null or (r.created_at at time zone place.timezone)::date>=from_day) and (to_day is null or (r.created_at at time zone place.timezone)::date<=to_day)
 ), received as (select h.new_assignee as user_id,count(distinct h.task_id) as tasks from handovers h group by h.new_assignee),
 given as (select h.previous_assignee as user_id,count(distinct h.task_id) as tasks from handovers h group by h.previous_assignee),
 time_spent as (
  select l.author_id as user_id,sum(l.minutes) as minutes from public.work_logs l where l.workspace_id=w and (project is null or l.project_id=project)
  and (from_day is null or l.work_date>=from_day) and (to_day is null or l.work_date<=to_day) group by l.author_id
 ), people as (
  select m.user_id from public.project_members m where m.workspace_id=w and (project is null or m.project_id=project)
  union select x.user_id from points x union select x.user_id from workload x union select x.user_id from finished x
  union select x.user_id from received x union select x.user_id from given x union select x.user_id from time_spent x
 )
 select people.user_id,coalesce(p.accepted,0),coalesce(p.accepted-p.unplanned,0),coalesce(p.unplanned,0),
 coalesce(round(100*p.accepted/nullif(sum(p.accepted) over(),0),2),0),
 coalesce(l.remaining,0),coalesce(f.completed,0),coalesce(f.on_time,0),coalesce(f.with_deadline,0),coalesce(i.tasks,0),coalesce(o.tasks,0),coalesce(t.minutes,0)
 from people left join points p on p.user_id=people.user_id left join workload l on l.user_id=people.user_id
 left join finished f on f.user_id=people.user_id left join received i on i.user_id=people.user_id
 left join given o on o.user_id=people.user_id left join time_spent t on t.user_id=people.user_id
 order by 2 desc,1
$$;

-- Rebuilds progress for past days from the task snapshots and the points ledger. Older complexity names use the current scale.
create function public.progress_history(w uuid,project uuid,from_day date,to_day date,step integer default 7) returns jsonb
language sql stable security invoker set search_path='' as $$
 with days as (
  select g::date as day,((g::date+1)::timestamp at time zone s.timezone) as ends from public.workspaces s,
  generate_series(to_day::timestamp,from_day::timestamp,make_interval(days=>-greatest(step,1))) g where s.id=w and to_day-from_day<=1100
 ), snapshots as (
  select h.project_id,h.after_data->>'status' as status,
  case h.after_data->>'complexity' when 'Very Easy' then 1 when 'Easy' then 2 when 'Low' then 2 when 'Medium' then 3 when 'Hard' then 5 when 'High' then 5 when 'Very Hard' then 8 when 'Large' then 13 end as points,
  case when h.action='Imported' then t.created_at else h.created_at end as since,lead(h.created_at) over(partition by h.task_id order by h.created_at,h.id) as until
  from public.task_history h join public.tasks t on t.id=h.task_id join public.task_points p on p.task_id=h.task_id
  where h.workspace_id=w and (project is null or h.project_id=project) and h.after_data ? 'task_code' and not p.unplanned
 ), planned as (
  select d.day,s.project_id,sum(s.points) as points from days d join snapshots s on s.since<d.ends and (s.until is null or s.until>=d.ends)
  where s.status<>'Cancelled' group by d.day,s.project_id
 ), earned as (
  select d.day,a.project_id,sum(a.points) as points from days d join public.point_awards a on a.created_at<d.ends join public.task_points p on p.task_id=a.task_id
  where a.workspace_id=w and (project is null or a.project_id=project) and not p.unplanned group by d.day,a.project_id
 )
 select coalesce(jsonb_agg(jsonb_build_object('day',p.day,'project_id',p.project_id,'planned',p.points,'accepted',coalesce(e.points,0)) order by p.day,p.project_id),'[]')
 from planned p left join earned e on e.day=p.day and e.project_id=p.project_id
$$;

create function public.dashboard_report(w uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 with place as (select (now() at time zone s.timezone)::date as today from public.workspaces s where s.id=w),
 open_tasks as (select t.* from public.tasks t join public.projects p on p.id=t.project_id where t.workspace_id=w and p.status<>'Archived')
 select jsonb_build_object('today',place.today,
 'metrics',(select jsonb_build_object('completed',count(*) filter(where status='Completed'),'pending',count(*) filter(where status not in ('Completed','Cancelled')),
  'overdue',count(*) filter(where status not in ('Completed','Cancelled') and deadline<place.today),'blocked',count(*) filter(where status='Blocked'),
  'reviews',count(*) filter(where status='In Review'),'projects',(select count(*) from public.projects where workspace_id=w and status='Active')) from open_tasks),
 'team',(select coalesce(jsonb_agg(to_jsonb(x) order by x.items desc,x.user_id),'[]') from (
  select m.user_id,coalesce(sum(d.items),0) as items,coalesce(sum(d.logs),0) as logs,coalesce(sum(d.tasks),0) as tasks,coalesce(sum(d.minutes),0) as minutes,
  exists(select from worksync_private.leave_days(w) l where l.user_id=m.user_id and place.today between l.start_date and l.end_date) as on_leave,
  (select jsonb_build_object('task_id',a.task_id,'kind',a.kind,'detail',left(a.detail,200),'at',a.created_at) from public.member_activity a
   where a.workspace_id=w and a.user_id=m.user_id and a.day=place.today order by a.kind='Work log' desc,a.created_at desc limit 1) as latest
  from public.workspace_members m left join public.member_days d on d.workspace_id=w and d.user_id=m.user_id and d.day=place.today
  where m.workspace_id=w and m.active group by m.user_id) x),
 'week',(select jsonb_agg(jsonb_build_object('day',g::date,'logs',coalesce(d.logs,0),'reviews',coalesce(d.reviews,0),'updates',coalesce(d.items-d.logs-d.reviews,0)) order by g)
  from generate_series(place.today::timestamp-interval '6 days',place.today::timestamp,interval '1 day') g
  left join (select day,sum(items) as items,sum(logs) as logs,sum(reviews) as reviews from public.member_days where workspace_id=w group by day) d on d.day=g::date)
 ) from place
$$;

create function public.member_profile(w uuid,person uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 with place as (select s.weekend,(now() at time zone s.timezone)::date as today from public.workspaces s where s.id=w)
 select jsonb_build_object('today',place.today,'streaks',(select to_jsonb(s) from public.member_streaks(w,person) s),
 'contribution',(select to_jsonb(c) from public.contribution_report(w) c where c.user_id=person),
 'tasks',(select jsonb_build_object('assigned',count(*) filter(where t.status<>'Cancelled'),'completed',count(*) filter(where t.status='Completed'),
  'bugs',count(*) filter(where t.status='Completed' and t.task_type='Bug')) from public.tasks t where t.workspace_id=w and t.assignee_id=person),
 'features',(select count(distinct t.feature_id) from public.tasks t where t.workspace_id=w and (
  exists(select from public.work_logs l where l.task_id=t.id and l.author_id=person)
  or (select coalesce(sum(a.points),0) from public.point_awards a where a.task_id=t.id and a.user_id=person)>0)),
 'days',(select coalesce(jsonb_object_agg(d.day,d.items),'{}') from (select x.day,sum(x.items) as items from public.member_days x
  where x.workspace_id=w and x.user_id=person and x.day between (place.today-interval '12 months')::date and place.today group by x.day) d),
 'leave',(select coalesce(jsonb_agg(distinct g::date),'[]') from worksync_private.leave_days(w) l,
  generate_series(greatest(l.start_date,(place.today-interval '12 months')::date)::timestamp,least(l.end_date,place.today)::timestamp,interval '1 day') g where l.user_id=person)
 ) from place where exists(select from public.workspace_members m where m.workspace_id=w and m.user_id=person)
$$;

create function public.workspace_report(w uuid,from_day date,to_day date,project uuid default null,person uuid default null,grain text default 'day') returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare tz text; today date;
begin
 select s.timezone,(now() at time zone s.timezone)::date into tz,today from public.workspaces s where s.id=w;
 if not found then raise exception 'Workspace access required'; end if;
 if from_day is null or to_day is null or from_day>to_day or to_day-from_day>1100 then raise exception 'Choose a date range of up to three years'; end if;
 if grain is null or grain not in ('day','week','month') then raise exception 'Choose daily, weekly or monthly'; end if;
 return jsonb_build_object('today',today,
 'members',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.contribution_report(w,project,from_day,to_day) c), -- Everyone, so one member can be compared with the team.
 'projects',(select coalesce(jsonb_agg(to_jsonb(x) order by x.deadline nulls last,x.name),'[]') from (
  select p.id,p.name,p.status,p.deadline,coalesce(g.planned,0) as planned,coalesce(g.accepted,0) as accepted,g.percent,
  count(t.id) filter(where t.status not in ('Completed','Cancelled')) as open_tasks,
  count(t.id) filter(where t.status not in ('Completed','Cancelled') and t.deadline<today) as overdue,
  coalesce(sum(t.points) filter(where t.status not in ('Completed','Cancelled')),0) as remaining
  from public.projects p left join public.progress_totals g on g.level='project' and g.project_id=p.id
  left join public.tasks t on t.project_id=p.id and (person is null or t.assignee_id=person)
  where p.workspace_id=w and (project is null and p.status<>'Archived' or p.id=project)
  and (person is null or exists(select from public.project_members m where m.project_id=p.id and m.user_id=person))
  group by p.id,g.planned,g.accepted,g.percent) x),
 'summary',(select coalesce(jsonb_agg(to_jsonb(x) order by x.period),'[]') from (
  select g::date as period,coalesce(a.items,0) as items,coalesce(a.logs,0) as logs,coalesce(a.minutes,0) as minutes,coalesce(a.people,0) as people,
  coalesce(c.completed,0) as completed,coalesce(e.points,0) as points
  from generate_series(date_trunc(grain,from_day::timestamp),to_day::timestamp,('1 '||grain)::interval) g
  left join (select date_trunc(grain,d.day::timestamp) as start,sum(d.items) as items,sum(d.logs) as logs,sum(d.minutes) as minutes,count(distinct d.user_id) as people
   from public.member_days d where d.workspace_id=w and d.day between from_day and to_day and (project is null or d.project_id=project) and (person is null or d.user_id=person) group by 1) a on a.start=g
  left join (select date_trunc(grain,r.created_at at time zone tz) as start,count(*) as completed from public.task_reviews r
   where r.workspace_id=w and r.decision='Approved' and r.revoked_at is null and (r.created_at at time zone tz)::date between from_day and to_day
   and (project is null or r.project_id=project) and (person is null or r.submitted_by=person) group by 1) c on c.start=g
  left join (select date_trunc(grain,r.created_at at time zone tz) as start,sum(v.points) as points from public.task_reviews r join public.point_awards v on v.review_id=r.id
   where r.workspace_id=w and r.decision='Approved' and r.revoked_at is null and (r.created_at at time zone tz)::date between from_day and to_day
   and (project is null or r.project_id=project) and (person is null or v.user_id=person) group by 1) e on e.start=g) x),
 'deadlines',(select coalesce(jsonb_agg(to_jsonb(x) order by x.deadline,x.task_code),'[]') from (
  select t.id,t.task_code,t.name,t.project_id,t.assignee_id,t.status,t.original_deadline,t.deadline,f.finished,
  case when f.finished is not null then case when f.finished<=t.deadline then 'On time' else 'Late' end when t.deadline<today then 'Overdue' else 'Upcoming' end as result
  from public.tasks t join public.projects p on p.id=t.project_id cross join lateral (select case when t.status in ('In Review','Completed')
   then (coalesce(t.submitted_at,t.completed_at) at time zone tz)::date end as finished) f
  where t.workspace_id=w and t.status<>'Cancelled' and t.deadline between from_day and to_day and (project is null and p.status<>'Archived' or t.project_id=project) and (person is null or t.assignee_id=person)) x),
 'reassignments',(select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]') from (
  select r.id,r.task_id,t.task_code,t.name,r.project_id,r.previous_assignee,r.new_assignee,r.reason,r.previous_progress,r.created_at,(r.created_at at time zone tz)::date as day
  from public.task_reassignments r join public.tasks t on t.id=r.task_id where r.workspace_id=w and (r.created_at at time zone tz)::date between from_day and to_day
  and (project is null or r.project_id=project) and (person is null or person in (r.previous_assignee,r.new_assignee))) x),
 'unplanned',(select coalesce(jsonb_agg(to_jsonb(x) order by x.day desc,x.task_code),'[]') from (
  select t.id,t.task_code,t.name,t.project_id,l.author_id,l.category,l.work_date as day,coalesce(l.minutes,0) as minutes,t.status,p.accepted
  from public.work_logs l join public.tasks t on t.id=l.task_id join public.task_points p on p.task_id=t.id where l.workspace_id=w and l.category is not null
  and l.work_date between from_day and to_day and (project is null or l.project_id=project) and (person is null or l.author_id=person)) x)
 );
end $$;

revoke all on public.member_activity,public.member_days from public,anon,authenticated;
grant select on public.member_activity,public.member_days to authenticated;
revoke all on function worksync_private.check_timezone(),worksync_private.leave_days(uuid),public.decide_leave(uuid,uuid,boolean),public.member_streaks(uuid,uuid),
 public.contribution_report(uuid,uuid,date,date),public.progress_history(uuid,uuid,date,date,integer),public.dashboard_report(uuid),public.member_profile(uuid,uuid),
 public.workspace_report(uuid,date,date,uuid,uuid,text) from public,anon,authenticated;
grant execute on function worksync_private.leave_days(uuid),public.decide_leave(uuid,uuid,boolean),public.member_streaks(uuid,uuid),
 public.contribution_report(uuid,uuid,date,date),public.progress_history(uuid,uuid,date,date,integer),public.dashboard_report(uuid),public.member_profile(uuid,uuid),
 public.workspace_report(uuid,date,date,uuid,uuid,text) to authenticated;
commit;

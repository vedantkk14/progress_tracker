begin;
-- Notifications are written only by triggers and the alert scan below. Each person reads their own.
create table public.notifications (
 id bigint generated always as identity primary key,
 workspace_id uuid not null,
 user_id uuid not null,
 actor_id uuid references public.profiles(id) on delete set null,
 task_id uuid references public.tasks(id) on delete cascade,
 kind text not null,
 detail text not null default '',
 -- Identifies one occurrence of a condition, so repeated scans never repeat an alert.
 dedupe_key text,
 read_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade,
 unique(workspace_id,user_id,dedupe_key)
);
create index notifications_recent on public.notifications(workspace_id,user_id,id desc);
create index notifications_unread on public.notifications(workspace_id,user_id) where read_at is null;
create index notifications_task on public.notifications(task_id);
alter table public.notifications enable row level security;
revoke all on public.notifications from public,anon,authenticated;
grant select(id,workspace_id,user_id,actor_id,task_id,kind,detail,read_at,created_at) on public.notifications to authenticated;
create policy notification_read on public.notifications for select to authenticated
 using (user_id=auth.uid() and worksync_private.role_for(workspace_id) is not null);

create function public.read_notifications(w uuid,entry bigint default null) returns void
language sql security definer set search_path='' as $$
 update public.notifications set read_at=clock_timestamp()
 where workspace_id=w and user_id=auth.uid() and read_at is null and (entry is null or id=entry)
 and worksync_private.role_for(w) is not null
$$;

-- Nobody is told about their own action, and inactive members receive nothing.
create function worksync_private.notify(w uuid,person uuid,task uuid,kind text,detail text) returns void
language sql security definer set search_path='' as $$
 insert into public.notifications(workspace_id,user_id,actor_id,task_id,kind,detail)
 select w,m.user_id,auth.uid(),task,notify.kind,left(coalesce(notify.detail,''),500) from public.workspace_members m
 where m.workspace_id=w and m.user_id=person and m.active and m.user_id is distinct from auth.uid()
$$;

-- Days after "since", up to and including "until", on which this person was scheduled to work.
create function worksync_private.workdays(w uuid,person uuid,since date,until date) returns bigint
language sql stable security definer set search_path='' as $$
 select count(*) from public.workspaces s cross join lateral generate_series((since+1)::timestamp,until::timestamp,interval '1 day') g
 where s.id=w and not (extract(dow from g)::smallint=any(s.weekend))
 and not exists(select from public.holidays h where h.workspace_id=w and h.day=g::date)
 and not exists(select from public.leave_requests l where l.workspace_id=w and l.user_id=person and l.status='Approved' and g::date between l.start_date and l.end_date)
$$;

-- A blocked task alerts the project lead, and the assignees of open tasks that wait for it.
create function worksync_private.blocked_alerts(w uuid,task uuid default null) returns void
language sql security definer set search_path='' as $$
 insert into public.notifications(workspace_id,user_id,task_id,kind,detail,dedupe_key)
 select w,x.person,x.task_id,x.kind,left(x.detail,500),x.key from (
  select b.*,(select max(h.id) from public.task_history h where h.workspace_id=w and h.task_id=b.id and h.after_data->>'status'='Blocked' and h.before_data->>'status'<>'Blocked') as event
  from public.tasks b join public.projects p on p.id=b.project_id
  where b.workspace_id=w and b.status='Blocked' and p.status in ('Planning','Active') and (blocked_alerts.task is null or b.id=blocked_alerts.task)
 ) b cross join lateral (
  select p.lead_id as person,b.id as task_id,'Task blocked' as kind,b.blocker_reason as detail,'blocked:'||b.id||':'||b.event as key
  from public.projects p where p.id=b.project_id and p.lead_id is distinct from b.assignee_id
  union all
  select t.assignee_id,t.id,'Waiting on blocked task',b.task_code||' · '||b.name||': '||b.blocker_reason,'waiting:'||t.id||':'||b.id||':'||b.event
  from public.task_dependencies d join public.tasks t on t.id=d.task_id where d.depends_on=b.id and t.status not in ('Completed','Cancelled')
 ) x join public.workspace_members m on m.workspace_id=w and m.user_id=x.person and m.active
 where x.person is distinct from auth.uid() or blocked_alerts.task is null
 on conflict do nothing
$$;

-- Conditions that depend on time. Paused, completed and archived projects stay quiet.
create function worksync_private.time_alerts(w uuid) returns void
language sql security definer set search_path='' as $$
 with place as (select s.timezone as tz,(now() at time zone s.timezone)::date as today from public.workspaces s where s.id=w),
 active as (
  select t.*,p.lead_id,(t.submitted_at at time zone place.tz)::date as submitted_day from public.tasks t join public.projects p on p.id=t.project_id,place
  where t.workspace_id=w and p.status in ('Planning','Active') and t.status not in ('Completed','Cancelled')
 ), stalled as (
  -- Started work, or work whose start date has arrived. Comments and edits to the details are not progress.
  select a.*,greatest(
   (a.created_at at time zone place.tz)::date,a.start_date,
   (select max(l.created_at at time zone place.tz)::date from public.work_logs l where l.task_id=a.id),
   (select max(r.created_at at time zone place.tz)::date from public.task_reassignments r where r.task_id=a.id),
   (select max(h.created_at at time zone place.tz)::date from public.task_history h where h.workspace_id=w and h.task_id=a.id and (
    h.action in ('Status changed','File attached','Checklist updated') or h.before_data->>'progress'<>h.after_data->>'progress'))) as last_day
  from active a,place where (a.status='In Progress' or (a.status='To Do' and a.start_date<=place.today))
  and not exists(select from public.task_dependencies d join public.tasks x on x.id=d.depends_on where d.task_id=a.id and x.status<>'Completed')
 ), alerts as (
  select a.assignee_id as person,a.id,'Due soon' as kind,'Due '||to_char(a.deadline,'FMDD Mon YYYY') as detail,'due:'||a.id||':'||a.deadline as key
  from active a,place where a.status<>'In Review' and a.deadline between place.today and place.today+60 and worksync_private.workdays(w,a.assignee_id,place.today,a.deadline)<=2
  union all
  select x.person,a.id,'Overdue','Was due '||to_char(a.deadline,'FMDD Mon YYYY'),'overdue:'||a.id||':'||a.deadline
  from active a,place cross join lateral (select a.assignee_id union select a.lead_id) x(person) where a.status<>'In Review' and a.deadline<place.today
  union all
  select x.person,s.id,'No progress','No progress since '||to_char(s.last_day,'FMDD Mon YYYY'),'stalled:'||s.id||':'||s.last_day
  from stalled s,place cross join lateral (select s.assignee_id union select s.lead_id) x(person) where worksync_private.workdays(w,s.assignee_id,s.last_day,place.today-1)>=3
  union all
  select a.reviewer_id,a.id,'Review pending','Submitted '||to_char(a.submitted_day,'FMDD Mon YYYY'),'review:'||a.id||':'||a.submitted_at
  from active a,place where a.status='In Review' and worksync_private.workdays(w,a.reviewer_id,a.submitted_day,place.today-1)>=1
 )
 insert into public.notifications(workspace_id,user_id,task_id,kind,detail,dedupe_key)
 select w,a.person,a.id,a.kind,a.detail,a.key from alerts a
 join public.workspace_members m on m.workspace_id=w and m.user_id=a.person and m.active on conflict do nothing
$$;

create function worksync_private.task_notify() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  perform worksync_private.notify(new.workspace_id,new.assignee_id,new.id,'Assigned to you','');
 end if;
 if new.status='In Review' and (tg_op='INSERT' or old.status<>'In Review') then
  perform worksync_private.notify(new.workspace_id,new.reviewer_id,new.id,'Review requested','');
 elsif tg_op='UPDATE' and new.status<>old.status then
  if new.status='Completed' then
   perform worksync_private.notify(new.workspace_id,x.person,new.id,'Approved',
    case when x.points>0 then 'You earned '||trim_scale(x.points)||' of '||new.points||' points' else '' end)
   from (select e.person,sum(e.points) as points from (
     select new.assignee_id as person,0::numeric as points
     union all select a.user_id,a.points from public.point_awards a join public.task_reviews r on r.id=a.review_id
     where a.task_id=new.id and r.revoked_at is null) e group by e.person) x;
  elsif new.status='Blocked' then perform worksync_private.blocked_alerts(new.workspace_id,new.id);
  end if;
 end if;
 return null;
end $$;
-- Runs after task_audit, which records the event that identifies a block.
create trigger task_notify after insert or update of status on public.tasks for each row execute function worksync_private.task_notify();

create function worksync_private.record_notify() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='task_contributors' then
  perform worksync_private.notify(new.workspace_id,new.user_id,new.task_id,'Added as contributor','');
 elsif tg_table_name='task_reviews' then
  if new.decision='Changes requested' then
   perform worksync_private.notify(new.workspace_id,new.submitted_by,new.task_id,'Changes requested',new.comment);
  elsif new.decision='Reopened' then
   perform worksync_private.notify(new.workspace_id,x.person,new.task_id,'Reopened',new.comment) from (
    select t.assignee_id as person from public.tasks t where t.id=new.task_id
    union select a.user_id from public.point_awards a where a.task_id=new.task_id) x;
  end if;
 elsif tg_table_name='point_awards' then
  if new.kind='Correction' then
   perform worksync_private.notify(new.workspace_id,new.user_id,new.task_id,'Points corrected',
    case when new.points>0 then '+' else '' end||trim_scale(new.points)||' points. '||new.reason);
  end if;
 elsif tg_table_name='task_reassignments' then
  perform worksync_private.notify(new.workspace_id,new.new_assignee,new.task_id,'Reassigned to you',new.remaining_work);
  perform worksync_private.notify(new.workspace_id,new.previous_assignee,new.task_id,'Reassigned from you',new.reason);
 end if;
 return null;
end $$;
create trigger record_notify after insert on public.task_contributors for each row execute function worksync_private.record_notify();
create trigger record_notify after insert on public.task_reviews for each row execute function worksync_private.record_notify();
create trigger record_notify after insert on public.point_awards for each row execute function worksync_private.record_notify();
create trigger record_notify after insert on public.task_reassignments for each row execute function worksync_private.record_notify();

create function worksync_private.leave_notify() returns trigger
language plpgsql security definer set search_path='' as $$
declare dates text:=to_char(new.start_date,'FMDD Mon YYYY')||case when new.end_date>new.start_date then ' – '||to_char(new.end_date,'FMDD Mon YYYY') else '' end;
begin
 if tg_op='INSERT' then
  perform worksync_private.notify(new.workspace_id,m.user_id,null,'Leave requested',dates) from public.workspace_members m
  where m.workspace_id=new.workspace_id and m.active and m.role in ('owner','admin');
 elsif new.status<>old.status then
  perform worksync_private.notify(new.workspace_id,new.user_id,null,'Leave '||lower(new.status),dates);
 end if;
 return null;
end $$;
create trigger leave_notify after insert or update on public.leave_requests for each row execute function worksync_private.leave_notify();

-- A work date in the future would extend streaks early. The workspace timezone decides what today is.
create function worksync_private.check_work_date() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.work_date>(select (now() at time zone s.timezone)::date from public.workspaces s where s.id=new.workspace_id) then raise exception 'Choose today or an earlier date'; end if;
 return new;
end $$;
create trigger check_work_date before insert or update of work_date on public.work_logs for each row execute function worksync_private.check_work_date();

-- "Blocked" means nothing can move: every open task is blocked or waits for unfinished work.
create view public.project_health with (security_invoker=true) as
with facts as (
 select p.id,p.workspace_id,p.status,p.deadline,c.today,round(coalesce(g.percent,0)) as percent,
 count(t.id) as total,count(t.id) filter(where t.is_open) as open,count(t.id) filter(where t.is_open and (t.status='Blocked' or t.waiting)) as stuck,
 count(t.id) filter(where t.status='Blocked') as blocked,count(t.id) filter(where t.is_open and t.status<>'In Review' and t.deadline<c.today) as overdue,
 case when p.deadline>c.first_day and c.today>c.first_day then round(100.0*least(c.today-c.first_day,p.deadline-c.first_day)/(p.deadline-c.first_day)) else 0 end as elapsed
 from public.projects p join public.workspaces s on s.id=p.workspace_id
 cross join lateral (select (now() at time zone s.timezone)::date as today,coalesce(p.start_date,(p.created_at at time zone s.timezone)::date) as first_day) c
 left join public.progress_totals g on g.level='project' and g.project_id=p.id
 left join lateral (select x.id,x.status,x.deadline,x.status not in ('Completed','Cancelled') as is_open,
  exists(select from public.task_dependencies d join public.tasks y on y.id=d.depends_on where d.task_id=x.id and y.status<>'Completed') as waiting
  from public.tasks x where x.project_id=p.id and x.status<>'Cancelled') t on true
 where p.status<>'Archived' group by p.id,p.workspace_id,p.status,p.deadline,c.today,c.first_day,g.percent
)
select f.workspace_id,f.id as project_id,
 case when f.status='Completed' then 'Completed' when f.total>0 and f.open=0 then 'On Track' when f.open>0 and f.stuck=f.open then 'Blocked'
 when f.deadline<f.today then 'Delayed' when f.overdue>0 or f.blocked>0 or f.elapsed-f.percent>20 then 'At Risk' else 'On Track' end as health,
 case when f.status='Completed' then '{}'::text[] when f.total=0 and (f.deadline is null or f.deadline>=f.today) then array['No tasks yet']
 when f.total>0 and f.open=0 then array['All tasks are approved. Mark the project as completed.'] else array_remove(array[
  case when f.stuck=f.open and f.open>0 then 'Every open task is blocked or waiting' end,
  case when f.deadline<f.today then 'The deadline has passed' end,
  case when f.overdue>0 then f.overdue||case when f.overdue=1 then ' overdue task' else ' overdue tasks' end end,
  case when f.blocked>0 then f.blocked||case when f.blocked=1 then ' blocked task' else ' blocked tasks' end end,
  case when f.elapsed-f.percent>20 then f.percent||'% done with '||f.elapsed||'% of the time used' end],null) end as reasons
from facts f;

-- One small call shows whether anything changed, so open tabs do not download the workspace on a timer.
-- It also runs the time-based alerts, at most every 15 minutes, which avoids needing a scheduled job.
create table worksync_private.alert_runs (
 workspace_id uuid primary key references public.workspaces on delete cascade,
 ran_at timestamptz not null,
 day date not null
);
create index project_activity_recent on public.project_activity(workspace_id,created_at desc);
create index point_awards_recent on public.point_awards(workspace_id,id desc);
create function public.workspace_pulse(w uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare s public.workspaces; today date; unread bigint; version text;
begin
 if worksync_private.role_for(w) is null then return null; end if;
 select * into s from public.workspaces where id=w;
 today:=(now() at time zone s.timezone)::date;
 insert into worksync_private.alert_runs as r(workspace_id,ran_at,day) values(w,now(),today)
 on conflict(workspace_id) do update set ran_at=excluded.ran_at,day=excluded.day where r.ran_at<now()-interval '15 minutes' or r.day<>excluded.day;
 if found then
  perform worksync_private.time_alerts(w);
  perform worksync_private.blocked_alerts(w);
  delete from public.notifications n where n.workspace_id=w and n.read_at<now()-interval '90 days';
 end if;
 select count(*) into unread from public.notifications n where n.workspace_id=w and n.user_id=auth.uid() and n.read_at is null;
 select md5(concat_ws('|',today,s.name,s.timezone,s.weekend,unread,
  (select max(n.id) from public.notifications n where n.workspace_id=w and n.user_id=auth.uid()),
  (select max(h.created_at) from public.task_history h where h.workspace_id=w),
  (select max(a.created_at) from public.project_activity a where a.workspace_id=w),
  (select max(l.created_at) from public.work_log_history l where l.workspace_id=w),
  (select max(a.id) from public.point_awards a where a.workspace_id=w),
  (select string_agg(concat_ws(',',m.user_id,m.role,m.active,p.display_name,p.avatar_path),';' order by m.user_id)
   from public.workspace_members m join public.profiles p on p.id=m.user_id where m.workspace_id=w),
  (select string_agg(h.day||h.name,';' order by h.day) from public.holidays h where h.workspace_id=w),
  (select string_agg(l.id||l.status,';' order by l.id) from public.leave_requests l where l.workspace_id=w),
  (select string_agg(i.id::text,';' order by i.id) from public.invitations i where i.workspace_id=w and i.accepted_at is null and i.revoked_at is null and i.expires_at>now())
 )) into version;
 return jsonb_build_object('version',version,'unread',unread);
end $$;

revoke all on public.project_health from public,anon,authenticated;
grant select on public.project_health to authenticated;
revoke all on function public.read_notifications(uuid,bigint),public.workspace_pulse(uuid),worksync_private.notify(uuid,uuid,uuid,text,text),
 worksync_private.workdays(uuid,uuid,date,date),worksync_private.blocked_alerts(uuid,uuid),worksync_private.time_alerts(uuid),worksync_private.task_notify(),
 worksync_private.record_notify(),worksync_private.leave_notify(),worksync_private.check_work_date() from public,anon,authenticated;
grant execute on function public.read_notifications(uuid,bigint),public.workspace_pulse(uuid) to authenticated;
commit;

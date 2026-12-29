begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000001','owner@example.org',now()),
 ('00000000-0000-0000-0000-000000000002','ana@example.org',now()),
 ('00000000-0000-0000-0000-000000000003','ben@example.org',now()),
 ('00000000-0000-0000-0000-000000000004','outsider@example.org',now());
-- Reads one person's messages for a task, oldest first.
create function pg_temp.inbox(person uuid,task uuid) returns text[] language sql security definer as
 'select coalesce(array_agg(n.kind order by n.id),''{}'') from public.notifications n where n.user_id=$1 and n.task_id is not distinct from $2';
create function pg_temp.act(person uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub',person::text,true) $$;
set local role authenticated;
do $$
declare
 owner_id uuid:='00000000-0000-0000-0000-000000000001'; ana uuid:='00000000-0000-0000-0000-000000000002'; ben uuid:='00000000-0000-0000-0000-000000000003';
 w uuid; p uuid; a uuid; b uuid; leave uuid; person uuid; token text; pulse jsonb; first text; today date:=(now() at time zone 'Asia/Kolkata')::date;
 fields jsonb:='{"name":"API","status":"To Do","description":"","priority":"High","task_type":"Task","complexity":"Hard","progress":0}';
begin
 perform pg_temp.act(owner_id);
 w:=public.create_workspace('Team');
 foreach person in array array[ana,ben] loop
  perform pg_temp.act(owner_id);
  token:=public.create_invitation(w,case person when ana then 'ana' else 'ben' end||'@example.org','member');
  perform pg_temp.act(person); perform public.accept_invitation(token);
 end loop;
 perform pg_temp.act(owner_id);
 p:=public.save_project(w,null,jsonb_build_object('name','ERP','code','ERP','description','','priority','High','status','Active','client','','lead_id',owner_id),array[ana,ben]);
 assert (select health='On Track' and reasons=array['No tasks yet'] from public.project_health where project_id=p);
 fields:=fields||jsonb_build_object('assignee_id',ana,'reviewer_id',owner_id);
 a:=public.save_task(w,p,null,fields,array[ben],null,null);
 b:=public.save_task(w,p,null,fields||'{"name":"UI"}'||jsonb_build_object('assignee_id',ben),null,array[a],null);
 assert pg_temp.inbox(ana,a)=array['Assigned to you'] and pg_temp.inbox(ben,a)=array['Added as contributor'] and pg_temp.inbox(ben,b)=array['Assigned to you'];
 assert pg_temp.inbox(owner_id,a)='{}'; -- Their own action.

 -- Blocking reaches the lead and whoever waits for the task. Editing the reason does not repeat it.
 perform pg_temp.act(ana);
 perform public.move_task(w,a,'Blocked','No access',1);
 assert pg_temp.inbox(owner_id,a)=array['Task blocked'] and pg_temp.inbox(ben,b)=array['Assigned to you','Waiting on blocked task'];
 assert (select health='Blocked' from public.project_health where project_id=p);
 perform pg_temp.act(owner_id);
 perform public.save_task(w,p,a,fields||'{"blocker_reason":"Still no access"}',array[ben],null,2);
 pulse:=public.workspace_pulse(w);
 assert pg_temp.inbox(owner_id,a)=array['Task blocked'] and pg_temp.inbox(ben,b)=array['Assigned to you','Waiting on blocked task'],pg_temp.inbox(ben,b)::text;
 perform public.move_task(w,a,'In Progress',null,3);
 assert (select health='On Track' from public.project_health where project_id=p);

 -- Reassignment, review, changes, approval, correction and reopening.
 perform public.reassign_task(w,b,ana,'Ben is away','','All of it',1);
 assert pg_temp.inbox(ana,b)=array['Reassigned to you'] and pg_temp.inbox(ben,b)=array['Assigned to you','Waiting on blocked task','Reassigned from you'];
 perform pg_temp.act(ana);
 perform public.move_task(w,a,'In Review',null,4);
 assert pg_temp.inbox(owner_id,a)=array['Task blocked','Review requested'];
 perform pg_temp.act(owner_id);
 perform public.request_changes(w,a,'Add tests',5);
 perform pg_temp.act(ana);
 assert (select detail='Add tests' and actor_id=owner_id from public.notifications where kind='Changes requested');
 perform public.move_task(w,a,'In Review',null,6);
 perform pg_temp.act(owner_id);
 perform public.approve_task(w,a,jsonb_build_array(jsonb_build_object('user_id',ana,'points',3.5),jsonb_build_object('user_id',ben,'points',1.5)),'',7);
 perform public.correct_points(w,a,jsonb_build_array(jsonb_build_object('user_id',ana,'points',4),jsonb_build_object('user_id',ben,'points',1)),'Recount',(select max(id) from public.point_awards));
 perform public.reopen_task(w,a,'Regression',8);
 assert pg_temp.inbox(ana,a)=array['Assigned to you','Changes requested','Approved','Points corrected','Reopened'],pg_temp.inbox(ana,a)::text;
 assert pg_temp.inbox(ben,a)=array['Added as contributor','Approved','Points corrected','Reopened'];
 perform pg_temp.act(ben);
 assert (select detail='You earned 1.5 of 5 points' from public.notifications where kind='Approved') and (select detail='-0.5 points. Recount' from public.notifications where kind='Points corrected');

 -- Leave reaches the managers, and the decision reaches the person.
 insert into public.leave_requests(workspace_id,start_date,end_date,reason) values(w,today+30,today+31,'Private matter') returning id into leave;
 perform pg_temp.act(owner_id);
 perform public.decide_leave(w,leave,true);
 assert (select count(*)=1 from public.notifications where kind='Leave requested' and detail not like '%Private%');
 assert pg_temp.inbox(ben,null)=array['Leave approved'];

 -- Reading. People see and change only their own messages.
 perform pg_temp.act(ana);
 pulse:=public.workspace_pulse(w);
 assert (pulse->>'unread')::integer=6 and (select count(*)=6 and bool_and(user_id=ana) from public.notifications),pulse::text;
 assert public.workspace_pulse(w)=pulse; -- Nothing changed, so tabs stay idle.
 perform public.read_notifications(w,(select min(id) from public.notifications));
 assert (public.workspace_pulse(w)->>'unread')::integer=5 and public.workspace_pulse(w)->>'version'<>pulse->>'version';
 perform public.read_notifications(w);
 assert (public.workspace_pulse(w)->>'unread')::integer=0;
 perform pg_temp.act(ben);
 assert (public.workspace_pulse(w)->>'unread')::integer>0;
 begin update public.notifications set read_at=now(); raise exception 'Wrote notifications directly'; exception when insufficient_privilege then null; end;
 begin insert into public.notifications(workspace_id,user_id,kind) values(w,ana,'Fake'); raise exception 'Forged a notification'; exception when insufficient_privilege then null; end;
 -- Work cannot be dated in the future, which would extend a streak early.
 begin
  perform public.log_work(w,p,null,null,gen_random_uuid(),jsonb_build_object('completed_work','Tomorrow','work_date',today+1,'updated_progress',100,'category','Bug fix','reviewer_id',owner_id),null,null);
  raise exception 'Future work accepted';
 exception when raise_exception then assert sqlerrm='Choose today or an earlier date',sqlerrm; end;
 -- Every kind of change moves the version.
 perform pg_temp.act(owner_id);
 foreach token in array array['holiday','name','member','module'] loop
  first:=public.workspace_pulse(w)->>'version';
  if token='holiday' then insert into public.holidays(workspace_id,day,name) values(w,today+200,'Later');
  elsif token='name' then update public.workspaces set name='Studio' where id=w;
  elsif token='member' then perform public.manage_member(w,ben,'admin',true);
  else insert into public.modules(workspace_id,project_id,name) values(w,p,'HRMS'); end if;
  assert public.workspace_pulse(w)->>'version'<>first,token;
 end loop;
 delete from public.holidays;
 perform pg_temp.act('00000000-0000-0000-0000-000000000004');
 assert public.workspace_pulse(w) is null and not exists(select from public.notifications) and not exists(select from public.project_health);
 perform set_config('test.w',w::text,true); perform set_config('test.p',p::text,true); perform set_config('test.a',a::text,true); perform set_config('test.b',b::text,true);
end $$;
reset role;

-- Time-based alerts, checked on fixed distances from today by moving the working calendar and the records.
do $$
declare
 owner_id uuid:='00000000-0000-0000-0000-000000000001'; ana uuid:='00000000-0000-0000-0000-000000000002'; ben uuid:='00000000-0000-0000-0000-000000000003';
 w uuid:=current_setting('test.w'); p uuid:=current_setting('test.p'); a uuid:=current_setting('test.a'); b uuid:=current_setting('test.b');
 today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 perform pg_temp.act(owner_id);
 perform public.manage_member(w,ben,'member',true);
 update public.workspaces set weekend='{}' where id=w; -- Every day is scheduled, so the distances below do not depend on the date.
 alter table public.tasks disable trigger user;
 alter table public.task_reassignments disable trigger user;
 delete from public.notifications;
 -- a: in progress, silent since four days ago. b: waits for a, so it is not stalled itself.
 update public.tasks set created_at=now()-interval '9 days',status='In Progress' where id=a;
 update public.task_history set created_at=now()-interval '4 days' where task_id=a;
 perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)=array['No progress'] and pg_temp.inbox(owner_id,a)=array['No progress'] and pg_temp.inbox(ana,b)='{}',pg_temp.inbox(ana,a)::text;
 delete from public.notifications;
 -- A holiday or approved leave in between means only two scheduled days have passed.
 insert into public.holidays(workspace_id,day,name) values(w,today-2,'Holiday');
 perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)='{}';
 delete from public.holidays;
 insert into public.leave_requests(workspace_id,user_id,start_date,end_date,status,decided_at) values(w,ana,today-3,today-3,'Approved',now());
 perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)='{}';
 delete from public.leave_requests;
 -- A comment is not progress. A checked item is.
 insert into public.task_history(workspace_id,project_id,task_id,actor_id,action,after_data) values(w,p,a,ana,'Commented','{}');
 perform worksync_private.time_alerts(w); perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)=array['No progress'];
 delete from public.notifications;
 insert into public.task_history(workspace_id,project_id,task_id,actor_id,action,after_data) values(w,p,a,ana,'Checklist updated','{}');
 perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)='{}';

 -- Deadlines: two scheduled days ahead alerts, three does not. A new deadline alerts again.
 update public.tasks set deadline=today+3 where id=a; perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)='{}';
 insert into public.holidays(workspace_id,day,name) values(w,today+1,'Holiday'); perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)=array['Due soon'] and pg_temp.inbox(owner_id,a)='{}';
 update public.tasks set deadline=today-1 where id=a; perform worksync_private.time_alerts(w); perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)=array['Due soon','Overdue'] and pg_temp.inbox(owner_id,a)=array['Overdue'];
 assert (select health='At Risk' and reasons=array['1 overdue task'] from public.project_health where project_id=p);
 update public.projects set deadline=today-1 where id=p;
 assert (select health='Delayed' from public.project_health where project_id=p);
 update public.projects set deadline=today+10,start_date=today-10 where id=p;
 update public.tasks set deadline=null where id=a;
 assert (select health='At Risk' and reasons=array['0% done with 50% of the time used'] from public.project_health where project_id=p),(select reasons::text from public.project_health where project_id=p);
 update public.projects set status='Completed' where id=p;
 assert (select health='Completed' from public.project_health where project_id=p);

 -- Reviews remind after one full scheduled day. Paused projects and inactive people get nothing.
 delete from public.notifications;
 update public.tasks set status='In Review',submitted_at=now()-interval '2 days',deadline=today-1 where id=a;
 perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(owner_id,a)='{}';
 update public.projects set status='Active' where id=p;
 perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(owner_id,a)=array['Review pending'] and pg_temp.inbox(ana,a)='{}'; -- Submitted work is not chased as overdue.
 perform public.manage_member(w,ana,'member',false);
 update public.tasks set status='In Progress' where id=a;
 perform worksync_private.time_alerts(w);
 assert pg_temp.inbox(ana,a)='{}' and pg_temp.inbox(owner_id,a)=array['Review pending','Overdue'];
end $$;
rollback;

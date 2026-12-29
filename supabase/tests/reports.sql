begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000001','owner@example.org',now()),
 ('00000000-0000-0000-0000-000000000002','ana@example.org',now()),
 ('00000000-0000-0000-0000-000000000003','ben@example.org',now()),
 ('00000000-0000-0000-0000-000000000004','outsider@example.org',now());
set local role authenticated;
do $$
declare
 owner_id uuid:='00000000-0000-0000-0000-000000000001'; ana uuid:='00000000-0000-0000-0000-000000000002';
 ben uuid:='00000000-0000-0000-0000-000000000003'; outsider uuid:='00000000-0000-0000-0000-000000000004';
 w uuid; p uuid; p2 uuid; m uuid; f uuid; a uuid; b uuid; c uuid; u uuid; leave uuid; person uuid; token text; today date; monday date; r jsonb; d integer; s record;
 fields jsonb:='{"name":"API","status":"To Do","description":"","priority":"High","task_type":"Bug","complexity":"Hard","progress":0}';
begin
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 w:=public.create_workspace('Team');
 assert (select timezone='Asia/Kolkata' and weekend='{0,6}' from public.workspaces where id=w);
 foreach person in array array[ana,ben] loop
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  token:=public.create_invitation(w,case person when ana then 'ana' else 'ben' end||'@example.org','member');
  perform set_config('request.jwt.claim.sub',person::text,true);
  perform public.accept_invitation(token);
 end loop;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 today:=(now() at time zone 'Asia/Kolkata')::date;
 p:=public.save_project(w,null,'{"name":"ERP","code":"ERP","description":"","priority":"High","status":"Active","client":""}',array[ana,ben,owner_id]);
 p2:=public.save_project(w,null,'{"name":"Web","code":"WEB","description":"","priority":"High","status":"Active","client":""}',array[ana,ben,owner_id]);
 insert into public.modules(workspace_id,project_id,name) values(w,p,'HRMS') returning id into m;
 f:=public.save_feature(w,p,null,jsonb_build_object('name','Staff','module_id',m,'description','','priority','High','acceptance_criteria',''),null);
 fields:=fields||jsonb_build_object('assignee_id',ana,'reviewer_id',owner_id,'module_id',m,'feature_id',f,'deadline',today);
 a:=public.save_task(w,p,null,fields,null,null,null);
 b:=public.save_task(w,p,null,fields||jsonb_build_object('deadline',today-1,'complexity','Medium'),null,null,null);
 c:=public.save_task(w,p2,null,fields||'{"module_id":null,"feature_id":null,"deadline":null,"complexity":"Easy"}',null,null,null);

 -- Streaks. Ana works Monday to Thursday two weeks ago, leaves a gap, then works around a weekend, a holiday and leave.
 monday:=today-extract(isodow from today)::integer-20;
 perform set_config('request.jwt.claim.sub',ana::text,true);
 foreach d in array array[0,1,2,3, 7,8,9, 12] loop -- Friday 4 missing; Saturday 12 worked.
  perform public.log_work(w,p2,c,null,gen_random_uuid(),jsonb_build_object('completed_work','Day '||d,'work_date',monday+d,'updated_progress',0,'minutes',60),(select revision from public.tasks where id=c),null);
 end loop;
 select * into s from public.member_streaks(w,ana);
 assert s.longest_streak=4 and s.working_days=7,s::text; -- Thursday 10 and Friday 11 still break the second run.
 insert into public.leave_requests(workspace_id,start_date,end_date,reason) values(w,monday+10,monday+10,'Private matter') returning id into leave;
 begin
  insert into public.holidays(workspace_id,day,name) values(w,monday+11,'Founders day');
  raise exception 'Member added a holiday';
 exception when insufficient_privilege then null; end;
 begin
  perform public.decide_leave(w,leave,true);
  raise exception 'Member approved leave';
 exception when raise_exception then assert sqlerrm like 'Only managers%'; end;
 perform set_config('request.jwt.claim.sub',ben::text,true);
 assert not exists(select from public.leave_requests);
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.holidays(workspace_id,day,name) values(w,monday+11,'Founders day');
 assert (select longest_streak=4 from public.member_streaks(w,ana)); -- Pending leave does not count.
 perform public.decide_leave(w,leave,true);
 assert (select longest_streak=4 and working_days=7 from public.member_streaks(w,ana)); -- 7,8,9 and Saturday 12 now join, ending at four.
 insert into public.holidays(workspace_id,day,name) values(w,monday+4,'Gap day');
 assert (select longest_streak=8 from public.member_streaks(w,ana)); -- Every gap is now excused.
 update public.workspaces set weekend='{0}' where id=w; -- Saturday 5 becomes a working day without activity.
 assert (select longest_streak=4 and working_days=8 from public.member_streaks(w,ana));
 update public.workspaces set weekend='{0,6}' where id=w;
 begin update public.workspaces set timezone='Mars/Base' where id=w; raise exception 'Bad zone accepted';
 exception when raise_exception then assert sqlerrm='Choose a valid timezone'; end;
 begin update public.workspaces set weekend='{0,1,2,3,4,5,6}' where id=w; raise exception 'No working days accepted';
 exception when check_violation then null; end;
 perform set_config('request.jwt.claim.sub',ben::text,true);
 -- Colleagues see leave dates in a profile but never the request or its reason. Ben has no activity.
 r:=public.member_profile(w,ana);
 assert r->'leave'=to_jsonb(array[monday+10]) and r::text not like '%Private%';
 assert (select current_streak=0 and longest_streak=0 and working_days=0 from public.member_streaks(w,ben));

 -- Current streak: nothing today yet keeps the run alive, and activity today extends it.
 for d in 1..3 loop
  perform public.log_work(w,p,null,null,gen_random_uuid(),jsonb_build_object('completed_work','Fix '||d,'work_date',today-d,'updated_progress',100,'minutes',30,'category','Bug fix','reviewer_id',owner_id),null,null);
 end loop;
 assert (select current_streak=3 and longest_streak=3 from public.member_streaks(w,ben));
 select task_id into u from public.work_logs where author_id=ben limit 1;
 insert into public.task_comments(workspace_id,project_id,task_id,body) values(w,p,u,'Deployed'),(w,p,u,'Verified');
 assert (select current_streak=4 from public.member_streaks(w,ben));
 assert (select sum(items)=1 from public.member_days where user_id=ben and day=today); -- Repeats on one task count once.

 -- Approve one of three planned tasks.
 perform set_config('request.jwt.claim.sub',ana::text,true);
 perform public.move_task(w,a,'In Progress',null,1);
 perform public.move_task(w,a,'In Review',null,2);
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform public.approve_task(w,a,jsonb_build_array(jsonb_build_object('user_id',ana,'points',5)),'',3);
 assert (select count(*)=1 and min(kind)='Review' from public.member_activity where user_id=owner_id and task_id=a and kind<>'Task created'); -- Not also a status change.
 perform public.reassign_task(w,b,ben,'Rebalance','','Everything',1);

 r:=public.dashboard_report(w);
 assert r->'metrics'='{"projects":2,"completed":1,"pending":5,"overdue":1,"blocked":0,"reviews":3}',r->>'metrics';
 assert jsonb_array_length(r->'team')=3 and jsonb_array_length(r->'week')=7 and r->'week'->6->>'day'=today::text;
 assert (r->'week'->5->>'logs')::integer=1 and (r->'week'->6->>'reviews')::integer=1;

 r:=public.member_profile(w,ana);
 assert r->'tasks'='{"assigned":2,"completed":1,"bugs":1}',r->>'tasks';
 assert r->>'features'='1' and r->'contribution'->>'accepted'='5.00' and r->'contribution'->>'share'='100.00' and r->'contribution'->>'transferred'='1'
 and r->'contribution'->>'minutes'='480' and r->'contribution'->>'on_time'='1',r::text;
 assert (r->'days'->>(monday::text))::integer=1;

 r:=public.workspace_report(w,today-30,today);
 assert (select sum((x->>'logs')::integer)=11 and sum((x->>'minutes')::integer)=570 and sum((x->>'completed')::integer)=1 and sum((x->>'points')::numeric)=5 and count(*)=31 from jsonb_array_elements(r->'summary') x);
 assert (select array_agg(x->>'result' order by x->>'deadline')=array['Overdue','On time'] from jsonb_array_elements(r->'deadlines') x),r->>'deadlines';
 assert jsonb_array_length(r->'reassignments')=1 and jsonb_array_length(r->'unplanned')=3;
 assert (select (x->>'remaining')::integer=12 and (x->>'overdue')::integer=1 and (x->>'percent')::numeric=62.5 from jsonb_array_elements(r->'projects') x where x->>'name'='ERP'),r->>'projects';
 -- Week and month totals match the daily ones, and filters narrow every section.
 foreach token in array array['week','month'] loop
  assert (select sum((x->>'items')::integer)=(select sum((y->>'items')::integer) from jsonb_array_elements(r->'summary') y)
  from jsonb_array_elements(public.workspace_report(w,today-30,today,null,null,token)->'summary') x),token;
 end loop;
 r:=public.workspace_report(w,today-30,today,p2,ana);
 assert jsonb_array_length(r->'members')=3 and jsonb_array_length(r->'projects')=1 and jsonb_array_length(r->'reassignments')=0 and jsonb_array_length(r->'unplanned')=0
 and (select sum((x->>'logs')::integer)=8 from jsonb_array_elements(r->'summary') x);
 r:=public.workspace_report(w,today-30,today-1);
 assert (select sum((x->>'points')::numeric)=0 from jsonb_array_elements(r->'summary') x) and (select sum((x->>'accepted')::numeric)=0 from jsonb_array_elements(r->'members') x);
 begin perform public.workspace_report(w,today,today-1); raise exception 'Reversed range accepted';
 exception when raise_exception then assert sqlerrm like 'Choose a date range%'; end;

 -- The last trend point equals the live progress.
 r:=public.progress_history(w,p,today-7,today);
 assert (select x->>'planned'='8' and (x->>'accepted')::numeric=5 from jsonb_array_elements(r) x where x->>'day'=today::text) and (select planned=8 and accepted=5 from public.progress_totals where level='project' and project_id=p),r::text;

 perform set_config('request.jwt.claim.sub',outsider::text,true);
 assert public.dashboard_report(w) is null and public.member_profile(w,ana) is null and public.progress_history(w,null,today-7,today)='[]'
 and not exists(select from public.member_activity) and not exists(select from public.holidays) and not exists(select from worksync_private.leave_days(w));
 begin perform public.workspace_report(w,today-1,today); raise exception 'Outsider read a report';
 exception when raise_exception then assert sqlerrm like 'Workspace access%'; end;
 perform set_config('test.project',p::text,true);
 perform set_config('test.workspace',w::text,true);
end $$;
reset role;
-- Move creation and one cancellation into the past to check rebuilt history.
update public.task_history set created_at=created_at-interval '10 days' where action='Created';
insert into public.task_history(workspace_id,project_id,task_id,action,before_data,after_data,created_at)
 select workspace_id,project_id,id,'Status changed',to_jsonb(t),to_jsonb(t)||'{"status":"Cancelled"}',now()-interval '5 days' from public.tasks t where deadline is not null and status='To Do';
set local role authenticated;
do $$
declare r jsonb; today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 r:=public.progress_history(current_setting('test.workspace')::uuid,current_setting('test.project')::uuid,today-14,today,1);
 assert (select min(x->>'day')=(today-10)::text from jsonb_array_elements(r) x),r::text;
 assert (select x->>'planned'='8' and x->>'accepted'='0' from jsonb_array_elements(r) x where x->>'day'=(today-7)::text),r::text;
 assert (select x->>'planned'='5' and x->>'accepted'='0' from jsonb_array_elements(r) x where x->>'day'=(today-1)::text),r::text;
end $$;
rollback;

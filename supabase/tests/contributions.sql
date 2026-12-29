begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000001','owner@example.org',now()),
 ('00000000-0000-0000-0000-000000000002','ana@example.org',now()),
 ('00000000-0000-0000-0000-000000000003','ben@example.org',now()),
 ('00000000-0000-0000-0000-000000000004','reviewer@example.org',now()),
 ('00000000-0000-0000-0000-000000000005','outsider@example.org',now());
create function pg_temp.act(person uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub',person::text,true) $$;
-- Runs a statement that must fail with the given message.
create function pg_temp.refuse(statement text,expected text) returns void language plpgsql as $$
begin
 begin
  execute statement;
 exception when others then
  if sqlerrm not like expected then raise exception 'Expected "%", got "%" from %',expected,sqlerrm,statement; end if;
  return;
 end;
 raise exception 'Accepted: %',statement;
end $$;
create function pg_temp.rev(task uuid) returns integer language sql as $$ select revision from public.tasks where id=task $$;
create function pg_temp.split(variadic parts text[]) returns jsonb language sql as $$
 select jsonb_agg(jsonb_build_object('user_id',parts[i],'points',parts[i+1]::numeric)) from generate_series(1,array_length(parts,1),2) i $$;
create function pg_temp.submit(w uuid,task uuid) returns void language plpgsql as $$
begin
 perform public.move_task(w,task,'In Progress',null,pg_temp.rev(task));
 perform public.move_task(w,task,'In Review',null,pg_temp.rev(task));
end $$;
do $$ begin execute format('grant usage on schema %s to authenticated',pg_my_temp_schema()::regnamespace); end $$;
set local role authenticated;
do $$
declare
 owner_id uuid:='00000000-0000-0000-0000-000000000001';
 ana uuid:='00000000-0000-0000-0000-000000000002';
 ben uuid:='00000000-0000-0000-0000-000000000003';
 reviewer uuid:='00000000-0000-0000-0000-000000000004';
 outsider uuid:='00000000-0000-0000-0000-000000000005';
 w uuid; p uuid; m uuid; f uuid; a uuid; b uuid; c uuid; d uuid; e uuid; u uuid; person uuid; token text; first_review uuid; entry bigint; n bigint; r record; level text;
 fields jsonb:='{"name":"API","status":"To Do","description":"","priority":"High","task_type":"Feature","complexity":"Hard","points":999,"progress":0}';
begin
 perform pg_temp.act(owner_id);
 w:=public.create_workspace('Team');
 foreach person in array array[ana,ben,reviewer] loop
  perform pg_temp.act(owner_id);
  token:=public.create_invitation(w,case person when ana then 'ana' when ben then 'ben' else 'reviewer' end||'@example.org','member');
  perform pg_temp.act(person);
  perform public.accept_invitation(token);
 end loop;
 perform pg_temp.act(owner_id);
 p:=public.save_project(w,null,'{"name":"ERP","code":"ERP","description":"","priority":"High","status":"Active","client":""}',array[ana,ben,reviewer,owner_id]);
 insert into public.modules(workspace_id,project_id,name) values(w,p,'HRMS') returning id into m;
 f:=public.save_feature(w,p,null,jsonb_build_object('name','Staff','module_id',m,'description','','priority','High','acceptance_criteria',''),null);
 fields:=fields||jsonb_build_object('assignee_id',ana,'reviewer_id',reviewer);

 -- Points follow complexity. A client-supplied value is ignored.
 for r in select * from (values('Very Easy',1),('Easy',2),('Medium',3),('Hard',5),('Very Hard',8),('Large',13)) v(complexity,points) loop
  c:=public.save_task(w,p,null,fields||jsonb_build_object('complexity',r.complexity),null,null,null);
  assert (select points from public.tasks where id=c)=r.points,r.complexity;
  perform public.move_task(w,c,'Cancelled',null,1);
 end loop;
 perform pg_temp.refuse(format('select public.save_task(%L,%L,null,%L,null,null,null)',w,p,fields||'{"complexity":"High"}'),'%task_complexity%');

 -- a: 5 in the feature, b: 3 in the module only, d: 2 at the project level. Total 10.
 a:=public.save_task(w,p,null,fields||jsonb_build_object('module_id',m,'feature_id',f,'deadline',(now() at time zone 'Asia/Kolkata')::date),array[ben],null,null);
 b:=public.save_task(w,p,null,fields||jsonb_build_object('module_id',m,'complexity','Medium','deadline',(now() at time zone 'Asia/Kolkata')::date-1,'assignee_id',ben),null,null,null);
 d:=public.save_task(w,p,null,fields||'{"complexity":"Easy"}',null,null,null);
 perform pg_temp.refuse(format('select public.save_task(%L,%L,%L,%L,null,null,1)',w,p,d,fields||jsonb_build_object('assignee_id',ben)),'Use Reassign%');
 assert (select planned=10 and accepted=0 and percent=0 from public.progress_totals t where t.level='project' and t.project_id=p);

 -- Review: changes need a comment, and only a different authorized member approves.
 perform pg_temp.act(ana);
 perform pg_temp.submit(w,a);
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,a,pg_temp.split(ana::text,'5'),pg_temp.rev(a)),'Only the assigned reviewer%');
 perform pg_temp.act(ben);
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,a,pg_temp.split(ana::text,'5'),pg_temp.rev(a)),'Only the assigned reviewer%');
 perform pg_temp.refuse(format('select public.request_changes(%L,%L,''No'',%s)',w,a,pg_temp.rev(a)),'Only the reviewer%');
 perform pg_temp.act(outsider);
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,a,pg_temp.split(ana::text,'5'),3),'Workspace access%');
 perform pg_temp.act(reviewer);
 perform pg_temp.refuse(format('select public.move_task(%L,%L,''In Progress'',null,%s)',w,a,pg_temp.rev(a)),'Request changes%');
 perform pg_temp.refuse(format('select public.request_changes(%L,%L,'' '',%s)',w,a,pg_temp.rev(a)),'Describe%');
 perform public.request_changes(w,a,'Add tests',pg_temp.rev(a));
 assert (select status='In Progress' from public.tasks where id=a);
 assert not exists(select from public.point_awards);
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,a,pg_temp.split(ana::text,'5'),pg_temp.rev(a)),'Only submitted%');
 perform pg_temp.act(ana);
 perform public.move_task(w,a,'In Review',null,pg_temp.rev(a));

 -- Splits: the total, recipients and amounts are all checked.
 perform pg_temp.act(reviewer);
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,a,s.shares,pg_temp.rev(a)),s.message) from (values
  (pg_temp.split(ana::text,'4.99'),'Distributed points must total 5'),
  (pg_temp.split(ana::text,'5',ben::text,'0.01'),'Distributed points must total 5'),
  (pg_temp.split(ana::text,'6',ben::text,'-1'),'Enter positive%'),
  (pg_temp.split(ana::text,'2.505',ben::text,'2.495'),'Enter positive%'),
  (pg_temp.split(ana::text,'2',ana::text,'3'),'List each%'),
  (pg_temp.split(ana::text,'4',reviewer::text,'1'),'You cannot award%'),
  (pg_temp.split(ana::text,'4',owner_id::text,'1'),'Only people who worked%'),
  (pg_temp.split(ana::text,'4',outsider::text,'1'),'Only people who worked%'),
  ('[]'::jsonb,'Distributed points must total 5'),
  (null,'Distribute the approved points')) s(shares,message);
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,1)',w,a,pg_temp.split(ana::text,'5')),'Task changed%');
 assert not exists(select from public.point_awards) and (select status='In Review' from public.tasks where id=a);
 n:=pg_temp.rev(a);
 first_review:=public.approve_task(w,a,pg_temp.split(ana::text,'3.33',ben::text,'1.67'),'Good',n::integer);
 set constraints all immediate;
 set constraints all deferred;
 assert (select status='Completed' and completed_at is not null from public.tasks where id=a);
 assert (select sum(points)=5 and count(*)=2 from public.point_awards);
 -- A repeated approval is refused, whether it is stale or current.
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,a,pg_temp.split(ana::text,'5'),n),'This task is already approved');
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,a,pg_temp.split(ana::text,'5'),pg_temp.rev(a)),'This task is already approved');
 assert (select count(*)=2 from public.point_awards);

 -- A manager cannot approve work they were assigned.
 perform pg_temp.act(owner_id);
 e:=public.save_task(w,p,null,fields||jsonb_build_object('assignee_id',owner_id,'complexity','Large'),null,null,null);
 perform pg_temp.submit(w,e);
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,e,pg_temp.split(owner_id::text,'13'),pg_temp.rev(e)),'You worked on this task%');
 perform public.move_task(w,e,'Cancelled',null,pg_temp.rev(e));

 -- 5 of 10 planned points; the feature is finished and the module is 5 of 8.
 for r in select t.level,t.percent from public.progress_totals t where t.project_id=p loop
  assert r.percent=case r.level when 'project' then 50 when 'module' then 62.5 else 100 end,r.level;
 end loop;

 -- Late work: b was due yesterday.
 perform pg_temp.act(ben);
 perform pg_temp.submit(w,b);
 perform pg_temp.act(owner_id);
 perform public.approve_task(w,b,pg_temp.split(ben::text,'3'),null,pg_temp.rev(b));

 -- Reassignment keeps the handover, and the earlier owner still shares the points.
 perform pg_temp.act(ana);
 perform public.move_task(w,d,'In Progress',null,pg_temp.rev(d));
 perform public.set_task_progress(w,d,40,pg_temp.rev(d));
 perform pg_temp.refuse(format('select public.reassign_task(%L,%L,%L,''Leave'',''Schema'',''API'',%s)',w,d,ben,pg_temp.rev(d)),'Only managers%');
 perform pg_temp.act(owner_id);
 perform public.save_task(w,p,d,fields||jsonb_build_object('complexity','Easy','progress',40,'deadline','2027-05-01'),array[ben],null,pg_temp.rev(d));
 perform public.save_task(w,p,d,fields||jsonb_build_object('complexity','Easy','progress',40,'deadline','2027-06-01'),array[ben],null,pg_temp.rev(d));
 perform pg_temp.refuse(format('select public.reassign_task(%L,%L,%L,%L,%L,%L,%s)',w,d,s.person,s.note,s.work_done,s.work_left,pg_temp.rev(d)),s.message) from (values
  (ana,'Leave','Schema','API','Choose a different%'),(reviewer,'Leave','Schema','API','Choose another reviewer%'),(outsider,'Leave','Schema','API','Choose a member%'),
  (ben,' ','Schema','API','Give a reason%'),(ben,'Leave','','API','Describe the work completed%'),(ben,'Leave','Schema','','Describe the remaining%')) s(person,note,work_done,work_left,message);
 perform public.reassign_task(w,d,ben,'Leave','Schema','API',pg_temp.rev(d));
 perform public.reassign_task(w,d,owner_id,'Overloaded','Endpoints','Docs',pg_temp.rev(d));
 perform public.reassign_task(w,d,ben,'Back again','Nothing new','Docs',pg_temp.rev(d));
 assert (select array_agg(new_assignee order by id)=array[ben,owner_id,ben] from public.task_reassignments where task_id=d);
 select * into r from public.task_reassignments where task_id=d order by id limit 1;
 assert r.previous_assignee=ana and r.previous_progress=40 and r.completed_work='Schema' and r.remaining_work='API' and r.original_deadline='2027-05-01' and r.actor_id=owner_id and r.created_at is not null;
 assert not exists(select from public.task_contributors where task_id=d and user_id=ben);
 perform pg_temp.act(ben);
 perform public.move_task(w,d,'In Review',null,pg_temp.rev(d));
 perform pg_temp.act(owner_id);
 perform pg_temp.refuse(format('select public.reassign_task(%L,%L,%L,''x'',''x'',''x'',%s)',w,d,ana,pg_temp.rev(d)),'Only open work%');
 -- The owner held this task at 40%, so they worked on it and cannot approve it.
 perform pg_temp.refuse(format('select public.approve_task(%L,%L,%L,null,%s)',w,d,pg_temp.split(ben::text,'2'),pg_temp.rev(d)),'You worked on this task%');
 perform pg_temp.act(reviewer);
 perform public.approve_task(w,d,pg_temp.split(ana::text,'0.8',ben::text,'1.2'),null,pg_temp.rev(d));

 -- Unplanned work earns points without changing project progress.
 perform pg_temp.act(ana);
 perform public.log_work(w,p,null,null,gen_random_uuid(),jsonb_build_object('completed_work','Hotfix','work_date',current_date,'updated_progress',100,'category','Bug fix','reviewer_id',reviewer),null,null);
 select task_id into u from public.work_logs where category is not null;
 assert (select submitted_at is not null from public.tasks where id=u);
 perform pg_temp.act(reviewer);
 perform public.approve_task(w,u,pg_temp.split(ana::text,'3'),null,pg_temp.rev(u));
 assert (select planned=10 and t.accepted=10 and percent=100 from public.progress_totals t where t.level='project' and t.project_id=p);

 -- Ana: 3.33 + 0.8 + 3 unplanned. Ben: 1.67 + 3 + 1.2. Total 13.
 perform pg_temp.act(owner_id);
 c:=public.save_task(w,p,null,fields||jsonb_build_object('complexity','Very Hard'),null,null,null);
 assert (select x.accepted=7.13 and x.planned=4.13 and x.unplanned=3 and share=54.85 and remaining=8 and completed=2 and on_time=1 and with_deadline=1 and taken_over=0 from public.contribution_report(w,p) x where user_id=ana);
 assert (select x.accepted=5.87 and x.unplanned=0 and share=45.15 and remaining=0 and completed=2 and on_time=1 and with_deadline=2 and taken_over=1 from public.contribution_report(w,p) x where user_id=ben);
 assert (select sum(x.accepted)=13 and sum(share)=100 from public.contribution_report(w) x);
 assert (select share=0 and x.accepted=0 and taken_over=1 from public.contribution_report(w) x where user_id=owner_id);

 -- Corrections append differences and keep the total.
 select max(id) into entry from public.point_awards where review_id=first_review;
 perform pg_temp.act(ana);
 perform pg_temp.refuse(format('select public.correct_points(%L,%L,%L,''Mine'',%s)',w,a,pg_temp.split(ana::text,'5'),entry),'Only the assigned reviewer%');
 perform pg_temp.act(reviewer);
 perform pg_temp.refuse(format('select public.correct_points(%L,%L,%L,'''',%s)',w,a,pg_temp.split(ana::text,'5'),entry),'Give a reason%');
 perform pg_temp.refuse(format('select public.correct_points(%L,%L,%L,''More'',%s)',w,a,pg_temp.split(ana::text,'6'),entry),'Distributed points must total 5');
 perform pg_temp.refuse(format('select public.correct_points(%L,%L,%L,''Same'',%s)',w,a,pg_temp.split(ana::text,'3.33',ben::text,'1.67'),entry),'The distribution has not changed');
 perform public.correct_points(w,a,pg_temp.split(ana::text,'5'),'Ben only paired briefly',entry);
 perform pg_temp.refuse(format('select public.correct_points(%L,%L,%L,''Stale'',%s)',w,a,pg_temp.split(ben::text,'5'),entry),'Points changed%');
 assert (select count(*)=4 and sum(points)=5 and sum(points) filter(where user_id=ben)=0 from public.point_awards where review_id=first_review);

 -- Reopening reverses the points and a second approval awards them once.
 perform pg_temp.refuse(format('select public.reopen_task(%L,%L,''Bug'',%s)',w,a,pg_temp.rev(a)),'Only managers%');
 perform pg_temp.act(owner_id);
 perform pg_temp.refuse(format('select public.move_task(%L,%L,''In Progress'',null,%s)',w,a,pg_temp.rev(a)),'Reopen completed%');
 perform pg_temp.refuse(format('select public.reopen_task(%L,%L,'''',%s)',w,a,pg_temp.rev(a)),'Give a reason%');
 perform public.reopen_task(w,a,'Regression found',pg_temp.rev(a));
 set constraints all immediate;
 set constraints all deferred;
 assert (select status='In Progress' and completed_at is null from public.tasks where id=a);
 assert (select sum(points)=0 and count(*)=5 from public.point_awards where review_id=first_review);
 assert (select t.accepted=5 and planned=18 and percent=27.8 from public.progress_totals t where t.level='project' and t.project_id=p);
 assert (select completed=1 and x.accepted=3.8 and remaining=13 from public.contribution_report(w,p) x where user_id=ana);
 perform pg_temp.refuse(format('select public.reopen_task(%L,%L,''Again'',%s)',w,a,pg_temp.rev(a)),'Task changed%');
 perform pg_temp.refuse(format('select public.correct_points(%L,%L,%L,''Late'',null)',w,a,pg_temp.split(ana::text,'5')),'Only approved work%');
 perform pg_temp.act(ana);
 perform public.move_task(w,a,'In Review',null,pg_temp.rev(a));
 perform pg_temp.act(reviewer);
 perform public.approve_task(w,a,pg_temp.split(ana::text,'2.5',ben::text,'2.5'),null,pg_temp.rev(a));
 assert (select sum(points)=5 from public.point_awards where task_id=a);
 assert (select array_agg(decision order by created_at)=array['Changes requested','Approved','Reopened','Approved'] from public.task_reviews where task_id=a);

 -- Work in progress pins its dependency.
 perform pg_temp.act(owner_id);
 perform public.save_task(w,p,c,fields||'{"complexity":"Very Hard"}',null,array[a],pg_temp.rev(c));
 perform public.move_task(w,c,'In Progress',null,pg_temp.rev(c));
 perform pg_temp.refuse(format('select public.reopen_task(%L,%L,''Bug'',%s)',w,a,pg_temp.rev(a)),'Pause dependent%');

 -- No direct writes, and no visibility outside the workspace.
 foreach level in array array['task_reviews','point_awards','task_reassignments'] loop
  assert not has_table_privilege('authenticated','public.'||level,'insert') and not has_table_privilege('authenticated','public.'||level,'update')
  and not has_table_privilege('authenticated','public.'||level,'delete') and not has_table_privilege('anon','public.'||level,'select');
 end loop;
 assert not has_function_privilege('authenticated','worksync_private.allocate_points(public.task_reviews,jsonb,numeric,text,text)','execute');
 assert not has_function_privilege('anon','public.approve_task(uuid,uuid,jsonb,text,integer)','execute');
 perform pg_temp.refuse('update public.tasks set complexity=''Large''','permission denied%');
 perform pg_temp.act(outsider);
 assert not exists(select from public.point_awards) and not exists(select from public.task_reviews) and not exists(select from public.task_reassignments)
 and not exists(select from public.task_points) and not exists(select from public.progress_totals) and not exists(select from public.contribution_report(w));
end $$;
set constraints all immediate;
set constraints all deferred;
reset role;
-- Even the table owner cannot rewrite the ledger or unbalance an approval.
select pg_temp.refuse('update public.point_awards set points=100','Contribution records are permanent%');
select pg_temp.refuse('delete from public.point_awards','Contribution records are permanent%');
select pg_temp.refuse('delete from public.task_reassignments','Contribution records are permanent%');
select pg_temp.refuse('update public.task_reviews set points=13','Contribution records are permanent%');
select pg_temp.refuse($$insert into public.task_reviews(workspace_id,project_id,task_id,reviewer_id,decision,points)
 select workspace_id,project_id,task_id,reviewer_id,decision,points from public.task_reviews where decision='Approved' and revoked_at is null limit 1$$,'%task_active_approval%');
do $$
begin
 insert into public.point_awards(workspace_id,project_id,task_id,review_id,user_id,points,kind,actor_id)
 select workspace_id,project_id,task_id,review_id,user_id,1,'Award',actor_id from public.point_awards where kind='Award' limit 1;
 perform pg_temp.refuse('set constraints all immediate','Distributed points must equal%');
end $$;
rollback;

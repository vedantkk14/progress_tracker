begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000001','owner@example.org',now()),
 ('00000000-0000-0000-0000-000000000002','dev@example.org',now()),
 ('00000000-0000-0000-0000-000000000003','outsider@example.org',now());
set local role authenticated;
do $$
declare
 owner_id uuid:='00000000-0000-0000-0000-000000000001';
 dev uuid:='00000000-0000-0000-0000-000000000002';
 outsider uuid:='00000000-0000-0000-0000-000000000003';
 w uuid; p uuid; p2 uuid; t uuid; log_id uuid; unplanned uuid; request uuid:=gen_random_uuid();
 secret text; path text; stamp timestamptz;
 project_fields jsonb:='{"name":"ERP","code":"ERP","description":"","priority":"High","status":"Active","client":""}';
 fields jsonb:='{"name":"API","status":"To Do","description":"","priority":"High","task_type":"Feature","complexity":"Medium","points":3,"progress":10}';
 update_fields jsonb:=jsonb_build_object('completed_work','Added tests','work_date',current_date-1,'updated_progress',30,'minutes',45,'blockers','Backend','tomorrow_plan','Deploy');
begin
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 w:=public.create_workspace('Team');
 secret:=public.create_invitation(w,'dev@example.org','member');
 perform set_config('request.jwt.claim.sub',dev::text,true);
 perform public.accept_invitation(secret);
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 p:=public.save_project(w,null,project_fields,array[dev,owner_id]);
 p2:=public.save_project(w,null,project_fields||'{"code":"WEB"}',array[dev,owner_id]);
 t:=public.save_task(w,p,null,fields||jsonb_build_object('assignee_id',dev,'reviewer_id',owner_id),null,null,null);
 perform public.move_task(w,t,'In Progress',null,1);
 perform set_config('request.jwt.claim.sub',dev::text,true);
 path:=w||'/'||dev||'/'||gen_random_uuid();
 insert into storage.objects(bucket_id,name) values('work-screenshots',path);
 log_id:=public.log_work(w,p,t,null,request,update_fields||jsonb_build_object('screenshot_path',path),2,null);
 assert public.log_work(w,p,t,null,request,update_fields,2,null)=log_id;
 assert (select progress from public.tasks where id=t)=30;
 assert (select previous_progress from public.work_logs where id=log_id)=10;
 assert (select count(*) from public.team_activity where 'Progress'=any(types))=1;
 assert (select count(*) from public.team_activity where 'Blockers'=any(types))=1;
 assert (select count(*) from public.work_logs)=1;
 select created_at into stamp from public.work_logs where id=log_id;
 assert stamp::date=current_date;
 perform public.log_work(w,p,t,log_id,gen_random_uuid(),update_fields||'{"completed_work":"Added tests and docs","updated_progress":35}',3,1);
 assert (select created_at from public.work_logs where id=log_id)=stamp;
 assert (select count(*) from public.work_log_history)=2;
 assert (select progress from public.tasks where id=t)=35;
 perform public.log_work(w,p,t,null,gen_random_uuid(),update_fields||'{"updated_progress":40}',4,null);
 begin
  perform public.log_work(w,p,t,log_id,gen_random_uuid(),update_fields,5,2);
  raise exception 'Older entry overwrote progress';
 exception when raise_exception then assert sqlerrm like 'Newer progress%'; end;
 begin
  perform public.log_work(w,p,t,null,gen_random_uuid(),update_fields,2,null);
  raise exception 'Stale update accepted';
 exception when raise_exception then assert sqlerrm like 'Task changed%'; end;
 unplanned:=public.log_work(w,p2,null,null,gen_random_uuid(),update_fields||jsonb_build_object('category','Bug fix','reviewer_id',owner_id),null,null);
 assert (select count(*) from public.work_logs)=3;
 assert (select status from public.tasks where id=(select task_id from public.work_logs where id=unplanned))='In Review';
 assert (select count(*) from public.team_activity where 'Review submission'=any(types))=1;
 assert (select count(*) from public.team_activity where 'Task creation'=any(types))=2;
 assert (select count(*) from public.team_activity where 'Assignment'=any(types))=2;
 begin
  perform public.log_work(w,p2,null,null,gen_random_uuid(),update_fields||jsonb_build_object('category','Code review','reviewer_id',dev),null,null);
  raise exception 'Self review accepted';
 exception when raise_exception then assert sqlerrm like 'Choose a different%'; end;
 assert not has_table_privilege('authenticated','public.work_log_history','update');
 assert not has_table_privilege('authenticated','public.work_logs','insert');
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 assert exists(select from storage.objects where name=path);
 begin
  perform public.log_work(w,p,t,log_id,gen_random_uuid(),update_fields,5,2);
  raise exception 'Edited another developer log';
 exception when raise_exception then assert sqlerrm like 'Entry changed%'; end;
 perform public.save_task(w,p,t,fields||jsonb_build_object('assignee_id',dev,'deadline',current_date+1,'progress',40),null,null,5);
 perform public.reassign_task(w,t,owner_id,'Rebalancing','Tests','Deployment',6);
 assert (select count(*) from public.team_activity where 'Deadline'=any(types))=1;
 assert (select count(*) from public.team_activity where 'Assignment'=any(types))=4;
 perform public.move_task(w,t,'Blocked','Waiting on delivery',7);
 insert into public.task_comments(workspace_id,project_id,task_id,body) values(w,p,t,'Ready');
 assert (select count(*) from public.team_activity where 'Comments'=any(types))=1;
 assert (select count(*) from public.team_activity where 'Blockers'=any(types))=5;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 assert not exists(select from public.team_activity);
 assert not exists(select from public.work_logs);
 assert not exists(select from storage.objects where name=path);
end $$;
rollback;

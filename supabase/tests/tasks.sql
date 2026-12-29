begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000001','owner@example.org',now()),
 ('00000000-0000-0000-0000-000000000002','dev@example.org',now()),
 ('00000000-0000-0000-0000-000000000003','reviewer@example.org',now()),
 ('00000000-0000-0000-0000-000000000004','outsider@example.org',now());
set local role authenticated;
do $$
declare
 owner_id uuid:='00000000-0000-0000-0000-000000000001';
 dev uuid:='00000000-0000-0000-0000-000000000002';
 reviewer uuid:='00000000-0000-0000-0000-000000000003';
 stranger uuid:='00000000-0000-0000-0000-000000000004';
 w uuid; p uuid; a uuid; b uuid; path text; file_id uuid; token text; person uuid;
 fields jsonb:='{"name":"Registration API","status":"To Do","description":"","priority":"High","task_type":"Feature","complexity":"Medium","points":3,"progress":0,"deadline":"2027-02-01"}';
begin
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 w:=public.create_workspace('Team');
 foreach person in array array[dev,reviewer] loop
  token:=public.create_invitation(w,(select case when person=dev then 'dev@example.org' else 'reviewer@example.org' end),'member');
  perform set_config('request.jwt.claim.sub',person::text,true);
  perform public.accept_invitation(token);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
 end loop;
 p:=public.save_project(w,null,'{"name":"ERP","code":"ERP","description":"","priority":"High","status":"Active","client":""}',array[dev,reviewer,owner_id]);
 fields:=fields||jsonb_build_object('assignee_id',dev,'reviewer_id',reviewer);
 a:=public.save_task(w,p,null,fields,array[owner_id],null,null);
 b:=public.save_task(w,p,null,fields||'{"name":"Follow up"}',null,array[a],null);
 assert (select task_code from public.tasks where id=a)='ERP-001';
 assert (select task_code from public.tasks where id=b)='ERP-002';
 begin
  perform public.save_task(w,p,a,fields,array[owner_id],array[b],1);
  raise exception 'Cycle accepted';
 exception when raise_exception then assert sqlerrm='Circular dependency'; end;
 begin
  perform public.move_task(w,b,'In Progress',null,1);
  raise exception 'Dependency ignored';
 exception when raise_exception then assert sqlerrm like 'Complete or remove%'; end;
 perform public.save_task(w,p,a,fields||'{"deadline":"2027-03-01"}',array[owner_id],null,1);
 assert (select original_deadline from public.tasks where id=a)='2027-02-01';
 begin
  perform public.move_task(w,a,'In Progress',null,1);
  raise exception 'Stale write';
 exception when raise_exception then assert sqlerrm like 'Task changed%'; end;
 perform set_config('request.jwt.claim.sub',dev::text,true);
 perform public.move_task(w,a,'In Progress',null,2);
 perform public.set_task_progress(w,a,40,3);
 insert into public.task_comments(workspace_id,project_id,task_id,body) values(w,p,a,'Ready for testing');
 insert into public.task_checklist(workspace_id,project_id,task_id,label) values(w,p,a,'Test');
 begin
  perform public.move_task(w,a,'In Review',null,4);
  raise exception 'Incomplete checklist ignored';
 exception when raise_exception then assert sqlerrm like 'Finish%'; end;
 update public.task_checklist set checked=true where task_id=a;
 path:=a||'/'||dev||'/'||gen_random_uuid();
 insert into storage.objects(bucket_id,name) values('task-files',path);
 file_id:=public.register_attachment(w,a,path,'test.txt');
 assert exists(select from public.task_attachments where id=file_id);
 perform public.move_task(w,a,'In Review',null,4);
 assert (select progress from public.tasks where id=a)=100;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 begin
  perform public.move_task(w,a,'Completed',null,5);
  raise exception 'Manager approved a task';
 exception when raise_exception then assert sqlerrm like 'Final approval%'; end;
 perform set_config('request.jwt.claim.sub',dev::text,true);
 begin
  perform public.move_task(w,a,'Completed',null,5);
  raise exception 'Direct approval';
 exception when raise_exception then assert sqlerrm like 'Final approval%'; end;
 perform set_config('request.jwt.claim.sub',reviewer::text,true);
 assert exists(select from storage.objects where name=path);
 perform public.request_changes(w,a,'Handle duplicate emails',5);
 perform set_config('request.jwt.claim.sub',dev::text,true);
 perform public.move_task(w,a,'Blocked','Waiting on API',6);
 assert (select blocker_reason from public.tasks where id=a)='Waiting on API';
 perform public.move_task(w,a,'In Progress',null,7);
 assert (select blocker_reason from public.tasks where id=a) is null;
 assert exists(select from public.task_history where task_id=a and action='Status changed' and actor_id=dev);
 assert not has_table_privilege('authenticated','public.task_history','insert');
 assert not has_column_privilege('authenticated','public.tasks','status','update');
 begin
  perform public.move_task(w,a,'Blocked',' ',8);
  raise exception 'Blank blocker accepted';
 exception when check_violation then null; end;
 begin
  perform public.move_task(w,a,'Backlog',null,8);
  raise exception 'Invalid status change';
 exception when raise_exception then assert sqlerrm='Invalid task transition'; end;
 begin
  perform public.save_task(w,p,null,fields,null,null,null);
  raise exception 'Member created task';
 exception when raise_exception then assert sqlerrm like 'Only managers%'; end;
 perform set_config('request.jwt.claim.sub',stranger::text,true);
 assert not exists(select from storage.objects where name=path);
 assert not exists(select from public.task_history);
 begin
  perform public.move_task(w,a,'To Do',null,8);
  raise exception 'Cross-tenant update';
 exception when raise_exception then assert sqlerrm like 'Workspace access%'; end;
 perform set_config('request.jwt.claim.sub',dev::text,true);
 assert public.detach_file(w,file_id)=path;
 delete from storage.objects where name=path;
 assert found;
end $$;
rollback;

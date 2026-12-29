begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000001','owner@example.org',now()),
 ('00000000-0000-0000-0000-000000000002','member@example.org',now());
set local role authenticated;
do $$
declare
 owner_id uuid:='00000000-0000-0000-0000-000000000001';
 member_id uuid:='00000000-0000-0000-0000-000000000002';
 w uuid; p uuid; m uuid; f uuid; other uuid; secret text;
 fields jsonb:='{"name":"Ambitions ERP","code":"ERP","description":"","client":"","priority":"High","status":"On Hold"}';
begin
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 w:=public.create_workspace('Team');
 secret:=public.create_invitation(w,'member@example.org','member');
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 perform public.accept_invitation(secret);
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 fields:=fields||jsonb_build_object('lead_id',owner_id);
 p:=public.save_project(w,null,fields,array[member_id]);
 assert (select count(*) from public.project_members where project_id=p)=2;
 insert into public.modules(workspace_id,project_id,name) values(w,p,'HRMS') returning id into m;
 f:=public.save_feature(w,p,null,jsonb_build_object('name','Employee Management','module_id',m,'description','','priority','High','acceptance_criteria','Valid registration'),array[member_id]);
 perform public.save_task(w,p,null,jsonb_build_object('name','Registration API','assignee_id',member_id,'module_id',m,'feature_id',f,'status','To Do','description','','priority','High','task_type','Task','complexity','Medium','points',1,'progress',0),null,null,null);
 other:=public.save_project(w,null,fields||'{"code":"OTHER"}',array[member_id]);
 begin
  perform public.save_task(w,other,null,jsonb_build_object('name','Mismatch','assignee_id',member_id,'module_id',m,'feature_id',f,'status','To Do','description','','priority','High','task_type','Task','complexity','Medium','points',1,'progress',0),null,null,null);
  raise exception 'Cross-project task accepted';
 exception when foreign_key_violation then null; end;
 begin
  perform public.save_project(w,p,fields||'{"name":"Changed"}',array[]::uuid[]);
  raise exception 'Removed assigned member';
 exception when foreign_key_violation then null; end;
 assert (select name from public.projects where id=p)='Ambitions ERP';
 update public.projects set status='Archived' where id=p;
 begin
  update public.features set name='Changed' where id=f;
  raise exception 'Archived feature changed';
 exception when raise_exception then assert sqlerrm like 'Restore%'; end;
 update public.projects set status='Active' where id=p;
 assert (select status from public.projects where id=p)='On Hold';
 assert (select count(*) from public.project_activity where project_id=p)>=7;
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 update public.modules set name='Changed' where id=m;
 assert not found;
 perform public.move_task(w,(select id from public.tasks where feature_id=f),'In Progress',null,1);
 assert (select status from public.tasks where feature_id=f)='In Progress';
 begin
  perform public.save_project(w,null,fields||'{"code":"TEST"}',array[member_id]);
  raise exception 'Member created project';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform public.manage_member(w,member_id,'member',false);
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 assert not exists(select from public.modules);
 assert not exists(select from public.project_activity);
end $$;
rollback;

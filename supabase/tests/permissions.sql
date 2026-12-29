-- Run after the migrations on the isolated local_setup.sql database.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000001','owner@example.org',now()),
 ('00000000-0000-0000-0000-000000000002','admin@example.org',now()),
 ('00000000-0000-0000-0000-000000000003','member@example.org',now()),
 ('00000000-0000-0000-0000-000000000004','outsider@example.org',now()),
 ('00000000-0000-0000-0000-000000000005','new@example.org',now());
set local role authenticated;
do $$
declare
 owner_id uuid:='00000000-0000-0000-0000-000000000001';
 admin_id uuid:='00000000-0000-0000-0000-000000000002';
 member_id uuid:='00000000-0000-0000-0000-000000000003';
 outsider uuid:='00000000-0000-0000-0000-000000000004';
 w uuid; other uuid; project uuid; module_id uuid; feature uuid; token text; admin_token text; invite uuid;
 avatar text:=owner_id||'/'||gen_random_uuid()||'.png';
begin
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 w:=public.create_workspace('Team');
 assert worksync_private.role_for(w)='owner';
 admin_token:=public.create_invitation(w,'ADMIN@example.org','admin');
 token:=public.create_invitation(w,'member@example.org','member');
 assert length(token)=64;
 assert not has_column_privilege('public.invitations','token_hash','select');
 assert not has_function_privilege('anon','public.accept_invitation(text)','execute');
 insert into storage.objects(bucket_id,name) values ('avatars',avatar);
 update public.profiles set avatar_path=avatar where id=owner_id;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 other:=public.create_workspace('Other');
 assert (select count(*) from public.workspaces)=1;
 assert (select count(*) from public.profiles)=1;
 assert not exists(select from storage.objects);
 begin
  perform public.accept_invitation(token);
  raise exception 'Wrong email accepted';
 exception when raise_exception then assert sqlerrm like 'Invitation unavailable%'; end;
 begin
  insert into storage.objects(bucket_id,name) values ('avatars',avatar);
  raise exception 'Foreign avatar upload';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 assert public.accept_invitation(admin_token)=w;
 assert worksync_private.role_for(w)='admin';
 begin
  perform public.create_invitation(w,'new@example.org','admin');
  raise exception 'Admin granted admin';
 exception when raise_exception then assert sqlerrm like 'You cannot invite%'; end;
 begin
  perform public.manage_member(w,owner_id,'member',false);
  raise exception 'Admin disabled owner';
 exception when raise_exception then assert sqlerrm like 'You cannot change%'; end;
 insert into public.projects(workspace_id,name,code) values(w,'API','API') returning id into project;
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 assert public.accept_invitation(token)=w;
 begin
  perform public.accept_invitation(token);
  raise exception 'Replayed invitation';
 exception when raise_exception then assert sqlerrm like 'Invitation unavailable%'; end;
 assert (select count(*) from storage.objects)=1;
 assert (select count(*) from public.projects)=1;
 assert not exists(select from public.invitations);
 begin
  insert into public.projects(workspace_id,name,code) values(w,'Unauthorized','DENIED');
  raise exception 'Member created project';
 exception when insufficient_privilege then null; end;
 begin
  update public.workspace_members set role='owner' where user_id=member_id;
  raise exception 'Self-promotion';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 insert into public.project_members(workspace_id,project_id,user_id) values(w,project,member_id),(w,project,admin_id);
 insert into public.modules(workspace_id,project_id,name) values(w,project,'Backend') returning id into module_id;
 insert into public.features(workspace_id,project_id,module_id,name) values(w,project,module_id,'Auth') returning id into feature;
 perform public.save_task(w,project,null,jsonb_build_object('name','Assigned','assignee_id',member_id,'module_id',module_id,'feature_id',feature,'status','To Do','description','','priority','High','task_type','Task','complexity','Medium','points',1,'progress',0),null,null,null);
 perform public.save_task(w,project,null,jsonb_build_object('name','Other','assignee_id',admin_id,'status','To Do','description','','priority','High','task_type','Task','complexity','Medium','points',1,'progress',0),null,null,null);
 begin
  perform public.save_task(w,project,null,jsonb_build_object('name','Cross tenant','assignee_id',outsider,'status','To Do','description','','priority','High','task_type','Task','complexity','Medium','points',1,'progress',0),null,null,null);
  raise exception 'Cross-workspace assignment';
 exception when raise_exception then assert sqlerrm='Choose an active assignee'; end;
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 perform public.move_task(w,(select id from public.tasks where assignee_id=member_id),'In Progress',null,1);
 assert (select count(*) from public.tasks where status='In Progress')=1;
 begin
  update public.tasks set assignee_id=admin_id where assignee_id=member_id;
  raise exception 'Member reassigned task';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform public.manage_member(w,member_id,'member',false);
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 assert not exists(select from public.workspaces);
 assert not exists(select from public.tasks);
 assert not exists(select from public.projects);
 assert not exists(select from storage.objects);
 assert (select count(*) from public.workspace_members)=1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform public.manage_member(w,member_id,'member',true);
 assert (select active from public.workspace_members where user_id=member_id);
 token:=public.create_invitation(w,'new@example.org','member');
 perform set_config('test.invite',token,true);
 select id into invite from public.invitations where email='new@example.org';
 perform public.revoke_invitation(invite);
 assert (select revoked_at is not null from public.invitations where id=invite);
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
 begin
  perform public.accept_invitation(token);
  raise exception 'Revoked invitation accepted';
 exception when raise_exception then assert sqlerrm like 'Invitation unavailable%'; end;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('test.invite',public.create_invitation(w,'new@example.org','member'),true);
end $$;
reset role;
update public.invitations set created_at=now()-interval '8 days',expires_at=now()-interval '1 day' where email='new@example.org' and revoked_at is null;
set local role authenticated;
do $$
begin
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',true);
 begin
  perform public.accept_invitation(current_setting('test.invite'));
  raise exception 'Expired invitation accepted';
 exception when raise_exception then assert sqlerrm like 'Invitation unavailable%'; end;
end $$;
rollback;

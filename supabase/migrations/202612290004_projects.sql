begin;
alter table public.projects
 add column code text,
 add column description text not null default '' check(char_length(description)<=5000),
 add column client text not null default '' check(char_length(client)<=120),
 add column start_date date,
 add column deadline date,
 add column lead_id uuid,
 add column priority text not null default 'Medium' check(priority in ('Low','Medium','High','Urgent')),
 add column github_url text check(github_url ~ '^https://github[.]com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?$' and length(github_url)<=300),
 add column status text not null default 'Planning' check(status in ('Planning','Active','On Hold','Completed','Archived')),
 add column previous_status text,
 add constraint project_dates check(deadline>=start_date),
 add constraint project_archive_state check((status='Archived')=(previous_status is not null) and previous_status in ('Planning','Active','On Hold','Completed'));
update public.projects set code='P-'||upper(replace(id::text,'-','')), status='Active';
alter table public.projects alter column code set not null,
 add constraint project_code_format check(code ~ '^[A-Z][A-Z0-9-]{0,39}$'),
 add constraint project_code_unique unique(workspace_id,code);

create table public.project_members (
 workspace_id uuid not null,
 project_id uuid not null,
 user_id uuid not null,
 primary key(workspace_id,project_id,user_id),
 foreign key(workspace_id,project_id) references public.projects(workspace_id,id) on delete cascade,
 foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id)
);
create index project_members_user on public.project_members(workspace_id,user_id);
alter table public.projects add constraint project_lead_member foreign key(workspace_id,id,lead_id)
 references public.project_members(workspace_id,project_id,user_id) deferrable initially deferred;

create table public.modules (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,
 project_id uuid not null,
 name text not null check(name=btrim(name) and char_length(name) between 1 and 80),
 description text not null default '' check(char_length(description)<=5000),
 created_at timestamptz not null default now(),
 foreign key(workspace_id,project_id) references public.projects(workspace_id,id) on delete cascade,
 unique(workspace_id,project_id,id)
);
create unique index module_name on public.modules(workspace_id,project_id,lower(name));
create table public.features (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,
 project_id uuid not null,
 module_id uuid not null,
 name text not null check(name=btrim(name) and char_length(name) between 1 and 80),
 description text not null default '' check(char_length(description)<=5000),
 acceptance_criteria text not null default '' check(char_length(acceptance_criteria)<=5000),
 priority text not null default 'Medium' check(priority in ('Low','Medium','High','Urgent')),
 deadline date,
 created_at timestamptz not null default now(),
 foreign key(workspace_id,project_id,module_id) references public.modules(workspace_id,project_id,id),
 unique(workspace_id,project_id,id)
);
create unique index feature_name on public.features(workspace_id,project_id,module_id,lower(name));
create table public.feature_members (
 workspace_id uuid not null,
 project_id uuid not null,
 feature_id uuid not null,
 user_id uuid not null,
 primary key(workspace_id,project_id,feature_id,user_id),
 foreign key(workspace_id,project_id,feature_id) references public.features(workspace_id,project_id,id) on delete cascade,
 foreign key(workspace_id,project_id,user_id) references public.project_members(workspace_id,project_id,user_id)
);
create index feature_members_user on public.feature_members(workspace_id,project_id,user_id);

-- Preserve existing task identities and assignments during the hierarchy upgrade.
insert into public.project_members(workspace_id,project_id,user_id)
 select distinct workspace_id,project_id,assignee_id from public.tasks;
insert into public.modules(workspace_id,project_id,name)
 select distinct workspace_id,project_id,'General' from public.tasks;
insert into public.features(workspace_id,project_id,module_id,name)
 select workspace_id,project_id,id,'General' from public.modules;
alter table public.tasks add column feature_id uuid;
update public.tasks t set feature_id=f.id from public.features f
 where f.workspace_id=t.workspace_id and f.project_id=t.project_id;
alter table public.tasks alter column feature_id set not null,
 add constraint task_feature foreign key(workspace_id,project_id,feature_id) references public.features(workspace_id,project_id,id),
 add constraint task_project_member foreign key(workspace_id,project_id,assignee_id) references public.project_members(workspace_id,project_id,user_id);
create index tasks_feature on public.tasks(workspace_id,project_id,feature_id);

create table public.project_activity (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,
 project_id uuid not null,
 actor_id uuid references public.profiles(id) on delete set null,
 action text not null,
 subject text not null,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(workspace_id,project_id) references public.projects(workspace_id,id) on delete cascade
);
create index project_activity_time on public.project_activity(workspace_id,project_id,created_at desc);

-- Shared project data is visible to active workspace members. Only managers can edit it.
do $$
declare relation text;
begin
 foreach relation in array array['project_members','modules','features','feature_members','project_activity'] loop
  execute format('alter table public.%I enable row level security',relation);
  execute format('revoke all on public.%I from public,anon,authenticated',relation);
  execute format('grant select on public.%I to authenticated',relation);
  execute format('create policy read_workspace on public.%I for select to authenticated using (worksync_private.role_for(workspace_id) is not null)',relation);
  if relation<>'project_activity' then
   execute format('create policy manage_workspace on public.%I for all to authenticated using (worksync_private.role_for(workspace_id) in (''admin'',''owner''))',relation);
   execute format('grant delete on public.%I to authenticated',relation);
  end if;
 end loop;
end $$;
grant insert(workspace_id,project_id,user_id) on public.project_members to authenticated;
grant insert(workspace_id,project_id,feature_id,user_id) on public.feature_members to authenticated;
grant insert(workspace_id,project_id,name,description),update(name,description) on public.modules to authenticated;
grant insert(workspace_id,project_id,module_id,name,description,acceptance_criteria,priority,deadline),
 update(module_id,name,description,acceptance_criteria,priority,deadline) on public.features to authenticated;
grant insert(code,description,client,start_date,deadline,lead_id,priority,github_url,status),
 update(code,description,client,start_date,deadline,lead_id,priority,github_url,status) on public.projects to authenticated;
grant insert(feature_id),update(feature_id) on public.tasks to authenticated;

create function worksync_private.project_lifecycle() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' and new.status='Archived' then raise exception 'Create a project before archiving it'; end if;
 if tg_op='UPDATE' then
  if old.status='Archived' then
   if new.status<>'Archived' then
    new:=old;
    new.status:=old.previous_status;
    new.previous_status:=null;
   else raise exception 'Restore this project before editing it'; end if;
  elsif new.status='Archived' then
   new:=old;
   new.previous_status:=old.status;
   new.status:='Archived';
  end if;
 end if;
 if new.lead_id is not null and (tg_op='INSERT' or old.lead_id is distinct from new.lead_id)
 and not exists(select from public.workspace_members where workspace_id=new.workspace_id and user_id=new.lead_id and active)
 then raise exception 'Choose an active project lead'; end if;
 return new;
end $$;
create trigger lifecycle before insert or update on public.projects for each row execute function worksync_private.project_lifecycle();

create function worksync_private.check_project_write() returns trigger
language plpgsql security definer set search_path='' as $$
declare project_state text; row_data jsonb;
begin
 row_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 select status into project_state from public.projects
 where workspace_id=(row_data->>'workspace_id')::uuid and id=(row_data->>'project_id')::uuid for share;
 if project_state='Archived' then raise exception 'Restore this project before editing it'; end if;
 if tg_op='INSERT' and tg_table_name in ('project_members','feature_members') and not exists(
 select from public.workspace_members where workspace_id=new.workspace_id and user_id=(row_data->>'user_id')::uuid and active)
 then raise exception 'Choose an active workspace member'; end if;
 if tg_op='UPDATE' and tg_table_name='tasks' and row_data->>'feature_id'<>to_jsonb(old)->>'feature_id'
 and worksync_private.role_for(new.workspace_id)='member' then raise exception 'Only managers can move tasks'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
create function worksync_private.record_project_activity() returns trigger
language plpgsql security definer set search_path='' as $$
declare entry jsonb; verb text; title text;
begin
 entry:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 verb:=case tg_op when 'INSERT' then 'created' when 'DELETE' then 'removed' else 'updated' end;
 title:=entry->>'name';
 if tg_table_name='projects' then
  if tg_op='UPDATE' and to_jsonb(old)->>'status'='Archived' then verb:='restored';
  elsif tg_op='UPDATE' and entry->>'status'='Archived' then verb:='archived'; end if;
 elsif tg_table_name in ('project_members','feature_members') then
  select display_name into title from public.profiles where id=(entry->>'user_id')::uuid;
  if tg_op='INSERT' then verb:='assigned'; end if;
 elsif tg_table_name='tasks' and tg_op='UPDATE' and entry->>'done'<>to_jsonb(old)->>'done' then
  verb:=case when entry->>'done'='true' then 'completed' else 'reopened' end;
 end if;
 insert into public.project_activity(workspace_id,project_id,actor_id,action,subject)
 values((entry->>'workspace_id')::uuid,coalesce(entry->>'project_id',entry->>'id')::uuid,auth.uid(),
 case tg_table_name when 'projects' then 'Project' when 'modules' then 'Module' when 'features' then 'Feature'
 when 'tasks' then 'Task' when 'project_members' then 'Project member' else 'Feature member' end ||' '||verb,coalesce(title,'Member'));
 return null;
end $$;
do $$
declare relation text;
begin
 foreach relation in array array['projects','project_members','modules','features','feature_members','tasks'] loop
  if relation<>'projects' then
   execute format('create trigger check_project before insert or update or delete on public.%I for each row execute function worksync_private.check_project_write()',relation);
  end if;
  execute format('create trigger project_history after insert or update or delete on public.%I for each row execute function worksync_private.record_project_activity()',relation);
 end loop;
end $$;
revoke all on function worksync_private.project_lifecycle(),worksync_private.check_project_write(),worksync_private.record_project_activity() from public,anon,authenticated;

-- Invoker rights keep RLS in effect, and each RPC saves fields and assignments atomically.
create function public.save_project(w uuid, project uuid, details jsonb, people uuid[]) returns uuid
language plpgsql security invoker set search_path='' as $$
declare p public.projects; saved uuid;
begin
 p:=jsonb_populate_record(null::public.projects,details);
 if p.status='Archived' then raise exception 'Use the archive action'; end if;
 if project is null then
  insert into public.projects(workspace_id,name,code,description,client,start_date,deadline,lead_id,priority,github_url,status)
  values(w,p.name,p.code,p.description,p.client,p.start_date,p.deadline,p.lead_id,p.priority,p.github_url,p.status) returning id into saved;
 else
  update public.projects set name=p.name,code=p.code,description=p.description,client=p.client,start_date=p.start_date,
   deadline=p.deadline,lead_id=p.lead_id,priority=p.priority,github_url=p.github_url,status=p.status
   where workspace_id=w and id=project and status<>'Archived' returning id into saved;
  if not found then raise exception 'Project unavailable for editing'; end if;
 end if;
 people:=array_append(coalesce(people,'{}'),p.lead_id);
 delete from public.project_members where workspace_id=w and project_id=saved and not (user_id=any(array_remove(people,null)));
 insert into public.project_members(workspace_id,project_id,user_id)
 select distinct w,saved,person from unnest(people) person where person is not null
 and not exists(select from public.project_members where workspace_id=w and project_id=saved and user_id=person);
 return saved;
end $$;
create function public.save_feature(w uuid, project uuid, feature uuid, details jsonb, people uuid[]) returns uuid
language plpgsql security invoker set search_path='' as $$
declare f public.features; saved uuid;
begin
 f:=jsonb_populate_record(null::public.features,details);
 if feature is null then
  insert into public.features(workspace_id,project_id,module_id,name,description,acceptance_criteria,priority,deadline)
  values(w,project,f.module_id,f.name,f.description,f.acceptance_criteria,f.priority,f.deadline) returning id into saved;
 else
  update public.features set module_id=f.module_id,name=f.name,description=f.description,acceptance_criteria=f.acceptance_criteria,
  priority=f.priority,deadline=f.deadline where workspace_id=w and project_id=project and id=feature returning id into saved;
  if not found then raise exception 'Feature unavailable for editing'; end if;
 end if;
 delete from public.feature_members where workspace_id=w and project_id=project and feature_id=saved and not (user_id=any(coalesce(people,'{}')));
 insert into public.feature_members(workspace_id,project_id,feature_id,user_id)
 select distinct w,project,saved,person from unnest(people) person where not exists(
 select from public.feature_members where workspace_id=w and project_id=project and feature_id=saved and user_id=person);
 return saved;
end $$;
revoke all on function public.save_project(uuid,uuid,jsonb,uuid[]),public.save_feature(uuid,uuid,uuid,jsonb,uuid[]) from public,anon,authenticated;
grant execute on function public.save_project(uuid,uuid,jsonb,uuid[]),public.save_feature(uuid,uuid,uuid,jsonb,uuid[]) to authenticated;
commit;

begin;
-- A participant or manager can work with a task. Inactive users lose access immediately.
create function worksync_private.task_access(task uuid, mode text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
 select from public.tasks t join public.projects p on p.id=t.project_id
 where t.id=task and worksync_private.role_for(t.workspace_id) is not null
 and (mode='read' or (p.status<>'Archived' and (mode='comment' or t.status not in ('In Review','Completed','Cancelled'))))
 and (worksync_private.role_for(t.workspace_id) in ('owner','admin') or t.assignee_id=auth.uid()
 or (mode in ('read','comment') and t.reviewer_id=auth.uid())
 or exists(select from public.task_contributors c where c.task_id=t.id and c.user_id=auth.uid()))
 )
$$;
revoke all on function worksync_private.task_access(uuid,text) from public,anon,authenticated;
grant execute on function worksync_private.task_access(uuid,text) to authenticated;
grant insert(workspace_id,project_id,task_id,label),update(checked,label),delete on public.task_checklist to authenticated;
grant insert(workspace_id,project_id,task_id,body) on public.task_comments to authenticated;
create policy checklist_edit on public.task_checklist for all to authenticated using (worksync_private.task_access(task_id,'write'));
create policy comment_add on public.task_comments for insert to authenticated with check (author_id=auth.uid() and worksync_private.task_access(task_id,'comment'));
drop policy read_workspace on public.task_attachments;
create policy attachment_read on public.task_attachments for select to authenticated using (worksync_private.task_access(task_id,'read'));
-- Recheck under the task lock to serialize checklist changes against review submission.
create function worksync_private.guard_task_child() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid:=case when tg_op='DELETE' then old.task_id else new.task_id end;
begin
 perform 1 from public.tasks where id=target for update;
 if not worksync_private.task_access(target,case when tg_table_name='task_comments' then 'comment' else 'write' end)
 then raise exception 'This task is read-only or unavailable'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function worksync_private.guard_task_child() from public,anon,authenticated;
create trigger guard_child before insert or update or delete on public.task_checklist for each row execute function worksync_private.guard_task_child();
create trigger guard_child before insert on public.task_comments for each row execute function worksync_private.guard_task_child();
create trigger guard_child before insert or delete on public.task_attachments for each row execute function worksync_private.guard_task_child();

insert into storage.buckets(id,name,public,file_size_limit) values('task-files','task-files',false,10485760);
-- Object names are task UUID / uploader UUID / randomly generated UUID.
create policy task_upload on storage.objects for insert to authenticated with check (
 bucket_id='task-files' and name ~ ('^[0-9a-f-]{36}/'||auth.uid()::text||'/[0-9a-f-]{36}$')
 and worksync_private.task_access(split_part(name,'/',1)::uuid,'write')
);
create policy task_download on storage.objects for select to authenticated using (
 bucket_id='task-files' and (exists(select from public.task_attachments a where a.path=objects.name)
 or (split_part(name,'/',2)=auth.uid()::text and worksync_private.task_access(split_part(name,'/',1)::uuid,'read')))
);
create policy task_upload_cleanup on storage.objects for delete to authenticated using (
 bucket_id='task-files' and split_part(name,'/',2)=auth.uid()::text
 and worksync_private.task_access(split_part(name,'/',1)::uuid,'read')
 and not exists(select from public.task_attachments a where a.path=objects.name)
);
create function public.register_attachment(w uuid,task uuid,object_path text,file_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare saved uuid;
begin
 if not worksync_private.task_access(task,'write') or object_path !~ ('^'||task::text||'/'||auth.uid()::text||'/[0-9a-f-]{36}$')
 or not exists(select from storage.objects where bucket_id='task-files' and name=object_path)
 then raise exception 'File unavailable'; end if;
 insert into public.task_attachments(workspace_id,project_id,task_id,uploader_id,path,filename)
 select w,project_id,task,auth.uid(),object_path,btrim(file_name) from public.tasks where workspace_id=w and id=task
 returning id into saved;
 if not found then raise exception 'Task unavailable'; end if;
 return saved;
end $$;
create function public.detach_file(w uuid,attachment uuid) returns text
language plpgsql security definer set search_path='' as $$
declare object_path text;
begin
 delete from public.task_attachments where id=attachment and workspace_id=w and uploader_id=auth.uid() returning path into object_path;
 if not found then raise exception 'Only the uploader can remove this file'; end if;
 return object_path;
end $$;
revoke all on function public.register_attachment(uuid,uuid,text,text),public.detach_file(uuid,uuid) from public,anon,authenticated;
grant execute on function public.register_attachment(uuid,uuid,text,text),public.detach_file(uuid,uuid) to authenticated;
commit;

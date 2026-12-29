begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('avatars','avatars',false,2097152,array['image/jpeg','image/png','image/webp']);
create policy avatar_upload on storage.objects for insert to authenticated
with check (bucket_id='avatars' and name ~ ('^' || auth.uid()::text || '/[0-9a-f-]{36}[.](png|jpg|webp)$'));
create policy avatar_read on storage.objects for select to authenticated
using (bucket_id='avatars' and (
 split_part(name,'/',1)=auth.uid()::text or exists(select 1 from public.profiles p where p.avatar_path=objects.name)
));
create policy avatar_delete on storage.objects for delete to authenticated
using (bucket_id='avatars' and split_part(name,'/',1)=auth.uid()::text
 and not exists(select 1 from public.profiles p where p.avatar_path=objects.name));
commit;

begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema worksync_private;
revoke all on schema worksync_private from public;
grant usage on schema worksync_private to authenticated;

create table public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null check (display_name = btrim(display_name) and char_length(display_name) between 1 and 80),
 avatar_path text check (avatar_path ~ ('^' || id::text || '/[0-9a-f-]{36}[.](png|jpg|webp)$')),
 created_at timestamptz not null default now()
);
create table public.workspaces (
 id uuid primary key default gen_random_uuid(),
 name text not null check (name = btrim(name) and char_length(name) between 1 and 80),
 created_at timestamptz not null default now()
);
create table public.workspace_members (
 workspace_id uuid references public.workspaces on delete cascade,
 user_id uuid references public.profiles on delete cascade,
 role text not null check (role in ('owner','admin','member')),
 active boolean not null default true,
 joined_at timestamptz not null default now(),
 primary key (workspace_id,user_id),
 check (role <> 'owner' or active)
);
create unique index workspace_owner on public.workspace_members(workspace_id) where role='owner';
create index memberships_by_user on public.workspace_members(user_id,workspace_id);
create table public.invitations (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces on delete cascade,
 email text not null check (email=lower(btrim(email)) and char_length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
 role text not null check (role in ('admin','member')),
 token_hash bytea not null unique check (octet_length(token_hash)=32),
 invited_by uuid references public.profiles on delete set null,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '7 days',
 accepted_at timestamptz,
 revoked_at timestamptz,
 check (expires_at>created_at),
 check (accepted_at is null or revoked_at is null)
);
create index workspace_invites on public.invitations(workspace_id,created_at desc);
create unique index pending_invite on public.invitations(workspace_id,email) where accepted_at is null and revoked_at is null;

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.invitations enable row level security;
revoke all on public.profiles,public.workspaces,public.workspace_members,public.invitations from public,anon,authenticated;
grant select on public.profiles,public.workspaces,public.workspace_members to authenticated;
grant update(display_name,avatar_path) on public.profiles to authenticated;
grant update(name) on public.workspaces to authenticated;
grant select(id,workspace_id,email,role,created_at,expires_at,accepted_at,revoked_at) on public.invitations to authenticated;

create function worksync_private.add_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.profiles(id,display_name) values(new.id,coalesce(nullif(left(btrim(split_part(new.email,'@',1)),80),''),'New member'));
 return new;
end $$;
create trigger create_profile after insert on auth.users for each row execute function worksync_private.add_profile();
insert into public.profiles(id,display_name)
 select id,coalesce(nullif(left(btrim(split_part(email,'@',1)),80),''),'New member') from auth.users on conflict do nothing;

-- Definer lookups break policy recursion. The caller identity always comes from the JWT.
create function worksync_private.role_for(w uuid) returns text
language sql stable security definer set search_path='' as $$
 select role from public.workspace_members where workspace_id=w and user_id=auth.uid() and active
$$;
create function worksync_private.can_view_profile(person uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select person=auth.uid() or exists (
 select 1 from public.workspace_members mine join public.workspace_members other using(workspace_id)
 where mine.user_id=auth.uid() and mine.active and other.user_id=person
 and (other.active or mine.role in ('owner','admin')))
$$;
revoke all on all functions in schema worksync_private from public,anon,authenticated;
grant execute on function worksync_private.role_for(uuid),worksync_private.can_view_profile(uuid) to authenticated;

create policy profile_read on public.profiles for select to authenticated using (worksync_private.can_view_profile(id));
create policy profile_edit on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());
create policy workspace_read on public.workspaces for select to authenticated using (worksync_private.role_for(id) is not null);
create policy workspace_edit on public.workspaces for update to authenticated using (worksync_private.role_for(id)='owner') with check (worksync_private.role_for(id)='owner');
create policy membership_read on public.workspace_members for select to authenticated using (
 user_id=auth.uid() or (worksync_private.role_for(workspace_id) is not null and (active or worksync_private.role_for(workspace_id) in ('admin','owner')))
);
create policy invitation_read on public.invitations for select to authenticated using (worksync_private.role_for(workspace_id) in ('owner','admin'));

create function public.create_workspace(workspace_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare w uuid;
begin
 if auth.uid() is null then raise exception 'Sign in first'; end if;
 insert into public.workspaces(name) values(btrim(workspace_name)) returning id into w;
 insert into public.workspace_members(workspace_id,user_id,role) values(w,auth.uid(),'owner');
 return w;
end $$;

create function public.manage_member(w uuid, person uuid, new_role text, enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare actor text; target text;
begin
 perform 1 from public.workspaces where id=w for update;
 actor:=worksync_private.role_for(w);
 select role into target from public.workspace_members where workspace_id=w and user_id=person;
 if actor is null or target is null or target='owner' or person=auth.uid()
 or new_role is null or new_role not in ('admin','member')
 or (actor<>'owner' and (actor<>'admin' or target<>'member' or new_role<>'member'))
 then raise exception 'You cannot change this member'; end if;
 update public.workspace_members set role=new_role,active=enabled where workspace_id=w and user_id=person;
 if not enabled or new_role='member' then
  update public.invitations set revoked_at=now() where workspace_id=w and invited_by=person and accepted_at is null and revoked_at is null;
 end if;
end $$;

create function public.create_invitation(w uuid, recipient text, invite_role text) returns text
language plpgsql security definer set search_path='' as $$
declare actor text; secret text; address text:=lower(btrim(recipient));
begin
 perform 1 from public.workspaces where id=w for update;
 actor:=worksync_private.role_for(w);
 if actor is null or actor='member' or (invite_role='admin' and actor<>'owner') then raise exception 'You cannot invite this role'; end if;
 if exists(select 1 from public.workspace_members m join auth.users u on u.id=m.user_id where m.workspace_id=w and lower(u.email)=address)
 then raise exception 'This email already belongs to a member. Manage their access in Team.'; end if;
 update public.invitations set revoked_at=now() where workspace_id=w and email=address and expires_at<=now() and accepted_at is null and revoked_at is null;
 if exists(select 1 from public.invitations where workspace_id=w and email=address and accepted_at is null and revoked_at is null)
 then raise exception 'An invitation is pending. Revoke it to issue another.'; end if;
 secret:=encode(extensions.gen_random_bytes(32),'hex');
 insert into public.invitations(workspace_id,email,role,token_hash,invited_by)
 values(w,address,invite_role,extensions.digest(secret,'sha256'),auth.uid());
 return secret;
end $$;

create function public.revoke_invitation(invite_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.invitations set revoked_at=now() where id=invite_id and accepted_at is null and revoked_at is null
 and (worksync_private.role_for(workspace_id)='owner' or (role='member' and worksync_private.role_for(workspace_id)='admin'));
 if not found then raise exception 'Invitation unavailable'; end if;
end $$;

create function public.accept_invitation(secret text) returns uuid
language plpgsql security definer set search_path='' as $$
declare invite public.invitations; w uuid;
begin
 if secret is null or secret !~ '^[0-9a-f]{64}$' then raise exception 'Invalid invitation'; end if;
 select workspace_id into w from public.invitations where token_hash=extensions.digest(secret,'sha256');
 perform 1 from public.workspaces where id=w for update;
 update public.invitations set accepted_at=clock_timestamp()
 where token_hash=extensions.digest(secret,'sha256') and accepted_at is null and revoked_at is null and expires_at>clock_timestamp()
 and email=(select lower(email) from auth.users where id=auth.uid() and email_confirmed_at is not null)
 returning * into invite;
 if not found then raise exception 'Invitation unavailable. Check the signed-in email or request a new link.'; end if;
 insert into public.workspace_members(workspace_id,user_id,role) values(invite.workspace_id,auth.uid(),invite.role);
 return invite.workspace_id;
end $$;
revoke all on function public.create_workspace(text),public.manage_member(uuid,uuid,text,boolean),public.create_invitation(uuid,text,text),public.revoke_invitation(uuid),public.accept_invitation(text) from public,anon,authenticated;
grant execute on function public.create_workspace(text),public.manage_member(uuid,uuid,text,boolean),public.create_invitation(uuid,text,text),public.revoke_invitation(uuid),public.accept_invitation(text) to authenticated;
commit;

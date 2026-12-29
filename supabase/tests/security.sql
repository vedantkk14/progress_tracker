-- Checks every object, so a table or function added later cannot be exposed by accident.
do $$
declare found text;
begin
 select string_agg(c.relname,', ') into found from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and not c.relrowsecurity;
 assert found is null,'Row level security is off: '||found;
 select string_agg(c.relname,', ') into found from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='v'
 and not coalesce('security_invoker=true'=any(c.reloptions),false);
 assert found is null,'Views that bypass row level security: '||found;
 select string_agg(distinct c.relname,', ') into found from pg_class c where c.relnamespace in ('public'::regnamespace,'worksync_private'::regnamespace) and c.relkind in ('r','v','p')
 and (has_table_privilege('anon',c.oid,'select,insert,update,delete,truncate') or has_any_column_privilege('anon',c.oid,'select,insert,update'));
 assert found is null,'Open to signed-out visitors: '||found;
 select string_agg(p.proname,', ') into found from pg_proc p where p.pronamespace in ('public'::regnamespace,'worksync_private'::regnamespace) and has_function_privilege('anon',p.oid,'execute');
 assert found is null,'Functions open to signed-out visitors: '||found;
 select string_agg(p.proname,', ') into found from pg_proc p where p.pronamespace in ('public'::regnamespace,'worksync_private'::regnamespace)
 and not exists(select from unnest(p.proconfig) x where x like 'search_path=%');
 assert found is null,'Functions without a fixed search path: '||found;
 -- Records that only the workflow functions may write.
 select string_agg(c.relname,', ') into found from pg_class c where c.relnamespace='public'::regnamespace
 and c.relname in ('tasks','task_history','task_reviews','point_awards','task_reassignments','task_contributors','task_dependencies','task_attachments','work_logs','work_log_history',
  'notifications','workspace_members','invitations','project_activity')
 and (has_table_privilege('authenticated',c.oid,'insert,update,delete,truncate') or has_any_column_privilege('authenticated',c.oid,'insert,update'));
 assert found is null,'Directly writable: '||found;
 select string_agg(c.relname,', ') into found from pg_class c where c.relnamespace in ('public'::regnamespace,'worksync_private'::regnamespace) and c.relkind='r' and has_table_privilege('authenticated',c.oid,'truncate');
 assert found is null,'Can be truncated: '||found;
 -- Everything a member can call directly. Extend this list on purpose, not by default.
 select string_agg(p.proname,', ' order by p.proname) into found from pg_proc p where p.pronamespace='worksync_private'::regnamespace and has_function_privilege('authenticated',p.oid,'execute');
 assert found='can_view_profile, leave_days, role_for, task_access',found;
 assert not has_column_privilege('authenticated','public.invitations','token_hash','select');
end $$;

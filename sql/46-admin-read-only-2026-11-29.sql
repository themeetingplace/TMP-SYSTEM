begin;

-- Restrictive policies compose with the existing policies. This keeps SELECT
-- and all other roles' rules intact, while any Admin write must fail RLS.
do $$
declare
    t record;
begin
    for t in
        select n.nspname as schema_name, c.relname as table_name
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
         where c.relrowsecurity and c.relkind in ('r', 'p')
           and (n.nspname = 'public' or (n.nspname = 'storage' and c.relname = 'objects'))
    loop
        execute format('drop policy if exists admin_read_only_insert on %I.%I', t.schema_name, t.table_name);
        execute format('drop policy if exists admin_read_only_update on %I.%I', t.schema_name, t.table_name);
        execute format('drop policy if exists admin_read_only_delete on %I.%I', t.schema_name, t.table_name);
        execute format(
            'create policy admin_read_only_insert on %I.%I as restrictive for insert to authenticated
             with check ((select public.get_my_role()) is distinct from ''admin'')', t.schema_name, t.table_name);
        execute format(
            'create policy admin_read_only_update on %I.%I as restrictive for update to authenticated
             using ((select public.get_my_role()) is distinct from ''admin'')
             with check ((select public.get_my_role()) is distinct from ''admin'')', t.schema_name, t.table_name);
        execute format(
            'create policy admin_read_only_delete on %I.%I as restrictive for delete to authenticated
             using ((select public.get_my_role()) is distinct from ''admin'')', t.schema_name, t.table_name);
    end loop;
end $$;

-- These authorization checks are also used by the SECURITY DEFINER RPCs.
create or replace function public.expense_is_reviewer()
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(public.expense_current_role() = 'owner', false); $$;

create or replace function public.can_review_contract_signatures()
returns boolean language sql stable security definer set search_path = public
as $$ select public.is_owner(); $$;

-- The database API validates the bearer token before checking its service role.
create or replace function public.can_execute_renewal_poll()
returns boolean language sql stable set search_path = public
as $$ select coalesce(auth.role() = 'service_role', false) or public.is_owner(); $$;
revoke all on function public.can_execute_renewal_poll() from public;
grant execute on function public.can_execute_renewal_poll() to authenticated, service_role;

-- Rent-payment reports and supporting files are part of the read-only accounting view.
drop policy if exists rent_payment_reports_admin_readonly on public.rent_payment_reports;
create policy rent_payment_reports_admin_readonly on public.rent_payment_reports
    for select to authenticated using ((select public.get_my_role()) = 'admin');

drop policy if exists rent_payment_proofs_admin_readonly on storage.objects;
create policy rent_payment_proofs_admin_readonly on storage.objects
    for select to authenticated using (bucket_id = 'rent-payment-proofs'
        and (select public.get_my_role()) = 'admin');

do $$
declare
    table_name text;
begin
    foreach table_name in array array['admins', 'audit_log', 'expense_claims', 'management_leads', 'system_notification_reads']
    loop
        if to_regclass(format('public.%I', table_name)) is null then continue; end if;
        execute format('drop policy if exists admin_outside_view_scope on public.%I', table_name);
        execute format(
            'create policy admin_outside_view_scope on public.%I as restrictive for select to authenticated
             using ((select public.get_my_role()) is distinct from ''admin'')', table_name);
    end loop;
end $$;

notify pgrst, 'reload schema';
commit;

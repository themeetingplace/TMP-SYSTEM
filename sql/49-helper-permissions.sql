begin;

-- Reuse the existing building resolver, which verifies the owner's grants
-- and resolves legacy bed names before filtering by access.
create or replace function public.pms_helper_view_enabled(p_view text)
returns boolean language sql stable set search_path = public
as $$
    select coalesce(views ? p_view or (
        views = '[]'::jsonb and p_view in ('occupancy', 'contracts', 'unsettled', 'expenses', 'maintenance', 'tenants')
    ), false)
    from (select public.get_my_allowed_views() as views) account;
$$;
revoke all on function public.pms_helper_view_enabled(text) from public;
grant execute on function public.pms_helper_view_enabled(text) to authenticated;

do $$
declare
    rule record;
    helper text := '(select public.expense_current_role()) is distinct from ''helper''';
    can_submit text;
begin
    for rule in
        select c.relname as table_name
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relrowsecurity and c.relkind in ('r', 'p')
    loop
        -- Existing permissive policies still validate the submitting account and payload.
        can_submit := case rule.table_name
            when 'expense_claims' then 'public.pms_helper_view_enabled(''expenses'') and public.pms_admin_building_access(building_id)'
            when 'rent_payment_reports' then '(public.pms_helper_view_enabled(''unsettled'') or public.pms_helper_view_enabled(''dashboard_rent_collection'')) and public.pms_admin_building_access(building_id)'
            when 'system_notification_reads' then
                '(exists (select 1 from public.contracts c where public.pms_helper_view_enabled(''contracts'') and
                    ((notification_id = ''contract-pending-'' || c.id and c.status = ''待簽署'')
                    or (notification_id = ''contract-expiring-'' || c.id and c.status = ''即將到期'')))
                or exists (select 1 from public.maintenances m where notification_id = ''maint-todo-'' || m.id and m.status = ''待處理'')
                or exists (select 1 from public.invoices i where public.pms_helper_view_enabled(''dashboard_rent_collection'')
                    and i.status = ''欠繳'' and i.due_date < current_date and notification_id = ''inv-overdue-'' || i.id))'
            else 'false'
        end;
        execute format('drop policy if exists helper_scoped_insert on public.%I', rule.table_name);
        execute format('create policy helper_scoped_insert on public.%I as restrictive for insert to authenticated with check (%s or (%s))',
                       rule.table_name, helper, can_submit);
        execute format('drop policy if exists helper_read_only_update on public.%I', rule.table_name);
        execute format('create policy helper_read_only_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)',
                       rule.table_name, helper, helper);
        execute format('drop policy if exists helper_read_only_delete on public.%I', rule.table_name);
        execute format('create policy helper_read_only_delete on public.%I as restrictive for delete to authenticated using (%s)',
                       rule.table_name, helper);
    end loop;

    for rule in select * from (values
        ('buildings', 'public.pms_admin_building_access(id)'),
        ('properties', 'public.pms_admin_building_access(building_id)'),
        -- The helper calendar requires contracts even when contract management is disabled.
        ('contracts', 'coalesce(contract_type, ''cohousing'') = ''cohousing'' and public.pms_admin_building_access(building_id, property_id, property_name)'),
        ('tenants', 'public.pms_helper_view_enabled(''tenants'') and public.pms_admin_tenant_access(name, current_property)'),
        ('invoices', 'direction = ''in'' and (case when building_id is not null then public.pms_admin_building_access(building_id)
             when contract_id is not null then exists (select 1 from public.contracts c where c.id = invoices.contract_id)
             else public.pms_admin_building_access(null, null, property_name) end)
             and (public.pms_helper_view_enabled(''unsettled'') or public.pms_helper_view_enabled(''dashboard_rent_collection'')
                  or ((public.pms_helper_view_enabled(''occupancy'') or public.pms_helper_view_enabled(''tenants''))
                       and (contract_id is not null or (nullif(tenant, '''') is not null and nullif(property_name, '''') is not null))))'),
        ('maintenances', 'public.pms_helper_view_enabled(''maintenance'') and public.pms_admin_building_access(building_id, null, property_name)'),
        ('contract_templates', 'public.pms_helper_view_enabled(''contracts'') and public.pms_admin_building_access(building_id)'),
        ('expense_claims', 'public.pms_helper_view_enabled(''expenses'') and public.pms_admin_building_access(building_id)'),
        ('rent_payment_reports', '(public.pms_helper_view_enabled(''unsettled'') or public.pms_helper_view_enabled(''dashboard_rent_collection'')) and public.pms_admin_building_access(building_id)'),
        ('checkins', 'false'), ('owners', 'false'), ('deposits', 'false'), ('settlements', 'false'),
        ('admins', 'false'), ('audit_log', 'false'), ('management_leads', 'false'),
        ('line_messages', 'false'), ('rent_rules', 'false')
    ) as scope(table_name, predicate)
    loop
        execute format('drop policy if exists helper_authorized_select on public.%I', rule.table_name);
        execute format('create policy helper_authorized_select on public.%I as restrictive for select to authenticated using (%s or (%s))',
                       rule.table_name, helper, rule.predicate);
    end loop;
end $$;

-- Keep the explicit delete action for a helper's own expense entries.
create or replace function public.delete_expense_claim(p_claim_id uuid)
returns public.expense_claims language plpgsql security definer set search_path = public
as $$
declare v_claim public.expense_claims%rowtype;
begin
    delete from public.expense_claims c
    where c.id = p_claim_id and (public.expense_is_reviewer() or (
        public.expense_current_role() = 'helper' and c.submitted_by = auth.uid()
        and public.pms_helper_view_enabled('expenses') and public.pms_admin_building_access(c.building_id)
    ))
    returning c.* into v_claim;
    if not found then raise exception '找不到可刪除的館務報帳紀錄'; end if;
    return v_claim;
end;
$$;

create or replace function public.pms_unlinked_helper_receipt(p_path text)
returns boolean language sql stable security definer set search_path = public
as $$
    select split_part(p_path, '/', 1) = auth.uid()::text
        and not exists (select 1 from public.expense_claims c where c.receipt_path = p_path);
$$;
revoke all on function public.pms_unlinked_helper_receipt(text) from public;
grant execute on function public.pms_unlinked_helper_receipt(text) to authenticated;

-- Only linked, reviewed contract files and supporting uploads are readable.
drop policy if exists helper_authorized_select on storage.objects;
create policy helper_authorized_select on storage.objects as restrictive for select to authenticated
using (
    (select public.expense_current_role()) is distinct from 'helper'
    or bucket_id = 'helper-training'
    or (bucket_id = 'contract-pdfs' and public.pms_helper_view_enabled('contracts') and exists (
        select 1 from public.contracts c where c.signed_file_url = objects.name
    ))
    or (bucket_id = 'expense-receipts' and exists (
        select 1 from public.expense_claims c where c.receipt_path = objects.name
    ))
    or (bucket_id = 'rent-payment-proofs' and exists (
        select 1 from public.rent_payment_reports r where r.evidence_path = objects.name and r.submitted_by = auth.uid()
    ))
    or (bucket_id = 'expense-receipts' and public.pms_helper_view_enabled('expenses')
        and public.pms_unlinked_helper_receipt(name))
);

drop policy if exists helper_authorized_insert on storage.objects;
create policy helper_authorized_insert on storage.objects as restrictive for insert to authenticated
with check (
    (select public.expense_current_role()) is distinct from 'helper'
    or ((storage.foldername(name))[1] = auth.uid()::text and (
        (bucket_id = 'expense-receipts' and public.pms_helper_view_enabled('expenses'))
        or (bucket_id = 'rent-payment-proofs' and (public.pms_helper_view_enabled('unsettled') or public.pms_helper_view_enabled('dashboard_rent_collection')))
    ))
);

drop policy if exists helper_read_only_update on storage.objects;
create policy helper_read_only_update on storage.objects as restrictive for update to authenticated
using ((select public.expense_current_role()) is distinct from 'helper')
with check ((select public.expense_current_role()) is distinct from 'helper');

drop policy if exists helper_authorized_delete on storage.objects;
create policy helper_authorized_delete on storage.objects as restrictive for delete to authenticated
using (
    (select public.expense_current_role()) is distinct from 'helper'
    or (bucket_id = 'expense-receipts' and public.pms_helper_view_enabled('expenses')
        and public.pms_unlinked_helper_receipt(name))
);

notify pgrst, 'reload schema';
commit;

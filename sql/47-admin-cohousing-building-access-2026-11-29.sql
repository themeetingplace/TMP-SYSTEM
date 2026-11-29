begin;

-- Resolve older records without a building ID from a unique building or bed.
-- Resolve against all records first, then check the current account's grant.
create or replace function public.pms_admin_building_access(
    p_building_id text, p_property_id text default null, p_property_name text default null
) returns boolean language sql stable security definer set search_path = public
as $$
    with matches as (
        select p.building_id as id from public.properties p where p.name = p_property_name
        union
        select b.id from public.buildings b where b.name = p_property_name
    ), location as (
        select coalesce(nullif(p_building_id, ''),
            (select p.building_id from public.properties p where p.id = p_property_id),
            (select case when count(*) = 1 then min(id) end from matches where id is not null)) as id
    )
    select exists (
        select 1 from public.buildings b join location l on l.id = b.id
        where coalesce(b.mode, 'cohousing') = 'cohousing'
          and coalesce(public.get_my_allowed_buildings() ? b.id, false)
    );
$$;
revoke all on function public.pms_admin_building_access(text,text,text) from public;
grant execute on function public.pms_admin_building_access(text,text,text) to authenticated;

create or replace function public.pms_admin_tenant_access(p_tenant text, p_property_name text)
returns boolean language sql stable security definer set search_path = public
as $$
    select case when nullif(p_property_name, '') is not null
        then public.pms_admin_building_access(null, null, p_property_name)
        else coalesce((
            select coalesce(c.contract_type, 'cohousing') = 'cohousing'
               and public.pms_admin_building_access(c.building_id, c.property_id, c.property_name)
            from public.contracts c where c.tenant = p_tenant
            order by c.start_date desc nulls last, c.created_at desc nulls last, c.id desc
            limit 1
        ), false)
    end;
$$;
revoke all on function public.pms_admin_tenant_access(text,text) from public;
grant execute on function public.pms_admin_tenant_access(text,text) to authenticated;

-- These clauses apply only to Admin. Owner and helper keep their existing policies.
do $$
declare rule record;
begin
    for rule in select * from (values
        ('buildings', 'coalesce(mode, ''cohousing'') = ''cohousing'' and id in (select jsonb_array_elements_text(public.get_my_allowed_buildings()))'),
        ('properties', 'public.pms_admin_building_access(building_id)'),
        ('contracts', 'coalesce(contract_type, ''cohousing'') = ''cohousing'' and public.pms_admin_building_access(building_id, property_id, property_name)'),
        ('invoices', 'case when building_id is not null then public.pms_admin_building_access(building_id) when contract_id is not null then exists (select 1 from public.contracts c where c.id = invoices.contract_id) else public.pms_admin_building_access(null, null, property_name) end'),
        ('maintenances', 'public.pms_admin_building_access(building_id, null, property_name)'),
        ('tenants', 'public.pms_admin_tenant_access(name, current_property)'),
        ('checkins', 'public.pms_admin_building_access(null, null, property_name)'),
        ('contract_templates', 'public.pms_admin_building_access(building_id)'),
        ('rent_payment_reports', 'public.pms_admin_building_access(building_id)'),
        ('owners', 'false'), ('deposits', 'false'), ('settlements', 'false'),
        ('line_messages', 'false'), ('rent_rules', 'false')
    ) as scope(table_name, predicate)
    loop
        execute format('drop policy if exists admin_authorized_cohousing_select on public.%I', rule.table_name);
        execute format('create policy admin_authorized_cohousing_select on public.%I as restrictive for select to authenticated using ((select public.get_my_role()) is distinct from ''admin'' or (%s))',
                       rule.table_name, rule.predicate);
    end loop;
end $$;

-- Only grant access to referenced attachments whose parent rows are visible.
drop policy if exists admin_authorized_cohousing_select on storage.objects;
create policy admin_authorized_cohousing_select on storage.objects
as restrictive for select to authenticated using (
    (select public.get_my_role()) is distinct from 'admin'
    or (bucket_id = 'contract-pdfs' and exists (
        select 1 from public.contracts c where c.signed_file_url = objects.name))
    or (bucket_id = 'id-cards' and exists (
        select 1 from public.tenants t where objects.name in (t.id_card_front_path, t.id_card_back_path)))
    or (bucket_id = 'rent-payment-proofs' and exists (
        select 1 from public.rent_payment_reports r where r.evidence_path = objects.name))
);

comment on column public.admins.allowed_buildings is 'Owner 授權給 Admin 或小幫手的共居館別 ID；空陣列代表無館別授權。';
notify pgrst, 'reload schema';
commit;

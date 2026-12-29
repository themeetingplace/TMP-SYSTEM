begin;

alter table public.expense_claims
    add column if not exists receipt_printed_at timestamptz,
    add column if not exists receipt_paper_received_at timestamptz;

drop policy if exists expense_claims_receipt_markers_unset_on_insert on public.expense_claims;
create policy expense_claims_receipt_markers_unset_on_insert on public.expense_claims
    as restrictive for insert to authenticated
    with check (receipt_printed_at is null and receipt_paper_received_at is null);

create or replace function public.set_expense_receipt_marker(
    p_claim_id uuid,
    p_marker text,
    p_marked boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_claim public.expense_claims%rowtype;
begin
    if (select public.get_my_role()) is distinct from 'owner' then
        raise exception '只有 Owner 可更新報帳單據處理狀態' using errcode = '42501';
    end if;
    if p_marker is null or p_marker not in ('printed', 'paper_received') or p_marked is null then
        raise exception '不支援的單據處理狀態' using errcode = '22023';
    end if;

    update public.expense_claims
    set receipt_printed_at = case when p_marker = 'printed'
            then case when p_marked then coalesce(receipt_printed_at, now()) end
            else receipt_printed_at end,
        receipt_paper_received_at = case when p_marker = 'paper_received'
            then case when p_marked then coalesce(receipt_paper_received_at, now()) end
            else receipt_paper_received_at end
    where id = p_claim_id
    returning * into v_claim;
    if not found then
        raise exception '找不到館務報帳紀錄' using errcode = 'P0002';
    end if;

    return jsonb_build_object(
        'receipt_printed_at', v_claim.receipt_printed_at,
        'receipt_paper_received_at', v_claim.receipt_paper_received_at
    );
end;
$$;

revoke all on function public.set_expense_receipt_marker(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.set_expense_receipt_marker(uuid, text, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;

begin;

create table if not exists public.contract_signing_invites (
  id uuid primary key,
  contract_id text not null references public.contracts(id) on delete cascade,
  tenant_id text not null references public.tenants(id) on delete cascade,
  line_user_id text not null,
  issued_by uuid not null references auth.users(id),
  contract_updated_at timestamptz not null,
  source_sha256 text not null,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  submitted_at timestamptz,
  signed_sha256 text,
  consent_version text,
  source_removed_at timestamptz
);

create index if not exists contract_signing_invites_source_expiry
  on public.contract_signing_invites(expires_at) where source_removed_at is null;

alter table public.contract_signing_invites enable row level security;
revoke all on public.contract_signing_invites from public, anon, authenticated;
grant select, insert, update, delete on public.contract_signing_invites to service_role;

-- Keep staging and pending online-signing files owner-only inside the existing private PDF bucket.
drop policy if exists online_signatures_staging_owner on storage.objects;
create policy online_signatures_staging_owner on storage.objects
as restrictive for all to public
using (
  bucket_id <> 'contract-pdfs' or name !~ '^(online-signing-staging/|pending-signatures/[^/]+/online_)'
  or (select public.get_my_role()) = 'owner'
)
with check (
  bucket_id <> 'contract-pdfs' or name !~ '^(online-signing-staging/|pending-signatures/[^/]+/online_)'
  or (select public.get_my_role()) = 'owner'
);

drop policy if exists online_signatures_approved_staff_read on storage.objects;
create policy online_signatures_approved_staff_read on storage.objects
as restrictive for select to public
using (bucket_id <> 'contract-pdfs' or name !~ '^online-signed_' or (select public.get_my_role()) in ('owner', 'admin', 'helper', 'viewer'));

create or replace function public.record_online_contract_signature(
  p_invite uuid,
  p_line_user text,
  p_pdf_hash text,
  p_file_size integer
) returns boolean
language plpgsql
set search_path = public
as $$
declare
  invitation public.contract_signing_invites%rowtype;
  lease public.contracts%rowtype;
  file_path text;
begin
  select * into invitation from public.contract_signing_invites where id = p_invite for update;
  if not found or invitation.expires_at <= now() or invitation.line_user_id <> p_line_user then
    return false;
  end if;

  if invitation.submitted_at is not null then
    return invitation.signed_sha256 = p_pdf_hash;
  end if;

  select * into lease from public.contracts where id = invitation.contract_id for update;
  if not found or lease.updated_at is distinct from invitation.contract_updated_at or
     lease.signed_file_url is not null or lease.status in ('已簽署', '已終止') or
     not exists (select 1 from public.tenants where id = invitation.tenant_id and line_user_id = p_line_user) or
     exists (select 1 from public.contract_signature_submissions where contract_id = invitation.contract_id and status = 'pending') then
    return false;
  end if;

  if p_pdf_hash is null or p_pdf_hash !~ '^[a-f0-9]{64}$' or p_file_size <= 0 or p_file_size > 10485760 then
    return false;
  end if;

  file_path := 'pending-signatures/' || invitation.contract_id || '/online_' || p_invite || '_' || p_pdf_hash || '.pdf';
  insert into public.contract_signature_submissions (
    id, contract_id, tenant_id, line_user_id, storage_path, original_file_name, content_type, file_size, status
  ) values (
    p_invite, invitation.contract_id, invitation.tenant_id, p_line_user, file_path,
    '線上簽署_' || invitation.contract_id || '.pdf', 'application/pdf', p_file_size, 'pending'
  );

  update public.contract_signing_invites
    set submitted_at = now(), signed_sha256 = p_pdf_hash, consent_version = 'electronic-lease-v1'
    where id = p_invite;
  return true;
end;
$$;

revoke all on function public.record_online_contract_signature(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.record_online_contract_signature(uuid, text, text, integer) to service_role;

notify pgrst, 'reload schema';

commit;

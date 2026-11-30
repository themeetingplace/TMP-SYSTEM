begin;

alter table public.contract_signing_invites
  add column if not exists lease_terms jsonb,
  add column if not exists document_key text,
  add column if not exists line_dispatch_at timestamptz,
  add column if not exists line_sent_at timestamptz;

create index if not exists contract_signing_invites_recent_delivery
  on public.contract_signing_invites(contract_id, line_dispatch_at desc) where line_dispatch_at is not null;

create or replace function public.online_signing_terms(lease public.contracts)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_array(lease.tenant, lease.property_id, lease.property_name, lease.building_id,
    lease.contract_type, lease.sign_date, lease.start_date, lease.end_date, lease.term_months,
    lease.amount, lease.deposit_amount);
$$;

create or replace function public.online_signing_lease_is_current(
  lease public.contracts, invitation public.contract_signing_invites
) returns boolean language sql stable set search_path = public as $$
  select lease.id is not null
    and lease.contract_type in ('cohousing', 'managed-tenant')
    and lease.signed_file_url is null
    and coalesce(lease.status, '') not in ('已簽署', '已終止')
    and lease.terminated_date is null
    and coalesce(lease.renewal_state, '') <> 'terminated'
    and (case when invitation.lease_terms is null then lease.updated_at is not distinct from invitation.contract_updated_at
              else public.online_signing_terms(lease) = invitation.lease_terms end)
    and exists (select 1 from public.tenants where id = invitation.tenant_id and line_user_id = invitation.line_user_id);
$$;

-- Older invitations remain valid only if their original version still matches.
update public.contract_signing_invites i
set lease_terms = public.online_signing_terms(c)
from public.contracts c
where c.id = i.contract_id and c.updated_at = i.contract_updated_at
  and i.lease_terms is null and i.expires_at > now() and i.submitted_at is null;

create or replace function public.claim_online_signing_delivery(p_invite uuid, p_resend boolean)
returns jsonb language plpgsql set search_path = public as $$
declare
  lease public.contracts%rowtype;
  invitation public.contract_signing_invites%rowtype;
  recent public.contract_signing_invites%rowtype;
  lease_id text;
begin
  select contract_id into lease_id from public.contract_signing_invites where id = p_invite;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  select * into lease from public.contracts where id = lease_id for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  select * into invitation from public.contract_signing_invites where id = p_invite for update;
  if not found or invitation.expires_at <= now() or invitation.submitted_at is not null
    or not public.online_signing_lease_is_current(lease, invitation) then
    return jsonb_build_object('status', 'invalid');
  end if;
  if exists (select 1 from public.contract_signature_submissions where contract_id = lease_id and status = 'pending') then
    return jsonb_build_object('status', 'pending_signature');
  end if;
  if not p_resend and lease.contract_sent_at is not null then
    return jsonb_build_object('status', 'already_sent', 'sentAt', lease.contract_sent_at);
  end if;

  -- Close-together requests use one LINE retry key even if they generated different links.
  select * into recent from public.contract_signing_invites i
   where i.contract_id = lease_id and i.tenant_id = invitation.tenant_id and i.line_user_id = invitation.line_user_id
     and i.document_key is not distinct from invitation.document_key
     and i.expires_at > now() and i.submitted_at is null and i.line_dispatch_at >= now() - interval '5 minutes'
     and public.online_signing_lease_is_current(lease, i)
   order by i.line_dispatch_at desc limit 1;
  if found then
    invitation := recent;
  else
    update public.contract_signing_invites set line_dispatch_at = now() where id = p_invite returning * into invitation;
  end if;
  return jsonb_build_object('status', 'ready', 'id', invitation.id, 'lineUserId', invitation.line_user_id,
    'sentAt', invitation.line_sent_at);
end;
$$;

create or replace function public.record_online_signing_delivery(p_invite uuid, p_message text)
returns timestamptz language plpgsql set search_path = public as $$
declare
  invitation public.contract_signing_invites%rowtype;
  lease_id text;
  delivered_at timestamptz;
begin
  select contract_id into lease_id from public.contract_signing_invites where id = p_invite;
  if not found then return null; end if;
  perform 1 from public.contracts where id = lease_id for update;
  if not found then return null; end if;
  select * into invitation from public.contract_signing_invites where id = p_invite for update;
  if not found or invitation.line_dispatch_at is null then return null; end if;
  if invitation.line_sent_at is not null then return invitation.line_sent_at; end if;

  delivered_at := now();
  update public.contract_signing_invites set line_sent_at = delivered_at where id = p_invite;
  update public.contracts set contract_sent_at = greatest(contract_sent_at, delivered_at) where id = lease_id;
  insert into public.line_messages (tenant_id, line_user_id, direction, message_type, content, raw)
    values (invitation.tenant_id, invitation.line_user_id, 'out', 'contract', p_message,
      jsonb_build_object('contractId', lease_id, 'signingInviteId', p_invite));
  return delivered_at;
end;
$$;

create or replace function public.record_online_contract_signature(
  p_invite uuid, p_line_user text, p_pdf_hash text, p_file_size integer
) returns boolean language plpgsql set search_path = public as $$
declare
  invitation public.contract_signing_invites%rowtype;
  lease public.contracts%rowtype;
  lease_id text;
  file_path text;
begin
  select contract_id into lease_id from public.contract_signing_invites where id = p_invite;
  if not found then return false; end if;
  select * into lease from public.contracts where id = lease_id for update;
  if not found then return false; end if;
  select * into invitation from public.contract_signing_invites where id = p_invite for update;
  if not found or invitation.expires_at <= now() or invitation.line_user_id <> p_line_user then
    return false;
  end if;
  if invitation.submitted_at is not null then return invitation.signed_sha256 = p_pdf_hash; end if;

  if not public.online_signing_lease_is_current(lease, invitation) or
     exists (select 1 from public.contract_signature_submissions where contract_id = lease_id and status = 'pending') then
    return false;
  end if;
  if p_pdf_hash is null or p_pdf_hash !~ '^[a-f0-9]{64}$' or p_file_size is null or p_file_size <= 0 or p_file_size > 10485760 then
    return false;
  end if;

  file_path := 'pending-signatures/' || lease_id || '/online_' || p_invite || '_' || p_pdf_hash || '.pdf';
  insert into public.contract_signature_submissions (
    id, contract_id, tenant_id, line_user_id, storage_path, original_file_name, content_type, file_size, status
  ) values (
    p_invite, lease_id, invitation.tenant_id, p_line_user, file_path,
    '線上簽署_' || lease_id || '.pdf', 'application/pdf', p_file_size, 'pending'
  );
  update public.contract_signing_invites
    set submitted_at = now(), signed_sha256 = p_pdf_hash, consent_version = 'electronic-lease-v1'
    where id = p_invite;
  return true;
end;
$$;

revoke all on function public.online_signing_terms(public.contracts),
  public.online_signing_lease_is_current(public.contracts, public.contract_signing_invites),
  public.claim_online_signing_delivery(uuid, boolean), public.record_online_signing_delivery(uuid, text),
  public.record_online_contract_signature(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.online_signing_terms(public.contracts),
  public.online_signing_lease_is_current(public.contracts, public.contract_signing_invites),
  public.claim_online_signing_delivery(uuid, boolean), public.record_online_signing_delivery(uuid, text),
  public.record_online_contract_signature(uuid, text, text, integer) to service_role;

notify pgrst, 'reload schema';

commit;

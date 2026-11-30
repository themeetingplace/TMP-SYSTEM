begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('signing-pilot', 'signing-pilot', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- The Edge Function checks the invitee's LINE token and reads the fixed PDF.
-- Browser roles cannot access the source directly, even with broader policies.
drop policy if exists signing_pilot_service_only on storage.objects;
create policy signing_pilot_service_only on storage.objects as restrictive
for all to public using (bucket_id <> 'signing-pilot')
with check (bucket_id <> 'signing-pilot');

commit;

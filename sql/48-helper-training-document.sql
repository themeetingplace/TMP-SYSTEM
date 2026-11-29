begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('helper-training', 'helper-training', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Keep the shared handbook private even if a broader Storage policy is added later.
drop policy if exists helper_training_read_only_scope on storage.objects;
create policy helper_training_read_only_scope on storage.objects as restrictive
for select to public using (
    bucket_id <> 'helper-training' or
    (name = 'basic-training.pdf' and (select public.get_my_role()) in ('owner', 'helper'))
);

drop policy if exists helper_training_read on storage.objects;
create policy helper_training_read on storage.objects
for select to authenticated using (
    bucket_id = 'helper-training' and name = 'basic-training.pdf'
    and (select public.get_my_role()) in ('owner', 'helper')
);

-- Replace the handbook using the project dashboard or deployment credentials.
drop policy if exists helper_training_block_insert on storage.objects;
create policy helper_training_block_insert on storage.objects as restrictive
for insert to public with check (bucket_id <> 'helper-training');

drop policy if exists helper_training_block_update on storage.objects;
create policy helper_training_block_update on storage.objects as restrictive
for update to public using (bucket_id <> 'helper-training') with check (bucket_id <> 'helper-training');

drop policy if exists helper_training_block_delete on storage.objects;
create policy helper_training_block_delete on storage.objects as restrictive
for delete to public using (bucket_id <> 'helper-training');

commit;

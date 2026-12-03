begin;

create table if not exists public.helper_handoff_posts (
    id uuid primary key default gen_random_uuid(),
    building_id text references public.buildings(id) on update cascade on delete restrict,
    kind text not null check (kind in ('handoff', 'viewing')),
    body text not null,
    viewing_at timestamptz,
    author_name text not null,
    posted_at timestamptz not null default now(),
    check (
        (kind = 'viewing' and viewing_at is not null and isfinite(viewing_at))
        or (kind = 'handoff' and viewing_at is null)
    )
);

-- New handoffs can be shared. Existing building-specific rows keep their scope.
alter table public.helper_handoff_posts alter column building_id drop not null;
alter table public.helper_handoff_posts add column if not exists author_id uuid;
alter table public.helper_handoff_posts drop constraint if exists helper_handoff_viewing_building_check;
alter table public.helper_handoff_posts add constraint helper_handoff_viewing_building_check
    check (kind <> 'viewing' or building_id is not null);

alter table public.helper_handoff_posts drop constraint if exists helper_handoff_posts_body_check;
alter table public.helper_handoff_posts add constraint helper_handoff_posts_body_check
    check (char_length(body) <= 500 and (kind = 'viewing' or body ~ '[^[:space:]]'));

create index if not exists helper_handoff_posts_kind_recent
    on public.helper_handoff_posts (kind, posted_at desc, id desc);
create index if not exists helper_handoff_posts_kind_building_recent
    on public.helper_handoff_posts (kind, building_id, posted_at desc, id desc);

create or replace function public.can_access_helper_handoff(p_building_id text)
returns boolean language sql stable set search_path = public
as $$
    select case public.get_my_role()
        when 'owner' then p_building_id is null or exists (
            select 1 from public.buildings
            where id = p_building_id and coalesce(mode, 'cohousing') = 'cohousing'
        )
        when 'helper' then p_building_id is null or public.pms_admin_building_access(p_building_id)
        else false
    end;
$$;
revoke all on function public.can_access_helper_handoff(text) from public, anon;
grant execute on function public.can_access_helper_handoff(text) to authenticated;

create or replace function public.prepare_helper_handoff_post()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
    select coalesce(
        nullif(btrim(display_name), ''),
        case role when 'owner' then 'Owner' else '小幫手' end
    ) into new.author_name
    from public.admins
    where email = (auth.jwt() ->> 'email');
    new.author_id := auth.uid();
    new.posted_at := now();
    return new;
end;
$$;
revoke all on function public.prepare_helper_handoff_post() from public, anon, authenticated;

drop trigger if exists prepare_helper_handoff_post on public.helper_handoff_posts;
create trigger prepare_helper_handoff_post before insert on public.helper_handoff_posts
    for each row execute function public.prepare_helper_handoff_post();

alter table public.helper_handoff_posts enable row level security;
revoke all on public.helper_handoff_posts from public, anon, authenticated;
grant select on public.helper_handoff_posts to authenticated;
grant insert (id, building_id, kind, body, viewing_at) on public.helper_handoff_posts to authenticated;

drop policy if exists helper_handoff_select on public.helper_handoff_posts;
create policy helper_handoff_select on public.helper_handoff_posts
    for select to authenticated using (public.can_access_helper_handoff(building_id));

drop policy if exists helper_handoff_insert on public.helper_handoff_posts;
create policy helper_handoff_insert on public.helper_handoff_posts
    for insert to authenticated with check (
        public.can_access_helper_handoff(building_id)
        and (kind = 'handoff' or (select public.get_my_role()) = 'owner')
    );

do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
        and not exists (
            select 1 from pg_publication_tables where pubname = 'supabase_realtime'
              and schemaname = 'public' and tablename = 'helper_handoff_posts'
        ) then
        alter publication supabase_realtime add table public.helper_handoff_posts;
    end if;
end;
$$;

notify pgrst, 'reload schema';
commit;

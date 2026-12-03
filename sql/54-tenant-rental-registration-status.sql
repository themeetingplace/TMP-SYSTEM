begin;

alter table public.tenants
    add column if not exists rent_subsidy_intent text
        check (rent_subsidy_intent in ('yes', 'no')),
    add column if not exists sublease_registration_status text
        check (sublease_registration_status in ('registered', 'not_registered'));

comment on column public.tenants.rent_subsidy_intent is
    '租補申請意向：yes 有意申請、no 不申請、null 未確認';
comment on column public.tenants.sublease_registration_status is
    '轉租資料登記：registered 已登記、not_registered 尚未登記、null 未確認';

notify pgrst, 'reload schema';
commit;

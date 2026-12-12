create table if not exists public.piggery_farm_profiles (
  enterprise_id uuid primary key references public.farm_enterprises(id) on delete cascade,
  farm_id uuid not null references public.farms(id) on delete cascade,
  baseline_date date not null,
  profile_data jsonb not null default '{}'::jsonb,
  setup_completed_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint piggery_farm_profiles_data_object check (jsonb_typeof(profile_data) = 'object')
);

create index if not exists piggery_farm_profiles_farm_idx
  on public.piggery_farm_profiles (farm_id);

alter table public.piggery_farm_profiles enable row level security;

drop policy if exists "Farmers and admins access piggery farm profiles"
  on public.piggery_farm_profiles;

create policy "Farmers and admins access piggery farm profiles"
  on public.piggery_farm_profiles
  for all
  to authenticated
  using (agripredict_private.can_access_enterprise(enterprise_id))
  with check (agripredict_private.can_access_enterprise(enterprise_id));

revoke all on public.piggery_farm_profiles from anon;
grant select, insert, update, delete on public.piggery_farm_profiles to authenticated;
grant select, insert, update, delete on public.piggery_farm_profiles to service_role;

comment on table public.piggery_farm_profiles is
  'Piggery enterprise opening assessment: current animals, production age groups, feed stock, facilities and opening financial position. It is a dated baseline, not a running transaction ledger.';

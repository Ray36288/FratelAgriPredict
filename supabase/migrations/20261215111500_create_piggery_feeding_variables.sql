create table if not exists public.piggery_feeding_variables (
  enterprise_id uuid primary key references public.farm_enterprises(id) on delete cascade,
  feeding_data jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint piggery_feeding_variables_data_object
    check (jsonb_typeof(feeding_data) = 'object')
);

alter table public.piggery_feeding_variables enable row level security;

drop policy if exists "Farmers and admins access piggery feeding variables"
  on public.piggery_feeding_variables;

create policy "Farmers and admins access piggery feeding variables"
  on public.piggery_feeding_variables
  for all
  to authenticated
  using (agripredict_private.can_access_enterprise(enterprise_id))
  with check (agripredict_private.can_access_enterprise(enterprise_id));

revoke all on public.piggery_feeding_variables from public, anon, authenticated;
grant select, insert, update, delete on public.piggery_feeding_variables to authenticated;
grant select, insert, update, delete on public.piggery_feeding_variables to service_role;

comment on table public.piggery_feeding_variables is
  'Piggery Variables profile: farmer-entered daily intake by animal age/stage and linked formula selections. Separate from the optional opening farm assessment.';
create table if not exists public.production_planner_scenarios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_name text not null,
  horizon_days integer not null check (horizon_days between 1 and 900),
  projected_cost numeric,
  projected_revenue numeric,
  projected_profit numeric,
  projected_financing_required numeric,
  assumptions jsonb not null default '{}'::jsonb,
  input_snapshot jsonb not null,
  result_snapshot jsonb not null,
  generated_at timestamptz not null default now()
);

create index if not exists production_planner_scenarios_user_generated_idx
  on public.production_planner_scenarios (user_id, generated_at desc);

alter table public.production_planner_scenarios enable row level security;

drop policy if exists "Users manage their own production planner scenarios"
  on public.production_planner_scenarios;
create policy "Users manage their own production planner scenarios"
  on public.production_planner_scenarios
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on table public.production_planner_scenarios from anon;
grant select, insert, update, delete on table public.production_planner_scenarios to authenticated;
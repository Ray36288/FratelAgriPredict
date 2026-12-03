alter table public.broiler_capex_assets
  drop constraint if exists broiler_capex_opening_dep_not_above_cost;

alter table public.broiler_capex_assets
  add constraint broiler_capex_opening_dep_not_above_cost
  check (opening_accumulated_depreciation <= capitalized_cost - residual_value);

alter table public.broiler_capex_assets
  drop constraint if exists broiler_capex_opening_balance_after_commissioning;

alter table public.broiler_capex_assets
  add constraint broiler_capex_opening_balance_after_commissioning
  check (
    opening_balance_as_at is null or available_for_use_on is null
    or opening_balance_as_at >= available_for_use_on
  );

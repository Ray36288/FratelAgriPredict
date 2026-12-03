create index if not exists broiler_capex_assets_created_by_idx
  on public.broiler_capex_assets (created_by)
  where created_by is not null;

create index if not exists broiler_capex_assets_updated_by_idx
  on public.broiler_capex_assets (updated_by)
  where updated_by is not null;

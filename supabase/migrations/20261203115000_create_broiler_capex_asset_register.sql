create table if not exists public.broiler_capex_assets (
  id uuid primary key default gen_random_uuid(),
  enterprise_id uuid not null references public.farm_enterprises(id) on delete cascade,
  asset_code text generated always as ('BR-CAPEX-' || upper(substr(replace(id::text, '-', ''), 1, 8))) stored unique,
  asset_name text not null check (char_length(btrim(asset_name)) between 2 and 160),
  asset_category text not null,
  asset_class text not null check (asset_class = any (array['land','building','machinery_equipment','vehicle','water_infrastructure','energy_system','biosecurity','cold_chain','information_systems','tools_fittings','other'])),
  acquisition_method text not null default 'purchased' check (acquisition_method = any (array['purchased','self_constructed','donated','opening_balance'])),
  acquired_on date,
  available_for_use_on date,
  status text not null default 'planned' check (status = any (array['planned','under_construction','in_service','under_repair','idle','disposed','retired'])),
  location text,
  house_reference text,
  manufacturer text,
  model text,
  serial_number text,
  supplier_name text,
  invoice_reference text,
  invoice_currency text not null default 'UGX',
  invoice_amount numeric(18,2) check (invoice_amount is null or invoice_amount >= 0),
  exchange_rate_to_ugx numeric(18,8) not null default 1 check (exchange_rate_to_ugx > 0),
  custodian text,
  funding_source text not null default 'owner_capital' check (funding_source = any (array['owner_capital','loan','grant','mixed','other'])),
  funding_notes text,
  budgeted_cost numeric(18,2) not null default 0 check (budgeted_cost >= 0),
  purchase_price numeric(18,2) not null default 0 check (purchase_price >= 0),
  delivery_cost numeric(18,2) not null default 0 check (delivery_cost >= 0),
  site_preparation_cost numeric(18,2) not null default 0 check (site_preparation_cost >= 0),
  installation_cost numeric(18,2) not null default 0 check (installation_cost >= 0),
  nonrecoverable_tax_cost numeric(18,2) not null default 0 check (nonrecoverable_tax_cost >= 0),
  professional_fees numeric(18,2) not null default 0 check (professional_fees >= 0),
  other_direct_cost numeric(18,2) not null default 0 check (other_direct_cost >= 0),
  discount_amount numeric(18,2) not null default 0 check (discount_amount >= 0),
  recoverable_tax_amount numeric(18,2) not null default 0 check (recoverable_tax_amount >= 0),
  capitalized_cost numeric(18,2) generated always as (purchase_price + delivery_cost + site_preparation_cost + installation_cost + nonrecoverable_tax_cost + professional_fees + other_direct_cost - discount_amount) stored,
  depreciation_method text not null default 'straight_line' check (depreciation_method = any (array['not_depreciated','straight_line','reducing_balance'])),
  useful_life_months integer check (useful_life_months is null or useful_life_months > 0),
  residual_value numeric(18,2) not null default 0 check (residual_value >= 0),
  reducing_balance_rate numeric(7,4) check (reducing_balance_rate is null or (reducing_balance_rate > 0 and reducing_balance_rate < 100)),
  opening_accumulated_depreciation numeric(18,2) not null default 0 check (opening_accumulated_depreciation >= 0),
  opening_balance_as_at date,
  asset_condition text not null default 'good' check (asset_condition = any (array['new','good','fair','poor','critical'])),
  warranty_expires_on date,
  last_inspected_on date,
  next_maintenance_due date,
  disposal_date date,
  disposal_proceeds numeric(18,2) not null default 0 check (disposal_proceeds >= 0),
  disposal_costs numeric(18,2) not null default 0 check (disposal_costs >= 0),
  disposal_notes text,
  notes text,
  is_archived boolean not null default false,
  archived_at timestamptz,
  archived_reason text,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint broiler_capex_asset_cost_nonnegative check (capitalized_cost >= 0),
  constraint broiler_capex_residual_not_above_cost check (residual_value <= capitalized_cost),
  constraint broiler_capex_opening_dep_not_above_cost check (opening_accumulated_depreciation <= capitalized_cost),
  constraint broiler_capex_land_not_depreciated check (asset_class <> 'land' or depreciation_method = 'not_depreciated'),
  constraint broiler_capex_depreciation_life check (depreciation_method = 'not_depreciated' or useful_life_months is not null),
  constraint broiler_capex_reducing_rate check (depreciation_method <> 'reducing_balance' or reducing_balance_rate is not null),
  constraint broiler_capex_opening_balance_date check (opening_accumulated_depreciation = 0 or opening_balance_as_at is not null),
  constraint broiler_capex_available_after_acquisition check (acquired_on is null or available_for_use_on is null or available_for_use_on >= acquired_on),
  constraint broiler_capex_in_service_has_commissioning check (status not in ('in_service','under_repair','idle','disposed','retired') or available_for_use_on is not null),
  constraint broiler_capex_disposal_date check ((status <> 'disposed' and disposal_date is null) or (status = 'disposed' and disposal_date is not null and (acquired_on is null or disposal_date >= acquired_on)))
);

create index if not exists broiler_capex_assets_enterprise_status_idx on public.broiler_capex_assets (enterprise_id, status, acquired_on desc);
create index if not exists broiler_capex_assets_enterprise_category_idx on public.broiler_capex_assets (enterprise_id, asset_category);

alter table public.broiler_capex_assets enable row level security;
drop policy if exists "Farmers and admins access broiler CAPEX assets" on public.broiler_capex_assets;
create policy "Farmers and admins access broiler CAPEX assets"
on public.broiler_capex_assets for all to authenticated
using (agripredict_private.can_access_enterprise(enterprise_id))
with check (agripredict_private.can_access_enterprise(enterprise_id));
grant select, insert, update, delete on public.broiler_capex_assets to authenticated;

comment on table public.broiler_capex_assets is
'Broiler enterprise fixed-asset and capital-expenditure register. Capitalized cost includes directly attributable acquisition/commissioning costs less discounts; recoverable tax is separately recorded and excluded. Feed, birds and other biological assets are not PPE records.';
comment on column public.broiler_capex_assets.capitalized_cost is
'Generated cost basis: acquisition base plus directly attributable delivery, site preparation, installation, non-recoverable taxes, professional fees and other direct costs, less discounts. Recoverable taxes are excluded.';
comment on column public.broiler_capex_assets.available_for_use_on is
'Date the asset is in the location and condition necessary to operate as intended; depreciation starts from this date, not merely the invoice/acquisition date.';

alter table public.broiler_capex_assets
  add column if not exists invoice_amount_ugx numeric(18,2)
  generated always as (
    case when invoice_amount is null then null
      else round(invoice_amount * exchange_rate_to_ugx, 2)
    end
  ) stored;

comment on column public.broiler_capex_assets.invoice_amount_ugx is
'Generated source-invoice equivalent in UGX using the recorded historical exchange rate; it is evidential and is not automatically the capitalized acquisition base.';

# FratelAgriPredict Python planning service

This is a separate calculation service. It does NOT replace the existing
JavaScript website or Supabase login, registration, password recovery or
session management.

## First release

- Calendar-month planning horizons (1–120 months).
- Batch scheduling using requested interval, house capacity and turnaround.
- Daily feed calculations using only the supplied saved intake curve.
- Stage formulas: Brooding (days 1–7), Starter (8–14), Grower (15–21),
  Finisher (day 22 onward).
- Per-batch and consolidated ingredient requirements.
- Opening-stock allocation and ingredient purchase estimates when stock is supplied.
- Feed-cost calculations, sales estimates, monthly cash-flow summaries,
  financial completeness flags and explicit assumptions.

Missing intake, formulas, prices, mortality, selling prices or non-feed costs
are not silently invented. Related totals stay incomplete until the farmer
supplies the relevant inputs.

## Run locally

Requires Python 3.11 or later.

1. Create and activate a virtual environment.
2. Install dependencies with: pip install -r backend/requirements.txt
3. Set SUPABASE_URL to the existing Supabase project URL.
4. Set SUPABASE_PUBLISHABLE_KEY to the existing project's publishable key.
5. Set FRATEL_ALLOWED_ORIGINS to the local website origin(s).
6. Start the service:
   uvicorn backend.app.api:app --reload --host 127.0.0.1 --port 8000

Open http://127.0.0.1:8000/docs for API documentation. The /healthz
endpoint is public. POST /v1/production-plans/preview requires the same
Supabase access token held by the existing signed-in browser session. The
service verifies it against Supabase Auth; it does not trust a farmer ID
supplied in the request.

## Run calculation tests

python -m unittest discover -s backend/tests -v

## Preview request fields

- start_date, planning_months, batch_interval_days, days_to_harvest
- birds_per_batch and houses with capacity_birds and turnaround_days
- daily_intake_kg_per_bird, ordered from bird Day 1
- formulas, one selected formula per feeding stage, with ingredient quantities
  in kg and ingredient prices in UGX/kg
- optional ingredient_prices_ugx_per_kg and opening_ingredient_stock_kg
- optional expected_mortality_percent, selling_price,
  chick_price_per_bird_ugx, other_costs_per_batch_ugx and
  non_feed_costs_complete

The API currently creates a preview only. Saving an approved scenario and
connecting the dashboard screens are subsequent integration steps; this
preview does not alter farm records.

## Deployment notes

Configure SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and
FRATEL_ALLOWED_ORIGINS as server environment variables. Never put a
Supabase service-role key or database password in browser code. Use HTTPS.

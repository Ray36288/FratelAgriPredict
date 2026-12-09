# FratelAgriPredict production planner

The live Project Calculator uses a **TypeScript Supabase Edge Function**. The
Python implementation is retained in `backend/` as a reference and for
regression testing; the published dashboard no longer calls a separate Python
web server.

## Live production runtime

- Supabase project: `fwtlqktjkwldomwuupgw`
- Edge Function: `production-plans`
- Function source: `supabase/functions/production-plans/index.ts`
- Calculation engine: `supabase/functions/production-plans/production-planner.ts`
- Browser integration: `broiler-project-calculator.js`

The browser calls the function using
`window.supabaseClient.functions.invoke("production-plans", ...)`. The
function uses `@supabase/server` with `auth: "user"`, so every request must
carry the signed-in farmer's Supabase Auth session. Database operations use
the caller-scoped Supabase client and existing Row Level Security policies.
No service-role or secret key is placed in browser code.

Supported actions are:

- `health`: confirms the authenticated function is available.
- `preview`: calculates a temporary plan without changing farm records.
- `save`: stores an approved snapshot in the existing `forecast_runs` table.
- `list`: returns saved production-plan summaries for the farmer's farm.
- `get`: reopens a saved plan snapshot.

New TypeScript-generated plans retain the existing
`python_production_planner` method identifier so the existing saved-plan
records and dashboard history remain compatible.

## Calculation capabilities

- Calendar-month planning horizons (1–120 months).
- Batch scheduling using requested interval, house capacity and turnaround.
- Daily feed calculations using only the farmer-entered daily intake curve.
- Stage formulas: Brooding (days 1–7), Starter (8–14), Grower (15–21),
  Finisher (day 22 onward).
- Temporary formula recipe quantity and ingredient-price changes; saved
  Feed Management formulas are never edited by the calculator.
- Per-batch and consolidated ingredient requirements.
- Opening-stock allocation and ingredient purchase estimates.
- Feed costs, chick and other input costs, expected sales, break-even price,
  monthly cash flow and completeness warnings.

Missing intake, formulas, prices, mortality, selling prices or non-feed costs
are not silently invented. Related totals stay incomplete until the farmer
supplies the relevant inputs.

## Python reference implementation

The original Python planner remains available in
`backend/app/production_planner.py`, with the former FastAPI adapter in
`backend/app/api.py`. It is not required to run the published Project
Calculator. Keep it while validating the TypeScript port against the existing
Python tests; do not configure the dashboard to call the old Render URL.

To run the Python regression tests locally:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
python -m unittest discover -s backend/tests -v
```

## Deploy the Supabase function

From the repository root, with the Supabase CLI linked to this project:

```bash
supabase functions deploy production-plans
```

The function requires a signed-in user session. Keep JWT verification enabled.
Supabase provides the function's project URL and named publishable keys; the
function does not need a service-role key for normal farmer operations.

## Run the website locally

Serve the repository root, open `broiler-dashboard.html`, and sign in with
the existing Supabase account. The Project Calculator calls the same Supabase
Edge Function as the published site. No separate Python API process is needed.

```bash
python -m http.server 5500
```

## Run tests

```bash
python -m unittest discover -s backend/tests -v
node --test tests/*.test.js
```

The Project Calculator request fields are:

- `start_date`, `planning_months`, `batch_interval_days`, `days_to_harvest`
- `birds_per_batch` and one or more houses with capacity and turnaround days
- `daily_intake_kg_per_bird`, ordered from bird Day 1
- `formulas`, one selected formula per relevant feeding stage, with temporary
  ingredient recipe quantities in kg and prices in UGX/kg
- optional ingredient price overrides and opening stock
- optional mortality, selling price, chick price, other production costs and
  completeness confirmation

Preview does not change farm records. Saving is a separate action and stores a
calculation snapshot using the farmer's existing Supabase RLS protections.

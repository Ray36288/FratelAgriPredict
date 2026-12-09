# FratelAgriPredict Python planning service

This is a separate calculation service. It does **not** replace the existing
JavaScript website or Supabase login, registration, password recovery or
session management.

## Current capabilities

- Calendar-month planning horizons (1–120 months).
- Batch scheduling using requested interval, house capacity and turnaround.
- Daily feed calculations using only the selected saved batch intake curve.
- Stage formulas: Brooding (days 1–7), Starter (8–14), Grower (15–21),
  Finisher (day 22 onward).
- Temporary formula recipe quantity and ingredient-price changes for planning;
  the saved Feed Management formulas are never edited by the calculator.
- Per-batch and consolidated ingredient requirements.
- Opening-stock allocation and ingredient purchase estimates from recorded stock.
- Feed costs, chick and other input costs, expected sales, break-even price,
  monthly cash flow and explicit completeness warnings.
- Preview, save, list and reopen production-plan snapshots using the existing
  RLS-protected `forecast_runs` table.

Missing intake, formulas, prices, mortality, selling prices or non-feed costs
are not silently invented. Related totals stay incomplete until the farmer
supplies the relevant inputs. Known feed kg remains visible even when a stage
formula is missing; ingredient buying estimates for that stage remain incomplete.

## Run the website and Python API locally

Requires Python 3.11 or later.

**Terminal 1 — Python API**, from the repository root:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
export SUPABASE_URL="https://YOUR_PROJECT.supabase.co"
export SUPABASE_PUBLISHABLE_KEY="YOUR_SUPABASE_PUBLISHABLE_KEY"
export FRATEL_ALLOWED_ORIGINS="http://localhost:5500"
uvicorn backend.app.api:app --reload --host 127.0.0.1 --port 8000
```

**Terminal 2 — website**, also from the repository root:

```bash
python -m http.server 5500
```

Open `http://localhost:5500/broiler-dashboard.html`, sign in using the
existing Supabase account, enter Broiler Management and open **Project
Calculator**. On localhost the page connects to `http://127.0.0.1:8000`
automatically. Choose an existing batch with saved daily intake values,
select saved formulas, enter house capacity and planning assumptions, then
preview before saving.

Open `http://127.0.0.1:8000/docs` for API documentation. The `/healthz`
endpoint is public. All plan endpoints require the signed-in farmer's existing
Supabase access token. The API verifies that token with Supabase Auth and
passes the same token to PostgREST so the database's existing RLS policies
apply.

## Production hosting

Build the container from the repository root:

```bash
docker build -f backend/Dockerfile -t fratel-agripredict-planner .
```

Configure these server environment variables:
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `FRATEL_ALLOWED_ORIGINS` containing the final website origin(s)

Set `window.FRATEL_PLANNER_API_BASE` to the HTTPS URL of the deployed Python
service before `broiler-project-calculator.js` loads on the website. Do not
put a Supabase service-role key or database password in browser code. Use HTTPS.

## Run tests

```bash
python -m unittest discover -s backend/tests -v
node --test tests/*.test.js
```

## Preview request fields

- `start_date`, `planning_months`, `batch_interval_days`,
  `days_to_harvest`
- `birds_per_batch` and one or more `houses` with `capacity_birds`
  and `turnaround_days`
- `daily_intake_kg_per_bird`, ordered from bird Day 1
- `formulas`, one selected formula per relevant feeding stage, with
  temporary ingredient recipe quantities in kg and prices in UGX/kg
- optional `ingredient_prices_ugx_per_kg` and
  `opening_ingredient_stock_kg`
- optional `expected_mortality_percent`, `selling_price`,
  `chick_price_per_bird_ugx`, `other_costs_per_batch_ugx` and
  `non_feed_costs_complete`

The API preview does not change farm records. Saving is a separate action and
stores a calculation snapshot with the farmer's existing RLS protections.

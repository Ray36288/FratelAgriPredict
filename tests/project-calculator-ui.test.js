import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../broiler-project-calculator.js", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/production-plans/index.ts", import.meta.url), "utf8");
const engine = readFileSync(new URL("../supabase/functions/production-plans/production-planner.ts", import.meta.url), "utf8");

test("Project Calculator is available in desktop and mobile navigation", () => {
  assert.match(html, /data-view="project-calculator"/);
  assert.match(html, /data-page="project-calculator"/);
  assert.match(html, /broiler-project-calculator\.js/);
});

test("Investment planner imports the Variables daily intake curve", () => {
  assert.match(js, /dailyFeedIntakeKgPerBird/);
  assert.match(html, /Import daily feed intake from Variables/);
  assert.match(html, /pcIntakeTemplate/);
  assert.match(html, /pcIntakeStatus/);
});

test("Only Variables intake is imported; formulas and ingredient costs are independent", () => {
  assert.match(js, /pcFormulaBuilder/);
  assert.match(js, /unit_price_ugx_per_kg/);
  assert.match(js, /quantity_kg/);
  assert.doesNotMatch(js, /activeFormulas|AgriPredictFeed|feedState|stockFor|ingredientFor/);
  assert.doesNotMatch(html, /pcFormulaBrooding|pcFormulaStarter|pcFormulaGrower|pcFormulaFinisher/);
});

test("First batch report contains all six required daily Variables columns", () => {
  const reportMarkup = html + js;
  for (const heading of [
    "Daily intake (kg/bird)",
    "Equivalent (g/bird/day)",
    "Live birds (automatic)",
    "Daily feed for live flock (kg)",
    "Cost per day (UGX)",
    "Flock age"
  ]) assert.ok(reportMarkup.includes(heading), "Missing daily report heading: " + heading);
  assert.match(html, /pcFirstBatchTable/);
  assert.match(js, /daily_detail/);
});

test("Investment plan is capped at 50 production days and 24 planning months", () => {
  assert.match(html, /max="50"/);
  assert.match(html, /24 months/);
  assert.match(engine, /MAX_PRODUCTION_DAYS = 50/);
  assert.match(engine, /MAX_PLANNING_MONTHS = 24/);
});

test("Investment report includes future batches, capital, procurement and monthly cashflow", () => {
  assert.match(html, /pcFutureBatchTable/);
  assert.match(html, /pcCapitalBreakdownTable/);
  assert.match(html, /pcProcurementTable/);
  assert.match(html, /pcCashFlowTable/);
  assert.match(js, /indicative_financing_required_ugx/);
});

test("Project Calculator invokes the authenticated Supabase TypeScript planner", () => {
  assert.match(js, /window\.supabaseClient/);
  assert.match(js, /client\.auth\.getSession/);
  assert.match(js, /client\.functions\.invoke\("production-plans"/);
  assert.match(edge, /withSupabase\(\{ auth: "user" \}/);
});

test("Saved scenarios are isolated by authenticated user, not farm records", () => {
  assert.match(edge, /production_planner_scenarios/);
  assert.match(edge, /\.eq\("user_id", userId\)/);
  assert.doesNotMatch(edge, /forecast_runs|resolveFarm/);
});

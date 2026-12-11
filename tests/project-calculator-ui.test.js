import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../broiler-project-calculator.js", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("../broiler-dashboard.js", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/production-plans/index.ts", import.meta.url), "utf8");
const engine = readFileSync(new URL("../supabase/functions/production-plans/production-planner.ts", import.meta.url), "utf8");

test("Project Calculator is available in desktop and mobile navigation", () => {
  assert.match(html, /data-view="project-calculator"/);
  assert.match(html, /data-page="project-calculator"/);
  assert.match(html, /broiler-project-calculator\.js/);
});

test("Project Calculator initializes with a local date helper", () => {
  assert.match(js, /function localDateValue\(date = new Date\(\)\)/);
  assert.match(js, /const year = date\.getFullYear\(\)/);
  assert.match(js, /const month = String\(date\.getMonth\(\) \+ 1\)\.padStart\(2, "0"\)/);
  assert.match(js, /const day = String\(date\.getDate\(\)\)\.padStart\(2, "0"\)/);
  assert.ok(js.includes('$("#pcStartDate").value = localDateValue()'), "init must set the forecast date using the local date helper");
});

test("Project Calculator defines its status, validation and stale-preview helpers", () => {
  assert.match(js, /function setStatus\(message, state = ""\)/);
  assert.match(js, /function setError\(message = ""\)/);
  assert.match(js, /function invalidatePreview\(\)/);
  assert.match(js, /host\.classList\.toggle\("is-ready", state === "ready"\)/);
  assert.match(js, /host\.classList\.toggle\("is-warning", state === "warning"\)/);
  assert.match(js, /saveButton\.disabled = true/);
  assert.match(js, /if \(results\) results\.hidden = true/);
});

test("Project Calculator selects a live farm batch as the forecast baseline", () => {
  assert.match(html, /pcCurrentBatch/);
  assert.match(html, /pcConfirmCurrentBatchAge/);
  assert.match(js, /age_confirmation_source/);
  assert.match(js, /getProjectCalculatorBatch/);
  assert.match(dashboard, /getProjectCalculatorBatch:/);
  assert.match(js, /current_batch:/);
  assert.match(engine, /payload\.current_batch/);
  assert.doesNotMatch(html, /pcIntakeTemplate/);
});

test("Calculator reimports refreshed Variables intake but preserves plan-local edits", () => {
  assert.match(js, /let currentIntakeProfileEdited = false/);
  assert.match(js, /if \(selectedId && selectedId === previousId && !currentIntakeProfileEdited\)/);
  assert.match(js, /renderDailyIntakeEditor\(imported\)/);
  assert.match(js, /currentIntakeProfileEdited = true/);
  assert.match(js, /currentIntakeProfileEdited = false/);
});

test("All daily intake stage tables are open when the calculator loads", () => {
  assert.match(js, /return '<details class="feed-intake-stage" open>'/);
  assert.match(js, /Days 22–50/);
  assert.match(html, /pcDailyIntakeEditor/);
});

test("Daily feed intake can be edited inside the calculator in the Variables layout", () => {
  assert.match(html, /pcDailyIntakeEditor/);
  assert.match(js, /data-pc-intake-day/);
  assert.match(js, /Equivalent \(g\/bird\/day\)/);
  assert.match(js, /Daily feed for live flock/);
  assert.match(js, /Cost per day/);
  assert.match(js, /values_edited_in_calculator:true/);
  assert.doesNotMatch(js, /Complete the intake values under Variables/);
});

test("Daily intake appendix appears at the end of the investment report", () => {
  const warnings = html.indexOf('id="pcWarnings"');
  const appendix = html.indexOf('id="pcDailyIntakeReport"');
  assert.ok(warnings >= 0 && appendix > warnings);
  assert.match(js, /function renderDailyIntakeReport/);
  assert.match(js, /renderDailyIntakeReport\(result, payload\)/);
});

test("Investment period accepts days, months and years", () => {
  assert.match(html, /pcPlanningPeriodValue/);
  assert.match(html, /pcPlanningPeriodUnit/);
  assert.match(html, /option value="days"/);
  assert.match(html, /option value="months"/);
  assert.match(html, /option value="years"/);
  assert.match(js, /planning_period_value/);
  assert.match(js, /planning_period_unit/);
  assert.match(engine, /planning_period_unit/);
});

test("Report separates current flock returns, next batches and end-period spending", () => {
  assert.match(html, /pcCurrentBatchFinance/);
  assert.match(html, /pcFutureBatchTable/);
  assert.match(html, /pcCashFlowTable/);
  assert.match(js, /Current batch projected sales/);
  assert.match(js, /Current batch projected profit/);
  assert.match(js, /Spending by end of selected period/);
  assert.match(js, /Additional money to spend by period end/);
  assert.match(js, /Total project investment/);
  assert.match(js, /Farmer's own contribution/);
  assert.match(js, /Farmer contribution share/);
  assert.match(js, /farmerContributionPercent/);
  assert.match(js, /Indicative external financing required/);
  assert.match(js, /farmerContribution \/ totalProjectInvestment \* 100/);
  assert.match(engine, /spend_by_period_end_ugx/);
  assert.match(engine, /additional_funding_required_by_period_end_ugx/);
});

test("Formula builder calculates recipe costs from farmer-entered ingredients", () => {
  assert.match(js, /pcFormulaBuilder/);
  assert.match(js, /unit_price_ugx_per_kg/);
  assert.match(js, /quantity_kg/);
  assert.doesNotMatch(js, /activeFormulas|AgriPredictFeed|feedState|stockFor|ingredientFor/);
  assert.doesNotMatch(html, /pcFormulaBrooding|pcFormulaStarter|pcFormulaGrower|pcFormulaFinisher/);
});

test("Current batch detail includes the required six Variables-style feeding values", () => {
  for (const heading of [
    "Daily intake (kg/bird)",
    "Equivalent (g/bird/day)",
    "Live birds (forecast)",
    "Daily feed for live flock (kg)",
    "Cost per day (UGX)",
    "Flock age"
  ]) assert.ok(js.includes(heading), "Missing current-batch report heading: " + heading);
  assert.match(html, /pcFirstBatchTable/);
  assert.match(js, /result\.current_batch/);
  assert.match(js, /batch\.feed\?\.daily_detail/);
});

test("Investment planner retains the 50-day batch cap and 10-year planning cap", () => {
  assert.match(html, /max="50"/);
  assert.match(engine, /MAX_PRODUCTION_DAYS = 50/);
  assert.match(engine, /periodValue > 120/);
  assert.match(engine, /periodValue > 10/);
});

test("Investment report includes formula details, procurement, capital and cash flow", () => {
  assert.match(html, /pcFormulaReport/);
  assert.match(html, /pcCapitalBreakdownTable/);
  assert.match(html, /pcProcurementTable/);
  assert.match(html, /pcCashFlowTable/);
  assert.match(js, /additional_funding_required_by_period_end_ugx/);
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

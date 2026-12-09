import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../broiler-project-calculator.js", import.meta.url), "utf8");
const planner = readFileSync(new URL("../backend/app/production_planner.py", import.meta.url), "utf8");

test("Project Calculator is reachable from desktop, mobile and quick navigation", () => {
  assert.match(html, /data-view="project-calculator"/);
  assert.match(html, /data-page="project-calculator"/);
  assert.match(html, /broiler-project-calculator\.js/);
});

test("Project Calculator selects farmer-entered daily intake and saved formulas", () => {
  assert.match(js, /dailyFeedIntakeKgPerBird/);
  assert.match(js, /activeFormulas/);
  assert.match(html, /pcFormulaAdjustments/);
  assert.match(js, /data-recipe-formula/);
  assert.match(js, /quantity_kg:numeric\(\$\('\[data-recipe-formula/);
  assert.match(js, /Select a saved .* formula/);
  assert.match(js, /opening_ingredient_stock_kg/);
});

test("Project Calculator uses existing Supabase Auth session for Python requests", () => {
  assert.match(js, /supabaseClient\?\.auth/);
  assert.match(js, /Authorization":"Bearer "\+token/);
  assert.doesNotMatch(js, /service.role|service_role/i);
});

test("Project Calculator previews before saving and preserves temporary formula changes", () => {
  assert.match(js, /production-plans\/preview/);
  assert.match(js, /production-plans"/);
  assert.match(js, /Save as production plan/);
  assert.match(js, /farm records have not been changed/);
});

test("Python separates known feed quantity from missing formula ingredient estimates", () => {
  assert.match(planner, /"feed_requirement_complete": intake_complete/);
  assert.match(planner, /"ingredient_requirement_complete": intake_complete and formula_complete/);
});

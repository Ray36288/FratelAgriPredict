import test from "node:test";
import assert from "node:assert/strict";
import { generateProductionPlan, normaliseStage } from "../supabase/functions/production-plans/production-planner.ts";

function makePayload(overrides = {}) {
  const payload = {
    plan_name: "Test two-year plan",
    start_date: "2027-01-01",
    planning_months: 2,
    batch_interval_days: 35,
    days_to_harvest: 35,
    birds_per_batch: 1000,
    houses: [
      { house_id: "house-a", name: "House A", capacity_birds: 1200, turnaround_days: 7 },
      { house_id: "house-b", name: "House B", capacity_birds: 1200, turnaround_days: 7 },
    ],
    daily_intake_kg_per_bird: Array(35).fill(0.01),
    formulas: [
      { formula_id: "b1", name: "Brooding Mix", stage: "brooding", items: [
        { ingredient_id: "maize", ingredient_name: "Maize", quantity_kg: 50, unit_price_ugx_per_kg: 2000 },
        { ingredient_id: "soy", ingredient_name: "Soy", quantity_kg: 50, unit_price_ugx_per_kg: 3000 },
      ]},
      { formula_id: "s1", name: "Starter Mix", stage: "starter", items: [
        { ingredient_id: "maize", ingredient_name: "Maize", quantity_kg: 60, unit_price_ugx_per_kg: 2000 },
        { ingredient_id: "soy", ingredient_name: "Soy", quantity_kg: 40, unit_price_ugx_per_kg: 3000 },
      ]},
      { formula_id: "g1", name: "Grower Mix", stage: "grower", items: [
        { ingredient_id: "maize", ingredient_name: "Maize", quantity_kg: 70, unit_price_ugx_per_kg: 2000 },
        { ingredient_id: "soy", ingredient_name: "Soy", quantity_kg: 30, unit_price_ugx_per_kg: 3000 },
      ]},
      { formula_id: "f1", name: "Finisher Mix", stage: "finisher", items: [
        { ingredient_id: "maize", ingredient_name: "Maize", quantity_kg: 80, unit_price_ugx_per_kg: 2000 },
        { ingredient_id: "soy", ingredient_name: "Soy", quantity_kg: 20, unit_price_ugx_per_kg: 3000 },
      ]},
    ],
    opening_ingredient_stock_kg: { maize: 100, soy: 50 },
    expected_mortality_percent: 5,
    selling_price: { basis: "per_bird", amount_ugx: 15000 },
    chick_price_per_bird_ugx: 2500,
    other_costs_per_batch_ugx: { vaccines: 300000, heating: 100000 },
    non_feed_costs_complete: true,
  };
  return { ...payload, ...overrides };
}

test("TypeScript planner preserves stage aliases and the four flock stages", () => {
  assert.equal(normaliseStage("Brooding · Days 1–7"), "brooding");
  assert.equal(normaliseStage("Pre Starter"), "brooding");
  const result = generateProductionPlan(makePayload());
  const stages = result.batches[0].feed.stage_requirements.map(row => row.stage);
  assert.deepEqual(stages, ["Brooding", "Starter", "Grower", "Finisher"]);
});

test("TypeScript planner matches the Python reference scheduling and feed quantities", () => {
  const result = generateProductionPlan(makePayload());
  assert.equal(result.scheduled_batch_count, 2);
  assert.equal(result.batches[0].placement_date, "2027-01-01");
  assert.equal(result.batches[1].placement_date, "2027-02-05");
  assert.equal(result.batches[0].house_id, "house-a");
  assert.equal(result.batches[1].house_id, "house-b");
  assert.equal(result.last_scheduled_harvest_date, "2027-03-11");
  assert.equal(result.batches[0].feed.feed_required_kg, 350);
  const stages = Object.fromEntries(result.batches[0].feed.stage_requirements.map(row => [row.stage, row]));
  assert.equal(stages.Brooding.required_feed_kg, 70);
  assert.equal(stages.Starter.required_feed_kg, 70);
  assert.equal(stages.Grower.required_feed_kg, 70);
  assert.equal(stages.Finisher.required_feed_kg, 140);
});

test("TypeScript planner preserves ingredient, inventory and financial calculations", () => {
  const result = generateProductionPlan(makePayload());
  const ingredients = Object.fromEntries(result.batches[0].feed.ingredients.map(row => [row.ingredient_id, row]));
  assert.equal(ingredients.maize.required_kg, 238);
  assert.equal(ingredients.soy.required_kg, 112);
  const maize = result.ingredient_procurement.find(row => row.ingredient_id === "maize");
  assert.equal(maize.stock_used_kg, 100);
  assert.equal(maize.purchase_kg, 376);
  assert.equal(result.financial_summary.total_feed_required_kg, 700);
  assert.equal(result.financial_summary.total_feed_consumption_cost_ugx, 1624000);
  assert.equal(result.financial_summary.total_ingredient_purchase_cost_ugx, 1274000);
  assert.equal(result.financial_summary.total_sales_revenue_ugx, 28500000);
  assert.equal(result.financial_summary.total_production_cost_ugx, 7424000);
  assert.equal(result.financial_summary.estimated_net_profit_ugx, 21076000);
  assert.equal(result.financial_summary.break_even_sale_price_per_bird_ugx, 3907.37);
});

test("TypeScript planner never fills a missing farmer-entered intake day", () => {
  const intake = Array(35).fill(0.01);
  intake[3] = null;
  const result = generateProductionPlan(makePayload({ daily_intake_kg_per_bird: intake }));
  assert.equal(result.batches[0].feed.feed_required_kg, null);
  assert.ok(result.batches[0].feed.missing_intake_days.includes(4));
  assert.equal(result.financial_summary.feed_requirement_complete, false);
  assert.equal(result.financial_summary.estimated_net_profit_ugx, null);
});

test("TypeScript planner rejects duplicate formulas for one feeding stage", () => {
  const payload = makePayload();
  payload.formulas = [...payload.formulas, payload.formulas[0]];
  assert.throws(() => generateProductionPlan(payload), /Only one formula can be selected/);
});

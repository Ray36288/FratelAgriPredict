import test from "node:test";
import assert from "node:assert/strict";
import { generateProductionPlan, normaliseStage } from "../supabase/functions/production-plans/production-planner.ts";

function makePayload(overrides = {}) {
  const payload = {
    plan_name: "Test two-year investment plan",
    project_location: "Sample farm, Wakiso, Uganda",
    start_date: "2027-01-01",
    planning_months: 2,
    batch_interval_days: 35,
    days_to_harvest: 35,
    birds_per_batch: 1000,
    houses: [
      { house_id: "house-a", name: "House A", capacity_birds: 1200, turnaround_days: 7 },
      { house_id: "house-b", name: "House B", capacity_birds: 1200, turnaround_days: 7 },
    ],
    daily_intake_kg_per_bird: Array(50).fill(0.01),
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
    expected_mortality_percent: 5,
    selling_price: { basis: "per_bird", amount_ugx: 15000 },
    chick_price_per_bird_ugx: 2500,
    other_costs_per_batch_ugx: {
      vaccines_medication: 300000,
      litter_bedding: 0,
      heating_water_electricity: 100000,
      labour: 0,
      transport_marketing: 0,
      other: 0,
    },
    non_feed_costs_complete: true,
    capital_investment_ugx: 2000000,
    capital_cost_breakdown_ugx: { equipment: 2000000 },
    owner_contribution_ugx: 500000,
  };
  return { ...payload, ...overrides };
}

test("planner preserves aliases and exact four feeding stages", () => {
  assert.equal(normaliseStage("Brooding · Days 1–7"), "brooding");
  assert.equal(normaliseStage("Pre Starter"), "brooding");
  const result = generateProductionPlan(makePayload());
  assert.deepEqual(result.batches[0].feed.stage_requirements.map(row => row.stage),
    ["Brooding", "Starter", "Grower", "Finisher"]);
});

test("planner produces the six required Variables columns for the first batch", () => {
  const result = generateProductionPlan(makePayload());
  const first = result.first_batch_detail[0];
  assert.equal(first.flock_age_day, 1);
  assert.equal(first.daily_intake_kg_per_bird, 0.01);
  assert.equal(first.equivalent_g_per_bird_day, 10);
  assert.equal(first.live_birds, 1000);
  assert.equal(first.daily_feed_for_live_flock_kg, 10);
  assert.equal(first.cost_per_day_ugx, 25000);
  assert.equal(result.first_batch_detail.length, 35);
  assert.equal(result.first_batch_detail.at(-1).live_birds, 950);
});

test("planner calculates recipe cost per kg from farmer-entered ingredient weights and prices", () => {
  const result = generateProductionPlan(makePayload());
  const brooding = result.batches[0].feed.stage_requirements[0];
  assert.equal(brooding.formula_cost_per_kg_ugx, 2500);
  assert.equal(brooding.formula_recipe_weight_kg, 100);
  assert.equal(brooding.required_feed_kg, result.batches[0].feed.daily_detail
    .slice(0, 7).reduce((sum, row) => sum + row.daily_feed_for_live_flock_kg, 0));
});

test("planner schedules future batches within the two-year investment window", () => {
  const result = generateProductionPlan(makePayload());
  assert.equal(result.scheduled_batch_count, 2);
  assert.equal(result.batches[0].placement_date, "2027-01-01");
  assert.equal(result.batches[1].placement_date, "2027-02-05");
  assert.equal(result.batches[0].house_id, "house-a");
  assert.equal(result.batches[1].house_id, "house-b");
  assert.equal(result.batches[0].harvest_date, "2027-02-04");
  assert.equal(result.batches[1].harvest_date, "2027-03-11");
  assert.equal(result.first_batch_detail.length, 35);
  assert.ok(result.batches[1].feed.daily_detail.length === 35);
});

test("planner checks house cleaning downtime before reusing a single house", () => {
  const result = generateProductionPlan(makePayload({
    houses: [{ house_id:"only", name:"Only House", capacity_birds:1000, turnaround_days:7 }],
  }));
  assert.equal(result.batches[1].placement_date, "2027-02-12");
});

test("planner totals feed consumption, batch economics and funding gaps", () => {
  const result = generateProductionPlan(makePayload());
  const summary = result.financial_summary;
  const summedDailyFeed = result.batches.reduce((sum, batch) =>
    sum + batch.feed.daily_detail.reduce((daily, row) => daily + row.daily_feed_for_live_flock_kg, 0), 0);
  assert.equal(summary.total_feed_required_kg, Number(summedDailyFeed.toFixed(6)));
  assert.equal(summary.expected_birds_sold, 1900);
  assert.equal(summary.total_chick_purchase_cost_ugx, 5000000);
  assert.equal(summary.capital_investment_ugx, 2000000);
  assert.equal(summary.owner_contribution_ugx, 500000);
  assert.equal(summary.total_sales_revenue_ugx, 28500000);
  assert.ok(summary.total_feed_cost_ugx > 0);
  assert.ok(summary.total_project_investment_ugx > summary.total_operating_cost_ugx);
  assert.ok(summary.indicative_financing_required_ugx > 0);
  assert.ok(result.monthly_cash_flow.length >= 3);
  assert.ok(result.monthly_cash_flow.some(month => month.feed_cost_ugx > 0));
});

test("planner allows a shorter production cycle with only the stages actually reached", () => {
  const result = generateProductionPlan(makePayload({
    days_to_harvest: 10,
    daily_intake_kg_per_bird: Array(50).fill(0.015),
    formulas: [
      { name:"Brooding starter", stage:"brooding", items:[
        { ingredient_id:"maize", ingredient_name:"Maize", quantity_kg:100, unit_price_ugx_per_kg:1500 }
      ]},
      { name:"Starter", stage:"starter", items:[
        { ingredient_id:"soy", ingredient_name:"Soy", quantity_kg:100, unit_price_ugx_per_kg:3000 }
      ]},
    ],
  }));
  assert.equal(result.batches[0].feed.daily_detail.length, 10);
  assert.equal(result.first_batch_detail.length, 10);
});

test("planner refuses production beyond 50 days or planning beyond 24 months", () => {
  assert.throws(() => generateProductionPlan(makePayload({ days_to_harvest:51 })), /maximum of 50/);
  assert.throws(() => generateProductionPlan(makePayload({ planning_months:25 })), /cannot exceed 24 months/);
});

test("planner does not fill a missing intake day with an invented value", () => {
  const intake = Array(50).fill(0.01);
  intake[3] = null;
  assert.throws(() => generateProductionPlan(makePayload({ daily_intake_kg_per_bird:intake })), /missing for flock Day 4/);
});

test("planner rejects duplicate ingredients and duplicate formulas at a stage", () => {
  const duplicateItem = makePayload();
  duplicateItem.formulas[0].items.push({ ...duplicateItem.formulas[0].items[0] });
  assert.throws(() => generateProductionPlan(duplicateItem), /appears more than once/);
  const duplicateStage = makePayload();
  duplicateStage.formulas.push(duplicateStage.formulas[0]);
  assert.throws(() => generateProductionPlan(duplicateStage), /Only one formula/);
});

test("planner requires an explicit farm location and complete financial inputs", () => {
  assert.throws(() => generateProductionPlan(makePayload({ project_location:"" })), /location/);
  assert.throws(() => generateProductionPlan(makePayload({ non_feed_costs_complete:false })), /Confirm that all other production expenses/);
});

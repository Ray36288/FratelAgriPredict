import test from "node:test";
import assert from "node:assert/strict";
import { generateProductionPlan, normaliseStage } from "../supabase/functions/production-plans/production-planner.ts";

function makePayload(overrides = {}) {
  const payload = {
    plan_name: "Test broiler investment plan",
    project_location: "Sample farm, Wakiso, Uganda",
    start_date: "2027-01-01",
    planning_period_value: 2,
    planning_period_unit: "months",
    batch_interval_days: 35,
    days_to_harvest: 35,
    birds_per_batch: 1000,
    houses: [
      { house_id: "house-a", name: "House A", capacity_birds: 1200, turnaround_days: 7 },
      { house_id: "house-b", name: "House B", capacity_birds: 1200, turnaround_days: 7 },
    ],
    current_batch: {
      id: "current-001",
      name: "Active Flock",
      as_of_date: "2027-01-01",
      placement_date: "2026-12-13",
      age_confirmed: true,
      current_age_days: 20,
      target_age_days: 35,
      initial_birds: 1000,
      live_birds: 950,
      birds_sold: 50,
      actual_chick_cost_ugx: 2500000,
      actual_feed_cost_ugx: 800000,
      actual_feed_consumed_kg: 400,
      actual_other_costs_ugx: 400000,
      actual_sales_revenue_ugx: 750000,
      remaining_other_costs_ugx: 200000,
      house_name: "House A",
    },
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

test("planner preserves stage aliases and the four feeding stages", () => {
  assert.equal(normaliseStage("Brooding · Days 1–7"), "brooding");
  assert.equal(normaliseStage("Pre Starter"), "brooding");
  const result = generateProductionPlan(makePayload());
  assert.deepEqual(result.batches[0].feed.stage_requirements.map(row => row.stage),
    ["Brooding", "Starter", "Grower", "Finisher"]);
});

test("current flock is reported first with the remaining daily feed and cost detail", () => {
  const result = generateProductionPlan(makePayload());
  const first = result.current_batch.feed.daily_detail[0];
  assert.equal(first.flock_age_day, 21);
  assert.equal(first.daily_intake_kg_per_bird, 0.01);
  assert.equal(first.equivalent_g_per_bird_day, 10);
  assert.equal(first.live_birds, 950);
  assert.equal(first.daily_feed_for_live_flock_kg, 9.5);
  assert.equal(first.cost_per_day_ugx, 21850);
  assert.equal(result.current_batch.feed.daily_detail.length, 15);
  assert.equal(result.current_batch.harvest_date, "2027-01-16");
  assert.equal(result.current_batch.actual_spend_to_date_ugx, 3700000);
  assert.equal(result.current_batch.projected_sales_revenue_ugx, 15000000);
  assert.ok(result.current_batch.projected_operating_profit_ugx > 0);
});

test("current flock remaining mortality is extrapolated from recorded deaths to date", () => {
  const payload = makePayload({
    current_batch: {
      ...makePayload().current_batch,
      mortality_birds: 20,
    },
  });
  const result = generateProductionPlan(payload);
  assert.equal(result.current_batch.projected_remaining_mortality_percent, 1.5789);
  assert.equal(result.current_batch.feed.daily_detail.at(-1).live_birds, 935);
  assert.equal(result.current_batch.expected_remaining_birds_sold, 935);
});

test("planner calculates exact formula cost per kg from farmer-entered ingredients", () => {
  const result = generateProductionPlan(makePayload());
  const grower = result.current_batch.feed.stage_requirements.find(row => row.stage === "Grower");
  assert.equal(grower.formula_cost_per_kg_ugx, 2300);
  assert.equal(grower.formula_recipe_weight_kg, 100);
  assert.ok(grower.required_feed_kg > 0);
});

test("future batches use every house as soon as it is ready", () => {
  const result = generateProductionPlan(makePayload());
  assert.equal(result.scheduled_batch_count, 4);
  assert.equal(result.future_batch_count, 3);
  assert.equal(result.batches[0].placement_date, "2027-01-01");
  assert.equal(result.batches[0].harvest_date, "2027-02-04");
  assert.equal(result.batches[0].house_id, "house-b");
  assert.equal(result.batches[1].placement_date, "2027-01-24");
  assert.equal(result.batches[1].harvest_date, "2027-02-27");
  assert.equal(result.batches[1].house_id, "house-a");
  assert.equal(result.batches[2].placement_date, "2027-02-12");
  assert.equal(result.batches[2].house_id, "house-b");
  assert.equal(result.first_batch_detail.length, 15);
});

test("planner respects the current flock house cleaning downtime", () => {
  const result = generateProductionPlan(makePayload({
    houses: [{ house_id:"only", name:"House A", capacity_birds:1200, turnaround_days:7 }],
  }));
  assert.equal(result.future_batch_count, 1);
  assert.equal(result.batches[0].placement_date, "2027-01-24");
});

test("planner totals current and future flock costs, sales and funding", () => {
  const result = generateProductionPlan(makePayload());
  const summary = result.financial_summary;
  const forecastFeed = result.current_batch.feed.daily_detail.reduce((sum, row) =>
    sum + row.daily_feed_for_live_flock_kg, 0) +
    result.batches.reduce((sum, batch) => sum + batch.feed.daily_detail.reduce((daily, row) =>
      daily + row.daily_feed_for_live_flock_kg, 0), 0);
  assert.equal(summary.total_feed_required_kg, Number((400 + forecastFeed).toFixed(6)));
  assert.equal(summary.expected_birds_sold, 50 + 950 + 950 + 950 + 950);
  assert.equal(summary.total_chick_purchase_cost_ugx, 10000000);
  assert.equal(summary.capital_investment_ugx, 2000000);
  assert.equal(summary.owner_contribution_ugx, 500000);
  assert.equal(summary.total_sales_revenue_ugx, 57750000);
  assert.ok(summary.total_feed_cost_ugx > 800000);
  assert.ok(summary.total_project_investment_ugx > summary.total_operating_cost_ugx);
  assert.ok(summary.indicative_financing_required_ugx >= 0);
  assert.ok(result.monthly_cash_flow.length >= 2);
  assert.ok(result.monthly_cash_flow.some(month => month.feed_cost_ugx > 0));
});

test("period accepts days, months and years and calculates exact end dates", () => {
  const days = generateProductionPlan(makePayload({
    planning_period_value: 35,
    planning_period_unit: "days",
  }));
  const months = generateProductionPlan(makePayload({
    planning_period_value: 2,
    planning_period_unit: "months",
  }));
  const years = generateProductionPlan(makePayload({
    planning_period_value: 1,
    planning_period_unit: "years",
  }));
  assert.equal(days.placement_window_end_date, "2027-02-04");
  assert.equal(days.planning_period_days, 35);
  assert.equal(months.placement_window_end_date, "2027-02-28");
  assert.equal(years.placement_window_end_date, "2027-12-31");
});

test("planner explains the first future batch date when it falls outside a short planning window", () => {
  const result = generateProductionPlan(makePayload({
    planning_period_value: 1,
    planning_period_unit: "days",
    houses: [{ house_id:"only", name:"House A", capacity_birds:1200, turnaround_days:7 }],
  }));
  assert.equal(result.future_batch_count, 0);
  assert.equal(result.model_version, 4);
  assert.equal(result.placement_window_end_date, "2027-01-01");
  assert.equal(result.next_batch_placement_date, "2027-01-24");
});

test("period-end spending is separate from the full-cycle project commitment", () => {
  const result = generateProductionPlan(makePayload({
    planning_period_value: 1,
    planning_period_unit: "months",
  }));
  const summary = result.financial_summary;
  assert.ok(summary.spend_by_period_end_ugx > summary.actual_spend_to_date_ugx);
  assert.ok(summary.additional_spend_by_period_end_ugx > 0);
  assert.ok(summary.total_project_investment_ugx > summary.spend_by_period_end_ugx);
  assert.ok(summary.revenue_by_period_end_ugx > 0);
  assert.ok(summary.additional_funding_required_by_period_end_ugx >= 0);
});

test("planner supports a short future batch while retaining the current batch harvest target", () => {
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
      { name:"Grower", stage:"grower", items:[
        { ingredient_id:"soy", ingredient_name:"Soy", quantity_kg:100, unit_price_ugx_per_kg:3000 }
      ]},
      { name:"Finisher", stage:"finisher", items:[
        { ingredient_id:"soy", ingredient_name:"Soy", quantity_kg:100, unit_price_ugx_per_kg:3000 }
      ]},
    ],
  }));
  assert.equal(result.current_batch.feed.daily_detail.length, 15);
  assert.ok(result.batches[0].feed.daily_detail.length > 0);
});

test("planner rejects a harvest cycle above 50 days or a planning period above 10 years", () => {
  assert.throws(() => generateProductionPlan(makePayload({ days_to_harvest:51 })), /maximum of 50/);
  assert.throws(() => generateProductionPlan(makePayload({
    planning_period_value: 121,
    planning_period_unit: "months",
  })), /cannot exceed 10 years/);
  assert.throws(() => generateProductionPlan(makePayload({
    planning_period_value: 3651,
    planning_period_unit: "days",
  })), /cannot exceed 10 years/);
});

test("planner does not fill a missing intake day with an invented value", () => {
  const intake = Array(50).fill(0.01);
  intake[3] = null;
  assert.throws(() => generateProductionPlan(makePayload({ daily_intake_kg_per_bird:intake })), /Daily feed intake is missing for flock Day 4/);
});

test("planner rejects duplicate ingredients and duplicate formulas at a stage", () => {
  const duplicateItem = makePayload();
  duplicateItem.formulas[0].items.push({ ...duplicateItem.formulas[0].items[0] });
  assert.throws(() => generateProductionPlan(duplicateItem), /appears more than once/);
  const duplicateStage = makePayload();
  duplicateStage.formulas.push(duplicateStage.formulas[0]);
  assert.throws(() => generateProductionPlan(duplicateStage), /Only one formula/);
});

test("planner requires a confirmed current batch, farm location and complete costs", () => {
  assert.throws(() => generateProductionPlan(makePayload({ project_location:"" })), /location/);
  assert.throws(() => generateProductionPlan(makePayload({
    current_batch: { ...makePayload().current_batch, age_confirmed:false },
  })), /initial age at placement/);
  assert.throws(() => generateProductionPlan(makePayload({ non_feed_costs_complete:false })), /Confirm that all other production expenses/);
  assert.throws(() => generateProductionPlan(makePayload({
    houses:[{house_id:"small",name:"House A",capacity_birds:900,turnaround_days:7}],
  })), /capacity must be at least/);
});

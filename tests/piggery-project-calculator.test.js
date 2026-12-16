import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../piggery-project-calculator-engine.js", import.meta.url), "utf8");
const context = { window: {} };
vm.runInNewContext(source, context);
const Engine = context.window.FratelPiggeryProjectCalculatorEngine;

const formula = {
  id: "f1",
  name: "Grower blend",
  stage: "growers",
  items: [
    { ingredientId: "maize", name: "Maize", quantity: 80, unitPrice: 1000 },
    { ingredientId: "soy", name: "Soy meal", quantity: 20, unitPrice: 2000 }
  ]
};
const baseInput = overrides => ({
  settings: {
    startDate: "2026-12-16",
    periodValue: "7",
    periodUnit: "days",
    targetWeeks: "1",
    mortalityPercent: "0",
    sellingBasis: "per_pig",
    sellingPrice: "10000",
    cashAvailableUGX: "0",
    ...overrides
  },
  formulas: [formula],
  stages: [{ id: "grow", name: "Grower", startWeek: 1, endWeek: 30, formulaId: "f1" }],
  formulaSelections: { "stage:grow": "f1" },
  priceOverrides: {},
  growOutIntake: [0.5],
  currentBatches: [],
  breedingGroups: [],
  otherCosts: [],
  capitalCosts: []
});

test("calculator ingredient price overrides change formula cost without mutating saved formula data", () => {
  const original = structuredClone(formula);
  const normal = Engine.formulaCost(formula, {});
  const changed = Engine.formulaCost(formula, { "f1::maize": 1500 });
  assert.equal(normal.costPerKg, 1200);
  assert.equal(changed.costPerKg, 1600);
  assert.deepEqual(formula, original);
});

test("current grow-out batch feed is calculated from copied weekly intake and selected formula", () => {
  const input = baseInput({});
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  const result = Engine.calculateProject(input);
  assert.equal(result.growOutFeedKg, 35);
  assert.equal(result.feedCostUGX, 42000);
  assert.equal(result.totalInvestmentUGX, 42000);
  assert.equal(result.costComplete, true);
});

test("scenario ingredient price changes flow through to whole-project feed costs", () => {
  const input = baseInput({});
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  input.priceOverrides = { "f1::maize": 1500 };
  const result = Engine.calculateProject(input);
  assert.equal(result.feedCostUGX, 56000);
  assert.equal(result.formulaSummaries[0].costPerKg, 1600);
});

test("lactating sows are included as a daily breeding-stock feed group", () => {
  const input = baseInput({ periodValue:"7" });
  input.breedingGroups = [{
    key:"lactatingSows", label:"Lactating sows", count:2,
    dailyIntakeKgPerHead:3, formulaId:"f1"
  }];
  const result = Engine.calculateProject(input);
  assert.equal(result.breedingFeedKg, 42);
  assert.equal(result.feedCostUGX, 50400);
});

test("planned batches add animal purchases and full-cycle feed requirements", () => {
  const input = baseInput({
    periodValue:"14", newPigsPerBatch:"10", firstBatchDate:"2026-12-16",
    batchIntervalWeeks:"1", purchasePricePerPig:"100"
  });
  const result = Engine.calculateProject(input);
  assert.equal(result.plannedBatchCount, 2);
  assert.equal(result.projectedHarvestPigs, 20);
  assert.equal(result.plannedAnimalPurchaseCostUGX, 2000);
  assert.equal(result.growOutFeedKg, 70);
  assert.equal(result.totalInvestmentUGX, 86000);
});

test("missing intake or formula values remain missing and prevent a complete budget", () => {
  const input = baseInput({});
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  input.growOutIntake = [];
  const result = Engine.calculateProject(input);
  assert.equal(result.costComplete, false);
  assert.equal(result.totalInvestmentUGX, null);
  assert.ok(result.missingInputs.length > 0);
});

test("full batch completion cost is distinct from spending by the selected period end", () => {
  const input = baseInput({ periodValue:"3", cashAvailableUGX:"5000" });
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  const result = Engine.calculateProject(input);
  assert.equal(result.totalInvestmentUGX, 42000);
  assert.equal(result.spendByPeriodEndUGX, 18000);
  assert.equal(result.additionalFundingRequiredUGX, 37000);
});

test("funding gap stays unknown until available project cash is entered", () => {
  const input = baseInput({ cashAvailableUGX:"" });
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  const result = Engine.calculateProject(input);
  assert.equal(result.additionalFundingRequiredUGX, null);
});
test("blank mortality is not silently treated as zero", () => {
  const input = baseInput({ mortalityPercent:"" });
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  const result = Engine.calculateProject(input);
  assert.equal(result.costComplete, false);
  assert.equal(result.totalInvestmentUGX, null);
  assert.ok(result.missingInputs.some(value => value.includes("mortality")));
});

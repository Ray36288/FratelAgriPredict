import test from "node:test";
import assert from "node:assert/strict";
import "../piggery-engine.js";

globalThis.window = globalThis;
globalThis.CustomEvent ||= class CustomEvent {
  constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
};
globalThis.document = { dispatchEvent() { return true; } };

const savedEnterpriseTypes = [];
globalThis.FratelCloud = {
  ready: async () => ({ user: { id: "piggery-feed-test-user" } }),
  loadFeedState: async (_createIfMissing, enterpriseType) => {
    savedEnterpriseTypes.push(enterpriseType);
    return {
      ingredients: [], suppliers: [], purchases: [], rawMovements: [], formulas: [],
      production: [], finishedMovements: [], allocations: [], consumption: [],
      priceHistory: [], batches: []
    };
  },
  saveFeedState: async (snapshot, enterpriseType) => {
    savedEnterpriseTypes.push(enterpriseType);
    return { enterpriseId: "piggery-enterprise-test" };
  },
  loadPiggeryFeedingProfile: async () => null,
  savePiggeryFeedingProfile: async profile => profile
};

await import("../piggery-feed.js");
const APP = globalThis.PiggeryFeed;
const activityDate = new Date().toISOString().slice(0, 10);

test("Piggery feed lifecycle supports formula-first, stock-gated production and reproductive-group costing", async () => {
  assert.ok(APP, "Piggery feed engine must be available");
  await APP.hydrate();

  const variables = APP.getFeedingProfile();
  assert.equal(variables.growOut.dailyIntakeKgPerHead.length, 30);
  assert.equal(variables.growOut.dailyIntakeKgPerHead[0], null);
  assert.equal(variables.growOut.stages[0].startWeek, 1);
  assert.equal(variables.breeding.gestation.dailyIntakeKgPerHead.length, 115);
  assert.equal(variables.breeding.lactation.dailyIntakeKgPerHead.length, 35);

  const maize = await APP.addIngredient({
    name: "Test maize meal", category: "energy", unit: "kg", currentPrice: 1000
  });
  const soy = await APP.addIngredient({
    name: "Test soybean meal", category: "protein", unit: "kg", currentPrice: 2000
  });

  const formula = await APP.createFormula({
    name: "Test gestation ration", stage: "gestatingSows",
    targetWeight: 10, notes: "Automated test recipe",
    items: [
      { ingredientId: maize.id, quantity: 7 },
      { ingredientId: soy.id, quantity: 3 }
    ]
  });
  assert.equal(formula.totalWeight, 10);
  assert.equal(formula.costPerKg, 1300);
  variables.growOut.dailyIntakeKgPerHead[0] = 0.08;
  variables.growOut.stages[0].formulaId = formula.id;
  variables.breeding.gestation.dailyIntakeKgPerHead[0] = 2.2;
  variables.breeding.gestation.formulaId = formula.id;
  variables.breeding.groups.unclassifiedSows.dailyIntakeKgPerHead = 1.5;
  variables.breeding.groups.unclassifiedSows.formulaId = formula.id;
  const savedVariables = await APP.saveFeedingProfile(variables);
  assert.equal(savedVariables.growOut.dailyIntakeKgPerHead[0], 0.08);
  assert.equal(savedVariables.growOut.stages[0].formulaId, formula.id);
  assert.equal(savedVariables.breeding.gestation.dailyIntakeKgPerHead[0], 2.2);
  assert.equal(savedVariables.breeding.groups.unclassifiedSows.dailyIntakeKgPerHead, 1.5);
  assert.equal(APP.rawStock(maize.id), 0);
  await assert.rejects(
    APP.produceFeed({ formulaId: formula.id, quantity: 10, date: activityDate }),
    /Insufficient stock/
  );

  await APP.addRawMovement({
    ingredientId: maize.id, type: "adjustment_in", quantity: 7,
    date: activityDate, reference: "opening stock test"
  });
  await APP.addRawMovement({
    ingredientId: soy.id, type: "adjustment_in", quantity: 3,
    date: activityDate, reference: "opening stock test"
  });
  const production = await APP.produceFeed({
    formulaId: formula.id, quantity: 10, batchNumber: "PIG-TEST-LOT", date: activityDate
  });
  assert.equal(production.costPerKg, 1300);
  assert.equal(APP.rawStock(maize.id), 0);
  assert.equal(APP.finishedStock(formula.id), 10);

  const mothers = {
    id: "test-mother-batch", name: "Test mother batch", kind: "mothers",
    status: "active", initialBirds: 3, records: [],
    sows: [
      { id: "sow-pregnant", tag: "P-01", status: "pregnant" },
      { id: "sow-lactating", tag: "L-01", status: "lactating" },
      { id: "sow-open", tag: "O-01", status: "open" }
    ]
  };
  APP.setBatches([mothers]);
  assert.equal(APP.liveAnimalsInGroup(mothers, "gestatingSows"), 1);
  assert.equal(APP.liveAnimalsInGroup(mothers, "lactatingSows"), 1);
  assert.equal(APP.liveAnimalsInGroup(mothers, "openSows"), 1);

  const allocation = await APP.allocateFeed({
    batchId: mothers.id, animalGroup: "gestatingSows",
    formulaId: formula.id, quantity: 4, date: activityDate
  });
  assert.equal(allocation.animalGroup, "gestatingSows");
  assert.equal(allocation.totalCost, 5200);
  assert.equal(APP.finishedStock(formula.id), 6);

  const consumption = await APP.recordConsumption({
    batchId: mothers.id, allocationId: allocation.id, quantity: 1, date: activityDate
  });
  assert.equal(consumption.animalGroup, "gestatingSows");
  assert.equal(APP.allocationRemaining(allocation), 3);
  assert.ok(savedEnterpriseTypes.every(type => type === "piggery"));
});

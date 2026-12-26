import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../piggery-engine.js";

const E = globalThis.FratelPiggeryEngine;
assert.ok(E, "Piggery engine must be available globally");

test("current animal count respects additions, deaths, sales and source-batch transfers", () => {
  const batch = {
    id: "grower-1", initialBirds: 20, records: [
      { type: "addition", quantity: 2 },
      { type: "mortality", quantity: 1 },
      { type: "sale", quantity: 3 },
      { type: "transfer", direction: "out", quantity: 4 }
    ]
  };
  assert.equal(E.currentCount(batch), 14);
});

test("a receiving batch opening count is not double-counted by its transfer link", () => {
  const target = {
    id: "weaner-1", initialBirds: 8,
    records: [{ type: "transfer", direction: "in", quantity: 8 }]
  };
  assert.equal(E.currentCount(target), 8);
});

test("farm summary keeps production categories separate and aggregates recorded money", () => {
  const batches = [
    { id: "mothers", kind: "mothers", initialBirds: 10, records: [
      { type: "farrowing", date: "2026-11-10", totalBorn: 12, bornAlive: 10, stillborn: 2 },
      { type: "feed", quantity: 30, amount: 90000 }
    ] },
    { id: "litter", kind: "piglets", initialBirds: 10, records: [
      { type: "mortality", quantity: 1 },
      { type: "sale", quantity: 2, amount: 80000 }
    ] },
    { id: "growers", kind: "growers", initialBirds: 7, records: [] }
  ];
  const summary = E.farmSummary(batches);
  assert.equal(summary.mothers, 10);
  assert.equal(summary.piglets, 7);
  assert.equal(summary.growers, 7);
  assert.equal(summary.totalLiveAnimals, 24);
  assert.equal(summary.totalLitters, 1);
  assert.equal(summary.bornAlive, 10);
  assert.equal(summary.stillborn, 2);
  assert.equal(summary.costs, 90000);
  assert.equal(summary.revenue, 80000);
  assert.equal(summary.knownNet, -10000);
});

test("expected farrowing estimate adds 114 calendar days and rejects invalid dates", () => {
  assert.equal(E.addDays("2026-11-29", 114), "2027-03-23");
  assert.throws(() => E.addDays("2026-02-30", 114), /not valid/i);
});

test("genealogy retains source and mother relationships across later transfers", () => {
  const mother = { id: "mother-A", name: "Mother Batch A", kind: "mothers" };
  const litter = {
    id: "litter-A1", name: "Litter A1", kind: "piglets",
    motherBatchId: mother.id, motherSowTag: "SOW-01", sourceBatchId: mother.id
  };
  const grower = {
    id: "grower-A1", name: "Grower A1", kind: "growers",
    motherBatchId: mother.id, motherSowTag: "SOW-01", sourceBatchId: litter.id
  };
  const chain = E.lineage(grower, [mother, litter, grower]);
  assert.deepEqual(chain.map(item => item.id), ["mother-A", "litter-A1", "grower-A1"]);
  assert.equal(chain[1].motherSowTag, "SOW-01");
});

test("upcoming farrowing list uses confirmed pregnant sows and requested date window", () => {
  const batches = [{
    id: "mother-A", name: "Mother Batch A", sows: [
      { id: "s1", tag: "SOW-01", status: "pregnant", expectedFarrowingDate: "2026-12-10" },
      { id: "s2", tag: "SOW-02", status: "served", expectedFarrowingDate: "2026-12-12" },
      { id: "s3", tag: "SOW-03", status: "pregnant", expectedFarrowingDate: "2027-01-20" }
    ]
  }];
  const due = E.upcomingFarrowings(batches, "2026-12-01", "2026-12-31");
  assert.deepEqual(due.map(item => item.tag), ["SOW-01"]);
});

test("record validation rejects impossible dates, negative values and missing feed quantities", () => {
  assert.throws(() => E.validateRecord({ type: "health", date: "2026-02-30", quantity: 0 }), /calendar date/i);
  assert.throws(() => E.validateRecord({ type: "expense", date: "2026-11-29", quantity: -1 }), /negative/i);
  assert.throws(() => E.validateRecord({ type: "feed", date: "2026-11-29", quantity: 0 }), /positive feed quantity/i);
  assert.equal(E.validateRecord({ type: "health", date: "2026-11-29", quantity: 0 }), true);
});


test("opening assessment classifies the current farm without inventing missing animal categories", () => {
  const profile = {
    baselineDate: "2026-12-12",
    breedingStock: { boars: 1, gilts: 2, openSows: 1, pregnantSows: 2, lactatingSows: 1, drySows: 0 },
    productionStock: {
      piglets: { count: 0, ageWeeks: null, originStatus: "" },
      weaners: { count: 12, ageWeeks: 7 },
      growers: { count: 0, ageWeeks: null },
      finishers: { count: 0, ageWeeks: null }
    },
    feedInventory: { totalFeedKg: null, totalFeedValueUGX: null },
    financialPosition: { cashAvailableUGX: null, outstandingLiabilitiesUGX: 0, fixedAssetsValueUGX: null },
    facilities: { penCount: null }
  };
  assert.equal(E.validateFarmAssessment(profile), true);
  const summary = E.farmAssessmentSummary(profile);
  assert.equal(summary.operationMode, "integrated_breeding_and_growout");
  assert.equal(summary.pregnantSows, 2);
  assert.equal(summary.productionAnimals, 12);
  assert.equal(summary.totalOpeningAnimals, 19);
});

test("opening assessment requires weekly age only for populated production groups", () => {
  const base = {
    baselineDate: "2026-12-12",
    breedingStock: { boars: 0, gilts: 0, openSows: 0, pregnantSows: 0, lactatingSows: 0, drySows: 0 },
    productionStock: {
      piglets: { count: 0, ageWeeks: null, originStatus: "" },
      weaners: { count: 0, ageWeeks: null },
      growers: { count: 4, ageWeeks: null },
      finishers: { count: 0, ageWeeks: null }
    },
    feedInventory: {}, financialPosition: {}, facilities: {}
  };
  assert.throws(() => E.validateFarmAssessment(base), /current age in weeks/i);
  base.productionStock.growers.ageWeeks = 9.5;
  assert.equal(E.validateFarmAssessment(base), true);
});

test("opening assessment requires an honest piglet origin classification when piglets are present", () => {
  const profile = {
    baselineDate: "2026-12-12",
    breedingStock: { boars: 0, gilts: 0, openSows: 0, pregnantSows: 0, lactatingSows: 0, drySows: 0 },
    productionStock: {
      piglets: { count: 5, ageWeeks: 2, originStatus: "" },
      weaners: { count: 0, ageWeeks: null }, growers: { count: 0, ageWeeks: null }, finishers: { count: 0, ageWeeks: null }
    }, feedInventory: {}, financialPosition: {}, facilities: {}
  };
  assert.throws(() => E.validateFarmAssessment(profile), /piglets group 1.*origin/i);
  profile.productionStock.piglets.originStatus = "unknown";
  assert.equal(E.validateFarmAssessment(profile), true);
});

test("batch age advances by whole and partial weeks from the dated opening age", () => {
  const batch = { id: "weaner-a", initialAgeWeeks: 6, ageRecordedOn: "2026-12-01", records: [] };
  assert.equal(E.batchAgeWeeks(batch, "2026-12-15"), 8);
  assert.equal(E.batchAgeWeeks(batch, "2026-12-18"), 8 + 3 / 7);
  assert.equal(E.batchAgeWeeks({ ...batch, initialAgeWeeks: null }, "2026-12-18"), null);
});

test("batch ages remain independent and historical farm profiles stay stored after removing assessment", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../piggery-dashboard.html", import.meta.url), "utf8");
  const cloud = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
  assert.ok(!html.includes('data-view="setup"'));
  assert.ok(html.includes('data-view="pregnant"'));
  assert.ok(source.includes('initialAgeWeeks'));
  assert.ok(source.includes('data-action="edit-sow"'));
  assert.ok(cloud.includes('async function loadPiggeryFarmProfile'));
  assert.ok(cloud.includes('async function savePiggeryFarmProfile'));
});


test("opening assessment supports several age groups inside the same pig stage", () => {
  const profile = {
    baselineDate: "2026-12-12",
    breedingStock: { boars: 0, gilts: 0, openSows: 0, pregnantSows: 0, lactatingSows: 0, drySows: 0 },
    productionStock: {
      piglets: [
        { count: 10, ageWeeks: 2, originStatus: "known" },
        { count: 7, ageWeeks: 4, originStatus: "unknown" }
      ],
      weaners: [{ count: 0, ageWeeks: null }],
      growers: [{ count: 6, ageWeeks: 9 }],
      finishers: [{ count: 0, ageWeeks: null }]
    },
    feedInventory: {}, financialPosition: {}, facilities: {}
  };
  assert.equal(E.validateFarmAssessment(profile), true);
  const summary = E.farmAssessmentSummary(profile);
  assert.equal(summary.piglets, 17);
  assert.equal(summary.growers, 6);
  assert.equal(summary.totalOpeningAnimals, 23);
});

test("feed planning never assumes a ration or price when the farmer has not entered one", () => {
  const batches = [{ id: "piglets-a", kind: "piglets", initialBirds: 15, records: [] }];
  const summary = E.feedingSummary(batches, {});
  assert.equal(summary.totalAnimals, 15);
  assert.equal(summary.dailyFeedKg, null);
  assert.equal(summary.dailyCostUGX, null);
  assert.equal(summary.missingIntakeAnimals, 15);
  assert.equal(summary.completeForIntake, false);
});

test("feed planning applies different daily intake and cost values to different age batches and individual sows", () => {
  const batches = [
    { id: "weaners-7w", kind: "weaners", initialBirds: 10, records: [] },
    { id: "weaners-10w", kind: "weaners", initialBirds: 5, records: [] },
    { id: "mothers", kind: "mothers", initialBirds: 2, sows: [
      { id: "sow-1", tag: "SOW-1", status: "pregnant", dailyFeedKgPerDay: 0.3, feedCostPerKgUGX: 1000 },
      { id: "sow-2", tag: "SOW-2", status: "lactating", dailyFeedKgPerDay: 0.5, feedCostPerKgUGX: 1800 }
    ], records: [] }
  ];
  const profile = {
    weaners: { dailyIntakeKgPerHead: 0.25, feedCostPerKgUGX: 1400 },
    batches: { "weaners-10w": { dailyIntakeKgPerHead: 0.4, feedCostPerKgUGX: 1500 } }
  };
  const summary = E.feedingSummary(batches, profile);
  assert.equal(summary.dailyFeedKg, 5.3);
  assert.equal(summary.dailyCostUGX, 7700);
  assert.equal(summary.missingIntakeAnimals, 0);
  assert.equal(summary.missingCostAnimals, 0);
  assert.equal(summary.completeForCost, true);
});

test("feeding profile rejects zero daily intake and negative cost but permits unknown values", () => {
  assert.equal(E.validateFeedingProfile({}), true);
  assert.throws(() => E.validateFeedingProfile({ growers: { dailyIntakeKgPerHead: 0 } }), /greater than zero/i);
  assert.throws(() => E.validateFeedingProfile({ batches: { "batch-1": { feedCostPerKgUGX: -1 } } }), /cannot be negative/i);
});


test("opening farm assessment accepts unknown capacity but rejects invalid housing capacity", () => {
  const profile = {
    baselineDate: "2026-12-12",
    breedingStock: { boars: 0, gilts: 0, openSows: 0, pregnantSows: 0, lactatingSows: 0, drySows: 0 },
    productionStock: {
      piglets: [{ count: 0, ageWeeks: null, originStatus: "" }],
      weaners: [{ count: 0, ageWeeks: null }],
      growers: [{ count: 0, ageWeeks: null }],
      finishers: [{ count: 0, ageWeeks: null }]
    },
    feedInventory: { stockNotes: "Maize bran — 150 kg" },
    financialPosition: {},
    facilities: { penCount: 4, penCapacity: null, equipmentNotes: "Feeders and drinkers" }
  };
  assert.equal(E.validateFarmAssessment(profile), true);
  profile.facilities.penCapacity = 10.5;
  assert.throws(() => E.validateFarmAssessment(profile), /housing capacity/i);
});

test("Piggery hides standalone farm assessment and daily intake plan without deleting saved profile data", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../piggery-dashboard.html", import.meta.url), "utf8");
  const cloud = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../supabase/migrations/20261212195000_add_piggery_feeding_profiles.sql", import.meta.url), "utf8");
  assert.ok(!html.includes('data-view="setup"'));
  assert.ok(!html.includes('data-view="feeding"'));
  assert.ok(html.includes('data-view="feed"'), "Feed Management must remain available.");
  assert.ok(html.includes("piggery-feed-ui.js"), "The dedicated Feed Management interface must remain loaded.");
  assert.ok(!source.includes("function renderFarmSetup()"));
  assert.ok(!source.includes("function renderFeeding()"));
  assert.ok(!source.includes("function assessmentOverviewPanel()"));
  assert.ok(!source.includes("function renderOverviewFeeding()"));
  assert.ok(!source.includes('loadPiggeryFeedingProfile()'));
  assert.ok(!source.includes('savePiggeryFeedingProfile(profile)'));
  assert.ok(source.includes('window.FratelCloud.loadLivestockBatches("piggery",true)'));
  assert.ok(source.includes('function renderPregnant()'));
  assert.ok(cloud.includes('async function loadPiggeryFeedingProfile'));
  assert.ok(cloud.includes('async function savePiggeryFeedingProfile'));
  assert.ok(migration.includes('feeding_data jsonb'), "Legacy saved feeding data remains in the database schema.");
});


test("boars can be registered and updated directly without the removed opening assessment", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  assert.ok(source.includes('function boarForm(batchId,boarId)'));
  assert.ok(source.includes('async function addBoar(d)'));
  assert.ok(source.includes('async function editBoar(d)'));
  assert.ok(source.includes('identityStatus:"confirmed"'));
  assert.ok(source.includes('data-action="edit-boar"'));
  assert.ok(source.includes('function boarReferenceField()'));
  assert.ok(source.includes('data-action="add-boar"'));
});

test("piggery dashboard saves its own enterprise and renders independent batch workflows", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const cloud = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
  const routing = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.ok(source.includes('loadLivestockBatches("piggery",true)'));
  assert.ok(source.includes('saveLivestockBatch(clean,"piggery")'));
  assert.ok(source.includes('kind:"piglets"'));
  assert.ok(source.includes("motherSowId"));
  assert.ok(source.includes("motherBatchId"));
  assert.ok(source.includes("function renderGenealogy()"));
  assert.ok(source.includes("function renderPerformance()"));
  assert.ok(source.includes("function renderRecords()"));
  assert.ok(source.includes('type:"transfer",direction:"out"'));
  assert.ok(source.includes('type:"transfer",direction:"in"'));
  assert.ok(cloud.includes('species: livestockSpecies(enterpriseKey)'));
  assert.ok(cloud.includes('record.direction === "out"'));
  assert.ok(routing.includes('piggery: "piggery-dashboard.html"'));
});


test("piggery action buttons have click handlers and safe button types", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const clickStart = source.indexOf("function click(");
  const submitStart = source.indexOf("async function submit(");
  const changeStart = source.indexOf("function change(");
  const clickHandler = source.slice(clickStart, submitStart);
  const submitHandler = source.slice(submitStart, changeStart);
  const actionNames = [...source.matchAll(/data-action="([^"]+)"/g)].map(match => match[1]).filter(action => action !== "'+action+'");
  for (const action of new Set(actionNames)) {
    assert.ok(clickHandler.includes('act==="' + action + '"'), "Missing click handler for " + action);
  }
  for (const action of ["create-batch", "edit-batch", "add-sow", "edit-sow", "add-boar", "edit-boar", "litter", "mating", "pregnancy", "activity", "transfer"]) {
    assert.ok(submitHandler.includes('case"' + action + '"'), "Missing submit handler for " + action);
  }
  assert.ok(source.includes('querySelectorAll("button:not([type])")'), "Buttons without a type should be made non-submit buttons.");
});

test("clicking inside an Open Batch action form does not reopen it or reset entered fields", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const clickStart = source.indexOf("function click(");
  const submitStart = source.indexOf("async function submit(");
  const clickHandler = source.slice(clickStart, submitStart);
  assert.ok(clickHandler.includes("t.closest(\"button[data-action],a[data-action],[role='button'][data-action]\")"));
  assert.ok(!clickHandler.includes('t.closest("[data-action]")'));
  assert.ok(source.includes("data-action") && source.includes('const f=e.target.closest("#pigActionForm")'));
  assert.ok(source.includes('const f=e.target.closest("#pigActionForm")'));
  assert.ok(source.includes("document.addEventListener(\"click\",click)"));
});

test("replacement gilts and non-pregnant statuses clear any stale expected farrowing date", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  assert.ok(source.includes('if(["replacement_gilt","open","lactating","dry"].includes(sow.status))'), "Replacement gilts should not retain an expected farrowing date.");
});

test("replacement gilt is available in the sow reproductive status and included in gilt feeding counts", async () => {
  const { readFile } = await import("node:fs/promises");
  const dashboard = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const feed = await readFile(new URL("../piggery-feed.js", import.meta.url), "utf8");
  assert.ok(dashboard.includes('["replacement_gilt","Replacement gilt"]'));
  assert.ok(feed.includes('gilts: ["replacement_gilt"]'));
});


test("Piggery Feed Management uses its own enterprise and actual pig batch counts", async () => {
  const { readFile } = await import("node:fs/promises");
  const feed = await readFile(new URL("../piggery-feed.js", import.meta.url), "utf8");
  const ui = await readFile(new URL("../piggery-feed-ui.js", import.meta.url), "utf8");
  const cloud = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
  assert.ok(feed.includes('const ENTERPRISE_TYPE = "piggery"'));
  assert.ok(feed.includes('loadFeedState(true, ENTERPRISE_TYPE)'));
  assert.ok(feed.includes('saveFeedState(snapshot, ENTERPRISE_TYPE)'));
  assert.ok(feed.includes('deleteFeedFormulaVersion(formulaId, ENTERPRISE_TYPE)'));
  assert.ok(feed.includes('pigEngine.currentCount(batch)'));
  assert.ok(feed.includes('liveAnimalsInGroup(batch, animalGroup)'));
  assert.ok(ui.includes('["gestatingSows","Pregnant mothers"]'));
  assert.ok(ui.includes('["lactatingSows","Lactating sows"]'));
  assert.ok(ui.includes('["openSows","Open / served sows"]'));
  assert.ok(ui.includes('["formulas","Formulas"]'));
  assert.ok(cloud.includes('async function loadFeedState(createIfMissing = true, enterpriseType = "broiler")'));
  assert.ok(cloud.includes('async function saveFeedState(feedState, enterpriseType = "broiler")'));
  assert.ok(cloud.includes('loadLivestockBatches(enterpriseType, createIfMissing)'));
});

test("Piggery formulas can be defined before ingredients are in stock, but production checks inventory", async () => {
  const { readFile } = await import("node:fs/promises");
  const feed = await readFile(new URL("../piggery-feed.js", import.meta.url), "utf8");
  const createStart = feed.indexOf("function createFormula(data)");
  const reviseStart = feed.indexOf("function reviseFormula(id, data)");
  const productionStart = feed.indexOf("function produceFeed(data)");
  const createBody = feed.slice(createStart, reviseStart);
  const reviseBody = feed.slice(reviseStart, feed.indexOf("function refreshActiveFormulaCosts", reviseStart));
  const productionBody = feed.slice(productionStart, feed.indexOf("function updateProduction", productionStart));
  assert.ok(createStart >= 0 && reviseStart > createStart && productionStart > reviseStart);
  assert.ok(!createBody.includes("assertFormulaStockAvailable"));
  assert.ok(!reviseBody.includes("assertFormulaStockAvailable"));
  assert.ok(productionBody.includes("rawStock(item.ingredientId)"));
  assert.ok(productionBody.includes("Insufficient stock"));
});

test("Piggery feed allocation and consumption retain reproductive group labels in cloud records", async () => {
  const { readFile } = await import("node:fs/promises");
  const feed = await readFile(new URL("../piggery-feed.js", import.meta.url), "utf8");
  const cloud = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
  assert.ok(feed.includes("animalGroup: animalGroup || batch.kind"));
  assert.ok(feed.includes("animalGroup: allocation.animalGroup || batch.kind"));
  assert.ok(cloud.includes("PIGGERY_GROUP:"));
  assert.ok(cloud.includes('animalGroup: String(row.notes || "").match'));
});


test("all Piggery forms use Enter to advance fields without submitting", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const start = source.indexOf("function modal(");
  const close = source.indexOf("function enterNextField(", start);
  const modal = source.slice(start, close);
  const handlerStart = source.indexOf("function enterNextField(");
  const handlerEnd = source.indexOf("function closeModal(", handlerStart);
  const handler = source.slice(handlerStart, handlerEnd);
  assert.ok(start >= 0 && close > start);
  assert.ok(modal.includes('firstEditable?.focus({preventScroll:true})'));
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart);
  assert.ok(handler.includes('target.closest("form")'));
  assert.ok(handler.includes('if(!target.matches(selector))return'));
  assert.ok(handler.includes("const fields=Array.from(form.querySelectorAll(selector))"));
  assert.ok(handler.includes("const next=fields[index+1]||form.querySelector('[type=\"submit\"]')"));
  assert.ok(handler.includes("next?.focus({preventScroll:true})"));
  assert.ok(handler.includes('event.preventDefault()'));
  assert.ok(!handler.includes("requestSubmit"));
  assert.ok(source.includes('document.addEventListener("keydown",enterNextField)'));
  assert.ok(handler.includes(":not([type=\"radio\"])"));
  assert.ok(!handler.includes("textarea"));
});


test("batch management provides edit and delete controls while retaining existing batch history", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../piggery-dashboard.html", import.meta.url), "utf8");
  assert.ok(html.includes('data-view="batches"><span>🐖</span>Batch management'));
  assert.ok(source.includes('function batchForm(batchId)'));
  assert.ok(source.includes('async function editBatch(d)'));
  assert.ok(source.includes('async function deleteBatch(batchId)'));
  assert.ok(source.includes('filtered.map(batch=>card(batch,true))'));
  assert.ok(source.includes('case"edit-batch":await editBatch(d);break;'));
  assert.ok(source.includes('else if(act==="edit-batch")batchForm(b);'));
  assert.ok(source.includes('else if(act==="delete-batch")deleteBatch(b);'));
  assert.ok(source.includes('Object.assign(batch,{'));
  assert.ok(source.includes('await saveBatch(batch);selected=batch.id;view="batches";render();'));
  assert.ok(source.includes('Existing activity, animal profiles and feed settings will be retained'));
  assert.ok(source.includes('const children=linkedChildren(batch);'));
  assert.ok(source.includes('if(children.length){'));
  assert.ok(source.includes('window.FratelCloud.deleteLivestockBatch(batch,"piggery")'));
});

test("deleting a batch removes its normalized activity rows and linked feed use first", async () => {
  const { readFile } = await import("node:fs/promises");
  const cloud = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
  const start = cloud.indexOf("async function deleteLivestockBatch(");
  const end = cloud.indexOf("\n  }", start);
  assert.ok(start >= 0 && end > start);
  const deletion = cloud.slice(start, end);
  const activityRemoval = deletion.indexOf('remove("livestock_records"');
  const batchRemoval = deletion.indexOf('remove("livestock_batches"');
  assert.ok(activityRemoval >= 0, "Normalized batch activity must be deleted.");
  assert.ok(batchRemoval > activityRemoval, "The batch row must be deleted after its activity rows.");
  assert.ok(deletion.includes('remove("feed_consumption"'));
  assert.ok(deletion.includes('remove("feed_allocations"'));
});

test("estimated mating-based expected farrowing dates remain estimates when other sow details are edited", () => {
  const source = readFileSync(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  assert.match(source, /const expectedDateIsEstimated=expectedFarrowingDateChanged\?false:\(sow\.expectedFarrowingDateEstimated===true\)/);
  assert.match(source, /sow\.expectedFarrowingDateEstimated=true;sow\.boarTag/);
  assert.match(source, /sow\.expectedFarrowingDate=null;sow\.expectedFarrowingDateEstimated=false/);
});

test("Piggery overview and performance graphs use recorded batch transactions and weights only", () => {
  const source = readFileSync(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  assert.ok(source.includes("function pigMonthlyFinanceRows()"));
  assert.ok(source.includes("function pigMonthlyFinanceChart()"));
  assert.ok(source.includes("function pigCostMixChart()"));
  assert.ok(source.includes("function pigWeightTrendChart()"));
  assert.ok(source.includes("pigMonthlyFinanceChart()"));
  assert.ok(source.includes("pigCostMixChart()"));
  assert.ok(source.includes("pigWeightTrendChart()"));
  assert.ok(source.includes('record.type==="sale"'));
  assert.ok(source.includes('record.type==="weight"'));
  assert.ok(source.includes("distinct>=2"));
  assert.ok(source.includes("dateText>todayText"));
  assert.match(source, /No figures have been estimated/);
  assert.match(source, /batches\.forEach\(batch=>\(batch\.records\|\|\[\]\)/);
  assert.doesNotMatch(source, /sampleData|demoData|mockData/i);
});

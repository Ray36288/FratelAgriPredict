import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../broiler-workbook-intelligence.js", import.meta.url), "utf8");
const engine = await readFile(new URL("../broiler-workbook-engine.js", import.meta.url), "utf8");
const feedUI = await readFile(new URL("../broiler-feed-ui.js", import.meta.url), "utf8");
const dashboard = await readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
const feedEngine = await readFile(new URL("../broiler-feed.js", import.meta.url), "utf8");
const cloudData = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");

test("every Daily Feed Planner dropdown is present", () => {
  for (const id of ["bwiFlockSource", "bwiStage", "bwiWeek7Stage", "bwiIngredient", "bwiSellWeek", "bwiModalFeedSource"]) {
    assert.ok(source.includes(id), "Missing dropdown " + id);
  }
});

test("planner dropdown changes are bound locally in capture phase", () => {
  const start = source.indexOf('planner.addEventListener("change"');
  const end = source.indexOf('planner.addEventListener("input"', start);
  assert.ok(start >= 0 && end > start, "Planner change handler is not bound");
  const handler = source.slice(start, end);
  for (const id of ["bwiFlockSource", "bwiStage", "bwiWeek7Stage", "bwiIngredient"]) {
    assert.ok(handler.includes('t.id==="' + id + '"'), "Dropdown " + id + " is not routed");
  }
  assert.ok(handler.includes('["bwiSellWeek","bwiSellBirds"'), "Sale week selector is not routed through the sale recalculation handler");
  assert.ok(handler.includes(",true);"), "Change listener must use capture phase");
});

test("formula and bird-count controls are routed through the planner handler", () => {
  assert.ok(source.includes('[data-kg],[data-price],[data-intake-day],[data-days],[data-birds],[data-laying],[data-eggdays]'));
  assert.ok(source.includes('function renderManualBirdCounts()'));
  assert.ok(source.includes('model.birdCountByWeek[weekIndex]=birds'));
});

test("automatic mode requires a valid selected batch", () => {
  assert.match(source, /if\(source==="batch"\)\{if\(!batch\)throw new Error\("Automatic bird counts need a selected Broiler batch/);
  assert.ok(source.includes("buildFlockScheduleFromBatch(model,batch)"));
  assert.ok(engine.includes("function buildFlockScheduleFromBatch"));
});

test("returning to the planner does not reload over unsaved edits", () => {
  const start = source.indexOf('document.addEventListener("click",event=>');
  const end = source.indexOf('document.addEventListener("change",event=>', start);
  assert.ok(start >= 0 && end > start, "Planner tab handler is missing");
  const handler = source.slice(start, end);
  assert.ok(handler.includes("render();syncFlock();"));
  assert.ok(!handler.includes("load()"), "Tab switching must not reload and overwrite unsaved edits");
});

test("save and use-selected-batch buttons are bound directly to the planner", () => {
  assert.ok(source.includes('planner.addEventListener("click"'));
  assert.ok(source.includes('target.closest("#bwiSave")'));
  assert.ok(source.includes('target.closest("#bwiUseFlock")'));
});

test("weekly formula selectors use saved ingredient-catalogue formulas", () => {
  assert.ok(source.includes("bwiWeekFormulaSelectors"));
  assert.ok(source.includes("data-week-formula"));
  assert.ok(source.includes("window.AgriPredictFeed?.state?.formulas"));
  assert.ok(source.includes("applyFarmFormulaOverrides()"));
  assert.ok(source.includes('target.closest("#bwiManageFormulas")'));
});
test("weekly ingredient reports retain every ingredient row, including zero quantities", () => {
  assert.ok(source.includes("const used=new Map(model.ingredients.map(item=>"));
  assert.ok(source.includes("result.weeks.forEach(week=>week.ingredientRows.forEach(item=>used.set(item.ingredientId,item)))"));
});

test("stage formulation retains every ingredient entry, including zero-inclusion rows", () => {
  assert.ok(source.includes("f.entries.map(x=>"));
  assert.ok(!source.includes("f.entries.filter(x=>x.inclusionKg>0).map"));
  assert.ok(source.includes("Starting stage formulation"));
});


test("daily planner renders a seven-week navigator and one selected week's daily rows", () => {
  assert.ok(source.includes("function renderWeekTabs()"));
  assert.ok(source.includes("data-week-nav="));
  assert.ok(source.includes('data-week-nav]'));
  assert.ok(source.includes("const dailyWeek=result.weeks.find(x=>Number(x.week)===expandedWeek)||result.weeks[0]"));
  assert.ok(source.includes('$("#bwiDailyRows").innerHTML=dailyWeek.dailyRows.map'));
});
test("planner summaries are calculated from live flock and workbook results", () => {
  assert.ok(source.includes("function renderPlannerSummary()"));
  assert.ok(source.includes("result.totals.feedKg"));
  assert.ok(source.includes("of 7 weeks have a priced formula"));
});
test("Daily Feed Planner is a standalone workspace menu, not a Feed Management sub-tab", async () => {
  const dashboard = await readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
  assert.ok(dashboard.includes('data-view="feed-planner"'));
  assert.ok(source.includes('p.id="feedPlannerPage"'));
  assert.ok(source.includes('p.dataset.page="feed-planner"'));
  assert.ok(source.includes('host.append(p)'));
  assert.ok(!source.includes('data-feed-tab="workbook"'));
});

test("ingredient catalogue displays crude fibre and purchase form loads live catalogue pricing", () => {
  assert.ok(dashboard.includes("<th>Crude Fibre (%)</th>"));
  assert.ok(feedUI.includes('x.fibre==null?"—":fmt(x.fibre)'));
  assert.ok(feedUI.includes('value:firstIngredient?.currentPrice??""'));
  assert.ok(feedUI.includes('ingredientSelect?.addEventListener("change"'));
  assert.ok(feedUI.includes("priceInput.value=Number(selected.currentPrice||0)"));
});

test("supplier and purchase records expose edit and delete controls", () => {
  assert.ok(feedUI.includes("data-supplier-edit="));
  assert.ok(feedUI.includes("data-supplier-delete="));
  assert.ok(feedUI.includes("data-purchase-edit="));
  assert.ok(feedUI.includes("data-purchase-delete="));
  assert.ok(feedUI.includes("APP.updateSupplier(supplier.id,v)"));
  assert.ok(feedUI.includes("APP.updatePurchase(purchase.id,v)"));
  assert.ok(feedEngine.includes("updateSupplier: persistAfter(updateSupplier)"));
  assert.ok(feedEngine.includes("deleteSupplier: persistAfter(deleteSupplier)"));
  assert.ok(feedEngine.includes("updatePurchase: persistAfter(updatePurchase)"));
  assert.ok(feedEngine.includes("deletePurchase: persistAfter(deletePurchase)"));
});
test("formula editor displays stock shortages without blocking recipe saving", () => {
  assert.ok(feedUI.includes("function formulaStockMessage(items)"));
  assert.ok(feedUI.includes("formulaStockMessage(draftFormulaItems)"));
  assert.ok(feedUI.includes("formulaStockMessage(formula.items)"));
  assert.ok(dashboard.includes("Stock Availability"));
  assert.ok(dashboard.includes("id=\"formulaStockStatus\""));
  assert.ok(feedEngine.includes("if (rawStock(item.ingredientId) < item.quantity)"));
  assert.ok(feedEngine.includes("Only deduct ingredients after all stock checks pass."));
});

test("reference workbook and detailed reports are collapsed by default", () => {
  assert.ok(source.includes('<details class=\\\"bwi-details bwi-reference\\\">'));
  assert.ok(source.includes('<details class=\\\"bwi-details bwi-report-details\\\">'));
});


test("formula saving rejects ingredient quantities above available raw stock", () => {
  assert.ok(feedEngine.includes("function assertFormulaStockAvailable(items)"));
  assert.ok(feedEngine.includes("assertFormulaStockAvailable(calculated.items)"));
  assert.ok(feedEngine.includes("Cannot save this formula: insufficient ingredient stock."));
  assert.ok(feedUI.includes("requested>available+0.000001"));
});

test("feed transfers are limited to same-project batches and retain the original feed cost", () => {
  assert.ok(feedEngine.includes("function transferFeed(data)"));
  assert.ok(feedEngine.includes("function transferableAllocations()"));
  assert.ok(feedEngine.includes("type: \"transfer_out\""));
  assert.ok(feedEngine.includes("transferredOutCost"));
  assert.ok(feedEngine.includes("transferableAllocations,"));
  assert.ok(feedUI.includes("feedTransferHistoryBody"));
  assert.ok(dashboard.includes('data-feed-tab="transfers"'));
  assert.ok(dashboard.includes('id="createFeedTransferBtn"'));
  assert.ok(feedEngine.includes("AGRI_FEED_TRANSFER:"));
  assert.ok(cloudData.includes('startsWith("AGRI_FEED_TRANSFER:")'));
});

test("batch allocation always takes cost per kg from the generated formula", () => {
  assert.ok(feedEngine.includes("costPerKg: number(formula.costPerKg)"));
  assert.ok(!feedUI.includes('field("costPerKg","Cost per kg (UGX)"'));
  assert.ok(feedUI.includes("Generated formula cost:"));
});

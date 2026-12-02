import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../broiler-workbook-intelligence.js", import.meta.url), "utf8");
const engine = await readFile(new URL("../broiler-workbook-engine.js", import.meta.url), "utf8");
const feedEngine = await readFile(new URL("../broiler-feed.js", import.meta.url), "utf8");
const feedUI = await readFile(new URL("../broiler-feed-ui.js", import.meta.url), "utf8");

test("only relevant broiler planner dropdowns remain", () => {
  for (const id of ["bwiFlockSource", "bwiStage", "bwiModalFeedSource"]) {
    assert.ok(source.includes(id), "Missing dropdown " + id);
  }
  for (const removed of ["bwiWeek7Stage", "bwiIngredient", "bwiSellWeek", "bwiEggs"]) {
    assert.ok(!source.includes(removed), "Unnecessary control remains: " + removed);
  }
});

test("planner change handler routes the remaining controls in capture phase", () => {
  const start = source.indexOf('planner.addEventListener("change"');
  const end = source.indexOf('planner.addEventListener("click"', start);
  assert.ok(start >= 0 && end > start, "Planner change handler is not bound");
  const handler = source.slice(start, end);
  for (const id of ["bwiFlockSource", "bwiStage"]) {
    assert.ok(handler.includes('t.id==="' + id + '"'), "Dropdown " + id + " is not routed");
  }
  assert.ok(handler.includes("t.dataset.weekFormula"), "Weekly formula selection is not routed");
  assert.ok(handler.includes('[data-intake-day]'), "Daily intake inputs are not routed");
  assert.ok(handler.includes(",true);"), "Change listener must use capture phase");
});

test("formula, intake and bird-count controls are routed through the planner handler", () => {
  assert.ok(source.includes('[data-kg],[data-price],[data-intake-day],[data-days],[data-birds]'));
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

test("save, workbook import and actual-consumption actions are bound to the planner", () => {
  assert.ok(source.includes('planner.addEventListener("click"'));
  assert.ok(source.includes('target.closest("#bwiSave")'));
  assert.ok(source.includes('target.closest("#bwiImportIngredients")'));
  assert.ok(source.includes('target.closest("#bwiRecordConsumption")'));
  assert.ok(source.includes('importWorkbookIngredients(model.ingredients.map'));
  assert.ok(!source.includes('target.closest("#bwiUseFlock")'));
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
test("reference workbook and detailed reports are collapsed by default", () => {
  assert.ok(source.includes('<details class=\\\"bwi-details bwi-reference\\\">'));
  assert.ok(source.includes('<details class=\\\"bwi-details bwi-report-details\\\">'));
});

test("Daily Planner states its workbook coverage and keeps the pullet stage unassigned", () => {
  assert.ok(source.includes("first 49 days"));
  assert.ok(source.includes("Later days need actual farm records"));
  assert.ok(!source.includes("bwiWeek7Stage"));
});

test("daily feed log calculates feed cost and grams per live bird from saved allocations", () => {
  assert.ok(feedEngine.includes("const costPerKg = Number(formula.costPerKg)"));
  assert.ok(feedUI.includes("money(n(x.quantity)*n(allocation?.costPerKg))"));
  assert.ok(feedUI.includes("n(x.quantity)/birds*1000"));
  assert.ok(feedUI.includes('field("quantity","Feed actually eaten (kg)"'));
});
test("consumption entry only offers positive remaining allocations for the selected batch", () => {
  assert.ok(feedUI.includes("state.allocations.filter(item => item.batchId === batchSelect.value)"));
  assert.ok(feedUI.includes(".filter(row => row.remaining > 0)"));
  assert.ok(feedUI.includes("hasAvailableFeed"));
});

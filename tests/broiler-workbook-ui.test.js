import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source=await readFile(new URL("../broiler-workbook-intelligence.js",import.meta.url),"utf8");
const engine=await readFile(new URL("../broiler-workbook-engine.js",import.meta.url),"utf8");
const feedUI=await readFile(new URL("../broiler-feed-ui.js",import.meta.url),"utf8");
const dashboard=await readFile(new URL("../broiler-dashboard.html",import.meta.url),"utf8");
const dashboardJS=await readFile(new URL("../broiler-dashboard.js",import.meta.url),"utf8");
const feedEngine=await readFile(new URL("../broiler-feed.js",import.meta.url),"utf8");
const cloudData=await readFile(new URL("../cloud-data.js",import.meta.url),"utf8");

test("Daily Feed Planner contains no ingredient price simulation or benchmark formulation",()=>{
  assert.doesNotMatch(source,/Ingredient price simulation|bwiPrice|bwiSlider|simulateIngredientPrice|function sim\(/i);
  assert.doesNotMatch(source,/Starting stage formulation|bwiWeek7Stage|bwiIngredients|RAW_INGREDIENTS/);
  assert.ok(source.includes("Farmer-created feed formulas"));
  assert.ok(!engine.includes("const RAW_INGREDIENTS"));
  assert.ok(!engine.includes("simulateIngredientPrice"));
});

test("new planner model contains no default ingredient list, prices, intake or bird counts",()=>{
  assert.ok(engine.includes("ingredients:[]"));
  assert.ok(engine.includes("stages:[]"));
  assert.ok(engine.includes("Array(7).fill(null)"));
  assert.ok(engine.includes("planEndAgeDays:null"));
  assert.ok(!engine.includes("Array(7).fill(5000)"));
  assert.ok(!engine.includes("const INTAKE="));
});

test("legacy planner migration removes the built-in ingredients and unedited standard intake values",()=>{
  assert.ok(source.includes("function migrateSavedModel(saved)"));
  assert.ok(source.includes("merged.ingredients=[];merged.stages=[]"));
  assert.ok(source.includes("uneditedSeed||!values.length?Array(7).fill(null)"));
  assert.ok(source.includes("allDefault=oldBirds.length>0&&oldBirds.every(v=>Number(v)===5000)"));
  assert.ok(source.includes("farmFormulaId:prior.farmFormulaId||null"));
  assert.ok(source.includes("values[d]??null"));
});

test("daily feed inputs are blank and recorded in grams per bird per day",()=>{
  assert.ok(source.includes('placeholder=\\\"Enter grams\\\"'));
  assert.ok(source.includes('data-intake-day=\\\"'));
  assert.ok(source.includes("value==null?null:value/1000"));
  assert.ok(source.includes("dailyIntakesKgPerBird[dayNumber-1]"));
  assert.ok(source.includes("inputComplete"));
  assert.ok(source.includes("Awaiting complete daily intake and bird-count entries"));
});

test("manual bird counts and harvest targets require farmer input",()=>{
  assert.ok(source.includes('placeholder=\\\"Enter live birds\\\"'));
  assert.ok(source.includes('placeholder="Enter the farmer target age"'));
  assert.ok(!source.includes("bwiManualCurrentAge"));
  assert.ok(source.includes("model.planStartAgeDays=1;model.planEndAgeDays=targetAge"));
  assert.ok(source.includes("planning starts at Day 1"));
  assert.ok(source.includes("Enter the actual target harvest age in days"));
  assert.ok(source.includes('value==null?"":esc(value)'));
  assert.ok(!source.includes("Array(7).fill(5000)"));
});

test("automatic feed plan supports original batch age, placement, events and farmer target",()=>{
  assert.ok(source.includes("buildFlockScheduleFromBatch(model,batch,{startAtCurrentAge:true})"));
  assert.ok(engine.includes('const baseDate=String(batch.hatchDate||batch.placementDate||"")'));
  assert.ok(!engine.includes("if(!baseDate)throw new Error"));
  assert.ok(!engine.includes("batch.targetAgeConfirmed!==true"));
  assert.ok(engine.includes("nextModel.planStartAgeDays=planStartAgeDays"));
  assert.ok(dashboard.includes('name="hatchDate"'));
  assert.ok(dashboard.includes('id="targetAgeDays"'));
  assert.match(dashboard,/name="targetAgeDays"[\s\S]{0,200}required/);
  assert.ok(dashboardJS.includes("if (!values.hatchDate && !editingBatchId)"));
  assert.ok(dashboardJS.includes("targetAgeDays = Number(values.targetAgeDays)"));
  assert.ok(dashboardJS.includes("batch.targetAgeConfirmed = true"));
  assert.ok(dashboardJS.includes("field.value = derivedTargetAge ? String(targetAgeFromSavedDate) : values[name] ?? \"\";"));
  assert.ok(!dashboardJS.includes("editBatch.targetAgeConfirmed !== true"));
});

test("lifecycle stage uses the farmer's formula assigned to the current flock-age week",()=>{
  assert.ok(dashboardJS.includes("function lifecycleStage(age, batch = null)"));
  assert.ok(dashboardJS.includes("Math.floor((age - 1) / 7)"));
  assert.ok(dashboardJS.includes("model?.weeklySchedule?.[weekIndex]?.farmFormulaId"));
  assert.ok(dashboardJS.includes("formula.stage || formula.name"));
  assert.ok(dashboardJS.includes("fratel:workbook-model-ready"));
});

test("planner only assigns active farmer-created formulas from the feed catalogue",()=>{
  assert.ok(source.includes("function farmFormulas()"));
  assert.ok(source.includes("window.AgriPredictFeed?.state?.formulas"));
  assert.ok(source.includes("Select a farmer-created formula"));
  assert.ok(source.includes("data-week-formula"));
  assert.ok(source.includes("result=E.calculate(calculationModel,{...options,farmFormulas:farmFormulas()})"));
  assert.ok(source.includes('document.querySelector("[data-feed-tab=\'formulation\']")?.click()'));
});

test("missing inputs are displayed as unavailable rather than zero cost or zero feed",()=>{
  assert.ok(source.includes("Awaiting daily data"));
  assert.ok(source.includes("Not available"));
  assert.ok(source.includes("result.totals.feedCostComplete"));
  assert.ok(engine.includes("has missing daily intake or live-bird data"));
  assert.ok(engine.includes("totalFeedKg:inputComplete?knownFeedKg:null") || engine.includes("feedKg:allInputsComplete?sum(activeWeeks.map(week=>week.totalFeedKg)):null"));
  assert.ok(engine.includes("feedCost:feedCostComplete?knownFeedCost:null"));
});

test("feeding schedule ends at the farmer's target harvest age, including a partial final week",()=>{
  assert.ok(engine.includes("const activeEnd=endAge==null?firstAgeDay-1:Math.min(lastAgeDay,endAge)"));
  assert.ok(engine.includes("planEndAgeDays=targetAge"));
  assert.ok(source.includes("ensureWeeks(Math.ceil(targetAge/7))"));
  assert.ok(!source.includes("Only that week’s seven daily entries are shown"));
});

test("Feed Management no longer inserts a default 3 kg per bird or 28-day target",()=>{
  assert.ok(!feedEngine.includes("defaultFeedPerBirdKg"));
  assert.ok(!feedEngine.includes("defaultProductionDays"));
  assert.ok(!feedUI.includes("targetFeedPerBird:3"));
  assert.ok(feedUI.includes("Not available — enter daily intake in Daily Feed Planner"));
  assert.ok(feedEngine.includes("projectedFeedRequirement: null"));
});

test("Predictions retains its editable age-based feed budget and current price per kg",()=>{
  assert.ok(dashboard.includes('id="feedStandardStarter"'));
  assert.ok(dashboard.includes('id="feedStandardGrower"'));
  assert.ok(dashboard.includes('id="feedStandardFinisher"'));
  assert.ok(dashboard.includes('id="feedPriceAssumption"'));
  assert.match(dashboard,/<input[^>]*type="number"[^>]*id="feedPriceAssumption"/);
  assert.doesNotMatch(dashboard,/<input[^>]*id="feedPriceAssumption"[^>]*(?:readonly|disabled)/i);
  assert.ok(dashboardJS.includes("feedStandardDefaults"));
  assert.ok(dashboardJS.includes("dailyFeedStandard"));
  assert.ok(dashboardJS.includes("function currentFeedPriceForBatches(batches)"));
  assert.ok(dashboardJS.includes("latestFeedPrice(batch)"));
  assert.ok(dashboardJS.includes("resolveFeedBudgetPrice(batches)"));
  assert.ok(dashboardJS.includes('field.dataset.userEdited!=="true"'));
  assert.ok(dashboardJS.includes('feedPriceField.dataset.userEdited="true"'));
  assert.ok(dashboardJS.includes("const feedEstimate = estimateBatchFeed(batch"));
});

test("Daily Feed Planner remains a standalone workspace linked to Feed Management formulas",()=>{
  assert.ok(dashboard.includes('data-view="feed-planner"'));
  assert.ok(source.includes('page.id="feedPlannerPage"'));
  assert.ok(source.includes('page.dataset.page="feed-planner"'));
  assert.ok(source.includes("host.append(page)"));
  assert.ok(!source.includes('data-feed-tab="workbook"'));
});

test("ingredient catalogue continues to show farmer-registered ingredients and crude fibre",()=>{
  assert.ok(feedUI.includes("state.ingredients.filter(x=>x.active)"));
  assert.ok(feedUI.includes('x.fibre==null?"—":fmt(x.fibre)'));
  assert.ok(feedUI.includes("function renderFormulaIngredientLibrary()"));
  assert.ok(feedUI.includes("No registered ingredients match this search."));
  assert.ok(dashboard.includes("<th>Crude Fibre (%)</th>"));
});

test("supplier and purchase records retain their edit and delete controls",()=>{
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

test("formula editor continues to display stock shortages and prevent over-allocation",()=>{
  assert.ok(feedUI.includes("function formulaStockMessage(items)"));
  assert.ok(feedUI.includes("formulaStockMessage(draftFormulaItems)"));
  assert.ok(feedUI.includes("formulaStockMessage(formula.items)"));
  assert.ok(dashboard.includes("Stock Availability"));
  assert.ok(dashboard.includes('id="formulaStockStatus"'));
  assert.ok(feedEngine.includes("function assertFormulaStockAvailable(items)"));
  assert.ok(feedEngine.includes("assertFormulaStockAvailable(calculated.items)"));
});

test("planner save persists the farmer-entered plan to the authenticated farm account",()=>{
  assert.ok(source.includes("window.FratelCloud.saveBroilerWorkbookModel(model,E.MODEL_VERSION)"));
  assert.ok(source.includes("Farmer-entered feeding plan saved to your farm account."));
  assert.ok(source.includes("loadBroilerWorkbookModel()"));
});


test("saved target harvest dates are reloaded from cloud and used by predictions",()=>{
  assert.ok(cloudData.includes("targetMarketDate: saved.targetMarketDate || saved.target_market_date || row.target_market_date || null"));
  assert.ok(dashboardJS.includes("function savedHarvestDate(batch)"));
  assert.ok(dashboardJS.includes("function targetHarvestDate(batch, targetAge)"));
  assert.ok(dashboardJS.includes("const targetDate = targetHarvestDate(batch, stats.targetAge)"));
  assert.ok(dashboardJS.includes("Uses the target harvest date already saved for this batch."));
  assert.ok(dashboardJS.includes("const remainingDays = savedDate"));
});

test("broiler dashboard uses saved placement date when an older batch has no hatch date",()=>{
  assert.ok(dashboardJS.includes("function flockDateBasis(batch)"));
  assert.ok(dashboardJS.includes('return { date: placementDate, kind: "placement" }'));
  assert.ok(dashboardJS.includes("const basis = flockDateBasis(batch)"));
  assert.ok(dashboardJS.includes("batch.hatchDate = isoDate(batch.hatchDate)"));
  assert.ok(dashboardJS.includes("batch.placementDate = isoDate(batch.placementDate)"));
  assert.ok(dashboard.includes("placement date is used as a labelled fallback"));
  assert.ok(!dashboard.includes('name="hatchDate"\n                required'));
});

test("Growth is registered as its own navigable page", () => {
  assert.match(dashboard, /<section class="app-page" id="growthPage" data-page="growth">/);
  assert.match(dashboardJS, /if \(view === "growth"\) renderGrowth\(\)/);
  assert.equal((dashboard.match(/data-page="growth"/g) || []).length, 1);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const feedUI=await readFile(new URL("../broiler-feed-ui.js",import.meta.url),"utf8");
const feedEngine=await readFile(new URL("../broiler-feed.js",import.meta.url),"utf8");
const dashboard=await readFile(new URL("../broiler-dashboard.html",import.meta.url),"utf8");
const dashboardJS=await readFile(new URL("../broiler-dashboard.js",import.meta.url),"utf8");
const cloudData=await readFile(new URL("../cloud-data.js",import.meta.url),"utf8");
const dashboardCSS=await readFile(new URL("../broiler-display-quality.css",import.meta.url),"utf8");
const projectCalculator=await readFile(new URL("../broiler-project-calculator.js",import.meta.url),"utf8");
const pdfUtility=await readFile(new URL("../broiler-pdf.js",import.meta.url),"utf8");

test("Variables has quick-entry controls, day-to-day keyboard navigation and prominent intake fields",()=>{
  assert.match(dashboard,/id="openFeedIntakeStagesBtn"/);
  assert.match(dashboard,/feed-intake-entry-tip/);
  assert.match(dashboard,/then press <kbd>Enter<\/kbd> to move to the next day/);
  assert.match(dashboardJS,/\$\("#openFeedIntakeStagesBtn"\)\?\.addEventListener\("click"/);
  assert.match(dashboardJS,/event\.key!=="Enter"/);
  assert.match(dashboardJS,/const targetDay=day\+\(event\.shiftKey\?-1:1\)/);
  assert.match(dashboardJS,/if\(stage\)stage\.open=true/);
  assert.match(dashboardJS,/target\.scrollIntoView\(\{block:"nearest",inline:"nearest"\}\)/);
  assert.match(dashboardCSS,/width: 150px/);
  assert.match(dashboardCSS,/min-height: 46px/);
});

test("Variables intake cloud saves do not rebuild the active grid or reset its scroll position",()=>{
  assert.match(dashboardJS,/function saveData\(options = \{\}\)/);
  assert.match(dashboardJS,/if \(!options\.skipUpdateEvent\) \{/);
  assert.match(dashboardJS,/await saveData\(\{skipUpdateEvent:true\}\)/);
  assert.match(dashboardJS,/document\.dispatchEvent\(new CustomEvent\("agripredict:broiler-data-updated"\)\)/);
});

test("the standalone Feed Planner is removed from the Broiler dashboard",()=>{
  assert.doesNotMatch(dashboard,/data-view="feed-planner"|Feed Planner|feedPlannerPage/);
  assert.doesNotMatch(dashboard,/broiler-workbook-engine\.js|broiler-workbook-intelligence\.js/);
  assert.match(dashboard,/broiler-workbook-intelligence\.css/);
  assert.doesNotMatch(dashboardJS,/feed-planner|FratelBroilerWorkbookUI/);
});

test("Variables provides an empty editable 50-day intake profile in four stages",()=>{
  assert.doesNotMatch(dashboardJS,/DEFAULT_DAILY_FEED_INTAKE_KG_PER_BIRD/);
  assert.match(dashboardJS,/Math\.max\(50,targetAge,saved\.length\)/);
  assert.match(dashboardJS,/endDay:null,rangeLabel:"Day 22 onward"/);
  assert.match(dashboardJS,/name:"Brooding",startDay:1,endDay:7/);
  assert.match(dashboardJS,/name:"Starter",startDay:8,endDay:14/);
  assert.match(dashboardJS,/name:"Grower",startDay:15,endDay:21/);
  assert.match(dashboardJS,/name:"Finisher",startDay:22,endDay:null/);
  assert.match(dashboard,/Daily feed intake variables/);
  assert.match(dashboard,/id="feedIntakeStages"/);
  assert.match(dashboard,/Clear intake values/);
});

test("production list exposes edit and confirmed delete with stock-safe ledger reversal",()=>{
  assert.match(feedUI,/data-production-edit=/);
  assert.match(feedUI,/data-production-delete=/);
  assert.match(feedUI,/APP\.updateProduction\(record\.id,values\)/);
  assert.match(feedUI,/await APP\.deleteProduction\(record\.id\)/);
  assert.match(feedEngine,/updateProduction: persistAfter\(updateProduction\)/);
  assert.match(feedEngine,/deleteProduction: persistAfter\(deleteProduction\)/);
  assert.match(feedEngine,/finished feed has already been allocated or used/);
  assert.match(feedEngine,/type==="production_use"/);
});

test("the intake curve is editable, saved per batch and has an explicit clear action",()=>{
  assert.match(dashboard,/id="saveFeedIntakeProfileBtn"/);
  assert.match(dashboard,/id="resetFeedIntakeProfileBtn"/);
  assert.match(dashboardJS,/data-feed-intake-day=/);
  assert.match(dashboardJS,/batch\.dailyFeedIntakeKgPerBird=profile/);
  assert.match(dashboardJS,/await saveData\(\)/);
  assert.match(dashboardJS,/function feedIntakeProfile\(batch\)/);
});

test("future requirement is summed day by day from intake per bird and live birds",()=>{
  assert.match(dashboardJS,/function birdCountOnDate\(batch, date\)/);
  assert.match(dashboardJS,/function estimateBatchFeed\(batch, days\)/);
  assert.match(dashboardJS,/const intake=profile\[age-1\]/);
  assert.match(dashboardJS,/const dailyRequirementKg=birds\*intake/);
  assert.match(dashboardJS,/const stage=feedStageForAge\(age\)/);
  assert.match(dashboardJS,/missingDays\.push\(age\)/);
  assert.match(dashboardJS,/stats\.remainingDays/);
  assert.doesNotMatch(dashboardJS,/feedStandardDefaults|dailyFeedStandard|forecastScope|farmFeedForecastPeriod/);
});

test("Variables derives daily flock requirement from live birds and refreshes gram conversions",()=>{
  assert.match(dashboardJS,/const liveBirds=birdCountOnDate\(batch,today\(\)\)/);
  assert.match(dashboardJS,/const grams=intake==null\?null:intake\*1000/);
  assert.match(dashboardJS,/const flockDailyKg=intake==null\?null:intake\*liveBirds/);
  assert.match(dashboardJS,/data-feed-intake-grams=/);
  assert.match(dashboardJS,/data-feed-intake-flock-kg=/);
  assert.match(dashboardJS,/gramsCell\.textContent=Number\.isFinite\(intake\)/);
  assert.match(dashboardJS,/flockCell\.textContent=flockDailyKg==null\?"—":formatNumber\(flockDailyKg\)\+" kg"/);
  assert.match(dashboardJS,/dailyCostCell\.textContent=raw===""\?"—":dailyCost==null\?"Not available":money\(dailyCost\)/);
  assert.match(dashboardJS,/Cost per day \(UGX\)/);
  assert.match(dashboardJS,/data-feed-intake-daily-cost=/);
  assert.match(dashboardJS,/flockDailyKg\*costPerKg/);
  assert.match(dashboardJS,/Live birds \(automatic\)/);
  assert.match(dashboardJS,/Daily feed for live flock \(kg\)/);
});

test("Feed Management forecast and scenarios reuse the same batch intake curve",()=>{
  assert.match(dashboardJS,/getFeedForecast: \(batchId, days\)/);
  assert.match(dashboardJS,/projectedFeedRequirement: estimate\.projected/);
  assert.match(feedEngine,/getFeedForecast\?\.\(batchId, Number\(daysAhead\)\)/);
  assert.match(feedUI,/APP\.forecastBatch\(batchId,requestedDays\)/);
  assert.match(feedUI,/baseline\.projectedFeedRequirement/);
  assert.doesNotMatch(dashboard,/id="forecastDailyConsumption"|id="forecastBirds"/);
  assert.doesNotMatch(feedUI,/forecastDailyConsumption|forecastBirds/);
});

test("feed requirements stop at the saved target and missing intake is not silently replaced",()=>{
  assert.match(dashboardJS,/Math\.min\(Math\.max\(0,Math\.floor\(Number\(days\)\|\|0\)\),stats\.remainingDays\)/);
  assert.match(dashboardJS,/projected:missingDays\.length\?null:projected/);
  assert.match(feedEngine,/Missing intake values are not estimated/);
});

test("Feed Management does not invent a 3 kg per bird default or 28-day production cycle",()=>{
  assert.ok(!feedEngine.includes("defaultFeedPerBirdKg"));
  assert.ok(!feedEngine.includes("defaultProductionDays"));
  assert.ok(feedUI.includes("Not available — complete intake profile in Variables"));
  assert.ok(feedEngine.includes("projectedFeedRequirement: complete ? requirement : null"));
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

test("harvest date is calculated from target age with no separately saved date override",()=>{
  assert.ok(dashboardJS.includes("function targetHarvestDate(batch, targetAge)"));
  assert.ok(dashboardJS.includes("delete batch.targetMarketDate"));
  assert.ok(!dashboardJS.includes("batch.targetMarketDate ="));
  assert.ok(dashboardJS.includes("const remainingDays = age != null && targetAge != null"));
  assert.ok(dashboard.includes('id="calculatedTargetHarvestDate"'));
});

test("batch age uses initial age at placement and calculates hatch date automatically",()=>{
  assert.ok(dashboardJS.includes("function flockDateBasis(batch)"));
  assert.ok(dashboardJS.includes("initialAgeDays, ageConfirmed: true"));
  assert.ok(dashboardJS.includes("function ageOf(batch)"));
  assert.ok(dashboardJS.includes("ageAtBasis + elapsedDays"));
  assert.ok(dashboardJS.includes("batch.hatchDate = addDaysToISODate(values.placementDate, 1 - initialAgeDays)"));
  assert.ok(dashboard.includes('name="initialAgeDays"'));
  assert.ok(dashboard.includes('id="calculatedHatchDate"'));
  assert.ok(dashboard.includes('name="placementDate"'));
  assert.ok(!dashboard.includes('name="hatchDate"'));
});

test("Growth, Predictions and Forecasting Intelligence pages are removed while Overview growth history remains",()=>{
  for (const view of ["growth","predictions","forecasting"]) {
    assert.doesNotMatch(dashboard,new RegExp('data-view="' + view + '"'));
    assert.doesNotMatch(dashboard,new RegExp('data-page="' + view + '"'));
  }
  assert.doesNotMatch(dashboard,/Growth &amp; Progress|Forecasting Intelligence|<h1>Predictions<\/h1>/);
  assert.doesNotMatch(dashboard,/agri-forecast-intelligence\.js/);
  assert.doesNotMatch(dashboardJS,/renderGrowth\(\)|renderPredictions/);
  assert.match(dashboard,/id="growthChart"/);
  assert.match(dashboardJS,/function renderGrowthChart\(\)/);
});

test("Price Management is removed while feed ingredient prices and formula costing remain",()=>{
  assert.doesNotMatch(dashboard,/data-view="prices"|data-page="prices"|Price Management/);
  assert.doesNotMatch(dashboardJS,/renderPrices|renderLivePriceSimulation|renderExpenseAllocation/);
  assert.match(dashboard,/id="feedStageFormulaCosts"/);
  assert.match(dashboardJS,/function formulaCostPerKg\(formula\)/);
  assert.match(feedEngine,/function updateIngredient/);
});
test("harvest-date preview refreshes for both typed edits and native date-picker changes",()=>{
  assert.match(dashboardJS,/batchSetupForm\.addEventListener\("input", refreshDatePreview\)/);
  assert.match(dashboardJS,/batchSetupForm\.addEventListener\("change", refreshDatePreview\)/);
  assert.match(dashboardJS,/updateCalculatedHatchDatePreview\(\);\s*\n\s*try \{/);
  assert.match(dashboard,/Calculated harvest date:<\/strong> <span id="calculatedTargetHarvestDate"/);
});


test("Overview shows remaining feed cost from the saved daily intake curve and stage formula costs",()=>{
  assert.match(dashboard,/id="remainingFeedCost"/);
  assert.match(dashboard,/id="remainingFeedCostNote"/);
  assert.match(dashboardJS,/getFarmSnapshot\?\.\(batch\.id\)/);
  assert.match(dashboardJS,/remainingFeedCostNode\.textContent = feedSnapshot\?\.remainingFeedCost == null/);
  assert.match(dashboardJS,/estimateBatchFeedRange\(batch, requestedDays, true, true\)/);
  assert.match(dashboardJS,/consumedFeedKg=offset===0\?todayFeedConsumed:0/);
});

test("all Broiler Management reports download PDFs while explicit CSV exports remain available",()=>{
  assert.match(dashboard,/html2pdf\.bundle\.min\.js/);
  assert.match(dashboard,/broiler-pdf\.js/);
  assert.ok(dashboard.indexOf("html2pdf.bundle.min.js") < dashboard.indexOf("broiler-pdf.js"));
  assert.ok(dashboard.indexOf("broiler-pdf.js") < dashboard.indexOf("broiler-dashboard.js"));
  assert.equal((dashboard.match(/data-report="/g)||[]).length,4);
  assert.equal((dashboard.match(/data-feed-report="/g)||[]).length,6);
  assert.match(dashboard,/id="printReportBtn">\s*Download PDF/);
  assert.match(dashboard,/id="pcPrintBtn">Download PDF/);
  assert.doesNotMatch(dashboardJS,/window\.print|window\.open\(["']/, "Broiler batch reports must not open the print dialog");
  assert.match(dashboardJS,/pdf\.downloadTable\(/);
  assert.match(feedUI,/pdf\.downloadTable\(/);
  assert.doesNotMatch(feedUI,/agripredict_feed_\$\{type\}_report\.csv|text\/csv/);
  assert.doesNotMatch(projectCalculator,/window\.print/);
  assert.match(projectCalculator,/pdf\.downloadElement\(/);
  assert.match(pdfUtility,/window\.html2pdf\(\)\.set\(options\)\.from\(stage\)\.save\(\)/);
  assert.match(pdfUtility,/function createStage\(/);
  assert.match(dashboard,/id="exportCsvBtn"/);
  assert.match(dashboard,/id="capexExportCsvBtn"/);
  assert.match(dashboardJS,/downloadCSV\(\s*reportRows\("activities"\)/);
});

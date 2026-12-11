import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const dashboard = await readFile(new URL("../broiler-dashboard.js", import.meta.url), "utf8");
const cloudData = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
const dashboardJS = dashboard;
const feedUI = await readFile(new URL("../broiler-feed-ui.js", import.meta.url), "utf8");
const feedEngine = await readFile(new URL("../broiler-feed.js", import.meta.url), "utf8");
const html = await readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8");

test("feed inventory shows raw, finished and combined stock values", () => {
  assert.match(feedUI, /function rawInventoryUnitCost\(ingredient\)/);
  assert.match(feedUI, /function finishedInventoryUnitCost\(formula\)/);
  assert.match(feedUI, /rawInventoryValue \+ finishedInventoryValue/);
  assert.match(html, /id="feedRawInventoryValue"/);
  assert.match(html, /id="feedFinishedInventoryValue"/);
  assert.match(html, /id="feedTotalInventoryValue"/);
});

test("finished-feed valuation uses recorded production cost before current formula cost", () => {
  assert.match(feedUI, /p\.productionCost/);
  assert.match(feedUI, /productionCost \/ produced/);
  assert.match(feedUI, /return Math\.max\(0, n\(formula\.costPerKg\)\)/);
});

test("price simulation uses active formula costs for each intake stage", () => {
  assert.match(dashboard, /priceSimulationChange.*addEventListener\("input", renderLivePriceSimulation\)/);
  assert.doesNotMatch(dashboard, /feedPriceAssumption/);
  assert.match(dashboard, /function formulaForIntakeStage\(stageId\)/);
  assert.match(dashboard, /function estimateStageFeedCost\(dailyRows\)/);
  assert.match(dashboard, /function formulaCostPerKg\(formula\)/);
  assert.match(dashboard, /byStage:Object\.values\(byStage\)/);
  assert.match(dashboard, /const lineCost=feedKg\*\(costPerKg\?\?0\)/);
  assert.match(dashboard, /Number\(formula\?\.costPerKg\)/);
  assert.match(dashboard, /agripredict:feed-data-updated/);
  assert.match(dashboard, /function estimateBatchFeed\(batch, days\)/);
  assert.match(dashboard, /function estimateBatchFeedFromToday\(batch, days\)/);
});

test("growth progress is based on the latest valid measured weight against target weight", () => {
  assert.match(dashboard, /growthWeightProgressBar/);
  assert.match(dashboard, /growthWeightProgressValue/);
  assert.match(dashboard, /averageWeight\) > 0/);
  assert.match(html, /id="growthWeightProgressNote"/);
});

test("initial-weight growth rate uses elapsed days to the actual measurement date", () => {
  assert.match(dashboard, /measurementDay - placementDay/);
});

test("Variables shows four formula-derived cost-per-kg values instead of one manual price", () => {
  assert.match(html, /id="feedStageFormulaCosts"/);
  assert.match(html, /id="predictedFeedCost"/);
  assert.match(html, /Feed cost required to reach harvest/);
  assert.match(html, /option value="brooding"/);
  assert.doesNotMatch(html, /id="feedPriceAssumption"/);
  assert.match(dashboard, /function formulaForIntakeStage\(stageId\)/);
  assert.ok(dashboard.includes("const stageOf=formula=>["));
  assert.ok(dashboard.includes("formula.feedingStage,formula.stageName"));
  assert.match(dashboard, /<th>Formula size<\/th>/);
  assert.match(dashboard, /<th>Total formula cost \(UGX\)<\/th>/);
  assert.match(dashboard, /<th>Cost per kg \(UGX\/kg\)<\/th>/);
  assert.match(dashboard, /Number\(formula\?\.costPerKg\)/);
});


test("legacy pre-starter formulas map to Brooding and remain editable", () => {
  assert.ok(dashboard.includes('if(["prestarter","pre-starter","broiler-brooding"].includes(stage))return "brooding";'));
  assert.match(feedUI, /savedStage==="pre-starter"\|\|savedStage==="prestarter"\?"brooding":formula\.stage\|\|""/);
});

test("feed-cost calculations use the supplied daily intake curve instead of stage-average assumptions", () => {
  assert.match(dashboard, /name:"Brooding",startDay:1,endDay:7/);
  assert.match(dashboard, /name:"Starter",startDay:8,endDay:14/);
  assert.match(dashboard, /name:"Grower",startDay:15,endDay:21/);
  assert.match(dashboard, /name:"Finisher",startDay:22,endDay:null/);
  assert.match(dashboard, /rangeLabel:"Days 1–7"/);
  assert.match(dashboard, /rangeLabel:"Days 8–14"/);
  assert.match(dashboard, /rangeLabel:"Days 15–21"/);
  assert.match(dashboard, /rangeLabel:"Day 22 onward"/);
  assert.ok(dashboard.includes('if(["prestarter","pre-starter","broiler-brooding"].includes(stage))return "brooding";'));
  assert.match(dashboard, /const intake=profile\[age-1\]/);
  assert.match(dashboard, /const dailyRequirementKg=birds\*intake/);
  assert.match(dashboard, /const stage=feedStageForAge\(age\)/);
  assert.match(dashboard, /function feedStageForAge\(age\)/);
  assert.match(dashboard, /stage\.endDay==null\|\|flockAge<=stage\.endDay/);
  assert.match(dashboard, /const alive = birdCountOnDate\(batch, today\(\)\)/);
  assert.match(dashboard, /const currentLiveBirds=birdCountOnDate\(batch,today\(\)\)/);
  assert.match(dashboard, /grossSales = currentLiveBirds \* expectedPrice/);
  assert.doesNotMatch(dashboard, /feedStandardDefaults|dailyFeedStandard|editable Starter, Grower and Finisher planning standards/);
  assert.match(dashboard, /Farmer's target average weight/);
  assert.match(html, /id="predictedHarvestNote"/);
  assert.match(html, /id="predictedFeedNote"/);
});


test("50-day intake profile starts empty and uses only farmer-entered values", () => {
  assert.doesNotMatch(dashboard, /DEFAULT_DAILY_FEED_INTAKE_KG_PER_BIRD/);
  assert.match(dashboard, /Math\.max\(50,targetAge,saved\.length\)/);
  assert.match(dashboard, /endDay:null,rangeLabel:"Day 22 onward"/);
  assert.match(dashboard, /value==null\|\|value===""\)return null/);
  assert.match(dashboard, /name:"Brooding",startDay:1,endDay:7/);
  assert.match(dashboard, /name:"Starter",startDay:8,endDay:14/);
  assert.match(dashboard, /name:"Grower",startDay:15,endDay:21/);
  assert.match(dashboard, /name:"Finisher",startDay:22,endDay:null/);
});

test("daily intake edits are batch-specific, saved, and forecast for each future bird-day", () => {
  assert.match(html, /id="feedIntakeStages"/);
  assert.match(html, /id="saveFeedIntakeProfileBtn"/);
  assert.match(html, /id="resetFeedIntakeProfileBtn"/);
  assert.match(dashboard, /data-feed-intake-day=/);
  assert.match(dashboard, /batch\.dailyFeedIntakeKgPerBird=profile/);
  assert.match(dashboard, /await saveData\(\)/);
  assert.match(dashboard, /function birdCountOnDate\(batch, date\)/);
  assert.match(dashboard, /const alive = birdCountOnDate\(batch, today\(\)\)/);
  assert.match(dashboard, /serial>targetSerial/);
  assert.match(dashboard, /direction=String\(record.direction\|\|""\)\.trim\(\)\.toLowerCase\(\)/);
  assert.match(dashboard, /getFeedForecast: \(batchId, days\)/);
  assert.match(dashboard, /function estimateBatchFeed\(batch, days\)/);
  assert.match(dashboard, /missingDays.push\(age\)/);
  assert.match(dashboard, /Math\.min\(Math\.max\(0,Math\.floor\(Number\(days\)\|\|0\)\),stats\.remainingDays\)/);
});

test("daily intake auto-save scans the full input list before reaching Supabase", () => {
  assert.match(dashboard, /return Array\.from\(document\.querySelectorAll\("\[data-feed-intake-day\]"\)\)\.find\(input=>/);
  assert.doesNotMatch(dashboard, /return \$\("\[data-feed-intake-day\]"\)\.find\(input=>/);
  assert.match(dashboard, /Cloud save failed:/);
});

test("daily intake curve is written to and restored from Supabase batch metadata", () => {
  assert.match(cloudData, /appBatch: batch/);
  assert.match(cloudData, /dailyFeedIntakeKgPerBird: Array\.isArray\(saved\.dailyFeedIntakeKgPerBird\)/);
  assert.match(cloudData, /\.select\("id,metadata"\)/);
  assert.match(cloudData, /JSON\.stringify\(persistedIntake\) !== JSON\.stringify\(batch\.dailyFeedIntakeKgPerBird\)/);
});

test("daily intake values auto-save and incomplete curves can be saved without inventing missing days", () => {
  assert.match(dashboard, /function invalidFeedIntakeInput\(\)/);
  assert.match(dashboard, /function persistFeedIntakeProfile\(automatic=false\)/);
  assert.match(dashboard, /if\(raw===""\)return false/);
  assert.match(dashboard, /batch\.dailyFeedIntakeKgPerBird=feedIntakeProfile\(batch\)/);
  assert.match(dashboard, /feedIntakeAutoSaveTimer=setTimeout\(\(\)=>\{void persistFeedIntakeProfile\(true\);\},900\)/);
  assert.match(dashboard, /scheduleFeedIntakeAutoSave\(\)/);
  assert.doesNotMatch(dashboard, /const invalid=profile\.findIndex\(value=>!Number\.isFinite\(value\)\|\|value<=0\)/);
  assert.match(dashboard, /blank days stay unfilled/);
});

test("Variables uses the live batch bird count and recalculates grams and flock feed as intake changes", () => {
  assert.match(dashboard, /const liveBirds=birdCountOnDate\(batch,today\(\)\)/);
  assert.match(html, /id="feedIntakeLiveBirds"/);
  assert.match(dashboard, /const grams=intake==null\?null:intake\*1000/);
  assert.match(dashboard, /const flockDailyKg=intake==null\?null:intake\*liveBirds/);
  assert.match(dashboard, /data-feed-intake-grams=/);
  assert.match(dashboard, /data-feed-intake-flock-kg=/);
  assert.match(dashboard, /gramsCell\.textContent=Number\.isFinite\(intake\)/);
  assert.match(dashboard, /flockCell\.textContent=flockDailyKg==null\?"—":formatNumber\(flockDailyKg\)\+" kg"/);
  assert.match(dashboard, /Live birds \(automatic\)/);
  assert.match(dashboard, /Daily feed for live flock \(kg\)/);
  assert.match(dashboard, /Cost per day \(UGX\)/);
  assert.match(dashboard, /data-feed-intake-daily-cost=/);
  assert.match(dashboard, /const dailyCost=flockDailyKg==null\|\|costPerKg==null\?null:flockDailyKg\*costPerKg/);
  assert.match(dashboard, /dailyCostCell\.textContent=raw===""\?"—":dailyCost==null\?"Not available":money\(dailyCost\)/);
  assert.doesNotMatch(html, /3-day feed for 1,000 birds/);
});

test("Feed Management reuses the same Variables intake curve and no longer asks for a second daily rate", () => {
  assert.match(dashboard, /getFeedForecast: \(batchId, days\)/);
  assert.match(dashboard, /projectedFeedRequirement: estimate\.projected/);
  assert.match(feedUI, /APP\.forecastBatch\(batchId,requestedDays\)/);
  assert.match(feedUI, /baseline\.projectedFeedRequirement/);
  assert.doesNotMatch(html, /id="forecastDailyConsumption"/);
  assert.doesNotMatch(html, /id="forecastBirds"/);
  assert.match(feedEngine, /getFeedForecast\?\.\(batchId, Number\(daysAhead\)\)/);
});

test("Variables and the investment planner use the saved batch start date without a second date entry", () => {
  assert.match(html, /id="initialAgeDays"/);
  assert.match(html, /id="calculatedHatchDate"/);
  assert.match(html, /id="placementDate"/);
  assert.doesNotMatch(html, /name="hatchDate"/);
  assert.match(html, /id="feedIntakeStartDate"/);
  assert.match(html, /id="feedIntakeInitialAge"/);
  assert.match(html, /id="feedIntakeStartDateSource"/);
  assert.match(html, /id="feedIntakeCurrentAge"/);
  assert.doesNotMatch(html, /predictionHatchDateRecovery|predictionHatchDateInput|savePredictionHatchDateBtn/);
  assert.match(dashboard, /function flockDateBasis\(batch\)/);
  assert.match(dashboard, /initialAgeDays, ageConfirmed: true/);
  assert.match(dashboard, /batch\.initialAgeDays = initialAgeDays/);
  assert.match(dashboard, /batch\.hatchDate = addDaysToISODate\(values\.placementDate, 1 - initialAgeDays\)/);
});

test("Overview lifecycle bar displays the original brooding, starter, grower and finisher age bands", () => {
  assert.match(html, /id="lifecycleStages"/);
  assert.match(html, /Brooding[\s\S]*Days 1–7/);
  assert.match(html, /Starter[\s\S]*Days 8–14/);
  assert.match(html, /Grower[\s\S]*Days 15–21/);
  assert.match(html, /Finisher[\s\S]*Day 22 onward/);
  assert.match(html, /Harvest[\s\S]*At target age/);
  assert.match(dashboard, /activeLifecycleBand/);
  assert.match(dashboard, /classList\.toggle\("is-current", isCurrent\)/);
});

test("Overview calculates harvest date from placement date, initial age and target age", () => {
  assert.match(dashboard, /function targetHarvestDate\(batch, targetAge\)/);
  assert.match(dashboard, /addDaysToISODate\(basis\.date, age - basis\.initialAgeDays\)/);
  assert.match(dashboard, /const remainingDays = age != null && targetAge != null/);
  assert.match(dashboard, /delete batch\.targetMarketDate/);
  assert.doesNotMatch(dashboard, /batch\.targetMarketDate\s*=/);
  assert.match(html, /id="calculatedTargetHarvestDate"/);
  assert.ok(html.includes('id="predictedHarvestDate"'));
});

test("Predictions uses existing batch setup values before daily records exist", () => {
  assert.match(dashboard, /batch\.initialBirds/);
  assert.match(dashboard, /batch\.hatchDate/);
  assert.match(dashboard, /batch\.placementDate/);
  assert.match(dashboard, /batch\.targetAgeDays|stats\.targetAge/);
  assert.match(dashboard, /batch\.initialWeight/);
  assert.match(dashboard, /batch\.targetWeight/);
  assert.match(dashboard, /batch\.expectedPrice/);
  assert.match(dashboard, /batch\.priceBasis/);
  assert.match(html, /id="predictedGrossSales"/);
  assert.match(dashboard, /Setup-based gross sales scenario/);
});


test("editing Batch Information saves placement date and initial age at placement",()=>{
  assert.match(dashboard,/batch\.placementDate = values\.placementDate/);
  assert.match(dashboard,/batch\.initialAgeDays = initialAgeDays/);
  assert.match(dashboard,/batch\.hatchDate = addDaysToISODate\(values\.placementDate, 1 - initialAgeDays\)/);
});

test("the selected batch date and intake profile refresh when the active batch changes",()=>{
  assert.ok(dashboard.includes("variables: () => renderFeedIntakeProfile(getBatch())"));
  assert.ok(dashboard.includes('const activePage = $(".app-page.active")?.dataset.page;'));
  assert.ok(dashboard.includes('if (activePage !== "home" && activePage !== "overview") renderCurrentPage();'));
});

test("Batch Allocation shows finished-feed stock and caps the requested quantity", () => {
  assert.match(feedUI, /APP\.finishedStock\(option\.value\)/);
  assert.match(feedUI, /kg in store/);
  assert.match(feedUI, /Available in finished-feed store:/);
  assert.match(feedUI, /quantityInput\.max=String\(availableStock\)/);
  assert.match(feedUI, /quantityInput\.setCustomValidity\(validityMessage\)/);
  assert.match(feedEngine, /Only \$\{quantity\(availableStock\)\} kg of \$\{formula\.name\} is available in finished-feed store/);
});

test("formula stage matching accepts stage/feed suffixes and shows all lifecycle stages in cost requirement", () => {
  assert.match(dashboard, /stage=stage\.replace\(/);
  assert.match(dashboard, /\(stage\|feed\|formula\)\$/);
  assert.match(dashboard, /const byStage=Object\.fromEntries\(FEED_INTAKE_STAGES\.map/);
  assert.match(dashboard, /feedKg>0&&\(!formula\|\|costPerKg==null\)/);
  assert.match(dashboard, /const stageId=normaliseFormulaStage\(row\.stageId\)/);
});


test("stage formula matching normalises Finisher aliases and saved status whitespace",()=>{
  assert.match(dashboard,/\["finishing","finish","finisher-feed","finishing-feed"\]/);
  assert.match(dashboard,/String\(formula\.status\|\|"active"\)\.trim\(\)\.toLowerCase\(\)/);
  assert.ok(dashboard.includes("formula.stage,formula.productionStage,formula.feedStage"));
});

test("Predictions separates full-cycle feed requirement from remaining future feed",()=>{
  assert.match(dashboard,/function estimateBatchLifecycleFeed\(batch\)/);
  assert.match(dashboard,/const lifecycleCost=estimateStageFeedCost/);
  assert.match(html,/id="predictedFeedLifecycleBreakdown"/);
  assert.match(dashboard,/lifecycleEstimate\.missingDays\.length/);
  assert.match(dashboard,/Missing daily intake on flock day/);
});


test("Predictions no longer renders the separate Feed cost required by stage section",()=>{
  assert.doesNotMatch(html, /Feed cost required by stage/);
  assert.doesNotMatch(html, /predictedFeedCostBreakdown/);
  assert.match(html, /id="predictedFeedLifecycleBreakdown"/);
  assert.match(html, /id="predictedFeedCost"/);
  assert.match(dashboard, /const stageCost=estimateStageFeedCost\(estimate\.dailyRows\|\|\[\]\)/);
});


test("Feed formulation is organised as a guided four-step workflow",()=>{
  assert.match(html,/formula-step-guide/);
  assert.match(html,/Formula details/);
  assert.match(html,/Choose ingredients/);
  assert.match(html,/Build your mix/);
  assert.match(html,/Review nutritional analysis and save/);
  assert.match(html,/id="formulaStockStatus"/);
  assert.match(html,/Saved feed formulas/);
  assert.match(html,/option value="finisher">Finisher · Day 22 onward/);
  assert.match(feedUI,/formulaSavedCount/);
});


test("Predictions includes today's outstanding ration and subtracts recorded consumption for today",()=>{
  assert.match(dashboard,/estimateBatchFeedFromToday\(batch,Math\.max\(0,stats\.remainingDays\?\?0\)\)/);
  assert.match(dashboard,/getRecords\(batch\)\.filter\(record=>record\.type==="feed"&&isoDate\(record\.date\)===todayDate\)/);
  assert.match(dashboard,/const feedKg=Math\.max\(0,dailyRequirementKg-consumedFeedKg\)/);
  assert.match(dashboard,/Days counted \(including today\)/);
  assert.match(html,/Feed already recorded as consumed today is deducted/);
});

test("Feed Management keeps its forecast horizon tomorrow-forward",()=>{
  assert.match(dashboard,/function estimateBatchFeed\(batch, days\)\s*\{\s*return estimateBatchFeedRange\(batch,days,false\)/);
  assert.match(dashboard,/function estimateBatchFeedFromToday\(batch, days\)\s*\{\s*return estimateBatchFeedRange\(batch,days,true\)/);
});

test("Brooding formula matching accepts legacy stage labels and stage fields", () => {
  assert.ok(dashboard.includes("broiler[- ]brooding"));
  assert.ok(dashboard.includes("pre[- ]?starter"));
  assert.ok(dashboard.includes("formula.feedingStage,formula.stageName"));
  assert.ok(dashboard.includes("function formulaForIntakeStage(stageId)"));
});

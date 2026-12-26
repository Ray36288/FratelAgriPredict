import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ui = readFileSync(new URL("../piggery-feed-ui.js", import.meta.url), "utf8");
const feed = readFileSync(new URL("../piggery-feed.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../piggery-dashboard.html", import.meta.url), "utf8");
const cloud = readFileSync(new URL("../cloud-data.js", import.meta.url), "utf8");
const calculator = readFileSync(new URL("../piggery-project-calculator.js", import.meta.url), "utf8");
const engine = readFileSync(new URL("../piggery-project-calculator-engine.js", import.meta.url), "utf8");

test("Piggery Variables is the first Feed Management tab and uses one editable age-week intake table", () => {
  assert.match(ui, /let host=null,tab="variables"/);
  assert.match(ui, /\[\["variables","Variables"\],\["formulas","Formulas"\]/);
  assert.match(ui, /data-growout-week=/);
  assert.match(ui, /data-growout-grams=/);
  assert.match(ui, /data-growout-heads=/);
  assert.match(ui, /data-growout-daily=/);
  assert.match(ui, /data-growout-weekly-head=/);
  assert.match(ui, /data-growout-weekly=/);
  assert.match(ui, /data-growout-cost=/);
  assert.match(ui, /Array\.from\(\{length:30\}/);
  assert.doesNotMatch(ui, /value="0\.08"/);
});

test("Grow-out stages use saved formulas and remain linked to the shared intake curve", () => {
  assert.match(feed, /pre_starter_1/);
  assert.match(feed, /pre_starter_2/);
  assert.match(feed, /starter/);
  assert.match(feed, /grower/);
  assert.match(feed, /finisher/);
  assert.match(feed, /formulaId/);
  assert.match(feed, /Grow-out formula stages overlap/);
  assert.match(ui, /function stageForWeek\(profile,week\)/);
});

test("Breeding groups select their own formulas but do not create separate intake tables", () => {
  assert.match(ui, /data-sow-group-formula=/);
  assert.match(ui, /key==="pregnantSows"/);
  assert.match(ui, /key==="lactatingSows"/);
  assert.match(ui, /Shared age-week Variables/);
  assert.doesNotMatch(ui, /data-sow-group-intake/);
  assert.doesNotMatch(ui, /data-sow-day-intake/);
  assert.doesNotMatch(ui, /data-sow-curve-formula/);
  assert.match(feed, /Array\(115\)\.fill\(null\)/);
  assert.match(feed, /Array\(35\)\.fill\(null\)/);
  assert.match(feed, /unclassifiedSows/);
});

test("Lactating and pregnant sows remain separate formula groups", () => {
  assert.match(ui, /pregnantSows:0/);
  assert.match(ui, /groups\.pregnantSows\+\+/);
  assert.match(ui, /groups\.lactatingSows\+\+/);
  assert.match(ui, /\["pregnantSows","Pregnant sows"\]/);
  assert.match(ui, /\["lactatingSows","Lactating sows"\]/);
  assert.match(ui, /p\.breeding\.gestation\.formulaId=e\.target\.value/);
  assert.match(ui, /p\.breeding\.lactation\.formulaId=e\.target\.value/);
});

test("Piggery Variables automatically save shared intake and formula edits", () => {
  assert.match(ui, /function scheduleVariablesAutosave\(delay=700\)/);
  assert.match(ui, /variablesEditRevision\+\+/);
  assert.match(ui, /saveVariablesNow\(\)\.catch/);
  assert.match(ui, /function saveVariablesNow\(force=false\)/);
  assert.match(ui, /scheduleVariablesAutosave\(\);draw\(\);return;/);
  assert.match(ui, /It is now safe to refresh/);
  assert.match(ui, /focusout/);
  assert.match(ui, /function cacheVariablesDraft\(\)/);
  assert.match(ui, /localStorage\.setItem/);
  assert.match(ui, /function restoreLocalVariablesDraft\(\)/);
  assert.match(ui, /restoreLocalVariablesDraft\(\)/);
  assert.match(ui, /clearVariablesDraft\(\)/);
});

test("A change made during a cloud save is retained for the next autosave", () => {
  assert.match(feed, /const sourceProfile = profile/);
  assert.match(feed, /const latestLocalProfile = normaliseFeedingProfile\(sourceProfile\)/);
  assert.match(feed, /JSON\.stringify\(latestLocalProfile\) !== JSON\.stringify\(nextProfile\)/);
  assert.match(feed, /changedDuringSave\s*\?\s*latestLocalProfile/);
});

test("Live pigs are derived from recorded batches and current age, not typed into Variables", () => {
  assert.match(ui, /E\.currentCount\(batch\)/);
  assert.match(ui, /E\.batchAgeWeeks\(batch,today\(\)\)/);
  assert.match(ui, /Live pigs \(automatic\)/);
});

test("Project Calculator edits a private copy of Variables without writing to the original intake list", () => {
  assert.match(calculator, /Daily feed intake · calculator copy/);
  assert.match(calculator, /data-growout-intake=/);
  assert.match(calculator, /scenario\.growOutIntake\[week - 1\] = raw === "" \? "" : Number\(raw\)/);
  assert.match(calculator, /localStorage\.setItem\(scenarioKey\(\), JSON\.stringify/);
  assert.match(calculator, /growOutIntake:Array\.isArray\(saved\.scenario\.growOutIntake\)/);
  assert.match(calculator, /data-project-reload-intake/);
  assert.match(calculator, /scenario\.breedingDailyIntake=\{\.\.\.fresh\.breedingDailyIntake\}/);
  assert.doesNotMatch(calculator, /saveFeedingProfile|saveVariablesNow|data-save-variables/);
  assert.doesNotMatch(calculator, /scenario\.growOutIntake = fresh\.growOutIntake/);
});

test("Project Calculator guides current batches, breeding stock and offspring sales separately", () => {
  assert.match(calculator, /Animals already on the farm/);
  assert.doesNotMatch(calculator, /Mature pigs \(fattening\)|migrateLegacyMotherBatchesToFattening/);
  assert.match(calculator, /Breeding mothers and offspring production/);
  assert.match(calculator, /PROJECT_WIZARD_STEPS/);
  assert.match(calculator, /step\.id!=="breeding"\|\|hasBreeding/);
  assert.match(calculator, /document\.addEventListener\("click",handleClick,true\)/);
  assert.match(calculator, /if\(boundHost!==host\)/);
  assert.match(calculator, /const hasBreeding=scenario\.settings\.breedingMode==="yes"/);
  assert.match(calculator, /const breedingEnabled=scenario\.settings\.breedingMode==="yes"/);
  assert.doesNotMatch(calculator, /Remove or retire the breeding mother groups before switching breeding off/);
  assert.match(calculator, /target\.value==="no"&&scenario\.wizardStep==="breeding"/);
  assert.match(calculator, /currentBatches,breedingGroups:groups,motherRecords,breedingCurves:/);
  assert.match(calculator, /mothers:breedingEnabled\?/);
  assert.match(calculator, /requiresPurchaseCost:row\.source==="purchased"/);
  assert.match(calculator, /purchaseCostRecordedInHistory/);
  assert.match(calculator, /missingImportedPurchaseCost/);
  assert.match(calculator, /id="pig-report-external"/);
  assert.match(calculator, /id="pig-report-internal"/);
  assert.match(calculator, /id="pig-report-offspring"/);
  assert.match(calculator, /id="pig-report-mothers"/);
  assert.match(calculator, /No breeding mothers or replacement gilts are included, so the calculator adds no offspring feed costs or offspring sales income/);
  assert.match(calculator, /Expected complete sale date/);
  assert.match(calculator, /sellingBasis:"per_pig"/);
  assert.match(calculator, /Provisional report · inputs incomplete/);
  assert.match(engine, /currentBatchPurchaseCostsComplete/);
  assert.match(engine, /enter its original acquisition cost/);
});

test("Variables are cloud-backed and the refreshed calculator scripts are loaded", () => {
  assert.match(ui, /data-save-variables/);
  assert.match(ui, /APP\.saveFeedingProfile\(formulaProfile\(\)\)/);
  assert.match(feed, /loadPiggeryFeedingProfile/);
  assert.match(feed, /savePiggeryFeedingProfile/);
  assert.ok(cloud.includes('"piggery_feeding_variables"'));
  assert.ok(cloud.includes("String(name)"));
  assert.ok(cloud.includes('ensureEnterprise("piggery", "Piggery Farming")'));
  assert.doesNotMatch(cloud, /Complete the current farm assessment before saving feed settings/);
  assert.ok(cloud.includes("former assessment-linked location"));
  assert.ok(html.includes("cloud-data.js?v=20261217-1"));
  assert.match(html, /piggery-feed-ui\.js\?v=20261223-2/);
  assert.ok(html.includes("piggery-project-calculator-engine.js?v=20261226-1"));
  assert.ok(html.includes("piggery-project-calculator.js?v=20261226-2"));
  assert.ok(html.includes("piggery-project-calculator.css?v=20261226-1"));
  assert.match(html, /piggery-dashboard\.js\?v=20261223-1/);
});

test("Feed Management Variables render helpers are defined and notifications use the correct helper", () => {
  assert.match(ui, /function selectHtml\(name,options,value="",attrs=""\)/);
  assert.match(ui, /function notify\(msg,error=false\)/);
  assert.doesNotMatch(ui, /\bnotice\(/);
});

test("Feed Management refresh waits for pending Variables autosave before reloading cloud data", () => {
  const clickStart = ui.indexOf("async function click(e)");
  const clickEnd = ui.indexOf("function change(e)", clickStart);
  const handler = ui.slice(clickStart, clickEnd);
  const refreshStart = handler.indexOf('if(t.closest("[data-pig-feed-refresh]"))');
  const refreshEnd = handler.indexOf('if(t.closest("[data-save-variables]"))', refreshStart);
  const refresh = handler.slice(refreshStart, refreshEnd);
  assert.ok(refreshStart >= 0 && refreshEnd > refreshStart);
  assert.ok(refresh.indexOf("await saveVariablesNow()") < refresh.indexOf("await APP.reload()"));
});


test("Investment report separates bought and farm-born batches and discloses incomplete projections", () => {
  assert.match(calculator, /function monthlyIncomeExpenseChart/);
  assert.match(calculator, /function actualFarmHistory/);
  assert.match(calculator, /function reportReadyForPrint/);
  assert.match(calculator, /pig-project-cover/);
  assert.match(calculator, /targetSaleAgeWeeks/);
  assert.match(calculator, /farmSalesSnapshot/);
  assert.match(calculator, /buildFarmOpeningImport/);
  assert.match(calculator, /data-project-refresh-production/);
  assert.match(calculator, /feedFormula:/);
  assert.match(calculator, /data-planned-feed-formula/);
  assert.match(engine, /feedFormulaSelections/);
  assert.match(calculator, /refreshFarmSourceAfterFarmTypeChange/);
  assert.match(calculator, /String\(record\.date\)<=asOf/);
  assert.match(calculator, /loadPortfolioData\(false\)/);
  assert.match(calculator, /sharedFarmExpensesUGX/);
  assert.match(calculator, /piggeryLedgerExpensesUGX/);
  assert.match(calculator, /portfolioHistoryOwner===ownerId/);
  assert.match(calculator, /portfolioHistoryRequestOwner/);
  assert.match(calculator, /ingredientPurchasesUGX/);
  assert.match(calculator, /pig-project-bar-expense/);
  assert.match(calculator, /pig-project-bar-income/);
  assert.match(calculator, /monthlyIncomeExpenseChart\(result\.cashflow\)/);
  assert.match(calculator, /consultantFindingsHtml/);
  assert.match(calculator, /peakWorkingCapitalRequirementUGX/);
  assert.match(calculator, /breakEvenSalePriceUGX/);
  assert.match(calculator, /returnOnInvestmentPercent/);
  assert.match(calculator, /function monthlyIngredientChart/);
  assert.match(calculator, /monthlyIngredientChart\(result\.monthlyIngredientUsage\)/);
  assert.match(calculator, /id="pig-report-external"/);
  assert.match(calculator, /id="pig-report-internal"/);
  assert.match(calculator, /Expected sales/);
  assert.match(calculator, /projectedRevenueUGX/);
  assert.match(calculator, /projectedBatchProfitUGX/);
  assert.match(calculator, /data-labour-workers/);
  assert.match(calculator, /monthlyPayPerWorkerUGX/);
  assert.match(calculator, /purchaseCostPerAnimalUGX/);
  assert.match(calculator, /purchaseCostRecordedInHistory/);
  assert.match(engine, /monthlyIngredientUsage/);
  assert.match(engine, /incomeUGX/);
  assert.match(engine, /labourCostUGX/);
  assert.match(engine, /currentBatchPurchaseCostsComplete/);
});

test("Project Calculator collects all labour rows with the multi-element selector", () => {
  assert.match(calculator, /scenario\.labourPlan=\$\$\("\[data-labour-row\]",host\)\.map\(/);
  assert.doesNotMatch(calculator, /scenario\.labourPlan=\$\("\[data-labour-row\]",host\)\.map\(/);
});


test("Project Calculator uses per-pig prices and one complete future sale per batch", () => {
  assert.match(calculator, /data-project-sales-field/);
  assert.match(calculator, /sellingBasis:"per_pig"/);
  assert.match(calculator, /offspringSellingPrice/);
  assert.match(calculator, /Expected selling price per pig/);
  assert.match(calculator, /Whole-batch sale rule/);
  assert.match(calculator, /salesPlan:\[\]/);
  assert.doesNotMatch(calculator, /data-add-sales-plan|salesPlan:\(scenario\.salesPlan\|\|\[\]\)\.map/);
  assert.match(calculator, /cohort\.totalBatchRevenueUGX/);
  assert.match(calculator, /id="pig-report-sales"/);
  assert.match(engine, /saleEvents/);
  assert.match(engine, /remainingHarvestPigs/);
  assert.match(engine, /mortalityPercentUsed/);
  assert.match(engine, /historicalBatchRevenueUGX/);
});

test("replacement-gilt sow profiles are counted and selectable as a separate feeding group", () => {
  assert.ok(ui.includes('}else if(status==="replacement_gilt")groups.gilts++;'));
  assert.ok(ui.includes('["gilts",sows.slice(0,Math.floor(liveCount)).filter'));
  assert.ok(calculator.includes("data-project-refresh-breeding-stock"));
});

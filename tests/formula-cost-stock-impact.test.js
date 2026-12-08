import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const dashboard=await readFile(new URL("../broiler-dashboard.html",import.meta.url),"utf8");
const intelligence=await readFile(new URL("../agri-forecast-intelligence.js",import.meta.url),"utf8");

test("formula price simulation is now selected-formula stock valuation",()=>{
  assert.match(dashboard,/Formula cost and stock value/);
  assert.match(dashboard,/id="afiImpactFormula"/);
  assert.match(dashboard,/id="afiFormulaIngredientRows"/);
  assert.match(dashboard,/id="afiFormulaStockRows"/);
  assert.match(dashboard,/id="afiFormulaPortfolioMetrics"/);
  assert.doesNotMatch(dashboard,/afiSimPrice|afiSimFeedCostImpact|Ingredient price simulation/);
});

test("formula stock quantity includes in-store stock and unconsumed batch allocations",()=>{
  assert.match(intelligence,/function formulaInventoryBalance\(formulaId\)/);
  assert.match(intelligence,/FEED\?\.finishedStock\?\.\(formulaId\)/);
  assert.match(intelligence,/FEED\.allocationRemaining\(allocation\)/);
  assert.match(intelligence,/availableKg:unallocatedKg\+allocatedKg/);
});

test("ingredient price changes recalculate selected formula and farm-wide stock values",()=>{
  assert.match(intelligence,/function formulaCostAtPrices\(model, overrides\)/);
  assert.match(intelligence,/currentCostPerKg/);
  assert.match(intelligence,/scenarioCostPerKg/);
  assert.match(intelligence,/currentStockValue/);
  assert.match(intelligence,/scenarioStockValue/);
  assert.match(intelligence,/totalValueChange/);
  assert.match(intelligence,/data-afi-scenario-price/);
  assert.match(intelligence,/formulaPriceOverrides\.set\(ingredientId,price\)/);
  assert.match(intelligence,/renderFormulaImpactOutputs\(latestFormulaImpactContext\)/);
  assert.match(intelligence,/formulaPriceOverrides\.clear\(\)/);
});

test("a formula name cannot be created more than once among active formulas",()=>{
  const feed=readFile(new URL("../broiler-feed.js",import.meta.url),"utf8");
  return feed.then(source=>{
    assert.match(source,/const duplicate\\s*=\\s*state\\.formulas\\.some/);
    assert.match(source,/String\\(item\\.name\\s*\\|\\|\\s*""\\)\\.trim\\(\\)\\.toLocaleLowerCase\\(\\)/);
    assert.match(source,/name\\.trim\\(\\)\\.toLocaleLowerCase\\(\\)/);
    assert.match(source,/A formula with this name already exists\. Edit the existing formula instead\./);
  });
});


test("daily feed consumption deletion uses a targeted cloud delete instead of a full feed snapshot",async()=>{
  const cloud=await readFile(new URL("../cloud-data.js",import.meta.url),"utf8");
  const feed=await readFile(new URL("../broiler-feed.js",import.meta.url),"utf8");
  const ui=await readFile(new URL("../broiler-feed-ui.js",import.meta.url),"utf8");
  assert.match(cloud,/async function deleteFeedConsumption\\(consumptionId\\)[\\s\\S]*?remove\\("feed_consumption",[\\s\\S]*?eq\\("id", consumptionId\\)/);
  assert.match(feed,/deleteConsumption:\\s*async consumptionId\\s*=>[\\s\\S]*?deleteFeedConsumption\\(consumptionId\\)/);
  assert.match(feed,/state\\.consumption\\.splice\\(Math\\.min\\(index, state\\.consumption\\.length\\), 0, record\\)/);
  assert.match(ui,/if \\(deleted\\) \\{[\\s\\S]*?publish\\(\\);[\\s\\S]*?void window\\.FratelCloud\\.saveLivestockBatch/);
});

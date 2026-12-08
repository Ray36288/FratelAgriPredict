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
    assert.match(source,/function createFormula\(data\)[\s\S]*?const duplicate=state\.formulas\.some\(item=>item\.status===\"active\"&&String\(item\.name\|\|\"\"\)\.trim\(\)\.toLocaleLowerCase\(\)===name\.trim\(\)\.toLocaleLowerCase\(\)\)/);
    assert.match(source,/A formula with this name already exists\. Edit the existing formula instead\./);
  });
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const dashboard = await readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8");

test("standalone Forecasting Intelligence and formula-price impact screens are removed", () => {
  assert.doesNotMatch(dashboard, /Forecasting Intelligence|agri-forecast-intelligence\.js/);
  assert.doesNotMatch(dashboard, /afiFormulaImpact|afiFormulaIngredientRows|afiFormulaStockRows|afiFormulaPortfolioMetrics/);
  assert.doesNotMatch(dashboard, /afiSimPrice|afiSimFeedCostImpact|Ingredient price simulation/);
});
test("a formula name cannot be created more than once among active formulas",async()=>{
  const feed=await readFile(new URL("../broiler-feed.js",import.meta.url),"utf8");
  assert.ok(feed.includes("const duplicate = state.formulas.some(item =>"));
  assert.ok(feed.includes('item.status === "active"'));
  assert.ok(feed.includes('String(item.name || "").trim().toLocaleLowerCase()'));
  assert.ok(feed.includes("name.trim().toLocaleLowerCase()"));
  assert.ok(feed.includes("A formula with this name already exists. Edit the existing formula instead."));
});

test("daily feed consumption deletion uses a targeted cloud delete instead of a full feed snapshot",async()=>{
  const cloud=await readFile(new URL("../cloud-data.js",import.meta.url),"utf8");
  const feed=await readFile(new URL("../broiler-feed.js",import.meta.url),"utf8");
  const ui=await readFile(new URL("../broiler-feed-ui.js",import.meta.url),"utf8");
  assert.ok(cloud.includes("async function deleteFeedConsumption(consumptionId)"));
  assert.ok(cloud.includes('remove("feed_consumption", query =>'));
  assert.ok(cloud.includes('query.eq("id", consumptionId).eq("enterprise_id", enterprise.id)'));
  assert.ok(feed.includes("deleteConsumption: async consumptionId =>"));
  assert.ok(feed.includes("deleteFeedConsumption(consumptionId)"));
  assert.ok(feed.includes("state.consumption.splice(Math.min(index, state.consumption.length), 0, record);"));
  const deletionBranch = ui.split("if (deleted) {")[1]?.split("return true;")[0] || "";
  assert.ok(deletionBranch.includes('dispatchEvent(new CustomEvent("agripredict:broiler-data-updated"))'));
  assert.ok(!deletionBranch.includes("saveLivestockBatch"));
  assert.ok(!deletionBranch.includes("agripredict:farm-records-updated"));
});

test("deleting an unused saved formula removes its cloud version and recipe lines",async()=>{
  const cloud=await readFile(new URL("../cloud-data.js",import.meta.url),"utf8");
  const feed=await readFile(new URL("../broiler-feed.js",import.meta.url),"utf8");
  assert.match(cloud,/async function deleteFeedFormulaVersion\(formulaVersionId\)/);
  assert.match(cloud,/remove\("feed_formula_items"/);
  assert.match(cloud,/remove\("feed_formula_versions"/);
  assert.match(cloud,/select\(tableName, "id".*feed_production/s);
  assert.match(cloud,/deleteFeedFormulaVersion/);
  assert.match(feed,/deleteFormula: async formulaId =>/);
  assert.match(feed,/window\.FratelCloud\.deleteFeedFormulaVersion\(formulaId\)/);
  assert.match(feed,/if \(hasDependencies\) \{/);
  assert.doesNotMatch(feed,/deleteFormula: persistAfter\(deleteFormula\)/);
});


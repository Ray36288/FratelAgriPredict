import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const analyticsSource = await readFile(new URL("../broiler-overview-analytics.js", import.meta.url), "utf8");
const capexSource = await readFile(new URL("../broiler-capex.js", import.meta.url), "utf8");
const cloudSource = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
const dashboardHtml = await readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
const dashboardJs = await readFile(new URL("../broiler-dashboard.js", import.meta.url), "utf8");
const capexMigration = await readFile(new URL("../supabase/migrations/20261203115351_create_broiler_capex_asset_register.sql", import.meta.url), "utf8");
const capexFxMigration = await readFile(new URL("../supabase/migrations/20261203120613_add_broiler_capex_invoice_ugx_equivalent.sql", import.meta.url), "utf8");

test("Broiler Overview graphs use plain-language controls and reading guides", () => {
  for (const id of [
    "broilerFinanceRange", "broilerFinancialTrendChart", "broilerFinancialTrendInsight",
    "broilerIngredientRange", "broilerIngredientSpendChart", "broilerIngredientSpendInsight",
    "broilerIngredientSpendRows"
  ]) assert.ok(dashboardHtml.includes('id="' + id + '"'), "Missing " + id);
  assert.ok(dashboardHtml.includes("Last 30 days"));
  assert.ok(dashboardHtml.includes("Last 12 months"));
  assert.ok(dashboardHtml.includes("How to read this graph"));
  assert.ok(dashboardHtml.includes("Green"));
  assert.ok(dashboardHtml.includes("Orange"));
  assert.ok(!dashboardHtml.includes('id="broilerFinanceGrouping"'), "The extra grouping control should be removed.");
  assert.ok(analyticsSource.includes("Sales received"));
  assert.ok(analyticsSource.includes("Recorded running costs"));
  assert.ok(analyticsSource.includes("The highest ingredient spend is"));
});

test("financial analysis includes Feed Management purchases once and excludes duplicate consumption mirrors", () => {
  assert.ok(analyticsSource.includes("function financialTransactions()"));
  assert.ok(analyticsSource.includes('if (record.type === "sale")'));
  assert.ok(analyticsSource.includes("function feedPurchaseTransactions()"));
  assert.ok(analyticsSource.includes("purchase.totalCost"));
  assert.ok(analyticsSource.includes('!["feed-management", "feed-consumption"].includes(String(record.source || ""))'));
  assert.ok(analyticsSource.includes("transactions.push(...feedPurchaseTransactions())"));
  assert.ok(analyticsSource.includes("function ingredientAnalysis()"));
  assert.ok(dashboardHtml.includes("non-voided ingredient purchase totals recorded in Feed Management"));
  assert.ok(dashboardHtml.includes("Feed Management-linked consumption rows are excluded"));
});

test("financial graph counts Feed Management purchase costs once and excludes consumption mirrors", () => {
  const elements = new Map();
  const element = (id, value = "") => {
    if (!elements.has(id)) elements.set(id, { value, innerHTML: "", textContent: "", classList: { toggle() {} }, addEventListener() {} });
    return elements.get(id);
  };
  const batch = {
    id: "batch-1", name: "Batch A", initialBirds: 50, chickCost: 1000, placementDate: "2026-06-01",
    records: [
      { id: "feed-1", type: "feed", source: "feed-consumption", date: "2026-06-07", quantity: 99, totalCost: 99999, unitPrice: 999 },
      { id: "sale-1", type: "sale", date: "2026-06-21", quantity: 10, amount: 250000 },
      { id: "expense-1", type: "expense", date: "2026-06-08", amount: 5000, category: "labour" }
    ]
  };
  const window = {
    FratelAgriPredictDashboard: { getBatches: () => [batch] },
    AgriPredictFeed: { state: {
      consumption: [{ id: "feed-1", type: "feed", batchId: "batch-1", allocationId: "allocation-1", date: "2026-06-07", quantity: 10 }],
      allocations: [{ id: "allocation-1", batchId: "batch-1", costPerKg: 1200, formulaId: "formula-1" }],
      formulas: [{ id: "formula-1", name: "Starter" }],
      ingredients: [{ id: "maize", name: "Maize" }, { id: "soy", name: "Soybean meal" }],
      purchases: [
        { id: "p1", ingredientId: "maize", date: "2026-06-02", quantity: 100, totalCost: 100000 },
        { id: "p2", ingredientId: "soy", date: "2026-06-03", quantity: 20, totalCost: 70000 }
      ]
    } }
  };
  const document = {
    readyState: "complete",
    querySelector(selector) {
      if (selector === "#broilerFinanceRange") return element(selector, "all");
      if (selector === "#broilerFinanceGrouping") return element(selector, "month");
      if (selector === "#broilerIngredientRange") return element(selector, "all");
      if (selector === "#broilerFinancialTrendChart" || selector === "#broilerIngredientSpendChart" ||
          selector === "#broilerIngredientSpendRows" || selector === "#broilerTrendRevenue" ||
          selector === "#broilerTrendExpenses" || selector === "#broilerTrendSurplus" ||
          selector === "#broilerIngredientSpend" || selector === "#broilerIngredientTop" ||
          selector === "#broilerIngredientQuantity") return element(selector);
      return null;
    },
    addEventListener() {}
  };
  window.addEventListener = () => {};
  vm.runInNewContext(analyticsSource, { window, document, console, Date, Math, Map, Set, String, Number, Array, Object, Boolean });
  const graph = element("#broilerFinancialTrendChart").innerHTML;
  assert.ok(graph.includes("Sales received"));
  assert.ok(graph.includes("Recorded running costs"));
  assert.ok(graph.includes("<rect"));
  assert.ok(!graph.includes("<polyline"), "The difficult three-line graph should be replaced by simple bars.");
  assert.equal(element("#broilerTrendRevenue").textContent, "UGX 250,000");
  assert.equal(element("#broilerTrendExpenses").textContent, "UGX 225,000");
  assert.equal(element("#broilerTrendSurplus").textContent, "UGX 25,000");
});

test("ingredient analysis ranks spend and computes weighted landed cost per kg", () => {
  const elements = new Map();
  const element = (id, value = "") => {
    if (!elements.has(id)) elements.set(id, { value, innerHTML: "", textContent: "", classList: { toggle() {} }, addEventListener() {} });
    return elements.get(id);
  };
  const window = {
    FratelAgriPredictDashboard: { getBatches: () => [] },
    AgriPredictFeed: { state: {
      consumption: [], allocations: [], formulas: [],
      ingredients: [{ id: "maize", name: "Maize" }, { id: "soy", name: "Soybean meal" }],
      purchases: [
        { id: "p1", ingredientId: "maize", date: "2026-06-02", quantity: 100, totalCost: 100000 },
        { id: "p2", ingredientId: "soy", date: "2026-06-03", quantity: 20, totalCost: 70000 },
        { id: "void", ingredientId: "maize", date: "2026-06-04", quantity: 200, totalCost: 500000, voidedAt: "2026-06-05" }
      ]
    } }
  };
  const document = {
    readyState: "complete",
    querySelector(selector) {
      if (selector === "#broilerIngredientRange") return element(selector, "all");
      if (["#broilerFinancialTrendChart","#broilerTrendRevenue","#broilerTrendExpenses","#broilerTrendSurplus",
        "#broilerIngredientSpendChart","#broilerIngredientSpendRows","#broilerIngredientSpend",
        "#broilerIngredientTop","#broilerIngredientQuantity"].includes(selector)) return element(selector);
      if (selector === "#broilerFinanceRange") return element(selector, "all");
      if (selector === "#broilerFinanceGrouping") return element(selector, "month");
      return null;
    },
    addEventListener() {}
  };
  window.addEventListener = () => {};
  vm.runInNewContext(analyticsSource, { window, document, console, Date, Math, Map, Set, String, Number, Array, Object, Boolean });
  assert.equal(element("#broilerIngredientSpend").textContent, "UGX 170,000");
  assert.equal(element("#broilerIngredientTop").textContent, "Maize");
  assert.equal(element("#broilerIngredientQuantity").textContent, "120 kg");
  assert.ok(element("#broilerIngredientSpendRows").innerHTML.includes("UGX 1,000/kg"));
});

test("CAPEX stores directly attributable cost components and applies enterprise RLS", () => {
  assert.ok(capexMigration.includes("capitalized_cost numeric(18,2) generated always"));
  assert.ok(capexMigration.includes("recoverable_tax_amount"));
  assert.ok(capexMigration.includes("enable row level security"));
  assert.ok(capexMigration.includes("agripredict_private.can_access_enterprise(enterprise_id)"));
  assert.ok(cloudSource.includes('"broiler_capex_assets"'));
  assert.ok(cloudSource.includes("loadBroilerCapexAssets"));
  assert.ok(cloudSource.includes("saveBroilerCapexAsset"));
  assert.ok(cloudSource.includes("archiveBroilerCapexAsset"));
  assert.ok(cloudSource.includes("invoiceAmountUgx"));
  assert.ok(capexFxMigration.includes("invoice_amount_ugx numeric(18,2)"));
  assert.ok(capexFxMigration.includes("generated always"));
});

test("CAPEX capitalized cost separates recoverable taxes and applies direct-cost components", async () => {
  const document = { readyState:"complete", querySelector(){return null;}, addEventListener(){} };
  const window = {
    FratelCloud: { ready: async()=>({user:{id:"test-user"}}), loadBroilerCapexAssets: async()=>[] },
    addEventListener(){}
  };
  vm.runInNewContext(capexSource, { window, document, console, Date, Math, Map, Set, String, Number, Array, Object, Boolean, setTimeout });
  const total = window.FratelBroilerCapex.capitalizedCost({
    purchasePrice:1000000, deliveryCost:100000, sitePreparationCost:50000,
    installationCost:20000, nonrecoverableTaxCost:10000, professionalFees:15000,
    otherDirectCost:5000, discountAmount:100000, recoverableTaxAmount:180000
  });
  assert.equal(total, 1100000);
});

test("CAPEX validation rejects missing disposal details, future opening balances and depreciated land", async () => {
  const document = { readyState:"complete", querySelector(){return null;}, addEventListener(){} };
  const window = {
    FratelCloud: { ready: async()=>({user:{id:"test-user"}}), loadBroilerCapexAssets: async()=>[] },
    addEventListener(){}
  };
  vm.runInNewContext(capexSource, { window, document, console, Date, Math, Map, Set, String, Number, Array, Object, Boolean, setTimeout });
  const valid = {
    assetName:"Standby generator", assetCategory:"power_system", assetClass:"machinery_equipment",
    acquisitionMethod:"purchased", acquiredOn:"2025-01-01", availableForUseOn:"2025-02-01",
    status:"in_service", invoiceCurrency:"UGX", purchasePrice:"120000", deliveryCost:"0", sitePreparationCost:"0",
    installationCost:"0", nonrecoverableTaxCost:"0", professionalFees:"0", otherDirectCost:"0",
    discountAmount:"0", recoverableTaxAmount:"0", exchangeRateToUgx:"1",
    depreciationMethod:"straight_line", usefulLifeMonths:"60", residualValue:"0",
    openingAccumulatedDepreciation:"0", openingBalanceAsAt:"", disposalDate:""
  };
  const validate = window.FratelBroilerCapex.validateAsset;
  assert.equal(validate(valid), "");
  assert.match(validate({ ...valid, assetClass:"land", depreciationMethod:"straight_line" }), /Land must be classified as not depreciated/);
  assert.match(validate({ ...valid, status:"disposed", disposalDate:"" }), /Enter the disposal date/);
  assert.match(validate({ ...valid, openingAccumulatedDepreciation:"1000", openingBalanceAsAt:"2099-01-01" }), /cannot be in the future/);
  assert.match(validate({ ...valid, availableForUseOn:"2099-01-01" }), /cannot have a future available-for-use date/);
  assert.match(validate({ ...valid, deliveryCost:"-1" }), /must be a valid non-negative amount/);
  assert.match(validate({ ...valid, invoiceCurrency:"US" }), /three-letter source invoice currency/);
  assert.match(validate({ ...valid, usefulLifeMonths:"60.5" }), /positive whole number of months/);
});

test("CAPEX page includes custody, commissioning, lifecycle, cost and depreciation controls", () => {
  for (const item of [
    "assetName","assetClass","acquisitionMethod","acquiredOn","availableForUseOn","location",
    "custodian","purchasePrice","deliveryCost","installationCost","nonrecoverableTaxCost",
    "recoverableTaxAmount","depreciationMethod","usefulLifeMonths","residualValue",
    "openingAccumulatedDepreciation","openingBalanceAsAt","disposalDate"
  ]) assert.ok(dashboardHtml.includes('name="' + item + '"'), "Missing CAPEX field " + item);
  assert.ok(dashboardHtml.includes('data-view="capex"'));
  assert.ok(dashboardHtml.includes("Export CSV"));
  assert.ok(dashboardHtml.includes('id="capexBudgetTotal"'));
  assert.ok(dashboardHtml.includes('id="capexBudgetVarianceTotal"'));
  assert.ok(dashboardHtml.includes("<th>Approved budget</th>"));
  assert.ok(capexSource.includes("function exportCsv()"));
  assert.ok(capexSource.includes('"Actual less budget UGX"'));
  assert.ok(capexSource.includes("capexInvoiceAmountUGX"));
  assert.ok(dashboardHtml.includes("Routine servicing and repairs are operating costs"));
  assert.ok(dashboardJs.includes('if (view === "capex")'));
});

test("CAPEX depreciation begins after commissioning, honours opening balances and does not depreciate land", async () => {
  const document = {
    readyState: "complete",
    querySelector() { return null; },
    addEventListener() {}
  };
  const window = {
    FratelCloud: {
      ready: async () => ({ user: { id: "test-user" } }),
      loadBroilerCapexAssets: async () => []
    },
    addEventListener() {}
  };
  vm.runInNewContext(capexSource, { window, document, console, Date, Math, Map, Set, String, Number, Array, Object, Boolean, setTimeout });
  const calc = window.FratelBroilerCapex.depreciation;
  const base = {
    purchasePrice: 120000, residualValue: 20000, availableForUseOn: "2025-01-01",
    status: "in_service", depreciationMethod: "straight_line", usefulLifeMonths: 60
  };
  assert.equal(calc({ ...base, status: "under_construction" }, "2026-01-01").additionalDep, 0);
  assert.equal(calc(base, "2026-01-01").additionalDep, 20000);
  assert.equal(calc({ ...base, assetClass: "land", depreciationMethod: "not_depreciated" }, "2026-01-01").additionalDep, 0);
  const opening = calc({
    ...base, purchasePrice: 100000, residualValue: 10000, usefulLifeMonths: 60,
    openingAccumulatedDepreciation: 30000, openingBalanceAsAt: "2025-01-01",
    availableForUseOn: "2022-01-01"
  }, "2026-01-01");
  assert.equal(opening.additionalDep, 30000);
  assert.equal(opening.accumulated, 60000);
  assert.equal(opening.netBookValue, 40000);
  const reducing = calc({
    ...base, purchasePrice: 100000, residualValue: 0,
    depreciationMethod: "reducing_balance", reducingBalanceRate: 20
  }, "2026-01-01");
  assert.ok(Math.abs(reducing.additionalDep - 20000) < 0.01);
  assert.ok(Math.abs(reducing.annualCharge - 16000) < 0.01);
  const noOpeningDepDate = calc({
    ...base, openingAccumulatedDepreciation: 0, openingBalanceAsAt: "2025-01-01",
    availableForUseOn: "2022-01-01"
  }, "2026-01-01");
  assert.ok(Math.abs(noOpeningDepDate.additionalDep - 80000) < 0.01,
    "An opening date without an opening depreciation amount must not restart depreciation.");
});


function extractFunction(source, name) {
  const start = source.indexOf("function " + name + "(");
  assert.notEqual(start, -1, "Missing function " + name);
  const opening = source.indexOf("{", start);
  let depth = 0;
  for (let i = opening; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error("Unclosed function " + name);
}

test("bird sale amount is calculated from bird count and per-bird price", () => {
  const number = value => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const calculate = vm.runInNewContext(
    "(" + extractFunction(dashboardJs, "calculateBirdSaleAmount") + ")",
    { number, Math }
  );
  assert.equal(calculate(25, 12000), 300000);
  assert.equal(calculate(3, 12500.5), 37502);
  assert.equal(calculate(0, 12000), 0);
  assert.equal(calculate(25, 0), 0);
  assert.equal(calculate("not-a-number", 12000), 0);
});

test("bird sales use the latest applicable saved Selling price per bird", () => {
  const number = value => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const getPrice = vm.runInNewContext(
    "(" + extractFunction(dashboardJs, "getSellingPriceAtDate") + ")",
    { number, Array, String }
  );
  const batch = { priceChanges: [
    { category:"Selling", item:"Broiler", unit:"Per bird", price:12000, date:"2026-01-01" },
    { category:"selling", item:"Broiler market", unit:"Per bird", price:13500, date:"2026-02-01" },
    { category:"Selling", item:"Whole carcass", unit:"Per kg", price:9000, date:"2026-03-01" },
    { category:"Selling", item:"Future price", unit:"Per bird", price:15000, date:"2026-05-01" },
    { category:"Feed", item:"Finisher", unit:"Per bird", price:10000, date:"2026-04-01" }
  ] };
  assert.equal(getPrice(batch, "2026-04-01")?.price, 13500);
  assert.equal(getPrice(batch, "2026-01-15")?.price, 12000);
  assert.equal(getPrice(batch, "2025-12-31"), null);
});

test("bird sale form shows a read-only live total and requires a unit selling price", () => {
  assert.match(dashboardJs, /\["unitPrice", "Selling price per bird \(UGX\)", "number", "required"\]/);
  assert.ok(dashboardJs.includes('readonly aria-readonly="true"'));
  assert.ok(dashboardJs.includes("bindBirdSaleCalculator(getBatch())"));
  assert.ok(dashboardJs.includes("record.amount = calculateBirdSaleAmount(record.quantity, record.unitPrice)"));
  assert.ok(dashboardJs.includes("unitPrice.addEventListener(\"input\""));
  assert.ok(dashboardJs.includes("saleDate.addEventListener(\"change\""));
});


test("Broiler Daily Records page exists and activity rendering tolerates optional containers", () => {
  assert.ok(dashboardHtml.includes('data-page="daily-records"'));
  assert.ok(dashboardHtml.includes('id="activityFilter"'));
  assert.ok(dashboardHtml.includes('id="activityListRecords"'));
  for (const type of ["feed", "weight", "mortality", "health", "expense", "sale"]) {
    assert.ok(dashboardHtml.includes('data-record="' + type + '"'), "Missing daily record action: " + type);
  }
  assert.ok(dashboardJs.includes('if (overviewActivity) overviewActivity.innerHTML = html;'));
  assert.ok(dashboardJs.includes('if (dailyRecordsActivity) dailyRecordsActivity.innerHTML = html;'));
});

test("Broiler growth and financial PDF reports include data-backed visualizations", async () => {
  const pdfSource = await readFile(new URL("../broiler-pdf.js", import.meta.url), "utf8");
  assert.ok(dashboardJs.includes("function reportVisualizations(type, batch, stats = calculate(batch))"));
  assert.ok(dashboardJs.includes("stats.weights || []"));
  assert.ok(dashboardJs.includes("stats.records || []"));
  assert.ok(dashboardJs.includes("visualizations: reportVisualizations(type, batch)"));
  assert.ok(dashboardJs.includes('type: "grouped-bar"'));
  assert.ok(dashboardJs.includes('type: "horizontal-bar"'));
  assert.ok(pdfSource.includes("function appendVisualization(report, visualization)"));
  assert.ok(pdfSource.includes('visualization.type === "line"'));
  assert.ok(pdfSource.includes('visualization.type === "grouped-bar"'));
  assert.ok(pdfSource.includes('visualization.type === "horizontal-bar"'));
  assert.ok(pdfSource.includes("visualizations = []"));
  assert.ok(pdfSource.includes("appendVisualization(report, visualization)"));
  assert.match(dashboardJs, /date > today\(\)/);
});

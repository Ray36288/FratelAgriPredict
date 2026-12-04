import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");
const charts = readFileSync(new URL("../farm-dashboard-charts.js", import.meta.url), "utf8");
const portfolio = readFileSync(new URL("../farm-portfolio.js", import.meta.url), "utf8");

test("farmer overview includes all live graph panels and controls", () => {
  for (const id of ["farmTrendChart","farmFinanceChart","farmExpenseChart","farmBatchChart","farmTrendMetric","farmTrendPeriod","farmTrendBatch"]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing dashboard element ${id}`);
  }
  assert.match(html, /farm-dashboard-charts\.js/);
});

test("portfolio exposes saved broiler batch records and signals completed refreshes", () => {
  assert.match(portfolio, /batches:broilerBatches\(\)/);
  assert.match(portfolio, /agripredict:portfolio-rendered/);
});

test("charts use saved batch records and portfolio transactions, not demo values", () => {
  assert.match(charts, /model\.batches/);
  assert.match(charts, /model\.transactions/);
  assert.match(charts, /averageWeight/);
  assert.match(charts, /record\.type==="mortality"/);
  assert.match(charts, /record\.type==="sale"/);
  assert.doesNotMatch(charts, /sampleData|demoData|mockData/i);
});

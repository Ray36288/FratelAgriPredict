import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const dashboard = await readFile(new URL("../broiler-dashboard.js", import.meta.url), "utf8");
const dashboardHtml = await readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
const feedUI = await readFile(new URL("../broiler-feed-ui.js", import.meta.url), "utf8");
const feedEngine = await readFile(new URL("../broiler-feed.js", import.meta.url), "utf8");
const cloudData = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
const portfolio = await readFile(new URL("../farm-portfolio.js", import.meta.url), "utf8");
const overviewAnalytics = await readFile(new URL("../broiler-overview-analytics.js", import.meta.url), "utf8");

test("Daily Records requires an existing allocation and writes to the canonical feed ledger", () => {
  assert.ok(dashboard.includes('["allocationId", "Batch allocation", "select", "required", []]'));
  assert.ok(dashboard.includes("window.AgriPredictFeed.recordConsumption"));
  assert.ok(dashboard.includes("window.AgriPredictFeedUI.syncConsumptionToBroiler"));
  assert.ok(feedEngine.includes("allocationRemaining,"));
});

test("Feed Management and Daily Records mirror the same canonical consumption record", () => {
  assert.ok(feedUI.includes('source:"feed-consumption"'));
  assert.ok(feedUI.includes("syncConsumptionToBroiler:syncFeedConsumptionToBroiler"));
  assert.ok(feedUI.includes("window.FratelCloud.saveLivestockBatch(batch, \"broiler\")"));
});

test("Daily Records can edit and delete the shared consumption record", () => {
  assert.ok(dashboard.includes("data-feed-record-edit"));
  assert.ok(dashboard.includes("data-feed-record-delete"));
  assert.ok(dashboard.includes("window.AgriPredictFeed.updateConsumption"));
  assert.ok(dashboard.includes("window.AgriPredictFeed.deleteConsumption"));
});

test("historical feed records remain visible without being charged against a new allocation", () => {
  assert.ok(feedUI.includes("function getLegacyFeedRecords()"));
  assert.ok(feedUI.includes('"Legacy / unallocated"'));
  assert.ok(feedUI.includes("not linked to an allocation"));
});

test("deleted feed consumption rows are removed from the cloud snapshot", () => {
  assert.ok(cloudData.includes("const staleConsumptionIds = existingConsumptionRows"));
  assert.ok(cloudData.includes('remove("feed_consumption"'));
});

test("the whole-farm dashboard uses canonical quantities and costs for mirrored feed records", () => {
  assert.ok(portfolio.includes("const canonicalById = new Map"));
  assert.ok(portfolio.includes("const canonical = canonicalById.get(String(record.id))"));
  assert.ok(portfolio.includes('["feed-management", "feed-consumption"].includes(record.source) && !canonical'));
  assert.ok(portfolio.includes("const broilerRecordIds = new Set"));
  assert.ok(feedUI.includes('new CustomEvent("agripredict:farm-records-updated")'));
});

test("the broiler dashboard prefers canonical quantities and ignores stale mirrored rows after deletion", () => {
  assert.ok(dashboard.includes("const canonicalById = new Map"));
  assert.ok(dashboard.includes("const normalisedSaved = saved.map"));
  assert.ok(dashboard.includes('["feed-management", "feed-consumption"].includes(record.source) && !canonical'));
});

test("feed writes cannot save a partial state before cloud hydration finishes", () => {
  assert.ok(feedEngine.includes("if (cloudHydrationPromise) await cloudHydrationPromise"));
  assert.ok(feedEngine.includes("else if (!state.ownerId) await hydrateFromCloud()"));
});


test("recorded broiler sales can be edited without creating a duplicate", async () => {
  const fs = await import("node:fs");
  const source = fs.readFileSync(new URL("../broiler-dashboard.js", import.meta.url), "utf8");
  assert.match(source, /data-sale-record-edit/);
  assert.match(source, /function openBirdSaleEdit/);
  assert.match(source, /priceField\.dataset\.userEdited = "true"/);
  assert.match(source, /Object\.assign\(existingSale, record\)/);
  assert.match(source, /totals\.alive \+ number\(existingSale\?\.quantity\)/);
  assert.match(source, /Bird sale updated in your online farm records/);
});


test("recorded broiler sales expose a confirmed delete action with rollback on save failure", async () => {
  const source = await readFile(new URL("../broiler-dashboard.js", import.meta.url), "utf8");
  assert.match(source, /data-sale-record-delete/);
  assert.match(source, /Delete this bird sale of/);
  assert.match(source, /batch\.records\.splice\(saleIndex, 1\)/);
  assert.match(source, /batch\.records\.splice\(saleIndex, 0, sale\)/);
  assert.match(source, /Bird sale deleted from your online farm records/);
});


test("Price Management is removed while recorded batch financial totals remain", () => {
  assert.doesNotMatch(dashboardHtml, /data-view="prices"|data-page="prices"|Price Management|priceExpenseAllocation/);
  assert.doesNotMatch(dashboard, /function renderExpenseAllocation\(batch\)/);
  assert.match(dashboardHtml, /id="totalCosts"/);
  assert.match(dashboardHtml, /id="totalRevenue"/);
  assert.match(dashboardHtml, /id="profit"/);
});
test("stock movement persistence skips zero tombstones and enforces database precision", async () => {
  const cloud = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
  const feed = await readFile(new URL("../broiler-feed.js", import.meta.url), "utf8");
  assert.match(cloud, /if \(quantity === 0\) return \[\]/);
  assert.match(cloud, /Number\(quantity\.toFixed\(3\)\)/);
  assert.match(feed, /Stock movement quantity must be at least 0\.001/);
  assert.match(feed, /Stock reversal for voided purchase/);
  assert.doesNotMatch(feed, /movement\.quantity = 0/);
});

test("Overview selects the latest valid current-weight record using normalized dates", () => {
  assert.match(dashboard, /number\(record\.averageWeight\) > 0 && isoDate\(record\.date\)/);
  assert.match(dashboard, /isoDate\(a\.date\)\.localeCompare\(isoDate\(b\.date\)\)/);
  assert.match(dashboard, /const latestWeight = weights\.length/);
  assert.match(dashboard, /\$\("#latestWeight"\)\.textContent = stats\.latestWeight/);
  assert.doesNotMatch(dashboard, /\\\\d\{4\}-\\\\d\{2\}-\\\\d\{2\}/);
});

test("Overview financial trend includes actual Feed Management purchase payments without duplicating allocated feed consumption", () => {
  assert.match(overviewAnalytics, /function feedPurchasePaymentTransactions\(\)/);
  assert.match(overviewAnalytics, /purchase\.payments/);
  assert.match(overviewAnalytics, /payment\.date \|\| purchase\.date/);
  assert.match(overviewAnalytics, /purchase\.paidAmount/);
  assert.match(overviewAnalytics, /purchase\.voidedAt/);
  assert.match(overviewAnalytics, /transactions\.push\(\.\.\.feedPurchasePaymentTransactions\(\)\)/);
  assert.match(overviewAnalytics, /!\["feed-management", "feed-consumption"\]\.includes\(String\(record\.source \|\| ""\)\)/);
  assert.match(dashboard, /function feedManagementPayments\(\)/);
  assert.match(dashboard, /\$\("#feedManagementPayments"\)\.textContent = money\(feedManagementPayments\(\)\)/);
  assert.match(dashboardHtml, /id="feedManagementPayments"/);
  assert.match(dashboardHtml, /payments actually recorded in Feed Management/i);
  assert.match(dashboard, /agripredict:feed-data-updated/);
});

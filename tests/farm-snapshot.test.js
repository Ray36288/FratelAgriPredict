import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const dashboard=await readFile(new URL("../broiler-dashboard.html",import.meta.url),"utf8");
const dashboardJS=await readFile(new URL("../broiler-dashboard.js",import.meta.url),"utf8");
const intelligence=await readFile(new URL("../agri-forecast-intelligence.js",import.meta.url),"utf8");

test("Forecast replaces the ingredient price outlook panel with a live Farm Snapshot",()=>{
  assert.match(dashboard,/01 · FARM SNAPSHOT/);
  assert.match(dashboard,/id="afiFarmSnapshotBatch"/);
  assert.match(dashboard,/id="afiFarmSnapshotDays"/);
  assert.match(dashboard,/id="afiFarmSnapshotResults"/);
  assert.doesNotMatch(dashboard,/PRICE INTELLIGENCE|id="afiPriceSummary"|id="afiPriceChart"/);
});

test("Farm Snapshot reuses the saved per-bird intake curve and live flock forecast",()=>{
  assert.match(dashboardJS,/getFarmSnapshot: \(batchId, daysToCompletion\)/);
  assert.match(dashboardJS,/estimateBatchFeedRange\(batch, requestedDays, true, true\)/);
  assert.match(dashboardJS,/remainingFeedRequirementKg: completeFeedRequirement \? estimate\.projected : null/);
  assert.match(dashboardJS,/feedConsumedKg,/);
  assert.match(dashboardJS,/allocatedFeedRemainingKg/);
  assert.match(dashboardJS,/stageCost\.cost/);
});

test("Farm Snapshot responds to batch and completion-day changes and displays spent feed separately",()=>{
  assert.match(intelligence,/function renderFarmSnapshot\(\)/);
  assert.match(intelligence,/afiFarmSnapshotBatch.*addEventListener\("change"/s);
  assert.match(intelligence,/afiFarmSnapshotDays.*addEventListener\("input"/s);
  assert.match(intelligence,/Feed consumed to date/);
  assert.match(intelligence,/Recorded feed value used/);
  assert.match(intelligence,/Estimated remaining feed cost/);
  assert.match(intelligence,/today’s recorded feed consumption is deducted/i);
});

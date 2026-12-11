import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const dashboard = await readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8");
const dashboardJS = await readFile(new URL("../broiler-dashboard.js", import.meta.url), "utf8");

test("Growth, Predictions and Forecast Intelligence are removed from navigation and pages", () => {
  for (const view of ["growth", "predictions", "forecasting"]) {
    assert.doesNotMatch(dashboard, new RegExp('data-view="' + view + '"'));
    assert.doesNotMatch(dashboard, new RegExp('data-page="' + view + '"'));
  }
  assert.doesNotMatch(dashboard, /Growth &amp; Progress|<h1>Predictions<\/h1>|Forecasting Intelligence/);
  assert.doesNotMatch(dashboard, /agri-forecast-intelligence\.js|afiFarmSnapshot/);
  assert.doesNotMatch(dashboardJS, /renderGrowth\(|renderPredictions|getFeedAvailabilityForecast/);
  assert.match(dashboard, /id="growthChart"/);
  assert.match(dashboard, /id="variablesPage"/);
});

test("Overview displays the remaining feed cost using the farm snapshot calculation", () => {
  assert.match(dashboard, /id="remainingFeedCost"/);
  assert.match(dashboard, /id="remainingFeedCostNote"/);
  assert.match(dashboardJS, /getFarmSnapshot: \(batchId, daysToCompletion\)/);
  assert.match(dashboardJS, /remainingFeedCost: completeFeedCost \? stageCost\.cost : null/);
  assert.match(dashboardJS, /const feedSnapshot = window\.FratelAgriPredictDashboard\?\.getFarmSnapshot\?\.\(batch\.id\)/);
  assert.match(dashboardJS, /money\(feedSnapshot\.remainingFeedCost\)/);
  assert.match(dashboardJS, /estimateBatchFeedRange\(batch, requestedDays, true, true\)/);
});

test("Remaining feed cost is unavailable until required intake and formula costs are complete", () => {
  assert.match(dashboardJS, /const completeFeedRequirement = estimate\.projected != null/);
  assert.match(dashboardJS, /const completeFeedCost = completeFeedRequirement && stageCost\.cost != null/);
  assert.match(dashboardJS, /estimateStageFeedCost\(estimate\.dailyRows \|\| \[\]\)/);
  assert.match(dashboardJS, /missingDays: estimate\.missingDays \|\| \[\]/);
  assert.match(dashboardJS, /missingCostStages: stageCost\.missingStages \|\| \[\]/);
  assert.match(dashboardJS, /todayFeedConsumed/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");

test("Supabase upserts do not fetch changed rows unless a caller explicitly asks", () => {
  const start = source.indexOf("async function upsert(");
  const end = source.indexOf("\n  async function update(", start);
  assert.ok(start >= 0 && end > start, "Shared upsert helper is missing");
  const helper = source.slice(start, end);
  assert.match(helper, /returning = null/);
  assert.match(helper, /if\s*\(returning\)\s*request\s*=\s*request\.select\(returning\)/);
  assert.ok(!/upsert\(rows, options\)\.select\(returning\)/.test(helper));
  assert.match(source, /\], "enterprise_id", "\*"/, "Workbook model must still request the saved row");
});

test("feed saves diff against a per-user baseline instead of re-upserting unchanged rows", () => {
  assert.match(source, /const feedSnapshotsByUser = new Map\(\)/);
  assert.match(source, /function changedFeedRows\(rows, previousRows\)/);
  assert.match(source, /const changedIngredients = changedFeedRows\(ingredients, baseline\?\.ingredients\)/);
  assert.match(source, /const changedConsumption = changedFeedRows\(consumption, baseline\?\.consumption\)/);
  assert.match(source, /feedSnapshotsByUser\.set\(user\.id, cloneFeedSnapshot\(loadedState\)\)/);
  assert.match(source, /if\s*\(currentUser\?\.id !== nextUser\?\.id\) feedSnapshotsByUser\.clear\(\)/, "Only account changes should invalidate cached feed state");
});

test("formula ingredient rows are reconciled in bulk, not in a per-formula request loop", () => {
  const start = source.indexOf("async function saveFeedState(");
  const end = source.indexOf("async function loadFeedState(", start);
  assert.ok(start >= 0 && end > start, "Feed save function is missing");
  const saver = source.slice(start, end);
  assert.match(saver, /query => query\.in\("formula_version_id", changedFormulaIds\)/);
  assert.match(saver, /await upsert\("feed_formula_items", itemRows, "id"\)/);
  assert.ok(!/for\s*\(const formula of formulas\)\s*\{[\s\S]{0,500}select\("feed_formula_items"/.test(saver));
});

test("feed hydration requests only fields it uses and overlaps broiler batch loading", () => {
  assert.match(source, /const livestockBatchLoadPromises = new Map\(\)/);
  assert.match(source, /if \(pending\) return pending/);
  const start = source.indexOf("async function loadFeedState(");
  const end = source.indexOf("async function saveForecastRun(", start);
  assert.ok(start >= 0 && end > start, "Feed load function is missing");
  const loader = source.slice(start, end);
  assert.match(loader, /const batchesPromise = loadLivestockBatches\("broiler", createIfMissing\)/);
  assert.match(loader, /const \\[([\\s\\S]*?)\\bbatches\\]\\s*=\\s*await Promise\\.all\\(\\[/);
  assert.match(loader, /batchesPromise\\s*\\]\\);/);
  assert.match(loader, /select\("feed_ingredients", "id,name,category,unit,current_price/);
  assert.ok(!/select\("feed_ingredients", "\*"/.test(loader));
  assert.match(loader, /const ingredientById = new Map/);
  assert.match(loader, /const formulaById = new Map/);
});

test("broiler feed navigation refreshes the feed module batch ID cache", async () => {
  const dashboard = await readFile(new URL("../broiler-dashboard.js", import.meta.url), "utf8");
  assert.match(dashboard, /AgriPredictFeed\?\.setBatches\?\.\(data\.batches, activeBatchId\)/);
});

test("workspace startup renders the dashboard only through navigation", async () => {
  const dashboard = await readFile(new URL("../broiler-dashboard.js", import.meta.url), "utf8");
  const start = dashboard.indexOf("function openWorkspace()");
  const end = dashboard.indexOf("function populateBatchSelect()", start);
  assert.ok(start >= 0 && end > start, "Workspace opening function is missing");
  const opener = dashboard.slice(start, end);
  assert.match(opener, /navigate\("home"\)/);
  assert.ok(!/renderDashboard\(\)/.test(opener), "Startup should not render home twice");
});

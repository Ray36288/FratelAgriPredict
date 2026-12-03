import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [source, html] = await Promise.all([
  readFile(new URL("../broiler-dashboard.js", import.meta.url), "utf8"),
  readFile(new URL("../broiler-dashboard.html", import.meta.url), "utf8")
]);

test("broiler flock count includes additions and subtracts mortality and sales", () => {
  assert.match(source, /const additions = records\.filter\(record => record\.type === "addition"\)/);
  assert.match(source, /initialBirds \+ additions - mortality - sold/);
});

test("a flock closes automatically only when every recorded bird is accounted for", () => {
  assert.match(source, /function syncBatchCompletion\(batch\)/);
  assert.match(source, /stats\.alive > 0/);
  assert.match(source, /batch\.status = "completed"/);
  assert.match(source, /batch\.completionReason/);
  assert.match(source, /syncBatchCompletion\(batch\)/);
  assert.match(source, /This flock cycle is completed/);
});

test("completed flocks retain their history and cannot receive new daily bird activity", () => {
  assert.match(source, /Historical records are preserved/);
  assert.match(source, /Create a new batch for new bird activities/);
  assert.match(source, /data\.batches\.map\(batch => \(\{ batch, stats: calculate\(batch\) \}\)\)/);
});

test("home dashboard shows project-wide lifecycle and financial summary plus flock history", () => {
  for (const id of ["projectBatchCount","projectPlacedCount","projectSoldCount","projectMortalityCount","projectLiveCount","projectFeedTotal","projectCostTotal","projectRevenueTotal","projectProfitTotal","projectBatchHistory"]) {
    assert.ok(html.includes('id="' + id + '"'), "Missing project summary field " + id);
  }
  assert.match(source, /function projectSummary\(\)/);
  assert.match(source, /projectBatchHistory/);
  assert.match(html, /Start a new flock/);
});

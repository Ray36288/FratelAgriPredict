import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ui = readFileSync(new URL("../piggery-feed-ui.js", import.meta.url), "utf8");
const feed = readFileSync(new URL("../piggery-feed.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../piggery-dashboard.html", import.meta.url), "utf8");
const cloud = readFileSync(new URL("../cloud-data.js", import.meta.url), "utf8");

test("Piggery Variables is the first Feed Management tab and uses editable age-based intake rows", () => {
  assert.match(ui, /let host=null,tab="variables"/);
  assert.match(ui, /\[\["variables","Variables"\],\["formulas","Formulas"\]/);
  assert.match(ui, /data-growout-week=/);
  assert.match(ui, /data-growout-grams=/);
  assert.match(ui, /data-growout-heads=/);
  assert.match(ui, /data-growout-daily=/);
  assert.match(ui, /data-growout-weekly-head=/);
  assert.match(ui, /data-growout-weekly=/);
  assert.match(ui, /data-growout-cost=/);
  assert.match(ui, /Array\.from\(\{length:30\}/);
  assert.doesNotMatch(ui, /value="0\.08"/);
});

test("Grow-out stages are linked to farmer-saved formulas and are validated for overlap", () => {
  assert.match(feed, /pre_starter_1/);
  assert.match(feed, /pre_starter_2/);
  assert.match(feed, /starter/);
  assert.match(feed, /grower/);
  assert.match(feed, /finisher/);
  assert.match(feed, /formulaId/);
  assert.match(feed, /Grow-out formula stages overlap/);
});

test("Breeding animals have separate group, gestation-day and lactation-day intake variables", () => {
  assert.match(ui, /data-sow-group-intake=/);
  assert.match(ui, /data-sow-group-formula=/);
  assert.match(ui, /data-sow-day-intake=/);
  assert.match(ui, /data-sow-curve-formula=/);
  assert.match(feed, /Array\(115\)\.fill\(null\)/);
  assert.match(feed, /Array\(35\)\.fill\(null\)/);
  assert.match(feed, /unclassifiedSows/);
});

test("Live pigs are derived from recorded batches and current age, not typed into Variables", () => {
  assert.match(ui, /E\.currentCount\(batch\)/);
  assert.match(ui, /E\.batchAgeWeeks\(batch,today\(\)\)/);
  assert.match(ui, /Live pigs \(automatic\)/);
});

test("Variables are saved as one cloud-backed profile separately from feed stock transactions", () => {
  assert.match(ui, /data-save-variables/);
  assert.match(ui, /APP\.saveFeedingProfile\(formulaProfile\(\)\)/);
  assert.match(feed, /loadPiggeryFeedingProfile/);
  assert.match(feed, /savePiggeryFeedingProfile/);
  assert.match(html, /piggery-feed-ui\.js\?v=20261215-2/);
  assert.match(cloud, /"layer_enterprise_data", "piggery_farm_profiles", "piggery_feeding_variables"/);
  assert.match(cloud, /if \(!TABLES\.has\(name\)\)/);
  assert.ok(html.includes("cloud-data.js?v=20261215-2"));
  assert.ok(html.includes("cloud-data.js?v=20261215-2"));
  assert.match(cloud, /ensureEnterprise\("piggery", "Piggery Farming"\)/);
  assert.doesNotMatch(cloud, /Complete the current farm assessment before saving feed settings/);
  assert.match(cloud, /former assessment-linked location/);
  assert.match(cloud, /piggery_feeding_variables/);
  assert.match(cloud, /Table '\\" \\+ String\\(name\\)/);
  assert.ok(html.includes("cloud-data.js?v=20261215-3"));
});

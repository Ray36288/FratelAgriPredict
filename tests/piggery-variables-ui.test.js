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

test("Lactating sows appear in Breeding stock and use the separate day-based lactation curve", () => {
  assert.match(ui, /lactatingSows:0/);
  assert.match(ui, /groups\.lactatingSows\+\+/);
  assert.match(ui, /\["lactatingSows","Lactating sows"\]/);
  assert.match(ui, /if\(key==="lactatingSows"\)/);
  assert.match(ui, /Daily intake and formula are managed in the Lactation section below/);
  assert.match(ui, /Lactating sows · intake by day after farrowing/);
});

test("Piggery Variables automatically save intake and formula edits without a manual save click", () => {
  assert.match(ui, /function scheduleVariablesAutosave\(delay=700\)/);
  assert.match(ui, /variablesEditRevision\+\+/);
  assert.match(ui, /saveVariablesNow\(\)\.catch/);
  assert.match(ui, /function saveVariablesNow\(force=false\)/);
  assert.match(ui, /scheduleVariablesAutosave\(\);draw\(\);return;/);
  assert.match(ui, /It is now safe to refresh/);
  assert.match(ui, /focusout/);
  assert.match(ui, /function cacheVariablesDraft\(\)/);
  assert.match(ui, /localStorage\.setItem/);
  assert.match(ui, /function restoreLocalVariablesDraft\(\)/);
  assert.match(ui, /restoreLocalVariablesDraft\(\)/);
  assert.match(ui, /clearVariablesDraft\(\)/);
});

test("A change made during a cloud save is retained for the next autosave", () => {
  assert.match(feed, /const sourceProfile = profile/);
  assert.match(feed, /const latestLocalProfile = normaliseFeedingProfile\(sourceProfile\)/);
  assert.match(feed, /JSON\.stringify\(latestLocalProfile\) !== JSON\.stringify\(nextProfile\)/);
  assert.match(feed, /changedDuringSave\s*\?\s*latestLocalProfile/);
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
  assert.ok(cloud.includes('"piggery_feeding_variables"'));
  assert.ok(cloud.includes("String(name)"));
  assert.ok(cloud.includes('ensureEnterprise("piggery", "Piggery Farming")'));
  assert.doesNotMatch(cloud, /Complete the current farm assessment before saving feed settings/);
  assert.ok(cloud.includes("former assessment-linked location"));
  assert.ok(html.includes("cloud-data.js?v=20261216-2"));
  assert.match(html, /piggery-feed-ui\.js\?v=20261215-7/);
});


test("Feed Management Variables render helpers are defined and action notifications use the correct helper", () => {
  assert.match(ui, /function selectHtml\(name,options,value=""/);
  assert.match(ui, /function notify\(msg,error=false\)/);
  assert.doesNotMatch(ui, /\bnotice\(/);
  assert.match(html, /piggery-feed-ui\.js\?v=20261215-7/);
});
test("The Feed Management refresh action waits for pending Variables autosave before reloading cloud data", () => {
  const clickStart = ui.indexOf("async function click(e)");
  const clickEnd = ui.indexOf("function change(e)", clickStart);
  const handler = ui.slice(clickStart, clickEnd);
  const refreshStart = handler.indexOf('if(t.closest("[data-pig-feed-refresh]"))');
  const refreshEnd = handler.indexOf('if(t.closest("[data-save-variables]"))', refreshStart);
  const refresh = handler.slice(refreshStart, refreshEnd);
  assert.ok(refreshStart >= 0 && refreshEnd > refreshStart);
  assert.ok(refresh.indexOf('await saveVariablesNow()') < refresh.indexOf('await APP.reload()'));
});

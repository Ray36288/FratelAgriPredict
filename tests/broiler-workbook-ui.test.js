import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../broiler-workbook-intelligence.js", import.meta.url), "utf8");
const engine = await readFile(new URL("../broiler-workbook-engine.js", import.meta.url), "utf8");

test("every visible Daily Feed Planner dropdown is present", () => {
  for (const id of ["bwiFlockSource", "bwiStage", "bwiWeek7Stage", "bwiIngredient", "bwiSellWeek", "bwiModalFeedSource"]) {
    assert.ok(source.includes(`id=\\"${id}\\"`) || source.includes(`id="${id}"`), `Missing dropdown ${id}`);
  }
});

test("planner dropdown changes are handled inside the planner in capture phase", () => {
  const start = source.indexOf('planner.addEventListener("change"');
  const end = source.indexOf('planner.addEventListener("input"', start);
  assert.ok(start >= 0 && end > start, "Planner change handler is not bound");
  const handler = source.slice(start, end);
  for (const id of ["bwiFlockSource", "bwiStage", "bwiWeek7Stage", "bwiIngredient", "bwiSellWeek"]) {
    assert.ok(handler.includes(`t.id==="${id}"`) || handler.includes(`"${id}"`), `Dropdown ${id} is not routed by the change handler`);
  }
  assert.match(handler, /},true\);?\s*$/);
  assert.match(source, /planner\.addEventListener\("click"/);
});

test("dynamic formula and bird-count controls are routed through the same planner handler", () => {
  assert.ok(source.includes('[data-kg],[data-price],[data-intake-day],[data-days],[data-birds],[data-laying],[data-eggdays]'));
  assert.ok(source.includes('if(t.dataset.birds&&$("#bwiFlockSource"))$("#bwiFlockSource").value="manual"'));
  assert.ok(source.includes('function renderManualBirdCounts()'));
});

test("automatic mode cannot silently substitute unrelated manual counts", () => {
  assert.match(source, /if\(source==="batch"\)\{if\(!batch\)throw new Error\("Automatic bird counts need a selected Broiler batch/);
  assert.ok(source.includes('buildFlockScheduleFromBatch(model,batch)'));
  assert.ok(engine.includes("function buildFlockScheduleFromBatch"));
});

test("switching back to the planner does not reload over unsaved edits", () => {
  assert.match(source, /if\(e\.target\.closest\('\[data-feed-tab="workbook"\]'\)\)setTimeout\(\(\)=>\{render\(\);syncFlock\(\);\},0\)/);
});

test("save and use-selected-batch buttons are bound directly to the planner", () => {
  assert.ok(source.includes('planner.addEventListener("click"'));
  assert.ok(source.includes('target.closest("#bwiSave")'));
  assert.ok(source.includes('target.closest("#bwiUseFlock")'));
});

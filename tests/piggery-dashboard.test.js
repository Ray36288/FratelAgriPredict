import test from "node:test";
import assert from "node:assert/strict";
import "../piggery-engine.js";

const E = globalThis.FratelPiggeryEngine;
assert.ok(E, "Piggery engine must be available globally");

test("current animal count respects additions, deaths, sales and source-batch transfers", () => {
  const batch = {
    id: "grower-1", initialBirds: 20, records: [
      { type: "addition", quantity: 2 },
      { type: "mortality", quantity: 1 },
      { type: "sale", quantity: 3 },
      { type: "transfer", direction: "out", quantity: 4 }
    ]
  };
  assert.equal(E.currentCount(batch), 14);
});

test("a receiving batch opening count is not double-counted by its transfer link", () => {
  const target = {
    id: "weaner-1", initialBirds: 8,
    records: [{ type: "transfer", direction: "in", quantity: 8 }]
  };
  assert.equal(E.currentCount(target), 8);
});

test("farm summary keeps production categories separate and aggregates recorded money", () => {
  const batches = [
    { id: "mothers", kind: "mothers", initialBirds: 10, records: [
      { type: "farrowing", date: "2026-11-10", totalBorn: 12, bornAlive: 10, stillborn: 2 },
      { type: "feed", quantity: 30, amount: 90000 }
    ] },
    { id: "litter", kind: "piglets", initialBirds: 10, records: [
      { type: "mortality", quantity: 1 },
      { type: "sale", quantity: 2, amount: 80000 }
    ] },
    { id: "growers", kind: "growers", initialBirds: 7, records: [] }
  ];
  const summary = E.farmSummary(batches);
  assert.equal(summary.mothers, 10);
  assert.equal(summary.piglets, 9);
  assert.equal(summary.growers, 7);
  assert.equal(summary.totalLiveAnimals, 26);
  assert.equal(summary.totalLitters, 1);
  assert.equal(summary.bornAlive, 10);
  assert.equal(summary.stillborn, 2);
  assert.equal(summary.costs, 90000);
  assert.equal(summary.revenue, 80000);
  assert.equal(summary.knownNet, -10000);
});

test("expected farrowing estimate adds 114 calendar days and rejects invalid dates", () => {
  assert.equal(E.addDays("2026-11-29", 114), "2027-03-23");
  assert.throws(() => E.addDays("2026-02-30", 114), /not valid/i);
});

test("genealogy retains source and mother relationships across later transfers", () => {
  const mother = { id: "mother-A", name: "Mother Batch A", kind: "mothers" };
  const litter = {
    id: "litter-A1", name: "Litter A1", kind: "piglets",
    motherBatchId: mother.id, motherSowTag: "SOW-01", sourceBatchId: mother.id
  };
  const grower = {
    id: "grower-A1", name: "Grower A1", kind: "growers",
    motherBatchId: mother.id, motherSowTag: "SOW-01", sourceBatchId: litter.id
  };
  const chain = E.lineage(grower, [mother, litter, grower]);
  assert.deepEqual(chain.map(item => item.id), ["mother-A", "litter-A1", "grower-A1"]);
  assert.equal(chain[1].motherSowTag, "SOW-01");
});

test("upcoming farrowing list uses confirmed pregnant sows and requested date window", () => {
  const batches = [{
    id: "mother-A", name: "Mother Batch A", sows: [
      { id: "s1", tag: "SOW-01", status: "pregnant", expectedFarrowingDate: "2026-12-10" },
      { id: "s2", tag: "SOW-02", status: "served", expectedFarrowingDate: "2026-12-12" },
      { id: "s3", tag: "SOW-03", status: "pregnant", expectedFarrowingDate: "2027-01-20" }
    ]
  }];
  const due = E.upcomingFarrowings(batches, "2026-12-01", "2026-12-31");
  assert.deepEqual(due.map(item => item.tag), ["SOW-01"]);
});

test("record validation rejects impossible dates, negative values and missing feed quantities", () => {
  assert.throws(() => E.validateRecord({ type: "health", date: "2026-02-30", quantity: 0 }), /calendar date/i);
  assert.throws(() => E.validateRecord({ type: "expense", date: "2026-11-29", quantity: -1 }), /negative/i);
  assert.throws(() => E.validateRecord({ type: "feed", date: "2026-11-29", quantity: 0 }), /positive feed quantity/i);
  assert.equal(E.validateRecord({ type: "health", date: "2026-11-29", quantity: 0 }), true);
});

test("piggery dashboard saves its own enterprise and renders independent batch workflows", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../piggery-dashboard.js", import.meta.url), "utf8");
  const cloud = await readFile(new URL("../cloud-data.js", import.meta.url), "utf8");
  const routing = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.ok(source.includes('loadLivestockBatches("piggery",true)'));
  assert.ok(source.includes('saveLivestockBatch(clean,"piggery")'));
  assert.ok(source.includes('kind:"piglets"'));
  assert.ok(source.includes("motherSowId"));
  assert.ok(source.includes("motherBatchId"));
  assert.ok(source.includes("function renderGenealogy()"));
  assert.ok(source.includes("function renderPerformance()"));
  assert.ok(source.includes("function renderRecords()"));
  assert.ok(source.includes('type:"transfer",direction:"out"'));
  assert.ok(source.includes('type:"transfer",direction:"in"'));
  assert.ok(cloud.includes('species: livestockSpecies(enterpriseKey)'));
  assert.ok(cloud.includes('enterpriseType === "piggery"') === false); // The normaliser maps pig/pigs to the piggery enterprise.
  assert.ok(cloud.includes('record.direction === "out"'));
  assert.ok(routing.includes('piggery: "piggery-dashboard.html"'));
});

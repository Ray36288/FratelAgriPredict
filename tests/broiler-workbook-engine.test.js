import test from "node:test";
import assert from "node:assert/strict";
import "../broiler-workbook-engine.js";

const E = globalThis.FratelBroilerWorkbook;
const formula = (id="formula-a") => ({
  id, status:"active", name:"Farm Starter", stage:"Starter",
  totalWeight:100, costPerKg:1500,
  items:[
    {ingredientId:"maize",name:"Maize",quantity:50,unitPrice:1000},
    {ingredientId:"soya",name:"Soya",quantity:50,unitPrice:2000}
  ]
});
const completeWeek = (model,index=0,birds=100,intakeKg=0.025) => {
  model.birdCountByWeek[index]=birds;
  model.weeklySchedule[index].dailyIntakesKgPerBird=Array(7).fill(intakeKg);
  model.weeklySchedule[index].farmFormulaId="formula-a";
};

test("new plans contain no default ingredients, prices, ration quantities or daily intake assumptions",()=>{
  const model=E.createDefaultModel();
  assert.deepEqual(model.ingredients,[]);
  assert.deepEqual(model.stages,[]);
  assert.equal(model.planEndAgeDays,null);
  assert.ok(model.birdCountByWeek.every(value=>value==null));
  assert.ok(model.weeklySchedule.every(week=>week.dailyIntakesKgPerBird.every(value=>value==null)));
  assert.ok(model.weeklySchedule.every(week=>week.farmFormulaId==null));
});

test("missing daily intake prevents feed quantity and cost projections",()=>{
  const model=E.createDefaultModel();
  model.planEndAgeDays=7;
  model.birdCountByWeek[0]=100;
  model.weeklySchedule[0].farmFormulaId="formula-a";
  const result=E.calculate(model,{farmFormulas:[formula()]});
  assert.equal(result.weeks[0].inputComplete,false);
  assert.equal(result.weeks[0].totalFeedKg,null);
  assert.equal(result.weeks[0].totalFeedCost,null);
  assert.equal(result.totals.feedKg,null);
  assert.equal(result.totals.knownFeedCost,null);
  assert.ok(result.warnings.some(message=>message.includes("missing daily intake")));
});

test("daily feed quantity can be calculated from farmer-entered grams and live birds, without a formula cost",()=>{
  const model=E.createDefaultModel();
  model.planEndAgeDays=7;
  model.birdCountByWeek[0]=100;
  model.weeklySchedule[0].dailyIntakesKgPerBird=Array(7).fill(0.025);
  const result=E.calculate(model);
  assert.equal(result.weeks[0].inputComplete,true);
  assert.equal(result.weeks[0].totalFeedKg,17.5);
  assert.equal(result.weeks[0].totalFeedCost,null);
  assert.equal(result.totals.feedCost,null);
  assert.equal(result.totals.knownFeedCost,null);
});

test("a farmer-created formula prices the feed plan and ingredient demand",()=>{
  const model=E.createDefaultModel();
  model.planEndAgeDays=7;
  completeWeek(model);
  const result=E.calculate(model,{farmFormulas:[formula()]});
  assert.equal(result.weeks[0].formulaValid,true);
  assert.equal(result.weeks[0].totalFeedKg,17.5);
  assert.equal(result.weeks[0].costPerKg,1500);
  assert.equal(result.weeks[0].totalFeedCost,26250);
  assert.equal(result.weeks[0].feedCostPerBird,262.5);
  assert.equal(result.weeks[0].ingredientRows.length,2);
  assert.equal(result.weeks[0].ingredientRows[0].quantityKg,8.75);
  assert.equal(result.totals.feedKg,17.5);
  assert.equal(result.totals.feedCost,26250);
  assert.equal(result.totals.feedCostComplete,true);
});

test("an incomplete daily schedule is not silently filled with zero",()=>{
  const model=E.createDefaultModel();
  model.planEndAgeDays=7;
  completeWeek(model);
  model.weeklySchedule[0].dailyIntakesKgPerBird[3]=null;
  const result=E.calculate(model,{farmFormulas:[formula()]});
  assert.equal(result.weeks[0].inputComplete,false);
  assert.equal(result.weeks[0].totalFeedKg,null);
  assert.equal(result.weeks[0].totalFeedCost,null);
  assert.equal(result.totals.feedCost,null);
  assert.equal(result.totals.feedCostComplete,false);
  assert.ok(result.warnings.some(message=>message.includes("missing daily intake")));
});

test("formula coverage counts only an active farmer-created formula",()=>{
  const model=E.createDefaultModel();
  model.planEndAgeDays=7;
  completeWeek(model);
  const result=E.calculate(model,{farmFormulas:[]});
  assert.equal(result.weeks[0].formulaValid,false);
  assert.equal(result.weeks[0].totalFeedCost,null);
  assert.equal(result.totals.formulaCoverage,0);
  assert.ok(result.warnings.some(message=>message.includes("no active farmer-created feed formula")));
});

test("batch feeding plan starts from current age, uses hatch date and stops at target harvest age",()=>{
  const model=E.createDefaultModel();
  model.weeklySchedule.forEach(week=>week.dailyIntakesKgPerBird=Array(7).fill(0.01));
  const batch={
    initialBirds:1000,
    hatchDate:"2026-12-01",
    placementDate:"2026-12-03",
    targetAgeDays:10,
    records:[{type:"sale",date:"2026-12-04",quantity:100}]
  };
  const schedule=E.buildFlockScheduleFromBatch(model,batch,{asOfDate:"2026-12-06",startAtCurrentAge:true});
  assert.equal(schedule.currentAgeDays,6);
  assert.equal(schedule.targetAgeDays,10);
  assert.equal(schedule.planStartAgeDays,6);
  assert.equal(schedule.planDays,5);
  assert.equal(schedule.model.weeklySchedule.length,2);
  assert.equal(schedule.model.birdCountByWeek[0],1000);
  assert.equal(schedule.model.birdCountByWeek[1],900);
  const result=E.calculate(schedule.model,{flockEvents:schedule.flockEvents});
  assert.deepEqual(result.weeks.filter(week=>week.days>0).map(week=>week.dailyRows.map(row=>row.ageDay)),[[6,7],[8,9,10]]);
  assert.deepEqual(result.weeks[0].dailyRows.map(row=>row.birds),[900,900]);
  assert.deepEqual(result.weeks[1].dailyRows.map(row=>row.birds),[900,900,900]);
});

test("feed planner can use placement date for an older batch without a saved hatch date",()=>{
  const model=E.createDefaultModel();
  const schedule=E.buildFlockScheduleFromBatch(model,{initialBirds:100,placementDate:"2026-12-01",targetAgeDays:35,records:[]},{asOfDate:"2026-12-05",startAtCurrentAge:true});
  assert.equal(schedule.ageBasis,"placement-date");
  assert.equal(schedule.currentAgeDays,5);
  assert.equal(schedule.targetAgeDays,35);
});

test("batch schedule uses target harvest age even when a previously saved harvest date conflicts",()=>{
  const model=E.createDefaultModel();
  const schedule=E.buildFlockScheduleFromBatch(model,{
    initialBirds:1000,initialAgeDays:1,hatchDate:"2026-11-29",
    placementDate:"2026-11-29",targetMarketDate:"2026-12-08",
    targetAgeDays:35,records:[]
  },{asOfDate:"2026-12-06",startAtCurrentAge:true});
  assert.equal(schedule.ageBasis,"placement-date-and-initial-age");
  assert.equal(schedule.currentAgeDays,8);
  assert.equal(schedule.targetAgeDays,35);
  assert.equal(schedule.planStartAgeDays,8);
  assert.equal(schedule.planDays,28);
});

test("older chicks retain their initial age when age advances from farm placement",()=>{
  const model=E.createDefaultModel();
  const schedule=E.buildFlockScheduleFromBatch(model,{
    initialBirds:500,initialAgeDays:15,placementDate:"2026-11-29",
    targetAgeDays:35,records:[]
  },{asOfDate:"2026-12-06",startAtCurrentAge:true});
  assert.equal(schedule.currentAgeDays,22);
  assert.equal(schedule.planStartAgeDays,22);
  assert.equal(schedule.targetAgeDays,35);
});

test("feed planner uses target age instead of a stale conflicting target market date",()=>{
  const model=E.createDefaultModel();
  const schedule=E.buildFlockScheduleFromBatch(model,{
    initialBirds:100,
    hatchDate:"2026-12-01T00:00:00.000Z",
    placementDate:"2026-12-03",
    targetMarketDate:"2026-12-10T00:00:00.000Z",
    targetAgeDays:45,
    records:[]
  },{asOfDate:"2026-12-06",startAtCurrentAge:true});
  assert.equal(schedule.ageBasis,"hatch-date");
  assert.equal(schedule.currentAgeDays,6);
  assert.equal(schedule.targetAgeDays,45);
  assert.equal(schedule.planStartAgeDays,6);
  assert.equal(schedule.planDays,40);
});

test("feed planner does not infer target age from a saved market date when target age is missing",()=>{
  const model=E.createDefaultModel();
  const schedule=E.buildFlockScheduleFromBatch(model,{
    initialBirds:100,placementDate:"2026-12-03",targetMarketDate:"2026-12-10",records:[]
  },{asOfDate:"2026-12-06",startAtCurrentAge:true});
  assert.throws(
    ()=>E.buildFlockScheduleFromBatch(E.createDefaultModel(),{
      initialBirds:100,placementDate:"2026-12-03",targetMarketDate:"2026-12-10",records:[]
    },{asOfDate:"2026-12-06",startAtCurrentAge:true}),
    /target harvest age in Batch Information/
  );
});

test("feed planner rejects an invalid hatch-to-placement date order and missing target age",()=>{
  const model=E.createDefaultModel();
  assert.throws(
    ()=>E.buildFlockScheduleFromBatch(model,{initialBirds:100,hatchDate:"2026-12-05",placementDate:"2026-12-04",targetAgeDays:35,records:[]}),
    /earlier than the hatch date/
  );
  assert.throws(
    ()=>E.buildFlockScheduleFromBatch(model,{initialBirds:100,hatchDate:"2026-12-01",placementDate:"2026-12-03",records:[]}),
    /target harvest age/
  );
});

test("manual feeding plan respects the farmer-entered target and partial final week",()=>{
  const model=E.createDefaultModel();
  model.planStartAgeDays=1;
  model.planEndAgeDays=9;
  model.weeklySchedule[0].dailyIntakesKgPerBird=Array(7).fill(0.01);
  model.weeklySchedule[1].dailyIntakesKgPerBird=Array(7).fill(0.02);
  model.birdCountByWeek=[100,100];
  const result=E.calculate(model);
  assert.deepEqual(result.weeks.filter(week=>week.days>0).map(week=>week.days),[7,2]);
  assert.equal(result.totals.plannedDays,9);
  assert.equal(result.totals.feedKg,11);
});

test("break-even calculator uses only supplied costs",()=>{
  const result=E.calculateBreakEvenSalePrice({
    birdsToSell:10,accumulatedCostPerBird:2500,saleCostsTotal:500,
    otherAllocatedCostsTotal:1000,profitMarginPercent:10
  });
  assert.equal(result.breakEvenPerBird,2650);
  assert.ok(Math.abs(result.suggestedPricePerBird-2915)<1e-9);
});

test("batch cost allocation requires confirmed actual chick and farm costs",()=>{
  assert.throws(()=>E.calculateBatchCostAllocation({
    batch:{initialBirds:10,chickCost:100,records:[]},
    saleDate:"2026-12-06",feedCostTotal:0,allCostsConfirmed:false
  }),/Confirm that all chick/);
  assert.throws(()=>E.calculateBatchCostAllocation({
    batch:{initialBirds:10,records:[]},
    saleDate:"2026-12-06",feedCostTotal:0,allCostsConfirmed:true
  }),/actual chick purchase cost/);
});

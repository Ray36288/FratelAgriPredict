import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../piggery-project-calculator-engine.js", import.meta.url), "utf8");
const context = { window: {} };
vm.runInNewContext(source, context);
const Engine = context.window.FratelPiggeryProjectCalculatorEngine;

const formula = {
  id: "f1",
  name: "Grower blend",
  stage: "growers",
  items: [
    { ingredientId: "maize", name: "Maize", quantity: 80, unitPrice: 1000 },
    { ingredientId: "soy", name: "Soy meal", quantity: 20, unitPrice: 2000 }
  ]
};
const secondFormula = {
  id: "f2",
  name: "Finisher blend",
  stage: "finishers",
  items: [
    { ingredientId: "maize", name: "Maize", quantity: 100, unitPrice: 500 }
  ]
};
const baseInput = overrides => {
  const settings = {
    startDate: "2026-12-16",
    periodValue: "7",
    periodUnit: "days",
    targetWeeks: "1",
    mortalityPercent: "0",
    sellingBasis: "per_pig",
    sellingPrice: "10000",
    cashAvailableUGX: "0",
    ...overrides
  };
  return {
    settings,
    formulas: [formula],
    stages: [{ id: "grow", name: "Grower", startWeek: 1, endWeek: 30, formulaId: "f1" }],
    formulaSelections: { "stage:grow": "f1" },
    priceOverrides: {},
    growOutIntake: [0.5],
    currentBatches: [],
    breedingGroups: [],
    otherCosts: [],
    capitalCosts: [],
    // Explicit zero paid labour keeps existing feed-only tests focused on feed.
    labourPlan: [{ name:"No paid staff", startDate:settings.startDate, endDate:"2099-12-31", workers:"0", monthlyPayPerWorkerUGX:"" }]
  };
};

test("calculator ingredient price overrides change formula cost without mutating saved formula data", () => {
  const original = structuredClone(formula);
  const normal = Engine.formulaCost(formula, {});
  const changed = Engine.formulaCost(formula, { "f1::maize": 1500 });
  assert.equal(normal.costPerKg, 1200);
  assert.equal(changed.costPerKg, 1600);
  assert.deepEqual(formula, original);
});

test("current grow-out batch feed uses the shared weekly intake and its stage formula", () => {
  const input = baseInput({});
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  const result = Engine.calculateProject(input);
  assert.equal(result.growOutFeedKg, 35);
  assert.equal(result.feedCostUGX, 42000);
  assert.equal(result.totalInvestmentUGX, 42000);
  assert.equal(result.costComplete, true);
});


test("calculator-specific intake edits change the project estimate without mutating the original Variables copy", () => {
  const originalVariables = [0.5];
  const calculatorCopy = originalVariables.slice();
  calculatorCopy[0] = 0.75;
  const input = baseInput({});
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  input.growOutIntake = calculatorCopy;
  const result = Engine.calculateProject(input);
  assert.equal(result.growOutFeedKg, 52.5);
  assert.equal(result.feedCostUGX, 63000);
  assert.equal(originalVariables[0], 0.5);
  assert.equal(calculatorCopy[0], 0.75);
});

test("scenario ingredient price changes flow through to whole-project feed costs", () => {
  const input = baseInput({});
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  input.priceOverrides = { "f1::maize": 1500 };
  const result = Engine.calculateProject(input);
  assert.equal(result.feedCostUGX, 56000);
  assert.equal(result.formulaSummaries[0].costPerKg, 1600);
});

test("reproductive feed uses a private daily intake and its own group formula", () => {
  const input=baseInput({periodValue:"14"});
  input.formulas=[formula,secondFormula];
  input.breedingGroups=[{key:"pregnantSows",label:"Pregnant sows",count:2,formulaId:"f2"}];
  input.breedingDailyIntake={pregnantSows:0.75};
  const result=Engine.calculateProject(input);
  assert.equal(result.breedingFeedKg,21);
  assert.equal(result.breedingFeedCostUGX,10500);
  assert.equal(result.breedingGroups[0].dailyFeedKg,1.5);
  assert.equal(result.breedingGroups[0].projectedFeedKg,21);
  assert.equal(result.breedingGroups[0].feedCostPerAnimalUGX,5250);
  assert.equal(result.feedCostUGX,10500);
  assert.equal(result.costComplete,true);
});

test("different reproductive groups can use distinct intakes and formulas", () => {
  const input=baseInput({periodValue:"7"});
  input.formulas=[formula,secondFormula];
  input.breedingGroups=[{key:"boars",label:"Breeding boars",count:2,formulaId:"f2"}];
  input.breedingDailyIntake={boars:0.25};
  const result=Engine.calculateProject(input);
  assert.equal(result.breedingFeedKg,3.5);
  assert.equal(result.breedingFeedCostUGX,1750);
  assert.equal(result.costComplete,true);
});

test("blank reproductive intake remains unpriced without an assumed ration", () => {
  const input=baseInput({periodValue:"7"});
  input.breedingGroups=[{key:"lactatingSows",label:"Lactating sows",count:2,formulaId:"f1"}];
  const result=Engine.calculateProject(input);
  assert.equal(result.breedingFeedKg,0);
  assert.equal(result.costComplete,false);
  assert.equal(result.totalInvestmentUGX,null);
  assert.ok(result.missingInputs.some(value=>value.includes("daily feed intake")));
});

test("entered reproductive cycle rate estimates farrowing batches over the selected period", () => {
  const input=baseInput({periodValue:"1",periodUnit:"years",littersPerSowPerYear:"2.3"});
  input.breedingGroups=[{key:"pregnantSows",label:"Pregnant sows",count:5,formulaId:""}];
  const result=Engine.calculateProject(input);
  assert.equal(result.productiveSowCount,5);
  assert.equal(result.littersPerSowPerYear,2.3);
  assert.equal(result.expectedLitters,11.5);
});

test("reproductive forecast calculates piglets per mother and total farm output for the selected years", () => {
  const input=baseInput({
    periodValue:"2", periodUnit:"years",
    littersPerSowPerYear:"2.3", pigletsPerLitter:"13"
  });
  input.breedingGroups=[
    {key:"pregnantSows",label:"Pregnant sows",count:3,formulaId:""},
    {key:"openSows",label:"Open / served sows",count:2,formulaId:""},
    {key:"unclassifiedSows",label:"Unclassified mothers",count:1,formulaId:""}
  ];
  input.motherRecords=[
    {id:"s1",tag:"SOW-001",batchName:"Mother batch A",status:"pregnant"},
    {id:"s2",tag:"SOW-002",batchName:"Mother batch A",status:"open"},
    {id:"s3",tag:"SOW-003",batchName:"Mother batch A",status:"unclassified"}
  ];
  const result=Engine.calculateProject(input);
  assert.equal(result.totalMotherCount,6);
  assert.equal(result.productiveSowCount,5);
  assert.equal(result.unclassifiedMotherCount,1);
  assert.equal(result.expectedLitters,23);
  assert.equal(result.pigletsPerLitter,13);
  assert.equal(result.expectedPigletsPerMotherPerYear,29.9);
  assert.equal(result.expectedPigletsPerMotherInPeriod,59.8);
  assert.equal(result.expectedPiglets,299);
  assert.equal(result.motherOutputs.length,3);
  assert.equal(result.motherOutputs[0].tag,"SOW-001");
  assert.equal(result.motherOutputs[0].expectedPigletsPerYear,29.9);
  assert.equal(result.motherOutputs[0].expectedPigletsInPeriod,59.8);
  assert.equal(result.motherOutputs[2].includedInForecast,false);
  assert.equal(result.motherOutputs[2].expectedPigletsInPeriod,null);
});

test("reproductive output stays uncalculated until the farmer selects a supported cycle rate", () => {
  const input=baseInput({periodValue:"1",periodUnit:"years",littersPerSowPerYear:""});
  input.breedingGroups=[{key:"pregnantSows",label:"Pregnant sows",count:4,formulaId:""}];
  const result=Engine.calculateProject(input);
  assert.equal(result.totalMotherCount,4);
  assert.equal(result.expectedLitters,null);
  assert.equal(result.expectedPiglets,null);
});

test("planned batches add purchases, full-cycle feed and unit cost per pig", () => {
  const input=baseInput({
    periodValue:"14",newPigsPerBatch:"10",firstBatchDate:"2026-12-16",
    batchIntervalWeeks:"1",purchasePricePerPig:"100"
  });
  const result=Engine.calculateProject(input);
  assert.equal(result.plannedBatchCount,2);
  assert.equal(result.projectedGrowOutBatchCount,2);
  assert.equal(result.projectedHarvestPigs,20);
  assert.equal(result.plannedAnimalPurchaseCostUGX,2000);
  assert.equal(result.growOutFeedKg,70);
  assert.equal(result.totalInvestmentUGX,86000);
  assert.equal(result.cohorts[0].unitFeedCostPerPigUGX,4200);
  assert.equal(result.cohorts[0].unitTotalCostPerPigUGX,4300);
  assert.equal(result.cohorts[0].feedBreakdown[0].feedKg,35);
  assert.equal(result.cohorts[0].feedBreakdown[0].feedCostUGX,42000);
});

test("missing intake or formula values remain missing and prevent a complete budget", () => {
  const input = baseInput({});
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  input.growOutIntake = [];
  const result = Engine.calculateProject(input);
  assert.equal(result.costComplete, false);
  assert.equal(result.totalInvestmentUGX, null);
  assert.ok(result.missingInputs.length > 0);
});

test("full batch completion cost is distinct from spending by the selected period end", () => {
  const input = baseInput({ periodValue:"3", cashAvailableUGX:"5000" });
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  const result = Engine.calculateProject(input);
  assert.equal(result.totalInvestmentUGX, 42000);
  assert.equal(result.spendByPeriodEndUGX, 18000);
  assert.equal(result.additionalFundingRequiredUGX, 37000);
});

test("funding gap stays unknown until available project cash is entered", () => {
  const input = baseInput({ cashAvailableUGX:"" });
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  const result = Engine.calculateProject(input);
  assert.equal(result.additionalFundingRequiredUGX, null);
});

test("blank mortality is not silently treated as zero", () => {
  const input = baseInput({ mortalityPercent:"" });
  input.currentBatches = [{ id:"b1", name:"Current growers", kind:"growers", liveCount:10, ageWeeks:0 }];
  const result = Engine.calculateProject(input);
  assert.equal(result.costComplete, false);
  assert.equal(result.totalInvestmentUGX, null);
  assert.ok(result.missingInputs.some(value => value.includes("mortality")));
});


test("mother batches follow a duration-based lactation lifecycle and age forward", () => {
  const input=baseInput({
    startDate:"2027-01-01",
    periodValue:"365",
    mortalityPercent:"0",
    littersPerSowPerYear:"2.2",
    pigletsPerLitter:"10"
  });
  input.formulas=[formula];
  input.formulaSelections={
    "stage:grow":"f1",
    "group:openSows":"f1",
    "group:pregnantSows":"f1",
    "group:lactatingSows":"f1",
    "group:drySows":"f1"
  };
  input.stages=[{id:"grow",name:"Grower",startWeek:1,endWeek:30,formulaId:"f1"}];
  input.growOutIntake=Array(30).fill(0.5);
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:2,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={
    gestation:Array(115).fill(0.2),
    lactation:Array(35).fill(0.3)
  };
  input.motherRecords=[{
    id:"mother-batch-1",sourceFarmBatchId:"mother-farm-id-01",tag:"Sow group A",batchName:"Sow group A",
    count:2,status:"open",includedInForecast:true,entryDate:"2026-06-01",
    ageWeeks:100,nextFarrowingDate:"2027-07-20",lactationWeeks:5,farrowingToNextServiceWeeks:6,
    expectedPigletsPerLitter:10,veterinaryBreedingCostPerMotherPerLitterUGX:0
  }];
  const result=Engine.calculateProject(input);
  const lifecycle=result.motherLifecycle.find(row=>row.farrowingDate==="2027-07-20");
  assert.equal(lifecycle.lactationWeeks,5);
  assert.equal(lifecycle.lactationEndDate,"2027-08-24");
  assert.equal(lifecycle.motherAgeAtFarrowWeeks,128.57);
  assert.equal(lifecycle.motherAgeAtWeaningWeeks,133.57);
  assert.equal(result.projectedLitters[0].expectedPiglets,20);
  assert.equal(result.projectedLitters[0].motherBatchId,"mother-farm-id-01");
  assert.ok(result.cohorts.some(row=>row.motherBatchId==="mother-farm-id-01"));
  assert.ok(result.motherOutputs.some(row=>row.sourceFarmBatchId==="mother-farm-id-01"));
  assert.ok(result.breedingGroups.find(row=>row.key==="lactatingSows").projectedFeedKg>0);
  assert.ok(result.breedingGroups.find(row=>row.key==="drySows").projectedFeedKg>0);
  assert.ok(result.breedingGroups.find(row=>row.key==="pregnantSows").projectedFeedKg>0);
  assert.equal(result.costComplete,true);
});

test("mother lifecycle never assumes intake beyond the saved lactation curve", () => {
  const input=baseInput({
    startDate:"2027-01-01",
    periodValue:"365",
    mortalityPercent:"0",
    littersPerSowPerYear:"2.2",
    pigletsPerLitter:"10"
  });
  input.formulas=[formula];
  input.formulaSelections={
    "stage:grow":"f1",
    "group:openSows":"f1",
    "group:pregnantSows":"f1",
    "group:lactatingSows":"f1",
    "group:drySows":"f1"
  };
  input.stages=[{id:"grow",name:"Grower",startWeek:1,endWeek:30,formulaId:"f1"}];
  input.growOutIntake=Array(30).fill(0.5);
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:2,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={
    gestation:Array(115).fill(0.2),
    lactation:Array(35).fill(0.3)
  };
  input.motherRecords=[{
    id:"mother-batch-1",tag:"Sow group A",batchName:"Sow group A",
    count:2,status:"open",includedInForecast:true,entryDate:"2027-01-01",
    ageWeeks:100,nextFarrowingDate:"2027-07-20",lactationWeeks:6,farrowingToNextServiceWeeks:7,
    expectedPigletsPerLitter:10,veterinaryBreedingCostPerMotherPerLitterUGX:0
  }];
  const result=Engine.calculateProject(input);
  const missingLactationDays=result.missingInputs.filter(value=>value.includes("lactation intake is missing"));
  assert.equal(missingLactationDays.length,7);
  assert.equal(result.breedingGroups.find(row=>row.key==="lactatingSows").projectedFeedKg,null);
  assert.equal(result.breedingGroups.find(row=>row.key==="lactatingSows").projectedFeedCostUGX,null);
  assert.equal(result.costComplete,false);
  assert.equal(result.totalInvestmentUGX,null);
});


test("mother lifecycle flags a reproductive cycle that overlaps the chosen lactation duration", () => {
  const input=baseInput({
    startDate:"2027-01-01",
    periodValue:"2",
    periodUnit:"years",
    mortalityPercent:"0",
    littersPerSowPerYear:"2.5",
    pigletsPerLitter:"10"
  });
  input.formulaSelections={
    "stage:grow":"f1",
    "group:openSows":"f1",
    "group:pregnantSows":"f1",
    "group:lactatingSows":"f1",
    "group:drySows":"f1"
  };
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:2,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={
    gestation:Array(115).fill(0.2),
    lactation:Array(35).fill(0.3)
  };
  input.motherRecords=[{
    id:"mother-batch-1",tag:"Sow group A",batchName:"Sow group A",
    count:2,status:"open",includedInForecast:true,entryDate:"2027-01-01",
    ageWeeks:100,nextFarrowingDate:"2027-02-01",lactationWeeks:5,farrowingToNextServiceWeeks:4,
    expectedPigletsPerLitter:10,veterinaryBreedingCostPerMotherPerLitterUGX:0
  }];
  const result=Engine.calculateProject(input);
  assert.ok(result.missingInputs.some(value=>value.includes("shorter than the planned lactation period")));
  assert.equal(result.costComplete,false);
  assert.equal(result.totalInvestmentUGX,null);
});


test("an extended private lactation curve supports a six-week plan when all 42 days are entered", () => {
  const input=baseInput({
    startDate:"2027-01-01",
    periodValue:"365",
    mortalityPercent:"0",
    littersPerSowPerYear:"2.2",
    pigletsPerLitter:"10"
  });
  input.formulaSelections={
    "stage:grow":"f1",
    "group:openSows":"f1",
    "group:pregnantSows":"f1",
    "group:lactatingSows":"f1",
    "group:drySows":"f1"
  };
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:2,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={
    gestation:Array(115).fill(0.2),
    lactation:Array(42).fill(0.3)
  };
  input.motherRecords=[{
    id:"mother-batch-1",tag:"Sow group A",batchName:"Sow group A",
    count:2,status:"open",includedInForecast:true,entryDate:"2027-01-01",
    ageWeeks:100,nextFarrowingDate:"2027-07-20",lactationWeeks:6,farrowingToNextServiceWeeks:7,
    expectedPigletsPerLitter:10,veterinaryBreedingCostPerMotherPerLitterUGX:0
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.missingInputs.some(value=>value.includes("lactation intake is missing")),false);
  assert.equal(result.breedingGroups.find(row=>row.key==="lactatingSows").projectedFeedKg,50.4);
  assert.equal(result.costComplete,true);
});

 
test("mother lifecycle does not schedule litters when no farrowing event is recorded", () => {
  const input=baseInput({
    periodValue:"1", periodUnit:"years",
    littersPerSowPerYear:"2.3", pigletsPerLitter:"13"
  });
  input.motherRecords=[{
    id:"mother-1",tag:"Sow 001",count:1,status:"open",
    includedInForecast:true,entryDate:"2026-12-16",ageWeeks:80,
    nextFarrowingDate:"",lactationWeeks:null,expectedPigletsPerLitter:null
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.projectedLitters.length,0);
  assert.ok(result.missingInputs.some(value=>value.includes("service age and current age")));
  assert.equal(result.costComplete,false);
});


test("recorded lactating-sow farrowing dates are used without inventing weaning dates", () => {
  const input=baseInput({startDate:"2027-01-01",periodValue:"7",mortalityPercent:"0"});
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:0,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={gestation:Array(115).fill(0.2),lactation:Array(35).fill(0.3)};
  input.motherRecords=[{
    id:"sow-001",tag:"SOW-001",batchName:"Mother batch A",count:1,status:"lactating",
    includedInForecast:true,entryDate:"2026-06-01",ageWeeks:100,
    farrowingDate:"2026-12-28",lastFarrowingDate:"2026-12-28",
    lactationWeeks:null,farrowingToNextServiceWeeks:6,expectedPigletsPerLitter:null
  }];
  const result=Engine.calculateProject(input);
  const lifecycle=result.motherLifecycle.find(row=>row.motherId==="sow-001");
  assert.ok(lifecycle);
  assert.equal(lifecycle.farrowingDate,"2026-12-28");
  assert.equal(lifecycle.lactationEndDate,null);
  assert.equal(result.projectedLitters.length,0);
  assert.equal(result.costComplete,false);
});


test("monthly sales income is posted in the projected batch sale month and ingredient quantities are monthly", () => {
  const input=baseInput({periodValue:"7",periodUnit:"days"});
  input.currentBatches=[{id:"b1",name:"FB-001",kind:"piglets",liveCount:10,ageWeeks:0,forecastStartDate:"2026-12-16"}];
  const result=Engine.calculateProject(input);
  const december=result.cashflow.find(row=>row.month==="2026-12");
  assert.ok(december);
  assert.equal(december.incomeUGX,100000);
  assert.equal(december.totalSpendUGX,42000);
  assert.equal(december.netCashflowUGX,58000);
  assert.equal(result.monthlyIngredientUsage.length,2);
  assert.equal(result.monthlyIngredientUsage.reduce((sum,row)=>sum+row.requiredKg,0),35);
  assert.equal(result.monthlyIngredientUsage.reduce((sum,row)=>sum+row.estimatedCostUGX,0),42000);
});

test("variable labour changes with staffing dates and is included in monthly farm expenses", () => {
  const input=baseInput({periodValue:"7",periodUnit:"days"});
  input.currentBatches=[{id:"b1",name:"FB-001",kind:"piglets",liveCount:10,ageWeeks:0,forecastStartDate:"2026-12-16"}];
  input.labourPlan=[{name:"Early piglet care",startDate:"2026-12-16",endDate:"2026-12-23",workers:"2",monthlyPayPerWorkerUGX:"100000"}];
  const result=Engine.calculateProject(input);
  const december=result.cashflow.find(row=>row.month==="2026-12");
  assert.equal(result.labourCostUGX,51612.9);
  assert.equal(december.labourCostUGX,51612.9);
  assert.equal(december.totalSpendUGX,93612.9);
  assert.equal(december.incomeUGX,100000);
  assert.equal(result.costComplete,true);
});

test("labour remains incomplete when no staffing assumption is supplied", () => {
  const input=baseInput({periodValue:"7",periodUnit:"days"});
  input.labourPlan=[];
  const result=Engine.calculateProject(input);
  assert.equal(result.costComplete,false);
  assert.ok(result.missingInputs.some(value=>value.includes("labour staffing period")));
});


test("ingredient kilograms remain forecastable when an ingredient price is missing", () => {
  const input=baseInput({periodValue:"7",periodUnit:"days"});
  input.currentBatches=[{id:"b1",name:"FB-001",kind:"piglets",liveCount:10,ageWeeks:0,forecastStartDate:"2026-12-16"}];
  input.priceOverrides={"f1::soy":""};
  const result=Engine.calculateProject(input);
  assert.equal(result.monthlyIngredientUsage.reduce((sum,row)=>sum+row.requiredKg,0),35);
  const soy=result.monthlyIngredientUsage.find(row=>row.name==="Soy meal");
  assert.equal(soy.requiredKg,7);
  assert.equal(soy.weightedPrice,null);
  assert.equal(soy.estimatedCostUGX,null);
  assert.equal(result.costComplete,false);
});




test("batch-specific mortality and selling price override farm-wide defaults", () => {
  const input=baseInput({mortalityPercent:"0",sellingPrice:"10000"});
  input.currentBatches=[{
    id:"batch-a",name:"Batch A",kind:"growers",liveCount:10,originalCount:10,
    ageWeeks:0,mortalityPercent:"20",sellingBasis:"per_pig",sellingPrice:"15000"
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.cohorts[0].mortalityPercentUsed,20);
  assert.equal(result.cohorts[0].harvestPigs,8);
  assert.equal(result.cohorts[0].projectedRevenueUGX,120000);
  assert.equal(result.projectedRevenueUGX,120000);
});

test("purchased current batches cannot show a complete project profit without acquisition cost", () => {
  const input=baseInput({mortalityPercent:"0",sellingPrice:"10000"});
  input.currentBatches=[{
    id:"purchased-a",name:"External purchased batch",kind:"mothers",
    liveCount:10,originalCount:10,ageWeeks:0,requiresPurchaseCost:true,
    purchaseCostUGX:null
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.costComplete,false);
  assert.equal(result.totalProjectCostUGX,null);
  assert.equal(result.projectedProfitUGX,null);
  assert.ok(result.missingInputs.some(value=>value.includes("original acquisition cost")));
  assert.equal(result.cohorts[0].batchCostUGX,null);
});

test("recorded acquisition value completes the purchase-cost part of a purchased batch", () => {
  const input=baseInput({mortalityPercent:"0",sellingPrice:"10000"});
  input.currentBatches=[{
    id:"purchased-b",name:"External purchased batch",kind:"mothers",
    liveCount:10,originalCount:10,ageWeeks:0,requiresPurchaseCost:true,
    purchaseCostUGX:50000
  }];
  input.historicalFarmCostUGX=50000;
  const result=Engine.calculateProject(input);
  assert.equal(result.costComplete,true);
  assert.equal(result.cohorts[0].purchaseCostUGX,50000);
  assert.equal(result.cohorts[0].batchCostUGX,92000);
  assert.equal(result.totalProjectCostUGX,92000);
});

test("multiple partial sales from one batch use their own dates and prices", () => {
  const input=baseInput({mortalityPercent:"10"});
  input.currentBatches=[{
    id:"batch-a",name:"Batch A",kind:"growers",liveCount:10,originalCount:10,
    ageWeeks:0,sellingBasis:"per_pig",sellingPrice:"10000"
  }];
  input.salesPlan=[
    {id:"sale-a",batchId:"batch-a",saleDate:"2026-12-18",status:"planned",quantity:"3",sellingBasis:"per_pig",sellingPrice:"12000"},
    {id:"sale-b",batchId:"batch-a",saleDate:"2026-12-23",status:"planned",quantity:"6",sellingBasis:"per_pig",sellingPrice:"11000"}
  ];
  const result=Engine.calculateProject(input);
  const cohort=result.cohorts[0];
  const december=result.cashflow.find(row=>row.month==="2026-12");
  assert.equal(cohort.harvestPigs,9);
  assert.equal(cohort.remainingHarvestPigs,0);
  assert.equal(cohort.projectedRevenueUGX,102000);
  assert.equal(cohort.saleEvents.length,2);
  assert.equal(december.incomeUGX,102000);
  assert.ok(cohort.requiredFeedKg<35);
});

test("completed historic sales are attributed to their original production batch", () => {
  const input=baseInput({});
  input.currentBatches=[{
    id:"batch-a",name:"Batch A",kind:"growers",liveCount:10,originalCount:10,
    ageWeeks:0,allowHistoricalSales:true
  }];
  input.salesPlan=[{
    id:"sale-old",batchId:"batch-a",saleDate:"2026-12-15",status:"completed",
    quantity:"2",sellingBasis:"per_pig",sellingPrice:"9000"
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.cohorts[0].historicalSoldCount,2);
  assert.equal(result.cohorts[0].historicalRevenueUGX,18000);
  assert.equal(result.cohorts[0].totalBatchRevenueUGX,118000);
  assert.equal(result.historicalBatchRevenueUGX,18000);
  assert.equal(result.totalProjectRevenueUGX,118000);
});

test("sales by kilogram use sale weight and price from the batch", () => {
  const input=baseInput({});
  input.currentBatches=[{
    id:"batch-kg",name:"Weight sale batch",kind:"finishers",liveCount:10,
    ageWeeks:0,sellingBasis:"per_kg",sellingPrice:"5000",saleWeightKg:"80"
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.cohorts[0].projectedRevenueUGX,4000000);
  assert.equal(result.breakEvenSalePriceUnit,"per kg");
});



test("a scheduled sale inherits the batch selling basis, price and weight when left blank", () => {
  const input=baseInput({sellingBasis:"per_pig",sellingPrice:"10000"});
  input.currentBatches=[{
    id:"batch-kg",name:"Weight sale batch",kind:"finishers",liveCount:10,
    ageWeeks:0,sellingBasis:"per_kg",sellingPrice:"5000",saleWeightKg:"80"
  }];
  input.salesPlan=[{
    id:"sale-defaults",batchId:"batch-kg",saleDate:"2026-12-23",status:"planned",
    quantity:"10",sellingBasis:"",sellingPrice:"",saleWeightKg:""
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.cohorts[0].projectedRevenueUGX,4000000);
  assert.equal(result.cohorts[0].saleEvents[0].sellingBasis,"per_kg");
  assert.equal(result.cohorts[0].saleEvents[0].sellingPriceUGX,5000);
  assert.equal(result.cohorts[0].saleEvents[0].saleWeightKg,80);
});

test("sales cannot exceed the number of pigs expected to survive", () => {
  const input=baseInput({mortalityPercent:"20"});
  input.currentBatches=[{
    id:"batch-a",name:"Batch A",kind:"growers",liveCount:10,ageWeeks:0
  }];
  input.salesPlan=[{
    id:"sale-too-many",batchId:"batch-a",saleDate:"2026-12-23",status:"planned",
    quantity:"9",sellingBasis:"per_pig",sellingPrice:"10000"
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.revenueComplete,false);
  assert.equal(result.totalProjectRevenueUGX,null);
  assert.ok(result.missingInputs.some(value=>value.includes("scheduled sales exceed")));
});

test("offspring inherit sales assumptions from their original mother group", () => {
  const input=baseInput({
    mortalityPercent:"0",sellingPrice:"10000",
    littersPerSowPerYear:"2.3",pigletsPerLitter:"10"
  });
  input.motherRecords=[{
    id:"sow-001",tag:"SOW-001",batchName:"Original Batch A",count:1,
    status:"open",includedInForecast:true,entryDate:"2026-12-16",
    ageWeeks:80,nextFarrowingDate:"2026-12-16",expectedPigletsPerLitter:10,veterinaryBreedingCostPerMotherPerLitterUGX:0,lactationWeeks:4,farrowingToNextServiceWeeks:5,
    offspringMortalityPercent:"20",offspringSellingBasis:"per_pig",
    offspringSellingPrice:"15000"
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.projectedLitterBatchCount,1);
  assert.equal(result.cohorts[0].harvestPigs,8);
  assert.equal(result.cohorts[0].projectedRevenueUGX,120000);
  assert.equal(result.cohorts[0].motherSowTag,"SOW-001");
});



test("original mother batch receives its own complete reproductive feed cost", () => {
  const input=baseInput({
    periodValue:"7",periodUnit:"days",targetWeeks:"1",
    littersPerSowPerYear:"2.3",pigletsPerLitter:"10"
  });
  input.breedingGroups=[
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"openSows",label:"Open sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry sows",count:0,formulaId:"f1"}
  ];
  input.formulaSelections={
    ...input.formulaSelections,
    "group:pregnantSows":"f1","group:lactatingSows":"f1",
    "group:openSows":"f1","group:drySows":"f1"
  };
  input.motherRecords=[{
    id:"sow-1",tag:"SOW-1",batchName:"Original Batch A",count:1,
    status:"open",includedInForecast:true,entryDate:"2026-12-16",
    ageWeeks:50,nextFarrowingDate:"2026-12-19",
    expectedPigletsPerLitter:10,veterinaryBreedingCostPerMotherPerLitterUGX:0,lactationWeeks:1,farrowingToNextServiceWeeks:5
  }];
  input.breedingCurves={
    gestation:[1,1,1],
    lactation:[2,2,2,2,2,2,2]
  };
  input.breedingDailyIntake={openSows:1,drySows:0.5};
  const result=Engine.calculateProject(input);
  assert.equal(result.motherOutputs[0].motherFeedCostUGX,37800);
  assert.equal(result.motherOutputs[0].motherFeedCostComplete,true);
  assert.equal(result.breedingFeedCostUGX,37800);
  assert.equal(result.motherOutputs[0].batchName,"Original Batch A");
});



test("batch sale settings override a per-kilogram farm default without requiring a farm-wide weight", () => {
  const input=baseInput({
    sellingBasis:"per_kg",sellingPrice:"1000",saleWeightKg:"",
    mortalityPercent:"0"
  });
  input.currentBatches=[
    {id:"batch-kg",name:"Weight batch",kind:"finishers",liveCount:10,ageWeeks:0,
      sellingBasis:"per_kg",sellingPrice:"5000",saleWeightKg:"60"},
    {id:"batch-head",name:"Per head batch",kind:"finishers",liveCount:4,ageWeeks:0,
      sellingBasis:"per_pig",sellingPrice:"15000"}
  ];
  const result=Engine.calculateProject(input);
  assert.equal(result.revenueComplete,true);
  assert.equal(result.cohorts[0].projectedRevenueUGX,3000000);
  assert.equal(result.cohorts[1].projectedRevenueUGX,60000);
  assert.equal(result.projectedRevenueUGX,3060000);
  assert.equal(result.breakEvenSalePriceUnit,"mixed sale bases");
});

test("investment decision metrics show break-even price and peak cash needed before sales", () => {
  const input=baseInput({periodValue:"7",periodUnit:"days"});
  input.currentBatches=[{id:"b1",name:"FB-001",kind:"piglets",liveCount:10,ageWeeks:0,forecastStartDate:"2026-12-16"}];
  input.labourPlan=[{name:"Early piglet care",startDate:"2026-12-16",endDate:"2026-12-23",workers:"2",monthlyPayPerWorkerUGX:"100000"}];
  const result=Engine.calculateProject(input);
  assert.equal(result.firstExpenseDate,"2026-12-16");
  assert.equal(result.firstSalesDate,"2026-12-23");
  assert.ok(result.peakWorkingCapitalRequirementUGX>0);
  assert.equal(result.additionalWorkingCapitalRequiredUGX,result.peakWorkingCapitalRequirementUGX);
  assert.ok(Math.abs(result.breakEvenSalePriceUGX-(result.totalProjectCostUGX/10))<0.01);
  assert.ok(result.returnOnInvestmentPercent!==null);
});

test("a production batch can override the farm-wide target sale age", () => {
  const input = baseInput({ periodValue:"7", targetWeeks:"1" });
  input.growOutIntake = [0.5, 0.75];
  input.currentBatches = [{
    id:"batch-custom-sale-age", name:"Later-selling batch", kind:"growers",
    liveCount:10, ageWeeks:0, targetWeeks:2
  }];
  const result = Engine.calculateProject(input);
  assert.equal(result.cohorts[0].targetSaleAgeWeeks, 2);
  assert.equal(result.cohorts[0].requiredFeedKg, 87.5);
  assert.equal(result.cohorts[0].harvestDate, "2026-12-30");
});

test("first service age and batch repeat-service interval drive successive farrowing dates", () => {
  const input=baseInput({
    startDate:"2027-01-01",
    periodValue:"365",
    mortalityPercent:"0",
    littersPerSowPerYear:"2.5",
    serviceAgeWeeks:"22",
    pigletsPerLitter:"10"
  });
  input.formulas=[formula];
  input.formulaSelections={
    "stage:grow":"f1",
    "group:openSows":"f1",
    "group:pregnantSows":"f1",
    "group:lactatingSows":"f1",
    "group:drySows":"f1"
  };
  input.stages=[{id:"grow",name:"Grower",startWeek:1,endWeek:30,formulaId:"f1"}];
  input.growOutIntake=Array(30).fill(0.5);
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:1,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={
    gestation:Array(114).fill(0.2),
    lactation:Array(28).fill(0.3)
  };
  input.motherRecords=[{
    id:"external-mother-batch-1",sourceFarmBatchId:"external-mother-batch-1",
    tag:"External Batch 1",batchName:"External Batch 1",count:1,status:"open",
    includedInForecast:true,entryDate:"2027-01-01",ageWeeks:16,
    serviceAgeWeeks:22,farrowingToNextServiceWeeks:5,lactationWeeks:4,
    expectedPigletsPerLitter:10,veterinaryBreedingCostPerMotherPerLitterUGX:0
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.projectedLitters.length,2);
  assert.equal(result.projectedLitters[0].date,"2027-06-06");
  assert.equal(result.projectedLitters[1].date,"2027-11-02");
  assert.equal(result.projectedLitterPiglets,20);
  assert.equal(result.motherOutputs[0].sourceFarmBatchId,"external-mother-batch-1");
  assert.equal(result.scheduleWarnings.length,0);
});

test("sows in one external batch farrowing on the same date create one internal batch", () => {
  const input=baseInput({
    startDate:"2027-01-01",periodValue:"365",periodUnit:"days",
    targetWeeks:"30",mortalityPercent:"0",
    littersPerSowPerYear:"2.5",serviceAgeWeeks:"22",pigletsPerLitter:"10",
    sellingBasis:"per_pig",sellingPrice:"15000"
  });
  input.formulas=[formula];
  input.formulaSelections={
    "stage:grow":"f1",
    "group:openSows":"f1","group:pregnantSows":"f1",
    "group:lactatingSows":"f1","group:drySows":"f1"
  };
  input.stages=[{id:"grow",name:"Grower",startWeek:1,endWeek:30,formulaId:"f1"}];
  input.growOutIntake=Array(30).fill(0.5);
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:3,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={
    gestation:Array(114).fill(0.2),
    lactation:Array(28).fill(0.3)
  };
  input.motherRecords=["SOW-001","SOW-002","SOW-003"].map((tag,index)=>({
    id:"mother-"+(index+1),sourceFarmBatchId:"external-batch-01",
    tag,batchName:"External Batch 1",count:1,status:"open",
    includedInForecast:true,entryDate:"2027-01-01",ageWeeks:16,
    serviceAgeWeeks:22,farrowingToNextServiceWeeks:5,lactationWeeks:4,
    expectedPigletsPerLitter:10,veterinaryBreedingCostPerMotherPerLitterUGX:0,
    offspringMortalityPercent:"0",offspringSellingBasis:"per_pig",
    offspringSellingPrice:"15000",offspringTargetSaleAgeWeeks:30
  }));
  const result=Engine.calculateProject(input);
  assert.equal(result.projectedLitterBatchCount,2);
  assert.equal(result.projectedLitters.length,2);
  assert.equal(result.projectedLitters[0].motherBatchId,"external-batch-01");
  assert.equal(result.projectedLitters[0].sowIds.length,3);
  assert.equal(result.projectedLitters[0].sowTags.join(","),"SOW-001,SOW-002,SOW-003");
  assert.equal(result.projectedLitters[0].expectedPiglets,30);
  assert.equal(result.cohorts.filter(row=>row.source==="Farm-produced litter").length,2);
  assert.ok(result.cohorts.filter(row=>row.source==="Farm-produced litter").every(row=>
    row.motherBatchId==="external-batch-01"&&row.motherSowIds.length===3
  ));
});

test("an individual production batch formula overrides the farm-wide stage formula", () => {
  const input=baseInput({mortalityPercent:"0",sellingPrice:"10000"});
  input.formulas=[formula,secondFormula];
  input.currentBatches=[{
    id:"formula-override-batch",name:"Batch-specific finisher",kind:"growers",
    liveCount:10,ageWeeks:0,targetWeeks:1,
    feedFormulaSelections:{"stage:grow":"f2"}
  }];
  const result=Engine.calculateProject(input);
  assert.equal(result.cohorts[0].feedCostUGX,17500);
  assert.equal(result.feedCostUGX,17500);
});


test("mother veterinary and breeding costs are posted once and exposed for offspring cost allocation", () => {
  const input=baseInput({
    startDate:"2027-01-01",periodValue:"365",periodUnit:"days",
    mortalityPercent:"0",littersPerSowPerYear:"2.3",
    pigletsPerLitter:"10",sellingBasis:"per_pig",sellingPrice:"15000"
  });
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:2,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={
    gestation:Array(114).fill(0.2),
    lactation:Array(28).fill(0.3)
  };
  input.motherRecords=[{
    id:"mother-1",sourceFarmBatchId:"mother-batch-1",tag:"SOW-001",
    batchName:"Mother Batch 1",count:1,status:"served",includedInForecast:true,
    entryDate:"2027-01-01",ageWeeks:40,lastMatingDate:"2027-01-01",
    expectedPigletsPerLitter:10,lactationWeeks:4,farrowingToNextServiceWeeks:5,
    offspringSellingBasis:"per_pig",offspringSellingPrice:"15000",
    offspringTargetSaleAgeWeeks:30,offspringMortalityPercent:"0",
    veterinaryBreedingCostPerMotherPerLitterUGX:12000
  }];
  const result=Engine.calculateProject(input);
  assert.ok(result.projectedLitters.length>0);
  assert.equal(result.motherBreedingOperatingCostUGX,12000*result.projectedLitters.length);
  assert.equal(result.cashflow.reduce((sum,row)=>sum+row.operatingCostUGX,0),result.motherBreedingOperatingCostUGX);
  assert.equal(result.motherOutputs[0].motherBreedingCostUGX,result.motherBreedingOperatingCostUGX);
});


test("fattening-only forecast does not invent offspring batches, feed or sales income", () => {
  const input=baseInput({
    startDate:"2027-01-01",periodValue:"365",periodUnit:"days",
    mortalityPercent:"0",sellingPrice:"15000",
    littersPerSowPerYear:"",pigletsPerLitter:""
  });
  input.motherRecords=[];
  input.breedingGroups=[];
  input.breedingCurves={gestation:[],lactation:[]};
  const result=Engine.calculateProject(input);
  assert.equal(result.projectedLitters.length,0);
  assert.equal(result.projectedLitterBatchCount,0);
  assert.equal(result.projectedLitterPiglets,0);
  assert.equal(result.projectedRevenueUGX,0);
  assert.equal(result.motherBreedingOperatingCostUGX,0);
});


test("each projected offspring batch is sold completely in one transaction at its target age", () => {
  const input=baseInput({
    startDate:"2027-01-01",periodValue:"365",periodUnit:"days",
    mortalityPercent:"5",littersPerSowPerYear:"2.3",
    pigletsPerLitter:"10",sellingBasis:"per_pig",sellingPrice:"500000",
    targetWeeks:"24"
  });
  input.breedingGroups=[
    {key:"openSows",label:"Open / served sows",count:2,formulaId:"f1"},
    {key:"pregnantSows",label:"Pregnant sows",count:0,formulaId:"f1"},
    {key:"lactatingSows",label:"Lactating sows",count:0,formulaId:"f1"},
    {key:"drySows",label:"Dry / resting sows",count:0,formulaId:"f1"}
  ];
  input.breedingDailyIntake={openSows:0.5,drySows:0.4};
  input.breedingCurves={
    gestation:Array(114).fill(0.2),
    lactation:Array(42).fill(0.3)
  };
  input.motherRecords=[{
    id:"mother-1",sourceFarmBatchId:"mother-batch-1",tag:"SOW-001",
    batchName:"Mother Batch 1",count:2,status:"served",includedInForecast:true,
    entryDate:"2027-01-01",ageWeeks:40,lastMatingDate:"2027-01-01",
    expectedPigletsPerLitter:10,lactationWeeks:6,farrowingToNextServiceWeeks:5,
    veterinaryBreedingCostPerMotherPerLitterUGX:0,
    offspringSellingBasis:"per_pig",offspringSellingPrice:"500000",
    offspringTargetSaleAgeWeeks:24,offspringMortalityPercent:"5"
  }];
  input.salesPlan=[];
  const result=Engine.calculateProject(input);
  const offspring=result.cohorts.filter(row=>row.source==="Farm-produced litter");
  assert.ok(offspring.length>0);
  for(const batch of offspring){
    const futureSales=(batch.saleEvents||[]).filter(event=>event.status!=="completed");
    assert.equal(futureSales.length,1);
    assert.equal(futureSales[0].date,batch.harvestDate);
    assert.equal(futureSales[0].quantity,batch.harvestPigs);
    assert.equal(futureSales[0].sellingBasis,"per_pig");
    assert.equal(futureSales[0].revenueUGX,batch.harvestPigs*500000);
  }
});

test("project calculator does not call a missing sales-plan collector and preserves saved sales rows", () => {
  const uiSource = readFileSync(new URL("../piggery-project-calculator.js", import.meta.url), "utf8");
  assert.doesNotMatch(uiSource, /\bcollectSalesPlan\s*\(/);
  assert.doesNotMatch(uiSource, /\brefreshSalesBatchOptions\s*\(/);
  assert.match(uiSource, /salesPlan:\[\]/);
});

test("replacement gilts receive gilt-group feed without being forecast as productive mothers", () => {
  const input=baseInput({
    periodValue:"7",
    littersPerSowPerYear:"2",
    pigletsPerLitter:"10",
    serviceAgeWeeks:"22"
  });
  input.breedingGroups=[{key:"gilts",label:"Replacement gilts",count:2,formulaId:"f1"}];
  input.breedingDailyIntake={gilts:0.3};
  input.motherRecords=[{
    id:"gilt-group-1",tag:"Replacement gilt group",count:2,
    status:"replacement_gilt",includedInForecast:false,
    entryDate:"2026-12-16",ageWeeks:16
  }];
  const result=Engine.calculateProject(input);
  const giltFeed=result.breedingGroups.find(row=>row.key==="gilts");
  assert.equal(giltFeed.projectedFeedKg,4.2);
  assert.equal(result.projectedLitters.length,0);
  assert.equal(result.motherOutputs.find(row=>row.id==="gilt-group-1").includedInForecast,false);
});

test("project calculator labels replacement gilts and excludes non-productive statuses from litter forecasting", () => {
  const uiSource=readFileSync(new URL("../piggery-project-calculator.js", import.meta.url), "utf8");
  assert.match(uiSource, /replacement_gilt:Replacement gilt/);
  assert.match(uiSource, /includedInForecast:isProductiveMotherStatus\(status\)\|\|scheduledGilt/);
  assert.match(uiSource, /function giltServicePlanRows\(\)/);
  assert.match(uiSource, /const motherPlanRows=\(scenario\.mothers\|\|\[\]\)\.map/);
  assert.match(uiSource, /Live breeding stock and replacement-gilt forecast/);
  assert.match(uiSource, /Existing farm-born batches · offspring and litter history/);
});

test("a group-level expected service date forecasts replacement-gilt farrowing and future offspring batches", () => {
  const input=baseInput({
    startDate:"2026-12-26",
    periodValue:"365",
    periodUnit:"days",
    targetWeeks:"30",
    mortalityPercent:"0",
    sellingPrice:"300000",
    littersPerSowPerYear:"2.2",
    pigletsPerLitter:"12",
    serviceAgeWeeks:"22"
  });
  input.breedingGroups=[{key:"gilts",label:"Replacement gilts",count:0,formulaId:"f1"}];
  input.breedingDailyIntake={gilts:0.3,openSows:0.3,pregnantSows:0.3,lactatingSows:0.4,drySows:0.3};
  input.breedingCurves={
    gestation:Array(114).fill(0.2),
    lactation:Array(28).fill(0.3)
  };
  input.motherRecords=Array.from({length:4},(_,index)=>({
    id:"gilt-"+(index+1),
    sourceFarmBatchId:"mother-batch-1",
    tag:"Gilt "+(index+1),
    batchName:"Replacement batch 1",
    count:1,
    status:"replacement_gilt",
    includedInForecast:true,
    entryDate:"2026-12-26",
    ageWeeks:24,
    expectedServiceDate:"2027-01-10",
    farrowingToNextServiceWeeks:5,
    lactationWeeks:4,
    expectedPigletsPerLitter:12,
    expectedRemainingLittersPerMother:2,
    veterinaryBreedingCostPerMotherPerLitterUGX:0,
    offspringTargetSaleAgeWeeks:30,
    offspringSellingPrice:300000,
    offspringMortalityPercent:0
  }));
  const result=Engine.calculateProject(input);
  const firstFarrowing=result.projectedLitters.filter(row=>row.date==="2027-05-04");
  const secondFarrowing=result.projectedLitters.filter(row=>row.date==="2027-09-30");
  assert.equal(firstFarrowing.length,1);
  assert.equal(firstFarrowing[0].sowCount,4);
  assert.equal(firstFarrowing[0].expectedPiglets,48);
  assert.equal(secondFarrowing.length,1);
  assert.equal(secondFarrowing[0].sowCount,4);
  assert.equal(secondFarrowing[0].expectedPiglets,48);
});

test("Project Calculator imports existing standalone breeding-stock batches and counts replacement gilts", () => {
  const uiSource=readFileSync(new URL("../piggery-project-calculator.js", import.meta.url), "utf8");
  assert.ok(uiSource.includes("function buildFarmBreedingStockImport()"));
  assert.ok(uiSource.includes('["boars","gilts"].includes(String(batch.kind||""))'));
  assert.ok(uiSource.includes("syncExistingBreedingStockFromFarmRecords()"));
  assert.ok(uiSource.includes("farmBreedingStockSourceSummaryHtml()"));
  assert.ok(uiSource.includes("data-project-refresh-breeding-stock"));
  assert.ok(uiSource.includes('&&!(scenario.breedingStock||[]).some(row=>number(row.count)>0)'));
});

test("project report includes cost composition and cumulative cash-movement graphs", () => {
  const uiSource = readFileSync(new URL("../piggery-project-calculator.js", import.meta.url), "utf8");
  const cssSource = readFileSync(new URL("../piggery-project-calculator.css", import.meta.url), "utf8");
  assert.ok(uiSource.includes("function projectCostMixChart(rows,result)"));
  assert.ok(uiSource.includes("function cumulativeCashflowChart(rows)"));
  assert.ok(uiSource.includes('id="pig-report-cost-mix"'));
  assert.ok(uiSource.includes('id="pig-report-cashflow"'));
  assert.ok(uiSource.includes("projectCostMixChart(result.cashflow,result)"));
  assert.ok(uiSource.includes("cumulativeCashflowChart(result.cashflow)"));
  assert.ok(uiSource.includes("row.netCashflowUGX"));
  assert.ok(uiSource.includes("not a bank balance"));
  assert.ok(cssSource.includes(".pig-project-cash-line"));
  assert.ok(cssSource.includes(".pig-project-mix-track"));
});

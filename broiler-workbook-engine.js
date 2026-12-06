/* Fratel-AgriPredict broiler feeding-plan calculation engine.
 * All intake, flock size, target age and feed formulas come from farm records.
 * No built-in ingredient catalogue, prices, ration quantities or intake standards are supplied.
 */
(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;if(root)root.FratelBroilerWorkbook=api;})(typeof globalThis!=="undefined"?globalThis:this,function(){
"use strict";
const MODEL_VERSION=3;
const DAYS_PER_WEEK=7;

function blankWeek(week){
  return {week,dailyKgPerBird:null,dailyIntakesKgPerBird:Array(DAYS_PER_WEEK).fill(null),days:DAYS_PER_WEEK,farmFormulaId:null,formulaStageId:null};
}
function createDefaultModel(){
  return {
    modelVersion:MODEL_VERSION,
    currency:"UGX",
    birdCountByWeek:Array(7).fill(null),
    ingredients:[],
    stages:[],
    planStartAgeDays:1,
    planEndAgeDays:null,
    weeklySchedule:Array.from({length:7},(_,i)=>blankWeek(i+1)),
    layingPercentages:Array(7).fill(0),
    layingDaysPerWeek:Array(7).fill(7),
    notes:{intakeSource:"Farmer-entered daily feed intake per bird",formulaSource:"Active formulas created from the farm ingredient catalogue"}
  };
}
function finite(value,label){
  const n=Number(value);
  if(!Number.isFinite(n))throw new TypeError(label+" must be a valid number.");
  return n;
}
function nonNegative(value,label){
  const n=finite(value,label);
  if(n<0)throw new RangeError(label+" cannot be negative.");
  return n;
}
function optionalNumber(value,label){
  if(value==null||value==="")return null;
  return nonNegative(value,label);
}
function sum(values){return values.reduce((total,value)=>total+value,0);}
function isBlank(value){return value==null||value==="";}
function daysInWeek(week){return Number(week.days)==0?0:Math.max(0,Math.min(7,Math.floor(Number(week.days)||7)));}
function dateSerial(value,label){
  const m=String(value||"").trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T.*$)/);
  if(!m)throw new Error(label+" must use YYYY-MM-DD or an ISO date timestamp.");
  const y=Number(m[1]),mo=Number(m[2]),d=Number(m[3]),stamp=Date.UTC(y,mo-1,d),check=new Date(stamp);
  if(check.getUTCFullYear()!==y||check.getUTCMonth()!==mo-1||check.getUTCDate()!==d)throw new Error(label+" is not a valid calendar date.");
  return Math.floor(stamp/86400000);
}
function localToday(){
  const now=new Date();
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
}

function calculate(modelInput,options={}){
  const model=modelInput||createDefaultModel();
  if(!Array.isArray(model.weeklySchedule)||!model.weeklySchedule.length)throw new Error("The feeding plan needs at least one weekly schedule row.");
  const startAge=Math.max(1,Math.floor(nonNegative(model.planStartAgeDays??1,"Plan starting age")));
  const endAge=optionalNumber(options.endAgeDays??model.planEndAgeDays,"Target harvest age");
  const events=Array.isArray(options.flockEvents)?options.flockEvents:[];
  const formulaList=Array.isArray(options.farmFormulas)?options.farmFormulas:[];
  const formulasById=new Map(formulaList.filter(x=>x&&x.status==="active").map(x=>[String(x.id),x]));
  const weeks=model.weeklySchedule.map((week,index)=>{
    const weekNumber=Number(week.week)||index+1;
    const firstAgeDay=(weekNumber-1)*DAYS_PER_WEEK+1;
    const lastAgeDay=firstAgeDay+DAYS_PER_WEEK-1;
    const activeStart=Math.max(firstAgeDay,startAge);
    const activeEnd=endAge==null?firstAgeDay-1:Math.min(lastAgeDay,endAge);
    const activeDays=Math.max(0,activeEnd-activeStart+1);
    const rawInputs=Array.isArray(week.dailyIntakesKgPerBird)?week.dailyIntakesKgPerBird:[];
    const dailyInputs=Array.from({length:DAYS_PER_WEEK},(_,d)=>rawInputs[d]??null);
    const startBirds=optionalNumber(model.birdCountByWeek?.[weekNumber-1], "Week "+weekNumber+" starting birds");
    let birds=startBirds;
    const dailyRows=[];
    for(let d=0;d<DAYS_PER_WEEK;d++){
      const ageDay=firstAgeDay+d;
      for(const event of events.filter(e=>Number(e.week)===weekNumber&&Number(e.dayIndex)===d)){
        if(birds!=null){
          const quantity=nonNegative(event.quantity,"Flock event quantity");
          const type=String(event.type||"").toLowerCase();
          if(type==="addition")birds+=quantity;
          else if(type==="sale"||type==="mortality"||type==="death")birds-=quantity;
          else throw new Error("Unsupported flock event type: "+event.type);
          if(birds<0)throw new RangeError("Week "+weekNumber+", day "+(d+1)+": flock count cannot fall below zero.");
        }
      }
      if(ageDay<activeStart||ageDay>activeEnd)continue;
      const intake=optionalNumber(dailyInputs[d],"Week "+weekNumber+" day "+(d+1)+" feed intake");
      dailyRows.push({
        day:d+1,ageDay,birds,
        feedPerBirdKg:intake,
        feedGramsPerBird:intake==null?null:intake*1000,
        feedKg:intake==null||birds==null?null:intake*birds
      });
    }
    const allBirdCountsKnown=dailyRows.length>0&&dailyRows.every(row=>row.birds!=null);
    const allIntakesKnown=dailyRows.length>0&&dailyRows.every(row=>row.feedPerBirdKg!=null);
    const inputComplete=allBirdCountsKnown&&allIntakesKnown;
    const knownFeedKg=sum(dailyRows.filter(row=>row.feedKg!=null).map(row=>row.feedKg));
    const weeklyIntakePerBirdKg=allIntakesKnown?sum(dailyRows.map(row=>row.feedPerBirdKg)):null;
    const birdDays=allBirdCountsKnown?sum(dailyRows.map(row=>row.birds)):null;
    const selectedId=week.farmFormulaId==null?"":String(week.farmFormulaId);
    const selectedFormula=selectedId?formulasById.get(selectedId):null;
    let formulaCostPerKg=null,formulaValid=false,formulaName=null,formulaItems=[];
    if(selectedFormula){
      const totalWeight=Number(selectedFormula.totalWeight),cost=Number(selectedFormula.costPerKg);
      formulaValid=Number.isFinite(totalWeight)&&totalWeight>0&&Number.isFinite(cost)&&cost>=0&&Array.isArray(selectedFormula.items)&&selectedFormula.items.length>0;
      if(formulaValid){
        formulaCostPerKg=cost;
        formulaName=selectedFormula.name||"Farm formula";
        formulaItems=selectedFormula.items;
      }
    }
    const ingredientRows=inputComplete&&formulaValid?formulaItems.map(item=>{
      const quantity=Number(item.quantity),unitPrice=Number(item.unitPrice);
      if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unitPrice)||unitPrice<0)throw new Error("The selected formula contains an invalid ingredient quantity or price.");
      const share=quantity/Number(selectedFormula.totalWeight),quantityKg=knownFeedKg*share;
      return {ingredientId:item.ingredientId,name:item.name||"Ingredient",inclusionKg:quantity,pricePerKg:unitPrice,proportion:share,quantityKg,totalCost:quantityKg*unitPrice};
    }):[];
    const totalFeedCost=inputComplete&&formulaValid?knownFeedKg*formulaCostPerKg:null;
    const feedCostPerBird=weeklyIntakePerBirdKg!=null&&formulaValid?weeklyIntakePerBirdKg*formulaCostPerKg:null;
    const laying=Number(model.layingPercentages?.[weekNumber-1]??0);
    if(!Number.isFinite(laying)||laying<0||laying>1)throw new RangeError("Week "+weekNumber+" laying percentage must be between 0 and 1 (0%–100%).");
    const eggDays=Math.floor(nonNegative(model.layingDaysPerWeek?.[weekNumber-1]??7,"Week "+weekNumber+" egg days"));
    if(eggDays>7)throw new RangeError("Week "+weekNumber+" egg days cannot exceed seven.");
    const eggs=allBirdCountsKnown?sum(dailyRows.slice(0,eggDays).map(row=>row.birds*laying)):null;
    return {
      week:weekNumber,ageStart:dailyRows[0]?.ageDay??null,ageEnd:dailyRows[dailyRows.length-1]?.ageDay??null,
      days:activeDays,dailyRows,birdsAtWeekStart:startBirds,birdsFedDays:birdDays,
      weeklyIntakePerBirdKg,dailyKgPerBird:weeklyIntakePerBirdKg==null?null:(activeDays?weeklyIntakePerBirdKg/activeDays:null),
      dailyIntakesKgPerBird:dailyInputs,inputComplete,knownFeedKg,totalFeedKg:inputComplete?knownFeedKg:null,
      farmFormulaId:selectedId||null,formulaName,formulaValid,costPerKg:formulaCostPerKg,
      feedCostPerBird,totalFeedCost,ingredientRows,layingPercentage:laying,layingDays:eggDays,
      dailyEggs:allBirdCountsKnown&&dailyRows.length?dailyRows[0].birds*laying:null,weeklyEggs:eggs,
      averageBirds:allBirdCountsKnown&&dailyRows.length?birdDays/dailyRows.length:null
    };
  });
  const activeWeeks=weeks.filter(week=>week.days>0);
  const allInputsComplete=activeWeeks.length>0&&activeWeeks.every(week=>week.inputComplete);
  const pricedWeeks=activeWeeks.filter(week=>week.totalFeedCost!=null);
  const feedCostComplete=activeWeeks.length>0&&pricedWeeks.length===activeWeeks.length;
  const knownFeedCost=pricedWeeks.length?sum(pricedWeeks.map(week=>week.totalFeedCost)):null;
  const knownFeedKg=activeWeeks.filter(week=>week.inputComplete).length?sum(activeWeeks.filter(week=>week.inputComplete).map(week=>week.totalFeedKg)):null;
  const totalPlannedDays=activeWeeks.reduce((total,week)=>total+week.days,0);
  const dailyIntakeEntries=activeWeeks.reduce((total,week)=>total+week.dailyRows.filter(row=>row.feedPerBirdKg!=null).length,0);
  const dailyIntakeRequired=totalPlannedDays;
  const birdCountEntries=activeWeeks.reduce((total,week)=>total+week.dailyRows.filter(row=>row.birds!=null).length,0);
  const formulaCoverage=activeWeeks.filter(week=>week.formulaValid).length;
  const warnings=[];
  if(endAge==null)warnings.push("Set the flock's target harvest age before calculating a feed requirement.");
  if(!activeWeeks.length)warnings.push("There are no feeding days remaining within the selected flock's target harvest age.");
  activeWeeks.filter(week=>!week.inputComplete).forEach(week=>warnings.push("Week "+week.week+" has missing daily intake or live-bird data. Its feed requirement is not calculated."));
  activeWeeks.filter(week=>!week.formulaValid).forEach(week=>warnings.push("Week "+week.week+" has no active farmer-created feed formula. Its feed cost is not calculated."));
  const stageSummaries=[];
  const grouped=new Map();
  activeWeeks.filter(week=>week.farmFormulaId&&week.formulaValid).forEach(week=>{
    if(!grouped.has(week.farmFormulaId))grouped.set(week.farmFormulaId,[]);
    grouped.get(week.farmFormulaId).push(week);
  });
  for(const [id,rows] of grouped){
    const complete=rows.every(week=>week.totalFeedCost!=null);
    stageSummaries.push({
      stageId:"farm-"+id,label:rows[0].formulaName,ageRange:"Farmer-created formula",
      complete,formulaCostPerKg:rows[0].costPerKg,
      feedKg:rows.every(week=>week.inputComplete)?sum(rows.map(week=>week.totalFeedKg)):null,
      feedCost:complete?sum(rows.map(week=>week.totalFeedCost)):null,
      perBirdFeedCost:rows.every(week=>week.feedCostPerBird!=null)?sum(rows.map(week=>week.feedCostPerBird)):null,
      cumulativeFeedCostPerBird:null,weeks:rows.map(week=>week.week)
    });
  }
  let cumulative=0,completeSoFar=true;
  stageSummaries.sort((a,b)=>Math.min(...a.weeks)-Math.min(...b.weeks)).forEach(row=>{
    if(completeSoFar&&row.complete&&row.perBirdFeedCost!=null){cumulative+=row.perBirdFeedCost;row.cumulativeFeedCostPerBird=cumulative;}
    else{completeSoFar=false;row.cumulativeFeedCostPerBird=null;}
  });
  return {
    currency:model.currency||"UGX",formulas:[],weeks,stageSummaries,warnings,
    totals:{
      feedKg:allInputsComplete?sum(activeWeeks.map(week=>week.totalFeedKg)):null,
      knownFeedKg,feedCost:feedCostComplete?knownFeedCost:null,knownFeedCost,
      feedCostComplete,averageFeedCostPerKg:feedCostComplete&&knownFeedKg>0?knownFeedCost/knownFeedKg:null,
      feedCostPerBirdForFullSevenWeeks:feedCostComplete?sum(activeWeeks.map(week=>week.feedCostPerBird||0)):null,
      eggs:activeWeeks.every(week=>week.weeklyEggs!=null)?sum(activeWeeks.map(week=>week.weeklyEggs)):null,
      birdDays:activeWeeks.every(week=>week.birdsFedDays!=null)?sum(activeWeeks.map(week=>week.birdsFedDays)):null,
      plannedDays:totalPlannedDays,intakeEntries:dailyIntakeEntries,intakeRequired:dailyIntakeRequired,
      birdDayEntries:birdCountEntries,formulaCoverage,activeWeeks:activeWeeks.length
    }
  };
}

function buildFlockScheduleFromBatch(modelInput,batch,options={}){
  if(!batch)throw new Error("Select a Broiler batch to calculate its live flock schedule.");
  const initial=Number(batch.initialBirds);
  if(!Number.isInteger(initial)||initial<=0)throw new RangeError("The selected batch must have a valid positive whole-number starting bird count.");
  const placementDate=String(batch.placementDate||"");
  const placementSerial=dateSerial(placementDate,"Placement date");
  const configuredInitialAge=Number(batch.initialAgeDays);
  const hasInitialAge=Number.isInteger(configuredInitialAge)&&configuredInitialAge>=1;
  const baseDate=hasInitialAge?placementDate:String(batch.hatchDate||placementDate);
  const baseSerial=dateSerial(baseDate,"Hatch date or placement date");
  if(!hasInitialAge&&placementSerial<baseSerial)throw new RangeError("Placement date cannot be earlier than the hatch date.");
  const placementAge=hasInitialAge?configuredInitialAge:placementSerial-baseSerial+1;
  const targetMarketDate=String(batch.targetMarketDate||"");
  const targetMarketSerial=targetMarketDate?dateSerial(targetMarketDate,"Target harvest date"):null;
  if(targetMarketSerial!=null&&targetMarketSerial<placementSerial)throw new RangeError("Target harvest date cannot be earlier than the placement date.");
  const dateBasedAge=targetMarketSerial==null?null:
    hasInitialAge?configuredInitialAge+targetMarketSerial-placementSerial:targetMarketSerial-baseSerial+1;
  const enteredTargetAge=Number(batch.targetAgeDays);
  const targetAge=Number.isInteger(dateBasedAge)&&dateBasedAge>0?dateBasedAge:enteredTargetAge;
  if(!Number.isInteger(targetAge)||targetAge<=0)throw new RangeError("Enter the farmer's target harvest age or save a target harvest date for this batch before planning feed.");
  const asOfDate=String(options.asOfDate||localToday());
  const asOfSerial=dateSerial(asOfDate,"Planning date");
  const currentAge=Math.max(placementAge,hasInitialAge
    ?configuredInitialAge+asOfSerial-placementSerial
    :asOfSerial-baseSerial+1);
  const planStartAgeDays=options.startAtCurrentAge===true?currentAge:placementAge;
  const planWeeks=Math.max(1,Math.ceil(targetAge/DAYS_PER_WEEK));
  const nextModel=JSON.parse(JSON.stringify(modelInput||createDefaultModel()));
  if(!Array.isArray(nextModel.weeklySchedule))nextModel.weeklySchedule=[];
  while(nextModel.weeklySchedule.length<planWeeks)nextModel.weeklySchedule.push(blankWeek(nextModel.weeklySchedule.length+1));
  nextModel.weeklySchedule=nextModel.weeklySchedule.slice(0,planWeeks).map((week,index)=>({
    ...blankWeek(index+1),...week,week:index+1,
    dailyIntakesKgPerBird:Array.isArray(week.dailyIntakesKgPerBird)?Array.from({length:7},(_,d)=>week.dailyIntakesKgPerBird[d]??null):Array(7).fill(null),
    farmFormulaId:week.farmFormulaId||null,formulaStageId:null,days:7
  }));
  const changes=(Array.isArray(batch.records)?batch.records:[])
    .filter(record=>["addition","sale","mortality"].includes(String(record.type||"").toLowerCase()))
    .map(record=>{
      const quantity=Number(record.quantity);
      if(!Number.isInteger(quantity)||quantity<=0)throw new RangeError("Flock additions, sales and mortality must be positive whole numbers.");
      const recordDate=String(record.date||String(record.createdAt||"").slice(0,10));
      const serial=dateSerial(recordDate,"Flock event date");
      if(serial<placementSerial)throw new RangeError("A flock event is dated before the batch placement date.");
      const ageDay=hasInitialAge
        ? configuredInitialAge+serial-placementSerial
        : serial-baseSerial+1;
      return {effectiveAgeDay:ageDay+1,type:String(record.type).toLowerCase(),quantity};
    }).sort((a,b)=>a.effectiveAgeDay-b.effectiveAgeDay);
  nextModel.birdCountByWeek=Array.from({length:planWeeks},(_,index)=>{
    const firstAgeDay=index*DAYS_PER_WEEK+1;
    const count=initial+sum(changes.filter(change=>change.effectiveAgeDay<firstAgeDay).map(change=>change.type==="addition"?change.quantity:-change.quantity));
    if(count<0)throw new RangeError("Recorded flock reductions exceed the birds available at the start of week "+(index+1)+".");
    return count;
  });
  const flockEvents=changes.filter(change=>change.effectiveAgeDay<=targetAge).map(change=>{
    const week=Math.floor((change.effectiveAgeDay-1)/DAYS_PER_WEEK)+1;
    return {week,dayIndex:(change.effectiveAgeDay-1)%DAYS_PER_WEEK,type:change.type,quantity:change.quantity};
  });
  nextModel.planStartAgeDays=planStartAgeDays;
  nextModel.planEndAgeDays=targetAge;
  nextModel.planCurrentAgeDays=currentAge;
  nextModel.planStartDate=asOfDate;
  nextModel.planAgeBasis=hasInitialAge?"placement-date-and-initial-age":batch.hatchDate?"hatch-date":"placement-date";
  return {
    model:nextModel,flockEvents,eventsApplied:changes.length,
    currentAgeDays:currentAge,targetAgeDays:targetAge,planStartAgeDays,planDays:Math.max(0,targetAge-planStartAgeDays+1),
    ageBasis:nextModel.planAgeBasis,
    eventTiming:"Dated flock changes take effect from the following feeding day because the batch records store dates, not times."
  };
}

function calculateBreakEvenSalePrice(input){
  const birds=nonNegative(input.birdsToSell,"Birds to sell");
  if(birds<=0)throw new RangeError("Enter at least one bird to sell.");
  const perBird=nonNegative(input.accumulatedCostPerBird,"Accumulated cost per bird");
  const sale=nonNegative(input.saleCostsTotal||0,"Sale costs");
  const other=nonNegative(input.otherAllocatedCostsTotal||0,"Other allocated costs");
  const total=birds*perBird+sale+other,breakEven=total/birds;
  const margin=input.profitMarginPercent==null?null:nonNegative(input.profitMarginPercent,"Profit margin");
  if(margin!=null&&margin>=100)throw new RangeError("Profit margin must be below 100% when expressed as a markup percentage.");
  return {birdsToSell:birds,allocatedCost:birds*perBird,saleCostsTotal:sale,otherAllocatedCostsTotal:other,totalCost:total,breakEvenPerBird:breakEven,suggestedPricePerBird:margin==null?null:breakEven*(1+margin/100),profitMarginPercent:margin};
}

function calculateBatchCostAllocation(input){
  const batch=input?.batch;
  if(!batch||typeof batch!=="object")throw new TypeError("A Broiler batch is required.");
  const saleDate=String(input.saleDate||"");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(saleDate))throw new TypeError("A valid sale date is required.");
  if(input.allCostsConfirmed!==true)throw new Error("Confirm that all chick, health and other farm costs through the sale date have been recorded.");
  const initial=finite(batch.initialBirds,"Initial birds");
  if(!Number.isInteger(initial)||initial<=0)throw new RangeError("The batch must have a positive whole-number starting bird count.");
  if(batch.chickCost==null||batch.chickCost==="")throw new Error("Enter the actual chick purchase cost per chick in the batch record.");
  const chickPrice=nonNegative(batch.chickCost,"Chick cost per bird");
  const records=Array.isArray(batch.records)?batch.records:[];
  const relevant=records.filter(record=>String(record.date||"")<=saleDate);
  let additions=0,mortality=0,sold=0,additionCost=0,otherCosts=0;
  for(const record of relevant){
    const type=String(record.type||"").toLowerCase(),date=String(record.date||"");
    if(type==="addition"&&date<=saleDate){
      const quantity=finite(record.quantity,"Added birds");
      if(!Number.isInteger(quantity)||quantity<=0)throw new RangeError("Added birds must be a positive whole number.");
      const cost=record.amount!=null&&record.amount!==""?nonNegative(record.amount,"Added bird purchase cost"):record.unitPrice!=null&&record.unitPrice!==""?quantity*nonNegative(record.unitPrice,"Added bird price"):null;
      if(cost==null)throw new Error("A bird addition on or before the sale date has no recorded purchase cost. Add its actual cost before calculating break-even.");
      additions+=quantity;additionCost+=cost;
    }
    if(type==="mortality"&&date<=saleDate){const quantity=finite(record.quantity,"Mortality");if(!Number.isInteger(quantity)||quantity<0)throw new RangeError("Mortality must be a whole number.");mortality+=quantity;}
    if(type==="sale"&&date<=saleDate){const quantity=finite(record.quantity,"Previously sold birds");if(!Number.isInteger(quantity)||quantity<0)throw new RangeError("Previously sold birds must be a whole number.");sold+=quantity;}
    if(type==="expense")otherCosts+=nonNegative(record.amount,"Farm expense");
    if(type==="health")otherCosts+=nonNegative(record.cost??0,"Health cost");
  }
  const saleableBirds=initial+additions-mortality,liveBirds=saleableBirds-sold;
  if(saleableBirds<=0||liveBirds<0)throw new RangeError("Recorded sales and mortality exceed the birds available by the sale date.");
  const feedTotal=nonNegative(input.feedCostTotal,"Feed cost total");
  const saleCost=nonNegative(input.saleCostPerBird??0,"Sale cost per bird");
  const chickPurchaseTotal=initial*chickPrice+additionCost,nonFeedCostTotal=chickPurchaseTotal+otherCosts;
  const allocatedChickCostPerBird=chickPurchaseTotal/saleableBirds,allocatedOtherCostPerBird=otherCosts/saleableBirds,allocatedFeedCostPerBird=feedTotal/saleableBirds;
  const breakEvenPerBird=allocatedChickCostPerBird+allocatedOtherCostPerBird+allocatedFeedCostPerBird+saleCost;
  return {initialBirds:initial,addedBirds:additions,mortalityBirds:mortality,previouslySoldBirds:sold,saleableBirds,liveBirds,chickPurchaseTotal,otherCostsTotal:otherCosts,nonFeedCostTotal,feedCostTotal:feedTotal,allocatedChickCostPerBird,allocatedOtherCostPerBird,allocatedFeedCostPerBird,saleCostPerBird:saleCost,breakEvenPerBird,totalAllocatedCost:breakEvenPerBird*saleableBirds};
}

function validateModel(model){
  const errors=[];
  if(!model||!Array.isArray(model.weeklySchedule)||!model.weeklySchedule.length)errors.push("The feeding plan needs at least one weekly schedule row.");
  for(const [index,week] of (model?.weeklySchedule||[]).entries()){
    if(!Number.isInteger(Number(week.week||index+1))||Number(week.week||index+1)<1)errors.push("Every feeding week needs a valid number.");
    if(!Array.isArray(week.dailyIntakesKgPerBird))errors.push("Week "+(index+1)+": daily intake entries must be a list.");
    else week.dailyIntakesKgPerBird.forEach((value,day)=>{if(!isBlank(value)&&(!Number.isFinite(Number(value))||Number(value)<0))errors.push("Week "+(index+1)+", day "+(day+1)+": enter a valid non-negative intake or leave it blank.");});
  }
  for(const [index,birds] of (model?.birdCountByWeek||[]).entries())if(!isBlank(birds)&&(!Number.isInteger(Number(birds))||Number(birds)<0))errors.push("Week "+(index+1)+": starting live birds must be a whole number of zero or more.");
  return {valid:errors.length===0,errors};
}
return Object.freeze({MODEL_VERSION,DAYS_PER_WEEK,createDefaultModel,calculate,buildFlockScheduleFromBatch,calculateBreakEvenSalePrice,calculateBatchCostAllocation,validateModel});
});
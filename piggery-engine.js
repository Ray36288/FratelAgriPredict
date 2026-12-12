/* Fratel AgriPredict — Piggery lifecycle calculations. */
(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  if(root)root.FratelPiggeryEngine=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(){
  "use strict";
  const n=value=>{const v=Number(value);return Number.isFinite(v)?v:0;};
  const positive=value=>Math.max(0,n(value));
  const ACTIVE=new Set(["planned","active"]);
  const COUNT_IN=new Set(["addition","transfer_in"]);
  const COUNT_OUT=new Set(["mortality","sale","transfer_out"]);
  const COST_TYPES=new Set(["feed","expense","health","treatment","vaccination","purchase","other_cost"]);
  function normaliseBatch(batch){
    if(!batch||typeof batch!=="object")throw new TypeError("A pig batch must be an object.");
    return {...batch,records:Array.isArray(batch.records)?batch.records:[],sows:Array.isArray(batch.sows)?batch.sows:[],initialBirds:positive(batch.initialBirds)};
  }
  function currentCount(batch){
    const b=normaliseBatch(batch);
    return Math.max(0,b.records.reduce((total,record)=>{
      const q=positive(record.quantity);
      if(COUNT_IN.has(record.type))return total+q;
      if(COUNT_OUT.has(record.type))return total-q;
      if(record.type==="transfer"&&record.direction==="out")return total-q;
      return total;
    },b.initialBirds));
  }
  function batchAgeWeeks(batch,asOfDate){
    const b=normaliseBatch(batch);
    if(b.initialAgeWeeks===null||b.initialAgeWeeks===undefined||b.initialAgeWeeks==="")return null;
    const start=String(b.ageRecordedOn||b.placementDate||"");
    if(!validCalendarDate(start)||!validCalendarDate(asOfDate||new Date().toISOString().slice(0,10)))return positive(b.initialAgeWeeks);
    const startParts=start.split("-").map(Number),endParts=String(asOfDate||new Date().toISOString().slice(0,10)).split("-").map(Number);
    const elapsed=Math.max(0,(Date.UTC(endParts[0],endParts[1]-1,endParts[2])-Date.UTC(startParts[0],startParts[1]-1,startParts[2]))/86400000);
    return positive(b.initialAgeWeeks)+elapsed/7;
  }
  function latestWeight(batch){
    const records=normaliseBatch(batch).records
      .filter(record=>record.type==="weight"&&positive(record.averageWeight)>0)
      .sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
    return records[0]||null;
  }
  function batchCosts(batch){
    return normaliseBatch(batch).records.reduce((sum,record)=>{
      const amount=positive(record.amount??record.cost??record.totalCost);
      return sum+(COST_TYPES.has(record.type)?amount:0);
    },0);
  }
  function batchRevenue(batch){
    return normaliseBatch(batch).records.reduce((sum,record)=>
      sum+(record.type==="sale"?positive(record.amount??record.totalCost):0),0);
  }
  function farmSummary(batches){
    const all=(batches||[]).map(normaliseBatch);
    const active=all.filter(batch=>ACTIVE.has(batch.status||"active"));
    const live=active.reduce((sum,batch)=>sum+currentCount(batch),0);
    const ofType=type=>active.filter(batch=>batch.kind===type).reduce((sum,batch)=>sum+currentCount(batch),0);
    const farrowings=all.flatMap(batch=>batch.records.filter(record=>record.type==="farrowing").map(record=>({batch,record})));
    const mortality=all.reduce((sum,batch)=>sum+batch.records.filter(record=>record.type==="mortality").reduce((s,r)=>s+positive(r.quantity),0),0);
    const costs=all.reduce((sum,batch)=>sum+batchCosts(batch),0);
    const revenue=all.reduce((sum,batch)=>sum+batchRevenue(batch),0);
    return{
      totalLiveAnimals:live,mothers:ofType("mothers"),boars:ofType("boars"),
      piglets:ofType("piglets"),weaners:ofType("weaners"),growers:ofType("growers"),finishers:ofType("finishers"),
      activeBatches:active.length,totalBatches:all.length,totalLitters:farrowings.length,
      bornAlive:farrowings.reduce((sum,item)=>sum+positive(item.record.bornAlive),0),
      stillborn:farrowings.reduce((sum,item)=>sum+positive(item.record.stillborn),0),
      mortality,costs,revenue,knownNet:revenue-costs
    };
  }
  function addDays(dateValue,days=114){
    const match=String(dateValue||"").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(!match)throw new TypeError("Enter a valid date in YYYY-MM-DD format.");
    const year=Number(match[1]),month=Number(match[2]),day=Number(match[3]);
    const date=new Date(Date.UTC(year,month-1,day));
    if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)throw new RangeError("The date is not valid.");
    date.setUTCDate(date.getUTCDate()+Math.floor(positive(days)));
    return date.toISOString().slice(0,10);
  }
  function lineage(batch,batches){
    const byId=new Map((batches||[]).map(item=>[String(item.id),item]));
    const chain=[],visited=new Set();let current=batch;
    while(current&&!visited.has(String(current.id))){
      visited.add(String(current.id));
      chain.unshift({id:current.id,name:current.name,kind:current.kind,motherSowTag:current.motherSowTag||"",farrowingDate:current.farrowingDate||current.placementDate||""});
      const parentId=current.sourceBatchId||current.motherBatchId;
      current=parentId?byId.get(String(parentId)):null;
    }
    return chain;
  }
  function upcomingFarrowings(batches,fromDate,toDate){
    return (batches||[]).flatMap(batch=>(batch.sows||[])
      .filter(sow=>sow.status==="pregnant"&&sow.expectedFarrowingDate)
      .filter(sow=>sow.expectedFarrowingDate>=fromDate&&sow.expectedFarrowingDate<=toDate)
      .map(sow=>({batchId:batch.id,batchName:batch.name,sowId:sow.id,tag:sow.tag||sow.name||"Unlabelled sow",date:sow.expectedFarrowingDate})))
      .sort((a,b)=>a.date.localeCompare(b.date));
  }
  function validCalendarDate(value){
    const parts=String(value||"").split("-").map(Number);
    if(parts.length!==3||parts.some(part=>!Number.isInteger(part)))return false;
    const [year,month,day]=parts;
    const date=new Date(Date.UTC(year,month-1,day));
    return date.getUTCFullYear()===year&&date.getUTCMonth()===month-1&&date.getUTCDate()===day;
  }
  function normaliseCohorts(value){
    if(Array.isArray(value))return value;
    if(value&&typeof value==="object")return [value];
    return [];
  }
  function cohortCount(value){
    return normaliseCohorts(value).reduce((sum,cohort)=>sum+positive(cohort?.count),0);
  }
  function validateFarmAssessment(profile){
    if(!profile||typeof profile!=="object")throw new TypeError("A current farm assessment is required.");
    if(!validCalendarDate(profile.baselineDate))throw new TypeError("Enter a valid assessment date.");
    const b=profile.breedingStock||{},p=profile.productionStock||{},f=profile.feedInventory||{},m=profile.financialPosition||{};
    for(const key of ["boars","gilts","openSows","pregnantSows","lactatingSows","drySows"]){
      const value=Number(b[key]);
      if(!Number.isInteger(value)||value<0)throw new RangeError("Enter a whole-number count for "+key.replace(/([A-Z])/g," $1")+". Use 0 when none are on the farm.");
    }
    for(const key of ["piglets","weaners","growers","finishers"]){
      const cohorts=normaliseCohorts(p[key]);
      if(!cohorts.length)throw new RangeError("Add at least one "+key+" age group, or record 0 animals.");
      for(let index=0;index<cohorts.length;index++){
        const cohort=cohorts[index]||{},count=Number(cohort.count);
        if(!Number.isInteger(count)||count<0)throw new RangeError("Enter a whole-number count for "+key+" group "+(index+1)+". Use 0 when none are in this group.");
        if(count>0&&(cohort.ageWeeks===null||cohort.ageWeeks===undefined||cohort.ageWeeks===""||!Number.isFinite(Number(cohort.ageWeeks))||Number(cohort.ageWeeks)<0)){
          throw new RangeError("Enter the current age in weeks for "+key+" group "+(index+1)+".");
        }
        if(count>0&&key==="piglets"&&!["known","partly_known","mixed","unknown"].includes(cohort.originStatus)){
          throw new TypeError("Record whether piglets group "+(index+1)+" has known, mixed or unknown origin.");
        }
      }
    }
    for(const [section,fields] of [[f,["totalFeedKg","totalFeedValueUGX"]],[m,["cashAvailableUGX","outstandingLiabilitiesUGX","fixedAssetsValueUGX"]]]){
      for(const key of fields){
        const raw=section[key];
        if(raw===null||raw===undefined||raw==="")continue;
        const value=Number(raw);
        if(!Number.isFinite(value)||value<0)throw new RangeError("Enter a valid non-negative value for "+key.replace(/([A-Z])/g," $1")+". Leave blank when unknown.");
      }
    }
    const penValue=profile.facilities?.penCount;
    if(penValue!==null&&penValue!==undefined&&penValue!==""&&(!Number.isInteger(Number(penValue))||Number(penValue)<0)){
      throw new RangeError("Enter a valid number of usable pig pens, or leave blank if not yet known.");
    }
    return true;
  }
  function farmAssessmentSummary(profile){
    const b=profile?.breedingStock||{},p=profile?.productionStock||{};
    const breedingFemales=["openSows","pregnantSows","lactatingSows","drySows"].reduce((sum,key)=>sum+positive(b[key]),0);
    const breedingAnimals=breedingFemales+positive(b.boars)+positive(b.gilts);
    const counts={};
    for(const key of ["piglets","weaners","growers","finishers"])counts[key]=cohortCount(p[key]);
    const productionAnimals=Object.values(counts).reduce((sum,value)=>sum+value,0);
    const operationMode=breedingAnimals&&productionAnimals?"integrated_breeding_and_growout":
      breedingAnimals?"breeding_and_piglet_production":
      productionAnimals?"pig_growout":"pre_operational";
    return {
      operationMode,breedingFemales,boars:positive(b.boars),gilts:positive(b.gilts),
      pregnantSows:positive(b.pregnantSows),lactatingSows:positive(b.lactatingSows),
      openSows:positive(b.openSows),drySows:positive(b.drySows),
      productionAnimals,piglets:counts.piglets,weaners:counts.weaners,
      growers:counts.growers,finishers:counts.finishers,
      totalOpeningAnimals:breedingAnimals+productionAnimals
    };
  }
  const FEEDING_CATEGORIES=Object.freeze({
    boars:"Breeding boars",gilts:"Replacement gilts",openSows:"Open / served sows",
    drySows:"Dry / resting sows",gestatingSows:"Pregnant sows",lactatingSows:"Lactating sows",
    unclassifiedSows:"Unclassified breeding mothers",piglets:"Piglets",weaners:"Weaners",
    growers:"Growers",finishers:"Finishers"
  });
  function validateFeedingProfile(profile){
    if(!profile||typeof profile!=="object"||Array.isArray(profile))throw new TypeError("Enter a valid feeding profile.");
    for(const [key,label] of Object.entries(FEEDING_CATEGORIES)){
      const row=profile[key]||{};
      for(const field of ["dailyIntakeKgPerHead","feedCostPerKgUGX"]){
        const raw=row[field];
        if(raw===null||raw===undefined||raw==="")continue;
        const value=Number(raw);
        if(!Number.isFinite(value)||value<0||(field==="dailyIntakeKgPerHead"&&value===0)){
          throw new RangeError(label+": "+(field==="dailyIntakeKgPerHead"?"daily intake must be greater than zero":"feed cost cannot be negative")+". Leave blank when unknown.");
        }
      }
    }
    return true;
  }
  function feedingSummary(batches,profile){
    const active=(batches||[]).map(normaliseBatch).filter(batch=>ACTIVE.has(batch.status||"active"));
    const counts={boars:0,gilts:0,piglets:0,weaners:0,growers:0,finishers:0,openSows:0,drySows:0,gestatingSows:0,lactatingSows:0,unclassifiedSows:0};
    const sowRows=[];
    for(const batch of active){
      if(["boars","gilts","piglets","weaners","growers","finishers"].includes(batch.kind))counts[batch.kind]+=currentCount(batch);
      if(batch.kind==="mothers"){
        const sows=(batch.sows||[]);
        sows.forEach(sow=>{
          sowRows.push({...sow,batchId:batch.id});
          const key=sow.status==="pregnant"?"gestatingSows":
            sow.status==="lactating"?"lactatingSows":
            sow.status==="dry"?"drySows":
            ["open","served","uncertain"].includes(sow.status)?"openSows":null;
          if(key)counts[key]++;
        });
        counts.unclassifiedSows+=Math.max(0,currentCount(batch)-sows.length);
      }
    }
    const rows=[];
    let knownDailyFeedKg=0,knownDailyCostUGX=0,missingIntakeAnimals=0,missingCostAnimals=0,totalAnimals=0;
    for(const [key,label] of Object.entries(FEEDING_CATEGORIES)){
      const count=counts[key]||0,settings=profile?.[key]||{};
      let knownKg=0,knownCost=0,missingIntake=0,missingCost=0;
      if(["gestatingSows","lactatingSows","openSows","drySows","unclassifiedSows"].includes(key)){
        const matching=sowRows.filter(sow=>{
          const sowKey=sow.status==="pregnant"?"gestatingSows":
            sow.status==="lactating"?"lactatingSows":
            sow.status==="dry"?"drySows":
            ["open","served","uncertain"].includes(sow.status)?"openSows":null;
          return sowKey===key;
        });
        for(const sow of matching){
          const intakeRaw=sow.dailyFeedKgPerDay??settings.dailyIntakeKgPerHead;
          const costRaw=sow.feedCostPerKgUGX??settings.feedCostPerKgUGX;
          if(intakeRaw==null||intakeRaw===""){missingIntake++;continue;}
          const kg=positive(intakeRaw);knownKg+=kg;
          if(costRaw==null||costRaw==="")missingCost++;
          else knownCost+=kg*positive(costRaw);
        }
        const unassigned=Math.max(0,count-matching.length);
        if(unassigned>0){
          if(settings.dailyIntakeKgPerHead==null||settings.dailyIntakeKgPerHead==="")missingIntake+=unassigned;
          else{
            const kg=positive(settings.dailyIntakeKgPerHead)*unassigned;knownKg+=kg;
            if(settings.feedCostPerKgUGX==null||settings.feedCostPerKgUGX==="")missingCost+=unassigned;
            else knownCost+=kg*positive(settings.feedCostPerKgUGX);
          }
        }
      }else if(count>0){
        if(settings.dailyIntakeKgPerHead==null||settings.dailyIntakeKgPerHead==="")missingIntake=count;
        else{
          knownKg=count*positive(settings.dailyIntakeKgPerHead);
          if(settings.feedCostPerKgUGX==null||settings.feedCostPerKgUGX==="")missingCost=count;
          else knownCost=knownKg*positive(settings.feedCostPerKgUGX);
        }
      }
      const hasSomeData=knownKg>0||knownCost>0;
      knownDailyFeedKg+=knownKg;knownDailyCostUGX+=knownCost;
      missingIntakeAnimals+=missingIntake;missingCostAnimals+=missingCost;totalAnimals+=count;
      rows.push({
        key,label,animalCount:count,
        dailyFeedKg:count===0?0:missingIntake===0?knownKg:null,
        knownDailyFeedKg:hasSomeData?knownKg:count===0?0:null,
        dailyCostUGX:count===0?0:missingIntake===0&&missingCost===0?knownCost:null,
        knownDailyCostUGX:knownCost>0?knownCost:count===0?0:null,
        missingIntakeAnimals:missingIntake,missingCostAnimals:missingCost,
        dailyIntakeKgPerHead:settings.dailyIntakeKgPerHead??null,
        feedCostPerKgUGX:settings.feedCostPerKgUGX??null,
        feedName:settings.feedName||""
      });
    }
    return {
      rows,totalAnimals,knownDailyFeedKg,knownDailyCostUGX,
      dailyFeedKg:missingIntakeAnimals===0?knownDailyFeedKg:null,
      dailyCostUGX:missingIntakeAnimals===0&&missingCostAnimals===0?knownDailyCostUGX:null,
      missingIntakeAnimals,missingCostAnimals,
      completeForIntake:missingIntakeAnimals===0,
      completeForCost:missingIntakeAnimals===0&&missingCostAnimals===0
    };
  }
  function validateRecord(record){
    if(!record||typeof record!=="object")throw new TypeError("A pig-farm record is required.");
    if(!record.type)throw new TypeError("Choose an activity type.");
    const dateMatch=String(record.date||"").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(!dateMatch)throw new TypeError("Choose a valid activity date.");
    const checkDate=new Date(Date.UTC(Number(dateMatch[1]),Number(dateMatch[2])-1,Number(dateMatch[3])));
    if(checkDate.getUTCFullYear()!==Number(dateMatch[1])||checkDate.getUTCMonth()!==Number(dateMatch[2])-1||checkDate.getUTCDate()!==Number(dateMatch[3]))throw new TypeError("The activity date is not a valid calendar date.");
    if(["addition","mortality","sale","transfer_in","transfer_out"].includes(record.type)&&(!Number.isInteger(n(record.quantity))||n(record.quantity)<=0))throw new RangeError("Pig numbers must be positive whole numbers.");
    if(n(record.quantity)<0)throw new RangeError("Activity quantity cannot be negative.");
    if(record.type==="feed"&&!(positive(record.quantity)>0))throw new RangeError("Enter a positive feed quantity in kilograms.");
    if(record.type==="weight"&&!(positive(record.averageWeight)>0))throw new RangeError("Enter a positive average pig weight in kilograms.");
    if(record.amount!=null&&(!Number.isFinite(Number(record.amount))||Number(record.amount)<0))throw new RangeError("Cost or sale amount cannot be negative.");
    return true;
  }
  return Object.freeze({normaliseBatch,currentCount,latestWeight,batchAgeWeeks,batchCosts,batchRevenue,farmSummary,addDays,lineage,upcomingFarrowings,validateRecord,validateFarmAssessment,farmAssessmentSummary,normaliseCohorts,cohortCount,FEEDING_CATEGORIES,validateFeedingProfile,feedingSummary});
});

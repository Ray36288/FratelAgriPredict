/* FratelAgriPredict — Piggery Project Calculator.
   Scenario data is stored per signed-in user on this browser. Farm records, Feed Management
   formulas and Feed Intake Variables are read-only source data. */
(() => {
  "use strict";
  const Engine = window.FratelPiggeryProjectCalculatorEngine;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const n = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const fmt = value => Number(value || 0).toLocaleString("en-UG", { maximumFractionDigits: 2 });
  const money = value => value == null ? "Not complete" : "UGX " + Math.round(Number(value) || 0).toLocaleString("en-UG");
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  const today = () => {
    const date = new Date();
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  };
  const ACTIVE = new Set(["piglets", "weaners", "growers", "finishers", "mothers"]);
  const BREEDING_GROUPS = [
    ["boars", "Breeding boars"], ["gilts", "Replacement gilts"],
    ["openSows", "Open / served sows"], ["pregnantSows", "Pregnant sows"],
    ["lactatingSows", "Lactating sows"], ["drySows", "Dry / resting sows"],
    ["unclassifiedSows", "Status not yet recorded"]
  ];
  const GROUP_PROFILE_KEYS = {
    boars: "boars", gilts: "gilts", openSows: "openSows",
    drySows: "drySows", unclassifiedSows: "unclassifiedSows"
  };
  const STAGE_DEFAULTS = [
    { id:"pre_starter_1", name:"Pre-starter 1", startWeek:1, endWeek:1 },
    { id:"pre_starter_2", name:"Pre-starter 2", startWeek:2, endWeek:6 },
    { id:"starter", name:"Starter", startWeek:7, endWeek:10 },
    { id:"grower", name:"Grower", startWeek:11, endWeek:16 },
    { id:"finisher", name:"Finisher", startWeek:17, endWeek:30 }
  ];
  let host = null, ownerId = "", scenario = null, sourceFingerprint = "", lastResult = null, lastPayload = null;
  let boundHost = null, clickHandlerBound = false, saveTimer = null, loadedOwnerId = "", savedPlans = [], savedPlansLoaded = false, savedPlansLoading = false;
  let portfolioHistoryTransactions = [], portfolioHistoryOwner = "", portfolioHistoryPromise = null, portfolioHistoryRequestOwner = "";
  let piggeryEnterpriseId = "", portfolioHistoryError = "";

  function feed() { return window.PiggeryFeed; }
  function scenarioKey() { return ownerId ? "fratel_piggery_project_scenario_v1:" + ownerId : ""; }
  function formulaList() {
    const current = (feed()?.state?.formulas || []).filter(formula => formula.status === "active");
    const ids = new Set(current.map(formula => String(formula.id)));
    const saved = (scenario?.savedFormulaSnapshots || []).filter(formula => formula?.id && !ids.has(String(formula.id)));
    return current.concat(saved.map(formula => ({ ...formula, status:"active" })));
  }
  function profile() { return feed()?.getFeedingProfile?.() || {}; }
  async function refreshPortfolioHistory(force=false) {
    if(!ownerId||!window.FratelCloud?.loadPortfolioData)return false;
    if(!force&&portfolioHistoryOwner===ownerId)return true;
    if(!force&&portfolioHistoryPromise&&portfolioHistoryRequestOwner===ownerId)return portfolioHistoryPromise;
    const expectedOwner=ownerId;
    portfolioHistoryRequestOwner=expectedOwner;
    const pending=(async()=>{
      const [portfolio,enterprise]=await Promise.all([
        window.FratelCloud.loadPortfolioData(false),
        window.FratelCloud.findEnterprise?.("piggery")
      ]);
      if(ownerId!==expectedOwner)return false;
      portfolioHistoryTransactions=Array.isArray(portfolio?.expenses)?portfolio.expenses:[];
      piggeryEnterpriseId=String(enterprise?.id||"");
      portfolioHistoryOwner=expectedOwner;
      portfolioHistoryError="";
      recalculate(false);
      return true;
    })().catch(error=>{
      if(ownerId===expectedOwner){
        portfolioHistoryError=String(error?.message||"Shared farm expenses could not be loaded.");
        statusMessage("Shared farm expenses could not be fetched. Printing remains locked until the farm ledger can be checked.","warning");
      }
      return false;
    }).finally(()=>{
      if(portfolioHistoryRequestOwner===expectedOwner){
        portfolioHistoryPromise=null;
        portfolioHistoryRequestOwner="";
      }
    });
    portfolioHistoryPromise=pending;
    return pending;
  }
  function actualFarmHistory() {
    const state=feed()?.state||{}, allBatches=Array.isArray(state.batches)?state.batches:[];
    const breedingIncluded=scenario?.settings?.breedingMode==="yes";
    const batches=scenario?.farmType==="new"?[]:allBatches.filter(batch=>breedingIncluded||!["mothers","boars","gilts"].includes(String(batch?.kind||"")));
    const cutoff=String(scenario?.settings?.startDate||today());
    const costTypes=new Set(["feed","expense","health","treatment","vaccination","purchase","other_cost"]);
    const activeProductionIds=new Set((scenario?.openingBatches||[])
      .filter(row=>row.sourceFarmKey&&row.sourceFarmId).map(row=>String(row.sourceFarmId)));
    const batchRecordIds=new Set();
    let batchCostsUGX=0,actualSalesUGX=0,pigsSold=0,bornAlive=0,batchExpenseCount=0,actualSaleCount=0;
    for(const batch of batches){
      for(const record of (batch?.records||[])){
        const date=String(record.date||"");
        if(!validFarmDate(date)||date>cutoff)continue;
        if(record.id)batchRecordIds.add(String(record.id));
        const type=String(record.type||"");
        const amount=n(record.amount??record.cost??record.totalCost);
        if(type==="farrowing")bornAlive+=Math.max(0,Number(record.bornAlive)||0);
        if(type==="sale"){
          const quantity=Math.max(0,Math.floor(Number(record.quantity)||0));pigsSold+=quantity;
          if(amount!==null){actualSaleCount++;if(!activeProductionIds.has(String(batch.id)))actualSalesUGX+=Math.max(0,amount);}
        } else if(date<=cutoff&&costTypes.has(type)&&amount!==null){
          // Acquisition is part of actual money already spent. The batch detail also
          // displays it, but the whole-project historical ledger includes this once.
          batchCostsUGX+=Math.max(0,amount);batchExpenseCount++;
        }
      }
    }
    const purchases=(scenario?.farmType==="new"?[]:(Array.isArray(state.purchases)?state.purchases:[]))
      .filter(row=>!row.voidedAt&&validFarmDate(String(row.date||""))&&String(row.date)<=cutoff);
    let ingredientPurchasesUGX=0,ingredientPaidUGX=0,supplierBalanceUGX=0;
    purchases.forEach(row=>{
      const total=Math.max(0,Number(row.totalCost??(Number(row.quantity||0)*Number(row.unitPrice||0)))||0);
      const paid=row.paidAmount!==undefined?Math.max(0,Number(row.paidAmount)||0):
        (Array.isArray(row.payments)?row.payments.reduce((sum,p)=>sum+Math.max(0,Number(p.amount)||0),0):(row.paymentStatus==="Paid"?total:0));
      ingredientPurchasesUGX+=total;ingredientPaidUGX+=Math.min(total,paid);
      supplierBalanceUGX+=Math.max(0,Number(row.balanceDue??(total-paid))||0);
    });
    let sharedFarmExpensesUGX=0,sharedFarmExpenseCount=0,piggeryLedgerExpensesUGX=0,piggeryLedgerExpenseCount=0;
    if(scenario?.farmType!=="new"&&portfolioHistoryOwner===ownerId){
      portfolioHistoryTransactions.forEach(transaction=>{
        const date=String(transaction.date||"");
        if(!validFarmDate(date)||date>cutoff||String(transaction.transactionType||"expense").toLowerCase()==="income")return;
        const category=String(transaction.category||"").toLowerCase();
        if(category==="feed_purchase_payment"||category==="feed purchase payment")return;
        const enterprise=String(transaction.enterprise||"farm");
        const belongsToPiggery=(!!piggeryEnterpriseId&&enterprise===piggeryEnterpriseId)||["piggery","pig","pigs"].includes(enterprise.toLowerCase());
        const isSharedFarm=enterprise==="farm"||!enterprise;
        if(!belongsToPiggery&&!isSharedFarm)return;
        const transactionId=String(transaction.id||""),reference=String(transaction.reference||"");
        if((transactionId&&batchRecordIds.has(transactionId))||(reference&&batchRecordIds.has(reference)))return;
        const amount=Math.max(0,Number(transaction.amount)||0);if(!amount)return;
        if(belongsToPiggery){piggeryLedgerExpensesUGX+=amount;piggeryLedgerExpenseCount++;}
        else{sharedFarmExpensesUGX+=amount;sharedFarmExpenseCount++;}
      });
    }
    let manualOpeningCosts=0,manualOpeningSold=0;
    (scenario?.openingBatches||[]).filter(row=>!row.sourceFarmKey).forEach(row=>{
      manualOpeningCosts+=Math.max(0,Number(row.purchaseCostUGX)||0)+Math.max(0,Number(row.historicalCostUGX)||0);
      manualOpeningSold+=Math.max(0,Number(row.historicalSoldCount)||0);
    });
    // If a purchased farm batch has no acquisition transaction, count the farmer-entered project-copy value once.
    (scenario?.openingBatches||[]).filter(row=>row.sourceFarmKey&&row.source==="purchased"&&row.purchaseCostRecordedInHistory!==true&&validFarmDate(String(row.date||""))&&String(row.date)<=cutoff).forEach(row=>{
      manualOpeningCosts+=Math.max(0,Number(row.purchaseCostUGX)||0);
    });
    if(scenario?.settings?.breedingMode==="yes"){
      (scenario?.mothers||[]).filter(row=>row.purchaseCostRecordedInHistory!==true&&String(row.entryDate||"")<=cutoff).forEach(row=>{manualOpeningCosts+=Math.max(0,Number(row.purchaseCostUGX)||0);});
      (scenario?.breedingStock||[]).filter(row=>String(row.entryDate||"")<=cutoff).forEach(row=>{manualOpeningCosts+=Math.max(0,Number(row.purchaseCostUGX)||0);});
    }
    const costUGX=batchCostsUGX+manualOpeningCosts+sharedFarmExpensesUGX+piggeryLedgerExpensesUGX;
    return {
      asOfDate:cutoff,batchCostsUGX,manualOpeningCostsUGX:manualOpeningCosts,costUGX,
      revenueUGX:actualSalesUGX,pigsSold:pigsSold+manualOpeningSold,bornAlive,
      sharedFarmExpensesUGX,sharedFarmExpenseCount,piggeryLedgerExpensesUGX,piggeryLedgerExpenseCount,
      ingredientPurchasesUGX,ingredientPaidUGX,supplierBalanceUGX,
      batchExpenseCount,feedPurchaseCount:purchases.length,actualSaleCount,
      portfolioHistoryLoaded:scenario?.farmType==="new"||portfolioHistoryOwner===ownerId
    };
  }
  function actualHistorySummaryHtml() {
    const h=actualFarmHistory();
    return '<div class="pig-project-history-strip"><div><b>'+money(h.costUGX)+'</b><span>Actual piggery and shared farm costs before '+esc(h.asOfDate)+'</span></div>'+
      '<div><b>'+money(h.revenueUGX)+'</b><span>Actual pig sales before projection</span></div>'+
      '<div><b>'+fmt(h.pigsSold)+'</b><span>Pigs already sold</span></div>'+
      '<div><b>'+money(h.piggeryLedgerExpensesUGX)+'</b><span>Other piggery expenses from farm ledger</span></div>'+
      '<div><b>'+money(h.sharedFarmExpensesUGX)+'</b><span>Shared farm expenses included</span></div>'+
      '<div><b>'+money(h.ingredientPurchasesUGX)+'</b><span>Ingredient purchases (inventory)</span></div>'+
      '<div><b>'+money(h.ingredientPaidUGX)+'</b><span>Paid to ingredient suppliers</span></div>'+
      '<div><b>'+money(h.supplierBalanceUGX)+'</b><span>Outstanding supplier balance</span></div></div>'+
      '<p class="pig-project-note">Actual pig-batch costs are fetched from Piggery Management; other expenses are fetched from the shared farm ledger where tagged to the piggery or recorded as farm-wide overhead. Ingredient purchases are stock procurement, not expensed a second time; paid amounts and supplier balances are shown separately. Purchase costs already assigned to an imported live batch are counted only in that batch.</p>';
  }
  function reportReadyForPrint(result) {
    // Print when calculation is available. Missing assumptions or a late shared ledger
    // create a provisional report with visibly incomplete financial totals.
    return !!(result && Array.isArray(result.missingInputs) && result.projectEndDate);
  }
  function formulaById(id) { return formulaList().find(item => String(item.id) === String(id)); }
  function currentFormulaPrice(formula, item) {
    const value = scenario?.priceOverrides?.[String(formula.id) + "::" + String(item.ingredientId)];
    return value !== undefined ? Number(value) : n(item.unitPrice);
  }
  function formulaSnapshot(formula) {
    return JSON.parse(JSON.stringify({
      id: String(formula.id), name: formula.name, stage: formula.stage,
      items: (formula.items || []).map(item => ({
        ingredientId: String(item.ingredientId), name: item.name,
        quantity: Number(item.quantity), unitPrice: Number(item.unitPrice)
      }))
    }));
  }
  function formulaOptions(selected = "") {
    const rows = formulaList().map(formula => {
      const detail = Engine.formulaCost(formulaSnapshot(formula), scenario?.priceOverrides || {});
      return '<option value="' + esc(formula.id) + '" ' + (String(selected) === String(formula.id) ? "selected" : "") + '>' +
        esc(formula.name) + " · " + (detail.costPerKg == null ? "price incomplete" : money(detail.costPerKg) + "/kg") + '</option>';
    });
    return '<option value="">Choose saved formula</option>' + rows.join("");
  }
  function formulaOverridesFromRow(row,fieldPrefix,targetPrefix) {
    const out={};
    Object.entries(row||{}).forEach(([key,value])=>{
      if(key.startsWith(fieldPrefix)&&String(value||"").trim())out[targetPrefix+key.slice(fieldPrefix.length)]=String(value);
    });
    return out;
  }
  function batchFormulaSelect(field,selected,label) {
    const options=formulaList().map(formula=>{
      const detail=Engine.formulaCost(formulaSnapshot(formula),scenario?.priceOverrides||{});
      return '<option value="'+esc(formula.id)+'" '+(String(selected||"")===String(formula.id)?"selected":"")+'>'+
        esc(formula.name)+' · '+(detail.costPerKg==null?"price incomplete":money(detail.costPerKg)+"/kg")+'</option>';
    }).join("");
    return '<label class="pig-form-field"><span>'+esc(label)+'</span><select data-project-sales-field="'+esc(field)+'"><option value="">Use farm default</option>'+options+'</select></label>';
  }
  function sowGroup(status) {
    const x=String(status||"unclassified").toLowerCase();
    if(["replacement_gilt","gilt","replacement gilt"].includes(x))return "gilts";
    return x==="pregnant"?"pregnantSows":x==="lactating"?"lactatingSows":x==="dry"?"drySows":["open","served","uncertain"].includes(x)?"openSows":"unclassifiedSows";
  }
  function isProductiveMotherStatus(status) {
    return ["open","served","uncertain","pregnant","lactating","dry"].includes(String(status||"").toLowerCase());
  }
  function reproductiveStatusLabel(status) {
    const labels={
      replacement_gilt:"Replacement gilt",
      open:"Open / ready",served:"Served / awaiting confirmation",
      pregnant:"Pregnant",lactating:"Lactating",dry:"Dry / resting",
      retired:"Retired",dead:"Dead / lost",culled:"Removed from breeding",
      unclassified:"Status not recorded",uncertain:"Status uncertain"
    };
    const value=String(status||"unclassified").toLowerCase();
    return labels[value]||value.replace(/_/g," ");
  }
  function calculateBreedingCounts(asOfDate=scenario?.settings?.startDate||today()) {
    const c={boars:0,gilts:0,openSows:0,pregnantSows:0,lactatingSows:0,drySows:0,unclassifiedSows:0};
    (scenario?.mothers||[]).forEach(x=>{if(["retired","dead","culled"].includes(String(x.status||"").toLowerCase()))return;if(!x.entryDate||x.entryDate<=asOfDate)c[sowGroup(x.status)]+=Math.max(0,Math.floor(x.count===undefined?1:number(x.count)));});
    (scenario?.breedingStock||[]).forEach(x=>{if(!x.entryDate||x.entryDate<=asOfDate)c[x.kind==="boars"?"boars":"gilts"]+=Math.max(0,Math.floor(number(x.count)));});
    return c;
  }
  function breedingAdditionsByGroup() {
    const result=Object.fromEntries(BREEDING_GROUPS.map(([k])=>[k,[]]));
    (scenario?.mothers||[]).forEach(x=>{if(["retired","dead","culled"].includes(String(x.status||"").toLowerCase()))return;const date=String(x.entryDate||"");if(date>scenario.settings.startDate)result[sowGroup(x.status)].push({date,count:Math.max(0,Math.floor(x.count===undefined?1:number(x.count)))});});
    (scenario?.breedingStock||[]).forEach(x=>{const date=String(x.entryDate||"");if(date>scenario.settings.startDate)result[x.kind==="boars"?"boars":"gilts"].push({date,count:Math.max(0,Math.floor(number(x.count)))});});
    return result;
  }
  function validFarmDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
    const [y,m,d]=String(value).split("-").map(Number),x=new Date(Date.UTC(y,m-1,d));
    return x.getUTCFullYear()===y&&x.getUTCMonth()===m-1&&x.getUTCDate()===d;
  }
  function ageWeeksFromBirthDate(birthDate,asOfDate) {
    if(!validFarmDate(birthDate)||!validFarmDate(asOfDate)||birthDate>asOfDate)return "";
    return Math.round((Date.parse(asOfDate+"T00:00:00Z")-Date.parse(birthDate+"T00:00:00Z"))/86400000/7*100)/100;
  }
  function farmBatchLiveCount(batch) {
    const E=window.FratelPiggeryEngine;
    if(E?.currentCount)return Math.max(0,Math.floor(Number(E.currentCount(batch))||0));
    let count=Math.max(0,Math.floor(Number(batch?.initialBirds)||0));
    (batch?.records||[]).forEach(r=>{const q=Math.max(0,Math.floor(Number(r.quantity)||0));if(["addition","transfer_in"].includes(r.type))count+=q;if(["mortality","sale","transfer_out"].includes(r.type))count-=q;if(r.type==="transfer"&&r.direction==="out")count-=q;});
    return Math.max(0,count);
  }
  function farmBatchAgeAt(batch,date) {
    const E=window.FratelPiggeryEngine;
    if(E?.batchAgeWeeks){const age=E.batchAgeWeeks(batch,date);return age==null||!Number.isFinite(Number(age))?"":Math.round(Number(age)*100)/100;}
    const age=n(batch?.initialAgeWeeks),recorded=String(batch?.ageRecordedOn||batch?.placementDate||"");
    if(age===null||!validFarmDate(recorded)||!validFarmDate(date)||recorded>date)return "";
    return Math.round((age+(Date.parse(date+"T00:00:00Z")-Date.parse(recorded+"T00:00:00Z"))/86400000/7)*100)/100;
  }
  function farmBatchLiveCountAt(batch,asOfDate) {
    const source=Array.isArray(batch?.records)?batch.records:[];
    const records=source.filter(record=>!validFarmDate(String(record.date||""))||String(record.date)<=asOfDate);
    const snapshot={...batch,records};
    return farmBatchLiveCount(snapshot);
  }
  function buildFarmOpeningImport() {
    const sourceBatches=(feed()?.state?.batches||[]).filter(batch=>
      batch&&["piglets","weaners","growers","finishers"].includes(String(batch.kind||""))&&
      !["closed","completed","archived"].includes(String(batch.status||"active").toLowerCase()));
    const asOf=String(scenario?.settings?.startDate||today()),rows=[],sales=[],warnings=[];
    let liveAnimals=0,plannedAnimals=0,activeBatchCount=0;
    const costTypes=new Set(["feed","expense","health","treatment","vaccination","purchase","other_cost"]);
    sourceBatches.forEach(batch=>{
      const entryDate=String(batch.placementDate||"");
      if(!validFarmDate(entryDate)) {
        warnings.push(String(batch.name||"A production batch")+" has no valid placement date and was not imported.");
        return;
      }
      if(entryDate>asOf&&String(batch.status||"active").toLowerCase()!=="planned")return;
      const snapshotDate=entryDate>asOf?entryDate:asOf;
      const records=(batch.records||[]).filter(record=>!validFarmDate(String(record.date||""))||String(record.date)<=snapshotDate);
      const live=farmBatchLiveCountAt(batch,snapshotDate);
      if(live<1)return;
      const original=Math.max(1,Math.floor(Number(batch.initialBirds)||live));
      const age=farmBatchAgeAt(batch,snapshotDate);
      const source=batch.motherBatchId||batch.sourceBatchId&&batch.litterId?"farm-born":
        ((batch.records||[]).some(record=>record.type==="transfer"&&record.direction==="in")?"transferred":"purchased");
      const parentId=String(batch.motherBatchId||batch.sourceBatchId||"");
      const parentBatch=source==="farm-born"
        ?(String(batch.motherBatchName||batch.sourceBatchName||"")||parentId):"";
      const history=records.filter(record=>validFarmDate(String(record.date||""))&&String(record.date)<=asOf);
      const historicalCost=history.reduce((sum,record)=>{
        const amount=n(record.amount??record.cost??record.totalCost);
        return sum+(costTypes.has(String(record.type||""))&&record.type!=="purchase"&&amount!==null?Math.max(0,amount):0);
      },0);
      const purchaseRecords=history.filter(record=>record.type==="purchase"&&n(record.amount??record.cost??record.totalCost)!==null);
      const recordedPurchaseCost=purchaseRecords.length?purchaseRecords.reduce((sum,record)=>sum+Math.max(0,Number(record.amount??record.cost??record.totalCost)||0),0):null;
      // Include sales dated on the projection start date as completed transactions.
      // The engine will post them on that date, while pre-start sales remain historical.
      const historicalSales=records.filter(record=>record.type==="sale"&&
        validFarmDate(String(record.date||""))&&String(record.date)<=asOf);
      const row={
        id:"farm-production-"+String(batch.id),sourceFarmId:String(batch.id),
        sourceFarmKey:"production:"+String(batch.id),name:String(batch.name||"Production batch"),
        kind:String(batch.kind),source,originalCount:original,liveCount:live,
        ageWeeks:age===""?"":age,date:entryDate,
        parentBreedingBatch:parentId,parentBreedingBatchName:parentBatch,
        motherBatchId:String(batch.motherBatchId||""),motherBatchName:String(batch.motherBatchName||parentBatch||""),
        motherSowId:String(batch.motherSowId||""),motherSowTag:String(batch.motherSowTag||""),
        litterId:String(batch.litterId||""),farrowingDate:String(batch.farrowingDate||batch.placementDate||""),
        totalBorn:n(batch.totalBorn),bornAlive:n(batch.bornAlive),stillborn:n(batch.stillborn),
        mummified:n(batch.mummified),averageWeightKg:n(batch.averageWeightKg),
        purchaseCostUGX:recordedPurchaseCost,purchaseCostRecordedInHistory:purchaseRecords.length>0,
        historicalCostUGX:historicalCost,historicalRevenueUGX:0,historicalSoldCount:0,
        mortalityPercent:"",sellingBasis:"",sellingPrice:"",saleWeightKg:"",targetSaleAgeWeeks:""
      };
      rows.push(row);
      if(entryDate>asOf)plannedAnimals+=live;else liveAnimals+=live;
      activeBatchCount++;
      historicalSales.forEach(record=>{
        const quantity=Math.max(0,Math.floor(Number(record.quantity)||0));
        if(quantity<1)return;
        const amount=n(record.amount??record.totalCost);
        sales.push({
          id:"farm-sale-"+String(batch.id)+"-"+String(record.id||sales.length+1),
          batchId:String(batch.id),batchName:String(batch.name||"Production batch"),
          saleDate:String(record.date),status:"completed",quantity,
          sellingBasis:"per_pig",sellingPrice:amount===null?"":amount/quantity,saleWeightKg:""
        });
      });
    });
    return {
      rows,sales,
      summary:{source:"Piggery Management",batchCount:activeBatchCount,liveAnimals,plannedAnimals,warnings},
      fingerprint:JSON.stringify({asOf,batches:sourceBatches.map(batch=>({
        id:batch.id,name:batch.name,kind:batch.kind,status:batch.status,placementDate:batch.placementDate,
        initialBirds:batch.initialBirds,initialAgeWeeks:batch.initialAgeWeeks,ageRecordedOn:batch.ageRecordedOn,
        motherBatchId:batch.motherBatchId,motherSowId:batch.motherSowId,records:batch.records||[]
      })).sort((a,b)=>String(a.id).localeCompare(String(b.id)))})
    };
  }
  function syncExistingProductionBatchesFromFarmRecords(force=false) {
    if(!scenario||!Array.isArray(feed()?.state?.batches))return false;
    const imported=buildFarmOpeningImport();
    if(!force&&String(scenario.farmProductionSourceFingerprint||"")===imported.fingerprint)return false;
    const previous=Array.isArray(scenario.openingBatches)?scenario.openingBatches:[];
    const oldImported=new Map(previous.filter(row=>row.sourceFarmKey).map(row=>[String(row.sourceFarmKey),row]));
    const projectFields=["mortalityPercent","sellingBasis","sellingPrice","saleWeightKg","targetSaleAgeWeeks"];
    const merged=imported.rows.map(row=>{
      const prior=oldImported.get(String(row.sourceFarmKey))||{};
      const next={...row};
      projectFields.forEach(field=>{if(prior[field]!==undefined&&prior[field]!=="")next[field]=prior[field];});
      return next;
    });
    scenario.openingBatches=scenario.farmType==="new"
      ?previous.filter(row=>!row.sourceFarmKey)
      :[...merged,...previous.filter(row=>!row.sourceFarmKey)];
    scenario.farmSalesSnapshot=scenario.farmType==="new"?[]:imported.sales;
    scenario.farmProductionSourceFingerprint=imported.fingerprint;
    scenario.farmProductionSourceSummary={...imported.summary,hasFarmProductionBatches:imported.summary.batchCount>0,newFarmMode:scenario.farmType==="new",syncedAt:new Date().toISOString()};
    scheduleSave();return true;
  }
  function farmProductionSourceSummaryHtml() {
    const s=scenario?.farmProductionSourceSummary;
    if(!s)return '<p class="pig-project-note">Checking current production batches…</p>';
    if(s.newFarmMode)return '<p class="pig-project-note">New-farm plan selected. Existing production batches are not included in this opening position.</p>';
    if(!s.hasFarmProductionBatches)return '<p class="pig-project-note">No active pig batches, including purchased mature pigs, were found in Piggery Management. Add a project-only batch below only when it is not already in farm records.</p>';
    return '<div class="pig-project-source-summary"><b>Purchased and farm-born batches imported from Piggery Management</b><span>'+fmt(s.liveAnimals)+' live pigs · '+fmt(s.plannedAnimals)+' planned arrivals · '+fmt(s.batchCount)+' batch records</span><small>Batch age, live count, origin, historical costs and completed sales are imported from dated farm records. Enter a project age where the farm register has none.</small><button type="button" class="pig-btn pig-btn-outline" data-project-refresh-production>Refresh production batches</button></div>'+
      (s.warnings||[]).map(item=>'<p class="pig-project-note" role="status">'+esc(item)+'</p>').join("");
  }
  function latestSowEvent(batch,sow,type) {
    const id=String(sow?.id||""),tag=String(sow?.tag||sow?.name||"").trim().toLowerCase();
    return (batch?.records||[]).filter(r=>r.type===type&&((id&&String(r.sowId||"")===id)||(tag&&String(r.sowTag||"").trim().toLowerCase()===tag)))
      .slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")))[0]||null;
  }
  function farmSowImportRow(batch,sow,index,asOfDate) {
    const farrowings=(batch.records||[]).filter(r=>r.type==="farrowing"&&(String(r.sowId||"")===String(sow.id||"")||String(r.sowTag||"").trim().toLowerCase()===String(sow.tag||sow.name||"").trim().toLowerCase()));
    const latestFarrow=farrowings.slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")))[0]||null;
    const matingEvent=latestSowEvent(batch,sow,"breeding"),birthDate=validFarmDate(sow.birthDate)?sow.birthDate:"";
    const ageBirth=ageWeeksFromBirthDate(birthDate,asOfDate),ageGroup=farmBatchAgeAt(batch,asOfDate);
    const mating=String(sow.lastMatingDate||matingEvent?.date||"");
    const expected=String(sow.expectedFarrowingDate||matingEvent?.expectedFarrowingDate||"");
    let expectedEstimated=sow.expectedFarrowingDateEstimated===true;
    if(!expectedEstimated&&mating&&expected&&window.FratelPiggeryEngine?.addDays){try{expectedEstimated=window.FratelPiggeryEngine.addDays(mating,114)===expected;}catch(_){}}
    const bornAlive=farrowings.reduce((sum,r)=>sum+Math.max(0,Number(r.bornAlive)||0),0);
    const lastFarrow=String(sow.lastFarrowingDate||latestFarrow?.date||"");
    const purchaseRecords=(batch.records||[]).filter(record=>record.type==="purchase"&&validFarmDate(String(record.date||""))&&String(record.date)<=asOfDate);
    const recordedPurchaseCost=purchaseRecords.reduce((sum,record)=>sum+Math.max(0,Number(record.amount??record.cost??record.totalCost)||0),0);
    const originalMotherCount=Math.max(1,Number(batch.initialBirds)||Number(batch.count)||Number(batch.sows?.length)||1);
    const recordedPurchaseUnit=recordedPurchaseCost>0?recordedPurchaseCost/originalMotherCount:null;
    const parity=sow.parity==null||sow.parity===""?farrowings.length:Number(sow.parity);
    return {
      id:"farm-sow-"+String(batch.id)+"-"+String(sow.id||index+1),name:String(sow.tag||sow.name||("Sow "+(index+1))),
      status:String(sow.status||"unclassified").toLowerCase(),count:1,
      ageWeeks:ageBirth!==""?ageBirth:ageGroup,entryDate:String(batch.placementDate||""),
      purchaseCostUGX:recordedPurchaseUnit===null?"":recordedPurchaseUnit,
      purchaseCostPerAnimalUGX:recordedPurchaseUnit===null?"":recordedPurchaseUnit,
      purchaseCostRecordedInHistory:recordedPurchaseUnit!==null,
      sourceFarmKey:"sow:"+String(batch.id)+":"+String(sow.id||index+1),sourceFarmBatchId:String(batch.id),
      sourceFarmSowId:String(sow.id||""),sourceFarmBatchName:String(batch.name||"Mother batch"),
      breed:String(sow.breed||batch.breed||""),birthDate,
      ageSource:ageBirth!==""?"Individual date of birth":(ageGroup!==""?"Mother batch's recorded starting age":"Age not recorded"),
      parity:Number.isFinite(parity)?parity:"",lastMatingDate:validFarmDate(mating)?mating:"",
      expectedFarrowingDate:validFarmDate(expected)?expected:"",expectedFarrowingDateEstimated:expectedEstimated,
      lastFarrowingDate:validFarmDate(lastFarrow)?lastFarrow:"",gestationWeek:n(sow.gestationWeek)??"",
      dailyFeedKgPerDay:n(sow.dailyFeedKgPerDay)??"",feedCostPerKgUGX:n(sow.feedCostPerKgUGX)??"",
      expectedServiceDate:validFarmDate(String(sow.expectedServiceDate||""))?String(sow.expectedServiceDate):"",
      offspringMortalityPercent:sow.offspringMortalityPercent??"",offspringSellingBasis:sow.offspringSellingBasis||"",
      offspringSellingPrice:sow.offspringSellingPrice??"",offspringSaleWeightKg:sow.offspringSaleWeightKg??"",
      historicalLitterCount:farrowings.length,historicalBornAlive:bornAlive,
      historicalAverageBornAlive:farrowings.length?Math.round(bornAlive/farrowings.length*100)/100:"",
      identityStatus:sow.identityStatus||"confirmed"
    };
  }
  function buildFarmMotherImport() {
    const sourceBatches=(feed()?.state?.batches||[]).filter(b=>b&&b.kind==="mothers");
    const asOf=String(scenario?.settings?.startDate||today()),rows=[],warnings=[];
    let live=0,planned=0,registered=0,unprofiled=0,batchCount=0;
    sourceBatches.forEach(batch=>{
      if(["closed","completed"].includes(String(batch.status||"active").toLowerCase()))return;
      const count=farmBatchLiveCount(batch);if(!count)return;
      batchCount++;if(batch.placementDate&&batch.placementDate>asOf)planned+=count;else live+=count;
      const sows=Array.isArray(batch.sows)?batch.sows:[],batchAge=farmBatchAgeAt(batch,asOf);
      if(sows.length>count){
        warnings.push(String(batch.name||"A mother batch")+" has "+sows.length+" individual sow profiles but only "+count+" live animals in its batch count. The calculator keeps the live total unclassified until those records are reconciled.");
        rows.push({id:"farm-batch-"+batch.id+"-reconcile",name:String(batch.name||"Mother batch")+" · reconcile sow register",status:"unclassified",count,ageWeeks:batchAge,entryDate:String(batch.placementDate||""),purchaseCostUGX:"",sourceFarmKey:"batch:"+batch.id+":reconcile",sourceFarmBatchId:String(batch.id),sourceFarmBatchName:String(batch.name||"Mother batch"),breed:String(batch.breed||""),registeredSowTags:sows.map(s=>s.tag||s.name||"Unlabelled").join(", ")});
        return;
      }
      sows.forEach((s,i)=>{rows.push(farmSowImportRow(batch,s,i,asOf));registered++;});
      const residual=Math.max(0,count-sows.length);
      if(residual){unprofiled+=residual;rows.push({id:"farm-batch-"+batch.id+"-unprofiled",name:"Unregistered mothers · "+String(batch.name||"Mother batch"),status:"unclassified",count:residual,ageWeeks:batchAge,entryDate:String(batch.placementDate||""),purchaseCostUGX:"",sourceFarmKey:"batch:"+batch.id+":unprofiled",sourceFarmBatchId:String(batch.id),sourceFarmBatchName:String(batch.name||"Mother batch"),breed:String(batch.breed||"")});}
    });
    return {
      rows,summary:{source:"Piggery Management",motherBatchCount:batchCount,liveMotherCount:live,plannedMotherCount:planned,individuallyRegistered:registered,unprofiledMotherCount:unprofiled,warnings},
      fingerprint:JSON.stringify({farmType:scenario?.farmType||"",asOf,batches:sourceBatches.map(b=>({id:b.id,name:b.name,status:b.status,placementDate:b.placementDate,initialBirds:b.initialBirds,initialAgeWeeks:b.initialAgeWeeks,ageRecordedOn:b.ageRecordedOn,breed:b.breed,sows:b.sows||[],records:b.records||[]})).sort((a,b)=>String(a.id).localeCompare(String(b.id)))})
    };
  }
  function syncExistingMothersFromFarmRecords(force=false) {
    if(!scenario||!Array.isArray(feed()?.state?.batches))return false;
    const imported=buildFarmMotherImport();
    const previous=Array.isArray(scenario.mothers)?scenario.mothers:[];
    if(!force&&String(scenario.farmMotherSourceFingerprint||"")===imported.fingerprint&&previous.some(row=>!!row.sourceFarmKey))return false;
    const hadImported=previous.some(row=>!!row.sourceFarmKey);
    const hasFarmBatches=(feed().state.batches||[]).some(b=>b?.kind==="mothers");
    const futureManual=row=>!row.sourceFarmKey&&row.entryDate&&String(row.entryDate)>String(scenario.settings.startDate||"");
    if(scenario.farmType!=="new"&&hasFarmBatches){
      const previousByKey=new Map(previous.filter(row=>row.sourceFarmKey).map(row=>[String(row.sourceFarmKey),row]));
      const projectFields=["ageWeeks","purchaseCostPerAnimalUGX","expectedServiceDate","expectedPigletsPerLitter","farrowingToNextServiceWeeks","lactationWeeks","expectedRemainingLittersPerMother","veterinaryBreedingCostPerMotherPerLitterUGX","offspringMortalityPercent","offspringSellingPrice","offspringTargetSaleAgeWeeks"];
      const mergedRows=imported.rows.map(row=>{
        const prior=previousByKey.get(String(row.sourceFarmKey||""));
        if(!prior)return row;
        const merged={...prior,...row};
        projectFields.forEach(field=>{if(prior[field]!==undefined&&prior[field]!==null&&prior[field]!=="")merged[field]=prior[field];});
        return merged;
      });
      scenario.mothers=[...mergedRows,...previous.filter(row=>!row.sourceFarmKey)];
    }
    else if(hadImported)scenario.mothers=previous.filter(row=>!row.sourceFarmKey);
    scenario.farmMotherSourceFingerprint=imported.fingerprint;
    if((scenario.mothers||[]).some(row=>number(row.count)>0))scenario.settings.breedingMode="yes";
    scenario.farmMotherSourceSummary={...imported.summary,hasFarmMotherBatches:hasFarmBatches,newFarmMode:scenario.farmType==="new",syncedAt:new Date().toISOString()};
    scheduleSave();return true;
  }
  function buildFarmBreedingStockImport() {
    const sourceBatches=(feed()?.state?.batches||[]).filter(batch=>
      batch&&["boars","gilts"].includes(String(batch.kind||""))&&
      !["closed","completed","archived"].includes(String(batch.status||"active").toLowerCase()));
    const asOf=String(scenario?.settings?.startDate||today()),rows=[];
    let boars=0,gilts=0,plannedBoars=0,plannedGilts=0;
    sourceBatches.forEach(batch=>{
      const entryDate=String(batch.placementDate||"");
      const future=validFarmDate(entryDate)&&entryDate>asOf;
      if(future&&String(batch.status||"active").toLowerCase()!=="planned")return;
      const snapshotDate=future?entryDate:asOf;
      const count=farmBatchLiveCountAt(batch,snapshotDate);
      if(count<1)return;
      const history=(batch.records||[]).filter(record=>
        validFarmDate(String(record.date||""))&&String(record.date)<=snapshotDate);
      const purchaseRecords=history.filter(record=>
        record.type==="purchase"&&n(record.amount??record.cost??record.totalCost)!==null);
      const purchaseTotal=purchaseRecords.reduce((sum,record)=>
        sum+Math.max(0,Number(record.amount??record.cost??record.totalCost)||0),0);
      const originalCount=Math.max(1,Math.floor(Number(batch.initialBirds)||count));
      const unitCost=purchaseRecords.length?purchaseTotal/originalCount:null;
      const kind=String(batch.kind);
      const age=farmBatchAgeAt(batch,snapshotDate);
      rows.push({
        id:"farm-breeding-batch-"+String(batch.id),
        name:String(batch.name||(kind==="boars"?"Breeding boar batch":"Replacement gilt batch")),
        kind,count,ageWeeks:age,entryDate,
        purchaseCostPerAnimalUGX:unitCost===null?"":unitCost,
        purchaseCostUGX:unitCost===null?"":unitCost*count,
        purchaseCostRecordedInHistory:unitCost!==null,
        sourceFarmKey:"breeding-batch:"+String(batch.id),
        sourceFarmBatchId:String(batch.id),sourceFarmBatchName:String(batch.name||""),
        breed:String(batch.breed||"")
      });
      if(kind==="boars"){if(future)plannedBoars+=count;else boars+=count;}
      else {if(future)plannedGilts+=count;else gilts+=count;}
    });
    return {
      rows,summary:{source:"Piggery Management",boars,gilts,plannedBoars,plannedGilts,batchCount:rows.length},
      fingerprint:JSON.stringify({asOf,batches:sourceBatches.map(batch=>({
        id:batch.id,name:batch.name,kind:batch.kind,status:batch.status,placementDate:batch.placementDate,
        initialBirds:batch.initialBirds,initialAgeWeeks:batch.initialAgeWeeks,ageRecordedOn:batch.ageRecordedOn,
        records:batch.records||[]
      })).sort((a,b)=>String(a.id).localeCompare(String(b.id)))})
    };
  }
  function syncExistingBreedingStockFromFarmRecords(force=false) {
    if(!scenario||!Array.isArray(feed()?.state?.batches))return false;
    const imported=buildFarmBreedingStockImport();
    if(!force&&String(scenario.farmBreedingStockSourceFingerprint||"")===imported.fingerprint)return false;
    const previous=Array.isArray(scenario.breedingStock)?scenario.breedingStock:[];
    const oldImported=new Map(previous.filter(row=>String(row.sourceFarmKey||"").startsWith("breeding-batch:"))
      .map(row=>[String(row.sourceFarmKey),row]));
    const merged=imported.rows.map(row=>{
      const prior=oldImported.get(String(row.sourceFarmKey))||{};
      const next={...row};
      ["ageWeeks","purchaseCostPerAnimalUGX","expectedServiceDate","expectedPigletsPerLitter","farrowingToNextServiceWeeks","lactationWeeks","expectedRemainingLittersPerMother","veterinaryBreedingCostPerMotherPerLitterUGX"].forEach(field=>{
        if(prior[field]!==undefined&&prior[field]!=="")next[field]=prior[field];
      });
      if(n(next.purchaseCostPerAnimalUGX)!==null)next.purchaseCostUGX=Number(next.purchaseCostPerAnimalUGX)*Number(next.count||0);
      return next;
    });
    const manual=previous.filter(row=>!String(row.sourceFarmKey||"").startsWith("breeding-batch:"));
    scenario.breedingStock=scenario.farmType==="new"?manual:[...merged,...manual];
    scenario.farmBreedingStockSourceFingerprint=imported.fingerprint;
    scenario.farmBreedingStockSourceSummary={
      ...imported.summary,hasFarmBreedingStockBatches:imported.rows.length>0,
      newFarmMode:scenario.farmType==="new",syncedAt:new Date().toISOString()
    };
    if(scenario.farmType!=="new"&&merged.some(row=>number(row.count)>0))scenario.settings.breedingMode="yes";
    scheduleSave();return true;
  }
  function farmBreedingStockSourceSummaryHtml() {
    const s=scenario?.farmBreedingStockSourceSummary;
    if(!s)return '<p class="pig-project-note">Checking breeding boar and replacement-gilt batches…</p>';
    if(s.newFarmMode)return '<p class="pig-project-note">New-farm plan selected. No existing breeding-stock batches are imported.</p>';
    if(!s.hasFarmBreedingStockBatches)return '<p class="pig-project-note">No separate boar or replacement-gilt batches were found. Replacement gilts registered inside a mother batch are counted from their reproductive status.</p>';
    return '<div class="pig-project-source-summary"><b>Breeding stock imported from Piggery Management</b><span>'+fmt(s.boars)+' available boars · '+fmt(s.gilts)+' available replacement gilts</span><small>'+fmt(s.plannedBoars)+' planned boars · '+fmt(s.plannedGilts)+' planned replacement gilts · '+fmt(s.batchCount)+' source batches</small><button type="button" class="pig-btn pig-btn-outline" data-project-refresh-breeding-stock>Refresh breeding-stock counts</button></div>';
  }

  function farmMotherSourceSummaryHtml() {
    const s=scenario?.farmMotherSourceSummary;if(!s)return '<p class="pig-project-note">Checking the existing breeding-mother register…</p>';
    if(s.newFarmMode)return '<p class="pig-project-note">New-farm plan selected. Existing Piggery Management mother records are not included in this new-farm opening position.</p>';
    if(!s.hasFarmMotherBatches)return '<p class="pig-project-note">No mother batches are recorded in Piggery Management yet. Project-only mother entries are kept separate until the farm register is updated.</p>';
    const warning=(s.warnings||[]).map(x=>'<p class="pig-project-note" role="status">'+esc(x)+'</p>').join("");
    return '<div class="pig-project-source-summary"><b>Imported from Piggery Management</b><span>'+fmt(s.liveMotherCount)+' current mothers · '+fmt(s.plannedMotherCount)+' planned arrivals · '+fmt(s.motherBatchCount)+' mother batches</span><small>'+esc(s.individuallyRegistered+' individually registered · '+s.unprofiledMotherCount+' not individually profiled')+'</small><button type="button" class="pig-btn pig-btn-outline" data-project-refresh-mothers>Refresh breeding records</button></div>'+warning;
  }

  function defaultScenario() {
    const saved=profile(),grow=saved.growOut||{};
    const stages=Array.isArray(grow.stages)&&grow.stages.length
      ?grow.stages.map(item=>({id:String(item.id),name:String(item.name),startWeek:Number(item.startWeek),endWeek:Number(item.endWeek),formulaId:String(item.formulaId||"")}))
      :STAGE_DEFAULTS.map(item=>({...item,formulaId:""}));
    const groups=saved.breeding?.groups||{},gestation=saved.breeding?.gestation||{},lactation=saved.breeding?.lactation||{};
    const copyBreedingCurve=curve=>Array.isArray(curve?.dailyIntakeKgPerHead)
      ?curve.dailyIntakeKgPerHead.map(value=>value==null||value===""?"":Number(value)):[];
    const breedingCurves={gestation:copyBreedingCurve(gestation),lactation:copyBreedingCurve(lactation)};
    const breedingGroups={};
    for(const [key] of BREEDING_GROUPS){
      const source=GROUP_PROFILE_KEYS[key]?groups[GROUP_PROFILE_KEYS[key]]:null;
      const curve=key==="pregnantSows"?gestation:key==="lactatingSows"?lactation:null;
      breedingGroups[key]={formulaId:String(source?.formulaId||curve?.formulaId||"")};
    }
    const averageCurve=curve=>{
      const values=(Array.isArray(curve?.dailyIntakeKgPerHead)?curve.dailyIntakeKgPerHead:[])
        .map(value=>n(value)).filter(value=>value!==null&&value>0);
      return values.length?values.reduce((sum,value)=>sum+value,0)/values.length:"";
    };
    const scalarIntake=key=>{
      const value=groups[key]?.dailyIntakeKgPerHead;
      return value==null||value===""?"":Number(value);
    };
    const breedingDailyIntake={
      boars:scalarIntake("boars"),gilts:scalarIntake("gilts"),openSows:scalarIntake("openSows"),
      pregnantSows:averageCurve(gestation),lactatingSows:averageCurve(lactation),
      drySows:scalarIntake("drySows"),unclassifiedSows:scalarIntake("unclassifiedSows")
    };
    return {
      name:"Piggery investment plan",
      farmType:"operating",
      farmEstablishedDate:today(),
      motherPlans:{},mothers:[],breedingStock:[],openingBatches:[],
      plannedBatches:[],labourPlan:[],salesPlan:[],farmSalesSnapshot:[],
      farmMotherSourceFingerprint:"",farmProductionSourceFingerprint:"",
      farmMotherSourceSummary:null,farmProductionSourceSummary:null,
      settings:{
        startDate:today(),periodValue:"24",periodUnit:"months",targetWeeks:"30",breedingMode:"no",
        mortalityPercent:"",newPigsPerBatch:"",firstBatchDate:today(),batchIntervalWeeks:"",
        purchasePricePerPig:"",sellingBasis:"per_pig",sellingPrice:"",saleWeightKg:"",
        littersPerSowPerYear:"",pigletsPerLitter:"",serviceAgeWeeks:"",cashAvailableUGX:"",historicalFarmCostUGX:"",historicalFarmRevenueUGX:""
      },
      growOutIntake:Array.from({length:30},(_,index)=>{
        const value=grow.dailyIntakeKgPerHead?.[index];return value==null||value===""?"":Number(value);
      }),
      stages,breedingGroups,breedingDailyIntake,breedingCurves,priceOverrides:{},otherCosts:[],capitalCosts:[],savedFormulaSnapshots:[],
      formulaSelections:Object.fromEntries(stages.map(stage=>["stage:"+stage.id,stage.formulaId]))
    };
  }

  function loadScenario() {
    ownerId = String(feed()?.state?.ownerId || "");
    loadedOwnerId = ownerId;
    const fresh = defaultScenario();
    sourceFingerprint = JSON.stringify({ growOut:profile().growOut, groups:profile().breeding?.groups, formulas:formulaList().map(item => item.id) });
    if (!ownerId) { scenario = fresh; return; }
    try {
      const raw = localStorage.getItem(scenarioKey());
      if (!raw) { scenario = fresh; return; }
      const saved = JSON.parse(raw);
      if (String(saved.ownerId) !== ownerId || !saved.scenario || typeof saved.scenario !== "object") {
        scenario = fresh; return;
      }
      scenario = { ...fresh, ...saved.scenario,
        settings:{ ...fresh.settings, ...(saved.scenario.settings || {}), sellingBasis:"per_pig" },
        growOutIntake:Array.isArray(saved.scenario.growOutIntake)
          ? Array.from({ length:30 }, (_, index) => {
              const value = saved.scenario.growOutIntake[index];
              return value == null || value === "" ? "" : Number(value);
            })
          : fresh.growOutIntake,
        stages:fresh.stages,
        breedingGroups:fresh.breedingGroups,
        breedingDailyIntake:{ ...fresh.breedingDailyIntake, ...(saved.scenario.breedingDailyIntake || {}) },
        breedingCurves:{
          gestation:Array.isArray(saved.scenario.breedingCurves?.gestation)?saved.scenario.breedingCurves.gestation.slice():fresh.breedingCurves.gestation.slice(),
          lactation:Array.isArray(saved.scenario.breedingCurves?.lactation)?saved.scenario.breedingCurves.lactation.slice():fresh.breedingCurves.lactation.slice()
        },
        priceOverrides:{ ...(saved.scenario.priceOverrides || {}) },
        savedFormulaSnapshots:Array.isArray(saved.scenario.savedFormulaSnapshots) ? saved.scenario.savedFormulaSnapshots : [],
        formulaSelections:fresh.formulaSelections,
        otherCosts:Array.isArray(saved.scenario.otherCosts) ? saved.scenario.otherCosts : [],
        capitalCosts:Array.isArray(saved.scenario.capitalCosts) ? saved.scenario.capitalCosts : [],
        farmType:saved.scenario.farmType||fresh.farmType,
        farmEstablishedDate:saved.scenario.farmEstablishedDate||fresh.farmEstablishedDate,
        motherPlans:{...(saved.scenario.motherPlans||{})},
        mothers:Array.isArray(saved.scenario.mothers)?saved.scenario.mothers.map(row=>({...row})):[],
        breedingStock:Array.isArray(saved.scenario.breedingStock)?saved.scenario.breedingStock.map(row=>({...row})):[],
        giltServicePlans:{...(saved.scenario.giltServicePlans||{})},
        openingBatches:Array.isArray(saved.scenario.openingBatches)?saved.scenario.openingBatches.map(row=>({...row})):[],
        plannedBatches:Array.isArray(saved.scenario.plannedBatches)?saved.scenario.plannedBatches.map((row,index)=>({...row,id:row.id||("planned-batch-"+(index+1))})):[],
        labourPlan:Array.isArray(saved.scenario.labourPlan)?saved.scenario.labourPlan.map(row=>({...row})):[],
        salesPlan:Array.isArray(saved.scenario.salesPlan)?saved.scenario.salesPlan.map(row=>({...row})):[]
      };
    } catch (_) { scenario = fresh; }
  }
  function normalizeMotherBatches() {
    if(!scenario)return;
    const rows=Array.isArray(scenario.mothers)?scenario.mothers:[];
    if(!rows.length || rows.every(row=>row.count!==undefined && row.name!==undefined))return;
    const grouped=new Map(),nextPlans={};
    rows.forEach((row,index)=>{
      const oldId=String(row.id||("legacy-mother-"+(index+1)));
      const plan=scenario.motherPlans?.[oldId]||{};
      const status=String(row.status||"unclassified").toLowerCase();
      const ageWeeks=row.ageWeeks??"";
      const entryDate=String(row.entryDate||scenario.settings.startDate||"");
      const nextFarrowingDate=String(plan.nextFarrowingDate||"");
      const lactationWeeks=plan.lactationWeeks??"";
      const pigletsPerLitter=plan.pigletsPerLitter??"";
      const key=JSON.stringify([status,ageWeeks,entryDate,nextFarrowingDate,lactationWeeks,pigletsPerLitter]);
      let batch=grouped.get(key);
      if(!batch){
        batch={id:"mother-batch-"+(grouped.size+1),name:String(row.name||("Converted mother batch "+(grouped.size+1))),
          status,count:0,ageWeeks,entryDate,purchaseCostUGX:"",_costTotal:0,_costComplete:true,
          nextFarrowingDate,lactationWeeks,pigletsPerLitter};
        grouped.set(key,batch);
      }
      batch.count+=Math.max(0,Math.floor(row.count===undefined?1:number(row.count)));
      if(n(row.purchaseCostUGX)===null)batch._costComplete=false;
      else batch._costTotal+=Number(row.purchaseCostUGX);
    });
    scenario.mothers=Array.from(grouped.values()).map(batch=>{
      nextPlans[batch.id]={nextFarrowingDate:batch.nextFarrowingDate,lactationWeeks:batch.lactationWeeks,pigletsPerLitter:batch.pigletsPerLitter};
      return {id:batch.id,name:batch.name,status:batch.status,count:batch.count,ageWeeks:batch.ageWeeks,
        entryDate:batch.entryDate,purchaseCostUGX:batch._costComplete?batch._costTotal:""};
    });
    scenario.motherPlans=nextPlans;
  }
  function saveScenario() {
    if (!ownerId || !scenarioKey()) return;
    try {
      localStorage.setItem(scenarioKey(), JSON.stringify({
        ownerId, savedAt:new Date().toISOString(), sourceFingerprint, scenario
      }));
      const status = $("#pigProjectSaveStatus");
      if (status) status.textContent = "Scenario saved on this device. Feed Management and Variables are unchanged.";
    } catch (_) {
      const status = $("#pigProjectSaveStatus");
      if (status) status.textContent = "This browser could not save the local scenario. Export or print your report before closing.";
    }
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveScenario, 250);
  }
  const projectEntryConfig={
    mothers:[
      ["name","Breeding group name / reference","text"],["status","Reproductive status","select",["replacement_gilt:Replacement gilt","open:Open / ready","served:Served / awaiting confirmation","pregnant:Pregnant","lactating:Lactating","dry:Dry / resting","retired:Retired","dead:Dead / lost","culled:Removed from breeding","unclassified:Status not recorded"]],
      ["count","Number of animals in this group","number"],["ageWeeks","Average age at project start / arrival (weeks)","number"],["entryDate","Date joined / planned arrival","date"],["purchaseCostPerAnimalUGX","Acquisition cost per animal (UGX)","number"]
    ],
    breedingStock:[
      ["name","Batch name / reference","text"],["kind","Animal category","select",["boars:Breeding boars","gilts:Replacement gilts"]],["count","Number of animals","number"],["ageWeeks","Average age (weeks)","number"],["entryDate","Date joined / planned arrival","date"],["purchaseCostPerAnimalUGX","Acquisition cost per animal (UGX)","number"],
      ["expectedServiceDate","Expected first service date (gilts)","date"],["expectedPigletsPerLitter","Expected live-born piglets per litter","number"],["farrowingToNextServiceWeeks","Weeks from farrowing until next service","number"],["lactationWeeks","Planned lactation duration (weeks)","number"],["expectedRemainingLittersPerMother","Expected remaining litters per gilt","number"],["veterinaryBreedingCostPerMotherPerLitterUGX","Vet & breeding cost per litter per gilt (UGX)","number"]
    ],
    openingBatches:[
      ["name","Batch name / reference","text"],["kind","Animal stage","select",["piglets:Piglets","weaners:Weaners","growers:Growers","finishers:Finishers"]],
      ["source","Origin","select",["purchased:Purchased","farm-born:Born on farm","transferred:Transferred"]],
      ["originalCount","Original number of animals","number"],["liveCount","Live animals at project start","number"],["ageWeeks","Current age (weeks)","number"],
      ["date","Date started / entered stage","date"],["parentBreedingBatch","Parent breeding batch (if farm-born)","text"],["purchaseCostUGX","Original animal purchase cost (UGX)","number"],
      ["historicalCostUGX","Other historical batch costs (UGX)","number"],["historicalRevenueUGX","Sales already received (UGX)","number"],["historicalSoldCount","Animals already sold","number"],["purchaseCostPerAnimalUGX","Acquisition cost per original animal (UGX)","number"]
    ]
  };
  function acquisitionUnitValue(row, collection) {
    const entered=n(row?.purchaseCostPerAnimalUGX);if(entered!==null)return entered;
    const total=n(row?.purchaseCostUGX),count=collection==="openingBatches"?n(row?.originalCount):n(row?.count);
    return total!==null&&count!==null&&count>0?total/count:"";
  }
  function cohortSalesDefaultsHtml(row,collection) {
    if(!["mothers","openingBatches"].includes(collection))return "";
    const mother=collection==="mothers";
    const fields=mother?[
      ["offspringMortalityPercent","Expected mortality in offspring (%)","number"],
      ["offspringSellingPrice","Expected selling price per offspring pig (UGX)","number"],
      ["offspringTargetSaleAgeWeeks","Expected offspring sale age (weeks)","number"]
    ]:[
      ["mortalityPercent","Expected batch mortality (%)","number"],
      ["sellingPrice","Expected selling price per pig (UGX)","number"],
      ["targetSaleAgeWeeks","Target sale age for this batch (weeks)","number"]
    ];
    const lifecycleFields=mother?[
      ["serviceAgeWeeks","First service age for this batch (weeks)","number"],
      ["expectedServiceDate","Expected first service date (replacement gilts)","date"],
      ["farrowingToNextServiceWeeks","Weeks from farrowing until next service","number"],
      ["lactationWeeks","Planned lactation duration (weeks)","number"],
      ["expectedPigletsPerLitter","Expected live-born piglets per mother per litter","number"],
      ["expectedRemainingLittersPerMother","Expected remaining litters per mother (investment allocation)","number"],
      ["veterinaryBreedingCostPerMotherPerLitterUGX","Vet & breeding cost per mother per litter (UGX)","number"],
      ["lastFarrowingDate","Last farrowing date (for lactating / previously farrowed mothers)","date"],
      ["lastMatingDate","Last mating date (for served / pregnant mothers)","date"],
      ["expectedFarrowingDate","Expected farrowing date (when already known)","date"]
    ]:[];
    const lifecycleHtml=mother?'<div class="pig-project-mother-cycle-grid">'+lifecycleFields.map(([field,title,type])=>{
      const value=esc(row[field]??"");
      const min=type==="date"?"":' min="'+(field==="veterinaryBreedingCostPerMotherPerLitterUGX"?"0":"1")+'"';
      const step=field==="expectedPigletsPerLitter"?"any":"1";
      return '<label class="pig-form-field"><span>'+title+'</span><input type="'+type+'"'+(type==="number"?min+' step="'+step+'"':"")+' data-project-sales-field="'+field+'" value="'+value+'" placeholder="'+(field==="serviceAgeWeeks"?"Use farm default":"Enter for this batch")+'"></label>';
    }).join("")+'</div>':"";
    const formulaFields=mother?[
      ...[["openSows","Open / served mothers"],["pregnantSows","Pregnant mothers"],["lactatingSows","Lactating mothers"],["drySows","Dry / resting mothers"]]
        .map(([key,label])=>({field:"motherFormula:"+key,label})),
      ...scenario.stages.map(stage=>({field:"offspringFormula:"+stage.id,label:"Offspring · "+stage.name+" (weeks "+stage.startWeek+"–"+stage.endWeek+")"}))
    ]:scenario.stages.map(stage=>({field:"feedFormula:"+stage.id,label:stage.name+" (weeks "+stage.startWeek+"–"+stage.endWeek+")"}));
    const formulaDefaultsHtml='<details class="pig-project-batch-formulas"><summary>Feed formulas for this '+(mother?"mother and offspring batch":"batch")+'</summary><div class="pig-project-sales-default-grid">'+
      formulaFields.map(item=>batchFormulaSelect(item.field,row[item.field],item.label)).join("")+
      '</div><p class="pig-project-note">'+(mother?"Choose separate formulas for the mother during each reproductive phase and for offspring at each growth stage. Formula prices are calculated from the saved recipe and ingredient prices.":"Choose formulas for this batch at each age stage. Blank selections use the farm stage formula.")+'</p></details>';
    const label=mother?"Reproductive schedule & offspring sales assumptions":"Sales assumptions for this production batch";
    return '<details class="pig-project-sales-defaults"><summary>'+label+'</summary>'+lifecycleHtml+formulaDefaultsHtml+'<div class="pig-project-sales-default-grid">'+fields.map(([field,title,type])=>{
      const value=esc(row[field]??"");
      if(type==="select"){
        const selected=row[field]||"";
        return '<label class="pig-form-field"><span>'+title+'</span><select data-project-sales-field="'+field+'"><option value="">Use project default</option><option value="per_pig" '+(selected==="per_pig"?"selected":"")+'>Per pig</option><option value="per_kg" '+(selected==="per_kg"?"selected":"")+'>Per kilogram</option></select></label>';
      }
      const max=field.toLowerCase().includes("mortality")?' max="100"':"";
      return '<label class="pig-form-field"><span>'+title+'</span><input type="number" min="0"'+max+' step="any" data-project-sales-field="'+field+'" value="'+value+'" placeholder="Use project default"></label>';
    }).join("")+'</div><p class="pig-project-note">'+(mother?"The repeat-service interval starts at farrowing and ends at the next service. Dated events determine offspring batches; the annual rate is checked against that schedule.":"Leave blank to use farm defaults. Batch-level assumptions override project defaults.")+'</p></details>';
  }
  function projectEntryRows(collection) {
    const rows=scenario[collection]||[],fields=projectEntryConfig[collection]||[];
    if(!rows.length)return '<p class="pig-project-empty">No entries yet. Use the button below to add one.</p>';
    return rows.map((row,index)=>{
      const imported=!!row.sourceFarmKey;
      const controls=fields.map(([field,label,type,options])=>{
        const rawValue=field==="purchaseCostPerAnimalUGX"?acquisitionUnitValue(row,collection):row[field];
        const missingImportedPurchaseCost=imported&&field==="purchaseCostPerAnimalUGX"&&n(row.purchaseCostUGX)===null&&row.purchaseCostRecordedInHistory!==true;
        const giltOnly=collection==="breedingStock"&&["expectedServiceDate","expectedPigletsPerLitter","farrowingToNextServiceWeeks","lactationWeeks","expectedRemainingLittersPerMother","veterinaryBreedingCostPerMotherPerLitterUGX"].includes(field);
        const editableProjectField=["ageWeeks","expectedServiceDate","expectedPigletsPerLitter","farrowingToNextServiceWeeks","lactationWeeks","expectedRemainingLittersPerMother","veterinaryBreedingCostPerMotherPerLitterUGX"].includes(field);
        const value=esc(rawValue??""),locked=imported&&!editableProjectField&&!missingImportedPurchaseCost?" disabled":"";
        const giltAttrs=giltOnly?' data-breeding-stock-gilt-only'+(row.kind!=="gilts"?" hidden":""):"";
        if(type==="select")return '<label class="pig-form-field"><span>'+label+'</span><select data-project-entry-field="'+field+'"'+locked+'>'+(options||[]).map(option=>{const [v,t]=option.split(":");return '<option value="'+v+'" '+(String(row[field]||"")===v?"selected":"")+'>'+t+'</option>';}).join("")+'</select></label>';
        const numeric=type==="number",step=field==="count"?"1":"any",minimum=field==="count"?"1":"0";
        return '<label class="pig-form-field"'+giltAttrs+'><span>'+label+'</span><input type="'+type+'" '+(numeric?'min="'+minimum+'" step="'+step+'"':'')+' data-project-entry-field="'+field+'" value="'+value+'"'+locked+'></label>';
      }).join("");
      const details=imported?[
        row.sourceFarmBatchName?"Source batch: "+row.sourceFarmBatchName:"",row.breed?"Breed: "+row.breed:"",
        row.ageSource?"Age source: "+row.ageSource:"",row.identityStatus?"Identity status: "+row.identityStatus:"",
        row.registeredSowTags?"Registered sow profiles: "+row.registeredSowTags:"",
        row.birthDate?"Date of birth: "+row.birthDate:"",row.parity!==""&&row.parity!==undefined?"Previous litters: "+row.parity:"",
        row.lastMatingDate?"Last mating: "+row.lastMatingDate:"",
        row.expectedFarrowingDate?"Expected farrowing: "+row.expectedFarrowingDate+(row.expectedFarrowingDateEstimated?" (estimated)":" (recorded)"):"",
        row.lastFarrowingDate?"Last farrowing: "+row.lastFarrowingDate:"",
        row.gestationWeek!==""&&row.gestationWeek!==undefined?"Pregnancy week: "+row.gestationWeek:"",
        row.dailyFeedKgPerDay!==""&&row.dailyFeedKgPerDay!==undefined?"Individual feed allocation: "+row.dailyFeedKgPerDay+" kg/day":"",
        row.feedCostPerKgUGX!==""&&row.feedCostPerKgUGX!==undefined?"Recorded individual feed cost: UGX "+row.feedCostPerKgUGX+"/kg":"",
        row.historicalLitterCount?"Recorded litters: "+row.historicalLitterCount:"",
        row.historicalAverageBornAlive!==""&&row.historicalAverageBornAlive!==undefined?"Historical average live-born: "+row.historicalAverageBornAlive:""
      ].filter(Boolean).map(v=>'<span>'+esc(v)+'</span>').join(" · "):"";
      const sourceNote=imported?'<p class="pig-project-note" style="grid-column:1/-1">Farm record · batch identity and live count are read-only. Age, expected gilt service date and breeding assumptions can be entered in this project copy only; they do not change the farm register.'+(details?'<br>'+details:'')+'</p>':'<button type="button" class="pig-project-remove" data-remove-project-entry="'+collection+':'+index+'">Remove</button>';
      const salesDefaults=cohortSalesDefaultsHtml(row,collection);
      return '<div class="pig-project-expense-row" data-project-entry-row="'+collection+'" data-project-entry-index="'+index+'">'+controls+sourceNote+salesDefaults+'</div>';
    }).join("");
  }
  function collectProjectEntryRows() {
    for(const collection of Object.keys(projectEntryConfig)){
      scenario[collection]=$$('[data-project-entry-row="'+collection+'"]',host).map(row=>{
        const index=Number(row.dataset.projectEntryIndex),old=(scenario[collection]||[])[index]||{},next={...old};
        projectEntryConfig[collection].forEach(([field])=>{const el=row.querySelector('[data-project-entry-field="'+field+'"]');if(el)next[field]=el.value;});
        row.querySelectorAll("[data-project-sales-field]").forEach(el=>{next[el.dataset.projectSalesField]=el.value;});
        if(projectEntryConfig[collection].some(([field])=>field==="purchaseCostPerAnimalUGX")){
          const unit=n(next.purchaseCostPerAnimalUGX),quantity=collection==="openingBatches"?n(next.originalCount):n(next.count);
          next.purchaseCostUGX=unit===null||quantity===null?"":unit*quantity;
        }
        return next;
      });
    }
  }
  function currentGrowOutBatches() {
    return (scenario.openingBatches||[]).filter(row=>number(row.liveCount)>0).map(row=>({
      id:String(row.sourceFarmId||row.id||row.name||"project-opening-batch"),name:String(row.name||"Unnamed batch"),kind:String(row.kind||"weaners"),
      liveCount:Math.max(0,Math.floor(number(row.liveCount))),originalCount:Math.max(0,Math.floor(number(row.originalCount||row.liveCount))),
      ageWeeks:n(row.ageWeeks),targetWeeks:n(row.targetSaleAgeWeeks),
      feedFormulaSelections:formulaOverridesFromRow(row,"feedFormula:","stage:"),
      forecastStartDate:row.sourceFarmKey&&String(row.date||"")>String(scenario.settings.startDate)?String(row.date):scenario.settings.startDate,
      source:row.source==="farm-born"?"Farm-born":row.source==="transferred"?"Transferred":"Purchased",
      motherBatchId:String(row.motherBatchId||row.parentBreedingBatch||"")||null,
      motherBatchName:String(row.motherBatchName||row.parentBreedingBatchName||""),
      motherSowId:row.motherSowId?String(row.motherSowId):null,
      motherSowTag:String(row.motherSowTag||""),
      litterId:String(row.litterId||""),
      farrowingDate:String(row.farrowingDate||row.date||""),
      totalBorn:n(row.totalBorn),bornAlive:n(row.bornAlive),stillborn:n(row.stillborn),
      mummified:n(row.mummified),averageWeightKg:n(row.averageWeightKg),
      purchaseCostUGX:n(row.purchaseCostUGX),requiresPurchaseCost:row.source==="purchased",
      mortalityPercent:n(row.mortalityPercent),sellingBasis:"per_pig",sellingPrice:n(row.sellingPrice),saleWeightKg:null,allowHistoricalSales:true,
      historicalCostUGX:number(row.historicalCostUGX),historicalRevenueUGX:number(row.historicalRevenueUGX),historicalSoldCount:number(row.historicalSoldCount)
    }));
  }
  function farmPositionRows() {
    return currentGrowOutBatches().map(x=>'<tr><td><b>'+esc(x.name)+'</b></td><td>'+esc(x.kind)+'</td><td>'+fmt(x.originalCount)+'</td><td>'+fmt(x.liveCount)+'</td><td>'+(x.ageWeeks==null?"Not recorded":fmt(x.ageWeeks)+" weeks")+'</td><td>'+esc(x.source)+'</td><td>'+money(x.purchaseCostUGX)+'</td><td>'+money(x.historicalCostUGX)+'</td><td>'+money(x.historicalRevenueUGX)+'</td></tr>').join("");
  }
  function refreshBreedingGroupCells() {
    const counts=calculateBreedingCounts();
    BREEDING_GROUPS.forEach(([key])=>{
      const count=counts[key]||0;
      const countCell=$('[data-group-count="'+key+'"]',host);
      if(countCell)countCell.textContent=fmt(count);
      const dailyCell=$('[data-breeding-daily="'+key+'"]',host);
      const costCell=$('[data-breeding-cost="'+key+'"]',host);
      if(key==="pregnantSows"||key==="lactatingSows"){
        const curve=key==="pregnantSows"?scenario.breedingCurves?.gestation:scenario.breedingCurves?.lactation;
        if(dailyCell)dailyCell.textContent="Daily Variables curve · "+(curve?.length||0)+" days";
        if(costCell)costCell.textContent="Calculated by timeline";
      }else{
        const intake=n(scenario.breedingDailyIntake?.[key]);
        const dailyFeed=intake===null?null:intake*count;
        const formula=formulaById(scenario.breedingGroups[key]?.formulaId);
        const cost=formula?Engine.formulaCost(formulaSnapshot(formula),scenario.priceOverrides).costPerKg:null;
        if(dailyCell)dailyCell.textContent=dailyFeed===null?"Not entered":fmt(dailyFeed)+" kg/day";
        if(costCell)costCell.textContent=dailyFeed===null||cost===null?"Not priced":money(dailyFeed*cost);
      }
    });
    const openingMothers=counts.openSows+counts.pregnantSows+counts.lactatingSows+counts.drySows+counts.unclassifiedSows;
    const openingBreeding=counts.boars+counts.gilts;
    $('[data-project-entry-row="breedingStock"]',host).forEach(row=>{
      const kind=row.querySelector('[data-project-entry-field="kind"]')?.value||"boars";
      row.querySelectorAll("[data-breeding-stock-gilt-only]").forEach(field=>{field.hidden=kind!=="gilts";});
    });
    const openingProduction=(scenario.openingBatches||[]).reduce((sum,row)=>sum+Math.max(0,Math.floor(number(row.liveCount))),0);
    const metricValues={
      "opening-animal-count":openingMothers+openingBreeding+openingProduction,
      "opening-mother-count":openingMothers,
      "opening-breeding-count":openingBreeding,
      "opening-production-count":(scenario.openingBatches||[]).length
    };
    Object.entries(metricValues).forEach(([key,value])=>{
      const target=$('[data-project-metric="'+key+'"]',host);
      if(target)target.textContent=fmt(value);
    });
    (scenario.mothers||[]).forEach((row,index)=>{
      const name=$('[data-mother-batch-name="'+CSS.escape(String(row.id))+'"]',host);
      const meta=$('[data-mother-batch-meta="'+CSS.escape(String(row.id))+'"]',host);
      if(name)name.textContent=row.name||("Breeding group "+(index+1));
      const age=n(row.ageWeeks);
      if(meta)meta.textContent=fmt(row.count)+(String(row.status||"").toLowerCase()==="replacement_gilt"?" replacement gilts":" mothers")+" · "+reproductiveStatusLabel(row.status)+" · age "+(age===null?"not recorded":fmt(age)+" weeks")+" · joined "+(row.entryDate||"not dated");
    });
  }
  function addProjectEntry(collection) {
    const defaults={
      mothers:{id:"mother-batch-"+Date.now(),name:"Breeding group "+((scenario.mothers||[]).length+1),status:"served",count:"",ageWeeks:"",entryDate:scenario.settings.startDate,purchaseCostUGX:"",
        serviceAgeWeeks:"",farrowingToNextServiceWeeks:"",lactationWeeks:"",expectedPigletsPerLitter:"",lastFarrowingDate:"",lastMatingDate:"",expectedFarrowingDate:""},
      breedingStock:{id:"breeding-batch-"+Date.now(),name:"Replacement gilt batch "+((scenario.breedingStock||[]).length+1),kind:"gilts",count:"",ageWeeks:"",entryDate:scenario.settings.startDate,purchaseCostUGX:"",expectedServiceDate:"",expectedPigletsPerLitter:"",farrowingToNextServiceWeeks:"",lactationWeeks:"",expectedRemainingLittersPerMother:"",veterinaryBreedingCostPerMotherPerLitterUGX:""},
      openingBatches:{id:"opening-"+Date.now(),name:"",kind:"weaners",source:"purchased",originalCount:"",liveCount:"",ageWeeks:"",date:scenario.settings.startDate,parentBreedingBatch:"",purchaseCostUGX:"",historicalCostUGX:"",historicalRevenueUGX:"",historicalSoldCount:""}
    };
    if(!defaults[collection])return;
    collectProjectEntryRows();scenario[collection].push(defaults[collection]);
    if(collection==="mothers"||collection==="breedingStock")scenario.settings.breedingMode="yes";
    const ids={mothers:"Mothers",breedingStock:"BreedingStock",openingBatches:"OpeningBatches"};
    const target=$("#pigProject"+ids[collection],host);if(target)target.innerHTML=projectEntryRows(collection);
    if(collection==="mothers"){const sched=$("#pigProjectMotherSchedule",host);if(sched)sched.innerHTML=motherScheduleRows()||'<tr><td colspan="3">No mothers entered.</td></tr>';}
    refreshBreedingGroupCells();
    scheduleSave();recalculate(false);
  }
  function removeProjectEntry(value) {
    const [collection,indexText]=value.split(":");if(!projectEntryConfig[collection])return;
    collectProjectEntryRows();scenario[collection].splice(Number(indexText),1);
    const ids={mothers:"Mothers",breedingStock:"BreedingStock",openingBatches:"OpeningBatches"};
    const target=$("#pigProject"+ids[collection],host);if(target)target.innerHTML=projectEntryRows(collection);
    if(collection==="mothers"){const sched=$("#pigProjectMotherSchedule",host);if(sched)sched.innerHTML=motherScheduleRows()||'<tr><td colspan="3">No mothers entered.</td></tr>';}
    refreshBreedingGroupCells();
    scheduleSave();recalculate(false);
  }
  function plannedBatchRows() {
    if(!scenario.plannedBatches.length)return '<p class="pig-project-empty">No purchased batches planned. Add one only when you intend to buy pigs during this project.</p>';
    return scenario.plannedBatches.map((row,index)=>
      '<div class="pig-project-planned-batch" data-planned-batch-row="'+index+'">'+
      '<label class="pig-form-field"><span>Batch name</span><input type="text" data-planned-name value="'+esc(row.name||("Purchase batch "+(index+1)))+'" placeholder="e.g. July weaners"></label>'+
      '<label class="pig-form-field"><span>Animal stage</span><select data-planned-kind>'+[["piglets","Piglets"],["weaners","Weaners"],["growers","Growers"],["finishers","Finishers"]].map(x=>'<option value="'+x[0]+'" '+(row.kind===x[0]?"selected":"")+'>'+x[1]+'</option>').join("")+'</select></label>'+
      '<label class="pig-form-field"><span>Arrival date</span><input type="date" data-planned-date value="'+esc(row.date||scenario.settings.startDate)+'"></label>'+
      '<label class="pig-form-field"><span>Number of pigs</span><input type="number" min="1" step="1" data-planned-quantity value="'+esc(row.quantity??"")+'" placeholder="Enter count"></label>'+
      '<label class="pig-form-field"><span>Age on arrival (weeks)</span><input type="number" min="0" step="0.1" data-planned-age value="'+esc(row.ageWeeks??"")+'" placeholder="Actual age"></label>'+
      '<label class="pig-form-field"><span>Target sale age (weeks)</span><input type="number" min="1" max="30" step="1" data-planned-target-age value="'+esc(row.targetSaleAgeWeeks??"")+'" placeholder="Use project default"></label>'+
      '<label class="pig-form-field"><span>Purchase cost per pig (UGX)</span><input type="number" min="0" step="any" data-planned-cost value="'+esc(row.unitCostUGX??"")+'" placeholder="Supplier price"></label>'+
      '<details class="pig-project-sales-defaults"><summary>Sales assumptions for this batch</summary><div class="pig-project-sales-default-grid">'+
      '<label class="pig-form-field"><span>Mortality (%)</span><input type="number" min="0" max="100" step="any" data-planned-mortality value="'+esc(row.mortalityPercent??"")+'" placeholder="Use default"></label>'+
      '<label class="pig-form-field"><span>Expected sale price per pig (UGX)</span><input type="number" min="0" step="any" data-planned-price value="'+esc(row.sellingPrice??"")+'" placeholder="Use default"></label>'+
      '</div></details><details class="pig-project-batch-formulas"><summary>Feed formulas by age stage</summary><div class="pig-project-sales-default-grid">'+scenario.stages.map(stage=>
        batchFormulaSelect("plannedFormula:"+stage.id,row.feedFormulaSelections?.["stage:"+stage.id],"Week "+stage.startWeek+"–"+stage.endWeek+" · "+stage.name)
          .replace('data-project-sales-field="plannedFormula:'+stage.id+'"','data-planned-feed-formula="'+esc(stage.id)+'"')
      ).join("")+'</div><p class="pig-project-note">Choose a separate formula for each age stage. Blank stages use the farm default.</p></details><button type="button" class="pig-project-remove" data-remove-planned-batch="'+index+'">Remove batch</button></div>'
    ).join("");
  }
  function collectPlannedBatches() {
    if(!host)return;
    const rows=$$("[data-planned-batch-row]",host);
    scenario.plannedBatches=rows.map((row,index)=>{
      const old=scenario.plannedBatches[index]||{};
      return {
        id:old.id||("planned-batch-"+(index+1)),
        name:row.querySelector("[data-planned-name]")?.value.trim()||"",
        kind:row.querySelector("[data-planned-kind]")?.value||"weaners",
        date:row.querySelector("[data-planned-date]")?.value||"",
        quantity:row.querySelector("[data-planned-quantity]")?.value||"",
        ageWeeks:row.querySelector("[data-planned-age]")?.value??"",
        targetSaleAgeWeeks:row.querySelector("[data-planned-target-age]")?.value??"",
        unitCostUGX:row.querySelector("[data-planned-cost]")?.value??"",
        mortalityPercent:row.querySelector("[data-planned-mortality]")?.value??"",
        sellingBasis:"per_pig",
        sellingPrice:row.querySelector("[data-planned-price]")?.value??"",
        saleWeightKg:"",
        feedFormulaSelections:Object.fromEntries(Array.from(row.querySelectorAll("[data-planned-feed-formula]"))
          .filter(select=>select.value).map(select=>["stage:"+select.dataset.plannedFeedFormula,select.value]))
      };
    });
  }
  function addPlannedBatch() {
    collectPlannedBatches();
    scenario.plannedBatches.push({id:"planned-batch-"+Date.now(),name:"",kind:"weaners",date:scenario.settings.startDate,quantity:"",ageWeeks:"",targetSaleAgeWeeks:"",unitCostUGX:"",mortalityPercent:"",sellingBasis:"",sellingPrice:"",saleWeightKg:"",feedFormulaSelections:{}});
    const target=$("#pigProjectPlannedBatches",host);
    if(target)target.innerHTML=plannedBatchRows();
    scheduleSave();recalculate(false);
  }
  function removePlannedBatch(index) {
    collectPlannedBatches();
    scenario.plannedBatches.splice(index,1);
    const target=$("#pigProjectPlannedBatches",host);
    if(target)target.innerHTML=plannedBatchRows();
    scheduleSave();recalculate(false);
  }
  function labourPeriodRows() {
    const rows=Array.isArray(scenario.labourPlan)?scenario.labourPlan:[];
    if(!rows.length)return '<p class="pig-project-empty">No staffing periods entered. Add a period and enter the workers needed and monthly pay per worker. Use separate periods when staffing needs increase.</p>';
    return rows.map((row,index)=>'<div class="pig-project-labour-row" data-labour-row="'+index+'">'+
      '<label class="pig-form-field"><span>Work period / activity</span><input type="text" data-labour-name value="'+esc(row.name||"")+'" placeholder="e.g. Young piglets"></label>'+
      '<label class="pig-form-field"><span>Start date</span><input type="date" data-labour-start value="'+esc(row.startDate||scenario.settings.startDate)+'"></label>'+
      '<label class="pig-form-field"><span>End date</span><input type="date" data-labour-end value="'+esc(row.endDate||"")+'"></label>'+
      '<label class="pig-form-field"><span>Workers needed</span><input type="number" min="0" step="1" data-labour-workers value="'+esc(row.workers??"")+'" placeholder="e.g. 2"></label>'+
      '<label class="pig-form-field"><span>Monthly pay per worker (UGX)</span><input type="number" min="0" step="any" data-labour-pay value="'+esc(row.monthlyPayPerWorkerUGX??"")+'" placeholder="Enter monthly pay"></label>'+
      '<button type="button" class="pig-project-remove" data-remove-labour-period="'+index+'">Remove period</button></div>').join("");
  }
  function collectLabourPlan() {
    if(!host||!scenario)return;
    scenario.labourPlan=$$("[data-labour-row]",host).map(row=>({
      name:row.querySelector("[data-labour-name]")?.value.trim()||"",
      startDate:row.querySelector("[data-labour-start]")?.value||"",
      endDate:row.querySelector("[data-labour-end]")?.value||"",
      workers:row.querySelector("[data-labour-workers]")?.value??"",
      monthlyPayPerWorkerUGX:row.querySelector("[data-labour-pay]")?.value??""
    }));
  }
  function addLabourPeriod() {
    collectLabourPlan();let endDate=scenario.settings.startDate;
    try{endDate=Engine.addDays(scenario.settings.startDate,Math.ceil(Engine.daysInPeriod(scenario.settings.periodValue,scenario.settings.periodUnit))-1);}catch(_){}
    scenario.labourPlan.push({name:"",startDate:scenario.settings.startDate,endDate,workers:"",monthlyPayPerWorkerUGX:""});
    const target=$("#pigProjectLabourPlan",host);if(target)target.innerHTML=labourPeriodRows();scheduleSave();recalculate(false);
  }
  function removeLabourPeriod(index) {
    collectLabourPlan();scenario.labourPlan.splice(index,1);
    const target=$("#pigProjectLabourPlan",host);if(target)target.innerHTML=labourPeriodRows();scheduleSave();recalculate(false);
  }

  function syncSettingsFromInputs() {
    if (!scenario || !host) return;
    const settings = scenario.settings;
    const pairs = [
      ["pcPlanName", "name", scenario],
      ["pcFarmType", "farmType", scenario],
      ["pcBreedingMode", "breedingMode", settings],
      ["pcFarmEstablishedDate", "farmEstablishedDate", scenario],
      ["pcStartDate", "startDate", settings], ["pcPeriodValue", "periodValue", settings],
      ["pcPeriodUnit", "periodUnit", settings], ["pcTargetWeeks", "targetWeeks", settings],
      ["pcMortality", "mortalityPercent", settings], ["pcNewPigs", "newPigsPerBatch", settings],
      ["pcFirstBatchDate", "firstBatchDate", settings], ["pcBatchInterval", "batchIntervalWeeks", settings],
      ["pcPurchasePrice", "purchasePricePerPig", settings], ["pcSellingBasis", "sellingBasis", settings],
      ["pcSellingPrice", "sellingPrice", settings], ["pcSaleWeight", "saleWeightKg", settings],
      ["pcLittersPerSowYear", "littersPerSowPerYear", settings],
      ["pcPigletsPerLitter", "pigletsPerLitter", settings],
      ["pcServiceAgeWeeks", "serviceAgeWeeks", settings],
      ["pcCashAvailable", "cashAvailableUGX", settings],
      ["pcHistoricalCost", "historicalFarmCostUGX", settings],
      ["pcHistoricalRevenue", "historicalFarmRevenueUGX", settings]
    ];
    pairs.forEach(([id, key, object]) => {
      const el = $("#" + id, host);
      if (el) object[key] = el.value;
    });
  }
  function metric(label, value, note, key = "") {
    return '<article class="pig-project-metric"><small>' + esc(label) + '</small><strong' + (key ? ' data-project-metric="' + esc(key) + '"' : '') + '>' + esc(value) + '</strong><span>' + esc(note || "") + '</span></article>';
  }
  function statusMessage(text, kind = "") {
    const status = $("#pigProjectStatus", host);
    if (status) { status.textContent = text; status.dataset.kind = kind; }
  }
  function formulaPriceRows() {
    const usedIds = new Set([
      ...scenario.stages.map(stage => scenario.formulaSelections["stage:" + stage.id] || stage.formulaId).filter(Boolean),
      ...Object.values(scenario.breedingGroups).map(group => group.formulaId).filter(Boolean),
      ...(scenario.openingBatches||[]).flatMap(row=>Object.values(formulaOverridesFromRow(row,"feedFormula:","stage:"))),
      ...(scenario.plannedBatches||[]).flatMap(row=>Object.values(row.feedFormulaSelections||{})),
      ...(scenario.mothers||[]).flatMap(row=>[
        ...Object.values(formulaOverridesFromRow(row,"motherFormula:","group:")),
        ...Object.values(formulaOverridesFromRow(row,"offspringFormula:","stage:"))
      ])
    ]);
    const used = formulaList().filter(formula => usedIds.has(String(formula.id)));
    if (!used.length) return '<p class="pig-project-empty">Choose saved formulas above to price the feeds used by this plan.</p>';
    return used.map(formula => {
      const snapshot = formulaSnapshot(formula);
      const detail = Engine.formulaCost(snapshot, scenario.priceOverrides);
      return '<section class="pig-project-formula-card"><div class="pig-project-formula-title"><div><b>' + esc(formula.name) + '</b><small>' + esc(formula.stage || "Saved feed formula") + '</small></div><strong data-formula-cost="' + esc(formula.id) + '">' + (detail.costPerKg == null ? "Price incomplete" : money(detail.costPerKg) + " / kg") + '</strong></div>' +
        '<div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Ingredient</th><th>Recipe quantity (kg)</th><th>Original price/kg</th><th>Price in this calculator (UGX/kg)</th><th>Line cost</th></tr></thead><tbody>' +
        snapshot.items.map(item => {
          const key = String(formula.id) + "::" + String(item.ingredientId);
          const rawPrice = scenario.priceOverrides[key] !== undefined ? scenario.priceOverrides[key] : item.unitPrice;
          const price = n(rawPrice);
          const line = price === null ? null : Number(item.quantity) * price;
          return '<tr><td>' + esc(item.name) + '</td><td>' + fmt(item.quantity) + '</td><td>' + money(item.unitPrice) + '</td><td><input type="number" min="0" step="any" inputmode="decimal" data-price-formula="' + esc(formula.id) + '" data-price-ingredient="' + esc(item.ingredientId) + '" value="' + (Number.isFinite(price) ? esc(price) : "") + '" aria-label="' + esc(item.name) + ' scenario price per kg"></td><td data-price-line="' + esc(key) + '">' + money(line) + '</td></tr>';
        }).join("") + '</tbody></table></div><p class="pig-project-note">Price changes here affect this scenario only. The saved Feed Management formula and ingredient catalogue are not edited.</p></section>';
    }).join("");
  }
  function stageFormulaName(stage) {
    const formulaId = scenario.formulaSelections["stage:" + stage.id] ?? stage.formulaId ?? "";
    const formula = formulaById(formulaId);
    if (!formula) return "Formula not assigned";
    const detail = Engine.formulaCost(formulaSnapshot(formula), scenario.priceOverrides);
    return esc(formula.name) + (detail.costPerKg == null ? " · price incomplete" : " · " + money(detail.costPerKg) + "/kg");
  }
  function stageRows() {
    return scenario.stages.map(stage =>
      '<tr><td><b>' + esc(stage.name) + '</b></td><td>Week ' + fmt(stage.startWeek) + '–' + fmt(stage.endWeek) + '</td><td>' + stageFormulaName(stage) + '</td></tr>'
    ).join("");
  }
  function intakeRows() {
    return scenario.growOutIntake.map((value, index) => {
      const week = index + 1;
      const stage = scenario.stages.find(row => week >= Number(row.startWeek) && week <= Number(row.endWeek));
      return '<tr><td>Week ' + week + '</td><td>' + esc(stage?.name || "Stage not assigned") + '</td><td>' +
        '<input type="number" min="0.001" step="0.001" inputmode="decimal" data-growout-intake="' + week + '" value="' +
        (n(value) == null ? "" : esc(value)) + '" aria-label="Week ' + week + ' daily intake per pig in kg"></td><td data-intake-grams="' + week + '">' +
        (n(value) == null ? "—" : fmt(Number(value) * 1000) + " g") + '</td></tr>';
    }).join("");
  }
  function breedingRows() {
    const counts=calculateBreedingCounts();
    return BREEDING_GROUPS.map(([key,label])=>{
      const row=scenario.breedingGroups[key]||(scenario.breedingGroups[key]={formulaId:""});
      const curveBased=key==="pregnantSows"||key==="lactatingSows";
      const intake=n(scenario.breedingDailyIntake?.[key]);
      const dailyFeed=intake===null?null:intake*counts[key];
      const formula=formulaById(row.formulaId);
      const detail=formula?Engine.formulaCost(formulaSnapshot(formula),scenario.priceOverrides):null;
      const dailyCost=dailyFeed===null||detail?.costPerKg==null?null:dailyFeed*detail.costPerKg;
      const curve=key==="pregnantSows"?scenario.breedingCurves?.gestation:scenario.breedingCurves?.lactation;
      const intakeCells=curveBased
        ?'<td>Daily Variables curve · '+fmt(curve?.length||0)+' days</td><td>Timeline-based</td>'
        :'<td><input type="number" min="0.001" step="0.001" inputmode="decimal" data-breeding-intake="'+key+'" value="'+(intake===null?"":esc(intake))+'" aria-label="'+esc(label)+' daily feed intake per animal in kg"></td><td data-breeding-daily="'+key+'">'+(dailyFeed===null?"Not entered":fmt(dailyFeed)+' kg/day')+'</td>';
      return '<tr><td><b>'+esc(label)+'</b></td><td data-group-count="'+key+'">'+fmt(counts[key])+'</td>'+
        intakeCells+
        '<td><select data-group-formula="'+key+'" aria-label="'+esc(label)+' feed formula">'+formulaOptions(row.formulaId)+'</select></td>'+
        '<td>'+(detail?.costPerKg==null?"Not priced":money(detail.costPerKg)+'/kg')+'</td>'+
        '<td data-breeding-cost="'+key+'">'+(curveBased?"Timeline-based":money(dailyCost))+'</td></tr>';
    }).join("");
  }

  function giltServicePlanRows() {
    scenario.giltServicePlans=scenario.giltServicePlans||{};
    const grouped=new Map();
    (scenario.mothers||[]).filter(row=>String(row.status||"").toLowerCase()==="replacement_gilt").forEach(row=>{
      const key=String(row.sourceFarmBatchId||row.id||row.name||"replacement-gilt-group");
      const group=grouped.get(key)||{key,name:row.sourceFarmBatchName||row.name||"Replacement gilt group",rows:[],count:0,ageTotal:0};
      const count=Math.max(0,Number(row.count===undefined?1:row.count)||0);
      group.rows.push(row);group.count+=count;
      if(n(row.ageWeeks)!==null)group.ageTotal+=Number(row.ageWeeks)*count;
      grouped.set(key,group);
    });
    if(!grouped.size)return '<p class="pig-project-empty">No farm-registered replacement-gilt groups found. Add a group under Live breeding stock to create a service forecast.</p>';
    const fields=[
      ["expectedServiceDate","Expected first service","date"],
      ["expectedPigletsPerLitter","Live-born piglets / litter","number"],
      ["farrowingToNextServiceWeeks","Weeks from farrowing to next service","number"],
      ["lactationWeeks","Lactation duration (weeks)","number"],
      ["expectedRemainingLittersPerMother","Remaining litters / gilt","number"],
      ["veterinaryBreedingCostPerMotherPerLitterUGX","Vet & breeding cost / gilt / litter (UGX)","number"]
    ];
    const common=(rows,field)=>{
      const values=rows.map(row=>row[field]).filter(value=>value!==undefined&&value!==null&&value!=="").map(String);
      return values.length&&values.every(value=>value===values[0])?values[0]:"";
    };
    return '<div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother batch</th><th>Live replacement gilts</th><th>Average age</th>'+fields.map(field=>'<th>'+field[1]+'</th>').join("")+'</tr></thead><tbody>'+
      Array.from(grouped.values()).map(group=>{
        const plan=scenario.giltServicePlans[group.key]||{};
        const averageAge=group.count>0?group.ageTotal/group.count:null;
        const values=fields.map(([field,label,type])=>{
          const raw=plan[field]!==undefined&&plan[field]!==""?plan[field]:(common(group.rows,field)|| (field==="expectedPigletsPerLitter"?n(scenario.settings.pigletsPerLitter)??"": ""));
          return '<td><input type="'+type+'" '+(type==="number"?'min="0" step="any"':'')+' data-gilt-service-plan-field="'+field+'" data-gilt-service-plan-id="'+esc(group.key)+'" value="'+esc(raw??"")+'" aria-label="'+esc(group.name+" "+label)+'"></td>';
        }).join("");
        return '<tr><td><b>'+esc(group.name)+'</b><small>Group service plan · applies to this mother batch</small></td><td>'+fmt(group.count)+'</td><td>'+(averageAge===null?"Not recorded":fmt(averageAge)+" weeks")+'</td>'+values+'</tr>';
      }).join("")+
      '</tbody></table></div><p class="pig-project-note">Enter one expected service date for each mother batch. The date and shared assumptions apply to all replacement gilts in that batch unless an individual sow has a separate value recorded.</p>';
  }

  function breedingCurveRows(section) {
    const values=Array.isArray(scenario.breedingCurves?.[section])?scenario.breedingCurves[section]:[];
    if(!values.length)return '<tr><td colspan="3">No daily intake days are available in the copied Variables curve.</td></tr>';
    return values.map((value,index)=>{
      const day=index+1,kg=n(value);
      return '<tr><td>Day '+day+'</td><td><input type="number" min="0.001" step="0.001" inputmode="decimal" data-breeding-curve="'+section+'" data-breeding-curve-day="'+day+'" value="'+(kg===null?"":esc(kg))+'" aria-label="'+section+' day '+day+' intake per animal in kg"></td><td data-breeding-curve-grams="'+section+':'+day+'">'+(kg===null?"—":fmt(kg*1000)+" g")+'</td></tr>';
    }).join("");
  }

  function expenseRows(list, kind) {
    const isCapex = kind === "capital";
    if (!list.length) return '<p class="pig-project-empty">No ' + (isCapex ? "capital items" : "other costs") + ' added yet.</p>';
    return list.map((item, index) => '<div class="pig-project-expense-row" data-expense-row="' + kind + '" data-expense-index="' + index + '">' +
      '<input type="text" data-expense-name placeholder="Description" value="' + esc(item.name || "") + '" aria-label="Cost description">' +
      '<input type="number" min="0" step="any" data-expense-amount placeholder="Amount UGX" value="' + esc(item.amount ?? "") + '" aria-label="Cost amount in UGX">' +
      (isCapex ? '<input type="date" data-expense-date value="' + esc(item.date || scenario.settings.startDate) + '" aria-label="Capital cost date">' :
        '<select data-expense-frequency aria-label="Cost frequency"><option value="once" ' + (item.frequency !== "monthly" ? "selected" : "") + '>One-off</option><option value="monthly" ' + (item.frequency === "monthly" ? "selected" : "") + '>Monthly</option></select>') +
      '<button type="button" data-remove-expense="' + kind + ':' + index + '" class="pig-project-remove">Remove</button></div>').join("");
  }
  function renderSavedPlans() {
    const target = $("#pigProjectSavedPlans", host);
    if (!target) return;
    if (savedPlansLoading) { target.innerHTML = '<p class="pig-project-empty">Loading saved plans…</p>'; return; }
    if (!savedPlansLoaded) { target.innerHTML = '<p class="pig-project-empty">Saved plans have not been loaded yet.</p>'; return; }
    if (!savedPlans.length) { target.innerHTML = '<p class="pig-project-empty">No saved Piggery plans yet. Use “Save plan to farm account” after entering your plan.</p>'; return; }
    target.innerHTML = '<div class="pig-project-saved-list">' + savedPlans.map(row => {
      const name = row.assumptions?.planName || row.method || "Piggery project plan";
      const complete = row.assumptions?.costComplete === true;
      const date = row.generated_at ? new Date(row.generated_at).toLocaleString() : "Saved plan";
      return '<article class="pig-project-saved-row"><div><b>' + esc(name) + '</b><small>' + esc(date) + '</small></div><span class="' + (complete ? 'pig-project-saved-complete' : 'pig-project-saved-incomplete') + '">' + (complete ? "Cost complete" : "Draft / incomplete") + '</span><button type="button" class="pig-btn pig-btn-outline" data-load-saved-plan="' + esc(row.id) + '">Open</button></article>';
    }).join("") + '</div>';
  }
  async function loadSavedPlans(force = false) {
    if (!force && (savedPlansLoaded || savedPlansLoading)) return;
    const cloud = window.FratelCloud;
    const target = $("#pigProjectSavedPlans", host);
    if (!cloud?.loadForecastRuns) {
      if (target) target.textContent = "Account saving is unavailable. Check that you are signed in.";
      return;
    }
    savedPlansLoading = true;
    renderSavedPlans();
    try {
      const rows = await cloud.loadForecastRuns(50, "piggery");
      savedPlans = (rows || []).filter(row => row.method === "piggery-project-calculator-v1");
      savedPlansLoaded = true;
    } catch (error) {
      savedPlansLoaded = false;
      if (target) target.textContent = "Saved plans could not be loaded: " + (error.message || "Check your connection.");
    } finally {
      savedPlansLoading = false;
      renderSavedPlans();
    }
  }
  async function saveCurrentPlan() {
    collectExpenseRows();
    recalculate(true);
    if (!lastResult || !lastPayload) return;
    const cloud = window.FratelCloud;
    if (!cloud?.saveForecastRun) {
      statusMessage("Cloud saving is unavailable. Your working draft remains on this device.", "error");
      return;
    }
    statusMessage("Saving this project plan to your farm account…");
    try {
      const resultSnapshot = {
        ...lastResult,
        cohorts:lastResult.cohorts.map(({ dailyRows, ...row }) => row)
      };
      const saved = await cloud.saveForecastRun({
        enterpriseType:"piggery",
        horizonDays:lastResult.horizonDays,
        method:"piggery-project-calculator-v1",
        modelVersion:"piggery-project-1.3",
        dataThroughDate:lastResult.startDate,
        baselineDailyCost:lastResult.feedCostUGX == null ? null : lastResult.feedCostUGX / Math.max(1,lastResult.horizonDays),
        projectedCost:lastResult.totalInvestmentUGX,
        projectedRevenue:lastResult.projectedRevenueUGX,
        projectedProfit:lastResult.projectedProfitUGX,
        assumptions:{
          planName:scenario.name,
          farmType:scenario.farmType,
          farmEstablishedDate:scenario.farmEstablishedDate,
          costComplete:lastResult.costComplete,
          revenueComplete:lastResult.revenueComplete,
          missingInputs:lastResult.missingInputs,
          periodValue:scenario.settings.periodValue,
          periodUnit:scenario.settings.periodUnit,
          totalMotherCount:lastResult.totalMotherCount,
          productiveSowCount:lastResult.productiveSowCount,
          littersPerSowPerYear:lastResult.littersPerSowPerYear,
          pigletsPerLitter:lastResult.pigletsPerLitter,
          expectedPiglets:lastResult.expectedPiglets
        },
        inputSnapshot:lastPayload,
        resultSnapshot
      });
      await loadSavedPlans(true);
      statusMessage("Project plan saved to your farm account.", "success");
      const state = $("#pigProjectSaveStatus", host);
      if (state) state.textContent = "Saved to your farm account and kept as a local working draft.";
      return saved;
    } catch (error) {
      statusMessage("Cloud save failed: " + (error.message || "Try again after checking your connection."), "error");
    }
  }
  function openSavedPlan(id) {
    const row = savedPlans.find(item => String(item.id) === String(id));
    if (!row) return;
    const payload = row.input_snapshot || {};
    const assumptions = row.assumptions || {};
    const savedSettings = { ...(payload.settings || {}) };
    delete savedSettings.planName;
    const groups = {};
    BREEDING_GROUPS.forEach(([key]) => {
      const item = (payload.breedingGroups || []).find(group => group.key === key);
      groups[key] = { formulaId:item?.formulaId || "" };
    });
    scenario = {
      ...scenario,
      name:assumptions.planName || "Saved Piggery project plan",
      settings:{ ...scenario.settings, ...savedSettings },
      growOutIntake:Array.isArray(payload.growOutIntake) ? payload.growOutIntake.slice(0,30) : scenario.growOutIntake,
      stages:Array.isArray(payload.stages) ? payload.stages : scenario.stages,
      formulaSelections:{ ...(payload.formulaSelections || {}) },
      priceOverrides:{ ...(payload.priceOverrides || {}) },
      breedingGroups:groups,
      breedingDailyIntake:{ ...scenario.breedingDailyIntake, ...(payload.breedingDailyIntake || {}) },
      breedingCurves:{
        gestation:Array.isArray(payload.breedingCurves?.gestation)?payload.breedingCurves.gestation.slice():scenario.breedingCurves.gestation.slice(),
        lactation:Array.isArray(payload.breedingCurves?.lactation)?payload.breedingCurves.lactation.slice():scenario.breedingCurves.lactation.slice()
      },
      otherCosts:Array.isArray(payload.otherCosts) ? payload.otherCosts : [],
      capitalCosts:Array.isArray(payload.capitalCosts) ? payload.capitalCosts : [],
      labourPlan:Array.isArray(payload.labourPlan) ? payload.labourPlan.map(row=>({...row})) : [],
      savedFormulaSnapshots:Array.isArray(payload.formulas) ? payload.formulas : []
    };
    scenario.mothers=Array.isArray(payload.mothers)?payload.mothers.map(x=>({...x})):[];
    scenario.breedingStock=Array.isArray(payload.breedingStock)?payload.breedingStock.map(x=>({...x})):[];
    scenario.giltServicePlans={...(payload.giltServicePlans||{})};
    scenario.openingBatches=Array.isArray(payload.openingBatches)?payload.openingBatches.map(x=>({...x})):[];
    scenario.plannedBatches=Array.isArray(payload.plannedBatches)?payload.plannedBatches.map(x=>({...x,feedFormulaSelections:{...(x.feedFormulaSelections||{})}})):[];
    scenario.motherPlans={...(payload.motherPlans||{})};
    scenario.salesPlan=Array.isArray(payload.salesPlan)?payload.salesPlan.map(x=>({...x})):[];
    scenario.farmSalesSnapshot=[];
    scenario.farmProductionSourceFingerprint="";
    scenario.farmMotherSourceFingerprint="";
    scenario.farmType=payload.farmType||scenario.farmType;
    scenario.farmEstablishedDate=payload.farmEstablishedDate||scenario.farmEstablishedDate;

    syncExistingProductionBatchesFromFarmRecords(true);
    render();
    statusMessage("Loaded saved plan. All farm entries belong to this independent project.", "success");
    scheduleSave();
  }
  function refreshFarmSourceAfterFarmTypeChange() {

    syncExistingProductionBatchesFromFarmRecords(true);
    render();
    statusMessage(
      scenario.farmType==="new"
        ?"New-farm mode selected. Existing Piggery Management animals are excluded from this plan."
        :"Farm records imported. Check the opening animal groups and their dates before calculating.",
      "success"
    );
  }
  const PROJECT_WIZARD_STEPS = [
    {id:"start",title:"Farm setup",short:"Start",description:"Set the farm type, opening position and projection period."},
    {id:"animals",title:"Animals on the farm",short:"Animals",description:"Check existing production batches and their starting details."},
    {id:"breeding",title:"Breeding and offspring",short:"Breeding",description:"Record breeding mothers and mating plans. The calculator forecasts linked offspring batches."},
    {id:"feeding",title:"Feeding plan",short:"Feeding",description:"Set weekly feed intake, stage formulas and ingredient prices."},
    {id:"purchases",title:"Future batches and sales",short:"Purchases",description:"Enter only planned purchases. Each batch is forecast to sell completely at its target age."},
    {id:"costs",title:"Other farm costs",short:"Costs",description:"Add labour, other running costs and capital items."},
    {id:"review",title:"Project results",short:"Results",description:"Review when batches enter, grow, sell and how much each one costs and earns."}
  ];
  function projectPanelStep(panel) {
    const heading=(panel.querySelector("h2")?.textContent||"").trim();
    if(heading.startsWith("1. How"))return "start";
    if(heading.startsWith("2. Animals")||heading.startsWith("5. How"))return "animals";
    if(heading.startsWith("3. Breeding mothers"))return "breeding";
    if(heading.startsWith("3. Daily")||heading.startsWith("4. Feed")||heading.startsWith("6. Ingredient"))return "feeding";
    if(heading.startsWith("7. New batches"))return "purchases";
    if(heading.startsWith("8. Labour")||heading.startsWith("9. Other")||heading.startsWith("10. Capital"))return "costs";
    if(heading.startsWith("11. Project results"))return "review";
    return "";
  }
  function setupProjectWizard() {
    const root=$("#pigProjectCalculatorRoot",host);
    if(!root)return;
    const panels=Array.from(root.children).filter(node=>node.classList.contains("pig-panel"));
    panels.forEach(panel=>{const step=projectPanelStep(panel);if(step)panel.dataset.wizardStep=step;});
    if(!$("#pigProjectWizard",root)) {
      const wizard=document.createElement("section");
      wizard.id="pigProjectWizard";
      wizard.className="pig-project-wizard";
      wizard.innerHTML='<div class="pig-project-wizard-top"><div><span class="pig-eyebrow">GUIDED FARM PLAN</span><h2 data-wizard-title>Farm setup</h2><p data-wizard-description></p></div><div class="pig-project-wizard-progress"><b data-wizard-count></b><div class="pig-project-progress-track"><span data-wizard-progress></span></div></div></div><nav class="pig-project-step-nav" aria-label="Project calculator steps" data-wizard-nav></nav><div class="pig-project-wizard-actions"><button type="button" class="pig-btn pig-btn-outline" data-wizard-previous>← Previous</button><span data-wizard-hint>Changes are saved as you go.</span><button type="button" class="pig-btn pig-btn-primary" data-wizard-next>Continue →</button></div>';
      const first=panels.find(panel=>panel.dataset.wizardStep);
      if(first)root.insertBefore(wizard,first);
      else root.appendChild(wizard);
    }
    refreshProjectWizard();
  }
  function refreshProjectWizard() {
    const root=$("#pigProjectWizard",host);
    if(!root||!scenario)return;
    const hasBreeding=scenario.settings.breedingMode==="yes";
    const steps=PROJECT_WIZARD_STEPS.filter(step=>step.id!=="breeding"||hasBreeding);
    let index=steps.findIndex(step=>step.id===scenario.wizardStep);
    if(index<0){index=0;scenario.wizardStep=steps[0].id;}
    const active=steps[index];
    root.querySelector("[data-wizard-title]").textContent=active.title;
    root.querySelector("[data-wizard-description]").textContent=active.description;
    root.querySelector("[data-wizard-count]").textContent="Step "+(index+1)+" of "+steps.length;
    root.querySelector("[data-wizard-progress]").style.width=((index+1)/steps.length*100)+"%";
    root.querySelector("[data-wizard-nav]").innerHTML=steps.map((step,i)=>'<button type="button" class="pig-project-step-button '+(i===index?"is-active":"")+(i<index?" is-visited":"")+'" data-wizard-go="'+step.id+'" aria-current="'+(i===index?"step":"false")+'"><span>'+(i+1)+'</span><b>'+esc(step.short)+'</b></button>').join("");
    root.querySelector("[data-wizard-previous]").disabled=index===0;
    root.querySelector("[data-wizard-next]").textContent=index===steps.length-1?"Calculate full report →":"Continue →";
    root.querySelector("[data-wizard-hint]").textContent=active.id==="review"?"The full report appears below this step.":"You can return to earlier steps without losing your entries.";
    Array.from(root.children).filter(node=>node.classList.contains("pig-panel")&&node.dataset.wizardStep).forEach(panel=>{
      panel.hidden=panel.dataset.wizardStep!==active.id;
    });
  }
  function collectWizardInputs() {
    syncSettingsFromInputs();
    collectProjectEntryRows();
    collectPlannedBatches();
    collectExpenseRows();
    collectLabourPlan();
  }
  function moveProjectWizard(delta) {
    if(!scenario)return;
    collectWizardInputs();
    const hasBreeding=scenario.settings.breedingMode==="yes";
    const steps=PROJECT_WIZARD_STEPS.filter(step=>step.id!=="breeding"||hasBreeding);
    const index=steps.findIndex(step=>step.id===scenario.wizardStep);
    const nextIndex=Math.max(0,Math.min(steps.length-1,index+delta));
    scenario.wizardStep=steps[nextIndex].id;
    scheduleSave();
    recalculate(scenario.wizardStep==="review");
    refreshProjectWizard();
    $("#pigProjectWizard",host)?.scrollIntoView({behavior:"smooth",block:"start"});
  }
  function goToProjectWizard(stepId) {
    collectWizardInputs();
    const hasBreeding=scenario.settings.breedingMode==="yes";
    const steps=PROJECT_WIZARD_STEPS.filter(step=>step.id!=="breeding"||hasBreeding);
    if(!steps.some(step=>step.id===stepId))return;
    scenario.wizardStep=stepId;
    scheduleSave();
    recalculate(stepId==="review");
    refreshProjectWizard();
    $("#pigProjectWizard",host)?.scrollIntoView({behavior:"smooth",block:"start"});
  }

  function render() {
    if (!host || !scenario) return;

    const liveAnimals=(scenario.openingBatches||[]).reduce((sum,row)=>sum+Math.max(0,Math.floor(number(row.liveCount))),0);
    const farmTypeOptions=[["new","Starting a new farm"],["operating","Farm already operating"],["expansion","Expanding an existing farm"]];
    host.innerHTML='<div id="pigProjectCalculatorRoot">'+
      '<div class="pig-section-heading"><div><span class="pig-eyebrow">PIGGERY · FARM-TO-COMPLETION PLANNING</span><h1>Project Calculator</h1><p>Describe how this farm starts. The calculator follows purchased batches, feed, costs and sales through completion.</p></div><div class="pig-project-actions"><button type="button" class="pig-btn pig-btn-outline" data-project-reset>Reload Variables and formulas</button><button type="button" class="pig-btn pig-btn-outline" data-project-print>Print / PDF</button><button type="button" class="pig-btn pig-btn-primary" data-save-project>Save plan to farm account</button></div></div>'+
      '<p id="pigProjectSaveStatus" class="pig-project-save-status" role="status" aria-live="polite">Scenario is ready. Changes are saved on this device.</p>'+
      '<section class="pig-panel"><div class="pig-project-heading-row"><div><h2>Saved project plans</h2><p>Open a previous independent project plan to continue it.</p></div><button type="button" class="pig-btn pig-btn-outline" data-refresh-saved-plans>Refresh saved plans</button></div><div id="pigProjectSavedPlans"><p class="pig-project-empty">Loading saved plans…</p></div></section>'+
      '<section class="pig-panel"><h2>1. How this farm starts</h2><p>Choose a new farm, an operating farm or an expansion. For operating farms, existing purchased and farm-born pig batches are fetched from Piggery Management automatically.</p><div class="pig-project-grid">'+
      '<label class="pig-form-field"><span>Farm situation</span><select id="pcFarmType">'+farmTypeOptions.map(x=>'<option value="'+x[0]+'" '+(scenario.farmType===x[0]?"selected":"")+'>'+x[1]+'</option>').join("")+'</select></label>'+
      '<label class="pig-form-field"><span>Does this farm keep breeding mothers?</span><select id="pcBreedingMode"><option value="no" '+(scenario.settings.breedingMode!=="yes"?"selected":"")+'>No · fattening only</option><option value="yes" '+(scenario.settings.breedingMode==="yes"?"selected":"")+'>Yes · breeding and offspring batches</option></select></label><label class="pig-form-field"><span>Farm operating start date</span><input id="pcFarmEstablishedDate" type="date" value="'+esc(scenario.farmEstablishedDate||"")+'"></label>'+
      '<label class="pig-form-field pig-form-full"><span>Project / plan name</span><input id="pcPlanName" type="text" value="'+esc(scenario.name)+'"></label>'+
      '<label class="pig-form-field"><span>Projection starts on</span><input id="pcStartDate" type="date" value="'+esc(scenario.settings.startDate)+'" required></label>'+
      '<label class="pig-form-field"><span>How far ahead should we calculate?</span><div class="pig-project-inline-input"><input id="pcPeriodValue" type="number" min="1" step="1" value="'+esc(scenario.settings.periodValue)+'"><select id="pcPeriodUnit"><option value="days" '+(scenario.settings.periodUnit==="days"?"selected":"") +'>Days</option><option value="months" '+(scenario.settings.periodUnit==="months"?"selected":"") +'>Months</option><option value="years" '+(scenario.settings.periodUnit==="years"?"selected":"") +'>Years</option></select></div></label>'+
      '<label class="pig-form-field"><span>Target sale age</span><select id="pcTargetWeeks">'+Array.from({length:30},(_,i)=>'<option value="'+(i+1)+'" '+(Number(scenario.settings.targetWeeks)===(i+1)?"selected":"")+'>'+(i+1)+' weeks</option>').join("")+'</select></label>'+
      '<label class="pig-form-field"><span>Default batch mortality (%)</span><input id="pcMortality" type="number" min="0" max="100" step="0.1" value="'+esc(scenario.settings.mortalityPercent)+'" placeholder="Enter your farm estimate"></label>'+
      '<label class="pig-form-field"><span>Cash available for this project (UGX)</span><input id="pcCashAvailable" type="number" min="0" step="any" value="'+esc(scenario.settings.cashAvailableUGX)+'" placeholder="Leave blank if not known"></label>'+
      '<div class="pig-form-field pig-form-full"><span>Actual farm history · fetched automatically</span><div id="pigProjectActualHistorySummary">'+actualHistorySummaryHtml()+'</div></div>'+
      '</div><p class="pig-project-note">The farm operating date records when the business began. The projection start date is when the forward-looking budget begins. Actual batch costs, sales and ingredient purchases are fetched from the farm records. Feed-consumption entries automatically posted from Feed Management are excluded here because the ingredient purchase ledger already records that spend.</p></section>'+
      '<section class="pig-panel"><h2>2. Animals already on the farm</h2><p>Review the production batches currently on the farm. Their origin, arrival or birth date, number, age and recorded costs are brought in from Piggery Management. Breeding mothers are handled separately in the next step.</p>'+
      '<div class="pig-project-stock-grid">'+metric("Pigs at project start",fmt(liveAnimals),"Current external and internal production batches","opening-animal-count")+metric("Current batches",fmt((scenario.openingBatches||[]).length),"Imported or entered at project start","opening-production-count")+'</div>'+
      '<div id="pigProjectProductionSourceSummary">'+farmProductionSourceSummaryHtml()+'</div><div id="pigProjectOpeningBatches">'+projectEntryRows("openingBatches")+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-project-entry="openingBatches">＋ Add an external batch bought to fatten, or an internal batch already on the farm</button>'+
      '<p class="pig-project-note">Choose Purchased for animals brought in from outside. Choose Farm-born for pigs born on this farm and enter the parent/source batch. If an imported batch has no age in the farm register, enter its age in the project copy; this does not change the original record.</p></section>'+
'<section class="pig-panel"><h2>3. Breeding mothers and offspring production</h2><p>Use this step only when the farm keeps breeding mothers. Mothers remain on the farm as breeding stock and are never forecast for sale. Their mating dates create estimated farrowing dates; after farrowing, the actual piglet count becomes a new linked offspring batch.</p><div class="pig-project-grid"><label class="pig-form-field"><span>Expected litters per mother per year</span><input id="pcLittersPerSowYear" type="number" min="1" max="3" step="0.1" value="'+esc(scenario.settings.littersPerSowPerYear)+'" placeholder="Enter your farm target"></label><label class="pig-form-field"><span>Expected live-born piglets per mother per litter</span><input id="pcPigletsPerLitter" type="number" min="1" step="1" value="'+esc(scenario.settings.pigletsPerLitter)+'" placeholder="Enter your farm estimate"></label><label class="pig-form-field"><span>First service age (weeks)</span><input id="pcServiceAgeWeeks" type="number" min="1" step="1" value="'+esc(scenario.settings.serviceAgeWeeks)+'" placeholder="Only for unserved young females"></label></div><div id="pigProjectMotherSourceSummary">'+farmMotherSourceSummaryHtml()+'</div><h3>Group-level replacement-gilt service plan</h3><div id="pigProjectGiltServicePlans">'+giltServicePlanRows()+'</div><div id="pigProjectBreedingStockSourceSummary">'+farmBreedingStockSourceSummaryHtml()+'</div><h3>Live breeding stock and replacement gilt batches</h3><p>These are permanent breeding animals, not pigs for sale. For each replacement-gilt batch, enter the expected first service date. The calculator will then forecast farrowing, piglet batches, feed, costs and sales.</p><div id="pigProjectBreedingStock">'+projectEntryRows("breedingStock")+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-project-entry="breedingStock">＋ Add a replacement gilt / breeding-stock batch</button><h3>Breeding mothers and reproductive groups</h3><div id="pigProjectMothers">'+projectEntryRows("mothers")+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-project-entry="mothers">＋ Add breeding mother group</button><h3>Mother feeding by reproductive stage</h3><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Stage</th><th>Animals</th><th>Daily intake / mother</th><th>Total daily feed</th><th>Feed formula</th><th>Formula cost/kg</th><th>Daily cost</th></tr></thead><tbody>'+breedingRows()+'</tbody></table></div><details class="pig-project-advanced"><summary>Advanced · gestation and lactation intake per day</summary><h4>Gestation</h4><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Day</th><th>Intake (kg/mother/day)</th><th>Equivalent (g)</th></tr></thead><tbody>'+breedingCurveRows("gestation")+'</tbody></table></div><h4>Lactation</h4><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Day</th><th>Intake (kg/mother/day)</th><th>Equivalent (g)</th></tr></thead><tbody>'+breedingCurveRows("lactation")+'</tbody></table></div></details><p class="pig-project-note">A served mother’s farrowing date is estimated from her mating date and the gestation Variables curve. It is not a confirmed pregnancy. Select Pregnant only after confirmation, then record the actual farrowing date and actual piglets born. The calculator groups mothers expected to farrow on the same date into one offspring batch.</p></section>'+
       '<section class="pig-panel"><div class="pig-project-heading-row"><div><h2>3. Daily feed intake · calculator copy</h2><p>Copied from Feed Management → Variables. Edits here apply only to this project and do not change the original intake list.</p></div><button type="button" class="pig-btn pig-btn-outline" data-project-reload-intake>Reload intake from Variables</button></div><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Age</th><th>Feed stage</th><th>Daily intake (kg/pig)</th><th>Equivalent (g/pig/day)</th></tr></thead><tbody>'+intakeRows()+'</tbody></table></div><p class="pig-project-note">Blank weeks stay blank. Missing intake is shown in the results; it is never filled with an assumed value.</p></section>'+
      '<section class="pig-panel"><h2>4. Feed formulas by stage</h2><p>Stage ranges and saved formulas come from Feed Management Variables. The calculator uses a private price copy for project testing.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Grow-out stage</th><th>Age range</th><th>Saved formula</th></tr></thead><tbody>'+stageRows()+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>5. How each batch is followed</h2><p>Every external batch is followed from its arrival age to its target sale age. Weekly intake and age-stage formulas determine feed quantity and cost. Internal batches are kept separate and can be traced to their farm source batch. This fattening plan does not ask for mating dates, mating records, farrowing dates, lactation periods or litter-size assumptions for purchased animals.</p></section>'+
'<section class="pig-panel"><h2>6. Ingredient price testing</h2><p>Change a price here to test this project only. The saved ingredient catalogue and feed formulas are not changed.</p><div id="pigProjectFormulaPrices">'+formulaPriceRows()+'</div><p id="pigProjectPriceStatus" class="pig-project-note" aria-live="polite">Only formulas selected above are shown here.</p></section>'+
      '<section class="pig-panel"><h2>7. New batches to purchase during this project</h2><p>Add one row per planned delivery or group of pigs. Enter the expected arrival date, number in the batch, age on arrival and quoted cost per pig. The calculator will not invent a repeating batch interval.</p><div id="pigProjectPlannedBatches">'+plannedBatchRows()+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-planned-batch>＋ Add a planned purchase batch</button>'+
      '<h3>Whole-batch sale rule</h3><p class="pig-project-note">The calculator chooses the sale date from the batch arrival or farrowing date and its target selling age. It forecasts one sale for all surviving pigs in that batch on that date. Completed sales remain linked to Batch Management; no future partial-sale schedule is created.</p>'+
      '<div class="pig-project-grid"><label class="pig-form-field"><span>Default selling price per pig (UGX)</span><input id="pcSellingPrice" type="number" min="0" step="any" value="'+esc(scenario.settings.sellingPrice)+'" placeholder="Enter expected price per pig"></label></div></section>'+
      '<section class="pig-panel"><h2>8. Labour requirements and staffing periods</h2><p>Set dates for each staffing level. For example, enter 2 workers during the young-pig period and a separate period with more workers as pigs grow. Pay is prorated by days in each month. Do not count the same worker twice in overlapping periods; enter 0 workers when no paid labour is needed.</p><div id="pigProjectLabourPlan">'+labourPeriodRows()+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-labour-period>＋ Add staffing period</button></section>'+
      '<section class="pig-panel"><h2>9. Other operating costs</h2><p>Add veterinary care, water, transport and other future costs. Monthly costs repeat throughout the forecast period.</p><div id="pigProjectOtherCosts">'+expenseRows(scenario.otherCosts,"other")+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-expense="other">＋ Add operating cost</button></section>'+
      '<section class="pig-panel"><h2>10. Capital expenditure</h2><p>Add future buildings, pens, equipment and other one-off purchases. Do not enter costs already recorded in the farm history.</p><div id="pigProjectCapitalCosts">'+expenseRows(scenario.capitalCosts,"capital")+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-expense="capital">＋ Add capital item</button></section>'+
      '<section class="pig-panel"><div class="pig-project-heading-row"><div><h2>11. Project results · from farm start to completion</h2><p>One summary of what the farm has already spent, what it still needs, and what it expects to earn when its batches finish.</p></div><button type="button" class="pig-btn pig-btn-primary" data-project-calculate>Calculate project results</button></div><div id="pigProjectLiveSummary"><p class="pig-project-empty">Enter the known farm and batch information to calculate the project.</p></div><p id="pigProjectStatus" class="pig-project-status" role="status" aria-live="polite"></p></section>'+
      '<div id="pigProjectReport" hidden></div></div>';
    setupProjectWizard();
    updateSaleWeightVisibility();
    updateFormulaPriceSection();
    recalculate(false);
    loadSavedPlans().catch(() => {});
  }
  function updateFormulaPriceSection() {
    const section = $("#pigProjectFormulaPrices", host);
    if (section) section.innerHTML = formulaPriceRows();
  }
  function updateSaleWeightVisibility() {
    const wrap = $("#pcSaleWeightWrap", host);
    if (wrap) wrap.hidden = $("#pcSellingBasis", host)?.value !== "per_kg";
  }
  function buildPayload() {
    syncSettingsFromInputs();collectProjectEntryRows();
    scenario.stages.forEach(stage=>{
      const select=$('[data-stage-formula="'+stage.id+'"]',host);
      scenario.formulaSelections["stage:"+stage.id]=select?select.value:(scenario.formulaSelections["stage:"+stage.id]||stage.formulaId||"");
    });
    collectPlannedBatches();collectExpenseRows();collectLabourPlan();
    const entryMissing=[];
    if(scenario.farmType!=="new"&&portfolioHistoryOwner!==ownerId)entryMissing.push("Shared farm expense ledger has not loaded. Historical farm-wide overheads are excluded until it is available; this report is provisional.");
    const validCount=value=>Number.isInteger(Number(value))&&Number(value)>=1;
    // Purchased external animals are production batches, not breeding mothers.
    (scenario.openingBatches||[]).forEach((row,index)=>{
      const label=row.name||("Existing production batch "+(index+1));
      if(!String(row.name||"").trim())entryMissing.push(label+": enter a batch name or reference.");
      if(!validCount(row.originalCount))entryMissing.push(label+": enter the original number of pigs in the batch.");
      if(!validCount(row.liveCount))entryMissing.push(label+": enter the number of live pigs at the project start.");
      if(validCount(row.originalCount)&&validCount(row.liveCount)&&Number(row.liveCount)>Number(row.originalCount))entryMissing.push(label+": live pigs cannot exceed the original batch count.");
      if(n(row.ageWeeks)===null||Number(row.ageWeeks)<0)entryMissing.push(label+": enter the pigs' current age in weeks.");
      if(row.source==="purchased"&&!row.sourceFarmKey&&n(row.purchaseCostPerAnimalUGX)===null)entryMissing.push(label+": enter the original acquisition cost per animal.");
      if(row.source==="farm-born"&&!String(row.parentBreedingBatch||"").trim())entryMissing.push(label+": enter the parent breeding batch for traceability.");
    });
    (scenario.plannedBatches||[]).forEach((row,index)=>{
      const label=row.name||("Planned purchase batch "+(index+1));
      if(!validCount(row.quantity))entryMissing.push(label+": enter a whole number of pigs (at least 1).");
      if(n(row.ageWeeks)===null||Number(row.ageWeeks)<0)entryMissing.push(label+": enter the pigs' age when they arrive.");
      if(n(row.unitCostUGX)===null||Number(row.unitCostUGX)<0)entryMissing.push(label+": enter the quoted purchase cost per pig.");
    });
    const currentBatches=currentGrowOutBatches();
    const breedingEnabled=scenario.settings.breedingMode==="yes";
    const giltPlanFields=["expectedServiceDate","expectedPigletsPerLitter","farrowingToNextServiceWeeks","lactationWeeks","expectedRemainingLittersPerMother","veterinaryBreedingCostPerMotherPerLitterUGX"];
    const motherPlanRows=(scenario.mothers||[]).map(row=>{
      const groupKey=String(row.sourceFarmBatchId||row.id||row.name||"");
      const plan=scenario.giltServicePlans?.[groupKey]||{};
      const merged={...row};
      giltPlanFields.forEach(field=>{if((merged[field]===undefined||merged[field]===null||merged[field]==="")&&plan[field]!==undefined&&plan[field]!=="")merged[field]=plan[field];});
      return merged;
    });
    if(breedingEnabled&&!motherPlanRows.some(row=>number(row.count)>0)&&!(scenario.breedingStock||[]).some(row=>number(row.count)>0))entryMissing.push("Breeding is enabled, but no breeding mother or replacement-stock group has been entered.");
    motherPlanRows.forEach((row,index)=>{
      const label=row.name||("Breeding mother group "+(index+1));
      if(!validCount(row.count))entryMissing.push(label+": enter the number of breeding mothers.");
      if(n(row.ageWeeks)===null||Number(row.ageWeeks)<0)entryMissing.push(label+": enter the mothers' age in weeks.");
      if(n(row.purchaseCostPerAnimalUGX)===null&&row.purchaseCostRecordedInHistory!==true)entryMissing.push(label+": enter the purchase investment per animal, or confirm that it is already in the farm ledger.");
      const status=String(row.status||"").toLowerCase();
      const activeMother=["open","served","uncertain","pregnant","lactating","dry"].includes(status);
      const replacementGilt=status==="replacement_gilt";
      const scheduledGilt=replacementGilt&&validFarmDate(String(row.expectedServiceDate||""));
      if(replacementGilt&&!scheduledGilt)entryMissing.push(label+": enter the expected first service date so the report can forecast future farrowing and offspring.");
      if(scheduledGilt&&n(row.expectedPigletsPerLitter)===null&&n(scenario.settings.pigletsPerLitter)===null)entryMissing.push(label+": enter expected live-born piglets per litter.");
      if(scheduledGilt&&n(row.farrowingToNextServiceWeeks)===null)entryMissing.push(label+": enter weeks from farrowing until the next service.");
      if(scheduledGilt&&n(row.lactationWeeks)===null)entryMissing.push(label+": enter the planned lactation duration in weeks.");
      if((activeMother||scheduledGilt)&&n(row.purchaseCostPerAnimalUGX)!==null&&n(row.expectedRemainingLittersPerMother)===null)entryMissing.push(label+": enter the expected remaining litters per mother to allocate the breeding-stock investment.");
      if((activeMother||scheduledGilt)&&n(row.veterinaryBreedingCostPerMotherPerLitterUGX)===null)entryMissing.push(label+": enter the expected veterinary and breeding cost per mother per litter, or enter 0.");
    });
    const giltStockRows=(scenario.breedingStock||[]).filter(row=>row.kind==="gilts");
    giltStockRows.forEach((row,index)=>{
      const label=row.name||("Replacement gilt batch "+(index+1));
      if(!validCount(row.count))entryMissing.push(label+": enter the number of live replacement gilts.");
      if(n(row.ageWeeks)===null||Number(row.ageWeeks)<0)entryMissing.push(label+": enter the current average age of the gilts in weeks.");
      if(n(row.purchaseCostPerAnimalUGX)===null&&row.purchaseCostRecordedInHistory!==true)entryMissing.push(label+": enter acquisition cost per gilt, or confirm it is recorded in the farm ledger.");
      const serviceDate=String(row.expectedServiceDate||"");
      if(!validFarmDate(serviceDate))entryMissing.push(label+": enter the expected first service date to forecast future offspring.");
      else {
        if(n(row.expectedPigletsPerLitter)===null&&n(scenario.settings.pigletsPerLitter)===null)entryMissing.push(label+": enter expected live-born piglets per litter.");
        if(n(row.farrowingToNextServiceWeeks)===null)entryMissing.push(label+": enter weeks from farrowing until the next service.");
        if(n(row.lactationWeeks)===null)entryMissing.push(label+": enter the planned lactation duration in weeks.");
        if(n(row.expectedRemainingLittersPerMother)===null)entryMissing.push(label+": enter expected remaining litters per gilt for breeding-stock cost allocation.");
        if(n(row.veterinaryBreedingCostPerMotherPerLitterUGX)===null)entryMissing.push(label+": enter veterinary and breeding cost per gilt per litter, or enter 0.");
      }
    });
    const forecastMotherRows=[
      ...motherPlanRows,
      ...giltStockRows.map(row=>({...row,status:"replacement_gilt",name:row.name||"Replacement gilt batch",
        sourceFarmBatchId:row.sourceFarmBatchId||row.id,sourceFarmBatchName:row.sourceFarmBatchName||row.name||"Replacement gilt batch"}))
    ];
    const motherRecords=breedingEnabled?forecastMotherRows.map((row,index)=>{
      const status=String(row.status||"unclassified").toLowerCase();
      const scheduledGilt=status==="replacement_gilt"&&validFarmDate(String(row.expectedServiceDate||""));
      return {
        id:String(row.id||("mother-"+(index+1))),
        sourceFarmBatchId:String(row.sourceFarmBatchId||row.id||("mother-"+(index+1))),
        tag:String(row.name||("Breeding group "+(index+1))),
        batchName:String(row.sourceFarmBatchName||row.name||("Breeding group "+(index+1))),
        count:n(row.count)===null?0:Number(row.count),
        status,
        includedInForecast:isProductiveMotherStatus(status)||scheduledGilt,
        entryDate:String(row.entryDate||scenario.settings.startDate),
        ageWeeks:n(row.ageWeeks),
        expectedServiceDate:String(row.expectedServiceDate||""),
        serviceAgeWeeks:n(row.serviceAgeWeeks)??n(scenario.settings.serviceAgeWeeks),
        farrowingToNextServiceWeeks:n(row.farrowingToNextServiceWeeks),
        lactationWeeks:n(row.lactationWeeks),
        expectedPigletsPerLitter:n(row.expectedPigletsPerLitter)??n(scenario.settings.pigletsPerLitter),
        expectedRemainingLittersPerMother:n(row.expectedRemainingLittersPerMother),
        veterinaryBreedingCostPerMotherPerLitterUGX:n(row.veterinaryBreedingCostPerMotherPerLitterUGX),
        lastFarrowingDate:String(row.lastFarrowingDate||""),
        lastMatingDate:String(row.lastMatingDate||""),
        expectedFarrowingDate:String(row.expectedFarrowingDate||""),
        offspringMortalityPercent:n(row.offspringMortalityPercent),
        offspringSellingBasis:"per_pig",
        offspringSellingPrice:n(row.offspringSellingPrice)??n(scenario.settings.sellingPrice),
        offspringTargetSaleAgeWeeks:n(row.offspringTargetSaleAgeWeeks)??n(scenario.settings.targetWeeks),
        offspringFormulaSelections:formulaOverridesFromRow(row,"offspringFormula:","stage:"),
        motherFormulaSelections:formulaOverridesFromRow(row,"motherFormula:","group:")
      };
    }):[];
    const counts=breedingEnabled?calculateBreedingCounts():{};
    const scheduledGiltCount=forecastMotherRows.filter(row=>
      String(row.status||"").toLowerCase()==="replacement_gilt"&&
      validFarmDate(String(row.expectedServiceDate||""))&&
      String(row.entryDate||scenario.settings.startDate)<=String(scenario.settings.startDate)
    ).reduce((sum,row)=>sum+Math.max(0,Math.floor(number(row.count===undefined?1:row.count))),0);
    const groups=breedingEnabled?BREEDING_GROUPS.map(([key,label])=>({
      key,label,count:key==="gilts"?Math.max(0,(counts[key]||0)-scheduledGiltCount):(counts[key]||0),
      formulaId:scenario.breedingGroups?.[key]?.formulaId||""
    })):[];
    const formulas=formulaList().map(formulaSnapshot),formulaSelections={...scenario.formulaSelections};
    const breedingPurchases=breedingEnabled?(scenario.mothers||[]).filter(row=>
      validFarmDate(String(row.entryDate||""))&&String(row.entryDate)>String(scenario.settings.startDate))
      .map(row=>({name:String(row.name||"Future breeding mother batch"),date:String(row.entryDate),amount:n(row.purchaseCostUGX)})):[];
    return {settings:{...scenario.settings,planName:scenario.name,sellingBasis:"per_pig"},farmType:scenario.farmType,farmEstablishedDate:scenario.farmEstablishedDate,
      formulas,formulaSelections,priceOverrides:{...scenario.priceOverrides},stages:scenario.stages.map(x=>({...x})),growOutIntake:scenario.growOutIntake.slice(0,30),
      currentBatches,breedingGroups:groups,motherRecords,breedingCurves:{gestation:(scenario.breedingCurves?.gestation||[]).slice(),lactation:(scenario.breedingCurves?.lactation||[]).slice()},entryMissing,entryComplete:entryMissing.length===0,plannedBatches:scenario.plannedBatches.map(x=>({...x,sellingBasis:"per_pig",saleWeightKg:""})),
      mothers:breedingEnabled?motherPlanRows.map(row=>({...row})):[],breedingStock:breedingEnabled?(scenario.breedingStock||[]).map(row=>({...row})):[],giltServicePlans:breedingEnabled?{...(scenario.giltServicePlans||{})}:{},
      openingBatches:(scenario.openingBatches||[]).map(x=>({...x})),breedingPurchases,
      historicalFarmCostUGX:actualFarmHistory().costUGX,
      historicalFarmRevenueUGX:actualFarmHistory().revenueUGX,
      actualFarmHistory:actualFarmHistory(),
      labourPlan:(scenario.labourPlan||[]).map(row=>({...row})),
      salesPlan:[],
      farmSalesSnapshot:(scenario.farmSalesSnapshot||[]).map(row=>({...row})),
      breedingDailyIntake:{...(scenario.breedingDailyIntake||{})},otherCosts:scenario.otherCosts.map(x=>({...x})),capitalCosts:scenario.capitalCosts.map(x=>({...x}))};
  }
  function motherLifecyclePreviewHtml(result) {
    const phaseLabels={
      openSows:"Open / served",pregnantSows:"Pregnant",
      lactatingSows:"Lactating",drySows:"Dry / resting",
      notArrived:"Not yet arrived",notScheduled:"Not scheduled"
    };
    const batches=scenario.mothers||[];
    const events=Array.isArray(result?.motherLifecycle)?result.motherLifecycle:[];
    const eventRows=events.map(event=>{
      const batch=batches.find(row=>String(row.id)===String(event.motherId));
      const ageAtStart=n(batch?.ageWeeks);
      const steps=[
        event.gestationStartDate?"Gestation starts "+event.gestationStartDate:"",
        "Farrowing "+event.farrowingDate,
        event.lactationEndDate?"Weaning "+event.lactationEndDate:"Weaning date not calculated",
        event.nextGestationStart?"Next gestation "+event.nextGestationStart:"Next gestation not scheduled"
      ].filter(Boolean).join(" → ");
      return '<tr><td><b>'+esc(event.batchName)+'</b><small>'+(ageAtStart===null?"Opening age not recorded":"Age at project start / arrival: "+fmt(ageAtStart)+" weeks")+'</small></td>'+
        '<td>'+fmt(event.count)+'</td><td>'+esc(phaseLabels[event.phaseAtProjectStart]||event.phaseAtProjectStart||"Not recorded")+'</td>'+
        '<td>'+esc(event.gestationStartDate||"Not calculated")+'</td><td>'+esc(event.farrowingDate)+'</td>'+
        '<td>'+(event.lactationWeeks==null?"Not entered":fmt(event.lactationWeeks)+" weeks")+'</td>'+
        '<td>'+esc(event.lactationEndDate||"Not calculated")+'</td>'+
        '<td>'+(event.motherAgeAtWeaningWeeks==null?"Not recorded":fmt(event.motherAgeAtWeaningWeeks)+" weeks")+'</td>'+
        '<td>'+(event.motherAgeAtProjectEndWeeks==null?"Not recorded":fmt(event.motherAgeAtProjectEndWeeks)+" weeks")+'</td>'+
        '<td>'+esc(steps)+'</td></tr>';
    }).join("");
    const phaseKeys=new Set(["openSows","pregnantSows","lactatingSows","drySows"]);
    const phaseRows=(result?.breedingGroups||[]).filter(row=>phaseKeys.has(row.key)&&row.projectedAnimalCount>0).map(row=>
      '<tr><td><b>'+esc(row.label)+'</b></td><td>'+fmt(row.projectedAnimalCount)+'</td>'+
      '<td>'+(row.intakeKgPerAnimalPerDay==null?"Not complete":fmt(row.intakeKgPerAnimalPerDay)+" kg")+'</td>'+
      '<td>'+(row.projectedFeedKg==null?"Not complete":fmt(row.projectedFeedKg)+" kg")+'</td>'+
      '<td>'+esc(row.formulaName||"Formula not assigned")+'</td>'+
      '<td>'+(row.formulaCostPerKg==null?"Not priced":money(row.formulaCostPerKg)+"/kg")+'</td>'+
      '<td>'+money(row.projectedFeedCostUGX)+'</td></tr>'
    ).join("");
    const unscheduled=batches.filter(batch=>!events.some(event=>String(event.motherId)===String(batch.id))).map(batch=>{
      const isGilt=String(batch.status||"").toLowerCase()==="replacement_gilt";
      const note=isGilt
        ?"Replacement gilt group. These animals are counted and fed under Replacement gilts, but are not forecast to produce offspring until their status is changed to Open / ready for service."
        :"No recorded farrowing event is linked to this calculator yet. The system will not create a farrowing date or litter from an assumed schedule.";
      return '<tr><td><b>'+esc(batch.name||"Breeding mother batch")+'</b></td><td>'+fmt(batch.count)+'</td>'+
        '<td>'+esc(reproductiveStatusLabel(batch.status))+'</td><td colspan="7">'+esc(note)+'</td></tr>';
    }).join("");
    return '<div class="pig-project-lifecycle-preview"><h3>Live mother lifecycle and feed forecast</h3>'+
      '<p class="pig-project-note">The opening mother count and age come from Section 2. Actual reproductive events must come from farm records. Until those records are connected, the calculator does not invent phase dates, litter counts or weaning dates.</p>'+
      '<div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother batch</th><th>Mothers</th><th>Phase at project start</th><th>Gestation starts</th><th>Farrowing</th><th>Planned lactation</th><th>Calculated weaning</th><th>Age at weaning</th><th>Age at final completion</th><th>Lifecycle steps</th></tr></thead><tbody>'+(eventRows+unscheduled||'<tr><td colspan="10">Add a mother batch and enter its farrowing plan to see the lifecycle.</td></tr>')+'</tbody></table></div>'+
      '<h4>Feed requirement as mothers move between phases</h4><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Reproductive phase</th><th>Maximum mothers</th><th>Average intake / mother / day</th><th>Total phase feed</th><th>Selected formula</th><th>Formula cost/kg</th><th>Phase feed cost</th></tr></thead><tbody>'+(phaseRows||'<tr><td colspan="7">No reproductive-phase feed has been scheduled yet.</td></tr>')+'</tbody></table></div></div>';
  }
  function recalculate(showReport = false) {
    if (!host || !scenario || !Engine) return;
    lastResult = null;
    lastPayload = null;
    try {
      const payload = buildPayload();
      const calculationPayload={...payload,salesPlan:[...(payload.farmSalesSnapshot||[]),...(payload.salesPlan||[])]};
      const result = Engine.calculateProject(calculationPayload);
      lastPayload = payload;
      lastResult = result;
      const lifecyclePreview=$("#pigProjectMotherLifecyclePreview",host);
      if(lifecyclePreview)lifecyclePreview.innerHTML=motherLifecyclePreviewHtml(result);
      const total = result.totalInvestmentUGX;
      const known = result.knownInvestmentUGX;
      const complete = result.costComplete;
      const summary = $("#pigProjectLiveSummary", host);
      if (summary) {
        summary.innerHTML = '<div class="pig-project-metric-grid">' +
          metric("Money already spent",money(result.historicalFarmCostUGX),"Automatically fetched actual farm costs before projection") +
          metric("Money still needed",money(result.totalInvestmentUGX),complete?"Forecast costs to finish current and planned batches":"Known future costs; missing items are listed below") +
          metric("Expected total sales",money(result.totalProjectRevenueUGX),result.revenueComplete?(result.projectedHarvestPigs==null?"Harvest count incomplete":fmt(result.projectedHarvestPigs)+" future pigs at sale"):"Add selling price and mortality to complete the sales estimate") +
          metric("Expected result from start to finish",money(result.projectedProfitUGX),"Recorded sales + expected sales − recorded and future costs") +
          metric("Animals expected at harvest",result.projectedHarvestPigs==null?"Not complete":fmt(result.projectedHarvestPigs),"Enter expected mortality to calculate sale numbers") +
          metric("Production batches",fmt(result.projectedGrowOutBatchCount),fmt(result.currentBatchCount)+" current · "+fmt(result.plannedBatchCount)+" planned purchases") +
          '</div><div class="pig-project-inline-summary"><span>Farm established: <b>'+esc(scenario.farmEstablishedDate||"Not recorded")+'</b></span><span>Forecast finishes: <b>'+esc(result.projectEndDate)+'</b></span><span>Projected feed: <b>'+fmt(result.totalKnownFeedKg)+' kg</b></span><span>Funding gap: <b>'+money(result.additionalFundingRequiredUGX)+'</b></span></div>' +


          (result.missingInputs.length ? '<p class="pig-project-note">Complete these items to finish the estimate. The calculator has not filled missing values with assumptions.</p><ul class="pig-project-warning-list">'+result.missingInputs.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul>' : '<p class="pig-project-success">The entered farm and batch information is complete for this projection.</p>');
      }
      statusMessage(complete ? "The project estimate has been recalculated." : "Known figures recalculated; blank inputs remain unpriced.", complete ? "success" : "");
      $$('[data-project-print]',host).forEach(button=>{button.disabled=!reportReadyForPrint(result);button.title=button.disabled?"Complete required inputs before printing":"";});
      if (showReport) renderReport(result, payload);
      updateFormulaPriceLines();
      scheduleSave();
    } catch (error) {
      statusMessage(error.message || "The calculator could not update the estimate.", "error");
      const summary = $("#pigProjectLiveSummary", host);
      if (summary) summary.innerHTML = '<div class="pig-project-warning">' + esc(error.message || "Complete the project settings to calculate.") + '</div>';
      if (showReport) {
        const report = $("#pigProjectReport", host);
        if (report) { report.hidden = false; report.innerHTML = '<section class="pig-panel"><h2>Calculation not ready</h2><p>' + esc(error.message) + '</p></section>'; }
      }
    }
  }
  function updateFormulaPriceLines() {
    for (const formula of formulaList()) {
      const detail = Engine.formulaCost(formulaSnapshot(formula), scenario.priceOverrides);
      const title = $('[data-formula-cost="' + formula.id + '"]', host);
      if (title) title.textContent = detail.costPerKg == null ? "Price incomplete" : money(detail.costPerKg) + " / kg";
    }
    for (const input of $$("[data-price-formula]", host)) {
      const formula = formulaById(input.dataset.priceFormula);
      const item = formula?.items?.find(row => String(row.ingredientId) === String(input.dataset.priceIngredient));
      if (!formula || !item) continue;
      const price = n(input.value);
      const line = $('[data-price-line="' + CSS.escape(formula.id + "::" + item.ingredientId) + '"]', host);
      if (line) line.textContent = money(price === null ? null : Number(item.quantity) * price);
    }
  }

  function chartMonthLabel(value) {
    const parts=String(value||"").split("-").map(Number);
    if(parts.length!==2||!parts[0]||!parts[1])return String(value||"");
    return new Date(Date.UTC(parts[0],parts[1]-1,1)).toLocaleDateString("en-UG",{month:"short",year:"2-digit",timeZone:"UTC"});
  }
  function chartTick(value,suffix) {
    const amount=Number(value)||0,abs=Math.abs(amount);
    if(abs>=1000000000)return (amount/1000000000).toFixed(1)+"B"+suffix;
    if(abs>=1000000)return (amount/1000000).toFixed(1)+"M"+suffix;
    if(abs>=1000)return (amount/1000).toFixed(0)+"K"+suffix;
    return Math.round(amount)+suffix;
  }
  function monthlyIncomeExpenseChart(rows) {
    const data=Array.isArray(rows)?rows:[];
    if(!data.length)return '<p class="pig-project-empty">No monthly cashflow has been calculated yet.</p>';
    const width=Math.max(760,data.length*68+100),height=340,left=82,right=24,top=26,bottom=74;
    const plotWidth=width-left-right,plotHeight=height-top-bottom;
    const maxValue=Math.max(1,...data.flatMap(row=>[Number(row.totalSpendUGX)||0,Number(row.incomeUGX)||0]))*1.08;
    let svg='<svg class="pig-project-chart-svg" viewBox="0 0 '+width+' '+height+'" role="img" aria-label="Vertical grouped bar graph comparing monthly expenses and income in Uganda shillings">';
    for(let tick=0;tick<=4;tick++){
      const value=maxValue*tick/4,y=top+plotHeight-plotHeight*tick/4;
      svg+='<line x1="'+left+'" y1="'+y+'" x2="'+(width-right)+'" y2="'+y+'" class="pig-project-chart-grid"/><text x="'+(left-10)+'" y="'+(y+4)+'" text-anchor="end" class="pig-project-chart-axis">'+chartTick(value,"")+'</text>';
    }
    const groupWidth=plotWidth/data.length,barWidth=Math.min(24,groupWidth*.29);
    data.forEach((row,index)=>{
      const center=left+groupWidth*(index+.5),expense=Number(row.totalSpendUGX)||0,income=Number(row.incomeUGX)||0;
      const expenseHeight=expense/maxValue*plotHeight,incomeHeight=income/maxValue*plotHeight;
      const xExpense=center-barWidth-2,xIncome=center+2;
      svg+='<rect x="'+xExpense+'" y="'+(top+plotHeight-expenseHeight)+'" width="'+barWidth+'" height="'+expenseHeight+'" rx="2" class="pig-project-bar-expense"><title>'+esc(chartMonthLabel(row.month))+' expenses: '+esc(money(expense))+'</title></rect>';
      svg+='<rect x="'+xIncome+'" y="'+(top+plotHeight-incomeHeight)+'" width="'+barWidth+'" height="'+incomeHeight+'" rx="2" class="pig-project-bar-income"><title>'+esc(chartMonthLabel(row.month))+' income: '+esc(money(income))+'</title></rect>';
      svg+='<text x="'+center+'" y="'+(height-42)+'" text-anchor="middle" class="pig-project-chart-month">'+esc(chartMonthLabel(row.month))+'</text>';
    });
    svg+='</svg>';
    return '<div class="pig-project-chart-scroll">'+svg+'</div><div class="pig-project-chart-legend"><span><i class="pig-project-legend-expense"></i>Expenses</span><span><i class="pig-project-legend-income"></i>Income</span></div><p class="pig-project-note">Each month has two separate vertical bars. Expenses include feed, animal purchases, labour, other operating costs and capital costs. Income is recorded in the month the batch is projected to sell. Undated historical totals are kept separate rather than assigned to an invented month.</p>';
  }
  function projectCostMixChart(rows,result) {
    const data=Array.isArray(rows)?rows:[];
    const totals=[
      {label:"Feed",value:data.reduce((sum,row)=>sum+(Number(row.feedCostUGX)||0),0)},
      {label:"Animal purchases",value:data.reduce((sum,row)=>sum+(Number(row.animalPurchaseUGX)||0),0)},
      {label:"Labour",value:data.reduce((sum,row)=>sum+(Number(row.labourCostUGX)||0),0)},
      {label:"Other operating costs",value:data.reduce((sum,row)=>sum+Math.max(0,(Number(row.operatingCostUGX)||0)-(Number(row.labourCostUGX)||0)),0)},
      {label:"Capital expenditure",value:data.reduce((sum,row)=>sum+(Number(row.capitalCostUGX)||0),0)}
    ].filter(row=>row.value>0);
    const total=totals.reduce((sum,row)=>sum+row.value,0);
    if(!totals.length||total<=0)return '<p class="pig-project-empty">The cost breakdown will appear when the forecast contains priced feed, animal purchases, labour, operating or capital costs.</p>';
    const maximum=Math.max(...totals.map(row=>row.value));
    const list=totals.map(row=>{
      const share=row.value/total*100,width=row.value/maximum*100;
      return '<div class="pig-project-mix-row"><div><span>'+esc(row.label)+'</span><b>'+money(row.value)+'</b></div><div class="pig-project-mix-track"><span style="width:'+Math.max(1,width).toFixed(2)+'%"></span></div><small>'+share.toFixed(1)+'% of '+(result?.costComplete?'forecast costs':'currently quantified costs')+'</small></div>';
    }).join("");
    return '<div class="pig-project-mix-list">'+list+'</div><p class="pig-project-note">'+(result?.costComplete?'Shares use the complete projected spending total.':'This is a partial breakdown of costs that can currently be quantified. Missing intake, prices or other inputs are not treated as zero.')+'</p>';
  }
  function cumulativeCashflowChart(rows) {
    const data=(Array.isArray(rows)?rows:[]).slice().sort((a,b)=>String(a.month||"").localeCompare(String(b.month||"")));
    if(!data.length)return '<p class="pig-project-empty">Projected cash movement is not available yet.</p>';
    let cumulative=0;
    const points=data.map(row=>{
      const net=Number(row.netCashflowUGX);
      cumulative+=Number.isFinite(net)?net:(Number(row.incomeUGX)||0)-(Number(row.totalSpendUGX)||0);
      return {month:row.month,value:cumulative};
    });
    if(!points.some(point=>Math.abs(point.value)>.001))return '<p class="pig-project-empty">Projected monthly income and spending currently net to zero. No cash-movement line is needed.</p>';
    const low=Math.min(0,...points.map(point=>point.value)),high=Math.max(0,...points.map(point=>point.value));
    const span=Math.max(1,high-low),minimum=low-span*.08,maximum=high+span*.08;
    const width=Math.max(760,points.length*68+100),height=310,left=82,right=24,top=24,bottom=68,plotWidth=width-left-right,plotHeight=height-top-bottom;
    const x=index=>left+(points.length===1?plotWidth/2:index/(points.length-1)*plotWidth);
    const y=value=>top+(maximum-value)/(maximum-minimum)*plotHeight;
    let svg='<svg class="pig-project-chart-svg" viewBox="0 0 '+width+' '+height+'" role="img" aria-label="Cumulative projected cash movement in Uganda shillings">';
    for(let tick=0;tick<=4;tick++){
      const value=minimum+(maximum-minimum)*tick/4,yy=y(value);
      svg+='<line x1="'+left+'" y1="'+yy+'" x2="'+(width-right)+'" y2="'+yy+'" class="pig-project-chart-grid"/><text x="'+(left-10)+'" y="'+(yy+4)+'" text-anchor="end" class="pig-project-chart-axis">'+chartTick(value,"")+'</text>';
    }
    const zeroY=y(0);
    svg+='<line x1="'+left+'" y1="'+zeroY+'" x2="'+(width-right)+'" y2="'+zeroY+'" class="pig-project-cash-zero"/>';
    const labelStep=Math.max(1,Math.ceil(points.length/10));
    points.forEach((point,index)=>{
      if(index===0||index===points.length-1||index%labelStep===0){
        svg+='<text x="'+x(index)+'" y="'+(height-28)+'" text-anchor="middle" class="pig-project-chart-month">'+esc(chartMonthLabel(point.month))+'</text>';
      }
    });
    const coordinates=points.map((point,index)=>x(index).toFixed(1)+","+y(point.value).toFixed(1)).join(" ");
    svg+='<polyline points="'+coordinates+'" class="pig-project-cash-line"/>';
    points.forEach((point,index)=>{
      svg+='<circle cx="'+x(index)+'" cy="'+y(point.value)+'" r="4" class="pig-project-cash-point"><title>'+esc(chartMonthLabel(point.month))+' cumulative net cash movement: '+esc(money(point.value))+'</title></circle>';
    });
    svg+='</svg>';
    return '<div class="pig-project-chart-scroll">'+svg+'</div><div class="pig-project-chart-legend"><span><i class="pig-project-cash-legend"></i>Cumulative projected net cash movement</span></div><p class="pig-project-note">This line accumulates the monthly projected income minus projected spending. It is not a bank balance: historical totals without a dated transaction remain separate and are not assigned to a month.</p>';
  }
  function monthlyIngredientChart(rows) {
    const source=Array.isArray(rows)?rows:[];
    if(!source.length)return '<p class="pig-project-empty">Monthly ingredient quantities are not available yet. Check feed intake, stage formulas and ingredient recipe quantities.</p>';
    const totals=new Map();
    source.forEach(row=>totals.set(row.name,(totals.get(row.name)||0)+(Number(row.requiredKg)||0)));
    const ranked=Array.from(totals.entries()).sort((a,b)=>b[1]-a[1]);
    const shown=ranked.slice(0,7).map(row=>row[0]),hasOther=ranked.length>7;
    const series=shown.concat(hasOther?["Other ingredients"]:[]),cells=new Map();
    source.forEach(row=>{
      const name=shown.includes(row.name)?row.name:"Other ingredients",key=String(row.month)+"::"+name;
      const prior=cells.get(key)||{kg:0};prior.kg+=Number(row.requiredKg)||0;cells.set(key,prior);
    });
    const months=Array.from(new Set(source.map(row=>row.month))).sort();
    const monthTotals=months.map(month=>series.reduce((sum,name)=>sum+(cells.get(month+"::"+name)?.kg||0),0));
    const width=Math.max(760,months.length*68+100),height=350,left=82,right=24,top=28,bottom=76;
    const plotWidth=width-left-right,plotHeight=height-top-bottom,maxValue=Math.max(1,...monthTotals)*1.08;
    const colors=["#3978a8","#d18a36","#4c956c","#8c6bb1","#c16d66","#559da3","#8b8f45","#929292"];
    let svg='<svg class="pig-project-chart-svg" viewBox="0 0 '+width+' '+height+'" role="img" aria-label="Stacked monthly vertical bar graph showing feed ingredient quantities in kilograms">';
    for(let tick=0;tick<=4;tick++){
      const value=maxValue*tick/4,y=top+plotHeight-plotHeight*tick/4;
      svg+='<line x1="'+left+'" y1="'+y+'" x2="'+(width-right)+'" y2="'+y+'" class="pig-project-chart-grid"/><text x="'+(left-10)+'" y="'+(y+4)+'" text-anchor="end" class="pig-project-chart-axis">'+chartTick(value," kg")+'</text>';
    }
    const groupWidth=plotWidth/months.length,barWidth=Math.min(38,groupWidth*.58);
    months.forEach((month,index)=>{
      const x=left+groupWidth*(index+.5)-barWidth/2;let y=top+plotHeight;
      series.forEach((name,si)=>{
        const value=cells.get(month+"::"+name)?.kg||0;if(!value)return;
        const partHeight=value/maxValue*plotHeight;y-=partHeight;
        svg+='<rect x="'+x+'" y="'+y+'" width="'+barWidth+'" height="'+partHeight+'" fill="'+colors[si%colors.length]+'" rx="1"><title>'+esc(chartMonthLabel(month))+' · '+esc(name)+': '+esc(fmt(value))+' kg</title></rect>';
      });
      svg+='<text x="'+(x+barWidth/2)+'" y="'+(height-44)+'" text-anchor="middle" class="pig-project-chart-month">'+esc(chartMonthLabel(month))+'</text>';
    });
    svg+='</svg>';
    const legend=series.map((name,index)=>'<span><i style="background:'+colors[index%colors.length]+'"></i>'+esc(name)+'</span>').join("");
    return '<div class="pig-project-chart-scroll">'+svg+'</div><div class="pig-project-chart-legend">'+legend+'</div><p class="pig-project-note">Each vertical bar represents one month; coloured sections show kilograms of each ingredient required. The detailed table below gives quantities, price per kg and estimated cost. Smaller ingredients are combined as “Other ingredients” in the graph but remain separate in the table.</p>';
  }


  function consultantFindingsHtml(result,payload) {
    const notes=[];
    const missing=Array.isArray(result.missingInputs)?result.missingInputs:[];
    if(!result.costComplete||!result.revenueComplete) {
      notes.push({type:"warning",title:"The forecast is not yet complete",body:"The investment conclusion is provisional because some production, feed-price, staffing or selling inputs are missing.",detail:missing.slice(0,7)});
    } else if(Number(result.projectedProfitUGX)<0) {
      notes.push({type:"warning",title:"The current assumptions produce a projected loss",body:"The modelled costs are higher than projected income. Review feed cost, production output, labour levels and selling price before committing funds."});
    } else {
      notes.push({type:"good",title:"The entered assumptions produce a positive projected result",body:"This is a model outcome, not a guarantee. Confirm the animal numbers, intake records, ingredient prices, staffing dates and buyer price before using it for financing."});
    }
    if(result.firstExpenseDate&&result.firstSalesDate&&result.firstSalesDate>result.firstExpenseDate) {
      notes.push({type:"info",title:"The farm spends money before its first projected sale",body:"The first forecast expense is "+result.firstExpenseDate+" and the first projected sales receipt is "+result.firstSalesDate+". Cash must be available to cover this production period."});
    }
    if(Number(result.peakWorkingCapitalRequirementUGX)>0) {
      const cash=result.cashAvailableUGX;
      if(cash==null) {
        notes.push({type:"info",title:"Working capital needs to be confirmed",body:"The highest cumulative cash deficit before receipts is "+money(result.peakWorkingCapitalRequirementUGX)+(result.peakWorkingCapitalDate?" on "+result.peakWorkingCapitalDate:"")+". Enter available project cash to calculate the extra amount to raise."});
      } else if(Number(result.additionalWorkingCapitalRequiredUGX)>0) {
        notes.push({type:"warning",title:"The entered cash does not cover the peak cash requirement",body:"The model estimates "+money(result.additionalWorkingCapitalRequiredUGX)+" of additional working capital above the cash entered. The peak requirement occurs "+(result.peakWorkingCapitalDate||"during the forecast")+". "});
      } else {
        notes.push({type:"good",title:"Entered cash covers the modelled peak working-capital requirement",body:"This assumes sales are received on the forecast sale dates. Delayed customer payments or unexpected costs may increase the cash needed."});
      }
    }
    if(result.breakEvenSalePriceUGX!=null) {
      notes.push({type:"info",title:"Break-even sale price",body:"The average sale price needed to cover the modelled project cost is "+money(result.breakEvenSalePriceUGX)+" "+(result.breakEvenSalePriceUnit||"per pig")+". It is calculated from total project cost and projected sale units."});
    }
    const itemHtml=notes.map(note=>'<article class="pig-project-finding pig-project-finding-'+note.type+'"><b>'+esc(note.title)+'</b><p>'+esc(note.body)+'</p>'+(note.detail&&note.detail.length?'<ul>'+note.detail.map(text=>'<li>'+esc(text)+'</li>').join("")+'</ul>':"")+'</article>').join("");
    return itemHtml;
  }

  function renderReport(result, payload) {
    const report=$("#pigProjectReport",host); if(!report)return;
    const history=payload.actualFarmHistory||actualFarmHistory();
    const reportReady=reportReadyForPrint(result);
    const externalBatchCount=(payload.openingBatches||[]).filter(row=>row.source==="purchased").length+(Number(result.plannedBatchCount)||0);
    const internalBatchCount=(payload.openingBatches||[]).filter(row=>row.source==="farm-born").length;
    const expectedPigletsBorn=(result.projectedLitters||[]).reduce((sum,row)=>sum+(Number(row.expectedPiglets)||0),0);
    const expectedOffspringBatches=(result.projectedLitters||[]).length;
    const expectedPigsSold=result.projectedHarvestPigs===null?null:(Number(result.projectedHarvestPigs)||0)+(Number(history.pigsSold)||0);
    const nextBatchArrival=(payload.plannedBatches||[]).map(row=>String(row.date||"")).filter(date=>date>=result.startDate).sort()[0]||"No planned purchase";
    const liveGiltGroups=[
      ...(payload.breedingStock||[]).filter(row=>row.kind==="gilts"),
      ...(payload.mothers||[]).filter(row=>String(row.status||"").toLowerCase()==="replacement_gilt")
    ];
    const liveGiltCount=liveGiltGroups.reduce((sum,row)=>sum+Math.max(0,Number(row.count)||0),0);
    const nextGiltServiceDate=liveGiltGroups.map(row=>String(row.expectedServiceDate||"")).filter(date=>validFarmDate(date)&&date>=result.startDate).sort()[0]||"Not scheduled";
    const nextSale=result.firstSalesDate||"Not scheduled";
    const recoveryText=result.costRecoveryStatus==="recovered-before-forecast"?"Recovered before projection":
      result.costRecoveryDate?result.costRecoveryDate:"Not reached within this projection";
    const inputsComplete=!!(result.costComplete&&result.revenueComplete&&Array.isArray(result.missingInputs)&&result.missingInputs.length===0&&result.totalProjectCostUGX!==null&&result.totalProjectRevenueUGX!==null&&result.projectedProfitUGX!==null);
    const readinessText=inputsComplete?"All required production and financial inputs are complete.":"This is a provisional report. "+fmt(result.missingInputs?.length||0)+" item(s) remain incomplete; affected totals are labelled and no missing values have been assumed."; 
    const coverHtml='<section class="pig-panel pig-project-cover" id="pig-report-cover">'+
      '<div class="pig-project-cover-hero"><div><span class="pig-project-cover-kicker">FRATELAGRIPREDICT · FARM INVESTMENT REPORT</span><h1>'+esc(scenario.name||"Piggery investment plan")+'</h1><p>'+esc(scenario.farmType==="new"?"New farm":scenario.farmType==="expansion"?"Farm expansion":"Operating farm")+' · '+esc(result.startDate)+' to '+esc(result.horizonEndDate)+' · completion '+esc(result.projectEndDate)+'</p></div><div class="pig-project-cover-mark">🐖<small>FARM PLAN</small></div></div>'+
      '<div class="pig-project-cover-status '+(inputsComplete?"is-ready":"is-incomplete")+'"><b>'+(inputsComplete?"Financial projection complete":"Provisional report · inputs incomplete")+'</b><span>'+esc(readinessText)+'</span></div>'+
      '<h2>Your farm · financial position</h2><div class="pig-project-cover-finance">'+
      '<article><small>Money already spent</small><strong>'+money(result.historicalFarmCostUGX)+'</strong><span>Fetched actual farm costs</span></article>'+
      '<article><small>More money required</small><strong>'+money(result.totalInvestmentUGX)+'</strong><span>Projected costs to completion</span></article>'+
      '<article><small>Expected total sales</small><strong>'+money(result.totalProjectRevenueUGX)+'</strong><span>Actual sales plus expected sales</span></article>'+
      '<article class="is-result"><small>Expected final result</small><strong>'+money(result.projectedProfitUGX)+'</strong><span>Projected surplus / loss after costs</span></article></div>'+
      '<div class="pig-project-cover-subline"><span>Projected ROI <b>'+(result.returnOnInvestmentPercent==null?"Not complete":fmt(result.returnOnInvestmentPercent)+"%")+'</b></span><span>Break-even selling price <b>'+money(result.breakEvenSalePriceUGX)+' '+esc(result.breakEvenSalePriceUnit||"")+'</b></span><span>Peak working capital <b>'+money(result.peakWorkingCapitalRequirementUGX)+'</b></span><span>Cash available <b>'+(payload.settings.cashAvailableUGX===""||payload.settings.cashAvailableUGX==null?"Not entered":money(payload.settings.cashAvailableUGX))+'</b></span></div>'+
      '<h2>What the farm is expected to produce</h2><div class="pig-project-cover-production">'+
      '<article><strong>'+fmt(externalBatchCount)+'</strong><span>Purchased external batches</span></article>'+
      '<article><strong>'+fmt(internalBatchCount)+'</strong><span>Existing farm-born batches</span></article>'+
      '<article><strong>'+fmt(liveGiltCount)+'</strong><span>Live replacement gilts</span></article>'+
      '<article><strong>'+fmt(expectedOffspringBatches)+'</strong><span>New offspring batches forecast</span></article>'+
      '<article><strong>'+fmt(expectedPigletsBorn)+'</strong><span>Expected piglets in new batches</span></article>'+
      '<article><strong>'+(expectedPigsSold===null?"Not complete":fmt(expectedPigsSold))+'</strong><span>Pigs sold · actual + projected</span></article></div>'+
      '<div class="pig-project-cover-bottom"><div><h3>Next farm milestones</h3><div class="pig-project-milestones"><div><small>Next planned batch arrival</small><b>'+esc(nextBatchArrival)+'</b></div><div><small>Next expected gilt service</small><b>'+esc(nextGiltServiceDate)+'</b></div><div><small>First expected sale</small><b>'+esc(nextSale)+'</b></div><div><small>Expected cost recovery</small><b>'+esc(recoveryText)+'</b></div></div></div>'+
      '<div class="pig-project-cover-feed"><h3>Feed investment</h3><strong>'+fmt(result.totalKnownFeedKg)+' kg</strong><span>Total projected feed requirement</span><b>'+money(result.feedCostUGX)+'</b><span>Projected feed expenditure</span></div></div>'+
      '<p class="pig-project-cover-footnote">Actual ingredient purchases and recorded batch transactions are shown separately from future projections. Forecast figures depend on the farmer-entered production, price, mortality and feeding assumptions.</p></section>';
    const openingMotherRows=(payload.mothers||[]).map(row=>'<tr><td>'+esc(row.name||"Breeding group")+'</td><td>'+esc(reproductiveStatusLabel(row.status))+'</td><td>'+fmt(row.count===undefined?1:row.count)+'</td><td>'+(row.ageWeeks==null?"Not entered":fmt(row.ageWeeks)+" weeks")+'</td><td>'+esc(row.entryDate||"Not entered")+'</td><td>'+money(row.purchaseCostUGX)+'</td></tr>').join("");
    const motherOutputsById=new Map((result.motherOutputs||[]).map(row=>[String(row.id||""),row]));
    const liveGiltRows=liveGiltGroups.map(row=>{
      const output=motherOutputsById.get(String(row.id||""));
      const count=Math.max(0,Number(row.count)||0);
      const unitCost=n(row.purchaseCostPerAnimalUGX)??(count>0&&n(row.purchaseCostUGX)!==null?Number(row.purchaseCostUGX)/count:null);
      return '<tr><td><b>'+esc(row.name||"Replacement gilt group")+'</b><small>'+esc(row.sourceFarmBatchName||row.sourceFarmBatchId||"Farm register")+'</small></td>'+
        '<td>'+fmt(count)+'</td><td>'+(row.ageWeeks==null?"Not recorded":fmt(row.ageWeeks)+" weeks")+'</td>'+
        '<td>'+esc(row.entryDate||"Not recorded")+'</td><td>'+esc(row.expectedServiceDate||"Not entered")+'</td>'+
        '<td>'+esc(output?.nextFarrowingDate||"Not scheduled")+'</td>'+
        '<td>'+(output?.expectedLittersInPeriod==null?"Not forecast":fmt(output.expectedLittersInPeriod))+'</td>'+
        '<td>'+(output?.expectedPigletsInPeriod==null?"Not forecast":fmt(output.expectedPigletsInPeriod))+'</td>'+
        '<td>'+money(unitCost)+'</td></tr>';
    }).join("");
    const openingBatchDetails=(payload.openingBatches||[]).map(row=>'<tr><td>'+esc(row.name||"Unnamed batch")+'</td><td>'+esc(row.kind==="mothers"?"Legacy category · review":row.kind||"Not entered")+'</td><td>'+esc(row.source||"Not entered")+'</td><td>'+esc(row.parentBreedingBatch||"—")+'</td><td>'+fmt(row.originalCount)+'</td><td>'+fmt(row.liveCount)+'</td><td>'+(row.ageWeeks==null?"Not entered":fmt(row.ageWeeks)+" weeks")+'</td><td>'+esc(row.date||"Not entered")+'</td><td>'+money(row.purchaseCostUGX)+'</td><td>'+money(row.historicalCostUGX)+'</td><td>'+money(row.historicalRevenueUGX)+'</td></tr>').join("");
    const cohortRowHtml=row=>'<tr><td><b>'+esc(row.name)+'</b></td><td>'+esc(row.source||row.kind)+(row.motherSowTag?'<small>Parent: '+esc(row.motherSowTag)+'</small>':"")+'</td><td>'+fmt(row.startingPigs)+'</td><td>'+fmt(row.currentLivePigs??row.startingPigs)+'</td><td>'+(row.harvestPigs==null?"—":fmt(row.harvestPigs))+'</td><td>'+(row.requiredFeedKg==null?"Not complete":fmt(row.requiredFeedKg)+" kg")+'</td><td>'+money(row.feedCostUGX)+'</td><td>'+money(row.purchaseCostUGX)+'</td><td>'+money(row.batchCostUGX)+'</td><td>'+money(row.projectedRevenueUGX)+'</td><td>'+money(row.totalBatchRevenueUGX)+'</td><td>'+money(row.projectedBatchProfitUGX)+'</td><td>'+money(row.unitTotalCostPerPigUGX)+'</td><td>'+esc(row.harvestDate||"—")+'</td></tr>';
    const cohorts=(result.cohorts||[]).map(cohortRowHtml).join("");
    const externalCohortRows=(result.cohorts||[]).filter(row=>row.source==="Purchased").map(cohortRowHtml).join("");
    const internalCohortRows=(result.cohorts||[]).filter(row=>row.source==="Farm-born").map(row=>
      '<tr><td><b>'+esc(row.name)+'</b></td><td>'+esc(row.litterId||"Not recorded")+'</td><td>'+esc(row.motherBatchName||row.motherBatchId||"Not linked")+'</td>'+
      '<td>'+esc(row.motherSowTag||"Not recorded")+'</td><td>'+esc(row.farrowingDate||row.litterDate||"Not recorded")+'</td>'+
      '<td>'+(row.totalBorn==null?"Not recorded":fmt(row.totalBorn))+'</td><td>'+(row.bornAlive==null?"Not recorded":fmt(row.bornAlive))+'</td>'+
      '<td>'+(row.stillborn==null?"Not recorded":fmt(row.stillborn))+'</td><td>'+(row.mummified==null?"Not recorded":fmt(row.mummified))+'</td>'+
      '<td>'+fmt(row.startingPigs)+'</td><td>'+fmt(row.currentLivePigs??row.startingPigs)+'</td>'+
      '<td>'+(row.ageWeeks==null?"Not recorded":fmt(row.ageWeeks)+" weeks")+'</td>'+
      '<td>'+esc(row.harvestDate||"Not calculated")+'</td>'+
      '<td>'+(row.harvestPigs==null?"Not complete":fmt(row.harvestPigs))+'</td>'+
      '<td>'+money(row.feedCostUGX)+'</td><td>'+money(row.batchCostUGX)+'</td><td>'+money(row.projectedRevenueUGX)+'</td><td>'+money(row.projectedBatchProfitUGX)+'</td></tr>'
    ).join("");
    const salesReportRows=(result.cohorts||[]).flatMap(cohort=>(cohort.saleEvents||[]).map(event=>
      '<tr><td><b>'+esc(cohort.name)+'</b></td><td>'+esc(cohort.motherSowTag||cohort.source||cohort.kind)+'</td><td>'+esc(event.date)+'</td><td>'+esc(event.status==="completed"?"Completed sale":event.status==="planned"?"Planned sale":"Expected final sale")+'</td><td>'+fmt(event.quantity)+'</td><td>'+money(event.sellingPriceUGX)+'</td><td>'+money(event.revenueUGX)+'</td></tr>'
    )).join("");
    const stageRows=result.cohorts.flatMap(cohort=>(cohort.feedBreakdown||[]).map(item=>'<tr><td>'+esc(cohort.name)+'</td><td>'+esc(item.stage)+'<small>Week(s) '+esc(item.weeks)+'</small></td><td>'+esc(item.formulaName)+'</td><td>'+(item.feedKg==null?"Not complete":fmt(item.feedKg)+" kg")+'</td><td>'+(item.costPerKg==null?"Not priced":money(item.costPerKg)+"/kg")+'</td><td>'+money(item.feedCostUGX)+'</td><td>'+(item.feedCostUGX==null||!(cohort.harvestPigs>0)?"—":money(item.feedCostUGX/cohort.harvestPigs))+'</td></tr>')).join("");
    const motherOutputRows=(result.motherOutputs||[]).map(row =>
      '<tr><td><b>'+esc(row.tag)+'</b></td><td>'+fmt(row.count===undefined?1:row.count)+'</td><td>'+esc(row.status)+'</td>'+
      '<td>'+(row.expectedLittersInPeriod==null?"Not included":fmt(row.expectedLittersInPeriod))+'</td>'+
      '<td>'+(row.expectedPigletsPerYear==null?"Not included":fmt(row.expectedPigletsPerYear))+'</td>'+
      '<td>'+(row.expectedPigletsInPeriod==null?"Not included":fmt(row.expectedPigletsInPeriod))+'</td></tr>'
    ).join("");
    const breeding=(result.breedingGroups||[]).filter(row=>row.count>0||row.projectedAnimalCount>0);
    const breedingRowsHtml=breeding.map(row=>'<tr><td>'+esc(row.label)+'</td><td>'+fmt(row.projectedAnimalCount||row.count)+'</td><td>'+(row.intakeKgPerAnimalPerDay==null?"Not entered":fmt(row.intakeKgPerAnimalPerDay)+" kg")+'</td><td>'+(row.count>0&&row.dailyFeedKg!=null?fmt(row.dailyFeedKg)+" kg":"—")+'</td><td>'+esc(row.formulaName)+'</td><td>'+(row.formulaCostPerKg==null?"Not priced":money(row.formulaCostPerKg)+"/kg")+'</td><td>'+(row.projectedFeedKg==null?"Not available":fmt(row.projectedFeedKg)+" kg")+'</td><td>'+money(row.projectedFeedCostUGX)+'</td><td>'+money(row.feedCostPerAnimalUGX)+'</td></tr>').join("");
    const ingredients=result.ingredientRequirements.map(row=>'<tr><td>'+esc(row.name)+'</td><td>'+fmt(row.requiredKg)+' kg</td><td>'+money(row.weightedPrice)+'/kg</td><td>'+money(row.estimatedCostUGX)+'</td></tr>').join("");
    const cash=result.cashflow.map(row=>{
      const labour=Number(row.labourCostUGX)||0,other=Math.max(0,(Number(row.operatingCostUGX)||0)-labour);
      return '<tr><td>'+esc(chartMonthLabel(row.month))+'</td><td>'+money(row.feedCostUGX)+'</td><td>'+money(row.animalPurchaseUGX)+'</td><td>'+money(labour)+'</td><td>'+money(other)+'</td><td>'+money(row.capitalCostUGX)+'</td><td><b>'+money(row.totalSpendUGX)+'</b></td><td>'+money(row.incomeUGX)+'</td><td><b>'+money(row.netCashflowUGX)+'</b></td></tr>';
    }).join("");
    const monthlyIngredientRows=(result.monthlyIngredientUsage||[]).map(row=>'<tr><td>'+esc(chartMonthLabel(row.month))+'</td><td>'+esc(row.name)+'</td><td>'+fmt(row.requiredKg)+' kg</td><td>'+money(row.weightedPrice)+'/kg</td><td>'+money(row.estimatedCostUGX)+'</td></tr>').join("");
    const originalGroupByBatchId=new Map();
    const originalBatchSummary=new Map();
    const originalSummaryFor=(key,name)=>{
      let prior=originalBatchSummary.get(key);
      if(!prior){
        prior={id:key,name:String(name||"Original batch"),mothers:0,includedMothers:0,litters:0,piglets:0,littersKnown:true,pigletsKnown:true,
          statuses:new Set(),offspringBatches:0,offspringCosts:0,motherFeedCost:0,motherBreedingCost:0,sales:0,
          offspringCostsKnown:true,motherFeedCostsKnown:true,motherBreedingCostsKnown:true,salesKnown:true};
        originalBatchSummary.set(key,prior);
      }
      return prior;
    };
    (result.motherOutputs||[]).forEach(row=>{
      const id=String(row.sourceFarmBatchId||row.id||("mother-group:"+row.tag));
      const name=String(row.batchName||row.tag||"Original batch");
      originalGroupByBatchId.set(id,name);
      const prior=originalSummaryFor(id,name);
      prior.mothers+=Number(row.count)||0;prior.statuses.add(row.status||"Not recorded");
      if(row.expectedLittersInPeriod==null)prior.littersKnown=false;else prior.litters+=Number(row.expectedLittersInPeriod)||0;
      if(row.expectedPigletsInPeriod==null)prior.pigletsKnown=false;else prior.piglets+=Number(row.expectedPigletsInPeriod)||0;
      if(row.includedInForecast){
        prior.includedMothers+=Number(row.count)||0;
        if(row.motherFeedCostUGX==null||row.motherFeedCostComplete===false)prior.motherFeedCostsKnown=false;
        else prior.motherFeedCost+=Number(row.motherFeedCostUGX)||0;
        if(row.motherBreedingCostComplete===false)prior.motherBreedingCostsKnown=false;
        else prior.motherBreedingCost+=Number(row.motherBreedingCostUGX)||0;
      }
    });
    (result.cohorts||[]).forEach(cohort=>{
      if(!cohort.motherBatchId&&!cohort.motherSowTag)return;
      const sourceId=String(cohort.motherBatchId||"");
      const name=originalGroupByBatchId.get(sourceId)||cohort.motherSowTag||"Unmatched original batch";
      const key=sourceId||("unmatched:"+name);
      const prior=originalSummaryFor(key,name);
      prior.offspringBatches++;
      if(cohort.batchCostUGX==null)prior.offspringCostsKnown=false;
      else prior.offspringCosts+=Number(cohort.batchCostUGX)||0;
      if(cohort.totalBatchRevenueUGX==null)prior.salesKnown=false;
      else prior.sales+=Number(cohort.totalBatchRevenueUGX)||0;
    });
    const originalBatchRows=Array.from(originalBatchSummary.values()).map(row=>{
      const costsKnown=row.offspringCostsKnown&&row.motherFeedCostsKnown&&row.motherBreedingCostsKnown;
      const combinedCosts=row.offspringCosts+row.motherFeedCost+row.motherBreedingCost;
      const contribution=row.sales-combinedCosts;
      const motherFeed=row.includedMothers===0?"Not included":row.motherFeedCostsKnown?money(row.motherFeedCost):"Not complete";
      const motherOther=row.includedMothers===0?"Not included":row.motherBreedingCostsKnown?money(row.motherBreedingCost):"Not complete";
      return '<tr><td><b>'+esc(row.name)+'</b></td><td>'+fmt(row.mothers)+'</td><td>'+esc(Array.from(row.statuses).join(", "))+'</td><td>'+(row.littersKnown?fmt(row.litters):"Not calculated")+'</td><td>'+(row.pigletsKnown?fmt(row.piglets):"Not calculated")+'</td><td>'+fmt(row.offspringBatches)+'</td><td>'+(row.salesKnown?money(row.sales):"Not complete")+'</td><td>'+motherFeed+'</td><td>'+motherOther+'</td><td>'+(row.offspringCostsKnown?money(row.offspringCosts):"Not complete")+'</td><td>'+(costsKnown?money(combinedCosts):"Not complete")+'</td><td>'+(row.salesKnown&&costsKnown?money(contribution):"Not complete")+'</td></tr>';
    }).join("");
        const formulaRows=result.formulaSummaries.map(row=>'<tr><td>'+esc(row.name)+'</td><td>'+(row.costPerKg==null?"Incomplete":money(row.costPerKg)+"/kg")+'</td><td>'+(row.recipeWeightKg?fmt(row.recipeWeightKg)+" kg":"—")+'</td><td>'+(row.missing?.length?esc(row.missing.join("; ")):"Complete")+'</td></tr>').join("");
    const projectedLitterRows=(result.projectedLitters||[]).map(row=>'<tr><td>'+esc(row.sowTag)+'</td><td>'+fmt(row.sowCount||1)+'</td><td>'+esc(row.date)+'</td><td>'+fmt(row.expectedPiglets)+'</td><td>'+esc(row.name)+'</td></tr>').join("");
    const motherLifecycleRows=(result.motherLifecycle||[]).map(row=>'<tr><td>'+esc(row.batchName)+'</td><td>'+fmt(row.count)+'</td><td>'+esc(row.phaseAtProjectStart||"Not recorded")+'</td><td>'+esc(row.gestationStartDate||"Not calculated")+'</td><td>'+(row.motherAgeAtFarrowWeeks==null?"Not recorded":fmt(row.motherAgeAtFarrowWeeks)+" weeks")+'</td><td>'+esc(row.farrowingDate)+'</td><td>'+(row.lactationWeeks==null?"Not entered":fmt(row.lactationWeeks)+" weeks")+'</td><td>'+esc(row.lactationEndDate||"Not calculated")+'</td><td>'+(row.motherAgeAtWeaningWeeks==null?"Not recorded":fmt(row.motherAgeAtWeaningWeeks)+" weeks")+'</td><td>'+(row.motherAgeAtProjectEndWeeks==null?"Not recorded":fmt(row.motherAgeAtProjectEndWeeks)+" weeks")+'</td><td>'+esc(row.nextGestationStart||"Not calculated")+'</td></tr>').join("");
    const motherRowsById=new Map([
      ...(payload.mothers||[]),
      ...(payload.breedingStock||[]).filter(row=>row.kind==="gilts")
    ].map(row=>[String(row.id||""),row]));
    const projectedEventsByMother=new Map();
    (result.projectedLitters||[]).forEach(litter=>{
      (litter.entries||[]).forEach(entry=>{
        const id=String(entry.sowId||"");
        projectedEventsByMother.set(id,(projectedEventsByMother.get(id)||0)+1);
      });
    });
    const offspringSaleScheduleRows=(result.projectedLitters||[]).map(litter=>{
      const cohort=(result.cohorts||[]).find(row=>String(row.id)===String(litter.id));
      let motherFeedAllocated=0,motherFeedComplete=true;
      let motherPurchaseAllocated=0,motherPurchaseComplete=true;
      let motherReproductionAllocated=0,motherReproductionComplete=true;
      (litter.entries||[]).forEach(entry=>{
        const id=String(entry.sowId||"");
        const output=motherOutputsById.get(id);
        const mother=motherRowsById.get(id);
        const events=projectedEventsByMother.get(id)||0;
        const motherCount=Math.max(1,Number(mother?.count)||Number(entry.sowCount)||1);
        if(!output||output.motherFeedCostUGX==null||output.motherFeedCostComplete===false||events<1)motherFeedComplete=false;
        else motherFeedAllocated+=Number(output.motherFeedCostUGX)/events;
        const totalPurchase=n(mother?.purchaseCostUGX)??(n(mother?.purchaseCostPerAnimalUGX)===null?null:Number(mother.purchaseCostPerAnimalUGX)*motherCount);
        const remainingLitters=n(mother?.expectedRemainingLittersPerMother);
        if(totalPurchase===null||remainingLitters===null||remainingLitters<=0)motherPurchaseComplete=false;
        else motherPurchaseAllocated+=(totalPurchase/(motherCount*remainingLitters))*Math.max(1,Number(entry.sowCount)||1);
        const reproductiveCost=n(mother?.veterinaryBreedingCostPerMotherPerLitterUGX);
        if(reproductiveCost===null||reproductiveCost<0)motherReproductionComplete=false;
        else motherReproductionAllocated+=reproductiveCost*Math.max(1,Number(entry.sowCount)||1);
      });
      const feedAllocated=motherFeedComplete?motherFeedAllocated:null;
      const assetAllocated=motherPurchaseComplete?motherPurchaseAllocated:null;
      const reproductionAllocated=motherReproductionComplete?motherReproductionAllocated:null;
      const directCost=cohort?.batchCostUGX;
      const fullyLoadedCost=directCost==null||feedAllocated==null||assetAllocated==null||reproductionAllocated===null?null:Number(directCost)+feedAllocated+assetAllocated+reproductionAllocated;
      const revenue=cohort?.totalBatchRevenueUGX;
      const profit=fullyLoadedCost===null||revenue==null?null:Number(revenue)-fullyLoadedCost;
      return '<tr><td><b>'+esc(litter.sowTag||"Breeding mother group")+'</b></td><td>'+esc(litter.date)+'</td><td>'+fmt(litter.sowCount||1)+'</td><td>'+fmt(litter.expectedPiglets)+'</td><td>'+((cohort?.targetSaleAgeWeeks==null)?"Not entered":fmt(cohort.targetSaleAgeWeeks)+" weeks")+'</td><td>'+esc(cohort?.harvestDate||"Not calculated")+'</td><td>'+(cohort?.harvestPigs==null?"Not complete":fmt(cohort.harvestPigs))+'</td><td>'+money(cohort?.sellingPriceUGX)+'</td><td>'+money(revenue)+'</td><td>'+money(cohort?.feedCostUGX)+'</td><td>'+(feedAllocated===null?"Not complete":money(feedAllocated))+'</td><td>'+(reproductionAllocated===null?"Not complete":money(reproductionAllocated))+'</td><td>'+(assetAllocated===null?"Not complete":money(assetAllocated))+'</td><td>'+(fullyLoadedCost===null?"Not complete":money(fullyLoadedCost))+'</td><td>'+(profit===null?"Not complete":money(profit))+'</td></tr>';
    }).join("");
    const breedingMotherRegisterRows=(payload.mothers||[]).map(mother=>{
      const output=motherOutputsById.get(String(mother.id||""));
      const futureDate=output?.nextFarrowingDate||mother.expectedFarrowingDate||"Not scheduled";
      const pregnancyState=String(mother.status||"").toLowerCase()==="replacement_gilt"?(validFarmDate(String(mother.expectedServiceDate||""))?"Replacement gilt · service planned":"Replacement gilt · awaiting service date"):
        String(mother.status||"").toLowerCase()==="served"?"Mating recorded · pregnancy not confirmed":
        String(mother.status||"").toLowerCase()==="pregnant"?"Pregnancy confirmed":
        String(mother.status||"").toLowerCase()==="retired"?"Retired · no sale":
        String(mother.status||"").toLowerCase()==="dead"?"Dead / lost · no sale":
        String(mother.status||"").toLowerCase()==="culled"?"Removed from breeding · no sale":reproductiveStatusLabel(mother.status);
      return '<tr><td><b>'+esc(mother.name||"Breeding group")+'</b></td><td>'+fmt(mother.count)+'</td><td>'+esc(pregnancyState)+'</td><td>'+(mother.ageWeeks==null?"Not entered":fmt(mother.ageWeeks)+" weeks")+'</td><td>'+esc(mother.expectedServiceDate||"Not entered")+'</td><td>'+esc(mother.lastMatingDate||"Not recorded")+'</td><td>'+esc(futureDate)+'</td><td>'+fmt(output?.expectedLittersInPeriod)+'</td><td>'+fmt(output?.expectedPigletsInPeriod)+'</td><td>'+money(mother.purchaseCostUGX)+'</td><td>'+money(output?.motherFeedCostUGX)+'</td><td>'+money(output?.motherBreedingCostUGX)+'</td></tr>';
    }).join("");
    const growthIntakeRows=(payload.growOutIntake||[]).map((value,index)=>{
      const week=index+1,stage=payload.stages.find(item=>week>=Number(item.startWeek)&&week<=Number(item.endWeek));
      const formulaId=stage?(payload.formulaSelections["stage:"+stage.id]||stage.formulaId):"";
      const formula=formulaById(formulaId),detail=formula?Engine.formulaCost(formulaSnapshot(formula),scenario.priceOverrides):null;
      return '<tr><td>Grow-out · Week '+week+'</td><td>'+esc(stage?.name||"Stage not assigned")+'</td><td>'+(n(value)==null?"Not entered":fmt(value)+" kg")+'</td><td>'+(n(value)==null?"—":fmt(Number(value)*1000)+" g")+'</td><td>'+esc(formula?.name||"Formula not assigned")+'</td><td>'+(detail?.costPerKg==null?"Not priced":money(detail.costPerKg)+"/kg")+'</td></tr>';
    }).join("");
    const breederIntakeRows=(result.breedingGroups||[]).map(row=>'<tr><td>'+esc(row.label)+'</td><td>'+fmt(row.projectedAnimalCount||row.count)+'</td><td>'+(row.intakeKgPerAnimalPerDay==null?"Not entered":fmt(row.intakeKgPerAnimalPerDay)+" kg")+'</td><td>'+(row.count>0&&row.dailyFeedKg!=null?fmt(row.dailyFeedKg)+" kg":"—")+'</td><td>'+esc(row.formulaName)+'</td><td>'+(row.formulaCostPerKg==null?"Not priced":money(row.formulaCostPerKg)+"/kg")+'</td></tr>').join("");
    const reproductiveCurveRows=["gestation","lactation"].map(section=>{
      const phaseKey=section==="gestation"?"pregnantSows":"lactatingSows";
      const phase=(payload.breedingGroups||[]).find(row=>row.key===phaseKey);
      const formulaId=phase?.formulaId||payload.formulaSelections?.["group:"+phaseKey]||"";
      const formula=formulaById(formulaId);
      const detail=formula?Engine.formulaCost(formulaSnapshot(formula),payload.priceOverrides||{}):null;
      const formulaName=formula?.name||"Formula not assigned";
      const cost=detail?.costPerKg==null?"Not priced":money(detail.costPerKg)+"/kg";
      return (payload.breedingCurves?.[section]||[]).map((value,index)=>{
        const day=index+1,kg=n(value);
        const phaseLabel=section==="gestation"?"Gestation":"Lactation";
        return '<tr><td>'+phaseLabel+' · Day '+day+'</td><td>'+phaseLabel+'</td><td>Changes by date</td><td>'+(kg===null?"Not entered":fmt(kg)+" kg")+'</td><td>Uses phase headcount</td><td>'+esc(formulaName)+'</td><td>'+cost+'</td></tr>';
      }).join("");
    }).join("");
    const missingInputRows=(result.missingInputs||[]).map(item=>'<li>'+esc(item)+'</li>').join("");
    report.hidden=false;
    report.innerHTML=coverHtml+
      '<section class="pig-panel pig-project-report-heading"><div><span class="pig-eyebrow">FRATELAGRIPREDICT · PIGGERY</span><h2>'+esc(scenario.name)+'</h2><p>Farm started '+esc(scenario.farmEstablishedDate||"date not recorded")+' · forecast '+esc(result.startDate)+' to '+esc(result.horizonEndDate)+' · final batch completion '+esc(result.projectEndDate)+'</p></div><button type="button" class="pig-btn pig-btn-outline" data-project-print'+(reportReady?'':' disabled title="Complete required inputs before printing"')+'>Print / PDF</button></section>'+
      '<nav class="pig-project-report-nav" aria-label="Investment report sections"><a href="#pig-report-summary">Summary</a><a href="#pig-report-findings">Consultant review</a><a href="#pig-report-monthly">Monthly finances</a><a href="#pig-report-feed">Feed by month</a><a href="#pig-report-breeding-stock">Live gilts</a><a href="#pig-report-external">Purchased batches</a><a href="#pig-report-offspring">Offspring &amp; sale dates</a><a href="#pig-report-internal">Existing farm-born</a><a href="#pig-report-sales">Batch exits</a><a href="#pig-report-labour">Labour</a></nav>'+
      '<section class="pig-panel pig-project-readiness-note '+(reportReady?'is-ready':'is-incomplete')+'"><b>'+(inputsComplete?'Financial projection complete':'Provisional report · incomplete inputs disclosed')+'</b><p>'+esc(readinessText)+'</p>'+(inputsComplete?'':'<ul class="pig-project-warning-list">'+(result.missingInputs||[]).map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul>')+'</section>'+
      ((result.scheduleWarnings||[]).length?'<section class="pig-panel pig-project-schedule-warnings"><b>Reproductive schedule checks</b><ul>'+result.scheduleWarnings.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul><p>The dated service and farrowing schedule determines the number of projected offspring batches. Review these differences against the annual litter-rate target.</p></section>':'')+
      '<section class="pig-panel" id="pig-report-summary"><h2>Investment decision summary</h2><p>Key financial outcomes from the farm-to-sale projection. These figures update when production, feeding, prices or staffing assumptions change.</p><div class="pig-project-metric-grid">'+
      metric("Total project cost",money(result.totalProjectCostUGX),"Recorded costs plus projected expenditure")+
      metric("Expected total income",money(result.totalProjectRevenueUGX),"Recorded sales plus projected batch sales")+
      metric("Expected profit / loss",money(result.projectedProfitUGX),"Expected income less project cost")+
      metric("Full project funding gap",money(result.additionalFundingRequiredUGX),"Total investment less available project cash")+
      metric("Projected ROI",result.returnOnInvestmentPercent==null?"Not complete":fmt(result.returnOnInvestmentPercent)+"%","Projected profit divided by total project cost")+
      metric("Break-even sale price",money(result.breakEvenSalePriceUGX),result.breakEvenSalePriceUnit||"per pig")+
      metric("Peak working capital",money(result.peakWorkingCapitalRequirementUGX),result.peakWorkingCapitalDate?"Highest cash deficit on "+result.peakWorkingCapitalDate:"Highest cumulative cash deficit before sales")+
      metric("Extra working capital",money(result.additionalWorkingCapitalRequiredUGX),"Peak cash need less available project cash")+
      '</div></section>'+
      '<section class="pig-panel" id="pig-report-findings"><h2>Consultant review and actions</h2><p>These findings are generated from the farm records and assumptions entered above. They are not generic industry promises or guaranteed results.</p><div class="pig-project-findings">'+consultantFindingsHtml(result,payload)+'</div></section>'+
      '<section class="pig-panel" id="pig-report-monthly"><h2>Monthly expenses vs income</h2><p>Every month has two separate vertical bars: one for total expenses and one for projected sale income.</p>'+monthlyIncomeExpenseChart(result.cashflow)+'</section>'+
      '<section class="pig-panel" id="pig-report-cost-mix"><h2>Feed and other costs · share of project spending</h2><p>See how feed, animal purchases, labour, other operating costs and capital expenditure contribute to the projected cost total.</p>'+projectCostMixChart(result.cashflow,result)+'</section>'+
      '<section class="pig-panel" id="pig-report-cashflow"><h2>Cumulative projected cash movement</h2><p>See how projected sales and spending build up across the project months.</p>'+cumulativeCashflowChart(result.cashflow)+'</section>'+
      '<section class="pig-panel" id="pig-report-feed"><h2>Feed ingredients by month</h2><p>See how monthly ingredient requirements change as each purchased and farm-born batch advances through its age stages.</p>'+monthlyIngredientChart(result.monthlyIngredientUsage)+'</section>'+
      '<section class="pig-panel"><h2>Project results · from farm start to completion</h2><div class="pig-project-metric-grid">'+
      metric("Already spent",money(result.historicalFarmCostUGX),"Historical costs entered in this project")+
      metric("Still needed to finish",money(result.totalInvestmentUGX),result.costComplete?"Forecast costs for remaining production":"Known future costs; missing inputs are listed below")+
      metric("Total project cost",money(result.totalProjectCostUGX),"Already spent plus future requirements")+
      metric("Total sales expected",money(result.totalProjectRevenueUGX),result.revenueComplete?(result.projectedHarvestPigs==null?"Harvest count incomplete":fmt(result.projectedHarvestPigs)+" future pigs projected for sale"):"Selling price or mortality is incomplete")+
      metric("Expected profit / loss",money(result.projectedProfitUGX),"Total expected sales minus total project cost")+
      metric("Production batches",fmt(result.projectedGrowOutBatchCount),fmt(result.currentBatchCount)+" current · "+fmt(result.plannedBatchCount)+" planned purchases")+
      '</div><div class="pig-project-inline-summary"><span>Historical sales entered: <b>'+money(result.historicalFarmRevenueUGX)+'</b></span><span>Future sales: <b>'+money(result.projectedRevenueUGX)+'</b></span><span>Additional funding gap: <b>'+money(result.additionalFundingRequiredUGX)+'</b></span><span>Final batch completion: <b>'+esc(result.projectEndDate)+'</b></span></div>'+
      '<p class="pig-project-note">Historical spending is shown separately from future spending. Batch costs include recorded batch expenses plus remaining projected feed. Purchased external pigs are treated as fattening batches for resale, not as breeding stock. Purchase costs are counted once only.</p></section>'+
      '<section class="pig-panel" id="pig-report-opening"><h2>Opening batch position</h2><p>These are the production batches included at the start of the projection. External purchased batches and internal farm-born batches are distinguished by origin.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Batch</th><th>Stage</th><th>Origin</th><th>Parent / source batch</th><th>Original pigs</th><th>Live now</th><th>Age</th><th>Start / arrival date</th><th>Acquisition cost recorded</th><th>Other historical costs</th><th>Sales already received</th></tr></thead><tbody>'+(openingBatchDetails||'<tr><td colspan="11">No opening batches entered.</td></tr>')+'</tbody></table></div><p class="pig-project-note">Acquisition costs are included only when supported by a recorded amount. Missing historical purchase costs are not estimated and may make reported profit incomplete.</p></section>'+
      '<section class="pig-panel" id="pig-report-breeding-stock"><h2>Live breeding stock and replacement-gilt forecast</h2><p>These live gilts are permanent breeding animals, not sale animals. Entered service dates are used to estimate farrowing and future offspring; they are not confirmation that mating or pregnancy has occurred.</p><p><b>'+fmt(liveGiltGroups.reduce((sum,row)=>sum+Math.max(0,Number(row.count)||0),0))+' live replacement gilts</b> are represented in these groups.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Gilt batch / group</th><th>Live gilts</th><th>Current age</th><th>On farm since</th><th>Expected first service</th><th>Expected farrowing</th><th>Forecast litters</th><th>Expected piglets</th><th>Acquisition cost / gilt</th></tr></thead><tbody>'+(liveGiltRows||'<tr><td colspan="9">No live replacement-gilt records were imported or entered for this project.</td></tr>')+'</tbody></table></div><p class="pig-project-note">A scheduled gilt is forecast from its expected service date plus the gestation Variables curve. Missing dates remain unscheduled; no offspring income is invented.</p></section>'+

      ((payload.mothers||[]).length||(payload.breedingStock||[]).some(row=>row.kind==="gilts")?'<section class="pig-panel" id="pig-report-mothers"><h2>Breeding mothers · permanent farm stock</h2><p>Breeding mothers stay on the farm and are never counted as sale income. Mating dates, confirmation status, expected farrowing, offspring forecasts and mother feed costs are tracked here.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother group</th><th>Mothers</th><th>Reproductive status</th><th>Age</th><th>Expected service</th><th>Last mating</th><th>Next expected farrowing</th><th>Expected litters</th><th>Expected offspring</th><th>Original purchase investment</th><th>Forecast mother feed cost</th><th>Vet &amp; breeding costs</th></tr></thead><tbody>'+(breedingMotherRegisterRows||'<tr><td colspan="12">No breeding mother groups entered.</td></tr>')+'</tbody></table></div><p class="pig-project-note">Expected service dates for replacement gilts are planning assumptions; a service date does not prove mating or pregnancy. "Mating recorded · pregnancy not confirmed" remains an estimate. A mother who is retired, dead or removed from breeding is not assigned sale income.</p><h3>Mother lifecycle schedule</h3><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother group</th><th>Count</th><th>Stage at project start</th><th>Gestation starts</th><th>Age at farrowing</th><th>Farrowing date</th><th>Lactation</th><th>Weaning date</th><th>Age at weaning</th><th>Age at project end</th><th>Next gestation</th></tr></thead><tbody>'+(motherLifecycleRows||'<tr><td colspan="11">No dated mother lifecycle events were forecast.</td></tr>')+'</tbody></table></div></section>':'')+ 
      '<section class="pig-panel" id="pig-report-offspring"><h2>Offspring batches · from farrowing to complete sale</h2><p>Each row is one expected offspring batch. Mothers expected to farrow on the same date are grouped together. The whole batch is forecast to leave the farm on one date, determined by the target selling age. Mortality reduces the pigs and income expected at sale.</p>'+
      ((result.projectedLitters||[]).length?'<p><b>'+fmt((result.projectedLitters||[]).length)+' offspring batches</b> and '+fmt(expectedPigletsBorn)+' expected piglets are included in this forecast.</p>':'<p><b>No offspring batches are projected.</b> '+(((payload.mothers||[]).length||(payload.breedingStock||[]).some(row=>row.kind==="gilts"))?'No dated farrowing events fall within this projection. Check expected gilt service dates, mating dates, pregnancy status, gestation Variables and the planning period.':'No breeding mothers or replacement gilts are included, so the calculator adds no offspring feed costs or offspring sales income.')+'</p>')+
      '<div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother group</th><th>Expected farrowing / entry</th><th>Mothers contributing</th><th>Expected piglets born</th><th>Target sale age</th><th>Expected complete sale date</th><th>Surviving pigs sold</th><th>Price per pig</th><th>Expected sales</th><th>Offspring feed cost</th><th>Mother feed allocated</th><th>Mother vet &amp; breeding cost allocated</th><th>Mother purchase investment allocated</th><th>Fully loaded batch cost</th><th>Expected batch profit</th></tr></thead><tbody>'+(offspringSaleScheduleRows||'<tr><td colspan="15">No offspring batches are scheduled.</td></tr>')+'</tbody></table></div><p class="pig-project-note">Mother feed, veterinary and breeding costs, and the allocated share of breeding-stock purchase investment are shown for each offspring batch to reveal its fully loaded cost. These are cost allocations for batch profitability; the underlying cash expenses are counted only once in the farm-level cashflow.</p></section>'+
      ((originalBatchRows&&originalBatchRows.length)?'<section class="pig-panel" id="pig-report-original-batches"><h2>Original breeding batch performance</h2><p>See how each original group of breeding mothers contributes offspring batches, sales and costs over the project period.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Original mother batch</th><th>Mothers</th><th>Status</th><th>Expected litters</th><th>Expected piglets</th><th>Offspring batches</th><th>Offspring sales</th><th>Mother feed cost</th><th>Vet &amp; breeding cost</th><th>Direct offspring costs</th><th>Combined cost before asset allocation</th><th>Contribution</th></tr></thead><tbody>'+originalBatchRows+'</tbody></table></div></section>':'')+
      '<section class="pig-panel" id="pig-report-external"><h2>External batches · bought for fattening and sale</h2><p>These pigs were brought onto the farm from outside. Each batch is followed through age-stage feeding, mortality, expected sale age and sale value. They are not breeding mothers.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Purchased batch</th><th>Origin</th><th>Original pigs</th><th>Live now / entering</th><th>Expected pigs sold</th><th>Feed required</th><th>Feed cost</th><th>Acquisition cost</th><th>Total batch cost</th><th>Expected sales</th><th>Batch profit / loss</th><th>Expected sale date</th></tr></thead><tbody>'+(externalCohortRows||'<tr><td colspan="12">No external purchased batches are included.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel" id="pig-report-internal"><h2>Existing farm-born batches · offspring and litter history</h2><p>These are live farm-born batches already recorded in Piggery Management. The report displays the recorded litter size and mother linkage where available, then follows surviving piglets through their expected sale.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Internal batch</th><th>Litter reference</th><th>Mother batch</th><th>Biological mother</th><th>Farrowing date</th><th>Total born</th><th>Born alive</th><th>Stillborn</th><th>Mummified</th><th>Original live-born</th><th>Live now</th><th>Current age</th><th>Expected sale date</th><th>Expected pigs sold</th><th>Feed cost</th><th>Total batch cost</th><th>Expected sales</th><th>Expected profit / loss</th></tr></thead><tbody>'+(internalCohortRows||'<tr><td colspan="18">No internal farm-born batches are included.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel" id="pig-report-batch-performance"><h2>Batch performance · arrival to sale</h2><p>All current and planned batches are followed using their age, weekly intake, stage formula, expected mortality and target sale age.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Batch</th><th>Origin / type</th><th>Original pigs</th><th>Live now / entering</th><th>Expected sale</th><th>Feed required</th><th>Remaining feed cost</th><th>Purchase cost</th><th>Direct batch cost</th><th>Expected sales</th><th>Lifetime batch sales</th><th>Direct batch result</th><th>Direct cost / pig sold</th><th>Target date</th></tr></thead><tbody>'+(cohorts||'<tr><td colspan="14">No current or future fattening batches were included.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel" id="pig-report-sales"><h2>Batch sales by date</h2><p>Every sale is tied to its production batch. Completed sales come from Batch Management; planned and expected final sales appear on their forecast dates.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Production batch</th><th>Origin / parent</th><th>Sale date</th><th>Status</th><th>Pigs sold</th><th>Sale price per pig</th><th>Total income</th></tr></thead><tbody>'+(salesReportRows||'<tr><td colspan="7">No sale events were generated. Enter the expected selling price per pig and target sale age.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Grow-out feed expenditure by batch and stage</h2><p>Shows feed quantity by age stage, selected formula, formula cost per kg and resulting stage expenditure for each batch.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Batch</th><th>Stage / weeks</th><th>Formula / diet</th><th>Feed quantity</th><th>Formula cost/kg</th><th>Stage feed cost</th><th>Stage cost / harvested pig</th></tr></thead><tbody>'+(stageRows||'<tr><td colspan="7">No grow-out stage feed was forecast.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Ingredient procurement requirement</h2><p>Calculated using the age-stage diets selected for the production batches in this project.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Ingredient</th><th>Estimated quantity</th><th>Scenario price</th><th>Estimated cost</th></tr></thead><tbody>'+(ingredients||'<tr><td colspan="4">Ingredient requirements are not complete yet.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Formula cost comparison</h2><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Saved formula</th><th>Scenario cost/kg</th><th>Recipe weight</th><th>Price status</th></tr></thead><tbody>'+formulaRows+'</tbody></table></div></section>'+
      '<section class="pig-panel" id="pig-report-labour"><h2>Variable labour plan</h2><p>Staffing is entered by date period, worker count and monthly pay per worker. Pay is prorated by calendar days in each month. Do not enter the same worker twice in overlapping periods.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Work period / activity</th><th>Start date</th><th>End date</th><th>Workers</th><th>Monthly pay per worker</th></tr></thead><tbody>'+((payload.labourPlan||[]).map(row=>'<tr><td>'+esc(row.name||"Staffing period")+'</td><td>'+esc(row.startDate||"Not entered")+'</td><td>'+esc(row.endDate||"Not entered")+'</td><td>'+fmt(row.workers)+'</td><td>'+money(row.monthlyPayPerWorkerUGX)+'</td></tr>').join("")||'<tr><td colspan="5">No staffing periods entered.</td></tr>')+'</tbody></table></div><p class="pig-project-note">Projected labour cost: '+money(result.labourCostUGX)+'. '+(result.labourCostUGX==null?'The schedule must cover the full period through final batch completion.':'')+'</p></section>'+
      '<section class="pig-panel"><h2>Monthly cashflow detail</h2><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Month</th><th>Feed</th><th>Animal purchases</th><th>Labour</th><th>Other operating</th><th>Capital</th><th>Total expenses</th><th>Sales income</th><th>Net cashflow</th></tr></thead><tbody>'+cash+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Monthly ingredient purchasing schedule</h2><p>See how many kilograms of each ingredient are required each month, the price used and the projected cost.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Month</th><th>Ingredient</th><th>Quantity required</th><th>Price / kg</th><th>Estimated cost</th></tr></thead><tbody>'+(monthlyIngredientRows||'<tr><td colspan="5">No monthly ingredient lines are available yet.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Daily feed intake sheet · calculator copy</h2><p>This final schedule is the intake used by this report. Values follow pig age by week. Calculator changes do not update Feed Management Variables.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Animal group / age</th><th>Stage / group</th><th>Animals</th><th>Daily intake per animal</th><th>Total feed per day</th><th>Formula / diet</th><th>Formula cost/kg</th></tr></thead><tbody>'+growthIntakeRows+'</tbody></table></div></section>'+ 
      '<section class="pig-panel"><h2>Information still required</h2>'+(missingInputRows?'<ul class="pig-project-warning-list">'+missingInputRows+'</ul>':'<p class="pig-project-success">No missing project inputs were identified.</p>')+'</section>';
  }

  function addExpense(kind) {
    const isCapital = kind === "capital";
    const list = isCapital ? scenario.capitalCosts : scenario.otherCosts;
    list.push(isCapital ? { name:"", amount:"", date:scenario.settings.startDate } : { name:"", amount:"", frequency:"once" });
    const target = isCapital ? $("#pigProjectCapitalCosts", host) : $("#pigProjectOtherCosts", host);
    if (target) target.innerHTML = expenseRows(list, kind);
    scheduleSave();
    recalculate(false);
  }
  function collectExpenseRows() {
    for (const kind of ["other","capital"]) {
      const isCapital = kind === "capital";
      const list = isCapital ? scenario.capitalCosts : scenario.otherCosts;
      const rows = $$('[data-expense-row="' + kind + '"]', host);
      rows.forEach((row, index) => {
        if (!list[index]) return;
        list[index].name = $('[data-expense-name]', row)?.value || "";
        list[index].amount = $('[data-expense-amount]', row)?.value ?? "";
        if (isCapital) list[index].date = $('[data-expense-date]', row)?.value || scenario.settings.startDate;
        else list[index].frequency = $('[data-expense-frequency]', row)?.value || "once";
      });
    }
  }
  function removeExpense(value) {
    const [kind, rawIndex] = value.split(":");
    const index = Number(rawIndex);
    if (kind === "capital") scenario.capitalCosts.splice(index,1);
    else scenario.otherCosts.splice(index,1);
    const target = kind === "capital" ? $("#pigProjectCapitalCosts",host) : $("#pigProjectOtherCosts",host);
    if (target) target.innerHTML = expenseRows(kind === "capital" ? scenario.capitalCosts : scenario.otherCosts,kind);
    recalculate(false);
  }
  function resetIntakeFromVariables() {
    if (!window.confirm("Replace the calculator's edited intake values with the original Feed Management Variables? This will not change the original list.")) return;
    const fresh=defaultScenario();
    scenario.growOutIntake=fresh.growOutIntake.slice(0,30);
    scenario.breedingDailyIntake={...fresh.breedingDailyIntake};
    scenario.breedingCurves={gestation:fresh.breedingCurves.gestation.slice(),lactation:fresh.breedingCurves.lactation.slice()};
    render();
    saveScenario();
    recalculate(false);
    statusMessage("The calculator's private intake copy has been reloaded from Variables. The original list was not changed.", "success");
  }
  function resetFromVariables() {
    const fresh = defaultScenario();
    if (scenario) {
      fresh.name = scenario.name;
      fresh.settings = { ...fresh.settings, ...scenario.settings };
      fresh.otherCosts = scenario.otherCosts || [];
      fresh.capitalCosts = scenario.capitalCosts || [];
      fresh.plannedBatches = scenario.plannedBatches || [];
      fresh.motherPlans = scenario.motherPlans || {};
      fresh.mothers = scenario.mothers || [];
      fresh.breedingStock = scenario.breedingStock || [];
      fresh.giltServicePlans = { ...(scenario.giltServicePlans || {}) };
      fresh.openingBatches = scenario.openingBatches || [];
      fresh.salesPlan = scenario.salesPlan || [];
      fresh.farmType = scenario.farmType || fresh.farmType;
      fresh.farmEstablishedDate = scenario.farmEstablishedDate || fresh.farmEstablishedDate;
      fresh.priceOverrides = {};
    }
    scenario = fresh;
    render();
    saveScenario();
    statusMessage("The calculator intake and formula selections have been reloaded from Feed Management Variables.", "success");
  }
  function handleInput(event) {
    const target = event.target;
    if (target.matches("[data-gilt-service-plan-field]")) {
      scenario.giltServicePlans=scenario.giltServicePlans||{};
      const key=String(target.dataset.giltServicePlanId||""),field=String(target.dataset.giltServicePlanField||"");
      if(key&&field)scenario.giltServicePlans[key]={...(scenario.giltServicePlans[key]||{}),[field]:target.value};
    } else if (target.matches("[data-project-entry-field], [data-project-sales-field]")) {
      collectProjectEntryRows();
      refreshBreedingGroupCells();
    } else if (target.matches("[data-growout-intake]")) {
      const week = Number(target.dataset.growoutIntake);
      if (week >= 1 && week <= 30) {
        const raw = String(target.value || "").trim();
        scenario.growOutIntake[week - 1] = raw === "" ? "" : Number(raw);
        const grams = $('[data-intake-grams="' + week + '"]', host);
        if (grams) grams.textContent = raw === "" ? "—" : fmt(Number(raw) * 1000) + " g";
      }
    } else if (target.matches("[data-breeding-intake]")) {
      const key=target.dataset.breedingIntake;
      if(BREEDING_GROUPS.some(([groupKey])=>groupKey===key)){
        const raw=String(target.value||"").trim();
        scenario.breedingDailyIntake[key]=raw===""?"":Number(raw);
        const count=number($('[data-group-count="'+key+'"]',host)?.textContent);
        const daily=n(raw)===null?null:Number(raw)*count;
        const formula=formulaById(scenario.breedingGroups[key]?.formulaId);
        const cost=formula?Engine.formulaCost(formulaSnapshot(formula),scenario.priceOverrides).costPerKg:null;
        const dailyCell=$('[data-breeding-daily="'+key+'"]',host),costCell=$('[data-breeding-cost="'+key+'"]',host);
        if(dailyCell)dailyCell.textContent=daily===null?"Not entered":fmt(daily)+" kg/day";
        if(costCell)costCell.textContent=daily===null||cost==null?"Not priced":money(daily*cost);
      }
    } else if (target.matches("[data-breeding-curve]")) {
      const section=String(target.dataset.breedingCurve||"");
      const day=Number(target.dataset.breedingCurveDay);
      if(["gestation","lactation"].includes(section)&&Number.isInteger(day)&&day>=1&&Array.isArray(scenario.breedingCurves?.[section])&&day<=scenario.breedingCurves[section].length){
        const raw=String(target.value||"").trim();
        scenario.breedingCurves[section][day-1]=raw===""?"":Number(raw);
        const grams=$('[data-breeding-curve-grams="'+section+':'+day+'"]',host);
        if(grams)grams.textContent=raw===""?"—":fmt(Number(raw)*1000)+" g";
      }
    } else if (target.matches("[data-planned-batch-row] input, [data-planned-batch-row] select")) {
      collectPlannedBatches();
    } else if (target.matches("[data-price-formula]")) {
      const key = String(target.dataset.priceFormula) + "::" + String(target.dataset.priceIngredient);
      scenario.priceOverrides[key] = target.value === "" ? "" : Number(target.value);
      updateFormulaPriceLines();
    } else if (target.id === "pcSellingBasis") {
      scenario.settings.sellingBasis = target.value;
      updateSaleWeightVisibility();
    } else if (target.matches("[data-labour-row] input")) {
      collectLabourPlan();
    } else if (target.matches("[data-expense-row] input, [data-expense-row] select")) {
      collectExpenseRows();
    } else {
      syncSettingsFromInputs();
    }
    if(target.id==="pcFarmType"){
      refreshFarmSourceAfterFarmTypeChange();
      return;
    }
    if(target.id==="pcBreedingMode"){
      if(target.value==="no"&&scenario.wizardStep==="breeding")scenario.wizardStep="feeding";
      refreshProjectWizard();
    }
    if((target.matches("[data-project-sales-field]")&&/^(motherFormula|offspringFormula|feedFormula):/.test(target.dataset.projectSalesField||""))||target.matches("[data-planned-feed-formula]"))updateFormulaPriceSection();
    refreshBreedingGroupCells();
    scheduleSave();
    recalculate(false);
  }
  function handleChange(event) {
    const target = event.target;
    if (target.matches("[data-gilt-service-plan-field]")) {
      scenario.giltServicePlans=scenario.giltServicePlans||{};
      const key=String(target.dataset.giltServicePlanId||""),field=String(target.dataset.giltServicePlanField||"");
      if(key&&field)scenario.giltServicePlans[key]={...(scenario.giltServicePlans[key]||{}),[field]:target.value};
    } else if (target.matches("[data-project-entry-field], [data-project-sales-field]")) {
      collectProjectEntryRows();
      refreshBreedingGroupCells();
    } else if (target.matches("[data-group-formula]")) {
      scenario.breedingGroups[target.dataset.groupFormula].formulaId = target.value;
      updateFormulaPriceSection();
    } else if (target.matches("[data-breeding-curve]")) {
      const section=String(target.dataset.breedingCurve||"");
      const day=Number(target.dataset.breedingCurveDay);
      if(["gestation","lactation"].includes(section)&&Number.isInteger(day)&&day>=1&&Array.isArray(scenario.breedingCurves?.[section])&&day<=scenario.breedingCurves[section].length){
        const raw=String(target.value||"").trim();
        scenario.breedingCurves[section][day-1]=raw===""?"":Number(raw);
        const grams=$('[data-breeding-curve-grams="'+section+':'+day+'"]',host);
        if(grams)grams.textContent=raw===""?"—":fmt(Number(raw)*1000)+" g";
      }
    } else if (target.matches("[data-planned-batch-row] input, [data-planned-batch-row] select")) {
      collectPlannedBatches();
    } else if (target.matches("[data-labour-row] input")) {
      collectLabourPlan();
    } else if (target.matches("[data-expense-row] input, [data-expense-row] select")) {
      collectExpenseRows();
    } else {
      syncSettingsFromInputs();
    }
    if(target.id==="pcFarmType"){
      refreshFarmSourceAfterFarmTypeChange();
      return;
    }
    if(target.id==="pcBreedingMode"){
      if(target.value==="no"&&scenario.wizardStep==="breeding")scenario.wizardStep="feeding";
      refreshProjectWizard();
    }
    if((target.matches("[data-project-sales-field]")&&/^(motherFormula|offspringFormula|feedFormula):/.test(target.dataset.projectSalesField||""))||target.matches("[data-planned-feed-formula]"))updateFormulaPriceSection();
    refreshBreedingGroupCells();
    scheduleSave();
    recalculate(false);
  }
  async function handleClick(event) {
    const eventTarget=event.target instanceof Element?event.target:event.target?.parentElement;
    if(!host||!eventTarget||!host.contains(eventTarget))return;
    const button=eventTarget.closest("button");
    if(!button)return;
    if(button.hasAttribute("data-wizard-next")){moveProjectWizard(1);return;}
    if(button.hasAttribute("data-wizard-previous")){moveProjectWizard(-1);return;}
    if(button.hasAttribute("data-wizard-go")){goToProjectWizard(button.dataset.wizardGo);return;}
    if (button.hasAttribute("data-project-refresh-mothers")) {
      syncExistingMothersFromFarmRecords(true);
      syncExistingBreedingStockFromFarmRecords(true);
      render();
      statusMessage("Breeding mothers, replacement gilts and boars refreshed from Piggery Management. Imported records remain read-only here.", "success");
    }
    else if(button.hasAttribute("data-project-refresh-breeding-stock")) {
      syncExistingBreedingStockFromFarmRecords(true);
      render();
      statusMessage("Available breeding boars and replacement gilts refreshed from Piggery Management.", "success");
    }
    else if (button.hasAttribute("data-project-refresh-production")) {
      syncExistingProductionBatchesFromFarmRecords(true);
      render();
      statusMessage("Current piglet, weaner, grower and finisher batches refreshed from Piggery Management.", "success");
    }
    else if (button.hasAttribute("data-add-project-entry")) addProjectEntry(button.dataset.addProjectEntry);
    else if (button.hasAttribute("data-remove-project-entry")) removeProjectEntry(button.dataset.removeProjectEntry);
    else if (button.hasAttribute("data-project-calculate")) { collectExpenseRows(); recalculate(true); }
    else if (button.hasAttribute("data-save-project")) await saveCurrentPlan();
    else if (button.hasAttribute("data-refresh-saved-plans")) await loadSavedPlans(true);
    else if (button.hasAttribute("data-load-saved-plan")) openSavedPlan(button.dataset.loadSavedPlan);
    else if (button.hasAttribute("data-project-reset")) resetFromVariables();
    else if (button.hasAttribute("data-project-reload-intake")) resetIntakeFromVariables();
    else if (button.hasAttribute("data-project-print")) {
      recalculate(true);
      if(!reportReadyForPrint(lastResult)){
        statusMessage("The report is not ready to print yet. Check the project start date and planning period, then calculate again.","warning");
        $("#pigProjectReport",host)?.scrollIntoView({behavior:"smooth",block:"start"});
        return;
      }
      if(lastResult?.missingInputs?.length)statusMessage("Printing a provisional report. Missing assumptions and incomplete totals remain visible; no values have been invented.","warning");
      document.body.classList.add("pig-project-printing");
      window.print();
      window.addEventListener("afterprint", () => document.body.classList.remove("pig-project-printing"), { once:true });
    } else if (button.hasAttribute("data-add-labour-period")) addLabourPeriod();
    else if (button.hasAttribute("data-remove-labour-period")) removeLabourPeriod(Number(button.dataset.removeLabourPeriod));
    else if (button.hasAttribute("data-add-expense")) addExpense(button.dataset.addExpense);
    else if (button.hasAttribute("data-remove-expense")) removeExpense(button.dataset.removeExpense);
    else if (button.hasAttribute("data-add-planned-batch")) addPlannedBatch();
    else if (button.hasAttribute("data-remove-planned-batch")) removePlannedBatch(Number(button.dataset.removePlannedBatch));
    else if (button.hasAttribute("data-extend-lactation-week")) {
      if (!Array.isArray(scenario.breedingCurves.lactation)) scenario.breedingCurves.lactation = [];
      scenario.breedingCurves.lactation.push(...Array(7).fill(""));
      const body=$("[data-lactation-curve-body]",host);
      const count=$("[data-lactation-curve-count]",host);
      if(body)body.innerHTML=breedingCurveRows("lactation");
      if(count)count.textContent=String(scenario.breedingCurves.lactation.length);
      saveScenario();
      recalculate(false);
    }
  }
  function renderInto(target) {
    host = target || $("#pigContent");
    ownerId = String(feed()?.state?.ownerId || "");
    if (!Engine || !feed()) {
      host.innerHTML = '<section class="pig-panel"><h2>Project Calculator unavailable</h2><p>Feed Management has not finished loading. Refresh the Piggery page and try again.</p></section>';
      return;
    }
    if (!scenario || loadedOwnerId !== ownerId) {
      if (loadedOwnerId !== ownerId) { savedPlans = []; savedPlansLoaded = false; }
      loadScenario();
    } else {
      const fresh = defaultScenario();
      const fingerprint = JSON.stringify({ growOut:profile().growOut, groups:profile().breeding?.groups, gestationFormula:profile().breeding?.gestation?.formulaId, lactationFormula:profile().breeding?.lactation?.formulaId, formulas:formulaList().map(item => item.id) });
      if (fingerprint !== sourceFingerprint) {
        scenario.stages = fresh.stages;
        scenario.formulaSelections = fresh.formulaSelections;
        scenario.breedingGroups = fresh.breedingGroups;
        sourceFingerprint = fingerprint;
        scheduleSave();
      }
    }

    syncExistingProductionBatchesFromFarmRecords();
    syncExistingMothersFromFarmRecords();
    syncExistingBreedingStockFromFarmRecords();
    if(portfolioHistoryOwner!==ownerId)refreshPortfolioHistory(false);
    if(boundHost!==host){
      if(boundHost){
        boundHost.removeEventListener("input",handleInput);
        boundHost.removeEventListener("change",handleChange);
      }
      host.addEventListener("input",handleInput);
      host.addEventListener("change",handleChange);
      boundHost=host;
    }
    if(!clickHandlerBound){
      document.addEventListener("click",handleClick,true);
      clickHandlerBound=true;
    }
    render();
  }
  window.FratelPiggeryProjectCalculator = Object.freeze({
    render:renderInto,
    refresh() { recalculate(false); },
    calculate() { return lastResult; }
  });
})();
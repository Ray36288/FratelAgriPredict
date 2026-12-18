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
  const ACTIVE = new Set(["piglets", "weaners", "growers", "finishers"]);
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
  let host = null, batches = [], ownerId = "", scenario = null, sourceFingerprint = "", lastResult = null, lastPayload = null;
  let bound = false, saveTimer = null, loadedOwnerId = "", savedPlans = [], savedPlansLoaded = false, savedPlansLoading = false;

  function feed() { return window.PiggeryFeed; }
  function farmEngine() { return window.FratelPiggeryEngine; }
  function activeBatches() { return batches.filter(batch => !["closed", "completed"].includes(batch.status || "active")); }
  function getLive(batch) { return farmEngine()?.currentCount(batch) ?? Math.max(0, number(batch.initialBirds)); }
  function currentAgeWeeks(batch) { return farmEngine()?.batchAgeWeeks(batch, today()) ?? null; }
  function scenarioKey() { return ownerId ? "fratel_piggery_project_scenario_v1:" + ownerId : ""; }
  function formulaList() {
    const current = (feed()?.state?.formulas || []).filter(formula => formula.status === "active");
    const ids = new Set(current.map(formula => String(formula.id)));
    const saved = (scenario?.savedFormulaSnapshots || []).filter(formula => formula?.id && !ids.has(String(formula.id)));
    return current.concat(saved.map(formula => ({ ...formula, status:"active" })));
  }
  function profile() { return feed()?.getFeedingProfile?.() || {}; }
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
  function ageWeeksFromDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
    const birth = Date.parse(String(value) + "T00:00:00Z");
    const todayMs = Date.parse(today() + "T00:00:00Z");
    if (!Number.isFinite(birth) || birth > todayMs) return null;
    return (todayMs - birth) / 86400000 / 7;
  }
  function ageWeeksForAnimal(animal, batch) {
    const fromBirth = ageWeeksFromDate(animal?.birthDate);
    if (fromBirth !== null) return fromBirth;
    if (animal && animal.initialAgeWeeks !== null && animal.initialAgeWeeks !== undefined && animal.initialAgeWeeks !== "") {
      const initialAge = n(animal.initialAgeWeeks);
      if (initialAge !== null && initialAge >= 0) {
        const recordedOn = animal.ageRecordedOn || animal.placementDate || batch?.placementDate;
        const elapsed = ageWeeksFromDate(recordedOn);
        if (elapsed !== null) return Math.max(0, initialAge + elapsed);
        return initialAge;
      }
    }
    return currentAgeWeeks(batch);
  }
  function calculateBreedingAgeDistribution(list) {
    const groups = Object.fromEntries(BREEDING_GROUPS.map(([key]) => [key, new Map()]));
    const add = (key, ageWeeks, count = 1) => {
      if (!count || !groups[key]) return;
      const parsed = ageWeeks === null || ageWeeks === undefined || ageWeeks === "" ? null : n(ageWeeks);
      const week = parsed === null || parsed < 0 ? null : Math.floor(parsed) + 1;
      const mapKey = week === null ? "unknown" : String(week);
      const row = groups[key].get(mapKey) || { week, count:0 };
      row.count += count;
      groups[key].set(mapKey, row);
    };
    for (const batch of list || []) {
      const heads = getLive(batch);
      if (heads <= 0) continue;
      if (batch.kind === "boars") {
        const animals = Array.isArray(batch.boars) ? batch.boars.slice(0, heads) : [];
        animals.forEach(animal => add("boars", ageWeeksForAnimal(animal, batch)));
        if (heads > animals.length) add("boars", currentAgeWeeks(batch), heads - animals.length);
      } else if (batch.kind === "gilts") {
        add("gilts", currentAgeWeeks(batch), heads);
      } else if (batch.kind === "mothers") {
        const sows = Array.isArray(batch.sows) ? batch.sows.slice(0, heads) : [];
        sows.forEach(sow => {
          const status = String(sow.status || "").toLowerCase();
          const key = status === "pregnant" ? "pregnantSows" :
            status === "lactating" ? "lactatingSows" :
            status === "dry" ? "drySows" :
            ["open", "served", "uncertain"].includes(status) ? "openSows" : "unclassifiedSows";
          add(key, ageWeeksForAnimal(sow, batch));
        });
        if (heads > sows.length) add("unclassifiedSows", currentAgeWeeks(batch), heads - sows.length);
      }
    }
    return Object.fromEntries(Object.entries(groups).map(([key, values]) => [key, [...values.values()].sort((a,b) => (a.week ?? 999) - (b.week ?? 999))]));
  }
  function calculateBreedingCounts(list) {
    const counts = { boars:0, gilts:0, openSows:0, pregnantSows:0, lactatingSows:0, drySows:0, unclassifiedSows:0 };
    for (const batch of list) {
      if (batch.kind === "boars") counts.boars += getLive(batch);
      if (batch.kind === "gilts") counts.gilts += getLive(batch);
      if (batch.kind !== "mothers") continue;
      const heads = getLive(batch);
      const sows = Array.isArray(batch.sows) ? batch.sows : [];
      for (const sow of sows.slice(0, heads)) {
        const status = String(sow.status || "").toLowerCase();
        if (status === "pregnant") counts.pregnantSows++;
        else if (status === "lactating") counts.lactatingSows++;
        else if (status === "dry") counts.drySows++;
        else if (["open", "served", "uncertain"].includes(status)) counts.openSows++;
        else counts.unclassifiedSows++;
      }
      counts.unclassifiedSows += Math.max(0, heads - Math.min(heads, sows.length));
    }
    return counts;
  }
  function defaultScenario() {
    const saved=profile(),grow=saved.growOut||{};
    const stages=Array.isArray(grow.stages)&&grow.stages.length
      ?grow.stages.map(item=>({id:String(item.id),name:String(item.name),startWeek:Number(item.startWeek),endWeek:Number(item.endWeek),formulaId:String(item.formulaId||"")}))
      :STAGE_DEFAULTS.map(item=>({...item,formulaId:""}));
    const groups=saved.breeding?.groups||{},gestation=saved.breeding?.gestation||{},lactation=saved.breeding?.lactation||{};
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
      farmEstablishedDate:(batches.map(batch=>String(batch.placementDate||"")).filter(Boolean).sort()[0]||today()),
      motherPlans:{},
      plannedBatches:[],
      settings:{
        startDate:today(),periodValue:"24",periodUnit:"months",targetWeeks:"30",
        mortalityPercent:"",newPigsPerBatch:"",firstBatchDate:today(),batchIntervalWeeks:"",
        purchasePricePerPig:"",sellingBasis:"per_pig",sellingPrice:"",saleWeightKg:"",
        littersPerSowPerYear:"",pigletsPerLitter:"",cashAvailableUGX:""
      },
      growOutIntake:Array.from({length:30},(_,index)=>{
        const value=grow.dailyIntakeKgPerHead?.[index];return value==null||value===""?"":Number(value);
      }),
      stages,breedingGroups,breedingDailyIntake,priceOverrides:{},otherCosts:[],capitalCosts:[],savedFormulaSnapshots:[],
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
        settings:{ ...fresh.settings, ...(saved.scenario.settings || {}) },
        growOutIntake:Array.isArray(saved.scenario.growOutIntake)
          ? Array.from({ length:30 }, (_, index) => {
              const value = saved.scenario.growOutIntake[index];
              return value == null || value === "" ? "" : Number(value);
            })
          : fresh.growOutIntake,
        stages:fresh.stages,
        breedingGroups:fresh.breedingGroups,
        breedingDailyIntake:{ ...fresh.breedingDailyIntake, ...(saved.scenario.breedingDailyIntake || {}) },
        priceOverrides:{ ...(saved.scenario.priceOverrides || {}) },
        savedFormulaSnapshots:Array.isArray(saved.scenario.savedFormulaSnapshots) ? saved.scenario.savedFormulaSnapshots : [],
        formulaSelections:fresh.formulaSelections,
        otherCosts:Array.isArray(saved.scenario.otherCosts) ? saved.scenario.otherCosts : [],
        capitalCosts:Array.isArray(saved.scenario.capitalCosts) ? saved.scenario.capitalCosts : [],
        farmType:saved.scenario.farmType||fresh.farmType,
        farmEstablishedDate:saved.scenario.farmEstablishedDate||fresh.farmEstablishedDate,
        motherPlans:{...(saved.scenario.motherPlans||{})},
        plannedBatches:Array.isArray(saved.scenario.plannedBatches)?saved.scenario.plannedBatches.map(row=>({...row})):[],
      };
    } catch (_) { scenario = fresh; }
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
  function batchHistory(batch) {
    const engine=farmEngine(),records=Array.isArray(batch.records)?batch.records:[];
    return {
      historicalCostUGX:engine?.batchCosts(batch)||0,
      historicalRevenueUGX:engine?.batchRevenue(batch)||0,
      historicalSoldCount:records.filter(row=>row.type==="sale").reduce((sum,row)=>sum+number(row.quantity),0),
      historicalPurchaseCostUGX:records.filter(row=>row.type==="purchase").reduce((sum,row)=>sum+number(row.amount??row.cost??row.totalCost),0)
    };
  }
  function currentGrowOutBatches() {
    const engine=farmEngine();
    return activeBatches().filter(batch => ACTIVE.has(batch.kind)).map(batch => {
      const ancestry=engine?.lineage?.(batch,batches)||[];
      const parent=ancestry.length>1?ancestry[ancestry.length-2]:null;
      const motherTag=String(batch.motherSowTag||"");
      const source=batch.sourceBatchName?"Transferred from "+batch.sourceBatchName:
        batch.sourceBatchId?"Transferred from "+String(parent?.name||"another batch"):
        motherTag?"Farm-born litter":"Existing farm batch";
      return {
        id:String(batch.id), name:String(batch.name || "Unnamed batch"), kind:batch.kind,
        liveCount:getLive(batch), originalCount:number(batch.initialBirds), ageWeeks:currentAgeWeeks(batch),
        placementDate:String(batch.placementDate||""), source,
        motherSowId:String(batch.motherSowId||batch.sowId||""),
        motherSowTag:motherTag,
        litterDate:String(batch.farrowingDate||batch.litterDate||batch.placementDate||""),
        sourceBatchId:String(batch.sourceBatchId||batch.motherBatchId||""),
        sourceBatchName:String(batch.sourceBatchName||parent?.name||""),
        lineage:ancestry,
        ...batchHistory(batch)
      };
    }).filter(batch => batch.liveCount > 0);
  }
  function recordedCosts() {
    const engine=farmEngine();
    return batches.reduce((sum,batch)=>sum+(engine?.batchCosts(batch)||0),0);
  }
  function recordedRevenue() {
    const engine=farmEngine();
    return batches.reduce((sum,batch)=>sum+(engine?.batchRevenue(batch)||0),0);
  }
  function farmPositionRows() {
    return batches.map(batch=>{
      const live=getLive(batch),age=currentAgeWeeks(batch),history=batchHistory(batch);
      const status=String(batch.status||"active");
      return '<tr><td><b>'+esc(batch.name||"Unnamed batch")+'</b><small>'+esc(batch.sourceBatchName?"From "+batch.sourceBatchName:batch.motherSowTag?"Mother "+batch.motherSowTag:"")+'</small></td>'+
        '<td>'+esc(batch.kind)+'</td><td>'+fmt(batch.initialBirds)+'</td><td>'+fmt(live)+'</td>'+
        '<td>'+(age==null?"Not recorded":fmt(age)+" weeks")+'</td><td>'+esc(batch.placementDate||"Not recorded")+'</td>'+
        '<td>'+esc(status)+'</td><td>'+money(history.historicalCostUGX)+'</td><td>'+money(history.historicalRevenueUGX)+'</td></tr>';
    }).join("");
  }
  function motherScheduleRows() {
    const rows=[];
    activeBatches().filter(batch=>batch.kind==="mothers").forEach(batch=>{
      (Array.isArray(batch.sows)?batch.sows:[]).slice(0,getLive(batch)).forEach(sow=>{
        const status=String(sow.status||"unclassified").toLowerCase();
        const plan=scenario.motherPlans[String(sow.id)]||{};
        let inferred=String(sow.expectedFarrowingDate||"");
        if(!inferred&&["pregnant","served"].includes(status)&&sow.lastMatingDate){
          try{inferred=Engine.addDays(sow.lastMatingDate,114);}catch(_error){}
        }
        const nextDate=plan.nextFarrowingDate!==undefined?plan.nextFarrowingDate:inferred;
        const piglets=plan.pigletsPerLitter!==undefined?plan.pigletsPerLitter:scenario.settings.pigletsPerLitter;
        rows.push('<tr><td><b>'+esc(sow.tag||sow.name||"Sow")+'</b><small>'+esc(batch.name)+'</small></td>'+
          '<td>'+esc(status)+'</td><td><input type="date" data-mother-farrow-date="'+esc(sow.id)+'" value="'+esc(nextDate)+'" aria-label="Next expected farrowing date for '+esc(sow.tag)+'"></td>'+
          '<td><input type="number" min="1" step="1" data-mother-litter-size="'+esc(sow.id)+'" value="'+esc(piglets)+'" aria-label="Expected live-born piglets from '+esc(sow.tag)+'"></td></tr>');
      });
    });
    return rows.join("");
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
      '<label class="pig-form-field"><span>Purchase cost per pig (UGX)</span><input type="number" min="0" step="any" data-planned-cost value="'+esc(row.unitCostUGX??"")+'" placeholder="Supplier price"></label>'+
      '<button type="button" class="pig-project-remove" data-remove-planned-batch="'+index+'">Remove batch</button></div>'
    ).join("");
  }
  function collectPlannedBatches() {
    if(!host)return;
    const rows=$$("[data-planned-batch-row]",host);
    scenario.plannedBatches=rows.map(row=>({
      name:row.querySelector("[data-planned-name]")?.value.trim()||"",
      kind:row.querySelector("[data-planned-kind]")?.value||"weaners",
      date:row.querySelector("[data-planned-date]")?.value||"",
      quantity:row.querySelector("[data-planned-quantity]")?.value||"",
      ageWeeks:row.querySelector("[data-planned-age]")?.value??"",
      unitCostUGX:row.querySelector("[data-planned-cost]")?.value??""
    }));
  }
  function addPlannedBatch() {
    collectPlannedBatches();
    scenario.plannedBatches.push({name:"",kind:"weaners",date:scenario.settings.startDate,quantity:"",ageWeeks:"",unitCostUGX:""});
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
  function syncSettingsFromInputs() {
    if (!scenario || !host) return;
    const settings = scenario.settings;
    const pairs = [
      ["pcPlanName", "name", scenario],
      ["pcFarmType", "farmType", scenario],
      ["pcFarmEstablishedDate", "farmEstablishedDate", scenario],
      ["pcStartDate", "startDate", settings], ["pcPeriodValue", "periodValue", settings],
      ["pcPeriodUnit", "periodUnit", settings], ["pcTargetWeeks", "targetWeeks", settings],
      ["pcMortality", "mortalityPercent", settings], ["pcNewPigs", "newPigsPerBatch", settings],
      ["pcFirstBatchDate", "firstBatchDate", settings], ["pcBatchInterval", "batchIntervalWeeks", settings],
      ["pcPurchasePrice", "purchasePricePerPig", settings], ["pcSellingBasis", "sellingBasis", settings],
      ["pcSellingPrice", "sellingPrice", settings], ["pcSaleWeight", "saleWeightKg", settings],
      ["pcLittersPerSowYear", "littersPerSowPerYear", settings],
      ["pcPigletsPerLitter", "pigletsPerLitter", settings],
      ["pcCashAvailable", "cashAvailableUGX", settings]
    ];
    pairs.forEach(([id, key, object]) => {
      const el = $("#" + id, host);
      if (el) object[key] = el.value;
    });
  }
  function metric(label, value, note) {
    return '<article class="pig-project-metric"><small>' + esc(label) + '</small><strong>' + esc(value) + '</strong><span>' + esc(note || "") + '</span></article>';
  }
  function statusMessage(text, kind = "") {
    const status = $("#pigProjectStatus", host);
    if (status) { status.textContent = text; status.dataset.kind = kind; }
  }
  function formulaPriceRows() {
    const usedIds = new Set([
      ...scenario.stages.map(stage => scenario.formulaSelections["stage:" + stage.id] || stage.formulaId).filter(Boolean),
      ...Object.values(scenario.breedingGroups).map(group => group.formulaId).filter(Boolean)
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
    const counts=calculateBreedingCounts(activeBatches());
    return BREEDING_GROUPS.map(([key,label])=>{
      const row=scenario.breedingGroups[key]||(scenario.breedingGroups[key]={formulaId:""});
      const intake=n(scenario.breedingDailyIntake?.[key]);
      const dailyFeed=intake===null?null:intake*counts[key];
      const formula=formulaById(row.formulaId);
      const detail=formula?Engine.formulaCost(formulaSnapshot(formula),scenario.priceOverrides):null;
      const dailyCost=dailyFeed===null||detail?.costPerKg==null?null:dailyFeed*detail.costPerKg;
      return '<tr><td><b>'+esc(label)+'</b></td><td data-group-count="'+key+'">'+fmt(counts[key])+'</td>'+
        '<td><input type="number" min="0.001" step="0.001" inputmode="decimal" data-breeding-intake="'+key+'" value="'+(intake===null?"":esc(intake))+'" aria-label="'+esc(label)+' daily feed intake per animal in kg"></td>'+
        '<td data-breeding-daily="'+key+'">'+(dailyFeed===null?"Not entered":fmt(dailyFeed)+' kg/day')+'</td>'+
        '<td><select data-group-formula="'+key+'" aria-label="'+esc(label)+' feed formula">'+formulaOptions(row.formulaId)+'</select></td>'+
        '<td>'+(detail?.costPerKg==null?"Not priced":money(detail.costPerKg)+'/kg')+'</td>'+
        '<td data-breeding-cost="'+key+'">'+money(dailyCost)+'</td></tr>';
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
      otherCosts:Array.isArray(payload.otherCosts) ? payload.otherCosts : [],
      capitalCosts:Array.isArray(payload.capitalCosts) ? payload.capitalCosts : [],
      savedFormulaSnapshots:Array.isArray(payload.formulas) ? payload.formulas : []
    };
    render();
    statusMessage("Loaded saved plan. Current farm counts still come from live farm records.", "success");
    scheduleSave();
  }
  function render() {
    if (!host || !scenario) return;
    const batchesNow=currentGrowOutBatches();
    const counts=calculateBreedingCounts(activeBatches());
    const breedingTotal=Object.values(counts).reduce((sum,value)=>sum+value,0);
    const liveAnimals=activeBatches().reduce((sum,batch)=>sum+getLive(batch),0);
    const farmTypeOptions=[["new","Starting a new farm"],["operating","Farm already operating"],["expansion","Expanding an existing farm"]];
    host.innerHTML='<div id="pigProjectCalculatorRoot">'+
      '<div class="pig-section-heading"><div><span class="pig-eyebrow">PIGGERY · FARM-TO-COMPLETION PLANNING</span><h1>Project Calculator</h1><p>Describe how this farm starts. The calculator follows its animals, litters, batches, costs and sales through completion.</p></div><div class="pig-project-actions"><button type="button" class="pig-btn pig-btn-outline" data-project-reset>Reload farm Variables</button><button type="button" class="pig-btn pig-btn-outline" data-project-print>Print / PDF</button><button type="button" class="pig-btn pig-btn-primary" data-save-project>Save plan to farm account</button></div></div>'+
      '<p id="pigProjectSaveStatus" class="pig-project-save-status" role="status" aria-live="polite">Scenario is ready. Changes are saved on this device.</p>'+
      '<section class="pig-panel"><div class="pig-project-heading-row"><div><h2>Saved project plans</h2><p>Open a previous plan to continue or compare it with the current farm records.</p></div><button type="button" class="pig-btn pig-btn-outline" data-refresh-saved-plans>Refresh saved plans</button></div><div id="pigProjectSavedPlans"><p class="pig-project-empty">Loading saved plans…</p></div></section>'+
      '<section class="pig-panel"><h2>1. How this farm starts</h2><p>Tell the calculator whether this is a new farm, an operating farm or an expansion. Existing animals and their batch histories are read from Piggery records.</p><div class="pig-project-grid">'+
      '<label class="pig-form-field"><span>Farm situation</span><select id="pcFarmType">'+farmTypeOptions.map(x=>'<option value="'+x[0]+'" '+(scenario.farmType===x[0]?"selected":"")+'>'+x[1]+'</option>').join("")+'</select></label>'+
      '<label class="pig-form-field"><span>Farm operating start date</span><input id="pcFarmEstablishedDate" type="date" value="'+esc(scenario.farmEstablishedDate||"")+'"></label>'+
      '<label class="pig-form-field pig-form-full"><span>Project / plan name</span><input id="pcPlanName" type="text" value="'+esc(scenario.name)+'"></label>'+
      '<label class="pig-form-field"><span>Projection starts on</span><input id="pcStartDate" type="date" value="'+esc(scenario.settings.startDate)+'" required></label>'+
      '<label class="pig-form-field"><span>How far ahead should we calculate?</span><div class="pig-project-inline-input"><input id="pcPeriodValue" type="number" min="1" step="1" value="'+esc(scenario.settings.periodValue)+'"><select id="pcPeriodUnit"><option value="days" '+(scenario.settings.periodUnit==="days"?"selected":"") +'>Days</option><option value="months" '+(scenario.settings.periodUnit==="months"?"selected":"") +'>Months</option><option value="years" '+(scenario.settings.periodUnit==="years"?"selected":"") +'>Years</option></select></div></label>'+
      '<label class="pig-form-field"><span>Target sale age</span><select id="pcTargetWeeks">'+Array.from({length:30},(_,i)=>'<option value="'+(i+1)+'" '+(Number(scenario.settings.targetWeeks)===(i+1)?"selected":"")+'>'+(i+1)+' weeks</option>').join("")+'</select></label>'+
      '<label class="pig-form-field"><span>Expected mortality from now to sale (%)</span><input id="pcMortality" type="number" min="0" max="100" step="0.1" value="'+esc(scenario.settings.mortalityPercent)+'" placeholder="Enter your farm estimate"></label>'+
      '<label class="pig-form-field"><span>Litters per sow per year</span><select id="pcLittersPerSowYear"><option value="" '+(!scenario.settings.littersPerSowPerYear?"selected":"") +'>Select annual rate</option><option value="2.2" '+(scenario.settings.littersPerSowPerYear==="2.2"?"selected":"") +'>2.2 litters</option><option value="2.3" '+(scenario.settings.littersPerSowPerYear==="2.3"?"selected":"") +'>2.3 litters</option><option value="2.5" '+(scenario.settings.littersPerSowPerYear==="2.5"?"selected":"") +'>2.5 litters</option></select></label>'+
      '<label class="pig-form-field"><span>Farm average live-born piglets per litter (optional)</span><input id="pcPigletsPerLitter" type="number" min="1" step="1" value="'+esc(scenario.settings.pigletsPerLitter)+'" placeholder="Leave blank to enter each sow below"></label>'+
      '<label class="pig-form-field"><span>Cash available for this project (UGX)</span><input id="pcCashAvailable" type="number" min="0" step="any" value="'+esc(scenario.settings.cashAvailableUGX)+'" placeholder="Leave blank if not known"></label>'+
      '</div><p class="pig-project-note">The farm operating date records when the business began. The projection start date is when the forward-looking budget begins. Past spending and sales come from saved farm records; they are not estimated again.</p></section>'+
      '<section class="pig-panel"><h2>2. What is already on the farm?</h2><p>These are the saved farm batches at the start of the forecast. Opening counts, live counts, ages, dates and recorded costs are read from your Piggery records.</p>'+
      '<div class="pig-project-stock-grid">'+metric("Animals currently on farm",fmt(liveAnimals),"All active animal groups")+
      metric("Existing production batches",fmt(activeBatches().length),"Breeding and grow-out groups")+
      metric("Breeding stock",fmt(breedingTotal),"Sows, boars, gilts and unclassified mothers")+
      metric("Recorded farm spending",money(recordedCosts()),"Actual costs saved in batch records")+
      metric("Recorded farm sales",money(recordedRevenue()),"Actual sales saved in batch records")+'</div>'+
      '<div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Batch / group</th><th>Type</th><th>Opening animals</th><th>Live now</th><th>Age now</th><th>Started</th><th>Status</th><th>Recorded costs</th><th>Recorded sales</th></tr></thead><tbody>'+
      (farmPositionRows()||'<tr><td colspan="9">No farm batches found. For an operating farm, first enter its existing breeding and grow-out groups in Piggery.</td></tr>')+
      '</tbody></table></div><p class="pig-project-note">Completed and closed batches remain in this history table. Only live batches are carried forward into future feed forecasts. If a batch has no recorded age, date or cost, the calculator identifies the gap rather than guessing.</p></section>'+
      '<section class="pig-panel"><div class="pig-project-heading-row"><div><h2>3. Daily feed intake · calculator copy</h2><p>Copied from Feed Management → Variables. Edits here apply only to this project and do not change the original intake list.</p></div><button type="button" class="pig-btn pig-btn-outline" data-project-reload-intake>Reload intake from Variables</button></div><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Age</th><th>Feed stage</th><th>Daily intake (kg/pig)</th><th>Equivalent (g/pig/day)</th></tr></thead><tbody>'+intakeRows()+'</tbody></table></div><p class="pig-project-note">Blank weeks stay blank. Missing intake is shown in the results; it is never filled with an assumed value.</p></section>'+
      '<section class="pig-panel"><h2>4. Feed formulas by stage</h2><p>Stage ranges and saved formulas come from Piggery Variables. The calculator uses a private price copy for project testing.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Grow-out stage</th><th>Age range</th><th>Saved formula</th></tr></thead><tbody>'+stageRows()+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>5. Breeding herd and expected litters</h2><p>Breeding mothers are the source of farm-produced batches. Each sow keeps her own next-farrowing date and litter size. A sow without a recorded or entered date is not assigned a guessed litter date.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother group</th><th>Live animals</th><th>Daily intake (kg/animal)</th><th>Feed/day</th><th>Formula</th><th>Cost/kg</th><th>Feed cost/day</th></tr></thead><tbody>'+breedingRows()+'</tbody></table></div>'+
      '<h3>Next expected litter from each sow</h3><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother / batch</th><th>Current status</th><th>Next expected farrowing</th><th>Expected live-born piglets</th></tr></thead><tbody>'+(motherScheduleRows()||'<tr><td colspan="4">No individual sow profiles are registered. Register the mothers in Breeding Stock to schedule their litters.</td></tr>')+'</tbody></table></div>'+
      '<p class="pig-project-note">For pregnant or served sows, a date is filled from the recorded mating date or expected farrowing date where available. You can correct it using the farm plan. Future litters become separate projected piglet batches; later cycles are spaced using the reproduction rate selected above.</p></section>'+
      '<section class="pig-panel"><h2>6. Ingredient price testing</h2><p>Change a price here to test this project only. The saved ingredient catalogue and feed formulas are not changed.</p><div id="pigProjectFormulaPrices">'+formulaPriceRows()+'</div><p id="pigProjectPriceStatus" class="pig-project-note" aria-live="polite">Only formulas selected above are shown here.</p></section>'+
      '<section class="pig-panel"><h2>7. New batches to purchase during this project</h2><p>Add each planned purchase separately. Enter its actual expected arrival date, number of pigs, age on arrival and quoted cost. The calculator will not invent a repeating batch interval.</p><div id="pigProjectPlannedBatches">'+plannedBatchRows()+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-planned-batch>＋ Add a planned purchase batch</button>'+
      '<div class="pig-project-grid"><label class="pig-form-field"><span>Selling price basis</span><select id="pcSellingBasis"><option value="per_pig" '+(scenario.settings.sellingBasis==="per_pig"?"selected":"") +'>Per pig</option><option value="per_kg" '+(scenario.settings.sellingBasis==="per_kg"?"selected":"") +'>Per kilogram</option></select></label><label class="pig-form-field"><span>Expected selling price (UGX)</span><input id="pcSellingPrice" type="number" min="0" step="any" value="'+esc(scenario.settings.sellingPrice)+'" placeholder="Optional until revenue forecast"></label><label class="pig-form-field" id="pcSaleWeightWrap"><span>Expected sale weight per pig (kg)</span><input id="pcSaleWeight" type="number" min="0.001" step="0.01" value="'+esc(scenario.settings.saleWeightKg)+'" placeholder="Required for price per kg"></label></div></section>'+
      '<section class="pig-panel"><h2>8. Other operating costs</h2><p>Add labour, veterinary care, water, transport and other future costs. Monthly costs repeat throughout the forecast period.</p><div id="pigProjectOtherCosts">'+expenseRows(scenario.otherCosts,"other")+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-expense="other">＋ Add operating cost</button></section>'+
      '<section class="pig-panel"><h2>9. Capital expenditure</h2><p>Add future buildings, pens, equipment and other one-off purchases. Do not enter costs already recorded in the farm history.</p><div id="pigProjectCapitalCosts">'+expenseRows(scenario.capitalCosts,"capital")+'</div><button type="button" class="pig-btn pig-btn-outline" data-add-expense="capital">＋ Add capital item</button></section>'+
      '<section class="pig-panel"><div class="pig-project-heading-row"><div><h2>10. Project results · from farm start to completion</h2><p>One summary of what the farm has already spent, what it still needs, and what it expects to earn when its batches finish.</p></div><button type="button" class="pig-btn pig-btn-primary" data-project-calculate>Calculate project results</button></div><div id="pigProjectLiveSummary"><p class="pig-project-empty">Enter the known farm and batch information to calculate the project.</p></div><p id="pigProjectStatus" class="pig-project-status" role="status" aria-live="polite"></p></section>'+
      '<div id="pigProjectReport" hidden></div></div>';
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
    syncSettingsFromInputs();
    scenario.stages.forEach(stage => {
      const select = $('[data-stage-formula="' + stage.id + '"]', host);
      scenario.formulaSelections["stage:" + stage.id] = select ? select.value : (scenario.formulaSelections["stage:" + stage.id] || stage.formulaId || "");
    });
    BREEDING_GROUPS.forEach(([key]) => {
      const formula = $('[data-group-formula="' + key + '"]', host);
      if (formula) scenario.breedingGroups[key].formulaId = formula.value;
    });
    const currentBatches = currentGrowOutBatches();
    const breedingCounts = calculateBreedingCounts(activeBatches());
    const ageDistribution = calculateBreedingAgeDistribution(activeBatches());
    const groups = BREEDING_GROUPS.map(([key, label]) => ({
      key, label, count:breedingCounts[key],
      ageDistribution:ageDistribution[key] || [],
      formulaId:scenario.breedingGroups[key]?.formulaId || ""
    }));
    collectPlannedBatches();
    const motherRecords = activeBatches().filter(batch => batch.kind === "mothers").flatMap(batch =>
      (Array.isArray(batch.sows) ? batch.sows : []).slice(0, getLive(batch)).map(sow => {
        const status=String(sow.status||"unclassified").toLowerCase();
        const plan=scenario.motherPlans[String(sow.id)]||{};
        let inferred=String(sow.expectedFarrowingDate||"");
        if(!inferred&&["pregnant","served"].includes(status)&&sow.lastMatingDate){
          try{inferred=Engine.addDays(sow.lastMatingDate,114);}catch(_error){}
        }
        return {
          id:String(sow.id||""),tag:String(sow.tag||sow.name||"Sow ID not recorded"),
          batchName:String(batch.name||"Mother batch"),status,
          includedInForecast:["open","served","uncertain","pregnant","lactating","dry"].includes(status),
          lastMatingDate:String(sow.lastMatingDate||""),
          lastFarrowingDate:String(sow.lastFarrowingDate||""),
          nextFarrowingDate:plan.nextFarrowingDate!==undefined?String(plan.nextFarrowingDate||""):inferred,
          expectedPigletsPerLitter:plan.pigletsPerLitter!==undefined?plan.pigletsPerLitter:scenario.settings.pigletsPerLitter
        };
      })
    );
    const currentFormulas = formulaList().map(formulaSnapshot);
    const formulaSelections = { ...scenario.formulaSelections };
    BREEDING_GROUPS.forEach(([key]) => { formulaSelections["group:" + key] = scenario.breedingGroups[key]?.formulaId || ""; });
    return {
      settings: { ...scenario.settings, planName:scenario.name },
      farmType:scenario.farmType,farmEstablishedDate:scenario.farmEstablishedDate,
      formulas:currentFormulas,
      formulaSelections, priceOverrides:{ ...scenario.priceOverrides },
      stages:scenario.stages.map(stage => ({ ...stage })),
      growOutIntake:scenario.growOutIntake.slice(0,30),
      currentBatches, breedingGroups:groups, motherRecords,
      plannedBatches:scenario.plannedBatches.map(row=>({...row})),
      historicalFarmCostUGX:recordedCosts(),historicalFarmRevenueUGX:recordedRevenue(),
      breedingDailyIntake:{ ...scenario.breedingDailyIntake },
      otherCosts:scenario.otherCosts.map(item => ({ ...item })),
      capitalCosts:scenario.capitalCosts.map(item => ({ ...item }))
    };
  }
  function recalculate(showReport = false) {
    if (!host || !scenario || !Engine) return;
    lastResult = null;
    lastPayload = null;
    try {
      const payload = buildPayload();
      const result = Engine.calculateProject(payload);
      lastPayload = payload;
      lastResult = result;
      const total = result.totalInvestmentUGX;
      const known = result.knownInvestmentUGX;
      const complete = result.costComplete;
      const summary = $("#pigProjectLiveSummary", host);
      if (summary) {
        summary.innerHTML = '<div class="pig-project-metric-grid">' +
          metric("Money already spent",money(result.historicalFarmCostUGX),"From recorded farm expenses and purchases") +
          metric("Money still needed",money(result.totalInvestmentUGX),complete?"Forecast costs to finish current and planned batches":"Known future costs; missing items are listed below") +
          metric("Expected total sales",money(result.totalProjectRevenueUGX),result.revenueComplete?(result.projectedHarvestPigs==null?"Harvest count incomplete":fmt(result.projectedHarvestPigs)+" future pigs at sale"):"Add selling price and mortality to complete the sales estimate") +
          metric("Expected result from start to finish",money(result.projectedProfitUGX),"Recorded sales + expected sales − recorded and future costs") +
          metric("Animals expected at harvest",result.projectedHarvestPigs==null?"Not complete":fmt(result.projectedHarvestPigs),"Enter expected mortality to calculate sale numbers") +
          metric("Projected offspring batches",fmt(result.projectedLitterBatchCount||0),"Future litters with a recorded next-farrowing date") +
          '</div><div class="pig-project-inline-summary"><span>Farm established: <b>'+esc(scenario.farmEstablishedDate||"Not recorded")+'</b></span><span>Forecast finishes: <b>'+esc(result.projectEndDate)+'</b></span><span>Projected feed: <b>'+fmt(result.totalKnownFeedKg)+' kg</b></span><span>Funding gap: <b>'+money(result.additionalFundingRequiredUGX)+'</b></span></div>' +
          (result.mothersWithoutFarrowDate?'<p class="pig-project-note">'+fmt(result.mothersWithoutFarrowDate)+' mother(s) have no next-farrowing date. Their dates were not guessed, so their future litters are not yet included as dated batches.</p>':"")+
          (result.mothersWithoutLitterSize?'<p class="pig-project-note">'+fmt(result.mothersWithoutLitterSize)+' mother(s) still need an expected live-born piglet count per litter. Their offspring batches are not forecast until this is entered.</p>':"")+
          (result.missingInputs.length ? '<p class="pig-project-note">Some information is still missing. The calculator has not filled blank ages, intake values, prices or dates with assumptions.</p>' : '<p class="pig-project-success">The entered farm and batch information is complete for this projection.</p>');
      }
      statusMessage(complete ? "The project estimate has been recalculated." : "Known figures recalculated; blank inputs remain unpriced.", complete ? "success" : "");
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
  function renderReport(result, payload) {
    const report=$("#pigProjectReport",host); if(!report)return;
    const cohorts=result.cohorts.map(row=>'<tr><td><b>'+esc(row.name)+'</b></td><td>'+esc(row.source||row.kind)+'</td><td>'+fmt(row.startingPigs)+'</td><td>'+fmt(row.currentLivePigs??row.startingPigs)+'</td><td>'+(row.harvestPigs==null?"—":fmt(row.harvestPigs))+'</td><td>'+(row.requiredFeedKg==null?"Not complete":fmt(row.requiredFeedKg)+" kg")+'</td><td>'+money(row.feedCostUGX)+'</td><td>'+money(row.purchaseCostUGX)+'</td><td>'+money(row.batchCostUGX)+'</td><td>'+money(row.unitTotalCostPerPigUGX)+'</td><td>'+esc(row.harvestDate||"—")+'</td></tr>').join("");
    const stageRows=result.cohorts.flatMap(cohort=>(cohort.feedBreakdown||[]).map(item=>'<tr><td>'+esc(cohort.name)+'</td><td>'+esc(item.stage)+'<small>Week(s) '+esc(item.weeks)+'</small></td><td>'+esc(item.formulaName)+'</td><td>'+(item.feedKg==null?"Not complete":fmt(item.feedKg)+" kg")+'</td><td>'+(item.costPerKg==null?"Not priced":money(item.costPerKg)+"/kg")+'</td><td>'+money(item.feedCostUGX)+'</td><td>'+(item.feedCostUGX==null||!(cohort.harvestPigs>0)?"—":money(item.feedCostUGX/cohort.harvestPigs))+'</td></tr>')).join("");
    const motherOutputRows=(result.motherOutputs||[]).map(row =>
      '<tr><td><b>'+esc(row.tag)+'</b></td><td>'+esc(row.batchName)+'</td><td>'+esc(row.status)+'</td>'+
      '<td>'+(row.expectedLittersInPeriod==null?"Not included":fmt(row.expectedLittersInPeriod))+'</td>'+
      '<td>'+(row.expectedPigletsPerYear==null?"Not included":fmt(row.expectedPigletsPerYear))+'</td>'+
      '<td>'+(row.expectedPigletsInPeriod==null?"Not included":fmt(row.expectedPigletsInPeriod))+'</td></tr>'
    ).join("");
    const breeding=(result.breedingGroups||[]).filter(row=>row.count>0);
    const breedingRowsHtml=breeding.map(row=>'<tr><td>'+esc(row.label)+'</td><td>'+fmt(row.count)+'</td><td>'+(row.intakeKgPerAnimalPerDay==null?"Not entered":fmt(row.intakeKgPerAnimalPerDay)+" kg")+'</td><td>'+(row.dailyFeedKg==null?"Not available":fmt(row.dailyFeedKg)+" kg")+'</td><td>'+esc(row.formulaName)+'</td><td>'+(row.formulaCostPerKg==null?"Not priced":money(row.formulaCostPerKg)+"/kg")+'</td><td>'+(row.projectedFeedKg==null?"Not available":fmt(row.projectedFeedKg)+" kg")+'</td><td>'+money(row.projectedFeedCostUGX)+'</td><td>'+money(row.feedCostPerAnimalUGX)+'</td></tr>').join("");
    const ingredients=result.ingredientRequirements.map(row=>'<tr><td>'+esc(row.name)+'</td><td>'+fmt(row.requiredKg)+' kg</td><td>'+money(row.weightedPrice)+'/kg</td><td>'+money(row.estimatedCostUGX)+'</td></tr>').join("");
    const cash=result.cashflow.map(row=>'<tr><td>'+esc(row.month)+'</td><td>'+money(row.feedCostUGX)+'</td><td>'+money(row.animalPurchaseUGX)+'</td><td>'+money(row.operatingCostUGX)+'</td><td>'+money(row.capitalCostUGX)+'</td><td><b>'+money(row.totalSpendUGX)+'</b></td></tr>').join("");
    const formulaRows=result.formulaSummaries.map(row=>'<tr><td>'+esc(row.name)+'</td><td>'+(row.costPerKg==null?"Incomplete":money(row.costPerKg)+"/kg")+'</td><td>'+(row.recipeWeightKg?fmt(row.recipeWeightKg)+" kg":"—")+'</td><td>'+(row.missing?.length?esc(row.missing.join("; ")):"Complete")+'</td></tr>').join("");
    const projectedLitterRows=(result.projectedLitters||[]).map(row=>'<tr><td>'+esc(row.sowTag)+'</td><td>'+esc(row.date)+'</td><td>'+fmt(row.expectedPiglets)+'</td><td>'+esc(row.name)+'</td></tr>').join("");
    const growthIntakeRows=payload.growOutIntake.map((value,index)=>{
      const week=index+1,stage=payload.stages.find(item=>week>=Number(item.startWeek)&&week<=Number(item.endWeek));
      const formulaId=stage?(payload.formulaSelections["stage:"+stage.id]||stage.formulaId):"";
      const formula=formulaById(formulaId),detail=formula?Engine.formulaCost(formulaSnapshot(formula),scenario.priceOverrides):null;
      return '<tr><td>Grow-out · Week '+week+'</td><td>'+esc(stage?.name||"Stage not assigned")+'</td><td>'+(n(value)==null?"Not entered":fmt(value)+" kg")+'</td><td>'+(n(value)==null?"—":fmt(Number(value)*1000)+" g")+'</td><td>'+esc(formula?.name||"Formula not assigned")+'</td><td>'+(detail?.costPerKg==null?"Not priced":money(detail.costPerKg)+"/kg")+'</td></tr>';
    }).join("");
    const breederIntakeRows=(result.breedingGroups||[]).map(row=>'<tr><td>'+esc(row.label)+'</td><td>'+fmt(row.count)+'</td><td>'+(row.intakeKgPerAnimalPerDay==null?"Not entered":fmt(row.intakeKgPerAnimalPerDay)+" kg")+'</td><td>'+(row.dailyFeedKg==null?"—":fmt(row.dailyFeedKg)+" kg")+'</td><td>'+esc(row.formulaName)+'</td><td>'+(row.formulaCostPerKg==null?"Not priced":money(row.formulaCostPerKg)+"/kg")+'</td></tr>').join("");
    report.hidden=false;
    report.innerHTML=
      '<section class="pig-panel pig-project-report-heading"><div><span class="pig-eyebrow">FRATELAGRIPREDICT · PIGGERY</span><h2>'+esc(scenario.name)+'</h2><p>Farm started '+esc(scenario.farmEstablishedDate||"date not recorded")+' · forecast '+esc(result.startDate)+' to '+esc(result.horizonEndDate)+' · final batch completion '+esc(result.projectEndDate)+'</p></div><button type="button" class="pig-btn pig-btn-outline" data-project-print>Print / PDF</button></section>'+
      '<section class="pig-panel"><h2>Project results · from farm start to completion</h2><div class="pig-project-metric-grid">'+
      metric("Already spent",money(result.historicalFarmCostUGX),"Actual costs recorded in existing farm records")+
      metric("Still needed to finish",money(result.totalInvestmentUGX),result.costComplete?"Forecast costs for remaining production":"Known future costs; missing inputs are listed below")+
      metric("Total project cost",money(result.totalProjectCostUGX),"Already spent plus future requirements")+
      metric("Total sales expected",money(result.totalProjectRevenueUGX),result.revenueComplete?(result.projectedHarvestPigs==null?"Harvest count incomplete":fmt(result.projectedHarvestPigs)+" future pigs projected for sale"):"Selling price or mortality is incomplete")+
      metric("Expected profit / loss",money(result.projectedProfitUGX),"Total expected sales minus total project cost")+
      metric("Production batches",fmt(result.projectedGrowOutBatchCount),fmt(result.currentBatchCount)+" current · "+fmt(result.plannedBatchCount)+" purchased · "+fmt(result.projectedLitterBatchCount||0)+" from mothers")+
      '</div><div class="pig-project-inline-summary"><span>Recorded sales: <b>'+money(result.historicalFarmRevenueUGX)+'</b></span><span>Future sales: <b>'+money(result.projectedRevenueUGX)+'</b></span><span>Additional funding gap: <b>'+money(result.additionalFundingRequiredUGX)+'</b></span><span>Final batch completion: <b>'+esc(result.projectEndDate)+'</b></span></div>'+
      (result.mothersWithoutFarrowDate?'<p class="pig-project-note">'+fmt(result.mothersWithoutFarrowDate)+' mother(s) still need a next-farrowing date. Their future litters have not been assigned guessed dates.</p>':"")+
      (result.mothersWithoutLitterSize?'<p class="pig-project-note">'+fmt(result.mothersWithoutLitterSize)+' mother(s) still need an expected live-born piglet count per litter.</p>':"")+
      '<p class="pig-project-note">Historical spending is shown separately from future spending. Batch costs include recorded batch expenses plus remaining projected feed. Breeding-herd maintenance is included in the whole-project total as a shared cost, not allocated to individual litters. Purchase costs are counted once only.</p></section>'+
      '<section class="pig-panel"><h2>Batch-by-batch production forecast</h2><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Batch</th><th>Origin / type</th><th>Original pigs</th><th>Live now / entering</th><th>Expected sale</th><th>Feed required</th><th>Remaining feed cost</th><th>Purchase cost</th><th>Direct batch cost</th><th>Direct cost / pig sold</th><th>Target date</th></tr></thead><tbody>'+(cohorts||'<tr><td colspan="11">No current or future grow-out batches were included.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Projected litters from individual mothers</h2><p>Only mothers with a recorded or entered next-farrowing date appear here. Later dates use the selected reproductive cycle interval.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother</th><th>Expected farrowing</th><th>Expected live-born piglets</th><th>Projected batch</th></tr></thead><tbody>'+(projectedLitterRows||'<tr><td colspan="4">No future litter has a date inside the selected period.</td></tr>')+'</tbody></table></div></section>'+
       '<section class="pig-panel"><h2>Grow-out feed expenditure by batch and stage</h2><p>Shows feed quantity by age stage, selected formula, formula cost per kg and resulting stage expenditure for each batch.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Batch</th><th>Stage / weeks</th><th>Formula / diet</th><th>Feed quantity</th><th>Formula cost/kg</th><th>Stage feed cost</th><th>Stage cost / harvested pig</th></tr></thead><tbody>'+(stageRows||'<tr><td colspan="7">No grow-out stage feed was forecast.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Reproductive output and feed budget</h2><div class="pig-project-inline-summary"><span>Total mothers on farm: <b>'+fmt(result.totalMotherCount)+'</b></span><span>Included in output forecast: <b>'+fmt(result.productiveSowCount)+'</b></span><span>Farm average piglets per litter: <b>'+(result.pigletsPerLitter==null?"Not entered":fmt(result.pigletsPerLitter))+'</b></span><span>Litters per sow/year: <b>'+(result.littersPerSowPerYear==null?"Not selected":fmt(result.littersPerSowPerYear))+'</b></span><span>Piglets per sow/year: <b>'+(result.expectedPigletsPerMotherPerYear==null?"Not calculated":fmt(result.expectedPigletsPerMotherPerYear))+'</b></span><span>Piglets per sow in period: <b>'+(result.expectedPigletsPerMotherInPeriod==null?"Not calculated":fmt(result.expectedPigletsPerMotherInPeriod))+'</b></span><span>Expected litters in period: <b>'+(result.expectedLitters==null?"Not calculated":fmt(result.expectedLitters))+'</b></span><span>Expected piglets in period: <b>'+(result.expectedPiglets==null?"Not calculated":fmt(result.expectedPiglets))+'</b></span><span>Reproductive feed cost: <b>'+money(result.breedingFeedCostUGX)+'</b></span></div><p class="pig-project-note">The farm average is used only when entered. Otherwise, each sow uses her own expected live-born piglet count above. Blank litter sizes or farrowing dates are not guessed. Unclassified mothers are counted in the farm total but excluded from output until their reproductive status is recorded. Piglet figures are expected born before piglet mortality or weaning losses.</p><h3>Expected piglet production from each registered mother</h3><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Mother ID</th><th>Mother batch</th><th>Reproductive status</th><th>Expected litters in period</th><th>Expected piglets per year</th><th>Expected piglets in period</th></tr></thead><tbody>'+(motherOutputRows||'<tr><td colspan="6">No individual mother profiles are recorded.</td></tr>')+'</tbody></table></div><h3>Feed expenditure by reproductive group</h3><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Reproductive group</th><th>Animals</th><th>Daily intake / animal</th><th>Total feed/day</th><th>Diet formula</th><th>Formula cost/kg</th><th>Feed for period</th><th>Feed cost for period</th><th>Feed cost / animal</th></tr></thead><tbody>'+(breedingRowsHtml||'<tr><td colspan="9">No reproductive animals are currently recorded.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Ingredient procurement requirement</h2><p>Calculated using the grow-out and reproductive diets selected for this project.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Ingredient</th><th>Estimated quantity</th><th>Scenario price</th><th>Estimated cost</th></tr></thead><tbody>'+(ingredients||'<tr><td colspan="4">Ingredient requirements are not complete yet.</td></tr>')+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Formula cost comparison</h2><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Saved formula</th><th>Scenario cost/kg</th><th>Recipe weight</th><th>Price status</th></tr></thead><tbody>'+formulaRows+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Monthly cash requirement through final completion</h2><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Month</th><th>Feed cost</th><th>Animal purchases</th><th>Operating costs</th><th>Capital costs</th><th>Total spend</th></tr></thead><tbody>'+cash+'</tbody></table></div></section>'+
      '<section class="pig-panel"><h2>Daily feed intake sheet · calculator copy</h2><p>This final schedule is the intake used by this report. Grow-out values are by age week; reproductive values are by animal group. Calculator changes do not update Feed Management Variables.</p><div class="pig-project-table-wrap"><table class="pig-project-table"><thead><tr><th>Animal group / age</th><th>Stage / group</th><th>Animals</th><th>Daily intake per animal</th><th>Total feed per day</th><th>Formula / diet</th><th>Formula cost/kg</th></tr></thead><tbody>'+growthIntakeRows+breederIntakeRows+'</tbody></table></div></section>';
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
    if (target.matches("[data-growout-intake]")) {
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
    } else if (target.matches("[data-mother-farrow-date]") || target.matches("[data-mother-litter-size]")) {
      const id=String(target.matches("[data-mother-farrow-date]")?target.dataset.motherFarrowDate:target.dataset.motherLitterSize);
      const plan=scenario.motherPlans[id]||(scenario.motherPlans[id]={});
      if(target.matches("[data-mother-farrow-date]"))plan.nextFarrowingDate=target.value;
      else plan.pigletsPerLitter=target.value;
    } else if (target.matches("[data-planned-batch-row] input, [data-planned-batch-row] select")) {
      collectPlannedBatches();
    } else if (target.matches("[data-price-formula]")) {
      const key = String(target.dataset.priceFormula) + "::" + String(target.dataset.priceIngredient);
      scenario.priceOverrides[key] = target.value === "" ? "" : Number(target.value);
      updateFormulaPriceLines();
    } else if (target.id === "pcSellingBasis") {
      scenario.settings.sellingBasis = target.value;
      updateSaleWeightVisibility();
    } else if (target.matches("[data-expense-row] input, [data-expense-row] select")) {
      collectExpenseRows();
    } else {
      syncSettingsFromInputs();
    }
    scheduleSave();
    recalculate(false);
  }
  function handleChange(event) {
    const target = event.target;
    if (target.matches("[data-group-formula]")) {
      scenario.breedingGroups[target.dataset.groupFormula].formulaId = target.value;
      updateFormulaPriceSection();
    } else if (target.matches("[data-mother-farrow-date]") || target.matches("[data-mother-litter-size]")) {
      const id=String(target.matches("[data-mother-farrow-date]")?target.dataset.motherFarrowDate:target.dataset.motherLitterSize);
      const plan=scenario.motherPlans[id]||(scenario.motherPlans[id]={});
      if(target.matches("[data-mother-farrow-date]"))plan.nextFarrowingDate=target.value;
      else plan.pigletsPerLitter=target.value;
    } else if (target.matches("[data-planned-batch-row] input, [data-planned-batch-row] select")) {
      collectPlannedBatches();
    } else if (target.matches("[data-expense-row] input, [data-expense-row] select")) {
      collectExpenseRows();
    } else {
      syncSettingsFromInputs();
    }
    scheduleSave();
    recalculate(false);
  }
  async function handleClick(event) {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-project-calculate")) { collectExpenseRows(); recalculate(true); }
    else if (button.hasAttribute("data-save-project")) await saveCurrentPlan();
    else if (button.hasAttribute("data-refresh-saved-plans")) await loadSavedPlans(true);
    else if (button.hasAttribute("data-load-saved-plan")) openSavedPlan(button.dataset.loadSavedPlan);
    else if (button.hasAttribute("data-project-reset")) resetFromVariables();
    else if (button.hasAttribute("data-project-reload-intake")) resetIntakeFromVariables();
    else if (button.hasAttribute("data-project-print")) {
      recalculate(true);
      document.body.classList.add("pig-project-printing");
      window.print();
      window.addEventListener("afterprint", () => document.body.classList.remove("pig-project-printing"), { once:true });
    } else if (button.hasAttribute("data-add-expense")) addExpense(button.dataset.addExpense);
    else if (button.hasAttribute("data-remove-expense")) removeExpense(button.dataset.removeExpense);
    else if (button.hasAttribute("data-add-planned-batch")) addPlannedBatch();
    else if (button.hasAttribute("data-remove-planned-batch")) removePlannedBatch(Number(button.dataset.removePlannedBatch));
  }
  function renderInto(target, farmBatches) {
    host = target || $("#pigContent");
    batches = Array.isArray(farmBatches) ? farmBatches.slice() : [];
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
    if (!bound) {
      host.addEventListener("input", handleInput);
      host.addEventListener("change", handleChange);
      host.addEventListener("click", handleClick);
      bound = true;
    }
    render();
  }
  window.FratelPiggeryProjectCalculator = Object.freeze({
    render:renderInto,
    refresh(list) { if (Array.isArray(list)) batches = list.slice(); recalculate(false); },
    calculate() { return lastResult; }
  });
})();
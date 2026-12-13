(() => {
"use strict";
const E=window.FratelPiggeryEngine;
if(!E){console.error("Piggery engine missing");return;}
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const num=v=>Number.isFinite(Number(v))?Number(v):0, fmt=v=>num(v).toLocaleString("en-UG",{maximumFractionDigits:2}), money=v=>"UGX "+Math.round(num(v)).toLocaleString("en-UG");
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
const id=p=>(p||"pig")+"-"+(crypto.randomUUID?.()||Date.now()+"-"+Math.random().toString(16).slice(2));
const date=v=>v?new Date(v+"T00:00:00").toLocaleDateString("en-UG",{day:"numeric",month:"short",year:"numeric"}):"—";
const kinds={mothers:"Breeding mothers",boars:"Breeding boars",gilts:"Replacement gilts",piglets:"Piglet litter",weaners:"Weaners",growers:"Growers",finishers:"Finishers"};
let batches=[],ownerId="",farmProfile=null,feedingProfile={},view="overview",selected="",busy=false,search="",filter="all",noticeTimer;
function notify(msg,error=false){const el=$("#pigNotice");el.textContent=msg;el.hidden=false;el.dataset.kind=error?"error":"success";clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>el.hidden=true,5000);}
function live(b){return E.currentCount(b);}
function kind(b){return kinds[b.kind]||"Pig batch";}
function costs(b){return E.batchCosts(b);}
function revenue(b){return E.batchRevenue(b);}
function active(){return batches.filter(b=>!["closed","completed"].includes(b.status));}
function allRecords(){return batches.flatMap(b=>(b.records||[]).map(r=>({...r,batchName:b.name,batchId:b.id}))).sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));}
function metric(label,value,note,icon){return '<article class="pig-metric"><span class="pig-metric-icon">'+icon+'</span><div><small>'+esc(label)+'</small><strong>'+value+'</strong><small>'+esc(note)+'</small></div></article>';}
function header(title,desc,action){return '<div class="pig-section-heading"><div><span class="pig-eyebrow">PIGGERY MANAGEMENT</span><h1>'+title+'</h1><p>'+desc+'</p></div>'+(action||"")+'</div>';}
function recordRows(rows){
 if(!rows.length)return '<p class="pig-empty-inline">No activity has been recorded yet.</p>';
 const labels={mortality:"Mortality",sale:"Pig sale",addition:"Pig addition",feed:"Feed issue",expense:"Farm expense",weight:"Weight check",vaccination:"Vaccination",treatment:"Treatment",health:"Health note",farrowing:"Farrowing",breeding:"Mating",pregnancy_check:"Pregnancy check",transfer:"Batch transfer",transfer_in:"Transfer received",transfer_out:"Transfer out"};
 return '<div class="pig-record-list">'+rows.map(r=>'<div class="pig-record-row"><span class="pig-record-symbol">'+(r.type==="mortality"?"!":r.type==="farrowing"?"🐷":r.type==="weight"?"⚖":"•")+'</span><div><strong>'+esc(labels[r.type]||r.type)+'</strong><small>'+esc(r.batchName||"")+' · '+date(r.date)+' '+esc(r.description||"")+'</small></div><b>'+(r.type==="mortality"||r.type==="sale"||r.type==="addition"?fmt(r.quantity)+" pigs":r.averageWeight?fmt(r.averageWeight)+" kg":r.amount!=null?money(r.amount):"")+'</b></div>').join("")+'</div>';
}
function card(b){
 const w=E.latestWeight(b),age=E.batchAgeWeeks(b,today());
 const ageText=age==null?"Age not recorded":"Age "+fmt(age)+" weeks";
 return '<article class="pig-batch-card"><div class="pig-card-top"><span class="pig-kind-pill kind-'+esc(b.kind)+'">'+esc(kind(b))+'</span><small>'+esc(b.status||"active")+'</small></div><h3>'+esc(b.name)+'</h3><p>'+esc(b.breed||"Breed not recorded")+' · '+date(b.placementDate)+' · '+ageText+'</p><div class="pig-card-numbers"><div><strong>'+fmt(live(b))+'</strong><small>Live pigs</small></div><div><strong>'+(w?fmt(w.averageWeight)+" kg":"—")+'</strong><small>Avg. weight</small></div><div><strong>'+money(costs(b))+'</strong><small>Costs entered</small></div></div><button class="pig-link-button" data-select-batch="'+esc(b.id)+'">Open batch →</button></article>';
}
function metricGrid(items){return '<div class="pig-metric-grid">'+items.join("")+'</div>';}
function assessmentModeLabel(mode){
 const labels={integrated_breeding_and_growout:"Integrated breeding and pig growing",breeding_and_piglet_production:"Breeding and piglet production",pig_growout:"Pig growing / finishing",pre_operational:"Farm not yet stocked"};
 return labels[mode]||"Farm operation";
}
function assessNumber(name,label,step){
 return input(name,label,"number","0","min='0' step='"+(step||"1")+"' required");
}
function cohortGroups(profile,key){return E.normaliseCohorts(profile?.productionStock?.[key]);}
function cohortTotal(profile,key){return E.cohortCount(profile?.productionStock?.[key]);}
function cohortGroupMarkup(key,label,showOrigin,index){
 const remove=index>0?'<button type="button" class="pig-text-button" data-remove-cohort>Remove group</button>':"";
 const origin=showOrigin?assessOptionalSelect(key+"OriginStatus","Origin of this group",[['known','Known and traceable'],['partly_known','Partly known'],['mixed','Mixed litters / sources'],['unknown','Unknown / not recorded']]):"";
 const notes=showOrigin?'<label class="pig-form-field pig-form-full"><span>Known origin details (optional)</span><textarea name="'+key+'OriginNotes" rows="2" placeholder="Mother / litter references only when known"></textarea></label>':"";
 return '<div class="pig-assessment-cohort" data-cohort-kind="'+key+'"><div class="pig-assessment-cohort-heading"><h4>'+label+' · age group '+(index+1)+'</h4>'+remove+'</div><div>'+assessNumber(key+"Count","Number of animals","1")+'</div><div>'+assessAge(key+"AgeWeeks","Current age (weeks)")+'</div>'+origin+notes+'</div>';
}
function addCohortRow(key){
 const list=$('[data-cohort-list="'+key+'"]');if(!list)return;
 const label=({piglets:"Piglets",weaners:"Weaners",growers:"Growers",finishers:"Finishers"})[key]||key;
 const index=list.querySelectorAll("[data-cohort-kind]").length;
 list.insertAdjacentHTML("beforeend",cohortGroupMarkup(key,label,key==="piglets",index));
}
function assessAge(name,label){
 return input(name,label,"number","","min='0' step='0.1' placeholder='Enter age in weeks'");
}
function assessOptionalNumber(name,label,step){
 return input(name,label,"number","","min='0' step='"+(step||"0.01")+"' placeholder='Leave blank if unknown'");
}
function showMoney(value){return value===null||value===undefined||value===""?"Not recorded":money(value);}
function showNumber(value){return value===null||value===undefined||value===""?"Not recorded":fmt(value);}
function assessOptionalSelect(name,label,options){
 return '<label class="pig-form-field"><span>'+esc(label)+'</span><select name="'+esc(name)+'"><option value="">Choose if applicable</option>'+options.map(x=>'<option value="'+esc(x[0])+'">'+esc(x[1])+'</option>').join("")+'</select></label>';
}
function assessmentOverviewPanel(){
 if(!farmProfile)return '<section class="pig-panel pig-assessment-callout"><div><h2>Start with your current farm position</h2><p>Tell FratelAgriPredict what animals, feed, facilities and money are already on the farm. The system will configure the management workflow from those records.</p></div><button class="pig-btn pig-btn-primary" data-view="setup">Complete farm assessment</button></section>';
 const summary=E.farmAssessmentSummary(farmProfile),b=farmProfile.breedingStock||{},p=farmProfile.productionStock||{},f=farmProfile.feedInventory||{},m=farmProfile.financialPosition||{};
 const stockRows=[["Boars",summary.boars],["Gilts",summary.gilts],["Open sows",summary.openSows],["Pregnant mothers",summary.pregnantSows],["Lactating mothers",summary.lactatingSows],["Dry / resting mothers",summary.drySows],["Piglets",summary.piglets],["Weaners",summary.weaners],["Growers",summary.growers],["Finishers",summary.finishers]].filter(x=>x[1]>0);
 const stockHtml=stockRows.length?'<div class="pig-assessment-stock-grid">'+stockRows.map(x=>'<div><span>'+esc(x[0])+'</span><b>'+fmt(x[1])+'</b></div>').join("")+'</div>':'<p class="pig-empty-inline">No pigs were recorded in the opening assessment.</p>';
 const linkNote=farmProfile.openingStockImported===false
  ? '<p class="pig-footnote pig-assessment-warning">Existing managed batches were already present. No opening animals were created again, to avoid double-counting. Reconcile the assessment against those batches before relying on live batch totals.</p>'
  : '<p class="pig-footnote">Opening animal groups were added to the production register. Record subsequent purchases, deaths, sales and transfers against those batches; do not enter the same opening animals again.</p>';
 return '<section class="pig-panel pig-assessment-snapshot"><div class="pig-panel-heading"><div><span class="pig-eyebrow">OPENING FARM POSITION · '+date(farmProfile.baselineDate)+'</span><h2>'+esc(assessmentModeLabel(summary.operationMode))+'</h2><p>'+fmt(summary.totalOpeningAnimals)+' animals recorded at the start of management.</p></div><button class="pig-text-button" data-view="setup">View assessment</button></div><div class="pig-assessment-columns"><div><h3>Animals present</h3>'+stockHtml+'</div><div><h3>Opening resources and finances</h3><div class="pig-finance-lines"><div><span>Feed on hand</span><b>'+showNumber(f.totalFeedKg)+' kg</b></div><div><span>Feed stock value</span><b>'+showMoney(f.totalFeedValueUGX)+'</b></div><div><span>Available cash</span><b>'+showMoney(m.cashAvailableUGX)+'</b></div><div><span>Outstanding liabilities</span><b>'+showMoney(m.outstandingLiabilitiesUGX)+'</b></div><div><span>Existing fixed assets</span><b>'+showMoney(m.fixedAssetsValueUGX)+'</b></div></div></div></div>'+linkNote+'</section>';
}
function renderFarmSetup(){
 if(farmProfile){
  const s=E.farmAssessmentSummary(farmProfile),b=farmProfile.breedingStock||{},p=farmProfile.productionStock||{},f=farmProfile.feedInventory||{},m=farmProfile.financialPosition||{};
  return header("Current farm assessment","Your opening position is saved as a dated reference. Ongoing changes belong in batch and financial records.")+
   '<section class="pig-panel pig-assessment-snapshot"><div class="pig-panel-heading"><div><span class="pig-eyebrow">SAVED OPENING POSITION · '+date(farmProfile.baselineDate)+'</span><h2>'+esc(assessmentModeLabel(s.operationMode))+'</h2><p>'+fmt(s.totalOpeningAnimals)+' animals were recorded at this baseline.</p></div><span class="pig-kind-pill">Saved</span></div>'+
   '<div class="pig-assessment-columns"><div><h3>Breeding stock</h3><div class="pig-finance-lines"><div><span>Boars</span><b>'+fmt(b.boars)+'</b></div><div><span>Gilts</span><b>'+fmt(b.gilts)+'</b></div><div><span>Open sows</span><b>'+fmt(b.openSows)+'</b></div><div><span>Pregnant mothers</span><b>'+fmt(b.pregnantSows)+'</b></div><div><span>Lactating mothers</span><b>'+fmt(b.lactatingSows)+'</b></div><div><span>Dry / resting mothers</span><b>'+fmt(b.drySows)+'</b></div></div></div>'+
   '<div><h3>Production stock</h3><div class="pig-finance-lines">'+["piglets","weaners","growers","finishers"].map(key=>'<div><span>'+key.charAt(0).toUpperCase()+key.slice(1)+' · '+cohortGroups(farmProfile,key).length+' age group(s)</span><b>'+fmt(cohortTotal(farmProfile,key))+'</b></div>').join("")+'<div><span>Feed in stock</span><b>'+showNumber(f.totalFeedKg)+(f.totalFeedKg==null?"":" kg")+'</b></div><div><span>Feed stock value</span><b>'+showMoney(f.totalFeedValueUGX)+'</b></div></div></div></div>'+
   '<div class="pig-assessment-columns"><div><h3>Opening finances</h3><div class="pig-finance-lines"><div><span>Available cash</span><b>'+showMoney(m.cashAvailableUGX)+'</b></div><div><span>Outstanding liabilities</span><b>'+showMoney(m.outstandingLiabilitiesUGX)+'</b></div><div><span>Existing fixed assets</span><b>'+showMoney(m.fixedAssetsValueUGX)+'</b></div></div></div><div><h3>Facilities</h3><div class="pig-finance-lines"><div><span>Usable pens</span><b>'+showNumber(farmProfile.facilities?.penCount)+'</b></div><div><span>Safe housing capacity</span><b>'+showNumber(farmProfile.facilities?.penCapacity)+'</b></div><div><span>Water supply</span><b>'+esc(farmProfile.facilities?.waterStatus||"Not recorded")+'</b></div></div></div></div>'+
   (f.stockNotes?'<p class="pig-assessment-detail-notes"><b>Feed stock details:</b> '+esc(f.stockNotes)+'</p>':"")+
   (farmProfile.facilities?.equipmentNotes?'<p class="pig-assessment-detail-notes"><b>Equipment and facilities:</b> '+esc(farmProfile.facilities.equipmentNotes)+'</p>':"")+
   '<p class="pig-footnote">This opening assessment is preserved as a historical snapshot. Update animal numbers through batch purchases, mortality, sales and transfers so that the production ledger remains auditable.</p>'+
   (farmProfile.openingStockImported===false?'<p class="pig-assessment-warning">Existing batch records were detected when this assessment was saved. The system did not create duplicate opening batches. Check the Production Batches register against this snapshot.</p>':'')+
   '<button class="pig-btn pig-btn-outline" data-view="overview">Return to farm overview</button></section>';
 }
 const productionRow=(key,label)=>'<div class="pig-assessment-stage"><div class="pig-assessment-cohort-list" data-cohort-list="'+key+'">'+cohortGroupMarkup(key,label,key==="piglets",0)+'</div><button type="button" class="pig-btn pig-btn-outline pig-assessment-add-cohort" data-add-cohort="'+key+'">＋ Add another '+label.toLowerCase()+' age group</button></div>';
 return header("What is currently on your farm?","Start with the animals, feed, facilities and money you have today. The system will configure the management workflow from this opening position.")+
 '<form id="pigAssessmentForm" class="pig-panel pig-assessment-form"><div class="pig-assessment-intro"><b>Opening assessment</b><p>Enter the actual position on the farm as at the assessment date. Use 0 when a category is not present. Do not estimate unknown parentage or ages.</p>'+input("baselineDate","Assessment date","date",today(),"required")+'</div>'+
 '<div class="pig-assessment-section"><h2>1. Breeding animals</h2><p>Enter counts by current reproductive status. Pregnant mothers will be managed separately from other pigs.</p><div class="pig-assessment-grid">'+
 assessNumber("boarsCount","Boars","1")+assessNumber("giltsCount","Replacement gilts","1")+assessNumber("openSowsCount","Open / not served sows","1")+assessNumber("pregnantSowsCount","Pregnant mothers","1")+assessNumber("lactatingSowsCount","Lactating mothers","1")+assessNumber("drySowsCount","Dry / resting mothers","1")+'</div></div>'+
 '<div class="pig-assessment-section"><h2>2. Piglets and growing pigs</h2><p>Age is recorded in weeks. Separate batches should be maintained for groups of different ages and origins.</p><div class="pig-assessment-grid">'+
 productionRow("piglets","Piglets")+productionRow("weaners","Weaners")+productionRow("growers","Growers")+productionRow("finishers","Finishers")+
 '</div></div>'+
 '<div class="pig-assessment-section"><h2>3. Feed currently in stock</h2><p>Enter the total feed available and its current value. Detailed ingredients and formulas can be recorded in Feed Management.</p><div class="pig-assessment-grid">'+assessOptionalNumber("feedStockKg","Feed available (kg)","0.01")+assessOptionalNumber("feedStockValueUGX","Current value of feed (UGX)","0.01")+
 '<label class="pig-form-field pig-form-full"><span>Ingredients and formulated feed currently in stock (optional)</span><textarea name="feedStockNotes" rows="3" placeholder="List items and quantities, e.g. maize bran — 150 kg; sow feed — 80 kg"></textarea></label></div></div>'+
 '<div class="pig-assessment-section"><h2>4. Opening financial position</h2><p>These figures establish the financial starting point; they are not treated as new expenses.</p><div class="pig-assessment-grid">'+assessOptionalNumber("cashAvailableUGX","Cash available (UGX)","0.01")+assessOptionalNumber("outstandingLiabilitiesUGX","Outstanding loans and liabilities (UGX)","0.01")+assessOptionalNumber("fixedAssetsValueUGX","Current value of farm assets (UGX)","0.01")+'</div></div>'+
 '<div class="pig-assessment-section"><h2>5. Farm facilities</h2><div class="pig-assessment-grid">'+assessOptionalNumber("penCount","Usable pig pens","1")+assessOptionalNumber("penCapacity","Total safe housing capacity (pigs)","1")+assessOptionalSelect("waterStatus","Water supply",[['reliable','Reliable'],['limited','Limited / irregular'],['none','No water supply recorded'],['unknown','Not assessed']])+
 '<label class="pig-form-field pig-form-full"><span>Equipment and other farm facilities (optional)</span><textarea name="equipmentNotes" rows="2" placeholder="Feeders, drinkers, weighing scale, farrowing crates, water tanks, generator, etc."></textarea></label>'+
 '<label class="pig-form-field pig-form-full"><span>Other important farm details (optional)</span><textarea name="farmNotes" rows="2" placeholder="Housing condition, location, biosecurity or other relevant details"></textarea></label></div></div>'+
 '<div class="pig-assessment-footer"><p>Unknown values must remain unknown. The opening assessment is saved separately from later animal movements and expenses.</p><button class="pig-btn pig-btn-primary" type="submit">Save current farm position</button></div></form>';
}
function renderPregnant(){
 const rows=batches.filter(b=>b.kind==="mothers").flatMap(b=>(b.sows||[]).filter(s=>s.status==="pregnant").map(s=>({b,s})));
 const openingCount=Number(farmProfile?.breedingStock?.pregnantSows||0);
 const due=E.upcomingFarrowings(batches,today(),E.addDays(today(),45));
 return header("Pregnant mothers","A separate reproductive and feeding group. Each sow keeps her own pregnancy, health, weekly feed and farrowing history.",'<button class="pig-btn pig-btn-primary" data-action="add-sow">＋ Register mother</button>')+
 metricGrid([metric("Pregnant mothers",rows.length||openingCount,rows.length?"Individually registered":"Opening assessment count","♥"),metric("Expected farrowing",due.length,"Dates currently recorded","▣"),metric("Stage recorded",rows.filter(x=>x.s.gestationWeek!==null&&x.s.gestationWeek!==undefined&&x.s.gestationWeek!==""&&Number.isFinite(Number(x.s.gestationWeek))).length,"Pregnancy week entered","◷"),metric("Needs individual details",rows.filter(x=>x.s.identityStatus==="provisional"||x.s.gestationWeek==null).length,"ID or stage needs confirmation","!")])+
 (openingCount>rows.length?'<section class="pig-panel pig-assessment-warning"><b>Opening count not fully registered</b><p>The baseline recorded '+fmt(openingCount)+' pregnant mothers, but only '+fmt(rows.length)+' have individual sow profiles. Complete the missing sow identities and pregnancy details before relying on sow-level feed forecasts.</p></section>':"")+
 '<section class="pig-panel"><h2>Pregnant sow register</h2><p>Pregnant mothers are not grouped with growers. Record an individual identity, known mating date or confirmed pregnancy week, and expected farrowing only when supported by farm records.</p>'+
 (rows.length?'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Sow identity</th><th>Gestation week</th><th>Last mating</th><th>Expected farrowing</th><th>Record quality</th><th></th></tr></thead><tbody>'+rows.map(x=>'<tr><td><b>'+esc(x.s.tag||x.s.name)+'</b><small>'+esc(x.b.name)+'</small></td><td>'+(x.s.gestationWeek!=null?fmt(x.s.gestationWeek):"Not recorded")+'</td><td>'+date(x.s.lastMatingDate)+'</td><td>'+date(x.s.expectedFarrowingDate)+'</td><td>'+(x.s.identityStatus==="provisional"?'Provisional ID':(x.s.expectedFarrowingDateEstimated?'Estimated date':'Recorded'))+'</td><td><button data-action="edit-sow" data-batch="'+esc(x.b.id)+'" data-sow="'+esc(x.s.id)+'">Update</button></td></tr>').join("")+'</tbody></table></div>':'<div class="pig-empty-state"><h3>No individual pregnant sow records yet</h3><p>Complete the opening assessment or register each pregnant mother in Breeding & reproduction.</p><button class="pig-btn pig-btn-outline" data-view="breeding">Open breeding register</button></div>')+
 '<p class="pig-footnote">Pregnancy feed requirements will use a dedicated sow feeding profile, separate from piglet, weaner, grower and finisher age-week curves. No feed requirement is forecast until the required weekly intake and formula costs are recorded.</p></section>';
}

function feedingStatus(value,suffix){
 return value===null||value===undefined?"Not available":fmt(value)+(suffix||"");
}
function renderFeeding(){
 if(!farmProfile)return header("Feed planning","Complete the current farm assessment before setting daily feeding values.")+
  '<section class="pig-panel"><p>Start by recording the pigs currently on the farm. The feed plan will then use the live counts and reproductive status.</p><button class="pig-btn pig-btn-primary" data-view="setup">Complete farm assessment</button></section>';
 const summary=E.feedingSummary(batches,feedingProfile||{});
 const rows=summary.rows.map(row=>{
  const feedName=input("feedName_"+row.key,"Feed / formula name","text",row.feedName||"","placeholder='Enter the actual feed or formula'");
  const intake=input("intake_"+row.key,"kg per head per day","number",row.dailyIntakeKgPerHead??"","min='0.0001' step='0.0001' placeholder='Not set'");
  const cost=input("cost_"+row.key,"UGX per kg","number",row.feedCostPerKgUGX??"","min='0' step='0.01' placeholder='Not set'");
  const daily=row.dailyFeedKg===null?"Incomplete":fmt(row.dailyFeedKg)+" kg";
  const amount=row.dailyCostUGX===null?"Incomplete":money(row.dailyCostUGX);
  return '<tr><td><b>'+esc(row.label)+'</b><small>'+row.animalCount+' animals</small></td><td>'+feedName+'</td><td>'+intake+'</td><td>'+cost+'</td><td>'+daily+(row.missingIntakeAnimals?'<small>'+row.missingIntakeAnimals+' without intake</small>':"")+'</td><td>'+amount+(row.missingCostAnimals?'<small>'+row.missingCostAnimals+' without price</small>':"")+'</td></tr>';
 }).join("");
 const batchRows=active().filter(batch=>batch.kind!=="mothers").map(batch=>{
  const base=feedingProfile?.[batch.kind]||{},saved=feedingProfile?.batches?.[String(batch.id)]||{};
  const intake=saved.dailyIntakeKgPerHead??"",cost=saved.feedCostPerKgUGX??"",age=E.batchAgeWeeks(batch,today());
  const effectiveIntake=intake===""?base.dailyIntakeKgPerHead:intake;
  const effectiveCost=cost===""?base.feedCostPerKgUGX:cost;
  const count=live(batch),kg=effectiveIntake==null||effectiveIntake===""?null:count*Number(effectiveIntake);
  const dailyCost=kg==null||effectiveCost==null||effectiveCost===""?null:kg*Number(effectiveCost);
  const batchFeedName=input("batchFeedName_"+batch.id,"Batch feed name","text",saved.feedName||"","placeholder='Uses stage default'");
  const batchIntake=input("batchIntake_"+batch.id,"kg per head per day","number",intake,"min='0.0001' step='0.0001' placeholder='Uses stage default'");
  const batchCost=input("batchCost_"+batch.id,"UGX per kg","number",cost,"min='0' step='0.01' placeholder='Uses stage default'");
  return '<tr><td><b>'+esc(batch.name)+'</b><small>'+esc(kind(batch))+' · '+count+' pigs · '+(age==null?"Age not recorded":fmt(age)+" weeks")+'</small></td><td>'+batchFeedName+'</td><td>'+batchIntake+'</td><td>'+batchCost+'</td><td>'+(kg==null?"Incomplete":fmt(kg)+" kg")+'</td><td>'+(dailyCost==null?"Incomplete":money(dailyCost))+'</td></tr>';
 }).join("");
 const feedValue=summary.dailyFeedKg===null?"Incomplete":fmt(summary.dailyFeedKg)+" kg/day";
 const costValue=summary.dailyCostUGX===null?"Incomplete":money(summary.dailyCostUGX)+"/day";
 const missing=summary.missingIntakeAnimals?summary.missingIntakeAnimals+" animals still need a daily intake value.":"Daily intake recorded for every animal group.";
 const missingPrice=summary.missingCostAnimals?summary.missingCostAnimals+" animals still need a feed cost per kg.":"Feed cost is recorded for every animal group.";
 return header("Feed planning","Enter the actual daily ration and current cost per kg for each group. The system calculates daily quantities from the current live animals.")+
  metricGrid([metric("Daily feed requirement",feedValue,missing,"⚖"),metric("Daily feed cost",costValue,missingPrice,"UGX"),metric("Animals managed",fmt(summary.totalAnimals),"Current active batches and registered mothers","🐖"),metric("Intake completeness",summary.completeForIntake?"Complete":"Incomplete",summary.completeForIntake?"Every present group has a ration":"No assumptions are used for missing values","✓")])+
  '<form id="pigFeedingForm" class="pig-panel pig-feeding-form"><div class="pig-panel-heading"><div><h2>Daily feeding values</h2><p>Set stage defaults first. Batch values below can override these defaults for a different age group or ration.</p></div><button class="pig-btn pig-btn-primary" type="submit">Save feed settings</button></div><div class="pig-table-wrap"><table class="pig-table pig-feeding-table"><thead><tr><th>Animal group</th><th>Feed / formula</th><th>Daily intake</th><th>Cost per kg</th><th>Daily feed needed</th><th>Daily cost</th></tr></thead><tbody>'+rows+'</tbody></table></div><div class="pig-subsection"><h3>Batch-specific overrides</h3><p>Use this when two batches in the same stage have different ages, intake levels or feed prices. Leave an override blank to use the stage default.</p><div class="pig-table-wrap"><table class="pig-table pig-feeding-table"><thead><tr><th>Batch / age group</th><th>Feed name</th><th>Daily intake</th><th>Cost per kg</th><th>Daily feed</th><th>Daily cost</th></tr></thead><tbody>'+(batchRows||'<tr><td colspan="6">No active non-sow batches. Sow-specific values are recorded in each sow profile.</td></tr>')+'</tbody></table></div></div><div class="pig-assessment-columns"><p class="pig-footnote">'+esc(missing)+'</p><p class="pig-footnote">'+esc(missingPrice)+'</p></div><p class="pig-footnote">These are farmer-entered operating values, not standard feeding assumptions. Update them when rations, animal weights, production stages or ingredient costs change. The page will not predict future feed requirements from blank values.</p></form>';
}
function renderOverviewFeeding(){
 if(!farmProfile)return "";
 const summary=E.feedingSummary(batches,feedingProfile||{});
 return '<section class="pig-panel pig-feeding-overview"><div class="pig-panel-heading"><div><h2>Daily feeding position</h2><p>Calculated from live animals and the saved farmer-entered ration values.</p></div><button class="pig-text-button" data-view="feed">Open Feed Management</button></div><div class="pig-assessment-columns"><div><span class="pig-eyebrow">DAILY FEED</span><strong class="pig-feeding-total">'+(summary.dailyFeedKg===null?"Not complete":fmt(summary.dailyFeedKg)+" kg")+'</strong><small>'+summary.missingIntakeAnimals+' animals without a recorded intake</small></div><div><span class="pig-eyebrow">DAILY FEED COST</span><strong class="pig-feeding-total">'+(summary.dailyCostUGX===null?"Not complete":money(summary.dailyCostUGX))+'</strong><small>'+summary.missingCostAnimals+' animals without a recorded feed price</small></div></div></section>';
}
async function saveFeedingProfile(formData){
 const profile={...feedingProfile,batches:{...(feedingProfile?.batches||{})}};
 for(const [key,label] of Object.entries(E.FEEDING_CATEGORIES)){
  const intake=formData.get("intake_"+key),cost=formData.get("cost_"+key);
  profile[key]={
   feedName:String(formData.get("feedName_"+key)||"").trim(),
   dailyIntakeKgPerHead:intake==null||intake===""?null:Number(intake),
   feedCostPerKgUGX:cost==null||cost===""?null:Number(cost)
  };
 }
 for(const batch of active().filter(item=>item.kind!=="mothers")){
  const intake=formData.get("batchIntake_"+batch.id),cost=formData.get("batchCost_"+batch.id);
  profile.batches[String(batch.id)]={
   feedName:String(formData.get("batchFeedName_"+batch.id)||"").trim(),
   dailyIntakeKgPerHead:intake==null||intake===""?null:Number(intake),
   feedCostPerKgUGX:cost==null||cost===""?null:Number(cost)
  };
 }
 E.validateFeedingProfile(profile);
 feedingProfile=await window.FratelCloud.savePiggeryFeedingProfile(profile);
 render();notify("Daily feeding values saved. Requirements are recalculated from current animal counts and batch overrides.");
}

function renderOverview(){
 const s=E.farmSummary(batches),due=E.upcomingFarrowings(batches,today(),E.addDays(today(),30)),list=active();
 const dueHtml=due.length?due.slice(0,6).map(x=>'<div class="pig-agenda-row"><b>'+date(x.date)+'</b><span><strong>'+esc(x.tag)+'</strong><small>'+esc(x.batchName)+'</small></span><button data-select-batch="'+esc(x.batchId)+'">Open</button></div>').join(""):'<p class="pig-empty-inline">No expected farrowing dates in the next 30 days. Record mating dates to create the calendar.</p>';
 const rec=allRecords().slice(0,6);
 return header("Farm overview","Breeding stock, litters, growing batches and farm finances.",'<button class="pig-btn pig-btn-primary" data-action="new-batch">＋ New batch</button>')+
 assessmentOverviewPanel()+
 renderOverviewFeeding()+
 metricGrid([metric("Total live pigs",fmt(s.totalLiveAnimals),"Across active batches","🐖"),metric("Breeding mothers",fmt(s.mothers),"Current sow count","♀"),metric("Active batches",fmt(s.activeBatches),"All production groups","▦"),metric("Live-born piglets",fmt(s.bornAlive),"Recorded births","🐷")])+
 metricGrid([metric("Piglet batches",fmt(s.piglets),"Unweaned litters","＋"),metric("Growers + finishers",fmt(s.growers+s.finishers),"Live animals","↗"),metric("Recorded costs",money(s.costs),"Amounts entered","UGX"),metric("Recorded sales",money(s.revenue),"Sales entered","↗")])+
 '<div class="pig-overview-grid"><section class="pig-panel"><h2>Breeding calendar</h2><p>Expected farrowing · next 30 days</p>'+dueHtml+'<button class="pig-text-button" data-view="breeding">Open breeding →</button></section><section class="pig-panel"><h2>Farm financial snapshot</h2><div class="pig-finance-lines"><div><span>Recorded costs</span><b>'+money(s.costs)+'</b></div><div><span>Recorded sales</span><b>'+money(s.revenue)+'</b></div><div><span>Recorded net</span><b>'+money(s.knownNet)+'</b></div></div><p class="pig-footnote">Recorded cash snapshot only; missing costs and unsold pig value are not estimated.</p></section></div>'+
 '<section class="pig-panel"><div class="pig-panel-heading"><div><h2>Production batches</h2><p>Each group has its own independent records.</p></div><button class="pig-text-button" data-view="batches">View all →</button></div><div class="pig-batch-grid">'+(list.length?list.slice(0,4).map(card).join(""):'<div class="pig-empty-state"><span>🐖</span><h3>Start your piggery records</h3><p>Create a mother batch, register sows and record each litter as a separate piglet batch.</p><button class="pig-btn pig-btn-primary" data-action="new-batch">Create first batch</button></div>')+'</div></section>'+
 '<div class="pig-panel"><h2>Recent activity</h2>'+recordRows(rec)+'</div>';
}
function detail(b){
 const sows=b.sows||[],children=batches.filter(x=>x.motherBatchId===b.id||x.sourceBatchId===b.id||x.motherSowId&&sows.some(s=>s.id===x.motherSowId));
 let actions='<button class="pig-btn pig-btn-outline" data-action="record" data-batch="'+esc(b.id)+'">＋ Record activity</button>';
 if(["piglets","weaners","growers"].includes(b.kind))actions+='<button class="pig-btn pig-btn-outline" data-action="move" data-batch="'+esc(b.id)+'">⇄ Move pigs</button>';
 if(b.kind==="mothers")actions+='<button class="pig-btn pig-btn-outline" data-action="add-sow" data-batch="'+esc(b.id)+'">Register sow</button><button class="pig-btn pig-btn-outline" data-action="mating" data-batch="'+esc(b.id)+'">Record mating</button><button class="pig-btn pig-btn-outline" data-action="pregnancy" data-batch="'+esc(b.id)+'">Pregnancy check</button><button class="pig-btn pig-btn-primary" data-action="litter" data-batch="'+esc(b.id)+'">＋ New litter / farrowing</button>';
 let sowTable=sows.length?'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Sow ID</th><th>Breed</th><th>Parity</th><th>Status</th><th>Expected farrowing</th><th>Daily feed</th><th></th></tr></thead><tbody>'+sows.map(s=>'<tr><td>'+esc(s.tag||s.name)+(s.identityStatus==="provisional"?' <small>Temporary ID</small>':'')+'</td><td>'+esc(s.breed||b.breed||"—")+'</td><td>'+fmt(s.parity)+'</td><td>'+esc(s.status||"open")+'</td><td>'+date(s.expectedFarrowingDate)+'</td><td>'+(s.dailyFeedKgPerDay==null?"Uses group setting":fmt(s.dailyFeedKgPerDay)+" kg/day")+'</td><td><button data-action="edit-sow" data-batch="'+esc(b.id)+'" data-sow="'+esc(s.id)+'">Update</button></td></tr>').join("")+'</tbody></table></div>':'<p class="pig-empty-inline">No sow profiles yet. Register each mother to maintain litter genealogy.</p>';
 return '<section class="pig-panel pig-detail" id="pigBatchDetail"><div class="pig-panel-heading"><div><span class="pig-kind-pill kind-'+esc(b.kind)+'">'+esc(kind(b))+'</span><h2>'+esc(b.name)+'</h2><p>'+esc(b.breed||"Breed not recorded")+' · '+fmt(live(b))+' live pigs · started '+date(b.placementDate)+'</p></div><button class="pig-icon-button" data-action="close-detail">×</button></div><div class="pig-action-row">'+actions+'</div><div class="pig-detail-stats"><div><small>Live pigs</small><b>'+fmt(live(b))+'</b></div><div><small>Recorded costs</small><b>'+money(costs(b))+'</b></div><div><small>Sales</small><b>'+money(revenue(b))+'</b></div><div><small>Latest avg. weight</small><b>'+(E.latestWeight(b)?fmt(E.latestWeight(b).averageWeight)+" kg":"—")+'</b></div></div>'+
 (b.motherSowTag?'<p class="pig-lineage-note">Biological mother: <b>'+esc(b.motherSowTag)+'</b> · '+esc(b.motherBatchName||"")+'</p>':"")+
 (b.sourceBatchName?'<p class="pig-lineage-note">Transferred from: <b>'+esc(b.sourceBatchName)+'</b></p>':"")+
 (b.kind==="mothers"?'<div class="pig-subsection"><div class="pig-panel-heading"><h3>Sow register</h3><button class="pig-text-button" data-action="add-sow" data-batch="'+esc(b.id)+'">Add sow</button></div>'+sowTable+'</div>':"")+
 '<div class="pig-subsection"><h3>Linked batches</h3>'+(children.length?children.map(x=>'<div class="pig-linked-row"><span class="pig-kind-pill kind-'+esc(x.kind)+'">'+esc(kind(x))+'</span><b>'+esc(x.name)+'</b><small>'+fmt(live(x))+' live</small><button data-select-batch="'+esc(x.id)+'">Open</button></div>').join(""):'<p class="pig-empty-inline">No linked batches yet. Farrowing and transfers create the next production groups.</p>')+'</div><div class="pig-subsection"><h3>Batch activity</h3>'+recordRows((b.records||[]).slice().sort((a,c)=>String(c.date||"").localeCompare(String(a.date||""))).slice(0,10).map(x=>({...x,batchName:b.name})))+'</div></section>';
}
function renderBatches(){
 const filtered=batches.filter(b=>(filter==="all"||b.kind===filter)&&(b.name+" "+b.breed+" "+(b.motherSowTag||"")).toLowerCase().includes(search));
 const options=Object.keys(kinds).map(k=>'<option value="'+k+'" '+(filter===k?"selected":"")+'>'+kinds[k]+'</option>').join("");
 const b=batches.find(x=>x.id===selected);
 return header("Production batches","Create independent mother, litter, weaner, grower and finisher records.",'<button class="pig-btn pig-btn-primary" data-action="new-batch">＋ New batch</button>')+
 '<div class="pig-filter-bar"><input id="pigSearch" type="search" placeholder="Search batches, breed or mother" value="'+esc(search)+'"><select id="pigFilter"><option value="all">All batch types</option>'+options+'</select></div>'+
 '<div class="pig-batch-grid">'+(filtered.map(card).join("")||'<div class="pig-empty-inline">No matching batches.</div>')+'</div>'+(b?detail(b):"");
}
function renderBreeding(){
 const mothers=batches.filter(b=>b.kind==="mothers"),sows=mothers.flatMap(b=>(b.sows||[]).map(s=>({b,s}))),due=E.upcomingFarrowings(batches,today(),E.addDays(today(),45));
 const boarBatches=batches.filter(b=>b.kind==="boars"),boars=boarBatches.flatMap(b=>(b.boars||[]).map(boar=>({b,boar})));
 const boarTotal=boarBatches.reduce((sum,b)=>sum+live(b),0),unprofiledBoars=boarBatches.reduce((sum,b)=>sum+Math.max(0,live(b)-(b.boars||[]).length),0);
 const boarAction=boarBatches.length?'<button class="pig-btn pig-btn-outline" data-action="add-boar" data-batch="'+esc(boarBatches[0].id)+'">＋ Register boar</button>':'<button class="pig-btn pig-btn-outline" data-action="new-batch" data-kind="boars">＋ Create boar group</button>';
 const boarRows=boars.length?'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Boar ID</th><th>Breed</th><th>Age</th><th>Average weight</th><th>Record status</th><th></th></tr></thead><tbody>'+boars.map(x=>{
  const age=E.batchAgeWeeks(x.boar,today());
  return '<tr><td><b>'+esc(x.boar.tag||x.boar.name||"Unlabelled")+'</b><small>'+esc(x.b.name)+'</small></td><td>'+esc(x.boar.breed||x.b.breed||"Not recorded")+'</td><td>'+(age==null?"Not recorded":fmt(age)+" weeks")+'</td><td>'+(x.boar.averageWeightKg==null?"Not recorded":fmt(x.boar.averageWeightKg)+" kg")+'</td><td>'+(x.boar.identityStatus==="provisional"?"Temporary ID — confirm":"Confirmed")+'</td><td><button data-action="edit-boar" data-batch="'+esc(x.b.id)+'" data-boar="'+esc(x.boar.id)+'">Update</button></td></tr>';
 }).join("")+'</tbody></table></div>':'<p class="pig-empty-inline">No individual boar profiles yet. Register each sire to keep breeding records traceable.</p>';
 return header("Breeding & reproduction","Manage individual boars and sows, mating, pregnancy checks and farrowing.",'<button class="pig-btn pig-btn-primary" data-action="mating">＋ Record mating</button>')+
 metricGrid([metric("Registered sows",sows.length,"Individual profiles","♀"),metric("Pregnant sows",sows.filter(x=>x.s.status==="pregnant").length,"Confirmed records","♥"),metric("Expected farrowing",due.length,"Next 45 days","▣"),metric("Breeding boars",fmt(boarTotal),unprofiledBoars?unprofiledBoars+" need individual IDs":boars.length+" registered profiles","🐗")])+
 '<div class="pig-overview-grid"><section class="pig-panel"><h2>Farrowing calendar</h2>'+(due.length?due.map(x=>'<div class="pig-agenda-row"><b>'+date(x.date)+'</b><span>'+esc(x.tag)+'<small>'+esc(x.batchName)+'</small></span><button data-select-batch="'+esc(x.batchId)+'">Open</button></div>').join(""):'<p class="pig-empty-inline">No farrowing dates. Record mating events to create the calendar.</p>')+'</section><section class="pig-panel"><h2>Reproduction workflow</h2><div class="pig-workflow"><b>01</b><span>Mating recorded<small>Record sow and confirmed boar ID.</small></span></div><div class="pig-workflow"><b>02</b><span>Pregnancy check<small>Save confirmed, open or uncertain result.</small></span></div><div class="pig-workflow"><b>03</b><span>Farrowing<small>Create a separate litter batch.</small></span></div><div class="pig-workflow"><b>04</b><span>Weaning / transfer<small>Move pigs forward and keep origin links.</small></span></div></section></div>'+
 '<section class="pig-panel"><div class="pig-panel-heading"><h2>Breeding boars</h2>'+boarAction+'</div><p>Each breeding male should have a confirmed physical ID, breed, age and weight when known. Temporary IDs from the opening assessment must be checked on the farm.</p>'+boarRows+(unprofiledBoars?'<p class="pig-assessment-warning">'+unprofiledBoars+' live boar(s) still need individual profiles.</p>':"")+'</section>'+
 '<section class="pig-panel"><div class="pig-panel-heading"><h2>Mother batches</h2><button class="pig-btn pig-btn-outline" data-action="new-batch" data-kind="mothers">＋ New mother batch</button></div>'+(mothers.length?'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Mother group</th><th>Live sows</th><th>Profiles</th><th>Pregnant</th><th></th></tr></thead><tbody>'+mothers.map(b=>'<tr><td>'+esc(b.name)+'</td><td>'+fmt(live(b))+'</td><td>'+(b.sows||[]).length+'</td><td>'+(b.sows||[]).filter(s=>s.status==="pregnant").length+'</td><td><button data-select-batch="'+esc(b.id)+'">Manage</button></td></tr>').join("")+'</tbody></table></div>':'<p class="pig-empty-inline">Create a mother batch to start.</p>')+'</section>';
}
function renderGenealogy(){
 const linked=batches.filter(b=>b.motherBatchId||b.sourceBatchId);
 return header("Batch genealogy","Trace litter batches to their biological mother and source batch.")+'<section class="pig-panel"><h2>Family and production history</h2>'+(linked.length?linked.map(b=>'<article class="pig-genealogy-item"><span class="pig-kind-pill kind-'+esc(b.kind)+'">'+esc(kind(b))+'</span><h3>'+esc(b.name)+'</h3><div class="pig-genealogy-chain">'+E.lineage(b,batches).map((x,i)=>'<span>'+ (i?"↓ ":"") +esc(x.name)+' <small>'+esc(kind(x.kind))+'</small></span>').join("")+'</div>'+(b.motherSowTag?'<p>Biological mother: <b>'+esc(b.motherSowTag)+'</b></p>':"")+'<button data-select-batch="'+esc(b.id)+'">Open batch</button></article>').join(""):'<div class="pig-empty-state"><h3>Your pig family tree will appear here</h3><p>Record a litter or move pigs into a new batch to create family links.</p></div>')+'</section>';
}
function renderPerformance(){
 const rows=active().map(b=>{const w=E.latestWeight(b),death=(b.records||[]).filter(r=>r.type==="mortality").reduce((s,r)=>s+num(r.quantity),0);return '<tr><td><b>'+esc(b.name)+'</b><small>'+esc(kind(b))+'</small></td><td>'+fmt(live(b))+'</td><td>'+(w?fmt(w.averageWeight)+" kg":"Not weighed")+'</td><td>'+death+'</td><td>'+money(costs(b))+'</td><td>'+money(revenue(b))+'</td><td>'+money(revenue(b)-costs(b))+'</td><td><button data-select-batch="'+esc(b.id)+'">Open</button></td></tr>';}).join("");
 return header("Growth & performance","Compare batch weights, deaths, costs and sales.")+'<section class="pig-panel"><div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Batch</th><th>Live</th><th>Latest avg. weight</th><th>Deaths</th><th>Costs</th><th>Sales</th><th>Recorded net</th><th></th></tr></thead><tbody>'+(rows||'<tr><td colspan="8">No pig batches yet.</td></tr>')+'</tbody></table></div><p class="pig-footnote">Feed conversion and average daily gain are not estimated until compatible feed and dated weight records are available.</p></section>';
}
function renderRecords(){return header("Farm records","A searchable history of activities across your pig batches.",'<button class="pig-btn pig-btn-primary" data-action="record">＋ Add record</button>')+'<section class="pig-panel"><h2>Recent activity</h2>'+recordRows(allRecords())+'</section>';}
function render(){
 const titles={overview:"Farm overview",setup:"Current farm assessment",feed:"Feed Management",feeding:"Daily intake plan",batches:"Production batches",breeding:"Breeding & reproduction",pregnant:"Pregnant mothers",genealogy:"Batch genealogy",performance:"Growth & performance",records:"Farm records"};
 $("#pigPageHeading").textContent=titles[view]||titles.overview;
 $$(".pig-nav-link").forEach(x=>{const on=x.dataset.view===view;x.classList.toggle("active",on);if(on)x.setAttribute("aria-current","page");else x.removeAttribute("aria-current");});
 const content=$("#pigContent");
 if(view==="feed"&&window.PiggeryFeedUI){window.PiggeryFeedUI.render(content,batches);}
 else{content.innerHTML=({overview:renderOverview,setup:renderFarmSetup,feeding:renderFeeding,batches:renderBatches,breeding:renderBreeding,pregnant:renderPregnant,genealogy:renderGenealogy,performance:renderPerformance,records:renderRecords}[view]||renderOverview)();}
 content.querySelectorAll("button:not([type])").forEach(button=>{button.type="button";});
}
function input(name,label,type,value,attrs){return '<label class="pig-form-field"><span>'+esc(label)+'</span><input name="'+name+'" type="'+type+'" value="'+esc(value??"")+'" '+(attrs||"")+'></label>';}
function select(name,label,opts,value){return '<label class="pig-form-field"><span>'+label+'</span><select name="'+name+'" required>'+opts.map(x=>'<option value="'+esc(x[0])+'" '+(x[0]===value?"selected":"")+'>'+esc(x[1])+'</option>').join("")+'</select></label>';}
function area(name,label){return '<label class="pig-form-field pig-form-full"><span>'+label+'</span><textarea name="'+name+'" rows="3"></textarea></label>';}
function modal(title,desc,action,fields,submit){
 const root=$("#pigModal");
 root.innerHTML='<div class="pig-modal-backdrop" data-close-modal></div><section class="pig-modal-card" role="dialog" aria-modal="true" aria-labelledby="pigModalTitle"><header><div><span class="pig-eyebrow">PIGGERY RECORD</span><h2 id="pigModalTitle">'+title+'</h2><p>'+desc+'</p></div><button type="button" data-close-modal class="pig-icon-button" aria-label="Close form">×</button></header><form id="pigActionForm" data-action="'+action+'"><div class="pig-modal-fields">'+fields+'</div><p id="pigFormError" role="alert" aria-live="polite"></p><footer><button type="button" class="pig-btn pig-btn-outline" data-close-modal>Cancel</button><button type="submit" class="pig-btn pig-btn-primary">'+submit+'</button></footer></form></section>';
 root.hidden=false;
 document.body.classList.add("pig-modal-open");
 const form=$("#pigActionForm",root);
 const firstEditable=form?.querySelector('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([disabled]),textarea:not([disabled]),select:not([disabled])');
 firstEditable?.focus({preventScroll:true});

}
function enterNextField(event){
 if(event.key!=="Enter"||event.isComposing||event.shiftKey||event.defaultPrevented)return;
 const target=event.target;
 if(!(target instanceof HTMLElement))return;
 const form=target.closest("form");if(!form)return;
 const selector='input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([disabled]),select:not([disabled])';
 if(!target.matches(selector))return;
 const fields=Array.from(form.querySelectorAll(selector)),index=fields.indexOf(target);
 if(index<0)return;
 event.preventDefault();
 const next=fields[index+1]||form.querySelector('[type="submit"]');
 next?.focus({preventScroll:true});
}
function closeModal(){$("#pigModal").hidden=true;$("#pigModal").innerHTML="";document.body.classList.remove("pig-modal-open");}
function createBatchForm(k){
 const kindOpts=Object.entries(kinds).map(x=>[x[0],x[1]]);
 modal("Create production batch","Separate records for breeding mothers, boars, litters, weaners, growers and finishers.","create-batch",
 input("name","Batch name","text","","required placeholder='e.g. Mother Batch A'")+select("kind","Production category",kindOpts,k||"mothers")+
 input("breed","Breed or cross","text","","placeholder='e.g. Large White × Landrace'")+input("placementDate","Start / entry date","date",today(),"required")+
 input("initialBirds","Opening number of pigs","number","","min='1' step='1' required")+input("ageWeeks","Current age (weeks)","number","","min='0' step='0.1'")+input("averageWeightKg","Average starting weight (kg)","number","","min='0' step='0.01'")+
 input("purchaseCost","Acquisition cost (UGX)","number","","min='0' step='any'")+area("notes","Notes"),"Create batch");
}
function boarForm(batchId,boarId){
 const b=batches.find(x=>x.id===batchId)||batches.find(x=>x.kind==="boars");
 if(!b){notify("Create a boar group first.",true);return;}
 const boar=boarId?(b.boars||[]).find(x=>x.id===boarId):null;
 if(boarId&&!boar){notify("Boar record not found.",true);return;}
 const fields=input("batchId","Boar group","hidden",b.id)+input("boarId","Boar record","hidden",boar?.id||"")+
  input("tag","Boar ID / ear tag","text",boar?.tag||"","required placeholder='Enter the physical ear tag or confirmed ID'")+
  input("name","Name (optional)","text",boar?.name||"")+
  input("breed","Breed","text",boar?.breed||b.breed||"")+
  input("birthDate","Date of birth (if known)","date",boar?.birthDate||"")+
  input("ageWeeks","Current age (weeks, if known)","number",boar?.initialAgeWeeks??"","min='0' step='0.1' placeholder='Leave blank if unknown'")+
  input("averageWeightKg","Current average weight (kg, if known)","number",boar?.averageWeightKg??"","min='0' step='0.01' placeholder='Leave blank if unknown'")+
  area("notes","Notes / source of information");
 modal(boar?"Update individual boar":"Register an individual boar",boar?.identityStatus==="provisional"?"This boar has a temporary system ID. Confirm the actual ear tag before using it for breeding records.":"Each breeding boar receives an individual profile so that service history and sire links can be checked.",boar?"edit-boar":"add-boar",fields,boar?"Save boar details":"Register boar");
}
async function addBoar(d){
 const b=batches.find(x=>x.id===d.batchId),tag=d.tag.trim();
 if(!b||b.kind!=="boars")throw Error("Choose a valid boar group.");
 if(batches.some(group=>(group.boars||[]).some(item=>String(item.tag).toLowerCase()===tag.toLowerCase())))throw Error("That boar ID already exists on this farm.");
 if((b.boars||[]).length>=live(b))throw Error("All live boars in this group already have individual profiles.");
 const boar={id:id("boar"),tag,name:d.name.trim()||tag,breed:d.breed.trim()||b.breed||"",birthDate:d.birthDate||null,
  initialAgeWeeks:d.ageWeeks===""?null:Number(d.ageWeeks),ageRecordedOn:today(),
  averageWeightKg:d.averageWeightKg===""?null:Number(d.averageWeightKg),
  identityStatus:"confirmed",provisionalIdentity:false,notes:d.notes||""};
 if(!Array.isArray(b.boars))b.boars=[];
 b.boars.push(boar);await saveBatch(b);view="breeding";render();notify("Boar "+tag+" registered.");
}
async function editBoar(d){
 const b=batches.find(x=>x.id===d.batchId);if(!b||b.kind!=="boars")throw Error("Choose a valid boar group.");
 const boar=(b.boars||[]).find(x=>x.id===d.boarId);if(!boar)throw Error("Boar record not found.");
 const tag=d.tag.trim();if(!tag)throw Error("Enter the physical boar ID or ear tag.");
 if(batches.some(group=>(group.boars||[]).some(item=>String(item.tag).toLowerCase()===tag.toLowerCase()&&item.id!==boar.id)))throw Error("That boar ID already exists on this farm.");
 Object.assign(boar,{tag,name:d.name.trim()||tag,breed:d.breed.trim()||b.breed||"",birthDate:d.birthDate||null,
  initialAgeWeeks:d.ageWeeks===""?null:Number(d.ageWeeks),ageRecordedOn:today(),
  averageWeightKg:d.averageWeightKg===""?null:Number(d.averageWeightKg),
  identityStatus:"confirmed",provisionalIdentity:false,notes:d.notes||""});
 await saveBatch(b);view="breeding";render();notify("Boar "+tag+" updated.");
}
function sowForm(batchId,sowId){
 const b=batches.find(x=>x.id===batchId)||batches.find(x=>x.kind==="mothers");
 if(!b){notify("Create a mother batch first.",true);return;}
 const sow=sowId?(b.sows||[]).find(x=>x.id===sowId):null;
 if(sowId&&!sow){notify("Sow record not found.",true);return;}
 const fields=input("batchId","Mother batch","hidden",b.id)+input("sowId","Sow record","hidden",sow?.id||"")+
 input("tag","Sow ID / ear tag","text",sow?.tag||"","required placeholder='Enter the physical ear tag or confirmed ID'")+
 input("name","Name (optional)","text",sow?.name||"")+
 input("breed","Breed","text",sow?.breed||b.breed||"")+
 input("birthDate","Date of birth (if known)","date",sow?.birthDate||"")+
 input("parity","Previous litters","number",String(sow?.parity??0),"min='0' step='1'")+
 select("status","Reproductive status",[["open","Open / not served"],["served","Served; not confirmed"],["pregnant","Pregnancy confirmed"],["lactating","Lactating / nursing"],["dry","Dry / resting"],["uncertain","Status uncertain"]],sow?.status||"open")+
 input("lastMatingDate","Last mating / service date (if known)","date",sow?.lastMatingDate||"")+
 input("expectedFarrowingDate","Expected farrowing date (if known)","date",sow?.expectedFarrowingDate||"")+
 input("gestationWeek","Confirmed pregnancy week (if known)","number",sow?.gestationWeek==null?"":String(sow.gestationWeek),"min='0' max='17' step='0.1'")+
 input("dailyFeedKgPerDay","This sow's daily feed allocation (kg/day, optional)","number",sow?.dailyFeedKgPerDay??"","min='0.0001' step='0.0001' placeholder='Use group value if blank'")+
 input("feedCostPerKgUGX","This sow's feed cost (UGX/kg, optional)","number",sow?.feedCostPerKgUGX??"","min='0' step='0.01' placeholder='Use group value if blank'")+
 area("notes","Notes / source of information");
 modal(sow?"Update individual sow":"Register an individual sow",sow?.identityStatus==="provisional"?"This sow has a temporary system ID. Confirm it against the physical ear tag. Do not treat the temporary ID as confirmed biological identity.":"Each sow keeps a permanent identity for reproductive records and litter genealogy.",sow?"edit-sow":"add-sow",fields,sow?"Save sow details":"Register sow");
}
function boarReferenceField(){
 const registered=batches.filter(batch=>batch.kind==="boars").flatMap(batch=>(batch.boars||[]).filter(boar=>boar.identityStatus!=="provisional"&&boar.tag).map(boar=>({tag:boar.tag,name:boar.name||boar.tag,batch:batch.name})));
 if(!registered.length)return input("boarTag","Boar ID / semen reference (if known)","text");
 return '<label class="pig-form-field"><span>Breeding boar / sire ID (optional)</span><select name="boarTag"><option value="">Not recorded / unknown</option>'+registered.map(item=>'<option value="'+esc(item.tag)+'">'+esc(item.tag+" · "+item.batch)+'</option>').join("")+'</select></label>';
}
function litterForm(batchId){
 const mothers=batches.filter(x=>x.kind==="mothers"),b=mothers.find(x=>x.id===batchId)||mothers[0];if(!b){notify("Create a mother batch first.",true);return;}
 modal("Record farrowing and create litter","A new piglet batch is automatically linked to the mother group and sow.","litter",
 select("motherBatchId","Mother batch",mothers.map(x=>[x.id,x.name]),b.id)+input("sowTag","Biological mother ID / ear tag","text","","required")+
 boarReferenceField()+input("date","Farrowing date","date",today(),"required")+
 input("totalBorn","Total born","number","","min='0' step='1' required")+input("bornAlive","Born alive","number","","min='0' step='1' required")+
 input("stillborn","Stillborn","number","0","min='0' step='1'")+input("mummified","Mummified","number","0","min='0' step='1'")+area("notes","Farrowing notes"),"Create litter batch");
}
function matingForm(batchId,check){
 const mothers=batches.filter(x=>x.kind==="mothers"),b=mothers.find(x=>x.id===batchId)||mothers[0];if(!b){notify("Create a mother batch first.",true);return;}
 const fields=select("motherBatchId","Mother batch",mothers.map(x=>[x.id,x.name]),b.id)+input("sowTag","Sow ID / ear tag","text","","required")+
 (check?select("result","Pregnancy check result",[["pregnant","Pregnant / confirmed"],["open","Not pregnant / open"],["uncertain","Uncertain; recheck"]],"pregnant")+input("date","Check date","date",today(),"required"):
 boarReferenceField()+input("date","Mating / service date","date",today(),"required"))+area("notes","Notes");
 modal(check?"Record pregnancy check":"Record mating",check?"Save the result for the selected sow.":"Expected farrowing is estimated 114 days after service; confirm on farm.",check?"pregnancy":"mating",fields,check?"Save check":"Save mating");
}
function activityForm(batchId){
 const b=batches.find(x=>x.id===batchId)||batches[0];if(!b){notify("Create a batch first.",true);return;}
 const fields=select("batchId","Batch",batches.map(x=>[x.id,x.name]),b.id)+select("type","Activity type",[
 ["feed","Feed issued / consumed"],["expense","Other farm expense"],["addition","Pig addition / purchase"],["mortality","Mortality / death"],["sale","Pig sale"],["weight","Weight measurement"],["vaccination","Vaccination"],["treatment","Treatment / medication"],["health","Health observation"]],"feed")+
 input("date","Activity date","date",today(),"required")+input("quantity","Quantity (pigs or kg)","number","","min='0' step='any'")+
 input("averageWeight","Average pig weight (kg)","number","","min='0' step='0.01'")+input("amount","Total cost or sale proceeds (UGX)","number","","min='0' step='any'")+
 input("description","Description / reason","text")+area("notes","Additional notes");
 modal("Record batch activity","This record is saved only against the selected batch. Feed quantity uses kg; pig movements use whole animals.","activity",fields,"Save record");
}
function transferForm(batchId){
 const b=batches.find(x=>x.id===batchId)||batches.find(x=>x.id===selected);if(!b)return;
 const flow={piglets:["weaners"],weaners:["growers","finishers"],growers:["finishers"]};
 const stages=(flow[b.kind]||[]).map(k=>[k,kinds[k]]);
 if(!stages.length){notify("Only piglet, weaner and grower batches can be moved forward into another production stage.",true);return;}
 modal("Move pigs into a new batch","This subtracts the moved pigs from the source and creates a linked receiving batch.","transfer",
 input("sourceBatchId","Source batch","hidden",b.id)+select("targetKind","Receiving stage",stages,stages[0]?.[0])+input("name","New batch name","text",b.name+" · Next stage","required")+
 input("date","Transfer date","date",today(),"required")+input("quantity","Number of pigs to move","number","","min='1' max='"+live(b)+"' step='1' required")+
 input("averageWeight","Average weight (kg)","number","","min='0' step='0.01'")+area("notes","Transfer notes"),"Move pigs");
}
async function createOpeningStockBatches(profile){
 if(batches.some(batch=>!batch.openingBaselineId))return false;
 const b=profile.breedingStock||{},p=profile.productionStock||{};
 const saveOpening=async batch=>{
  const found=batches.find(item=>String(item.id)===String(batch.id));
  if(found)return found;
  return saveBatch(batch);
 };
 const groups=[["open",num(b.openSows)],["pregnant",num(b.pregnantSows)],["lactating",num(b.lactatingSows)],["dry",num(b.drySows)]];
 const sowTotal=groups.reduce((sum,item)=>sum+item[1],0);
 const mothersId="piggery-opening-mothers-"+profile.baselineDate;
 if(sowTotal>0&&!batches.some(item=>String(item.id)===mothersId)){
  const sows=[];let sequence=1;
  for(const [status,count] of groups)for(let i=0;i<count;i++){
   const tag="TEMP-SOW-"+String(sequence).padStart(3,"0");
   sows.push({id:"piggery-opening-sow-"+profile.baselineDate+"-"+sequence,tag,name:tag,breed:"",parity:0,status,identityStatus:"provisional",provisionalIdentity:true,gestationWeek:null});
   sequence++;
  }
  await saveOpening({id:mothersId,openingBaselineId:profile.baselineDate,openingKind:"mothers",name:"Opening breeding mothers",kind:"mothers",placementDate:profile.baselineDate,initialBirds:sowTotal,status:"active",sows,records:[],notes:"Opening sow stock. Temporary IDs must be confirmed against physical ear tags. Pregnancy dates and biological parentage remain unconfirmed until recorded."});
 }
 for(const [kindName,label,count] of [["boars","Breeding boars",num(b.boars)],["gilts","Replacement gilts",num(b.gilts)]]){
  if(count<1)continue;
  const openingId="piggery-opening-"+kindName+"-"+profile.baselineDate;
  if(!batches.some(batch=>String(batch.id)===openingId)){
   const batch={id:openingId,openingBaselineId:profile.baselineDate,openingKind:kindName,name:"Opening "+label.toLowerCase(),kind:kindName,placementDate:profile.baselineDate,initialBirds:count,status:"active",records:[],notes:"Opening stock imported from the dated farm assessment."};
   if(kindName==="boars"){
    batch.boars=Array.from({length:count},(_,index)=>{
     const sequence=index+1,tag="TEMP-BOAR-"+String(sequence).padStart(3,"0");
     return {id:"piggery-opening-boar-"+profile.baselineDate+"-"+sequence,tag,name:"",breed:"",birthDate:null,initialAgeWeeks:null,ageRecordedOn:profile.baselineDate,averageWeightKg:null,identityStatus:"provisional",provisionalIdentity:true,notes:"Confirm this temporary identity against the physical boar ID."};
    });
    batch.notes="Opening boar stock. Each temporary ID must be confirmed against the physical boar ear tag; ages and weights remain unknown until recorded.";
   }
   await saveOpening(batch);
  }
 }
 for(const kindName of ["piglets","weaners","growers","finishers"]){
  const cohorts=E.normaliseCohorts(p[kindName]);
  for(let index=0;index<cohorts.length;index++){
   const cohort=cohorts[index]||{},count=num(cohort.count);if(count<1)continue;
   const openingId="piggery-opening-"+kindName+"-"+profile.baselineDate+"-"+(index+1);
   if(batches.some(batch=>String(batch.id)===openingId))continue;
   await saveOpening({
    id:openingId,openingBaselineId:profile.baselineDate,openingKind:kindName+"_"+(index+1),
    name:"Opening "+kindName+" · Group "+(index+1),kind:kindName,
    placementDate:profile.baselineDate,initialBirds:count,initialAgeWeeks:Number(cohort.ageWeeks),
    ageRecordedOn:profile.baselineDate,status:"active",originStatus:cohort.originStatus||null,
    originNotes:cohort.originNotes||"",records:[],
    notes:"Opening stock imported from the dated farm assessment. Animals in this batch share the recorded age group; split again where ages or origins differ."
   });
  }
 }
 return true;
}
async function saveFarmAssessment(formData){
 if(farmProfile)throw new Error("The opening assessment is already saved. Use dated batch and finance records for later changes.");
 const get=key=>formData.get(key),number=key=>get(key)===""||get(key)==null?null:Number(get(key));
 const collectCohorts=key=>{
  const counts=formData.getAll(key+"Count"),ages=formData.getAll(key+"AgeWeeks");
  const origins=formData.getAll(key+"OriginStatus"),notes=formData.getAll(key+"OriginNotes");
  return counts.map((count,index)=>({
   count:count===""?0:Number(count),
   ageWeeks:ages[index]===""||ages[index]==null?null:Number(ages[index]),
   ...(key==="piglets"?{originStatus:origins[index]||"",originNotes:String(notes[index]||"").trim()}:{})
  }));
 };
 const profile={
  profileVersion:2,baselineDate:get("baselineDate"),
  breedingStock:{boars:number("boarsCount"),gilts:number("giltsCount"),openSows:number("openSowsCount"),pregnantSows:number("pregnantSowsCount"),lactatingSows:number("lactatingSowsCount"),drySows:number("drySowsCount")},
  productionStock:{piglets:collectCohorts("piglets"),weaners:collectCohorts("weaners"),growers:collectCohorts("growers"),finishers:collectCohorts("finishers")},
  feedInventory:{totalFeedKg:number("feedStockKg"),totalFeedValueUGX:number("feedStockValueUGX"),stockNotes:String(get("feedStockNotes")||"").trim()},
  financialPosition:{cashAvailableUGX:number("cashAvailableUGX"),outstandingLiabilitiesUGX:number("outstandingLiabilitiesUGX"),fixedAssetsValueUGX:number("fixedAssetsValueUGX")},
  facilities:{penCount:number("penCount"),penCapacity:number("penCapacity"),waterStatus:get("waterStatus")||"",equipmentNotes:String(get("equipmentNotes")||"").trim(),notes:String(get("farmNotes")||"").trim()}
 };
 E.validateFarmAssessment(profile);
 profile.operationMode=E.farmAssessmentSummary(profile).operationMode;
 profile.openingStockImported=await createOpeningStockBatches(profile);
 farmProfile=await window.FratelCloud.savePiggeryFarmProfile(profile);
 view="overview";selected="";render();
 notify("Opening farm position saved. Separate age groups are now separate production batches.");
}


async function saveBatch(b){
 const clean=E.normaliseBatch(b),saved=await window.FratelCloud.saveLivestockBatch(clean,"piggery"),merged={...clean,...saved,ownerId};
 const i=batches.findIndex(x=>String(x.id)===String(b.id));if(i<0)batches.unshift(merged);else batches[i]=merged;
 if(window.PiggeryFeed)window.PiggeryFeed.setBatches(batches);
 return merged;
}
async function createBatch(d){
 const count=Number(d.initialBirds);if(!Number.isInteger(count)||count<1)throw Error("Opening pig count must be a positive whole number.");
 const b={id:id("pigbatch"),name:d.name.trim(),kind:d.kind,breed:d.breed.trim(),placementDate:d.placementDate,initialBirds:count,initialAgeWeeks:d.ageWeeks===""?null:num(d.ageWeeks),ageRecordedOn:d.placementDate,initialWeight:num(d.averageWeightKg)*1000,averageWeightKg:num(d.averageWeightKg),status:"active",notes:d.notes||"",records:[],sows:[],ownerId};
 if(num(d.purchaseCost)>0)b.records.push({id:id("pigrec"),type:"purchase",date:b.placementDate,quantity:count,amount:num(d.purchaseCost),description:"Opening stock / breeding stock purchase"});
 await saveBatch(b);selected=b.id;view="batches";render();notify(b.name+" created and saved.");
}
async function addSow(d){
 const b=batches.find(x=>x.id===d.batchId),tag=d.tag.trim();if(!b||b.kind!=="mothers")throw Error("Choose a mother batch.");
 if(batches.some(group=>(group.sows||[]).some(item=>String(item.tag).toLowerCase()===tag.toLowerCase())))throw Error("That sow ID already exists on this farm.");
 if((b.sows||[]).length>=live(b))throw Error("Registering more sow profiles than live mothers requires updating the batch count first.");
 const sow={id:id("sow"),tag,name:d.name.trim()||tag,breed:d.breed.trim()||b.breed,birthDate:d.birthDate||null,parity:num(d.parity),status:d.status||"open",lastMatingDate:d.lastMatingDate||null,expectedFarrowingDate:d.expectedFarrowingDate||null,gestationWeek:d.gestationWeek===""?null:Number(d.gestationWeek),notes:d.notes||"",dailyFeedKgPerDay:d.dailyFeedKgPerDay===""?null:Number(d.dailyFeedKgPerDay),feedCostPerKgUGX:d.feedCostPerKgUGX===""?null:Number(d.feedCostPerKgUGX),identityStatus:"confirmed",provisionalIdentity:false};
 if(sow.status==="pregnant"&&!sow.expectedFarrowingDate&&sow.lastMatingDate){sow.expectedFarrowingDate=E.addDays(sow.lastMatingDate,114);sow.expectedFarrowingDateEstimated=true;}
 b.sows.push(sow);await saveBatch(b);view=sow.status==="pregnant"?"pregnant":"breeding";render();notify("Sow "+tag+" registered.");
}
async function editSow(d){
 const b=batches.find(x=>x.id===d.batchId);if(!b||b.kind!=="mothers")throw Error("Choose a valid mother batch.");
 const sow=(b.sows||[]).find(x=>x.id===d.sowId);if(!sow)throw Error("Sow record not found.");
 const tag=d.tag.trim();if(!tag)throw Error("Enter a physical sow ID or ear tag.");
 if(batches.some(group=>(group.sows||[]).some(item=>String(item.tag).toLowerCase()===tag.toLowerCase()&&item.id!==sow.id)))throw Error("That sow ID already exists on this farm.");
 Object.assign(sow,{tag,name:d.name.trim()||tag,breed:d.breed.trim()||b.breed||"",birthDate:d.birthDate||null,parity:num(d.parity),status:d.status||"open",lastMatingDate:d.lastMatingDate||null,expectedFarrowingDate:d.expectedFarrowingDate||null,gestationWeek:d.gestationWeek===""?null:Number(d.gestationWeek),notes:d.notes||"",dailyFeedKgPerDay:d.dailyFeedKgPerDay===""?null:Number(d.dailyFeedKgPerDay),feedCostPerKgUGX:d.feedCostPerKgUGX===""?null:Number(d.feedCostPerKgUGX),identityStatus:"confirmed",provisionalIdentity:false});
 if(sow.status==="pregnant"&&!sow.expectedFarrowingDate&&sow.lastMatingDate){sow.expectedFarrowingDate=E.addDays(sow.lastMatingDate,114);sow.expectedFarrowingDateEstimated=true;}
 if(["open","lactating","dry"].includes(sow.status)){sow.expectedFarrowingDate=null;sow.expectedFarrowingDateEstimated=false;}
 await saveBatch(b);view=sow.status==="pregnant"?"pregnant":"breeding";render();notify("Sow "+tag+" updated.");
}
async function addLitter(d){
 const b=batches.find(x=>x.id===d.motherBatchId);if(!b||b.kind!=="mothers")throw Error("Choose a valid mother batch.");
 const total=Number(d.totalBorn),alive=Number(d.bornAlive),still=Number(d.stillborn),mum=Number(d.mummified);
 if(![total,alive,still,mum].every(Number.isInteger)||[total,alive,still,mum].some(x=>x<0)||alive+still+mum>total)throw Error("Check litter totals. Born alive, stillborn and mummified cannot exceed total born.");
 if(alive<1)throw Error("Enter a litter with at least one live-born piglet.");
 const tag=d.sowTag.trim();if(!tag)throw Error("Enter the biological mother's ID.");
 let sow=(b.sows||[]).find(x=>String(x.tag).toLowerCase()===tag.toLowerCase());
 if(!sow){if((b.sows||[]).length>=live(b))throw Error("Register this sow only after correcting the number of live mothers in the batch.");sow={id:id("sow"),tag,name:tag,breed:b.breed||"",parity:0,status:"open"};b.sows.push(sow);}
 sow.parity=num(sow.parity)+1;sow.lastFarrowingDate=d.date;sow.status="lactating";sow.expectedFarrowingDate=null;
 const litterId=id("litter"),name="Litter "+tag+" · "+d.date;
 const child={id:id("pigbatch"),name,kind:"piglets",breed:b.breed||"",placementDate:d.date,initialBirds:alive,initialAgeWeeks:0,ageRecordedOn:d.date,status:"active",motherBatchId:b.id,motherBatchName:b.name,motherSowId:sow.id,motherSowTag:sow.tag,boarTag:d.boarTag.trim(),sourceBatchId:b.id,sourceBatchName:b.name,litterId,totalBorn:total,bornAlive:alive,stillborn:still,mummified:mum,farrowingDate:d.date,notes:d.notes||"",records:[]};
 b.records.push({id:id("pigrec"),type:"farrowing",date:d.date,quantity:0,totalBorn:total,bornAlive:alive,stillborn:still,mummified:mum,sowId:sow.id,sowTag:sow.tag,boarTag:child.boarTag,litterId,litterBatchName:name,description:"Farrowing recorded for "+sow.tag,notes:d.notes||""});
 await saveBatch(child);await saveBatch(b);selected=child.id;view="batches";render();notify(name+" created with "+alive+" live piglets and linked to "+tag+".");
}
async function mating(d){
 const b=batches.find(x=>x.id===d.motherBatchId),tag=d.sowTag.trim();if(!b||b.kind!=="mothers")throw Error("Choose a mother batch.");
 let sow=(b.sows||[]).find(x=>String(x.tag).toLowerCase()===tag.toLowerCase());if(!sow){if((b.sows||[]).length>=live(b))throw Error("Register this sow only after correcting the number of live mothers in the batch.");sow={id:id("sow"),tag,name:tag,breed:b.breed||"",parity:0};b.sows.push(sow);}
 sow.lastMatingDate=d.date;sow.expectedFarrowingDate=E.addDays(d.date,114);sow.boarTag=d.boarTag.trim();sow.status="served";
 b.records.push({id:id("pigrec"),type:"breeding",date:d.date,quantity:0,sowId:sow.id,sowTag:tag,boarTag:sow.boarTag,expectedFarrowingDate:sow.expectedFarrowingDate,description:"Mating recorded for "+tag,notes:d.notes||""});
 await saveBatch(b);render();notify("Mating saved. Estimated farrowing date: "+date(sow.expectedFarrowingDate)+".");
}
async function pregnancy(d){
 const b=batches.find(x=>x.id===d.motherBatchId),tag=d.sowTag.trim();if(!b)throw Error("Choose a mother batch.");
 const sow=(b.sows||[]).find(x=>String(x.tag).toLowerCase()===tag.toLowerCase());if(!sow)throw Error("Sow not found. Register her or record mating first.");
 sow.status=d.result==="pregnant"?"pregnant":d.result==="open"?"open":"uncertain";sow.lastPregnancyCheckDate=d.date;
 if(d.result==="open")sow.expectedFarrowingDate=null;
 if(d.result==="pregnant"&&!sow.expectedFarrowingDate&&sow.lastMatingDate)sow.expectedFarrowingDate=E.addDays(sow.lastMatingDate,114);
 b.records.push({id:id("pigrec"),type:"pregnancy_check",date:d.date,quantity:0,sowId:sow.id,sowTag:tag,result:d.result,description:"Pregnancy check: "+d.result,notes:d.notes||""});
 await saveBatch(b);render();notify("Pregnancy check saved for "+tag+".");
}
async function activity(d){
 const b=batches.find(x=>x.id===d.batchId);if(!b)throw Error("Choose a batch.");
 const r={id:id("pigrec"),type:d.type,date:d.date,quantity:num(d.quantity),averageWeight:d.averageWeight===""?null:Number(d.averageWeight),amount:d.amount===""?null:Number(d.amount),description:d.description.trim(),notes:d.notes||""};
 E.validateRecord(r);
 if(["mortality","sale"].includes(r.type)&&r.quantity>live(b))throw Error("Cannot remove "+r.quantity+" pigs; only "+live(b)+" are live in this batch.");
 if(["sale","feed","expense"].includes(r.type)&&r.amount==null)throw Error("Enter the actual sale proceeds or cost amount.");
 if(r.type==="weight"&&!(r.averageWeight>0))throw Error("Enter the average weight in kilograms.");
 b.records.push(r);await saveBatch(b);selected=b.id;view="batches";render();notify("Activity saved under "+b.name+".");
}
async function transfer(d){
 const source=batches.find(x=>x.id===d.sourceBatchId),q=Number(d.quantity);if(!source)throw Error("Source batch not found.");
 if(!Number.isInteger(q)||q<1||q>live(source))throw Error("Enter a whole number between 1 and "+live(source)+".");
 const target={id:id("pigbatch"),name:d.name.trim(),kind:d.targetKind,breed:source.breed||"",placementDate:d.date,initialBirds:q,initialAgeWeeks:E.batchAgeWeeks(source,d.date),ageRecordedOn:d.date,initialWeight:num(d.averageWeight)*1000,status:"active",sourceBatchId:source.id,sourceBatchName:source.name,motherBatchId:source.motherBatchId||(source.kind==="mothers"?source.id:null),motherBatchName:source.motherBatchName||(source.kind==="mothers"?source.name:null),motherSowId:source.motherSowId||null,motherSowTag:source.motherSowTag||"",litterId:source.litterId||null,sourceBatchIds:[...(source.sourceBatchIds||[]),source.id],notes:d.notes||"",records:[{id:id("pigrec"),type:"transfer",direction:"in",date:d.date,quantity:q,fromBatchId:source.id,fromBatchName:source.name,description:"Received from "+source.name}]};
 source.records.push({id:id("pigrec"),type:"transfer",direction:"out",date:d.date,quantity:q,toBatchId:target.id,toBatchName:target.name,description:"Moved to "+target.name});
 await saveBatch(source);await saveBatch(target);selected=target.id;view="batches";render();notify(q+" pigs moved to "+target.name+". The source and receiving batches are linked.");
}
function closeModal(){$("#pigModal").hidden=true;$("#pigModal").innerHTML="";document.body.classList.remove("pig-modal-open");}
function click(e){
 const t=e.target;
 if(t.closest("[data-close-modal]")){closeModal();return;}
 const nav=t.closest("[data-view]");if(nav){view=nav.dataset.view;selected="";render();return;}
 const addCohort=t.closest("[data-add-cohort]");
 if(addCohort){addCohortRow(addCohort.dataset.addCohort);return;}
 const removeCohort=t.closest("[data-remove-cohort]");
 if(removeCohort){const row=removeCohort.closest("[data-cohort-kind]");if(row)row.remove();return;}
 const a=t.closest("button[data-action],a[data-action],[role='button'][data-action]");
 if(a){const act=a.dataset.action,b=a.dataset.batch||selected;
  if(act==="new-batch")createBatchForm(a.dataset.kind||"mothers");
  else if(act==="add-sow")sowForm(b);
  else if(act==="edit-sow")sowForm(b,a.dataset.sow);
  else if(act==="add-boar")boarForm(b);
  else if(act==="edit-boar")boarForm(b,a.dataset.boar);
  else if(act==="litter")litterForm(b);
  else if(act==="mating")matingForm(b,false);
  else if(act==="pregnancy")matingForm(b,true);
  else if(act==="record")activityForm(b);
  else if(act==="move")transferForm(b);
  else if(act==="close-detail"){selected="";render();}
  return;
 }
 const open=t.closest("[data-select-batch]");if(open){selected=open.dataset.selectBatch;view="batches";render();$("#pigBatchDetail")?.scrollIntoView({behavior:"smooth",block:"start"});}
}
async function submit(e){
 const feedForm=e.target.closest("#pigFeedingForm");
 if(feedForm){
  e.preventDefault();if(busy)return;busy=true;
  const button=feedForm.querySelector('[type="submit"]');button.disabled=true;button.textContent="Saving…";
  try{await saveFeedingProfile(new FormData(feedForm));}
  catch(error){notify(error.message||"Could not save feeding values.",true);button.disabled=false;button.textContent="Save feed settings";}
  finally{busy=false;}
  return;
 }
 const assessment=e.target.closest("#pigAssessmentForm");
 if(assessment){
  e.preventDefault();if(busy)return;busy=true;
  const button=assessment.querySelector('[type="submit"]');button.disabled=true;button.textContent="Saving…";
  try{await saveFarmAssessment(new FormData(assessment));}
  catch(error){notify(error.message||"Could not save farm assessment.",true);button.disabled=false;button.textContent="Save current farm position";}
  finally{busy=false;}
  return;
 }
 const f=e.target.closest("#pigActionForm");if(!f)return;e.preventDefault();if(busy)return;
 busy=true;const btn=f.querySelector('[type="submit"]'),err=$("#pigFormError");btn.disabled=true;btn.textContent="Saving…";
 try{const d=Object.fromEntries(new FormData(f).entries());switch(f.dataset.action){case"create-batch":await createBatch(d);break;case"add-sow":await addSow(d);break;case"edit-sow":await editSow(d);break;case"add-boar":await addBoar(d);break;case"edit-boar":await editBoar(d);break;case"litter":await addLitter(d);break;case"mating":await mating(d);break;case"pregnancy":await pregnancy(d);break;case"activity":await activity(d);break;case"transfer":await transfer(d);break;default:throw new Error("This form action is not supported.");}closeModal();}
 catch(error){err.textContent=error.message||"Could not save record.";btn.disabled=false;btn.textContent="Try again";}
 finally{busy=false;}
}
function change(e){if(e.target.id==="pigFilter"){filter=e.target.value;render();}if(e.target.id==="pigSearch"){search=e.target.value.trim().toLowerCase();render();}}
async function init(){
 try{
  const session=await window.FratelCloud.ready();ownerId=session.user.id;
  batches=(await window.FratelCloud.loadLivestockBatches("piggery",true)).map(E.normaliseBatch);
  farmProfile=await window.FratelCloud.loadPiggeryFarmProfile(false);
  feedingProfile=await window.FratelCloud.loadPiggeryFeedingProfile()||{};
  if(window.PiggeryFeed?.hydrate){await window.PiggeryFeed.hydrate();window.PiggeryFeed.setBatches(batches);}
  const param=new URLSearchParams(location.search).get("batch");selected=param&&batches.some(x=>x.id===param)?param:"";
  if(!farmProfile)view="setup";
  render();$("#pigConnectionStatus").textContent="Connected to your authenticated farm account";$("#pigConnectionStatus").dataset.kind="success";
 }catch(err){
  $("#pigContent").innerHTML='<div class="pig-load-error"><h2>Unable to load Piggery records</h2><p>'+esc(err.message||"Sign in and check your internet connection.")+'</p><a class="pig-btn pig-btn-primary" href="auth.html">Sign in to FratelAgriPredict</a></div>';
  $("#pigConnectionStatus").textContent="Not connected";$("#pigConnectionStatus").dataset.kind="error";
 }
}
document.addEventListener("click",click);document.addEventListener("submit",submit);document.addEventListener("change",change);document.addEventListener("keydown",enterNextField);
$("#pigRefresh").addEventListener("click",async()=>{try{batches=(await window.FratelCloud.loadLivestockBatches("piggery",false)).map(E.normaliseBatch);farmProfile=await window.FratelCloud.loadPiggeryFarmProfile(false);feedingProfile=await window.FratelCloud.loadPiggeryFeedingProfile()||{};if(window.PiggeryFeed?.reload){await window.PiggeryFeed.reload();window.PiggeryFeed.setBatches(batches);}render();notify("Piggery records refreshed.");}catch(e){notify(e.message,true);}});
document.addEventListener("agripredict:piggery-feed-updated",()=>{if(window.PiggeryFeed)window.PiggeryFeed.setBatches(batches);render();});
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();
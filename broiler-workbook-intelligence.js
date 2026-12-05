/* Daily Feed Planner and broiler costing workspace.
 * Daily intake, target age, live birds and feed formulas come from farm records.
 */
(() => {
"use strict";
const E=window.FratelBroilerWorkbook;if(!E)return;
const $=selector=>document.querySelector(selector);
const money=value=>value==null||!Number.isFinite(Number(value))?"Not available":"UGX "+Number(value).toLocaleString("en-UG",{maximumFractionDigits:2});
const fmt=value=>value==null||!Number.isFinite(Number(value))?"—":Number(value).toLocaleString("en-UG",{maximumFractionDigits:2});
const esc=value=>String(value??"").replace(/[&<>"]/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[char]));
const blankWeek=week=>({week,dailyKgPerBird:null,dailyIntakesKgPerBird:Array(7).fill(null),days:7,farmFormulaId:null,formulaStageId:null});
let model=E.createDefaultModel(),calculationModel=model,result=E.calculate(model),busy=false,modelReady=false,expandedWeek=1;

function activeBatch(){
 const batches=window.FratelAgriPredictDashboard?.getBatches?.()||[],selector=$("#batchSelect"),id=selector?.value;
 return selector&&id?batches.find(batch=>String(batch.id)===String(id))||null:batches[0]||null;
}
function liveBirdCount(batch){
 if(!batch)return null;
 let birds=Number(batch.initialBirds||0),today=new Date().toISOString().slice(0,10);
 (batch.records||[]).filter(record=>String(record.date||"")<=today).forEach(record=>{
  const q=Math.max(0,Number(record.quantity||0));
  if(record.type==="addition")birds+=q;
  if(record.type==="sale"||record.type==="mortality")birds-=q;
 });
 return Math.max(0,birds);
}
function farmFormulas(){
 return (window.AgriPredictFeed?.state?.formulas||[]).filter(f=>f.status==="active"&&Array.isArray(f.items)&&Number(f.totalWeight)>0&&Number.isFinite(Number(f.costPerKg))&&Number(f.costPerKg)>=0);
}
function ensureWeeks(count){
 while(model.weeklySchedule.length<count)model.weeklySchedule.push(blankWeek(model.weeklySchedule.length+1));
 while(model.birdCountByWeek.length<count)model.birdCountByWeek.push(null);
}
function migrateSavedModel(saved){
 const defaults=E.createDefaultModel(),merged={...defaults,...(saved||{})};
 const oldIntake=[0.01,0.01,0.02,0.03,0.04,0.04,0.045],oldWeeks=Array.isArray(saved?.weeklySchedule)?saved.weeklySchedule:[];
 const count=Math.max(7,oldWeeks.length);
 merged.weeklySchedule=Array.from({length:count},(_,index)=>{
  const prior=oldWeeks[index]||{},seed=oldIntake[index]??null,values=Array.isArray(prior.dailyIntakesKgPerBird)?prior.dailyIntakesKgPerBird:[];
  const uneditedSeed=seed!=null&&values.length===7&&values.every(v=>Number.isFinite(Number(v))&&Math.abs(Number(v)-seed)<1e-10);
  return {...blankWeek(index+1),...prior,week:index+1,dailyKgPerBird:null,dailyIntakesKgPerBird:uneditedSeed||!values.length?Array(7).fill(null):Array.from({length:7},(_,d)=>values[d]??null),formulaStageId:null,farmFormulaId:prior.farmFormulaId||null,days:7};
 });
 const oldBirds=Array.isArray(saved?.birdCountByWeek)?saved.birdCountByWeek:[],allDefault=oldBirds.length>0&&oldBirds.every(v=>Number(v)===5000);
 merged.birdCountByWeek=Array.from({length:count},(_,i)=>allDefault?null:(oldBirds[i]??null));
 merged.ingredients=[];merged.stages=[];
 const savedVersion=Number(saved?.modelVersion||0);
 merged.modelVersion=E.MODEL_VERSION;
 merged.planStartAgeDays=savedVersion>=E.MODEL_VERSION&&Number.isInteger(Number(saved?.planStartAgeDays))&&Number(saved.planStartAgeDays)>0?Number(saved.planStartAgeDays):1;
 if(!Number.isFinite(Number(merged.planEndAgeDays))||Number(merged.planEndAgeDays)<=0)merged.planEndAgeDays=null;
 return merged;
}
function mount(){
 if($("#feedPlannerPage"))return;
 const host=$("#mainContent");if(!$("#feedView")||!host)return;
 const page=document.createElement("section");page.id="feedPlannerPage";page.dataset.page="feed-planner";page.className="app-page bwi-page";
 page.innerHTML=[
  "<h1>Daily Feed Planner</h1>",
  "<p>Build a feeding plan from your flock records, daily intake figures and farm-created feed formulas. No feeding quantities or ingredient lists are prefilled.</p>",
  '<div id="bwiPlannerSummary" class="bwi-planner-summary" aria-live="polite"></div>',
  '<p id="bwiMsg" role="status">Load or enter your farm feeding information to begin.</p>',
  '<button id="bwiSave" class="btn btn-primary" type="button">Save feeding plan</button>',
  '<div class="bwi-card"><h2>Flock and planning period</h2><b>Selected flock: </b><span id="bwiFlock">No batch selected</span>',
  '<label>Bird-count source <select id="bwiFlockSource"><option value="batch">Use selected batch records</option><option value="manual">Enter live bird counts manually</option></select></label>',
  '<p id="bwiFlockSourceStatus" role="status">Select a batch to use its current flock records.</p>',
  '<label>Current flock age (days)<input id="bwiManualCurrentAge" type="number" min="1" step="1" placeholder="Enter the flock\'s actual age today"></label>',
  '<label>Target harvest age (days)<input id="bwiManualTargetAge" type="number" min="1" step="1" placeholder="Enter the farmer target age"></label>',
  '<div id="bwiManualBirds" class="bwi-manual-birds"><h3>Starting live birds by flock week</h3><p>Enter actual starting live birds for each week in manual mode. Blank entries are not treated as zero.</p>',
  '<div class="bwi-scroll"><table class="bwi-table"><thead><tr><th>Flock week</th><th>Flock age</th><th>Starting live birds</th></tr></thead><tbody id="bwiManualBirdRows"></tbody></table></div></div></div>',
  '<div class="bwi-card bwi-week-formula-card"><h2>Farmer-created feed formulas</h2><p>Assign an active formula from Feed Management to each feeding week. Formulas use ingredients registered in your own catalogue.</p>',
  '<div id="bwiWeekFormulaSelectors" class="bwi-week-formula-grid" aria-live="polite"></div><button id="bwiManageFormulas" class="btn btn-outline" type="button">Create or manage formulas</button></div>',
  '<div class="bwi-card"><h2>Daily feeding plan</h2><p>Enter the planned grams of feed per bird for each day. The planner uses the flock current age and target harvest age to include only relevant days.</p>',
  '<div id="bwiWeekTabs" class="bwi-week-tabs" role="group" aria-label="Select feeding week"></div><div id="bwiSelectedWeekSummary" class="bwi-selected-week-summary" aria-live="polite"></div>',
  '<div class="bwi-scroll"><table class="bwi-table"><thead><tr><th>Plan day</th><th>Flock age</th><th>Feed g/bird/day</th><th>Live birds</th><th>Flock feed kg</th><th>Assigned formula</th><th>Feed cost</th></tr></thead><tbody id="bwiDailyRows"></tbody></table></div>',
  '<div id="bwiTotals"></div><details class="bwi-details bwi-report-details"><summary>Ingredient demand and weekly cost reports</summary>',
  '<h3>Ingredient quantities by week (kg)</h3><div class="bwi-scroll"><table class="bwi-table"><thead id="bwiFeedKgHead"><tr><th>Ingredient</th></tr></thead><tbody id="bwiFeedKgRows"></tbody></table></div>',
  '<h3>Ingredient cost by week (UGX)</h3><div class="bwi-scroll"><table class="bwi-table"><thead id="bwiFeedCostHead"><tr><th>Ingredient</th></tr></thead><tbody id="bwiFeedCostRows"></tbody></table></div>',
  '<h3>Cost by assigned formula</h3><div class="bwi-scroll"><table class="bwi-table"><thead><tr><th>Formula</th><th>Cost/kg</th><th>Feed kg</th><th>Feed cost</th><th>Cost/bird</th><th>Weeks assigned</th></tr></thead><tbody id="bwiStageCosts"></tbody></table></div></details></div>',
  '<details class="bwi-details bwi-tool-details"><summary>Cost per bird and selling price</summary><div class="bwi-card"><h2>Cost per bird and selling price</h2>',
  '<p>Use recorded costs and a complete feeding plan. Missing feed, chick or other costs are not treated as zero.</p>',
  '<label>Sell at end of flock week <select id="bwiSellWeek"></select></label><label>Birds to sell <input id="bwiSellBirds" type="number" min="1" step="1" value="1"></label>',
  '<label>Chick cost per bird UGX <input id="bwiChick" type="number" min="0" step="any"></label>',
  '<label>Additional feed cost per bird beyond this plan (UGX) <input id="bwiExtraFeedCost" type="number" min="0" step="any"></label>',
  '<label>Other costs per bird UGX <input id="bwiOther" type="number" min="0" step="any"></label><label>Mortality/loss allocation per bird UGX <input id="bwiMortality" type="number" min="0" step="any"></label>',
  '<label>Sale costs per bird UGX <input id="bwiSaleCost" type="number" min="0" step="any"></label><label>Profit markup % <input id="bwiMargin" type="number" min="0" max="99.99" step="any" value="0"></label><div id="bwiSale"></div></div></details>',
  '<div class="bwi-card"><h2>Calculation notes</h2><div id="bwiWarnings"></div></div>'
 ].join("");
 host.append(page);fill();
}
function fill(){
 const select=$("#bwiSellWeek");
 if(select)select.innerHTML=Array.from({length:20},(_,i)=>i+1).map(week=>'<option value="'+week+'">Week '+week+'</option>').join("");
}
function render(){
 renderManualBirdCounts();
 const source=$("#bwiFlockSource")?.value||"batch",batch=activeBatch();
 let options={};
 try{
  if(source==="batch"){
   if(!batch)throw new Error("Create or select a Broiler batch first, or use manual mode with actual bird counts.");
   const targetAge=Number(batch.targetAgeDays);
   if(batch.targetAgeConfirmed!==true||!Number.isInteger(targetAge)||targetAge<=0)throw new Error("Confirm the farmer's actual target harvest age in the batch details before planning feed.");
   ensureWeeks(Math.ceil(targetAge/7));
   const schedule=E.buildFlockScheduleFromBatch(model,batch,{startAtCurrentAge:true});
   calculationModel=schedule.model;options={flockEvents:schedule.flockEvents};
   $("#bwiManualCurrentAge").disabled=true;
   $("#bwiManualTargetAge").disabled=true;
   $("#bwiFlock").textContent=(batch.name||"Selected batch")+" · "+fmt(liveBirdCount(batch))+" live birds";
   $("#bwiFlockSourceStatus").textContent="Using actual batch records. Current age: Day "+schedule.currentAgeDays+"; target harvest age: Day "+schedule.targetAgeDays+". Planning begins at the current flock age.";
   window.__fratelBwiPlanMeta={...schedule,batchId:batch.id};
  }else{
   const currentRaw=$("#bwiManualCurrentAge").value,targetRaw=$("#bwiManualTargetAge").value;
   const currentAge=currentRaw===""?null:Number(currentRaw),targetAge=targetRaw===""?null:Number(targetRaw);
   if(!Number.isInteger(currentAge)||currentAge<=0)throw new Error("Enter the flock's actual current age in whole days for this manual plan.");
   if(!Number.isInteger(targetAge)||targetAge<=0)throw new Error("Enter the actual target harvest age in days for this manual plan.");
   if(currentAge>targetAge)throw new Error("Current flock age cannot be greater than the target harvest age.");
   ensureWeeks(Math.ceil(targetAge/7));
   renderManualBirdCounts();
   model.planStartAgeDays=currentAge;model.planEndAgeDays=targetAge;calculationModel=model;
   $("#bwiManualCurrentAge").disabled=false;$("#bwiManualTargetAge").disabled=false;
   $("#bwiFlock").textContent="Manual flock counts";
   $("#bwiFlockSourceStatus").textContent="Manual mode: planning starts at Day "+currentAge+" and ends at the farmer's Day "+targetAge+" target. Enter actual starting live birds for each flock week.";
   window.__fratelBwiPlanMeta={currentAgeDays:currentAge,targetAgeDays:targetAge,planStartAgeDays:currentAge,planDays:targetAge-currentAge+1,ageBasis:"manual"};
  }
  result=E.calculate(calculationModel,{...options,farmFormulas:farmFormulas()});
  renderWeekFormulaSelectors();renderWeekTabs();renderPlannerSummary();renderDailyRows();renderIngredientWeekTables();renderStageCosts();renderSaleWeekOptions();
  $("#bwiTotals").textContent="Feed required: "+(result.totals.feedKg==null?"Awaiting complete daily intake and bird-count entries":fmt(result.totals.feedKg)+" kg")+" · Known feed cost: "+money(result.totals.knownFeedCost)+" · Complete cost: "+(result.totals.feedCostComplete?"Yes":"No");
  $("#bwiWarnings").innerHTML=result.warnings.length?result.warnings.map(message=>"<p>"+esc(message)+"</p>").join(""):"<p>All required entries for the displayed plan are complete.</p>";
  $("#bwiMsg").textContent="Review the daily intake and formula assignments. Save to retain your entries.";sale();
 }catch(error){
  result=E.calculate(model);$("#bwiWeekTabs").innerHTML="";$("#bwiSelectedWeekSummary").textContent="";
  $("#bwiDailyRows").innerHTML='<tr><td colspan="7" class="empty-state">'+esc(error.message)+"</td></tr>";
  $("#bwiTotals").textContent="Feed requirement and cost are not available.";$("#bwiPlannerSummary").innerHTML="";
  $("#bwiWarnings").innerHTML="<p>"+esc(error.message)+"</p>";$("#bwiMsg").textContent=error.message;
 }
}
function renderManualBirdCounts(){
 const body=$("#bwiManualBirdRows"),source=$("#bwiFlockSource");if(!body||!source)return;
 const manual=source.value==="manual";
 body.innerHTML=model.weeklySchedule.map((week,index)=>{
  const value=model.birdCountByWeek[index];
  return "<tr><td>Week "+(index+1)+"</td><td>Day "+(index*7+1)+"–"+((index+1)*7)+"</td><td><input type=\"number\" min=\"0\" step=\"1\" inputmode=\"numeric\" data-birds=\""+(index+1)+"\" value=\""+(value==null?"":esc(value))+"\" "+(manual?"":"disabled")+" placeholder=\"Enter live birds\"></td></tr>";
 }).join("");
 body.closest(".bwi-manual-birds")?.classList.toggle("is-manual",manual);
}
function renderWeekFormulaSelectors(){
 const host=$("#bwiWeekFormulaSelectors");if(!host)return;
 const formulas=farmFormulas(),activeWeeks=result.weeks.filter(week=>week.days>0);
 host.innerHTML=activeWeeks.map(week=>{
  const index=week.week-1,selected=model.weeklySchedule[index]?.farmFormulaId||"";
  const unavailable=selected&&!formulas.some(formula=>String(formula.id)===String(selected))?'<option value="'+esc(selected)+'" selected>Previously selected formula unavailable</option>':"";
  const choices=formulas.map(formula=>'<option value="'+esc(formula.id)+'" '+(String(selected)===String(formula.id)?"selected":"")+'>'+esc(formula.name)+' · '+esc(formula.stage||"Custom")+' · '+money(formula.costPerKg)+'/kg</option>').join("");
  return '<label>Flock week '+week.week+'<select data-week-formula="'+index+'"><option value="">Select a farmer-created formula</option>'+unavailable+choices+'</select></label>';
 }).join("");
 if(!formulas.length)host.insertAdjacentHTML("beforeend",'<p class="bwi-formula-help">No active farm formulas are available. Create a formula in Feed Management → Formulation using ingredients from your catalogue.</p>');
}
function renderWeekTabs(){
 const host=$("#bwiWeekTabs"),summary=$("#bwiSelectedWeekSummary");if(!host||!summary)return;
 const active=result.weeks.filter(week=>week.days>0);
 if(!active.length){host.innerHTML="";summary.textContent="No feeding days remain within this flock target harvest age.";$("#bwiDailyRows").innerHTML='<tr><td colspan="7" class="empty-state">No remaining feeding days.</td></tr>';return;}
 if(!active.some(week=>week.week===expandedWeek))expandedWeek=active[0].week;
 host.innerHTML=active.map(week=>{
  const selected=week.week===expandedWeek,feed=week.totalFeedKg==null?"Intake needed":fmt(week.totalFeedKg)+" kg";
  const cost=week.totalFeedCost==null?(week.formulaValid?"Cost pending":"Formula needed"):money(week.totalFeedCost);
  return '<button type="button" class="bwi-week-tab'+(selected?" is-active":"")+'" data-week-nav="'+week.week+'" aria-pressed="'+selected+'"><span>Week '+week.week+'</span><strong>'+feed+'</strong><small>'+cost+'</small></button>';
 }).join("");
 const current=active.find(week=>week.week===expandedWeek),average=current.weeklyIntakePerBirdKg==null?"Awaiting intake":fmt(current.weeklyIntakePerBirdKg/current.days*1000)+" g";
 const formulaStatus=current.formulaValid?"Formula: "+current.formulaName:"No farmer-created formula assigned";
 const status=current.inputComplete&&current.formulaValid?"Ready":"Information needed";
 summary.innerHTML='<div class="bwi-selected-week-heading"><div><small>NOW EDITING</small><strong>Week '+current.week+' · Flock days '+current.ageStart+'–'+current.ageEnd+'</strong><span>'+esc(formulaStatus)+'</span></div><span class="bwi-week-status'+(status==="Ready"?" is-ready":" is-pending")+'">'+status+'</span></div><div class="bwi-week-metrics"><span><small>Average feed/bird/day</small><b>'+average+'</b></span><span><small>Flock feed this week</small><b>'+(current.totalFeedKg==null?"Awaiting input":fmt(current.totalFeedKg)+" kg")+'</b></span><span><small>Live bird-days</small><b>'+fmt(current.birdsFedDays)+'</b></span><span><small>Feed cost this week</small><b>'+money(current.totalFeedCost)+'</b></span></div><p>'+(current.inputComplete?"Daily intake and bird counts entered":"Daily intake or bird counts missing")+'</p>';
}
function renderDailyRows(){
 const host=$("#bwiDailyRows");if(!host)return;
 const current=result.weeks.find(week=>week.week===expandedWeek&&week.days>0);
 if(!current){host.innerHTML='<tr><td colspan="7" class="empty-state">Select a feeding week.</td></tr>';return;}
 const startAge=Number(calculationModel.planStartAgeDays||1);
 host.innerHTML=current.dailyRows.map(day=>{
  const planDay=day.ageDay-startAge+1,feed=day.feedKg==null?"—":fmt(day.feedKg);
  const cost=day.feedKg==null||current.costPerKg==null?money(null):money(day.feedKg*current.costPerKg);
  return "<tr><td>Plan day "+planDay+"</td><td>Day "+day.ageDay+"</td><td><input type=\"number\" min=\"0\" step=\"0.1\" data-intake-day=\""+current.week+":"+day.day+"\" value=\""+(day.feedGramsPerBird==null?"":esc(day.feedGramsPerBird))+"\" placeholder=\"Enter grams\" aria-label=\"Feed grams per bird on flock day "+day.ageDay+"\"></td><td>"+fmt(day.birds)+"</td><td>"+feed+"</td><td>"+esc(current.formulaName||"No formula assigned")+"</td><td>"+cost+"</td></tr>";
 }).join("");
}
function renderPlannerSummary(){
 const host=$("#bwiPlannerSummary");if(!host)return;
 const active=result.weeks.filter(week=>week.days>0),batch=$("#bwiFlockSource")?.value==="batch"?activeBatch():null;
 const firstPlannedWeek=active[0]||null;
 const live=batch?liveBirdCount(batch):(firstPlannedWeek?.birdsAtWeekStart??null);
 const coverage=active.filter(week=>week.formulaValid).length,period=active.reduce((total,week)=>total+week.days,0);
 const feed=result.totals.feedKg==null?"Awaiting daily data":fmt(result.totals.feedKg)+" kg";
 const cost=result.totals.knownFeedCost==null?"Not available":money(result.totals.knownFeedCost);
 host.innerHTML='<div class="bwi-kpi"><small>Current live birds</small><strong>'+fmt(live)+'</strong><span>'+(batch?"From selected batch records":"From manual weekly counts")+'</span></div><div class="bwi-kpi"><small>Feed required · remaining plan</small><strong>'+feed+'</strong><span>'+period+' planned feeding days</span></div><div class="bwi-kpi"><small>Known feed cost</small><strong>'+cost+'</strong><span>'+coverage+' of '+active.length+' weeks have a farmer-created formula</span></div><div class="bwi-kpi"><small>Formula coverage</small><strong>'+coverage+'/'+active.length+'</strong><span>'+(coverage===active.length&&active.length?"All active weeks assigned":"Assign saved formulas where needed")+'</span></div>';
}
function renderIngredientWeekTables(){
 const kgHead=$("#bwiFeedKgHead"),costHead=$("#bwiFeedCostHead"),kgHost=$("#bwiFeedKgRows"),costHost=$("#bwiFeedCostRows");
 if(!kgHead||!costHead||!kgHost||!costHost)return;
 const weeks=result.weeks.filter(week=>week.days>0),items=new Map();
 weeks.forEach(week=>week.ingredientRows.forEach(item=>items.set(item.ingredientId||item.name,item)));
 const headers="<tr><th>Ingredient</th>"+weeks.map(week=>"<th>Week "+week.week+"</th>").join("")+"</tr>";
 kgHead.innerHTML=headers;costHead.innerHTML=headers;
 if(!items.size){
  const empty='<tr><td colspan="'+(weeks.length+1)+'" class="empty-state">Ingredient requirements appear after daily intake, live bird counts and farmer-created formulas are entered.</td></tr>';
  kgHost.innerHTML=empty;costHost.innerHTML=empty;return;
 }
 kgHost.innerHTML=[...items.entries()].map(([id,item])=>"<tr><td>"+esc(item.name)+"</td>"+weeks.map(week=>{const row=week.ingredientRows.find(candidate=>(candidate.ingredientId||candidate.name)===id);return "<td>"+(row?fmt(row.quantityKg):"—")+"</td>";}).join("")+"</tr>").join("");
 costHost.innerHTML=[...items.entries()].map(([id,item])=>"<tr><td>"+esc(item.name)+"</td>"+weeks.map(week=>{const row=week.ingredientRows.find(candidate=>(candidate.ingredientId||candidate.name)===id);return "<td>"+(row?money(row.totalCost):"—")+"</td>";}).join("")+"</tr>").join("");
}
function renderStageCosts(){
 const host=$("#bwiStageCosts");if(!host)return;
 host.innerHTML=result.stageSummaries.length?result.stageSummaries.map(row=>"<tr><td>"+esc(row.label)+"</td><td>"+money(row.formulaCostPerKg)+"</td><td>"+fmt(row.feedKg)+"</td><td>"+money(row.feedCost)+"</td><td>"+money(row.perBirdFeedCost)+"</td><td>Week "+row.weeks.join(", ")+"</td></tr>").join(""):'<tr><td colspan="6" class="empty-state">No formula cost totals are available yet.</td></tr>';
}
function renderSaleWeekOptions(){
 const select=$("#bwiSellWeek");if(!select)return;
 const active=result.weeks.filter(week=>week.days>0),previous=Number(select.value||1);
 select.innerHTML=active.map(week=>'<option value="'+week.week+'">Week '+week.week+' · days '+week.ageStart+'–'+week.ageEnd+'</option>').join("")||'<option value="1">No planned weeks</option>';
 select.value=String(active.some(week=>week.week===previous)?previous:(active[0]?.week||1));
}
function update(target){
 if(target.dataset.intakeDay!==undefined){
  const [weekNumber,dayNumber]=target.dataset.intakeDay.split(":").map(Number),week=model.weeklySchedule[weekNumber-1];
  if(!week)throw new Error("The selected feeding week could not be found.");
  week.dailyIntakesKgPerBird=Array.isArray(week.dailyIntakesKgPerBird)?week.dailyIntakesKgPerBird:Array(7).fill(null);
  const value=target.value===""?null:Number(target.value);
  if(value!=null&&(!Number.isFinite(value)||value<0))throw new Error("Enter a non-negative intake value in grams, or leave the day blank.");
  week.dailyIntakesKgPerBird[dayNumber-1]=value==null?null:value/1000;
  week.dailyKgPerBird=week.dailyIntakesKgPerBird.every(item=>item!=null)?week.dailyIntakesKgPerBird.reduce((total,item)=>total+Number(item),0)/7:null;
 }
 if(target.dataset.birds!==undefined){
  const index=Number(target.dataset.birds)-1;
  if(!Number.isInteger(index)||index<0)throw new Error("Choose a valid flock week.");
  ensureWeeks(index+1);
  const value=target.value===""?null:Number(target.value);
  if(value!=null&&(!Number.isInteger(value)||value<0))throw new Error("Starting live birds must be a whole number of zero or more.");
  model.birdCountByWeek[index]=value;
 }
 render();$("#bwiMsg").textContent="Recalculated from entered farm data. Save to retain the changes.";
}
function sale(){
 const output=$("#bwiSale");if(!output)return;
 const weekNumber=Number($("#bwiSellWeek")?.value||1),birds=Number($("#bwiSellBirds")?.value||0);
 const rows=result.weeks.filter(week=>week.days>0&&week.week<=weekNumber);
 if(!rows.length||rows.some(week=>!week.inputComplete||!week.formulaValid)){
  output.textContent="Complete daily intake, live-bird counts and a farmer-created formula for every included week before calculating feed cost per bird.";return;
 }
 const baseFeed=rows.reduce((total,week)=>total+Number(week.feedCostPerBird||0),0);
 const extraRaw=$("#bwiExtraFeedCost").value,chickRaw=$("#bwiChick").value,otherRaw=$("#bwiOther").value,mortalityRaw=$("#bwiMortality").value,saleRaw=$("#bwiSaleCost").value;
 const margin=Number($("#bwiMargin").value||0),extra=extraRaw===""?null:Number(extraRaw),entered=[chickRaw,otherRaw,mortalityRaw,saleRaw];
 if(birds<1||!Number.isInteger(birds)||entered.some(value=>value==="")||entered.some(value=>!Number.isFinite(Number(value))||Number(value)<0)||margin<0||margin>=100||(extra!=null&&(!Number.isFinite(extra)||extra<0))){
  output.textContent="Enter actual chick, other, mortality and sale costs. Enter 0 only when a cost category truly has no cost.";return;
 }
 const accumulated=baseFeed+(extra||0)+Number(chickRaw)+Number(otherRaw)+Number(mortalityRaw);
 const calculation=E.calculateBreakEvenSalePrice({birdsToSell:birds,accumulatedCostPerBird:accumulated,saleCostsTotal:birds*Number(saleRaw),profitMarginPercent:margin});
 output.textContent="Planned feed cost per bird through Week "+weekNumber+": "+money(baseFeed)+"; additional feed cost per bird: "+money(extra||0)+"; total entered cost per bird: "+money(accumulated+Number(saleRaw))+"; break-even price per bird: "+money(calculation.breakEvenPerBird)+"; suggested price with "+margin+"% markup: "+money(calculation.suggestedPricePerBird)+".";
}
async function load(){
 if(busy)return;busy=true;
 try{
  await window.FratelCloud.ready();
  const row=await window.FratelCloud.loadBroilerWorkbookModel();
  model=migrateSavedModel(row?.modelData||null);fill();
  if(row?.modelData&&model.planEndAgeDays!=null){
   $("#bwiManualCurrentAge").value=String(model.planStartAgeDays);
   $("#bwiManualTargetAge").value=String(model.planEndAgeDays);
  }
  render();modelReady=true;
  $("#bwiMsg").textContent=row?.modelData?"Saved farm plan loaded. Legacy built-in ingredients and unedited intake defaults are no longer used.":"No saved feeding plan yet. Enter the farm's actual data to begin.";
 }catch(error){modelReady=false;$("#bwiMsg").textContent="Cloud model could not load: "+error.message;}
 finally{busy=false;document.dispatchEvent(new Event("fratel:workbook-model-ready"));}
}
async function save(){
 const validation=E.validateModel(model);
 if(!validation.valid){$("#bwiMsg").textContent=validation.errors.join(" ");return;}
 const button=$("#bwiSave");button.disabled=true;
 try{await window.FratelCloud.saveBroilerWorkbookModel(model,E.MODEL_VERSION);modelReady=true;$("#bwiMsg").textContent="Farmer-entered feeding plan saved to your farm account.";}
 catch(error){$("#bwiMsg").textContent="Save failed: "+error.message;}
 finally{button.disabled=false;}
}
function syncFlock(){
 const batch=activeBatch();if(batch)$("#bwiFlock").textContent=(batch.name||"Active batch")+" · "+fmt(liveBirdCount(batch))+" live birds";
}
function attachSaleAssistant(){
 const fields=$("#recordFields");
 if(!fields||$("#modalTitle")?.textContent!=="Record bird sale"||$("#bwiSaleAssist"))return;
 fields.insertAdjacentHTML("beforeend",'<div id="bwiSaleAssist" class="form-field form-field-full"><strong>Batch break-even price guide</strong><p id="bwiSaleAssistText">Calculating from saved farm costs and the current feeding plan.</p><label>Feed cost source <select id="bwiModalFeedSource" name="feedCostSource"><option value="workbook">Saved feeding plan</option><option value="actual">Recorded feed intake costs</option></select></label><label><input id="bwiModalFeedConfirmed" name="feedRecordsConfirmed" type="checkbox"> I have entered all feed consumed up to this sale date</label><label><input id="bwiModalCostsConfirmed" name="otherCostsConfirmed" type="checkbox"> All chick purchases, health costs and other farm expenses through this date are recorded</label><label>Sale, handling and transport cost per bird (UGX)<input id="bwiModalSale" name="saleCostPerBird" type="number" min="0" step="any" value=""></label><label>Profit markup (%)<input id="bwiModalMargin" name="profitMarkupPercent" type="number" min="0" max="99.99" step="any" value="0"></label><input type="hidden" id="bwiSaleAgeDays" name="saleAgeDays"><input type="hidden" id="bwiFeedCostPerBird" name="allocatedFeedCostPerBird"><input type="hidden" id="bwiBreakEvenPrice" name="breakEvenPricePerBird"><input type="hidden" id="bwiRecommendedPrice" name="recommendedPricePerBird"><input type="hidden" id="bwiSaleableBirds" name="saleableBirdsAtCalculation"><input type="hidden" id="bwiAllocatedChickCost" name="allocatedChickCostPerBird"><input type="hidden" id="bwiAllocatedOtherCost" name="allocatedOtherCostPerBird"><input type="hidden" id="bwiFeedCostTotal" name="feedCostTotalAtCalculation"><button type="button" class="btn btn-outline" id="bwiApplySalePrice" disabled>Use recommended price</button></div>');
 calculateModalSale();
}
function calculateModalSale(){
 const box=$("#bwiSaleAssist");if(!box)return;
 const text=$("#bwiSaleAssistText"),apply=$("#bwiApplySalePrice"),batches=window.FratelAgriPredictDashboard?.getBatches?.()||[];
 const batch=batches.find(item=>String(item.id)===String($("#batchSelect")?.value))||batches[0],savedModel=window.FratelBroilerWorkbookUI?.getModel?.();
 const fail=message=>{
  text.textContent=message;apply.disabled=true;delete apply.dataset.price;
  ["#bwiSaleAgeDays","#bwiFeedCostPerBird","#bwiBreakEvenPrice","#bwiRecommendedPrice","#bwiSaleableBirds","#bwiAllocatedChickCost","#bwiAllocatedOtherCost","#bwiFeedCostTotal"].forEach(id=>{const el=$(id);if(el)el.value="";});
 };
 if(!window.FratelBroilerWorkbookUI?.isReady?.()){fail("Loading the saved feeding plan.");return;}
 if(!batch||!savedModel){fail("Batch or saved feeding plan is not available.");return;}
 const saleDate=String($("#record-date")?.value||""),baseDate=String(batch.hatchDate||"");
 if(!baseDate){fail("Enter the actual chick hatch date before calculating sale age or feed cost.");return;}
 const parse=value=>{
  const match=String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!match)return NaN;
  const stamp=Date.UTC(Number(match[1]),Number(match[2])-1,Number(match[3])),date=new Date(stamp);
  return date.getUTCFullYear()===Number(match[1])&&date.getUTCMonth()===Number(match[2])-1&&date.getUTCDate()===Number(match[3])?Math.floor(stamp/86400000):NaN;
 };
 const saleAge=Math.floor(parse(saleDate)-parse(baseDate))+1;
 if(!Number.isFinite(saleAge)||saleAge<1){fail("Check the hatch date and sale date.");return;}
 const targetAge=Number(batch.targetAgeDays);
 if(batch.targetAgeConfirmed!==true||!Number.isInteger(targetAge)||targetAge<=0){fail("Confirm the farmer's actual target harvest age in batch details before using this guide.");return;}
 const quantity=Number($("#record-quantity")?.value||0);
 if(!Number.isInteger(quantity)||quantity<1){fail("Enter a whole number of birds to sell.");return;}
 const source=$("#bwiModalFeedSource").value,feedConfirmed=$("#bwiModalFeedConfirmed").checked,costsConfirmed=$("#bwiModalCostsConfirmed").checked;
 if(!costsConfirmed){fail("Confirm that chick purchases, health costs and other farm expenses through the sale date are recorded. Missing costs are not treated as zero.");return;}
 let feedCostTotal=0,feedSourceLabel="";
 if(source==="actual"){
  if(!feedConfirmed){fail("Confirm that every feed intake record up to the sale date has been entered.");return;}
  const feedRows=(batch.records||[]).filter(record=>record.type==="feed"&&String(record.date||"")<=saleDate);
  if(!feedRows.length){fail("No feed intake costs are recorded for this batch. Add actual feed records first.");return;}
  for(const record of feedRows){
   const q=Number(record.quantity),unit=record.unitPrice==null||record.unitPrice===""?NaN:Number(record.unitPrice);
   const cost=record.totalCost==null||record.totalCost===""?q*unit:Number(record.totalCost);
   if(!Number.isFinite(q)||q<=0||!Number.isFinite(unit)||unit<=0||!Number.isFinite(cost)||cost<=0){fail("A feed record is missing a positive quantity, actual unit price or total cost. Correct it first.");return;}
   feedCostTotal+=cost;
  }
  feedSourceLabel="recorded feed intake costs";
 }else{
  if(saleAge>targetAge){fail("The sale date is beyond the target harvest age. Enter actual additional feed costs or use recorded feed costs.");return;}
  const saleBatch={...batch,records:(batch.records||[]).filter(record=>["addition","sale","mortality"].includes(String(record.type||"").toLowerCase())&&String(record.date||"")<saleDate)};
  let schedule,calculation;
  try{
   schedule=E.buildFlockScheduleFromBatch(savedModel,saleBatch,{asOfDate:saleDate});
   calculation=E.calculate(schedule.model,{flockEvents:schedule.flockEvents,farmFormulas:window.AgriPredictFeed?.state?.formulas||[]});
  }catch(error){fail(error.message);return;}
  for(const week of calculation.weeks)for(const day of week.dailyRows){
   if(day.ageDay<=saleAge){
    if(day.feedKg==null||week.costPerKg==null){fail("The saved plan is missing intake, live-bird or formula information for flock day "+day.ageDay+". Complete the entries first.");return;}
    feedCostTotal+=day.feedKg*week.costPerKg;
   }
  }
  feedSourceLabel="saved farmer-entered feeding plan";
 }
 const saleCostRaw=$("#bwiModalSale").value,marginRaw=$("#bwiModalMargin").value;
 if(saleCostRaw===""||!Number.isFinite(Number(saleCostRaw))||Number(saleCostRaw)<0||!Number.isFinite(Number(marginRaw))||Number(marginRaw)<0||Number(marginRaw)>=100){fail("Enter actual sale/handling cost and a markup from 0% to below 100%.");return;}
 let allocation;
 try{allocation=E.calculateBatchCostAllocation({batch,saleDate,feedCostTotal,saleCostPerBird:Number(saleCostRaw),allCostsConfirmed:true});}
 catch(error){fail(error.message);return;}
 if(quantity>allocation.liveBirds){fail("The requested sale quantity exceeds live birds ("+allocation.liveBirds+"). Check earlier sales, mortality and additions.");return;}
 const margin=Number(marginRaw),recommended=Math.ceil(allocation.breakEvenPerBird*(1+margin/100)),entered=Number($("#record-unitPrice")?.value||0);
 $("#bwiSaleAgeDays").value=String(saleAge);$("#bwiFeedCostPerBird").value=String(allocation.allocatedFeedCostPerBird);$("#bwiBreakEvenPrice").value=String(allocation.breakEvenPerBird);$("#bwiRecommendedPrice").value=String(recommended);$("#bwiSaleableBirds").value=String(allocation.saleableBirds);$("#bwiAllocatedChickCost").value=String(allocation.allocatedChickCostPerBird);$("#bwiAllocatedOtherCost").value=String(allocation.allocatedOtherCostPerBird);$("#bwiFeedCostTotal").value=String(feedCostTotal);
 text.textContent="Sale age: "+saleAge+" days. Feed source: "+feedSourceLabel+". Feed cost allocated: "+money(allocation.allocatedFeedCostPerBird)+"/saleable bird. Chick allocation: "+money(allocation.allocatedChickCostPerBird)+". Other recorded costs: "+money(allocation.allocatedOtherCostPerBird)+". Break-even: "+money(allocation.breakEvenPerBird)+"/bird. Suggested price with "+margin+"% markup: "+money(recommended)+"/bird."+(entered>0&&entered<allocation.breakEvenPerBird?" WARNING: entered price is below break-even.":"");
 apply.disabled=false;apply.dataset.price=String(recommended);
}
function installSaleAssistant(){
 const fields=$("#recordFields");if(!fields||typeof MutationObserver==="undefined")return;
 new MutationObserver(()=>attachSaleAssistant()).observe(fields,{childList:true});
 document.addEventListener("fratel:workbook-model-ready",calculateModalSale);
 document.addEventListener("input",event=>{if(event.target.closest("#bwiSaleAssist")||["record-date","record-quantity","record-unitPrice"].includes(event.target.id))calculateModalSale();});
 document.addEventListener("change",event=>{if(event.target.closest("#bwiSaleAssist")||["record-date","record-quantity","record-unitPrice"].includes(event.target.id))calculateModalSale();});
 document.addEventListener("click",event=>{
  if(event.target.closest("#bwiApplySalePrice")){
   const price=Number($("#bwiApplySalePrice").dataset.price||0);
   if(price>0){$("#record-unitPrice").value=String(price);const q=Number($("#record-quantity").value||0);if($("#record-amount")&&!Number($("#record-amount").value))$("#record-amount").value=String(price*q);calculateModalSale();}
  }
 });
}
function init(){
 const setup=()=>{
  fill();render();syncFlock();installSaleAssistant();
  document.addEventListener("agripredict:broiler-data-updated",()=>{syncFlock();render();calculateModalSale();});
  document.addEventListener("agripredict:feed-data-updated",()=>render());
  const planner=$("#feedPlannerPage");
  if(planner&&!planner.dataset.bwiInteractionsBound){
   planner.dataset.bwiInteractionsBound="true";
   planner.addEventListener("change",event=>{
    const target=event.target;
    try{
     if(target.dataset.weekFormula!==undefined){
      const index=Number(target.dataset.weekFormula);
      if(!Number.isInteger(index)||index<0||index>=model.weeklySchedule.length)throw new Error("Choose a valid feeding week.");
      model.weeklySchedule[index].farmFormulaId=target.value||null;render();
      $("#bwiMsg").textContent=target.value?"Farmer-created formula assigned. Save to retain the assignment.":"Formula assignment removed. Feed cost will remain unavailable.";return;
     }
     if(target.id==="bwiFlockSource"){renderManualBirdCounts();render();$("#bwiMsg").textContent=target.value==="manual"?"Manual mode: enter current flock age, target harvest age and actual weekly starting birds.":"Using selected batch records.";return;}
     if(target.id==="bwiManualCurrentAge"){
      const value=target.value===""?null:Number(target.value);
      if(value!=null&&(!Number.isInteger(value)||value<=0))throw new Error("Enter the current flock age as a positive whole number of days.");
      render();return;
     }
     if(target.id==="bwiManualTargetAge"){
      const value=target.value===""?null:Number(target.value);
      if(value!=null&&(!Number.isInteger(value)||value<=0))throw new Error("Enter the target harvest age as a positive whole number of days.");
      model.planEndAgeDays=value;render();return;
     }
     if(target.dataset.intakeDay!==undefined||target.dataset.birds!==undefined){update(target);return;}
     if(["bwiSellWeek","bwiSellBirds","bwiChick","bwiExtraFeedCost","bwiOther","bwiMortality","bwiSaleCost","bwiMargin"].includes(target.id))sale();
    }catch(error){$("#bwiMsg").textContent="Could not apply that planner entry: "+error.message;}
   },true);
   planner.addEventListener("input",event=>{
    const target=event.target;
    if(["bwiSellBirds","bwiChick","bwiExtraFeedCost","bwiOther","bwiMortality","bwiSaleCost","bwiMargin"].includes(target.id))sale();
   },true);
   planner.addEventListener("click",event=>{
    const target=event.target;
    if(target.closest("#bwiSave")){save();return;}
    if(target.closest("#bwiManageFormulas")){document.querySelector("[data-feed-tab='formulation']")?.click();return;}
    const tab=target.closest("[data-week-nav]");
    if(tab){const next=Number(tab.dataset.weekNav);if(Number.isInteger(next)&&next>=1&&next<=model.weeklySchedule.length){expandedWeek=next;render();}}
   },true);
  }
  document.addEventListener("click",event=>{if(event.target.closest('[data-view="feed-planner"]'))setTimeout(()=>{render();syncFlock();},0);});
  document.addEventListener("change",event=>{if(event.target.id==="batchSelect"){syncFlock();render();calculateModalSale();}});
  load();
 };
 mount();
 if(!$("#feedPlannerPage")){
  if(typeof MutationObserver==="undefined")return;
  const observer=new MutationObserver(()=>{mount();if($("#feedPlannerPage")){observer.disconnect();setup();}});
  observer.observe(document.documentElement,{childList:true,subtree:true});return;
 }
 setup();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
window.FratelBroilerWorkbookUI=Object.freeze({getModel:()=>JSON.parse(JSON.stringify(model)),calculate:()=>result,refresh:render,isReady:()=>modelReady});
})();
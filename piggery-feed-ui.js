/* FratelAgriPredict — Piggery Feed Management interface.
   Formula-first workflow. All feed transactions use the Piggery enterprise. */
(() => {
"use strict";
const APP=window.PiggeryFeed;
if(!APP){console.error("Piggery feed engine is missing.");return;}
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const n=v=>Number.isFinite(Number(v))?Number(v):0;
const fmt=v=>n(v).toLocaleString("en-UG",{maximumFractionDigits:3});
const money=v=>"UGX "+Math.round(n(v)).toLocaleString("en-UG");
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
const date=v=>v?new Date(v+"T00:00:00").toLocaleDateString("en-UG",{day:"numeric",month:"short",year:"numeric"}):"—";
const groups=[["piglets","Piglets / creep feed"],["weaners","Weaners"],["growers","Growers"],["finishers","Finishers"],["boars","Breeding boars"],["gilts","Replacement gilts"],["openSows","Open / served sows"],["gestatingSows","Pregnant mothers"],["lactatingSows","Lactating sows"],["drySows","Dry / resting mothers"],["unclassifiedSows","Unclassified mothers"],["custom","Custom formula"]];
const groupLabel=k=>groups.find(x=>x[0]===k)?.[1]||k||"Unassigned";
let host=null,tab="variables",draft={name:"",stage:"custom",targetWeight:"",notes:"",items:[]},editingId=null,busy=false,timer=null;
let variablesSaveTimer=null,variablesSavePromise=null,variablesEditRevision=0,variablesSavedRevision=0,localDraftRestoredOwner="";
const formulas=()=>APP.state.formulas.filter(x=>x.status==="active");
const ingredients=()=>APP.state.ingredients.filter(x=>x.active!==false);
const batches=()=>APP.state.batches||[];
const formulaOptions=()=>formulas().map(f=>[f.id,f.name+" · "+groupLabel(f.stage)+" · "+money(f.costPerKg)+"/kg"]);
const ingredientOptions=()=>ingredients().map(i=>[i.id,i.name+" · "+money(i.currentPrice)+"/kg"]);
const batchOptions=()=>batches().filter(b=>!["closed","completed"].includes(b.status)).map(b=>[b.id,b.name+" · "+(b.kind||"pig batch")]);
function notify(msg,error=false){const el=$("#pigNotice");if(!el)return;el.textContent=msg;el.hidden=false;el.dataset.kind=error?"error":"success";clearTimeout(timer);timer=setTimeout(()=>el.hidden=true,5000);}
function btn(label,attrs="",kind="outline"){return '<button type="button" class="pig-btn pig-btn-'+kind+'" '+attrs+'>'+label+'</button>';}
function input(name,label,type,value="",attrs=""){return '<label class="pig-form-field"><span>'+esc(label)+'</span><input name="'+esc(name)+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></label>';}
function select(name,label,options,value="",attrs=""){return '<label class="pig-form-field"><span>'+esc(label)+'</span><select name="'+esc(name)+'" '+attrs+'>'+options.map(x=>'<option value="'+esc(x[0])+'" '+(x[0]===value?"selected":"")+'>'+esc(x[1])+'</option>').join("")+'</select></label>';}

function selectHtml(name,options,value="",attrs=""){
 return '<select name="'+esc(name)+'" '+(attrs||"")+'>'+options.map(option=>'<option value="'+esc(option[0])+'" '+(String(option[0])===String(value)?"selected":"")+'>'+esc(option[1])+'</option>').join("")+'</select>';
}

function panel(title,desc,body){return '<section class="pig-panel pig-feed-panel"><div class="pig-panel-heading"><div><h2>'+title+'</h2><p>'+desc+'</p></div></div>'+body+'</section>';}
function groupOptions(batch){
 if(!batch)return [];
 if(batch.kind!=="mothers")return [[batch.kind,groupLabel(batch.kind)]];
 const sows=Array.isArray(batch.sows)?batch.sows:[];
 const rows=[["openSows",sows.filter(s=>["open","served","uncertain"].includes(s.status)).length],["gestatingSows",sows.filter(s=>s.status==="pregnant").length],["lactatingSows",sows.filter(s=>s.status==="lactating").length],["drySows",sows.filter(s=>s.status==="dry").length],["unclassifiedSows",Math.max(0,n(batch.initialBirds)-sows.length)]].filter(x=>x[1]>0);
 return rows.length?rows.map(x=>[x[0],groupLabel(x[0])+" · "+x[1]+" sows"]):[["unclassifiedSows","Unclassified mothers"]];
}
function tabs(){
 const rows=[["variables","Variables"],["formulas","Formulas"],["ingredients","Ingredients"],["purchases","Purchases"],["inventory","Inventory"],["production","Production"],["allocations","Allocation"],["consumption","Daily use"]];
 return '<div class="pig-feed-tabs">'+rows.map(x=>'<button type="button" data-pig-feed-tab="'+x[0]+'" class="'+(tab===x[0]?"active":"")+'">'+x[1]+'</button>').join("")+'</div>';
}
function preview(){
 let weight=0,cost=0,missing=[];
 for(const item of draft.items){const ing=APP.getIngredient(item.ingredientId),qty=n(item.quantity),price=ing?.currentPrice;weight+=qty;if(price===null||price===undefined||price==="")missing.push(ing?.name||"Ingredient");else cost+=qty*n(price);}
 return {weight,cost,perKg:missing.length||weight<=0?null:cost/weight,missing};
}
function formulaEditor(){
 const p=preview();
 const lines=draft.items.map((item,i)=>{const ing=APP.getIngredient(item.ingredientId);return '<tr><td><b>'+esc(ing?.name||item.name||"Ingredient")+'</b></td><td><input type="number" min="0.001" step="0.001" value="'+esc(item.quantity)+'" data-draft-qty="'+i+'" aria-label="Ingredient quantity in kilograms"> kg</td><td>'+money(ing?.currentPrice)+'</td><td>'+money(n(item.quantity)*n(ing?.currentPrice))+'</td><td>'+btn("Remove",'data-remove-draft="'+i+'"')+'</td></tr>';}).join("");
 const catalogue=ingredients().map(ing=>'<div class="pig-feed-catalogue-row"><div><b>'+esc(ing.name)+'</b><small>'+esc(ing.category||"Other")+' · '+money(ing.currentPrice)+'/kg · '+fmt(APP.rawStock(ing.id))+' kg in store</small></div><div class="pig-feed-add-control"><input type="number" min="0.001" step="0.001" value="1" data-library-qty="'+esc(ing.id)+'" aria-label="Quantity to add in kilograms">'+btn("Add",'data-add-draft="'+esc(ing.id)+'"',"primary")+'</div></div>').join("");
 const opts=groups;
 return '<form id="pigFeedFormulaForm" class="pig-feed-form"><div class="pig-feed-form-grid">'+
 input("formulaName","Formula name","text",draft.name,"required placeholder='Enter a farm formula name'")+
 select("formulaStage","Intended pig group / use",opts,draft.stage)+
 input("targetWeight","Recipe batch size (kg)","number",draft.targetWeight,"min='0.001' step='0.001' placeholder='Optional; defaults to recipe total'")+
 input("formulaNotes","Notes (optional)","text",draft.notes,"placeholder='Purpose, source or version notes'")+
 '</div><h3>Recipe ingredients</h3><div class="pig-table-wrap"><table class="pig-table pig-feed-table"><thead><tr><th>Ingredient</th><th>Quantity</th><th>Price/kg</th><th>Line cost</th><th></th></tr></thead><tbody>'+(lines||'<tr><td colspan="5" class="pig-table-empty">Add registered ingredients below to build this recipe.</td></tr>')+'</tbody></table></div>'+
 '<div class="pig-feed-summary-row"><div><small>Recipe weight</small><b>'+fmt(p.weight)+' kg</b></div><div><small>Recipe cost</small><b>'+money(p.cost)+'</b></div><div><small>Cost per kg</small><b>'+(p.perKg===null?"Not available":money(p.perKg))+'</b></div></div>'+
 (p.missing.length?'<p class="pig-footnote pig-feed-warning">Missing ingredient prices: '+esc(p.missing.join(", "))+'. Cost per kg is not confirmed until all prices are entered.</p>':"")+
 '<div class="pig-feed-form-actions">'+btn("New formula",'data-new-formula')+'<button class="pig-btn pig-btn-primary" type="submit">'+(editingId?"Save new version":"Save formula")+'</button></div>'+
 '<p class="pig-footnote">Saving a recipe does not consume stock. Ingredient stock is checked at production. Editing creates a new version, preserving earlier recipe and production records.</p></form>'+
 '<div class="pig-subsection"><h3>Registered ingredients</h3><p class="pig-footnote">Only ingredients entered by the farmer appear here. No standard feed ingredients or prices are inserted.</p><div class="pig-feed-catalogue">'+(catalogue||'<p class="pig-empty-inline">Register the first ingredient under Ingredients.</p>')+'</div></div>';
}

const GROWOUT_WEEKS=30;
const GROWOUT_KINDS=new Set(["piglets","weaners","growers","finishers"]);
const formulaProfile=()=>APP.getFeedingProfile();
function variableSaveStatus(message){const status=$("#pigVariablesSaveStatus");if(status)status.textContent=message;}
function variableDraftKey(){
 const owner=APP.state?.ownerId;
 return owner?"fratel_piggery_variables_draft_v1:"+String(owner):"";
}
function cacheVariablesDraft(){
 const key=variableDraftKey();if(!key)return;
 try{localStorage.setItem(key,JSON.stringify({ownerId:String(APP.state.ownerId),savedAt:Date.now(),profile:formulaProfile()}));}catch(_error){}
}
function clearVariablesDraft(){
 const key=variableDraftKey();if(!key)return;
 try{localStorage.removeItem(key);}catch(_error){}
}
function restoreLocalVariablesDraft(){
 const owner=APP.state?.ownerId;if(!owner||localDraftRestoredOwner===String(owner))return;
 localDraftRestoredOwner=String(owner);
 const key=variableDraftKey();if(!key)return;
 try{
  const raw=localStorage.getItem(key);if(!raw)return;
  const saved=JSON.parse(raw),profile=saved?.profile;
  if(String(saved?.ownerId)!==String(owner)||!Array.isArray(profile?.growOut?.dailyIntakeKgPerHead)||!profile?.breeding?.groups)return;
  const current=formulaProfile();
  current.version=profile.version||current.version;
  current.growOut=profile.growOut;
  current.breeding=profile.breeding;
  if(profile.legacy)current.legacy=profile.legacy;
  scheduleVariablesAutosave(100);
  variableSaveStatus("Recovered unsaved changes from this browser. Saving them to your farm account…");
 }catch(_error){}
}
function scheduleVariablesAutosave(delay=700){
 cacheVariablesDraft();
 variablesEditRevision++;
 variableSaveStatus("Change detected — saving automatically to your farm account…");
 clearTimeout(variablesSaveTimer);
 variablesSaveTimer=setTimeout(()=>{saveVariablesNow().catch(()=>{});},delay);
}
function saveVariablesNow(force=false){
 clearTimeout(variablesSaveTimer);variablesSaveTimer=null;
 if(force&&variablesEditRevision===variablesSavedRevision)variablesEditRevision++;
 if(variablesSavePromise)return variablesSavePromise;
 const task=(async()=>{
  try{
   while(variablesSavedRevision<variablesEditRevision){
    const savingRevision=variablesEditRevision;
    variableSaveStatus("Saving Variables to your farm account…");
    await APP.saveFeedingProfile(formulaProfile());
    variablesSavedRevision=savingRevision;
   }
   clearVariablesDraft();
   variableSaveStatus("Saved to your farm account. It is now safe to refresh.");
   return true;
  }catch(error){
   variableSaveStatus("Auto-save failed: "+(error.message||"Check your connection.")+" Your edits remain on screen; press Save Variables to retry.");
   throw error;
  }
 })();
 variablesSavePromise=task.finally(()=>{variablesSavePromise=null;});
 return variablesSavePromise;
}
const formulaForId=id=>formulas().find(x=>x.id===id)||null;
const costForFormula=id=>{const f=formulaForId(id);return f&&n(f.costPerKg)>0?n(f.costPerKg):null;};
const formulaSelectOptions=()=>[['',"Select a saved formula"],...formulaOptions()];
function activeVariablesBatches(){return batches().filter(b=>!["closed","completed"].includes(b.status));}
function currentGrowoutCounts(){
 const E=window.FratelPiggeryEngine,counts=Array(GROWOUT_WEEKS+1).fill(0);
 let total=0,unknownAge=0,outsideRange=0;
 activeVariablesBatches().filter(b=>GROWOUT_KINDS.has(b.kind)).forEach(batch=>{
  const heads=E?E.currentCount(batch):Math.max(0,n(batch.initialBirds));
  if(!heads)return;total+=heads;
  const age=E?E.batchAgeWeeks(batch,today()):null;
  if(age===null||age===undefined||!Number.isFinite(Number(age))){unknownAge+=heads;return;}
  const week=Math.floor(Number(age))+1;
  if(week<1||week>GROWOUT_WEEKS){outsideRange+=heads;return;}
  counts[week]+=heads;
 });
 return {counts,total,unknownAge,outsideRange};
}
function daysFromDate(value){
 if(!value||!/^\d{4}-\d{2}-\d{2}$/.test(String(value)))return null;
 const a=new Date(value+"T00:00:00Z"),b=new Date(today()+"T00:00:00Z");
 const days=Math.floor((b-a)/86400000)+1;
 return days>=1?days:null;
}
function breedingCounts(){
 const E=window.FratelPiggeryEngine;
 const groups={boars:0,gilts:0,openSows:0,lactatingSows:0,drySows:0,unclassifiedSows:0};
 const gestationDays=Array(115).fill(0),lactationDays=Array(35).fill(0);
 let total=0,gestationUnknown=0,lactationUnknown=0,gestationLate=0,lactationLate=0,estimatedGestation=0,excessSows=0;
 activeVariablesBatches().forEach(batch=>{
  const heads=E?E.currentCount(batch):Math.max(0,n(batch.initialBirds));if(!heads)return;
  if(batch.kind==="boars"){groups.boars+=heads;total+=heads;return;}
  if(batch.kind==="gilts"){groups.gilts+=heads;total+=heads;return;}
  if(batch.kind!=="mothers")return;
  total+=heads;
  const sows=Array.isArray(batch.sows)?batch.sows:[];
  if(sows.length>heads)excessSows+=sows.length-heads;
  const registered=Math.min(heads,sows.length);
  sows.slice(0,registered).forEach(sow=>{
   const status=String(sow.status||"open");
   if(status==="pregnant"){
    let day=daysFromDate(sow.lastMatingDate);
    if(day===null&&Number(sow.gestationWeek)>0){day=Math.floor((Number(sow.gestationWeek)-1)*7)+1;estimatedGestation++;}
    if(day===null){gestationUnknown++;return;}
    if(day>115){gestationLate++;return;}gestationDays[day-1]++;
   }else if(status==="lactating"){
    groups.lactatingSows++;
    const day=daysFromDate(sow.lastFarrowingDate);
    if(day===null){lactationUnknown++;return;}
    if(day>35){lactationLate++;return;}lactationDays[day-1]++;
   }else if(status==="dry")groups.drySows++;
   else if(["open","served","uncertain"].includes(status))groups.openSows++;
   else groups.unclassifiedSows++;
  });
  groups.unclassifiedSows+=Math.max(0,heads-registered);
 });
 return {groups,gestationDays,lactationDays,total,gestationUnknown,lactationUnknown,gestationLate,lactationLate,estimatedGestation,excessSows};
}
function variableFormulaSelect(value,attribute){
 return selectHtml("formulaId",formulaSelectOptions(),value,attribute||"");
}
function stageForWeek(profile,week){
 return (profile.growOut.stages||[]).find(stage=>week>=Number(stage.startWeek)&&week<=Number(stage.endWeek))||null;
}
function stageConfigurationRows(profile){
 return profile.growOut.stages.map(stage=>{
  const cost=costForFormula(stage.formulaId);
  const range=stage.startWeek===stage.endWeek?"Week "+stage.startWeek:"Weeks "+stage.startWeek+"–"+stage.endWeek;
  return '<tr><td><b>'+esc(stage.name)+'</b><small>'+range+'</small></td>'+
   '<td><input type="number" min="1" max="30" step="1" data-stage-start="'+esc(stage.id)+'" value="'+esc(stage.startWeek)+'"></td>'+
   '<td><input type="number" min="1" max="30" step="1" data-stage-end="'+esc(stage.id)+'" value="'+esc(stage.endWeek)+'"></td>'+
   '<td>'+variableFormulaSelect(stage.formulaId,'data-stage-formula="'+esc(stage.id)+'"')+'</td>'+
   '<td>'+(cost===null?"Not available":money(cost)+"/kg")+'</td></tr>';
 }).join("");
}
function growoutRow(profile,live,week){
 const raw=profile.growOut.dailyIntakeKgPerHead[week-1],intake=raw==null||raw===""?null:Number(raw);
 const heads=live.counts[week]||0,stage=stageForWeek(profile,week),cost=stage?costForFormula(stage.formulaId):null;
 const daily=intake===null?null:intake*heads,weekly=intake===null?null:intake*7;
 const weekTotal=weekly===null?null:weekly*heads;
 const dayCost=daily===null||cost===null?null:daily*cost;
 return '<tr data-growout-row="'+week+'"><td><b>Week '+week+'</b></td><td>'+(stage?esc(stage.name):'<span class="pig-variable-missing">Not assigned</span>')+'</td>'+
  '<td><input type="number" min="0.001" step="0.001" inputmode="decimal" data-growout-week="'+week+'" value="'+(intake===null?"":esc(intake))+'" aria-label="Week '+week+' daily intake per pig in kg"></td>'+
  '<td data-growout-grams="'+week+'">'+(intake===null?"—":fmt(intake*1000)+" g")+'</td>'+
  '<td data-growout-heads="'+week+'">'+fmt(heads)+'</td>'+
  '<td data-growout-daily="'+week+'">'+(daily===null?"—":fmt(daily)+" kg")+'</td>'+
  '<td data-growout-weekly-head="'+week+'">'+(weekly===null?"—":fmt(weekly)+" kg")+'</td>'+
  '<td data-growout-weekly="'+week+'">'+(weekTotal===null?"—":fmt(weekTotal)+" kg")+'</td>'+
  '<td data-growout-cost="'+week+'">'+(dayCost===null?(heads?"Not available":"—"):money(dayCost))+'</td></tr>';
}
function growoutStats(profile,live){
 let dailyFeed=0,dailyCost=0,missingIntake=0,missingFormula=0;
 for(let week=1;week<=30;week++){
  const heads=live.counts[week]||0;if(!heads)continue;
  const intake=profile.growOut.dailyIntakeKgPerHead[week-1],stage=stageForWeek(profile,week);
  if(intake==null||intake===""){missingIntake+=heads;continue;}
  const feed=Number(intake)*heads;dailyFeed+=feed;
  const cost=stage?costForFormula(stage.formulaId):null;
  if(cost===null){missingFormula+=heads;continue;}dailyCost+=feed*cost;
 }
 return {dailyFeed,dailyCost,missingIntake,missingFormula};
}
function breedingGroupRow(profile,count,key,label){
 if(key==="lactatingSows"){
  const heads=count.groups.lactatingSows||0;
  return '<tr data-sow-group-row="lactatingSows"><td><b>'+label+'</b></td><td data-sow-heads="lactatingSows">'+fmt(heads)+'</td><td colspan="5"><span class="pig-footnote">Daily intake and formula are managed in the Lactation section below, by day after farrowing.</span></td></tr>';
 }
 const row=profile.breeding.groups[key]||(profile.breeding.groups[key]={dailyIntakeKgPerHead:null,formulaId:""});
 const heads=count.groups[key]||0,intake=row.dailyIntakeKgPerHead===""?null:row.dailyIntakeKgPerHead;
 const feed=intake==null?null:Number(intake)*heads,cost=costForFormula(row.formulaId);
 const dayCost=feed===null||cost===null?null:feed*cost;
 return '<tr data-sow-group-row="'+key+'"><td><b>'+label+'</b></td><td data-sow-heads="'+key+'">'+fmt(heads)+'</td>'+
  '<td><input type="number" min="0.001" step="0.001" inputmode="decimal" data-sow-group-intake="'+key+'" value="'+(intake==null?"":esc(intake))+'" aria-label="'+label+' daily intake per head in kg"></td>'+
  '<td data-sow-group-grams="'+key+'">'+(intake==null?"—":fmt(Number(intake)*1000)+" g")+'</td>'+
  '<td data-sow-group-feed="'+key+'">'+(feed===null?"—":fmt(feed)+" kg")+'</td>'+
  '<td>'+variableFormulaSelect(row.formulaId,'data-sow-group-formula="'+key+'"')+'</td>'+
  '<td data-sow-group-cost="'+key+'">'+(dayCost===null?(heads?"Not available":"—"):money(dayCost))+'</td></tr>';
}
function sowCurveRows(profile,count,type){
 const size=type==="gestation"?115:35,values=profile.breeding[type].dailyIntakeKgPerHead;
 const counts=type==="gestation"?count.gestationDays:count.lactationDays,rows=[];
 for(let day=1;day<=size;day++){
  const raw=values[day-1],intake=raw==null||raw===""?null:Number(raw),heads=counts[day-1]||0;
  const feed=intake===null?null:intake*heads,cost=costForFormula(profile.breeding[type].formulaId);
  const dayCost=feed===null||cost===null?null:feed*cost;
  rows.push('<tr data-sow-curve-row="'+type+'" data-sow-day="'+day+'"><td>Day '+day+'</td>'+
   '<td><input type="number" min="0.001" step="0.001" inputmode="decimal" data-sow-day-intake="'+type+':'+day+'" value="'+(intake===null?"":esc(intake))+'" aria-label="'+type+' day '+day+' daily ration per sow in kg"></td>'+
   '<td data-sow-day-grams="'+type+':'+day+'">'+(intake===null?"—":fmt(intake*1000)+" g")+'</td>'+
   '<td data-sow-day-heads="'+type+':'+day+'">'+fmt(heads)+'</td>'+
   '<td data-sow-day-feed="'+type+':'+day+'">'+(feed===null?"—":fmt(feed)+" kg")+'</td>'+
   '<td data-sow-day-cost="'+type+':'+day+'">'+(dayCost===null?(heads?"Not available":"—"):money(dayCost))+'</td></tr>');
 }
 return rows.join("");
}
function variablesSummary(profile,live,grow,breed){
 let breedingFeed=0,breedingCost=0,missingIntake=0,missingFormula=0;
 ["boars","gilts","openSows","drySows","unclassifiedSows"].forEach(key=>{
  const heads=breed.groups[key]||0;if(!heads)return;
  const row=profile.breeding.groups[key]||{},intake=row.dailyIntakeKgPerHead,cost=costForFormula(row.formulaId);
  if(intake==null||intake===""){missingIntake+=heads;return;}
  const feed=Number(intake)*heads;breedingFeed+=feed;
  if(cost===null){missingFormula+=heads;return;}breedingCost+=feed*cost;
 });
 ["gestation","lactation"].forEach(type=>{
  const values=profile.breeding[type].dailyIntakeKgPerHead;
  const counts=type==="gestation"?breed.gestationDays:breed.lactationDays;
  const unknown=type==="gestation"?breed.gestationUnknown:breed.lactationUnknown;
  missingIntake+=unknown;
  values.forEach((value,index)=>{
   const heads=counts[index]||0;if(!heads)return;
   if(value==null||value===""){missingIntake+=heads;return;}
   const feed=Number(value)*heads;breedingFeed+=feed;
   const cost=costForFormula(profile.breeding[type].formulaId);
   if(cost===null){missingFormula+=heads;return;}breedingCost+=feed*cost;
  });
 });
 const feed=grow.dailyFeed+breedingFeed,cost=grow.dailyCost+breedingCost;
 return '<div class="pig-variable-kpis"><div><small>Live grow-out pigs</small><b>'+fmt(live.total)+'</b></div><div><small>Breeding stock / mothers</small><b>'+fmt(breed.total)+'</b></div><div><small>Known daily feed need</small><b>'+fmt(feed)+' kg</b></div><div><small>Known daily feed cost</small><b>'+money(cost)+'</b></div></div>'+
  '<p class="pig-variable-status" role="status">'+(missingIntake||missingFormula||live.unknownAge||live.outsideRange||breed.gestationUnknown||breed.lactationUnknown||breed.gestationLate||breed.lactationLate?"Some current animal groups are missing intake, age or formula information. Only known quantities and costs are totalled.":"Current live animal groups have intake and formula data recorded.")+
  (missingIntake?" Intake / stage-age data missing: "+fmt(missingIntake)+" animal(s).":"")+
  (missingFormula?" Active formula cost missing: "+fmt(missingFormula)+" animal(s).":"")+
  (live.unknownAge?" Grow-out age not recorded for "+fmt(live.unknownAge)+" pig(s).":"")+
  (live.outsideRange?" Grow-out animals outside Week 1–30: "+fmt(live.outsideRange)+".":"")+
  (breed.gestationUnknown?" Pregnant sows without service date or pregnancy week: "+fmt(breed.gestationUnknown)+".":"")+
  (breed.lactationUnknown?" Lactating sows without farrowing date: "+fmt(breed.lactationUnknown)+".":"")+
  (breed.gestationLate?" Gestating sows beyond Day 115: "+fmt(breed.gestationLate)+".":"")+
  (breed.lactationLate?" Lactating sows beyond Day 35: "+fmt(breed.lactationLate)+".":"")+
  (breed.estimatedGestation?" Gestation age estimated from pregnancy week for "+fmt(breed.estimatedGestation)+" sow(s).":"")+
  (breed.excessSows?" Registered sow profiles exceed the live mother count by "+fmt(breed.excessSows)+".":"")+'</p>';
}
function renderVariables(){
 const profile=formulaProfile(),live=currentGrowoutCounts(),breed=breedingCounts(),grow=growoutStats(profile,live);
 const weeks=Array.from({length:30},(_,i)=>growoutRow(profile,live,i+1)).join("");
 const groups=[
  ["boars","Breeding boars"],["gilts","Replacement gilts"],["openSows","Open / served sows"],["lactatingSows","Lactating sows"],["drySows","Dry / resting sows"],["unclassifiedSows","Unclassified mothers"]
 ].map(([k,label])=>breedingGroupRow(profile,breed,k,label)).join("");
 const stages=stageConfigurationRows(profile);
 return '<section class="pig-variable-intro"><div><span class="pig-eyebrow">PIGGERY · VARIABLES</span><h2>Daily feed intake and formula stages</h2><p>Enter what one pig consumes each day at its age. Animal counts come from farm records. FratelAgriPredict calculates total daily feed and cost using the selected formula.</p></div><div class="pig-variable-actions">'+btn("Clear intake values",'data-clear-variables')+'<button type="button" class="pig-btn pig-btn-primary" data-save-variables>Save Variables</button></div></section>'+
  '<div id="pigVariablesSummary">'+variablesSummary(profile,live,grow,breed)+'</div>'+
  panel("Grow-out pigs · daily intake by age week","Enter kg per pig per day. The weekly intake per pig and total weekly feed are calculated from 7 days. No example intake figures are prefilled.",
   '<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Feed stage</th><th>From week</th><th>To week</th><th>Saved formula</th><th>Formula cost/kg</th></tr></thead><tbody>'+stages+'</tbody></table></div><p class="pig-footnote">Stage names and week ranges follow the uploaded workbook as a starting structure. You can adjust the week bands and choose a farm formula for each stage.</p>'+
   '<div class="pig-table-wrap"><table class="pig-table pig-variable-intake-table"><thead><tr><th>Age</th><th>Stage</th><th>Daily intake (kg/pig)</th><th>Equivalent (g/pig/day)</th><th>Live pigs (automatic)</th><th>Daily feed for live pigs (kg)</th><th>Weekly intake per pig (kg)</th><th>Total weekly feed (kg)</th><th>Cost per day (UGX)</th></tr></thead><tbody>'+weeks+'</tbody></table></div>')+
  panel("Breeding stock · daily feed per animal","Boars, replacement gilts, open / served sows, lactating sows, dry sows and unclassified mothers are kept separate from the grow-out intake curve. Lactating sows use the separate day-after-farrowing intake curve below.",
   '<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Animal group</th><th>Live animals (automatic)</th><th>Daily intake (kg/head)</th><th>Equivalent (g/head/day)</th><th>Daily feed (kg)</th><th>Saved formula</th><th>Cost per day (UGX)</th></tr></thead><tbody>'+groups+'</tbody></table></div><p class="pig-footnote">Unclassified mothers are shown separately. Register and identify them under Breeding & reproduction before assigning a more specific feeding group.</p>')+
  panel("Pregnant mothers · gestation intake by day","Enter the daily ration for each day of pregnancy. The sow's service date counts her gestation day; a recorded pregnancy week is used only as an estimate when a date is missing.",
   '<div class="pig-variable-curve-heading"><b>Gestation formula</b>'+variableFormulaSelect(profile.breeding.gestation.formulaId,'data-sow-curve-formula="gestation"')+'</div><div class="pig-table-wrap"><table class="pig-table pig-variable-intake-table"><thead><tr><th>Gestation age</th><th>Daily intake (kg/sow)</th><th>Equivalent (g/sow/day)</th><th>Live sows (automatic)</th><th>Daily feed (kg)</th><th>Cost per day (UGX)</th></tr></thead><tbody>'+sowCurveRows(profile,breed,"gestation")+'</tbody></table></div>')+
  panel("Lactating sows · intake by day after farrowing","Enter the daily ration for each day after farrowing. Litter records supply the farrowing date used to calculate each sow's lactation day.",
   '<div class="pig-variable-curve-heading"><b>Lactation formula</b>'+variableFormulaSelect(profile.breeding.lactation.formulaId,'data-sow-curve-formula="lactation"')+'</div><div class="pig-table-wrap"><table class="pig-table pig-variable-intake-table"><thead><tr><th>Lactation age</th><th>Daily intake (kg/sow)</th><th>Equivalent (g/sow/day)</th><th>Live sows (automatic)</th><th>Daily feed (kg)</th><th>Cost per day (UGX)</th></tr></thead><tbody>'+sowCurveRows(profile,breed,"lactation")+'</tbody></table></div>')+
  '<p class="pig-variable-footnote">Technical feeding guidance is not inserted as a default ration. Enter the farm&#39;s actual feeding programme and select the matching saved feed formula. Changes are saved automatically after editing; wait for the saved confirmation before refreshing.</p><p id="pigVariablesSaveStatus" class="pig-variable-save-status" role="status" aria-live="polite">Your saved farm Variables are loaded. New edits will save automatically.</p>';
}
function refreshVariableSummary(){
 const target=$("#pigVariablesSummary");if(!target)return;
 const profile=formulaProfile(),live=currentGrowoutCounts(),breed=breedingCounts();
 target.innerHTML=variablesSummary(profile,live,growoutStats(profile,live),breed);
}
function updateVariableRow(type,key){
 const profile=formulaProfile();
 if(type==="grow"){
  const week=Number(key),row=$('[data-growout-row="'+week+'"]');if(!row)return;
  const intake=profile.growOut.dailyIntakeKgPerHead[week-1],heads=currentGrowoutCounts().counts[week]||0;
  const daily=intake==null||intake===""?null:Number(intake)*heads,stage=stageForWeek(profile,week);
  const cost=stage?costForFormula(stage.formulaId):null;
  const weekly=daily===null?null:daily*7;
  row.querySelector('[data-growout-grams]')?.replaceChildren(document.createTextNode(intake==null||intake===""?"—":fmt(Number(intake)*1000)+" g"));
  row.querySelector('[data-growout-daily]')?.replaceChildren(document.createTextNode(daily===null?"—":fmt(daily)+" kg"));
  row.querySelector('[data-growout-weekly-head]')?.replaceChildren(document.createTextNode(intake==null||intake===""?"—":fmt(Number(intake)*7)+" kg"));
  row.querySelector('[data-growout-weekly]')?.replaceChildren(document.createTextNode(weekly===null?"—":fmt(weekly)+" kg"));
  row.querySelector('[data-growout-cost]')?.replaceChildren(document.createTextNode(daily===null?(heads?"Not available":"—"):cost===null?"Not available":money(daily*cost)));
 }else if(type==="group"){
  const row=$('[data-sow-group-row="'+key+'"]');if(!row)return;
  const item=profile.breeding.groups[key],heads=breedingCounts().groups[key]||0,intake=item.dailyIntakeKgPerHead;
  const feed=intake==null||intake===""?null:Number(intake)*heads,cost=costForFormula(item.formulaId);
  row.querySelector('[data-sow-group-grams]')?.replaceChildren(document.createTextNode(intake==null||intake===""?"—":fmt(Number(intake)*1000)+" g"));
  row.querySelector('[data-sow-group-feed]')?.replaceChildren(document.createTextNode(feed===null?"—":fmt(feed)+" kg"));
  row.querySelector('[data-sow-group-cost]')?.replaceChildren(document.createTextNode(feed===null?(heads?"Not available":"—"):cost===null?"Not available":money(feed*cost)));
 }else if(type==="curve"){
  const [phase,dayText]=String(key).split(":"),day=Number(dayText),row=$('[data-sow-curve-row="'+phase+'"][data-sow-day="'+day+'"]');if(!row)return;
  const intake=profile.breeding[phase].dailyIntakeKgPerHead[day-1],breed=breedingCounts();
  const heads=(phase==="gestation"?breed.gestationDays:breed.lactationDays)[day-1]||0;
  const feed=intake==null||intake===""?null:Number(intake)*heads,cost=costForFormula(profile.breeding[phase].formulaId);
  row.querySelector('[data-sow-day-grams]')?.replaceChildren(document.createTextNode(intake==null||intake===""?"—":fmt(Number(intake)*1000)+" g"));
  row.querySelector('[data-sow-day-feed]')?.replaceChildren(document.createTextNode(feed===null?"—":fmt(feed)+" kg"));
  row.querySelector('[data-sow-day-cost]')?.replaceChildren(document.createTextNode(feed===null?(heads?"Not available":"—"):cost===null?"Not available":money(feed*cost)));
 }
 refreshVariableSummary();
 scheduleVariablesAutosave();
}
function onVariableInput(e){
 const target=e.target,profile=formulaProfile();
 if(target.matches("[data-growout-week]")){
  const week=Number(target.dataset.growoutWeek),raw=String(target.value||"").trim();
  if(week>=1&&week<=GROWOUT_WEEKS)profile.growOut.dailyIntakeKgPerHead[week-1]=raw===""?null:Number(raw);
  updateVariableRow("grow",week);return;
 }
 if(target.matches("[data-sow-group-intake]")){
  const key=target.dataset.sowGroupIntake,raw=String(target.value||"").trim();
  if(profile.breeding.groups[key])profile.breeding.groups[key].dailyIntakeKgPerHead=raw===""?null:Number(raw);
  updateVariableRow("group",key);return;
 }
 if(target.matches("[data-sow-day-intake]")){
  const [phase,dayText]=target.dataset.sowDayIntake.split(":"),day=Number(dayText),raw=String(target.value||"").trim();
  if(profile.breeding[phase]&&day>=1&&day<=profile.breeding[phase].dailyIntakeKgPerHead.length)profile.breeding[phase].dailyIntakeKgPerHead[day-1]=raw===""?null:Number(raw);
  updateVariableRow("curve",target.dataset.sowDayIntake);
 }
}
function renderFormulas(){
 const rows=formulas().map(f=>'<tr><td><b>'+esc(f.name)+'</b><small>'+esc(groupLabel(f.stage))+'</small></td><td>v'+n(f.version)+'</td><td>'+fmt(f.totalWeight)+' kg</td><td>'+money(f.costPerKg)+'/kg</td><td>'+f.items.length+'</td><td><button type="button" data-edit-formula="'+esc(f.id)+'">Edit</button> <button type="button" class="pig-danger-link" data-delete-formula="'+esc(f.id)+'">Delete</button></td></tr>').join("");
 return panel("Formula builder","Start with the exact ingredients, quantities and current landed prices used on this farm.",formulaEditor())+panel("Saved pig formulas","Version history is retained when a formula is revised.",'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Formula / group</th><th>Version</th><th>Recipe size</th><th>Cost/kg</th><th>Ingredients</th><th></th></tr></thead><tbody>'+(rows||'<tr><td colspan="6" class="pig-table-empty">No formulas saved yet.</td></tr>')+'</tbody></table></div>');
}
function renderIngredients(){
 const rows=APP.state.ingredients.map(i=>'<tr><td><b>'+esc(i.name)+'</b><small>'+esc(i.category||"Other")+'</small></td><td>'+esc(i.unit||"kg")+'</td><td>'+money(i.currentPrice)+'</td><td>'+fmt(APP.rawStock(i.id))+' kg</td><td>'+(i.active===false?"Archived":"Active")+'</td><td><button type="button" data-edit-ingredient="'+esc(i.id)+'">Edit price</button> <button type="button" class="pig-danger-link" data-delete-ingredient="'+esc(i.id)+'">Delete / archive</button></td></tr>').join("");
 const cats=[["energy","Energy"],["protein","Protein"],["minerals","Minerals"],["vitamins","Vitamins"],["amino_acids","Amino acids"],["fibre","Fibre / roughage"],["additives","Additives"],["other","Other"]];
 return panel("Register an ingredient","Enter ingredients actually used on this farm, with their current landed price.",'<form id="pigFeedIngredientForm" class="pig-feed-form-grid">'+input("name","Ingredient name","text","","required placeholder='e.g. Maize bran'")+select("category","Category",cats,"other")+input("unit","Purchase unit","text","kg","required")+input("currentPrice","Current landed price (UGX/kg)","number","","required min='0' step='0.01'")+input("protein","Crude protein (%)","number","","min='0' step='0.01' placeholder='Optional'")+input("energy","Energy (kcal/kg)","number","","min='0' step='0.01' placeholder='Optional'")+input("fibre","Crude fibre (%)","number","","min='0' step='0.01' placeholder='Optional'")+'<button class="pig-btn pig-btn-primary" type="submit">Save ingredient</button></form>')+
 panel("Ingredient catalogue","Price updates affect future formula calculations. Previously produced feed retains its cost snapshot.",'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Ingredient</th><th>Unit</th><th>Price/kg</th><th>Raw stock</th><th>Status</th><th></th></tr></thead><tbody>'+(rows||'<tr><td colspan="6" class="pig-table-empty">No ingredients entered.</td></tr>')+'</tbody></table></div>');
}
function renderPurchases(){
 const suppliers=APP.state.suppliers.filter(x=>x.active!==false).map(x=>[x.id,x.name]);
 const rows=APP.state.purchases.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(x=>'<tr><td>'+date(x.date)+'</td><td>'+esc(APP.getSupplier(x.supplierId)?.name||"—")+'</td><td>'+esc(APP.getIngredient(x.ingredientId)?.name||"—")+'</td><td>'+fmt(x.quantity)+' kg</td><td>'+money(x.landedUnitCost)+'</td><td>'+money(x.totalCost)+'</td><td>'+esc(x.paymentStatus||"")+'</td><td><button type="button" data-edit-purchase="'+esc(x.id)+'">Edit</button> <button type="button" data-delete-purchase="'+esc(x.id)+'" class="pig-danger-link">Delete</button></td></tr>').join("");
 return panel("Supplier register","Suppliers are available across the farm; purchases and stock are recorded against Piggery.",'<form id="pigFeedSupplierForm" class="pig-feed-form-grid">'+input("name","Supplier name","text","","required")+input("telephone","Telephone","tel","","placeholder='Optional'")+input("contact","Contact person","text","","placeholder='Optional'")+'<button class="pig-btn pig-btn-primary" type="submit">Save supplier</button></form>')+
 panel("Record an ingredient purchase","Purchases increase raw stock and update the landed ingredient price.",'<form id="pigFeedPurchaseForm" class="pig-feed-form-grid">'+select("supplierId","Supplier",suppliers)+select("ingredientId","Ingredient",ingredientOptions())+input("invoiceNumber","Invoice / reference","text","","placeholder='Optional'")+input("quantity","Quantity (kg)","number","","required min='0.001' step='0.001'")+input("unitPrice","Purchase price (UGX/kg)","number","","required min='0.01' step='0.01'")+input("transportCost","Transport (UGX)","number","0","min='0' step='0.01'")+input("otherCost","Other cost (UGX)","number","0","min='0' step='0.01'")+input("paidAmount","Amount paid now (UGX)","number","0","min='0' step='0.01'")+input("date","Purchase date","date",today(),"required")+'<button class="pig-btn pig-btn-primary" type="submit">Record purchase</button></form>')+
 panel("Purchase history","Review quantities, landed unit costs and payment status.",'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Date</th><th>Supplier</th><th>Ingredient</th><th>Quantity</th><th>Landed/kg</th><th>Total</th><th>Payment</th><th></th></tr></thead><tbody>'+(rows||'<tr><td colspan="8" class="pig-table-empty">No purchases recorded.</td></tr>')+'</tbody></table></div>');
}
function renderInventory(){
 const raw=ingredients().map(i=>'<tr><td><b>'+esc(i.name)+'</b></td><td>'+fmt(APP.rawStock(i.id))+' kg</td><td>'+money(i.currentPrice)+'/kg</td><td>'+money(Math.max(0,APP.rawStock(i.id))*n(i.currentPrice))+'</td></tr>').join("");
 const finished=APP.state.formulas.map(f=>'<tr><td><b>'+esc(f.name)+'</b><small>v'+n(f.version)+' · '+esc(groupLabel(f.stage))+'</small></td><td>'+fmt(APP.finishedStock(f.id))+' kg</td><td>'+money(f.costPerKg)+'/kg</td><td>'+money(Math.max(0,APP.finishedStock(f.id))*n(f.costPerKg))+'</td></tr>').join("");
 return panel("Stock adjustment","Use only for actual opening balances, corrections, wastage or other physical stock movements.",'<form id="pigFeedAdjustmentForm" class="pig-feed-form-grid">'+select("ingredientId","Ingredient",ingredients().map(i=>[i.id,i.name]))+select("type","Movement",[["adjustment_in","Increase stock"],["adjustment_out","Decrease / wastage"]],"adjustment_in")+input("quantity","Quantity (kg)","number","","required min='0.001' step='0.001'")+input("reference","Reason / reference","text","","placeholder='Optional'")+input("date","Date","date",today(),"required")+'<button class="pig-btn pig-btn-primary" type="submit">Save adjustment</button></form>')+
 panel("Raw ingredient inventory","Calculated from purchases, production use and stock adjustments.",'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Ingredient</th><th>Raw stock</th><th>Price/kg</th><th>Stock value</th></tr></thead><tbody>'+(raw||'<tr><td colspan="4">No ingredients registered.</td></tr>')+'</tbody></table></div>')+
 panel("Finished feed inventory","Feed is added here only after production is recorded.",'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Formula / version</th><th>Finished stock</th><th>Cost/kg</th><th>Store value</th></tr></thead><tbody>'+(finished||'<tr><td colspan="4">No formulas saved.</td></tr>')+'</tbody></table></div>');
}
function renderProduction(){
 const rows=APP.state.production.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(x=>'<tr><td>'+date(x.date)+'</td><td>'+esc(x.batchNumber||x.id.slice(0,8))+'</td><td>'+esc(APP.state.formulas.find(f=>f.id===x.formulaId)?.name||"—")+'</td><td>'+fmt(x.quantity)+' kg</td><td>'+money(x.productionCost)+'</td><td>'+money(x.costPerKg)+'/kg</td><td><button type="button" data-edit-production="'+esc(x.id)+'">Edit</button> <button type="button" data-delete-production="'+esc(x.id)+'" class="pig-danger-link">Delete</button></td></tr>').join("");
 return panel("Produce feed","Select a formula. The system scales its recipe, checks all raw ingredient balances, deducts ingredients and adds finished feed.",'<form id="pigFeedProductionForm" class="pig-feed-form-grid">'+select("formulaId","Formula",formulaOptions())+input("quantity","Production quantity (kg)","number","","required min='0.001' step='0.001'")+input("batchNumber","Production lot / reference","text","","placeholder='Optional'")+input("date","Production date","date",today(),"required")+'<button class="pig-btn pig-btn-primary" type="submit">Record production</button></form>')+
 panel("Production history","Cost per kg comes from the saved formula version used to make the feed.",'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Date</th><th>Lot</th><th>Formula</th><th>Quantity</th><th>Total cost</th><th>Cost/kg</th><th></th></tr></thead><tbody>'+(rows||'<tr><td colspan="7">No production recorded.</td></tr>')+'</tbody></table></div>');
}
function renderAllocations(){
 const rows=APP.state.allocations.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(x=>{const b=APP.getBatch(x.batchId),f=APP.state.formulas.find(z=>z.id===x.formulaId);return '<tr><td>'+date(x.date)+'</td><td>'+esc(b?.name||"—")+'</td><td>'+esc(groupLabel(x.animalGroup||b?.kind))+'</td><td>'+esc(f?.name||"—")+'</td><td>'+fmt(x.quantity)+' kg</td><td>'+money(x.costPerKg)+'/kg</td><td>'+money(x.totalCost)+'</td><td><button type="button" data-edit-allocation="'+esc(x.id)+'">Edit</button> <button type="button" class="pig-danger-link" data-delete-allocation="'+esc(x.id)+'">Delete</button></td></tr>';}).join("");
 return panel("Allocate finished feed","Allocation removes feed from the finished store and assigns its saved cost to the chosen pig batch and reproductive group.",'<form id="pigFeedAllocationForm" class="pig-feed-form-grid">'+select("batchId","Pig batch",batchOptions())+select("animalGroup","Feeding group",[])+select("formulaId","Finished feed / formula",formulaOptions())+input("quantity","Quantity to allocate (kg)","number","","required min='0.001' step='0.001'")+input("date","Allocation date","date",today(),"required")+'<button class="pig-btn pig-btn-primary" type="submit">Allocate feed</button></form>')+
 panel("Feed allocations","Consumed or transferred allocations retain their original cost. Unused allocations can be edited or returned to store.",'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Date</th><th>Batch</th><th>Group</th><th>Formula</th><th>Allocated</th><th>Cost/kg</th><th>Total</th><th></th></tr></thead><tbody>'+(rows||'<tr><td colspan="8">No allocations recorded.</td></tr>')+'</tbody></table></div>');
}
function renderConsumption(){
 const rows=APP.state.consumption.filter(x=>x.type==="feed").slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(x=>{const b=APP.getBatch(x.batchId),a=APP.state.allocations.find(z=>z.id===x.allocationId),f=APP.state.formulas.find(z=>z.id===a?.formulaId);return '<tr><td>'+date(x.date)+'</td><td>'+esc(b?.name||"—")+'</td><td>'+esc(groupLabel(x.animalGroup||a?.animalGroup||b?.kind))+'</td><td>'+esc(f?.name||"—")+'</td><td>'+fmt(x.quantity)+' kg</td><td>'+money(n(x.quantity)*n(a?.costPerKg))+'</td><td><button type="button" data-edit-consumption="'+esc(x.id)+'">Edit</button> <button type="button" class="pig-danger-link" data-delete-consumption="'+esc(x.id)+'">Delete</button></td></tr>';}).join("");
 const allocations=APP.state.allocations.map(a=>[a.id,(APP.getBatch(a.batchId)?.name||"Batch")+" · "+groupLabel(a.animalGroup)+" · "+(APP.state.formulas.find(f=>f.id===a.formulaId)?.name||"Feed")+" · "+fmt(APP.allocationRemaining(a))+" kg remaining"]);
 return panel("Record daily feed use","Enter actual feed used. This reduces the allocation balance and posts the feed cost into the selected pig batch history.",'<form id="pigFeedConsumptionForm" class="pig-feed-form-grid">'+select("batchId","Pig batch",batchOptions())+select("allocationId","Feed allocation",[])+input("quantity","Feed consumed (kg)","number","","required min='0.001' step='0.001'")+input("date","Consumption date","date",today(),"required")+'<button class="pig-btn pig-btn-primary" type="submit">Save daily use</button></form>')+
 panel("Daily feed records","Records can be corrected or deleted; the batch feed-cost entry is updated with the feed ledger.",'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Date</th><th>Batch</th><th>Group</th><th>Formula</th><th>Used</th><th>Cost</th><th></th></tr></thead><tbody>'+(rows||'<tr><td colspan="7">No daily feed use recorded.</td></tr>')+'</tbody></table></div>');
}
function updateGroupSelect(form){
 if(!form)return;const batch=batches().find(x=>x.id===form.elements.batchId.value),opts=groupOptions(batch),sel=form.elements.animalGroup,old=sel.value;
 sel.innerHTML=opts.map(x=>'<option value="'+esc(x[0])+'">'+esc(x[1])+'</option>').join("");if(opts.some(x=>x[0]===old))sel.value=old;
}
function updateAllocationSelect(form){
 if(!form)return;const id=form.elements.batchId.value;
 const opts=APP.state.allocations.filter(a=>a.batchId===id&&APP.allocationRemaining(a)>0.000001).map(a=>[a.id,(APP.state.formulas.find(f=>f.id===a.formulaId)?.name||"Feed")+" · "+groupLabel(a.animalGroup)+" · "+fmt(APP.allocationRemaining(a))+" kg left"]);
 const sel=form.elements.allocationId,old=sel.value;sel.innerHTML=opts.map(x=>'<option value="'+esc(x[0])+'">'+esc(x[1])+'</option>').join("");if(opts.some(x=>x[0]===old))sel.value=old;
}
async function syncBatchConsumption(record,removed=false){
 const batch=APP.getBatch(record.batchId);if(!batch)throw new Error("Pig batch not found for this feed-cost entry.");
 batch.records=Array.isArray(batch.records)?batch.records:[];
 const existing=batch.records.find(x=>x.id===record.id);
 if(removed)batch.records=batch.records.filter(x=>x.id!==record.id);
 else{
  const a=APP.state.allocations.find(x=>x.id===record.allocationId),f=APP.state.formulas.find(x=>x.id===a?.formulaId);
  const entry={id:record.id,type:"feed",date:record.date,quantity:n(record.quantity),amount:n(record.quantity)*n(a?.costPerKg),unitPrice:n(a?.costPerKg),feedType:f?.name||"Pig feed",source:"piggery-feed-management",description:"Feed consumed · "+groupLabel(record.animalGroup||a?.animalGroup||batch.kind),notes:record.notes||"Recorded through Piggery Feed Management"};
  if(existing)Object.assign(existing,entry);else batch.records.push(entry);
 }
 const saved=await window.FratelCloud.saveLivestockBatch(batch,"piggery");Object.assign(batch,saved);
 document.dispatchEvent(new CustomEvent("agripredict:piggery-feed-updated",{detail:{batchId:batch.id}}));
}
async function saveFormula(form){
 const name=form.elements.formulaName.value.trim();if(!name)throw new Error("Enter a formula name.");if(!draft.items.length)throw new Error("Add at least one ingredient.");
 const v={name,stage:form.elements.formulaStage.value,targetWeight:form.elements.targetWeight.value,notes:form.elements.formulaNotes.value,items:draft.items.map(x=>({ingredientId:x.ingredientId,quantity:n(x.quantity)}))};
 const saved=editingId?await APP.reviseFormula(editingId,v):await APP.createFormula(v);
 draft={name:"",stage:"custom",targetWeight:"",notes:"",items:[]};editingId=null;tab="formulas";draw();notify(saved.name+" saved. Ingredient stock was not deducted.");
}
async function submit(e){
 const form=e.target;if(!form.id||!form.id.startsWith("pigFeed"))return;e.preventDefault();if(busy)return;busy=true;
 const submit=form.querySelector('[type="submit"]');if(submit)submit.disabled=true;
 try{
  const v=Object.fromEntries(new FormData(form).entries());
  switch(form.id){
   case "pigFeedFormulaForm":await saveFormula(form);break;
   case "pigFeedIngredientForm":await APP.addIngredient(v);tab="ingredients";draw();notify(v.name+" added.");break;
   case "pigFeedSupplierForm":await APP.addSupplier(v);tab="purchases";draw();notify(v.name+" supplier saved.");break;
   case "pigFeedPurchaseForm":await APP.recordPurchase(v);tab="purchases";draw();notify("Purchase saved and raw stock updated.");break;
   case "pigFeedAdjustmentForm":await APP.addRawMovement(v);tab="inventory";draw();notify("Stock adjustment saved.");break;
   case "pigFeedProductionForm":await APP.produceFeed(v);tab="production";draw();notify("Production saved; raw stock deducted and finished feed added.");break;
   case "pigFeedAllocationForm":await APP.allocateFeed(v);tab="allocations";draw();notify("Feed allocated to pig batch.");break;
   case "pigFeedConsumptionForm":{const record=await APP.recordConsumption(v);await syncBatchConsumption(record);tab="consumption";draw();notify("Daily use and pig batch feed cost saved.");break;}
  }
 }catch(err){notify(err.message||"Feed record could not be saved.",true);if(submit)submit.disabled=false;}finally{busy=false;}
}
async function click(e){
 const t=e.target;
 const tabBtn=t.closest("[data-pig-feed-tab]");if(tabBtn){tab=tabBtn.dataset.pigFeedTab;draw();return;}
 if(t.closest("[data-pig-feed-refresh]")){try{if(tab==="variables")await saveVariablesNow();await APP.reload();APP.setBatches(batches());draw();notify("Piggery feed records refreshed.");}catch(err){notify(err.message||"Refresh cancelled. Your unsaved Variables remain in this browser.",true);}return;}
 if(t.closest("[data-save-variables]")){
  const button=t.closest("[data-save-variables]");if(button)button.disabled=true;
  try{await saveVariablesNow(true);notify("Piggery Variables saved.");}
  catch(err){notify(err.message||"Variables could not be saved.",true);}
  finally{if(button)button.disabled=false;}return;
 }
 if(t.closest("[data-clear-variables]")){
  if(!confirm("Clear all entered intake values and formula assignments? Changes are saved only after you press Save Variables."))return;
  const p=formulaProfile();p.growOut.dailyIntakeKgPerHead=Array(30).fill(null);p.growOut.stages.forEach(x=>x.formulaId="");
  Object.values(p.breeding.groups).forEach(x=>{x.dailyIntakeKgPerHead=null;x.formulaId="";});
  p.breeding.gestation.dailyIntakeKgPerHead=Array(115).fill(null);p.breeding.gestation.formulaId="";
  p.breeding.lactation.dailyIntakeKgPerHead=Array(35).fill(null);p.breeding.lactation.formulaId="";
  draw();scheduleVariablesAutosave(100);return;
 }
 const add=t.closest("[data-add-draft]");if(add){const id=add.dataset.addDraft,q=$('[data-library-qty="'+CSS.escape(id)+'"]'),qty=n(q?.value);if(!(qty>0))return notify("Enter an ingredient quantity greater than zero.",true);const old=draft.items.find(x=>x.ingredientId===id);if(old)old.quantity=n(old.quantity)+qty;else draft.items.push({ingredientId:id,quantity:qty});draw();return;}
 const remove=t.closest("[data-remove-draft]");if(remove){draft.items.splice(Number(remove.dataset.removeDraft),1);draw();return;}
 if(t.closest("[data-new-formula]")){draft={name:"",stage:"custom",targetWeight:"",notes:"",items:[]};editingId=null;draw();return;}
 const edit=t.closest("[data-edit-formula]");if(edit){const f=APP.state.formulas.find(x=>x.id===edit.dataset.editFormula);if(!f)return;editingId=f.id;draft={name:f.name,stage:f.stage,targetWeight:f.targetWeight??"",notes:f.notes||"",items:(f.items||[]).map(x=>({ingredientId:x.ingredientId,quantity:x.quantity}))};tab="formulas";draw();return;}
 const del=t.closest("[data-delete-formula]");if(del){if(!confirm("Delete or archive this formula? Linked production and stock history will be retained."))return;try{const result=await APP.deleteFormula(del.dataset.deleteFormula);draw();notify(result.archived?"Formula archived because it is linked.":"Formula deleted.");}catch(err){notify(err.message,true);}return;}
 const ie=t.closest("[data-edit-ingredient]");if(ie){const ing=APP.getIngredient(ie.dataset.editIngredient);if(!ing)return;const p=prompt("Current landed price per kg (UGX):",String(ing.currentPrice));if(p===null)return;try{await APP.updateIngredient(ing.id,{currentPrice:p});draw();notify("Ingredient price updated.");}catch(err){notify(err.message,true);}return;}
 const idel=t.closest("[data-delete-ingredient]");if(idel){const ing=APP.getIngredient(idel.dataset.deleteIngredient);if(!ing||!confirm("Delete or archive "+ing.name+"? Linked records will be retained."))return;try{const result=await APP.deleteIngredient(ing.id);draw();notify(result.archived?"Ingredient archived.":"Ingredient deleted.");}catch(err){notify(err.message,true);}return;}
 const pe=t.closest("[data-edit-purchase]");if(pe){const p=APP.state.purchases.find(x=>x.id===pe.dataset.editPurchase);if(!p)return;const q=prompt("Correct quantity (kg):",String(p.quantity));if(q===null)return;const price=prompt("Correct purchase price per kg (UGX):",String(p.unitPrice));if(price===null)return;try{await APP.updatePurchase(p.id,{...p,quantity:q,unitPrice:price});draw();notify("Purchase amended.");}catch(err){notify(err.message,true);}return;}
 const pd=t.closest("[data-delete-purchase]");if(pd){if(!confirm("Delete / void this purchase and reverse its stock movement?"))return;try{await APP.deletePurchase(pd.dataset.deletePurchase);draw();notify("Purchase deleted and stock reversed.");}catch(err){notify(err.message,true);}return;}
 const prod=t.closest("[data-edit-production]");if(prod){const p=APP.state.production.find(x=>x.id===prod.dataset.editProduction);if(!p)return;const q=prompt("Correct produced quantity (kg):",String(p.quantity));if(q===null)return;try{await APP.updateProduction(p.id,{quantity:q});draw();notify("Production updated.");}catch(err){notify(err.message,true);}return;}
 const pdel=t.closest("[data-delete-production]");if(pdel){if(!confirm("Delete this lot? Raw ingredients return only if finished feed remains available."))return;try{await APP.deleteProduction(pdel.dataset.deleteProduction);draw();notify("Production lot deleted and stock balanced.");}catch(err){notify(err.message,true);}return;}
 const ae=t.closest("[data-edit-allocation]");if(ae){const a=APP.state.allocations.find(x=>x.id===ae.dataset.editAllocation);if(!a)return;const q=prompt("Correct allocated quantity (kg):",String(a.quantity));if(q===null)return;try{await APP.updateAllocation(a.id,{batchId:a.batchId,formulaId:a.formulaId,animalGroup:a.animalGroup,quantity:q,date:a.date,notes:a.notes});draw();notify("Allocation updated.");}catch(err){notify(err.message,true);}return;}
 const ad=t.closest("[data-delete-allocation]");if(ad){if(!confirm("Delete this allocation? Only unused feed can be returned to store."))return;try{await APP.deleteAllocation(ad.dataset.deleteAllocation);draw();notify("Allocation deleted; unused stock returned.");}catch(err){notify(err.message,true);}return;}
 const ce=t.closest("[data-edit-consumption]");if(ce){const r=APP.state.consumption.find(x=>x.id===ce.dataset.editConsumption);if(!r)return;const q=prompt("Correct actual quantity consumed (kg):",String(r.quantity));if(q===null)return;try{const updated=await APP.updateConsumption(r.id,{quantity:q});await syncBatchConsumption(updated);draw();notify("Consumption and batch cost updated.");}catch(err){notify(err.message,true);}return;}
 const cd=t.closest("[data-delete-consumption]");if(cd){const r=APP.state.consumption.find(x=>x.id===cd.dataset.deleteConsumption);if(!r||!confirm("Delete this daily feed record and reverse its batch feed cost?"))return;try{await APP.deleteConsumption(r.id);await syncBatchConsumption(r,true);draw();notify("Daily use deleted and batch feed cost reversed.");}catch(err){notify(err.message,true);}return;}
}
function change(e){
 if(e.target.matches("[data-growout-week],[data-sow-group-intake],[data-sow-day-intake]")){scheduleVariablesAutosave(150);return;}
 if(e.target.matches("[data-draft-qty]")){const i=Number(e.target.dataset.draftQty);if(draft.items[i])draft.items[i].quantity=e.target.value;const p=preview(),sum=$("#pigFeedTabContent .pig-feed-summary-row");if(sum)sum.innerHTML='<div><small>Recipe weight</small><b>'+fmt(p.weight)+' kg</b></div><div><small>Recipe cost</small><b>'+money(p.cost)+'</b></div><div><small>Cost/kg</small><b>'+(p.perKg===null?"Not available":money(p.perKg))+'</b></div>';return;}
 if(e.target.matches("[data-stage-start]")||e.target.matches("[data-stage-end]")){
  const id=e.target.dataset.stageStart||e.target.dataset.stageEnd,stage=formulaProfile().growOut.stages.find(x=>x.id===id);
  if(stage){if(e.target.matches("[data-stage-start]"))stage.startWeek=Number(e.target.value);else stage.endWeek=Number(e.target.value);}
  scheduleVariablesAutosave();draw();return;
 }
 if(e.target.matches("[data-stage-formula]")){
  const stage=formulaProfile().growOut.stages.find(x=>x.id===e.target.dataset.stageFormula);
  if(stage)stage.formulaId=e.target.value;scheduleVariablesAutosave();draw();return;
 }
 if(e.target.matches("[data-sow-group-formula]")){
  formulaProfile().breeding.groups[e.target.dataset.sowGroupFormula].formulaId=e.target.value;scheduleVariablesAutosave();draw();return;
 }
 if(e.target.matches("[data-sow-curve-formula]")){
  formulaProfile().breeding[e.target.dataset.sowCurveFormula].formulaId=e.target.value;scheduleVariablesAutosave();draw();return;
 }
 if(e.target.name==="batchId"&&e.target.closest("#pigFeedAllocationForm"))updateGroupSelect(e.target.form);
 if(e.target.name==="batchId"&&e.target.closest("#pigFeedConsumptionForm"))updateAllocationSelect(e.target.form);
 if(e.target.name==="ingredientId"&&e.target.closest("#pigFeedPurchaseForm")){const ing=APP.getIngredient(e.target.value);if(ing)e.target.form.elements.unitPrice.value=ing.currentPrice??"";}
}
function draw(){
 if(!host)return;
 if(tab==="variables")restoreLocalVariablesDraft();
 const content={variables:renderVariables,formulas:renderFormulas,ingredients:renderIngredients,purchases:renderPurchases,inventory:renderInventory,production:renderProduction,allocations:renderAllocations,consumption:renderConsumption}[tab]||renderVariables;
 host.innerHTML='<div id="pigFeedManagementRoot"><div class="pig-section-heading"><div><span class="pig-eyebrow">PIGGERY · FEED MANAGEMENT</span><h1>Feed Management</h1><p>Formula first, then ingredients, stock, production and actual consumption.</p></div><div class="pig-feed-header-actions">'+btn("Refresh",'data-pig-feed-refresh')+'</div></div>'+tabs()+'<div id="pigFeedTabContent">'+content()+'</div></div>';
 if(tab==="allocations")updateGroupSelect($("#pigFeedAllocationForm"));
 if(tab==="consumption")updateAllocationSelect($("#pigFeedConsumptionForm"));
}
function render(target,batchList){
 host=target||$("#pigContent");if(!host)return;
 APP.setBatches(Array.isArray(batchList)?batchList:batches());
 if(!host.dataset.pigFeedBound){host.dataset.pigFeedBound="true";host.addEventListener("click",click);host.addEventListener("submit",submit);host.addEventListener("change",change);host.addEventListener("input",onVariableInput);host.addEventListener("focusout",e=>{if(e.target.matches("[data-growout-week],[data-sow-group-intake],[data-sow-day-intake]"))scheduleVariablesAutosave(150);});}
 draw();
}
window.PiggeryFeedUI=Object.freeze({render,refresh:draw,getActiveTab:()=>tab});
})();
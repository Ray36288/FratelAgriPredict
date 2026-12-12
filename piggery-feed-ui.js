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
const groups=[["piglets","Piglets / creep feed"],["weaners","Weaners"],["growers","Growers"],["finishers","Finishers"],["boars","Breeding boars"],["gilts","Replacement gilts"],["openSows","Open / served sows"],["gestatingSows","Pregnant mothers"],["lactatingSows","Lactating mothers"],["drySows","Dry / resting mothers"],["unclassifiedSows","Unclassified mothers"],["custom","Custom formula"]];
const groupLabel=k=>groups.find(x=>x[0]===k)?.[1]||k||"Unassigned";
let host=null,tab="formulas",draft={name:"",stage:"custom",targetWeight:"",notes:"",items:[]},editingId=null,busy=false,timer=null;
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
function panel(title,desc,body){return '<section class="pig-panel pig-feed-panel"><div class="pig-panel-heading"><div><h2>'+title+'</h2><p>'+desc+'</p></div></div>'+body+'</section>';}
function groupOptions(batch){
 if(!batch)return [];
 if(batch.kind!=="mothers")return [[batch.kind,groupLabel(batch.kind)]];
 const sows=Array.isArray(batch.sows)?batch.sows:[];
 const rows=[["openSows",sows.filter(s=>["open","served","uncertain"].includes(s.status)).length],["gestatingSows",sows.filter(s=>s.status==="pregnant").length],["lactatingSows",sows.filter(s=>s.status==="lactating").length],["drySows",sows.filter(s=>s.status==="dry").length],["unclassifiedSows",Math.max(0,n(batch.initialBirds)-sows.length)]].filter(x=>x[1]>0);
 return rows.length?rows.map(x=>[x[0],groupLabel(x[0])+" · "+x[1]+" sows"]):[["unclassifiedSows","Unclassified mothers"]];
}
function tabs(){
 const rows=[["formulas","Formulas"],["ingredients","Ingredients"],["purchases","Purchases"],["inventory","Inventory"],["production","Production"],["allocations","Allocation"],["consumption","Daily use"]];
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
 draft={name:"",stage:"custom",targetWeight:"",notes:"",items:[]};editingId=null;tab="formulas";draw();notice(saved.name+" saved. Ingredient stock was not deducted.");
}
async function submit(e){
 const form=e.target;if(!form.id||!form.id.startsWith("pigFeed"))return;e.preventDefault();if(busy)return;busy=true;
 const submit=form.querySelector('[type="submit"]');if(submit)submit.disabled=true;
 try{
  const v=Object.fromEntries(new FormData(form).entries());
  switch(form.id){
   case "pigFeedFormulaForm":await saveFormula(form);break;
   case "pigFeedIngredientForm":await APP.addIngredient(v);tab="ingredients";draw();notice(v.name+" added.");break;
   case "pigFeedSupplierForm":await APP.addSupplier(v);tab="purchases";draw();notice(v.name+" supplier saved.");break;
   case "pigFeedPurchaseForm":await APP.recordPurchase(v);tab="purchases";draw();notice("Purchase saved and raw stock updated.");break;
   case "pigFeedAdjustmentForm":await APP.addRawMovement(v);tab="inventory";draw();notice("Stock adjustment saved.");break;
   case "pigFeedProductionForm":await APP.produceFeed(v);tab="production";draw();notice("Production saved; raw stock deducted and finished feed added.");break;
   case "pigFeedAllocationForm":await APP.allocateFeed(v);tab="allocations";draw();notice("Feed allocated to pig batch.");break;
   case "pigFeedConsumptionForm":{const record=await APP.recordConsumption(v);await syncBatchConsumption(record);tab="consumption";draw();notice("Daily use and pig batch feed cost saved.");break;}
  }
 }catch(err){notice(err.message||"Feed record could not be saved.",true);if(submit)submit.disabled=false;}finally{busy=false;}
}
async function click(e){
 const t=e.target;
 const tabBtn=t.closest("[data-pig-feed-tab]");if(tabBtn){tab=tabBtn.dataset.pigFeedTab;draw();return;}
 if(t.closest("[data-pig-feed-refresh]")){try{await APP.reload();APP.setBatches(batches());draw();notice("Piggery feed records refreshed.");}catch(err){notice(err.message,true);}return;}
 const add=t.closest("[data-add-draft]");if(add){const id=add.dataset.addDraft,q=$('[data-library-qty="'+CSS.escape(id)+'"]'),qty=n(q?.value);if(!(qty>0))return notice("Enter an ingredient quantity greater than zero.",true);const old=draft.items.find(x=>x.ingredientId===id);if(old)old.quantity=n(old.quantity)+qty;else draft.items.push({ingredientId:id,quantity:qty});draw();return;}
 const remove=t.closest("[data-remove-draft]");if(remove){draft.items.splice(Number(remove.dataset.removeDraft),1);draw();return;}
 if(t.closest("[data-new-formula]")){draft={name:"",stage:"custom",targetWeight:"",notes:"",items:[]};editingId=null;draw();return;}
 const edit=t.closest("[data-edit-formula]");if(edit){const f=APP.state.formulas.find(x=>x.id===edit.dataset.editFormula);if(!f)return;editingId=f.id;draft={name:f.name,stage:f.stage,targetWeight:f.targetWeight??"",notes:f.notes||"",items:(f.items||[]).map(x=>({ingredientId:x.ingredientId,quantity:x.quantity}))};tab="formulas";draw();return;}
 const del=t.closest("[data-delete-formula]");if(del){if(!confirm("Delete or archive this formula? Linked production and stock history will be retained."))return;try{const result=await APP.deleteFormula(del.dataset.deleteFormula);draw();notice(result.archived?"Formula archived because it is linked.":"Formula deleted.");}catch(err){notice(err.message,true);}return;}
 const ie=t.closest("[data-edit-ingredient]");if(ie){const ing=APP.getIngredient(ie.dataset.editIngredient);if(!ing)return;const p=prompt("Current landed price per kg (UGX):",String(ing.currentPrice));if(p===null)return;try{await APP.updateIngredient(ing.id,{currentPrice:p});draw();notice("Ingredient price updated.");}catch(err){notice(err.message,true);}return;}
 const idel=t.closest("[data-delete-ingredient]");if(idel){const ing=APP.getIngredient(idel.dataset.deleteIngredient);if(!ing||!confirm("Delete or archive "+ing.name+"? Linked records will be retained."))return;try{const result=await APP.deleteIngredient(ing.id);draw();notice(result.archived?"Ingredient archived.":"Ingredient deleted.");}catch(err){notice(err.message,true);}return;}
 const pe=t.closest("[data-edit-purchase]");if(pe){const p=APP.state.purchases.find(x=>x.id===pe.dataset.editPurchase);if(!p)return;const q=prompt("Correct quantity (kg):",String(p.quantity));if(q===null)return;const price=prompt("Correct purchase price per kg (UGX):",String(p.unitPrice));if(price===null)return;try{await APP.updatePurchase(p.id,{...p,quantity:q,unitPrice:price});draw();notice("Purchase amended.");}catch(err){notice(err.message,true);}return;}
 const pd=t.closest("[data-delete-purchase]");if(pd){if(!confirm("Delete / void this purchase and reverse its stock movement?"))return;try{await APP.deletePurchase(pd.dataset.deletePurchase);draw();notice("Purchase deleted and stock reversed.");}catch(err){notice(err.message,true);}return;}
 const prod=t.closest("[data-edit-production]");if(prod){const p=APP.state.production.find(x=>x.id===prod.dataset.editProduction);if(!p)return;const q=prompt("Correct produced quantity (kg):",String(p.quantity));if(q===null)return;try{await APP.updateProduction(p.id,{quantity:q});draw();notice("Production updated.");}catch(err){notice(err.message,true);}return;}
 const pdel=t.closest("[data-delete-production]");if(pdel){if(!confirm("Delete this lot? Raw ingredients return only if finished feed remains available."))return;try{await APP.deleteProduction(pdel.dataset.deleteProduction);draw();notice("Production lot deleted and stock balanced.");}catch(err){notice(err.message,true);}return;}
 const ae=t.closest("[data-edit-allocation]");if(ae){const a=APP.state.allocations.find(x=>x.id===ae.dataset.editAllocation);if(!a)return;const q=prompt("Correct allocated quantity (kg):",String(a.quantity));if(q===null)return;try{await APP.updateAllocation(a.id,{batchId:a.batchId,formulaId:a.formulaId,animalGroup:a.animalGroup,quantity:q,date:a.date,notes:a.notes});draw();notice("Allocation updated.");}catch(err){notice(err.message,true);}return;}
 const ad=t.closest("[data-delete-allocation]");if(ad){if(!confirm("Delete this allocation? Only unused feed can be returned to store."))return;try{await APP.deleteAllocation(ad.dataset.deleteAllocation);draw();notice("Allocation deleted; unused stock returned.");}catch(err){notice(err.message,true);}return;}
 const ce=t.closest("[data-edit-consumption]");if(ce){const r=APP.state.consumption.find(x=>x.id===ce.dataset.editConsumption);if(!r)return;const q=prompt("Correct actual quantity consumed (kg):",String(r.quantity));if(q===null)return;try{const updated=await APP.updateConsumption(r.id,{quantity:q});await syncBatchConsumption(updated);draw();notice("Consumption and batch cost updated.");}catch(err){notice(err.message,true);}return;}
 const cd=t.closest("[data-delete-consumption]");if(cd){const r=APP.state.consumption.find(x=>x.id===cd.dataset.deleteConsumption);if(!r||!confirm("Delete this daily feed record and reverse its batch feed cost?"))return;try{await APP.deleteConsumption(r.id);await syncBatchConsumption(r,true);draw();notice("Daily use deleted and batch feed cost reversed.");}catch(err){notice(err.message,true);}return;}
}
function change(e){
 if(e.target.matches("[data-draft-qty]")){const i=Number(e.target.dataset.draftQty);if(draft.items[i])draft.items[i].quantity=e.target.value;const p=preview(),sum=$("#pigFeedTabContent .pig-feed-summary-row");if(sum)sum.innerHTML='<div><small>Recipe weight</small><b>'+fmt(p.weight)+' kg</b></div><div><small>Recipe cost</small><b>'+money(p.cost)+'</b></div><div><small>Cost/kg</small><b>'+(p.perKg===null?"Not available":money(p.perKg))+'</b></div>';return;}
 if(e.target.name==="batchId"&&e.target.closest("#pigFeedAllocationForm"))updateGroupSelect(e.target.form);
 if(e.target.name==="batchId"&&e.target.closest("#pigFeedConsumptionForm"))updateAllocationSelect(e.target.form);
 if(e.target.name==="ingredientId"&&e.target.closest("#pigFeedPurchaseForm")){const ing=APP.getIngredient(e.target.value);if(ing)e.target.form.elements.unitPrice.value=ing.currentPrice??"";}
}
function draw(){
 if(!host)return;
 const content={formulas:renderFormulas,ingredients:renderIngredients,purchases:renderPurchases,inventory:renderInventory,production:renderProduction,allocations:renderAllocations,consumption:renderConsumption}[tab]||renderFormulas;
 host.innerHTML='<div id="pigFeedManagementRoot"><div class="pig-section-heading"><div><span class="pig-eyebrow">PIGGERY · FEED MANAGEMENT</span><h1>Feed Management</h1><p>Formula first, then ingredients, stock, production and actual consumption.</p></div><div class="pig-feed-header-actions">'+btn("Daily intake plan",'data-view="feeding"')+btn("Refresh",'data-pig-feed-refresh')+'</div></div>'+tabs()+'<div id="pigFeedTabContent">'+content()+'</div></div>';
 if(tab==="allocations")updateGroupSelect($("#pigFeedAllocationForm"));
 if(tab==="consumption")updateAllocationSelect($("#pigFeedConsumptionForm"));
}
function render(target,batchList){
 host=target||$("#pigContent");if(!host)return;
 APP.setBatches(Array.isArray(batchList)?batchList:batches());
 if(!host.dataset.pigFeedBound){host.dataset.pigFeedBound="true";host.addEventListener("click",click);host.addEventListener("submit",submit);host.addEventListener("change",change);}
 draw();
}
window.PiggeryFeedUI=Object.freeze({render,refresh:draw,getActiveTab:()=>tab});
})();
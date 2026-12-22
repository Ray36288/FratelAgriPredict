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
let batches=[],ownerId="",view="overview",selected="",busy=false,search="",filter="all",noticeTimer;
function notify(msg,error=false){const el=$("#pigNotice");el.textContent=msg;el.hidden=false;el.dataset.kind=error?"error":"success";clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>el.hidden=true,5000);}
function live(b){return E.currentCount(b);}
function kind(b){return kinds[b.kind]||"Pig batch";}
function reproductiveStatusLabel(status){
 const labels={replacement_gilt:"Replacement gilt",open:"Open / not served",served:"Served; not confirmed",pregnant:"Pregnancy confirmed",lactating:"Lactating / nursing",dry:"Dry / resting",uncertain:"Status uncertain"};
 return labels[String(status||"open").toLowerCase()]||String(status||"open").replace(/_/g," ");
}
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
function linkedChildren(batch){
 return batches.filter(other=>String(other.id)!==String(batch.id)&&(
  String(other.motherBatchId||"")===String(batch.id)||
  String(other.sourceBatchId||"")===String(batch.id)||
  (Array.isArray(other.sourceBatchIds)&&other.sourceBatchIds.some(sourceId=>String(sourceId)===String(batch.id)))||
  (batch.sows||[]).some(sow=>String(sow.id)===String(other.motherSowId||""))
 ));
}
function batchKindEditable(batch){
 return !(batch.sows||[]).length&&!(batch.boars||[]).length&&!batch.motherBatchId&&!batch.sourceBatchId&&linkedChildren(batch).length===0;
}
function card(b,manage=false){
 const w=E.latestWeight(b),age=E.batchAgeWeeks(b,today());
 const ageText=age==null?"Age not recorded":"Age "+fmt(age)+" weeks";
 const management=manage?'<div class="pig-batch-manage-actions"><button class="pig-btn pig-btn-outline" data-action="edit-batch" data-batch="'+esc(b.id)+'">Edit</button><button class="pig-btn pig-btn-danger" data-action="delete-batch" data-batch="'+esc(b.id)+'">Delete</button></div>':"";
 return '<article class="pig-batch-card"><div class="pig-card-top"><span class="pig-kind-pill kind-'+esc(b.kind)+'">'+esc(kind(b))+'</span><small>'+esc(b.status||"active")+'</small></div><h3>'+esc(b.name)+'</h3><p>'+esc(b.breed||"Breed not recorded")+' · '+date(b.placementDate)+' · '+ageText+'</p><div class="pig-card-numbers"><div><strong>'+fmt(live(b))+'</strong><small>Live pigs</small></div><div><strong>'+(w?fmt(w.averageWeight)+" kg":"—")+'</strong><small>Avg. weight</small></div><div><strong>'+money(costs(b))+'</strong><small>Costs entered</small></div></div><button class="pig-link-button" data-select-batch="'+esc(b.id)+'">Open batch →</button>'+management+'</article>';
}
function metricGrid(items){return '<div class="pig-metric-grid">'+items.join("")+'</div>';}
function renderPregnant(){
 const rows=batches.filter(b=>b.kind==="mothers").flatMap(b=>(b.sows||[]).filter(s=>s.status==="pregnant").map(s=>({b,s})));
 const due=E.upcomingFarrowings(batches,today(),E.addDays(today(),45));
 return header("Pregnant mothers","A separate reproductive and feeding group. Each sow keeps her own pregnancy, health, weekly feed and farrowing history.",'<button class="pig-btn pig-btn-primary" data-action="add-sow">＋ Register mother</button>')+
 metricGrid([metric("Pregnant mothers",rows.length,"Individual sow profiles","♥"),metric("Expected farrowing",due.length,"Dates currently recorded","▣"),metric("Stage recorded",rows.filter(x=>x.s.gestationWeek!==null&&x.s.gestationWeek!==undefined&&x.s.gestationWeek!==""&&Number.isFinite(Number(x.s.gestationWeek))).length,"Pregnancy week entered","◷"),metric("Needs individual details",rows.filter(x=>x.s.identityStatus==="provisional"||x.s.gestationWeek==null).length,"ID or stage needs confirmation","!")])+
 '<section class="pig-panel"><h2>Pregnant sow register</h2><p>Pregnant mothers are not grouped with growers. Record an individual identity, known mating date or confirmed pregnancy week, and expected farrowing only when supported by farm records.</p>'+
 (rows.length?'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Sow identity</th><th>Gestation week</th><th>Last mating</th><th>Expected farrowing</th><th>Record quality</th><th></th></tr></thead><tbody>'+rows.map(x=>'<tr><td><b>'+esc(x.s.tag||x.s.name)+'</b><small>'+esc(x.b.name)+'</small></td><td>'+(x.s.gestationWeek!=null?fmt(x.s.gestationWeek):"Not recorded")+'</td><td>'+date(x.s.lastMatingDate)+'</td><td>'+date(x.s.expectedFarrowingDate)+'</td><td>'+(x.s.identityStatus==="provisional"?'Provisional ID':(x.s.expectedFarrowingDateEstimated?'Estimated date':'Recorded'))+'</td><td><button data-action="edit-sow" data-batch="'+esc(x.b.id)+'" data-sow="'+esc(x.s.id)+'">Update</button></td></tr>').join("")+'</tbody></table></div>':'<div class="pig-empty-state"><h3>No individual pregnant sow records yet</h3><p>Register each pregnant mother in Breeding & reproduction.</p><button class="pig-btn pig-btn-outline" data-view="breeding">Open breeding register</button></div>')+
 '<p class="pig-footnote">Pregnancy feed requirements will use a dedicated sow feeding profile, separate from piglet, weaner, grower and finisher age-week curves. No feed requirement is forecast until the required weekly intake and formula costs are recorded.</p></section>';
}

function renderOverview(){
 const s=E.farmSummary(batches),due=E.upcomingFarrowings(batches,today(),E.addDays(today(),30)),list=active();
 const dueHtml=due.length?due.slice(0,6).map(x=>'<div class="pig-agenda-row"><b>'+date(x.date)+'</b><span><strong>'+esc(x.tag)+'</strong><small>'+esc(x.batchName)+'</small></span><button data-select-batch="'+esc(x.batchId)+'">Open</button></div>').join(""):'<p class="pig-empty-inline">No expected farrowing dates in the next 30 days. Record mating dates to create the calendar.</p>';
 const rec=allRecords().slice(0,6);
 return header("Farm overview","Breeding stock, litters, growing batches and farm finances.",'<button class="pig-btn pig-btn-primary" data-action="new-batch">＋ New batch</button>')+
 metricGrid([metric("Total live pigs",fmt(s.totalLiveAnimals),"Across active batches","🐖"),metric("Breeding mothers",fmt(s.mothers),"Current sow count","♀"),metric("Active batches",fmt(s.activeBatches),"All production groups","▦"),metric("Live-born piglets",fmt(s.bornAlive),"Recorded births","🐷")])+
 metricGrid([metric("Piglet batches",fmt(s.piglets),"Unweaned litters","＋"),metric("Growers + finishers",fmt(s.growers+s.finishers),"Live animals","↗"),metric("Recorded costs",money(s.costs),"Amounts entered","UGX"),metric("Recorded sales",money(s.revenue),"Sales entered","↗")])+
 '<div class="pig-overview-grid"><section class="pig-panel"><h2>Breeding calendar</h2><p>Expected farrowing · next 30 days</p>'+dueHtml+'<button class="pig-text-button" data-view="breeding">Open breeding →</button></section><section class="pig-panel"><h2>Farm financial snapshot</h2><div class="pig-finance-lines"><div><span>Recorded costs</span><b>'+money(s.costs)+'</b></div><div><span>Recorded sales</span><b>'+money(s.revenue)+'</b></div><div><span>Recorded net</span><b>'+money(s.knownNet)+'</b></div></div><p class="pig-footnote">Recorded cash snapshot only; missing costs and unsold pig value are not estimated.</p></section></div>'+
 '<section class="pig-panel"><div class="pig-panel-heading"><div><h2>Production batches</h2><p>Each group has its own independent records.</p></div><button class="pig-text-button" data-view="batches">View all →</button></div><div class="pig-batch-grid">'+(list.length?list.slice(0,4).map(card).join(""):'<div class="pig-empty-state"><span>🐖</span><h3>Start your piggery records</h3><p>Create a mother batch, register sows and record each litter as a separate piglet batch.</p><button class="pig-btn pig-btn-primary" data-action="new-batch">Create first batch</button></div>')+'</div></section>'+
 '<div class="pig-panel"><h2>Recent activity</h2>'+recordRows(rec)+'</div>';
}
function detail(b){
 const sows=b.sows||[],children=batches.filter(x=>x.motherBatchId===b.id||x.sourceBatchId===b.id||x.motherSowId&&sows.some(s=>s.id===x.motherSowId));
 let actions='<button class="pig-btn pig-btn-outline" data-action="record" data-batch="'+esc(b.id)+'">＋ Record activity</button>';
 actions+='<button class="pig-btn pig-btn-outline" data-action="edit-batch" data-batch="'+esc(b.id)+'">Edit batch</button><button class="pig-btn pig-btn-danger" data-action="delete-batch" data-batch="'+esc(b.id)+'">Delete batch</button>';
 if(["piglets","weaners","growers"].includes(b.kind))actions+='<button class="pig-btn pig-btn-outline" data-action="move" data-batch="'+esc(b.id)+'">⇄ Move pigs</button>';
 if(b.kind==="mothers")actions+='<button class="pig-btn pig-btn-outline" data-action="add-sow" data-batch="'+esc(b.id)+'">Register sow</button><button class="pig-btn pig-btn-outline" data-action="mating" data-batch="'+esc(b.id)+'">Record mating</button><button class="pig-btn pig-btn-outline" data-action="pregnancy" data-batch="'+esc(b.id)+'">Pregnancy check</button><button class="pig-btn pig-btn-primary" data-action="litter" data-batch="'+esc(b.id)+'">＋ New litter / farrowing</button>';
 let sowTable=sows.length?'<div class="pig-table-wrap"><table class="pig-table"><thead><tr><th>Sow ID</th><th>Breed</th><th>Parity</th><th>Status</th><th>Expected farrowing</th><th>Daily feed</th><th></th></tr></thead><tbody>'+sows.map(s=>'<tr><td>'+esc(s.tag||s.name)+(s.identityStatus==="provisional"?' <small>Temporary ID</small>':'')+'</td><td>'+esc(s.breed||b.breed||"—")+'</td><td>'+fmt(s.parity)+'</td><td>'+esc(reproductiveStatusLabel(s.status))+'</td><td>'+date(s.expectedFarrowingDate)+'</td><td>'+(s.dailyFeedKgPerDay==null?"Uses group setting":fmt(s.dailyFeedKgPerDay)+" kg/day")+'</td><td><button data-action="edit-sow" data-batch="'+esc(b.id)+'" data-sow="'+esc(s.id)+'">Update</button></td></tr>').join("")+'</tbody></table></div>':'<p class="pig-empty-inline">No sow profiles yet. Register each mother to maintain litter genealogy.</p>';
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
 return header("Batch management","Edit or delete batch records, or open a batch to manage its production history.",'<button class="pig-btn pig-btn-primary" data-action="new-batch">＋ New batch</button>')+
 '<div class="pig-filter-bar"><input id="pigSearch" type="search" placeholder="Search batches, breed or mother" value="'+esc(search)+'"><select id="pigFilter"><option value="all">All batch types</option>'+options+'</select></div>'+
 '<div class="pig-batch-grid">'+(filtered.map(batch=>card(batch,true)).join("")||'<div class="pig-empty-inline">No matching batches.</div>')+'</div>'+(b?detail(b):"");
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
 const titles={overview:"Farm overview",feed:"Feed Management",calculator:"Project Calculator",batches:"Batch management",breeding:"Breeding & reproduction",pregnant:"Pregnant mothers",genealogy:"Batch genealogy",performance:"Growth & performance",records:"Farm records"};
 $("#pigPageHeading").textContent=titles[view]||titles.overview;
 $$(".pig-nav-link").forEach(x=>{const on=x.dataset.view===view;x.classList.toggle("active",on);if(on)x.setAttribute("aria-current","page");else x.removeAttribute("aria-current");});
 const content=$("#pigContent");
 if(view==="feed"&&window.PiggeryFeedUI){window.PiggeryFeedUI.render(content,batches);}
 else if(view==="calculator"&&window.FratelPiggeryProjectCalculator){window.FratelPiggeryProjectCalculator.render(content);}
 else if(view==="calculator"){content.innerHTML='<section class="pig-panel"><h2>Project Calculator is loading</h2><p>Refresh this page if the calculator does not appear.</p></section>';}
 else{content.innerHTML=({overview:renderOverview,batches:renderBatches,breeding:renderBreeding,pregnant:renderPregnant,genealogy:renderGenealogy,performance:renderPerformance,records:renderRecords}[view]||renderOverview)();}
 content.querySelectorAll("button:not([type])").forEach(button=>{button.type="button";});
}
function input(name,label,type,value,attrs){return '<label class="pig-form-field"><span>'+esc(label)+'</span><input name="'+name+'" type="'+type+'" value="'+esc(value??"")+'" '+(attrs||"")+'></label>';}
function select(name,label,opts,value){return '<label class="pig-form-field"><span>'+label+'</span><select name="'+name+'" required>'+opts.map(x=>'<option value="'+esc(x[0])+'" '+(x[0]===value?"selected":"")+'>'+esc(x[1])+'</option>').join("")+'</select></label>';}
function area(name,label,value){return '<label class="pig-form-field pig-form-full"><span>'+label+'</span><textarea name="'+name+'" rows="3">'+esc(value??"")+'</textarea></label>';}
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
function batchForm(batchId){
 const batch=batches.find(item=>String(item.id)===String(batchId));
 if(!batch){notify("Batch not found. Refresh the records and try again.",true);return;}
 const kindField=batchKindEditable(batch)
  ?select("kind","Production category",Object.entries(kinds).map(item=>[item[0],item[1]]),batch.kind)
  :'<label class="pig-form-field"><span>Production category · locked by linked records</span><input type="text" value="'+esc(kind(batch))+'" disabled></label><input type="hidden" name="kind" value="'+esc(batch.kind)+'">';
 const avgWeight=batch.averageWeightKg??(num(batch.initialWeight)>0?num(batch.initialWeight)/1000:"");
 const statuses=[["active","Active"],["planned","Planned"],["completed","Completed"],["closed","Closed"]];
 if(batch.status&&!statuses.some(item=>item[0]===batch.status))statuses.push([batch.status,batch.status]);
 modal("Edit batch details","Update the batch information. Existing activity, animal profiles and feed settings will be retained.","edit-batch",
 input("batchId","Batch record","hidden",batch.id)+input("name","Batch name","text",batch.name,"required")+
 kindField+input("breed","Breed or cross","text",batch.breed||"")+
 input("placementDate","Start / entry date","date",batch.placementDate||today(),"required")+
 input("initialBirds","Opening number of pigs","number",String(batch.initialBirds??""),"min='1' step='1' required")+
 input("ageWeeks","Age at start (weeks)","number",batch.initialAgeWeeks??"","min='0' step='0.1'")+
 input("averageWeightKg","Opening average weight (kg)","number",avgWeight,"min='0' step='0.01'")+
 select("status","Batch status",statuses,batch.status||"active")+
 area("notes","Batch notes",batch.notes||""),"Save batch changes");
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
 select("status","Reproductive status",[["replacement_gilt","Replacement gilt"],["open","Open / not served"],["served","Served; not confirmed"],["pregnant","Pregnancy confirmed"],["lactating","Lactating / nursing"],["dry","Dry / resting"],["uncertain","Status uncertain"]],sow?.status||"open")+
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
async function editBatch(d){
 const batch=batches.find(item=>String(item.id)===String(d.batchId));
 if(!batch)throw Error("Batch record not found. Refresh the records and try again.");
 const name=String(d.name||"").trim(),count=Number(d.initialBirds);
 if(!name)throw Error("Enter a batch name.");
 if(!Number.isInteger(count)||count<1)throw Error("Opening pig count must be a positive whole number.");
 E.addDays(d.placementDate,0);
 const nextKind=d.kind||batch.kind;
 if(nextKind!==batch.kind&&!batchKindEditable(batch))throw Error("The production category is locked because this batch has linked genealogy or animal profiles.");
 const age=d.ageWeeks===""?null:Number(d.ageWeeks);
 if(age!==null&&(!Number.isFinite(age)||age<0))throw Error("Enter a valid non-negative starting age in weeks.");
 const avgWeight=d.averageWeightKg===""?null:Number(d.averageWeightKg);
 if(avgWeight!==null&&(!Number.isFinite(avgWeight)||avgWeight<0))throw Error("Enter a valid non-negative average weight.");
 Object.assign(batch,{
  name,kind:nextKind,breed:String(d.breed||"").trim(),placementDate:d.placementDate,
  initialBirds:count,initialAgeWeeks:age,ageRecordedOn:d.placementDate,
  initialWeight:avgWeight===null?0:avgWeight*1000,averageWeightKg:avgWeight,
  status:d.status||"active",notes:String(d.notes||"")
 });
 await saveBatch(batch);selected=batch.id;view="batches";render();notify(batch.name+" updated and saved.");
}
async function deleteBatch(batchId){
 const batch=batches.find(item=>String(item.id)===String(batchId));
 if(!batch){notify("Batch not found. Refresh the records and try again.",true);return;}
 const children=linkedChildren(batch);
 if(children.length){
  notify("Cannot delete "+batch.name+" while linked batches depend on it: "+children.map(item=>item.name).join(", ")+". Delete or reassign those batches first to preserve genealogy.",true);
  return;
 }
 if(busy)return;
 const accepted=window.confirm('Delete "'+batch.name+'" permanently? Its activity, animal profiles and batch-specific feed records will be deleted. This cannot be undone.');
 if(!accepted)return;
 busy=true;
 try{
  await window.FratelCloud.deleteLivestockBatch(batch,"piggery");
  batches=batches.filter(item=>String(item.id)!==String(batch.id));
  if(window.PiggeryFeed)window.PiggeryFeed.setBatches(batches);
  if(String(selected)===String(batch.id))selected="";
  render();notify(batch.name+" deleted.");
 }catch(error){notify(error.message||"Could not delete the batch.",true);}
 finally{busy=false;}
}
async function addSow(d){
 const b=batches.find(x=>x.id===d.batchId),tag=d.tag.trim();if(!b||b.kind!=="mothers")throw Error("Choose a mother batch.");
 if(batches.some(group=>(group.sows||[]).some(item=>String(item.tag).toLowerCase()===tag.toLowerCase())))throw Error("That sow ID already exists on this farm.");
 if((b.sows||[]).length>=live(b))throw Error("Registering more sow profiles than live mothers requires updating the batch count first.");
 const sow={id:id("sow"),tag,name:d.name.trim()||tag,breed:d.breed.trim()||b.breed,birthDate:d.birthDate||null,parity:num(d.parity),status:d.status||"open",lastMatingDate:d.lastMatingDate||null,expectedFarrowingDate:d.expectedFarrowingDate||null,expectedFarrowingDateEstimated:false,gestationWeek:d.gestationWeek===""?null:Number(d.gestationWeek),notes:d.notes||"",dailyFeedKgPerDay:d.dailyFeedKgPerDay===""?null:Number(d.dailyFeedKgPerDay),feedCostPerKgUGX:d.feedCostPerKgUGX===""?null:Number(d.feedCostPerKgUGX),identityStatus:"confirmed",provisionalIdentity:false};
 if(sow.status==="pregnant"&&!sow.expectedFarrowingDate&&sow.lastMatingDate){sow.expectedFarrowingDate=E.addDays(sow.lastMatingDate,114);sow.expectedFarrowingDateEstimated=true;}
 b.sows.push(sow);await saveBatch(b);view=sow.status==="pregnant"?"pregnant":"breeding";render();notify("Sow "+tag+" registered.");
}
async function editSow(d){
 const b=batches.find(x=>x.id===d.batchId);if(!b||b.kind!=="mothers")throw Error("Choose a valid mother batch.");
 const sow=(b.sows||[]).find(x=>x.id===d.sowId);if(!sow)throw Error("Sow record not found.");
 const tag=d.tag.trim();if(!tag)throw Error("Enter a physical sow ID or ear tag.");
 if(batches.some(group=>(group.sows||[]).some(item=>String(item.tag).toLowerCase()===tag.toLowerCase()&&item.id!==sow.id)))throw Error("That sow ID already exists on this farm.");
 const nextExpectedFarrowingDate=d.expectedFarrowingDate||null;
 const expectedFarrowingDateChanged=nextExpectedFarrowingDate!==String(sow.expectedFarrowingDate||"")&&nextExpectedFarrowingDate!==null;
 const expectedDateIsEstimated=expectedFarrowingDateChanged?false:(sow.expectedFarrowingDateEstimated===true);
 Object.assign(sow,{tag,name:d.name.trim()||tag,breed:d.breed.trim()||b.breed||"",birthDate:d.birthDate||null,parity:num(d.parity),status:d.status||"open",lastMatingDate:d.lastMatingDate||null,expectedFarrowingDate:nextExpectedFarrowingDate,expectedFarrowingDateEstimated:expectedDateIsEstimated,gestationWeek:d.gestationWeek===""?null:Number(d.gestationWeek),notes:d.notes||"",dailyFeedKgPerDay:d.dailyFeedKgPerDay===""?null:Number(d.dailyFeedKgPerDay),feedCostPerKgUGX:d.feedCostPerKgUGX===""?null:Number(d.feedCostPerKgUGX),identityStatus:"confirmed",provisionalIdentity:false});
 if(sow.status==="pregnant"&&!sow.expectedFarrowingDate&&sow.lastMatingDate){sow.expectedFarrowingDate=E.addDays(sow.lastMatingDate,114);sow.expectedFarrowingDateEstimated=true;}
 if(["replacement_gilt","open","lactating","dry"].includes(sow.status)){sow.expectedFarrowingDate=null;sow.expectedFarrowingDateEstimated=false;}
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
 sow.parity=num(sow.parity)+1;sow.lastFarrowingDate=d.date;sow.status="lactating";sow.expectedFarrowingDate=null;sow.expectedFarrowingDateEstimated=false;
 const litterId=id("litter"),name="Litter "+tag+" · "+d.date;
 const child={id:id("pigbatch"),name,kind:"piglets",breed:b.breed||"",placementDate:d.date,initialBirds:alive,initialAgeWeeks:0,ageRecordedOn:d.date,status:"active",motherBatchId:b.id,motherBatchName:b.name,motherSowId:sow.id,motherSowTag:sow.tag,boarTag:d.boarTag.trim(),sourceBatchId:b.id,sourceBatchName:b.name,litterId,totalBorn:total,bornAlive:alive,stillborn:still,mummified:mum,farrowingDate:d.date,notes:d.notes||"",records:[]};
 b.records.push({id:id("pigrec"),type:"farrowing",date:d.date,quantity:0,totalBorn:total,bornAlive:alive,stillborn:still,mummified:mum,sowId:sow.id,sowTag:sow.tag,boarTag:child.boarTag,litterId,litterBatchName:name,description:"Farrowing recorded for "+sow.tag,notes:d.notes||""});
 await saveBatch(child);await saveBatch(b);selected=child.id;view="batches";render();notify(name+" created with "+alive+" live piglets and linked to "+tag+".");
}
async function mating(d){
 const b=batches.find(x=>x.id===d.motherBatchId),tag=d.sowTag.trim();if(!b||b.kind!=="mothers")throw Error("Choose a mother batch.");
 let sow=(b.sows||[]).find(x=>String(x.tag).toLowerCase()===tag.toLowerCase());if(!sow){if((b.sows||[]).length>=live(b))throw Error("Register this sow only after correcting the number of live mothers in the batch.");sow={id:id("sow"),tag,name:tag,breed:b.breed||"",parity:0};b.sows.push(sow);}
 sow.lastMatingDate=d.date;sow.expectedFarrowingDate=E.addDays(d.date,114);sow.expectedFarrowingDateEstimated=true;sow.boarTag=d.boarTag.trim();sow.status="served";
 b.records.push({id:id("pigrec"),type:"breeding",date:d.date,quantity:0,sowId:sow.id,sowTag:tag,boarTag:sow.boarTag,expectedFarrowingDate:sow.expectedFarrowingDate,description:"Mating recorded for "+tag,notes:d.notes||""});
 await saveBatch(b);render();notify("Mating saved. Estimated farrowing date: "+date(sow.expectedFarrowingDate)+".");
}
async function pregnancy(d){
 const b=batches.find(x=>x.id===d.motherBatchId),tag=d.sowTag.trim();if(!b)throw Error("Choose a mother batch.");
 const sow=(b.sows||[]).find(x=>String(x.tag).toLowerCase()===tag.toLowerCase());if(!sow)throw Error("Sow not found. Register her or record mating first.");
 sow.status=d.result==="pregnant"?"pregnant":d.result==="open"?"open":"uncertain";sow.lastPregnancyCheckDate=d.date;
 if(d.result==="open"){sow.expectedFarrowingDate=null;sow.expectedFarrowingDateEstimated=false;}
 if(d.result==="pregnant"&&!sow.expectedFarrowingDate&&sow.lastMatingDate){sow.expectedFarrowingDate=E.addDays(sow.lastMatingDate,114);sow.expectedFarrowingDateEstimated=true;}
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
  else if(act==="edit-batch")batchForm(b);
  else if(act==="delete-batch")deleteBatch(b);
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
 const f=e.target.closest("#pigActionForm");if(!f)return;e.preventDefault();if(busy)return;
 busy=true;const btn=f.querySelector('[type="submit"]'),err=$("#pigFormError");btn.disabled=true;btn.textContent="Saving…";
 try{const d=Object.fromEntries(new FormData(f).entries());switch(f.dataset.action){case"create-batch":await createBatch(d);break;case"edit-batch":await editBatch(d);break;case"add-sow":await addSow(d);break;case"edit-sow":await editSow(d);break;case"add-boar":await addBoar(d);break;case"edit-boar":await editBoar(d);break;case"litter":await addLitter(d);break;case"mating":await mating(d);break;case"pregnancy":await pregnancy(d);break;case"activity":await activity(d);break;case"transfer":await transfer(d);break;default:throw new Error("This form action is not supported.");}closeModal();}
 catch(error){err.textContent=error.message||"Could not save record.";btn.disabled=false;btn.textContent="Try again";}
 finally{busy=false;}
}
function change(e){if(e.target.id==="pigFilter"){filter=e.target.value;render();}if(e.target.id==="pigSearch"){search=e.target.value.trim().toLowerCase();render();}}
async function init(){
 try{
  const session=await window.FratelCloud.ready();ownerId=session.user.id;
  batches=(await window.FratelCloud.loadLivestockBatches("piggery",true)).map(E.normaliseBatch);
  if(window.PiggeryFeed?.hydrate){await window.PiggeryFeed.hydrate();window.PiggeryFeed.setBatches(batches);}
  const param=new URLSearchParams(location.search).get("batch");selected=param&&batches.some(x=>x.id===param)?param:"";
  render();$("#pigConnectionStatus").textContent="Connected to your authenticated farm account";$("#pigConnectionStatus").dataset.kind="success";
 }catch(err){
  $("#pigContent").innerHTML='<div class="pig-load-error"><h2>Unable to load Piggery records</h2><p>'+esc(err.message||"Sign in and check your internet connection.")+'</p><a class="pig-btn pig-btn-primary" href="auth.html">Sign in to FratelAgriPredict</a></div>';
  $("#pigConnectionStatus").textContent="Not connected";$("#pigConnectionStatus").dataset.kind="error";
 }
}
document.addEventListener("click",click);document.addEventListener("submit",submit);document.addEventListener("change",change);document.addEventListener("keydown",enterNextField);
$("#pigRefresh").addEventListener("click",async()=>{try{batches=(await window.FratelCloud.loadLivestockBatches("piggery",false)).map(E.normaliseBatch);if(window.PiggeryFeed?.reload){await window.PiggeryFeed.reload();window.PiggeryFeed.setBatches(batches);}render();notify("Piggery records refreshed.");}catch(e){notify(e.message,true);}});
document.addEventListener("agripredict:piggery-feed-updated",()=>{if(window.PiggeryFeed)window.PiggeryFeed.setBatches(batches);render();});
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();
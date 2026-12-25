/* ============================================================
   AGRIPREDICT — BROILER FEED MANAGEMENT UI
   Connects the existing 12-tab HTML to broiler-feed.js.
   All feed transactions are persisted by the feed engine.
============================================================ */
(() => {
  "use strict";
  const APP = window.AgriPredictFeed;
  if (!APP) { console.error("Feed engine missing. Load broiler-feed.js first."); return; }
  const $ = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => [...r.querySelectorAll(s)];
  const n = v => Number.isFinite(Number(v)) ? Number(v) : 0;
  const fmt = v => n(v).toLocaleString("en-UG", {maximumFractionDigits:2});
  const money = v => `UGX ${Math.round(n(v)).toLocaleString("en-UG")}`;
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const date = v => v ? new Date(`${v}T00:00:00`).toLocaleDateString("en-UG", {day:"numeric",month:"short",year:"numeric"}) : "—";
  const state = APP.state;
  let dialog = null;
  let draftFormulaItems = [];
  let editingFormulaId = null;

  function formulaStockMessage(items) {
    const shortages=(items||[]).map(item=>{
      const available=Math.max(0,n(APP.rawStock(item.ingredientId)));
      const required=Math.max(0,n(item.quantity));
      return {name:item.name||APP.getIngredient(item.ingredientId)?.name||"Ingredient",available,shortage:Math.max(0,required-available)};
    }).filter(item=>item.shortage>0.000001);
    if(!shortages.length) return '<span class="formula-stock-available" role="status">Stock available for this recipe</span>';
    return '<span class="formula-stock-shortage" role="status">Insufficient stock: '+shortages.map(item=>esc(item.name)+": "+fmt(item.shortage)+" kg short ("+fmt(item.available)+" kg available)").join("; ")+"</span>";
  }
  function renderDraftFormula() {
    const body=$("#formulaIngredientTableBody");
    if(!body) return;
    if(!draftFormulaItems.length) {
      body.innerHTML='<tr><td colspan="7" class="empty-state">Add ingredients to begin formulating.</td></tr>';
      const stockStatus=$("#formulaStockStatus");if(stockStatus)stockStatus.innerHTML="Add ingredients to check stock availability.";
      ["formulaTotalWeight","formulaSummaryWeight"].forEach(id=>{const el=$("#"+id);if(el)el.textContent="0 kg";});
      ["formulaTotalCost","formulaSummaryCost","formulaCostPerKg"].forEach(id=>{const el=$("#"+id);if(el)el.textContent="UGX 0";});
      const inclusion=$("#formulaTotalInclusion");if(inclusion)inclusion.textContent="0%";
      return;
    }
    draftFormulaItems.forEach(item=>{
      const ingredient=APP.getIngredient(item.ingredientId);
      if(ingredient && Number.isFinite(Number(ingredient.currentPrice))) item.unitPrice=n(ingredient.currentPrice);
    });
    const totalWeight=draftFormulaItems.reduce((s,x)=>s+n(x.quantity),0);
    const totalCost=draftFormulaItems.reduce((s,x)=>s+n(x.quantity)*n(x.unitPrice),0);
    body.innerHTML=draftFormulaItems.map((item,index)=>{
      const cost=n(item.quantity)*n(item.unitPrice);
      const rate=totalWeight>0?n(item.quantity)/totalWeight*100:0;
      const available=APP.rawStock(item.ingredientId),shortage=Math.max(0,n(item.quantity)-n(available));
      const stockCell=shortage>0.000001?`<span class="formula-stock-shortage">${fmt(shortage)} kg short<br>${fmt(available)} kg available</span>`:`<span class="formula-stock-available">${fmt(available)} kg available</span>`;
      return `<tr><td>${esc(item.name)}</td><td><input type="number" min="0.001" step="0.001" aria-label="Quantity of ${esc(item.name)} in kilograms" data-draft-quantity="${index}" value="${esc(item.quantity)}"> kg</td><td>${money(item.unitPrice)}</td><td>${money(cost)}</td><td>${fmt(rate)}%</td><td>${stockCell}</td><td><button type="button" class="text-button" data-draft-remove="${index}">Remove</button></td></tr>`;
    }).join("");
    setText("formulaTotalWeight",`${fmt(totalWeight)} kg`);
    setText("formulaSummaryWeight",`${fmt(totalWeight)} kg`);
    setText("formulaTotalCost",money(totalCost));
    setText("formulaSummaryCost",money(totalCost));
    setText("formulaCostPerKg",money(totalWeight>0?totalCost/totalWeight:0));
    setText("formulaTotalInclusion",`${fmt(totalWeight>0?100:0)}%`);
    const stockStatus=$("#formulaStockStatus");if(stockStatus)stockStatus.innerHTML=formulaStockMessage(draftFormulaItems);
  }
  function setText(id,value) { const el=$("#"+id); if(el) el.textContent=value; }

  function renderSavedFormula(formula) {
    const body=$("#formulaIngredientTableBody"); if(!body) return;
    const items=formula?.items||[];
    body.innerHTML=items.length?items.map(item=>{const available=APP.rawStock(item.ingredientId),shortage=Math.max(0,n(item.quantity)-n(available));const stockCell=shortage>0.000001?`<span class="formula-stock-shortage">${fmt(shortage)} kg short<br>${fmt(available)} kg available</span>`:`<span class="formula-stock-available">${fmt(available)} kg available</span>`;return `<tr><td>${esc(item.name)}</td><td>${fmt(item.quantity)} kg</td><td>${money(item.unitPrice)}</td><td>${money(item.cost)}</td><td>${fmt(item.inclusionRate)}%</td><td>${stockCell}</td><td>—</td></tr>`;}).join(""):'<tr><td colspan="7" class="empty-state">Add ingredients to begin formulating.</td></tr>';
    setText("formulaTotalWeight",`${fmt(formula?.totalWeight)} kg`); setText("formulaSummaryWeight",`${fmt(formula?.totalWeight)} kg`);
    setText("formulaTotalCost",money(formula?.totalCost)); setText("formulaSummaryCost",money(formula?.totalCost));
    setText("formulaCostPerKg",money(formula?.costPerKg)); setText("formulaTotalInclusion",items.length?"100%":"0%");
    const stockStatus=$("#formulaStockStatus");if(stockStatus)stockStatus.innerHTML=formulaStockMessage(items);
  }
  function clearFormulaEditor() {
    editingFormulaId=null; draftFormulaItems=[];
    ["formulaName","formulaStage","formulaTargetWeight","formulaNotes"].forEach(id=>{const el=$("#"+id);if(el)el.value="";});
    renderDraftFormula();
  }

  function notify(message) {
    const node = $("#appNotification");
    if (node) { node.textContent = message; node.hidden = false; clearTimeout(notify.timer); notify.timer=setTimeout(()=>node.hidden=true,3200); }
    else alert(message);
  }
  function currentBatch() {
    const batches = window.FratelAgriPredictDashboard?.getBatches?.() || [];
    const mapped = batches.map(b => {
      const records=Array.isArray(b.records)?b.records:[];
      const mortality=records.filter(r=>r.type==="mortality").reduce((sum,r)=>sum+n(r.quantity),0);
      const sold=records.filter(r=>r.type==="sale").reduce((sum,r)=>sum+n(r.quantity),0);
      return {
        id:b.id,name:b.name,hatchDate:b.hatchDate||null,placementDate:b.placementDate,initialBirds:n(b.initialBirds),
        currentBirds:Math.max(0,n(b.initialBirds)-mortality-sold),
        targetAgeDays:b.targetAgeConfirmed===true&&Number(b.targetAgeDays)>0?Number(b.targetAgeDays):null,targetAgeConfirmed:b.targetAgeConfirmed===true,targetWeight:n(b.targetWeight),active:true
      };
    });
    const selectedId = mapped[0]?.id || "";
    APP.setBatches(mapped, selectedId);
    return mapped[0] || null;
  }

  function getLegacyFeedRecords() {
    const linkedIds = new Set(state.consumption.filter(item => item.type === "feed").map(item => String(item.id)));
    return (window.FratelAgriPredictDashboard?.getBatches?.() || []).flatMap(batch =>
      (Array.isArray(batch.records) ? batch.records : [])
        .filter(record => record?.type === "feed" &&
          !linkedIds.has(String(record.id)) &&
          !["feed-management", "feed-consumption"].includes(record.source))
        .map(record => Object.assign({}, record, {
          batchId: batch.id, batchName: batch.name || "Batch", legacy: true
        }))
    );
  }

  function renderDailyConsumptionTable(records, emptyLabel) {
    const rows = records.map(record => {
      const batch = APP.getBatch(record.batchId);
      const birds = APP.liveBirds(record.batchId);
      const age = APP.batchAge(batch, record.date);
      if (record.legacy) {
        return [
          date(record.date), esc(record.batchName || batch?.name || "—"), age == null ? "Age unavailable" : age + " days",
          "Legacy / unallocated", "—", fmt(record.quantity) + " kg", "—", fmt(birds),
          fmt(birds > 0 ? n(record.quantity) / birds : 0) + " kg",
          '<span class="form-help">Historical · not linked to an allocation</span>'
        ];
      }
      const allocation = state.allocations.find(item => item.id === record.allocationId);
      const prior = state.consumption.filter(item => item.type === "feed" &&
        item.allocationId === record.allocationId &&
        (String(item.date) < String(record.date) ||
          (item.date === record.date && String(item.createdAt) < String(record.createdAt))))
        .reduce((sum, item) => sum + n(item.quantity), 0);
      const opening = Math.max(0, n(allocation?.quantity) - prior);
      const closing = Math.max(0, opening - n(record.quantity));
      const actions = '<button type="button" class="text-button" data-feed-consumption-edit="' + esc(record.id) + '">Edit</button> ' +
        '<button type="button" class="text-button danger-text" data-feed-consumption-delete="' + esc(record.id) + '">Delete</button>';
      return [
        date(record.date), esc(batch?.name || "—"), age == null ? "Age unavailable" : age + " days",
        esc(state.formulas.find(formula => formula.id === allocation?.formulaId)?.name || "—"),
        fmt(opening) + " kg", fmt(record.quantity) + " kg", fmt(closing) + " kg", fmt(birds),
        fmt(birds > 0 ? n(record.quantity) / birds : 0) + " kg", actions
      ];
    });
    renderTable("#dailyFeedConsumptionTableBody", Array(10).fill(""), rows, emptyLabel);
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement("dialog");
    dialog.className = "feed-entry-dialog";
    dialog.innerHTML = `<form class="feed-entry-card" id="feedEntryForm" novalidate><header><div><span class="eyebrow">FEED MANAGEMENT</span><h2 id="feedEntryTitle">New record</h2></div><button type="button" class="icon-button" data-dialog-close aria-label="Close">×</button></header><div id="feedEntryFields" class="feed-entry-fields"></div><p id="feedEntryError" class="form-error" role="alert"></p><footer><button type="button" class="btn btn-outline" data-dialog-close>Cancel</button><button type="submit" class="btn btn-primary">Save record</button></footer></form>`;
    document.body.append(dialog);
    dialog.addEventListener("click", e => { if (e.target === dialog || e.target.closest("[data-dialog-close]")) dialog.close(); });
    return dialog;
  }
  function field(name,label,type="text",opts={}) {
    const required = opts.required === false ? "" : "required";
    const min = opts.min !== undefined ? `min="${opts.min}"` : "";
    const step = opts.step ? `step="${opts.step}"` : "";
    if (type === "select") return `<label>${esc(label)}<select name="${esc(name)}" ${required}><option value="" ${opts.value===undefined?"selected":""} ${opts.required===false?"":"disabled"}>${esc(opts.placeholder||`Select ${label.toLowerCase()}`)}</option>${(opts.options||[]).map(o=>`<option value="${esc(o.value)}" ${String(opts.value??"")===String(o.value)?"selected":""}>${esc(o.label)}</option>`).join("")}</select></label>`;
    if (type === "textarea") return `<label class="full">${esc(label)}<textarea name="${esc(name)}" rows="3" ${required}></textarea></label>`;
    return `<label>${esc(label)}<input name="${esc(name)}" type="${type}" ${required} ${min} ${step} ${opts.value!==undefined?`value="${esc(opts.value)}"`:""}></label>`;
  }
  function openForm(title, fields, onSave) {
    const d=ensureDialog(), form=$("#feedEntryForm",d);
    $("#feedEntryTitle",d).textContent=title;
    $("#feedEntryFields",d).innerHTML=fields.join("");
    $("#feedEntryError",d).textContent="";
    form.onsubmit=async e=>{
      e.preventDefault();
      const submit=form.querySelector('button[type="submit"]');
      if(submit)submit.disabled=true;
      try {
        const values=Object.fromEntries(new FormData(form).entries());
        await onSave(values);
        d.close(); refresh(); notify("Feed record saved to Supabase.");
      } catch(err) {
        $("#feedEntryError",d).textContent=err.message || "Could not save record online.";
      } finally { if(submit)submit.disabled=false; }
    };
    d.showModal();
  }
  const ingredientOptions=()=>state.ingredients.filter(x=>x.active).map(x=>({value:x.id,label:x.name}));
  const supplierOptions=()=>state.suppliers.filter(x=>x.active).map(x=>({value:x.id,label:x.name}));
  const formulaOptions=()=>state.formulas.filter(x=>x.status==="active").map(x=>({value:x.id,label:`${x.name} · ${x.stage}`}));
  const batchOptions=()=>state.batches.map(x=>({value:x.id,label:x.name}));
  function formulaIngredientChoices() {
    return state.ingredients.filter(x=>x.active).map(x=>({
      value:x.id,name:x.name,category:x.category||"other",price:n(x.currentPrice),source:"catalogue"
    }));
  }
  function renderFormulaIngredientLibrary() {
    const list=$("#formulaIngredientLibrary");
    if(!list)return;
    const query=($("#formulaIngredientSearch")?.value||"").trim().toLowerCase();
    const category=$("#formulaIngredientCategory")?.value||"";
    const all=formulaIngredientChoices();
    const matches=all.filter(x=>(!category||x.category===category)&&(!query||x.name.toLowerCase().includes(query)||x.category.toLowerCase().includes(query)));
    list.innerHTML=matches.length?matches.map(x=>`<article class="formula-library-item">
      <div class="formula-library-item-copy"><strong>${esc(x.name)}</strong><span>${esc(x.category.replace("_"," "))} · Registered ingredient · ${money(x.price)}/kg</span></div>
      <button type="button" class="btn btn-secondary formula-library-add" data-formula-catalog-add="${esc(x.value)}">Add to formula</button>
    </article>`).join(""):'<p class="empty-state">No registered ingredients match this search. Add the ingredient to your catalogue first, then return here to use it in a formula.</p>';
    const count=$("#formulaIngredientLibraryCount");
    if(count)count.textContent=`${matches.length} of ${all.length} ingredients`;
  }


  function renderFormulaList() {
    const host=$("#feedFormulaList");
    if(!host)return;
    const query=($("#formulaSearch")?.value||"").trim().toLowerCase();
    const active=state.formulas.filter(x=>x.status==="active");
    const matches=active.filter(formula=>{
      const ingredientText=(formula.items||[]).map(item=>item.name||APP.getIngredient(item.ingredientId)?.name||"").join(" ");
      return !query || [formula.name,formula.stage,ingredientText].join(" ").toLowerCase().includes(query);
    });
    const count=$("#formulaSavedCount");
    if(count)count.textContent=`${matches.length} shown · ${active.length} active formula${active.length===1?"":"s"}`;
    const stageNames={brooding:"Brooding · Days 1–7",prestarter:"Brooding · Days 1–7","pre-starter":"Brooding · Days 1–7",starter:"Starter · Days 8–14",grower:"Grower · Days 15–21",finisher:"Finisher · Day 22 onward",custom:"Custom / Other"};
    host.innerHTML=matches.length?matches.map(formula=>`<div class="feed-list-row">
      <div><strong>${esc(formula.name)}</strong><span>${esc(stageNames[String(formula.stage||"").toLowerCase()]||formula.stage||"Unassigned stage")} · ${money(formula.costPerKg)}/kg · Version ${Number(formula.version||1)} · ${formulaStockMessage(formula.items)}</span></div>
      <div class="feed-list-actions">
        <button type="button" class="text-button" data-formula-edit="${esc(formula.id)}">Edit</button>
        <button type="button" class="text-button danger-text" data-formula-delete="${esc(formula.id)}">Delete</button>
      </div>
    </div>`).join(""):'<p class="empty-state">'+(query?'No formulas match this search.':'No saved feed formulas yet. Create a formula using the steps above.')+'</p>';
  }

  function renderTable(id, headers, rows, empty) {
    const body=$(id); if(!body) return;
    body.innerHTML=rows.length ? rows.map(row=>`<tr>${row.map(cell=>`<td>${cell}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${headers.length}" class="empty-state">${esc(empty)}</td></tr>`;
  }

  function rawInventoryUnitCost(ingredient) {
    const catalogueCost = n(ingredient.currentPrice);
    if (catalogueCost > 0) return catalogueCost;
    const receipts = state.rawMovements.filter(m =>
      m.ingredientId === ingredient.id && m.type === "purchase" &&
      !m.voidedAt && n(m.quantity) > 0 && n(m.unitCost) > 0
    );
    const quantity = receipts.reduce((sum, m) => sum + n(m.quantity), 0);
    const cost = receipts.reduce((sum, m) => sum + n(m.quantity) * n(m.unitCost), 0);
    return quantity > 0 ? cost / quantity : 0;
  }

  function finishedInventoryUnitCost(formula) {
    const lots = state.production.filter(p =>
      p.formulaId === formula.id && n(p.quantity) > 0 &&
      (n(p.productionCost) > 0 || n(p.costPerKg) > 0)
    );
    const produced = lots.reduce((sum, p) => sum + n(p.quantity), 0);
    const productionCost = lots.reduce((sum, p) =>
      sum + (n(p.productionCost) > 0 ? n(p.productionCost) : n(p.quantity) * n(p.costPerKg)), 0);
    if (produced > 0 && productionCost > 0) return productionCost / produced;
    const receipts = state.finishedMovements.filter(m =>
      m.formulaId === formula.id && !m.voidedAt && n(m.quantity) > 0 && n(m.unitCost) > 0
    );
    const quantity = receipts.reduce((sum, m) => sum + n(m.quantity), 0);
    const cost = receipts.reduce((sum, m) => sum + n(m.quantity) * n(m.unitCost), 0);
    if (quantity > 0 && cost > 0) return cost / quantity;
    return Math.max(0, n(formula.costPerKg));
  }

  function render() {
    const ingredients=state.ingredients.filter(x=>x.active);
    const rawTotal=ingredients.reduce((s,x)=>s+Math.max(0,APP.rawStock(x.id)),0);
    const finishedTotal=state.formulas.reduce((s,x)=>s+Math.max(0,APP.finishedStock(x.id)),0);
    const legacyRecords = getLegacyFeedRecords();
    const consumed = state.consumption.filter(x=>x.type==="feed").reduce((s,x)=>s+n(x.quantity),0)
      + legacyRecords.reduce((s,x)=>s+n(x.quantity),0);
    const avg=APP.averageFeedCostPerKg();
    const set=(id,v)=>{const el=$(id);if(el)el.textContent=v;};
    const rawInventoryValue = ingredients.reduce((sum, item) =>
      sum + Math.max(0, APP.rawStock(item.id)) * rawInventoryUnitCost(item), 0);
    const finishedInventoryValue = state.formulas.reduce((sum, formula) =>
      sum + Math.max(0, APP.finishedStock(formula.id)) * finishedInventoryUnitCost(formula), 0);
    set("#feedRawInventoryValue", money(rawInventoryValue));
    set("#feedFinishedInventoryValue", money(finishedInventoryValue));
    set("#feedTotalInventoryValue", money(rawInventoryValue + finishedInventoryValue));
    const activeBatch=state.batches.find(b=>b.id===state.selectedBatch)||state.batches[0];
    const activeSummary=activeBatch?APP.batchFeedSummary(activeBatch.id):null;
    const activeLegacyRecords = activeBatch ? legacyRecords.filter(record=>record.batchId===activeBatch.id) : [];
    const activeLegacyCost = activeLegacyRecords.reduce((sum,record)=>sum+(n(record.totalCost)||n(record.quantity)*n(record.unitPrice)),0);
    const activeFeedCost = n(activeSummary?.feedCost)+activeLegacyCost;
    set("#feedTotalStock",`${fmt(finishedTotal)} kg`); set("#feedTotalConsumed",`${fmt(consumed)} kg`); set("#feedAverageCost",Number(avg)>0?money(avg):"Not available"); set("#rawMaterialStock",`${fmt(rawTotal)} kg`); set("#feedCostPerBird",activeSummary&&activeSummary.liveBirds>0&&activeFeedCost>0?money(activeFeedCost/activeSummary.liveBirds):"Not available");
    const activeForecast=activeBatch?APP.forecastBatch(activeBatch.id,28):null;
    set("#feedProjectedNeed",activeForecast?.projectedFeedRequirement==null?(state.batches.length?"Not available — complete intake profile in Variables":"—"):`${fmt(activeForecast.projectedFeedRequirement)} kg`);
    const alerts=ingredients.filter(x=>APP.rawStock(x.id)<=0).map(x=>`<p class="alert-item">${esc(x.name)}: no recorded stock</p>`);
    const alertBox=$("#feedStockAlerts"); if(alertBox)alertBox.innerHTML=alerts.join("")||'<p class="empty-state">No low-stock alerts.</p>';
    const cat=$("#feedCategorySummary"); if(cat)cat.innerHTML=ingredients.length?ingredients.reduce((acc,x)=>{acc[x.category]=(acc[x.category]||0)+Math.max(0,APP.rawStock(x.id));return acc;},{} ) && Object.entries(ingredients.reduce((a,x)=>(a[x.category]=(a[x.category]||0)+Math.max(0,APP.rawStock(x.id)),a),{})).map(([k,v])=>`<p>${esc(k)} <strong>${fmt(v)} kg</strong></p>`).join(""):'<p class="empty-state">No ingredients yet.</p>';
    renderTable("#ingredientTableBody",Array(10).fill(""),ingredients.map(x=>[esc(x.name),esc(x.category),esc(x.unit||"kg"),money(x.currentPrice),x.protein==null?"—":fmt(x.protein),x.energy==null?"—":fmt(x.energy),x.fibre==null?"—":fmt(x.fibre),`${fmt(APP.rawStock(x.id))} kg`,APP.rawStock(x.id)>0?"In stock":"Out of stock",`<button type="button" class="text-button" data-feed-edit="ingredient" data-id="${esc(x.id)}">Edit</button> <button type="button" class="text-button danger-text" data-feed-delete="ingredient" data-id="${esc(x.id)}">Delete</button>`]),"No ingredients recorded yet.");
    renderTable("#feedSupplierTableBody",Array(7).fill(""),state.suppliers.map(x=>[esc(x.name),esc(x.contact),esc(x.telephone),esc(x.address),esc(x.notes),x.active?"Active":"Archived",`<button type="button" class="text-button" data-supplier-edit="${esc(x.id)}">Edit</button> <button type="button" class="text-button danger-text" data-supplier-delete="${esc(x.id)}">Delete</button>`]),"No suppliers recorded yet.");
    const purchaseRows=state.purchases.filter(p=>!p.voidedAt).map(p=>{
      const i=APP.getIngredient(p.ingredientId),supplier=APP.getSupplier(p.supplierId);
      const tracked=Number.isFinite(Number(p.paidAmount));
      const paid=tracked?n(p.paidAmount):0;
      const balance=tracked?Math.max(0,n(p.totalCost)-paid):0;
      const status=tracked?(balance<=0.005?"Paid":paid>0?"Part paid":"Unpaid"):"Not tracked";
      const action=[tracked&&balance>0?`<button type="button" class="text-button" data-purchase-payment="${esc(p.id)}">Record payment</button>`:"",`<button type="button" class="text-button" data-purchase-edit="${esc(p.id)}">Edit</button>`,`<button type="button" class="text-button danger-text" data-purchase-delete="${esc(p.id)}">Delete</button>`].filter(Boolean).join(" ");
      return [date(p.date),esc(p.invoiceNumber||p.id.slice(0,8)),esc(supplier?.name||"—"),esc(i?.name||"—"),`${fmt(p.quantity)} kg`,money(p.unitPrice),money(n(p.transportCost)+n(p.otherCost)),money(p.totalCost),status,action];
    });
    renderTable("#feedPurchaseTableBody",Array(10).fill(""),purchaseRows,"No purchases recorded yet.");
    set("#feedPurchaseTotal",money(state.purchases.filter(x=>!x.voidedAt).reduce((s,x)=>s+n(x.totalCost),0)));
    set("#feedOutstandingPayments",money(state.purchases.filter(x=>!x.voidedAt).reduce((s,x)=>s+(Number.isFinite(Number(x.paidAmount))?Math.max(0,n(x.totalCost)-n(x.paidAmount)):0),0)));
    set("#feedMonthlyPurchases",money(state.purchases.filter(x=>!x.voidedAt&&String(x.date).slice(0,7)===new Date().toISOString().slice(0,7)).reduce((s,x)=>s+n(x.totalCost),0)));
    renderTable("#rawInventoryTableBody",Array(8).fill(""),ingredients.map(x=>{const movements=state.rawMovements.filter(m=>m.ingredientId===x.id&&!m.voidedAt);const purchased=movements.filter(m=>m.type==="purchase").reduce((a,m)=>a+n(m.quantity),0);const used=movements.filter(m=>m.type==="production_use").reduce((a,m)=>a+Math.abs(n(m.quantity)),0);const adjustments=movements.filter(m=>String(m.type).startsWith("adjustment_")).reduce((a,m)=>a+n(m.quantity),0);const stock=APP.rawStock(x.id);const unitCost=rawInventoryUnitCost(x);return [esc(x.name),"0 kg",`${fmt(purchased)} kg`,`${fmt(used)} kg`,`${fmt(adjustments)} kg`,`${fmt(stock)} kg`,"Not set",money(Math.max(0,stock)*unitCost)];}),"No inventory records available.");
    renderTable("#finishedInventoryTableBody",Array(7).fill(""),state.formulas.map(x=>{const produced=state.production.filter(p=>p.formulaId===x.id).reduce((a,p)=>a+n(p.quantity),0);const issued=state.allocations.filter(a=>a.formulaId===x.id).reduce((a,p)=>a+n(p.quantity),0);const stock=APP.finishedStock(x.id);const unitCost=finishedInventoryUnitCost(x);return [esc(x.name),`${fmt(produced)} kg`,`${fmt(issued)} kg`,`0 kg`,`${fmt(stock)} kg`,money(unitCost),money(Math.max(0,stock)*unitCost)];}),"No finished feed recorded yet.");
    renderTable("#feedMovementTableBody",Array(7).fill(""),state.rawMovements.filter(x=>!x.voidedAt).map(x=>[date(x.date),esc(APP.getIngredient(x.ingredientId)?.name||"—"),esc(x.type),x.quantity>0?`${fmt(x.quantity)} kg`:"—",x.quantity<0?`${fmt(Math.abs(x.quantity))} kg`:"—",esc(x.reference||"—"),"—"]),"No stock movements recorded yet.");
    const activeFormulas=state.formulas.filter(x=>x.status==="active");
    renderFormulaList();
    const latestFormula=activeFormulas.slice(-1)[0];
    renderFormulaIngredientLibrary();
    if(editingFormulaId || draftFormulaItems.length) renderDraftFormula();
    else if(latestFormula) renderSavedFormula(latestFormula);
    else renderDraftFormula();
    const priceHistory=$("#ingredientPriceHistory");if(priceHistory){const savedHistory=Array.isArray(state.priceHistory)?state.priceHistory:[];const trackedPurchases=new Set(savedHistory.map(x=>x.purchaseId).filter(Boolean));const legacyPurchases=state.purchases.filter(x=>!trackedPurchases.has(x.id)).map(x=>({id:x.id,ingredientId:x.ingredientId,date:x.date,unitPrice:x.landedUnitCost??x.unitPrice,source:"landed-purchase-price"}));const history=[...savedHistory,...legacyPurchases].sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,8);priceHistory.innerHTML=history.length?history.map(x=>`<p>${date(x.date)} · ${esc(APP.getIngredient(x.ingredientId)?.name||"Ingredient")} · ${money(x.unitPrice)}/kg · ${x.source==="manual-price-update"?"Manual update":"Landed purchase"}</p>`).join(""):'<p class="empty-state">No ingredient price history yet.</p>'; }
    const batchCosts=$("#feedBatchCostComparison");if(batchCosts){batchCosts.innerHTML=state.batches.length?state.batches.map(b=>{const x=APP.batchFeedSummary(b.id);const oldCost=legacyRecords.filter(r=>r.batchId===b.id).reduce((sum,r)=>sum+(n(r.totalCost)||n(r.quantity)*n(r.unitPrice)),0);return `<p><strong>${esc(b.name)}</strong> · ${money(x.feedCost+oldCost)} feed cost · ${fmt(x.feedPerLiveBird)} kg per live bird</p>`;}).join(""):'<p class="empty-state">No batch cost data available.</p>'; }
    const nutrientBody=$("#formulaNutritionTableBody");
    if(nutrientBody){const names=[["protein","Crude protein (%)"],["energy","Metabolizable energy (kcal/kg)"],["fibre","Crude fibre (%)"],["calcium","Calcium (%)"],["phosphorus","Phosphorus (%)"],["lysine","Lysine (%)"],["methionine","Methionine (%)"]];nutrientBody.innerHTML=latestFormula?names.map(([key,label])=>`<tr><td>${label}</td><td>${latestFormula.nutrients[key]==null?"Not available":fmt(latestFormula.nutrients[key])}</td><td>Not set</td><td>—</td></tr>`).join(""):'<tr><td colspan="4" class="empty-state">Nutrient data not available.</td></tr>'; }
    const batchSummary=$("#feedBatchSummary");if(batchSummary){batchSummary.innerHTML=state.batches.length?state.batches.map(b=>{const x=APP.batchFeedSummary(b.id);const legacyUsed=legacyRecords.filter(r=>r.batchId===b.id).reduce((sum,r)=>sum+n(r.quantity),0);return `<p><strong>${esc(b.name)}</strong> · ${fmt(x.consumed+legacyUsed)} kg consumed · ${fmt(x.remainingAllocated)} kg allocated balance</p>`;}).join(""):'<p class="empty-state">No active broiler batch linked.</p>'; }
    const produced=state.production.reduce((s,x)=>s+n(x.quantity),0);const productionCost=state.production.reduce((s,x)=>s+n(x.productionCost),0);set("#totalFeedProduced",`${fmt(produced)} kg`);set("#totalFeedProductionCost",money(productionCost));set("#productionAverageCost",money(produced>0?productionCost/produced:0));
    const activity=$("#feedRecentActivity");if(activity){const items=[...state.purchases.map(x=>({date:x.date,label:"Ingredient purchase",detail:money(x.totalCost)})),...state.production.map(x=>({date:x.date,label:"Feed production",detail:`${fmt(x.quantity)} kg`})),...state.allocations.map(x=>({date:x.date,label:"Feed allocation",detail:`${fmt(x.quantity)} kg`}))].sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,6);activity.innerHTML=items.length?items.map(x=>`<p>${date(x.date)} · <strong>${esc(x.label)}</strong> · ${esc(x.detail)}</p>`).join(""):'<p class="empty-state">No feed activity yet.</p>'; }
    renderTable("#feedProductionTableBody",Array(9).fill(""),state.production.map(x=>[date(x.date),esc(x.id.slice(0,8)),esc(state.formulas.find(f=>f.id===x.formulaId)?.name||"—"),`${fmt(x.quantity)} kg`,"0 kg",`${fmt(x.quantity)} kg`,money(x.productionCost),money(x.costPerKg),`<button type="button" class="text-button" data-production-edit="${esc(x.id)}">Edit</button> <button type="button" class="text-button danger-text" data-production-delete="${esc(x.id)}">Delete</button>`]),"No production records yet.");
    renderTable("#feedAllocationTableBody",Array(8).fill(""),state.allocations.map(x=>[date(x.date),esc(APP.getBatch(x.batchId)?.name||"—"),esc(state.formulas.find(f=>f.id===x.formulaId)?.name||"—"),`${fmt(x.quantity)} kg`,money(x.costPerKg),money(x.totalCost),"—",`<button type="button" class="text-button" data-allocation-edit="${esc(x.id)}">Edit</button> <button type="button" class="text-button danger-text" data-allocation-delete="${esc(x.id)}">Delete</button>`]),"No feed allocations yet.");
    renderTable("#batchFeedBalanceTableBody",Array(6).fill(""),state.batches.map(b=>{const x=APP.batchFeedSummary(b.id);const legacyUsed=legacyRecords.filter(r=>r.batchId===b.id).reduce((sum,r)=>sum+n(r.quantity),0);const legacyCost=legacyRecords.filter(r=>r.batchId===b.id).reduce((sum,r)=>sum+(n(r.totalCost)||n(r.quantity)*n(r.unitPrice)),0);return [esc(b.name),`${fmt(x.allocated)} kg`,`${fmt(x.consumed+legacyUsed)} kg`,`${fmt(x.remainingAllocated)} kg`,money(x.feedCost+legacyCost),money(x.liveBirds>0?(x.feedCost+legacyCost)/x.liveBirds:0)];}),"No batch balances available.");
    const allConsumptionRows = [...state.consumption.filter(x=>x.type==="feed"), ...legacyRecords]
      .sort((a,b)=>String(b.date).localeCompare(String(a.date)) || String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
    renderDailyConsumptionTable(allConsumptionRows,"No feed consumption recorded.");
    set("#feedTotalExpenditure",money(state.purchases.filter(x=>!x.voidedAt).reduce((s,x)=>s+n(x.totalCost),0)));
    set("#feedCostBirdAnalysis",money(activeSummary&&activeSummary.liveBirds>0?activeFeedCost/activeSummary.liveBirds:0));
    const mainBatch=(window.FratelAgriPredictDashboard?.getBatches?.()||[]).find(b=>b.id===activeBatch?.id);
    const weightRecords=(mainBatch?.records||[]).filter(x=>x.type==="weight").sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const latestWeight=weightRecords[weightRecords.length-1];
    const weightGain=latestWeight&&n(mainBatch?.initialWeight)>0?(n(latestWeight.averageWeight)-n(mainBatch.initialWeight))*APP.liveBirds(activeBatch.id):0;
    const mainFeedRecords=(mainBatch?.records||[]).filter(x=>x.type==="feed");
    const mainFeedConsumed=mainFeedRecords.reduce((sum,x)=>sum+n(x.quantity),0);
    const mainFeedCost=mainFeedRecords.reduce((sum,x)=>sum+(n(x.totalCost)||n(x.quantity)*n(x.unitPrice)),0);
    const fcr=weightGain>0&&mainFeedConsumed>0?mainFeedConsumed/weightGain:null;
    set("#feedAverageFCR",fcr==null?"Add feed and weight records":`${fmt(fcr)} : 1`);
    set("#feedCostPerKgLiveWeight",weightGain>0?money(mainFeedCost/weightGain):"—");
    const select=(id,opts)=>{const el=$(id);if(el){const old=el.value;el.innerHTML='<option value="">Select</option>'+opts.map(o=>`<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("");if(opts.some(o=>o.value===old))el.value=old;}};
    select("#forecastBatch",batchOptions()); select("#feedConsumptionBatchFilter",batchOptions()); select("#sensitivityIngredient",ingredients.map(x=>({value:x.id,label:x.name})));
    select("#forecastBatch",batchOptions());
  }

  async function syncFeedConsumptionToBroiler(record, deleted = false) {
    const publish = () => {
      window.dispatchEvent(new CustomEvent("agripredict:broiler-data-updated"));
      window.dispatchEvent(new CustomEvent("agripredict:farm-records-updated"));
    };
    const batch=(window.FratelAgriPredictDashboard?.getBatches?.()||[]).find(x=>x.id===record.batchId);
    if(!batch){ publish(); return false; }
    batch.records=Array.isArray(batch.records)?batch.records:[];
    const linkedRecord=batch.records.find(x=>x.id===record.id);
    if(deleted){
      if(!linkedRecord){ publish(); return false; }
      if(linkedRecord.source && !["feed-management","feed-consumption"].includes(linkedRecord.source)){ publish(); return false; }
      batch.records=batch.records.filter(x=>x.id!==record.id);
    }else{
      const allocation=state.allocations.find(x=>x.id===record.allocationId);
      const formula=state.formulas.find(x=>x.id===allocation?.formulaId);
      const unitPrice=n(allocation?.costPerKg);
      if(linkedRecord){
        linkedRecord.date=record.date;linkedRecord.quantity=n(record.quantity);
        linkedRecord.unitPrice=unitPrice;linkedRecord.totalCost=n(record.quantity)*unitPrice;
        linkedRecord.feedType=formula?.name||"Feed management allocation";
        linkedRecord.notes=record.notes||"Recorded feed consumption";
        linkedRecord.source="feed-consumption";
      }else{
        batch.records.push({
          id:record.id,type:"feed",date:record.date,quantity:n(record.quantity),
          feedType:formula?.name||"Feed management allocation",unitPrice,
          totalCost:n(record.quantity)*unitPrice,source:"feed-consumption",
          notes:record.notes||"Recorded feed consumption"
        });
      }
    }
    if (!window.FratelCloud) { publish(); return false; }
    if (deleted) {
      // The feed-consumption ledger is authoritative. Do not rewrite the full
      // livestock batch or broadcast a farm-wide refresh for a single deletion.
      // The feed UI refreshes locally after the targeted ledger DELETE succeeds.
      window.dispatchEvent(new CustomEvent("agripredict:broiler-data-updated"));
      return true;
    }
    try {
      const saved = await window.FratelCloud.saveLivestockBatch(batch, "broiler");
      batch.cloudId = saved.cloudId;
      publish();
      return true;
    } catch (error) {
      console.warn("Feed ledger saved, but its batch history mirror needs a later retry:", error);
      publish();
      return false;
    }
  }
  function switchTab(name) {
    $$("[data-feed-tab]").forEach(b=>b.classList.toggle("active",b.dataset.feedTab===name));
    $$(".feed-tab-content").forEach(p=>{const active=p.id===`feedTab-${name}`;p.classList.toggle("active",active);p.hidden=!active;});
    state.activeTab=name;
  }

  function bind() {
    const page=$("#feedView"); if(!page || page.dataset.feedUiBound) return; page.dataset.feedUiBound="true";
    page.addEventListener("change",e=>{
      const draftQuantity=e.target.closest("[data-draft-quantity]");
      if(!draftQuantity)return;
      const item=draftFormulaItems[Number(draftQuantity.dataset.draftQuantity)];
      if(!item)return;
      item.quantity=Math.max(0,n(draftQuantity.value));
      renderDraftFormula();
    });
    page.addEventListener("click",async e=>{
      const tab=e.target.closest("[data-feed-tab]"); if(tab){switchTab(tab.dataset.feedTab);return;}
      const inventoryTab=e.target.closest("[data-inventory-tab]"); if(inventoryTab){const name=inventoryTab.dataset.inventoryTab;$$('[data-inventory-tab]').forEach(b=>b.classList.toggle("active",b===inventoryTab));$$(".inventory-tab-content").forEach(panel=>{const active=panel.id===`inventoryTab-${name}`;panel.classList.toggle("active",active);panel.hidden=!active;});return;}
      const productionEdit=e.target.closest("[data-production-edit]");
      if(productionEdit){
        const record=state.production.find(item=>item.id===productionEdit.dataset.productionEdit);
        if(!record)return notify("Production record not found. Refresh the list.");
        const formulas=state.formulas.filter(item=>item.status==="active").map(item=>({value:item.id,label:item.name+" · "+item.stage}));
        openForm("Edit feed production",[
          field("formulaId","Formula","select",{options:formulas,value:record.formulaId}),
          field("quantity","Quantity produced (kg)","number",{min:0.01,step:"0.01",value:record.quantity}),
          field("batchNumber","Production lot","text",{required:false,value:record.batchNumber||""}),
          field("date","Production date","date",{value:record.date})
        ],values=>APP.updateProduction(record.id,values));
        return;
      }
      const productionDelete=e.target.closest("[data-production-delete]");
      if(productionDelete){
        const record=state.production.find(item=>item.id===productionDelete.dataset.productionDelete);
        if(!record)return notify("Production record not found. Refresh the list.");
        if(!window.confirm("Delete this production lot? Raw ingredients will return to stock. This is allowed only if the finished feed remains available."))return;
        try{await APP.deleteProduction(record.id);refresh();notify("Production lot deleted and stock balances updated.");}
        catch(error){notify(error.message||"Production lot could not be deleted.");}
        return;
      }
      const paymentButton=e.target.closest("[data-purchase-payment]");
      if(paymentButton){
        const purchase=state.purchases.find(x=>x.id===paymentButton.dataset.purchasePayment);
        if(!purchase)return;
        const balance=Math.max(0,n(purchase.totalCost)-n(purchase.paidAmount));
        openForm("Record supplier payment",[field("amount","Payment amount (UGX)","number",{min:0.01,step:"0.01",value:balance}),field("date","Payment date","date",{value:new Date().toISOString().slice(0,10)}),field("reference","Payment reference","text",{required:false})],v=>APP.recordPurchasePayment(purchase.id,v));
        return;
      }

      const catalogueAdd=e.target.closest("[data-formula-catalog-add]");
      if(catalogueAdd){
        const choice=formulaIngredientChoices().find(x=>x.value===catalogueAdd.dataset.formulaCatalogAdd);
        if(!choice)return notify("That ingredient is no longer registered or active. Refresh the ingredient list.");
        const ingredient=APP.getIngredient(choice.value);
        if(!ingredient||!ingredient.active)return notify("Select an active ingredient from the ingredient catalogue.");
        openForm(`Add ${choice.name} to formula`,[
          field("quantity","Quantity in mix (kg)","number",{min:0.001,step:"0.001"})
        ],async values=>{
          const quantity=n(values.quantity),unitPrice=n(ingredient.currentPrice);
          if(quantity<=0)throw new Error("Enter a quantity greater than zero.");
          if(!Number.isFinite(unitPrice)||unitPrice<0)throw new Error("Enter a valid ingredient price in the ingredient catalogue first.");
          const existing=draftFormulaItems.find(x=>x.ingredientId===ingredient.id);
          const requested=(existing?.quantity||0)+quantity;
          const available=n(APP.rawStock(ingredient.id));
          if(requested>available+0.000001)throw new Error(`Insufficient ${ingredient.name} stock. You have ${fmt(available)} kg, but this formula would require ${fmt(requested)} kg.`);
          if(existing){existing.quantity=requested;existing.unitPrice=unitPrice;}
          else draftFormulaItems.push({ingredientId:ingredient.id,name:ingredient.name,quantity,unitPrice});
          renderDraftFormula();
          renderFormulaIngredientLibrary();
          notify(`${ingredient.name} added using its current catalogue price.`);
        });
        return;
      }
      if(e.target.closest("#addNewFormulaIngredientBtn")){
        openForm("Create a new ingredient",[
          field("name","Ingredient name"),
          field("category","Category","select",{options:["energy","protein","minerals","vitamins","amino_acids","additives"].map(x=>({value:x,label:x.replace("_"," ")}))}),
          field("unit","Purchase unit","text",{value:"kg"}),
          field("currentPrice","Current landed price per kg (UGX)","number",{min:0,step:"0.01"}),
          field("protein","Crude protein (%)","number",{required:false,min:0,step:"0.01"}),
          field("energy","Metabolizable energy (kcal/kg)","number",{required:false,min:0,step:"0.01"}),
          field("fibre","Crude fibre (%)","number",{required:false,min:0,step:"0.01"}),
          field("calcium","Calcium (%)","number",{required:false,min:0,step:"0.01"}),
          field("phosphorus","Phosphorus (%)","number",{required:false,min:0,step:"0.01"}),
          field("lysine","Lysine (%)","number",{required:false,min:0,step:"0.01"}),
          field("methionine","Methionine (%)","number",{required:false,min:0,step:"0.01"}),
          field("formulaQuantity","Quantity to add to this formula (kg)","number",{required:false,min:0,step:"0.001",value:0})
        ],async values=>{
          const quantity=n(values.formulaQuantity);
          const created=await APP.addIngredient(values);
          const unitPrice=n(created.currentPrice);
          if(quantity>0){
            if(!Number.isFinite(unitPrice)||unitPrice<0)throw new Error("Enter a valid current ingredient price.");
            const existing=draftFormulaItems.find(x=>x.ingredientId===created.id);
            if(existing){existing.quantity+=quantity;existing.unitPrice=unitPrice;}
            else draftFormulaItems.push({ingredientId:created.id,name:created.name,quantity,unitPrice});
          }
          renderDraftFormula();
          renderFormulaIngredientLibrary();
          notify(quantity>0?`${created.name} saved and added to the formula draft.`:`${created.name} saved to your ingredient catalogue.`);
        });
        return;
      }
      const removeDraft=e.target.closest("[data-draft-remove]");
      if(removeDraft){draftFormulaItems.splice(Number(removeDraft.dataset.draftRemove),1);renderDraftFormula();return;}
      const editFormula=e.target.closest("[data-formula-edit]");
      if(editFormula){
        const formula=state.formulas.find(x=>x.id===editFormula.dataset.formulaEdit && x.status==="active"); if(!formula)return;
        editingFormulaId=formula.id;
        draftFormulaItems=(formula.items||[]).map(x=>({ingredientId:x.ingredientId,name:x.name,quantity:n(x.quantity),unitPrice:n(APP.getIngredient(x.ingredientId)?.currentPrice??x.unitPrice)}));
        if($("#formulaName"))$("#formulaName").value=formula.name||"";
        if($("#formulaStage")){
          const savedStage=String(formula.stage||"").trim().toLowerCase().replace(/[\s_]+/g,"-");
          $("#formulaStage").value=savedStage==="pre-starter"||savedStage==="prestarter"?"brooding":formula.stage||"";
        }
        if($("#formulaTargetWeight"))$("#formulaTargetWeight").value=formula.targetWeight||formula.totalWeight||"";
        if($("#formulaNotes"))$("#formulaNotes").value=formula.notes||"";
        renderDraftFormula();notify(`Editing ${formula.name}. Save Formula to create a new version.`);return;
      }
      const supplierEdit=e.target.closest("[data-supplier-edit]");
      if(supplierEdit){
        const supplier=APP.getSupplier(supplierEdit.dataset.supplierEdit); if(!supplier)return;
        openForm("Edit supplier",[
          field("name","Supplier name","text",{value:supplier.name}),
          field("contact","Contact person","text",{required:false,value:supplier.contact||""}),
          field("telephone","Telephone","tel",{required:false,value:supplier.telephone||""}),
          field("address","Location","text",{required:false,value:supplier.address||""}),
          field("notes","Payment terms / notes","text",{required:false,value:supplier.notes||""})
        ],v=>APP.updateSupplier(supplier.id,v)); return;
      }
      const supplierDelete=e.target.closest("[data-supplier-delete]");
      if(supplierDelete){
        const supplier=APP.getSupplier(supplierDelete.dataset.supplierDelete); if(!supplier)return;
        if(!window.confirm(`Delete supplier "${supplier.name}"? Suppliers linked to purchases will be archived so purchase history is preserved.`))return;
        try{const result=await APP.deleteSupplier(supplier.id);refresh();notify(result.archived?"Supplier archived because purchase history depends on it.":"Supplier deleted.");}catch(err){notify(err.message||"Could not delete supplier.");} return;
      }
      const purchaseEdit=e.target.closest("[data-purchase-edit]");
      if(purchaseEdit){
        const purchase=state.purchases.find(x=>x.id===purchaseEdit.dataset.purchaseEdit&&!x.voidedAt); if(!purchase)return;
        openForm("Edit recorded purchase",[
          field("supplierId","Supplier","select",{value:purchase.supplierId,options:state.suppliers.map(x=>({value:x.id,label:x.name+(x.active?"":" (archived)")}))}),
          field("ingredientId","Ingredient","select",{value:purchase.ingredientId,options:state.ingredients.map(x=>({value:x.id,label:x.name+(x.active?"":" (archived)")}))}),
          field("invoiceNumber","Invoice / reference","text",{required:false,value:purchase.invoiceNumber||""}),
          field("quantity","Quantity (kg)","number",{min:0.01,step:"0.01",value:purchase.quantity}),
          field("unitPrice","Price per kg (UGX)","number",{min:0.01,step:"0.01",value:purchase.unitPrice}),
          field("transportCost","Transport cost (UGX)","number",{required:false,min:0,step:"0.01",value:purchase.transportCost||0}),
          field("otherCost","Other cost (UGX)","number",{required:false,min:0,step:"0.01",value:purchase.otherCost||0}),
          field("date","Purchase date","date",{value:purchase.date})
        ],v=>APP.updatePurchase(purchase.id,v)); return;
      }
      const purchaseDelete=e.target.closest("[data-purchase-delete]");
      if(purchaseDelete){
        const purchase=state.purchases.find(x=>x.id===purchaseDelete.dataset.purchaseDelete&&!x.voidedAt); if(!purchase)return;
        if(!window.confirm(`Delete purchase ${purchase.invoiceNumber||purchase.id.slice(0,8)}? The record will be voided, its stock entry reversed and its payments retained in the audit history.`))return;
        try{await APP.deletePurchase(purchase.id);refresh();notify("Purchase voided and removed from active totals.");}catch(err){notify(err.message||"Could not delete purchase.");} return;
      }
      const editConsumption=e.target.closest("[data-feed-consumption-edit]");
      if(editConsumption){
        const record=state.consumption.find(x=>x.id===editConsumption.dataset.feedConsumptionEdit&&x.type==="feed");
        if(!record)return;
        openForm("Edit daily feed consumption",[
          field("quantity","Quantity consumed (kg)","number",{min:0.01,step:"0.01",value:record.quantity}),
          field("date","Consumption date","date",{value:record.date})
        ],async values=>{
          const updated=await APP.updateConsumption(record.id,values);
          await syncFeedConsumptionToBroiler(updated);
        });
        return;
      }
      const deleteConsumption=e.target.closest("[data-feed-consumption-delete]");
      if(deleteConsumption){
        const record=state.consumption.find(x=>x.id===deleteConsumption.dataset.feedConsumptionDelete&&x.type==="feed");
        if(!record)return;
        if(!window.confirm(`Delete this daily feed consumption record of ${fmt(record.quantity)} kg? The quantity will be restored to the allocation's remaining balance and removed from the batch's feed records.`))return;
        try{
          const deleted=await APP.deleteConsumption(record.id);
          await syncFeedConsumptionToBroiler(deleted,true);
          refresh();
          notify("Daily feed consumption deleted.");
        }catch(err){notify(err.message||"Could not delete daily feed consumption.");}
        return;
      }
      const editAllocation=e.target.closest("[data-allocation-edit]");
      if(editAllocation){
        const allocation=state.allocations.find(x=>x.id===editAllocation.dataset.allocationEdit);
        if(!allocation)return;
        const used=state.consumption.filter(x=>x.allocationId===allocation.id&&["feed","transfer_out"].includes(x.type)).reduce((sum,x)=>sum+n(x.quantity),0);
        openForm("Edit batch allocation",[
          field("batchId","Broiler batch","select",{value:allocation.batchId,options:used>0.000001?[{value:allocation.batchId,label:APP.getBatch(allocation.batchId)?.name||"Current batch"}]:batchOptions()}),
          field("formulaId","Generated formula","select",{value:allocation.formulaId,options:used>0.000001?[{value:allocation.formulaId,label:state.formulas.find(x=>x.id===allocation.formulaId)?.name||"Current formula"}]:formulaOptions()}),
          field("quantity","Quantity issued (kg)","number",{min:Math.max(0.01,used),step:"0.01",value:allocation.quantity}),
          field("date","Allocation date","date",{value:allocation.date}),
          field("notes","Notes","text",{required:false,value:allocation.notes||""})
        ],v=>APP.updateAllocation(allocation.id,v));
        if(used>0.000001){
          const batchField=$('#feedEntryFields select[name="batchId"]');
          const formulaField=$('#feedEntryFields select[name="formulaId"]');
          const hint=document.createElement("p");hint.className="form-help";hint.textContent=`${fmt(used)} kg has already been consumed or transferred. Batch and formula are locked; quantity cannot be reduced below this amount.`;
          $('#feedEntryFields')?.append(hint);
        }
        return;
      }
      const deleteAllocation=e.target.closest("[data-allocation-delete]");
      if(deleteAllocation){
        const allocation=state.allocations.find(x=>x.id===deleteAllocation.dataset.allocationDelete);
        if(!allocation)return;
        const used=state.consumption.filter(x=>x.allocationId===allocation.id&&["feed","transfer_out"].includes(x.type)).reduce((sum,x)=>sum+n(x.quantity),0);
        if(!window.confirm(`Delete this allocation of ${fmt(allocation.quantity)} kg to ${APP.getBatch(allocation.batchId)?.name||"the batch"}? The finished-feed stock will be returned. This is only allowed if none of this allocation has been consumed or transferred.`))return;
        try{await APP.deleteAllocation(allocation.id);refresh();notify("Allocation deleted and finished-feed stock returned.");}
        catch(err){notify(err.message||"Could not delete allocation.");}
        return;
      }
      const editIngredient=e.target.closest('[data-feed-edit="ingredient"]');
      if(editIngredient){
        const ingredient=APP.getIngredient(editIngredient.dataset.id);
        if(!ingredient)return;
        openForm("Edit ingredient",[
          field("name","Ingredient name","text",{value:ingredient.name}),
          field("category","Category","select",{value:ingredient.category,options:["energy","protein","minerals","vitamins","amino_acids","additives"].map(x=>({value:x,label:x.replace("_"," ")}))}),
          field("unit","Purchase unit","text",{value:ingredient.unit||"kg"}),
          field("currentPrice","Current landed price per kg (UGX)","number",{min:0,step:"0.01",value:ingredient.currentPrice}),
          field("protein","Crude protein (%)","number",{required:false,min:0,step:"0.01",value:ingredient.protein??""}),
          field("energy","Metabolizable energy (kcal/kg)","number",{required:false,min:0,step:"0.01",value:ingredient.energy??""}),
          field("fibre","Crude fibre (%)","number",{required:false,min:0,step:"0.01",value:ingredient.fibre??""}),
          field("calcium","Calcium (%)","number",{required:false,min:0,step:"0.01",value:ingredient.calcium??""}),
          field("phosphorus","Phosphorus (%)","number",{required:false,min:0,step:"0.01",value:ingredient.phosphorus??""}),
          field("lysine","Lysine (%)","number",{required:false,min:0,step:"0.01",value:ingredient.lysine??""}),
          field("methionine","Methionine (%)","number",{required:false,min:0,step:"0.01",value:ingredient.methionine??""})
        ],v=>APP.updateIngredient(ingredient.id,v));
        return;
      }
      const deleteFormula=e.target.closest("[data-formula-delete]");
      if(deleteFormula){
        const formula=state.formulas.find(x=>x.id===deleteFormula.dataset.formulaDelete && x.status==="active");
        if(!formula)return;
        if(!window.confirm(`Delete the formula "${formula.name}"? Historical feed-production and allocation records will be retained.`))return;
        try{
          const result=await APP.deleteFormula(formula.id);
          refresh();
          notify(result.archived?"Formula archived to preserve linked production and allocation history.":"Formula deleted.");
        }catch(err){notify(err.message||"Could not delete formula.");}
        return;
      }
      const archive=e.target.closest('[data-feed-delete="ingredient"]');
      if(archive){
        const ingredient=APP.getIngredient(archive.dataset.id);
        if(!ingredient)return;
        if(!window.confirm(`Delete or archive "${ingredient.name}"? Existing formula, purchase and stock records will be retained.`))return;
        try{
          const result=await APP.deleteIngredient(ingredient.id);
          refresh();
          notify(result.archived?"Ingredient archived because existing records depend on it.":"Ingredient deleted.");
        }catch(err){notify(err.message||"Could not delete ingredient.");}
        return;
      }
      const button=e.target.closest("#addIngredientBtn,#addFeedSupplierBtn,#addFeedPurchaseBtn,#addStockAdjustmentBtn,#createFeedFormulaBtn,#addFormulaIngredientBtn,#addNewFormulaIngredientBtn,#saveFormulaDraftBtn,#saveFeedFormulaBtn,#addProductionRecordBtn,#allocateFeedBtn,#recordDailyFeedBtn,#recordFeedProductionBtn,#feedReportsBtn"); if(!button)return;
      if(button.id==="feedReportsBtn"){switchTab("reports");return;}
      if(button.id==="createFeedFormulaBtn"){clearFormulaEditor();notify("New formula draft started.");return;}
      if(button.id==="addFormulaIngredientBtn"){
        $("#formulaIngredientSearch")?.focus();
        $("#formulaIngredientLibrary")?.scrollIntoView({behavior:"smooth",block:"center"});
        return;
      }
      if(button.id==="saveFormulaDraftBtn"){
        const draft={name:$("#formulaName")?.value||"",stage:$("#formulaStage")?.value||"",targetWeight:$("#formulaTargetWeight")?.value||"",notes:$("#formulaNotes")?.value||"",items:draftFormulaItems,editingFormulaId,savedAt:new Date().toISOString()};
        draftFormulaItems=Array.isArray(draft.items)?draft.items:[];editingFormulaId=draft.editingFormulaId||null;notify("Draft remains temporary in this page. Save the formula to store it in Supabase.");return;
      }
      if(button.id==="saveFeedFormulaBtn"){
        const name=$("#formulaName")?.value?.trim()||"",stage=$("#formulaStage")?.value||"custom";
        if(!name)return notify("Enter a formula name.");
        if(!draftFormulaItems.length)return notify("Add at least one ingredient before saving the formula.");
        const payload={name,stage,targetWeight:n($("#formulaTargetWeight")?.value),notes:$("#formulaNotes")?.value||"",items:draftFormulaItems.map(x=>({ingredientId:x.ingredientId,quantity:n(x.quantity),unitPrice:n(x.unitPrice)}))};
        const wasEditing=!!editingFormulaId;
        (async()=>{try{const saved=await (wasEditing?APP.reviseFormula(editingFormulaId,payload):APP.createFormula(payload));clearFormulaEditor();refresh();notify(`${saved.name} ${wasEditing?"revised":"saved"} to Supabase.`);}catch(err){notify(err.message||"Could not save formula online.");}})();
        return;
      }
      if(button.id==="addIngredientBtn") openForm("Add ingredient",[
        field("name","Ingredient name"),
        field("category","Category","select",{options:["energy","protein","minerals","vitamins","amino_acids","additives"].map(x=>({value:x,label:x.replace("_"," ")}))}),
        field("unit","Purchase unit (usually kg)","text",{value:"kg"}),
        field("currentPrice","Current landed price per kg (UGX)","number",{min:0,step:"0.01"}),
        field("protein","Crude protein (%)","number",{required:false,min:0,step:"0.01"}),
        field("energy","Metabolizable energy (kcal/kg)","number",{required:false,min:0,step:"0.01"}),
        field("fibre","Crude fibre (%)","number",{required:false,min:0,step:"0.01"}),
        field("calcium","Calcium (%)","number",{required:false,min:0,step:"0.01"}),
        field("phosphorus","Phosphorus (%)","number",{required:false,min:0,step:"0.01"}),
        field("lysine","Lysine (%)","number",{required:false,min:0,step:"0.01"}),
        field("methionine","Methionine (%)","number",{required:false,min:0,step:"0.01"})
      ],v=>APP.addIngredient(v));
      if(button.id==="addFeedSupplierBtn") openForm("Add supplier",[field("name","Supplier name"),field("contact","Contact person","text",{required:false}),field("telephone","Telephone","tel",{required:false}),field("address","Location","text",{required:false}),field("notes","Payment terms / notes","text",{required:false})],v=>APP.addSupplier(v));
      if(button.id==="addFeedPurchaseBtn"){const firstIngredient=state.ingredients.find(x=>x.active);openForm("Record ingredient purchase",[field("supplierId","Supplier","select",{options:supplierOptions()}),field("ingredientId","Ingredient","select",{value:firstIngredient?.id,options:ingredientOptions()}),field("invoiceNumber","Invoice / reference","text",{required:false}),field("quantity","Quantity (kg)","number",{min:0.01,step:"0.01"}),field("unitPrice","Price per kg (UGX)","number",{min:0.01,step:"0.01",value:firstIngredient?.currentPrice??""}),field("transportCost","Transport cost (UGX)","number",{required:false,min:0,step:"0.01",value:0}),field("otherCost","Other cost (UGX)","number",{required:false,min:0,step:"0.01",value:0}),field("paidAmount","Amount paid now (UGX)","number",{required:false,min:0,step:"0.01",value:0}),field("date","Purchase date","date",{value:new Date().toISOString().slice(0,10)})],v=>APP.recordPurchase(v));const ingredientSelect=$("#feedEntryFields select[name=\"ingredientId\"]"),priceInput=$("#feedEntryFields input[name=\"unitPrice\"]");ingredientSelect?.addEventListener("change",()=>{const selected=APP.getIngredient(ingredientSelect.value);if(selected&&priceInput)priceInput.value=Number(selected.currentPrice||0);});}
      if(button.id==="addStockAdjustmentBtn") openForm("Adjust raw-material stock",[field("ingredientId","Ingredient","select",{options:ingredientOptions()}),field("type","Movement","select",{options:[{value:"adjustment_in",label:"Stock increase"},{value:"adjustment_out",label:"Stock decrease"}]}),field("quantity","Quantity (kg)","number",{min:0.01,step:"0.01"}),field("reference","Reference / reason","text",{required:false})],v=>APP.addRawMovement(v));
      if(button.id==="addProductionRecordBtn"||button.id==="recordFeedProductionBtn") openForm("Record feed production",[field("formulaId","Formula","select",{options:formulaOptions()}),field("quantity","Quantity produced (kg)","number",{min:0.01,step:"0.01"}),field("batchNumber","Production lot","text",{required:false}),field("date","Production date","date",{value:new Date().toISOString().slice(0,10)})],v=>APP.produceFeed(v));
      if(button.id==="allocateFeedBtn") {
        openForm("Allocate feed to batch",[
          field("batchId","Broiler batch","select",{options:batchOptions()}),
          field("formulaId","Generated formula","select",{options:formulaOptions().map(option=>({
            value:option.value,
            label:`${state.formulas.find(item=>item.id===option.value)?.name||option.label} · ${fmt(Math.max(0,n(APP.finishedStock(option.value))))} kg in store`
          }))}),
          field("quantity","Quantity to allocate (kg)","number",{min:0.01,step:"0.01"}),
          field("date","Allocation date","date",{value:new Date().toISOString().slice(0,10)})
        ],v=>APP.allocateFeed(v));
        const formulaSelect=$('#feedEntryFields select[name="formulaId"]');
        const quantityInput=$('#feedEntryFields input[name="quantity"]');
        if(formulaSelect){
          const preview=document.createElement("p");
          preview.className="form-help";
          preview.id="allocationFormulaCost";
          preview.setAttribute("role","status");
          preview.textContent="Select a formula to see the available finished-feed stock.";
          formulaSelect.parentElement.append(preview);
          const updateCost=()=>{
            const formula=state.formulas.find(item=>item.id===formulaSelect.value);
            if(!formula){
              quantityInput?.removeAttribute("max");
              quantityInput?.setCustomValidity("");
              preview.textContent="Select a formula to see the available finished-feed stock.";
              return;
            }
            const availableStock=Math.max(0,n(APP.finishedStock(formula.id)));
            if(quantityInput){
              quantityInput.max=String(availableStock);
              const requested=quantityInput.value===""?null:n(quantityInput.value);
              const validityMessage=availableStock<=0
                ? `No ${formula.name} is currently available in finished-feed store.`
                : requested!==null&&requested>availableStock+0.000001
                  ? `Only ${fmt(availableStock)} kg of ${formula.name} is available in store.`
                  : "";
              quantityInput.setCustomValidity(validityMessage);
            }
            preview.textContent=`Available in finished-feed store: ${fmt(availableStock)} kg · Generated formula cost: ${money(formula.costPerKg)} per kg`;
          };
          formulaSelect.addEventListener("change",updateCost);
          quantityInput?.addEventListener("input",updateCost);
          updateCost();
        }
      }
      if(button.id==="recordDailyFeedBtn") {const allocations=state.allocations.map(x=>({value:x.id,label:`${APP.getBatch(x.batchId)?.name||"Batch"} · ${state.formulas.find(f=>f.id===x.formulaId)?.name||"Feed"} · ${fmt(x.quantity)} kg`})); openForm("Record feed consumption",[field("batchId","Batch","select",{options:batchOptions()}),field("allocationId","Feed allocation","select",{options:allocations}),field("quantity","Quantity consumed (kg)","number",{min:0.01,step:"0.01"}),field("date","Date","date",{value:new Date().toISOString().slice(0,10)})],async v=>{const record=await APP.recordConsumption(v);await syncFeedConsumptionToBroiler(record);});}
    });
    $("#runFeedSensitivityBtn")?.addEventListener("click",()=>{const id=$("#sensitivityIngredient")?.value;const change=n($("#sensitivityPriceChange")?.value);const formula=state.formulas.find(f=>f.status==="active");const out=$("#feedSensitivityResults");if(!out)return;if(!formula)return out.textContent="Create a formula first.";try{const result=APP.formulaPriceSimulation(formula.id,{[id]:change});out.textContent=`Estimated formula cost: ${money(result.simulatedCostPerKg)} per kg (${result.percentageChange>=0?"+":""}${fmt(result.percentageChange)}%).`; }catch(err){out.textContent=err.message;}});
    $("#calculateFeedForecastBtn")?.addEventListener("click",()=>{
      const batchId=$("#forecastBatch")?.value;
      const requestedDays=n($("#forecastPeriod")?.value)||7;
      if(!batchId)return notify("Select a batch for the forecast.");
      try{
        const baseline=APP.forecastBatch(batchId,requestedDays);
        if(baseline.currentAge==null||baseline.estimatedTargetAge==null||baseline.forecastDays==null){
          ["forecastFeedRequirement","forecastFeedCost","forecastFeedShortage"].forEach(id=>setText(id,"Not available"));
          return notify("A valid saved flock date and target harvest date are required.");
        }
        if(baseline.forecastDays<=0){
          ["forecastFeedRequirement","forecastFeedCost","forecastFeedShortage"].forEach(id=>setText(id,"Not available"));
          return notify("The saved target harvest date has been reached; there are no forecast days remaining.");
        }
        if(baseline.projectedFeedRequirement==null){
          ["forecastFeedRequirement","forecastFeedCost","forecastFeedShortage"].forEach(id=>setText(id,"Not available"));
          return notify(baseline.note||"Complete the daily intake profile in Variables before forecasting.");
        }
        const requirement=baseline.projectedFeedRequirement;
        const priceRaw=String($("#forecastFeedPrice")?.value||"").trim();
        const historicalPrice=APP.averageFeedCostPerKg();
        const price=priceRaw!==""&&Number.isFinite(Number(priceRaw))&&Number(priceRaw)>0
          ?Number(priceRaw):(Number(historicalPrice)>0?Number(historicalPrice):null);
        const estimatedCost=price==null?null:requirement*price;
        const stock=state.formulas.reduce((sum,formula)=>sum+Math.max(0,APP.finishedStock(formula.id)),0);
        const shortage=Math.max(0,requirement-stock);
        setText("forecastFeedRequirement",fmt(requirement)+" kg");
        setText("forecastFeedCost",estimatedCost==null?"Not available":money(estimatedCost));
        setText("forecastFeedShortage",fmt(shortage)+" kg");
        notify("Forecast calculated from the selected batch's saved day-by-day intake curve for "+baseline.forecastDays+" remaining target days.");
      }catch(err){notify(err.message);}
    });
    $("#runFeedScenarioBtn")?.addEventListener("click",()=>{
      const out=$("#feedScenarioResults"),batchId=$("#forecastBatch")?.value;
      if(!out)return;
      if(!batchId){out.textContent="Select a batch before comparing scenarios.";return;}
      try{
        const requestedDays=n($("#forecastPeriod")?.value)||7;
        const baseline=APP.forecastBatch(batchId,requestedDays),batch=APP.getBatch(batchId);
        const birds=Number(baseline.projectedBirds||0);
        const priceRaw=String($("#forecastFeedPrice")?.value||"").trim();
        const historicalPrice=APP.averageFeedCostPerKg();
        const price=priceRaw!==""&&Number.isFinite(Number(priceRaw))&&Number(priceRaw)>0?Number(priceRaw):(Number(historicalPrice)>0?Number(historicalPrice):null);
        if(baseline.currentAge==null||baseline.estimatedTargetAge==null||baseline.forecastDays==null||baseline.forecastDays<=0){
          out.textContent="A valid saved flock date and future target harvest date are required.";return;
        }
        if(baseline.projectedFeedRequirement==null){
          out.textContent=baseline.note||"Complete the daily intake profile in Variables before comparing scenarios.";return;
        }
        if(!Number.isInteger(birds)||birds<=0){out.textContent="No valid live-bird count is available for this batch.";return;}
        if(price==null){out.textContent="Enter a feed cost per kg or record actual feed production costs before comparing cost scenarios.";return;}
        const mortalityChange=Math.min(100,Math.max(0,n($("#scenarioMortality")?.value)))/100;
        const priceChange=n($("#scenarioFeedPrice")?.value)/100;
        const saleChange=n($("#scenarioSalePrice")?.value)/100;
        const baselineFeed=baseline.projectedFeedRequirement;
        const scenarioFeed=baselineFeed*(1-mortalityChange);
        const baselineCost=baselineFeed*price;
        const scenarioCost=scenarioFeed*price*(1+priceChange);
        const adjustedBirds=birds*(1-mortalityChange);
        const revenueUnits=batch?.priceBasis==="kg"?n(batch?.targetWeight)*birds:birds;
        const baseRevenue=n(batch?.expectedPrice)>0&&!(batch?.priceBasis==="kg"&&n(batch?.targetWeight)<=0)?revenueUnits*n(batch.expectedPrice):null;
        const scenarioRevenue=baseRevenue==null?null:baseRevenue*(1-mortalityChange)*(1+saleChange);
        out.innerHTML=`<div class="feed-scenario-grid"><div><small>Baseline feed requirement</small><strong>${fmt(baselineFeed)} kg</strong></div><div><small>Scenario feed requirement</small><strong>${fmt(scenarioFeed)} kg</strong></div><div><small>Baseline feed cost</small><strong>${money(baselineCost)}</strong></div><div><small>Scenario feed cost</small><strong>${money(scenarioCost)}</strong></div><div><small>Baseline birds</small><strong>${fmt(birds)}</strong></div><div><small>Scenario birds</small><strong>${fmt(adjustedBirds)}</strong></div><div><small>Baseline indicative revenue</small><strong>${baseRevenue==null?"Not available":money(baseRevenue)}</strong></div><div><small>Scenario indicative revenue</small><strong>${scenarioRevenue==null?"Not available":money(scenarioRevenue)}</strong></div></div><p class="form-help">Illustrative comparison. Baseline feed uses the selected batch's saved daily intake curve and the recorded flock movements. Additional mortality and price changes are scenario assumptions.</p>`;
      }catch(err){out.textContent=err.message;}
    });
    $$('[data-feed-report]').forEach(btn=>btn.addEventListener("click",async()=>{
      const type=btn.dataset.feedReport;
      const out=$("#feedReportOutput");
      if(!out)return;
      const reportMap={
        inventory:{headers:["Ingredient","Category","Unit","Current price (UGX/kg)","Stock (kg)"],rows:state.ingredients.filter(x=>x.active).map(x=>[x.name,x.category,x.unit||"kg",x.currentPrice,APP.rawStock(x.id)])},
        formulation:{headers:["Formula","Stage","Version","Ingredient","Quantity (kg)","Unit price (UGX)","Cost (UGX)","Inclusion (%)"],rows:state.formulas.flatMap(f=>(f.items||[]).map(i=>[f.name,f.stage,f.version,i.name,i.quantity,i.unitPrice,i.cost,i.inclusionRate]))},
        production:{headers:["Date","Production lot","Formula","Quantity (kg)","Cost (UGX)","Cost/kg (UGX)"],rows:state.production.map(x=>[x.date,x.batchNumber,state.formulas.find(f=>f.id===x.formulaId)?.name||"",x.quantity,x.productionCost,x.costPerKg])},
        consumption:{headers:["Date","Batch","Type","Quantity (kg)","Allocation"],rows:state.consumption.map(x=>[x.date,APP.getBatch(x.batchId)?.name||"",x.type,x.quantity,x.allocationId||""])},
        financial:{headers:["Date","Transaction","Description","Amount (UGX)"],rows:[...state.purchases.map(x=>[x.date,"Purchase",APP.getIngredient(x.ingredientId)?.name||"",x.totalCost]),...state.production.map(x=>[x.date,"Production","Feed production",x.productionCost])]},
        prices:{headers:["Purchase date","Supplier","Ingredient","Quantity (kg)","Unit price (UGX/kg)","Total (UGX)"],rows:state.purchases.map(x=>[x.date,APP.getSupplier(x.supplierId)?.name||"",APP.getIngredient(x.ingredientId)?.name||"",x.quantity,x.unitPrice,x.totalCost])}
      };
      const report=reportMap[type]||reportMap.inventory;
      const pdf=window.FratelBroilerPDF;
      if(!pdf?.downloadTable){
        out.innerHTML='<div class="feed-report-confirmation"><strong>PDF service unavailable</strong><p>Check your internet connection and try again. No CSV or print dialog was opened.</p></div>';
        notify("PDF service is unavailable. Check your internet connection and try again.");
        return;
      }
      const titles={
        inventory:"Feed inventory report",
        formulation:"Feed formulation report",
        production:"Feed production report",
        consumption:"Feed consumption report",
        financial:"Feed financial report",
        prices:"Ingredient price report"
      };
      btn.disabled=true;
      try{
        await pdf.downloadTable({
          title:titles[type]||"Broiler feed report",
          subtitle:"Broiler Feed Management · Generated: "+new Date().toLocaleString("en-UG"),
          headers:report.headers,
          rows:report.rows,
          filename:`FratelAgriPredict_Broiler_Feed_${type}_Report_${new Date().toISOString().slice(0,10)}.pdf`,
          orientation:report.headers.length>=5?"landscape":"portrait"
        });
        out.innerHTML=`<div class="feed-report-confirmation"><strong>${esc(type)} report downloaded as PDF</strong><p>${report.rows.length} record(s) included in the PDF file.</p></div>`;
        notify(`${type.charAt(0).toUpperCase()+type.slice(1)} PDF report downloaded.`);
      }catch(error){
        out.innerHTML=`<div class="feed-report-confirmation"><strong>PDF generation failed</strong><p>${esc(error?.message||"Please try again.")}</p></div>`;
        notify("Could not create PDF: "+(error?.message||"Please try again."));
      }finally{
        btn.disabled=false;
      }
    }));
    const filterIngredients=()=>{
      const query=($("#ingredientSearch")?.value||"").trim().toLowerCase();
      const category=$("#ingredientCategoryFilter")?.value||"";
      $("#ingredientTableBody tr").forEach(row=>{
        const text=row.textContent.toLowerCase();
        const matchesSearch=!query||text.includes(query);
        const matchesCategory=!category||text.includes(category);
        row.hidden=!(matchesSearch&&matchesCategory);
      });
    };
    $("#formulaSearch")?.addEventListener("input",renderFormulaList);
    $("#formulaIngredientSearch")?.addEventListener("input",renderFormulaIngredientLibrary);
    $("#formulaIngredientCategory")?.addEventListener("change",renderFormulaIngredientLibrary);
    $("#ingredientSearch")?.addEventListener("input",filterIngredients);
    $("#ingredientCategoryFilter")?.addEventListener("change",filterIngredients);
    const filterConsumption=()=>{
      const batchId=$("#feedConsumptionBatchFilter")?.value||"";
      const from=$("#feedConsumptionStartDate")?.value||"";
      const to=$("#feedConsumptionEndDate")?.value||"";
      const rows=[...state.consumption.filter(x=>x.type==="feed"),...getLegacyFeedRecords()]
        .filter(x=>(!batchId||x.batchId===batchId)&&(!from||x.date>=from)&&(!to||x.date<=to))
        .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
      renderDailyConsumptionTable(rows,"No feed consumption matches these filters.");
    };
    $("#filterFeedConsumptionBtn")?.addEventListener("click",filterConsumption);
  }
  function refresh(batch) { if(batch) currentBatch(); render(); }
  async function initialise() {
    // Bind navigation immediately. Cloud hydration can be slow or unavailable;
    // it must never leave the feed tabs visible but unresponsive.
    bind();
    const savedTab = state.activeTab;
    switchTab($("#feedTab-" + savedTab) ? savedTab : "dashboard");

    if (typeof APP.hydrate === "function") {
      try { await APP.hydrate(); }
      catch (error) { notify("Feed records could not be loaded from Supabase: " + (error.message || "Check your connection.")); }
    }
    currentBatch();
    document.addEventListener("agripredict:feed-data-updated", () => render());
    document.addEventListener("agripredict:cloud-save-error", event => {
      if (event.detail?.module === "feed") notify("Feed cloud sync failed: " + (event.detail.message || "Check your connection."));
    });
    document.addEventListener("agripredict:cloud-load-error", event => {
      if (event.detail?.module === "feed") notify("Feed records could not be loaded online: " + (event.detail.message || "Check your connection."));
    });

    const raw=$("#inventoryTab-raw");
    if(raw){$$(".inventory-tab-content").forEach(panel=>{const active=panel.id==="inventoryTab-raw";panel.classList.toggle("active",active);panel.hidden=!active;});}
    render();
    if(draftFormulaItems.length)renderDraftFormula();
  }
  window.AgriPredictFeedUI={refresh,render,initialise,syncConsumptionToBroiler:syncFeedConsumptionToBroiler};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",initialise,{once:true});else initialise();
})();

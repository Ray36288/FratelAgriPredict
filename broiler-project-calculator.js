/* FratelAgriPredict Project Calculator — Supabase TypeScript planner connector. */
(() => {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const STAGES = [
    {id:"brooding", label:"Brooding", control:"#pcFormulaBrooding"},
    {id:"starter", label:"Starter", control:"#pcFormulaStarter"},
    {id:"grower", label:"Grower", control:"#pcFormulaGrower"},
    {id:"finisher", label:"Finisher", control:"#pcFormulaFinisher"}
  ];
  let lastPayload = null;
  let lastResult = null;
  let lastSavedPlanId = null;
  let initialized = false;

  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"
  })[char]);
  const numeric = value => {
    if (value == null || value === "") return null;
    const result = Number(value);
    return Number.isFinite(result) ? result : null;
  };
  const fmt = value => value == null ? "—" : Number(value).toLocaleString("en-UG", {maximumFractionDigits:2});
  const money = value => value == null ? "—" : "UGX " + fmt(value);
  const normalizeStage = value => {
    const raw=String(value||"").toLowerCase().trim().replace(/[–—]/g,"-").replace(/[_-]+/g," ");
    if(/^(brooding|broiler brooding|pre ?starter)/.test(raw))return "brooding";
    if(/^(starter|starting)/.test(raw))return "starter";
    if(/^(grower|growing)/.test(raw))return "grower";
    if(/^(finisher|finishing|finish)/.test(raw))return "finisher";
    return raw.trim();
  };
  const dashboard = () => window.FratelAgriPredictDashboard;
  const feedApp = () => window.AgriPredictFeed;
  const allBatches = () => dashboard()?.getBatches?.() || [];
  const feedState = () => feedApp()?.state || {};
  const activeFormulas = () => (Array.isArray(feedState().formulas) ? feedState().formulas : [])
    .filter(formula => String(formula.status || "active").trim().toLowerCase() === "active");

  function setStatus(message, state="") {
    const element=$("#pcServiceStatus");
    if(!element)return;
    element.textContent=message;
    element.classList.toggle("is-ready",state==="ready");
    element.classList.toggle("is-warning",state==="warning");
  }
  function setError(message) {
    const element=$("#pcFormError");
    if(element)element.textContent=message||"";
  }
  function stockFor(ingredientId) {
    const movements=Array.isArray(feedState().rawMovements)?feedState().rawMovements:[];
    return Math.max(0,movements.filter(row=>String(row.ingredientId)===String(ingredientId))
      .reduce((sum,row)=>sum+(numeric(row.quantity)||0),0));
  }
  function ingredientFor(id) {
    try { return feedApp()?.getIngredient?.(id) || (feedState().ingredients||[]).find(x=>String(x.id)===String(id)) || null; }
    catch (_) { return null; }
  }
  function formulasForStage(stageId) {
    return activeFormulas().filter(formula=>normalizeStage(formula.stage||formula.productionStage||formula.feedStage)===stageId);
  }
  function fillSelect(select, formulas, placeholder) {
    if(!select)return;
    const previous=select.value;
    select.innerHTML='<option value="">'+esc(placeholder)+'</option>'+formulas.map(formula=>{
      const price=numeric(formula.costPerKg);
      return '<option value="'+esc(formula.id)+'">'+esc(formula.name)+(price==null?"":" · "+money(price)+"/kg")+'</option>';
    }).join("");
    if(formulas.some(formula=>String(formula.id)===previous))select.value=previous;
  }
  function loadInputs() {
    const batchSelect=$("#pcIntakeTemplate");
    const batches=allBatches();
    const oldBatch=batchSelect?.value||"";
    if(batchSelect){
      batchSelect.innerHTML='<option value="">Select a saved batch intake curve</option>'+batches.map(batch=>{
        const hasCurve=Array.isArray(batch.dailyFeedIntakeKgPerBird)&&batch.dailyFeedIntakeKgPerBird.some(v=>v!=null&&v!=="");
        const title=batch.name||batch.batchName||("Batch "+String(batch.id).slice(0,8));
        return '<option value="'+esc(batch.id)+'">'+esc(title)+(hasCurve?"":" · no intake values")+'</option>';
      }).join("");
      if(batches.some(batch=>String(batch.id)===oldBatch))batchSelect.value=oldBatch;
    }
    STAGES.forEach(stage=>fillSelect($(stage.control),formulasForStage(stage.id),"Select "+stage.label+" formula"));
    renderIngredientInputs();
  }
  function selectedFormulas() {
    return STAGES.map(stage=>{
      const id=$(stage.control)?.value;
      return id ? activeFormulas().find(formula=>String(formula.id)===String(id)) : null;
    }).filter(Boolean);
  }
  function renderIngredientInputs() {
    const host=$("#pcIngredientInputs");
    const adjustments=$("#pcFormulaAdjustments");
    if(!host)return;
    const formulas=selectedFormulas();
    if(adjustments){
      adjustments.innerHTML=formulas.length?formulas.map(formula=>{
        const rows=(formula.items||[]).map(item=>{
          const id=String(item.ingredientId||item.ingredient_id||"");
          const ingredient=ingredientFor(id);
          return '<tr><td>'+esc(ingredient?.name||item.name||id)+'</td><td><input class="pc-recipe-quantity" type="number" min="0.001" step="any" data-recipe-formula="'+esc(formula.id)+'" data-recipe-ingredient="'+esc(id)+'" value="'+esc(item.quantity??item.quantity_kg??"")+'" aria-label="Temporary recipe quantity for '+esc(ingredient?.name||item.name||id)+' in '+esc(formula.name)+'"></td></tr>';
        }).join("");
        const stage=normalizeStage(formula.stage||formula.productionStage||formula.feedStage);
        const label=STAGES.find(x=>x.id===stage)?.label||stage;
        return '<div class="pc-formula-adjustment"><strong>'+esc(label)+' · '+esc(formula.name)+'</strong><div class="table-container"><table><thead><tr><th>Ingredient</th><th>Recipe quantity (kg)</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>';
      }).join(""):'<p class="empty-message">Select saved formulas to make temporary recipe adjustments.</p>';
    }
    const unique=new Map();
    formulas.forEach(formula=>(formula.items||[]).forEach(item=>{
      const id=String(item.ingredientId||item.ingredient_id||"");
      if(!id)return;
      const ingredient=ingredientFor(id);
      const currentPrice=numeric(ingredient?.currentPrice??ingredient?.price??item.unitPrice??item.unit_price);
      const entry=unique.get(id)||{
        id,name:ingredient?.name||item.name||id,price:currentPrice,
        stock:stockFor(id),formulaUses:[]
      };
      entry.formulaUses.push(formula.name);
      unique.set(id,entry);
    }));
    if(!unique.size){
      host.innerHTML='<p class="empty-message">Select saved formulas to see ingredient prices and available stock.</p>';
      return;
    }
    host.innerHTML='<table><thead><tr><th>Ingredient</th><th>Used in formulas</th><th>In stock (kg)</th><th>Planning price (UGX/kg)</th></tr></thead><tbody>'+
      [...unique.values()].map(item=>'<tr><td><strong>'+esc(item.name)+'</strong></td><td>'+esc([...new Set(item.formulaUses)].join(", "))+'</td><td>'+fmt(item.stock)+'</td><td><input class="pc-ingredient-price" type="number" min="0" step="any" data-ingredient-price="'+esc(item.id)+'" value="'+(item.price==null?"":esc(item.price))+'" placeholder="Enter price" aria-label="Planning price for '+esc(item.name)+'"></td></tr>').join("")+
      '</tbody></table>';
  }
  function addHouseRow(name="",capacity="",turnaround="") {
    const host=$("#pcHouseRows");
    if(!host)return;
    const row=document.createElement("div");
    row.className="pc-house-row";
    row.dataset.houseRow="";
    row.innerHTML='<div class="form-field"><label>House name</label><input type="text" data-house-name required placeholder="e.g. House A"></div>'+
      '<div class="form-field"><label>Capacity (birds)</label><input type="number" data-house-capacity min="1" step="1" required placeholder="Capacity"></div>'+
      '<div class="form-field"><label>Cleaning / turnaround (days)</label><input type="number" data-house-turnaround min="0" step="1" required placeholder="Days"></div>'+
      '<button type="button" class="text-button danger-text pc-remove-house" data-remove-house>Remove</button>';
    row.querySelector("[data-house-name]").value=name;
    row.querySelector("[data-house-capacity]").value=capacity;
    row.querySelector("[data-house-turnaround]").value=turnaround;
    host.appendChild(row);
    refreshHouseRemoveButtons();
  }
  function refreshHouseRemoveButtons() {
    const rows=$$("[data-house-row]");
    rows.forEach(row=>{
      const button=row.querySelector("[data-remove-house]");
      if(button)button.disabled=rows.length===1;
    });
  }
  function buildPayload() {
    const value=id=>String($(id)?.value||"").trim();
    const requiredNumber=(id,label,min=0,integer=false)=>{
      const raw=value(id),n=numeric(raw);
      if(n==null||n<min||(integer&&!Number.isInteger(n)))throw new Error(label+" is required"+(integer?" as a whole number.":"."));
      return n;
    };
    const sourceBatch=allBatches().find(batch=>String(batch.id)===value("#pcIntakeTemplate"));
    if(!sourceBatch)throw new Error("Select a batch with the daily intake curve you want to use.");
    const intake=Array.isArray(sourceBatch.dailyFeedIntakeKgPerBird)?sourceBatch.dailyFeedIntakeKgPerBird.slice():[];
    if(!intake.some(x=>x!=null&&x!==""))throw new Error("The selected batch has no saved daily intake values. Enter and save its intake curve under Variables first.");
    const planningMonths=requiredNumber("#pcPlanningMonths","Planning period",1,true);
    const batchInterval=requiredNumber("#pcBatchInterval","Days between batches",1,true);
    const harvestDays=requiredNumber("#pcDaysToHarvest","Days to harvest",1,true);
    const birds=requiredNumber("#pcBirdsPerBatch","Birds per batch",1,true);
    const houses=$$("[data-house-row]").map((row,index)=>({
      house_id:"planned-house-"+(index+1),
      name:row.querySelector("[data-house-name]").value.trim(),
      capacity_birds:requiredNumberWithin(row.querySelector("[data-house-capacity]"),"House capacity",1,true),
      turnaround_days:requiredNumberWithin(row.querySelector("[data-house-turnaround]"),"House turnaround days",0,true),
    }));
    if(houses.some(h=>!h.name))throw new Error("Enter a name for every poultry house.");
    if(!houses.some(h=>h.capacity_birds>=birds))throw new Error("At least one poultry house must have capacity for the selected birds per batch.");

    const selected=[];
    for(const stage of STAGES){
      const formulaId=value(stage.control);
      const formula=formulaId?activeFormulas().find(x=>String(x.id)===formulaId):null;
      const stageRequired=harvestDays>=({brooding:1,starter:8,grower:15,finisher:22}[stage.id]);
      if(stageRequired&&!formula)throw new Error("Select a saved "+stage.label+" formula. This stage is required before harvest.");
      if(!formula)continue;
      const items=(formula.items||[]).map(item=>{
        const id=String(item.ingredientId||item.ingredient_id||"");
        const ingredient=ingredientFor(id);
        const priceInput=$('[data-ingredient-price="'+CSS.escape(id)+'"]');
        const entered=priceInput?.value;
        const price=numeric(entered!==undefined?entered:(ingredient?.currentPrice??ingredient?.price??item.unitPrice??item.unit_price));
        return {
          ingredient_id:id,
          ingredient_name:ingredient?.name||item.name||id,
          quantity_kg:numeric($('[data-recipe-formula="'+CSS.escape(String(formula.id))+'"][data-recipe-ingredient="'+CSS.escape(id)+'"]')?.value ?? item.quantity ?? item.quantity_kg),
          unit_price_ugx_per_kg:price
        };
      });
      if(items.some(item=>!item.ingredient_id||item.quantity_kg==null||item.quantity_kg<=0))throw new Error("A selected formula has an invalid ingredient quantity. Check it in Feed Management.");
      selected.push({
        formula_id:String(formula.id),name:formula.name,stage:stage.id,items
      });
    }
    const ingredientIds=[...new Set(selected.flatMap(f=>f.items.map(item=>item.ingredient_id)))];
    const priceOverrides={};
    const stock={};
    ingredientIds.forEach(id=>{
      const priceInput=$('[data-ingredient-price="'+CSS.escape(id)+'"]');
      const price=numeric(priceInput?.value);
      if(price!=null)priceOverrides[id]=price;
      else {
        const ingredient=ingredientFor(id);
        const item=selected.flatMap(f=>f.items).find(x=>x.ingredient_id===id);
        const fallback=numeric(ingredient?.currentPrice??ingredient?.price??item?.unit_price_ugx_per_kg);
        if(fallback!=null)priceOverrides[id]=fallback;
      }
      stock[id]=stockFor(id);
    });
    const payload={
      plan_name:value("#pcPlanName")||"Broiler production plan",
      start_date:value("#pcStartDate"),
      planning_months:planningMonths,
      batch_interval_days:batchInterval,
      days_to_harvest:harvestDays,
      birds_per_batch:birds,
      houses,
      daily_intake_kg_per_bird:intake,
      formulas:selected,
      ingredient_prices_ugx_per_kg:priceOverrides,
      opening_ingredient_stock_kg:stock,
    };
    const mortality=numeric(value("#pcMortality"));
    if(mortality!=null)payload.expected_mortality_percent=mortality;
    const salePrice=numeric(value("#pcSellingPrice"));
    if(salePrice!=null){
      const basis=value("#pcSellingBasis");
      const selling={basis,amount_ugx:salePrice};
      if(basis==="per_kg"){
        const weight=requiredNumber("#pcAverageWeight","Expected harvest weight",0.001,false);
        selling.average_harvest_weight_kg=weight;
      }
      payload.selling_price=selling;
    }
    const chickPrice=numeric(value("#pcChickPrice"));
    if(chickPrice!=null)payload.chick_price_per_bird_ugx=chickPrice;
    const otherCosts={
      vaccines_medication:numeric(value("#pcVaccines"))||0,
      litter_bedding:numeric(value("#pcLitter"))||0,
      heating_electricity:numeric(value("#pcHeating"))||0,
      labour:numeric(value("#pcLabour"))||0,
      transport_marketing:numeric(value("#pcTransport"))||0,
      other:numeric(value("#pcOtherCosts"))||0
    };
    if(Object.values(otherCosts).some(x=>x>0)||$("#pcCostsComplete")?.checked){
      payload.other_costs_per_batch_ugx=otherCosts;
    }
    payload.non_feed_costs_complete=!!$("#pcCostsComplete")?.checked;
    return payload;
  }
  function requiredNumberWithin(input,label,min,integer) {
    const value=numeric(input?.value);
    if(value==null||value<min||(integer&&!Number.isInteger(value)))throw new Error(label+" is required"+(integer?" as a whole number.":"."));
    return value;
  }
  async function request(path, options={}) {
    const client=window.supabaseClient;
    if(!client?.functions?.invoke)throw new Error("Supabase production planner is not available. Reload the page and sign in again.");
    const auth=client.auth;
    if(!auth)throw new Error("Supabase login is not available. Sign in again and reload the page.");
    const {data:sessionData,error:sessionError}=await auth.getSession();
    if(sessionError)throw sessionError;
    if(!sessionData?.session?.access_token)throw new Error("Your login session has expired. Sign in again.");

    let action="", requestBody={};
    if(path==="/healthz"||path==="/health") {
      action="health";
    } else if(path==="/v1/production-plans/preview") {
      action="preview";
      requestBody.payload=typeof options.body==="string"?JSON.parse(options.body):(options.body||{});
    } else if(path==="/v1/production-plans") {
      if(String(options.method||"GET").toUpperCase()==="POST") {
        action="save";
        requestBody.payload=typeof options.body==="string"?JSON.parse(options.body):(options.body||{});
      } else {
        action="list";
      }
    } else if(path.startsWith("/v1/production-plans/")) {
      action="get";
      requestBody.plan_id=decodeURIComponent(path.slice("/v1/production-plans/".length));
    } else {
      throw new Error("Unknown production planner request.");
    }

    const {data,error}=await client.functions.invoke("production-plans",{body:{action,...requestBody}});
    if(error) {
      let message=error.message||"Supabase production planner request failed.";
      try {
        const context=error.context;
        if(context&&typeof context.clone==="function") {
          const details=await context.clone().json();
          message=details?.detail||details?.message||message;
        }
      } catch (_) {}
      throw new Error(message);
    }
    return data;
  }
  function summaryCard(label,value,sub="") {
    return '<div class="pc-summary-card"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</div>';
  }
  function renderResult(result) {
    lastResult=result;
    $("#pcResults").hidden=false;
    $("#pcResultTitle").textContent=result.plan_name||"Production plan";
    $("#pcResultDates").textContent=result.scheduled_batch_count+" batches · placements from "+result.planning_start_date+" to "+result.placement_window_end_date+" · last harvest "+result.last_scheduled_harvest_date;
    const summary=result.financial_summary||{};
    $("#pcSummaryCards").innerHTML=[
      summaryCard("Scheduled batches",fmt(result.scheduled_batch_count)),
      summaryCard("Total birds placed",fmt(result.scheduled_batch_count*result.birds_per_batch)),
      summaryCard("Total feed required",summary.total_feed_required_kg==null?"Incomplete":fmt(summary.total_feed_required_kg)+" kg"),
      summaryCard("Ingredient purchase cost",money(summary.total_ingredient_purchase_cost_ugx)),
      summaryCard("Total production cost",money(summary.total_production_cost_ugx)),
      summaryCard("Expected sales revenue",money(summary.total_sales_revenue_ugx)),
      summaryCard("Estimated net profit",money(summary.estimated_net_profit_ugx)),
      summaryCard("Expected birds sold",fmt(summary.expected_birds_sold)),
      summaryCard(
        "Break-even selling price",
        money(lastPayload?.selling_price?.basis==="per_kg"
          ? summary.break_even_sale_price_per_kg_ugx
          : summary.break_even_sale_price_per_bird_ugx),
        lastPayload?.selling_price?.basis==="per_kg" ? "per kg liveweight" : "per bird"
      ),
      summaryCard("Last scheduled harvest",result.last_scheduled_harvest_date)
    ].join("");

    const procurement=result.ingredient_procurement||[];
    $("#pcProcurementTable").innerHTML=procurement.length?'<table><thead><tr><th>Ingredient</th><th>Total required</th><th>Opening stock</th><th>Need to buy</th><th>Price/kg</th><th>Purchase cost</th></tr></thead><tbody>'+
      procurement.map(x=>'<tr><td><strong>'+esc(x.ingredient_name)+'</strong></td><td>'+fmt(x.required_kg)+' kg</td><td>'+fmt(x.opening_stock_kg)+' kg</td><td>'+fmt(x.purchase_kg)+' kg</td><td>'+money(x.unit_price_ugx_per_kg)+'</td><td>'+money(x.estimated_purchase_cost_ugx)+'</td></tr>').join("")+'</tbody></table>'
      :'<p class="empty-message">No ingredient requirement could be calculated. Check the daily intake and stage formula selections.</p>';

    $("#pcBatchReports").innerHTML=(result.batches||[]).map(batch=>{
      const feed=batch.feed||{};
      const stageRows=(feed.stage_requirements||[]).map(stage=>'<tr><td>'+esc(stage.stage)+'</td><td>'+esc(stage.formula_name||"Formula missing")+'</td><td>'+fmt(stage.required_feed_kg)+' kg</td><td>'+money(stage.known_feed_cost_ugx)+'</td></tr>').join("");
      const itemRows=(batch.ingredient_procurement||[]).map(item=>'<tr><td>'+esc(item.ingredient_name)+'</td><td>'+fmt(item.required_kg)+' kg</td><td>'+fmt(item.purchase_kg)+' kg</td><td>'+money(item.estimated_purchase_cost_ugx)+'</td></tr>').join("");
      return '<details class="pc-batch-report"><summary><span>Batch '+batch.batch_number+' · '+esc(batch.house_name)+'</span><span>'+esc(batch.placement_date)+' → '+esc(batch.harvest_date)+'</span></summary>'+
        '<div class="pc-batch-report-body">'+
        '<div class="pc-batch-metrics">'+
        '<div class="pc-batch-metric"><span>Birds placed</span><strong>'+fmt(batch.birds_placed)+'</strong></div>'+
        '<div class="pc-batch-metric"><span>Feed required</span><strong>'+(feed.feed_required_kg==null?"Incomplete":fmt(feed.feed_required_kg)+" kg")+'</strong></div>'+
        '<div class="pc-batch-metric"><span>Feed cost</span><strong>'+money(feed.feed_cost_ugx)+'</strong></div>'+
        '<div class="pc-batch-metric"><span>Birds expected sold</span><strong>'+fmt(batch.expected_birds_sold)+'</strong></div>'+
        '<div class="pc-batch-metric"><span>Sales revenue</span><strong>'+money(batch.sales_revenue_ugx)+'</strong></div>'+
        '<div class="pc-batch-metric"><span>Estimated profit</span><strong>'+money(batch.estimated_profit_ugx)+'</strong></div>'+
        '</div><h4>Feed by stage</h4><div class="table-container"><table><thead><tr><th>Stage</th><th>Selected formula</th><th>Feed required</th><th>Known feed cost</th></tr></thead><tbody>'+stageRows+'</tbody></table></div>'+
        '<h4>Ingredient requirements</h4><div class="table-container"><table><thead><tr><th>Ingredient</th><th>Required</th><th>Purchase quantity</th><th>Purchase cost</th></tr></thead><tbody>'+itemRows+'</tbody></table></div>'+
        '<p class="form-help">'+(feed.missing_intake_days?.length?"Missing intake on flock days: "+feed.missing_intake_days.join(", "):"Daily intake values are complete for this harvest age.")+
        (feed.missing_formula_stages?.length?" Missing formulas: "+feed.missing_formula_stages.join(", "):"")+'</p>'+
        '</div></details>';
    }).join("");

    const cash=result.monthly_cash_flow||[];
    $("#pcCashFlowTable").innerHTML=cash.length?'<table><thead><tr><th>Month</th><th>Ingredient purchases</th><th>Other costs</th><th>Sales</th><th>Net cash flow</th><th>Status</th></tr></thead><tbody>'+
      cash.map(x=>'<tr><td>'+esc(x.month)+'</td><td>'+money(x.known_ingredient_purchases_ugx)+'</td><td>'+money(x.known_other_production_costs_ugx)+'</td><td>'+money(x.known_sales_revenue_ugx)+'</td><td>'+money(x.known_net_cash_flow_ugx)+'</td><td>'+(x.complete?"Complete":"Missing inputs")+'</td></tr>').join("")+
      '</tbody></table>':'<p class="empty-message">Monthly cash flow is not available.</p>';

    const warnings=result.assumptions_and_warnings||[];
    $("#pcWarnings").innerHTML=warnings.length?warnings.map(x=>'<li>'+esc(x)+'</li>').join(""):"<li>No outstanding assumptions were reported.</li>";
    $("#pcSaveBtn").disabled=false;
    $("#pcResults").scrollIntoView({behavior:"smooth",block:"start"});
  }
  function showSavedPlans(rows) {
    const host=$("#pcSavedPlansList");
    if(!host)return;
    host.innerHTML=rows.length?rows.map(row=>'<div class="pc-saved-plan-item"><div><strong>'+esc(row.assumptions?.plan_name||"Production plan")+'</strong><small>'+esc(row.generated_at||"Saved")+' · '+(row.horizon_days||"—")+' days</small></div><div><strong>'+money(row.projected_profit)+'</strong><small>Projected profit</small></div><button type="button" class="btn btn-outline" data-open-plan="'+esc(row.id)+'">Open report</button></div>').join(""):'<p class="empty-message">No saved production plans were found for this farm.</p>';
    $("#pcSavedPlans").hidden=false;
  }
  async function loadSavedPlans() {
    try{
      setStatus("Loading saved production plans…");
      const rows=await request("/v1/production-plans");
      showSavedPlans(Array.isArray(rows)?rows:[]);
      setStatus("Saved plans loaded.", "ready");
    }catch(error){
      setStatus(error.message,"warning");
    }
  }
  async function openSavedPlan(planId) {
    try{
      setStatus("Opening saved production plan…");
      const saved=await request("/v1/production-plans/"+encodeURIComponent(planId));
      lastPayload=saved.input_snapshot||null;
      if(!saved.result_snapshot)throw new Error("The saved report is missing its calculation snapshot.");
      renderResult(saved.result_snapshot);
      $("#pcSaveBtn").disabled=true;
      $("#pcSaveBtn").textContent="Already saved";
      setStatus("Saved production report opened. This is the original saved snapshot.", "ready");
    }catch(error){
      setStatus(error.message||"Could not open this saved plan.","warning");
    }
  }
  async function preview(event) {
    event?.preventDefault();
    setError("");
    const button=$("#pcPreviewBtn");
    button.disabled=true;
    button.textContent="Calculating…";
    try{
      lastPayload=buildPayload();
      lastResult=await request("/v1/production-plans/preview",{
        method:"POST",body:JSON.stringify(lastPayload)
      });
      renderResult(lastResult);
      lastSavedPlanId=null;
      $("#pcSaveBtn").disabled=false;
      $("#pcSaveBtn").textContent="Save as production plan";
      setStatus("Calculation complete. These are temporary scenario results; farm records have not been changed.", "ready");
    }catch(error){
      setError(error.message||"The production plan could not be calculated.");
      setStatus("Check the planning inputs and Supabase connection.", "warning");
      $("#pcSaveBtn").disabled=true;
    }finally{
      button.disabled=false;
      button.textContent="Calculate production plan";
    }
  }
  async function savePlan() {
    if(!lastPayload||!lastResult)return;
    const button=$("#pcSaveBtn");
    button.disabled=true;
    button.textContent="Saving…";
    setError("");
    try{
      const response=await request("/v1/production-plans",{
        method:"POST",body:JSON.stringify(lastPayload)
      });
      lastSavedPlanId=response.plan_id;
      setStatus("Production plan saved to your farm records. Plan ID: "+lastSavedPlanId,"ready");
      button.textContent="Plan saved";
      await loadSavedPlans();
    }catch(error){
      setError(error.message||"The production plan could not be saved.");
      setStatus("Saving failed. Your temporary scenario is still available.", "warning");
      button.disabled=false;
      button.textContent="Save as production plan";
    }
  }
  function init() {
    if(initialized||!$("#projectCalculatorPage"))return;
    initialized=true;
    const now=new Date();
    $("#pcStartDate").value=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
    loadInputs();
    request("/healthz").then(()=>setStatus("Supabase production planner is available. Your signed-in session is ready.", "ready"))
      .catch(error=>setStatus(/sign in|session has expired/i.test(error.message)
        ?"Sign in to use the Supabase production planner."
        :"Supabase production planner is not responding: "+error.message, "warning"));
    $("#pcPlanForm")?.addEventListener("submit",preview);
    const invalidatePreview=()=>{
      if(!lastResult)return;
      lastPayload=null;
      lastResult=null;
      lastSavedPlanId=null;
      $("#pcSaveBtn").disabled=true;
      $("#pcSaveBtn").textContent="Save as production plan";
      setStatus("Inputs changed. Calculate the plan again before saving.", "warning");
    };
    $("#pcPlanForm")?.addEventListener("input",invalidatePreview);
    $("#pcPlanForm")?.addEventListener("change",invalidatePreview);
    $("#pcSaveBtn")?.addEventListener("click",savePlan);
    $("#pcAddHouseBtn")?.addEventListener("click",()=>addHouseRow());
    $("#pcHouseRows")?.addEventListener("click",event=>{
      const button=event.target.closest("[data-remove-house]");
      if(!button)return;
      button.closest("[data-house-row]")?.remove();
      refreshHouseRemoveButtons();
    });
    $("#pcIntakeTemplate")?.addEventListener("change",()=>{
      const batch=allBatches().find(x=>String(x.id)===$("#pcIntakeTemplate").value);
      const houseName=batch?.house||batch?.houseName||"";
      const rows=$$("[data-house-row]");
      if(rows.length===1&&!rows[0].querySelector("[data-house-name]").value)rows[0].querySelector("[data-house-name]").value=houseName;
    });
    STAGES.forEach(stage=>$(stage.control)?.addEventListener("change",renderIngredientInputs));
    $("#pcSellingBasis")?.addEventListener("change",()=>{
      const kg=$("#pcSellingBasis").value==="per_kg";
      $("#pcAverageWeightField").hidden=!kg;
    });
    $("#pcAverageWeightField").hidden=true;
    $("#pcSavedPlansBtn")?.addEventListener("click",loadSavedPlans);
    $("#pcRefreshSavedBtn")?.addEventListener("click",loadSavedPlans);
    $("#pcSavedPlansList")?.addEventListener("click",event=>{
      const button=event.target.closest("[data-open-plan]");
      if(button)openSavedPlan(button.dataset.openPlan);
    });
    $("#pcPrintBtn")?.addEventListener("click",()=>{
      document.body.classList.add("pc-printing");
      window.print();
      setTimeout(()=>document.body.classList.remove("pc-printing"),700);
    });
    window.addEventListener("afterprint",()=>document.body.classList.remove("pc-printing"));
    document.addEventListener("agripredict:feed-data-updated",loadInputs);
    document.addEventListener("agripredict:broiler-data-updated",loadInputs);
    document.addEventListener("agripredict:broiler-data-loaded",loadInputs);
    document.addEventListener("click",event=>{
      if(event.target.closest('[data-view="project-calculator"]'))loadInputs();
    });
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});
  else init();
})();

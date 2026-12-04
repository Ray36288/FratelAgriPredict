/* =========================================================
   AGRIPREDICT — MAIN FARMER DASHBOARD LIVE GRAPHS
   All chart values are derived from saved portfolio records.
   No sample or projected values are plotted.
========================================================= */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const n = value => { const v=Number(value); return Number.isFinite(v)?v:0; };
  const esc = value => String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const money = value => "UGX "+Math.round(n(value)).toLocaleString("en-UG");
  const fmt = value => n(value).toLocaleString("en-UG",{maximumFractionDigits:2});
  const today = () => { const d=new Date(); return new Date(d.getFullYear(),d.getMonth(),d.getDate()); };
  const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  const dateLabel = value => { const d=new Date(value+"T12:00:00"); return Number.isNaN(d.getTime())?value:d.toLocaleDateString("en-UG",{day:"numeric",month:"short"}); };
  const PALETTE = {weight:"#168B50",mortality:"#D97732",feed:"#3189B8",sales:"#168B50",expenses:"#D97732"};
  let lastModel = null;

  function liveBirds(batch) {
    const records=Array.isArray(batch.records)?batch.records:[];
    const losses=records.filter(r=>r?.type==="mortality"||r?.type==="sale").reduce((s,r)=>s+n(r.quantity),0);
    const additions=records.filter(r=>r?.type==="addition").reduce((s,r)=>s+n(r.quantity),0);
    return Math.max(0,n(batch.initialBirds)+additions-losses);
  }
  function getBatchOptions(batches) {
    const select=$("farmTrendBatch"); if(!select)return;
    const current=select.value||"all";
    const options=['<option value="all">All batches</option>',...batches.map((b,i)=>`<option value="${esc(String(b.id||i))}">${esc(b.name||"Batch "+(i+1))}</option>`)];
    select.innerHTML=options.join("");
    if([...select.options].some(o=>o.value===current))select.value=current;
  }
  function recordsFor(batches,period) {
    const start=new Date(today()); start.setDate(start.getDate()-period+1);
    const startISO=iso(start), endISO=iso(today());
    const rows=[];
    batches.forEach((batch,index)=>(Array.isArray(batch.records)?batch.records:[]).forEach(record=>{
      const date=String(record.date||"").slice(0,10);
      if(/^\d{4}-\d{2}-\d{2}$/.test(date)&&date>=startISO&&date<=endISO)rows.push({...record,date,batchId:String(batch.id||index),batchName:batch.name||"Batch "+(index+1)});
    }));
    return rows;
  }
  function aggregateTrend(records,metric) {
    const byDate=new Map();
    records.forEach(r=>{
      let value=null;
      if(metric==="weight"&&r.type==="weight"&&n(r.averageWeight)>0)value=n(r.averageWeight);
      if(metric==="mortality"&&r.type==="mortality")value=n(r.quantity);
      if(metric==="feed"&&r.type==="feed")value=n(r.quantity);
      if(value===null||value<0)return;
      const prior=byDate.get(r.date)||{sum:0,count:0};
      prior.sum+=value;prior.count++;
      byDate.set(r.date,prior);
    });
    return [...byDate.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([date,v])=>({date,value:metric==="weight"?v.sum/v.count:v.sum}));
  }
  function lineSVG(series,unit) {
    const points=series.filter(p=>Number.isFinite(p.value));
    if(!points.length)return '<div class="chart-empty">No recorded entries for this measure in the selected period.</div>';
    const W=760,H=238,L=58,R=18,T=18,B=42,plotW=W-L-R,plotH=H-T-B;
    const max=Math.max(1,...points.map(p=>p.value)),min=Math.min(0,...points.map(p=>p.value)),range=max-min||1;
    const coords=points.map((p,i)=>({x:L+(points.length===1?plotW/2:i/(points.length-1)*plotW),y:T+(max-p.value)/range*plotH,...p}));
    const grid=[0,1,2,3].map(i=>{const y=T+i*plotH/3;const v=max-i*range/3;return `<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="#E8EFEA" stroke-width="1"/><text x="${L-9}" y="${y+4}" text-anchor="end" font-size="10" fill="#829087">${fmt(v)}</text>`;}).join("");
    const line=coords.map(p=>p.x+","+p.y).join(" ");
    const circles=coords.map(p=>`<circle cx="${p.x}" cy="${p.y}" r="4" fill="${PALETTE[$("farmTrendMetric")?.value||"weight"]}" stroke="#fff" stroke-width="2"><title>${esc(dateLabel(p.date))}: ${fmt(p.value)} ${esc(unit)}</title></circle>`).join("");
    const first=coords[0],last=coords[coords.length-1];
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Recorded ${esc(unit)} over time">${grid}<polyline points="${line}" fill="none" stroke="${PALETTE[$("farmTrendMetric")?.value||"weight"]}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${circles}<text x="${L}" y="${H-13}" font-size="10" fill="#829087">${esc(dateLabel(first.date))}</text><text x="${W-R}" y="${H-13}" text-anchor="end" font-size="10" fill="#829087">${esc(dateLabel(last.date))}</text></svg>`;
  }
  function renderTrend(model) {
    const metric=$("farmTrendMetric")?.value||"weight",period=n($("farmTrendPeriod")?.value)||30,batch=$("farmTrendBatch")?.value||"all";
    const all=Array.isArray(model.batches)?model.batches:[];
    getBatchOptions(all);
    const selected=batch==="all"?all:all.filter((b,i)=>String(b.id||i)===batch);
    const records=recordsFor(selected,period);
    const names={weight:["Average bird weight","kg"],mortality:["Mortality","birds"],feed:["Feed consumed","kg"]};
    const [label,unit]=names[metric]||names.weight;
    const chart=$("farmTrendChart");
    if(chart)chart.innerHTML=lineSVG(aggregateTrend(records,metric),unit);
    const note=$("farmTrendNote");
    if(note)note.textContent=`${label} · recorded broiler entries · last ${period} days${batch==="all"?" · all batches":""}`;
  }
  function renderFinance(model) {
    const chart=$("farmFinanceChart");if(!chart)return;
    const period=n($("farmTrendPeriod")?.value)||30;
    const start=new Date(today());start.setDate(start.getDate()-period+1);
    const startISO=iso(start),endISO=iso(today());
    const map=new Map();
    (model.transactions||[]).forEach(tx=>{
      const date=String(tx.date||"").slice(0,10);if(date<startISO||date>endISO)return;
      const row=map.get(date)||{date,sales:0,expenses:0};row.expenses+=n(tx.amount);map.set(date,row);
    });
    (model.batches||[]).forEach(batch=>(batch.records||[]).forEach(record=>{
      const date=String(record.date||"").slice(0,10);if(record.type!=="sale"||date<startISO||date>endISO)return;
      const amount=n(record.amount)||n(record.quantity)*n(record.unitPrice);
      if(amount<=0)return;const row=map.get(date)||{date,sales:0,expenses:0};row.sales+=amount;map.set(date,row);
    }));
    const rows=[...map.values()].sort((a,b)=>a.date.localeCompare(b.date));
    if(!rows.length){chart.innerHTML='<div class="chart-empty">No recorded sales or expense transactions in this period.</div>';return;}
    const W=560,H=220,L=58,R=14,T=16,B=40,pw=W-L-R,ph=H-T-B;
    const max=Math.max(1,...rows.flatMap(r=>[r.sales,r.expenses]));
    const grid=[0,1,2,3].map(i=>{const y=T+i*ph/3;return `<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="#E8EFEA"/><text x="${L-7}" y="${y+4}" text-anchor="end" font-size="9" fill="#829087">${Math.round(max*(1-i/3)/1000)}k</text>`;}).join("");
    const line=(key,color)=>{const pts=rows.map((r,i)=>({x:L+(rows.length===1?pw/2:i/(rows.length-1)*pw),y:T+(max-r[key])/max*ph}));return `<polyline points="${pts.map(p=>p.x+","+p.y).join(" ")}" fill="none" stroke="${color}" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>`+pts.map(p=>`<circle cx="${p.x}" cy="${p.y}" r="3" fill="${color}"/>`).join("");};
    chart.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily recorded sales and expenses">${grid}${line("sales",PALETTE.sales)}${line("expenses",PALETTE.expenses)}<text x="${L}" y="${H-12}" font-size="9" fill="#829087">${esc(dateLabel(rows[0].date))}</text><text x="${W-R}" y="${H-12}" text-anchor="end" font-size="9" fill="#829087">${esc(dateLabel(rows[rows.length-1].date))}</text></svg><div class="farm-chart-legend"><span><i style="background:${PALETTE.sales}"></i>Recorded sales</span><span><i style="background:${PALETTE.expenses}"></i>Recorded expenses</span></div>`;
  }
  function renderExpenses(model) {
    const chart=$("farmExpenseChart");if(!chart)return;
    const sums=model.sums||{},counts=model.categoryRecentCount||{};
    const parts=[["Feed",n(sums.feed),n(counts.feed),"#22A65A"],["Labour",n(sums.labour),n(counts.labour),"#3189B8"],["Veterinary / health",n(sums.veterinary),n(counts.veterinary),"#D97732"],["Other",n(sums.other),n(counts.other),"#8B78B8"]];
    const total=parts.reduce((s,p)=>s+p[1],0),max=Math.max(1,...parts.map(p=>p[1]));
    chart.innerHTML=total?parts.map(([label,value,count,color])=>`<div class="farm-bar-row"><span class="farm-bar-label">${label}</span><div class="farm-bar-track"><div class="farm-bar-fill" style="width:${value/max*100}%;background:${color}"></div></div><strong class="farm-bar-value">${count?money(value):"No records"}</strong></div>`).join(""):'<div class="chart-empty">No recorded operating expenses in the last 30 days.</div>';
  }
  function renderBatches(model) {
    const chart=$("farmBatchChart");if(!chart)return;
    const batches=(model.batches||[]).map((b,i)=>{
      const records=Array.isArray(b.records)?b.records:[];
      const initial=n(b.initialBirds),deaths=records.filter(r=>r.type==="mortality").reduce((s,r)=>s+n(r.quantity),0);
      return {name:b.name||"Batch "+(i+1),live:liveBirds(b),mortality:initial>0?deaths/initial*100:0};
    }).filter(b=>b.live>0);
    if(!batches.length){chart.innerHTML='<div class="chart-empty">No active broiler batch quantities are connected yet.</div>';return;}
    const max=Math.max(1,...batches.map(b=>b.live));
    chart.innerHTML=batches.map(b=>`<div class="farm-batch-row"><span class="farm-batch-name">${esc(b.name)}</span><div class="farm-batch-track"><div class="farm-batch-fill" style="width:${b.live/max*100}%"></div></div><strong class="farm-batch-count">${Math.round(b.live).toLocaleString("en-UG")} birds</strong><small class="farm-batch-meta">Recorded mortality: ${b.mortality.toFixed(1)}%</small></div>`).join("");
  }
  function render() {
    if(!window.AgriPredictFarmPortfolio?.getSnapshot)return;
    const model=window.AgriPredictFarmPortfolio.getSnapshot();lastModel=model;
    renderTrend(model);renderFinance(model);renderExpenses(model);renderBatches(model);
  }
  function init() {
    ["farmTrendMetric","farmTrendPeriod","farmTrendBatch"].forEach(id=>$(id)?.addEventListener("change",render));
    window.addEventListener("agripredict:portfolio-rendered",render);
    window.addEventListener("agripredict:farm-records-updated",render);
    render();
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();

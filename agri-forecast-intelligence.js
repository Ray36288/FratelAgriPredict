/* ============================================================
   FRATEL-AGRIPREDICT — AGRICULTURAL FORECASTING INTELLIGENCE
   Data-led forecasting using recorded farm transactions.
   Forecast period: farmer-selected days, weeks or months.
   Currency: UGX. Landed ingredient costs are used throughout.

   Important: outputs are estimates, not guarantees. The module
   never creates synthetic historical observations. Sparse data
   is reported as insufficient rather than silently imputed.
============================================================ */
(() => {
  "use strict";

  const FEED = window.AgriPredictFeed;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const HORIZONS = [7, 14, 30, 60, 90];
  const BROILER_KEY = "agripredict_broiler_v1";
  let latestForecastSnapshot = null;
  const fmt = value => Number(value || 0).toLocaleString("en-UG", { maximumFractionDigits: 2 });
  const money = value => `UGX ${Math.round(Number(value || 0)).toLocaleString("en-UG")}`;
  function horizonSettings() {
    const unit = $("#afiHorizonUnit")?.value || "months";
    const maxAmount = unit === "days" ? 3650 : unit === "weeks" ? 520 : 120;
    const amountInput = $("#afiHorizonAmount");
    if (amountInput) amountInput.max = String(maxAmount);
    const amount = Math.min(maxAmount, Math.max(1, Math.round(Number(amountInput?.value) || 1)));
    if (amountInput && Number(amountInput.value) !== amount) amountInput.value = String(amount);
    const multiplier = unit === "weeks" ? 7 : unit === "months" ? 30 : 1;
    const days = Math.min(3650, amount * multiplier);
    const unitLabel = unit.replace(/s$/,"" ) + (amount === 1 ? "" : "s");
    return {amount,unit,days,label:`${amount} ${unitLabel}`,resolved:`${amount} ${unitLabel} · ${days} days`};
  }
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const parseDate = value => {
    if (!value) return NaN;
    const raw = String(value).trim();
    // Dashboard date inputs are YYYY-MM-DD; imported records may contain ISO timestamps.
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? new Date(`${raw}T00:00:00`).getTime()
      : new Date(raw).getTime();
    return Number.isFinite(parsed) ? parsed : NaN;
  };
  function readBroilerBatches() {
    const live = window.FratelAgriPredictDashboard?.getBatches?.();
    if (Array.isArray(live)) return live.filter(Boolean);
    const feedBatches = FEED?.state?.batches;
    return Array.isArray(feedBatches) ? feedBatches.filter(Boolean) : [];
  }

  const daysBetween = (a, b) => (b - a) / 86400000;

  function landedCost(purchase) {
    const qty = Number(purchase.quantity) || 0;
    if (qty <= 0) return null;
    if (Number.isFinite(Number(purchase.landedUnitCost)) && Number(purchase.landedUnitCost) > 0) {
      return Number(purchase.landedUnitCost);
    }
    const total = Number(purchase.totalCost);
    if (Number.isFinite(total) && total > 0) return total / qty;
    return (qty * (Number(purchase.unitPrice) || 0) + (Number(purchase.transportCost) || 0) + (Number(purchase.otherCost) || 0)) / qty;
  }

  function regression(points) {
    const origin = points[0].day;
    const xs = points.map(p => (p.day - origin) / 86400000);
    const ys = points.map(p => p.price);
    const meanX = xs.reduce((a,b)=>a+b,0) / xs.length;
    const meanY = ys.reduce((a,b)=>a+b,0) / ys.length;
    const numerator = xs.reduce((s,x,i)=>s+(x-meanX)*(ys[i]-meanY),0);
    const denominator = xs.reduce((s,x)=>s+(x-meanX)**2,0);
    if (!denominator) return {slope:0, r2:0};
    const slope = numerator / denominator;
    const intercept = meanY - slope * meanX;
    const predicted = xs.map(x => intercept + slope*x);
    const residual = ys.reduce((s,y,i)=>s+(y-predicted[i])**2,0);
    const total = ys.reduce((s,y)=>s+(y-meanY)**2,0);
    const r2 = total > 0 ? Math.max(0, Math.min(1, 1-residual/total)) : 1;
    return {slope, r2};
  }

  function ingredientSeries(ingredient) {
    const purchases = (FEED?.state?.purchases || [])
      .filter(p => p.ingredientId === ingredient.id)
      .map(p => ({ id:p.id, date: p.date, day: parseDate(p.date), price: landedCost(p), quantity: Number(p.quantity)||0, source: "purchase" }))
      .filter(p => Number.isFinite(p.day) && Number.isFinite(p.price) && p.price > 0)
      .sort((a,b)=>a.day-b.day);
    const purchaseIds = new Set(purchases.map(point => String(point.id)));
    const manualPrices = (FEED?.state?.priceHistory || [])
      .filter(row => row && !purchaseIds.has(String(row.id)) &&
        String(row.ingredientName || "").toLowerCase() === String(ingredient.name || "").toLowerCase())
      .map(row => ({ id:row.id, date:row.date, day:parseDate(row.date), price:Number(row.price), quantity:1, source:"recorded-price-change" }))
      .filter(point => Number.isFinite(point.day) && Number.isFinite(point.price) && point.price > 0);
    const observations = [...purchases, ...manualPrices].sort((a,b)=>a.day-b.day);
    // Deliveries on one day use quantity-weighted landed cost. A manual price
    // observation is kept as a dated price point and is not invented data.
    const daily = [];
    observations.forEach(point => {
      const last = daily[daily.length-1];
      if (last && last.day === point.day) {
        const oldQty = last.quantity;
        last.price = (last.price*oldQty + point.price*point.quantity) / Math.max(0.000001, oldQty+point.quantity);
        last.quantity += point.quantity;
        if (point.source !== "purchase") last.source = point.source;
      } else daily.push({...point});
    });
    return daily;
  }

  function forecastIngredient(ingredient, horizon) {
    const points = ingredientSeries(ingredient);
    const latest = points[points.length-1];
    if (!latest) {
      const current = Number(ingredient.currentPrice) || 0;
      return { ingredient, points, latestPrice: current || null, forecastPrice: null, slope: null, r2: null, confidence: "Insufficient data", status: current ? "A current catalogue price exists, but no dated purchase history supports a trend forecast." : "No recorded price is available.", trend: "unknown" };
    }
    if (points.length < 3) {
      return { ingredient, points, latestPrice: latest.price, forecastPrice: latest.price, slope: null, r2: null, confidence: "Low", status: `${points.length} dated price observation(s). A directional trend is not estimated until at least three dated observations are available.`, trend: "insufficient" };
    }
    const model = regression(points);
    const forecastPrice = Math.max(0, latest.price + model.slope * horizon);
    const span = daysBetween(points[0].day, latest.day);
    let confidence = points.length >= 6 && span >= 60 && model.r2 >= 0.55 ? "High" : points.length >= 4 && span >= 21 ? "Moderate" : "Low";
    const longHorizon = horizon > 180;
    if (longHorizon) confidence = "Low · long horizon";
    const change = forecastPrice - latest.price;
    const statusText = `${points.length} dated observations across ${Math.round(span)} days; trend fit R² ${fmt(model.r2)}. Confidence is a data-support rating, not a probability guarantee.${longHorizon ? " This forecast extends beyond six months; linear extrapolation is highly uncertain and should be treated as a planning scenario, not a likely market quote." : ""}`;
    return {
      ingredient, points, latestPrice: latest.price, forecastPrice, slope: model.slope, r2: model.r2,
      confidence, status: statusText,
      trend: Math.abs(change) < Math.max(1, latest.price*0.005) ? "stable" : change > 0 ? "rising" : "falling"
    };
  }

  function getFormulaForecast(formula, horizon, priceModels) {
    const items = (formula.items || []).map(item => {
      const model = priceModels.get(item.ingredientId);
      const ingredient = FEED.getIngredient(item.ingredientId);
      const currentCataloguePrice = Number(ingredient?.currentPrice);
      const formulaSavedPrice = Number(item.unitPrice);
      const latestUnitPrice = Number(model?.latestPrice) > 0
        ? Number(model.latestPrice)
        : currentCataloguePrice > 0 ? currentCataloguePrice : formulaSavedPrice > 0 ? formulaSavedPrice : 0;
      const projectedUnitPrice = Number(model?.forecastPrice) > 0
        ? Number(model.forecastPrice)
        : latestUnitPrice;
      const quantity = Number(item.quantity) || 0;
      const priceAvailable = projectedUnitPrice > 0 && latestUnitPrice > 0;
      return {
        name: item.name || ingredient?.name || "Ingredient",
        ingredientId: item.ingredientId,
        quantity,
        latestUnitPrice,
        unitPrice: projectedUnitPrice,
        cost: priceAvailable ? quantity * projectedUnitPrice : 0,
        priceAvailable,
        supported: !!model?.points?.length && model.points.length >= 3,
        confidence: model?.confidence || "Insufficient data"
      };
    });
    const weight = items.reduce((sum,item)=>sum+item.quantity,0);
    const costSupported = items.length > 0 && items.every(item=>item.quantity > 0 && item.priceAvailable);
    const total = items.reduce((sum,item)=>sum+item.cost,0);
    const latestTotal = items.reduce((sum,item)=>sum+item.quantity*item.latestUnitPrice,0);
    return {
      formula, items, totalWeight: weight,
      projectedCost: costSupported ? total : null,
      projectedCostPerKg: costSupported && weight>0 ? total/weight : null,
      baselineCost: costSupported ? latestTotal : null,
      costSupported,
      supportedItems: items.filter(item=>item.supported).length
    };
  }

  function flockStage(age) {
    if (age == null || age <= 0) return "Placement date not reached";
    if (age === 1) return "Day-old chicks · Brooding";
    if (age <= 7) return "Brooding";
    if (age <= 14) return "Starter";
    if (age <= 21) return "Grower";
    return "Finisher";
  }

  function feedAvailability(horizon = 30) {
    const state = FEED?.state || {};
    const allocations = Array.isArray(state.allocations) ? state.allocations : [];
    const consumption = (Array.isArray(state.consumption) ? state.consumption : [])
      .filter(row => row && row.type === "feed" && Number(row.quantity) > 0 && Number.isFinite(parseDate(row.date)));
    const today = new Date(); today.setHours(0,0,0,0);
    const cutoff = today.getTime() - 28 * 86400000;
    const recent = consumption.filter(row => parseDate(row.date) >= cutoff);
    const batches = readBroilerBatches();
    const batchMap = new Map(batches.map(batch => [batch.id, batch]));
    const finished = (state.formulas || []).filter(formula => formula.status === "active").map(formula => {
      let projectedNeed = 0;
      let supportedBatches = 0;
      let dailyUse = 0;
      let usageDays = 0;
      const formulaAllocations = allocations.filter(item => item && item.formulaId === formula.id);
      const allocatedRemaining = formulaAllocations.reduce((sum,allocation) => {
        const consumed = consumption.filter(row => row.allocationId === allocation.id).reduce((s,row)=>s+Number(row.quantity||0),0);
        return sum + Math.max(0,Number(allocation.quantity||0)-consumed);
      },0);
      const formulaUsage = recent.filter(row => {
        const allocation = allocations.find(item => item && item.id === row.allocationId);
        return allocation?.formulaId === formula.id;
      });
      const batchIds = [...new Set(formulaUsage.map(row => row.batchId).filter(Boolean))];
      batchIds.forEach(batchId => {
        const rows = formulaUsage.filter(row => row.batchId === batchId);
        const dates = [...new Set(rows.map(row => String(row.date).slice(0,10)))].sort();
        if (dates.length < 3) return;
        const firstDay = parseDate(dates[0]);
        const observedDays = Number.isFinite(firstDay) ? Math.max(1,Math.floor(daysBetween(firstDay,today.getTime()))+1) : 0;
        if (!observedDays) return;
        const used = rows.reduce((sum,row)=>sum+Number(row.quantity||0),0);
        const rate = used / observedDays;
        const batch = batchMap.get(batchId);
        const placed = parseDate(batch?.placementDate);
        const elapsed = Number.isFinite(placed) ? Math.floor(daysBetween(placed,today.getTime())) : null;
        const initialAge = Number(batch?.initialAgeDays);
        const ageAtPlacement = Number.isInteger(initialAge) && initialAge >= 1 ? initialAge : 1;
        const age = elapsed == null ? null : Math.max(0, elapsed + ageAtPlacement);
        const remaining = Number(batch?.targetAgeDays)>0 && age!=null ? Math.max(0,Number(batch.targetAgeDays)-age) : horizon;
        const forecastDays = Math.min(horizon,remaining);
        projectedNeed += rate * forecastDays;
        dailyUse += rate;
        usageDays += dates.length;
        supportedBatches += 1;
      });
      const unallocatedStock = Math.max(0,Number(FEED.finishedStock(formula.id)) || 0);
      const available = unallocatedStock + allocatedRemaining;
      const need = supportedBatches ? projectedNeed : null;
      const coverDays = dailyUse > 0 ? available / dailyUse : null;
      return {id:formula.id,name:formula.name,stock:available,unallocatedStock,allocatedRemaining,dailyUse: supportedBatches?dailyUse:null,coverDays,need,shortfall:need==null?null:Math.max(0,need-available),supportedBatches,usageDays};
    });
    const raw = (state.ingredients || []).filter(item => item.active).map(item => ({
      name:item.name,
      stock:Math.max(0,Number(FEED.rawStock(item.id)) || 0),
      unit:item.unit || "kg"
    }));
    return {finished,raw};
  }

  function projectedFeedPurchaseCost(stockModel, formulaModels) {
    const costs = new Map(formulaModels.map(model => [model.formula.id,model]));
    const supported = stockModel.finished.filter(row => row.need != null);
    if (!supported.length) return null;
    if (supported.some(row => row.shortfall > 0 && !costs.get(row.id)?.costSupported)) return null;
    return supported.reduce((sum,row) => {
      const costPerKg = costs.get(row.id)?.projectedCostPerKg;
      return sum + row.shortfall * (Number(costPerKg) || 0);
    },0);
  }

  function broilerProductionInsights(formulaModels = [], horizon = 30) {
    const batches = readBroilerBatches();
    const today = new Date(); today.setHours(0,0,0,0);
    const active = batches.filter(b => {
      const status = String(b.status || "active").toLowerCase();
      return !["completed", "closed", "harvested", "inactive"].includes(status) && b.active !== false;
    });
    const results = active.map(batch => {
      // Ignore malformed/empty entries so one damaged historical row cannot stop the whole table.
      const records = (Array.isArray(batch.records) ? batch.records : []).filter(r => r && typeof r === "object");
      const weights = records.filter(r=>r.type==="weight" && Number(r.averageWeight)>0 && Number.isFinite(parseDate(r.date))).sort((a,b)=>parseDate(a.date)-parseDate(b.date));
      const feeds = records.filter(r=>r.type==="feed" && Number(r.quantity)>0 && Number.isFinite(parseDate(r.date))).sort((a,b)=>parseDate(a.date)-parseDate(b.date));
      const mortality = records.filter(r=>r.type==="mortality" && Number(r.quantity)>0);
      const sold = records.filter(r=>r.type==="sale").reduce((s,r)=>s+(Number(r.quantity)||0),0);
      const deaths = mortality.reduce((s,r)=>s+(Number(r.quantity)||0),0);
      const initialBirds = Number(batch.initialBirds)||0;
      const birds = Math.max(0,initialBirds-deaths-sold);
      const mortalityRate = initialBirds>0 ? deaths/initialBirds*100 : null;
      const placed = parseDate(batch.placementDate);
      const elapsedAge = Number.isFinite(placed) ? Math.floor((today.getTime()-placed)/86400000) : null;
      const initialAge = Number(batch.initialAgeDays);
      const ageAtPlacement = Number.isInteger(initialAge) && initialAge >= 1 ? initialAge : 1;
      // Count forward from the actual age the chicks had when they arrived.
      const age = elapsedAge == null ? null : Math.max(0, elapsedAge + ageAtPlacement);
      const stage = flockStage(age);
      let adg = null;
      if (weights.length >= 2) {
        const first = weights[0], last = weights[weights.length-1];
        const span = daysBetween(parseDate(first.date), parseDate(last.date));
        if (span > 0) adg = (Number(last.averageWeight)-Number(first.averageWeight))/span;
      }
      const latestWeight = weights.length ? Number(weights[weights.length-1].averageWeight) : null;
      const remainingAge = Math.max(0,(Number(batch.targetAgeDays)||0)-(age||0));
      const harvestWeight = adg !== null && adg > 0 && latestWeight !== null && remainingAge > 0 ? latestWeight + adg*remainingAge : null;
      const recentCutoff = today.getTime()-28*86400000;
      const recentFeed = feeds.filter(r=>parseDate(r.date)>=recentCutoff);
      const feedDays = new Set(recentFeed.map(r=>r.date)).size;
      const feedTotal = recentFeed.reduce((s,r)=>s+(Number(r.quantity)||0),0);
      const firstFeedDay = recentFeed.length ? Math.min(...recentFeed.map(r=>parseDate(r.date))) : NaN;
      const feedObservationSpan = Number.isFinite(firstFeedDay) ? Math.max(1, Math.floor(daysBetween(firstFeedDay, today.getTime())) + 1) : 0;
      const dailyFeed = feedDays >= 3 ? feedTotal / feedObservationSpan : null;
      const feedState = FEED?.state;
      const batchConsumptions = (Array.isArray(feedState?.consumption) ? feedState.consumption : []).filter(r=>r && r.batchId===batch.id && r.type==="feed" && parseDate(r.date)>=recentCutoff);
      const linkedFeedDays = new Set(batchConsumptions.map(r=>r.date)).size;
      const linkedFeedTotal = batchConsumptions.reduce((sum,r)=>sum+(Number(r.quantity)||0),0);
      const linkedFirstDay = batchConsumptions.length ? Math.min(...batchConsumptions.map(r=>parseDate(r.date))) : NaN;
      const linkedSpan = Number.isFinite(linkedFirstDay) ? Math.max(1,Math.floor(daysBetween(linkedFirstDay,today.getTime()))+1) : 0;
      const formulaLookup = new Map(formulaModels.map(m=>[m.formula.id,m]));
      const formulaCosts = batchConsumptions.reduce((sum,r)=>{
        const allocation=(Array.isArray(feedState?.allocations) ? feedState.allocations : []).find(a=>a && a.id===r.allocationId);
        const formula=allocation ? formulaLookup.get(allocation.formulaId) : null;
        return sum + (Number(r.quantity)||0) * (formula?.projectedCostPerKg || Number(allocation?.costPerKg) || 0);
      },0);
      const forecastDays = Math.min(horizon,remainingAge);
      const futureFeedNeed = dailyFeed!==null ? dailyFeed*forecastDays : null;
      let remainingAllocatedFeed = 0;
      try { remainingAllocatedFeed = Number(FEED?.batchFeedSummary?.(batch.id)?.remainingAllocated) || 0; } catch (_) { remainingAllocatedFeed = 0; }
      const linkedDailyFeed = linkedFeedDays>=3 && linkedSpan>0 ? linkedFeedTotal/linkedSpan : null;
      const additionalFeedToBuy = linkedDailyFeed===null ? null : Math.max(0,linkedDailyFeed*forecastDays-remainingAllocatedFeed);
      const futureFeedCost = additionalFeedToBuy!==null && linkedFeedTotal>0 ? additionalFeedToBuy*(formulaCosts/linkedFeedTotal) : null;
      const recordedCosts = records.reduce((sum,r)=>sum + (r.type==="expense"?Number(r.amount)||0:r.type==="health"?Number(r.cost)||0:r.type==="feed"?(Number(r.totalCost)||((Number(r.quantity)||0)*(Number(r.unitPrice)||0))):0),0) + (Number(batch.initialBirds)||0)*(Number(batch.chickCost)||0);
      const expectedRevenue = Number(batch.expectedPrice)>0 ? (batch.priceBasis==="kg" ? birds*(Number(batch.targetWeight)||latestWeight||0)*Number(batch.expectedPrice) : birds*Number(batch.expectedPrice)) : null;
      const projectedTotalCost = futureFeedCost==null ? null : recordedCosts+futureFeedCost;
      const projectedProfit = expectedRevenue!=null && projectedTotalCost!=null ? expectedRevenue-projectedTotalCost : null;
      const fcr = weights.length >= 2 && feeds.length && adg !== null && adg > 0 && latestWeight !== null
        ? feeds.reduce((s,r)=>s+(Number(r.quantity)||0),0) / Math.max(0.0001, (latestWeight-Number(weights[0].averageWeight))*birds)
        : null;
      return {name:batch.name||"Unnamed batch", age, stage, birds, latestWeight, adg, harvestWeight, remainingAge, dailyFeed, futureFeedNeed, feedDays, fcr, mortalityRate, mortalityEvents:mortality.length, weightRecords:weights.length, feedRecords:feeds.length, targetAgeDays:Number(batch.targetAgeDays)||null, futureFeedCost, recordedCosts, expectedRevenue, projectedTotalCost, projectedProfit, linkedFeedDays, remainingAllocatedFeed, additionalFeedToBuy};
    });
    return { batches: results, activeCount: results.length, recordedWeightPoints: results.reduce((s,b)=>s+b.weightRecords,0), recordedFeedPoints:results.reduce((s,b)=>s+b.feedRecords,0) };
  }

  function makeInsights(priceModels, formulaModels, production) {
    const insights = [];
    const priceRows = [...priceModels.values()];
    const rising = priceRows.filter(x=>x.trend==="rising");
    if (rising.length) insights.push({level:"watch", title:`${rising.length} ingredient price trend(s) rising`, detail:`${rising.slice(0,4).map(x=>x.ingredient.name).join(", ")} show rising trends in dated landed-cost records. Review upcoming procurement needs.`});
    const sparse = priceRows.filter(x=>x.points.length<3);
    if (sparse.length) insights.push({level:"info",title:"More price history is needed",detail:`${sparse.length} ingredient(s) have fewer than three dated price observations. Their forecasts are held at the latest recorded landed price and marked low-confidence.`});
    const missingNutrients = (FEED?.state?.formulas||[]).filter(f=>f.status==="active").filter(f=>["protein","energy","fibre","calcium","phosphorus","lysine","methionine"].some(k=>f.nutrients?.[k]==null));
    if (missingNutrients.length) insights.push({level:"watch",title:"Nutrient assessment has data gaps",detail:`${missingNutrients.length} active formula(s) lack one or more ingredient nutrient values. Nutritional adequacy cannot be judged reliably until composition data and the applicable breed/phase specification are available.`});
    const noEnv = true;
    if (noEnv) insights.push({level:"info",title:"Environmental risk data not connected",detail:"Temperature, humidity and ventilation observations are not present in the current farm records. Heat-stress and housing-risk forecasts are therefore not inferred."});
    if (production.activeCount && production.batches.every(b=>b.weightRecords<2)) insights.push({level:"info",title:"Growth forecasts need repeated weighing",detail:"At least two dated weight measurements per batch are needed to estimate a farm-specific growth rate."});
    if (!insights.length) insights.push({level:"good",title:"No immediate data-quality warning",detail:"Continue recording purchases, feed intake, weights and flock events to strengthen future forecasts."});
    return insights;
  }


  const farmSnapshotDaysDraft = new Map();
  const formulaPriceOverrides = new Map();
  let selectedImpactFormulaId = "";
  let latestFormulaImpactContext = null;
  let latestFormulaImpactData = null;

  function formulaInventoryBalance(formulaId) {
    const state = FEED?.state || {};
    const unallocatedKg = Math.max(0, Number(FEED?.finishedStock?.(formulaId)) || 0);
    const allocations = (Array.isArray(state.allocations) ? state.allocations : [])
      .filter(allocation => allocation && allocation.formulaId === formulaId);
    const allocatedKg = allocations.reduce((sum, allocation) => {
      if (typeof FEED?.allocationRemaining === "function") {
        return sum + Math.max(0, Number(FEED.allocationRemaining(allocation)) || 0);
      }
      const used = (Array.isArray(state.consumption) ? state.consumption : [])
        .filter(row => row && row.allocationId === allocation.id && ["feed","transfer_out"].includes(row.type))
        .reduce((total,row) => total + Math.max(0,Number(row.quantity)||0),0);
      return sum + Math.max(0,(Number(allocation.quantity)||0)-used);
    },0);
    return {unallocatedKg,allocatedKg,availableKg:unallocatedKg+allocatedKg};
  }

  function formulaCostAtPrices(model, overrides) {
    const items = Array.isArray(model?.items) ? model.items : [];
    const weight = Number(model?.totalWeight) || 0;
    const currentSupported = weight > 0 && items.length > 0 &&
      items.every(item => item.priceAvailable && Number(item.latestUnitPrice) > 0);
    const scenarioSupported = weight > 0 && items.length > 0 &&
      items.every(item => {
        const price = overrides.has(item.ingredientId) ? Number(overrides.get(item.ingredientId)) : Number(item.latestUnitPrice);
        return item.priceAvailable && Number.isFinite(price) && price >= 0;
      });
    const currentMixCost = currentSupported
      ? items.reduce((sum,item)=>sum+Number(item.quantity)*Number(item.latestUnitPrice),0)
      : null;
    const scenarioMixCost = scenarioSupported
      ? items.reduce((sum,item)=>{
          const price = overrides.has(item.ingredientId) ? Number(overrides.get(item.ingredientId)) : Number(item.latestUnitPrice);
          return sum+Number(item.quantity)*price;
        },0)
      : null;
    return {
      recipeWeightKg:weight,
      currentMixCost,
      scenarioMixCost,
      currentCostPerKg:currentMixCost==null?null:currentMixCost/weight,
      scenarioCostPerKg:scenarioMixCost==null?null:scenarioMixCost/weight,
      currentSupported,
      scenarioSupported
    };
  }

  function buildFormulaImpactData(formulaModels) {
    const rows = formulaModels.map(model => {
      const balance = formulaInventoryBalance(model.formula.id);
      const cost = formulaCostAtPrices(model,formulaPriceOverrides);
      const currentStockValue = cost.currentCostPerKg==null
        ? (balance.availableKg<=0?0:null)
        : balance.availableKg*cost.currentCostPerKg;
      const scenarioStockValue = cost.scenarioCostPerKg==null
        ? (balance.availableKg<=0?0:null)
        : balance.availableKg*cost.scenarioCostPerKg;
      return {
        id:model.formula.id,
        name:model.formula.name||"Unnamed formula",
        status:model.formula.status||"active",
        ...balance,
        ...cost,
        currentStockValue,
        scenarioStockValue,
        valueChange:currentStockValue==null||scenarioStockValue==null?null:scenarioStockValue-currentStockValue,
        items:model.items
      };
    });
    const totalStockKg = rows.reduce((sum,row)=>sum+row.availableKg,0);
    const currentComplete = rows.every(row=>row.availableKg<=0||row.currentStockValue!=null);
    const scenarioComplete = rows.every(row=>row.availableKg<=0||row.scenarioStockValue!=null);
    const currentTotalValue = currentComplete ? rows.reduce((sum,row)=>sum+Number(row.currentStockValue||0),0) : null;
    const scenarioTotalValue = scenarioComplete ? rows.reduce((sum,row)=>sum+Number(row.scenarioStockValue||0),0) : null;
    return {
      formulaCount:rows.length,
      activeFormulaCount:rows.filter(row=>row.status==="active").length,
      totalStockKg,
      currentTotalValue,
      scenarioTotalValue,
      totalValueChange:currentTotalValue==null||scenarioTotalValue==null?null:scenarioTotalValue-currentTotalValue,
      rows
    };
  }

  function renderFormulaImpactOutputs(context) {
    if(!context) return;
    const data=context.data;
    const selected=data.rows.find(row=>String(row.id)===String(context.selectedId));
    const summary=$("#afiFormulaImpactMetrics");
    const farmSummary=$("#afiFormulaPortfolioMetrics");
    const stockRows=$("#afiFormulaStockRows");
    const ingredientRows=$("#afiFormulaIngredientRows");
    const value=(amount,suffix="")=>amount==null?"Not available":fmt(amount)+suffix;
    const signedMoney=amount=>amount==null?"Not available":(amount>0?"+":amount<0?"−":"")+money(Math.abs(amount));
    const metric=(label,main,note)=>'<div class="afi-formula-impact-metric"><small>'+esc(label)+'</small><strong>'+esc(main)+'</strong><small>'+esc(note)+'</small></div>';

    if(summary) {
      if(!selected) summary.innerHTML='<div class="afi-flock-empty">Select a saved formula to inspect its recipe and stock value.</div>';
      else {
        summary.innerHTML =
          metric("Recipe mix weight",value(selected.recipeWeightKg," kg"),"Total weight of the saved ingredient recipe")+
          metric("Formula cost per kg",selected.currentCostPerKg==null?"Not available":money(selected.currentCostPerKg),selected.scenarioCostPerKg==null?"Scenario cost not available":"After price edits: "+money(selected.scenarioCostPerKg)+"/kg")+
          metric("Available formula quantity",value(selected.availableKg," kg"),fmt(selected.unallocatedKg)+" kg in store · "+fmt(selected.allocatedKg)+" kg allocated and unused")+
          metric("Selected formula stock value",selected.currentStockValue==null?"Incomplete":money(selected.currentStockValue),selected.scenarioStockValue==null?"Scenario value incomplete":"Scenario: "+money(selected.scenarioStockValue)+" · Change: "+signedMoney(selected.valueChange));
      }
    }
    if(farmSummary) {
      farmSummary.innerHTML =
        metric("Formula records",fmt(data.formulaCount),fmt(data.activeFormulaCount)+" active formula(s)")+
        metric("Total available feed",value(data.totalStockKg," kg"),"In store plus allocated, not yet consumed")+
        metric("Current total stock value",data.currentTotalValue==null?"Incomplete":money(data.currentTotalValue),"Using current recorded landed ingredient prices")+
        metric("Revised total stock value",data.scenarioTotalValue==null?"Incomplete":money(data.scenarioTotalValue),"Farm-wide impact: "+signedMoney(data.totalValueChange));
    }
    if(stockRows) {
      stockRows.innerHTML = data.rows.length ? data.rows.map(row=>{
        const impactClass=row.valueChange==null?"":row.valueChange>0.005?"afi-cost-up":row.valueChange< -0.005?"afi-cost-down":"afi-cost-neutral";
        return '<tr><td><strong>'+esc(row.name)+'</strong><small>'+(row.status==="active"?"Active formula":"Archived · stock remains")+'</small></td><td>'+value(row.recipeWeightKg," kg")+'</td><td>'+value(row.unallocatedKg," kg")+'</td><td>'+value(row.allocatedKg," kg")+'</td><td><strong>'+value(row.availableKg," kg")+'</strong></td><td>'+(row.currentCostPerKg==null?"Not available":money(row.currentCostPerKg)+"/kg")+'</td><td>'+(row.scenarioCostPerKg==null?"Not available":money(row.scenarioCostPerKg)+"/kg")+'</td><td>'+(row.currentStockValue==null?"Incomplete":money(row.currentStockValue))+'</td><td>'+(row.scenarioStockValue==null?"Incomplete":money(row.scenarioStockValue))+'</td><td class="'+impactClass+'">'+signedMoney(row.valueChange)+'</td></tr>';
      }).join("") : '<tr><td colspan="10" class="afi-empty">No saved feed formulas are available.</td></tr>';
    }
    if(ingredientRows && selected) {
      selected.items.forEach(item=>{
        const cell=[...ingredientRows.querySelectorAll("[data-afi-scenario-cost]")].find(node=>node.dataset.afiScenarioCost===String(item.ingredientId));
        if(cell) {
          const price=formulaPriceOverrides.has(item.ingredientId)?Number(formulaPriceOverrides.get(item.ingredientId)):Number(item.latestUnitPrice);
          cell.textContent=Number.isFinite(price)&&price>=0?money(Number(item.quantity)*price):"Price needed";
        }
      });
    }
  }

  function renderFormulaCostImpact(formulas,formulaModels) {
    const select=$("#afiImpactFormula");
    if(!select) return null;
    const previous=String(select.value||selectedImpactFormulaId||"");
    const options=formulas.map(formula=>'<option value="'+esc(formula.id)+'">'+esc(formula.name||"Unnamed formula")+(formula.status==="active"?"":" · archived stock")+'</option>').join("");
    if(select.innerHTML!==options) select.innerHTML=options||'<option value="">No saved formulas</option>';
    selectedImpactFormulaId=formulas.some(formula=>String(formula.id)===previous)?previous:(formulas[0]?.id||"");
    select.value=String(selectedImpactFormulaId);
    const data=buildFormulaImpactData(formulaModels);
    const selected=data.rows.find(row=>String(row.id)===String(selectedImpactFormulaId));
    const ingredientRows=$("#afiFormulaIngredientRows");
    if(ingredientRows) {
      ingredientRows.innerHTML=selected?.items?.length ? selected.items.map(item=>{
        const price=formulaPriceOverrides.has(item.ingredientId)?Number(formulaPriceOverrides.get(item.ingredientId)):Number(item.latestUnitPrice);
        const priceText=Number.isFinite(price)&&price>=0?price.toFixed(2):"";
        const basePrice=Number(item.latestUnitPrice);
        return '<tr><td><strong>'+esc(item.name)+'</strong></td><td>'+fmt(item.quantity)+' kg</td><td>'+(item.priceAvailable?money(basePrice)+"/kg":"Not available")+'</td><td><input type="number" min="0" step="any" inputmode="decimal" aria-label="Scenario price per kg for '+esc(item.name)+'" data-afi-scenario-price="'+esc(item.ingredientId)+'" value="'+priceText+'" placeholder="Enter price"></td><td><strong data-afi-scenario-cost="'+esc(item.ingredientId)+'">'+(Number.isFinite(price)&&price>=0?money(Number(item.quantity)*price):"Price needed")+'</strong></td></tr>';
      }).join("") : '<tr><td colspan="5" class="afi-empty">Select a formula with saved ingredients to edit its scenario prices.</td></tr>';
    }
    latestFormulaImpactData=data;
    latestFormulaImpactContext={data,selectedId:selectedImpactFormulaId,models:formulaModels};
    renderFormulaImpactOutputs(latestFormulaImpactContext);
    return data;
  }

  function renderFarmSnapshot() {
    const host = $("#afiFarmSnapshotResults");
    const batchSelect = $("#afiFarmSnapshotBatch");
    const daysInput = $("#afiFarmSnapshotDays");
    const dashboard = window.FratelAgriPredictDashboard;
    if (!host || !batchSelect || !dashboard?.getFarmSnapshot) return;
    const batches = readBroilerBatches().filter(batch => {
      const status = String(batch.status || "active").toLowerCase();
      return batch.active !== false && !["completed","closed","harvested","inactive"].includes(status);
    });
    if (!batches.length) {
      batchSelect.innerHTML = '<option value="">No active batches</option>';
      host.innerHTML = '<div class="afi-flock-empty">Create or activate a broiler batch to see feed requirements through completion.</div>';
      return;
    }
    const previous = batchSelect.value;
    const mainSelected = $("#batchSelect")?.value;
    const selectedId = batches.some(batch => String(batch.id) === String(previous))
      ? previous
      : batches.some(batch => String(batch.id) === String(mainSelected))
        ? String(mainSelected)
        : String(batches[0].id);
    const options = batches.map(batch => `<option value="${esc(batch.id)}">${esc(batch.name || "Unnamed batch")}</option>`).join("");
    if (batchSelect.innerHTML !== options) batchSelect.innerHTML = options;
    batchSelect.value = selectedId;
    const baseline = dashboard.getFarmSnapshot(selectedId, null);
    if (!baseline) {
      host.innerHTML = '<div class="afi-flock-empty">The selected batch could not be read. Refresh the page and try again.</div>';
      return;
    }
    if (!farmSnapshotDaysDraft.has(selectedId)) {
      farmSnapshotDaysDraft.set(selectedId, Math.max(0, Number(baseline.remainingDays) || 0));
    }
    const defaultDays = Math.max(0, Number(baseline.remainingDays) || 0);
    const storedDays = Math.min(3650, Math.max(0, Math.floor(Number(farmSnapshotDaysDraft.get(selectedId)) || 0)));
    farmSnapshotDaysDraft.set(selectedId, storedDays);
    if (daysInput) {
      daysInput.max = "3650";
      if (daysInput.value !== String(storedDays)) daysInput.value = String(storedDays);
    }
    const snapshot = dashboard.getFarmSnapshot(selectedId, storedDays);
    if (!snapshot) {
      host.innerHTML = '<div class="afi-flock-empty">Feed requirements are unavailable for this batch.</div>';
      return;
    }
    const value = (result, unit = "") => result == null ? "Not available" : `${fmt(result)}${unit}`;
    const metrics = [
      ["Live birds now", fmt(snapshot.liveBirds), "After recorded additions, mortality and sales"],
      ["Days to completion", fmt(snapshot.daysToCompletion), snapshot.adjustedDays ? "Farmer-adjusted planning period" : "Based on the saved target harvest age"],
      ["Feed consumed to date", value(snapshot.feedConsumedKg," kg"), "Recorded feed use across this batch"],
      ["Feed still required", value(snapshot.remainingFeedRequirementKg," kg"), "Today’s remaining ration plus the selected days ahead"],
      ["Allocated feed remaining", value(snapshot.allocatedFeedRemainingKg," kg"), "Feed allocated to this batch and not yet consumed"],
      ["Additional feed required", value(snapshot.additionalFeedRequiredKg," kg"), "Requirement less this batch’s unused allocated feed"],
      ["Recorded feed value used", snapshot.feedSpentValue == null ? "Not available" : money(snapshot.feedSpentValue), snapshot.feedSpendKnown ? "Valued from recorded formula costs" : "Some feed records have no cost basis"],
      ["Estimated remaining feed cost", snapshot.remainingFeedCost == null ? "Incomplete" : money(snapshot.remainingFeedCost), "Uses the saved formula cost/kg for each feed stage"]
    ];
    host.innerHTML =
      '<div class="afi-farm-snapshot-grid">' +
      metrics.map(item => `<div class="afi-farm-snapshot-metric"><small>${esc(item[0])}</small><strong>${esc(item[1])}</strong><small>${esc(item[2])}</small></div>`).join("") +
      '</div>' +
      `<p class="afi-farm-snapshot-meta"><strong>${esc(snapshot.batchName)}</strong> · Current flock age: ${snapshot.currentAge == null ? "Not available" : `Day ${fmt(snapshot.currentAge)}`} · Target age: ${snapshot.targetAge == null ? "Not available" : `Day ${fmt(snapshot.targetAge)}`} .</p>` +
      (snapshot.missingDays.length
        ? `<div class="afi-farm-snapshot-note afi-farm-snapshot-alert">Complete the daily intake variables for flock day(s) ${esc(snapshot.missingDays.slice(0,16).join(", "))}${snapshot.missingDays.length>16?"…":""}. The missing days are not guessed, so the full remaining feed and cost are shown as incomplete.</div>`
        : snapshot.missingCostStages.length
          ? `<div class="afi-farm-snapshot-note afi-farm-snapshot-alert">Feed quantity is calculated, but save an active formula with a valid cost per kg for: ${esc(snapshot.missingCostStages.join(", "))}.</div>`
          : '<div class="afi-farm-snapshot-note">This snapshot recalculates when you change the completion days or when the saved intake curve, live-bird count or feed-consumption records change. Today’s recorded feed consumption is deducted from today’s requirement. Past feed use is shown separately above; future mortality is not assumed.</div>');
    if (storedDays !== defaultDays) {
      const note = document.createElement("p");
      note.className = "afi-farm-snapshot-meta";
      note.textContent = "You changed the planning period from the batch's current target. This is a planning scenario; it does not change the batch harvest target or saved records.";
      host.append(note);
    }
  }


  function availabilityPeriodSettings() {
    const input = $("#afiAvailabilityPeriod");
    const unit = $("#afiAvailabilityUnit")?.value || "days";
    const amount = Math.min(unit === "days" ? 3650 : 120, Math.max(1, Math.floor(Number(input?.value) || 1)));
    if (input && Number(input.value) !== amount) input.value = String(amount);
    const start = new Date(); start.setHours(0,0,0,0);
    const end = new Date(start);
    if (unit === "months") {
      const day = end.getDate();
      end.setDate(1);
      end.setMonth(end.getMonth() + amount);
      const lastDay = new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate();
      end.setDate(Math.min(day, lastDay));
    } else end.setDate(end.getDate() + amount);
    const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
    const forecastEnd=new Date(start); forecastEnd.setDate(forecastEnd.getDate()+days-1);
    return {amount,unit,days,label:amount+" "+unit.replace(/s$/,"")+(amount===1?"":"s"),end:forecastEnd};
  }

  function normaliseAvailabilityStage(value) {
    let stage=String(value||"").trim().toLowerCase().replaceAll(" ","-").replaceAll("_","-").replace(/[^a-z-]/g,"");
    stage=stage.replace(/-(stage|feed|formula)$/,"");
    if(["pre-starter","prestarter","brooding"].includes(stage))return "brooding";
    if(["starting","starter-feed"].includes(stage))return "starter";
    if(["grower-feed","growing"].includes(stage))return "grower";
    if(["finishing","finish","finisher-feed","finishing-feed"].includes(stage))return "finisher";
    return stage;
  }

  function renderAvailabilityForecast() {
    const batchSelect=$("#afiAvailabilityBatch");
    const dashboard=window.FratelAgriPredictDashboard;
    const batches=dashboard?.getBatches?.()||[];
    if(batchSelect) {
      const previous=batchSelect.value||"all";
      const active=batches.filter(batch=>!["completed","closed","harvested","inactive"].includes(String(batch.status||"active").toLowerCase())&&batch.active!==false);
      batchSelect.innerHTML='<option value="all">All active batches</option>'+active.map(batch=>'<option value="'+esc(batch.id)+'">'+esc(batch.name||"Unnamed batch")+'</option>').join("");
      batchSelect.value=previous==="all"||active.some(batch=>String(batch.id)===previous)?previous:"all";
    }
    const period=availabilityPeriodSettings();
    const status=$("#afiAvailabilityStatus");
    const formulaBody=$("#afiAvailabilityFormulaRows");
    const ingredientBody=$("#afiAvailabilityIngredientRows");
    const totalEl=$("#afiAvailabilityTotalFeed");
    const daysEl=$("#afiAvailabilityDays");
    const birdsEl=$("#afiAvailabilityBirds");
    const selected=batchSelect?.value||"all";
    const result=dashboard?.getFeedAvailabilityForecast?.(selected,period.days);
    if(!result||!result.batches.length) {
      if(status)status.textContent="No active batches are available for this forecast.";
      if(formulaBody)formulaBody.innerHTML='<tr><td colspan="5">No forecast data available.</td></tr>';
      if(ingredientBody)ingredientBody.innerHTML='<tr><td colspan="4">No ingredient requirements available.</td></tr>';
      if(totalEl)totalEl.textContent="—";
      if(daysEl)daysEl.textContent=String(period.days);
      if(birdsEl)birdsEl.textContent="—";
      return;
    }
    const formulas=(FEED?.state?.formulas||[]).filter(formula=>String(formula.status||"active").toLowerCase()==="active");
    const ingredients=FEED?.state?.ingredients||[];
    const formulaByStage=new Map();
    ["brooding","starter","grower","finisher"].forEach(stage=>{
      const formula=formulas.filter(item=>normaliseAvailabilityStage(item.stage||item.productionStage||item.feedStage)===stage)
        .sort((x,y)=>String(y.createdAt||"").localeCompare(String(x.createdAt||"")))[0];
      if(formula)formulaByStage.set(stage,formula);
    });
    const formulaTotals=new Map();
    const ingredientTotals=new Map();
    const missingIntake=[];
    const missingFormula=new Set();
    const missingRecipe=new Set();
    let totalFeed=0;
    let liveBirds=0;
    result.batches.forEach(batch=>{
      if(batch.reason){missingIntake.push(batch.batchName+": "+batch.reason);return;}
      if(batch.missingDays?.length)missingIntake.push(batch.batchName+": intake missing on "+batch.missingDays.slice(0,8).map(day=>"Day "+day).join(", ")+(batch.missingDays.length>8?"…":""));
      liveBirds+=Math.max(0,Number(batch.liveBirds)||0);
      batch.dailyRows.forEach(row=>{
        if(!row.feedKg)return;
        totalFeed+=row.feedKg;
        const stage=normaliseAvailabilityStage(row.stageId);
        const formula=formulaByStage.get(stage);
        if(!formula){missingFormula.add(row.stage||stage);return;}
        const summary=formulaTotals.get(formula.id)||{formula,stage,feedKg:0};
        summary.feedKg+=row.feedKg;
        formulaTotals.set(formula.id,summary);
      });
    });
    formulaTotals.forEach(summary=>{
      const items=Array.isArray(summary.formula.items)?summary.formula.items:[];
      const recipeWeight=items.reduce((sum,item)=>sum+Math.max(0,Number(item.quantity)||0),0);
      if(!items.length||!(recipeWeight>0)){missingRecipe.add(summary.formula.name);return;}
      items.forEach(item=>{
        const ingredient=ingredients.find(entry=>String(entry.id)===String(item.ingredientId));
        if(!ingredient){missingRecipe.add(summary.formula.name);return;}
        const required=summary.feedKg*Math.max(0,Number(item.quantity)||0)/recipeWeight;
        const row=ingredientTotals.get(ingredient.id)||{ingredient,required:0};
        row.required+=required;
        ingredientTotals.set(ingredient.id,row);
      });
    });
    const fmtKg=value=>fmt(value)+" kg";
    if(totalEl)totalEl.textContent=missingIntake.length?"Incomplete":fmtKg(totalFeed);
    if(daysEl)daysEl.textContent=String(period.days);
    if(birdsEl)birdsEl.textContent=fmt(liveBirds);
    if(formulaBody)formulaBody.innerHTML=formulaTotals.size?[...formulaTotals.values()].map(row=>{
      const rawCost=row.formula.costPerKg;
      const totalWeight=Number(row.formula.totalWeight);
      const rawTotalCost=row.formula.totalCost;
      const totalCost=rawTotalCost==null||rawTotalCost===""?NaN:Number(rawTotalCost);
      const cost=rawCost!=null&&rawCost!==""?Number(rawCost):(totalWeight>0&&Number.isFinite(totalCost)?totalCost/totalWeight:null);
      return '<tr><td>'+esc(row.stage)+'</td><td><strong>'+esc(row.formula.name)+'</strong></td><td>'+fmtKg(row.feedKg)+'</td><td>'+(cost==null||!Number.isFinite(cost)?"Not available":money(cost))+'</td><td>'+(cost==null||!Number.isFinite(cost)?"Not available":money(row.feedKg*cost))+'</td></tr>';
    }).join(""):'<tr><td colspan="5">No formula requirements could be calculated.</td></tr>';
    if(ingredientBody)ingredientBody.innerHTML=ingredientTotals.size?[...ingredientTotals.values()].map(row=>{
      const stock=Math.max(0,Number(FEED.rawStock(row.ingredient.id))||0);
      const shortage=Math.max(0,row.required-stock);
      return '<tr><td><strong>'+esc(row.ingredient.name)+'</strong></td><td>'+fmtKg(row.required)+'</td><td>'+fmtKg(stock)+'</td><td><strong class=\"'+(shortage>0.000001?'afi-stock-shortage':'afi-stock-ok')+'\">'+fmtKg(shortage)+'</strong></td></tr>';
    }).join(""):'<tr><td colspan="4">No ingredient requirements could be calculated.</td></tr>';
    const notes=[];
    if(missingIntake.length)notes.push("Missing intake: "+missingIntake.join("; "));
    if(missingFormula.size)notes.push("No active formula for: "+[...missingFormula].join(", "));
    if(missingRecipe.size)notes.push("Incomplete saved recipe: "+[...missingRecipe].join(", "));
    if(status)status.textContent=period.label+" · "+period.days+" days, through "+period.end.toLocaleDateString("en-UG",{day:"numeric",month:"short",year:"numeric"})+". "+(notes.length?notes.join(" "):"Calculated from saved daily intake, live bird records and saved formula recipes.");
  }

  function renderContent() {
    const page = $("#forecastIntelligencePage");
    if (!page || !FEED) return;
    const state = FEED.state;
    const ingredients = state.ingredients.filter(x=>x.active);
    const horizonInfo = horizonSettings();
    const horizon = horizonInfo.days;
    const priceModels = new Map(ingredients.map(i=>[i.id,forecastIngredient(i,horizon)]));
    const formulas = state.formulas.filter(f=>f.status==="active");
    const formulaModels = formulas.map(f=>getFormulaForecast(f,horizon,priceModels));
    const inventoryFormulaRecords = state.formulas.filter(formula => {
      if (formula.status === "active") return true;
      return formulaInventoryBalance(formula.id).availableKg > 0.000001;
    });
    const inventoryFormulaModels = inventoryFormulaRecords.map(formula=>getFormulaForecast(formula,horizon,priceModels));
    const production = broilerProductionInsights(formulaModels,horizon);
    const pricePoints = [...priceModels.values()].reduce((s,m)=>s+m.points.length,0);
    const feedAvailabilityData = feedAvailability(horizon);
    renderAvailabilityForecast();
    const formulaImpactData = renderFormulaCostImpact(inventoryFormulaRecords,inventoryFormulaModels);

    const set = (id,value) => { const el=$(id); if(el)el.textContent=value; };
    set("#afiIngredientCount",ingredients.length);
    set("#afiPurchaseCount",pricePoints);
    set("#afiFormulaCount",formulas.length);
    set("#afiBatchCount",production.activeCount);
    set("#afiHorizonLabel",`${horizonInfo.label} · ${horizon}-day outlook`);
    set("#afiStockHorizonLabel",`${horizonInfo.label} · feed need`);
    set("#afiHorizonResolved",horizonInfo.resolved);

    renderFarmSnapshot();

    const flockOutlook = $("#afiFlockOutlook");
    if (flockOutlook) {
      if (production.batches.length) {
        flockOutlook.innerHTML = production.batches.map(batch => {
          const ageLabel = batch.age === 1 ? "Day 1 · Day-old chicks" : batch.age == null ? "Age not recorded" : `Day ${batch.age}`;
          const weightText = batch.latestWeight == null ? "No weight sample yet" : `${fmt(batch.latestWeight)} kg latest average`;
          const growthText = batch.adg == null ? "Growth rate awaiting 2 dated weight records" : `${fmt(batch.adg*1000)} g/day observed gain`;
          const harvestText = batch.remainingAge > 0 ? `${batch.remainingAge} days to target age` : "Target age reached or missing";
          return `<article class="afi-flock-card"><div class="afi-flock-card-top"><span class="afi-flock-icon">🐤</span><span class="afi-stage-pill">${esc(batch.stage)}</span></div><strong>${esc(batch.name)}</strong><small>${ageLabel} · ${fmt(batch.birds)} birds currently alive</small><div class="afi-flock-facts"><span>${esc(weightText)}</span><span>${esc(growthText)}</span><span>${esc(harvestText)}</span></div></article>`;
        }).join("");
      } else {
        flockOutlook.innerHTML = '<div class="afi-flock-empty">No active broiler batch is connected. Create or activate a batch to see its lifecycle outlook.</div>';
      }
    }

    const formulaBody = $("#afiFormulaRows");
    if(formulaBody) formulaBody.innerHTML = formulaModels.length ? formulaModels.map(m=>`<tr><td><strong>${esc(m.formula.name)}</strong><small>${esc(m.formula.stage||"Feed formula")}</small></td><td>${m.baselineCost==null?"Missing ingredient prices":`${money(m.baselineCost)} / batch mix`}</td><td>${m.projectedCost==null?"Not available":`${money(m.projectedCost)} / batch mix`}</td><td>${m.projectedCostPerKg==null?"Not available":`${money(m.projectedCostPerKg)} / kg`}</td><td>${m.supportedItems}/${m.items.length} ingredients trend-supported</td></tr>`).join("") : '<tr><td colspan="5" class="afi-empty">No active feed formulations are recorded.</td></tr>';

    const productionBody = $("#afiProductionRows");
    if(productionBody) productionBody.innerHTML = production.batches.length ? production.batches.map(b=>`<tr><td><strong>${esc(b.name)}</strong><small>${b.age===1?"Day 1 · Day-old chicks":b.age==null?"Age unavailable":`Day ${b.age} · ${esc(b.stage)}`} · ${fmt(b.birds)} birds alive</small></td><td>${b.latestWeight==null?"Not recorded":`${fmt(b.latestWeight)} kg`}</td><td>${b.adg==null?"Need 2+ dated weights":`${fmt(b.adg*1000)} g/day`}</td><td>${b.harvestWeight==null?"Not supported":`${fmt(b.harvestWeight)} kg`}</td><td>${b.futureFeedNeed==null?"Need 3+ feed days in last 28 days":`${fmt(b.futureFeedNeed)} kg`}</td><td>${b.fcr==null?"Not enough comparable data":`${fmt(b.fcr)} : 1`}</td><td>${b.mortalityRate==null?"Not available":`${fmt(b.mortalityRate)}%`}</td></tr>`).join("") : '<tr><td colspan="7" class="afi-empty">No active broiler batches are recorded.</td></tr>';

    const financeBody = $("#afiFinancialRows");
    if(financeBody) financeBody.innerHTML = production.batches.length ? production.batches.map(b=>`<tr><td><strong>${esc(b.name)}</strong><small>${fmt(b.birds)} birds · ${b.remainingAge} days to target age</small></td><td>${b.futureFeedCost==null?"Need 3+ linked feed-consumption days":money(b.futureFeedCost)}</td><td>${b.expectedRevenue==null?"Expected selling price not recorded":money(b.expectedRevenue)}</td><td>${b.projectedTotalCost==null?"Insufficient feed-cost history":money(b.projectedTotalCost)}</td><td>${b.projectedProfit==null?"Not enough data":money(b.projectedProfit)}</td></tr>`).join("") : '<tr><td colspan="5" class="afi-empty">No active batches are available for financial forecasting.</td></tr>';

    const baseFeedCost = projectedFeedPurchaseCost(feedAvailabilityData,formulaModels);

    const finishedRows = $("#afiFinishedStockRows");
    if(finishedRows) finishedRows.innerHTML = feedAvailabilityData.finished.length ? feedAvailabilityData.finished.map(row=>`<tr><td><strong>${esc(row.name)}</strong></td><td>${fmt(row.stock)} kg<small>${fmt(row.unallocatedStock)} kg unallocated · ${fmt(row.allocatedRemaining)} kg allocated</small></td><td>${row.dailyUse==null?"Need 3+ usage days":`${fmt(row.dailyUse)} kg/day`}</td><td>${row.coverDays==null?"Not enough usage history":`${fmt(row.coverDays)} days`}</td><td>${row.shortfall==null?"Not estimated":row.shortfall>0?`${fmt(row.shortfall)} kg short`:`Covered for ${horizon} days`}</td></tr>`).join("") : '<tr><td colspan="5" class="afi-empty">No active finished-feed formulations or stock records are available.</td></tr>';
    const rawRows = $("#afiRawStockRows");
    if(rawRows) rawRows.innerHTML = feedAvailabilityData.raw.length ? feedAvailabilityData.raw.map(row=>`<tr><td>${esc(row.name)}</td><td>${fmt(row.stock)} ${esc(row.unit)}</td></tr>`).join("") : '<tr><td colspan="2" class="afi-empty">No active raw ingredients are recorded.</td></tr>';
    set("#afiFinishedStockCount",feedAvailabilityData.finished.length);
    set("#afiRawStockCount",feedAvailabilityData.raw.length);

    const insights = makeInsights(priceModels,formulaModels,production);
    const insightBox = $("#afiInsights");
    if(insightBox) insightBox.innerHTML = insights.map(i=>`<article class="afi-insight afi-${i.level}"><span>${i.level==="watch"?"Monitor":i.level==="good"?"Positive":"Data note"}</span><div><strong>${esc(i.title)}</strong><p>${esc(i.detail)}</p></div></article>`).join("");

    const knowledge = $("#afiKnowledgeStatus");
    if(knowledge) knowledge.innerHTML = `<div><strong>Growth science</strong><span>${production.recordedWeightPoints?`${production.recordedWeightPoints} dated weight records available.`:"Awaiting repeated weight measurements."}</span></div><div><strong>Health and biosecurity</strong><span>${production.batches.reduce((s,b)=>s+b.mortalityEvents,0)} mortality event(s) recorded; diagnosis is not inferred from mortality alone.</span></div><div><strong>Environment and climate</strong><span>Temperature, humidity and ventilation data are not yet connected.</span></div><div><strong>Wider agriculture</strong><span>Framework is extensible to crop and other livestock enterprises; no crop records are currently connected.</span></div>`;

    const revenueSupported = production.batches.length > 0 && production.batches.every(batch => batch.expectedRevenue != null);
    const profitSupported = production.batches.length > 0 && production.batches.every(batch => batch.projectedProfit != null);
    const projectedRevenue = revenueSupported
      ? production.batches.reduce((sum, batch) => sum + Number(batch.expectedRevenue || 0), 0) : null;
    const projectedProfit = profitSupported
      ? production.batches.reduce((sum, batch) => sum + Number(batch.projectedProfit || 0), 0) : null;
    const r2Values = [...priceModels.values()].map(model => model.r2).filter(value => Number.isFinite(value));
    const confidenceScore = r2Values.length
      ? Math.max(0, Math.min(100, r2Values.reduce((sum, value) => sum + value, 0) / r2Values.length * 100))
      : null;
    const formulaPriceChanges = [...formulaPriceOverrides.entries()].map(([ingredientId,price]) => ({
      ingredientId, simulatedLandedPricePerKg: Number(price)
    }));
    const scenarioResult = {
      formulaInventoryImpact: formulaImpactData,
      formulaForecasts: formulaModels.map(model => ({
        formulaId: model.formula.id, name: model.formula.name,
        baselineCostPerKg: model.baselineCost == null || !model.totalWeight ? null : model.baselineCost / model.totalWeight,
        forecastCostPerKg: model.projectedCostPerKg
      })),
      productionForecasts: production.batches.map(batch => ({
        batchId: batch.id, name: batch.name, ageDays: batch.age, birdsAlive: batch.birds,
        projectedHarvestWeight: batch.harvestWeight, projectedFeedNeed: batch.futureFeedNeed,
        projectedFeedCost: batch.futureFeedCost, expectedRevenue: batch.expectedRevenue,
        projectedProfit: batch.projectedProfit
      })),
      feedPurchaseCost: baseFeedCost
    };
    latestForecastSnapshot = {
      horizonDays: horizon,
      dataThroughDate: new Date().toISOString().slice(0, 10),
      method: "landed-ingredient-price-trend-and-record-led-broiler-performance",
      modelVersion: "afi-1.0",
      baselineDailyCost: null,
      projectedCost: baseFeedCost,
      projectedRevenue,
      projectedProfit,
      confidenceScore,
      assumptions: {
        currency: "UGX",
        ingredientPriceBasis: "landed",
        horizonLabel: horizonInfo.label,
        trendMethod: "ordinary-least-squares on dated landed-cost observations",
        confidenceScoreMeaning: "mean R-squared of ingredient trends with sufficient observations; not a probability"
      },
      inputSnapshot: {
        ingredients: ingredients.map(item => ({
          id: item.id, name: item.name, currentPrice: item.currentPrice,
          datedPriceObservations: priceModels.get(item.id)?.points?.length || 0
        })),
        purchases: state.purchases.map(item => ({
          id: item.id, ingredientId: item.ingredientId, date: item.date,
          quantity: item.quantity, landedUnitCost: item.landedUnitCost
        })),
        formulas: formulaModels.map(model => ({
          id: model.formula.id, name: model.formula.name, version: model.formula.version,
          items: model.items.map(item => ({
            ingredientId: item.ingredientId, quantity: item.quantity, unitPrice: item.latestUnitPrice
          }))
        })),
        batches: production.batches.map(batch => ({
          id: batch.id, name: batch.name, ageDays: batch.age, birdsAlive: batch.birds,
          weightObservations: batch.weightPoints
        }))
      },
      resultSnapshot: scenarioResult,
      scenarios: formulaPriceChanges.length ? [{
        name: "Formula ingredient price and stock valuation scenario",
        horizonDays: horizon,
        inputChanges: { ingredientPrices: formulaPriceChanges, selectedFormulaId: selectedImpactFormulaId },
        resultSnapshot: scenarioResult
      }] : []
    };
  }

  function render() {
    try {
      renderContent();
    } catch (error) {
      console.error("Forecast intelligence render failed:", error);
      const snapshotHost = $("#afiFarmSnapshotResults");
      if (snapshotHost) snapshotHost.innerHTML = `<div class="afi-flock-empty">Farm Snapshot could not be refreshed: ${esc(error.message || "Unexpected data format")}. Your saved records have not been changed.</div>`;
      const productionBody = $("#afiProductionRows");
      if (productionBody) productionBody.innerHTML = `<tr><td colspan="7" class="afi-empty">Batch data could not be displayed: ${esc(error.message || "Unexpected data format")}. Your saved records have not been changed.</td></tr>`;
      const financeBody = $("#afiFinancialRows");
      if (financeBody) financeBody.innerHTML = '<tr><td colspan="5" class="afi-empty">Financial outlook is unavailable until the batch records can be read.</td></tr>';
    }
  }

  function bind() {
    $("#afiHorizonAmount")?.addEventListener("input",render);
    $("#afiCalculateAvailability")?.addEventListener("click",renderAvailabilityForecast);
    $("#afiAvailabilityPeriod")?.addEventListener("change",renderAvailabilityForecast);
    $("#afiAvailabilityUnit")?.addEventListener("change",renderAvailabilityForecast);
    $("#afiAvailabilityBatch")?.addEventListener("change",renderAvailabilityForecast);
    $("#afiHorizonUnit")?.addEventListener("change",render);
    $("#afiImpactFormula")?.addEventListener("change",event=>{
      selectedImpactFormulaId=String(event.target.value||"");
      render();
    });
    document.addEventListener("input",event=>{
      const input=event.target.closest("[data-afi-scenario-price]");
      if(!input) return;
      const ingredientId=String(input.dataset.afiScenarioPrice||"");
      const raw=String(input.value??"").trim();
      if(!ingredientId) return;
      if(raw==="") formulaPriceOverrides.delete(ingredientId);
      else {
        const price=Number(raw);
        if(Number.isFinite(price)&&price>=0) formulaPriceOverrides.set(ingredientId,price);
      }
      if(latestFormulaImpactContext) {
        const data=buildFormulaImpactData(latestFormulaImpactContext.models);
        latestFormulaImpactData=data;
        latestFormulaImpactContext.data=data;
        renderFormulaImpactOutputs(latestFormulaImpactContext);
      }
    });
    $("#afiFormulaImpactReset")?.addEventListener("click",()=>{
      formulaPriceOverrides.clear();
      render();
    });
    $("#afiFarmSnapshotBatch")?.addEventListener("change",event=>{
      farmSnapshotDaysDraft.delete(String(event.target.value));
      render();
    });
    $("#afiFarmSnapshotDays")?.addEventListener("input",event=>{
      const batchId=String($("#afiFarmSnapshotBatch")?.value||"");
      if(batchId) farmSnapshotDaysDraft.set(batchId,Math.min(3650,Math.max(0,Math.floor(Number(event.target.value)||0))));
      render();
    });
    $("#afiRefresh")?.addEventListener("click",render);
    $("#afiSaveSnapshot")?.addEventListener("click",async()=>{
      const status=$("#afiSaveStatus");
      const button=$("#afiSaveSnapshot");
      if(!window.FratelCloud){
        if(status)status.textContent="Cloud storage is not available on this page.";
        return;
      }
      try{
        renderContent();
        if(!latestForecastSnapshot)throw new Error("Generate a forecast before saving.");
        if(status)status.textContent="Saving forecast to your farm account…";
        if(button)button.disabled=true;
        const saved=await window.FratelCloud.saveForecastRun(latestForecastSnapshot);
        if(status)status.textContent=`Saved forecast ${saved.run?.id ? saved.run.id.slice(0,8) : "successfully"}${saved.scenarios?.length ? " with what-if scenario" : ""}.`;
      }catch(error){
        console.error("Could not save forecast snapshot:",error);
        if(status)status.textContent="Could not save forecast: "+(error.message||"Please try again.");
      }finally{
        if(button)button.disabled=false;
      }
    });
    document.addEventListener("agripredict:feed-data-updated",render);
    document.addEventListener("agripredict:broiler-data-updated",render);
    window.addEventListener("storage",event=>{if(!event.key||event.key===BROILER_KEY||event.key==="agripredict_broiler_feed_v1")render();});
    window.addEventListener("pageshow",render);
    window.addEventListener("load",render,{once:true});
    document.addEventListener("click",event=>{if(event.target.closest('[data-view="forecasting"]'))setTimeout(render,0);});
  }

  function initialise() {
    if(!FEED) { console.warn("Forecast intelligence requires the feed engine."); return; }
    bind();
    render();
  }
  window.FratelAgriPredictIntelligence = {render, forecastIngredient, broilerProductionInsights, feedAvailability, projectedFeedPurchaseCost, flockStage};
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",initialise,{once:true});
  else initialise();
})();

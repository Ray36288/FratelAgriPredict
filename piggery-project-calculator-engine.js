/* FratelAgriPredict — Piggery Project Calculator calculation engine.
   Pure calculations only. It never writes to farm records, Variables or saved formulas. */
(() => {
  "use strict";

  const DAY_MS = 86400000;
  const round = (value, places = 2) => {
    const scale = 10 ** places;
    return Math.round((Number(value) + Number.EPSILON) * scale) / scale;
  };
  const finite = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  const number = (value, fallback = 0) => finite(value) ? Number(value) : fallback;
  const positiveInt = value => Math.max(0, Math.floor(number(value)));
  const parseDate = value => {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return date.getUTCFullYear() === Number(match[1]) &&
      date.getUTCMonth() === Number(match[2]) - 1 &&
      date.getUTCDate() === Number(match[3]) ? date : null;
  };
  const dateText = date => date.toISOString().slice(0, 10);
  const addDays = (value, days) => {
    const date = parseDate(value);
    if (!date) throw new Error("Enter a valid project start date.");
    date.setUTCDate(date.getUTCDate() + Math.floor(days));
    return dateText(date);
  };
  const monthKey = value => String(value).slice(0, 7);
  const dateTextForDay = (startDate, day) => {
    const date = parseDate(startDate);
    if (!date) return "";
    date.setUTCDate(date.getUTCDate() + day);
    return dateText(date);
  };
  const daysInPeriod = (value, unit) => {
    const amount = number(value);
    if (!Number.isInteger(amount) || amount < 1) throw new Error("Enter a whole-number planning period.");
    if (unit === "days") return amount;
    if (unit === "months") return amount * 30.4375;
    if (unit === "years") return amount * 365.25;
    throw new Error("Choose days, months or years for the planning period.");
  };

  function formulaCost(formula, priceOverrides = {}) {
    if (!formula || !Array.isArray(formula.items) || !formula.items.length) {
      return { costPerKg: null, recipeWeightKg: 0, recipeCostUGX: null, missing: ["Formula recipe is unavailable"], ingredients: [] };
    }
    let weight = 0, cost = 0, priceComplete = true;
    const missing = [], ingredients = [];
    for (const item of formula.items) {
      const quantity = number(item.quantity ?? item.qty, NaN);
      const rawPrice = priceOverrides[formula.id + "::" + item.ingredientId];
      const price = rawPrice !== undefined ? rawPrice : (item.unitPrice ?? item.currentPrice);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        missing.push((item.name || "Ingredient") + " has no valid recipe quantity.");
        continue;
      }
      weight += quantity;
      const hasPrice = finite(price) && Number(price) >= 0;
      if (!hasPrice) {
        priceComplete = false;
        missing.push((item.name || "Ingredient") + " has no valid price.");
      }
      const lineCost = hasPrice ? quantity * Number(price) : null;
      if (hasPrice) cost += lineCost;
      ingredients.push({
        ingredientId: String(item.ingredientId || item.id || item.name),
        name: String(item.name || "Ingredient"),
        quantityKg: quantity,
        unitPriceUGX: hasPrice ? Number(price) : null,
        lineCostUGX: lineCost,
        inclusionRate: 0
      });
    }
    if (weight > 0) ingredients.forEach(item => { item.inclusionRate = item.quantityKg / weight; });
    return {
      costPerKg: missing.length || !priceComplete || weight <= 0 ? null : cost / weight,
      recipeWeightKg: weight,
      recipeCostUGX: missing.length || !priceComplete || weight <= 0 ? null : cost,
      missing,
      ingredients
    };
  }

  function calculateProject(input) {
    const p = input || {};
    const settings = p.settings || {};
    const startDate = String(settings.startDate || "");
    const start = parseDate(startDate);
    if (!start) throw new Error("Enter a valid project start date.");
    const horizonDays = daysInPeriod(settings.periodValue, settings.periodUnit);
    if (horizonDays > 3652.5) throw new Error("The planning period cannot exceed 10 years.");
    const horizonEndDate = addDays(startDate, Math.max(0, Math.ceil(horizonDays) - 1));
    const targetWeeks = number(settings.targetWeeks, 30);
    if (!Number.isInteger(targetWeeks) || targetWeeks < 1 || targetWeeks > 30) {
      throw new Error("Harvest age must be between Week 1 and Week 30 because the saved intake profile ends at Week 30.");
    }
    const globalMortalityProvided = finite(settings.mortalityPercent);
    if (globalMortalityProvided && (Number(settings.mortalityPercent) < 0 || Number(settings.mortalityPercent) > 100)) {
      throw new Error("Default mortality must be between 0% and 100%.");
    }

    const formulas = new Map((p.formulas || []).map(formula => [String(formula.id), formula]));
    const prices = p.priceOverrides || {};
    const selections = p.formulaSelections || {};
    const stages = Array.isArray(p.stages) ? p.stages : [];
    const intake = Array.isArray(p.growOutIntake) ? p.growOutIntake : [];
    const groups = Array.isArray(p.breedingGroups) ? p.breedingGroups : [];
    const breedingIntake = p.breedingDailyIntake || {};
    const monthMap = new Map();
    const dailySpendMap = new Map();
    const dailyIncomeMap = new Map();
    const monthCount = Math.ceil(horizonDays / 30.4375);
    const monthCursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    for (let i = 0; i < monthCount; i++) {
      const d = new Date(monthCursor);
      d.setUTCMonth(d.getUTCMonth() + i);
      const key = d.toISOString().slice(0, 7);
      monthMap.set(key, { month: key, feedCostUGX: 0, animalPurchaseUGX: 0, operatingCostUGX: 0, labourCostUGX: 0, capitalCostUGX: 0, totalSpendUGX: 0, incomeUGX: 0, netCashflowUGX: 0 });
    }

    const missing = Array.isArray(p.entryMissing) ? p.entryMissing.slice() : [];
    const entryComplete = p.entryComplete !== false;
    const ingredientTotals = new Map();
    const ingredientMonthMap = new Map();
    const cohorts = [];
    const processedCohortIds = new Set();
    const saleBasisUsed = new Set();
    let historicalBatchRevenueUGX = 0, projectedSaleUnits = 0;
    let currentBatchPurchaseCostsComplete = true;
    let knownGrowOutFeedKg = 0, knownGrowOutFeedCost = 0, growOutFeedComplete = true;
    let plannedPurchaseCost = 0, plannedPurchaseCostComplete = true;
    let totalRevenue = 0, revenueComplete = true;
    let motherBreedingOperatingCost = 0, motherBreedingCostComplete = true;
    const motherBreedingCostsById = new Map();
    let harvestPigs = 0, harvestCountComplete = true, numberOfNewBatches = 0, latestHarvestDate = startDate;

    function stageForWeek(week) {
      return stages.find(stage => week >= Number(stage.startWeek) && week <= Number(stage.endWeek)) || null;
    }
    function selectedFormulaCost(formulaId, label) {
      const formula = formulas.get(String(formulaId || ""));
      if (!formula) {
        if (label) missing.push(label + ": choose a saved feed formula.");
        return { formula: null, cost: null, detail: null };
      }
      const detail = formulaCost(formula, prices);
      if (detail.costPerKg === null && label) {
        missing.push(label + ": ingredient prices or recipe quantities are incomplete.");
      }
      return { formula, cost: detail.costPerKg, detail };
    }
    function addIngredientUsage(formula, feedKg, date) {
      if (!formula || !(feedKg > 0)) return;
      const detail = formulaCost(formula, prices);
      if (!detail.ingredients.length || !detail.recipeWeightKg) return;
      detail.ingredients.forEach(item => {
        const required = feedKg * item.inclusionRate;
        const key = item.ingredientId;
        const prior = ingredientTotals.get(key) || {
          ingredientId: key, name: item.name, requiredKg: 0, knownCostUGX: 0,
          priceComplete: true, weightedPrice: null
        };
        prior.requiredKg += required;
        if (finite(item.unitPriceUGX)) prior.knownCostUGX += required * Number(item.unitPriceUGX);
        else prior.priceComplete = false;
        prior.weightedPrice = prior.priceComplete && prior.requiredKg > 0 ? prior.knownCostUGX / prior.requiredKg : null;
        ingredientTotals.set(key, prior);
        const monthIngredientKey = monthKey(date) + "::" + key;
        const monthPrior = ingredientMonthMap.get(monthIngredientKey) || {
          month: monthKey(date), ingredientId: key, name: item.name, requiredKg: 0,
          knownCostUGX: 0, priceComplete: true, weightedPrice: null
        };
        monthPrior.requiredKg += required;
        if (finite(item.unitPriceUGX)) monthPrior.knownCostUGX += required * Number(item.unitPriceUGX);
        else monthPrior.priceComplete = false;
        monthPrior.weightedPrice = monthPrior.priceComplete && monthPrior.requiredKg > 0 ? monthPrior.knownCostUGX / monthPrior.requiredKg : null;
        ingredientMonthMap.set(monthIngredientKey, monthPrior);
      });
    }
    function monthlyRowFor(date) {
      const key = monthKey(date);
      let row = monthMap.get(key);
      if (!row) {
        row = { month:key, feedCostUGX:0, animalPurchaseUGX:0, operatingCostUGX:0,
          labourCostUGX:0, capitalCostUGX:0, totalSpendUGX:0, incomeUGX:0, netCashflowUGX:0 };
        monthMap.set(key, row);
      }
      return row;
    }
    function addMonthlySpend(date, field, amount, breakdownField) {
      if (!(amount > 0) || date < startDate) return;
      dailySpendMap.set(date, (dailySpendMap.get(date) || 0) + amount);
      const row = monthlyRowFor(date);
      row[field] += amount;
      if (breakdownField) row[breakdownField] += amount;
      row.totalSpendUGX += amount;
    }
    function addMonthlyIncome(date, amount) {
      if (!(amount > 0) || !parseDate(date) || date < startDate) return;
      const row = monthlyRowFor(date);
      row.incomeUGX += amount;
      dailyIncomeMap.set(date, (dailyIncomeMap.get(date) || 0) + amount);
    }
    function recordStageBreakdown(target, stage, priced, week, feedKg, dailyCost) {
      const stageName = String(stage?.name || "Stage not assigned");
      const formulaName = String(priced.formula?.name || "Formula not assigned");
      const key = String(stage?.id || stageName) + "::" + String(priced.formula?.id || "");
      let row = target.get(key);
      if (!row) {
        row = {
          stage: stageName, formulaName, costPerKg: priced.cost,
          feedKg: 0, feedCostUGX: 0, feedComplete: true, costComplete: true, weeks: new Set()
        };
        target.set(key, row);
      }
      row.weeks.add(week);
      if (feedKg === null) row.feedComplete = false;
      else row.feedKg += feedKg;
      if (dailyCost === null || priced.cost === null) row.costComplete = false;
      else row.feedCostUGX += dailyCost;
    }
    function serialiseStageBreakdown(target) {
      return Array.from(target.values()).map(row => ({
        stage: row.stage, formulaName: row.formulaName, costPerKg: row.costPerKg,
        weeks: Array.from(row.weeks).join(", "),
        feedKg: row.feedComplete ? round(row.feedKg, 3) : null,
        knownFeedKg: round(row.feedKg, 3),
        feedCostUGX: row.costComplete ? round(row.feedCostUGX) : null,
        knownFeedCostUGX: round(row.feedCostUGX)
      }));
    }
    function processCohort(cohort) {
      const live = positiveInt(cohort.liveCount);
      if (!live) return;
      const cohortStartDate = String(cohort.forecastStartDate || startDate);
      if (!parseDate(cohortStartDate)) {
        harvestCountComplete=false;revenueComplete=false;
        missing.push((cohort.name || "Pig batch") + ": enter a valid batch start date.");
        cohorts.push({ name:cohort.name, kind:cohort.kind, startingPigs:live, harvestPigs:null, requiredFeedKg:null, feedCostUGX:null, harvestDate:null, status:"Start date missing" });
        return;
      }
      if (!finite(cohort.ageWeeks) || Number(cohort.ageWeeks) < 0) {
        harvestCountComplete=false;revenueComplete=false;
        growOutFeedComplete = false;
        missing.push((cohort.name || "Current pig batch") + ": age is not recorded, so remaining feed cannot be forecast.");
        cohorts.push({
          name:cohort.name, kind:cohort.kind, startingPigs:live, currentLivePigs:live,
          harvestPigs:null, requiredFeedKg:null, feedCostUGX:null, harvestDate:null,
          historicalCostUGX:round(number(cohort.historicalCostUGX)),
          historicalRevenueUGX:round(number(cohort.historicalRevenueUGX)),
          status:"Age missing"
        });
        return;
      }
      const ageWeeks = Number(cohort.ageWeeks);
      const cohortTargetWeeks = finite(cohort.targetWeeks) ? Number(cohort.targetWeeks) : targetWeeks;
      if (!Number.isInteger(cohortTargetWeeks) || cohortTargetWeeks < 1 || cohortTargetWeeks > 30) {
        harvestCountComplete = false;
        revenueComplete = false;
        growOutFeedComplete = false;
        missing.push((cohort.name || "Pig batch") + ": target sale age must be a whole week between 1 and 30.");
        cohorts.push({ name:cohort.name, kind:cohort.kind, startingPigs:live, currentLivePigs:live,
          harvestPigs:null, requiredFeedKg:null, feedCostUGX:null, harvestDate:null,
          targetSaleAgeWeeks:null, status:"Invalid sale age" });
        return;
      }
      const daysToHarvest = Math.max(0, Math.ceil((cohortTargetWeeks - ageWeeks) * 7));
      const completionDate = addDays(cohortStartDate, daysToHarvest);
      const cohortId = String(cohort.id || cohort.name || ("cohort-" + cohorts.length));
      processedCohortIds.add(cohortId);
      const mortalityRaw = finite(cohort.mortalityPercent)
        ? Number(cohort.mortalityPercent)
        : (globalMortalityProvided ? Number(settings.mortalityPercent) : null);
      const mortalityProvided = mortalityRaw !== null && mortalityRaw >= 0 && mortalityRaw <= 100;
      if (mortalityRaw !== null && !mortalityProvided) {
        missing.push((cohort.name || "Pig batch") + ": mortality must be between 0% and 100%.");
      }
      const finalPigs = mortalityProvided ? Math.max(0, Math.round(live * (1 - mortalityRaw / 100))) : null;
      const saleRows = (Array.isArray(p.salesPlan) ? p.salesPlan : [])
        .filter(row => String(row.batchId || "") === cohortId)
        .slice()
        .sort((a,b) => String(a.saleDate || "").localeCompare(String(b.saleDate || "")));
      const historicalSaleRows = [], forecastSaleRows = [];
      let historicalSaleRevenue = 0, historicalSaleQuantity = 0, plannedSaleQuantity = 0, scheduledSaleRevenue = 0;
      const saleEvents = [];
      for (const sale of saleRows) {
        const saleDate = String(sale.saleDate || "");
        const quantity = positiveInt(sale.quantity);
        if (!parseDate(saleDate) || quantity < 1 || !Number.isInteger(Number(sale.quantity))) {
          revenueComplete = false;
          missing.push((cohort.name || "Pig batch") + ": every sales entry needs a valid date and a whole number of pigs sold.");
          continue;
        }
        const status = String(sale.status || "planned") === "completed" ? "completed" : "planned";
        const isCompletedAtOpening = status === "completed" && saleDate === cohortStartDate &&
          cohort.allowHistoricalSales === true;
        if (saleDate < cohortStartDate || isCompletedAtOpening) {
          if (status !== "completed" || cohort.allowHistoricalSales !== true) {
            revenueComplete = false;
            missing.push((cohort.name || "Pig batch") + ": a sale cannot be dated before this batch entered the project.");
            continue;
          }
          const basis = String(sale.sellingBasis || cohort.sellingBasis || settings.sellingBasis || "per_pig");
          const price = finite(sale.sellingPrice) ? Number(sale.sellingPrice) : null;
          const weight = finite(sale.saleWeightKg) ? Number(sale.saleWeightKg) :
            (finite(cohort.saleWeightKg) ? Number(cohort.saleWeightKg) : number(settings.saleWeightKg));
          const amount = finite(price) && price >= 0
            ? (basis === "per_kg" ? (weight > 0 ? quantity * weight * price : null) : quantity * price)
            : null;
          historicalSaleRows.push({ ...sale, saleDate, quantity, status, sellingBasis:basis, sellingPriceUGX:price, saleWeightKg:weight, revenueUGX:amount });
          historicalSaleQuantity += quantity;
          if (amount === null) {
            revenueComplete = false;
            missing.push((cohort.name || "Pig batch") + ": enter the price and sale weight for each completed historical sale.");
          } else {
            historicalSaleRevenue += amount;
            saleEvents.push({date:saleDate,quantity,status,sellingBasis:basis,sellingPriceUGX:price,saleWeightKg:weight,revenueUGX:round(amount)});
          }
        } else {
          const harvestDateForSale = daysToHarvest ? completionDate : cohortStartDate;
          if (saleDate < startDate || saleDate > harvestDateForSale) {
            revenueComplete = false;
            missing.push((cohort.name || "Pig batch") + ": each planned sale date must fall between the project start and this batch's expected sale date.");
            continue;
          }
          forecastSaleRows.push({ ...sale, saleDate, quantity, status });
          plannedSaleQuantity += quantity;
        }
      }
      if (finalPigs === null) {
        if (saleRows.length) {
          revenueComplete = false;
          missing.push((cohort.name || "Pig batch") + ": enter mortality before validating the number of pigs available for its sales.");
        }
      } else if (plannedSaleQuantity > finalPigs) {
        revenueComplete = false;
        missing.push((cohort.name || "Pig batch") + ": scheduled sales exceed the number expected to survive. Reduce the sale quantities.");
      }
      let feedKgTotal = 0, costTotal = 0, complete = true;
      const dailyRows = [];
      const stageTotals = new Map();
      for (let day = 0; day < daysToHarvest; day++) {
        const week = Math.min(cohortTargetWeeks, Math.floor(ageWeeks + day / 7) + 1);
        const intakeRaw = intake[week - 1];
        const intakeKg = finite(intakeRaw) && Number(intakeRaw) > 0 ? Number(intakeRaw) : null;
        const stage = stageForWeek(week);
        const batchFormulaSelections=cohort.feedFormulaSelections||{};
        const batchFormulaId=stage?(batchFormulaSelections["stage:"+stage.id]||batchFormulaSelections[stage.id]||""):"";
        const formulaId = batchFormulaId || (stage ? (selections["stage:" + stage.id] ?? stage.formulaId) : "");
        const priced = selectedFormulaCost(formulaId, intakeKg === null ? "" : "Week " + week);
        const remainingShare = daysToHarvest <= 1 ? 0 : day / (daysToHarvest - 1);
        const mortalityAdjustedLive = finalPigs===null ? null : Math.max(0, Math.round(live - (live - finalPigs) * remainingShare));
        const soldBeforeDay = forecastSaleRows.reduce((sum,row)=>sum+(row.saleDate < dateTextForDay(cohortStartDate,day) ? row.quantity : 0),0);
        const livePigs = mortalityAdjustedLive===null ? null : Math.max(0,mortalityAdjustedLive-soldBeforeDay);
        const feedKg = intakeKg === null || livePigs===null ? null : intakeKg * livePigs;
        const dailyCost = feedKg === null || priced.cost === null ? null : feedKg * priced.cost;
        const date = addDays(cohortStartDate, day);
        if (feedKg !== null) addIngredientUsage(priced.formula, feedKg, date);
        if (feedKg === null) complete = false;
        else { feedKgTotal += feedKg; knownGrowOutFeedKg += feedKg; }
        if (dailyCost === null) complete = false;
        else {
          costTotal += dailyCost;
          knownGrowOutFeedCost += dailyCost;
          addMonthlySpend(date, "feedCostUGX", dailyCost);
        }
        recordStageBreakdown(stageTotals, stage, priced, week, feedKg, dailyCost);
        dailyRows.push({ date, week, livePigs, feedKg, dailyCost });
      }
      if (!mortalityProvided) {
        complete = false;
        missing.push((cohort.name || "Pig batch") + ": enter its expected mortality percentage, or a default percentage for the farm.");
      }
      if (!complete) {
        growOutFeedComplete = false;
        missing.push((cohort.name || "Pig batch") + ": one or more remaining intake or formula-price values are missing.");
      }
      const harvestDate = daysToHarvest ? completionDate : cohortStartDate;
      if (harvestDate > latestHarvestDate) latestHarvestDate = harvestDate;
      const saleCount = finalPigs;
      if(saleCount===null){harvestCountComplete=false;revenueComplete=false;}
      else harvestPigs += saleCount;
      const defaultBasis = String(cohort.sellingBasis || settings.sellingBasis || "per_pig");
      const defaultPrice = finite(cohort.sellingPrice) ? Number(cohort.sellingPrice) : (finite(settings.sellingPrice) ? Number(settings.sellingPrice) : null);
      const defaultSaleWeight = finite(cohort.saleWeightKg) ? Number(cohort.saleWeightKg) : number(settings.saleWeightKg);
      const saleRevenueFor = (quantity,basis,price,weight) => {
        if (!finite(price) || Number(price) < 0) return null;
        if (basis === "per_kg") return weight > 0 ? quantity * weight * Number(price) : null;
        return quantity * Number(price);
      };
      let batchRevenueComplete = saleCount !== null;
      // Unspecified planned-sale prices inherit the batch default; actual sales retain their recorded price.
      for (const sale of forecastSaleRows) {
        const basis = String(sale.sellingBasis || defaultBasis);
        const price = finite(sale.sellingPrice) ? Number(sale.sellingPrice) : defaultPrice;
        const weight = finite(sale.saleWeightKg) ? Number(sale.saleWeightKg) : defaultSaleWeight;
        const amount = saleRevenueFor(sale.quantity,basis,price,weight);
        if (amount === null) {
          batchRevenueComplete = false;
          revenueComplete = false;
          missing.push((cohort.name || "Pig batch") + ": enter a valid sale price and, when selling by kilogram, sale weight for every scheduled sale.");
          saleEvents.push({date:sale.saleDate,quantity:sale.quantity,status:sale.status,sellingBasis:basis,sellingPriceUGX:price,saleWeightKg:weight,revenueUGX:null});
          continue;
        }
        saleBasisUsed.add(basis);
        projectedSaleUnits += basis === "per_kg" ? sale.quantity * weight : sale.quantity;
        scheduledSaleRevenue += amount;
        totalRevenue += amount;
        addMonthlyIncome(sale.saleDate,amount);
        saleEvents.push({date:sale.saleDate,quantity:sale.quantity,status:sale.status,sellingBasis:basis,sellingPriceUGX:price,saleWeightKg:weight,revenueUGX:round(amount)});
      }
      const remainingHarvestPigs = saleCount===null ? null : Math.max(0,saleCount-plannedSaleQuantity);
      let remainingRevenue = null;
      if (remainingHarvestPigs === 0) remainingRevenue = 0;
      else if (remainingHarvestPigs !== null) {
        remainingRevenue = saleRevenueFor(remainingHarvestPigs,defaultBasis,defaultPrice,defaultSaleWeight);
        if (remainingRevenue === null) {
          batchRevenueComplete = false;
          revenueComplete = false;
          missing.push((cohort.name || "Pig batch") + ": enter its expected selling price and, when selling by kilogram, sale weight for the remaining pigs.");
        } else {
          saleBasisUsed.add(defaultBasis);
          projectedSaleUnits += defaultBasis === "per_kg" ? remainingHarvestPigs * defaultSaleWeight : remainingHarvestPigs;
          totalRevenue += remainingRevenue;
          addMonthlyIncome(harvestDate,remainingRevenue);
          saleEvents.push({date:harvestDate,quantity:remainingHarvestPigs,status:"projected-harvest",sellingBasis:defaultBasis,sellingPriceUGX:defaultPrice,saleWeightKg:defaultSaleWeight,revenueUGX:round(remainingRevenue)});
        }
      }
      const revenue = batchRevenueComplete ? scheduledSaleRevenue + (remainingRevenue || 0) : null;
      if(revenue===null)revenueComplete=false;
      const historicalCost = Math.max(0, number(cohort.historicalCostUGX));
      const historicalRevenue = Math.max(0, number(cohort.historicalRevenueUGX)) + historicalSaleRevenue;
      historicalBatchRevenueUGX += historicalRevenue;
      const historicalSold = Math.max(0, positiveInt(cohort.historicalSoldCount)) + historicalSaleQuantity;
      const purchaseCost = finite(cohort.purchaseCostUGX) ? Math.max(0, Number(cohort.purchaseCostUGX)) : null;
      const acquisitionCost = purchaseCost === null ? 0 : purchaseCost;
      const purchaseCostComplete = cohort.requiresPurchaseCost !== true || purchaseCost !== null;
      if(!purchaseCostComplete){
        currentBatchPurchaseCostsComplete=false;
        missing.push((cohort.name||"Purchased pig batch")+": enter its original acquisition cost so the full batch cost and profit are not understated.");
      }
      const fullBatchCost = complete && purchaseCostComplete ? historicalCost + costTotal + acquisitionCost : null;
      const totalBatchRevenue = revenue === null ? null : historicalRevenue + revenue;
      const pigsSoldAcrossLife = historicalSold + (saleCount===null?0:saleCount);
      cohorts.push({
        id:cohortId, name:cohort.name || "Pig batch", kind:cohort.kind, source:cohort.source || "Existing farm batch",
        motherBatchId:cohort.motherBatchId||null,
        motherSowId:cohort.motherSowId||null,
        motherSowIds:Array.isArray(cohort.motherSowIds)?cohort.motherSowIds.slice():[],
        motherSowTags:Array.isArray(cohort.motherSowTags)?cohort.motherSowTags.slice():[],
        motherSowTag:cohort.motherSowTag||"",
        motherBatchName:cohort.motherBatchName||"",
        litterId:cohort.litterId||null,
        farrowingDate:cohort.farrowingDate||cohort.litterDate||null,
        totalBorn:finite(cohort.totalBorn)?Number(cohort.totalBorn):null,
        bornAlive:finite(cohort.bornAlive)?Number(cohort.bornAlive):null,
        stillborn:finite(cohort.stillborn)?Number(cohort.stillborn):null,
        mummified:finite(cohort.mummified)?Number(cohort.mummified):null,
        averageWeightKg:finite(cohort.averageWeightKg)?Number(cohort.averageWeightKg):null,
        ageWeeks:finite(cohort.ageWeeks)?Number(cohort.ageWeeks):null,
        startingPigs:positiveInt(cohort.originalCount) || live, currentLivePigs:live,
        harvestPigs:saleCount, remainingHarvestPigs, mortalityPercentUsed:mortalityRaw,
        sellingBasis:defaultBasis,sellingPriceUGX:defaultPrice,saleWeightKg:defaultSaleWeight,
        scheduledSaleQuantity:plannedSaleQuantity,saleEvents,
        targetSaleAgeWeeks:cohortTargetWeeks,
        requiredFeedKg:complete ? round(feedKgTotal,3) : null,
        knownFeedKg:round(feedKgTotal,3), feedCostUGX:complete ? round(costTotal,2) : null,
        knownFeedCostUGX:round(costTotal,2), harvestDate, projectedRevenueUGX:revenue,
        historicalCostUGX:round(historicalCost), historicalRevenueUGX:round(historicalRevenue),
        historicalSoldCount:historicalSold,
        purchaseCostUGX:purchaseCost===null?(finite(cohort.historicalPurchaseCostUGX)?Number(cohort.historicalPurchaseCostUGX):null):purchaseCost,
        purchaseCostPerAnimalUGX:purchaseCost===null?null:round(purchaseCost/Math.max(1,positiveInt(cohort.originalCount)||live)),
        batchCostUGX:fullBatchCost===null?null:round(fullBatchCost,2),
        totalBatchRevenueUGX:totalBatchRevenue===null?null:round(totalBatchRevenue,2),
        projectedBatchProfitUGX:fullBatchCost===null||totalBatchRevenue===null?null:round(totalBatchRevenue-fullBatchCost,2),
        unitFeedCostPerPigUGX:complete && saleCount>0 ? round(costTotal/saleCount) : null,
        unitTotalCostPerPigUGX:fullBatchCost!==null && pigsSoldAcrossLife>0 ? round(fullBatchCost/pigsSoldAcrossLife) : null,
        feedBreakdown:serialiseStageBreakdown(stageTotals),
        status:complete ? "Feed cost calculated" : "Missing feed inputs", dailyRows
      });
    }

    // Existing farm batches use their actual current count, age and history.
    (p.currentBatches || []).forEach(processCohort);

    // Individually entered future purchases replace the old repeating-batch assumption.
    let plannedBatchCount = 0, projectedLitterBatchCount = 0;
    const plannedRows = Array.isArray(p.plannedBatches) ? p.plannedBatches : null;
    if (plannedRows) {
      plannedRows.forEach((row,index) => {
        const name = String(row.name || ("Planned purchase batch " + (index+1)));
        const entryDate = String(row.date || "");
        const quantity = positiveInt(row.quantity);
        if (!quantity) return;
        if (!parseDate(entryDate) || entryDate < startDate) {
          missing.push(name + ": enter a valid batch date on or after the projection start.");
          plannedPurchaseCostComplete = false;
          return;
        }
        if (entryDate > horizonEndDate) return;
        const age = finite(row.ageWeeks) && Number(row.ageWeeks) >= 0 ? Number(row.ageWeeks) : null;
        if (age === null) {
          missing.push(name + ": enter the pigs' age when they arrive.");
          growOutFeedComplete = false;
        }
        const unitCost = finite(row.unitCostUGX) && Number(row.unitCostUGX) >= 0 ? Number(row.unitCostUGX) : null;
        const purchaseCost = unitCost === null ? null : quantity * unitCost;
        if (purchaseCost === null) {
          plannedPurchaseCostComplete = false;
          missing.push(name + ": enter the purchase cost per pig.");
        } else {
          plannedPurchaseCost += purchaseCost;
          addMonthlySpend(entryDate, "animalPurchaseUGX", purchaseCost);
        }
        plannedBatchCount++;
        numberOfNewBatches++;
        processCohort({
          id:String(row.id || ("planned-batch-" + (index+1))),
          name, kind:String(row.kind || "weaners"), source:"Purchased",
          liveCount:quantity, originalCount:quantity, ageWeeks:age,
          forecastStartDate:entryDate, purchaseCostUGX:purchaseCost, requiresPurchaseCost:true,
          mortalityPercent:row.mortalityPercent,targetWeeks:row.targetSaleAgeWeeks,
          sellingBasis:row.sellingBasis,sellingPrice:row.sellingPrice,saleWeightKg:row.saleWeightKg,
          feedFormulaSelections:row.feedFormulaSelections||{},
          historicalCostUGX:0, historicalRevenueUGX:0
        });
      });
    } else {
      // Backward compatibility for saved plans that used the old single repeating batch fields.
      const newBatchSize = positiveInt(settings.newPigsPerBatch);
      const intervalWeeks = number(settings.batchIntervalWeeks);
      const firstBatchDate = String(settings.firstBatchDate || startDate);
      const firstBatch = parseDate(firstBatchDate);
      if (newBatchSize > 0) {
        if (!firstBatch || firstBatchDate < startDate) throw new Error("The first new batch date must be on or after the project start date.");
        if (!Number.isInteger(intervalWeeks) || intervalWeeks < 1) throw new Error("Enter a batch interval of at least one whole week.");
        for (let offset=Math.ceil((firstBatch.getTime()-start.getTime())/DAY_MS); offset<horizonDays; offset+=intervalWeeks*7) {
          const entryDate=addDays(startDate,offset), unitCost=finite(settings.purchasePricePerPig)?Number(settings.purchasePricePerPig):null;
          const purchaseCost=unitCost===null?null:newBatchSize*unitCost;
          if(purchaseCost===null){plannedPurchaseCostComplete=false;missing.push("Enter the purchase price per pig for planned future batches.");}
          else{plannedPurchaseCost+=purchaseCost;addMonthlySpend(entryDate,"animalPurchaseUGX",purchaseCost);}
          plannedBatchCount++;numberOfNewBatches++;
          processCohort({
            id:"legacy-planned-batch-"+plannedBatchCount,
            name:"Planned purchase batch "+plannedBatchCount,kind:"weaners",source:"Purchased",
            liveCount:newBatchSize,originalCount:newBatchSize,ageWeeks:0,
            forecastStartDate:entryDate,purchaseCostUGX:purchaseCost,requiresPurchaseCost:true,
            mortalityPercent:settings.mortalityPercent,sellingBasis:settings.sellingBasis,sellingPrice:settings.sellingPrice,saleWeightKg:settings.saleWeightKg
          });
        }
      }
    }

    // Projected breeding-stock purchases are entered in this calculator, not imported from farm transactions.
    for (const item of (Array.isArray(p.breedingPurchases) ? p.breedingPurchases : [])) {
      const date=String(item.date||"");
      const amount=finite(item.amount)&&Number(item.amount)>=0?Number(item.amount):null;
      if(!parseDate(date)||date<startDate){
        missing.push(String(item.name||"Breeding stock purchase")+": enter a valid arrival date on or after the project start.");
        plannedPurchaseCostComplete=false;
        continue;
      }
      if(date>horizonEndDate)continue;
      if(amount===null){
        missing.push(String(item.name||"Breeding stock purchase")+": enter the planned acquisition cost.");
        plannedPurchaseCostComplete=false;
      }else{
        plannedPurchaseCost+=amount;
        addMonthlySpend(date,"animalPurchaseUGX",amount);
      }
    }

    // Mother batches follow a dated reproductive lifecycle. A farrowing event starts
    // the lactation curve; the farmer-entered lactation duration moves that same group
    // into the dry phase. The next gestation starts from the saved gestation curve length.
    const motherRecords = Array.isArray(p.motherRecords) ? p.motherRecords : [];
    const motherRecordById = new Map(motherRecords.map(mother=>[String(mother.id||""),mother]));
    const projectedLitters = [];
    const projectedLitterGroups = new Map();
    let latestMotherFeedDate = "";
    const cycleRate = finite(settings.littersPerSowPerYear) &&
      Number(settings.littersPerSowPerYear) >= 1 && Number(settings.littersPerSowPerYear) <= 3
      ? Number(settings.littersPerSowPerYear) : null;
    const cycleDays = cycleRate === null ? null : 365.25 / cycleRate;
    const averagePiglets = finite(settings.pigletsPerLitter) && Number(settings.pigletsPerLitter)>0
      ? Number(settings.pigletsPerLitter) : null;
    const breedingCurves = p.breedingCurves || {};
    const gestationCurve = Array.isArray(breedingCurves.gestation) ? breedingCurves.gestation : [];
    const lactationCurve = Array.isArray(breedingCurves.lactation) ? breedingCurves.lactation : [];
    const gestationDays = gestationCurve.length;
    let mothersWithoutFarrowDate = 0, mothersWithoutLitterSize = 0, projectedLitterPiglets = 0;

    const dateDifference = (fromDate, toDate) => {
      const from = parseDate(fromDate), to = parseDate(toDate);
      return from && to ? Math.round((to.getTime() - from.getTime()) / DAY_MS) : null;
    };
    const dateAfter = (date, days) => addDays(date, Math.round(days));
    const motherCountOf = mother => mother.count === undefined ? 1 : positiveInt(mother.count);
    const motherFarrowDate = mother => {
      const status=motherStatus(mother);
      const direct=String(mother.farrowingDate||mother.nextFarrowingDate||"");
      if(parseDate(direct))return direct;
      if(status==="replacement_gilt"){
        const expectedService=String(mother.expectedServiceDate||"");
        return parseDate(expectedService)&&gestationDays>0?addDays(expectedService,gestationDays):"";
      }
      if(["pregnant","served"].includes(status)){
        const expected=String(mother.expectedFarrowingDate||"");
        if(parseDate(expected))return expected;
        const mating=String(mother.lastMatingDate||"");
        if(parseDate(mating)&&gestationDays>0)return addDays(mating,gestationDays);
        return "";
      }
      const lastFarrow=String(mother.lastFarrowingDate||"");
      if(parseDate(lastFarrow))return lastFarrow;
      if(status==="dry")return "";
      if(status!=="open")return "";
      const age=finite(mother.ageWeeks)?Number(mother.ageWeeks):null;
      const serviceAge=finite(mother.serviceAgeWeeks)?Number(mother.serviceAgeWeeks):
        (finite(settings.serviceAgeWeeks)?Number(settings.serviceAgeWeeks):null);
      if(age===null||serviceAge===null||gestationDays<=0)return "";
      const entryDate=String(mother.entryDate||startDate);
      const baseline=entryDate>startDate?entryDate:startDate;
      const ageAtBaseline=age;
      const daysToService=Math.max(0,Math.ceil((serviceAge-ageAtBaseline)*7));
      return addDays(addDays(baseline,daysToService),gestationDays);
    };
    const motherStatus = mother => String(mother.status || "unclassified").toLowerCase();

    function motherFarrowingDates(mother, throughDate) {
      const rawDate=motherFarrowDate(mother);
      if(!parseDate(rawDate))return [];
      const status=motherStatus(mother);
      const isCurrentlyLactating=status==="lactating";
      const entryDate=String(mother.entryDate||startDate);
      const restWeeks=finite(mother.farrowingToNextServiceWeeks)
        ?Number(mother.farrowingToNextServiceWeeks):null;
      const repeatCycleDays=restWeeks!==null&&restWeeks>=1&&Number.isInteger(restWeeks)&&gestationDays>0
        ?restWeeks*7+gestationDays:null;
      let firstCycleIndex=0;
      if(!isCurrentlyLactating){
        const lowerBound=entryDate>startDate?entryDate:startDate;
        if(rawDate<lowerBound){
          if(repeatCycleDays===null)return [];
          let found=false;
          for(let i=1;i<=500;i++){
            const candidate=dateAfter(rawDate,repeatCycleDays*i);
            if(candidate>=lowerBound){firstCycleIndex=i;found=true;break;}
          }
          if(!found)return [];
        }
      }
      const dates=[];
      for(let i=firstCycleIndex;i<firstCycleIndex+500;i++){
        const candidate=dateAfter(rawDate,repeatCycleDays===null?0:repeatCycleDays*i);
        if(candidate>throughDate)break;
        dates.push(candidate);
        if(repeatCycleDays===null)break;
      }
      return dates;
    }

    const motherForecastStatuses=new Set(["open","served","uncertain","pregnant","lactating","dry","replacement_gilt"]);
    const isMotherIncluded=mother=>mother.includedInForecast===undefined
      ?motherForecastStatuses.has(motherStatus(mother))
      :mother.includedInForecast===true;
    const eligibleMotherRecords = motherRecords.filter(isMotherIncluded);
    for (const mother of motherRecords) {
      const status = motherStatus(mother);
      const included = isMotherIncluded(mother);
      const rawFarrowDate = motherFarrowDate(mother);
      const id = String(mother.id || mother.tag || "");
      if (!included) continue;

      const motherCount = motherCountOf(mother);
      if (!motherCount) {
        missing.push((mother.tag || "A breeding mother batch") + ": enter the number of mothers in this group.");
        continue;
      }
      if (!parseDate(rawFarrowDate)) {
        mothersWithoutFarrowDate += motherCount;
        if (status === "pregnant" || status === "served") {
          missing.push((mother.tag || "A breeding mother batch") + ": enter its last mating date or expected farrowing date.");
        } else if (status === "lactating" || status === "dry") {
          missing.push((mother.tag || "A breeding mother batch") + ": enter its last farrowing date.");
        } else {
          missing.push((mother.tag || "A breeding mother batch") + ": enter its service age and current age, or its last farrowing date, to calculate the first/next farrowing.");
        }
      }

      const motherPigletSize = finite(mother.expectedPigletsPerLitter) && Number(mother.expectedPigletsPerLitter) > 0
        ? Number(mother.expectedPigletsPerLitter) : averagePiglets;
      if (motherPigletSize === null) {
        mothersWithoutLitterSize += motherCount;
        missing.push((mother.tag || "A breeding mother batch") + ": enter expected live-born piglets per mother per litter.");
      }

      if (cycleRate === null) {
        missing.push((mother.tag || "A breeding mother batch") + ": enter the expected litters per sow per year (between 1.0 and 3.0).");
        continue;
      }
      const repeatWeeks=finite(mother.farrowingToNextServiceWeeks)?Number(mother.farrowingToNextServiceWeeks):null;
      if(repeatWeeks===null||!Number.isInteger(repeatWeeks)||repeatWeeks<1){
        missing.push((mother.tag||"A breeding mother batch")+": enter the number of weeks from farrowing until the next service.");
      }
      if (!parseDate(rawFarrowDate) || motherPigletSize === null) continue;
      const lactationWeeks = finite(mother.lactationWeeks) && Number(mother.lactationWeeks)>0 &&
        Number.isInteger(Number(mother.lactationWeeks)) ? Number(mother.lactationWeeks) : null;
      const dates = motherFarrowingDates(mother, horizonEndDate);
      if(lactationWeeks!==null&&repeatWeeks!==null){
        dates.filter(date=>date<=horizonEndDate).forEach(date=>{
          const motherCycleEnd=dateAfter(date,Math.max(lactationWeeks,repeatWeeks)*7);
          if(!latestMotherFeedDate||motherCycleEnd>latestMotherFeedDate)latestMotherFeedDate=motherCycleEnd;
        });
      }
      dates.forEach((date, index) => {
        if (date < startDate || date > horizonEndDate) return;
        const sourceBatchId=String(mother.sourceFarmBatchId||mother.id||id);
        const settingsSignature=JSON.stringify([
          Math.round(motherPigletSize*100)/100,
          mother.offspringMortalityPercent??settings.mortalityPercent??"",
          mother.offspringSellingBasis||settings.sellingBasis||"per_pig",
          mother.offspringSellingPrice??settings.sellingPrice??"",
          mother.offspringSaleWeightKg??settings.saleWeightKg??"",
          mother.offspringTargetSaleAgeWeeks??settings.targetWeeks??"",
          mother.offspringFormulaSelections||{}
        ]);
        const key=JSON.stringify([sourceBatchId,date,settingsSignature]);
        let group=projectedLitterGroups.get(key);
        if(!group){
          group={
            sourceBatchId,
            sourceBatchName:String(mother.batchName||mother.tag||"External batch"),
            date, settingsSignature,
            entries:[], totalPiglets:0,
            mortalityPercent:mother.offspringMortalityPercent,
            sellingBasis:mother.offspringSellingBasis,
            sellingPrice:mother.offspringSellingPrice,
            saleWeightKg:mother.offspringSaleWeightKg,
            targetWeeks:mother.offspringTargetSaleAgeWeeks,
            offspringFormulaSelections:mother.offspringFormulaSelections||{}
          };
          projectedLitterGroups.set(key,group);
        }
        const entryPiglets=Math.round(motherPigletSize*motherCount);
        group.entries.push({
          sowId:id,
          sowTag:String(mother.tag||""),
          sowCount:motherCount,
          expectedPigletsPerMother:Math.round(motherPigletSize),
          expectedPiglets:entryPiglets,
          litterNumber:index+1
        });
        group.totalPiglets+=entryPiglets;
      });
    }
    const groupedEventCounters=new Map();
    Array.from(projectedLitterGroups.values())
      .sort((a,b)=>a.date.localeCompare(b.date)||a.sourceBatchId.localeCompare(b.sourceBatchId))
      .forEach(group=>{
        const eventBase=group.sourceBatchId+"::"+group.date;
        const sequence=(groupedEventCounters.get(eventBase)||0)+1;
        groupedEventCounters.set(eventBase,sequence);
        const cohortId=eventBase+"::"+sequence;
        const sowTags=Array.from(new Set(group.entries.map(entry=>entry.sowTag).filter(Boolean)));
        const sowIds=Array.from(new Set(group.entries.map(entry=>entry.sowId).filter(Boolean)));
        const totalMothers=group.entries.reduce((sum,entry)=>sum+entry.sowCount,0);
        const label=group.sourceBatchName||group.sourceBatchId;
        const litterName="Internal batch · "+label+" · "+group.date;
        const expectedPerMother=totalMothers>0?group.totalPiglets/totalMothers:null;
        projectedLitters.push({
          id:cohortId,name:litterName,sowId:sowIds.length===1?sowIds[0]:null,
          sowIds,sowTags,motherBatchId:group.sourceBatchId,
          sowTag:sowTags.join(", "),sowCount:totalMothers,date:group.date,
          litterNumber:sequence,entries:group.entries,
          expectedPigletsPerMother:expectedPerMother,
          expectedPiglets:group.totalPiglets
        });
        projectedLitterPiglets+=group.totalPiglets;
        projectedLitterBatchCount++;
        numberOfNewBatches++;
        let litterReproductiveCost=0,litterReproductiveCostComplete=true;
        group.entries.forEach(entry=>{
          const mother=motherRecordById.get(String(entry.sowId||""));
          const unitCost=mother&&finite(mother.veterinaryBreedingCostPerMotherPerLitterUGX)&&Number(mother.veterinaryBreedingCostPerMotherPerLitterUGX)>=0
            ?Number(mother.veterinaryBreedingCostPerMotherPerLitterUGX):null;
          if(unitCost===null){
            litterReproductiveCostComplete=false;
            motherBreedingCostComplete=false;
            missing.push((entry.sowTag||"A breeding mother")+": enter the veterinary and breeding cost per mother per litter, or enter 0.");
          }else{
            const amount=unitCost*entry.sowCount;
            litterReproductiveCost+=amount;
            const id=String(entry.sowId||"");
            motherBreedingCostsById.set(id,(motherBreedingCostsById.get(id)||0)+amount);
          }
        });
        if(litterReproductiveCostComplete&&litterReproductiveCost>0){
          motherBreedingOperatingCost+=litterReproductiveCost;
          const costDate=gestationDays>0?addDays(group.date,-gestationDays):group.date;
          addMonthlySpend(costDate,"operatingCostUGX",litterReproductiveCost);
        }
        processCohort({
          id:cohortId,
          name:litterName,kind:"piglets",source:"Farm-produced litter",
          liveCount:group.totalPiglets,originalCount:group.totalPiglets,ageWeeks:0,
          forecastStartDate:group.date,purchaseCostUGX:0,
          mortalityPercent:group.mortalityPercent,sellingBasis:group.sellingBasis,
          sellingPrice:group.sellingPrice,saleWeightKg:group.saleWeightKg,
          targetWeeks:group.targetWeeks,
          feedFormulaSelections:group.offspringFormulaSelections||{},
          historicalCostUGX:0,historicalRevenueUGX:0,
          motherBatchId:group.sourceBatchId,
          motherSowId:sowIds.length===1?sowIds[0]:null,
          motherSowIds:sowIds,motherSowTags:sowTags,
          motherSowTag:sowTags.join(", "),litterDate:group.date
        });
      });
    if (cycleRate === null && eligibleMotherRecords.length) {
      missing.push("Select litters per sow per year before scheduling future farm-produced litters.");
    }

    // The full project continues until the last current or projected batch reaches target age.
    const finalCompletionCandidate=[latestHarvestDate,latestMotherFeedDate].filter(Boolean).sort().slice(-1)[0]||latestHarvestDate;
    const finalCompletionDate = parseDate(finalCompletionCandidate);
    const projectDurationDays = finalCompletionDate
      ? Math.max(horizonDays, (finalCompletionDate.getTime() - start.getTime()) / DAY_MS + 1)
      : horizonDays;
    const forecastDays = Math.ceil(projectDurationDays);
    const forecastEndDate = addDays(startDate, Math.max(0, forecastDays - 1));

    // Fixed breeding-stock groups retain their own daily intake. Reproductive mother
    // groups are costed below from each batch's changing phase, so headcounts cannot
    // be duplicated when a sow moves from open -> pregnant -> lactating -> dry.
    let breedingFeedKg = 0, breedingFeedCost = 0, breedingComplete = true;
    const breedingGroupSummaries = [];
    const lifecyclePhaseKeys = new Set(["gilts", "openSows", "pregnantSows", "lactatingSows", "drySows"]);
    const groupByKey = new Map(groups.map(group => [group.key, group]));
    for (const group of groups) {
      if (lifecyclePhaseKeys.has(group.key) && group.key !== "gilts" && eligibleMotherRecords.length) continue;
      const startCount = positiveInt(group.count);
      const additions = (Array.isArray(group.additions) ? group.additions : [])
        .filter(row => parseDate(String(row.date || "")) && String(row.date) >= startDate && String(row.date) <= horizonEndDate)
        .map(row => ({ date: String(row.date), count: positiveInt(row.count) }))
        .filter(row => row.count > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
      const hasAnimals = startCount > 0 || additions.length > 0;
      const intakeRaw = breedingIntake[group.key];
      const intakeKg = finite(intakeRaw) && Number(intakeRaw) > 0 ? Number(intakeRaw) : null;
      const formulaId = group.formulaId || selections["group:" + group.key] || "";
      const priced = selectedFormulaCost(formulaId, hasAnimals ? group.label : "");
      const dailyFeedKg = intakeKg === null ? null : startCount * intakeKg;
      const dailyFeedCostUGX = dailyFeedKg === null || priced.cost === null ? null : dailyFeedKg * priced.cost;
      let projectedFeedKg = hasAnimals && intakeKg === null ? null : 0;
      let projectedFeedCostUGX = hasAnimals && (intakeKg === null || priced.cost === null) ? null : 0;
      let liveCount = startCount, additionIndex = 0, animalDays = 0;
      let complete = !hasAnimals || (intakeKg !== null && priced.cost !== null);
      if (hasAnimals && intakeKg === null) {
        breedingComplete = false;
        missing.push(group.label + ": enter its daily feed intake per animal in the Project Calculator.");
      }
      if (hasAnimals && intakeKg !== null && priced.cost === null) breedingComplete = false;
      for (let day = 0; day < forecastDays; day++) {
        const date = addDays(startDate, day);
        while (additionIndex < additions.length && additions[additionIndex].date <= date) {
          liveCount += additions[additionIndex].count;
          additionIndex++;
        }
        const portion = Math.min(1, Math.max(0, projectDurationDays - day));
        if (!portion || liveCount <= 0) continue;
        animalDays += liveCount * portion;
        if (intakeKg === null) { complete = false; continue; }
        const feedForDay = liveCount * intakeKg * portion;
        addIngredientUsage(priced.formula, feedForDay, date);
        if (projectedFeedKg !== null) projectedFeedKg += feedForDay;
        breedingFeedKg += feedForDay;
        if (priced.cost === null) { complete = false; continue; }
        const costForDay = feedForDay * priced.cost;
        if (projectedFeedCostUGX !== null) projectedFeedCostUGX += costForDay;
        breedingFeedCost += costForDay;
        addMonthlySpend(date, "feedCostUGX", costForDay);
      }
      if (!complete) breedingComplete = false;
      breedingGroupSummaries.push({
        key: group.key, label: group.label, count: startCount, projectedAnimalCount: liveCount,
        intakeKgPerAnimalPerDay: intakeKg,
        dailyFeedKg: dailyFeedKg === null ? null : round(dailyFeedKg, 3),
        dailyFeedCostUGX: dailyFeedCostUGX === null ? null : round(dailyFeedCostUGX),
        formulaId: formulaId || "", formulaName: priced.formula?.name || "Formula not assigned",
        formulaCostPerKg: priced.cost,
        projectedFeedKg: projectedFeedKg === null ? null : round(projectedFeedKg, 3),
        projectedFeedCostUGX: projectedFeedCostUGX === null ? null : round(projectedFeedCostUGX),
        feedCostPerAnimalUGX: (liveCount || startCount) > 0 && projectedFeedCostUGX !== null ? round(projectedFeedCostUGX / (liveCount || startCount)) : null,
        complete
      });
    }

    const reproductivePhaseSummaries = new Map();
    if (eligibleMotherRecords.length) {
      for (const key of lifecyclePhaseKeys) {
        const group = groupByKey.get(key) || { key, label: key };
        const formulaId = group.formulaId || selections["group:" + key] || "";
        reproductivePhaseSummaries.set(key, {
          key, label: group.label || key, count: 0, maxCount: 0,
          dailyFeedKg: 0, dailyFeedCostUGX: 0, dailyComplete: true,
          projectedFeedKg: 0, projectedFeedCostUGX: 0,
          feedKgComplete: true, feedCostComplete: true,
          animalDays: 0, weightedIntakeKg: 0,
          formulaId: formulaId || "", formulaName: "Formula not assigned",
          formulaCostPerKg: null, formula: null,
          complete: true
        });
      }
    }

    function phaseOnDate(date, farrowDates, initialStatus, lactationDays) {
      let hasCompletedFarrowing = false;
      for (const farrowDate of farrowDates) {
        const gestationStart = gestationDays > 0 ? addDays(farrowDate, -gestationDays) : farrowDate;
        if (date >= farrowDate) {
          // The selected production period is the cut-off for new litters. If a
          // next gestation began before that cut-off but its farrowing falls after
          // it, budget gestation through the due date, then retain the mothers on
          // the dry/resting ration; do not create an unbudgeted litter after cutoff.
          if (farrowDate > horizonEndDate) {
            return { key: "drySows", dayIndex: null, afterProductionCutoff: true };
          }
          if (lactationDays === null) {
            return { key: "lactatingSows", dayIndex: dateDifference(farrowDate, date), durationUnknown: true };
          }
          const lactationEnd = addDays(farrowDate, lactationDays);
          if (date < lactationEnd) {
            return { key: "lactatingSows", dayIndex: dateDifference(farrowDate, date) };
          }
          hasCompletedFarrowing = true;
        }
        if (date >= gestationStart && date < farrowDate) {
          return { key: "pregnantSows", dayIndex: dateDifference(gestationStart, date) };
        }
      }
      if (hasCompletedFarrowing) return { key: "drySows", dayIndex: null };
      if (initialStatus === "dry") return { key: "drySows", dayIndex: null };
      if (initialStatus === "replacement_gilt") return { key: "gilts", dayIndex: null };
      if (["open", "served", "uncertain"].includes(initialStatus)) {
        return { key: "openSows", dayIndex: null };
      }
      return null;
    }

    const motherLifecycle = [];
    const motherFeedCostsById = new Map();
    const scheduleWarnings = [];
    const gestationExtension = gestationDays > 0 ? gestationDays : 0;
    const lifecycleThroughDate = dateAfter(forecastEndDate, gestationExtension);
    for (const mother of eligibleMotherRecords) {
      const id = String(mother.id || mother.tag || "");
      const status = motherStatus(mother);
      const count = motherCountOf(mother);
      const entryDate = String(mother.entryDate || startDate);
      const ageBaselineDate = entryDate > startDate ? entryDate : startDate;
      const enteredAgeWeeks = finite(mother.ageWeeks) && Number(mother.ageWeeks) >= 0 ? Number(mother.ageWeeks) : null;
      const rawFarrowDate = motherFarrowDate(mother);
      const hasFarrowDate = !!parseDate(rawFarrowDate);
      const lactationWeeks = finite(mother.lactationWeeks) && Number(mother.lactationWeeks) > 0 &&
        Number.isInteger(Number(mother.lactationWeeks)) ? Number(mother.lactationWeeks) : null;
      const lactationDays = lactationWeeks === null ? null : lactationWeeks * 7;
      const repeatWeeks = finite(mother.farrowingToNextServiceWeeks) ? Number(mother.farrowingToNextServiceWeeks) : null;
      const farrowDates = motherFarrowingDates(mother, lifecycleThroughDate);

      if ((status === "pregnant" || status === "lactating") && !hasFarrowDate) {
        breedingComplete = false;
      }
      if (farrowDates.length && lactationDays === null) {
        breedingComplete = false;
        missing.push((mother.tag || "A breeding mother batch") + ": enter the planned lactation duration in whole weeks, counted from farrowing.");
      }
      if(repeatWeeks!==null&&gestationDays>0){
        if(lactationWeeks!==null&&repeatWeeks<lactationWeeks){
          breedingComplete=false;
          missing.push((mother.tag||"A breeding mother batch")+": the farrowing-to-next-service interval ("+repeatWeeks+
            " weeks) is shorter than the planned lactation period ("+lactationWeeks+
            " weeks). Increase the interval or revise lactation duration.");
        }
        const intervalImpliedRate=365.25/(gestationDays+repeatWeeks*7);
        if(cycleRate!==null&&Math.abs(intervalImpliedRate-cycleRate)>0.25){
          scheduleWarnings.push((mother.tag||"A breeding mother batch")+": the "+repeatWeeks+
            "-week farrowing-to-next-service interval implies about "+intervalImpliedRate.toFixed(2)+
            " litters per sow per year, while the farm target is "+cycleRate.toFixed(2)+
            ". The dated schedule drives the batch count; review the difference from the annual target.");
        }
      }
      if ((status === "pregnant" || status === "lactating") && !gestationDays) {
        breedingComplete = false;
        missing.push("The Gestation Variables curve is not available. Enter the daily gestation intake values in Feed Management Variables.");
      }

      const getAgeAt = date => {
        if (enteredAgeWeeks === null) return null;
        const elapsed = dateDifference(ageBaselineDate, date);
        return elapsed === null ? null : round(enteredAgeWeeks + elapsed / 7, 2);
      };

      farrowDates.forEach((farrowDate, index) => {
        const isCurrentLactation = status === "lactating" && index === 0 && farrowDate <= startDate;
        if (farrowDate < startDate && !isCurrentLactation) return;
        if (farrowDate > horizonEndDate) return;
        const lactationEndDate = lactationDays === null ? "" : addDays(farrowDate, lactationDays);
        const nextFarrowCandidate = farrowDates[index + 1] || "";
        const nextGestationCandidate = nextFarrowCandidate && gestationDays
          ? addDays(nextFarrowCandidate, -gestationDays) : "";
        const nextGestationStart = nextGestationCandidate && nextGestationCandidate <= horizonEndDate
          ? nextGestationCandidate : "";
        const nextFarrowDate = nextGestationStart ? nextFarrowCandidate : "";
        const gestationStartDate = gestationDays > 0 ? addDays(farrowDate, -gestationDays) : "";
        const phaseAtProjectStart = entryDate > startDate
          ? "notArrived"
          : (phaseOnDate(startDate, farrowDates, status, lactationDays)?.key || "notScheduled");
        motherLifecycle.push({
          motherId: id, batchName: String(mother.tag || "Mother batch"), count,
          status, phaseAtProjectStart, farrowingDate: farrowDate, lactationWeeks,
          gestationStartDate: gestationStartDate || null,
          lactationEndDate: lactationEndDate || null,
          nextFarrowingDate: nextFarrowDate || null,
          nextGestationStart: nextGestationStart || null,
          motherAgeAtFarrowWeeks: getAgeAt(farrowDate),
          motherAgeAtWeaningWeeks: lactationEndDate ? getAgeAt(lactationEndDate) : null,
          motherAgeAtNextGestationWeeks: nextGestationStart ? getAgeAt(nextGestationStart) : null,
          motherAgeAtProjectEndWeeks: getAgeAt(forecastEndDate)
        });
      });

      if (!farrowDates.length && (status === "pregnant" || status === "lactating")) {
        missing.push((mother.tag || "A breeding mother batch") +
          (status === "lactating"
            ? ": its lactation feed cannot be timed until the last farrowing date is entered."
            : ": gestation feed cannot be timed until the expected farrowing date is entered."));
      }

      const phaseFarrowDates = farrowDates.filter(farrowDate => {
        if (farrowDate <= horizonEndDate) return true;
        if (!(gestationDays > 0)) return false;
        return addDays(farrowDate, -gestationDays) <= horizonEndDate;
      });
      const phasePricing = new Map();
      let motherFeedCostUGX = 0, motherFeedCostComplete = true;
      for (let day = 0; day < forecastDays; day++) {
        const date = addDays(startDate, day);
        if (date < entryDate || count <= 0) continue;
        const phase = phaseOnDate(date, phaseFarrowDates, status, lactationDays);
        if (!phase) {
          motherFeedCostComplete = false;
          breedingComplete = false;
          continue;
        }
        const summary = reproductivePhaseSummaries.get(phase.key);
        if (!summary) continue;
        const portion = Math.min(1, Math.max(0, projectDurationDays - day));
        if (!portion) continue;
        if (day === 0) summary.count += count;
        summary.maxCount = Math.max(summary.maxCount, count);
        summary.animalDays += count * portion;

        let intakeKg = null;
        if (phase.key === "pregnantSows") {
          const raw = gestationCurve[phase.dayIndex];
          intakeKg = finite(raw) && Number(raw) > 0 ? Number(raw) : null;
          if (intakeKg === null) {
            summary.feedKgComplete = false;
            summary.feedCostComplete = false;
            breedingComplete = false;
            missing.push((mother.tag || "Mother batch") + ": gestation intake is missing for day " +
              String((phase.dayIndex || 0) + 1) + " of the gestation Variables curve.");
          }
        } else if (phase.key === "lactatingSows") {
          const raw = lactationCurve[phase.dayIndex];
          intakeKg = finite(raw) && Number(raw) > 0 ? Number(raw) : null;
          if (intakeKg === null) {
            summary.feedKgComplete = false;
            summary.feedCostComplete = false;
            breedingComplete = false;
            missing.push((mother.tag || "Mother batch") + ": lactation intake is missing for day " +
              String((phase.dayIndex || 0) + 1) + ". The saved lactation curve contains " +
              String(lactationCurve.length) + " day(s); no value has been assumed beyond it.");
          }
          if (phase.durationUnknown) {
            summary.complete = false;
            motherFeedCostComplete = false;
            breedingComplete = false;
          }
        } else {
          const raw = breedingIntake[phase.key];
          intakeKg = finite(raw) && Number(raw) > 0 ? Number(raw) : null;
          if (intakeKg === null) {
            summary.feedKgComplete = false;
            summary.feedCostComplete = false;
            breedingComplete = false;
            missing.push((mother.tag || "Mother batch") + ": enter the daily " +
              (phase.key === "drySows" ? "dry / resting" : "open sow") +
              " intake per animal in the Project Calculator.");
          }
        }

        if (intakeKg === null) {
          motherFeedCostComplete = false;
          if (day === 0) summary.dailyComplete = false;
          continue;
        }
        const feedForDay = count * intakeKg * portion;
        if (day === 0) {
          summary.dailyFeedKg += count * intakeKg;
          summary.weightedIntakeKg += count * intakeKg;
        }
        summary.projectedFeedKg += feedForDay;
        breedingFeedKg += feedForDay;

        let priced = phasePricing.get(phase.key);
        if (!priced) {
          const group = groupByKey.get(phase.key) || { key: phase.key, label: summary.label };
          const motherFormulaSelections=mother.motherFormulaSelections||{};
          const motherFormulaId=motherFormulaSelections["group:"+phase.key]||motherFormulaSelections[phase.key]||"";
          const formulaId = motherFormulaId || group.formulaId || selections["group:" + phase.key] || "";
          priced = selectedFormulaCost(formulaId, summary.label);
          phasePricing.set(phase.key, priced);
          summary.formulaId = formulaId;
          summary.formulaName = priced.formula?.name || "Formula not assigned";
          summary.formulaCostPerKg = priced.cost;
          summary.formula = priced.formula;
        }
        addIngredientUsage(priced.formula, feedForDay, date);
        if (priced.cost === null) {
          motherFeedCostComplete = false;
          summary.feedCostComplete = false;
          summary.complete = false;
          breedingComplete = false;
          if (day === 0) summary.dailyComplete = false;
          continue;
        }
        const costForDay = feedForDay * priced.cost;
        if (day === 0) summary.dailyFeedCostUGX += count * intakeKg * priced.cost;
        summary.projectedFeedCostUGX += costForDay;
        breedingFeedCost += costForDay;
        motherFeedCostUGX += costForDay;
        addMonthlySpend(date, "feedCostUGX", costForDay);
      }
      motherFeedCostsById.set(id,{costUGX:motherFeedCostUGX,complete:motherFeedCostComplete});
    }

    for (const [key, summary] of reproductivePhaseSummaries) {
      const averageIntake = summary.animalDays > 0
        ? summary.projectedFeedKg / summary.animalDays : null;
      breedingGroupSummaries.push({
        key, label: summary.label, count: summary.count,
        projectedAnimalCount: summary.maxCount,
        intakeKgPerAnimalPerDay: averageIntake === null ? null : round(averageIntake, 3),
        dailyFeedKg: summary.dailyComplete ? round(summary.dailyFeedKg, 3) : null,
        dailyFeedCostUGX: summary.dailyComplete ? round(summary.dailyFeedCostUGX) : null,
        formulaId: summary.formulaId,
        formulaName: summary.formulaName,
        formulaCostPerKg: summary.formulaCostPerKg,
        projectedFeedKg: summary.feedKgComplete ? round(summary.projectedFeedKg, 3) : null,
        projectedFeedCostUGX: summary.feedCostComplete ? round(summary.projectedFeedCostUGX) : null,
        feedCostPerAnimalUGX: summary.maxCount > 0 && summary.feedCostComplete
          ? round(summary.projectedFeedCostUGX / summary.maxCount) : null,
        complete: summary.complete && summary.feedKgComplete && summary.feedCostComplete
      });
    }
    const reproductiveKeys=new Set(["openSows","pregnantSows","lactatingSows","drySows"]);
    const motherKeys=new Set([...reproductiveKeys,"gilts","unclassifiedSows"]);
    const eligibleStatuses=new Set(["open","served","uncertain","pregnant","lactating","dry","replacement_gilt"]);
    const projectMothers=Array.isArray(p.motherRecords)?p.motherRecords:[];
    const motherHeadcount=mother=>mother.count===undefined?1:positiveInt(mother.count);
    const motherRecordsAreBatches=projectMothers.length>0&&projectMothers.every(mother=>mother.count!==undefined);
    const datedMotherCount=projectMothers.filter(m=>eligibleStatuses.has(String(m.status||"").toLowerCase())&&m.includedInForecast!==false&&parseDate(String(m.entryDate||startDate))&&String(m.entryDate||startDate)<=horizonEndDate).reduce((sum,m)=>sum+motherHeadcount(m),0);
    const groupMotherCount=groups.reduce((sum,g)=>sum+(motherKeys.has(g.key)?positiveInt(g.count):0),0);
    const groupProductiveCount=groups.reduce((sum,g)=>sum+(reproductiveKeys.has(g.key)?positiveInt(g.count):0),0);
    const groupUnclassifiedCount=groups.reduce((sum,g)=>sum+(g.key==="unclassifiedSows"?positiveInt(g.count):0),0);
    const productiveSowCount=motherRecordsAreBatches?datedMotherCount:Math.max(datedMotherCount,groupProductiveCount);
    const totalMotherCount=motherRecordsAreBatches?datedMotherCount:Math.max(
      projectMothers.filter(m=>parseDate(String(m.entryDate||startDate))&&String(m.entryDate||startDate)<=horizonEndDate).reduce((sum,m)=>sum+motherHeadcount(m),0),
      groupMotherCount
    );
    const unclassifiedMotherCount=motherRecordsAreBatches
      ?projectMothers.filter(m=>String(m.status||"").toLowerCase()==="unclassified").reduce((sum,m)=>sum+motherHeadcount(m),0)
      :Math.max(projectMothers.filter(m=>String(m.status||"").toLowerCase()==="unclassified").reduce((sum,m)=>sum+motherHeadcount(m),0),groupUnclassifiedCount);
    const littersPerSowPerYear=cycleRate;
    const pigletsPerLitter=averagePiglets;
    let expectedLitters=littersPerSowPerYear===null?null:round(motherRecordsAreBatches
      ?projectMothers.filter(m=>eligibleStatuses.has(String(m.status||"").toLowerCase())&&m.includedInForecast!==false).reduce((sum,m)=>{
        const joined=String(m.entryDate||startDate),from=joined>startDate?joined:startDate;
        const days=parseDate(from)&&parseDate(horizonEndDate)?Math.max(0,(parseDate(horizonEndDate)-parseDate(from))/DAY_MS+1):0;
        return sum+motherHeadcount(m)*littersPerSowPerYear*days/365.25;
      },0)
      :productiveSowCount*littersPerSowPerYear*horizonDays/365.25,1);
    const expectedPigletsPerMotherPerYear = littersPerSowPerYear===null||pigletsPerLitter===null
      ? null : round(littersPerSowPerYear*pigletsPerLitter,1);
    const expectedPigletsPerMotherInPeriod = expectedPigletsPerMotherPerYear===null
      ? null : round(expectedPigletsPerMotherPerYear*horizonDays/365.25,1);
    const expectedLittersPerMotherInPeriod = littersPerSowPerYear===null
      ? null : round(littersPerSowPerYear*horizonDays/365.25,2);

    const eligibleMotherStatuses = new Set(["open","served","uncertain","pregnant","lactating","dry","replacement_gilt"]);
    const scheduledLitterSummary=new Map();
    projectedLitters.forEach(litter=>{
      (litter.entries||[]).forEach(entry=>{
        const key=String(entry.sowId||"");
        const row=scheduledLitterSummary.get(key)||{litters:0,piglets:0};
        row.litters++;
        row.piglets+=Number(entry.expectedPiglets||0);
        scheduledLitterSummary.set(key,row);
      });
    });
    const motherOutputs = motherRecords.map(mother => {
      const status = String(mother.status || "unclassified").toLowerCase();
      const included = eligibleMotherStatuses.has(status) && mother.includedInForecast !== false;
      const groupCount=motherHeadcount(mother);
      const sowLitterSize=finite(mother.expectedPigletsPerLitter)&&Number(mother.expectedPigletsPerLitter)>0
        ?Number(mother.expectedPigletsPerLitter):pigletsPerLitter;
      const pigletsPerYear = included && littersPerSowPerYear!==null && sowLitterSize!==null
        ? round(littersPerSowPerYear*sowLitterSize*groupCount,1) : null;
      const scheduled=scheduledLitterSummary.get(String(mother.id||""))||{litters:0,piglets:0};
      const firstScheduledDate=motherFarrowingDates(mother,horizonEndDate).find(date=>date>=startDate)||"";
      const hasIndividualDate=!!parseDate(firstScheduledDate);
      const joined=String(mother.entryDate||startDate),from=joined>startDate?joined:startDate;
      const days=parseDate(from)&&parseDate(horizonEndDate)?Math.max(0,(parseDate(horizonEndDate)-parseDate(from))/DAY_MS+1):0;
      const estimatedLitters=littersPerSowPerYear===null?null:round(littersPerSowPerYear*groupCount*days/365.25,1);
      const litterCount=hasIndividualDate?scheduled.litters*groupCount:estimatedLitters;
      const pigletCount=hasIndividualDate?scheduled.piglets:(pigletsPerYear===null?null:round(pigletsPerYear*days/365.25,1));
      const motherFeedCost=motherFeedCostsById.get(String(mother.id||""));
      return {
        id:String(mother.id||""), sourceFarmBatchId:String(mother.sourceFarmBatchId||""),
        tag:String(mother.tag||"Mother batch"),
        count:groupCount,batchName:String(mother.batchName||"Mother batch"), status,
        includedInForecast:included,
        motherFeedCostUGX:motherFeedCost?(motherFeedCost.complete?round(motherFeedCost.costUGX):null):(included?null:0),
        motherFeedCostComplete:motherFeedCost?motherFeedCost.complete:!included,
        motherBreedingCostUGX:motherBreedingCostsById.has(String(mother.id||""))?round(motherBreedingCostsById.get(String(mother.id||""))):0,
        motherBreedingCostComplete:motherBreedingCostComplete,
        nextFarrowingDate:firstScheduledDate||null,
        expectedLittersInPeriod:included?litterCount:null,
        expectedPigletsPerYear:pigletsPerYear,
        expectedPigletsInPeriod:included?pigletCount:null
      };
    });

    const expectedRegisteredPiglets=motherOutputs.reduce((sum,mother)=>sum+(mother.expectedPigletsInPeriod===null?0:mother.expectedPigletsInPeriod),0);
    const productiveMotherOutputs=motherOutputs.filter(mother=>mother.includedInForecast);
    const recordedProductiveHeadcount=productiveMotherOutputs.reduce((sum,mother)=>sum+mother.count,0);
    const allProductiveMothersRecorded=recordedProductiveHeadcount>=productiveSowCount;
    const allRecordedMotherSizesKnown=productiveMotherOutputs.every(mother=>mother.expectedPigletsPerYear!==null);
    const allProductiveMothersDated=productiveMotherOutputs.every(mother=>mother.nextFarrowingDate&&parseDate(mother.nextFarrowingDate));
    const completeDatedMotherSchedule=cycleRate!==null&&allProductiveMothersRecorded&&allRecordedMotherSizesKnown&&allProductiveMothersDated;
    if(completeDatedMotherSchedule)expectedLitters=round(motherOutputs.filter(mother=>mother.includedInForecast).reduce((sum,mother)=>sum+(mother.expectedLittersInPeriod||0),0),1);
    const expectedPiglets = completeDatedMotherSchedule ? round(projectedLitterPiglets,1) :
      (expectedLitters===null ? null :
        (allProductiveMothersRecorded&&allRecordedMotherSizesKnown?round(expectedRegisteredPiglets,1):
          (pigletsPerLitter!==null ? round(expectedLitters*pigletsPerLitter,1) : null)));



    const labourPlan = Array.isArray(p.labourPlan) ? p.labourPlan : [];
    let labourCost = 0, labourComplete = true;
    const fullProjectDays = projectDurationDays;
    const fullProjectEndDate = addDays(startDate, Math.max(0, Math.ceil(fullProjectDays) - 1));
    if (!labourPlan.length) {
      labourComplete = false;
      missing.push("Add a labour staffing period. Enter the workers and monthly pay needed, or enter 0 workers if the farm will use no paid labour.");
    } else {
      const coverage = labourPlan
        .filter(row => parseDate(String(row.startDate || "")) && parseDate(String(row.endDate || "")))
        .map(row => ({ start:String(row.startDate), end:String(row.endDate) }))
        .filter(row => row.end >= startDate && row.start <= fullProjectEndDate)
        .sort((a,b) => a.start.localeCompare(b.start));
      let coveredThrough = "";
      for (const interval of coverage) {
        const intervalStart = interval.start < startDate ? startDate : interval.start;
        if (!coveredThrough && intervalStart > startDate) {
          labourComplete = false;
          missing.push("Labour schedule has no staffing entry from " + startDate + " to " + addDays(intervalStart, -1) + ".");
        } else if (coveredThrough && intervalStart > addDays(coveredThrough, 1)) {
          labourComplete = false;
          missing.push("Labour schedule has a gap from " + addDays(coveredThrough, 1) + " to " + addDays(intervalStart, -1) + ".");
        }
        if (!coveredThrough || interval.end > coveredThrough) coveredThrough = interval.end;
      }
      if (!coveredThrough) {
        labourComplete = false;
        missing.push("Labour schedule does not cover the forecast period. Add staffing dates from the project start to final batch completion.");
      } else if (coveredThrough < fullProjectEndDate) {
        labourComplete = false;
        missing.push("Labour schedule ends before final batch completion. Add a staffing period through " + fullProjectEndDate + ".");
      }
      labourPlan.forEach((row,index) => {
        const label = String(row.name || ("Staffing period " + (index + 1)));
        const from = String(row.startDate || ""), to = String(row.endDate || "");
        const workers = finite(row.workers) ? Number(row.workers) : null;
        const monthlyPay = finite(row.monthlyPayPerWorkerUGX) ? Number(row.monthlyPayPerWorkerUGX) : null;
        if (!parseDate(from) || !parseDate(to) || to < from) {
          labourComplete = false;
          missing.push(label + ": enter a valid start and end date for this staffing period.");
          return;
        }
        if (workers === null || !Number.isInteger(workers) || workers < 0) {
          labourComplete = false;
          missing.push(label + ": enter a whole number of workers (use 0 where no paid staff are needed).");
          return;
        }
        if (workers === 0) return;
        if (monthlyPay === null || monthlyPay < 0) {
          labourComplete = false;
          missing.push(label + ": enter the monthly pay per worker.");
          return;
        }
        const first = from < startDate ? startDate : from;
        const last = to > fullProjectEndDate ? fullProjectEndDate : to;
        if (last < first) return;
        for (let date = first; date <= last; date = addDays(date, 1)) {
          const d = parseDate(date);
          const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
          const dailyCost = workers * monthlyPay / daysInMonth;
          labourCost += dailyCost;
          addMonthlySpend(date, "operatingCostUGX", dailyCost, "labourCostUGX");
        }
      });
    }
    const otherCosts = Array.isArray(p.otherCosts) ? p.otherCosts : [];
    let operatingCost = labourCost, operatingComplete = labourComplete;
    const fullProjectEnd=parseDate(fullProjectEndDate);
    const months=fullProjectEnd
      ?((fullProjectEnd.getUTCFullYear()-start.getUTCFullYear())*12+(fullProjectEnd.getUTCMonth()-start.getUTCMonth())+1)
      :Math.ceil(fullProjectDays/30.4375);
    for (const item of otherCosts) {
      const amount = item && finite(item.amount) ? Number(item.amount) : null;
      const label = String(item?.name || "Other operating cost");
      if (amount === null || amount < 0) {
        operatingComplete = false;
        missing.push(label + ": enter a valid cost amount.");
        continue;
      }
      if (item.frequency === "monthly") {
        operatingCost += amount * months;
        for (let i = 0; i < months; i++) {
          const date = addDays(startDate, Math.min(Math.round(i * 30.4375), Math.ceil(fullProjectDays) - 1));
          addMonthlySpend(date, "operatingCostUGX", amount);
        }
      } else {
        operatingCost += amount;
        addMonthlySpend(String(item.date || startDate), "operatingCostUGX", amount);
      }
    }
    const capitalCosts = Array.isArray(p.capitalCosts) ? p.capitalCosts : [];
    let capitalCost = 0, capitalComplete = true;
    for (const item of capitalCosts) {
      const amount = item && finite(item.amount) ? Number(item.amount) : null;
      if (amount === null || amount < 0) {
        capitalComplete = false;
        missing.push(String(item?.name || "Capital item") + ": enter a valid cost amount.");
        continue;
      }
      capitalCost += amount;
      addMonthlySpend(String(item.date || startDate), "capitalCostUGX", amount);
    }

    const knownFeedCost = knownGrowOutFeedCost + breedingFeedCost;
    const historicalFarmCostUGX = Math.max(0,number(p.historicalFarmCostUGX));
    const historicalFarmRevenueUGX = Math.max(0,number(p.historicalFarmRevenueUGX));
    const feedCostComplete = growOutFeedComplete && breedingComplete;
    const feedCost = feedCostComplete ? knownFeedCost : null;
    const totalKnownInvestment = knownFeedCost + plannedPurchaseCost + operatingCost + capitalCost + motherBreedingOperatingCost;
    const investmentComplete = entryComplete && feedCostComplete && currentBatchPurchaseCostsComplete && plannedPurchaseCostComplete && motherBreedingCostComplete && operatingComplete && capitalComplete;
    const totalInvestment = investmentComplete ? totalKnownInvestment : null;
    const periodSpend = investmentComplete ? Array.from(dailySpendMap.entries()).filter(([date])=>date<=horizonEndDate).reduce((sum,[,amount])=>sum+amount,0) : null;
    const cashAvailable = finite(settings.cashAvailableUGX) ? Number(settings.cashAvailableUGX) : null;
    const fundingGap = totalInvestment === null || cashAvailable === null ? null : Math.max(0, totalInvestment - cashAvailable);

    const unmatchedSales = (Array.isArray(p.salesPlan) ? p.salesPlan : []).filter(row =>
      !processedCohortIds.has(String(row.batchId || "")));
    unmatchedSales.forEach(row => {
      revenueComplete = false;
      missing.push((row.batchName || "A sales-plan row") + ": choose a current, planned or projected offspring batch that exists in this forecast.");
    });
    const revenue = revenueComplete && entryComplete ? totalRevenue : null;
    const totalProjectCost = totalInvestment===null ? null : historicalFarmCostUGX+totalInvestment;
    const totalProjectRevenue = revenue===null ? null : historicalFarmRevenueUGX+historicalBatchRevenueUGX+revenue;
    const profit = totalProjectRevenue!==null && totalProjectCost!==null ? totalProjectRevenue-totalProjectCost : null;

    const monthRows = Array.from(monthMap.values()).sort((a,b)=>a.month.localeCompare(b.month)).map(row => ({
      ...row,
      feedCostUGX: round(row.feedCostUGX),
      animalPurchaseUGX: round(row.animalPurchaseUGX),
      operatingCostUGX: round(row.operatingCostUGX),
      capitalCostUGX: round(row.capitalCostUGX),
      totalSpendUGX: round(row.totalSpendUGX),
      labourCostUGX: round(row.labourCostUGX),
      incomeUGX: round(row.incomeUGX),
      netCashflowUGX: round(row.incomeUGX - row.totalSpendUGX)
    }));
    const cashDates = Array.from(new Set([...dailySpendMap.keys(), ...dailyIncomeMap.keys()])).sort();
    let cumulativeCashflow = 0, peakWorkingCapitalRequirement = 0, peakWorkingCapitalDate = null;
    let firstExpenseDate = null, firstSalesDate = null;
    const openingNetPosition = historicalFarmRevenueUGX + historicalBatchRevenueUGX - historicalFarmCostUGX;
    let recoveryPosition = openingNetPosition;
    let costRecoveryDate = null;
    const costRecoveryStatus = openingNetPosition >= 0 ? "recovered-before-forecast" : "not-yet-recovered";
    cashDates.forEach(date => {
      const spend = dailySpendMap.get(date) || 0, income = dailyIncomeMap.get(date) || 0;
      if (spend > 0 && !firstExpenseDate) firstExpenseDate = date;
      if (income > 0 && !firstSalesDate) firstSalesDate = date;
      cumulativeCashflow += income - spend;
      recoveryPosition += income - spend;
      if (!costRecoveryDate && openingNetPosition < 0 && recoveryPosition >= 0) costRecoveryDate = date;
      if (-cumulativeCashflow > peakWorkingCapitalRequirement) {
        peakWorkingCapitalRequirement = -cumulativeCashflow;
        peakWorkingCapitalDate = date;
      }
    });
    const finalCostRecoveryStatus = openingNetPosition >= 0 ? costRecoveryStatus :
      (costRecoveryDate ? "recovered-during-forecast" : "not-recovered-within-project");
    const additionalWorkingCapital = cashAvailable === null
      ? null : Math.max(0, peakWorkingCapitalRequirement - cashAvailable);
    const breakEvenSalesUnits = !harvestCountComplete || saleBasisUsed.size > 1 ? null :
      (saleBasisUsed.has("per_kg") ? (projectedSaleUnits > 0 ? projectedSaleUnits : null) :
      (harvestPigs > 0 ? projectedSaleUnits : null));
    const breakEvenSalePrice = totalProjectCost !== null && breakEvenSalesUnits
      ? totalProjectCost / breakEvenSalesUnits : null;
    const returnOnInvestmentPercent = totalProjectCost !== null && totalProjectCost > 0 && profit !== null
      ? profit / totalProjectCost * 100 : null;
    const profitMarginPercent = totalProjectRevenue !== null && totalProjectRevenue > 0 && profit !== null
      ? profit / totalProjectRevenue * 100 : null;
    const ingredients = Array.from(ingredientTotals.values()).map(row => ({
      ingredientId: row.ingredientId, name: row.name, requiredKg: round(row.requiredKg, 3),
      weightedPrice: row.priceComplete ? round(row.weightedPrice, 2) : null,
      estimatedCostUGX: row.priceComplete ? round(row.knownCostUGX) : null
    })).sort((a, b) => (b.estimatedCostUGX||0) - (a.estimatedCostUGX||0));
    const monthlyIngredients = Array.from(ingredientMonthMap.values()).map(row => ({
      month: row.month, ingredientId: row.ingredientId, name: row.name, requiredKg: round(row.requiredKg, 3),
      weightedPrice: row.priceComplete ? round(row.weightedPrice, 2) : null,
      estimatedCostUGX: row.priceComplete ? round(row.knownCostUGX) : null
    })).sort((a,b) => a.month.localeCompare(b.month) || (b.estimatedCostUGX||0) - (a.estimatedCostUGX||0));

    return {
      startDate, horizonEndDate, horizonDays: round(horizonDays, 1),
      projectEndDate: latestHarvestDate > horizonEndDate ? latestHarvestDate : horizonEndDate,
      currentBatchCount: (p.currentBatches || []).length,
      plannedBatchCount,
      projectedLitterBatchCount,
      projectedLitterPiglets,
      mothersWithoutFarrowDate,
      mothersWithoutLitterSize,
      projectedLitters,
      motherLifecycle,
      projectedGrowOutBatchCount: (p.currentBatches || []).length + numberOfNewBatches,
      cohorts,
      productiveSowCount,
      totalMotherCount,
      unclassifiedMotherCount,
      littersPerSowPerYear,
      pigletsPerLitter,
      expectedLitters,
      expectedPigletsPerMotherPerYear,
      expectedPigletsPerMotherInPeriod,
      expectedPiglets,
      motherOutputs,
      breedingGroups: breedingGroupSummaries,
      breedingFeedKg: round(breedingFeedKg, 3),
      breedingFeedCostUGX: round(breedingFeedCost),
      motherBreedingOperatingCostUGX:round(motherBreedingOperatingCost),
      growOutFeedKg: round(knownGrowOutFeedKg, 3),
      totalKnownFeedKg: round(knownGrowOutFeedKg + breedingFeedKg, 3),
      feedCostUGX: feedCost === null ? null : round(feedCost),
      knownFeedCostUGX: round(knownFeedCost),
      plannedAnimalPurchaseCostUGX: plannedPurchaseCostComplete ? round(plannedPurchaseCost) : null,
      operatingCostUGX: operatingComplete && motherBreedingCostComplete ? round(operatingCost + motherBreedingOperatingCost) : null,
      capitalCostUGX: capitalComplete ? round(capitalCost) : null,
      totalInvestmentUGX: totalInvestment === null ? null : round(totalInvestment),
      knownInvestmentUGX: round(totalKnownInvestment),
      historicalFarmCostUGX: round(historicalFarmCostUGX),
      historicalFarmRevenueUGX: round(historicalFarmRevenueUGX),
      historicalBatchRevenueUGX: round(historicalBatchRevenueUGX),
      totalProjectCostUGX: totalProjectCost===null?null:round(totalProjectCost),
      totalProjectRevenueUGX: totalProjectRevenue===null?null:round(totalProjectRevenue),
      spendByPeriodEndUGX: periodSpend === null ? null : round(periodSpend),
      cashAvailableUGX: cashAvailable,
      additionalFundingRequiredUGX: fundingGap === null ? null : round(fundingGap),
      peakWorkingCapitalRequirementUGX: round(peakWorkingCapitalRequirement),
      peakWorkingCapitalDate,
      additionalWorkingCapitalRequiredUGX: additionalWorkingCapital === null ? null : round(additionalWorkingCapital),
      firstExpenseDate,
      firstSalesDate,
      costRecoveryDate,
      costRecoveryStatus: finalCostRecoveryStatus,
      breakEvenSalePriceUGX: breakEvenSalePrice === null ? null : round(breakEvenSalePrice, 2),
      breakEvenSalePriceUnit: saleBasisUsed.size > 1 ? "mixed sale bases" : (saleBasisUsed.has("per_kg") ? "per kg" : "per pig"),
      returnOnInvestmentPercent: returnOnInvestmentPercent === null ? null : round(returnOnInvestmentPercent, 2),
      profitMarginPercent: profitMarginPercent === null ? null : round(profitMarginPercent, 2),
      projectedHarvestPigs: harvestCountComplete ? harvestPigs : null,
      projectedRevenueUGX: revenue === null ? null : round(revenue),
      projectedProfitUGX: profit === null ? null : round(profit),
      ingredientRequirements: ingredients,
      monthlyIngredientUsage: monthlyIngredients,
      labourCostUGX: labourComplete ? round(labourCost) : null,
      knownLabourCostUGX: round(labourCost),
      cashflow: monthRows,
      missingInputs: Array.from(new Set(missing)),
      scheduleWarnings,
      costComplete: investmentComplete,
      revenueComplete: revenueComplete && revenue !== null,
      formulaSummaries: Array.from(formulas.values()).map(formula => ({
        id: formula.id, name: formula.name, ...formulaCost(formula, prices)
      }))
    };
  }

  window.FratelPiggeryProjectCalculatorEngine = Object.freeze({
    calculateProject, formulaCost, daysInPeriod, addDays
  });
})();
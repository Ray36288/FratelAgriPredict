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
    let weight = 0, cost = 0;
    const missing = [], ingredients = [];
    for (const item of formula.items) {
      const quantity = number(item.quantity ?? item.qty, NaN);
      const rawPrice = priceOverrides[formula.id + "::" + item.ingredientId];
      const price = rawPrice !== undefined ? rawPrice : (item.unitPrice ?? item.currentPrice);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        missing.push((item.name || "Ingredient") + " has no valid recipe quantity.");
        continue;
      }
      if (!finite(price) || Number(price) < 0) {
        missing.push((item.name || "Ingredient") + " has no valid price.");
        continue;
      }
      const lineCost = quantity * Number(price);
      weight += quantity;
      cost += lineCost;
      ingredients.push({
        ingredientId: String(item.ingredientId || item.id || item.name),
        name: String(item.name || "Ingredient"),
        quantityKg: quantity,
        unitPriceUGX: Number(price),
        lineCostUGX: lineCost,
        inclusionRate: 0
      });
    }
    if (weight > 0) ingredients.forEach(item => { item.inclusionRate = item.quantityKg / weight; });
    return {
      costPerKg: missing.length || weight <= 0 ? null : cost / weight,
      recipeWeightKg: weight,
      recipeCostUGX: missing.length || weight <= 0 ? null : cost,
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
    const mortalityProvided = finite(settings.mortalityPercent);
    const mortalityPct = mortalityProvided ? Number(settings.mortalityPercent) : 0;
    if (mortalityPct < 0 || mortalityPct > 100) throw new Error("Mortality must be between 0% and 100%.");

    const formulas = new Map((p.formulas || []).map(formula => [String(formula.id), formula]));
    const prices = p.priceOverrides || {};
    const selections = p.formulaSelections || {};
    const stages = Array.isArray(p.stages) ? p.stages : [];
    const intake = Array.isArray(p.growOutIntake) ? p.growOutIntake : [];
    const groups = Array.isArray(p.breedingGroups) ? p.breedingGroups : [];
    const breedingIntake = p.breedingDailyIntake || {};
    const monthMap = new Map();
    const monthCount = Math.ceil(horizonDays / 30.4375);
    const monthCursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    for (let i = 0; i < monthCount; i++) {
      const d = new Date(monthCursor);
      d.setUTCMonth(d.getUTCMonth() + i);
      const key = d.toISOString().slice(0, 7);
      monthMap.set(key, { month: key, feedCostUGX: 0, animalPurchaseUGX: 0, operatingCostUGX: 0, capitalCostUGX: 0, totalSpendUGX: 0 });
    }

    const missing = [];
    const ingredientTotals = new Map();
    const cohorts = [];
    let knownGrowOutFeedKg = 0, knownGrowOutFeedCost = 0, growOutFeedComplete = true;
    let plannedPurchaseCost = 0, plannedPurchaseCostComplete = true;
    let totalRevenue = 0, revenueComplete = finite(settings.sellingPrice) && Number(settings.sellingPrice) >= 0;
    let harvestPigs = 0, numberOfNewBatches = 0, latestHarvestDate = startDate;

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
          ingredientId: key, name: item.name, requiredKg: 0, estimatedCostUGX: 0,
          weightedPrice: item.unitPriceUGX
        };
        prior.requiredKg += required;
        prior.estimatedCostUGX += required * item.unitPriceUGX;
        prior.weightedPrice = item.unitPriceUGX;
        ingredientTotals.set(key, prior);
      });
    }
    function addMonthlySpend(date, field, amount) {
      if (!(amount > 0) || date < startDate || date > horizonEndDate) return;
      const row = monthMap.get(monthKey(date));
      if (row) {
        row[field] += amount;
        row.totalSpendUGX += amount;
      }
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
      if (!finite(cohort.ageWeeks) || Number(cohort.ageWeeks) < 0) {
        growOutFeedComplete = false;
        missing.push((cohort.name || "Current pig batch") + ": age is not recorded, so remaining feed cannot be forecast.");
        cohorts.push({ name: cohort.name, kind: cohort.kind, startingPigs: live, harvestPigs: null, requiredFeedKg: null, feedCostUGX: null, harvestDate: null, status: "Age missing" });
        return;
      }
      const ageWeeks = Number(cohort.ageWeeks);
      const daysToHarvest = Math.max(0, Math.ceil((targetWeeks - ageWeeks) * 7));
      const completionDate = addDays(startDate, daysToHarvest);
      const finalPigs = Math.max(0, Math.round(live * (1 - mortalityPct / 100)));
      let feedKgTotal = 0, costTotal = 0, complete = true;
      const dailyRows = [];
      const stageTotals = new Map();
      for (let day = 0; day < daysToHarvest; day++) {
        const week = Math.min(targetWeeks, Math.floor(ageWeeks + day / 7) + 1);
        const intakeRaw = intake[week - 1];
        const intakeKg = finite(intakeRaw) && Number(intakeRaw) > 0 ? Number(intakeRaw) : null;
        const stage = stageForWeek(week);
        const formulaId = stage ? (selections["stage:" + stage.id] ?? stage.formulaId) : "";
        const priced = selectedFormulaCost(formulaId, intakeKg === null ? "" : "Week " + week);
        const remainingShare = daysToHarvest <= 1 ? 0 : day / (daysToHarvest - 1);
        const livePigs = Math.max(0, Math.round(live - (live - finalPigs) * remainingShare));
        const feedKg = intakeKg === null ? null : intakeKg * livePigs;
        const dailyCost = feedKg === null || priced.cost === null ? null : feedKg * priced.cost;
        const date = addDays(startDate, day);
        if (feedKg === null) complete = false;
        else {
          feedKgTotal += feedKg;
          knownGrowOutFeedKg += feedKg;
        }
        if (dailyCost === null) complete = false;
        else {
          costTotal += dailyCost;
          knownGrowOutFeedCost += dailyCost;
          addIngredientUsage(priced.formula, feedKg, date);
          addMonthlySpend(date, "feedCostUGX", dailyCost);
        }
        recordStageBreakdown(stageTotals, stage, priced, week, feedKg, dailyCost);
        dailyRows.push({ date, week, livePigs, feedKg, dailyCost });
      }
      if (!mortalityProvided) {
        complete = false;
        missing.push((cohort.name || "Pig batch") + ": enter the expected mortality percentage; it is not assumed to be zero.");
      }
      if (!complete) {
        growOutFeedComplete = false;
        missing.push((cohort.name || "Pig batch") + ": one or more remaining intake or formula-price values are missing.");
      }
      const harvestDate = daysToHarvest ? completionDate : startDate;
      if (harvestDate > latestHarvestDate) latestHarvestDate = harvestDate;
      const saleCount = finalPigs;
      harvestPigs += saleCount;
      const saleWeight = number(settings.saleWeightKg);
      let revenue = null;
      if (revenueComplete) {
        revenue = settings.sellingBasis === "per_kg"
          ? (saleWeight > 0 ? saleCount * saleWeight * Number(settings.sellingPrice) : null)
          : saleCount * Number(settings.sellingPrice);
        if (revenue === null) revenueComplete = false;
        else totalRevenue += revenue;
      }
      cohorts.push({
        name: cohort.name || "Pig batch", kind: cohort.kind, startingPigs: live,
        harvestPigs: saleCount, requiredFeedKg: complete ? round(feedKgTotal, 3) : null,
        knownFeedKg: round(feedKgTotal, 3), feedCostUGX: complete ? round(costTotal, 2) : null,
        knownFeedCostUGX: round(costTotal, 2), harvestDate, projectedRevenueUGX: revenue,
        purchaseCostUGX: null,
        batchCostUGX: complete ? round(costTotal, 2) : null,
        unitFeedCostPerPigUGX: complete && saleCount > 0 ? round(costTotal / saleCount) : null,
        unitTotalCostPerPigUGX: complete && saleCount > 0 ? round(costTotal / saleCount) : null,
        feedBreakdown: serialiseStageBreakdown(stageTotals),
        status: complete ? "Feed cost calculated" : "Missing feed inputs",
        dailyRows
      });
    }

    // Current production batches: forecast only feed still to be consumed from today.
    (p.currentBatches || []).forEach(processCohort);

    // New batches are scheduled by the farmer. They are not inferred from sow productivity.
    const newBatchSize = positiveInt(settings.newPigsPerBatch);
    const intervalWeeks = number(settings.batchIntervalWeeks);
    const firstBatchDate = String(settings.firstBatchDate || startDate);
    const firstBatch = parseDate(firstBatchDate);
    if (newBatchSize > 0) {
      if (!firstBatch || firstBatchDate < startDate) throw new Error("The first new batch date must be on or after the project start date.");
      if (!Number.isInteger(intervalWeeks) || intervalWeeks < 1) throw new Error("Enter a batch interval of at least one whole week.");
      const intervalDays = intervalWeeks * 7;
      const firstOffset = Math.ceil((firstBatch.getTime() - start.getTime()) / DAY_MS);
      for (let offset = firstOffset; offset < horizonDays; offset += intervalDays) {
        const date = addDays(startDate, offset);
        numberOfNewBatches++;
        const acquisitionPrice = settings.purchasePricePerPig;
        let purchaseCost = null;
        if (finite(acquisitionPrice) && Number(acquisitionPrice) >= 0) {
          purchaseCost = newBatchSize * Number(acquisitionPrice);
          plannedPurchaseCost += purchaseCost;
          addMonthlySpend(date, "animalPurchaseUGX", purchaseCost);
        } else {
          plannedPurchaseCostComplete = false;
          missing.push("Enter the purchase price per pig for planned future batches.");
        }
        const cohort = {
          name: "Planned batch " + numberOfNewBatches,
          kind: "planned",
          liveCount: newBatchSize,
          ageWeeks: 0
        };
        const before = cohorts.length;
        // Run the cohort on its own placement date, without changing the current farm.
        const originalStart = startDate;
        const placementOffset = offset;
        const placementDate = date;
        const targetDays = targetWeeks * 7;
        const finalPigs = Math.max(0, Math.round(newBatchSize * (1 - mortalityPct / 100)));
        let feedKgTotal = 0, costTotal = 0, complete = true;
        const dailyRows = [];
        const stageTotals = new Map();
        for (let day = 0; day < targetDays; day++) {
          const week = Math.min(targetWeeks, Math.floor(day / 7) + 1);
          const intakeRaw = intake[week - 1];
          const intakeKg = finite(intakeRaw) && Number(intakeRaw) > 0 ? Number(intakeRaw) : null;
          const stage = stageForWeek(week);
          const formulaId = stage ? (selections["stage:" + stage.id] ?? stage.formulaId) : "";
          const priced = selectedFormulaCost(formulaId, intakeKg === null ? "" : "Week " + week);
          const share = targetDays <= 1 ? 0 : day / (targetDays - 1);
          const livePigs = Math.max(0, Math.round(newBatchSize - (newBatchSize - finalPigs) * share));
          const feedKg = intakeKg === null ? null : intakeKg * livePigs;
          const dailyCost = feedKg === null || priced.cost === null ? null : feedKg * priced.cost;
          const feedDate = addDays(placementDate, day);
          if (feedKg === null) complete = false;
          else {
            feedKgTotal += feedKg;
            knownGrowOutFeedKg += feedKg;
          }
          if (dailyCost === null) complete = false;
          else {
            costTotal += dailyCost;
            knownGrowOutFeedCost += dailyCost;
            addIngredientUsage(priced.formula, feedKg, feedDate);
            addMonthlySpend(feedDate, "feedCostUGX", dailyCost);
          }
          recordStageBreakdown(stageTotals, stage, priced, week, feedKg, dailyCost);
          dailyRows.push({ date: feedDate, week, livePigs, feedKg, dailyCost });
        }
        if (!mortalityProvided) {
          complete = false;
          missing.push("Planned batch " + numberOfNewBatches + ": enter the expected mortality percentage; it is not assumed to be zero.");
        }
        if (!complete) {
          growOutFeedComplete = false;
          missing.push("Planned batch " + numberOfNewBatches + ": one or more intake or formula-price values are missing.");
        }
        const harvestDate = addDays(placementDate, targetDays);
        if (harvestDate > latestHarvestDate) latestHarvestDate = harvestDate;
        harvestPigs += finalPigs;
        const saleWeight = number(settings.saleWeightKg);
        let revenue = null;
        if (revenueComplete) {
          revenue = settings.sellingBasis === "per_kg"
            ? (saleWeight > 0 ? finalPigs * saleWeight * Number(settings.sellingPrice) : null)
            : finalPigs * Number(settings.sellingPrice);
          if (revenue === null) revenueComplete = false;
          else totalRevenue += revenue;
        }
        cohorts.push({
          name: cohort.name, kind: "planned", startingPigs: newBatchSize,
          harvestPigs: finalPigs, requiredFeedKg: complete ? round(feedKgTotal, 3) : null,
          knownFeedKg: round(feedKgTotal, 3), feedCostUGX: complete ? round(costTotal, 2) : null,
          knownFeedCostUGX: round(costTotal, 2), harvestDate, projectedRevenueUGX: revenue,
          purchaseCostUGX: purchaseCost === null ? null : round(purchaseCost),
          batchCostUGX: complete && purchaseCost !== null ? round(costTotal + purchaseCost) : null,
          unitFeedCostPerPigUGX: complete && finalPigs > 0 ? round(costTotal / finalPigs) : null,
          unitTotalCostPerPigUGX: complete && purchaseCost !== null && finalPigs > 0 ? round((costTotal + purchaseCost) / finalPigs) : null,
          feedBreakdown: serialiseStageBreakdown(stageTotals),
          status: complete ? "Feed cost calculated" : "Missing feed inputs", dailyRows
        });
        void before; void originalStart; void placementOffset;
      }
    }

    // Breeding stock has its own calculator-only daily intake per animal and group-specific formula.
    // This prevents reproductive rations from being forced through the grow-out age/week curve.
    let breedingFeedKg = 0, breedingFeedCost = 0, breedingComplete = true;
    const breedingGroupSummaries = [];
    const forecastDays = Math.ceil(horizonDays);
    for (const group of groups) {
      const count = positiveInt(group.count);
      const intakeRaw = breedingIntake[group.key];
      const intakeKg = finite(intakeRaw) && Number(intakeRaw) > 0 ? Number(intakeRaw) : null;
      const formulaId = group.formulaId || selections["group:" + group.key] || "";
      const priced = selectedFormulaCost(formulaId, count > 0 && intakeKg !== null ? group.label : "");
      const dailyFeedKg = intakeKg === null ? null : count * intakeKg;
      const dailyFeedCostUGX = dailyFeedKg === null || priced.cost === null ? null : dailyFeedKg * priced.cost;
      const complete = count === 0 || (intakeKg !== null && priced.cost !== null);
      if (count > 0 && intakeKg === null) {
        breedingComplete = false;
        missing.push(group.label + ": enter its daily feed intake per animal in the Project Calculator.");
      }
      if (count > 0 && intakeKg !== null && priced.cost === null) breedingComplete = false;
      let projectedFeedKg = dailyFeedKg === null ? null : dailyFeedKg * horizonDays;
      let projectedFeedCostUGX = dailyFeedCostUGX === null ? null : dailyFeedCostUGX * horizonDays;
      if (count > 0 && dailyFeedKg !== null) breedingFeedKg += projectedFeedKg;
      if (count > 0 && dailyFeedCostUGX !== null) {
        breedingFeedCost += projectedFeedCostUGX;
        for (let day = 0; day < forecastDays; day++) {
          const portion = Math.min(1, Math.max(0, horizonDays - day));
          if (!portion) continue;
          const date = addDays(startDate, day);
          const feedForDay = dailyFeedKg * portion;
          const costForDay = dailyFeedCostUGX * portion;
          addMonthlySpend(date, "feedCostUGX", costForDay);
          addIngredientUsage(priced.formula, feedForDay, date);
        }
      }
      breedingGroupSummaries.push({
        key: group.key, label: group.label, count,
        intakeKgPerAnimalPerDay: intakeKg,
        dailyFeedKg: dailyFeedKg === null ? null : round(dailyFeedKg, 3),
        dailyFeedCostUGX: dailyFeedCostUGX === null ? null : round(dailyFeedCostUGX),
        formulaId: formulaId || "", formulaName: priced.formula?.name || "Formula not assigned",
        formulaCostPerKg: priced.cost,
        projectedFeedKg: projectedFeedKg === null ? null : round(projectedFeedKg, 3),
        projectedFeedCostUGX: projectedFeedCostUGX === null ? null : round(projectedFeedCostUGX),
        feedCostPerAnimalUGX: count > 0 && projectedFeedCostUGX !== null ? round(projectedFeedCostUGX / count) : null,
        complete
      });
    }

    const reproductiveKeys = new Set(["openSows", "pregnantSows", "lactatingSows", "drySows"]);
    const motherKeys = new Set([...reproductiveKeys, "unclassifiedSows"]);
    const productiveSowCount = groups.reduce((sum, group) =>
      sum + (reproductiveKeys.has(group.key) ? positiveInt(group.count) : 0), 0);
    const totalMotherCount = groups.reduce((sum, group) =>
      sum + (motherKeys.has(group.key) ? positiveInt(group.count) : 0), 0);
    const unclassifiedMotherCount = groups.reduce((sum, group) =>
      sum + (group.key === "unclassifiedSows" ? positiveInt(group.count) : 0), 0);
    const littersPerSowPerYear = [2.2, 2.3, 2.5].includes(Number(settings.littersPerSowPerYear))
      ? Number(settings.littersPerSowPerYear) : null;
    const pigletsPerLitter = finite(settings.pigletsPerLitter) && Number(settings.pigletsPerLitter) > 0
      ? Number(settings.pigletsPerLitter) : null;
    const expectedLitters = littersPerSowPerYear === null
      ? null
      : round(productiveSowCount * littersPerSowPerYear * horizonDays / 365.25, 1);
    const expectedPigletsPerMotherPerYear = littersPerSowPerYear === null || pigletsPerLitter === null
      ? null : round(littersPerSowPerYear * pigletsPerLitter, 1);
    const expectedPigletsPerMotherInPeriod = expectedPigletsPerMotherPerYear === null
      ? null : round(expectedPigletsPerMotherPerYear * horizonDays / 365.25, 1);
    const expectedPiglets = expectedLitters === null || pigletsPerLitter === null
      ? null : round(expectedLitters * pigletsPerLitter, 1);
    const eligibleMotherStatuses = new Set(["open", "served", "uncertain", "pregnant", "lactating", "dry"]);
    const expectedLittersPerMotherInPeriod = littersPerSowPerYear === null
      ? null : round(littersPerSowPerYear * horizonDays / 365.25, 2);
    const motherOutputs = (Array.isArray(p.motherRecords) ? p.motherRecords : []).map(mother => {
      const status = String(mother.status || "unclassified").toLowerCase();
      const included = eligibleMotherStatuses.has(status);
      const pigletsPerYear = included ? expectedPigletsPerMotherPerYear : null;
      const pigletsInPeriod = included ? expectedPigletsPerMotherInPeriod : null;
      return {
        id: String(mother.id || ""),
        tag: String(mother.tag || "Sow ID not recorded"),
        batchName: String(mother.batchName || "Mother batch"),
        status,
        includedInForecast: included,
        expectedLittersInPeriod: included ? expectedLittersPerMotherInPeriod : null,
        expectedPigletsPerYear: pigletsPerYear,
        expectedPigletsInPeriod: pigletsPerYear === null || pigletsPerLitter === null
          ? null : round(pigletsPerYear * horizonDays / 365.25, 1)
      };
    });

    const otherCosts = Array.isArray(p.otherCosts) ? p.otherCosts : [];
    let operatingCost = 0, operatingComplete = true;
    const months = Math.ceil(horizonDays / 30.4375);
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
          const date = addDays(startDate, Math.min(Math.round(i * 30.4375), Math.ceil(horizonDays) - 1));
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
    const feedCostComplete = growOutFeedComplete && breedingComplete;
    const feedCost = feedCostComplete ? knownFeedCost : null;
    const totalKnownInvestment = knownFeedCost + plannedPurchaseCost + operatingCost + capitalCost;
    const investmentComplete = feedCostComplete && plannedPurchaseCostComplete && operatingComplete && capitalComplete;
    const totalInvestment = investmentComplete ? totalKnownInvestment : null;
    const periodSpend = investmentComplete ? Array.from(monthMap.values()).reduce((sum, row) => sum + row.totalSpendUGX, 0) : null;
    const cashAvailable = finite(settings.cashAvailableUGX) ? Number(settings.cashAvailableUGX) : null;
    const fundingGap = totalInvestment === null || cashAvailable === null ? null : Math.max(0, totalInvestment - cashAvailable);

    if (settings.sellingBasis === "per_kg" && !(number(settings.saleWeightKg) > 0)) {
      revenueComplete = false;
      missing.push("Enter expected sale weight per pig to calculate sales by kilogram.");
    }
    const revenue = revenueComplete ? totalRevenue : null;
    const profit = revenue !== null && totalInvestment !== null ? revenue - totalInvestment : null;

    const monthRows = Array.from(monthMap.values()).map(row => ({
      ...row,
      feedCostUGX: round(row.feedCostUGX),
      animalPurchaseUGX: round(row.animalPurchaseUGX),
      operatingCostUGX: round(row.operatingCostUGX),
      capitalCostUGX: round(row.capitalCostUGX),
      totalSpendUGX: round(row.totalSpendUGX)
    }));
    const ingredients = Array.from(ingredientTotals.values()).map(row => ({
      ...row, requiredKg: round(row.requiredKg, 3), estimatedCostUGX: round(row.estimatedCostUGX)
    })).sort((a, b) => b.estimatedCostUGX - a.estimatedCostUGX);

    return {
      startDate, horizonEndDate, horizonDays: round(horizonDays, 1),
      projectEndDate: latestHarvestDate > horizonEndDate ? latestHarvestDate : horizonEndDate,
      currentBatchCount: (p.currentBatches || []).length,
      plannedBatchCount: numberOfNewBatches,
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
      growOutFeedKg: round(knownGrowOutFeedKg, 3),
      totalKnownFeedKg: round(knownGrowOutFeedKg + breedingFeedKg, 3),
      feedCostUGX: feedCost === null ? null : round(feedCost),
      knownFeedCostUGX: round(knownFeedCost),
      plannedAnimalPurchaseCostUGX: plannedPurchaseCostComplete ? round(plannedPurchaseCost) : null,
      operatingCostUGX: operatingComplete ? round(operatingCost) : null,
      capitalCostUGX: capitalComplete ? round(capitalCost) : null,
      totalInvestmentUGX: totalInvestment === null ? null : round(totalInvestment),
      knownInvestmentUGX: round(totalKnownInvestment),
      spendByPeriodEndUGX: periodSpend === null ? null : round(periodSpend),
      cashAvailableUGX: cashAvailable,
      additionalFundingRequiredUGX: fundingGap === null ? null : round(fundingGap),
      projectedHarvestPigs: harvestPigs,
      projectedRevenueUGX: revenue === null ? null : round(revenue),
      projectedProfitUGX: profit === null ? null : round(profit),
      ingredientRequirements: ingredients,
      cashflow: monthRows,
      missingInputs: Array.from(new Set(missing)),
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
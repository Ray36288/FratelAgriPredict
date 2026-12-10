/** Deterministic 24-month broiler investment and production planner.
 * All values are supplied by the farmer, except the daily intake curve imported
 * from Variables. The engine never reads operational farm/feed tables.
 */
export const STAGES = [
  { id: "brooding", name: "Brooding", start_day: 1, end_day: 7 },
  { id: "starter", name: "Starter", start_day: 8, end_day: 14 },
  { id: "grower", name: "Grower", start_day: 15, end_day: 21 },
  { id: "finisher", name: "Finisher", start_day: 22, end_day: 50 },
] as const;

const MAX_PLANNED_BATCHES = 240;
const MAX_PRODUCTION_DAYS = 50;
const MAX_PLANNING_MONTHS = 24;
type Dict = Record<string, any>;

export class PlanValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanValidationError";
  }
}

function numberValue(value: any, label: string, minimum = 0, integer = false): number {
  if (typeof value === "boolean" || value === null || value === undefined || value === "") {
    throw new PlanValidationError(label + " must be a number.");
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum) {
    throw new PlanValidationError(label + " must be at least " + minimum + ".");
  }
  if (integer && !Number.isInteger(parsed)) {
    throw new PlanValidationError(label + " must be a whole number.");
  }
  return parsed;
}

function parseDate(value: any, label: string): string {
  const text = String(value ?? "");
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) throw new PlanValidationError(label + " must be a valid YYYY-MM-DD date.");
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new PlanValidationError(label + " must be a valid YYYY-MM-DD date.");
  }
  return text;
}

function dateParts(value: string): [number, number, number] {
  return value.split("-").map(Number) as [number, number, number];
}

function formatDate(date: Date): string {
  return date.getUTCFullYear().toString().padStart(4, "0") + "-" +
    (date.getUTCMonth() + 1).toString().padStart(2, "0") + "-" +
    date.getUTCDate().toString().padStart(2, "0");
}

function addDays(value: string, days: number): string {
  const date = new Date(value + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + days);
  return formatDate(date);
}

function addMonths(value: string, months: number): string {
  const [year, month, day] = dateParts(value);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const targetYear = first.getUTCFullYear();
  const targetMonth = first.getUTCMonth();
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return formatDate(new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay))));
}

function monthStart(value: string): string {
  return value.slice(0, 7) + "-01";
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  const scaled = Math.abs(value) * factor;
  const lower = Math.floor(scaled);
  const fraction = scaled - lower;
  const rounded = Math.abs(fraction - 0.5) < 1e-9
    ? (lower % 2 === 0 ? lower : lower + 1)
    : Math.round(scaled);
  return Number((Math.sign(value) * rounded / factor).toFixed(digits));
}

export function normaliseStage(value: any): string {
  const text = String(value || "").trim().toLowerCase().replace(/[–—]/g, "-");
  const compact = text.replace(/[_-]/g, " ").split(/\s+/).filter(Boolean).join(" ");
  if (compact.startsWith("brooding") || compact.startsWith("broiler brooding") ||
      compact.startsWith("pre starter") || compact.startsWith("prestarter")) return "brooding";
  if (compact.startsWith("starter") || compact.startsWith("starting")) return "starter";
  if (compact.startsWith("grower") || compact.startsWith("growing")) return "grower";
  if (compact.startsWith("finisher") || compact.startsWith("finishing") ||
      compact.startsWith("finish")) return "finisher";
  return compact.replace(/ /g, "-");
}

function stageForAge(age: number): typeof STAGES[number] | null {
  return STAGES.find(stage => age >= stage.start_day && age <= stage.end_day) || null;
}

function prepareFormulas(rawFormulas: any): Map<string, Dict> {
  if (!Array.isArray(rawFormulas)) {
    throw new PlanValidationError("Add one farmer-created formula for every stage used by the selected harvest age.");
  }
  const prepared = new Map<string, Dict>();
  for (let index = 0; index < rawFormulas.length; index++) {
    const raw = rawFormulas[index];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new PlanValidationError("Formula " + (index + 1) + " must be an object.");
    }
    const stage = normaliseStage(raw.stage);
    if (!STAGES.some(item => item.id === stage)) {
      throw new PlanValidationError("Formula " + (index + 1) + " must be assigned to a valid feeding stage.");
    }
    if (prepared.has(stage)) {
      throw new PlanValidationError("Only one formula can be assigned to each stage.");
    }
    const formulaName = String(raw.name || "").trim();
    const items = raw.items;
    if (!formulaName || !Array.isArray(items) || !items.length) {
      throw new PlanValidationError("The " + stage + " formula needs a name and at least one ingredient.");
    }
    const cleanItems: Dict[] = [];
    const seen = new Set<string>();
    let recipeWeight = 0;
    let recipeCost = 0;
    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      const item = items[itemIndex];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new PlanValidationError("Ingredient " + (itemIndex + 1) + " in " + formulaName + " must be an object.");
      }
      const ingredientName = String(item.ingredient_name || item.name || "").trim();
      const ingredientId = String(item.ingredient_id || "").trim();
      if (!ingredientName || !ingredientId) {
        throw new PlanValidationError("Enter an ingredient name in " + formulaName + ".");
      }
      if (seen.has(ingredientId)) {
        throw new PlanValidationError(ingredientName + " appears more than once in " + formulaName + ".");
      }
      seen.add(ingredientId);
      const quantity = numberValue(item.quantity_kg, formulaName + ": recipe quantity for " + ingredientName, 0.000001);
      const unitPrice = numberValue(item.unit_price_ugx_per_kg,
        formulaName + ": price per kg for " + ingredientName, 0);
      cleanItems.push({
        ingredient_id: ingredientId,
        ingredient_name: ingredientName,
        recipe_quantity_kg: quantity,
        unit_price_ugx_per_kg: unitPrice,
        line_cost_ugx: roundTo(quantity * unitPrice, 2),
      });
      recipeWeight += quantity;
      recipeCost += quantity * unitPrice;
    }
    if (recipeWeight <= 0) {
      throw new PlanValidationError(formulaName + " must have a recipe weight greater than zero.");
    }
    prepared.set(stage, {
      formula_id: String(raw.formula_id || stage + "-scenario-formula"),
      name: formulaName,
      stage,
      recipe_weight_kg: roundTo(recipeWeight, 6),
      recipe_cost_ugx: roundTo(recipeCost, 2),
      cost_per_kg_ugx: roundTo(recipeCost / recipeWeight, 6),
      items: cleanItems,
    });
  }
  return prepared;
}

function scheduleBatches(config: Dict, horizonEnd: string): Dict[] {
  const start = parseDate(config.start_date, "start_date");
  const interval = numberValue(config.batch_interval_days, "automatic batch interval", 1, true);
  const harvestDays = numberValue(config.days_to_harvest, "days_to_harvest", 1, true);
  if (harvestDays > MAX_PRODUCTION_DAYS) {
    throw new PlanValidationError("A batch can have a maximum of 50 production days.");
  }
  const birds = numberValue(config.birds_per_batch, "birds_per_batch", 1, true);
  const rawHouses = config.houses;
  if (!Array.isArray(rawHouses) || !rawHouses.length) {
    throw new PlanValidationError("Add at least one poultry house, its capacity and cleaning time.");
  }
  const houses: Dict[] = [];
  for (let index = 0; index < rawHouses.length; index++) {
    const raw = rawHouses[index];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new PlanValidationError("House " + (index + 1) + " must be an object.");
    }
    const houseId = String(raw.house_id || raw.id || ("house-" + (index + 1)));
    const name = String(raw.name || houseId).trim();
    if (!name) throw new PlanValidationError("Enter a name for every poultry house.");
    const capacity = numberValue(raw.capacity_birds, name + " capacity", 1, true);
    const turnaround = numberValue(raw.turnaround_days, name + " cleaning / turnaround days", 0, true);
    if (capacity >= birds) {
      houses.push({
        house_id: houseId, house_name: name, capacity_birds: capacity,
        turnaround_days: turnaround, available_from: start,
      });
    }
  }
  if (!houses.length) {
    throw new PlanValidationError("No poultry house has enough capacity for the selected birds per batch.");
  }

  const scheduled: Dict[] = [];
  let requestedDate = start;
  for (let number = 1; number <= MAX_PLANNED_BATCHES; number++) {
    houses.sort((a, b) => {
      const aPlacement = a.available_from > requestedDate ? a.available_from : requestedDate;
      const bPlacement = b.available_from > requestedDate ? b.available_from : requestedDate;
      return aPlacement.localeCompare(bPlacement) || String(a.house_id).localeCompare(String(b.house_id));
    });
    const house = houses[0];
    const placement = requestedDate > house.available_from ? requestedDate : house.available_from;
    if (placement > horizonEnd) break;
    const harvest = addDays(placement, harvestDays - 1);
    scheduled.push({
      batch_number: number,
      batch_id: "planned-batch-" + String(number).padStart(3, "0"),
      house_id: house.house_id,
      house_name: house.house_name,
      placement_date: placement,
      harvest_date: harvest,
      days_to_harvest: harvestDays,
      birds_placed: birds,
      house_capacity_birds: house.capacity_birds,
      house_utilisation_percent: roundTo(birds / house.capacity_birds * 100, 2),
    });
    // House is unavailable on harvest day and through the full cleaning period.
    house.available_from = addDays(harvest, house.turnaround_days + 1);
    requestedDate = addDays(requestedDate, interval);
    if (number === MAX_PLANNED_BATCHES && requestedDate <= horizonEnd) {
      throw new PlanValidationError("The plan exceeds " + MAX_PLANNED_BATCHES + " scheduled batches.");
    }
  }
  return scheduled;
}

function calculateBatchFeed(batch: Dict, intakeCurve: any[], formulas: Map<string, Dict>, mortalityPct: number): Dict {
  const harvestDays = batch.days_to_harvest;
  const birds = batch.birds_placed;
  const missingIntake: number[] = [];
  const missingFormula: number[] = [];
  const dailyDetail: Dict[] = [];
  let totalFeed = 0;
  let totalFeedCost = 0;
  const ingredients = new Map<string, Dict>();
  const stageTotals: Dict = {};

  for (const stage of STAGES) {
    const formula = formulas.get(stage.id);
    stageTotals[stage.id] = {
      stage: stage.name,
      formula_name: formula?.name ?? null,
      formula_cost_per_kg_ugx: formula?.cost_per_kg_ugx ?? null,
      formula_recipe_weight_kg: formula?.recipe_weight_kg ?? null,
      days: 0,
      required_feed_kg: 0,
      feed_cost_ugx: 0,
      missing_intake_days: [],
    };
  }

  for (let age = 1; age <= harvestDays; age++) {
    const stage = stageForAge(age);
    if (!stage) continue;
    const formula = formulas.get(stage.id);
    const stageRow = stageTotals[stage.id];
    const intakeRaw = age <= intakeCurve.length ? intakeCurve[age - 1] : null;
    const intake = intakeRaw === null || intakeRaw === undefined || intakeRaw === ""
      ? null : numberValue(intakeRaw, "Daily intake for flock age " + age, 0.000001);
    const mortalityShare = harvestDays <= 1 ? 0 : (age - 1) / (harvestDays - 1);
    const liveBirds = Math.max(0, Math.round(birds * (1 - mortalityPct / 100 * mortalityShare)));
    const feedKg = intake === null ? null : roundTo(liveBirds * intake, 6);
    const dailyCost = feedKg === null || !formula ? null
      : roundTo(feedKg * formula.cost_per_kg_ugx, 2);
    const date = addDays(batch.placement_date, age - 1);

    dailyDetail.push({
      date,
      flock_age_day: age,
      stage: stage.name,
      formula_name: formula?.name ?? null,
      daily_intake_kg_per_bird: intake,
      equivalent_g_per_bird_day: intake === null ? null : roundTo(intake * 1000, 3),
      live_birds: liveBirds,
      daily_feed_for_live_flock_kg: feedKg,
      formula_cost_per_kg_ugx: formula?.cost_per_kg_ugx ?? null,
      cost_per_day_ugx: dailyCost,
    });

    if (intake === null) {
      missingIntake.push(age);
      stageRow.missing_intake_days.push(age);
      continue;
    }
    totalFeed += feedKg!;
    stageRow.days += 1;
    stageRow.required_feed_kg += feedKg!;
    if (!formula) {
      missingFormula.push(age);
      continue;
    }
    totalFeedCost += dailyCost!;
    stageRow.feed_cost_ugx += dailyCost!;

    for (const item of formula.items) {
      const amount = feedKg! * item.recipe_quantity_kg / formula.recipe_weight_kg;
      const lineCost = amount * item.unit_price_ugx_per_kg;
      if (!ingredients.has(item.ingredient_id)) {
        ingredients.set(item.ingredient_id, {
          ingredient_id: item.ingredient_id,
          ingredient_name: item.ingredient_name,
          required_kg: 0,
          ingredient_cost_ugx: 0,
        });
      }
      const line = ingredients.get(item.ingredient_id)!;
      line.required_kg += amount;
      line.ingredient_cost_ugx += lineCost;
    }
  }

  const intakeComplete = missingIntake.length === 0;
  const formulaComplete = missingFormula.length === 0;
  const ingredientRows = Array.from(ingredients.values()).map(line => ({
    ...line,
    required_kg: roundTo(line.required_kg, 6),
    ingredient_cost_ugx: roundTo(line.ingredient_cost_ugx, 2),
    weighted_average_price_ugx_per_kg: line.required_kg > 0
      ? roundTo(line.ingredient_cost_ugx / line.required_kg, 4) : null,
  }));
  for (const row of Object.values(stageTotals) as Dict[]) {
    row.required_feed_kg = row.missing_intake_days.length ? null : roundTo(row.required_feed_kg, 6);
    row.feed_cost_ugx = roundTo(row.feed_cost_ugx, 2);
  }

  return {
    feed_requirement_complete: intakeComplete,
    ingredient_requirement_complete: intakeComplete && formulaComplete,
    feed_cost_complete: intakeComplete && formulaComplete,
    feed_required_kg: intakeComplete ? roundTo(totalFeed, 6) : null,
    known_feed_kg: roundTo(totalFeed, 6),
    feed_cost_ugx: intakeComplete && formulaComplete ? roundTo(totalFeedCost, 2) : null,
    known_feed_cost_ugx: roundTo(totalFeedCost, 2),
    missing_intake_days: missingIntake,
    missing_formula_days: missingFormula,
    stage_requirements: Object.values(stageTotals),
    ingredients: ingredientRows,
    daily_detail: dailyDetail,
  };
}

export function generateProductionPlan(payload: Dict): Dict {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new PlanValidationError("The production plan request must be an object.");
  }
  const start = parseDate(payload.start_date, "start_date");
  const months = numberValue(payload.planning_months, "planning_months", 1, true);
  if (months > MAX_PLANNING_MONTHS) {
    throw new PlanValidationError("The planning period cannot exceed 24 months.");
  }
  const horizonEnd = addDays(addMonths(start, months), -1);
  const harvestDays = numberValue(payload.days_to_harvest, "days_to_harvest", 1, true);
  if (harvestDays > MAX_PRODUCTION_DAYS) {
    throw new PlanValidationError("A batch can have a maximum of 50 production days.");
  }
  const birds = numberValue(payload.birds_per_batch, "birds_per_batch", 1, true);
  const mortalityPct = numberValue(payload.expected_mortality_percent,
    "Expected mortality percentage", 0);
  if (mortalityPct > 100) {
    throw new PlanValidationError("Expected mortality cannot exceed 100%.");
  }
  const location = String(payload.project_location || "").trim();
  if (!location) throw new PlanValidationError("Enter the farm / production location for the investment report.");

  const formulas = prepareFormulas(payload.formulas ?? []);
  for (const stage of STAGES) {
    if (harvestDays >= stage.start_day && !formulas.has(stage.id)) {
      throw new PlanValidationError("Create and complete the " + stage.name + " formula. It is used before the selected harvest age.");
    }
  }

  const intakeCurve = payload.daily_intake_kg_per_bird;
  if (!Array.isArray(intakeCurve) || intakeCurve.length < harvestDays) {
    throw new PlanValidationError("Import daily feed intake from Variables through Day " + harvestDays + ".");
  }
  for (let index = 0; index < harvestDays; index++) {
    const value = intakeCurve[index];
    if (value === null || value === undefined || value === "") {
      throw new PlanValidationError("Daily feed intake is missing for flock Day " + (index + 1) + ". Complete it under Variables before calculating.");
    }
    numberValue(value, "Daily intake for flock age " + (index + 1), 0.000001);
  }

  const rawPrices = payload.ingredient_prices_ugx_per_kg || {};
  if (typeof rawPrices !== "object" || Array.isArray(rawPrices)) {
    throw new PlanValidationError("Ingredient prices must be included in each formula recipe.");
  }
  const interval = numberValue(payload.batch_interval_days, "automatic batch interval", 1, true);
  const batchesToPlan = scheduleBatches(payload, horizonEnd);

  const chickPrice = numberValue(payload.chick_price_per_bird_ugx, "Chick purchase price per bird", 0);
  const sale = payload.selling_price;
  if (!sale || typeof sale !== "object" || Array.isArray(sale)) {
    throw new PlanValidationError("Enter the expected selling price.");
  }
  const saleBasis = String(sale.basis || "");
  if (saleBasis !== "per_bird" && saleBasis !== "per_kg") {
    throw new PlanValidationError("Choose whether birds will be sold per bird or per kilogram.");
  }
  const saleAmount = numberValue(sale.amount_ugx, "Expected selling price", 0);
  const averageWeight = saleBasis === "per_kg"
    ? numberValue(sale.average_harvest_weight_kg, "Expected harvest weight", 0.001)
    : null;

  const rawOtherCosts = payload.other_costs_per_batch_ugx;
  if (!rawOtherCosts || typeof rawOtherCosts !== "object" || Array.isArray(rawOtherCosts)) {
    throw new PlanValidationError("Enter each other production cost per batch, using zero where it does not apply.");
  }
  const otherCosts: Dict = {};
  for (const [key, value] of Object.entries(rawOtherCosts)) {
    otherCosts[key] = numberValue(value, "Other production cost " + key, 0);
  }
  if (payload.non_feed_costs_complete !== true) {
    throw new PlanValidationError("Confirm that all other production expenses have been included before generating the investment report.");
  }
  const otherCostTotal = roundTo(Object.values(otherCosts).reduce((sum: number, value: any) => sum + value, 0), 2);

  const capitalInvestment = numberValue(payload.capital_investment_ugx,
    "One-time setup / capital investment", 0);
  const ownerContribution = numberValue(payload.owner_contribution_ugx ?? 0,
    "Owner contribution", 0);

  const batches: Dict[] = [];
  const globalIngredients = new Map<string, Dict>();
  const cashEvents = new Map<string, Dict>();
  const cashEvent = (month: string): Dict => {
    if (!cashEvents.has(month)) {
      cashEvents.set(month, {
        month,
        feed_cost_ugx: 0,
        chick_and_other_costs_ugx: 0,
        capital_investment_ugx: 0,
        owner_contribution_ugx: 0,
        sales_revenue_ugx: 0,
      });
    }
    return cashEvents.get(month)!;
  };

  let totalFeedRequired = 0;
  let totalFeedCost = 0;
  let totalChickCost = 0;
  let totalOtherCost = 0;
  let totalRevenue = 0;
  let totalBirdsSold = 0;

  for (const batch of batchesToPlan) {
    const feed = calculateBatchFeed(batch, intakeCurve, formulas, mortalityPct);
    const ingredientRows = feed.ingredients;
    ingredientRows.forEach((line: Dict) => {
      if (!globalIngredients.has(line.ingredient_id)) {
        globalIngredients.set(line.ingredient_id, {
          ingredient_id: line.ingredient_id,
          ingredient_name: line.ingredient_name,
          required_kg: 0,
          ingredient_cost_ugx: 0,
        });
      }
      const overall = globalIngredients.get(line.ingredient_id)!;
      overall.required_kg += line.required_kg;
      overall.ingredient_cost_ugx += line.ingredient_cost_ugx;
    });

    const feedKg = feed.feed_required_kg;
    const feedCost = feed.feed_cost_ugx;
    if (feedKg === null || feedCost === null) {
      throw new PlanValidationError("The first or a future batch has incomplete daily feed values or formula costs.");
    }
    totalFeedRequired += feedKg;
    totalFeedCost += feedCost;

    const chickCost = roundTo(batch.birds_placed * chickPrice, 2);
    const otherBatchCost = otherCostTotal;
    const operatingCost = roundTo(feedCost + chickCost + otherBatchCost, 2);
    const soldBirds = Math.max(0, Math.round(batch.birds_placed * (1 - mortalityPct / 100)));
    const saleQuantity = saleBasis === "per_kg" ? soldBirds * averageWeight! : soldBirds;
    const revenue = roundTo(saleQuantity * saleAmount, 2);
    const profit = roundTo(revenue - operatingCost, 2);

    feed.daily_detail.forEach((row: Dict) => {
      const event = cashEvent(String(row.date).slice(0, 7));
      event.feed_cost_ugx += row.cost_per_day_ugx || 0;
    });
    const placeEvent = cashEvent(batch.placement_date.slice(0, 7));
    placeEvent.chick_and_other_costs_ugx += chickCost + otherBatchCost;
    const harvestEvent = cashEvent(batch.harvest_date.slice(0, 7));
    harvestEvent.sales_revenue_ugx += revenue;

    totalChickCost += chickCost;
    totalOtherCost += otherBatchCost;
    totalRevenue += revenue;
    totalBirdsSold += soldBirds;

    batches.push({
      ...batch,
      feed,
      ingredient_requirements: ingredientRows,
      chick_purchase_cost_ugx: chickCost,
      other_production_costs_ugx: otherBatchCost,
      total_operating_cost_ugx: operatingCost,
      expected_birds_sold: soldBirds,
      sales_revenue_ugx: revenue,
      estimated_operating_profit_ugx: profit,
    });
  }

  const capexEvent = cashEvent(start.slice(0, 7));
  capexEvent.capital_investment_ugx += capitalInvestment;
  capexEvent.owner_contribution_ugx += ownerContribution;

  const ingredients = Array.from(globalIngredients.values()).map(line => ({
    ...line,
    required_kg: roundTo(line.required_kg, 6),
    ingredient_cost_ugx: roundTo(line.ingredient_cost_ugx, 2),
    weighted_average_price_ugx_per_kg: line.required_kg > 0
      ? roundTo(line.ingredient_cost_ugx / line.required_kg, 4) : null,
  })).sort((a, b) => String(a.ingredient_name).toLowerCase().localeCompare(String(b.ingredient_name).toLowerCase()));

  const totalOperatingCost = roundTo(totalFeedCost + totalChickCost + totalOtherCost, 2);
  const totalProjectOutlay = roundTo(totalOperatingCost + capitalInvestment, 2);
  const operatingProfit = roundTo(totalRevenue - totalOperatingCost, 2);
  const projectProfitAfterCapital = roundTo(totalRevenue - totalProjectOutlay, 2);

  const monthly: Dict[] = [];
  let cursor = monthStart(start);
  const lastHarvest = batches.reduce((latest, batch) =>
    batch.harvest_date > latest ? batch.harvest_date : latest, batches[0].harvest_date);
  const lastMonth = monthStart(lastHarvest);
  let cumulativeCash = 0;
  let peakFundingGap = 0;
  while (cursor <= lastMonth) {
    const key = cursor.slice(0, 7);
    const event = cashEvents.get(key) || {
      month: key, feed_cost_ugx: 0, chick_and_other_costs_ugx: 0,
      capital_investment_ugx: 0, owner_contribution_ugx: 0, sales_revenue_ugx: 0,
    };
    const totalOutflow = event.feed_cost_ugx + event.chick_and_other_costs_ugx + event.capital_investment_ugx;
    const net = event.sales_revenue_ugx + event.owner_contribution_ugx - totalOutflow;
    cumulativeCash += net;
    peakFundingGap = Math.max(peakFundingGap, -cumulativeCash);
    monthly.push({
      month: key,
      feed_cost_ugx: roundTo(event.feed_cost_ugx, 2),
      chick_and_other_costs_ugx: roundTo(event.chick_and_other_costs_ugx, 2),
      capital_investment_ugx: roundTo(event.capital_investment_ugx, 2),
      owner_contribution_ugx: roundTo(event.owner_contribution_ugx, 2),
      sales_revenue_ugx: roundTo(event.sales_revenue_ugx, 2),
      net_cash_flow_ugx: roundTo(net, 2),
      cumulative_cash_position_ugx: roundTo(cumulativeCash, 2),
      funding_gap_ugx: roundTo(Math.max(0, -cumulativeCash), 2),
    });
    cursor = addMonths(cursor, 1);
  }

  const maxMonthlyGap = monthly.reduce((max, row) => Math.max(max, row.funding_gap_ugx), 0);
  const warnings = [
    "Only the daily feed-intake curve was imported from Variables. All formulas, ingredient prices, house capacities, mortality and financial assumptions belong to this saved scenario.",
    "Expected mortality is spread evenly across the selected growing period to estimate daily live birds. Actual mortality is rarely perfectly even; replace this assumption with a day-specific survival schedule when reliable flock history is available.",
    "All planned batches are assumed to start with day-old chicks. The same daily intake curve, stage formulas, bird placement quantity, mortality rate and selling-price assumptions are reused for each future batch.",
    "Formula recipes are costed from entered ingredient weights and prices only. Protein, energy, amino-acid, mineral, vitamin and feed-quality adequacy are not yet validated; have each ration checked by a qualified poultry nutritionist or feed professional.",
    "No feed-wastage allowance is added. Calculated feed is the modelled flock requirement, not an additional purchasing buffer.",
    "Ingredient and selling prices are held constant over the planning horizon. Future price inflation, foreign-exchange changes and market-price movements are not predicted.",
    "The forecast assumes all expected sale birds can be sold at the entered price. Buyer demand, offtake agreements, grading losses and payment delays are not independently verified.",
    "New batches are placed automatically at the calculated interval and assigned to the earliest available suitable house. Harvest and cleaning days are blocked from reuse.",
    "The report includes batches placed within the planning window and follows each of them through harvest, even when the final harvest falls just beyond the 24-month placement window.",
    "Feed cash expenditure is allocated to the month in which the feed is consumed. Chicks and other batch expenses are allocated to placement month; sales are allocated to harvest month.",
    "The project return does not yet include bank interest, loan fees, taxes, depreciation or a lender's repayment schedule. The indicative funding requirement is a cash-flow estimate, not a loan approval amount.",
    "The farm location, house capacities, prices, setup costs and other financial inputs are supplied by the farmer and have not been independently verified.",
  ];
  if (capitalInvestment === 0) warnings.push("Capital investment is recorded as zero. Confirm whether buildings, equipment, land preparation, water, power and storage costs are already covered.");
  if (ownerContribution === 0) warnings.push("No owner contribution was entered; the estimated funding gap assumes the project is fully externally financed.");
  if (totalProjectOutlay > 0 && totalRevenue < totalProjectOutlay) {
    warnings.push("Projected sales do not fully recover total operating and capital outlay within the planned batches.");
  }

  return {
    plan_name: String(payload.plan_name || "Broiler investment plan"),
    project_location: location,
    currency: "UGX",
    planning_start_date: start,
    planning_months: months,
    placement_window_end_date: horizonEnd,
    last_scheduled_harvest_date: lastHarvest,
    batch_interval_days: interval,
    days_to_harvest: harvestDays,
    birds_per_batch: birds,
    scheduled_batch_count: batches.length,
    batches,
    first_batch_detail: batches[0]?.feed?.daily_detail || [],
    ingredient_procurement: ingredients,
    monthly_cash_flow: monthly,
    financial_summary: {
      total_birds_placed: batches.reduce((sum, batch) => sum + batch.birds_placed, 0),
      expected_birds_sold: totalBirdsSold,
      total_feed_required_kg: roundTo(totalFeedRequired, 6),
      total_feed_cost_ugx: roundTo(totalFeedCost, 2),
      total_ingredient_cost_ugx: roundTo(totalFeedCost, 2),
      total_chick_purchase_cost_ugx: roundTo(totalChickCost, 2),
      total_other_production_costs_ugx: roundTo(totalOtherCost, 2),
      total_operating_cost_ugx: totalOperatingCost,
      capital_investment_ugx: roundTo(capitalInvestment, 2),
      total_project_investment_ugx: totalProjectOutlay,
      owner_contribution_ugx: roundTo(ownerContribution, 2),
      indicative_financing_required_ugx: roundTo(maxMonthlyGap, 2),
      total_sales_revenue_ugx: roundTo(totalRevenue, 2),
      projected_operating_profit_ugx: operatingProfit,
      projected_project_surplus_after_capital_ugx: projectProfitAfterCapital,
      break_even_sale_price_per_bird_ugx: totalBirdsSold > 0
        ? roundTo(totalOperatingCost / totalBirdsSold, 2) : null,
      batches_complete: true,
      daily_intake_complete: true,
      formula_costs_complete: true,
      financial_assumptions_complete: true,
    },
    assumptions_and_warnings: warnings,
    model_version: 2,
  };
}

/** Deterministic production planning calculations for FratelAgriPredict.
 * TypeScript port of backend/app/production_planner.py.
 */
export const STAGES = [
  { id: "brooding", name: "Brooding", start_day: 1, end_day: 7 },
  { id: "starter", name: "Starter", start_day: 8, end_day: 14 },
  { id: "grower", name: "Grower", start_day: 15, end_day: 21 },
  { id: "finisher", name: "Finisher", start_day: 22, end_day: null },
] as const;
const MAX_PLANNED_BATCHES = 240;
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
  const [year, month, day] = value.split("-").map(Number);
  return [year, month, day];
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

function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / 86400000);
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  const scaled = Math.abs(value) * factor;
  const lower = Math.floor(scaled);
  const fraction = scaled - lower;
  let rounded: number;
  if (Math.abs(fraction - 0.5) < 1e-9) rounded = lower % 2 === 0 ? lower : lower + 1;
  else rounded = Math.round(scaled);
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
  return STAGES.find(stage => age >= stage.start_day &&
    (stage.end_day === null || age <= stage.end_day)) || null;
}

function prepareFormulas(formulas: any, priceOverrides: Dict): Map<string, Dict> {
  if (!Array.isArray(formulas)) {
    throw new PlanValidationError("formulas must be a list of saved formula selections.");
  }
  const prepared = new Map<string, Dict>();
  for (let index = 0; index < formulas.length; index++) {
    const raw = formulas[index];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new PlanValidationError("Formula " + (index + 1) + " must be an object.");
    }
    const stage = normaliseStage(raw.stage);
    if (!STAGES.some(item => item.id === stage)) {
      throw new PlanValidationError("Formula " + (index + 1) +
        " must be assigned to Brooding, Starter, Grower or Finisher.");
    }
    if (prepared.has(stage)) {
      throw new PlanValidationError("Only one formula can be selected for the " + stage + " stage in one plan.");
    }
    const formulaName = String(raw.name || raw.formula_name || "").trim();
    const formulaId = String(raw.formula_id || raw.id || "").trim();
    const items = raw.items;
    if (!formulaName || !Array.isArray(items) || !items.length) {
      throw new PlanValidationError("The " + stage + " formula needs a name and at least one ingredient.");
    }
    const cleanItems: Dict[] = [];
    const seen = new Set<string>();
    let recipeWeight = 0;
    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      const item = items[itemIndex];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new PlanValidationError("Ingredient " + (itemIndex + 1) + " in " + formulaName + " must be an object.");
      }
      const ingredientId = String(item.ingredient_id || item.ingredientId || "").trim();
      const ingredientName = String(item.ingredient_name || item.name || ingredientId).trim();
      if (!ingredientId) {
        throw new PlanValidationError("An ingredient in " + formulaName + " is missing its ingredient ID.");
      }
      if (seen.has(ingredientId)) {
        throw new PlanValidationError(ingredientName + " appears more than once in " + formulaName + ".");
      }
      seen.add(ingredientId);
      const quantity = numberValue(item.quantity_kg ?? item.quantity,
        formulaName + ": quantity for " + ingredientName, 0.000001);
      let priceValue = priceOverrides[ingredientId];
      if (priceValue === null || priceValue === undefined) {
        priceValue = item.unit_price_ugx_per_kg ?? item.unit_price;
      }
      const unitPrice = priceValue === null || priceValue === undefined || priceValue === ""
        ? null : numberValue(priceValue, "Price per kg for " + ingredientName, 0);
      cleanItems.push({
        ingredient_id: ingredientId,
        ingredient_name: ingredientName,
        recipe_quantity_kg: quantity,
        unit_price_ugx_per_kg: unitPrice,
      });
      recipeWeight += quantity;
    }
    if (recipeWeight <= 0) {
      throw new PlanValidationError(formulaName + " must have a recipe weight greater than zero.");
    }
    const priced = cleanItems.every(item => item.unit_price_ugx_per_kg !== null);
    prepared.set(stage, {
      formula_id: formulaId || null,
      name: formulaName,
      stage,
      recipe_weight_kg: recipeWeight,
      cost_per_kg_ugx: priced
        ? cleanItems.reduce((sum, item) => sum + item.recipe_quantity_kg * item.unit_price_ugx_per_kg, 0) / recipeWeight
        : null,
      items: cleanItems,
    });
  }
  return prepared;
}

function scheduleBatches(config: Dict, horizonEnd: string): Dict[] {
  const start = parseDate(config.start_date, "start_date");
  const interval = numberValue(config.batch_interval_days, "batch_interval_days", 1, true);
  const harvestDays = numberValue(config.days_to_harvest, "days_to_harvest", 1, true);
  const birds = numberValue(config.birds_per_batch, "birds_per_batch", 1, true);
  const rawHouses = config.houses;
  if (!Array.isArray(rawHouses) || !rawHouses.length) {
    throw new PlanValidationError("Add at least one poultry house with its capacity and turnaround days.");
  }
  const houses: Dict[] = [];
  for (let index = 0; index < rawHouses.length; index++) {
    const raw = rawHouses[index];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new PlanValidationError("House " + (index + 1) + " must be an object.");
    }
    const houseId = String(raw.house_id || raw.id || ("house-" + (index + 1)));
    const name = String(raw.name || houseId);
    const capacity = numberValue(raw.capacity_birds, name + " capacity", 1, true);
    const turnaround = numberValue(raw.turnaround_days ?? 0, name + " turnaround_days", 0, true);
    if (capacity >= birds) {
      houses.push({
        house_id: houseId, house_name: name, capacity_birds: capacity,
        turnaround_days: turnaround, available_from: start,
      });
    }
  }
  if (!houses.length) {
    throw new PlanValidationError("No poultry house has enough capacity for the selected number of birds.");
  }
  const scheduled: Dict[] = [];
  let requestedDate = start;
  for (let number = 1; number <= MAX_PLANNED_BATCHES; number++) {
    houses.sort((a, b) => {
      const aPlacement = a.available_from > requestedDate ? a.available_from : requestedDate;
      const bPlacement = b.available_from > requestedDate ? b.available_from : requestedDate;
      return aPlacement.localeCompare(bPlacement) ||
        a.available_from.localeCompare(b.available_from) ||
        String(a.house_id).localeCompare(String(b.house_id));
    });
    const house = houses[0];
    const placement = requestedDate > house.available_from ? requestedDate : house.available_from;
    if (placement > horizonEnd) break;
    const harvest = addDays(placement, harvestDays - 1);
    scheduled.push({
      batch_number: number, batch_id: "planned-batch-" + String(number).padStart(3, "0"),
      house_id: house.house_id, house_name: house.house_name,
      placement_date: placement, harvest_date: harvest,
      days_to_harvest: harvestDays, birds_placed: birds,
      house_capacity_birds: house.capacity_birds,
      house_utilisation_percent: roundTo(birds / house.capacity_birds * 100, 2),
    });
    house.available_from = addDays(harvest, house.turnaround_days + 1);
    requestedDate = addDays(placement, interval);
    if (number === MAX_PLANNED_BATCHES && requestedDate <= horizonEnd) {
      throw new PlanValidationError("The plan exceeds " + MAX_PLANNED_BATCHES + " batches.");
    }
  }
  return scheduled;
}

function calculateBatchFeed(batch: Dict, intakeCurve: any[], formulas: Map<string, Dict>): Dict {
  const harvestDays = batch.days_to_harvest, birds = batch.birds_placed;
  const missingIntake: number[] = [], missingFormula: number[] = [];
  let knownFeed = 0, knownFeedCost = 0;
  const ingredientTotals = new Map<string, Dict>();
  const stageTotals: Dict = {};
  for (const stage of STAGES) {
    const formula = formulas.get(stage.id);
    stageTotals[stage.id] = {
      stage: stage.name, formula_id: formula?.formula_id ?? null,
      formula_name: formula?.name ?? null, days: 0,
      known_feed_kg: 0, required_feed_kg: 0, missing_intake_days: [],
      formula_assigned: formulas.has(stage.id), known_feed_cost_ugx: 0,
      feed_cost_complete: true,
    };
  }
  const weekly = new Map<number, Dict>();
  const missingPrices = new Set<string>(), missingStages = new Set<string>();

  for (let age = 1; age <= harvestDays; age++) {
    const stage = stageForAge(age);
    if (!stage) continue;
    const stageRow = stageTotals[stage.id];
    const weekNum = Math.floor((age - 1) / 7) + 1;
    if (!weekly.has(weekNum)) weekly.set(weekNum, {
      week: weekNum, start_age_day: (weekNum - 1) * 7 + 1,
      end_age_day: Math.min(weekNum * 7, harvestDays),
      known_feed_kg: 0, missing_intake_days: [],
    });
    const weekRow = weekly.get(weekNum)!;
    const intake = age <= intakeCurve.length ? intakeCurve[age - 1] : null;
    if (intake === null || intake === undefined || intake === "") {
      missingIntake.push(age);
      stageRow.missing_intake_days.push(age);
      weekRow.missing_intake_days.push(age);
      continue;
    }
    const dailyFeed = birds * numberValue(intake, "Daily intake for bird age " + age, 0.0000001);
    knownFeed += dailyFeed;
    stageRow.days += 1;
    stageRow.known_feed_kg += dailyFeed;
    weekRow.known_feed_kg += dailyFeed;
    stageRow.required_feed_kg += dailyFeed;
    const formula = formulas.get(stage.id);
    if (!formula) {
      missingFormula.push(age);
      missingStages.add(stage.id);
      stageRow.formula_assigned = false;
      continue;
    }
    if (formula.cost_per_kg_ugx === null) {
      stageRow.feed_cost_complete = false;
    } else {
      const stageCost = dailyFeed * formula.cost_per_kg_ugx;
      stageRow.known_feed_cost_ugx += stageCost;
      knownFeedCost += stageCost;
    }
    for (const item of formula.items) {
      const ingredientId = item.ingredient_id;
      if (!ingredientTotals.has(ingredientId)) {
        ingredientTotals.set(ingredientId, {
          ingredient_id: ingredientId, ingredient_name: item.ingredient_name,
          required_kg: 0, unit_price_ugx_per_kg: item.unit_price_ugx_per_kg,
          estimated_consumption_cost_ugx: 0,
          price_complete: item.unit_price_ugx_per_kg !== null,
        });
      }
      const line = ingredientTotals.get(ingredientId)!;
      if (item.unit_price_ugx_per_kg !== null &&
        line.unit_price_ugx_per_kg !== item.unit_price_ugx_per_kg) {
        line.unit_price_ugx_per_kg = null;
      }
      const amount = dailyFeed * item.recipe_quantity_kg / formula.recipe_weight_kg;
      line.required_kg += amount;
      if (item.unit_price_ugx_per_kg === null) {
        line.price_complete = false;
        missingPrices.add(ingredientId);
      } else {
        line.estimated_consumption_cost_ugx += amount * item.unit_price_ugx_per_kg;
      }
    }
  }

  const intakeComplete = missingIntake.length === 0;
  const formulaComplete = missingFormula.length === 0;
  const ingredientRows = Array.from(ingredientTotals.values()).map(line => ({
    ...line,
    required_kg: roundTo(line.required_kg, 6),
    estimated_consumption_cost_ugx: line.price_complete
      ? roundTo(line.estimated_consumption_cost_ugx, 2) : null,
  }));
  for (const row of Object.values(stageTotals) as Dict[]) {
    row.known_feed_kg = roundTo(row.known_feed_kg, 6);
    row.required_feed_kg = row.missing_intake_days.length
      ? null : roundTo(row.required_feed_kg, 6);
    row.known_feed_cost_ugx = roundTo(row.known_feed_cost_ugx, 2);
    if (row.missing_intake_days.length) row.feed_cost_complete = false;
  }
  const weeklyRows = Array.from(weekly.values()).sort((a, b) => a.week - b.week);
  for (const row of weeklyRows) {
    row.known_feed_kg = roundTo(row.known_feed_kg, 6);
    row.missing_intake_days.sort((a: number, b: number) => a - b);
  }
  const costComplete = intakeComplete && formulaComplete && missingPrices.size === 0 &&
    Array.from({length: harvestDays}, (_, i) => i + 1).every(age => {
      const stage = stageForAge(age);
      return stage ? formulas.get(stage.id)?.cost_per_kg_ugx !== null &&
        formulas.get(stage.id)?.cost_per_kg_ugx !== undefined : false;
    });
  return {
    feed_requirement_complete: intakeComplete,
    ingredient_requirement_complete: intakeComplete && formulaComplete,
    feed_cost_complete: costComplete,
    feed_required_kg: intakeComplete ? roundTo(knownFeed, 6) : null,
    known_feed_kg: roundTo(knownFeed, 6),
    feed_cost_ugx: costComplete ? roundTo(knownFeedCost, 2) : null,
    known_feed_cost_ugx: roundTo(knownFeedCost, 2),
    missing_intake_days: missingIntake, missing_formula_days: missingFormula,
    missing_formula_stages: Array.from(missingStages).sort(),
    missing_ingredient_prices: Array.from(missingPrices).sort(),
    stage_requirements: Object.values(stageTotals),
    weekly_requirements: weeklyRows,
    ingredients: ingredientRows,
  };
}

export function generateProductionPlan(payload: Dict): Dict {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new PlanValidationError("The production plan request must be an object.");
  }
  const start = parseDate(payload.start_date, "start_date");
  const months = numberValue(payload.planning_months, "planning_months", 1, true);
  if (months > 120) throw new PlanValidationError("planning_months cannot exceed 120.");
  const horizonEnd = addDays(addMonths(start, months), -1);
  const rawPrices = payload.ingredient_prices_ugx_per_kg || {};
  if (typeof rawPrices !== "object" || Array.isArray(rawPrices)) {
    throw new PlanValidationError("ingredient_prices_ugx_per_kg must be an object keyed by ingredient ID.");
  }
  const priceOverrides: Dict = {};
  for (const [key, value] of Object.entries(rawPrices)) {
    if (value !== null && value !== "") priceOverrides[key] = numberValue(value, "Price for ingredient " + key, 0);
  }
  const formulas = prepareFormulas(payload.formulas ?? [], priceOverrides);
  const intakeCurve = payload.daily_intake_kg_per_bird;
  if (!Array.isArray(intakeCurve)) {
    throw new PlanValidationError("daily_intake_kg_per_bird must be a list of farmer-entered daily values.");
  }
  if (intakeCurve.length > 1000) {
    throw new PlanValidationError("The daily intake curve cannot exceed 1,000 days.");
  }
  for (let index = 0; index < intakeCurve.length; index++) {
    const value = intakeCurve[index];
    if (value !== null && value !== undefined && value !== "") {
      numberValue(value, "Daily intake for bird age " + (index + 1), 0.0000001);
    }
  }
  const batchesToPlan = scheduleBatches(payload, horizonEnd);
  if (!batchesToPlan.length) throw new PlanValidationError("No batches fit inside the selected planning period.");
  const rawStock = payload.opening_ingredient_stock_kg || {};
  if (typeof rawStock !== "object" || Array.isArray(rawStock)) {
    throw new PlanValidationError("opening_ingredient_stock_kg must be an object keyed by ingredient ID.");
  }
  const stockSupplied = Object.prototype.hasOwnProperty.call(payload, "opening_ingredient_stock_kg");
  const stockLeft: Dict = {};
  for (const [key, value] of Object.entries(rawStock)) {
    stockLeft[key] = numberValue(value, "Opening stock for " + key, 0);
  }

  const mortalityInput = payload.expected_mortality_percent;
  const mortalityPct = mortalityInput === null || mortalityInput === undefined || mortalityInput === ""
    ? null : numberValue(mortalityInput, "expected_mortality_percent", 0);
  if (mortalityPct !== null && mortalityPct > 100) {
    throw new PlanValidationError("expected_mortality_percent cannot exceed 100.");
  }
  const selling = payload.selling_price || {};
  if (typeof selling !== "object" || Array.isArray(selling)) {
    throw new PlanValidationError("selling_price must be an object.");
  }
  const saleBasis = selling.basis || null;
  let saleAmount: number | null = null, averageWeight: number | null = null;
  if (saleBasis) {
    if (saleBasis !== "per_bird" && saleBasis !== "per_kg") {
      throw new PlanValidationError("selling_price.basis must be per_bird or per_kg.");
    }
    saleAmount = numberValue(selling.amount_ugx, "Selling price amount", 0);
    if (saleBasis === "per_kg") {
      averageWeight = numberValue(selling.average_harvest_weight_kg, "average_harvest_weight_kg", 0.000001);
    }
  }
  const chickInput = payload.chick_price_per_bird_ugx;
  const chickPrice = chickInput === null || chickInput === undefined || chickInput === ""
    ? null : numberValue(chickInput, "chick_price_per_bird_ugx", 0);
  const otherInput = payload.other_costs_per_batch_ugx || {};
  if (typeof otherInput !== "object" || Array.isArray(otherInput)) {
    throw new PlanValidationError("other_costs_per_batch_ugx must be an object.");
  }
  const otherCosts: Dict = {};
  for (const [key, value] of Object.entries(otherInput)) {
    otherCosts[key] = numberValue(value, "Other production cost " + key, 0);
  }
  const otherCostsComplete = payload.non_feed_costs_complete === true;

  const batches: Dict[] = [], globalIngredients = new Map<string, Dict>();
  let allFeedCostsComplete = true, allNonFeedComplete = true, allSalesComplete = true;
  let knownFeedCost = 0, knownNonFeed = 0, knownRevenue = 0;
  const cashEvents = new Map<string, Dict>();
  const cashEvent = (month: string): Dict => {
    if (!cashEvents.has(month)) cashEvents.set(month, {
      month, known_ingredient_purchases_ugx: 0,
      known_other_production_costs_ugx: 0,
      known_sales_revenue_ugx: 0, incomplete_items: [],
    });
    return cashEvents.get(month)!;
  };

  for (const batch of batchesToPlan) {
    const feed = calculateBatchFeed(batch, intakeCurve, formulas);
    const batchLines: Dict[] = [];
    let purchaseCostKnown = 0, purchaseCostComplete = true;
    for (const line of feed.ingredients) {
      const ingredientId = line.ingredient_id;
      const stock = stockLeft[ingredientId] ?? 0;
      const stockUsed = Math.min(stock, line.required_kg);
      const purchaseQty = Math.max(0, line.required_kg - stockUsed);
      stockLeft[ingredientId] = Math.max(0, stock - stockUsed);
      const unitPrice = line.unit_price_ugx_per_kg;
      const purchaseCost = unitPrice === null ? null : roundTo(purchaseQty * unitPrice, 2);
      if (purchaseCost === null) purchaseCostComplete = false;
      else purchaseCostKnown += purchaseCost;
      batchLines.push({
        ...line,
        opening_stock_used_kg: roundTo(stockUsed, 6),
        purchase_kg: stockSupplied ? roundTo(purchaseQty, 6) : null,
        estimated_purchase_cost_ugx: stockSupplied ? purchaseCost : null,
      });
      if (!globalIngredients.has(ingredientId)) {
        globalIngredients.set(ingredientId, {
          ingredient_id: ingredientId, ingredient_name: line.ingredient_name,
          required_kg: 0,
          opening_stock_kg: stockSupplied
            ? numberValue(rawStock[ingredientId] ?? 0, "Opening stock for " + ingredientId, 0) : null,
          stock_used_kg: 0, purchase_kg: 0,
          estimated_consumption_cost_ugx: 0, estimated_purchase_cost_ugx: 0,
          price_complete: true,
        });
      }
      const total = globalIngredients.get(ingredientId)!;
      total.required_kg += line.required_kg;
      total.stock_used_kg += stockUsed;
      total.purchase_kg += purchaseQty;
      if (line.estimated_consumption_cost_ugx === null || purchaseCost === null) {
        total.price_complete = false;
      } else {
        total.estimated_consumption_cost_ugx += line.estimated_consumption_cost_ugx;
        total.estimated_purchase_cost_ugx += purchaseCost;
      }
    }
    const feedCost = feed.feed_cost_ugx;
    if (feedCost === null) allFeedCostsComplete = false;
    else knownFeedCost += feedCost;

    const chickCost = chickPrice !== null ? roundTo(batch.birds_placed * chickPrice, 2) : null;
    const otherBatchCost = roundTo(Object.values(otherCosts).reduce((sum: number, value: any) => sum + value, 0), 2);
    const knownBatchNonFeed = otherBatchCost + (chickCost ?? 0);
    knownNonFeed += knownBatchNonFeed;
    const nonFeedComplete = chickCost !== null && otherCostsComplete;
    if (!nonFeedComplete) allNonFeedComplete = false;

    let soldBirds: number | null = null, revenue: number | null = null;
    if (mortalityPct !== null && saleAmount !== null) {
      soldBirds = roundTo(batch.birds_placed * (1 - mortalityPct / 100), 2);
      const quantity = soldBirds * (saleBasis === "per_kg" ? (averageWeight ?? 0) : 1);
      revenue = roundTo(quantity * saleAmount, 2);
    } else allSalesComplete = false;
    if (revenue !== null) knownRevenue += revenue;

    const totalCost = feedCost !== null && nonFeedComplete
      ? roundTo(feedCost + knownBatchNonFeed, 2) : null;
    const profit = revenue !== null && totalCost !== null ? roundTo(revenue - totalCost, 2) : null;
    const batchResult = {
      ...batch, feed, ingredient_procurement: batchLines,
      feed_purchase_cost_ugx: stockSupplied && purchaseCostComplete ? roundTo(purchaseCostKnown, 2) : null,
      chick_purchase_cost_ugx: chickCost, other_production_costs_ugx: otherBatchCost,
      known_non_feed_costs_ugx: roundTo(knownBatchNonFeed, 2),
      non_feed_costs_complete: nonFeedComplete,
      expected_birds_sold: soldBirds, sales_revenue_ugx: revenue,
      total_production_cost_ugx: totalCost, estimated_profit_ugx: profit,
    };
    batches.push(batchResult);

    const placeMonth = batch.placement_date.slice(0, 7);
    const placeEvent = cashEvent(placeMonth);
    if (stockSupplied && batchResult.feed_purchase_cost_ugx !== null) {
      placeEvent.known_ingredient_purchases_ugx += batchResult.feed_purchase_cost_ugx;
    } else placeEvent.incomplete_items.push("Batch " + batch.batch_number + " ingredient purchasing");
    placeEvent.known_other_production_costs_ugx += knownBatchNonFeed;
    if (!nonFeedComplete) placeEvent.incomplete_items.push("Batch " + batch.batch_number + " non-feed costs");

    const harvestMonth = batch.harvest_date.slice(0, 7);
    const harvestEvent = cashEvent(harvestMonth);
    if (revenue !== null) harvestEvent.known_sales_revenue_ugx += revenue;
    else harvestEvent.incomplete_items.push("Batch " + batch.batch_number + " sales revenue");
  }

  const globalRows = Array.from(globalIngredients.values());
  for (const line of globalRows) {
    for (const key of ["required_kg", "stock_used_kg", "purchase_kg"]) line[key] = roundTo(line[key], 6);
    if (line.price_complete) {
      line.estimated_consumption_cost_ugx = roundTo(line.estimated_consumption_cost_ugx, 2);
      line.estimated_purchase_cost_ugx = stockSupplied ? roundTo(line.estimated_purchase_cost_ugx, 2) : null;
    } else {
      line.estimated_consumption_cost_ugx = null;
      line.estimated_purchase_cost_ugx = null;
    }
    if (!stockSupplied) line.purchase_kg = null;
    line.purchase_estimate_complete = stockSupplied && line.price_complete;
  }

  const knownFeedQty = batches.reduce((sum, batch) => sum + batch.feed.known_feed_kg, 0);
  const feedQtyComplete = batches.every(batch => batch.feed.feed_requirement_complete);
  const totalFeedQty = feedQtyComplete ? roundTo(knownFeedQty, 6) : null;
  const ingredientRequirementsComplete = batches.every(batch => batch.feed.ingredient_requirement_complete);
  const consumptionCostComplete = ingredientRequirementsComplete && globalRows.every(line => line.price_complete);
  const totalConsumptionCost = consumptionCostComplete
    ? roundTo(globalRows.reduce((sum, line) => sum + (line.estimated_consumption_cost_ugx ?? 0), 0), 2)
    : null;
  const purchaseComplete = stockSupplied && ingredientRequirementsComplete &&
    globalRows.every(line => line.purchase_estimate_complete);
  const totalPurchaseCost = purchaseComplete
    ? roundTo(globalRows.reduce((sum, line) => sum + (line.estimated_purchase_cost_ugx ?? 0), 0), 2)
    : null;
  const totalCost = totalConsumptionCost !== null && allNonFeedComplete
    ? roundTo(totalConsumptionCost + knownNonFeed, 2) : null;
  const salesTotal = allSalesComplete ? roundTo(knownRevenue, 2) : null;
  const profitTotal = salesTotal !== null && totalCost !== null ? roundTo(salesTotal - totalCost, 2) : null;
  const expectedSoldTotal = allSalesComplete
    ? roundTo(batches.reduce((sum, batch) => sum + (batch.expected_birds_sold ?? 0), 0), 2) : null;
  const breakEvenPerBird = totalCost !== null && expectedSoldTotal && expectedSoldTotal > 0
    ? roundTo(totalCost / expectedSoldTotal, 2) : null;
  let breakEvenPerKg: number | null = null;
  if (totalCost !== null && expectedSoldTotal && expectedSoldTotal > 0 &&
      saleBasis === "per_kg" && averageWeight) {
    breakEvenPerKg = roundTo(totalCost / (expectedSoldTotal * averageWeight), 2);
  }

  const monthly: Dict[] = [];
  let monthCursor = monthStart(start);
  const lastMonth = monthStart(batches.reduce((latest, batch) =>
    batch.harvest_date > latest ? batch.harvest_date : latest, batches[0].harvest_date));
  while (monthCursor <= lastMonth) {
    const key = monthCursor.slice(0, 7);
    const event = cashEvents.get(key) || {
      month: key, known_ingredient_purchases_ugx: 0,
      known_other_production_costs_ugx: 0, known_sales_revenue_ugx: 0,
      incomplete_items: [],
    };
    const outflow = event.known_ingredient_purchases_ugx + event.known_other_production_costs_ugx;
    monthly.push({
      month: key,
      known_ingredient_purchases_ugx: roundTo(event.known_ingredient_purchases_ugx, 2),
      known_other_production_costs_ugx: roundTo(event.known_other_production_costs_ugx, 2),
      known_sales_revenue_ugx: roundTo(event.known_sales_revenue_ugx, 2),
      known_net_cash_flow_ugx: roundTo(event.known_sales_revenue_ugx - outflow, 2),
      complete: event.incomplete_items.length === 0,
      incomplete_items: event.incomplete_items,
    });
    monthCursor = addMonths(monthCursor, 1);
  }

  const warnings = [
    "Daily feed intake uses only values supplied in daily_intake_kg_per_bird.",
    "Feed consumption uses the planned placed-bird count throughout the flock cycle; mortality timing is not assumed.",
    "Expected mortality affects estimated birds sold only, not daily feed consumption in this version.",
    "Ingredient prices are held constant over the plan unless updated in a later price scenario.",
    "All batches placed within the planning window are followed through their complete harvest date.",
  ];
  if (!stockSupplied) warnings.push("Opening ingredient stock was not supplied; exact purchase quantities and purchase spend are unavailable.");
  if (!allSalesComplete) warnings.push("Sales revenue is incomplete until expected mortality and a selling price are supplied.");
  if (!allNonFeedComplete) warnings.push("Net profit is incomplete until chick price and all relevant non-feed costs are entered and marked complete.");
  if (!feedQtyComplete) warnings.push("Total feed requirement is incomplete because daily intake values are missing.");
  if (!ingredientRequirementsComplete) warnings.push("Ingredient quantities and purchasing are incomplete because one or more feeding stages have no selected formula.");

  return {
    plan_name: String(payload.plan_name || "Production plan"), currency: "UGX",
    planning_start_date: start, planning_months: months,
    placement_window_end_date: horizonEnd,
    last_scheduled_harvest_date: batches.reduce((latest, batch) =>
      batch.harvest_date > latest ? batch.harvest_date : latest, batches[0].harvest_date),
    batch_interval_days: Number(payload.batch_interval_days),
    days_to_harvest: Number(payload.days_to_harvest),
    birds_per_batch: Number(payload.birds_per_batch),
    scheduled_batch_count: batches.length,
    batches,
    ingredient_procurement: globalRows.sort((a, b) =>
      String(a.ingredient_name).toLowerCase().localeCompare(String(b.ingredient_name).toLowerCase())),
    monthly_cash_flow: monthly,
    financial_summary: {
      total_feed_required_kg: totalFeedQty,
      known_feed_required_kg: roundTo(knownFeedQty, 6),
      total_feed_consumption_cost_ugx: totalConsumptionCost,
      known_feed_consumption_cost_ugx: roundTo(knownFeedCost, 2),
      total_ingredient_purchase_cost_ugx: totalPurchaseCost,
      total_non_feed_costs_ugx: allNonFeedComplete ? roundTo(knownNonFeed, 2) : null,
      total_production_cost_ugx: totalCost,
      total_sales_revenue_ugx: salesTotal,
      estimated_net_profit_ugx: profitTotal,
      expected_birds_sold: expectedSoldTotal,
      break_even_sale_price_per_bird_ugx: breakEvenPerBird,
      break_even_sale_price_per_kg_ugx: breakEvenPerKg,
      sales_complete: allSalesComplete,
      feed_requirement_complete: feedQtyComplete,
      ingredient_requirement_complete: ingredientRequirementsComplete,
      feed_cost_complete: allFeedCostsComplete && consumptionCostComplete,
      purchase_estimate_complete: purchaseComplete,
      non_feed_costs_complete: allNonFeedComplete,
      profit_complete: profitTotal !== null,
    },
    assumptions_and_warnings: warnings,
    model_version: 1,
  };
}

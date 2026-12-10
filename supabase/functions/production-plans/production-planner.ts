/** Deterministic multi-period broiler investment and production planner.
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
const MAX_PLANNING_MONTHS = 120;
const MAX_PLANNING_DAYS = 3650;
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

function scheduleBatches(config: Dict, horizonEnd: string, currentBatch?: Dict): { batches: Dict[]; next_placement_date: string | null } {
  const start = parseDate(config.start_date, "start_date");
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
        turnaround_days: turnaround, available_from: (() => {
          const activeHouseName = String(currentBatch?.house_name || "").trim().toLowerCase();
          const isOccupied = activeHouseName
            ? activeHouseName === name.toLowerCase()
            : index === 0;
          return isOccupied && currentBatch?.harvest_date
            ? addDays(String(currentBatch.harvest_date), turnaround + 1)
            : start;
        })(),
      });
    }
  }
  if (!houses.length) {
    throw new PlanValidationError("No poultry house has enough capacity for the selected birds per batch.");
  }

  const scheduled: Dict[] = [];
  let requestedDate = start;
  let nextPlacementDate: string | null = null;
  for (let number = 1; number <= MAX_PLANNED_BATCHES; number++) {
    houses.sort((a, b) => {
      const aPlacement = a.available_from > requestedDate ? a.available_from : requestedDate;
      const bPlacement = b.available_from > requestedDate ? b.available_from : requestedDate;
      return aPlacement.localeCompare(bPlacement) || String(a.house_id).localeCompare(String(b.house_id));
    });
    const house = houses[0];
    const placement = requestedDate > house.available_from ? requestedDate : house.available_from;
    if (placement > horizonEnd) {
      nextPlacementDate = placement;
      break;
    }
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
    // A house is unavailable on harvest day and through the full cleaning period.
    // Re-evaluate every house immediately so another ready house is not left idle.
    house.available_from = addDays(harvest, house.turnaround_days + 1);
    requestedDate = placement;
    if (number === MAX_PLANNED_BATCHES) {
      const nextAvailable = houses.reduce((earliest, candidate) => {
        const candidateDate = candidate.available_from > requestedDate
          ? candidate.available_from : requestedDate;
        return candidateDate < earliest ? candidateDate : earliest;
      }, "9999-12-31");
      if (nextAvailable <= horizonEnd) {
        throw new PlanValidationError("The plan exceeds " + MAX_PLANNED_BATCHES + " scheduled batches.");
      }
      nextPlacementDate = nextAvailable === "9999-12-31" ? null : nextAvailable;
    }
  }
  return { batches:scheduled, next_placement_date:nextPlacementDate };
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

function calculateRemainingCurrentBatchFeed(current: Dict, intakeCurve: any[], formulas: Map<string, Dict>, mortalityPct: number): Dict {
  const currentAge = current.current_age_at_start;
  const targetAge = current.target_age_days;
  const liveAtStart = current.live_birds_at_start;
  const remainingDays = Math.max(0, targetAge - currentAge);
  const dailyDetail: Dict[] = [];
  const stageTotals: Dict = {};
  const ingredients = new Map<string, Dict>();
  let totalFeed = 0;
  let totalCost = 0;
  for (const stage of STAGES) {
    const formula = formulas.get(stage.id);
    stageTotals[stage.id] = {
      stage: stage.name,
      formula_name: formula?.name ?? null,
      formula_cost_per_kg_ugx: formula?.cost_per_kg_ugx ?? null,
      formula_recipe_weight_kg: formula?.recipe_weight_kg ?? null,
      days: 0, required_feed_kg: 0, feed_cost_ugx: 0,
    };
  }
  for (let offset = 1; offset <= remainingDays; offset++) {
    const age = currentAge + offset;
    const stage = stageForAge(age);
    if (!stage) continue;
    const formula = formulas.get(stage.id);
    const intakeRaw = intakeCurve[age - 1];
    if (intakeRaw === null || intakeRaw === undefined || intakeRaw === "") {
      throw new PlanValidationError("Daily feed intake is missing for current batch Day " + age + ".");
    }
    const intake = numberValue(intakeRaw, "Daily intake for current batch Day " + age, 0.000001);
    const survivalShare = remainingDays <= 1 ? 0 : (offset - 1) / (remainingDays - 1);
    const liveBirds = Math.max(0, Math.round(liveAtStart * (1 - mortalityPct / 100 * survivalShare)));
    const feedKg = roundTo(liveBirds * intake, 6);
    const costPerKg = formula?.cost_per_kg_ugx ?? null;
    if (!formula) throw new PlanValidationError("A " + stage.name + " formula is required for current batch Day " + age + ".");
    const dailyCost = roundTo(feedKg * costPerKg, 2);
    const date = addDays(current.start_date, offset);
    dailyDetail.push({
      date, flock_age_day: age, stage: stage.name, formula_name: formula.name,
      daily_intake_kg_per_bird: intake,
      equivalent_g_per_bird_day: roundTo(intake * 1000, 3),
      live_birds: liveBirds,
      daily_feed_for_live_flock_kg: feedKg,
      formula_cost_per_kg_ugx: costPerKg,
      cost_per_day_ugx: dailyCost,
    });
    totalFeed += feedKg;
    totalCost += dailyCost;
    const stageRow = stageTotals[stage.id];
    stageRow.days += 1;
    stageRow.required_feed_kg += feedKg;
    stageRow.feed_cost_ugx += dailyCost;
    for (const item of formula.items) {
      const amount = feedKg * item.recipe_quantity_kg / formula.recipe_weight_kg;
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
  const ingredientRows = Array.from(ingredients.values()).map(line => ({
    ...line,
    required_kg: roundTo(line.required_kg, 6),
    ingredient_cost_ugx: roundTo(line.ingredient_cost_ugx, 2),
    weighted_average_price_ugx_per_kg: line.required_kg > 0
      ? roundTo(line.ingredient_cost_ugx / line.required_kg, 4) : null,
  }));
  const stages = Object.values(stageTotals).map((row: any) => ({
    ...row,
    required_feed_kg: roundTo(row.required_feed_kg, 6),
    feed_cost_ugx: roundTo(row.feed_cost_ugx, 2),
  }));
  return {
    feed_required_kg: roundTo(totalFeed, 6),
    feed_cost_ugx: roundTo(totalCost, 2),
    daily_detail: dailyDetail,
    ingredients: ingredientRows,
    stage_requirements: stages,
    remaining_days: remainingDays,
  };
}

export function generateProductionPlan(payload: Dict): Dict {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new PlanValidationError("The production plan request must be an object.");
  }
  const start = parseDate(payload.start_date, "start_date");
  const periodValue = numberValue(payload.planning_period_value, "Planning period", 1, true);
  const periodUnit = String(payload.planning_period_unit || "").toLowerCase();
  if (!["days", "months", "years"].includes(periodUnit)) {
    throw new PlanValidationError("Choose days, months or years for the planning period.");
  }
  if ((periodUnit === "days" && periodValue > MAX_PLANNING_DAYS) ||
      (periodUnit === "months" && periodValue > 120) ||
      (periodUnit === "years" && periodValue > 10)) {
    throw new PlanValidationError("The planning period cannot exceed 10 years (3,650 days).");
  }
  const horizonEnd = periodUnit === "days"
    ? addDays(start, periodValue - 1)
    : addDays(addMonths(start, periodValue * (periodUnit === "years" ? 12 : 1)), -1);
  const periodDays = Math.floor((new Date(horizonEnd + "T00:00:00.000Z").getTime() -
    new Date(start + "T00:00:00.000Z").getTime()) / 86400000) + 1;

  const harvestDays = numberValue(payload.days_to_harvest, "days_to_harvest", 1, true);
  if (harvestDays > MAX_PRODUCTION_DAYS) {
    throw new PlanValidationError("A future batch can have a maximum of 50 production days.");
  }
  const birds = numberValue(payload.birds_per_batch, "birds_per_batch", 1, true);
  const mortalityPct = numberValue(payload.expected_mortality_percent,
    "Expected mortality percentage", 0);
  if (mortalityPct > 100) throw new PlanValidationError("Expected mortality cannot exceed 100%.");
  const location = String(payload.project_location || "").trim();
  if (!location) throw new PlanValidationError("Enter the farm / production location for the investment report.");

  const rawCurrent = payload.current_batch;
  if (!rawCurrent || typeof rawCurrent !== "object" || Array.isArray(rawCurrent)) {
    throw new PlanValidationError("Select the current active farm batch to use as the forecast starting point.");
  }
  const currentName = String(rawCurrent.name || "").trim();
  if (!currentName) throw new PlanValidationError("The selected current batch has no name.");
  if (rawCurrent.age_confirmed !== true) {
    throw new PlanValidationError("Record the actual initial age at placement in Batch Information before forecasting the current flock.");
  }
  const currentAsOf = parseDate(rawCurrent.as_of_date, "Current batch snapshot date");
  const currentPlacement = rawCurrent.placement_date
    ? parseDate(rawCurrent.placement_date, "Current batch placement date")
    : "";
  const startOffset = Math.floor((new Date(start + "T00:00:00.000Z").getTime() -
    new Date(currentAsOf + "T00:00:00.000Z").getTime()) / 86400000);
  if (startOffset < 0) throw new PlanValidationError("The forecast start date cannot be earlier than the selected current batch snapshot date.");
  const currentAgeNow = numberValue(rawCurrent.current_age_days, "Current batch age", 1, true);
  const currentTargetAge = numberValue(rawCurrent.target_age_days, "Current batch target harvest age", 1, true);
  if (currentTargetAge > MAX_PRODUCTION_DAYS) throw new PlanValidationError("The current batch target harvest age exceeds the 50-day model limit.");
  if (currentAgeNow > currentTargetAge) {
    throw new PlanValidationError("The current batch is already older than its target harvest age. Update its harvest target or close the batch first.");
  }
  if (startOffset > currentTargetAge - currentAgeNow) {
    throw new PlanValidationError("The current flock is expected to reach harvest before the selected forecast start date. Record its sale/closure or move the forecast start date earlier.");
  }
  const liveNow = numberValue(rawCurrent.live_birds, "Current batch live birds", 0, true);
  const actualInitialBirds = numberValue(rawCurrent.initial_birds, "Current batch initial birds", 1, true);
  const actualMortalityBirds = numberValue(rawCurrent.mortality_birds ?? 0,
    "Current batch recorded deaths", 0, true);
  const currentHarvestDate = addDays(currentAsOf, currentTargetAge - currentAgeNow);
  const currentAgeAtStart = currentAgeNow + startOffset;
  const observedAgeDays = Math.max(1, currentAgeNow);
  const observedDeathsPerDay = actualMortalityBirds / observedAgeDays;
  const liveAtStart = Math.max(0, Math.round(liveNow - observedDeathsPerDay * startOffset));
  const currentRemainingDays = Math.max(0, currentTargetAge - currentAgeAtStart);
  const currentRemainingMortalityPct = liveAtStart > 0 && currentRemainingDays > 0
    ? Math.min(100, observedDeathsPerDay * currentRemainingDays / liveAtStart * 100)
    : 0;
  const adjustedCurrent = {
    id: String(rawCurrent.id || ""),
    name: currentName,
    as_of_date: currentAsOf,
    placement_date: currentPlacement || null,
    placement_date_recorded: Boolean(currentPlacement),
    age_confirmation_source: String(rawCurrent.age_confirmation_source || "batch-information"),
    current_age_days: currentAgeNow,
    current_age_at_start: Math.min(currentTargetAge, currentAgeAtStart),
    target_age_days: currentTargetAge,
    live_birds_at_start: liveAtStart,
    initial_birds: actualInitialBirds,
    actual_birds_sold: numberValue(rawCurrent.birds_sold ?? 0, "Current batch birds already sold", 0, true),
    actual_mortality_birds: actualMortalityBirds,
    projected_remaining_mortality_percent: roundTo(currentRemainingMortalityPct, 4),
    actual_chick_cost_ugx: numberValue(rawCurrent.actual_chick_cost_ugx ?? 0, "Current batch chick cost already spent", 0),
    actual_feed_cost_ugx: numberValue(rawCurrent.actual_feed_cost_ugx, "Current batch feed spend to date", 0),
    actual_feed_consumed_kg: numberValue(rawCurrent.actual_feed_consumed_kg ?? 0, "Current batch feed consumed to date", 0),
    actual_other_costs_ugx: numberValue(rawCurrent.actual_other_costs_ugx ?? 0, "Current batch other costs to date", 0),
    actual_sales_revenue_ugx: numberValue(rawCurrent.actual_sales_revenue_ugx ?? 0, "Current batch actual sales revenue", 0),
    remaining_other_costs_ugx: numberValue(rawCurrent.remaining_other_costs_ugx ?? 0, "Current batch remaining other costs", 0),
    house_name: String(rawCurrent.house_name || payload.current_batch_house_name || "").trim(),
    start_date: start,
    harvest_date: currentHarvestDate,
  };

  const formulas = prepareFormulas(payload.formulas ?? []);
  const intakeCurve = payload.daily_intake_kg_per_bird;
  if (!Array.isArray(intakeCurve) || intakeCurve.length < Math.max(harvestDays, currentTargetAge)) {
    throw new PlanValidationError("Enter daily intake values from Day 1 through Day " +
      Math.max(harvestDays, currentTargetAge) + ".");
  }
  for (let index = 0; index < Math.max(harvestDays, currentTargetAge); index++) {
    const value = intakeCurve[index];
    if (value === null || value === undefined || value === "") {
      throw new PlanValidationError("Daily feed intake is missing for flock Day " + (index + 1) + ".");
    }
    numberValue(value, "Daily intake for flock age " + (index + 1), 0.000001);
  }
  for (const stage of STAGES) {
    const currentUsesStage = currentTargetAge > currentAgeAtStart && stage.end_day >= currentAgeAtStart + 1 && stage.start_day <= currentTargetAge;
    const futureUsesStage = harvestDays >= stage.start_day;
    if ((currentUsesStage || futureUsesStage) && !formulas.has(stage.id)) {
      throw new PlanValidationError("Create and complete the " + stage.name + " formula. It is required by the current or next batches.");
    }
  }

  const houses = payload.houses;
  if (!Array.isArray(houses) || !houses.length) throw new PlanValidationError("Add at least one poultry house.");
  const currentHouseMatches = adjustedCurrent.house_name
    ? houses.some((house: Dict) => String(house.name || "").trim().toLowerCase() === adjustedCurrent.house_name.toLowerCase())
    : houses.length >= 1;
  if (!currentHouseMatches) {
    throw new PlanValidationError("Add the current flock's house to the poultry house list so the planner knows when it becomes available.");
  }
  const currentHouse = houses.find((house: Dict) =>
    String(house.name || "").trim().toLowerCase() === adjustedCurrent.house_name.toLowerCase());
  if (!currentHouse || Number(currentHouse.capacity_birds) < liveNow) {
    throw new PlanValidationError("The selected current flock's house capacity must be at least the number of live birds currently in that flock.");
  }
  const schedule = scheduleBatches(payload, horizonEnd, adjustedCurrent);
  const futureBatchesToPlan = schedule.batches;

  const sale = payload.selling_price;
  if (!sale || typeof sale !== "object" || Array.isArray(sale)) throw new PlanValidationError("Enter the expected selling price.");
  const saleBasis = String(sale.basis || "");
  if (saleBasis !== "per_bird" && saleBasis !== "per_kg") {
    throw new PlanValidationError("Choose whether birds will be sold per bird or per kilogram.");
  }
  const saleAmount = numberValue(sale.amount_ugx, "Expected selling price", 0);
  const averageWeight = saleBasis === "per_kg"
    ? numberValue(sale.average_harvest_weight_kg, "Expected harvest weight", 0.001)
    : null;
  const chickPrice = numberValue(payload.chick_price_per_bird_ugx, "Chick purchase price per bird", 0);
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
  const capitalInvestment = numberValue(payload.capital_investment_ugx, "One-time setup / capital investment", 0);
  const ownerContribution = numberValue(payload.owner_contribution_ugx ?? 0, "Owner contribution", 0);

  const currentFeed = calculateRemainingCurrentBatchFeed(
    adjustedCurrent, intakeCurve, formulas, currentRemainingMortalityPct);
  const currentRemainingDaysAtStart = Math.max(0, currentTargetAge - currentAgeAtStart);
  const currentRemainingBirdsToSell = Math.max(0, Math.round(liveAtStart *
    (currentRemainingDaysAtStart > 0 ? 1 - currentRemainingMortalityPct / 100 : 1)));
  const currentRemainingSaleQuantity = saleBasis === "per_kg"
    ? currentRemainingBirdsToSell * averageWeight! : currentRemainingBirdsToSell;
  const currentRemainingRevenue = roundTo(currentRemainingSaleQuantity * saleAmount, 2);
  const currentProjectedRevenue = roundTo(adjustedCurrent.actual_sales_revenue_ugx + currentRemainingRevenue, 2);
  const currentActualSpend = roundTo(
    adjustedCurrent.actual_chick_cost_ugx + adjustedCurrent.actual_feed_cost_ugx + adjustedCurrent.actual_other_costs_ugx, 2);
  const currentRemainingCost = roundTo(currentFeed.feed_cost_ugx + adjustedCurrent.remaining_other_costs_ugx, 2);
  const currentProjectedCost = roundTo(currentActualSpend + currentRemainingCost, 2);
  const currentProjectedProfit = roundTo(currentProjectedRevenue - currentProjectedCost, 2);
  const currentRemainingHarvestDate = adjustedCurrent.harvest_date;

  const batches: Dict[] = [];
  const globalIngredients = new Map<string, Dict>();
  const cashEvents = new Map<string, Dict>();
  const cashEvent = (month: string): Dict => {
    if (!cashEvents.has(month)) {
      cashEvents.set(month, {
        month, feed_cost_ugx: 0, chick_and_other_costs_ugx: 0,
        capital_investment_ugx: 0, owner_contribution_ugx: 0, sales_revenue_ugx: 0,
      });
    }
    return cashEvents.get(month)!;
  };
  const mergeIngredients = (rows: Dict[]) => rows.forEach(line => {
    if (!globalIngredients.has(line.ingredient_id)) {
      globalIngredients.set(line.ingredient_id, {
        ingredient_id: line.ingredient_id, ingredient_name: line.ingredient_name,
        required_kg: 0, ingredient_cost_ugx: 0,
      });
    }
    const overall = globalIngredients.get(line.ingredient_id)!;
    overall.required_kg += line.required_kg;
    overall.ingredient_cost_ugx += line.ingredient_cost_ugx;
  });
  mergeIngredients(currentFeed.ingredients);
  futureBatchesToPlan.forEach(batch => {
    const feed = calculateBatchFeed(batch, intakeCurve, formulas, mortalityPct);
    if (feed.feed_required_kg === null || feed.feed_cost_ugx === null) {
      throw new PlanValidationError("A future batch has incomplete daily feed or formula-cost information.");
    }
    mergeIngredients(feed.ingredients);
    const chickCost = roundTo(batch.birds_placed * chickPrice, 2);
    const operatingCost = roundTo(feed.feed_cost_ugx + chickCost + otherCostTotal, 2);
    const soldBirds = Math.max(0, Math.round(batch.birds_placed * (1 - mortalityPct / 100)));
    const saleQuantity = saleBasis === "per_kg" ? soldBirds * averageWeight! : soldBirds;
    const revenue = roundTo(saleQuantity * saleAmount, 2);
    const profit = roundTo(revenue - operatingCost, 2);
    feed.daily_detail.forEach((row: Dict) => {
      const event = cashEvent(String(row.date).slice(0, 7));
      event.feed_cost_ugx += row.cost_per_day_ugx || 0;
    });
    const placeEvent = cashEvent(batch.placement_date.slice(0, 7));
    placeEvent.chick_and_other_costs_ugx += chickCost + otherCostTotal;
    const harvestEvent = cashEvent(batch.harvest_date.slice(0, 7));
    harvestEvent.sales_revenue_ugx += revenue;
    batches.push({
      ...batch, feed, chick_purchase_cost_ugx: chickCost,
      other_production_costs_ugx: otherCostTotal,
      total_operating_cost_ugx: operatingCost,
      expected_birds_sold: soldBirds,
      sales_revenue_ugx: revenue,
      estimated_operating_profit_ugx: profit,
    });
  });

  // Record the current flock's future feed spend in the cash-flow forecast.
  currentFeed.daily_detail.forEach((row: Dict) => {
    const event = cashEvent(String(row.date).slice(0, 7));
    event.feed_cost_ugx += row.cost_per_day_ugx || 0;
  });
  if (adjustedCurrent.remaining_other_costs_ugx > 0) {
    const event = cashEvent(currentRemainingHarvestDate.slice(0, 7));
    event.chick_and_other_costs_ugx += adjustedCurrent.remaining_other_costs_ugx;
  }
  if (currentRemainingHarvestDate >= start && currentRemainingHarvestDate <= horizonEnd) {
    const harvestEvent = cashEvent(currentRemainingHarvestDate.slice(0, 7));
    harvestEvent.sales_revenue_ugx += currentRemainingRevenue;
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

  const futureFeedKg = batches.reduce((sum, batch) => sum + batch.feed.feed_required_kg, 0);
  const futureFeedCost = batches.reduce((sum, batch) => sum + batch.feed.feed_cost_ugx, 0);
  const futureChickCost = batches.reduce((sum, batch) => sum + batch.chick_purchase_cost_ugx, 0);
  const futureOtherCost = batches.reduce((sum, batch) => sum + batch.other_production_costs_ugx, 0);
  const allFeedKg = roundTo(adjustedCurrent.actual_feed_consumed_kg +
    currentFeed.feed_required_kg + futureFeedKg, 6);
  const totalFeedCost = roundTo(adjustedCurrent.actual_feed_cost_ugx + currentFeed.feed_cost_ugx + futureFeedCost, 2);
  const totalChickCost = roundTo(adjustedCurrent.actual_chick_cost_ugx + futureChickCost, 2);
  const totalOtherCost = roundTo(adjustedCurrent.actual_other_costs_ugx +
    adjustedCurrent.remaining_other_costs_ugx + futureOtherCost, 2);
  const totalOperatingCost = roundTo(totalFeedCost + totalChickCost + totalOtherCost, 2);
  const totalRevenue = roundTo(currentProjectedRevenue +
    batches.reduce((sum, batch) => sum + batch.sales_revenue_ugx, 0), 2);
  const totalProjectOutlay = roundTo(totalOperatingCost + capitalInvestment, 2);
  const operatingProfit = roundTo(totalRevenue - totalOperatingCost, 2);
  const projectProfitAfterCapital = roundTo(totalRevenue - totalProjectOutlay, 2);

  const periodFeedSpend = currentFeed.daily_detail.reduce((sum: number, row: Dict) =>
    row.date <= horizonEnd ? sum + Number(row.cost_per_day_ugx || 0) : sum, 0) +
    batches.reduce((sum: number, batch: Dict) => sum + batch.feed.daily_detail.reduce((batchSum: number, row: Dict) =>
      row.date <= horizonEnd ? batchSum + Number(row.cost_per_day_ugx || 0) : batchSum, 0), 0);
  const periodPlacedCost = batches.reduce((sum, batch) =>
    batch.placement_date <= horizonEnd ? sum + batch.chick_purchase_cost_ugx + batch.other_production_costs_ugx : sum, 0);
  const periodCurrentOther = currentRemainingHarvestDate <= horizonEnd ? adjustedCurrent.remaining_other_costs_ugx : 0;
  const spendByPeriodEnd = roundTo(currentActualSpend + periodFeedSpend + periodPlacedCost +
    periodCurrentOther + capitalInvestment, 2);
  const revenueByPeriodEnd = roundTo(adjustedCurrent.actual_sales_revenue_ugx +
    (currentRemainingHarvestDate <= horizonEnd ? currentRemainingRevenue : 0) +
    batches.reduce((sum, batch) => sum + (batch.harvest_date <= horizonEnd ? batch.sales_revenue_ugx : 0), 0), 2);
  const additionalSpendByPeriodEnd = roundTo(spendByPeriodEnd - currentActualSpend, 2);
  const newSalesByPeriodEnd = Math.max(0, revenueByPeriodEnd - adjustedCurrent.actual_sales_revenue_ugx);
  const fundingNeedByPeriodEnd = roundTo(Math.max(0,
    additionalSpendByPeriodEnd - newSalesByPeriodEnd - ownerContribution), 2);

  const monthly: Dict[] = [];
  let cursor = monthStart(start);
  const lastHarvest = batches.reduce((latest, batch) =>
    batch.harvest_date > latest ? batch.harvest_date : latest, currentRemainingHarvestDate);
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
  const currentActualCostKnown = rawCurrent.actual_feed_cost_ugx !== null &&
    rawCurrent.actual_feed_cost_ugx !== undefined && rawCurrent.actual_feed_cost_ugx !== "";
  const warnings = [
    "The selected current batch's recorded age, bird balance, sales and farm expenses are used as the starting point. Verify the source records before sharing this report with a lender.",
    "Current-batch feed spend to date is entered or imported as a recorded amount. The total feed quantity includes feed recorded as consumed to date plus the forecast remaining feed and future-batch feed. If historical feed purchases or prices are incomplete, the total project cost will be incomplete until corrected.",
    "Future batches reuse the selected current batch's daily intake profile, farmer-entered stage formulas, expected mortality, batch size and selling-price assumptions. These are forecasts, not guarantees.",
    "The current flock's remaining mortality is extrapolated from its recorded deaths per day to date; new batches use the historical total mortality percentage entered from the current flock. Actual mortality timing may differ.",
    "Formula recipes are costed from entered ingredient weights and prices only. Protein, energy, amino-acid, mineral, vitamin and feed-quality adequacy are not validated; obtain a qualified poultry nutrition review.",
    "No feed-wastage allowance is added. Calculated feed is the modelled flock requirement, not an additional purchasing buffer.",
    "Ingredient and selling prices are held constant over the forecast period. Inflation, foreign exchange and market-price changes are not predicted.",
    "The forecast assumes expected birds can be sold at the entered price. Buyer demand, grading losses, payment delays and offtake agreements are not independently verified.",
    "The indicated end-of-period spending includes recorded costs already incurred for the current batch plus forecast spending and one-time setup costs due by that date. Costs for scheduled batches that mature after the period are shown in the full-cycle commitment, not as already spent by period-end.",
    "The report does not yet include bank interest, loan fees, taxes, depreciation or a lender repayment schedule. The funding figure is a planning estimate, not loan approval.",
    "All house capacities, prices, setup costs and farmer-entered assumptions remain subject to supporting quotations, invoices and independent verification.",
  ];
  if (!currentActualCostKnown) warnings.push("Actual feed expenditure for the current batch was manually entered because the farm records did not contain a complete priced feed-consumption history.");
  if (adjustedCurrent.age_confirmation_source === "farmer-confirmed-legacy-age") {
    warnings.push("The current flock's age was calculated from a legacy saved date and manually confirmed by the farmer. Verify the original placement and hatch records before submitting this forecast to a lender.");
  }
  if (!adjustedCurrent.placement_date_recorded) {
    warnings.push("The current flock's original placement date is not recorded. Its current age was separately confirmed for this forecast; update Batch Information when the actual placement date is available.");
  }
  if (capitalInvestment === 0) warnings.push("Capital investment is recorded as zero. Confirm whether buildings, equipment, land preparation, water, power and storage costs are already covered.");
  if (ownerContribution === 0) warnings.push("No farmer contribution was entered; the indicative remaining funding estimate assumes no owner funds are available.");
  if (totalRevenue < totalProjectOutlay) warnings.push("Projected total sales do not fully recover recorded, operating and capital outlay across the full forecast commitment.");

  return {
    plan_name: String(payload.plan_name || "Broiler investment plan"),
    project_location: location,
    currency: "UGX",
    planning_start_date: start,
    planning_period_value: periodValue,
    planning_period_unit: periodUnit,
    planning_period_days: periodDays,
    placement_window_end_date: horizonEnd,
    last_scheduled_harvest_date: lastHarvest,
    next_batch_placement_date: schedule.next_placement_date,
    days_to_harvest: harvestDays,
    birds_per_batch: birds,
    current_batch: {
      ...adjustedCurrent,
      live_birds_at_harvest: currentRemainingBirdsToSell,
      actual_spend_to_date_ugx: currentActualSpend,
      actual_revenue_to_date_ugx: adjustedCurrent.actual_sales_revenue_ugx,
      remaining_feed_required_kg: currentFeed.feed_required_kg,
      remaining_feed_cost_ugx: currentFeed.feed_cost_ugx,
      remaining_other_costs_ugx: adjustedCurrent.remaining_other_costs_ugx,
      remaining_total_cost_ugx: currentRemainingCost,
      projected_total_cost_ugx: currentProjectedCost,
      expected_remaining_birds_sold: currentRemainingBirdsToSell,
      expected_remaining_sales_revenue_ugx: currentRemainingRevenue,
      projected_sales_revenue_ugx: currentProjectedRevenue,
      projected_operating_profit_ugx: currentProjectedProfit,
      feed: currentFeed,
    },
    scheduled_batch_count: batches.length + 1,
    future_batch_count: batches.length,
    batches,
    first_batch_detail: currentFeed.daily_detail,
    ingredient_procurement: ingredients,
    monthly_cash_flow: monthly,
    financial_summary: {
      total_birds_placed: actualInitialBirds + batches.reduce((sum, batch) => sum + batch.birds_placed, 0),
      expected_birds_sold: adjustedCurrent.actual_birds_sold + currentRemainingBirdsToSell +
        batches.reduce((sum, batch) => sum + batch.expected_birds_sold, 0),
      total_feed_required_kg: allFeedKg,
      total_feed_cost_ugx: totalFeedCost,
      total_ingredient_cost_ugx: totalFeedCost,
      total_chick_purchase_cost_ugx: totalChickCost,
      total_other_production_costs_ugx: totalOtherCost,
      actual_spend_to_date_ugx: currentActualSpend,
      remaining_spend_commitment_ugx: roundTo(currentRemainingCost + futureFeedCost + futureChickCost + futureOtherCost + capitalInvestment, 2),
      total_operating_cost_ugx: totalOperatingCost,
      capital_investment_ugx: roundTo(capitalInvestment, 2),
      total_project_investment_ugx: totalProjectOutlay,
      spend_by_period_end_ugx: spendByPeriodEnd,
      additional_spend_by_period_end_ugx: additionalSpendByPeriodEnd,
      revenue_by_period_end_ugx: revenueByPeriodEnd,
      projected_surplus_by_period_end_ugx: roundTo(revenueByPeriodEnd - spendByPeriodEnd, 2),
      owner_contribution_ugx: roundTo(ownerContribution, 2),
      additional_funding_required_by_period_end_ugx: fundingNeedByPeriodEnd,
      indicative_financing_required_ugx: roundTo(maxMonthlyGap, 2),
      total_sales_revenue_ugx: totalRevenue,
      projected_operating_profit_ugx: operatingProfit,
      projected_project_surplus_after_capital_ugx: projectProfitAfterCapital,
      break_even_sale_price_per_bird_ugx: (adjustedCurrent.actual_birds_sold + currentRemainingBirdsToSell +
        batches.reduce((sum, batch) => sum + batch.expected_birds_sold, 0)) > 0
        ? roundTo(totalOperatingCost / (adjustedCurrent.actual_birds_sold + currentRemainingBirdsToSell +
          batches.reduce((sum, batch) => sum + batch.expected_birds_sold, 0)), 2) : null,
      batches_complete: true,
      daily_intake_complete: true,
      formula_costs_complete: true,
      financial_assumptions_complete: true,
    },
    assumptions_and_warnings: warnings,
    model_version: 3,
  };
}

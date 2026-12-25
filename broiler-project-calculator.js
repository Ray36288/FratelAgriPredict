/* FratelAgriPredict — current-flock-led production and investment planner.
 * The live flock seeds a private scenario copy. Intake edits, formulas and
 * forecast assumptions stay in the plan and never overwrite farm records.
 */
(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const STAGES = [
    { id:"brooding", label:"Brooding", range:"Days 1–7", first:1 },
    { id:"starter", label:"Starter", range:"Days 8–14", first:8 },
    { id:"grower", label:"Grower", range:"Days 15–21", first:15 },
    { id:"finisher", label:"Finisher", range:"Days 22–50", first:22 }
  ];

  let initialized = false;
  let lastPayload = null;
  let lastResult = null;
  let currentIntakeSourceId = "";
  let currentIntakeProfile = Array(50).fill(null);
  let currentIntakeProfileEdited = false;
  let currentBatchSnapshot = null;

  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;"
  })[char]);
  const num = value => {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  // Keep date-only values in the farmer's local calendar, without UTC shifting.
  function localDateValue(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
  }
  const fmt = value => value === null || value === undefined || !Number.isFinite(Number(value))
    ? "—" : Number(value).toLocaleString("en-UG", { maximumFractionDigits:6 });
  const money = value => value === null || value === undefined || !Number.isFinite(Number(value))
    ? "Not complete" : "UGX " + Number(value).toLocaleString("en-UG", { maximumFractionDigits:2 });

  function setStatus(message, state = "") {
    const host = $("#pcServiceStatus");
    if (!host) return;
    host.textContent = String(message ?? "");
    host.classList.toggle("is-ready", state === "ready");
    host.classList.toggle("is-warning", state === "warning");
  }

  function setError(message = "") {
    const host = $("#pcFormError");
    if (!host) return;
    const text = String(message ?? "");
    host.textContent = text;
    host.hidden = !text;
  }

  function invalidatePreview() {
    lastPayload = null;
    lastResult = null;
    const results = $("#pcResults");
    if (results) results.hidden = true;
    const saveButton = $("#pcSaveBtn");
    if (saveButton) {
      saveButton.disabled = true;
      saveButton.textContent = "Save investment plan";
    }
    setError("");
  }
  const dashboard = () => window.FratelAgriPredictDashboard;
  const allBatches = () => dashboard()?.getBatches?.() || [];
  const activeBatches = () => allBatches().filter(batch => {
    const status = String(batch.status || "active").toLowerCase();
    return !["completed", "closed", "harvested", "inactive"].includes(status) && batch.active !== false;
  });
  const selectedBatchRecord = () => activeBatches().find(batch =>
    String(batch.id) === String($("#pcCurrentBatch")?.value || "")
  ) || null;
  const selectedBatchSnapshot = () => {
    const batch = selectedBatchRecord();
    return batch ? dashboard()?.getProjectCalculatorBatch?.(batch.id) || null : null;
  };

  function dailyIntakeSnapshot() {
    const values = Array(50).fill(null);
    $$("[data-pc-intake-day]").forEach(input => {
      const day = Number(input.dataset.pcIntakeDay);
      const value = num(input.value);
      if (Number.isInteger(day) && day >= 1 && day <= 50 && value !== null && value > 0) {
        values[day - 1] = value;
      }
    });
    return values;
  }

  function intakeValidation(days, curve = dailyIntakeSnapshot()) {
    const missing = [];
    for (let age = 1; age <= days; age++) {
      if (!Number.isFinite(curve[age - 1]) || curve[age - 1] <= 0) missing.push(age);
    }
    return missing;
  }

  function formulaCostPerKg(stageId) {
    const card = $('[data-formula-stage="' + stageId + '"]');
    if (!card) return null;
    let weight = 0, cost = 0, rows = 0, complete = true;
    $$("[data-ingredient-row]", card).forEach(row => {
      const name = String($("[data-ingredient-name]", row)?.value || "").trim();
      const quantity = num($("[data-ingredient-quantity]", row)?.value);
      const price = num($("[data-ingredient-price]", row)?.value);
      if (!name && quantity === null && price === null) return;
      rows++;
      if (!name || quantity === null || quantity <= 0 || price === null || price < 0) {
        complete = false;
        return;
      }
      weight += quantity;
      cost += quantity * price;
    });
    return rows && complete && weight > 0 ? cost / weight : null;
  }

  function intakeStageForDay(day) {
    return STAGES.find(stage => day >= stage.first &&
      day <= (stage.id === "finisher" ? 50 : stage.first + 6)) || STAGES[3];
  }

  function renderDailyIntakeEditor(profile = currentIntakeProfile) {
    const host = $("#pcDailyIntakeEditor");
    if (!host) return;
    currentIntakeProfile = Array.from({ length:50 }, (_, index) => {
      const value = profile?.[index];
      const parsed = value === null || value === undefined || value === "" ? null : Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    });
    const liveBirds = Math.max(0, Math.floor(
      num(currentBatchSnapshot?.live_birds) ??
      num($("#pcBirdsPerBatch")?.value) ?? 0
    ));
    host.innerHTML = STAGES.map((stage, stageIndex) => {
      const lastDay = stage.id === "finisher" ? 50 : stage.first + 6;
      const rows = [];
      for (let day = stage.first; day <= lastDay; day++) {
        const intake = currentIntakeProfile[day - 1];
        const grams = intake == null ? null : intake * 1000;
        const flockKg = intake == null ? null : intake * liveBirds;
        const formulaCost = formulaCostPerKg(stage.id);
        const dailyCost = flockKg == null || formulaCost == null ? null : flockKg * formulaCost;
        rows.push('<tr data-pc-intake-row="' + day + '">' +
          '<td>Day ' + day + '</td>' +
          '<td><input type="number" min="0.001" max="1" step="0.001" inputmode="decimal" data-pc-intake-day="' + day + '" aria-label="Day ' + day + ' daily intake kg per bird" value="' + (intake == null ? "" : esc(intake)) + '"></td>' +
          '<td data-pc-intake-grams="' + day + '">' + (grams == null ? "—" : fmt(grams) + ' g') + '</td>' +
          '<td data-pc-intake-live-birds="' + day + '">' + fmt(liveBirds) + '</td>' +
          '<td data-pc-intake-flock-kg="' + day + '">' + (flockKg == null ? "—" : fmt(flockKg) + ' kg') + '</td>' +
          '<td data-pc-intake-daily-cost="' + day + '">' + (intake == null ? "—" : dailyCost == null ? "Enter stage formula" : money(dailyCost)) + '</td>' +
        '</tr>');
      }
      return '<details class="feed-intake-stage" open>' +
        '<summary><strong>' + stage.label + '</strong><span>' + stage.range + '</span></summary>' +
        '<div class="table-container"><table><thead><tr>' +
        '<th>Flock age</th><th>Daily intake (kg/bird)</th><th>Equivalent (g/bird/day)</th>' +
        '<th>Live birds (automatic)</th><th>Daily feed for live flock (kg)</th><th>Cost per day (UGX)</th>' +
        '</tr></thead><tbody>' + rows.join("") + '</tbody></table></div></details>';
    }).join("");
    updateDailyIntakeCalculations();
    updateIntakeStatus();
  }

  function updateDailyIntakeCalculations() {
    const liveBirds = Math.max(0, Math.floor(
      num(currentBatchSnapshot?.live_birds) ??
      num($("#pcBirdsPerBatch")?.value) ?? 0
    ));
    for (let day = 1; day <= 50; day++) {
      const input = $('[data-pc-intake-day="' + day + '"]');
      const intake = num(input?.value);
      const grams = $('[data-pc-intake-grams="' + day + '"]');
      const birds = $('[data-pc-intake-live-birds="' + day + '"]');
      const flock = $('[data-pc-intake-flock-kg="' + day + '"]');
      const cost = $('[data-pc-intake-daily-cost="' + day + '"]');
      const stage = intakeStageForDay(day);
      const flockKg = intake === null ? null : intake * liveBirds;
      const costPerKg = formulaCostPerKg(stage.id);
      if (grams) grams.textContent = intake === null ? "—" : fmt(intake * 1000) + " g";
      if (birds) birds.textContent = fmt(liveBirds);
      if (flock) flock.textContent = flockKg === null ? "—" : fmt(flockKg) + " kg";
      if (cost) cost.textContent = intake === null ? "—" : costPerKg === null
        ? "Enter stage formula" : money(flockKg * costPerKg);
    }
  }

  function updateIntakeStatus() {
    const status = $("#pcIntakeStatus");
    if (!status) return;
    const harvestDays = Math.max(1, Math.min(50, Math.floor(num($("#pcDaysToHarvest")?.value) || 50)));
    const currentTarget = Math.max(1, Math.min(50, Math.floor(num(currentBatchSnapshot?.target_age_days) || harvestDays)));
    const requiredDays = Math.max(harvestDays, currentTarget);
    const missing = intakeValidation(requiredDays);
    const complete = requiredDays - missing.length;
    status.textContent = missing.length
      ? complete + " of " + requiredDays + " required days entered. Missing: " +
        missing.slice(0, 12).join(", ") + (missing.length > 12 ? "…" : "") +
        ". Enter the actual values; the calculator will not fill missing days."
      : "Daily intake is complete through Day " + requiredDays + ". These entries are a private copy for this investment plan.";
    status.classList.toggle("is-warning", missing.length > 0);
    status.classList.toggle("is-ready", missing.length === 0);
  }

  function loadCurrentBatches() {
    const select = $("#pcCurrentBatch");
    if (!select) return;
    const previous = select.value || currentIntakeSourceId;
    const batches = activeBatches();
    select.innerHTML = '<option value="">Choose the current active batch</option>' +
      batches.map(batch => {
        const snapshot = dashboard()?.getProjectCalculatorBatch?.(batch.id);
        const name = snapshot?.name || batch.name || ("Batch " + String(batch.id).slice(0, 8));
        const age = snapshot?.current_age_days;
        const birds = snapshot?.live_birds;
        return '<option value="' + esc(batch.id) + '">' + esc(name) +
          (age ? " · Day " + fmt(age) : "") +
          (birds != null ? " · " + fmt(birds) + " live birds" : "") + '</option>';
      }).join("");
    if (batches.some(batch => String(batch.id) === String(previous))) {
      select.value = previous;
    } else {
      select.value = batches.length ? String(batches[0].id) : "";
    }
    const selectionChanged = previous !== select.value;
    currentIntakeSourceId = select.value;
    if (selectionChanged || !currentBatchSnapshot) {
      prefillFromCurrentBatch();
    } else {
      refreshCurrentBatchSnapshotOnly();
    }
  }

  function refreshCurrentBatchSnapshotOnly() {
    currentBatchSnapshot = selectedBatchSnapshot();
    const status = $("#pcCurrentBatchStatus");
    if (!currentBatchSnapshot) {
      if (status) status.textContent = "No active batch selected. Select a current flock before generating the forecast.";
      return;
    }
    if (status) {
      status.textContent = currentBatchSnapshot.name + " · " +
        (currentBatchSnapshot.current_age_days == null ? "Age not available" : "Day " + fmt(currentBatchSnapshot.current_age_days)) +
        " · " + fmt(currentBatchSnapshot.live_birds) + " live birds · " +
        (currentBatchSnapshot.age_confirmed ? "placement age confirmed" : "initial placement age not confirmed");
    }
    updateDailyIntakeCalculations();
    updateIntakeStatus();
  }

  function setAutoNumberInput(selector, value, allowZero = true) {
    const input = $(selector);
    if (!input) return;
    const editableBySystem = !input.value || input.dataset.autoSource === "true";
    if (!editableBySystem) return;
    const parsed = num(value);
    if (parsed === null || !Number.isFinite(parsed) || (!allowZero && parsed <= 0)) {
      if (input.dataset.autoSource === "true") input.value = "";
      input.dataset.autoSource = "false";
      return;
    }
    input.value = String(parsed);
    input.dataset.autoSource = "true";
  }

  function applyCurrentBatchPricingBaseline(basisChanged = false) {
    const snapshot = currentBatchSnapshot;
    if (!snapshot) return;
    const basis = $("#pcSellingBasis")?.value || "per_bird";
    const price = basis === "per_kg"
      ? snapshot.average_sale_price_per_kg_ugx
      : snapshot.average_sale_price_per_bird_ugx;
    const priceInput = $("#pcSellingPrice");
    if (basisChanged && priceInput?.dataset.autoSource !== "true" && priceInput?.value) {
      priceInput.value = "";
    }
    setAutoNumberInput("#pcSellingPrice", price, false);
    setAutoNumberInput("#pcAverageWeight", snapshot.latest_average_weight_kg, false);
    const label = $('label[for="pcSellingPrice"]');
    if (label) label.textContent = basis === "per_kg"
      ? "Expected selling price (UGX/kg)"
      : "Expected selling price (UGX/bird)";
    $("#pcAverageWeightField").hidden = basis !== "per_kg";
    $("#pcAverageWeight").required = basis === "per_kg";
  }

  function prefillFromCurrentBatch() {
    const snapshot = selectedBatchSnapshot();
    currentBatchSnapshot = snapshot;
    const status = $("#pcCurrentBatchStatus");
    if (!snapshot) {
      if (status) status.textContent = "No active batch selected. Select a current flock before generating the forecast.";
      renderDailyIntakeEditor(Array(50).fill(null));
      return;
    }
    if (status) {
      status.textContent = snapshot.name + " · " +
        (snapshot.current_age_days == null ? "Age not available" : "Day " + fmt(snapshot.current_age_days)) +
        " · " + fmt(snapshot.live_birds) + " live birds · " +
        (snapshot.age_confirmed ? "placement age confirmed" : "age based on the saved legacy date; farmer verification required");
    }
    const ageConfirmField = $("#pcConfirmCurrentBatchAgeField");
    const ageConfirmInput = $("#pcConfirmCurrentBatchAge");
    if (ageConfirmField) ageConfirmField.hidden = snapshot.age_confirmed === true;
    if (ageConfirmInput) ageConfirmInput.checked = false;
    setAutoNumberInput("#pcBirdsPerBatch", snapshot.initial_birds, false);
    setAutoNumberInput("#pcDaysToHarvest", snapshot.target_age_days, false);
    setAutoNumberInput("#pcCurrentTargetAge", snapshot.target_age_days, false);
    setAutoNumberInput("#pcMortality", snapshot.actual_mortality_percent, true);
    setAutoNumberInput("#pcChickPrice", snapshot.chick_price_per_bird_ugx, false);
    setAutoNumberInput("#pcAverageWeight", snapshot.latest_average_weight_kg, false);
    applyCurrentBatchPricingBaseline();

    const currentFeedCost = $("#pcCurrentActualFeedCost");
    if (currentFeedCost) {
      currentFeedCost.value = snapshot.actual_feed_cost_known
        ? String(snapshot.actual_feed_cost_ugx ?? 0) : "";
      currentFeedCost.placeholder = snapshot.actual_feed_cost_known
        ? "Imported recorded feed spend" : "Enter actual feed spend to date";
      currentFeedCost.dataset.autoSource = snapshot.actual_feed_cost_known ? "true" : "false";
    }
    const firstHouse = $("[data-house-row]");
    const houseName = $("[data-house-name]", firstHouse);
    if (houseName && !houseName.value && snapshot.house_name) houseName.value = snapshot.house_name;
    const intake = Array.from({ length:50 }, (_, index) => {
      const value = snapshot.daily_intake_kg_per_bird?.[index];
      const parsed = value === null || value === undefined || value === "" ? null : Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    });
    currentIntakeProfile = intake;
    currentIntakeProfileEdited = false;
    renderDailyIntakeEditor(intake);
    updateIntakeStatus();
  }

  function refreshCurrentBatches() {
    const previousId = currentIntakeSourceId || $("#pcCurrentBatch")?.value || "";
    loadCurrentBatches();
    const selectedId = currentIntakeSourceId;
    // Import a newer Variables curve when the farmer has not edited this
    // scenario's private copy. Never overwrite edits made in this calculator.
    if (selectedId && selectedId === previousId && !currentIntakeProfileEdited) {
      const snapshot = selectedBatchSnapshot();
      if (snapshot) {
        currentBatchSnapshot = snapshot;
        const imported = Array.from({ length:50 }, (_, index) => {
          const value = snapshot.daily_intake_kg_per_bird?.[index];
          const parsed = value === null || value === undefined || value === "" ? null : Number(value);
          return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
        });
        currentIntakeProfile = imported;
        renderDailyIntakeEditor(imported);
      }
    }
    invalidatePreview();
  }

  function houseRowMarkup(name = "", capacity = "", turnaround = "") {
    return '<div class="pc-house-row" data-house-row>' +
      '<div class="form-field"><label>House name / location</label><input type="text" data-house-name value="' + esc(name) + '" placeholder="e.g. House A" required></div>' +
      '<div class="form-field"><label>Maximum bird capacity</label><input type="number" data-house-capacity min="1" step="1" value="' + esc(capacity) + '" placeholder="Birds" required></div>' +
      '<div class="form-field"><label>Cleaning / downtime (days)</label><input type="number" data-house-turnaround min="0" step="1" value="' + esc(turnaround) + '" placeholder="Days" required></div>' +
      '<button type="button" class="text-button danger-text pc-remove-house" data-remove-house>Remove</button>' +
      '</div>';
  }

  function addHouseRow(name = "", capacity = "", turnaround = "") {
    const host = $("#pcHouseRows");
    if (!host) return;
    host.insertAdjacentHTML("beforeend", houseRowMarkup(name, capacity, turnaround));
    refreshHouseButtons();
  }

  function refreshHouseButtons() {
    const rows = $$("[data-house-row]");
    rows.forEach(row => {
      const button = $("[data-remove-house]", row);
      if (button) button.disabled = rows.length <= 1;
    });
  }

  function formulaMarkup(stage) {
    return '<section class="pc-stage-formula" data-formula-stage="' + stage.id + '">' +
      '<div class="pc-stage-heading"><div><h3>' + stage.label + '</h3><p>' + stage.range + '</p></div>' +
      '<span class="pc-stage-tag">Stage formula</span></div>' +
      '<div class="form-field"><label>Formula name</label><input type="text" data-formula-name placeholder="e.g. ' + stage.label + ' Mix"></div>' +
      '<div class="pc-ingredient-list" data-ingredient-list>' + ingredientRowMarkup(stage.id) + '</div>' +
      '<button type="button" class="btn btn-outline pc-add-ingredient" data-add-ingredient="' + stage.id + '">+ Add ingredient</button>' +
      '<div class="pc-formula-summary">' +
        '<div><span>Total recipe weight</span><strong data-stage-weight="' + stage.id + '">— kg</strong></div>' +
        '<div><span>Total recipe cost</span><strong data-stage-cost="' + stage.id + '">—</strong></div>' +
        '<div class="pc-formula-cost-kg"><span>Formula cost per kg</span><strong data-stage-cost-per-kg="' + stage.id + '">—</strong></div>' +
      '</div></section>';
  }

  function ingredientRowMarkup(stageId) {
    return '<div class="pc-ingredient-row" data-ingredient-row>' +
      '<div class="form-field"><label>Ingredient</label><input type="text" data-ingredient-name placeholder="Ingredient name"></div>' +
      '<div class="form-field"><label>Quantity in recipe (kg)</label><input type="number" data-ingredient-quantity min="0.000001" step="any" placeholder="kg"></div>' +
      '<div class="form-field"><label>Price (UGX/kg)</label><input type="number" data-ingredient-price min="0" step="any" placeholder="UGX/kg"></div>' +
      '<div class="pc-ingredient-line-cost"><span>Ingredient cost</span><strong data-line-cost>—</strong></div>' +
      '<button type="button" class="text-button danger-text pc-remove-ingredient" data-remove-ingredient aria-label="Remove ingredient">Remove</button>' +
      '</div>';
  }

  function renderFormulaBuilder() {
    const host = $("#pcFormulaBuilder");
    if (!host) return;
    host.innerHTML = STAGES.map(formulaMarkup).join("");
    updateFormulaCosts();
  }

  function updateFormulaCosts() {
    STAGES.forEach(stage => {
      const card = $('[data-formula-stage="' + stage.id + '"]');
      if (!card) return;
      let weight = 0, cost = 0, complete = true, any = false;
      $$("[data-ingredient-row]", card).forEach(row => {
        const name = String($("[data-ingredient-name]", row)?.value || "").trim();
        const quantity = num($("[data-ingredient-quantity]", row)?.value);
        const price = num($("[data-ingredient-price]", row)?.value);
        if (!name && quantity === null && price === null) {
          const line = $("[data-line-cost]", row);
          if (line) line.textContent = "—";
          return;
        }
        any = true;
        if (!name || quantity === null || quantity <= 0 || price === null || price < 0) {
          complete = false;
          const line = $("[data-line-cost]", row);
          if (line) line.textContent = "Complete row";
          return;
        }
        const lineCost = quantity * price;
        weight += quantity;
        cost += lineCost;
        const line = $("[data-line-cost]", row);
        if (line) line.textContent = money(lineCost);
      });
      const weightNode = $('[data-stage-weight="' + stage.id + '"]');
      const costNode = $('[data-stage-cost="' + stage.id + '"]');
      const perKgNode = $('[data-stage-cost-per-kg="' + stage.id + '"]');
      if (weightNode) weightNode.textContent = any && complete && weight > 0 ? fmt(weight) + " kg" : "— kg";
      if (costNode) costNode.textContent = any && complete && weight > 0 ? money(cost) : "—";
      if (perKgNode) perKgNode.textContent = any && complete && weight > 0 ? money(cost / weight) + "/kg" : "—";
    });
  }

  function readRequiredNumber(selector, label, minimum = 0, integer = false) {
    const raw = $(selector)?.value;
    const value = num(raw);
    if (value === null || value < minimum || (integer && !Number.isInteger(value))) {
      throw new Error(label + " is required" + (integer ? " as a whole number." : "."));
    }
    return value;
  }

  function stageFormulaPayload(stage, harvestDays) {
    if (harvestDays < stage.first) return null;
    const card = $('[data-formula-stage="' + stage.id + '"]');
    const name = String($("[data-formula-name]", card)?.value || "").trim();
    if (!name) throw new Error("Enter a name for the " + stage.label + " formula.");
    const seen = new Set();
    const items = [];
    $$("[data-ingredient-row]", card).forEach((row, index) => {
      const ingredientName = String($("[data-ingredient-name]", row)?.value || "").trim();
      const quantityRaw = $("[data-ingredient-quantity]", row)?.value;
      const priceRaw = $("[data-ingredient-price]", row)?.value;
      const quantity = num(quantityRaw);
      const price = num(priceRaw);
      if (!ingredientName && quantity === null && price === null) return;
      if (!ingredientName || quantity === null || quantity <= 0 || price === null || price < 0) {
        throw new Error("Complete ingredient " + (index + 1) + " in the " + stage.label + " formula.");
      }
      const ingredientId = ingredientName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      if (!ingredientId) throw new Error("Enter a valid ingredient name in the " + stage.label + " formula.");
      if (seen.has(ingredientId)) throw new Error(ingredientName + " appears more than once in the " + stage.label + " formula.");
      seen.add(ingredientId);
      items.push({
        ingredient_id:ingredientId,
        ingredient_name:ingredientName,
        quantity_kg:quantity,
        unit_price_ugx_per_kg:price
      });
    });
    if (!items.length) throw new Error("Add at least one ingredient to the " + stage.label + " formula.");
    return {
      formula_id:"scenario-" + stage.id,
      name,
      stage:stage.id,
      items
    };
  }

  function buildPayload() {
    const harvestDays = readRequiredNumber("#pcDaysToHarvest", "Future batch days to harvest", 1, true);
    if (harvestDays > 50) throw new Error("A future batch cannot exceed 50 production days.");
    const currentTargetAge = readRequiredNumber("#pcCurrentTargetAge", "Current batch target harvest age", 1, true);
    if (currentTargetAge > 50) throw new Error("The current batch target harvest age cannot exceed 50 days.");
    const periodValue = readRequiredNumber("#pcPlanningPeriodValue", "Planning period", 1, true);
    const periodUnit = $("#pcPlanningPeriodUnit")?.value || "months";
    if (!["days", "months", "years"].includes(periodUnit)) {
      throw new Error("Choose days, months or years for the planning period.");
    }
    if ((periodUnit === "days" && periodValue > 3650) ||
        (periodUnit === "months" && periodValue > 120) ||
        (periodUnit === "years" && periodValue > 10)) {
      throw new Error("The planning period cannot exceed 10 years.");
    }
    const birds = readRequiredNumber("#pcBirdsPerBatch", "Birds in each future batch", 1, true);
    const mortality = readRequiredNumber("#pcMortality", "Expected mortality percentage", 0);
    if (mortality > 100) throw new Error("Expected mortality cannot exceed 100%.");
    const projectLocation = String($("#pcProjectLocation")?.value || "").trim();
    if (!projectLocation) throw new Error("Enter the location where production will take place.");
    const startDate = String($("#pcStartDate")?.value || "").trim();
    if (!startDate) throw new Error("Choose the forecast start date.");

    const source = selectedBatchRecord();
    const snapshot = selectedBatchSnapshot();
    if (!source || !snapshot) throw new Error("Select the current active farm batch to use as the forecast starting point.");
    const ageVerified = snapshot.age_confirmed === true || $("#pcConfirmCurrentBatchAge")?.checked === true;
    if (!ageVerified) {
      throw new Error("Verify the current flock age using Batch Information or confirm it against your farm records.");
    }
    const currentAge = readRequiredNumberFromSnapshot(snapshot.current_age_days, "Current batch age");
    if (currentAge > currentTargetAge) {
      throw new Error("The current batch is already older than its target harvest age. Update the target age or close the batch.");
    }

    const intake = dailyIntakeSnapshot();
    const requiredIntakeDays = Math.max(harvestDays, currentTargetAge);
    const missingDays = intakeValidation(requiredIntakeDays, intake);
    if (missingDays.length) {
      throw new Error("Enter daily intake for every flock day through Day " + requiredIntakeDays +
        ". First missing day: " + missingDays[0] + ".");
    }

    const houses = $$("[data-house-row]").map((row, index) => {
      const name = String($("[data-house-name]", row)?.value || "").trim();
      const capacity = num($("[data-house-capacity]", row)?.value);
      const turnaround = num($("[data-house-turnaround]", row)?.value);
      if (!name) throw new Error("Enter a name / location for poultry house " + (index + 1) + ".");
      if (capacity === null || capacity < 1 || !Number.isInteger(capacity)) {
        throw new Error("Enter the maximum bird capacity for " + name + ".");
      }
      if (turnaround === null || turnaround < 0 || !Number.isInteger(turnaround)) {
        throw new Error("Enter cleaning / downtime days for " + name + ".");
      }
      return {
        house_id:"scenario-house-" + (index + 1),
        name,
        capacity_birds:capacity,
        turnaround_days:turnaround
      };
    });
    if (!houses.length) throw new Error("Add at least one poultry house.");
    if (!houses.some(house => house.capacity_birds >= birds)) {
      throw new Error("At least one poultry house must have enough capacity for a future batch.");
    }
    const currentHouseName = String(snapshot.house_name || houses[0].name).trim();
    if (!houses.some(house => house.name.toLowerCase() === currentHouseName.toLowerCase())) {
      throw new Error("Add the current flock's house to the poultry house list so the planner knows when it becomes available.");
    }

    const formulas = STAGES.map(stage => stageFormulaPayload(stage, Math.max(harvestDays, currentTargetAge))).filter(Boolean);
    const chickPrice = readRequiredNumber("#pcChickPrice", "Cost per chick", 0);
    const sellingPrice = readRequiredNumber("#pcSellingPrice", "Expected selling price", 0);
    const sellingBasis = $("#pcSellingBasis")?.value || "per_bird";
    const sale = { basis:sellingBasis, amount_ugx:sellingPrice };
    if (sellingBasis === "per_kg") {
      sale.average_harvest_weight_kg = readRequiredNumber("#pcAverageWeight", "Expected harvest weight", 0.001);
    }

    const otherCosts = {
      vaccines_medication:readRequiredNumber("#pcVaccines", "Vaccines and medication", 0),
      litter_bedding:readRequiredNumber("#pcLitter", "Litter and bedding", 0),
      heating_water_electricity:readRequiredNumber("#pcHeating", "Heating, water and electricity", 0),
      labour:readRequiredNumber("#pcLabour", "Labour", 0),
      transport_marketing:readRequiredNumber("#pcTransport", "Transport and marketing", 0),
      other:readRequiredNumber("#pcOtherCosts", "Other operating costs", 0)
    };
    if (!$("#pcCostsComplete")?.checked) {
      throw new Error("Confirm that all regular production costs have been included.");
    }
    const capex = {
      buildings_and_land:readRequiredNumber("#pcCapexBuildings", "Land preparation and poultry houses", 0),
      equipment:readRequiredNumber("#pcCapexEquipment", "Feeders, drinkers and equipment", 0),
      utilities_and_biosecurity:readRequiredNumber("#pcCapexUtilities", "Water, electricity and biosecurity", 0),
      storage_and_facilities:readRequiredNumber("#pcCapexStorage", "Feed storage and other facilities", 0)
    };
    const capitalInvestment = Object.values(capex).reduce((sum, value) => sum + value, 0);
    const ownerContribution = readRequiredNumber("#pcOwnerContribution", "Farmer's own contribution", 0);
    const currentActualFeedCost = readRequiredNumber("#pcCurrentActualFeedCost", "Current batch feed spend to date", 0);
    const currentRemainingOther = readRequiredNumber("#pcCurrentRemainingCosts", "Current batch remaining other costs", 0);

    return {
      plan_name:String($("#pcPlanName")?.value || "").trim() || "Broiler investment plan",
      project_location:projectLocation,
      start_date:startDate,
      planning_period_value:periodValue,
      planning_period_unit:periodUnit,
      days_to_harvest:harvestDays,
      birds_per_batch:birds,
      expected_mortality_percent:mortality,
      houses,
      current_batch:{
        id:String(snapshot.id),
        name:String(snapshot.name || source.name || "Current batch"),
        as_of_date:localDateValue(),
        placement_date:snapshot.placement_date,
        age_confirmed:ageVerified,
        age_confirmation_source:snapshot.age_confirmed === true
          ? "batch-information"
          : "farmer-confirmed-legacy-age",
        current_age_days:currentAge,
        target_age_days:currentTargetAge,
        initial_birds:Math.max(1, Math.floor(num(snapshot.initial_birds) || 1)),
        live_birds:Math.max(0, Math.floor(num(snapshot.live_birds) || 0)),
        mortality_birds:Math.max(0, Math.floor(num(snapshot.mortality_birds) || 0)),
        birds_sold:Math.max(0, Math.floor(num(snapshot.birds_sold) || 0)),
        actual_chick_cost_ugx:Math.max(0, num(snapshot.actual_chick_cost_ugx) || 0),
        actual_feed_cost_ugx:currentActualFeedCost,
        actual_feed_consumed_kg:Math.max(0, num(snapshot.actual_feed_consumed_kg) || 0),
        actual_other_costs_ugx:Math.max(0, num(snapshot.actual_other_costs_ugx) || 0),
        actual_sales_revenue_ugx:Math.max(0, num(snapshot.actual_sales_revenue_ugx) || 0),
        remaining_other_costs_ugx:currentRemainingOther,
        house_name:currentHouseName
      },
      daily_intake_kg_per_bird:intake,
      daily_intake_source:{
        batch_name:String(snapshot.name || "Current farm batch"),
        imported_at:new Date().toISOString(),
        values_edited_in_calculator:true,
        days_included:requiredIntakeDays
      },
      formulas,
      selling_price:sale,
      chick_price_per_bird_ugx:chickPrice,
      other_costs_per_batch_ugx:otherCosts,
      non_feed_costs_complete:true,
      capital_investment_ugx:capitalInvestment,
      capital_cost_breakdown_ugx:capex,
      owner_contribution_ugx:ownerContribution
    };
  }

  function readRequiredNumberFromSnapshot(value, label) {
    const parsed = num(value);
    if (parsed === null || parsed < 1 || !Number.isInteger(parsed)) {
      throw new Error(label + " must be recorded as a whole number in Batch Information.");
    }
    return parsed;
  }

  async function request(path, options = {}) {
    const client = window.supabaseClient;
    if (!client?.functions?.invoke) {
      throw new Error("The secure investment planner is not available. Reload the page and sign in again.");
    }
    if (!client.auth) throw new Error("Your Supabase login is unavailable. Sign in again.");
    const { data:sessionData, error:sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData?.session?.access_token) throw new Error("Your login session has expired. Sign in again.");

    let action = "", requestBody = {};
    if (path === "/healthz" || path === "/health") {
      action = "health";
    } else if (path === "/v1/production-plans/preview") {
      action = "preview";
      requestBody.payload = typeof options.body === "string" ? JSON.parse(options.body) : (options.body || {});
    } else if (path === "/v1/production-plans") {
      if (String(options.method || "GET").toUpperCase() === "POST") {
        action = "save";
        requestBody.payload = typeof options.body === "string" ? JSON.parse(options.body) : (options.body || {});
      } else {
        action = "list";
      }
    } else if (path.startsWith("/v1/production-plans/")) {
      action = "get";
      requestBody.plan_id = decodeURIComponent(path.slice("/v1/production-plans/".length));
    } else {
      throw new Error("Unknown investment planner request.");
    }

    const { data, error } = await client.functions.invoke("production-plans", { body:{ action, ...requestBody } });
    if (error) {
      let message = error.message || "Investment planner request failed.";
      try {
        const context = error.context;
        if (context && typeof context.clone === "function") {
          const details = await context.clone().json();
          message = details?.detail || details?.message || message;
        }
      } catch (_) {}
      throw new Error(message);
    }
    return data;
  }

  function summaryCard(label, value, note = "") {
    return '<div class="pc-summary-card"><span>' + esc(label) + '</span><strong>' +
      esc(value) + '</strong>' + (note ? '<small>' + esc(note) + '</small>' : '') + '</div>';
  }

  function renderFirstBatch(result) {
    const batch = result.current_batch;
    const host = $("#pcFirstBatchTable");
    if (!host || !batch) {
      if (host) host.innerHTML = '<p class="empty-message">The current batch forecast is not available.</p>';
      return;
    }
    const rows = (batch.feed?.daily_detail || []).map(row =>
      '<tr><td>' + esc(row.date) + '</td>' +
      '<td>Day ' + fmt(row.flock_age_day) + '</td>' +
      '<td>' + esc(row.stage) + '</td>' +
      '<td>' + fmt(row.daily_intake_kg_per_bird) + '</td>' +
      '<td>' + fmt(row.equivalent_g_per_bird_day) + '</td>' +
      '<td>' + fmt(row.live_birds) + '</td>' +
      '<td>' + fmt(row.daily_feed_for_live_flock_kg) + '</td>' +
      '<td>' + money(row.cost_per_day_ugx) + '</td></tr>'
    ).join("");
    host.innerHTML = rows
      ? '<table class="pc-daily-report"><thead><tr>' +
        '<th>Date</th><th>Flock age</th><th>Stage</th>' +
        '<th>Daily intake (kg/bird)</th><th>Equivalent (g/bird/day)</th>' +
        '<th>Live birds (forecast)</th><th>Daily feed for live flock (kg)</th>' +
        '<th>Cost per day (UGX)</th></tr></thead><tbody>' + rows +
        '</tbody><tfoot><tr><th colspan="6">REMAINING TO HARVEST</th><th>' +
        fmt(batch.remaining_feed_required_kg) + ' kg</th><th>' +
        money(batch.remaining_feed_cost_ugx) + '</th></tr></tfoot></table>'
      : '<p class="empty-message">The selected current batch has already reached its target harvest age, or no future daily rows are available.</p>';
  }

  function renderFormulaReport(result, payload) {
    const host = $("#pcFormulaReport");
    if (!host) return;
    const currentBatch = result.current_batch;
    const batchResults = [currentBatch, ...(result.batches || [])].filter(Boolean);
    const html = (payload.formulas || []).map(formula => {
      const stageRows = batchResults
        .flatMap(batch => batch.feed?.stage_requirements || [])
        .filter(row => String(row.stage).toLowerCase() === formula.stage);
      const stageFeedKg = stageRows.reduce((sum, row) => sum + Number(row.required_feed_kg || 0), 0);
      const stageFeedCost = stageRows.reduce((sum, row) => sum + Number(row.feed_cost_ugx || 0), 0);
      const recipeWeight = formula.items.reduce((sum, item) => sum + item.quantity_kg, 0);
      const recipeCost = formula.items.reduce((sum, item) => sum + item.quantity_kg * item.unit_price_ugx_per_kg, 0);
      const ingredients = formula.items.map(item =>
        '<tr><td>' + esc(item.ingredient_name) + '</td><td>' + fmt(item.quantity_kg) +
        ' kg</td><td>' + money(item.unit_price_ugx_per_kg) + '</td><td>' +
        money(item.quantity_kg * item.unit_price_ugx_per_kg) + '</td></tr>'
      ).join("");
      return '<section class="pc-formula-report-card"><div class="pc-formula-report-heading"><div><h3>' +
        esc(formula.name) + '</h3><p>' + esc(formula.stage) + ' · Recipe weight ' + fmt(recipeWeight) +
        ' kg</p></div><strong>' + money(recipeCost / recipeWeight) + '/kg</strong></div>' +
        '<div class="table-container pc-report-scroll"><table><thead><tr><th>Ingredient</th><th>Recipe quantity</th><th>Price/kg</th><th>Ingredient cost</th></tr></thead><tbody>' +
        ingredients + '</tbody><tfoot><tr><th>TOTAL</th><th>' + fmt(recipeWeight) + ' kg</th><th></th><th>' +
        money(recipeCost) + '</th></tr></tfoot></table></div>' +
        '<p class="form-help">Required across the current and scheduled future batches: ' + fmt(stageFeedKg) +
        ' kg · Estimated stage feed cost: ' + money(stageFeedCost) + '</p></section>';
    }).join("");
    host.innerHTML = html || '<p class="empty-message">No stage formulas were returned.</p>';
  }

  function renderFutureBatches(result) {
    const host = $("#pcFutureBatchTable");
    if (!host) return;
    const rows = (result.batches || []).map(batch =>
      '<tr><td>' + fmt(batch.batch_number) + '</td><td>' + esc(batch.placement_date) +
      '</td><td>' + esc(batch.harvest_date) + '</td><td>' + esc(batch.house_name) +
      '</td><td>' + fmt(batch.birds_placed) + '</td><td>' + fmt(batch.expected_birds_sold) +
      '</td><td>' + fmt(batch.feed.feed_required_kg) + ' kg</td><td>' + money(batch.feed.feed_cost_ugx) +
      '</td><td>' + money(batch.total_operating_cost_ugx) + '</td><td>' +
      money(batch.sales_revenue_ugx) + '</td><td>' +
      money(batch.estimated_operating_profit_ugx) + '</td></tr>'
    ).join("");
    host.innerHTML = rows
      ? '<table><thead><tr><th>Next batch</th><th>Placement</th><th>Harvest</th><th>House</th>' +
        '<th>Chicks placed</th><th>Expected birds sold</th><th>Feed required</th><th>Feed cost</th>' +
        '<th>Operating cost</th><th>Sales</th><th>Operating profit</th></tr></thead><tbody>' + rows +
        '</tbody></table>'
      : '<p class="empty-message">No future batch can be placed by ' +
        esc(result.placement_window_end_date || "the end of this planning period") +
        (result.next_batch_placement_date
          ? '. The earliest eligible placement date is ' + esc(result.next_batch_placement_date) +
            '. Increase the planning period to include that batch.'
          : '. Review the available poultry houses and forecast dates.') + '</p>';
  }

  function renderProcurement(result) {
    const host = $("#pcProcurementTable");
    if (!host) return;
    const rows = (result.ingredient_procurement || []).map(item =>
      '<tr><td><strong>' + esc(item.ingredient_name) + '</strong></td><td>' +
      fmt(item.required_kg) + ' kg</td><td>' + money(item.weighted_average_price_ugx_per_kg) +
      '</td><td>' + money(item.ingredient_cost_ugx) + '</td></tr>'
    ).join("");
    host.innerHTML = rows
      ? '<table><thead><tr><th>Ingredient</th><th>Total quantity required</th><th>Weighted average price/kg</th><th>Total ingredient cost</th></tr></thead><tbody>' +
        rows + '</tbody><tfoot><tr><th>TOTAL</th><th>' +
        fmt(result.financial_summary.total_feed_required_kg) + ' kg</th><th></th><th>' +
        money(result.financial_summary.total_feed_cost_ugx) +
        '</th></tr></tfoot></table>'
      : '<p class="empty-message">No ingredient requirements are available.</p>';
  }

  function renderCashFlow(result) {
    const host = $("#pcCashFlowTable");
    if (!host) return;
    const rows = (result.monthly_cash_flow || []).map(item =>
      '<tr><td>' + esc(item.month) + '</td><td>' + money(item.feed_cost_ugx) +
      '</td><td>' + money(item.chick_and_other_costs_ugx) + '</td><td>' +
      money(item.capital_investment_ugx) + '</td><td>' + money(item.owner_contribution_ugx) +
      '</td><td>' + money(item.sales_revenue_ugx) + '</td><td>' +
      money(item.net_cash_flow_ugx) + '</td><td>' +
      money(item.cumulative_cash_position_ugx) + '</td><td>' +
      money(item.funding_gap_ugx) + '</td></tr>'
    ).join("");
    host.innerHTML = rows
      ? '<table><thead><tr><th>Month</th><th>Feed expenses</th><th>Chicks & other costs</th>' +
        '<th>Setup / capital</th><th>Farmer contribution</th><th>Sales income</th>' +
        '<th>Net cash flow</th><th>Cumulative position</th><th>Funding gap</th></tr></thead><tbody>' +
        rows + '</tbody></table>'
      : '<p class="empty-message">Monthly cash flow is not available.</p>';
  }

  function renderDailyIntakeReport(result, payload) {
    const host = $("#pcDailyIntakeReport");
    if (!host) return;
    const curve = Array.isArray(payload.daily_intake_kg_per_bird)
      ? payload.daily_intake_kg_per_bird : [];
    const liveBirds = Math.max(0, Number(result.current_batch?.live_birds_at_start || 0));
    const rows = Array.from({ length:50 }, (_, index) => {
      const day = index + 1;
      const intake = num(curve[index]);
      const stage = intakeStageForDay(day);
      const formula = (payload.formulas || []).find(item => item.stage === stage.id);
      const recipeWeight = formula?.items?.reduce((sum, item) => sum + Number(item.quantity_kg || 0), 0) || 0;
      const recipeCost = formula?.items?.reduce((sum, item) =>
        sum + Number(item.quantity_kg || 0) * Number(item.unit_price_ugx_per_kg || 0), 0) || 0;
      const costPerKg = recipeWeight > 0 ? recipeCost / recipeWeight : null;
      const flockKg = intake === null ? null : intake * liveBirds;
      const cost = flockKg === null || costPerKg === null ? null : flockKg * costPerKg;
      return '<tr><td>Day ' + day + '</td><td>' + stage.label + '</td>' +
        '<td>' + (intake === null ? "Not entered" : fmt(intake) + ' kg') + '</td>' +
        '<td>' + (intake === null ? "—" : fmt(intake * 1000) + ' g') + '</td>' +
        '<td>' + fmt(liveBirds) + '</td><td>' +
        (flockKg === null ? "—" : fmt(flockKg) + ' kg') + '</td><td>' +
        (costPerKg === null ? "Not available" : money(costPerKg)) + '</td><td>' +
        (cost === null ? "Not available" : money(cost)) + '</td></tr>';
    }).join("");
    host.innerHTML = '<table class="pc-daily-report"><thead><tr>' +
      '<th>Flock age</th><th>Feeding stage</th><th>Kgs consumed daily/bird</th>' +
      '<th>Equivalent grams/bird/day</th><th>Live birds</th>' +
      '<th>Daily feed for flock</th><th>Formula price/kg</th><th>Cost per day</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p class="form-help">This appendix reproduces the farmer-entered daily feed-intake profile. The live-bird and flock-cost columns are indicative of the current flock at the forecast starting point; future batch calculations use the bird count and mortality schedule for each batch.</p>';
  }

  function renderResult(result, payload) {
    lastResult = result;
    $("#pcResults").hidden = false;
    $("#pcResultTitle").textContent = result.plan_name || "Broiler investment plan";
    $("#pcResultDates").textContent = result.project_location + " · " +
      result.scheduled_batch_count + " total flocks (including current batch) · " +
      result.planning_period_value + " " + result.planning_period_unit +
      " ending " + result.placement_window_end_date +
      " · last forecast harvest " + result.last_scheduled_harvest_date;

    const summary = result.financial_summary || {};
    const totalProjectInvestment = Number(summary.total_project_investment_ugx || 0);
    const farmerContribution = Number(summary.owner_contribution_ugx || 0);
    const farmerContributionPercent = totalProjectInvestment > 0
      ? farmerContribution / totalProjectInvestment * 100
      : null;
    $("#pcSummaryCards").innerHTML = [
      summaryCard("Current batch projected sales", money(result.current_batch?.projected_sales_revenue_ugx)),
      summaryCard("Current batch projected profit", money(result.current_batch?.projected_operating_profit_ugx)),
      summaryCard("Next batches planned", fmt(result.future_batch_count)),
      summaryCard("Total birds expected sold", fmt(summary.expected_birds_sold)),
      summaryCard("Feed for current and future batches", fmt(summary.total_feed_required_kg) + " kg"),
      summaryCard("Full forecast feed cost", money(summary.total_feed_cost_ugx)),
      summaryCard("Full operating cost", money(summary.total_operating_cost_ugx)),
      summaryCard("Setup / capital investment", money(summary.capital_investment_ugx)),
      summaryCard("Total project investment", money(summary.total_project_investment_ugx),
        "Full operating costs plus one-time setup and capital investment"),
      summaryCard("Farmer's own contribution", money(summary.owner_contribution_ugx),
        "Farmer funds entered as available at the start of the plan"),
      summaryCard("Farmer contribution share", farmerContributionPercent === null
        ? "—" : fmt(farmerContributionPercent) + "%",
        "Farmer contribution as a share of total project investment"),
      summaryCard("Spending by end of selected period", money(summary.spend_by_period_end_ugx)),
      summaryCard("Additional money to spend by period end", money(summary.additional_spend_by_period_end_ugx)),
      summaryCard("Sales revenue by period end (actual + expected)", money(summary.revenue_by_period_end_ugx)),
      summaryCard("Projected surplus by period end", money(summary.projected_surplus_by_period_end_ugx)),
      summaryCard("Additional funding needed by period end", money(summary.additional_funding_required_by_period_end_ugx),
        "After expected sales income and the farmer's contribution"),
      summaryCard("Indicative external financing required", money(summary.indicative_financing_required_ugx),
        "Peak projected cash shortfall after farmer contribution and expected sales"),
      summaryCard("Full-cycle project profit after capital", money(summary.projected_project_surplus_after_capital_ugx))
    ].join("");

    const current = result.current_batch || {};
    $("#pcFirstBatchMeta").innerHTML = [
      summaryCard("Current flock", current.name || "Current batch"),
      summaryCard("Age at forecast start", "Day " + fmt(current.current_age_at_start)),
      summaryCard("Live birds at forecast start", fmt(current.live_birds_at_start)),
      summaryCard("Expected harvest date", current.harvest_date),
      summaryCard("Remaining feed to harvest", fmt(current.remaining_feed_required_kg) + " kg"),
      summaryCard("Remaining feed cost", money(current.remaining_feed_cost_ugx))
    ].join("");
    $("#pcCurrentBatchFinance").innerHTML = [
      summaryCard("Actual spending to date", money(current.actual_spend_to_date_ugx)),
      summaryCard("Feed consumed to date", fmt(current.actual_feed_consumed_kg) + " kg"),
      summaryCard("Projected additional mortality", fmt(current.projected_remaining_mortality_percent) + "%"),
      summaryCard("Actual sales to date", money(current.actual_revenue_to_date_ugx)),
      summaryCard("Expected remaining sales", money(current.expected_remaining_sales_revenue_ugx)),
      summaryCard("Expected total current-batch sales", money(current.projected_sales_revenue_ugx)),
      summaryCard("Expected total current-batch cost", money(current.projected_total_cost_ugx)),
      summaryCard("Expected current-batch profit", money(current.projected_operating_profit_ugx))
    ].join("");

    renderFirstBatch(result);
    renderFormulaReport(result, payload);
    const capexItems = Object.entries(payload.capital_cost_breakdown_ugx || {});
    const capexLabels = {
      buildings_and_land:"Land preparation / poultry houses",
      equipment:"Feeders, drinkers and equipment",
      utilities_and_biosecurity:"Water, electricity and biosecurity",
      storage_and_facilities:"Feed store and other facilities"
    };
    $("#pcCapitalBreakdownTable").innerHTML = capexItems.map(([key, value]) =>
      '<div class="pc-capex-row"><span>' + esc(capexLabels[key] || key) +
      '</span><strong>' + money(value) + '</strong></div>'
    ).join("") + '<div class="pc-capex-row pc-capex-total"><span>Total capital investment</span><strong>' +
      money(result.financial_summary.capital_investment_ugx) + '</strong></div>';
    renderFutureBatches(result);
    renderProcurement(result);
    renderCashFlow(result);

    const warnings = result.assumptions_and_warnings || [];
    $("#pcWarnings").innerHTML = warnings.length
      ? warnings.map(item => "<li>" + esc(item) + "</li>").join("")
      : "<li>No additional warnings were returned.</li>";
    renderDailyIntakeReport(result, payload);
    $("#pcSaveBtn").disabled = false;
    $("#pcResults").scrollIntoView({ behavior:"smooth", block:"start" });
  }

  function showSavedPlans(rows) {
    const host = $("#pcSavedPlansList");
    if (!host) return;
    host.innerHTML = rows.length ? rows.map(row =>
      '<div class="pc-saved-plan-item"><div><strong>' + esc(row.plan_name || "Investment plan") +
      '</strong><small>' + esc(row.generated_at || "Saved") + ' · ' + fmt(row.horizon_days) +
      ' days</small></div><div><strong>' + money(row.projected_profit) +
      '</strong><small>Projected surplus after capital</small></div><div><strong>' +
      money(row.projected_financing_required) + '</strong><small>Indicative financing</small></div>' +
      '<button type="button" class="btn btn-outline" data-open-plan="' + esc(row.id) +
      '">Open report</button></div>'
    ).join("") : '<p class="empty-message">No saved investment plans were found.</p>';
    $("#pcSavedPlans").hidden = false;
  }

  async function loadSavedPlans() {
    try {
      setStatus("Loading saved investment plans…");
      const rows = await request("/v1/production-plans");
      showSavedPlans(Array.isArray(rows) ? rows : []);
      setStatus("Your saved investment plans are loaded.", "ready");
    } catch (error) {
      setStatus(error.message || "Could not load saved investment plans.", "warning");
    }
  }

  async function openSavedPlan(planId) {
    try {
      setStatus("Opening saved investment plan…");
      const saved = await request("/v1/production-plans/" + encodeURIComponent(planId));
      if (!saved.result_snapshot) throw new Error("The saved report is missing its calculation snapshot.");
      lastPayload = saved.input_snapshot || null;
      lastResult = saved.result_snapshot;
      renderResult(saved.result_snapshot, saved.input_snapshot || { formulas:[] });
      $("#pcSaveBtn").disabled = true;
      $("#pcSaveBtn").textContent = "Already saved";
      setStatus("Saved original report opened. Current farm records were not changed.", "ready");
    } catch (error) {
      setStatus(error.message || "Could not open the saved investment plan.", "warning");
    }
  }

  async function preview(event) {
    event?.preventDefault();
    setError("");
    const button = $("#pcPreviewBtn");
    button.disabled = true;
    button.textContent = "Calculating…";
    try {
      lastPayload = buildPayload();
      updateIntakeStatus();
      lastResult = await request("/v1/production-plans/preview", {
        method:"POST",
        body:JSON.stringify(lastPayload)
      });
      renderResult(lastResult, lastPayload);
      $("#pcSaveBtn").disabled = false;
      $("#pcSaveBtn").textContent = "Save investment plan";
      setStatus("Investment plan calculated. No operational farm records were changed.", "ready");
    } catch (error) {
      setError(error.message || "The investment plan could not be calculated.");
      setStatus("Review the highlighted planning inputs.", "warning");
      $("#pcSaveBtn").disabled = true;
    } finally {
      button.disabled = false;
      button.textContent = "Generate investment plan";
    }
  }

  async function savePlan() {
    if (!lastPayload || !lastResult) return;
    const button = $("#pcSaveBtn");
    button.disabled = true;
    button.textContent = "Saving…";
    setError("");
    try {
      const response = await request("/v1/production-plans", {
        method:"POST",
        body:JSON.stringify(lastPayload)
      });
      button.textContent = "Plan saved";
      setStatus("Investment plan saved privately. It is separate from operational farm records.", "ready");
      if (response?.result) {
        lastPayload = response.result ? lastPayload : null;
      }
      await loadSavedPlans();
    } catch (error) {
      setError(error.message || "The investment plan could not be saved.");
      setStatus("Saving failed. Your calculated report remains available.", "warning");
      button.disabled = false;
      button.textContent = "Save investment plan";
    }
  }

  function init() {
    if (initialized || !$("#projectCalculatorPage")) return;
    initialized = true;

    $("#pcStartDate").value = localDateValue();
    $("#pcPlanningPeriodValue").value = "12";
    $("#pcPlanningPeriodUnit").value = "months";
    renderFormulaBuilder();
    loadCurrentBatches();
    refreshHouseButtons();

    request("/healthz")
      .then(() => setStatus("Secure investment planner is connected. Your signed-in account is ready.", "ready"))
      .catch(error => setStatus(/sign in|session has expired/i.test(error.message)
        ? "Sign in to use the investment planner."
        : "Investment planner is not responding: " + error.message, "warning"));

    $("#pcPlanForm")?.addEventListener("submit", preview);
    $("#pcPlanForm")?.addEventListener("input", event => {
      if (event.target?.matches("[data-pc-intake-day]")) {
        currentIntakeProfileEdited = true;
        const day = Number(event.target.dataset.pcIntakeDay);
        if (Number.isInteger(day) && day >= 1 && day <= 50) {
          currentIntakeProfile[day - 1] = num(event.target.value);
        }
      }
      updateFormulaCosts();
      updateDailyIntakeCalculations();
      updateIntakeStatus();
      if (["pcDaysToHarvest", "pcCurrentTargetAge", "pcCurrentActualFeedCost",
          "pcBirdsPerBatch", "pcMortality", "pcChickPrice", "pcSellingPrice", "pcAverageWeight"].includes(event.target?.id)) {
        event.target.dataset.autoSource = "false";
      }
      invalidatePreview();
    });
    $("#pcPlanForm")?.addEventListener("change", event => {
      invalidatePreview();
      if (event.target?.id === "pcCurrentBatch") {
        currentIntakeSourceId = $("#pcCurrentBatch").value;
        prefillFromCurrentBatch();
      }
      if (event.target?.id === "pcDaysToHarvest" || event.target?.id === "pcCurrentTargetAge") {
        updateIntakeStatus();
      }
      if (event.target?.id === "pcSellingBasis") {
        applyCurrentBatchPricingBaseline(true);
      }
    });

    $("#pcSaveBtn")?.addEventListener("click", savePlan);
    $("#pcAddHouseBtn")?.addEventListener("click", () => addHouseRow());
    $("#pcHouseRows")?.addEventListener("click", event => {
      const remove = event.target.closest("[data-remove-house]");
      if (!remove) return;
      remove.closest("[data-house-row]")?.remove();
      refreshHouseButtons();
      invalidatePreview();
    });

    $("#pcFormulaBuilder")?.addEventListener("click", event => {
      const add = event.target.closest("[data-add-ingredient]");
      if (add) {
        const stageId = add.dataset.addIngredient;
        const list = $('[data-formula-stage="' + stageId + '"] [data-ingredient-list]');
        list?.insertAdjacentHTML("beforeend", ingredientRowMarkup(stageId));
        invalidatePreview();
        return;
      }
      const remove = event.target.closest("[data-remove-ingredient]");
      if (remove) {
        const card = remove.closest("[data-formula-stage]");
        const list = $("[data-ingredient-list]", card);
        const rows = $$("[data-ingredient-row]", list);
        if (rows.length <= 1) {
          $$("input", rows[0]).forEach(input => input.value = "");
        } else {
          remove.closest("[data-ingredient-row]")?.remove();
        }
        updateFormulaCosts();
        updateDailyIntakeCalculations();
        invalidatePreview();
      }
    });
    $("#pcFormulaBuilder")?.addEventListener("input", () => {
      updateFormulaCosts();
      updateDailyIntakeCalculations();
    });

    $("#pcSavedPlansBtn")?.addEventListener("click", loadSavedPlans);
    $("#pcRefreshSavedBtn")?.addEventListener("click", loadSavedPlans);
    $("#pcSavedPlansList")?.addEventListener("click", event => {
      const button = event.target.closest("[data-open-plan]");
      if (button) openSavedPlan(button.dataset.openPlan);
    });
    $("#pcPrintBtn")?.addEventListener("click", async event => {
      const button = event.currentTarget;
      const report = $("#pcResults");
      if (!report || report.hidden) {
        setError("Generate the investment plan before downloading its PDF.");
        return;
      }

      const pdf = window.FratelBroilerPDF;
      if (!pdf?.downloadElement) {
        setStatus("PDF service is unavailable. Check your internet connection and try again.", "warning");
        return;
      }

      button.disabled = true;
      button.textContent = "Creating PDF...";
      try {
        await pdf.downloadElement(
          report,
          "FratelAgriPredict_Broiler_Investment_Plan_" + localDateValue() + ".pdf",
          { orientation: "landscape" }
        );
        setStatus("Investment plan PDF downloaded.", "ready");
      } catch (error) {
        setStatus("Could not create PDF: " + (error?.message || "Please try again."), "warning");
      } finally {
        button.disabled = false;
        button.textContent = "Download PDF";
      }
    });
    document.addEventListener("agripredict:broiler-data-loaded", refreshCurrentBatches);
    document.addEventListener("agripredict:broiler-data-updated", refreshCurrentBatches);
    document.addEventListener("click", event => {
      if (event.target.closest('[data-view="project-calculator"]')) refreshCurrentBatches();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once:true });
  } else {
    init();
  }
})();

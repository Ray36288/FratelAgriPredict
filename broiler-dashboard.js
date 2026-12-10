/* =========================================================
   FRATEL-AGRIPREDICT — BROILER MANAGEMENT
   Matches broiler-dashboard.html
   Storage: authenticated Supabase only
========================================================= */

(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const today = () => {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const makeId = () =>
    globalThis.crypto?.randomUUID?.() ||
    `record-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const number = value => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const money = value =>
    `UGX ${Math.round(number(value)).toLocaleString("en-UG")}`;

  const formatNumber = value =>
    number(value).toLocaleString("en-UG", {
      maximumFractionDigits: 2
    });

  const dateSerial = value => {
    const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T.*$)/);
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const stamp = Date.UTC(year, month - 1, day);
    const check = new Date(stamp);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
    return Math.floor(stamp / 86400000);
  };

  const isoDate = value => {
    const match = String(value || "").trim().match(/^(\d{4}-\d{2}-\d{2})(?:$|T.*$)/);
    return match && dateSerial(match[1]) != null ? match[1] : "";
  };

  const formatDate = value => {
    if (!value) return "Not recorded";
    const dateValue = isoDate(value);
    if (!dateValue) return String(value);
    const date = new Date(dateValue + "T00:00:00");
    return Number.isNaN(date.getTime())
      ? dateValue
      : date.toLocaleDateString("en-UG", {
          day: "numeric",
          month: "short",
          year: "numeric"
        });
  };

  const addDaysToISODate = (value, days) => {
    const serial = dateSerial(value);
    if (serial == null || !Number.isFinite(Number(days))) return null;
    const date = new Date((serial + Number(days)) * 86400000);
    return [
      date.getUTCFullYear(),
      String(date.getUTCMonth() + 1).padStart(2, "0"),
      String(date.getUTCDate()).padStart(2, "0")
    ].join("-");
  };

  const escapeHTML = value =>
    String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[character]);

  function notify(message) {
    const element = $("#appNotification");

    if (!element) {
      alert(message);
      return;
    }

    element.textContent = message;
    element.hidden = false;

    clearTimeout(notify.timer);

    notify.timer = setTimeout(() => {
      element.hidden = true;
    }, 3500);
  }

  function readData() {
    // Farm records are hydrated from Supabase during initialise().
    return { batches: [] };
  }

  let data = readData();
  let activeBatchId = "";
  // Read-only bridge for the forecasting module. It always exposes the
  // same in-memory batch records used by the dashboard itself.
  window.FratelAgriPredictDashboard = {
    getBatches: () => Array.isArray(data.batches) ? data.batches : [],
    getData: () => data,
    getFeedForecast: (batchId, days) => {
      const batch = data.batches.find(item => String(item.id) === String(batchId));
      if (!batch) return null;
      const estimate = estimateBatchFeed(batch, days);
      return {
        batchId: batch.id,
        currentAge: estimate.stats?.age ?? null,
        estimatedTargetAge: estimate.stats?.targetAge ?? null,
        forecastDays: estimate.forecastDays ?? null,
        projectedFeedRequirement: estimate.projected,
        knownProjectedFeed: estimate.knownProjected ?? 0,
        projectedBirds: estimate.birds ?? 0,
        missingDays: estimate.missingDays || [],
        dailyRows: estimate.dailyRows || [],
        remainingDays: estimate.stats?.remainingDays ?? null
      };
    },
    getFeedAvailabilityForecast: (batchId, days) => {
      const requestedDays = Math.min(3650, Math.max(1, Math.floor(Number(days) || 1)));
      const active = data.batches.filter(batch => {
        const status = String(batch.status || "active").toLowerCase();
        return !["completed", "closed", "harvested", "inactive"].includes(status) && batch.active !== false;
      });
      const selected = batchId && batchId !== "all"
        ? active.filter(batch => String(batch.id) === String(batchId))
        : active;
      const results = selected.map(batch => {
        const basis = flockDateBasis(batch);
        const stats = calculate(batch);
        if (!basis || !basis.ageConfirmed || stats.age == null) {
          return {batchId:batch.id,batchName:batch.name||"Unnamed batch",reason:"Record the actual initial age and placement date in Batch Information.",dailyRows:[],missingDays:[]};
        }
        const profile = feedIntakeProfile(batch);
        const dailyRows = [];
        const missingDays = [];
        for (let offset = 0; offset < requestedDays; offset++) {
          const age = stats.age + offset;
          const intake = profile[age - 1];
          if (!Number.isFinite(intake) || intake <= 0) {
            missingDays.push(age);
            continue;
          }
          const forecastDate = addDaysToISODate(today(), offset);
          const birds = birdCountOnDate(batch, forecastDate);
          const dailyRequirementKg = birds * intake;
          const consumedToday = offset === 0
            ? getRecords(batch).filter(record => record.type === "feed" && isoDate(record.date) === forecastDate)
                .reduce((sum, record) => sum + Math.max(0, number(record.quantity)), 0)
            : 0;
          const stage = feedStageForAge(age);
          dailyRows.push({
            date:forecastDate,age,birds,intakeKgPerBird:intake,
            dailyRequirementKg,consumedFeedKg:consumedToday,
            feedKg:Math.max(0,dailyRequirementKg-consumedToday),
            stageId:stage?.id||"",stage:stage?.name||"Unknown stage"
          });
        }
        return {batchId:batch.id,batchName:batch.name||"Unnamed batch",currentAge:stats.age,
          liveBirds:birdCountOnDate(batch,today()),dailyRows,missingDays};
      });
      return {days:requestedDays,batches:results};
    },
    getFarmSnapshot: (batchId, daysToCompletion) => {
      const batch = data.batches.find(item => String(item.id) === String(batchId));
      if (!batch) return null;
      const stats = calculate(batch);
      const defaultDays = Math.max(0, Number(stats.remainingDays) || 0);
      const requestedDays = daysToCompletion == null || String(daysToCompletion).trim() === ""
        ? defaultDays
        : Math.min(3650, Math.max(0, Math.floor(Number(daysToCompletion) || 0)));
      const estimate = estimateBatchFeedRange(batch, requestedDays, true, true);
      const stageCost = estimateStageFeedCost(estimate.dailyRows || []);
      const todayDate = today();
      const records = getRecords(batch);
      const feedRecords = records.filter(record =>
        record.type === "feed" && isoDate(record.date) && isoDate(record.date) <= todayDate
      );
      const feedConsumedKg = feedRecords.reduce((sum, record) => sum + Math.max(0, number(record.quantity)), 0);
      const feedSpendKnown = feedRecords.length > 0 && feedRecords.every(record =>
        number(record.totalCost) > 0 || number(record.unitPrice) > 0
      );
      const feedSpentValue = feedSpendKnown
        ? feedRecords.reduce((sum, record) => {
            const qty = Math.max(0, number(record.quantity));
            const recordedCost = number(record.totalCost);
            return sum + (recordedCost > 0 ? recordedCost : qty * Math.max(0, number(record.unitPrice)));
          }, 0)
        : null;
      let allocatedFeedRemainingKg = 0;
      try {
        allocatedFeedRemainingKg = Math.max(0, number(window.AgriPredictFeed?.batchFeedSummary?.(batch.id)?.remainingAllocated));
      } catch (_) {}
      const completeFeedRequirement = estimate.projected != null && !(estimate.missingDays || []).length;
      const completeFeedCost = completeFeedRequirement && stageCost.cost != null;
      return {
        batchId: batch.id,
        batchName: batch.name || "Unnamed batch",
        currentAge: stats.age ?? null,
        targetAge: stats.targetAge ?? null,
        remainingDays: stats.remainingDays ?? null,
        daysToCompletion: requestedDays,
        liveBirds: birdCountOnDate(batch, todayDate),
        feedConsumedKg,
        feedSpentValue,
        feedSpendKnown,
        remainingFeedRequirementKg: completeFeedRequirement ? estimate.projected : null,
        knownRemainingFeedKg: estimate.knownProjected ?? 0,
        remainingFeedCost: completeFeedCost ? stageCost.cost : null,
        allocatedFeedRemainingKg,
        additionalFeedRequiredKg: completeFeedRequirement
          ? Math.max(0, estimate.projected - allocatedFeedRemainingKg)
          : null,
        missingDays: estimate.missingDays || [],
        missingCostStages: stageCost.missingStages || [],
        forecastDays: estimate.forecastDays ?? 0,
        dailyRows: estimate.dailyRows || [],
        adjustedDays: requestedDays !== defaultDays
      };
    },
    getProjectCalculatorBatch: (batchId) => {
      const batch = data.batches.find(item => String(item.id) === String(batchId));
      if (!batch) return null;
      const stats = calculate(batch);
      const feedRecords = Array.isArray(stats.feedRecords) ? stats.feedRecords : [];
      const feedSpendKnown = feedRecords.length > 0 && feedRecords.every(record =>
        number(record.totalCost) > 0 || number(record.unitPrice) > 0
      );
      const actualFeedCost = feedSpendKnown
        ? feedRecords.reduce((sum, record) => {
            const quantity = Math.max(0, number(record.quantity));
            const recorded = number(record.totalCost);
            return sum + (recorded > 0 ? recorded : quantity * Math.max(0, number(record.unitPrice)));
          }, 0)
        : null;
      const basis = flockDateBasis(batch);
      return {
        id: batch.id,
        name: batch.name || "Unnamed batch",
        status: batch.status || "active",
        placement_date: batch.placementDate || "",
        age_basis_date: basis?.date || "",
        age_basis_kind: basis?.kind || "",
        age_confirmed: Boolean(basis?.ageConfirmed),
        initial_age_days: batch.initialAgeDays || (basis?.ageConfirmed ? basis.initialAgeDays : null),
        current_age_days: stats.age ?? null,
        target_age_days: stats.targetAge ?? null,
        initial_birds: number(batch.initialBirds),
        live_birds: number(stats.alive),
        mortality_birds: number(stats.mortality),
        birds_sold: number(stats.sold),
        actual_feed_consumed_kg: number(stats.feedConsumed),
        actual_chick_cost_ugx: number(stats.chickCost),
        chick_price_per_bird_ugx: number(batch.chickCost),
        actual_mortality_percent: number(batch.initialBirds) > 0
          ? number(stats.mortality) / number(batch.initialBirds) * 100
          : null,
        average_sale_price_per_bird_ugx: number(stats.sold) > 0
          ? number(stats.revenue) / number(stats.sold)
          : null,
        latest_average_weight_kg: number(stats.latestWeight?.averageWeight) > 0
          ? number(stats.latestWeight.averageWeight)
          : null,
        average_sale_price_per_kg_ugx: number(stats.sold) > 0 &&
          number(stats.latestWeight?.averageWeight) > 0
          ? number(stats.revenue) / (number(stats.sold) * number(stats.latestWeight.averageWeight))
          : null,
        actual_feed_cost_ugx: actualFeedCost,
        actual_feed_cost_known: feedSpendKnown,
        actual_other_costs_ugx: number(stats.expenses) + number(stats.healthCost),
        actual_sales_revenue_ugx: number(stats.revenue),
        house_name: String(batch.house || batch.houseName || batch.house_name || ""),
        daily_intake_kg_per_bird: Array.isArray(batch.dailyFeedIntakeKgPerBird)
          ? batch.dailyFeedIntakeKgPerBird.slice()
          : []
      };
    },
    calculateBirdSaleAmount,
    getSellingPriceAtDate
  };
  let editingBatchId = null;
  let editingSaleId = null;
  let selectedPriceCategory = "feed";

  function normaliseBatch(batch) {
    batch.records = Array.isArray(batch.records)
      ? batch.records
      : [];

    batch.priceChanges = Array.isArray(batch.priceChanges)
      ? batch.priceChanges
      : Array.isArray(batch.feedPrices)
        ? batch.feedPrices
        : Array.isArray(batch.feed_prices)
          ? batch.feed_prices
          : [];

    batch.placementDate = isoDate(batch.placementDate);
    delete batch.targetMarketDate;
    const initialAgeDays = Number(batch.initialAgeDays);
    batch.initialAgeDays = Number.isInteger(initialAgeDays) && initialAgeDays >= 1 ? initialAgeDays : null;
    batch.hatchDate = batch.initialAgeDays != null && batch.placementDate
      ? addDaysToISODate(batch.placementDate, 1 - batch.initialAgeDays)
      : isoDate(batch.hatchDate);
    batch.id ||= makeId();

    return batch;
  }

  function flockDateBasis(batch) {
    const placementDate = isoDate(batch?.placementDate);
    const initialAgeDays = Number(batch?.initialAgeDays);
    if (placementDate && Number.isInteger(initialAgeDays) && initialAgeDays >= 1) {
      return { date: placementDate, kind: "placement", initialAgeDays, ageConfirmed: true };
    }
    const hatchDate = isoDate(batch?.hatchDate);
    if (hatchDate) return { date: hatchDate, kind: "hatch", initialAgeDays: 1, ageConfirmed: false };
    if (placementDate) return { date: placementDate, kind: "placement", initialAgeDays: 1, ageConfirmed: false };
    return null;
  }

  function targetHarvestDate(batch, targetAge) {
    const basis = flockDateBasis(batch);
    const age = Number(targetAge);
    if (!basis || !Number.isInteger(age) || age < basis.initialAgeDays) return null;
    return addDaysToISODate(basis.date, age - basis.initialAgeDays);
  }

  data.batches = data.batches.map(normaliseBatch);

  let cloudSaveQueue = Promise.resolve();

  function saveData() {
    const task = cloudSaveQueue.catch(() => {}).then(async () => {
      if (!window.FratelCloud) throw new Error("The cloud data service is not loaded.");
      const { user } = await window.FratelCloud.ready();
      if (data.ownerId && data.ownerId !== user.id) {
        throw new Error("These broiler records belong to a different farmer account. Reload before saving.");
      }
      data.ownerId = user.id;
      for (const batch of data.batches) {
        const saved = await window.FratelCloud.saveLivestockBatch(batch, "broiler");
        batch.cloudId = saved.cloudId;
        batch.ownerId = user.id;
      }
      document.dispatchEvent(new CustomEvent("agripredict:broiler-data-updated"));
      return true;
    });
    cloudSaveQueue = task;
    task.catch(error => {
      console.error("Broiler cloud save failed:", error);
      notify("Cloud save failed. Your changes were not confirmed as saved: " + (error.message || "Check your connection."));
    });
    return task;
  }

  function getBatch() {
    return data.batches.find(batch => batch.id === activeBatchId) || null;
  }

  function getRecords(batch = getBatch()) {
    if (!batch) return [];
    const saved = Array.isArray(batch.records) ? [...batch.records] : [];
    const feedState = window.AgriPredictFeed?.state || {};
    const allocations = Array.isArray(feedState.allocations) ? feedState.allocations : [];
    const formulas = Array.isArray(feedState.formulas) ? feedState.formulas : [];
    const canonicalById = new Map(
      (Array.isArray(feedState.consumption) ? feedState.consumption : [])
        .filter(record => record.type === "feed" && record.batchId === batch.id)
        .map(record => [String(record.id), record])
    );
    const normalisedSaved = saved.map(record => {
      const canonical = record.type === "feed" ? canonicalById.get(String(record.id)) : null;
      if (record.type === "feed" && ["feed-management", "feed-consumption"].includes(record.source) && !canonical) return null;
      if (!canonical) return record;
      const allocation = allocations.find(item => item.id === canonical.allocationId);
      const formula = formulas.find(item => item.id === allocation?.formulaId);
      const unitPrice = number(allocation?.costPerKg);
      return {
        ...record, date: canonical.date, quantity: number(canonical.quantity),
        feedType: formula?.name || record.feedType || "Feed Management allocation",
        unitPrice, totalCost: number(canonical.quantity) * unitPrice,
        source: "feed-consumption", notes: canonical.notes || record.notes || "Recorded feed consumption"
      };
    });
    const activeSavedRecords = normalisedSaved.filter(Boolean);
    const savedIds = new Set(activeSavedRecords.map(record => String(record.id)));
    const missingFeedRecords = [...canonicalById.values()]
      .filter(record => !savedIds.has(String(record.id)))
      .map(record => {
        const allocation = allocations.find(item => item.id === record.allocationId);
        const formula = formulas.find(item => item.id === allocation?.formulaId);
        const unitPrice = number(allocation?.costPerKg);
        return {
          id: record.id, type: "feed", date: record.date, quantity: number(record.quantity),
          feedType: formula?.name || "Feed Management allocation",
          unitPrice, totalCost: number(record.quantity) * unitPrice,
          source: "feed-consumption", notes: record.notes || "Recorded feed consumption"
        };
      });
    return [...activeSavedRecords, ...missingFeedRecords].sort((a, b) =>
      String(b.date || "").localeCompare(String(a.date || ""))
    );
  }

  function ageOf(batch) {
    const basis = flockDateBasis(batch);
    if (!basis) return null;
    const started = dateSerial(basis.date);
    const current = dateSerial(today());
    if (started == null || current == null) return null;
    const elapsedDays = current - started;
    const ageAtBasis = Number.isInteger(basis.initialAgeDays) && basis.initialAgeDays >= 1
      ? basis.initialAgeDays
      : 1;
    return Math.max(0, ageAtBasis + elapsedDays);
  }

  function calculate(batch = getBatch()) {
    if (!batch) return {};

    const records = getRecords(batch);

    const mortality = records
      .filter(record => record.type === "mortality")
      .reduce((sum, record) => sum + number(record.quantity), 0);

    const sold = records
      .filter(record => record.type === "sale")
      .reduce((sum, record) => sum + number(record.quantity), 0);

    const feedRecords = records.filter(record => record.type === "feed");

    const feedConsumed = feedRecords.reduce(
      (sum, record) => sum + number(record.quantity),
      0
    );

    const expenses = records
      .filter(record => record.type === "expense")
      .reduce((sum, record) => sum + number(record.amount), 0);

    const chickCost =
      number(batch.initialBirds) * number(batch.chickCost);

    const feedCost = feedRecords.reduce((sum, record) => {
      const recordedCost = number(record.totalCost);

      return sum + (
        recordedCost ||
        number(record.quantity) * number(record.unitPrice)
      );
    }, 0);

    const healthCost = records
      .filter(record => record.type === "health")
      .reduce((sum, record) => sum + number(record.cost), 0);

    const revenue = records
      .filter(record => record.type === "sale")
      .reduce((sum, record) => sum + number(record.amount), 0);

    const totalCosts = chickCost + expenses + feedCost + healthCost;

    const initialBirds = number(batch.initialBirds);
    // Use the dated flock balance everywhere so additions and transfers are included.
    const alive = birdCountOnDate(batch, today());

    const survival = initialBirds > 0
      ? (alive / initialBirds) * 100
      : 0;

    const weights = records
      .filter(record => record.type === "weight" && number(record.averageWeight) > 0 &&
        /^\\d{4}-\\d{2}-\\d{2}$/.test(String(record.date || "")))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));

    const latestWeight = weights.length
      ? weights[weights.length - 1]
      : null;

    const age = ageOf(batch);
    const rawTargetAge = Number(batch.targetAgeDays);
    const targetAge = Number.isInteger(rawTargetAge) && rawTargetAge > 0 ? rawTargetAge : null;
    const remainingDays = age != null && targetAge != null
      ? Math.max(0, targetAge - age)
      : null;

    return {
      records,
      mortality,
      sold,
      alive,
      survival,
      feedConsumed,
      feedRecords,
      weights,
      latestWeight,
      expenses,
      chickCost,
      feedCost,
      healthCost,
      totalCosts,
      revenue,
      profit: revenue - totalCosts,
      age,
      targetAge,
      remainingDays
    };
  }

  /* =======================================================
     NAVIGATION
  ======================================================= */

  function navigate(view) {
    const page = $(`[data-page="${view}"]`);

    if (!page) {
      console.warn("Unknown page:", view);
      return;
    }

    $$(".app-page").forEach(section => {
      section.classList.toggle("active", section === page);
    });

    $$("[data-view]").forEach(button => {
      button.classList.toggle(
        "active",
        button.dataset.view === view
      );
    });

    $("#appSidebar")?.classList.remove("open");

    if (view === "overview" || view === "home") renderDashboard();
    if (view === "daily-records") renderActivity();
    if (view === "growth") renderGrowth();
    if (view === "predictions") renderPredictions();
    if (view === "variables") renderFeedIntakeProfile(getBatch());
    if (view === "financials") renderFinancials();
    if (view === "capex") window.FratelBroilerCapex?.refresh?.().catch(error => notify(error.message || "CAPEX assets could not be loaded."));
    if (view === "health") renderHealth();
    if (view === "feed") renderFeed();
    if (view === "prices") renderPrices();
    if (view === "batch-settings") renderBatchSettings();
  }

  document.addEventListener("click", event => {
    const viewButton = event.target.closest("[data-view]");

    if (viewButton) {
      event.preventDefault();
      navigate(viewButton.dataset.view);
    }
  });

  /* =======================================================
     BATCH CREATION AND EDITING
  ======================================================= */

  function showSetup(editBatch = null) {
    editingBatchId = editBatch?.id || null;

    const form = $("#batchSetupForm");
    form.reset();

    $("#setupError").textContent = "";

    const values = editBatch || {};

    [
      "name",
      "house",
      "breed",
      "supplier",
      "initialBirds",
      "initialAgeDays",
      "placementDate",
      "chickCost",
      "initialWeight",
      "targetAgeDays",
      "targetWeight",
      "expectedPrice",
      "priceBasis",
      "notes"
    ].forEach(name => {
      const field = form.elements[name];
      if (!field) return;
      field.value = values[name] ?? "";
    });

    const submit = form.querySelector('[type="submit"]');
    const cancelButton = $("#cancelBatchSetupBtn");
    if (cancelButton) cancelButton.hidden = data.batches.length === 0;

    submit.innerHTML = editBatch
      ? 'Save changes <span aria-hidden="true">→</span>'
      : 'Create batch <span aria-hidden="true">→</span>';

    updateCalculatedHatchDatePreview();
    $("#setupView").hidden = false;
    $("#workspaceView").hidden = true;

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateCalculatedHatchDatePreview() {
    const placementDate = $("#placementDate")?.value || "";
    const initialAgeDays = Number($("#initialAgeDays")?.value);
    const preview = $("#calculatedHatchDate");
    if (!preview) return;
    const validAge = Number.isInteger(initialAgeDays) && initialAgeDays >= 1;
    const hatchDate = placementDate && validAge ? addDaysToISODate(placementDate, 1 - initialAgeDays) : null;
    preview.textContent = hatchDate ? formatDate(hatchDate) : "Enter a placement date and initial age to calculate the hatch date.";

    const targetDatePreview = $("#calculatedTargetHarvestDate");
    const targetAgeDays = Number($("#targetAgeDays")?.value);
    const validTargetAge = Number.isInteger(targetAgeDays) && validAge && targetAgeDays >= initialAgeDays;
    const targetDate = placementDate && validTargetAge
      ? addDaysToISODate(placementDate, targetAgeDays - initialAgeDays)
      : null;
    if (targetDatePreview) {
      targetDatePreview.textContent = targetDate
        ? formatDate(targetDate)
        : "Enter a target age equal to or greater than the initial age to calculate harvest date.";
    }
  }

  function openWorkspace() {
    $("#setupView").hidden = true;
    $("#workspaceView").hidden = false;

    populateBatchSelect();
    renderDashboard();
    navigate("home");
  }

  function populateBatchSelect() {
    const select = $("#batchSelect");

    select.innerHTML = "";

    if (!data.batches.length) {
      select.innerHTML = '<option value="">No batches</option>';
      return;
    }

    data.batches.forEach(batch => {
      const option = document.createElement("option");

      option.value = batch.id;
      option.textContent = batch.name || "Unnamed batch";
      option.selected = batch.id === activeBatchId;

      select.appendChild(option);
    });
  }

  async function createOrUpdateBatch(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());

    const initialBirds = number(values.initialBirds);

    if (!values.name.trim()) {
      $("#setupError").textContent = "Enter a batch name.";
      return;
    }

    if (initialBirds < 1) {
      $("#setupError").textContent = "Enter a valid number of chicks.";
      return;
    }

    if (!values.placementDate || dateSerial(values.placementDate) == null) {
      $("#setupError").textContent = "Select a valid placement date at this farm.";
      return;
    }

    const initialAgeDays = Number(values.initialAgeDays);
    if (!Number.isInteger(initialAgeDays) || initialAgeDays < 1) {
      $("#setupError").textContent = "Enter the chicks' actual age in whole days when they arrived at this farm. Day-old chicks are 1 day old.";
      return;
    }

    const targetAgeDays = Number(values.targetAgeDays);
    if (!Number.isInteger(targetAgeDays) || targetAgeDays < 1) {
      $("#setupError").textContent = "Enter the farmer's target harvest age as a whole number of days.";
      return;
    }
    if (targetAgeDays < initialAgeDays) {
      $("#setupError").textContent = "Target harvest age cannot be lower than the chicks' initial age at placement.";
      return;
    }

    let batch;

    if (editingBatchId) {
      batch = data.batches.find(item => item.id === editingBatchId);

      if (!batch) {
        $("#setupError").textContent = "The batch could not be found.";
        return;
      }

      Object.assign(batch, values);
    } else {
      batch = {
        id: makeId(),
        records: [],
        priceChanges: [],
        createdAt: new Date().toISOString(),
        ...values
      };

      data.batches.push(batch);
    }

    batch.initialBirds = initialBirds;
    batch.chickCost = number(values.chickCost);
    batch.placementDate = values.placementDate;
    batch.initialAgeDays = initialAgeDays;
    batch.hatchDate = addDaysToISODate(values.placementDate, 1 - initialAgeDays);
    batch.initialWeight = number(values.initialWeight);
    batch.targetAgeDays = targetAgeDays;
    batch.targetAgeConfirmed = true;
    batch.targetWeight = number(values.targetWeight);
    batch.expectedPrice = number(values.expectedPrice);
    batch.priceBasis = values.priceBasis || "bird";

    activeBatchId = batch.id;
    editingBatchId = null;

    try {
      await saveData();
      openWorkspace();
      notify("Batch saved securely to your farm account.");
    } catch (error) {
      $("#setupError").textContent = "The batch could not be saved online: " + (error.message || "Please try again.");
    }
  }

  const batchSetupForm = $("#batchSetupForm");
  const refreshDatePreview = event => {
    if (["placementDate", "initialAgeDays", "targetAgeDays"].includes(event.target.name)) {
      updateCalculatedHatchDatePreview();
    }
  };
  batchSetupForm.addEventListener("input", refreshDatePreview);
  batchSetupForm.addEventListener("change", refreshDatePreview);
  batchSetupForm.addEventListener("submit", createOrUpdateBatch);

  $("#addBatchBtn")?.addEventListener("click", () => showSetup());
  $("#settingsAddBatchBtn")?.addEventListener("click", () => showSetup());
  $("#cancelBatchSetupBtn")?.addEventListener("click", () => {
    if (data.batches.length) openWorkspace();
    else notify("Create your first batch to open the workspace.");
  });

  $("#editBatchBtn")?.addEventListener("click", () => {
    const batch = getBatch();

    if (batch) showSetup(batch);
  });

  $("#batchSelect")?.addEventListener("change", async event => {
    if (!data.batches.some(batch => batch.id === event.target.value)) return;

    activeBatchId = event.target.value;
    try { await saveData(); } catch (error) { notify("Could not save active batch selection: " + error.message); return; }
    renderDashboard();
    const activePage = $(".app-page.active")?.dataset.page;
    if (activePage !== "home" && activePage !== "overview") renderCurrentPage();

    notify("Active batch changed.");
  });

  /* =======================================================
     RECORD MODAL
  ======================================================= */

  const recordDefinitions = {
    feed: {
      title: "Record feed intake",
      fields: [
        ["date", "Date", "date", "required"],
        ["allocationId", "Batch allocation", "select", "required", []],
        ["quantity", "Quantity consumed (kg)", "number", "required"],
        ["notes", "Notes", "textarea", ""]
      ]
    },

    weight: {
      title: "Record bird weight",
      fields: [
        ["date", "Measurement date", "date", "required"],
        ["sampleSize", "Number of birds sampled", "number", ""],
        ["averageWeight", "Average weight (kg)", "number", "required"],
        ["notes", "Notes", "textarea", ""]
      ]
    },

    mortality: {
      title: "Record mortality",
      fields: [
        ["date", "Date", "date", "required"],
        ["quantity", "Number of birds lost", "number", "required"],
        ["cause", "Possible cause", "text", ""],
        ["notes", "Observations", "textarea", ""]
      ]
    },

    health: {
      title: "Record health event",
      fields: [
        ["date", "Date", "date", "required"],
        ["eventType", "Event type", "select", "required", ["Vaccination", "Treatment", "Medication", "Disease", "Other"]],
        ["description", "Description", "text", "required"],
        ["quantity", "Birds affected", "number", ""],
        ["cost", "Cost (UGX)", "number", ""],
        ["notes", "Notes", "textarea", ""]
      ]
    },

    expense: {
      title: "Record farm expense",
      fields: [
        ["date", "Date", "date", "required"],
        ["category", "Expense category", "select", "required", ["Labour", "Electricity", "Water", "Bedding", "Transport", "Equipment", "Medication", "Other"]],
        ["description", "Description", "text", "required"],
        ["amount", "Amount (UGX)", "number", "required"],
        ["notes", "Notes", "textarea", ""]
      ]
    },

    sale: {
      title: "Record bird sale",
      fields: [
        ["date", "Sale date", "date", "required"],
        ["quantity", "Number of birds sold", "number", "required"],
        ["unitPrice", "Selling price per bird (UGX)", "number", "required"],
        ["amount", "Calculated total sale value (UGX)", "number", ""],
        ["customer", "Customer", "text", ""],
        ["notes", "Notes", "textarea", ""]
      ]
    },

    feed_price: {
      title: "Change a farm price",
      fields: [
        ["date", "Effective date", "date", "required"],
        ["category", "Price category", "select", "required", ["Feed", "Chick", "Other input", "Selling"]],
        ["item", "Item / feed type", "text", "required"],
        ["supplier", "Supplier / source", "text", ""],
        ["price", "New price (UGX)", "number", "required"],
        ["unit", "Price unit", "select", "", ["Per kg", "Per bird", "Per bag", "Per item"]],
        ["notes", "Notes", "textarea", ""]
      ]
    }
  };

  function fieldHTML(field, recordType = "") {
    const [name, label, type, required, options] = field;
    const fieldId = `record-${name}`;
    const requiredAttribute = required === "required" ? "required" : "";
    const defaultValue = name === "date" ? today() : "";
    let control = "";

    if (type === "select") {
      const optionHTML = (options || []).map(option => {
        const value = typeof option === "object" ? option.value : option;
        const text = typeof option === "object" ? option.label : option;
        return '<option value="' + escapeHTML(value) + '">' + escapeHTML(text) + '</option>';
      }).join("");
      control = '<select id="' + fieldId + '" name="' + name + '" ' + requiredAttribute + '>' +
        '<option value="">Select ' + escapeHTML(label.toLowerCase()) + '</option>' + optionHTML + '</select>';
    } else if (type === "textarea") {
      control = `<textarea id="${fieldId}" name="${name}" rows="3" ${requiredAttribute}></textarea>`;
    } else {
      const calculatedSaleTotal = recordType === "sale" && name === "amount";
      control = `<input id="${fieldId}" type="${type}" name="${name}" ${type === "number" ? 'min="0" step="any"' : ""} value="${defaultValue}" ${requiredAttribute} ${calculatedSaleTotal ? 'readonly aria-readonly="true" aria-live="polite" placeholder="Calculated automatically" class="sale-calculated-field"' : ""}>`;
    }

    const saleHelp = recordType === "sale" && name === "amount"
      ? '<small id="recordSaleCalculation" class="sale-calculation-help" aria-live="polite">Total = number of birds × selling price per bird.</small><small id="recordSalePriceSource" class="sale-price-source" aria-live="polite"></small>'
      : "";
    return `<div class="form-field"><label for="${fieldId}">${escapeHTML(label)}</label>${control}${saleHelp}</div>`;
  }

  async function openRecord(type, category = "") {
    const definition = recordDefinitions[type];

    if (!definition) {
      notify("This record type is not supported.");
      return;
    }

    if (!getBatch()) {
      notify("Create or select a batch first.");
      return;
    }

    if (type === "feed_price" && category) {
      selectedPriceCategory = category;
    }

    editingSaleId = null;
    delete $("#recordForm").dataset.feedConsumptionEdit;
    let fields = definition.fields;
    if (type === "feed") {
      const feedApp = window.AgriPredictFeed;
      if (typeof feedApp?.hydrate === "function") await feedApp.hydrate();
      const allocations = (feedApp?.state?.allocations || [])
        .filter(allocation => allocation.batchId === getBatch()?.id &&
          typeof feedApp.allocationRemaining === "function" &&
          feedApp.allocationRemaining(allocation) > 0.000001)
        .map(allocation => {
          const formula = feedApp.state.formulas.find(item => item.id === allocation.formulaId);
          const remaining = feedApp.allocationRemaining(allocation);
          return {
            value: allocation.id,
            label: (formula?.name || "Allocated feed") + " · " +
              remaining.toLocaleString("en-UG", {maximumFractionDigits: 2}) + " kg remaining"
          };
        });
      if (!allocations.length) {
        notify("This batch has no feed remaining in its allocations. Allocate feed in Feed Management before recording consumption.");
        return;
      }
      fields = definition.fields.map(field =>
        field[0] === "allocationId" ? [...field.slice(0, 4), allocations] : field
      );
    }

    $("#modalTitle").textContent = definition.title;
    delete $("#recordForm").dataset.feedConsumptionEdit;
    $("#recordFields").innerHTML = fields.map(field => fieldHTML(field, type)).join("");

    if (type === "sale") bindBirdSaleCalculator(getBatch());

    const categoryField = $("#recordFields [name='category']");

    if (type === "feed_price" && categoryField) {
      const categoryMap = {
        feed: "Feed",
        chick: "Chick",
        input: "Other input",
        selling: "Selling"
      };

      categoryField.value = categoryMap[selectedPriceCategory] || "Feed";
    }

    $("#recordError").textContent = "";
    $("#recordModal").hidden = false;

    $("#recordFields input, #recordFields select, #recordFields textarea")
      ?.focus();
  }

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-record]");

    if (button) {
      openRecord(button.dataset.record).catch(error => notify(error.message || "Could not open the record form."));
    }
  });

  $$("[data-close]").forEach(button => {
    button.addEventListener("click", closeModal);
  });

  function closeModal() {
    $("#recordModal").hidden = true;
    editingSaleId = null;
    delete $("#recordForm").dataset.feedConsumptionEdit;
  }

  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeModal();
  });

  $("#recordForm").addEventListener("submit", async event => {
    event.preventDefault();

    const batch = getBatch();

    if (!batch) {
      $("#recordError").textContent = "No active batch selected.";
      return;
    }

    const values = Object.fromEntries(
      new FormData(event.currentTarget).entries()
    );

    const editConsumptionId = event.currentTarget.dataset.feedConsumptionEdit;
    if (editConsumptionId) {
      try {
        const updated = await window.AgriPredictFeed.updateConsumption(editConsumptionId, {
          date: values.date || today(),
          quantity: number(values.quantity),
          notes: values.notes || ""
        });
        await window.AgriPredictFeedUI.syncConsumptionToBroiler(updated);
        delete event.currentTarget.dataset.feedConsumptionEdit;
        closeModal();
        renderDashboard();
        renderCurrentPage();
        notify("Feed consumption updated across Feed Management and farm records.");
      } catch (error) {
        $("#recordError").textContent = "Could not update feed consumption: " + (error.message || "Please try again.");
      }
      return;
    }

    const type = $("#modalTitle").textContent;

    const recordType = Object.keys(recordDefinitions).find(key =>
      recordDefinitions[key].title === type
    );

    if (!recordType) return;

    const existingSale = editingSaleId
      ? batch.records.find(item => item.id === editingSaleId && item.type === "sale")
      : null;
    if (editingSaleId && !existingSale) {
      $("#recordError").textContent = "The sale could not be found. Refresh the page and try again.";
      return;
    }
    const record = {
      ...(existingSale || {}),
      id: existingSale?.id || makeId(),
      type: recordType,
      date: values.date || today(),
      createdAt: existingSale?.createdAt || new Date().toISOString(),
      ...values
    };

    if (["feed", "mortality", "sale"].includes(recordType) && number(record.quantity) <= 0) {
      $("#recordError").textContent = "Enter a quantity greater than zero.";
      return;
    }
    if (["mortality", "sale"].includes(recordType) && !Number.isInteger(number(record.quantity))) {
      $("#recordError").textContent = "Bird quantities must be whole numbers.";
      return;
    }
    if (recordType === "weight" && number(record.averageWeight) <= 0) {
      $("#recordError").textContent = "Enter an average weight greater than zero.";
      return;
    }
    if (recordType === "weight" && values.sampleSize && (!Number.isInteger(number(values.sampleSize)) || number(values.sampleSize) < 1)) {
      $("#recordError").textContent = "Sample size must be a whole number greater than zero.";
      return;
    }
    if (recordType === "expense" && number(record.amount) <= 0) {
      $("#recordError").textContent = "Enter an expense amount greater than zero.";
      return;
    }
    if (recordType === "feed_price" && number(record.price) <= 0) {
      $("#recordError").textContent = "Enter a price greater than zero.";
      return;
    }

    if (recordType === "feed") {
      try {
        if (!values.allocationId) throw new Error("Select an existing Batch Allocation.");
        if (!window.AgriPredictFeed?.recordConsumption || !window.AgriPredictFeedUI?.syncConsumptionToBroiler) {
          throw new Error("Feed Management is not ready. Refresh the page and try again.");
        }
        const consumption = await window.AgriPredictFeed.recordConsumption({
          batchId: batch.id,
          allocationId: values.allocationId,
          quantity: number(values.quantity),
          date: values.date || today(),
          notes: values.notes || ""
        });
        await window.AgriPredictFeedUI.syncConsumptionToBroiler(consumption);
      } catch (error) {
        $("#recordError").textContent = "Could not save feed consumption: " + (error.message || "Please try again.");
        return;
      }
      closeModal();
      renderDashboard();
      renderCurrentPage();
      notify("Feed consumption saved to the shared records and allocation balance.");
      return;
    }

    if (recordType === "sale") {
      if (number(record.unitPrice) <= 0) {
        $("#recordError").textContent = "Enter a selling price per bird. The total sale value will be calculated automatically.";
        return;
      }
      record.unitPrice = number(record.unitPrice);
      record.amount = calculateBirdSaleAmount(record.quantity, record.unitPrice);
      if (record.amount <= 0) {
        $("#recordError").textContent = "Enter a valid number of birds and selling price.";
        return;
      }
    }

    if (recordType === "feed_price") {
      record.price = number(values.price);
      record.category = values.category;
      record.item = values.item;
      record.unit = values.unit || "";
      batch.priceChanges.push(record);

      try { await saveData(); } catch (error) { $("#recordError").textContent = "Could not save online: " + error.message; return; }
      closeModal();
      renderDashboard();
      renderPrices();

      notify("Price change saved to your online farm records. Previous prices were preserved.");
      return;
    }

    if (recordType === "mortality") {
      const totals = calculate(batch);

      if (number(record.quantity) > totals.alive) {
        $("#recordError").textContent =
          "Mortality cannot exceed the number of birds currently alive.";
        return;
      }
    }

    if (recordType === "sale") {
      const totals = calculate(batch);
      const birdsAvailable = totals.alive + number(existingSale?.quantity);

      if (number(record.quantity) > birdsAvailable) {
        $("#recordError").textContent =
          "You cannot sell more birds than are currently alive.";
        return;
      }
    }

    if (existingSale) {
      Object.assign(existingSale, record);
    } else {
      batch.records.push(record);
    }

    try { await saveData(); } catch (error) { $("#recordError").textContent = "Could not save online: " + error.message; return; }
    const wasEditingSale = Boolean(existingSale);
    editingSaleId = null;
    closeModal();
    renderDashboard();
    renderCurrentPage();

    notify(wasEditingSale ? "Bird sale updated in your online farm records." : "Record saved to your online farm records.");
  });

  function calculateBirdSaleAmount(quantity, unitPrice) {
    const birds = number(quantity);
    const price = number(unitPrice);
    if (birds <= 0 || price <= 0) return 0;
    return Math.round(birds * price);
  }

  function getSellingPriceAtDate(batch, date) {
    const saleDate = String(date || "");
    if (!saleDate) return null;
    return (Array.isArray(batch?.priceChanges) ? batch.priceChanges : [])
      .filter(price => {
        const category = String(price?.category || "").trim().toLowerCase();
        const unit = String(price?.unit || "").trim().toLowerCase().replace(/^per /, "");
        const effectiveDate = String(price?.date || "");
        return category === "selling" &&
          ["bird", "birds"].includes(unit) &&
          effectiveDate &&
          effectiveDate <= saleDate &&
          number(price?.price) > 0;
      })
      .sort((a, b) =>
        String(b.date).localeCompare(String(a.date)) ||
        String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
      )[0] || null;
  }

  function bindBirdSaleCalculator(batch) {
    const quantity = $("#record-quantity");
    const unitPrice = $("#record-unitPrice");
    const amount = $("#record-amount");
    const saleDate = $("#record-date");
    const calculation = $("#recordSaleCalculation");
    const priceSource = $("#recordSalePriceSource");
    if (!quantity || !unitPrice || !amount || !saleDate) return;

    amount.readOnly = true;
    amount.setAttribute("aria-readonly", "true");

    const updateTotal = () => {
      const birds = number(quantity.value);
      const price = number(unitPrice.value);
      const total = calculateBirdSaleAmount(birds, price);
      amount.value = total > 0 ? String(total) : "";
      if (calculation) {
        calculation.textContent = birds > 0 && price > 0
          ? `Calculation: ${formatNumber(birds)} birds × ${money(price)} per bird = ${money(total)} total.`
          : birds > 0
            ? "Enter the agreed selling price per bird to calculate the total."
            : "Enter the number of birds and selling price per bird. The total will calculate automatically.";
      }
    };

    const applySavedPrice = () => {
      if (unitPrice.dataset.userEdited === "true") return;
      const savedPrice = getSellingPriceAtDate(batch, saleDate.value);
      if (savedPrice) {
        unitPrice.value = String(number(savedPrice.price));
        unitPrice.dataset.suggestedPrice = "true";
        if (priceSource) {
          priceSource.textContent = `Suggested from saved selling price: ${savedPrice.item || "Broiler"} — effective ${formatDate(savedPrice.date)}. You can change it for this sale.`;
        }
      } else {
        unitPrice.value = "";
        unitPrice.dataset.suggestedPrice = "false";
        if (priceSource) {
          priceSource.textContent = "No saved per-bird selling price applies on this date. Enter the agreed price for this sale.";
        }
      }
      updateTotal();
    };

    quantity.addEventListener("input", updateTotal);
    unitPrice.addEventListener("input", () => {
      unitPrice.dataset.userEdited = "true";
      updateTotal();
    });
    saleDate.addEventListener("change", applySavedPrice);
    applySavedPrice();
    updateTotal();
  }

  function getPriceAtDate(batch, feedType, date) {
    const matching = (batch.priceChanges || [])
      .filter(price =>
        String(price.category).toLowerCase() === "feed" &&
        String(price.date) <= String(date) &&
        (
          !price.item ||
          price.item.toLowerCase() === String(feedType).toLowerCase()
        )
      )
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    return matching[0] || null;
  }

  function renderCurrentPage() {
    const activePage = $(".app-page.active")?.dataset.page;

    const renderers = {
      home: renderDashboard,
      overview: renderDashboard,
      "daily-records": renderActivity,
      growth: renderGrowth,
      predictions: renderPredictions,
      variables: () => renderFeedIntakeProfile(getBatch()),
      financials: renderFinancials,
      capex: () => window.FratelBroilerCapex?.render?.(),
      health: renderHealth,
      feed: renderFeed,
      prices: renderPrices,
      "batch-settings": renderBatchSettings
    };

    renderers[activePage]?.();
  }

  /* =======================================================
     DASHBOARD / HOME
  ======================================================= */

  function renderDashboard() {
    const batch = getBatch();

    if (!batch) return;

    const stats = calculate(batch);

    const title = batch.name || "Unnamed batch";
    const meta = [
      batch.house,
      batch.breed,
      batch.initialAgeDays ? `${batch.initialAgeDays} day(s) old at placement` : "Initial age at placement not recorded",
      `Placed ${formatDate(batch.placementDate)}`
    ].filter(Boolean).join(" · ");

    $("#homeBatchTitle").textContent = title;
    $("#homeBatchMeta").textContent = meta;
    $("#homeBatchStatus").textContent = "Active batch";

    $("#batchTitle").textContent = title;
    $("#batchMeta").textContent = meta;

    $("#batchStatus").textContent = "Active";
    $("#ageNumber").textContent = stats.age == null ? "—" : formatNumber(stats.age);
    $("#currentStage").textContent = lifecycleStage(stats.age, batch);

    const displayedStage = lifecycleStage(stats.age, batch);
    const ageBasis = flockDateBasis(batch);
    const ageBasisLabel = batch.initialAgeDays
      ? `the placement date, starting at ${batch.initialAgeDays} day(s) old`
      : ageBasis?.kind === "hatch"
        ? "the legacy saved hatch date; initial age at placement is not confirmed"
        : "the placement date; initial age at placement is not confirmed";
    $("#stageHint").textContent = stats.age == null
      ? "Enter the placement date and initial age at placement in Batch Information to calculate flock age."
      : displayedStage === "Harvest"
        ? `The flock is at its target harvest age of Day ${stats.age} (age counted from ${ageBasisLabel}).`
        : `Flock age is Day ${stats.age} from ${ageBasisLabel}. ${displayedStage} is the active stage; Predictions uses its daily intake values and active formula cost per kg.`;

    const targetDate = targetHarvestDate(batch, stats.targetAge);
    $("#targetDate").textContent = targetDate ? formatDate(targetDate) : "Not set";
    $("#daysToTarget").textContent = stats.remainingDays == null ? "—" : stats.remainingDays;

    const activeLifecycleBand = stats.age == null
      ? ""
      : stats.targetAge != null && stats.age >= stats.targetAge
        ? "harvest"
        : feedStageForAge(stats.age)?.id || "";
    $$("#lifecycleStages [data-lifecycle-stage]").forEach(stage => {
      const isCurrent = stage.dataset.lifecycleStage === activeLifecycleBand;
      stage.classList.toggle("is-current", isCurrent);
      if (isCurrent) stage.setAttribute("aria-current", "step");
      else stage.removeAttribute("aria-current");
    });

    const progress = stats.age != null && stats.targetAge != null
      ? Math.min(100, (stats.age / stats.targetAge) * 100)
      : 0;
    $("#timelineProgress").style.width = `${progress}%`;

    $("#birdsAlive").textContent = formatNumber(stats.alive);
    $("#birdsPlacedNote").textContent =
      `Birds placed: ${formatNumber(batch.initialBirds)}`;

    $("#survivalRate").textContent =
      `${stats.survival.toFixed(1)}%`;

    $("#mortalityNote").textContent =
      `${formatNumber(stats.mortality)} deaths recorded`;

    $("#feedConsumed").textContent =
      `${formatNumber(stats.feedConsumed)} kg`;

    $("#latestWeight").textContent = stats.latestWeight
      ? `${formatNumber(stats.latestWeight.averageWeight)} kg`
      : "--";

    $("#weightDate").textContent = stats.latestWeight
      ? formatDate(stats.latestWeight.date)
      : "No weight record yet";

    $("#totalCosts").textContent = money(stats.totalCosts);
    $("#totalRevenue").textContent = money(stats.revenue);
    $("#profit").textContent = money(stats.profit);

    $("#summaryPlaced").textContent = formatNumber(batch.initialBirds);
    $("#summarySold").textContent = formatNumber(stats.sold);
    $("#summaryMortality").textContent = formatNumber(stats.mortality);

    renderGrowthChart();
    renderActivity();
    populateBatchSelect();
    window.FratelBroilerOverviewAnalytics?.render?.();
  }

  function lifecycleStage(age,batch) {
    if (age == null) return "Hatch date needed";
    const rawTargetAge=Number(batch?.targetAgeDays);
    if(Number.isInteger(rawTargetAge)&&rawTargetAge>0&&age>=rawTargetAge)return "Harvest";
    const stage=feedStageForAge(age);
    return stage ? stage.name : "Age not available";
  }

  /* =======================================================
     GROWTH
  ======================================================= */

  function renderGrowthChart() {
    const batch = getBatch();

    if (!batch) return;

    const stats = calculate(batch);

    const chartHTML = stats.weights.length
      ? `
        <div class="growth-chart-list">
          ${stats.weights.map(record => `
            <div class="growth-chart-row">
              <span>${formatDate(record.date)}</span>
              <strong>${formatNumber(record.averageWeight)} kg</strong>
              <div class="growth-bar-track">
                <div class="growth-bar" style="width:${
                  Math.min(
                    100,
                    number(record.averageWeight) /
                    Math.max(number(batch.targetWeight), 0.1) * 100
                  )
                }%"></div>
              </div>
            </div>
          `).join("")}
        </div>`
      : `
        <div class="empty-state">
          <span class="empty-icon">↗</span>
          <p>Record bird weights to build your growth history.</p>
        </div>`;

    ["#growthChart", "#growthDetailChart"].forEach(selector => {
      const chart = $(selector);
      if (chart) chart.innerHTML = chartHTML;
    });

    if (stats.latestWeight && number(batch.targetWeight) > 0) {
      const difference =
        number(batch.targetWeight) -
        number(stats.latestWeight.averageWeight);

      $("#growthEstimate").textContent =
        `${formatNumber(Math.abs(difference))} kg ${
          difference > 0 ? "below" : "above"
        } target weight`;

      $("#growthEstimateNote").textContent =
        "This comparison uses your latest recorded sample, not a validated growth forecast.";
    } else {
      $("#growthEstimate").textContent = "";
      $("#growthEstimateNote").textContent =
        "Record a weight and set a target to compare flock progress.";
    }
  }

  function renderGrowth() {
    const batch = getBatch();

    if (!batch) return;

    const stats = calculate(batch);

    $("#growthLatestWeight").textContent = stats.latestWeight
      ? `${formatNumber(stats.latestWeight.averageWeight)} kg`
      : "--";

    $("#growthTargetWeight").textContent =
      number(batch.targetWeight)
        ? `${formatNumber(batch.targetWeight)} kg`
        : "--";

    $("#growthAge").textContent = stats.age == null ? "Initial age needed" : `${stats.age} day${stats.age === 1 ? "" : "s"}`;

    const weights = stats.weights;
    const firstWeight = weights[0];
    const lastWeight = stats.latestWeight;
    const initialKg = number(batch.initialWeight) > 0 ? number(batch.initialWeight) / 1000 : null;
    let gainKg = null;
    let elapsedDays = 0;
    if (weights.length >= 2) {
      gainKg = number(lastWeight.averageWeight) - number(firstWeight.averageWeight);
      elapsedDays = Math.max(1, Math.round((new Date(`${lastWeight.date}T00:00:00`) - new Date(`${firstWeight.date}T00:00:00`)) / 86400000));
    } else if (lastWeight && initialKg !== null && batch.placementDate) {
      gainKg = number(lastWeight.averageWeight) - initialKg;
      const placementDay = new Date(`${batch.placementDate}T00:00:00`);
      const measurementDay = new Date(`${lastWeight.date}T00:00:00`);
      elapsedDays = Math.max(1, Math.round((measurementDay - placementDay) / 86400000));
    }
    const biomassGain = gainKg !== null && gainKg > 0 ? gainKg * Math.max(1, stats.alive) : null;
    const fcr = biomassGain && stats.feedConsumed > 0 ? stats.feedConsumed / biomassGain : null;
    const adg = gainKg !== null && gainKg > 0 && elapsedDays > 0 ? (gainKg * 1000) / elapsedDays : null;
    const mortalityRate = number(batch.initialBirds) > 0 ? stats.mortality / number(batch.initialBirds) * 100 : null;
    const targetGap = lastWeight && number(batch.targetWeight) > 0
      ? (number(lastWeight.averageWeight) - number(batch.targetWeight)) / number(batch.targetWeight) * 100 : null;
    $("#performanceFCR").textContent = fcr !== null ? formatNumber(fcr) : "Not enough data";
    $("#performanceADG").textContent = adg !== null ? `${formatNumber(adg)} g/day` : "Not enough data";
    $("#performanceMortality").textContent = mortalityRate !== null ? `${formatNumber(mortalityRate)}%` : "Not available";
    $("#performanceTargetGap").textContent = targetGap !== null ? `${targetGap >= 0 ? "+" : ""}${formatNumber(targetGap)}%` : "Not available";
    const weightProgress = lastWeight && number(batch.targetWeight) > 0
      ? number(lastWeight.averageWeight) / number(batch.targetWeight) * 100 : null;
    const progressBar = $("#growthWeightProgressBar");
    if (progressBar) progressBar.style.width = `${Math.max(0, Math.min(100, weightProgress || 0))}%`;
    const progressValue = $("#growthWeightProgressValue");
    if (progressValue) progressValue.textContent = weightProgress == null
      ? "Not available" : `${formatNumber(weightProgress)}% of target weight`;
    const progressNote = $("#growthWeightProgressNote");
    if (progressNote) progressNote.textContent = weightProgress == null
      ? "Record at least one valid average bird weight and set a target weight to calculate weight progress."
      : `Latest recorded average: ${formatNumber(lastWeight.averageWeight)} kg against a ${formatNumber(batch.targetWeight)} kg target. The lifecycle bar on the dashboard separately measures age against target age.`;
    $("#performanceMethodNote").textContent = fcr === null
      ? "FCR needs feed consumption and at least two weight points, or an initial weight plus a later measurement. ADG uses the measured weight change over elapsed days. Missing values are not guessed."
      : "FCR uses total recorded feed divided by estimated live-weight gain since the first available weight baseline. ADG uses measured average-weight change.";

    renderGrowthChart();

    $("#weightHistory").innerHTML = stats.weights.length
      ? `
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Sample size</th>
              <th>Average weight</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            ${[...stats.weights].reverse().map(record => `
              <tr>
                <td>${formatDate(record.date)}</td>
                <td>${escapeHTML(record.sampleSize || "--")}</td>
                <td>${formatNumber(record.averageWeight)} kg</td>
                <td>${escapeHTML(record.notes || "--")}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>`
      : '<p class="empty-message">No weight records available.</p>';
  }

  /* =======================================================
     ACTIVITY HISTORY
  ======================================================= */

  function renderActivity() {
    const batch = getBatch();

    if (!batch) return;

    const filter = $("#activityFilter")?.value || "all";

    const records = getRecords(batch).filter(record =>
      filter === "all" || record.type === filter
    );

    const html = records.length
      ? records.map(record => {
          const actions = record.type === "sale"
            ? '<div class="activity-actions"><button type="button" class="text-button" data-sale-record-edit="' + escapeHTML(record.id) + '">Edit sale</button> <button type="button" class="text-button danger-text" data-sale-record-delete="' + escapeHTML(record.id) + '">Delete sale</button></div>'
            : record.type === "feed" && ["feed-management", "feed-consumption"].includes(record.source)
              ? '<div class="activity-actions"><button type="button" class="text-button" data-feed-record-edit="' +
                escapeHTML(record.id) + '">Edit</button> <button type="button" class="text-button danger-text" data-feed-record-delete="' +
                escapeHTML(record.id) + '">Delete</button></div>'
              : "";
          return '<div class="activity-item"><div><strong>' +
            escapeHTML(recordTitle(record)) + '</strong><small>' + formatDate(record.date) +
            '</small></div><div><strong>' + escapeHTML(recordSummary(record)) +
            '</strong><small>' + escapeHTML(record.notes || record.description || "") +
            '</small>' + actions + '</div></div>';
        }).join("")
      : '<div class="empty-state"><p>No records found.</p></div>';

    const overviewActivity = $("#activityList");
    const dailyRecordsActivity = $("#activityListRecords");
    if (overviewActivity) overviewActivity.innerHTML = html;
    if (dailyRecordsActivity) dailyRecordsActivity.innerHTML = html;
  }

  $("#activityFilter")?.addEventListener("change", renderActivity);

  function openFeedConsumptionEdit(consumptionId) {
    const record = window.AgriPredictFeed?.state?.consumption?.find(item => item.id === consumptionId && item.type === "feed");
    if (!record) { notify("The shared feed consumption record could not be found. Refresh the page."); return; }
    $("#modalTitle").textContent = "Edit feed intake";
    $("#recordFields").innerHTML = [
      ["date", "Date", "date", "required"],
      ["quantity", "Quantity consumed (kg)", "number", "required"],
      ["notes", "Notes", "textarea", ""]
    ].map(fieldHTML).join("");
    $("#recordFields [name='date']").value = record.date || today();
    $("#recordFields [name='quantity']").value = record.quantity;
    $("#recordFields [name='notes']").value = record.notes || "";
    $("#recordForm").dataset.feedConsumptionEdit = record.id;
    $("#recordError").textContent = "";
    $("#recordModal").hidden = false;
  }

  function openBirdSaleEdit(saleId) {
    const batch = getBatch();
    const sale = batch?.records?.find(item => item.id === saleId && item.type === "sale");
    if (!sale) { notify("The bird sale could not be found. Refresh the page."); return; }
    editingSaleId = sale.id;
    $("#modalTitle").textContent = recordDefinitions.sale.title;
    $("#recordFields").innerHTML = recordDefinitions.sale.fields.map(field => fieldHTML(field, "sale")).join("");
    $("#recordFields [name='date']").value = sale.date || today();
    $("#recordFields [name='quantity']").value = sale.quantity ?? "";
    const priceField = $("#recordFields [name='unitPrice']");
    priceField.value = sale.unitPrice ?? "";
    priceField.dataset.userEdited = "true";
    $("#recordFields [name='customer']").value = sale.customer || "";
    $("#recordFields [name='notes']").value = sale.notes || "";
    bindBirdSaleCalculator(batch);
    $("#recordError").textContent = "";
    $("#recordModal").hidden = false;
    $("#recordFields [name='date']").focus();
  }

  document.addEventListener("click", async event => {
    const saleEdit = event.target.closest("[data-sale-record-edit]");
    if (saleEdit) { openBirdSaleEdit(saleEdit.dataset.saleRecordEdit); return; }

    const saleDelete = event.target.closest("[data-sale-record-delete]");
    if (saleDelete) {
      const batch = getBatch();
      const saleIndex = batch?.records?.findIndex(item => item.id === saleDelete.dataset.saleRecordDelete && item.type === "sale") ?? -1;
      if (!batch || saleIndex < 0) { notify("The bird sale could not be found. Refresh the page."); return; }
      const sale = batch.records[saleIndex];
      const saleValue = money(number(sale.amount));
      if (!window.confirm("Delete this bird sale of " + formatNumber(sale.quantity) + " birds (" + saleValue + ")? This will remove it from sales totals, bird balances and financial reports. This cannot be undone.")) return;
      batch.records.splice(saleIndex, 1);
      try {
        await saveData();
        renderDashboard();
        renderCurrentPage();
        notify("Bird sale deleted from your online farm records.");
      } catch (error) {
        batch.records.splice(saleIndex, 0, sale);
        renderDashboard();
        renderCurrentPage();
        notify("Could not delete bird sale. The original sale has been restored: " + (error.message || "Please try again."));
      }
      return;
    }

    const edit = event.target.closest("[data-feed-record-edit]");
    if (edit) {
      openFeedConsumptionEdit(edit.dataset.feedRecordEdit);
      return;
    }
    const remove = event.target.closest("[data-feed-record-delete]");
    if (!remove) return;
    const record = window.AgriPredictFeed?.state?.consumption?.find(item => item.id === remove.dataset.feedRecordDelete && item.type === "feed");
    if (!record) { notify("The shared feed consumption record could not be found. Refresh the page."); return; }
    if (!window.confirm("Delete this feed consumption record of " + formatNumber(record.quantity) +
      " kg? It will be removed from Feed Management, the batch and the main farm dashboard.")) return;
    try {
      const deleted = await window.AgriPredictFeed.deleteConsumption(record.id);
      await window.AgriPredictFeedUI.syncConsumptionToBroiler(deleted, true);
      renderDashboard();
      renderCurrentPage();
      notify("Feed consumption deleted across all connected records.");
    } catch (error) {
      notify("Could not delete feed consumption: " + (error.message || "Please try again."));
    }
  });

  function recordTitle(record) {
    const names = {
      feed: "Feed intake",
      weight: "Bird weight",
      mortality: "Mortality",
      health: "Health event",
      expense: "Farm expense",
      sale: "Bird sale"
    };

    return names[record.type] || record.type;
  }

  function recordSummary(record) {
    switch (record.type) {
      case "feed":
        return `${formatNumber(record.quantity)} kg`;
      case "weight":
        return `${formatNumber(record.averageWeight)} kg average`;
      case "mortality":
        return `${formatNumber(record.quantity)} birds`;
      case "health":
        return record.description || record.eventType || "Health event";
      case "expense":
        return money(record.amount);
      case "sale":
        return `${formatNumber(record.quantity)} birds · ${money(record.amount)}`;
      default:
        return "";
    }
  }

  /* =======================================================
     PREDICTIONS
  ======================================================= */

  function renderPredictions() {
    const batch = getBatch();
    if (!batch) return;

    const stats = calculate(batch);
    const harvestDate = targetHarvestDate(batch, stats.targetAge);
    $("#predictedHarvestDate").textContent = harvestDate ? formatDate(harvestDate) : "Not set";
    $("#predictedHarvestNote").textContent = harvestDate
      ? `Automatically calculated from placement date, initial age at placement (Day ${batch.initialAgeDays || 1}) and target harvest age (Day ${stats.targetAge}).`
      : "Check that placement date, initial age at placement and target harvest age are valid.";
    const currentLiveBirds=birdCountOnDate(batch,today());
    $("#predictedBirds").textContent = `${formatNumber(currentLiveBirds)} birds`;
    $("#predictedBirdsNote").textContent =
      `Live flock balance as of ${formatDate(today())}: opening birds plus recorded additions and incoming transfers, less mortality, sales and outgoing transfers dated up to today. Future losses are not assumed.`;

    const weightLabel = $("#predictedWeightLabel");
    if (stats.latestWeight) {
      const weightRows = stats.weights;
      let dailyGainKg = null;
      if (weightRows.length >= 2) {
        const first = weightRows[0], last = weightRows[weightRows.length - 1];
        const elapsed = Math.max(1, (new Date(`${last.date}T00:00:00`) - new Date(`${first.date}T00:00:00`)) / 86400000);
        const gain = number(last.averageWeight) - number(first.averageWeight);
        if (gain > 0) dailyGainKg = gain / elapsed;
      } else if (number(batch.initialWeight) > 0 && stats.age > 0) {
        const gain = number(stats.latestWeight.averageWeight) - number(batch.initialWeight) / 1000;
        if (gain > 0) dailyGainKg = gain / stats.age;
      }
      if (dailyGainKg !== null && stats.remainingDays > 0) {
        const harvestWeight = number(stats.latestWeight.averageWeight) + dailyGainKg * stats.remainingDays;
        if (weightLabel) weightLabel.textContent = "Projected harvest weight";
        $("#predictedWeight").textContent = `${formatNumber(harvestWeight)} kg`;
        $("#predictedWeightNote").textContent =
          `Uses measured average daily gain of ${formatNumber(dailyGainKg * 1000)} g/day and ${stats.remainingDays} days remaining.`;
      } else {
        if (weightLabel) weightLabel.textContent = "Latest measured average";
        $("#predictedWeight").textContent = `${formatNumber(stats.latestWeight.averageWeight)} kg`;
        $("#predictedWeightNote").textContent =
          "This is the latest recorded average, not a harvest-weight projection. More dated measurements are needed.";
      }
    } else if (number(batch.targetWeight) > 0) {
      if (weightLabel) weightLabel.textContent = "Farmer's target average weight";
      $("#predictedWeight").textContent = `${formatNumber(batch.targetWeight)} kg`;
      const initialText = number(batch.initialWeight) > 0
        ? ` Initial average weight entered at batch setup: ${formatNumber(batch.initialWeight)} g.`
        : "";
      $("#predictedWeightNote").textContent =
        "This is the farmer-entered target, not a measured or forecast harvest weight." + initialText;
    } else if (number(batch.initialWeight) > 0) {
      if (weightLabel) weightLabel.textContent = "Initial average weight";
      $("#predictedWeight").textContent = `${formatNumber(batch.initialWeight)} g`;
      $("#predictedWeightNote").textContent =
        "Starting average weight entered during batch setup. Add a target weight and later measurements to estimate harvest performance.";
    } else {
      if (weightLabel) weightLabel.textContent = "Weight target / baseline";
      $("#predictedWeight").textContent = "Not entered";
      $("#predictedWeightNote").textContent =
        "The batch setup allows an initial average weight and a target average weight. Enter these to establish the weight baseline.";
    }

    // Gross sales scenario comes directly from the farmer's expected selling
    // price and the selected price basis, using the current accounted-for birds.
    const expectedPrice = number(batch.expectedPrice);
    const priceBasis = batch.priceBasis === "kg" ? "kg" : "bird";
    const targetWeightKg = number(batch.targetWeight);
    let grossSales = null;
    if (expectedPrice > 0 && priceBasis === "bird") {
      grossSales = currentLiveBirds * expectedPrice;
    } else if (expectedPrice > 0 && priceBasis === "kg" && targetWeightKg > 0) {
      grossSales = currentLiveBirds * targetWeightKg * expectedPrice;
    }
    $("#predictedGrossSales").textContent =
      grossSales == null ? "Not set" : money(grossSales);
    $("#predictedGrossSalesNote").textContent = grossSales == null
      ? priceBasis === "kg"
        ? "Enter an expected selling price per kg and a target average weight in batch settings."
        : "Enter the expected selling price per bird in batch settings."
      : `Setup-based gross sales scenario: ${formatNumber(currentLiveBirds)} live birds × ${money(expectedPrice)} per ${priceBasis === "kg" ? "kg at " + formatNumber(targetWeightKg) + " kg target weight" : "bird"}. Assumes no further mortality or sales; excludes costs.`;

    updateFeedIntakeForecast(batch);

    $("#predictionTimeline").innerHTML = `
      <div class="prediction-timeline-item">
        <strong>Breed</strong>
        <span>${escapeHTML(batch.breed || "Not selected")}</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Opening flock size</strong>
        <span>${formatNumber(batch.initialBirds)} birds</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Flock age date / current age</strong>
        <span>${ageBasis ? `${formatDate(ageBasis.date)} · ${ageBasis.kind === "hatch" ? "hatch date" : "placement-date fallback"} · ${stats.age == null ? "Age unavailable" : `Day ${stats.age}`}` : "No valid saved date"}</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Placement date</strong>
        <span>${batch.placementDate ? formatDate(batch.placementDate) : "Not entered"}</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Target harvest age</strong>
        <span>${stats.targetAge == null ? "Not entered" : `${stats.targetAge} days`}</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Target harvest date</strong>
        <span>${harvestDate ? formatDate(harvestDate) : "Enter a flock date and target harvest age"}</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Days remaining</strong>
        <span>${stats.remainingDays == null ? "Not available" : `${stats.remainingDays} day${stats.remainingDays === 1 ? "" : "s"}`}</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Target average weight</strong>
        <span>${targetWeightKg > 0 ? `${formatNumber(targetWeightKg)} kg` : "Not entered"}</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Expected selling price</strong>
        <span>${expectedPrice > 0 ? `${money(expectedPrice)} per ${priceBasis}` : "Not entered"}</span>
      </div>
      <div class="prediction-timeline-item">
        <strong>Lifecycle stage</strong>
        <span>${escapeHTML(lifecycleStage(stats.age, batch))}</span>
      </div>
    `;

    const confidenceItems = [
      "Batch setup: " + (batch.name || "Unnamed batch"),
      `${stats.weights.length} weight measurements`,
      `${stats.feedRecords.length} feed records`,
      `${stats.records.filter(record => record.type === "mortality").length} mortality records`,
      `${stats.records.filter(record => record.type === "health").length} health records`
    ];

    $("#predictionConfidence").innerHTML = `
      <p>Batch setup information is used immediately; daily records improve the estimates as the flock progresses.</p>
      <ul>
        ${confidenceItems.map(item => `<li>${escapeHTML(item)}</li>`).join("")}
      </ul>
      <p>Harvest date is calculated only from the placement date, initial age at placement and target harvest age. No separately entered harvest date is used. Gross sales use the farmer's price basis and current accounted-for birds. Harvest-weight projections require measured weights. The current bird count is not a prediction of future survival.</p>
    `;
  }

  /* =======================================================
     FINANCIALS
  ======================================================= */

  function renderFinancials() {
    const batch = getBatch();

    if (!batch) return;

    const stats = calculate(batch);

    $("#financialCosts").textContent = money(stats.totalCosts);
    $("#financialRevenue").textContent = money(stats.revenue);
    $("#financialProfit").textContent = money(stats.profit);

    const categories = {};

    categories["Chick purchase"] = stats.chickCost;
    categories["Feed"] = stats.feedCost;
    categories["Health"] = stats.healthCost;

    stats.records
      .filter(record => record.type === "expense")
      .forEach(record => {
        const key = record.category || "Other";
        categories[key] = (categories[key] || 0) + number(record.amount);
      });

    $("#costBreakdown").innerHTML = Object.entries(categories)
      .filter(([, amount]) => amount > 0)
      .map(([category, amount]) => `
        <div class="financial-summary-row">
          <span>${escapeHTML(category)}</span>
          <strong>${money(amount)}</strong>
        </div>
      `).join("") || '<p class="empty-message">No expenses recorded.</p>';

    const transactions = [];
    if (stats.chickCost > 0) transactions.push({date:batch.placementDate,type:"Chick purchase",description:`${formatNumber(batch.initialBirds)} chicks`,amount:stats.chickCost});
    stats.records.forEach(record=>{
      if(record.type==="expense") transactions.push({date:record.date,type:"Expense",description:record.description||record.category||"Farm expense",amount:number(record.amount)});
      if(record.type==="feed") transactions.push({date:record.date,type:"Feed",description:`${formatNumber(record.quantity)} kg · ${record.feedType||"Feed intake"}`,amount:number(record.totalCost)||number(record.quantity)*number(record.unitPrice)});
      if(record.type==="health" && number(record.cost)>0) transactions.push({date:record.date,type:"Health",description:record.description||record.eventType||"Health event",amount:number(record.cost)});
      if(record.type==="sale") transactions.push({date:record.date,type:"Sale",description:record.description||record.customer||`${formatNumber(record.quantity)} birds sold`,amount:number(record.amount)});
    });
    transactions.sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));

    $("#financialHistory").innerHTML = transactions.length
      ? `
        <table>
          <thead>
            <tr><th>Date</th><th>Type</th><th>Description</th><th>Amount</th></tr>
          </thead>
          <tbody>
            ${transactions.map(record => `
              <tr>
                <td>${formatDate(record.date)}</td>
                <td>${escapeHTML(record.type)}</td>
                <td>${escapeHTML(record.description || "--")}</td>
                <td>${money(record.amount)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>`
      : '<p class="empty-message">No financial transactions available.</p>';
  }

  /* =======================================================
     HEALTH
  ======================================================= */

  function renderHealth() {
    const batch = getBatch();

    if (!batch) return;

    const stats = calculate(batch);

    $("#healthBirdsAlive").textContent = formatNumber(stats.alive);
    $("#healthMortality").textContent = formatNumber(stats.mortality);
    $("#healthSurvival").textContent = `${stats.survival.toFixed(1)}%`;

    const records = stats.records.filter(record =>
      ["health", "mortality"].includes(record.type)
    );

    $("#healthHistory").innerHTML = records.length
      ? records.map(record => `
        <div class="activity-item">
          <div>
            <strong>${escapeHTML(recordTitle(record))}</strong>
            <small>${formatDate(record.date)}</small>
          </div>
          <div>
            <strong>${escapeHTML(recordSummary(record))}</strong>
            <small>${escapeHTML(record.notes || record.cause || "")}</small>
          </div>
        </div>
      `).join("")
      : '<p class="empty-message">No health records available.</p>';
  }

  /* =======================================================
     FEED MANAGEMENT
  ======================================================= */

  function renderFeed() {
    const batch = getBatch();
    if (!batch) return;

    const stats = calculate(batch);
    const consumed = $("#feedTotalConsumed");
    if (consumed) consumed.textContent = `${formatNumber(stats.feedConsumed)} kg`;

    if (window.AgriPredictFeedUI?.refresh) {
      window.AgriPredictFeedUI.refresh(batch);
    } else {
      console.warn("Feed interface has not loaded. Check broiler-feed.js and broiler-feed-ui.js script references.");
    }
  }

  /* =======================================================
     PRICE MANAGEMENT
  ======================================================= */

  $$("[data-price-category]").forEach(button => {
    button.addEventListener("click", () => {
      selectedPriceCategory = button.dataset.priceCategory;
      openRecord("feed_price", selectedPriceCategory).catch(error => notify(error.message || "Could not open the price form."));
    });
  });

  
  const FEED_INTAKE_STAGES = [
    {id:"brooding",name:"Brooding",startDay:1,endDay:7,rangeLabel:"Days 1–7"},
    {id:"starter",name:"Starter",startDay:8,endDay:14,rangeLabel:"Days 8–14"},
    {id:"grower",name:"Grower",startDay:15,endDay:21,rangeLabel:"Days 15–21"},
    {id:"finisher",name:"Finisher",startDay:22,endDay:null,rangeLabel:"Day 22 onward"}
  ];

  function feedStageForAge(age) {
    const flockAge=Number(age);
    if(!Number.isInteger(flockAge)||flockAge<1)return null;
    return FEED_INTAKE_STAGES.find(stage=>
      flockAge>=stage.startDay&&(stage.endDay==null||flockAge<=stage.endDay)
    )||null;
  }

  function normaliseFormulaStage(value) {
    const raw=String(value||"").trim().toLowerCase().replace(/[\\u2013\\u2014]/g,"-");
    // Support select values and legacy labels such as "Brooding Stage",
    // "Pre Starter" and "Brooding · Days 1–7".
    if(/^(brooding|broiler[- ]brooding)(?:\\b|[- ·])/.test(raw))return "brooding";
    if(/^(pre[- ]?starter|prestarter)(?:\\b|[- ·])/.test(raw))return "brooding";
    if(/^(starter|starting)(?:\\b|[- ·])/.test(raw))return "starter";
    if(/^(grower|growing)(?:\\b|[- ·])/.test(raw))return "grower";
    if(/^(finisher|finishing|finish)(?:\\b|[- ·])/.test(raw))return "finisher";
    let stage=raw.replace(/[\\s_]+/g,"-").replace(/[^a-z-]/g,"")
      .replace(/-+/g,"-").replace(/(^-|-$)/g,"");
    stage=stage.replace(/-(stage|feed|formula)$/,"");
    if(["prestarter","pre-starter","broiler-brooding"].includes(stage))return "brooding";
    if(["starting","starter-feed"].includes(stage))return "starter";
    if(["grower-feed","growing"].includes(stage))return "grower";
    if(["finishing","finish","finisher-feed","finishing-feed"].includes(stage))return "finisher";
    return stage;
  }

  function formulaForIntakeStage(stageId) {
    const formulas=window.AgriPredictFeed?.state?.formulas;
    if(!Array.isArray(formulas))return null;
    const wanted=normaliseFormulaStage(stageId);
    const stageOf=formula=>[
      formula.stage,formula.productionStage,formula.feedStage,
      formula.feedingStage,formula.stageName
    ].some(value=>normaliseFormulaStage(value)===wanted);
    return formulas
      .filter(formula=>String(formula.status||"active").trim().toLowerCase()==="active"&&stageOf(formula))
      .sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")))[0]||null;
  }


  function formulaCostPerKg(formula) {
    if(!formula)return null;
    const rawSavedCost=formula.costPerKg;
    const savedCost=rawSavedCost==null||rawSavedCost===""?NaN:Number(formula?.costPerKg);
    if(Number.isFinite(savedCost)&&savedCost>=0)return savedCost;
    const rawTotalCost=formula.totalCost;
    const rawTotalWeight=formula.totalWeight;
    const totalCost=rawTotalCost==null||rawTotalCost===""?NaN:Number(rawTotalCost);
    const totalWeight=rawTotalWeight==null||rawTotalWeight===""?NaN:Number(rawTotalWeight);
    return Number.isFinite(totalCost)&&totalCost>=0&&Number.isFinite(totalWeight)&&totalWeight>0
      ? totalCost/totalWeight
      : null;
  }

  function formulaTotalCost(formula) {
    if(!formula)return null;
    const rawTotalCost=formula.totalCost;
    const totalCost=rawTotalCost==null||rawTotalCost===""?NaN:Number(rawTotalCost);
    if(Number.isFinite(totalCost)&&totalCost>=0)return totalCost;
    const rawTotalWeight=formula.totalWeight;
    const totalWeight=rawTotalWeight==null||rawTotalWeight===""?NaN:Number(rawTotalWeight);
    const costPerKg=formulaCostPerKg(formula);
    return costPerKg!=null&&Number.isFinite(totalWeight)&&totalWeight>0
      ? costPerKg*totalWeight
      : null;
  }

  function renderFeedStageFormulaCosts() {
    const host=$("#feedStageFormulaCosts");
    if(!host)return;
    const rows=FEED_INTAKE_STAGES.map(stage=>{
      const formula=formulaForIntakeStage(stage.id);
      const cost=formulaCostPerKg(formula);
      const weight=Number(formula?.totalWeight);
      const totalCost=formulaTotalCost(formula);
      return '<tr><td>'+stage.name+'</td><td>'+(formula?escapeHTML(formula.name):'No active formula')+'</td><td>'+(formula&&Number.isFinite(weight)&&weight>0?formatNumber(weight)+' kg':'Not available')+'</td><td>'+(totalCost!=null?money(totalCost):'Not available')+'</td><td>'+(cost!=null?money(cost):'Not available')+'</td></tr>';
    });
    host.innerHTML='<table><thead><tr><th>Feed stage</th><th>Active formula used in prediction</th><th>Formula size</th><th>Total formula cost (UGX)</th><th>Cost per kg (UGX/kg)</th></tr></thead><tbody>'+rows.join("")+'</tbody></table>';
  }

  function estimateStageFeedCost(dailyRows) {
    let total=0;
    const missingStages=new Set();
    // Keep all four lifecycle stages visible, even when a stage has no
    // remaining forecast days for the currently selected flock.
    const byStage=Object.fromEntries(FEED_INTAKE_STAGES.map(stage=>{
      const formula=formulaForIntakeStage(stage.id);
      return [stage.id,{
        stage:stage.name,
        formulaName:formula?.name||"No active formula",
        feedKg:0,
        costPerKg:formulaCostPerKg(formula),
        cost:0
      }];
    }));
    (Array.isArray(dailyRows)?dailyRows:[]).forEach(row=>{
      const stageId=normaliseFormulaStage(row.stageId);
      const stage=FEED_INTAKE_STAGES.find(item=>item.id===stageId);
      const formula=formulaForIntakeStage(stageId);
      const costPerKg=formulaCostPerKg(formula);
      const feedKg=Math.max(0,number(row.feedKg));
      const summary=byStage[stageId]||(byStage[stageId]={
        stage:stage?.name||row.stage||stageId||"Unknown stage",
        formulaName:formula?.name||"No active formula",
        feedKg:0,costPerKg,cost:0
      });
      summary.feedKg+=feedKg;
      if(feedKg>0&&(!formula||costPerKg==null)){
        missingStages.add(stage?.name||stageId||"Unknown stage");
        summary.cost=null;
        return;
      }
      if(summary.cost!=null){
        const lineCost=feedKg*(costPerKg??0);
        summary.cost+=lineCost;
        total+=lineCost;
      }
    });
    return {
      cost:missingStages.size?null:total,
      missingStages:[...missingStages],
      byStage:Object.values(byStage)
    };
  }

  function feedIntakeProfile(batch) {
    const saved=Array.isArray(batch?.dailyFeedIntakeKgPerBird)
      ? batch.dailyFeedIntakeKgPerBird
      : [];
    const rawTargetAge=Number(batch?.targetAgeDays);
    const targetAge=Number.isInteger(rawTargetAge)&&rawTargetAge>0?rawTargetAge:50;
    const profileLength=Math.max(50,targetAge,saved.length);
    return Array.from({length:profileLength},(_,index)=>{
      const value=saved[index];
      if(value==null||value==="")return null;
      const parsed=Number(value);
      return Number.isFinite(parsed)&&parsed>0?parsed:null;
    });
  }

  function feedRateText(value) {
    return Number.isFinite(Number(value))
      ? Number(value).toFixed(3).replace(/0+$/,"").replace(/\.$/,"")
      : "—";
  }

  function birdCountOnDate(batch, date) {
    const targetSerial=dateSerial(date);
    if(!batch||targetSerial==null)return 0;
    let birds=Math.max(0,number(batch.initialBirds));
    getRecords(batch).forEach(record=>{
      const serial=dateSerial(record.date);
      if(serial==null||serial>targetSerial)return;
      const type=String(record.type||"").trim().toLowerCase();
      const direction=String(record.direction||"").trim().toLowerCase();
      const quantity=Math.max(0,number(record.quantity));
      if(type==="addition"||(type==="transfer"&&direction==="in"))birds+=quantity;
      else if(type==="mortality"||type==="sale"||(type==="transfer"&&direction==="out"))birds-=quantity;
    });
    return Math.max(0,birds);
  }

  function estimateBatchLifecycleFeed(batch) {
    const stats=calculate(batch), basis=flockDateBasis(batch);
    if(!basis||!basis.ageConfirmed||stats.targetAge==null||basis.initialAgeDays>stats.targetAge)
      return {available:false,reason:"Record the actual initial age at placement in Batch Information before calculating the full-cycle feed requirement. The legacy hatch date alone cannot confirm how much feed was required on this farm.",dailyRows:[],missingDays:[]};
    const profile=feedIntakeProfile(batch),dailyRows=[],missingDays=[];
    for(let age=basis.initialAgeDays;age<=stats.targetAge;age++){
      const intake=profile[age-1];
      if(!Number.isFinite(intake)||intake<=0){missingDays.push(age);continue;}
      const date=addDaysToISODate(basis.date,age-basis.initialAgeDays);
      const birds=birdCountOnDate(batch,date),stage=feedStageForAge(age);
      dailyRows.push({date,age,birds,intakeKgPerBird:intake,feedKg:birds*intake,stageId:stage?.id||"",stage:stage?.name||"Unknown stage"});
    }
    return {available:true,dailyRows,missingDays,fromAge:basis.initialAgeDays,targetAge:stats.targetAge};
  }

  function estimateBatchFeedRange(batch, days, includeToday, allowBeyondTarget=false) {
    const stats=calculate(batch);
    const unavailable={batch,birds:birdCountOnDate(batch,today()),projected:null,knownProjected:0,forecastDays:0,missingDays:[],dailyRows:[],stats};
    if(stats.age==null||stats.targetAge==null||stats.remainingDays==null)return unavailable;
    const requestedDays=Math.min(3650,Math.max(0,Math.floor(Number(days)||0)));
    const daysAhead=allowBeyondTarget?requestedDays:Math.min(Math.max(0,Math.floor(Number(days)||0)),stats.remainingDays);
    const todayDate=today();
    const includesCurrentDay=includeToday===true&&stats.age<=stats.targetAge;
    const forecastDays=daysAhead+(includesCurrentDay?1:0);
    const profile=feedIntakeProfile(batch);
    const missingDays=[],dailyRows=[];
    const todayFeedConsumed=includesCurrentDay
      ? getRecords(batch).filter(record=>record.type==="feed"&&isoDate(record.date)===todayDate)
          .reduce((sum,record)=>sum+Math.max(0,number(record.quantity)),0)
      : 0;
    let projected=0;
    const firstOffset=includesCurrentDay?0:1;
    for(let offset=firstOffset;offset<=daysAhead;offset++){
      const age=stats.age+offset;
      const intake=profile[age-1];
      if(!Number.isFinite(intake)||intake<=0){missingDays.push(age);continue;}
      const forecastDate=offset===0?todayDate:addDaysToISODate(todayDate,offset);
      const birds=birdCountOnDate(batch,forecastDate);
      const dailyRequirementKg=birds*intake;
      const consumedFeedKg=offset===0?todayFeedConsumed:0;
      const feedKg=Math.max(0,dailyRequirementKg-consumedFeedKg);
      projected+=feedKg;
      const stage=feedStageForAge(age);
      dailyRows.push({
        date:forecastDate,age,birds,intakeKgPerBird:intake,
        dailyRequirementKg,consumedFeedKg,feedKg,
        stageId:stage?.id||"",stage:stage?.name||"Beyond supplied profile"
      });
    }
    return {
      batch,birds:birdCountOnDate(batch,todayDate),
      projected:missingDays.length?null:projected,
      knownProjected:projected,forecastDays,dailyRows,missingDays,stats
    };
  }

  // Feed Management requests a number of days ahead, so keep that API
  // tomorrow-forward. Predictions uses the separate today-forward range.
  function estimateBatchFeed(batch, days) {
    return estimateBatchFeedRange(batch,days,false);
  }

  function estimateBatchFeedFromToday(batch, days) {
    return estimateBatchFeedRange(batch,days,true);
  }

  function updateFeedIntakeForecast(batch) {
    const output=$("#feedIntakeForecastSummary");
    if(!batch){
      if(output)output.innerHTML='<p class="empty-message">Select a batch to calculate future feed.</p>';
      return null;
    }
    const stats=calculate(batch);
    const estimate=estimateBatchFeedFromToday(batch,Math.max(0,stats.remainingDays??0));
    const stageCost=estimateStageFeedCost(estimate.dailyRows||[]);
    const lifecycleEstimate=estimateBatchLifecycleFeed(batch);
    const lifecycleCost=estimateStageFeedCost(lifecycleEstimate.dailyRows||[]);
    const lifecycleHost=$("#predictedFeedLifecycleBreakdown");
    if(lifecycleHost){
      const rows=lifecycleCost.byStage.map(item=>'<tr><td>'+escapeHTML(item.stage)+'</td><td>'+formatNumber(item.feedKg)+' kg</td><td>'+escapeHTML(item.formulaName)+'</td><td>'+(item.costPerKg==null?"Not available":money(item.costPerKg))+'</td><td>'+(item.cost==null?"Not available":money(item.cost))+'</td></tr>').join("");
      lifecycleHost.innerHTML=!lifecycleEstimate.available
        ? '<p class="empty-message">'+escapeHTML(lifecycleEstimate.reason)+'</p>'
        : '<table><thead><tr><th>Feed stage</th><th>Feed required</th><th>Active formula</th><th>Cost per kg (UGX)</th><th>Stage feed cost (UGX)</th></tr></thead><tbody>'+rows+'</tbody><tfoot><tr><th colspan="4">Modelled feed cost from placement to harvest</th><th>'+(lifecycleCost.cost==null||lifecycleEstimate.missingDays.length?"Incomplete":money(lifecycleCost.cost))+'</th></tr></tfoot></table><p class="form-help">Full-cycle model from the recorded placement age to target harvest, using saved daily intake, dated flock movements and the formula assigned to each stage. This is not a record of feed already consumed.'+(lifecycleEstimate.missingDays.length?' Missing daily intake on flock day(s): '+lifecycleEstimate.missingDays.slice(0,12).join(", ")+(lifecycleEstimate.missingDays.length>12?"…":"")+'.':'')+'</p>';
    }
    const predictedCost=$("#predictedFeedCost");
    const predictedCostNote=$("#predictedFeedCostNote");
    if(estimate.projected==null){
      const missing=estimate.missingDays?.length
        ? "Daily intake is missing for flock day"+(estimate.missingDays.length===1?" ":"s ")+estimate.missingDays.slice(0,12).join(", ")+(estimate.missingDays.length>12?"…":"")+"."
        : "A valid saved flock date and target harvest date are needed.";
      $("#predictedFeed").textContent="Not available";
      $("#predictedFeedNote").textContent=missing+" Enter daily intake values through the target harvest age. The Finisher stage continues from Day 22 onward.";
      if(predictedCost)predictedCost.textContent="Not available";
      if(predictedCostNote)predictedCostNote.textContent="A complete daily feed forecast is required before the cost can be calculated.";
      if(output)output.innerHTML='<p class="empty-message">'+escapeHTML(missing)+'</p>';
      return estimate;
    }
    $("#predictedFeed").textContent=formatNumber(estimate.projected)+" kg";
    $("#predictedFeedNote").textContent="Includes today’s remaining ration and each subsequent day through target harvest. Today’s requirement is reduced by feed already recorded as consumed today.";
    if(predictedCost)predictedCost.textContent=stageCost.cost==null?"Not available":money(stageCost.cost);
    if(predictedCostNote)predictedCostNote.textContent=stageCost.cost==null
      ? "Cannot complete the total until an active formula with a valid cost per kg is saved for: "+stageCost.missingStages.join(", ")+"."
      : "Estimated cost of the remaining feed to target harvest, using the saved formula cost per kg for each stage.";
    if(output){
      const currentBirds=birdCountOnDate(batch,today());
      output.innerHTML=
        '<div class="simulation-results-grid">'+
          '<div class="simulation-result"><span>Feed still required from today</span><strong>'+formatNumber(estimate.projected)+' kg</strong></div>'+
          '<div class="simulation-result"><span>Birds currently accounted for</span><strong>'+formatNumber(currentBirds)+'</strong></div>'+
          '<div class="simulation-result"><span>Days counted (including today)</span><strong>'+estimate.forecastDays+'</strong></div>'+
        '</div>'+
        '<p class="form-help">Daily requirement = live birds on that date × the entered kg per bird per day. Today’s recorded feed consumption is deducted from today’s daily requirement. Dated additions, sales and mortality are applied; future mortality is not assumed.</p>';
    }
    return estimate;
  }

  function renderFeedIntakeProfile(batch) {
    const host=$("#feedIntakeStages");
    if(!host)return;
    if(!batch){
      host.innerHTML='<p class="empty-message">Select a batch to set daily intake variables.</p>';
      const liveBirdsField=$("#feedIntakeLiveBirds");if(liveBirdsField)liveBirdsField.textContent="Not available";
      renderFeedStageFormulaCosts();
      return;
    }
    const profile=feedIntakeProfile(batch);
    const dateBasis=flockDateBasis(batch);
    const startDate=$("#feedIntakeStartDate");
    const initialAge=$("#feedIntakeInitialAge");
    const startDateSource=$("#feedIntakeStartDateSource");
    const currentAge=$("#feedIntakeCurrentAge");
    const liveBirds=birdCountOnDate(batch,today());
    const liveBirdsField=$("#feedIntakeLiveBirds");
    if(liveBirdsField)liveBirdsField.textContent=formatNumber(liveBirds)+" birds";
    if(startDate)startDate.textContent=batch.placementDate?formatDate(batch.placementDate):"Not saved in Batch Information";
    if(initialAge)initialAge.textContent=batch.initialAgeDays? "Day "+batch.initialAgeDays:"Not recorded";
    if(startDateSource)startDateSource.textContent=batch.initialAgeDays
      ? "Age counting starts at Day "+batch.initialAgeDays+" on the saved placement date. Calculated hatch date: "+formatDate(addDaysToISODate(batch.placementDate,1-batch.initialAgeDays))+"."
      : dateBasis?.kind==="hatch"
        ? "Initial age at placement has not been recorded. The current display uses the legacy saved hatch date; enter the actual initial age in Batch Information to correct it."
        : "Enter the actual initial age at placement in Batch Information. Day-old chicks are Day 1; older chicks start at their actual age on arrival.";
    const intakeStats=calculate(batch);
    if(currentAge)currentAge.textContent=intakeStats.age==null?"Not available":"Day "+intakeStats.age;
    renderFeedStageFormulaCosts();
    host.innerHTML=FEED_INTAKE_STAGES.map((stage,stageIndex)=>{
      const rows=[];
      for(let day=stage.startDay;day<=Math.min(stage.endDay??profile.length,profile.length);day++){
        const intake=profile[day-1];
        const grams=intake==null?null:intake*1000;
        const flockDailyKg=intake==null?null:intake*liveBirds;
        const costPerKg=formulaCostPerKg(formulaForIntakeStage(stage.id));
        const dailyCost=flockDailyKg==null||costPerKg==null?null:flockDailyKg*costPerKg;
        rows.push('<tr>'+
          '<td>Day '+day+'</td>'+
          '<td><input type="number" min="0.001" max="1" step="0.001" inputmode="decimal" data-feed-intake-day="'+day+'" aria-label="Day '+day+' daily intake kg per bird" value="'+(intake==null?"":feedRateText(intake))+'"></td>'+
          '<td data-feed-intake-grams="'+day+'">'+(grams==null?"—":formatNumber(grams)+' g')+'</td>'+
          '<td>'+formatNumber(liveBirds)+'</td>'+
          '<td data-feed-intake-flock-kg="'+day+'">'+(flockDailyKg==null?"—":formatNumber(flockDailyKg)+' kg')+'</td>'+
          '<td data-feed-intake-daily-cost="'+day+'">'+(intake==null?"—":dailyCost==null?"Not available":money(dailyCost))+'</td>'+
        '</tr>');
      }
      return '<details class="feed-intake-stage" '+(stageIndex===0?"open":"")+'>'+
        '<summary><strong>'+stage.name+'</strong><span>'+stage.rangeLabel+'</span></summary>'+
        '<div class="table-container"><table><thead><tr><th>Flock age</th><th>Daily intake (kg/bird)</th><th>Equivalent (g/bird/day)</th><th>Live birds (automatic)</th><th>Daily feed for live flock (kg)</th><th>Cost per day (UGX)</th></tr></thead><tbody>'+rows.join("")+'</tbody></table></div>'+
      '</details>';
    }).join("");
    $("#feedIntakeProfileStatus").textContent=Array.isArray(batch.dailyFeedIntakeKgPerBird) && batch.dailyFeedIntakeKgPerBird.length
      ?"Saved batch intake values loaded. New edits are saved automatically; blank days stay unfilled."
      :"No intake values have been entered for this batch. Enter actual daily values; they save automatically and blank days remain unfilled.";
    updateFeedIntakeForecast(batch);
  }

  let feedIntakeAutoSaveTimer=null;

  function invalidFeedIntakeInput() {
    return Array.from(document.querySelectorAll("[data-feed-intake-day]")).find(input=>{
      const raw=String(input.value||"").trim();
      if(raw==="")return false;
      const value=Number(raw);
      return !Number.isFinite(value)||value<0.001||value>1;
    })||null;
  }

  async function persistFeedIntakeProfile(automatic=false) {
    const batch=getBatch();
    if(!batch)return false;
    if(feedIntakeAutoSaveTimer){
      clearTimeout(feedIntakeAutoSaveTimer);
      feedIntakeAutoSaveTimer=null;
    }
    const batchId=batch.id;
    try{
      const invalid=invalidFeedIntakeInput();
      if(invalid){
        $("#feedIntakeProfileStatus").textContent="Day "+invalid.dataset.feedIntakeDay+" must be between 0.001 and 1 kg per bird per day. Correct it before saving.";
        return false;
      }
      // Keep the farmer's entered values and preserve unfilled days as null.
      // Predictions will mark forecasts with missing days as incomplete.
      batch.dailyFeedIntakeKgPerBird=feedIntakeProfile(batch);
      $("#feedIntakeProfileStatus").textContent=automatic?"Saving daily intake values to the cloud…":"Saving intake curve to the cloud…";
      await saveData();
      if(getBatch()?.id===batchId){
        $("#feedIntakeProfileStatus").textContent=automatic
          ?"Daily intake values saved to Supabase."
          :"Daily intake curve saved to Supabase.";
      }
      return true;
    }catch(error){
      console.error("Daily feed intake cloud save failed:",error);
      if(getBatch()?.id===batchId){
        $("#feedIntakeProfileStatus").textContent="Cloud save failed: "+(error.message||"Please check your connection and try Save intake curve again.");
      }
      return false;
    }
  }

  function scheduleFeedIntakeAutoSave() {
    if(feedIntakeAutoSaveTimer)clearTimeout(feedIntakeAutoSaveTimer);
    feedIntakeAutoSaveTimer=setTimeout(()=>{void persistFeedIntakeProfile(true);},900);
  }

  $("#saveFeedIntakeProfileBtn")?.addEventListener("click",async()=>{
    const button=$("#saveFeedIntakeProfileBtn");
    if(button)button.disabled=true;
    try{
      const saved=await persistFeedIntakeProfile(false);
      if(saved)notify("Daily feed intake curve saved.");
    }finally{if(button)button.disabled=false;}
  });

  $("#resetFeedIntakeProfileBtn")?.addEventListener("click",()=>{
    const batch=getBatch();
    if(!batch)return;
    batch.dailyFeedIntakeKgPerBird=Array(feedIntakeProfile(batch).length).fill(null);
    renderFeedIntakeProfile(batch);
    $("#feedIntakeProfileStatus").textContent="All intake values cleared. Enter actual daily intake values and save the curve.";
  });

  document.addEventListener("input",event=>{
    const input=event.target.closest("[data-feed-intake-day]");
    if(!input)return;
    const batch=getBatch();
    if(!batch)return;
    const day=Number(input.dataset.feedIntakeDay);
    if(!Number.isInteger(day)||day<1||day>feedIntakeProfile(batch).length)return;
    const profile=feedIntakeProfile(batch);
    const raw=String(input.value||"").trim();
    profile[day-1]=raw===""?null:Number(raw);
    batch.dailyFeedIntakeKgPerBird=profile;
    const intake=profile[day-1];
    const gramsCell=$('[data-feed-intake-grams="'+day+'"]');
    if(gramsCell)gramsCell.textContent=Number.isFinite(intake)&&intake>0?formatNumber(intake*1000)+" g":"—";
    const flockCell=$('[data-feed-intake-flock-kg="'+day+'"]');
    const dailyCostCell=$('[data-feed-intake-daily-cost="'+day+'"]');
    const liveBirds=birdCountOnDate(batch,today());
    const flockDailyKg=Number.isFinite(intake)&&intake>0?intake*liveBirds:null;
    if(flockCell)flockCell.textContent=flockDailyKg==null?"—":formatNumber(flockDailyKg)+" kg";
    const stage=feedStageForAge(day);
    const costPerKg=formulaCostPerKg(formulaForIntakeStage(stage?.id));
    const dailyCost=flockDailyKg==null||costPerKg==null?null:flockDailyKg*costPerKg;
    if(dailyCostCell)dailyCostCell.textContent=raw===""?"—":dailyCost==null?"Not available":money(dailyCost);
    $("#feedIntakeProfileStatus").textContent="Unsaved intake edit. Gram equivalent, daily flock requirement and cost per day are recalculated automatically. Press Save intake curve to store it with this batch.";
    updateFeedIntakeForecast(batch);
    renderLivePriceSimulation();
    scheduleFeedIntakeAutoSave();
  });

  $("#batchSelect")?.addEventListener("change",()=>{const batch=getBatch();if(!batch)return;if($('[data-page="variables"]')?.classList.contains("active"))renderFeedIntakeProfile(batch);else updateFeedIntakeForecast(batch);});
  document.addEventListener("agripredict:broiler-data-updated",()=>{
    const batch=getBatch();
    if($('[data-page="variables"]')?.classList.contains("active"))renderFeedIntakeProfile(batch);
    else if($('[data-page="predictions"]')?.classList.contains("active"))updateFeedIntakeForecast(batch);
  });

  function renderLivePriceSimulation() {
    const output=$("#priceSimulationOutput");
    if(!output)return;
    const change=number($("#priceSimulationChange")?.value);
    const changeLabel=$("#priceChangeValue");
    if(changeLabel)changeLabel.textContent=(change>0?"+":"")+change+"%";
    const days=number($("#priceSimulationHorizon")?.value)||60;
    const scope=$("#priceSimulationScope")?.value||"active";
    const selectedBatch=getBatch();
    const batches=scope==="farm"?data.batches:[selectedBatch].filter(Boolean);
    if(!batches.length){
      output.innerHTML='<p class="empty-message">Create or select a broiler batch before running this simulation.</p>';
      return;
    }
    let baselineFeed=0,feedCost=0,currentRevenue=0,recordedCosts=0,priceBasisAvailable=true,feedForecastAvailable=true;
    const rows=batches.map(batch=>{
      const estimate=estimateBatchFeed(batch,days);
      const stageCosts=estimateStageFeedCost(estimate.dailyRows||[]);
      if(estimate.projected==null)feedForecastAvailable=false;
      else{
        baselineFeed+=estimate.projected;
        if(stageCosts.cost==null)priceBasisAvailable=false;
        else feedCost+=stageCosts.cost;
      }
      currentRevenue+=estimate.stats.revenue;
      recordedCosts+=estimate.stats.totalCosts;
      return {name:batch.name||"Batch",feed:estimate.projected,cost:stageCosts.cost};
    });
    const simulatedFeedCost=feedForecastAvailable?feedCost*(1+change/100):null;
    const delta=simulatedFeedCost==null?null:simulatedFeedCost-feedCost;
    const projectedCost=simulatedFeedCost==null?null:recordedCosts+simulatedFeedCost;
    const projectedProfit=projectedCost==null?null:currentRevenue-projectedCost;
    const rowsHtml=rows.map(row=>'<tr><td>'+escapeHTML(row.name)+'</td><td>'+(row.feed==null?"Not available":formatNumber(row.feed)+" kg")+'</td><td>'+(row.cost==null?"Formula needed":money(row.cost))+'</td><td>'+(row.cost!=null?money(row.cost*(1+change/100)):"—")+'</td></tr>').join("");
    const basisText=priceBasisAvailable
      ?"Simulation only: actual formula costs and transactions are unchanged. Feed costs use the active saved formula cost/kg for each intake stage."
      :"The slider is active, but a complete stage-cost basis is missing. Save an active formula with a valid cost/kg for each stage used in this forecast.";
    output.innerHTML=
      '<div class="simulation-results-grid">'+
        '<div class="simulation-result"><span>Forecast feed requirement</span><strong>'+(feedForecastAvailable?formatNumber(baselineFeed)+" kg":"Not available")+'</strong></div>'+
        '<div class="simulation-result"><span>Current formula-based feed budget</span><strong>'+(feedForecastAvailable&&priceBasisAvailable?money(feedCost):"Not available")+'</strong></div>'+
        '<div class="simulation-result"><span>Simulated feed budget</span><strong>'+(feedForecastAvailable&&priceBasisAvailable?money(simulatedFeedCost):"Not available")+'</strong></div>'+
        '<div class="simulation-result"><span>Budget impact</span><strong class="'+(delta>0?"negative-value":"positive-value")+'">'+(feedForecastAvailable&&priceBasisAvailable?((delta>0?"+":"")+money(delta)):"—")+'</strong></div>'+
        '<div class="simulation-result"><span>Estimated costs incl. forecast feed</span><strong>'+(feedForecastAvailable&&priceBasisAvailable?money(projectedCost):"Not available")+'</strong></div>'+
        '<div class="simulation-result"><span>Illustrative profit / loss</span><strong>'+(feedForecastAvailable&&priceBasisAvailable?money(projectedProfit):"Not available")+'</strong></div>'+
      '</div>'+
      '<div class="table-container"><table><thead><tr><th>Batch</th><th>Forecast feed</th><th>Formula-based feed cost</th><th>Simulated feed cost</th></tr></thead><tbody>'+rowsHtml+'</tbody></table></div>'+
      '<p class="form-help">'+basisText+' Feed demand uses the saved day-by-day intake curve, future flock age and recorded flock movements. The profit figure is illustrative, not a final-batch profit forecast.</p>';
  }

  document.addEventListener("click", event => {
    if (event.target.closest('[data-view="prices"]')) {
      setTimeout(renderLivePriceSimulation, 0);
    }
  });
  $("#priceSimulationChange")?.addEventListener("input", renderLivePriceSimulation);
  ["priceSimulationHorizon","priceSimulationScope"].forEach(id => {
    $(`#${id}`)?.addEventListener("input", renderLivePriceSimulation);
    $(`#${id}`)?.addEventListener("change", renderLivePriceSimulation);
  });
  document.addEventListener("agripredict:feed-data-updated",()=>{
    const batch=getBatch();
    if($('[data-page="variables"]')?.classList.contains("active"))renderFeedIntakeProfile(batch);
    else if($('[data-page="predictions"]')?.classList.contains("active"))updateFeedIntakeForecast(batch);
    renderLivePriceSimulation();
  });
  document.addEventListener("agripredict:broiler-data-updated", renderLivePriceSimulation);
  $("#runPriceSimulationBtn")?.addEventListener("click", renderLivePriceSimulation);

function renderPriceSimulation() {
    renderLivePriceSimulation();
  }

  function renderExpenseAllocation(batch) {
    const output = $("#priceExpenseAllocation");
    if (!output) return;
    if (!batch) {
      output.innerHTML = '<p class="empty-message">Select a batch to view its expense breakdown.</p>';
      return;
    }
    const stats = calculate(batch);
    const categories = [
      ["Chick purchase", stats.chickCost],
      ["Feed consumed", stats.feedCost],
      ["Health and treatment", stats.healthCost]
    ];
    const otherExpenses = {};
    stats.records.filter(record => record.type === "expense").forEach(record => {
      const category = String(record.category || "Other").trim() || "Other";
      otherExpenses[category] = (otherExpenses[category] || 0) + number(record.amount);
    });
    Object.entries(otherExpenses).forEach(([category, amount]) => categories.push([category, amount]));
    const rows = categories.filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((sum, [, amount]) => sum + amount, 0);
    if (!(total > 0)) {
      output.innerHTML = '<p class="empty-message">No costs have been recorded for this batch yet. Record chick, feed, health or farm expenses to see where money is going.</p>';
      return;
    }
    output.innerHTML = `
      <div class="expense-allocation-total" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--border-color,#e5e7eb)">
        <span>Total recorded costs for ${escapeHTML(batch.name || "selected batch")}</span>
        <strong>${money(total)}</strong>
      </div>
      <div class="expense-allocation-list" style="display:grid;gap:16px;padding-top:16px">
        ${rows.map(([category, amount]) => {
          const share = amount / total * 100;
          return `
            <div class="expense-allocation-row">
              <div class="expense-allocation-label" style="display:flex;justify-content:space-between;gap:12px;margin-bottom:6px">
                <strong>${escapeHTML(category)}</strong>
                <span>${money(amount)} · ${formatNumber(share)}%</span>
              </div>
              <div class="expense-allocation-track" role="progressbar" aria-label="${escapeHTML(category)} share of recorded costs" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${share.toFixed(1)}" style="height:12px;background:var(--surface-muted,#e5e7eb);border-radius:999px;overflow:hidden">
                <div class="expense-allocation-fill" style="width:${Math.max(0, Math.min(100, share))}%;height:100%;background:var(--accent-color,#27845b);border-radius:999px"></div>
              </div>
            </div>`;
        }).join("")}
      </div>
      <p class="form-help">This breakdown uses recorded costs for the selected batch: chick placement, feed consumption, health costs and farm expenses. It is not cash-flow or unpaid supplier balances.</p>`;
  }

  function renderPrices() {
    const batch = getBatch();

    if (!batch) {
      renderExpenseAllocation(null);
      return;
    }
    renderExpenseAllocation(batch);

    const prices = [...(batch.priceChanges || [])]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    const latest = [];

    prices.forEach(price => {
      const key = `${price.category}-${price.item}`;

      if (!latest.some(item => `${item.category}-${item.item}` === key)) {
        latest.push(price);
      }
    });

    $("#currentPrices").innerHTML = latest.length
      ? `
        <table>
          <thead>
            <tr><th>Category</th><th>Item</th><th>Supplier</th><th>Current price</th><th>Effective date</th></tr>
          </thead>
          <tbody>
            ${latest.map(price => `
              <tr>
                <td>${escapeHTML(price.category)}</td>
                <td>${escapeHTML(price.item)}</td>
                <td>${escapeHTML(price.supplier || "--")}</td>
                <td>${money(price.price)} ${escapeHTML(price.unit || "")}</td>
                <td>${formatDate(price.date)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>`
      : '<p class="empty-message">No price information available.</p>';

    $("#priceHistory").innerHTML = prices.length
      ? `
        <table>
          <thead>
            <tr><th>Effective date</th><th>Category</th><th>Item</th><th>Supplier</th><th>Price</th><th>Notes</th></tr>
          </thead>
          <tbody>
            ${prices.map(price => `
              <tr>
                <td>${formatDate(price.date)}</td>
                <td>${escapeHTML(price.category)}</td>
                <td>${escapeHTML(price.item)}</td>
                <td>${escapeHTML(price.supplier || "--")}</td>
                <td>${money(price.price)} ${escapeHTML(price.unit || "")}</td>
                <td>${escapeHTML(price.notes || "--")}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>`
      : '<p class="empty-message">No price changes recorded yet.</p>';

    renderLivePriceSimulation();
  }

  /* =======================================================
     BATCH SETTINGS
  ======================================================= */

  function renderBatchSettings() {
    const batch = getBatch();

    if (!batch) {
      $("#batchDetails").innerHTML = '<p class="empty-message">No active batch selected. Create a batch or choose one from the list.</p>';
      $("#batchList").innerHTML = data.batches.map(item => `
        <div class="batch-list-item">
          <div class="batch-list-info">
            <strong>${escapeHTML(item.name || "Unnamed batch")}</strong>
            <small>${formatDate(item.placementDate)}</small>
          </div>
          <div class="batch-list-actions">
            <button type="button" class="btn btn-outline" data-switch-batch="${escapeHTML(item.id)}">Switch</button>
            <button type="button" class="btn btn-danger" data-delete-batch="${escapeHTML(item.id)}">Delete</button>
          </div>
        </div>
      `).join("");
      return;
    }

    const details = [
      ["Batch name", batch.name],
      ["Poultry house", batch.house],
      ["Breed", batch.breed],
      ["Supplier", batch.supplier],
      ["Birds placed", formatNumber(batch.initialBirds)],
      ["Initial age at placement", batch.initialAgeDays ? `${batch.initialAgeDays} days` : "Not recorded — edit Batch Information"],
      ["Calculated hatch date", batch.initialAgeDays && batch.placementDate ? formatDate(addDaysToISODate(batch.placementDate,1-batch.initialAgeDays)) : "Not calculated"],
      ["Placement date", formatDate(batch.placementDate)],
      ["Cost per chick", money(batch.chickCost)],
      ["Target age", batch.targetAgeConfirmed === true && batch.targetAgeDays ? `${batch.targetAgeDays} days` : "Confirm target age in batch settings"],
      ["Calculated harvest date", formatDate(targetHarvestDate(batch, calculate(batch).targetAge))],
      ["Target weight", `${batch.targetWeight || "--"} kg`],
      ["Expected selling price", money(batch.expectedPrice)],
      ["Price basis", batch.priceBasis],
      ["Notes", batch.notes]
    ];

    $("#batchDetails").innerHTML = `
      <div class="settings-detail-list">
        ${details.map(([label, value]) => `
          <div class="financial-summary-row">
            <span>${escapeHTML(label)}</span>
            <strong>${escapeHTML(value || "--")}</strong>
          </div>
        `).join("")}
      </div>
    `;

    $("#batchList").innerHTML = data.batches.map(item => `
      <div class="batch-list-item">
        <div class="batch-list-info">
          <strong>${escapeHTML(item.name || "Unnamed batch")}</strong>
          <small>${formatDate(item.placementDate)}${item.records?.length ? ` · ${item.records.length} daily records` : ""}</small>
        </div>
        <div class="batch-list-actions">
          <button type="button" class="btn btn-outline" data-switch-batch="${escapeHTML(item.id)}">
            ${item.id === activeBatchId ? "Active" : "Switch"}
          </button>
          <button type="button" class="btn btn-danger" data-delete-batch="${escapeHTML(item.id)}">Delete</button>
        </div>
      </div>
    `).join("");
  }

  async function deleteBatch(batchId) {
    const batch = data.batches.find(item => item.id === batchId);
    if (!batch) return;

    const recordCount = Array.isArray(batch.records) ? batch.records.length : 0;
    const confirmed = window.confirm(
      `Delete batch "${batch.name || "Unnamed batch"}"?\n\nThis permanently deletes the batch and its ${recordCount} daily record(s). Feed allocations and consumption linked to this batch will also be removed. This cannot be undone.`
    );
    if (!confirmed) return;

    try {
      await window.FratelCloud.deleteLivestockBatch(batch, "broiler");
    } catch (error) {
      notify("Could not delete the batch from the cloud: " + (error.message || "Please try again."));
      return;
    }

    data.batches = data.batches.filter(item => item.id !== batchId);

    if (activeBatchId === batchId) activeBatchId = data.batches[0]?.id || "";
    try {
      const feedAppState = window.AgriPredictFeed?.state;
      if (feedAppState) {
        const liveAllocationIds = new Set(feedAppState.allocations.filter(item => item.batchId === batchId).map(item => item.id));
        feedAppState.allocations = feedAppState.allocations.filter(item => item.batchId !== batchId);
        feedAppState.consumption = feedAppState.consumption.filter(item => item.batchId !== batchId);
        feedAppState.batches = feedAppState.batches.filter(item => item.id !== batchId);
        feedAppState.finishedMovements = feedAppState.finishedMovements.filter(item => !liveAllocationIds.has(item.reference));
        if (feedAppState.selectedBatch === batchId) feedAppState.selectedBatch = "";
        await window.AgriPredictFeed.save();
      }
    } catch (error) {
      console.error("Could not clean linked feed batch records:", error);
      notify("The batch was deleted, but some linked feed records need attention.");
    }

    await saveData();
    populateBatchSelect();
    if (data.batches.length) {
      renderDashboard();
      renderBatchSettings();
    } else {
      activeBatchId = "";
      $("#workspaceView").hidden = true;
      $("#setupView").hidden = false;
      $("#batchDetails").innerHTML = '<p class="empty-message">No batches yet. Create a new batch to get started.</p>';
      $("#batchList").innerHTML = '<p class="empty-message">No batches to display.</p>';
    }
    window.dispatchEvent(new CustomEvent("agripredict:broiler-data-updated"));
    notify("Batch deleted.");
  }

  $("#batchList").addEventListener("click", async event => {
    const deleteButton = event.target.closest("[data-delete-batch]");
    if (deleteButton) {
      deleteBatch(deleteButton.dataset.deleteBatch);
      return;
    }

    const button = event.target.closest("[data-switch-batch]");
    if (!button) return;

    activeBatchId = button.dataset.switchBatch;
    try { await saveData(); } catch (error) { notify("Could not save batch selection: " + error.message); return; }
    populateBatchSelect();
    renderDashboard();
    renderBatchSettings();
    notify("Batch switched.");
  });

  /* =======================================================
     REPORTS AND EXPORTS
  ======================================================= */

  function reportRows(reportType) {
    const batch = getBatch();

    if (!batch) return [];

    const stats = calculate(batch);

    if (reportType === "summary") {
      return [
        ["Batch", batch.name],
        ["House", batch.house],
        ["Breed", batch.breed],
        ["Placement date", batch.placementDate],
        ["Birds placed", batch.initialBirds],
        ["Birds alive", stats.alive],
        ["Mortality", stats.mortality],
        ["Birds sold", stats.sold],
        ["Age in days", stats.age],
        ["Feed consumed (kg)", stats.feedConsumed],
        ["Total expenditure (UGX)", stats.totalCosts],
        ["Revenue (UGX)", stats.revenue],
        ["Profit/loss (UGX)", stats.profit]
      ];
    }

    if (reportType === "growth") {
      return [
        ["Date", "Sample size", "Average weight (kg)"],
        ...stats.weights.map(record => [
          record.date,
          record.sampleSize,
          record.averageWeight
        ])
      ];
    }

    if (reportType === "financials") {
      const rows=[];
      if(stats.chickCost>0) rows.push([batch.placementDate,"Chick purchase",`${batch.initialBirds} chicks`,stats.chickCost]);
      stats.records.forEach(record=>{
        if(record.type==="expense") rows.push([record.date,"Expense",record.description||record.category||"Farm expense",record.amount]);
        if(record.type==="feed") rows.push([record.date,"Feed",`${record.quantity} kg · ${record.feedType||"Feed intake"}`,number(record.totalCost)||number(record.quantity)*number(record.unitPrice)]);
        if(record.type==="health"&&number(record.cost)>0) rows.push([record.date,"Health",record.description||record.eventType||"Health event",record.cost]);
        if(record.type==="sale") rows.push([record.date,"Sale",record.description||record.category||record.customer||"Bird sale",record.amount]);
      });
      return [["Date","Type","Description","Amount (UGX)"],...rows.sort((a,b)=>String(b[0]||"").localeCompare(String(a[0]||"")))];
    }

    return [
      ["Date", "Activity", "Details"],
      ...stats.records.map(record => [
        record.date,
        recordTitle(record),
        recordSummary(record)
      ])
    ];
  }

  function downloadCSV(rows, filename) {
    const csv = rows.map(row =>
      row.map(value =>
        `"${String(value ?? "").replace(/"/g, '""')}"`
      ).join(",")
    ).join("\n");

    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8;"
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  }

  $$("[data-report]").forEach(button => {
    button.addEventListener("click", () => {
      const type = button.dataset.report;
      const batch = getBatch();

      if (!batch) return notify("Select a batch first.");

      downloadCSV(
        reportRows(type),
        `${batch.name.replace(/[^a-z0-9]/gi, "_")}_${type}.csv`
      );

      notify("Report generated.");
    });
  });

  $("#exportCsvBtn")?.addEventListener("click", () => {
    const batch = getBatch();

    if (!batch) return notify("Select a batch first.");

    downloadCSV(
      reportRows("activities"),
      `${batch.name.replace(/[^a-z0-9]/gi, "_")}_activities.csv`
    );

    notify("CSV exported.");
  });

  $("#printReportBtn")?.addEventListener("click", () => {
    const batch = getBatch();

    if (!batch) return notify("Select a batch first.");

    const rows = reportRows("summary");

    const reportWindow = window.open("", "_blank");

    if (!reportWindow) {
      notify("Allow pop-ups to print the report.");
      return;
    }

    reportWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>FratelAgriPredict Batch Report</title>
        <style>
          body{font-family:Arial,sans-serif;padding:35px;color:#26352c}
          h1{color:#176b43}
          table{width:100%;border-collapse:collapse;margin-top:25px}
          td{padding:12px;border-bottom:1px solid #ddd}
          td:first-child{font-weight:bold;width:40%}
        </style>
      </head>
      <body>
        <h1>FratelAgriPredict</h1>
        <h2>Broiler batch report</h2>
        <p>Generated: ${formatDate(today())}</p>
        <table>
          ${rows.map(row => `
            <tr>
              <td>${escapeHTML(row[0])}</td>
              <td>${escapeHTML(row[1])}</td>
            </tr>
          `).join("")}
        </table>
        <script>window.onload=()=>window.print();<\/script>
      </body>
      </html>
    `);

    reportWindow.document.close();
  });

  /* =======================================================
     HEADER ACTIONS
  ======================================================= */

  $("#notificationBtn")?.addEventListener("click", () => {
    const batch = getBatch();

    if (!batch) return notify("No active batch selected.");

    const stats = calculate(batch);

    notify(
      `${batch.name}: ${stats.alive} birds alive, ${stats.remainingDays} days to target harvest.`
    );
  });

  $("#profileBtn")?.addEventListener("click", () => {
    const batch=getBatch();
    const details=batch?`${batch.name} · ${formatNumber(calculate(batch).alive)} birds currently alive`:"No active batch selected";
    notify(`${details}. Your broiler records are linked to your signed-in FratelAgriPredict account.`);
  });

  window.addEventListener("agripredict:broiler-data-updated", () => {
    renderDashboard();
    renderCurrentPage();
  });

  window.addEventListener("agripredict:feed-data-updated", () => {
    if (!$("#workspaceView")?.hidden) renderDashboard();
  });

  /* =======================================================
     INITIALISE
  ======================================================= */

  async function initialise() {
    $("#setupView").hidden = false;
    $("#workspaceView").hidden = true;

    const dateInput = $("#placementDate");
    if (dateInput && !dateInput.value) dateInput.value = today();
    updateCalculatedHatchDatePreview();

    try {
      if (!window.FratelCloud) throw new Error("Cloud data service is missing from this page.");
      const { user } = await window.FratelCloud.ready();
      if (data.ownerId && data.ownerId !== user.id) {
        data = { batches: [], ownerId: user.id };
        activeBatchId = "";
      } else {
        data.ownerId = user.id;
      }

      const cloudBatches = await window.FratelCloud.loadLivestockBatches("broiler");
      data.batches = cloudBatches.map(normaliseBatch);
      document.dispatchEvent(new CustomEvent("agripredict:broiler-data-loaded"));

      activeBatchId = data.batches[0]?.id || "";

      if (!data.batches.length) {
        activeBatchId = "";
        return;
      }

      openWorkspace();
    } catch (error) {
      console.error("Could not initialise broiler cloud records:", error);
      $("#setupError").textContent = "Could not load your online farm records. " +
        (error.message || "Please sign in and check your internet connection.");
      $("#setupView").hidden = false;
      $("#workspaceView").hidden = true;
    }
  }

  initialise();

})();


/* ============================================================
   AGRIPREDICT — BROILER FEED MANAGEMENT ENGINE
   Production-oriented frontend module
   Version: 1.0
   Database: authenticated Supabase storage only

   Feed records are loaded from and saved to the signed-in farmer's Supabase account.
   ============================================================ */

(() => {
  "use strict";

  const ENTERPRISE_TYPE = "piggery";
  const APP = window.PiggeryFeed = {};

  const CONFIG = {
    currency: "UGX",
    forecastDays: [7, 14, 21, 28],
    lowStockDays: 7
  };

  const STORAGE_KEY = "fratel_piggery_feed_v1";

  const state = {
    ingredients: [],
    suppliers: [],
    purchases: [],
    rawMovements: [],
    formulas: [],
    production: [],
    finishedMovements: [],
    allocations: [],
    consumption: [],
    priceHistory: [],
    feedingProfile: null,
    ownerId: null,
    batches: [],
    selectedBatch: "",
    activeTab: "overview"
  };

  let cloudSaveQueue = Promise.resolve();
  let cloudHydrationPromise = null;

  function defaultFeedingProfile() {
    return {
      version: 1,
      growOut: {
        weeks: 30,
        daysPerWeek: 7,
        dailyIntakeKgPerHead: Array(30).fill(null),
        stages: [
          { id: "pre_starter_1", name: "Pre-starter 1", startWeek: 1, endWeek: 1, formulaId: "" },
          { id: "pre_starter_2", name: "Pre-starter 2", startWeek: 2, endWeek: 6, formulaId: "" },
          { id: "starter", name: "Starter", startWeek: 7, endWeek: 10, formulaId: "" },
          { id: "grower", name: "Grower", startWeek: 11, endWeek: 16, formulaId: "" },
          { id: "finisher", name: "Finisher", startWeek: 17, endWeek: 30, formulaId: "" }
        ]
      },
      breeding: {
        groups: {
          boars: { dailyIntakeKgPerHead: null, formulaId: "" },
          gilts: { dailyIntakeKgPerHead: null, formulaId: "" },
          openSows: { dailyIntakeKgPerHead: null, formulaId: "" },
          drySows: { dailyIntakeKgPerHead: null, formulaId: "" },
          unclassifiedSows: { dailyIntakeKgPerHead: null, formulaId: "" }
        },
        gestation: {
          days: 115,
          dailyIntakeKgPerHead: Array(115).fill(null),
          formulaId: ""
        },
        lactation: {
          days: 35,
          dailyIntakeKgPerHead: Array(35).fill(null),
          formulaId: ""
        }
      }
    };
  }

  function normaliseFeedingProfile(input) {
    const defaults = defaultFeedingProfile();
    const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const grow = source.growOut && typeof source.growOut === "object" ? source.growOut : {};
    const oldGroups = source.breeding?.groups || {};
    const oldWeekValues = Array.isArray(grow.dailyIntakeKgPerHead) ? grow.dailyIntakeKgPerHead : [];
    const stages = Array.isArray(grow.stages) && grow.stages.length ? grow.stages : defaults.growOut.stages;
    const groupKeys = ["boars", "gilts", "openSows", "drySows", "unclassifiedSows"];
    const groups = {};
    groupKeys.forEach(key => {
      const prior = oldGroups[key] || source[key] || {};
      const raw = prior.dailyIntakeKgPerHead;
      groups[key] = {
        dailyIntakeKgPerHead: raw === "" || raw === undefined ? null : raw,
        formulaId: String(prior.formulaId || "")
      };
    });
    const copyCurve = (section, length) => {
      const raw = Array.isArray(section?.dailyIntakeKgPerHead) ? section.dailyIntakeKgPerHead : [];
      return Array.from({ length }, (_, index) => {
        const value = raw[index];
        if (value === null || value === undefined || value === "") return null;
        const parsed = Number(value);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
      });
    };
    return {
      version: 1,
      growOut: {
        weeks: 30,
        daysPerWeek: 7,
        dailyIntakeKgPerHead: copyCurve({ dailyIntakeKgPerHead: oldWeekValues }, 30),
        stages: stages.map((stage, index) => ({
          id: String(stage.id || defaults.growOut.stages[index]?.id || "stage_" + (index + 1)),
          name: String(stage.name || defaults.growOut.stages[index]?.name || "Stage " + (index + 1)),
          startWeek: Number(stage.startWeek ?? defaults.growOut.stages[index]?.startWeek ?? 1),
          endWeek: Number(stage.endWeek ?? defaults.growOut.stages[index]?.endWeek ?? 30),
          formulaId: String(stage.formulaId || "")
        }))
      },
      breeding: {
        groups,
        gestation: {
          days: 115,
          dailyIntakeKgPerHead: copyCurve(source.breeding?.gestation, 115),
          formulaId: String(source.breeding?.gestation?.formulaId || "")
        },
        lactation: {
          days: 35,
          dailyIntakeKgPerHead: copyCurve(source.breeding?.lactation, 35),
          formulaId: String(source.breeding?.lactation?.formulaId || "")
        }
      },
      legacy: source.legacy && typeof source.legacy === "object"
        ? source.legacy
        : (Object.keys(source).length ? { previousFeedingProfile: source } : {})
    };
  }

  function validateFeedingVariablesProfile(profile) {
    const validateCurve = (values, label) => {
      if (!Array.isArray(values)) throw new Error(label + " intake curve is invalid.");
      values.forEach((value, index) => {
        if (value === null || value === undefined || value === "") return;
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) {
          throw new Error(label + " intake on row " + (index + 1) + " must be greater than 0 and no more than 100 kg per animal per day.");
        }
      });
    };
    validateCurve(profile.growOut.dailyIntakeKgPerHead, "Grow-out");
    validateCurve(profile.breeding.gestation.dailyIntakeKgPerHead, "Gestation");
    validateCurve(profile.breeding.lactation.dailyIntakeKgPerHead, "Lactation");
    for (const [key, row] of Object.entries(profile.breeding.groups)) {
      if (row.dailyIntakeKgPerHead !== null && row.dailyIntakeKgPerHead !== "") {
        const value = Number(row.dailyIntakeKgPerHead);
        if (!Number.isFinite(value) || value <= 0 || value > 100) {
          throw new Error(key + " daily intake must be greater than 0 and no more than 100 kg per animal.");
        }
      }
    }
    const seenWeeks = new Set();
    profile.growOut.stages.forEach(stage => {
      const start = Number(stage.startWeek), end = Number(stage.endWeek);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > 30 || end < start) {
        throw new Error(stage.name + " must have a valid week range between Week 1 and Week 30.");
      }
      for (let week = start; week <= end; week++) {
        if (seenWeeks.has(week)) throw new Error("Grow-out formula stages overlap at Week " + week + ".");
        seenWeeks.add(week);
      }
      if (stage.formulaId && !state.formulas.some(formula => formula.id === stage.formulaId && formula.status === "active")) {
        throw new Error("Choose an active saved formula for " + stage.name + ", or leave it unassigned.");
      }
    });
    for (const section of [profile.breeding.gestation, profile.breeding.lactation, ...Object.values(profile.breeding.groups)]) {
      if (section.formulaId && !state.formulas.some(formula => formula.id === section.formulaId && formula.status === "active")) {
        throw new Error("One of the selected feeding formulas is no longer active. Choose an active formula.");
      }
    }
    return true;
  }

  async function loadState() {
    return hydrateFromCloud();
  }

  async function saveState() {
    if (cloudHydrationPromise) await cloudHydrationPromise;
    else if (!state.ownerId) await hydrateFromCloud();
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    ["ingredients", "suppliers", "purchases", "rawMovements", "formulas",
      "production", "finishedMovements", "allocations", "consumption", "priceHistory"].forEach(key => {
      state[key].forEach(item => {
        if (!uuidPattern.test(String(item.id || ""))) item.id = crypto.randomUUID();
      });
    });
    if (!window.FratelCloud || typeof window.FratelCloud.saveFeedState !== "function") {
      throw new Error("Supabase feed storage is unavailable. Feed records were not saved.");
    }
    const snapshot = JSON.parse(JSON.stringify(state));
    const task = cloudSaveQueue.catch(() => {}).then(async () => {
      const { user } = await window.FratelCloud.ready();
      if (snapshot.ownerId && snapshot.ownerId !== user.id) {
        throw new Error("Feed records belong to a different farmer account. Reload before saving.");
      }
      snapshot.ownerId = user.id;
      state.ownerId = user.id;
      await window.FratelCloud.saveFeedState(snapshot, ENTERPRISE_TYPE);
      document.dispatchEvent(new CustomEvent("agripredict:feed-cloud-saved"));
      return true;
    });
    cloudSaveQueue = task;
    task.catch(error => {
      console.error("Feed records could not be saved to Supabase:", error);
      document.dispatchEvent(new CustomEvent("agripredict:cloud-save-error", {
        detail: { module: "feed", message: error.message || "Feed cloud save failed." }
      }));
    });
    return task;
  }

  function mergeRecords(remoteRows, localRows) {
    const merged = new Map();
    (Array.isArray(remoteRows) ? remoteRows : []).forEach(row => {
      if (row && row.id) merged.set(String(row.id), row);
    });
    (Array.isArray(localRows) ? localRows : []).forEach(row => {
      if (row && row.id && !merged.has(String(row.id))) merged.set(String(row.id), row);
    });
    return [...merged.values()];
  }

  async function hydrateFromCloud() {
    if (cloudHydrationPromise) return cloudHydrationPromise;
    cloudHydrationPromise = (async () => {
      if (!window.FratelCloud || typeof window.FratelCloud.loadFeedState !== "function") {
        throw new Error("Supabase feed storage is unavailable.");
      }
      const { user } = await window.FratelCloud.ready();
      const remote = await window.FratelCloud.loadFeedState(true, ENTERPRISE_TYPE);
      const arrayKeys = [
        "ingredients", "suppliers", "purchases", "rawMovements", "formulas",
        "production", "finishedMovements", "allocations", "consumption", "priceHistory"
      ];
      arrayKeys.forEach(key => { state[key] = Array.isArray(remote[key]) ? remote[key] : []; });
      state.ingredients.forEach(ingredient => refreshActiveFormulaCosts(ingredient.id));
      state.batches = Array.isArray(remote.batches) ? remote.batches : [];
      if (typeof window.FratelCloud.loadPiggeryFeedingProfile === "function") {
        const savedProfile = await window.FratelCloud.loadPiggeryFeedingProfile();
        state.feedingProfile = normaliseFeedingProfile(savedProfile);
      } else {
        state.feedingProfile = defaultFeedingProfile();
      }
      state.ownerId = user.id;
      state.selectedBatch = state.batches.some(batch => batch.id === state.selectedBatch)
        ? state.selectedBatch : (state.batches[0]?.id || "");
      document.dispatchEvent(new CustomEvent("agripredict:feed-data-updated", {
        detail: { operation: "cloud-hydration" }
      }));
      return true;
    })().catch(error => {
      cloudHydrationPromise = null;
      console.error("Could not load feed records from Supabase:", error);
      document.dispatchEvent(new CustomEvent("agripredict:cloud-load-error", {
        detail: { module: "feed", message: error.message || "Feed cloud load failed." }
      }));
      throw error;
    });
    return cloudHydrationPromise;
  }


  /* ============================================================
     1. UTILITIES
     ============================================================ */

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const $$ = (selector, root = document) =>
    [...root.querySelectorAll(selector)];

  const uid = () =>
    crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const today = () => {
    const date = new Date();
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset)
      .toISOString()
      .slice(0, 10);
  };

  const number = value => {
    const result = Number(value);
    return Number.isFinite(result) ? result : 0;
  };

  const positive = (value, label) => {
    const result = Number(value);

    if (!Number.isFinite(result) || result <= 0) {
      throw new Error(`${label} must be greater than zero.`);
    }

    return result;
  };

  const money = value =>
    new Intl.NumberFormat("en-UG", {
      style: "currency",
      currency: CONFIG.currency,
      maximumFractionDigits: 0
    }).format(number(value));

  const quantity = value =>
    new Intl.NumberFormat("en-UG", {
      maximumFractionDigits: 2
    }).format(number(value));

  const escapeHTML = value =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);

  const sum = (items, getter) =>
    items.reduce((total, item) => total + number(getter(item)), 0);

  const dateIsValid = value =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00`));

  function notify(message, type = "success") {
    let element = $("#feedNotification");

    if (!element) {
      element = document.createElement("div");
      element.id = "feedNotification";
      element.className = "app-notification";
      document.body.appendChild(element);
    }

    element.textContent = message;
    element.dataset.type = type;
    element.hidden = false;

    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => {
      element.hidden = true;
    }, 3500);
  }

  function assertDate(value, label = "Date") {
    if (!dateIsValid(value)) {
      throw new Error(`${label} is invalid.`);
    }

    if (value > today()) {
      throw new Error(`${label} cannot be in the future.`);
    }
  }

  function assertText(value, label) {
    if (!String(value ?? "").trim()) {
      throw new Error(`${label} is required.`);
    }

    return String(value).trim();
  }

  /* ============================================================
     2. INGREDIENT CATALOGUE
     ============================================================ */

  function getIngredient(id) {
    return state.ingredients.find(item => item.id === id);
  }

  function addIngredient(data) {
    const name = assertText(data.name, "Ingredient name");

    if (state.ingredients.some(
      item => item.name.toLowerCase() === name.toLowerCase()
    )) {
      throw new Error("This ingredient already exists.");
    }

    const currentPrice = Number(data.currentPrice ?? data.price);
    if (!Number.isFinite(currentPrice) || currentPrice < 0) {
      throw new Error("Ingredient price must be a valid non-negative amount.");
    }
    const ingredient = {
      id: uid(),
      name,
      category: assertText(data.category, "Category"),
      unit: data.unit || "kg",
      currentPrice,
      protein: data.protein === "" || data.protein == null ? null : number(data.protein),
      energy: data.energy === "" || data.energy == null ? null : number(data.energy),
      fibre: data.fibre === "" || data.fibre == null ? null : number(data.fibre),
      calcium: data.calcium === "" || data.calcium == null ? null : number(data.calcium),
      phosphorus: data.phosphorus === "" || data.phosphorus == null ? null : number(data.phosphorus),
      lysine: data.lysine === "" || data.lysine == null ? null : number(data.lysine),
      methionine: data.methionine === "" || data.methionine == null ? null : number(data.methionine),
      active: true,
      createdAt: new Date().toISOString()
    };

    for (const field of [
      "protein", "energy", "fibre",
      "calcium", "phosphorus", "lysine", "methionine"
    ]) {
      if (ingredient[field] !== null && ingredient[field] < 0) {
        throw new Error(`${field} cannot be negative.`);
      }
    }

    state.ingredients.push(ingredient);
    return ingredient;
  }

  function updateIngredient(id, changes) {
    const ingredient = getIngredient(id);
    if (!ingredient) throw new Error("Ingredient not found.");
    if (!ingredient.active) throw new Error("Archived ingredients cannot be edited. Restore the ingredient first.");

    const normalized = {};
    if (changes.name !== undefined) normalized.name = assertText(changes.name, "Ingredient name");
    if (changes.category !== undefined) normalized.category = assertText(changes.category, "Category");
    if (changes.unit !== undefined) normalized.unit = assertText(changes.unit, "Purchase unit");

    if (normalized.name) {
      const duplicate = state.ingredients.some(item =>
        item.id !== id && item.name.toLowerCase() === normalized.name.toLowerCase()
      );
      if (duplicate) throw new Error("An ingredient with this name already exists.");
    }

    const numericFields = ["currentPrice", "protein", "energy", "fibre", "calcium", "phosphorus", "lysine", "methionine"];
    numericFields.forEach(key => {
      if (changes[key] === undefined) return;
      if (changes[key] === "" || changes[key] === null) {
        if (key === "currentPrice") throw new Error("Ingredient price is required.");
        normalized[key] = null;
        return;
      }
      const value = Number(changes[key]);
      if (!Number.isFinite(value) || value < 0) throw new Error(key + " must be a valid non-negative number.");
      normalized[key] = value;
    });

    const previousPrice = Number(ingredient.currentPrice);
    Object.assign(ingredient, normalized, { updatedAt: new Date().toISOString() });

    if (normalized.currentPrice !== undefined && normalized.currentPrice !== previousPrice) {
      state.priceHistory.push({
        id: uid(), ingredientId: ingredient.id, unitPrice: normalized.currentPrice,
        date: today(), source: "manual-price-update", createdAt: new Date().toISOString()
      });
    }

    if (Object.keys(normalized).length > 0) {
      refreshActiveFormulaCosts(ingredient.id);
    }
    return ingredient;
  }

  function deleteIngredient(id) {
    const ingredient = getIngredient(id);
    if (!ingredient) throw new Error("Ingredient not found.");

    const hasDependencies =
      state.formulas.some(formula => (formula.items || []).some(item => item.ingredientId === id)) ||
      state.purchases.some(item => item.ingredientId === id) ||
      state.rawMovements.some(item => item.ingredientId === id) ||
      state.priceHistory.some(item => item.ingredientId === id);

    if (hasDependencies) {
      ingredient.active = false;
      ingredient.archivedAt = new Date().toISOString();
      return { deleted: false, archived: true, ingredient };
    }

    state.ingredients = state.ingredients.filter(item => item.id !== id);
    return { deleted: true, archived: false, ingredient };
  }

  function archiveIngredient(id) {
    const ingredient = getIngredient(id);

    if (!ingredient) {
      throw new Error("Ingredient not found.");
    }

    ingredient.active = false;
  }

  /* ============================================================
     3. SUPPLIER MANAGEMENT
     ============================================================ */

  function addSupplier(data) {
    const supplier = {
      id: uid(),
      name: assertText(data.name, "Supplier name"),
      contact: data.contact || "",
      telephone: data.telephone || "",
      address: data.address || "",
      notes: data.notes || "",
      active: true,
      createdAt: new Date().toISOString()
    };

    state.suppliers.push(supplier);
    return supplier;
  }

  function getSupplier(id) {
    return state.suppliers.find(item => item.id === id);
  }

  function updateSupplier(id, changes) {
    const supplier = getSupplier(id);
    if (!supplier) throw new Error("Supplier not found.");
    const name = changes.name === undefined ? supplier.name : assertText(changes.name, "Supplier name");
    if (state.suppliers.some(item => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) throw new Error("A supplier with this name already exists.");
    supplier.name = name;
    ["contact", "telephone", "address", "notes"].forEach(key => { if (changes[key] !== undefined) supplier[key] = String(changes[key] || ""); });
    supplier.updatedAt = new Date().toISOString();
    return supplier;
  }

  function deleteSupplier(id) {
    const supplier = getSupplier(id);
    if (!supplier) throw new Error("Supplier not found.");
    const linked = state.purchases.some(item => item.supplierId === id && !item.voidedAt);
    if (linked) { supplier.active = false; supplier.archivedAt = new Date().toISOString(); return { deleted: false, archived: true, supplier }; }
    state.suppliers = state.suppliers.filter(item => item.id !== id);
    return { deleted: true, archived: false, supplier };
  }

  /* ============================================================
     4. INVENTORY LEDGER
     ============================================================ */

  function rawStock(ingredientId) {
    return sum(
      state.rawMovements.filter(
        movement => movement.ingredientId === ingredientId
      ),
      movement => movement.quantity
    );
  }

  function finishedStock(formulaId) {
    return sum(
      state.finishedMovements.filter(
        movement => movement.formulaId === formulaId
      ),
      movement => movement.quantity
    );
  }

  function addRawMovement(data) {
    const ingredient = getIngredient(data.ingredientId);

    if (!ingredient) {
      throw new Error("Select a valid ingredient.");
    }

    const enteredQuantity = positive(data.quantity, "Quantity");
    const qty = Number(enteredQuantity.toFixed(3));
    if (qty <= 0) {
      throw new Error("Stock movement quantity must be at least 0.001 of the selected unit.");
    }

    const movement = {
      id: uid(),
      ingredientId: ingredient.id,
      type: data.type,
      quantity: qty,
      unitCost: number(data.unitCost),
      reference: data.reference || "",
      date: data.date || today(),
      notes: data.notes || "",
      createdAt: new Date().toISOString()
    };

    if (!dateIsValid(movement.date)) {
      throw new Error("Invalid stock movement date.");
    }

    const allowedTypes = [
      "purchase",
      "production_use",
      "adjustment_in",
      "adjustment_out",
      "wastage"
    ];

    if (!allowedTypes.includes(movement.type)) {
      throw new Error("Invalid raw-material movement type.");
    }

    if (movement.type === "production_use" ||
        movement.type === "adjustment_out" ||
        movement.type === "wastage") {
      if (rawStock(ingredient.id) < qty) {
        throw new Error("Insufficient raw-material stock.");
      }

      movement.quantity = -qty;
    }

    state.rawMovements.push(movement);
    return movement;
  }

  function addFinishedMovement(data) {
    const qty = positive(data.quantity, "Quantity");

    const movement = {
      id: uid(),
      formulaId: data.formulaId,
      type: data.type,
      quantity: qty,
      unitCost: number(data.unitCost),
      date: data.date || today(),
      reference: data.reference || "",
      notes: data.notes || "",
      createdAt: new Date().toISOString()
    };

    if (["allocation", "wastage", "adjustment_out"].includes(data.type)) {
      if (finishedStock(data.formulaId) < qty) {
        throw new Error("Insufficient finished-feed stock.");
      }

      movement.quantity = -qty;
    }

    state.finishedMovements.push(movement);
    return movement;
  }

  /* ============================================================
     5. PROCUREMENT
     ============================================================ */

  function recordPurchase(data) {
    const supplier = getSupplier(data.supplierId);

    if (!supplier) {
      throw new Error("Select a valid supplier.");
    }

    const ingredient = getIngredient(data.ingredientId);

    if (!ingredient) {
      throw new Error("Select a valid ingredient.");
    }

    const qty = positive(data.quantity, "Purchase quantity");
    const unitPrice = positive(data.unitPrice, "Unit price");

    const totalCost = qty * unitPrice + number(data.transportCost) + number(data.otherCost);
    const paidAmount = number(data.paidAmount);
    const purchase = {
      id: uid(),
      supplierId: supplier.id,
      ingredientId: ingredient.id,
      invoiceNumber: data.invoiceNumber || "",
      date: data.date || today(),
      quantity: qty,
      unitPrice,
      transportCost: number(data.transportCost),
      otherCost: number(data.otherCost),
      totalCost,
      landedUnitCost: totalCost / qty,
      paidAmount,
      balanceDue: totalCost - paidAmount,
      paymentStatus: totalCost - paidAmount <= 0 ? "Paid" : paidAmount > 0 ? "Part paid" : "Unpaid",
      payments: paidAmount > 0 ? [{id:uid(),amount:paidAmount,date:data.date||today(),reference:"Initial payment"}] : [],
      notes: data.notes || "",
      createdAt: new Date().toISOString()
    };

    if (!dateIsValid(purchase.date)) throw new Error("Purchase date is invalid.");
    if (purchase.transportCost < 0 || purchase.otherCost < 0) {
      throw new Error("Additional purchase costs cannot be negative.");
    }
    if (paidAmount < 0 || paidAmount > totalCost) {
      throw new Error("Amount paid must be between zero and the purchase total.");
    }

    state.purchases.push(purchase);
    const previousPrice = Number(ingredient.currentPrice);
    ingredient.currentPrice = purchase.landedUnitCost;
    if (previousPrice !== ingredient.currentPrice) {
      state.priceHistory.push({
        id: uid(), ingredientId: ingredient.id, unitPrice: ingredient.currentPrice,
        date: purchase.date, source: "landed-purchase-price", purchaseId: purchase.id,
        createdAt: new Date().toISOString()
      });
      refreshActiveFormulaCosts(ingredient.id);
    }

    addRawMovement({
      ingredientId: ingredient.id,
      type: "purchase",
      quantity: qty,
      unitCost: purchase.landedUnitCost,
      reference: purchase.id,
      date: purchase.date
    });

    return purchase;
  }

  function updatePurchase(purchaseId, changes) {
    const purchase = state.purchases.find(item => item.id === purchaseId && !item.voidedAt);
    if (!purchase) throw new Error("Purchase record not found.");
    const supplier = getSupplier(changes.supplierId === undefined ? purchase.supplierId : changes.supplierId);
    const ingredient = getIngredient(changes.ingredientId === undefined ? purchase.ingredientId : changes.ingredientId);
    if (!supplier) throw new Error("Select a valid supplier.");
    if (!ingredient) throw new Error("Select a valid ingredient.");
    const quantity = positive(changes.quantity === undefined ? purchase.quantity : changes.quantity, "Purchase quantity");
    const unitPrice = positive(changes.unitPrice === undefined ? purchase.unitPrice : changes.unitPrice, "Unit price");
    const transportCost = number(changes.transportCost === undefined ? purchase.transportCost : changes.transportCost);
    const otherCost = number(changes.otherCost === undefined ? purchase.otherCost : changes.otherCost);
    const totalCost = quantity * unitPrice + transportCost + otherCost;
    const paidAmount = number(purchase.paidAmount);
    if (transportCost < 0 || otherCost < 0) throw new Error("Additional purchase costs cannot be negative.");
    if (totalCost + 0.005 < paidAmount) throw new Error("Purchase total cannot be lower than payments already recorded.");
    const purchaseDate = changes.date === undefined ? purchase.date : changes.date;
    if (!dateIsValid(purchaseDate)) throw new Error("Purchase date is invalid.");
    const oldIngredientId = purchase.ingredientId;
    Object.assign(purchase, { supplierId: supplier.id, ingredientId: ingredient.id, invoiceNumber: changes.invoiceNumber === undefined ? purchase.invoiceNumber : String(changes.invoiceNumber || ""), date: purchaseDate, quantity, unitPrice, transportCost, otherCost, totalCost, landedUnitCost: totalCost / quantity, balanceDue: Math.max(0, totalCost - paidAmount), paymentStatus: totalCost - paidAmount <= 0.005 ? "Paid" : paidAmount > 0 ? "Part paid" : "Unpaid", notes: changes.notes === undefined ? purchase.notes : String(changes.notes || ""), updatedAt: new Date().toISOString() });
    const movement = state.rawMovements.find(item => item.reference === purchase.id && item.type === "purchase");
    if (movement) Object.assign(movement, { ingredientId: ingredient.id, quantity, unitCost: purchase.landedUnitCost, date: purchaseDate });
    state.priceHistory = state.priceHistory.filter(item => item.purchaseId !== purchase.id);
    state.priceHistory.push({ id: uid(), ingredientId: ingredient.id, unitPrice: purchase.landedUnitCost, date: purchase.date, source: "landed-purchase-price", purchaseId: purchase.id, createdAt: new Date().toISOString() });
    [oldIngredientId, ingredient.id].forEach(id => {
      const item = getIngredient(id); if (!item) return;
      const latest = state.purchases.filter(p => p.ingredientId === id && !p.voidedAt).sort((x,y) => String(y.date).localeCompare(String(x.date)) || String(y.createdAt).localeCompare(String(x.createdAt)))[0];
      if (latest) item.currentPrice = Number(latest.landedUnitCost ?? latest.unitPrice);
      else { const prior = state.priceHistory.filter(entry => entry.ingredientId === id).sort((x,y) => String(y.date).localeCompare(String(x.date)))[0]; if (prior) item.currentPrice = Number(prior.unitPrice); }
      refreshActiveFormulaCosts(id);
    });
    return purchase;
  }

  function deletePurchase(purchaseId) {
    const purchase = state.purchases.find(item => item.id === purchaseId && !item.voidedAt);
    if (!purchase) throw new Error("Purchase record not found.");

    const movement = state.rawMovements.find(item =>
      item.reference === purchase.id && item.type === "purchase"
    );
    if (!movement) throw new Error("The original purchase stock entry is missing. The purchase was not voided.");

    const quantityToReverse = Math.abs(number(movement.quantity));
    if (!Number.isFinite(quantityToReverse) || quantityToReverse <= 0) {
      throw new Error("The original purchase stock entry has no valid quantity. The purchase was not voided.");
    }

    const ingredient = getIngredient(movement.ingredientId || purchase.ingredientId);
    if (!ingredient) throw new Error("The purchased ingredient could not be found. The purchase was not voided.");

    const availableStock = rawStock(ingredient.id);
    if (availableStock + 0.000001 < quantityToReverse) {
      throw new Error(
        "This purchase cannot be voided because only " + quantity(availableStock) +
        " " + (ingredient.unit || "units") + " remain, but " +
        quantity(quantityToReverse) + " must be reversed. Reconcile the stock first."
      );
    }

    const reversal = addRawMovement({
      ingredientId: ingredient.id,
      type: "adjustment_out",
      quantity: quantityToReverse,
      unitCost: number(movement.unitCost),
      reference: purchase.id,
      date: today(),
      notes: "Stock reversal for voided purchase " + (purchase.invoiceNumber || purchase.id)
    });

    purchase.voidedAt = new Date().toISOString();
    purchase.paymentStatus = "Voided";
    state.priceHistory = state.priceHistory.filter(item =>
      item.purchaseId !== purchase.id && item.id !== purchase.id
    );

    const latest = state.purchases
      .filter(item => item.ingredientId === ingredient.id && !item.voidedAt)
      .sort((a, b) =>
        String(b.date).localeCompare(String(a.date)) ||
        String(b.createdAt).localeCompare(String(a.createdAt))
      )[0];

    if (latest) {
      ingredient.currentPrice = Number(latest.landedUnitCost ?? latest.unitPrice);
    } else {
      const prior = state.priceHistory
        .filter(item => item.ingredientId === ingredient.id)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
      if (prior) ingredient.currentPrice = Number(prior.unitPrice);
    }

    refreshActiveFormulaCosts(ingredient.id);
    return { deleted: true, archived: true, purchase, reversal };
  }

  function recordPurchasePayment(purchaseId, data) {
    const purchase=state.purchases.find(item=>item.id===purchaseId);
    if(!purchase) throw new Error("Purchase record not found.");
    if(purchase.voidedAt) throw new Error("A voided purchase cannot receive another payment.");
    const amount=positive(data.amount,"Payment amount");
    const paid=number(purchase.paidAmount);
    const balance=Math.max(0,number(purchase.totalCost)-paid);
    if(amount>balance) throw new Error("Payment cannot exceed the outstanding balance.");
    const paymentDate=data.date||today();
    assertDate(paymentDate,"Payment date");
    purchase.payments=Array.isArray(purchase.payments)?purchase.payments:[];
    purchase.payments.push({id:uid(),amount,date:paymentDate,reference:data.reference||""});
    purchase.paidAmount=paid+amount;
    purchase.balanceDue=Math.max(0,number(purchase.totalCost)-purchase.paidAmount);
    purchase.paymentStatus=purchase.balanceDue<=0.005?"Paid":"Part paid";
    return purchase;
  }

  function purchaseSummary() {
    return {
      totalPurchases: state.purchases.filter(p => !p.voidedAt).length,
      quantityPurchased: sum(state.purchases.filter(p => !p.voidedAt), p => p.quantity),
      totalSpent: sum(state.purchases.filter(p => !p.voidedAt), p => p.totalCost)
    };
  }

  /* ============================================================
     6. FEED FORMULATION
     ============================================================ */

  function calculateFormula(items, options = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("A formula must contain ingredients.");
    }

    const resolved = items.map(item => {
      const ingredient = getIngredient(item.ingredientId);

      if (!ingredient || (!ingredient.active && options.allowInactive !== true)) {
        throw new Error("A selected ingredient is unavailable.");
      }

      const qty = positive(item.quantity, ingredient.name + " quantity");
      const priceValue = options.useSuppliedPrices === true ? item.unitPrice : ingredient.currentPrice;
      if (priceValue === null || priceValue === undefined || priceValue === "") {
        throw new Error(ingredient.name + " has no registered price. Enter its current landed price before using it in a formula.");
      }
      const unitPrice = Number(priceValue);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error(ingredient.name + " price must be a valid non-negative number.");
      }

      return {
        ingredientId: ingredient.id,
        name: ingredient.name,
        quantity: qty,
        unitPrice,
        cost: qty * unitPrice,
        nutrients: {
          protein: ingredient.protein,
          energy: ingredient.energy,
          fibre: ingredient.fibre,
          calcium: ingredient.calcium,
          phosphorus: ingredient.phosphorus,
          lysine: ingredient.lysine,
          methionine: ingredient.methionine
        }
      };
    });

    const totalWeight = sum(resolved, item => item.quantity);
    const totalCost = sum(resolved, item => item.cost);

    const nutrientNames = [
      "protein", "energy", "fibre",
      "calcium", "phosphorus", "lysine", "methionine"
    ];

    const nutrients = {};

    nutrientNames.forEach(name => {
      const complete = resolved.every(
        item => item.nutrients[name] !== null
      );

      if (!complete) {
        nutrients[name] = null;
        return;
      }

      nutrients[name] = resolved.reduce(
        (total, item) =>
          total + item.quantity * item.nutrients[name],
        0
      ) / totalWeight;
    });

    return {
      items: resolved.map(item => ({
        ...item,
        inclusionRate: item.quantity / totalWeight * 100
      })),
      totalWeight,
      totalCost,
      costPerKg: totalCost / totalWeight,
      nutrients
    };
  }

  function assertFormulaStockAvailable(items) {
    const shortages = (items || []).map(item => {
      const available = rawStock(item.ingredientId);
      return { name: item.name || getIngredient(item.ingredientId)?.name || "Ingredient",
        required: number(item.quantity), available, shortage: number(item.quantity) - available };
    }).filter(item => item.shortage > 0.000001);
    if (shortages.length) {
      throw new Error("Cannot save this formula: insufficient ingredient stock. " +
        shortages.map(item => `${item.name}: ${quantity(item.available)} kg available, ${quantity(item.shortage)} kg short.`).join(" "));
    }
  }

  function createFormula(data) {
    const name = assertText(data.name, "Formula name");
    const duplicate = state.formulas.some(item =>
      item.status === "active" &&
      String(item.name || "").trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase()
    );
    if (duplicate) throw new Error("A formula with this name already exists. Edit the existing formula instead.");

    const calculated = calculateFormula(data.items);
    

    const formula = {
      id: uid(),
      name,
      stage: data.stage || "custom",
      version: 1,
      status: "active",
      items: calculated.items,
      totalWeight: calculated.totalWeight,
      totalCost: calculated.totalCost,
      costPerKg: calculated.costPerKg,
      nutrients: calculated.nutrients,
      targetWeight: number(data.targetWeight) || calculated.totalWeight,
      notes: data.notes || "",
      createdAt: new Date().toISOString()
    };

    state.formulas.push(formula);
    return formula;
  }

  function reviseFormula(id, data) {
    const original = state.formulas.find(item => item.id === id);

    if (!original) throw new Error("Formula not found.");
    if (original.status !== "active") throw new Error("Only the active formula can be edited.");

    const originalIngredientIds = new Set((original.items || []).map(item => item.ingredientId));
    const requestedIds = new Set((data.items || []).map(item => item.ingredientId));
    data.items.forEach(item => {
      const ingredient = getIngredient(item.ingredientId);
      if (!ingredient) throw new Error("A selected ingredient is unavailable.");
      if (!ingredient.active && !originalIngredientIds.has(item.ingredientId)) {
        throw new Error("Archived ingredients cannot be added to a formula. Select an active catalogue ingredient.");
      }
    });
    const calculated = calculateFormula(data.items, { allowInactive: true });
    

    original.status = "superseded";

    const revision = {
      id: uid(),
      name: data.name || original.name,
      stage: data.stage || original.stage,
      version: original.version + 1,
      status: "active",
      items: calculated.items,
      totalWeight: calculated.totalWeight,
      totalCost: calculated.totalCost,
      costPerKg: calculated.costPerKg,
      nutrients: calculated.nutrients,
      targetWeight: number(data.targetWeight) || calculated.totalWeight,
      notes: data.notes || "",
      previousVersionId: original.id,
      createdAt: new Date().toISOString()
    };

    original.revisedToId = revision.id;
    state.formulas.push(revision);
    return revision;
  }

  function refreshActiveFormulaCosts(ingredientId) {
    state.formulas.filter(formula =>
      formula.status === "active" &&
      (formula.items || []).some(item => item.ingredientId === ingredientId)
    ).forEach(formula => {
      const currentItems = formula.items.map(item => {
        const ingredient = getIngredient(item.ingredientId);
        return {
          ingredientId: item.ingredientId,
          quantity: item.quantity,
          unitPrice: ingredient && ingredient.currentPrice !== null && ingredient.currentPrice !== undefined && ingredient.currentPrice !== "" ? ingredient.currentPrice : item.unitPrice
        };
      });
      if (currentItems.some(item => !getIngredient(item.ingredientId))) return;
      const calculated = calculateFormula(currentItems, {
        useSuppliedPrices: true,
        allowInactive: true
      });
      Object.assign(formula, {
        items: calculated.items,
        totalWeight: calculated.totalWeight,
        totalCost: calculated.totalCost,
        costPerKg: calculated.costPerKg,
        nutrients: calculated.nutrients,
        costUpdatedAt: new Date().toISOString()
      });
    });
  }

  function deleteFormula(id) {
    const formula = state.formulas.find(item => item.id === id);
    if (!formula) throw new Error("Formula not found.");
    if (formula.status !== "active") throw new Error("Only an active formula can be deleted.");

    const hasProduction = state.production.some(item => item.formulaId === id);
    const hasAllocations = state.allocations.some(item => item.formulaId === id);
    const hasStockMovements = state.finishedMovements.some(item => item.formulaId === id);

    if (hasProduction || hasAllocations || hasStockMovements) {
      formula.status = "archived";
      formula.archivedAt = new Date().toISOString();
      return { deleted: false, archived: true, formula };
    }

    state.formulas = state.formulas.filter(item => item.id !== id);
    return { deleted: true, archived: false, formula };
  }

  /* ============================================================
     7. FEED PRODUCTION
     ============================================================ */

  function produceFeed(data) {
    const formula = state.formulas.find(
      item => item.id === data.formulaId &&
      item.status === "active"
    );

    if (!formula) {
      throw new Error("Select an active formula.");
    }

    const targetWeight = positive(
      data.quantity,
      "Production quantity"
    );

    const scale = targetWeight / formula.totalWeight;

    const requiredIngredients = formula.items.map(item => ({
      ingredientId: item.ingredientId,
      quantity: item.quantity * scale,
      unitCost: item.unitPrice
    }));

    for (const item of requiredIngredients) {
      if (rawStock(item.ingredientId) < item.quantity) {
        const ingredient = getIngredient(item.ingredientId);

        throw new Error(
          `Insufficient stock of ${ingredient.name}.`
        );
      }
    }

    const productionCost = sum(
      requiredIngredients,
      item => item.quantity * item.unitCost
    );

    const record = {
      id: uid(),
      formulaId: formula.id,
      formulaVersion: formula.version,
      quantity: targetWeight,
      productionCost,
      costPerKg: number(formula.costPerKg),
      date: data.date || today(),
      batchNumber: data.batchNumber || "",
      notes: data.notes || "",
      createdAt: new Date().toISOString()
    };

    // Only deduct ingredients after all stock checks pass.
    requiredIngredients.forEach(item => {
      addRawMovement({
        ingredientId: item.ingredientId,
        type: "production_use",
        quantity: item.quantity,
        unitCost: item.unitCost,
        reference: record.id,
        date: record.date
      });
    });

    state.production.push(record);

    addFinishedMovement({
      formulaId: formula.id,
      type: "production",
      quantity: targetWeight,
      unitCost: record.costPerKg,
      reference: record.id,
      date: record.date
    });

    return record;
  }

  function updateProduction(productionId, changes) {
    const record = state.production.find(item => item.id === productionId);
    if (!record) throw new Error("Production record not found.");
    const formula = state.formulas.find(item => item.id === (changes.formulaId === undefined ? record.formulaId : changes.formulaId) && item.status === "active");
    if (!formula) throw new Error("Select an active formula.");
    const quantity = positive(changes.quantity === undefined ? record.quantity : changes.quantity, "Production quantity");
    const dateValue = changes.date === undefined ? record.date : changes.date;
    if (!dateIsValid(dateValue)) throw new Error("Production date is invalid.");
    const oldRaw = state.rawMovements.filter(item => item.reference === record.id && item.type === "production_use");
    const oldFinished = state.finishedMovements.filter(item => item.reference === record.id && item.type === "production");
    if (!oldFinished.length) throw new Error("The original finished-feed stock entry is missing. Production was not changed.");
    if (finishedStock(record.formulaId) + 0.000001 < record.quantity) throw new Error("This lot cannot be edited because some finished feed has already been allocated or used. Reconcile finished-feed stock first.");
    const scale = quantity / formula.totalWeight;
    for (const item of formula.items.map(item => ({ingredientId:item.ingredientId,quantity:item.quantity*scale}))) {
      const available = rawStock(item.ingredientId) + oldRaw.filter(m => m.ingredientId === item.ingredientId).reduce((sum,m) => sum + Math.abs(number(m.quantity)),0);
      if (available + 0.000001 < item.quantity) throw new Error("Insufficient stock of " + (getIngredient(item.ingredientId)?.name || "an ingredient") + " to update this production lot.");
    }
    const productionSnapshot=state.production.slice(), rawSnapshot=state.rawMovements.slice(), finishedSnapshot=state.finishedMovements.slice();
    try {
      state.rawMovements=state.rawMovements.filter(item => !(item.reference===record.id && item.type==="production_use"));
      state.finishedMovements=state.finishedMovements.filter(item => !(item.reference===record.id && item.type==="production"));
      state.production=state.production.filter(item => item.id!==record.id);
      const replacement=produceFeed({formulaId:formula.id,quantity,date:dateValue,batchNumber:changes.batchNumber===undefined?record.batchNumber:changes.batchNumber,notes:changes.notes===undefined?record.notes:changes.notes});
      const newId=replacement.id; replacement.id=record.id;
      state.rawMovements.forEach(item=>{if(item.reference===newId)item.reference=record.id;});
      state.finishedMovements.forEach(item=>{if(item.reference===newId)item.reference=record.id;});
      return replacement;
    } catch(error) {
      state.production=productionSnapshot; state.rawMovements=rawSnapshot; state.finishedMovements=finishedSnapshot; throw error;
    }
  }

  function deleteProduction(productionId) {
    const record=state.production.find(item=>item.id===productionId);
    if(!record) throw new Error("Production record not found.");
    const finished=state.finishedMovements.filter(item=>item.reference===record.id && item.type==="production");
    if(!finished.length) throw new Error("The original finished-feed stock entry is missing. Production was not deleted.");
    if(finishedStock(record.formulaId)+0.000001<record.quantity) throw new Error("This lot cannot be deleted because some finished feed has already been allocated or used. Reconcile finished-feed stock first.");
    state.rawMovements=state.rawMovements.filter(item=>!(item.reference===record.id && item.type==="production_use"));
    state.finishedMovements=state.finishedMovements.filter(item=>!(item.reference===record.id && item.type==="production"));
    state.production=state.production.filter(item=>item.id!==record.id);
    return record;
  }

  /* ============================================================
     8. BROILER BATCH REGISTRATION
     ============================================================ */

  function addBatch(data) {
    const targetAgeDays = Number(data.targetAgeDays);
    if (!Number.isInteger(targetAgeDays) || targetAgeDays <= 0) {
      throw new Error("Enter the farmer's target harvest age in whole days.");
    }
    const batch = {
      id: uid(),
      name: assertText(data.name, "Batch name"),
      hatchDate: data.hatchDate || null,
      placementDate: data.placementDate,
      initialBirds: positive(data.initialBirds, "Initial birds"),
      targetAgeDays,
      targetAgeConfirmed: true,
      targetWeight: number(data.targetWeight),
      active: true,
      createdAt: new Date().toISOString()
    };

    assertDate(batch.placementDate, "Placement date");
    if (batch.hatchDate) {
      assertDate(batch.hatchDate, "Hatch date");
      if (batch.hatchDate > batch.placementDate) {
        throw new Error("Hatch date cannot be later than placement date.");
      }
    }

    state.batches.push(batch);
    return batch;
  }

  function getBatch(id) {
    return state.batches.find(item => item.id === id);
  }

  function batchAge(batch, date = today()) {
    if (!batch?.hatchDate || !dateIsValid(batch.hatchDate) || !dateIsValid(date)) return null;
    const start = new Date(`${batch.hatchDate}T00:00:00Z`);
    const end = new Date(`${date}T00:00:00Z`);
    const elapsedDays = Math.floor((end - start) / 86400000);
    return elapsedDays < 0 ? 0 : elapsedDays + 1;
  }

  function liveBirds(batchId) {
    const batch = getBatch(batchId);
    if (!batch) return 0;
    const pigEngine = window.FratelPiggeryEngine;
    if (pigEngine && typeof pigEngine.currentCount === "function") {
      return pigEngine.currentCount(batch);
    }
    return Math.max(0, number(batch.initialBirds));
  }

  /* ============================================================
     9. FEED ALLOCATION AND CONSUMPTION
     ============================================================ */

  function liveAnimalsInGroup(batch, group) {
    const pigEngine = window.FratelPiggeryEngine;
    const liveCount = pigEngine && typeof pigEngine.currentCount === "function"
      ? pigEngine.currentCount(batch) : number(batch.initialBirds);
    if (batch.kind !== "mothers") return group === batch.kind ? liveCount : 0;
    const statuses = {
      gilts: ["replacement_gilt"],
      openSows: ["open", "served", "uncertain"],
      gestatingSows: ["pregnant"],
      pregnantSows: ["pregnant"],
      lactatingSows: ["lactating"],
      drySows: ["dry"]
    };
    const sows = Array.isArray(batch.sows) ? batch.sows : [];
    if (group === "unclassifiedSows") return Math.max(0, liveCount - sows.length);
    return statuses[group] ? sows.filter(sow => statuses[group].includes(sow.status)).length : 0;
  }

  function allocateFeed(data) {
    const batch = getBatch(data.batchId);
    if (!batch) throw new Error("Select a valid pig batch.");
    const animalGroup = String(data.animalGroup || "").trim();
    if (batch.kind === "mothers" && !animalGroup) {
      throw new Error("Choose which reproductive group will receive this feed.");
    }
    if (animalGroup && liveAnimalsInGroup(batch, animalGroup) <= 0) {
      throw new Error("There are no currently registered live pigs in this feeding group.");
    }

    const formula = state.formulas.find(
      item => item.id === data.formulaId
    );

    if (!formula) {
      throw new Error("Select a valid feed formula.");
    }

    const qty = positive(data.quantity, "Allocation quantity");
    const availableStock = Math.max(0, finishedStock(formula.id));

    if (availableStock < qty) {
      throw new Error(`Only ${quantity(availableStock)} kg of ${formula.name} is available in finished-feed store.`);
    }

    const allocation = {
      id: uid(),
      batchId: batch.id,
      animalGroup: animalGroup || batch.kind,
      formulaId: formula.id,
      quantity: qty,
      // Formula costing is the single source of truth for every new allocation.
      costPerKg: number(formula.costPerKg),
      totalCost: qty * number(formula.costPerKg),
      date: data.date || today(),
      notes: data.notes || "",
      createdAt: new Date().toISOString()
    };

    addFinishedMovement({
      formulaId: formula.id,
      type: "allocation",
      quantity: qty,
      unitCost: allocation.costPerKg,
      reference: allocation.id,
      date: allocation.date
    });

    state.allocations.push(allocation);
    return allocation;
  }

  function allocationUsed(allocationId) {
    return sum(state.consumption.filter(item =>
      item.allocationId === allocationId && ["feed", "transfer_out"].includes(item.type)
    ), item => item.quantity);
  }

  function updateAllocation(allocationId, changes) {
    const allocation = state.allocations.find(item => item.id === allocationId);
    if (!allocation) throw new Error("Feed allocation not found.");
    const formula = state.formulas.find(item => item.id === changes.formulaId);
    const batch = getBatch(changes.batchId);
    if (!formula) throw new Error("Select a valid generated feed formula.");
    if (!batch) throw new Error("Select a valid broiler batch.");
    const qty = positive(changes.quantity, "Allocation quantity");
    const dateValue = changes.date || allocation.date || today();
    assertDate(dateValue, "Allocation date");
    const used = allocationUsed(allocation.id);
    const hasUsage = used > 0.000001;
    if (qty + 0.000001 < used) throw new Error(`Quantity cannot be less than ${quantity(used)} kg already consumed or transferred from this allocation.`);
    if (hasUsage && (batch.id !== allocation.batchId || formula.id !== allocation.formulaId)) {
      throw new Error("Batch and feed formula cannot be changed after feed has been consumed or transferred from this allocation.");
    }
    const oldFormulaId = allocation.formulaId;
    const oldQty = number(allocation.quantity);
    const oldMovement = state.finishedMovements.find(item =>
      item.reference === allocation.id && item.type === "allocation"
    );
    const stockCredit = oldFormulaId === formula.id ? oldQty : 0;
    if (finishedStock(formula.id) + stockCredit + 0.000001 < qty) {
      throw new Error("Insufficient finished-feed stock for this revised allocation.");
    }
    if (oldMovement) {
      oldMovement.formulaId = formula.id;
      oldMovement.quantity = -qty;
      oldMovement.unitCost = hasUsage ? number(allocation.costPerKg) : number(formula.costPerKg);
      oldMovement.date = dateValue;
    } else {
      addFinishedMovement({
        formulaId: formula.id, type: "allocation", quantity: qty,
        unitCost: number(formula.costPerKg), reference: allocation.id, date: dateValue
      });
    }
    allocation.batchId = batch.id;
    allocation.animalGroup = String(changes.animalGroup || allocation.animalGroup || batch.kind);
    allocation.formulaId = formula.id;
    allocation.quantity = qty;
    if (!hasUsage) allocation.costPerKg = number(formula.costPerKg);
    allocation.totalCost = qty * number(allocation.costPerKg);
    allocation.date = dateValue;
    allocation.notes = String(changes.notes || allocation.notes || "").trim();
    return allocation;
  }

  function deleteAllocation(allocationId) {
    const index = state.allocations.findIndex(item => item.id === allocationId);
    if (index < 0) throw new Error("Feed allocation not found.");
    const allocation = state.allocations[index];
    const used = allocationUsed(allocation.id);
    if (used > 0.000001) {
      throw new Error(`This allocation has ${quantity(used)} kg already consumed or transferred. It cannot be deleted; edit it only if the remaining balance allows.`);
    }
    const movement = state.finishedMovements.find(item =>
      item.reference === allocation.id && item.type === "allocation"
    );
    if (!movement) throw new Error("The original finished-feed stock movement is missing. Allocation was not deleted to avoid an incorrect stock balance.");
    // Retain an audit trail and return the allocated feed to finished stock.
    movement.type = "allocation_reversal";
    movement.quantity = Math.abs(number(movement.quantity));
    movement.notes = [movement.notes, `Allocation ${allocation.id} deleted and stock returned.`].filter(Boolean).join(" ");
    state.allocations.splice(index, 1);
    return { id: allocation.id, quantity: allocation.quantity, formulaId: allocation.formulaId };
  }

  function recordConsumption(data) {
    const batch = getBatch(data.batchId);

    if (!batch) {
      throw new Error("Select a valid batch.");
    }

    const allocation = state.allocations.find(
      item => item.id === data.allocationId &&
      item.batchId === batch.id
    );

    if (!allocation) {
      throw new Error("Select a valid feed allocation.");
    }

    const qty = positive(data.quantity, "Consumption quantity");

    const alreadyConsumed = sum(
      state.consumption.filter(
        item => item.allocationId === allocation.id &&
        ["feed", "transfer_out"].includes(item.type)
      ),
      item => item.quantity
    );

    if (alreadyConsumed + qty > allocation.quantity + 0.000001) {
      throw new Error("Consumption exceeds allocated feed.");
    }

    const record = {
      id: uid(),
      type: "feed",
      batchId: batch.id,
      animalGroup: allocation.animalGroup || batch.kind,
      allocationId: allocation.id,
      quantity: qty,
      date: data.date || today(),
      notes: String(data.notes || "").trim(),
      createdAt: new Date().toISOString()
    };

    assertDate(record.date);

    state.consumption.push(record);
    return record;
  }

  function updateConsumption(consumptionId, changes) {
    const record = state.consumption.find(item => item.id === consumptionId && item.type === "feed");
    if (!record) throw new Error("Daily feed consumption record not found.");
    const allocation = state.allocations.find(item => item.id === record.allocationId && item.batchId === record.batchId);
    if (!allocation) throw new Error("The original feed allocation could not be found. This record cannot be edited.");
    const quantity = changes.quantity === undefined ? number(record.quantity) : positive(changes.quantity, "Consumption quantity");
    const otherUsed = sum(state.consumption.filter(item =>
      item.id !== record.id && item.allocationId === allocation.id && ["feed", "transfer_out"].includes(item.type)
    ), item => item.quantity);
    if (otherUsed + quantity > allocation.quantity + 0.000001) {
      throw new Error("This change would exceed the feed remaining in the allocation.");
    }
    const date = changes.date === undefined ? record.date : changes.date;
    assertDate(date);
    record.quantity = quantity;
    record.date = date;
    if (changes.notes !== undefined) record.notes = String(changes.notes || "").trim();
    record.updatedAt = new Date().toISOString();
    return record;
  }

  function deleteConsumption(consumptionId) {
    const index = state.consumption.findIndex(item => item.id === consumptionId && item.type === "feed");
    if (index < 0) throw new Error("Daily feed consumption record not found.");
    const record = state.consumption[index];
    state.consumption.splice(index, 1);
    return { ...record, id: record.id, batchId: record.batchId, allocationId: record.allocationId, quantity: record.quantity };
  }

  function allocationRemaining(allocation) {
    const used = sum(state.consumption.filter(item =>
      item.allocationId === allocation.id && ["feed", "transfer_out"].includes(item.type)
    ), item => item.quantity);
    return Math.max(0, number(allocation.quantity) - used);
  }

  function recordMortality(data) {
    const batch = getBatch(data.batchId);

    if (!batch) {
      throw new Error("Select a valid batch.");
    }

    const qty = positive(data.quantity, "Mortality quantity");

    const record = {
      id: uid(),
      type: "mortality",
      batchId: batch.id,
      quantity: qty,
      date: data.date || today(),
      notes: data.notes || "",
      createdAt: new Date().toISOString()
    };

    assertDate(record.date);

    const historicalBirds = birdsAliveOnDate(batch.id, record.date);

    if (qty > historicalBirds) {
      throw new Error("Mortality exceeds birds alive on that date.");
    }

    state.consumption.push(record);
    return record;
  }

  function birdsAliveOnDate(batchId, date) {
    const batch = getBatch(batchId);
    if (!batch) return 0;
    const pigEngine = window.FratelPiggeryEngine;
    if (pigEngine && typeof pigEngine.currentCount === "function") {
      const records = (batch.records || []).filter(item => !item.date || item.date <= date);
      return pigEngine.currentCount({ ...batch, records });
    }
    return liveBirds(batchId);
  }

  /* ============================================================
     10. PRODUCTION PERFORMANCE
     ============================================================ */

  function batchFeedSummary(batchId) {
    const batch = getBatch(batchId);

    if (!batch) {
      throw new Error("Batch not found.");
    }

    const batchAllocations = state.allocations.filter(item => item.batchId === batchId);
    const allocatedGross = sum(batchAllocations, item => item.quantity);
    const transferredOut = sum(state.consumption.filter(item => item.batchId === batchId && item.type === "transfer_out"), item => item.quantity);
    const allocated = Math.max(0, allocatedGross - transferredOut);

    const consumed = sum(
      state.consumption.filter(
        item => item.batchId === batchId && item.type === "feed"
      ),
      item => item.quantity
    );

    const allocatedCost = sum(batchAllocations, item => item.totalCost);
    const transferredOutCost = sum(state.consumption.filter(item => item.batchId === batchId && item.type === "transfer_out"), item => {
      const allocation = state.allocations.find(row => row.id === item.allocationId);
      return number(item.quantity) * number(allocation?.costPerKg);
    });
    const feedCost = Math.max(0, allocatedCost - transferredOutCost);

    return {
      allocated,
      consumed,
      remainingAllocated: Math.max(0, allocated - consumed),
      feedCost,
      liveBirds: liveBirds(batchId),
      feedPerLiveBird:
        liveBirds(batchId) > 0 ? consumed / liveBirds(batchId) : 0
    };
  }

  function calculateFCR(batchId, weightGainKg) {
    const feed = batchFeedSummary(batchId);
    const gain = number(weightGainKg);

    if (gain <= 0) return null;

    return feed.consumed / gain;
  }

  function calculateMortalityRate(batchId) {
    const batch = getBatch(batchId);

    if (!batch || batch.initialBirds <= 0) return 0;

    return (
      (batch.initialBirds - liveBirds(batchId)) /
      batch.initialBirds
    ) * 100;
  }

  /* ============================================================
     11. FEED PRICE ANALYSIS
     ============================================================ */

  function formulaPriceSimulation(formulaId, changes) {
    const formula = state.formulas.find(
      item => item.id === formulaId
    );

    if (!formula) {
      throw new Error("Formula not found.");
    }

    const simulatedItems = formula.items.map(item => {
      const percentage = number(changes[item.ingredientId]);

      const newPrice = item.unitPrice * (1 + percentage / 100);

      return {
        ingredientId: item.ingredientId,
        quantity: item.quantity,
        unitPrice: newPrice
      };
    });

    const result = calculateFormula(simulatedItems, { useSuppliedPrices: true, allowInactive: true });

    return {
      originalCostPerKg: formula.costPerKg,
      simulatedCostPerKg: result.costPerKg,
      differencePerKg:
        result.costPerKg - formula.costPerKg,
      percentageChange:
        formula.costPerKg > 0
          ? (
              (result.costPerKg - formula.costPerKg) /
              formula.costPerKg
            ) * 100
          : 0
    };
  }

  /* ============================================================
     12. FORECASTING
     ============================================================ */

  function forecastBatch(batchId, daysAhead) {
    const batch = getBatch(batchId);
    if (!batch) throw new Error("Batch not found.");
    if (![7, 14, 21, 28].includes(Number(daysAhead))) {
      throw new Error("Forecast horizon must be 7, 14, 21 or 28 days.");
    }

    const estimate = window.FratelAgriPredictDashboard?.getFeedForecast?.(batchId, Number(daysAhead));
    const age = estimate?.currentAge ?? batchAge(batch);
    const daysRemaining = estimate?.remainingDays ?? null;
    const forecastDays = estimate?.forecastDays ?? null;
    const requirement = estimate?.projectedFeedRequirement ?? null;
    const feed = batchFeedSummary(batchId);
    const price = Number(averageFeedCostPerKg());
    const complete = requirement != null && (!estimate?.missingDays?.length);

    return {
      batch: batch.name,
      currentAge: age,
      forecastDays,
      projectedBirds: estimate?.projectedBirds ?? liveBirds(batchId),
      projectedFeedRequirement: complete ? requirement : null,
      currentAllocatedFeed: feed.remainingAllocated,
      projectedAdditionalFeed: complete ? Math.max(0, requirement - feed.remainingAllocated) : null,
      estimatedFeedCost: complete && Number.isFinite(price) && price > 0 ? requirement * price : null,
      estimatedTargetAge: daysRemaining,
      missingDays: estimate?.missingDays || [],
      dailyRows: estimate?.dailyRows || [],
      note: complete
        ? "Uses the batch's saved daily intake per bird for each remaining age day, adjusted for recorded flock movements."
        : "Complete the daily intake profile in Predictions for every forecast day. Missing intake values are not estimated."
    };
  }

  function averageFeedCostPerKg() {
    const totalProduction = sum(
      state.production,
      item => item.quantity
    );

    const totalCost = sum(
      state.production,
      item => item.productionCost
    );

    return totalProduction > 0
      ? totalCost / totalProduction
      : 0;
  }

  /* ============================================================
     13. FARM-WIDE SUMMARY
     ============================================================ */

  function farmSummary() {
    const raw = state.ingredients.map(ingredient => ({
      ingredient: ingredient.name,
      stock: rawStock(ingredient.id)
    }));

    const finished = state.formulas.map(formula => ({
      formula: formula.name,
      stock: finishedStock(formula.id)
    }));

    const totalProduced = sum(
      state.production,
      item => item.quantity
    );

    const totalProductionCost = sum(
      state.production,
      item => item.productionCost
    );

    const totalAllocated = sum(
      state.allocations,
      item => item.quantity
    );

    const totalConsumed = sum(
      state.consumption.filter(item => item.type === "feed"),
      item => item.quantity
    );

    const totalPurchases = sum(
      state.purchases,
      item => item.totalCost
    );

    return {
      ingredientStock: raw,
      finishedFeedStock: finished,
      totalProduced,
      totalProductionCost,
      averageProductionCostPerKg:
        totalProduced > 0
          ? totalProductionCost / totalProduced
          : 0,
      totalAllocated,
      totalConsumed,
      totalPurchases,
      activeBatches: state.batches.filter(batch => batch.active).length,
      lowStockIngredients: raw.filter(item => item.stock <= 0).length
    };
  }

  /* ============================================================
     14. BASIC VALIDATION AND DATA EXPORT
     ============================================================ */

  function validateState() {
    const errors = [];

    state.ingredients.forEach(item => {
      if (!item.id || !item.name) {
        errors.push("Invalid ingredient record.");
      }
    });

    state.purchases.forEach(item => {
      if (item.quantity <= 0 || item.totalCost < 0) {
        errors.push(`Invalid purchase: ${item.id}`);
      }
    });

    state.production.forEach(item => {
      if (item.quantity <= 0 || item.productionCost < 0) {
        errors.push(`Invalid production record: ${item.id}`);
      }
    });

    state.allocations.forEach(item => {
      if (item.quantity <= 0) {
        errors.push(`Invalid allocation: ${item.id}`);
      }
    });

    return {
      valid: errors.length === 0,
      errors
    };
  }

  function exportData() {
    return JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      state
    }, null, 2);
  }

  function downloadJSON() {
    const blob = new Blob([exportData()], {
      type: "application/json"
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `agripredict-feed-${today()}.json`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ============================================================
     15. PUBLIC APPLICATION API
     ============================================================ */

  const persistAfter = fn => async (...args) => {
    if (cloudHydrationPromise) await cloudHydrationPromise;
    else if (!state.ownerId) await hydrateFromCloud();
    const result = fn(...args);
    await saveState();
    document.dispatchEvent(new CustomEvent("agripredict:feed-data-updated", { detail: { operation: fn.name || "feed-update" } }));
    return result;
  };

  Object.assign(APP, {
    config: CONFIG,
    state,
    setBatches(batches, selectedId = "") {
      state.batches = Array.isArray(batches) ? batches : [];
      state.selectedBatch = state.batches.some(batch => batch.id === selectedId)
        ? selectedId : (state.batches.some(batch => batch.id === state.selectedBatch)
          ? state.selectedBatch : (state.batches[0]?.id || ""));
    },
    save: saveState,
    reload: hydrateFromCloud,
    hydrate: hydrateFromCloud,
    getFeedingProfile() {
      if (!state.feedingProfile) state.feedingProfile = defaultFeedingProfile();
      return state.feedingProfile;
    },
    async saveFeedingProfile(profile) {
      if (cloudHydrationPromise) await cloudHydrationPromise;
      else if (!state.ownerId) await hydrateFromCloud();
      const sourceProfile = profile;
      const nextProfile = normaliseFeedingProfile(sourceProfile);
      validateFeedingVariablesProfile(nextProfile);
      if (!window.FratelCloud || typeof window.FratelCloud.savePiggeryFeedingProfile !== "function") {
        throw new Error("Piggery Variables cloud storage is unavailable. Refresh the page and try again.");
      }
      const saved = await window.FratelCloud.savePiggeryFeedingProfile(nextProfile);
      // Preserve edits made while this network write was in flight. The UI autosave
      // loop sees the newer revision and immediately sends it in the next write.
      const latestLocalProfile = normaliseFeedingProfile(sourceProfile);
      const changedDuringSave = JSON.stringify(latestLocalProfile) !== JSON.stringify(nextProfile);
      state.feedingProfile = changedDuringSave ? latestLocalProfile : normaliseFeedingProfile(saved);
      document.dispatchEvent(new CustomEvent("agripredict:piggery-variables-updated", {
        detail: { operation: "save", profile: state.feedingProfile }
      }));
      return state.feedingProfile;
    },
    setBatches(batches, selectedId = "") {
      state.batches = Array.isArray(batches) ? batches : [];
      state.selectedBatch = state.batches.some(batch => batch.id === selectedId)
        ? selectedId
        : (state.batches.some(batch => batch.id === state.selectedBatch)
          ? state.selectedBatch : (state.batches[0]?.id || ""));
    },
    addIngredient: persistAfter(addIngredient),
    updateIngredient: persistAfter(updateIngredient),
    archiveIngredient: persistAfter(archiveIngredient),
    deleteIngredient: persistAfter(deleteIngredient),
    getIngredient,
    addSupplier: persistAfter(addSupplier),
    updateSupplier: persistAfter(updateSupplier),
    deleteSupplier: persistAfter(deleteSupplier),
    getSupplier,
    recordPurchase: persistAfter(recordPurchase),
    updatePurchase: persistAfter(updatePurchase),
    deletePurchase: persistAfter(deletePurchase),
    recordPurchasePayment: persistAfter(recordPurchasePayment),
    purchaseSummary,
    rawStock,
    finishedStock,
    addRawMovement: persistAfter(addRawMovement),
    calculateFormula,
    createFormula: persistAfter(createFormula),
    reviseFormula: persistAfter(reviseFormula),
    deleteFormula: async formulaId => {
      if (cloudHydrationPromise) await cloudHydrationPromise;
      else if (!state.ownerId) await hydrateFromCloud();
      await cloudSaveQueue.catch(() => {});
      const formula = state.formulas.find(item => item.id === formulaId);
      if (!formula) throw new Error("Formula not found.");
      if (formula.status !== "active") throw new Error("Only the active formula can be deleted.");

      const hasDependencies =
        state.production.some(item => item.formulaId === formulaId) ||
        state.allocations.some(item => item.formulaId === formulaId) ||
        state.finishedMovements.some(item => item.formulaId === formulaId);

      if (hasDependencies) {
        const result = deleteFormula(formulaId);
        await saveState();
        document.dispatchEvent(new CustomEvent("agripredict:feed-data-updated", {
          detail: { operation: "deleteFormula" }
        }));
        return result;
      }

      if (!window.FratelCloud || typeof window.FratelCloud.deleteFeedFormulaVersion !== "function") {
        throw new Error("The secure formula-delete service is unavailable. Refresh the page and try again.");
      }

      const cloudResult = await window.FratelCloud.deleteFeedFormulaVersion(formulaId, ENTERPRISE_TYPE);
      if (cloudResult?.linked) {
        formula.status = "archived";
        formula.archivedAt = new Date().toISOString();
        await saveState();
        document.dispatchEvent(new CustomEvent("agripredict:feed-data-updated", {
          detail: { operation: "deleteFormula" }
        }));
        return { deleted: false, archived: true, formula };
      }

      const result = deleteFormula(formulaId);
      document.dispatchEvent(new CustomEvent("agripredict:feed-data-updated", {
        detail: { operation: "deleteFormula" }
      }));
      return result;
    },
    produceFeed: persistAfter(produceFeed),
    updateProduction: persistAfter(updateProduction),
    deleteProduction: persistAfter(deleteProduction),
    addBatch: persistAfter(addBatch),
    getBatch,
    batchAge,
    liveBirds,
    allocateFeed: persistAfter(allocateFeed),
    updateAllocation: persistAfter(updateAllocation),
    deleteAllocation: persistAfter(deleteAllocation),
    recordConsumption: persistAfter(recordConsumption),
    updateConsumption: persistAfter(updateConsumption),
    deleteConsumption: async consumptionId => {
      if (cloudHydrationPromise) await cloudHydrationPromise;
      else if (!state.ownerId) await hydrateFromCloud();
      await cloudSaveQueue.catch(() => {});
      const index = state.consumption.findIndex(item => item.id === consumptionId && item.type === "feed");
      if (index < 0) throw new Error("Daily feed consumption record not found.");
      const record = { ...state.consumption[index] };
      const deleted = deleteConsumption(consumptionId);
      try {
        if (window.FratelCloud && typeof window.FratelCloud.deleteFeedConsumption === "function") {
          await window.FratelCloud.deleteFeedConsumption(consumptionId, ENTERPRISE_TYPE);
        } else {
          await saveState();
        }
      } catch (error) {
        state.consumption.splice(Math.min(index, state.consumption.length), 0, record);
        throw error;
      }
      document.dispatchEvent(new CustomEvent("agripredict:feed-data-updated", {
        detail: { operation: "deleteConsumption" }
      }));
      return deleted;
    },
    allocationRemaining,
    liveAnimalsInGroup,
    recordMortality: persistAfter(recordMortality),
    birdsAliveOnDate,
    batchFeedSummary,
    calculateFCR,
    calculateMortalityRate,
    formulaPriceSimulation,
    forecastBatch,
    averageFeedCostPerKg,
    farmSummary,
    validateState,
    exportData,
    downloadJSON
  });

  window.PiggeryFeedEngine = APP;
})();

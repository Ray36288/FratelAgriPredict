/* ============================================================
   FRATEL-AGRIPREDICT — SHARED SUPABASE DATA SERVICE
   This module centralises authenticated access to existing
   farm, enterprise, livestock and feed tables.
   It does not create tables or expose privileged credentials.
============================================================ */
(() => {
  "use strict";

  const TABLES = new Set([
    "farms", "farm_enterprises", "livestock_batches", "livestock_records",
    "production_records", "feed_ingredients", "feed_suppliers",
    "feed_purchases", "feed_stock_movements", "feed_formulas",
    "feed_formula_versions", "feed_formula_items", "feed_production",
    "finished_feed_movements", "feed_allocations", "feed_consumption",
    "farm_transactions", "farm_price_history", "forecast_runs",
    "forecast_scenarios", "broiler_workbook_models", "inventory_items", "inventory_movements",
    "layer_enterprise_data"
  ]);

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  // Retire the old browser-only farm data stores. Supabase Auth's own
  // session storage is deliberately left untouched.
  const LEGACY_FARM_KEYS = [
    "agripredict_broiler_v1", "agripredict_broiler_active",
    "agripredict_broiler_feed_v1", "agripredict_feed_formula_draft",
    "agripredict_portfolio_owner_v1", "agripredict_farm_inventory_v1",
    "agripredict_farm_expenses_v1"
  ];
  try {
    LEGACY_FARM_KEYS.forEach(key => localStorage.removeItem(key));
    sessionStorage.removeItem("agriUsername");
  } catch (error) {
    console.warn("Could not clear retired local farm-data stores:", error);
  }
  let currentUser = null;
  let farmPromise = null;
  const enterprisePromises = new Map();
  const livestockBatchLoadPromises = new Map();
  // Last successfully loaded/saved feed snapshot for each signed-in user.
  // It lets subsequent saves send only changed rows, while the first save
  // after a fresh page load still performs a full safe sync.
  const feedSnapshotsByUser = new Map();

  const cloneFeedSnapshot = value => JSON.parse(JSON.stringify(value));

  function changedFeedRows(rows, previousRows) {
    if (!Array.isArray(previousRows)) return rows;
    const previousById = new Map(previousRows.map(row => [String(row.id), JSON.stringify(row)]));
    return rows.filter(row => previousById.get(String(row.id)) !== JSON.stringify(row));
  }

  function client() {
    const db = window.supabaseClient;
    if (!db || typeof db.from !== "function") {
      throw new Error("Supabase is not ready. Check the Supabase scripts in this page.");
    }
    return db;
  }

  async function getUser(forceRefresh = false) {
    if (currentUser && !forceRefresh) return currentUser;
    const { data, error } = await client().auth.getUser();
    if (error) throw error;
    if (!data?.user) throw new Error("Your session has expired. Sign in again to access farm records.");
    currentUser = data.user;
    return currentUser;
  }

  async function ready() {
    const user = await getUser();
    return { user, client: client() };
  }

  async function ensureFarm() {
    if (farmPromise) return farmPromise;
    farmPromise = (async () => {
      const { user, client: db } = await ready();
      const { data: existing, error: readError } = await db
        .from("farms").select("id,name").eq("farmer_id", user.id).order("created_at", { ascending: true }).limit(1).maybeSingle();
      if (readError) throw readError;
      if (existing) return existing;

      const { data, error } = await db
        .from("farms")
        .insert({ farmer_id: user.id, name: "My Farm" })
        .select("id,name").single();
      if (error) throw error;
      return data;
    })().catch(error => {
      farmPromise = null;
      throw error;
    });
    return farmPromise;
  }

  function normaliseEnterpriseType(type) {
    const value = String(type || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const aliases = {
      broiler: "broiler_farming", broiler_farm: "broiler_farming",
      croiler: "croiler_farming", croiler_farm: "croiler_farming",
      layer: "layer_farming", layers: "layer_farming", layer_farm: "layer_farming",
      crop: "crop_farming", crops: "crop_farming", crop_farm: "crop_farming",
      dairy: "dairy_farming", dairy_farm: "dairy_farming",
      fish: "fish_farming", fish_farm: "fish_farming",
      pig: "piggery", pigs: "piggery", pig_farming: "piggery"
    };
    return aliases[value] || value;
  }

  function enterpriseDisplayName(type) {
    const names = {
      broiler_farming: "Broiler Farming", croiler_farming: "Croiler Farming",
      layer_farming: "Layer Farming", piggery: "Piggery Farming",
      fish_farming: "Fish Farming", crop_farming: "Crop Farming",
      dairy_farming: "Dairy Farming"
    };
    const key = normaliseEnterpriseType(type);
    return names[key] || key.replace(/_/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
  }

  function livestockSpecies(type) {
    const key = normaliseEnterpriseType(type);
    if (key === "piggery") return "pig";
    if (key === "dairy_farming") return "cattle";
    if (key === "fish_farming") return "fish";
    return "chicken";
  }

  async function findFarm() {
    const { user, client: db } = await ready();
    const { data, error } = await db.from("farms")
      .select("id,name").eq("farmer_id", user.id)
      .order("created_at", { ascending: true }).limit(1).maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function findEnterprise(type) {
    const farm = await findFarm();
    if (!farm) return null;
    const { data, error } = await client().from("farm_enterprises")
      .select("id,farm_id,enterprise_type,name,status")
      .eq("farm_id", farm.id).eq("enterprise_type", normaliseEnterpriseType(type))
      .eq("status", "active").order("created_at", { ascending: true }).limit(1).maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function ensureEnterprise(type, displayName) {
    const enterpriseType = normaliseEnterpriseType(type);
    if (!enterpriseType) throw new Error("An enterprise type is required.");
    if (enterprisePromises.has(enterpriseType)) return enterprisePromises.get(enterpriseType);

    const promise = (async () => {
      const farm = await ensureFarm();
      const db = client();
      const { data: existing, error: readError } = await db
        .from("farm_enterprises")
        .select("id,farm_id,enterprise_type,name,status")
        .eq("farm_id", farm.id)
        .eq("enterprise_type", enterpriseType)
        .eq("status", "active")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (readError) throw readError;
      if (existing) return existing;

      const { data, error } = await db.from("farm_enterprises").insert({
        farm_id: farm.id,
        enterprise_type: enterpriseType,
        name: displayName || enterpriseType.replace(/\b\w/g, letter => letter.toUpperCase()),
        status: "active"
      }).select("id,farm_id,enterprise_type,name,status").single();
      if (error) throw error;
      return data;
    })().catch(error => {
      enterprisePromises.delete(enterpriseType);
      throw error;
    });
    enterprisePromises.set(enterpriseType, promise);
    return promise;
  }

  function table(name) {
    if (!TABLES.has(name)) throw new Error("This table is not enabled in the AgriPredict data service.");
    return client().from(name);
  }

  async function select(name, columns = "*", configure = null) {
    await ready();
    let request = table(name).select(columns);
    if (typeof configure === "function") request = configure(request) || request;
    const { data, error } = await request;
    if (error) throw error;
    return data || [];
  }

  async function insert(name, rows, returning = "*") {
    await ready();
    const { data, error } = await table(name).insert(rows).select(returning);
    if (error) throw error;
    return data;
  }

  async function upsert(name, rows, conflictColumns, returning = null) {
    await ready();
    const options = conflictColumns ? { onConflict: conflictColumns } : undefined;
    let request = table(name).upsert(rows, options);
    if (returning) request = request.select(returning);
    const { data, error } = await request;
    if (error) throw error;
    return data || [];
  }

  async function update(name, values, configure, returning = "*") {
    await ready();
    let request = table(name).update(values);
    if (typeof configure === "function") request = configure(request) || request;
    const { data, error } = await request.select(returning);
    if (error) throw error;
    return data;
  }

  async function remove(name, configure) {
    await ready();
    let request = table(name).delete();
    if (typeof configure === "function") request = configure(request) || request;
    const { data, error } = await request.select("id");
    if (error) throw error;
    return data || [];
  }

  async function loadLivestockBatches(enterpriseType = "broiler", createIfMissing = true) {
    const { user } = await ready();
    const enterpriseKey = normaliseEnterpriseType(enterpriseType);
    const cacheKey = `${user.id}:${enterpriseKey}:${createIfMissing ? "create" : "read"}`;
    const pending = livestockBatchLoadPromises.get(cacheKey);
    if (pending) return pending;

    const loadPromise = (async () => {
      const enterprise = createIfMissing
        ? await ensureEnterprise(enterpriseKey, enterpriseDisplayName(enterpriseKey))
        : await findEnterprise(enterpriseKey);
      if (!enterprise) return [];
      const rows = await select("livestock_batches", "*", query =>
        query.eq("enterprise_id", enterprise.id).order("start_date", { ascending: false })
      );
      return rows.map(row => {
        const saved = row.metadata?.appBatch && typeof row.metadata.appBatch === "object"
          ? row.metadata.appBatch : {};
        return {
          ...saved,
          id: row.metadata?.localId || row.id,
          cloudId: row.id,
          name: saved.name || row.batch_name,
          breed: saved.breed || row.breed || "",
          placementDate: saved.placementDate || row.start_date,
          initialBirds: saved.initialBirds ?? row.opening_quantity,
          initialWeight: saved.initialWeight ?? (row.opening_avg_weight_kg ? row.opening_avg_weight_kg * 1000 : 0),
          targetAgeDays: saved.targetAgeDays ?? null,
          notes: saved.notes || row.notes || "",
          records: Array.isArray(saved.records) ? saved.records : [],
          priceChanges: Array.isArray(saved.priceChanges) ? saved.priceChanges : []
        };
      });
    })();
    livestockBatchLoadPromises.set(cacheKey, loadPromise);
    try {
      return await loadPromise;
    } finally {
      if (livestockBatchLoadPromises.get(cacheKey) === loadPromise) {
        livestockBatchLoadPromises.delete(cacheKey);
      }
    }
  }

  async function saveLivestockBatch(batch, enterpriseType = "broiler") {
    if (!batch || typeof batch !== "object") throw new Error("A valid livestock batch is required.");
    const { user } = await ready();
    if (batch.ownerId && batch.ownerId !== user.id) throw new Error("Cannot sync a livestock batch from another farmer account.");
    const enterpriseKey = normaliseEnterpriseType(enterpriseType);
    const enterprise = await ensureEnterprise(enterpriseKey, enterpriseDisplayName(enterpriseKey));
    const localId = String(batch.id || "");
    let cloudId = UUID_RE.test(batch.cloudId || "") ? batch.cloudId : (UUID_RE.test(localId) ? localId : null);

    if (!cloudId && localId) {
      const existing = await select("livestock_batches", "id,metadata", query => query.eq("enterprise_id", enterprise.id));
      cloudId = existing.find(row => row.metadata?.localId === localId)?.id || null;
    }

    if (Array.isArray(batch.records)) batch.records.forEach(ensureUuid);
    if (Array.isArray(batch.priceChanges)) batch.priceChanges.forEach(ensureUuid);

    const payload = {
      enterprise_id: enterprise.id,
      batch_name: String(batch.name || batch.batchName || "Unnamed batch"),
      species: livestockSpecies(enterpriseKey),
      breed: batch.breed || null,
      start_date: batch.placementDate || batch.startDate || new Date().toISOString().slice(0, 10),
      opening_quantity: Number(batch.initialBirds || batch.openingQuantity || 0),
      opening_avg_weight_kg: Number(batch.initialWeight || 0) > 0
        ? Number(batch.initialWeight) / 1000 : null,
      target_market_date: batch.targetMarketDate || null,
      status: ["planned", "active", "completed", "closed"].includes(batch.status) ? batch.status : "active",
      notes: batch.notes || null,
      metadata: {
        appBatch: batch,
        localId: localId || null,
        source: "fratel-agripredict"
      },
      updated_at: new Date().toISOString()
    };
    if (cloudId) payload.id = cloudId;
    if (!payload.opening_quantity || payload.opening_quantity < 1) {
      throw new Error("Batch opening quantity must be greater than zero.");
    }

    const { data, error } = await client()
      .from("livestock_batches")
      .upsert(payload, { onConflict: "id" })
      .select("id")
      .single();
    if (error) throw error;

    const recordRows = (Array.isArray(batch.records) ? batch.records : []).map(record => {
      const quantity = Number(record.quantity || 0);
      const rawType = String(record.type || "other").toLowerCase();
      const allowedRecordTypes = new Set(["addition","mortality","sale","transfer","weight","vaccination","treatment","breeding","feed","health","expense","price_change","other"]);
      const recordType = allowedRecordTypes.has(rawType)
        ? rawType
        : /vaccin/.test(rawType) ? "vaccination"
        : /medic|treat/.test(rawType) ? "treatment"
        : /weight/.test(rawType) ? "weight"
        : /add|stocking/.test(rawType) ? "addition" : "other";
      return {
        id: record.id,
        batch_id: data.id,
        record_type: recordType,
        quantity_change: ["mortality", "sale"].includes(recordType) || (recordType === "transfer" && record.direction === "out") ? -Math.abs(quantity) : quantity,
        measurement_value: record.averageWeight == null ? null : Number(record.averageWeight),
        measurement_unit: record.averageWeight == null ? null : "kg",
        cost_amount: record.amount != null ? Number(record.amount) :
          record.cost != null ? Number(record.cost) :
          record.totalCost != null ? Number(record.totalCost) : null,
        occurred_at: record.date ? new Date(record.date + "T12:00:00").toISOString() : new Date().toISOString(),
        cause_or_description: record.description || record.eventType || record.category || null,
        notes: record.notes || null,
        metadata: record,
        recorded_by: user.id
      };
    });
    if (recordRows.length) await upsert("livestock_records", recordRows, "id");

    const farm = await ensureFarm();
    const priceRows = (Array.isArray(batch.priceChanges) ? batch.priceChanges : []).map(price => ({
      id: price.id,
      farm_id: farm.id,
      enterprise_id: enterprise.id,
      price_category: String(price.category || "feed"),
      item_name: String(price.item || price.category || "Farm input"),
      unit: String(price.unit || "kg"),
      price: Number(price.price || 0),
      currency: "UGX",
      effective_date: price.date || new Date().toISOString().slice(0, 10),
      recorded_by: user.id,
      notes: price.notes || null
    }));
    if (priceRows.length) await upsert("farm_price_history", priceRows, "id");

    return { ...batch, cloudId: data.id, ownerId: user.id };
  }

  async function deleteLivestockBatch(batch, enterpriseType = "broiler") {
    const enterpriseKey = normaliseEnterpriseType(enterpriseType);
    const enterprise = await ensureEnterprise(enterpriseKey, enterpriseDisplayName(enterpriseKey));
    let cloudId = UUID_RE.test(batch?.cloudId || "") ? batch.cloudId : null;
    if (!cloudId && UUID_RE.test(batch?.id || "")) cloudId = batch.id;
    if (!cloudId && batch?.id) {
      const rows = await select("livestock_batches", "id,metadata", query => query.eq("enterprise_id", enterprise.id));
      cloudId = rows.find(row => row.metadata?.localId === String(batch.id))?.id || null;
    }
    if (!cloudId) return [];

    // These foreign keys use ON DELETE RESTRICT. Remove linked feed usage
    // and the finished-stock allocation movements before deleting the batch.
    const linkedAllocations = await select("feed_allocations", "id", query =>
      query.eq("livestock_batch_id", cloudId).eq("enterprise_id", enterprise.id)
    );
    const allocationIds = linkedAllocations.map(row => row.id);
    await remove("feed_consumption", query =>
      query.eq("livestock_batch_id", cloudId).eq("enterprise_id", enterprise.id)
    );
    if (allocationIds.length) {
      await remove("finished_feed_movements", query =>
        query.eq("enterprise_id", enterprise.id).in("reference", allocationIds)
      );
    }
    await remove("feed_allocations", query =>
      query.eq("livestock_batch_id", cloudId).eq("enterprise_id", enterprise.id)
    );
    return remove("livestock_batches", query =>
      query.eq("id", cloudId).eq("enterprise_id", enterprise.id)
    );
  }


  function ensureUuid(record) {
    if (UUID_RE.test(record?.id || "")) return record.id;
    if (!record || typeof record !== "object") throw new Error("A feed record is invalid.");
    record.id = crypto.randomUUID();
    return record.id;
  }

  function rootFormulaId(formula, byId) {
    let current = formula;
    const visited = new Set();
    while (current?.previousVersionId && byId.has(current.previousVersionId) && !visited.has(current.id)) {
      visited.add(current.id);
      current = byId.get(current.previousVersionId);
    }
    return current?.id || formula.id;
  }

  async function cloudBatchesForFeed() {
    // Batch records are read only from Supabase. Never import browser caches.
    return loadLivestockBatches("broiler");
  }

  async function saveFeedState(feedState) {
    if (!feedState || typeof feedState !== "object") throw new Error("Feed data is missing.");
    const { user } = await ready();
    const now = new Date().toISOString();

    const ingredients = Array.isArray(feedState.ingredients) ? feedState.ingredients : [];
    const suppliers = Array.isArray(feedState.suppliers) ? feedState.suppliers : [];
    const purchases = Array.isArray(feedState.purchases) ? feedState.purchases : [];
    const rawMovements = Array.isArray(feedState.rawMovements) ? feedState.rawMovements : [];
    const formulas = Array.isArray(feedState.formulas) ? feedState.formulas : [];
    const production = Array.isArray(feedState.production) ? feedState.production : [];
    const finishedMovements = Array.isArray(feedState.finishedMovements) ? feedState.finishedMovements : [];
    const allocations = Array.isArray(feedState.allocations) ? feedState.allocations : [];
    const consumption = Array.isArray(feedState.consumption) ? feedState.consumption : [];

    for (const list of [ingredients, suppliers, purchases, rawMovements, formulas, production, finishedMovements, allocations, consumption]) {
      list.forEach(ensureUuid);
    }

    const baseline = feedSnapshotsByUser.get(user.id) || null;
    const changedIngredients = changedFeedRows(ingredients, baseline?.ingredients);
    const changedSuppliers = changedFeedRows(suppliers, baseline?.suppliers);
    const changedPurchases = changedFeedRows(purchases, baseline?.purchases);
    const changedRawMovements = changedFeedRows(rawMovements, baseline?.rawMovements);
    const changedFormulas = changedFeedRows(formulas, baseline?.formulas);
    const changedProduction = changedFeedRows(production, baseline?.production);
    const changedFinishedMovements = changedFeedRows(finishedMovements, baseline?.finishedMovements);
    const changedAllocations = changedFeedRows(allocations, baseline?.allocations);
    const changedConsumption = changedFeedRows(consumption, baseline?.consumption);

    const changedLists = [
      changedIngredients, changedSuppliers, changedPurchases, changedRawMovements,
      changedFormulas, changedProduction, changedFinishedMovements,
      changedAllocations, changedConsumption
    ];
    if (!changedLists.some(rows => rows.length)) {
      feedSnapshotsByUser.set(user.id, cloneFeedSnapshot(feedState));
      return { farmId: null, enterpriseId: null, syncedAt: now, unchanged: true };
    }

    const farm = await ensureFarm();
    const enterprise = await ensureEnterprise("broiler", "Broiler Farming");

    if (changedIngredients.length) {
      const previousIngredients = new Map((baseline?.ingredients || []).map(item => [String(item.id), item]));
      const priceCandidates = changedIngredients.filter(item => {
        const nextPrice = Number(item.currentPrice || 0);
        if (nextPrice <= 0) return false;
        if (!baseline) return true;
        return Number(previousIngredients.get(String(item.id))?.currentPrice || 0) !== nextPrice;
      });
      const priorPrices = priceCandidates.length
        ? await select("feed_ingredients", "id,current_price",
          query => query.eq("enterprise_id", enterprise.id).in("id", priceCandidates.map(item => item.id)))
        : [];
      const priorPriceById = new Map(priorPrices.map(row => [row.id, Number(row.current_price || 0)]));

      const rows = changedIngredients.map(item => ({
        id: item.id, enterprise_id: enterprise.id, name: String(item.name || "Ingredient"),
        category: String(item.category || "other"), unit: item.unit || "kg",
        current_price: Number(item.currentPrice || 0),
        protein: item.protein == null ? null : Number(item.protein),
        energy: item.energy == null ? null : Number(item.energy),
        fibre: item.fibre == null ? null : Number(item.fibre),
        calcium: item.calcium == null ? null : Number(item.calcium),
        phosphorus: item.phosphorus == null ? null : Number(item.phosphorus),
        lysine: item.lysine == null ? null : Number(item.lysine),
        methionine: item.methionine == null ? null : Number(item.methionine),
        nutrient_profile: item.nutrientProfile || {},
        is_active: item.active !== false, updated_at: now
      }));
      await upsert("feed_ingredients", rows, "id");

      const changedPrices = priceCandidates.filter(item => {
        const next = Number(item.currentPrice || 0);
        return !priorPriceById.has(item.id) || priorPriceById.get(item.id) !== next;
      }).map(item => ({
        id: crypto.randomUUID(), farm_id: farm.id, enterprise_id: enterprise.id,
        price_category: "feed_ingredient", item_name: String(item.name || "Feed ingredient"),
        unit: item.unit || "kg", price: Number(item.currentPrice || 0),
        currency: "UGX", effective_date: now.slice(0, 10),
        recorded_by: user.id, notes: "Ingredient price entry or update"
      }));
      if (changedPrices.length) await insert("farm_price_history", changedPrices);
    }

    if (changedSuppliers.length) {
      const rows = changedSuppliers.map(item => ({
        id: item.id, farm_id: farm.id, name: String(item.name || "Supplier"),
        contact_person: item.contact || null, telephone: item.telephone || null,
        address: item.address || null, notes: item.notes || null,
        is_active: item.active !== false, updated_at: now
      }));
      await upsert("feed_suppliers", rows, "id");
    }

    if (changedFormulas.length) {
      const formulaById = new Map(formulas.map(item => [item.id, item]));
      const changedRootIds = new Set(changedFormulas.map(item => rootFormulaId(item, formulaById)));
      const rootRows = [...changedRootIds].map(rootId => {
        const versions = formulas.filter(item => rootFormulaId(item, formulaById) === rootId);
        const newest = versions.reduce((a, b) => Number(a.version || 1) >= Number(b.version || 1) ? a : b);
        return {
          id: rootId, enterprise_id: enterprise.id, name: newest.name || "Feed formula",
          stage: newest.stage || "custom",
          status: versions.some(item => item.status === "active") ? "active" : "archived",
          notes: newest.notes || null, created_by: user.id, updated_at: now
        };
      });
      if (rootRows.length) await upsert("feed_formulas", rootRows, "id");

      const versionRows = changedFormulas.map(item => ({
        id: item.id,
        formula_id: rootFormulaId(item, formulaById),
        version_number: Math.max(1, Number(item.version) || 1),
        status: ["active", "superseded", "archived"].includes(item.status) ? item.status : "active",
        total_weight: Number(item.totalWeight || 0),
        total_cost: Number(item.totalCost || 0),
        cost_per_kg: Number(item.costPerKg || 0),
        nutrient_profile: item.nutrients || {},
        target_weight: item.targetWeight == null ? null : Number(item.targetWeight),
        notes: item.notes || null,
        previous_version_id: UUID_RE.test(item.previousVersionId || "") ? item.previousVersionId : null,
        created_by: user.id
      }));
      if (versionRows.length) await upsert("feed_formula_versions", versionRows, "id");

      // Reconcile child ingredients for changed versions only, using one
      // select, one bulk upsert, and at most one stale-row delete.
      const changedFormulaIds = changedFormulas.map(item => item.id);
      const existingFormulaItems = changedFormulaIds.length
        ? await select("feed_formula_items", "id,formula_version_id,ingredient_id",
          query => query.in("formula_version_id", changedFormulaIds))
        : [];
      const existingItemsByVersion = new Map();
      existingFormulaItems.forEach(item => {
        if (!existingItemsByVersion.has(item.formula_version_id)) {
          existingItemsByVersion.set(item.formula_version_id, new Map());
        }
        existingItemsByVersion.get(item.formula_version_id).set(item.ingredient_id, item);
      });
      const itemRows = changedFormulas.flatMap(formula => {
        const existingByIngredient = existingItemsByVersion.get(formula.id) || new Map();
        return (Array.isArray(formula.items) ? formula.items : []).map(item => ({
          id: existingByIngredient.get(item.ingredientId)?.id || crypto.randomUUID(),
          formula_version_id: formula.id,
          ingredient_id: item.ingredientId,
          quantity: Number(item.quantity || 0),
          unit_price: Number(item.unitPrice || 0),
          line_cost: Number(item.cost ?? (Number(item.quantity || 0) * Number(item.unitPrice || 0))),
          inclusion_rate: item.inclusionRate == null ? null : Number(item.inclusionRate),
          nutrient_snapshot: item.nutrients || {}
        }));
      });
      if (itemRows.length) await upsert("feed_formula_items", itemRows, "id");
      const keepFormulaItemIds = new Set(itemRows.map(item => item.id));
      const staleFormulaItemIds = existingFormulaItems
        .filter(item => !keepFormulaItemIds.has(item.id))
        .map(item => item.id);
      if (staleFormulaItemIds.length) {
        await remove("feed_formula_items", query => query.in("id", staleFormulaItemIds));
      }
    }

    if (changedPurchases.length) {
      const rows = changedPurchases.map(item => ({
        id: item.id, enterprise_id: enterprise.id,
        ingredient_id: item.ingredientId,
        supplier_id: item.supplierId || null,
        invoice_number: item.invoiceNumber || null,
        purchased_on: item.date,
        quantity: Number(item.quantity || 0),
        unit_price: Number(item.unitPrice || 0),
        transport_cost: Number(item.transportCost || 0),
        other_cost: Number(item.otherCost || 0),
        total_cost: Number(item.totalCost || 0),
        landed_unit_cost: Number(item.landedUnitCost || 0),
        notes: item.notes || null, recorded_by: user.id
      }));
      await upsert("feed_purchases", rows, "id");

      const priceRows = changedPurchases.filter(item => Number(item.landedUnitCost) >= 0).map(item => {
        const ingredient = ingredients.find(x => x.id === item.ingredientId);
        return {
          id: item.id, farm_id: farm.id, enterprise_id: enterprise.id,
          price_category: "feed_ingredient", item_name: ingredient?.name || "Feed ingredient",
          unit: ingredient?.unit || "kg", price: Number(item.landedUnitCost || 0),
          currency: "UGX", effective_date: item.date, recorded_by: user.id,
          notes: "Landed cost recorded from feed purchase"
        };
      });
      if (priceRows.length) await upsert("farm_price_history", priceRows, "id");

      const paymentRows = changedPurchases.flatMap(purchase =>
        (Array.isArray(purchase.payments) ? purchase.payments : []).map(payment => {
          ensureUuid(payment);
          return {
            id: payment.id, farm_id: farm.id, enterprise_id: enterprise.id,
            transaction_type: "expense", category: "feed_purchase_payment",
            description: `Payment for feed purchase ${purchase.invoiceNumber || purchase.id.slice(0, 8)}`,
            amount: Number(payment.amount || 0), currency: "UGX",
            transaction_date: payment.date || purchase.date,
            reference: purchase.id, notes: payment.reference || null,
            recorded_by: user.id, updated_at: now
          };
        })
      ).filter(row => row.amount > 0);
      if (paymentRows.length) await upsert("farm_transactions", paymentRows, "id");
    }

    if (changedRawMovements.length) {
      await upsert("feed_stock_movements", changedRawMovements.map(item => ({
        id: item.id, enterprise_id: enterprise.id, ingredient_id: item.ingredientId,
        movement_type: item.type, quantity_change: Number(item.quantity || 0),
        unit_cost: Number(item.unitCost || 0), reference: item.reference || null,
        occurred_on: item.date, notes: item.notes || null, recorded_by: user.id
      })), "id");
    }

    if (changedProduction.length) {
      await upsert("feed_production", changedProduction.map(item => ({
        id: item.id, enterprise_id: enterprise.id,
        formula_version_id: item.formulaId, quantity: Number(item.quantity || 0),
        production_cost: Number(item.productionCost || 0),
        cost_per_kg: Number(item.costPerKg || 0),
        produced_on: item.date, batch_number: item.batchNumber || null,
        notes: item.notes || null, recorded_by: user.id
      })), "id");
    }

    if (changedFinishedMovements.length) {
      await upsert("finished_feed_movements", changedFinishedMovements.map(item => ({
        id: item.id, enterprise_id: enterprise.id,
        formula_version_id: item.formulaId, movement_type: item.type,
        quantity_change: Number(item.quantity || 0),
        unit_cost: Number(item.unitCost || 0), reference: item.reference || null,
        occurred_on: item.date, notes: item.notes || null, recorded_by: user.id
      })), "id");
    }

    const changedBatchRecords = changedAllocations.length || changedConsumption.length;
    if (changedBatchRecords) {
      const batches = Array.isArray(feedState.batches)
        ? feedState.batches
        : await cloudBatchesForFeed();
      const batchIdByLocal = new Map();
      batches.forEach(batch => {
        const localId = String(batch?.id || "");
        const cloudId = batch?.cloudId || (UUID_RE.test(localId) ? localId : null);
        if (localId && cloudId) batchIdByLocal.set(localId, cloudId);
      });

      if (changedAllocations.length) {
        const rows = changedAllocations.map(item => {
          const cloudBatchId = batchIdByLocal.get(String(item.batchId));
          if (!cloudBatchId) throw new Error("A feed allocation refers to a batch that has not been synchronised to the cloud.");
          return {
            id: item.id, enterprise_id: enterprise.id,
            livestock_batch_id: cloudBatchId,
            formula_version_id: item.formulaId,
            quantity: Number(item.quantity || 0),
            cost_per_kg: Number(item.costPerKg || 0),
            total_cost: Number(item.totalCost || 0),
            allocated_on: item.date, notes: item.notes || null,
            recorded_by: user.id
          };
        });
        await upsert("feed_allocations", rows, "id");
      }

      if (changedConsumption.length) {
        const rows = changedConsumption.map(item => {
          const cloudBatchId = batchIdByLocal.get(String(item.batchId));
          if (!cloudBatchId) throw new Error("A feed consumption record refers to a batch that has not been synchronised to the cloud.");
          return {
            id: item.id, enterprise_id: enterprise.id,
            allocation_id: item.allocationId,
            livestock_batch_id: cloudBatchId,
            quantity: Number(item.quantity || 0),
            consumed_on: item.date, notes: item.notes || null,
            recorded_by: user.id
          };
        });
        await upsert("feed_consumption", rows, "id");
      }
    }

    feedSnapshotsByUser.set(user.id, cloneFeedSnapshot(feedState));
    return { farmId: farm.id, enterpriseId: enterprise.id, syncedAt: now, unchanged: false };
  }

  async function loadFeedState(createIfMissing = true) {
    const { user } = await ready();
    const farm = createIfMissing ? await ensureFarm() : await findFarm();
    const enterprise = createIfMissing
      ? await ensureEnterprise("broiler", "Broiler Farming")
      : await findEnterprise("broiler");
    if (!farm || !enterprise) {
      const emptyState = {
        ingredients: [], suppliers: [], purchases: [], rawMovements: [], formulas: [],
        production: [], finishedMovements: [], allocations: [], consumption: [],
        priceHistory: [], batches: [], selectedBatch: "", activeTab: "overview"
      };
      feedSnapshotsByUser.set(user.id, cloneFeedSnapshot(emptyState));
      return emptyState;
    }
    // Start the batch lookup alongside the feed-table reads so it does not
    // add another sequential network round-trip to initial hydration.
    const batchesPromise = loadLivestockBatches("broiler", createIfMissing);
    const [ingredientRows, supplierRows, purchaseRows, movementRows, formulaRows, productionRows, finishedRows, allocationRows, consumptionRows, priceHistoryRows, paymentRows, batches] = await Promise.all([
      select("feed_ingredients", "id,name,category,unit,current_price,protein,energy,fibre,calcium,phosphorus,lysine,methionine,nutrient_profile,is_active,created_at", q => q.eq("enterprise_id", enterprise.id)),
      select("feed_suppliers", "id,name,contact_person,telephone,address,notes,is_active,created_at", q => q.eq("farm_id", farm.id)),
      select("feed_purchases", "id,supplier_id,ingredient_id,invoice_number,purchased_on,quantity,unit_price,transport_cost,other_cost,total_cost,landed_unit_cost,notes,created_at", q => q.eq("enterprise_id", enterprise.id)),
      select("feed_stock_movements", "id,ingredient_id,movement_type,quantity_change,unit_cost,reference,occurred_on,notes,created_at", q => q.eq("enterprise_id", enterprise.id)),
      select("feed_formulas", "id,name,stage", q => q.eq("enterprise_id", enterprise.id)),
      select("feed_production", "id,formula_version_id,quantity,production_cost,cost_per_kg,produced_on,batch_number,notes,created_at", q => q.eq("enterprise_id", enterprise.id)),
      select("finished_feed_movements", "id,formula_version_id,movement_type,quantity_change,unit_cost,reference,occurred_on,notes,created_at", q => q.eq("enterprise_id", enterprise.id)),
      select("feed_allocations", "id,livestock_batch_id,formula_version_id,quantity,cost_per_kg,total_cost,allocated_on,notes,created_at", q => q.eq("enterprise_id", enterprise.id)),
      select("feed_consumption", "id,allocation_id,livestock_batch_id,quantity,consumed_on,notes,created_at", q => q.eq("enterprise_id", enterprise.id)),
      select("farm_price_history", "id,item_name,unit,price,effective_date,price_category,notes", q => q.eq("enterprise_id", enterprise.id).eq("price_category", "feed_ingredient")),
      select("farm_transactions", "id,reference,amount,transaction_date,notes", q => q.eq("enterprise_id", enterprise.id).eq("category", "feed_purchase_payment")),
      batchesPromise
    ]);
    const formulaIds = formulaRows.map(formula => formula.id);
    const versionRows = formulaIds.length
      ? await select("feed_formula_versions", "id,formula_id,version_number,status,total_weight,total_cost,cost_per_kg,nutrient_profile,target_weight,notes,previous_version_id,created_at", q => q.in("formula_id", formulaIds))
      : [];
    const versionIds = versionRows.map(version => version.id);
    const itemRows = versionIds.length
      ? await select("feed_formula_items", "id,formula_version_id,ingredient_id,quantity,unit_price,line_cost,inclusion_rate,nutrient_snapshot", q => q.in("formula_version_id", versionIds))
      : [];

    const ingredients = ingredientRows.map(row => ({
      id: row.id, name: row.name, category: row.category, unit: row.unit,
      currentPrice: Number(row.current_price || 0),
      protein: row.protein == null ? null : Number(row.protein),
      energy: row.energy == null ? null : Number(row.energy),
      fibre: row.fibre == null ? null : Number(row.fibre),
      calcium: row.calcium == null ? null : Number(row.calcium),
      phosphorus: row.phosphorus == null ? null : Number(row.phosphorus),
      lysine: row.lysine == null ? null : Number(row.lysine),
      methionine: row.methionine == null ? null : Number(row.methionine),
      nutrientProfile: row.nutrient_profile || {}, active: row.is_active,
      createdAt: row.created_at
    }));
    const suppliers = supplierRows.map(row => ({
      id: row.id, name: row.name, contact: row.contact_person || "",
      telephone: row.telephone || "", address: row.address || "",
      notes: row.notes || "", active: row.is_active, createdAt: row.created_at
    }));
    const paymentsByPurchase = new Map();
    paymentRows.forEach(row => {
      const purchaseId = row.reference;
      if (!purchaseId) return;
      if (!paymentsByPurchase.has(purchaseId)) paymentsByPurchase.set(purchaseId, []);
      paymentsByPurchase.get(purchaseId).push({
        id: row.id, amount: Number(row.amount), date: row.transaction_date,
        reference: row.notes || ""
      });
    });
    const purchases = purchaseRows.map(row => {
      const payments = paymentsByPurchase.get(row.id) || [];
      const paidAmount = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
      const balanceDue = Math.max(0, Number(row.total_cost) - paidAmount);
      return {
        id: row.id, supplierId: row.supplier_id, ingredientId: row.ingredient_id,
        invoiceNumber: row.invoice_number || "", date: row.purchased_on,
        quantity: Number(row.quantity), unitPrice: Number(row.unit_price),
        transportCost: Number(row.transport_cost), otherCost: Number(row.other_cost),
        totalCost: Number(row.total_cost), landedUnitCost: Number(row.landed_unit_cost),
        paidAmount, balanceDue,
        paymentStatus: balanceDue <= 0.005 ? "Paid" : paidAmount > 0 ? "Part paid" : "Unpaid",
        payments, notes: row.notes || "", createdAt: row.created_at
      };
    });
    const rawMovements = movementRows.map(row => ({
      id: row.id, ingredientId: row.ingredient_id, type: row.movement_type,
      quantity: Number(row.quantity_change), unitCost: Number(row.unit_cost),
      reference: row.reference || "", date: row.occurred_on,
      notes: row.notes || "", createdAt: row.created_at
    }));
    const priceHistory = priceHistoryRows.map(row => ({
      id: row.id, ingredientName: row.item_name, unit: row.unit,
      price: Number(row.price), date: row.effective_date,
      category: row.price_category, notes: row.notes || ""
    }));

    const ingredientById = new Map(ingredients.map(item => [item.id, item]));
    const formulaById = new Map(formulaRows.map(formula => [formula.id, formula]));
    const itemsByVersion = new Map();
    itemRows.forEach(row => {
      if (!itemsByVersion.has(row.formula_version_id)) itemsByVersion.set(row.formula_version_id, []);
      const ingredient = ingredientById.get(row.ingredient_id);
      itemsByVersion.get(row.formula_version_id).push({
        ingredientId: row.ingredient_id, name: ingredient?.name || "Ingredient",
        quantity: Number(row.quantity), unitPrice: Number(row.unit_price),
        cost: Number(row.line_cost), inclusionRate: Number(row.inclusion_rate || 0),
        nutrients: row.nutrient_snapshot || {}
      });
    });
    const formulas = versionRows.map(row => ({
      id: row.id,
      name: formulaById.get(row.formula_id)?.name || "Feed formula",
      stage: formulaById.get(row.formula_id)?.stage || "custom",
      version: Number(row.version_number), status: row.status,
      items: itemsByVersion.get(row.id) || [],
      totalWeight: Number(row.total_weight), totalCost: Number(row.total_cost),
      costPerKg: Number(row.cost_per_kg), nutrients: row.nutrient_profile || {},
      targetWeight: row.target_weight == null ? null : Number(row.target_weight),
      notes: row.notes || "", previousVersionId: row.previous_version_id || null,
      createdAt: row.created_at
    }));

    const formulaVersionById = new Map(formulas.map(formula => [formula.id, formula]));
    const production = productionRows.map(row => ({
      id: row.id, formulaId: row.formula_version_id,
      formulaVersion: Number(formulaVersionById.get(row.formula_version_id)?.version || 1),
      quantity: Number(row.quantity), productionCost: Number(row.production_cost),
      costPerKg: Number(row.cost_per_kg), date: row.produced_on,
      batchNumber: row.batch_number || "", notes: row.notes || "", createdAt: row.created_at
    }));
    const finishedMovements = finishedRows.map(row => ({
      id: row.id, formulaId: row.formula_version_id, type: row.movement_type,
      quantity: Number(row.quantity_change), unitCost: Number(row.unit_cost),
      reference: row.reference || "", date: row.occurred_on,
      notes: row.notes || "", createdAt: row.created_at
    }));

    const localBatchIdByCloud = new Map(batches.map(batch => [String(batch.cloudId || batch.id), String(batch.id)]));
    const allocations = allocationRows.map(row => ({
      id: row.id, batchId: localBatchIdByCloud.get(String(row.livestock_batch_id)) || row.livestock_batch_id,
      formulaId: row.formula_version_id, quantity: Number(row.quantity),
      costPerKg: Number(row.cost_per_kg), totalCost: Number(row.total_cost),
      date: row.allocated_on, notes: row.notes || "", createdAt: row.created_at
    }));
    const consumption = consumptionRows.map(row => ({
      id: row.id, type: "feed",
      batchId: localBatchIdByCloud.get(String(row.livestock_batch_id)) || row.livestock_batch_id,
      allocationId: row.allocation_id, quantity: Number(row.quantity),
      date: row.consumed_on, notes: row.notes || "", createdAt: row.created_at
    }));

    const loadedState = {
      ingredients, suppliers, purchases, rawMovements, formulas, production,
      finishedMovements, allocations, consumption, priceHistory, batches,
      selectedBatch: batches[0]?.id || "", activeTab: "overview"
    };
    feedSnapshotsByUser.set(user.id, cloneFeedSnapshot(loadedState));
    return loadedState;
  }



  async function saveForecastRun(snapshot) {
    if (!snapshot || typeof snapshot !== "object") throw new Error("A forecast snapshot is required.");
    const { user } = await ready();
    const farm = await ensureFarm();
    const enterprise = await ensureEnterprise("broiler", "Broiler Farming");
    const runId = UUID_RE.test(snapshot.id || "") ? snapshot.id : crypto.randomUUID();
    const run = {
      id: runId, farm_id: farm.id, enterprise_id: enterprise.id,
      horizon_days: Math.max(1, Math.round(Number(snapshot.horizonDays || 30))),
      method: String(snapshot.method || "record-led-agricultural-forecast"),
      model_version: snapshot.modelVersion || "afi-1.0",
      data_through_date: snapshot.dataThroughDate || new Date().toISOString().slice(0, 10),
      baseline_daily_cost: snapshot.baselineDailyCost == null ? null : Number(snapshot.baselineDailyCost),
      projected_cost: snapshot.projectedCost == null ? null : Number(snapshot.projectedCost),
      projected_revenue: snapshot.projectedRevenue == null ? null : Number(snapshot.projectedRevenue),
      projected_profit: snapshot.projectedProfit == null ? null : Number(snapshot.projectedProfit),
      confidence_score: snapshot.confidenceScore == null ? null : Number(snapshot.confidenceScore),
      assumptions: snapshot.assumptions || {},
      input_snapshot: snapshot.inputSnapshot || {},
      result_snapshot: snapshot.resultSnapshot || {},
      generated_by: user.id
    };
    const savedRuns = await insert("forecast_runs", [run]);
    const scenarios = Array.isArray(snapshot.scenarios) ? snapshot.scenarios : [];
    let savedScenarios = [];
    if (scenarios.length) {
      const rows = scenarios.map(item => ({
        id: UUID_RE.test(item.id || "") ? item.id : crypto.randomUUID(),
        farm_id: farm.id, forecast_run_id: runId,
        scenario_name: String(item.name || "Farmer what-if scenario"),
        horizon_days: Math.max(1, Math.round(Number(item.horizonDays || run.horizon_days))),
        input_changes: item.inputChanges || {},
        result_snapshot: item.resultSnapshot || {},
        created_by: user.id
      }));
      savedScenarios = await insert("forecast_scenarios", rows);
    }
    return { run: savedRuns?.[0] || run, scenarios: savedScenarios };
  }

  async function loadForecastRuns(limit = 20) {
    await ready();
    const farm = await findFarm();
    if (!farm) return [];
    return select("forecast_runs", "*", query =>
      query.eq("farm_id", farm.id).order("generated_at", { ascending: false }).limit(Math.max(1, Math.min(100, Number(limit) || 20)))
    );
  }

  async function savePortfolioInventory(records) {
    const { user } = await ready();
    const farm = await ensureFarm();
    const items = Array.isArray(records) ? records : [];
    const rows = [];
    const movementRows = [];

    for (const item of items) {
      ensureUuid(item);
      const enterpriseType = item.enterprise || item.projectSlug || item.project || "";
      const enterprise = enterpriseType ? await findEnterprise(enterpriseType) : null;
      const quantity = Number(item.currentQuantity ?? item.liveCount ?? item.quantity ?? item.count ?? item.currentStock ?? 0);
      rows.push({
        id: item.id, farm_id: farm.id, enterprise_id: enterprise?.id || null,
        category: String(item.category || item.type || item.species || "general"),
        name: String(item.name || item.itemName || item.product || "Farm inventory item"),
        unit: String(item.unit || "unit"),
        reorder_level: Math.max(0, Number(item.reorderLevel || item.minimumStock || 0)),
        is_active: item.active !== false && item.is_active !== false,
        notes: item.notes || null,
        metadata: { ...item, currentQuantity: quantity },
        updated_at: new Date().toISOString()
      });

      (Array.isArray(item.movements) ? item.movements : []).forEach(movement => {
        ensureUuid(movement);
        const type = ["purchase", "production", "sale", "use", "wastage", "adjustment", "transfer"].includes(movement.type || movement.movementType)
          ? (movement.type || movement.movementType) : "adjustment";
        const amount = Number(movement.quantityChange ?? movement.quantity ?? 0);
        if (!amount) return;
        movementRows.push({
          id: movement.id, farm_id: farm.id, item_id: item.id,
          enterprise_id: enterprise?.id || null, movement_type: type,
          quantity_change: amount, unit_cost: movement.unitCost == null ? null : Number(movement.unitCost),
          reference: movement.reference || null,
          occurred_at: movement.date ? new Date(movement.date).toISOString() : new Date().toISOString(),
          notes: movement.notes || null, recorded_by: user.id
        });
      });
    }

    if (rows.length) await upsert("inventory_items", rows, "id");
    if (movementRows.length) await upsert("inventory_movements", movementRows, "id");
    return { saved: rows.length, movements: movementRows.length };
  }

  async function savePortfolioExpenses(records) {
    const { user } = await ready();
    const farm = await ensureFarm();
    const items = Array.isArray(records) ? records : [];
    const rows = [];

    for (const item of items) {
      ensureUuid(item);
      const enterpriseType = item.enterprise || item.projectSlug || item.project || "";
      const enterprise = enterpriseType ? await findEnterprise(enterpriseType) : null;
      const amount = Number(item.amount ?? item.totalCost ?? item.cost ?? 0);
      if (!Number.isFinite(amount) || amount < 0) continue;
      const rawType = String(item.transactionType || item.type || "expense").toLowerCase();
      rows.push({
        id: item.id, farm_id: farm.id, enterprise_id: enterprise?.id || null,
        transaction_type: rawType === "income" || rawType === "sale" ? "income" : "expense",
        category: String(item.category || item.type || "other"),
        description: String(item.description || item.name || item.category || "Farm transaction"),
        amount, currency: item.currency || "UGX",
        transaction_date: String(item.date || item.expenseDate || item.createdAt || new Date().toISOString()).slice(0, 10),
        payment_method: item.paymentMethod || null,
        reference: item.reference || null, notes: item.notes || null,
        recorded_by: user.id, updated_at: new Date().toISOString()
      });
    }
    if (rows.length) await upsert("farm_transactions", rows, "id");
    return { saved: rows.length };
  }

  async function loadBroilerWorkbookModel() {
    const enterprise = await findEnterprise("broiler");
    if (!enterprise) return null;
    const rows = await select("broiler_workbook_models", "*", query =>
      query.eq("enterprise_id", enterprise.id).limit(1)
    );
    const row = rows[0];
    return row ? {
      id: row.id,
      enterpriseId: row.enterprise_id,
      modelVersion: Number(row.model_version),
      modelData: row.model_data,
      updatedAt: row.updated_at
    } : null;
  }

  async function saveBroilerWorkbookModel(modelData, modelVersion = 1) {
    if (!modelData || typeof modelData !== "object" || Array.isArray(modelData)) {
      throw new Error("A valid Broiler workbook model is required.");
    }
    const version = Number(modelVersion);
    if (!Number.isInteger(version) || version < 1) {
      throw new Error("The workbook model version must be a positive whole number.");
    }
    const { user } = await ready();
    const enterprise = await findEnterprise("broiler");
    if (!enterprise) {
      throw new Error("Create or open a Broiler batch before saving its workbook model.");
    }
    const saved = await upsert("broiler_workbook_models", [{
      enterprise_id: enterprise.id,
      model_version: version,
      model_data: modelData,
      updated_by: user.id,
      updated_at: new Date().toISOString()
    }], "enterprise_id", "*");
    const row = saved?.[0];
    if (!row) throw new Error("Supabase did not confirm that the workbook model was saved.");
    return {
      id: row.id,
      enterpriseId: row.enterprise_id,
      modelVersion: Number(row.model_version),
      modelData: row.model_data,
      updatedAt: row.updated_at
    };
  }

  async function loadPortfolioData(createIfMissing = false) {
    await ready();
    const farm = createIfMissing ? await ensureFarm() : await findFarm();
    if (!farm) return { inventory: [], expenses: [] };

    const [itemRows, movementRows, transactionRows] = await Promise.all([
      select("inventory_items", "*", q => q.eq("farm_id", farm.id)),
      select("inventory_movements", "*", q => q.eq("farm_id", farm.id)),
      select("farm_transactions", "*", q => q.eq("farm_id", farm.id).order("transaction_date", { ascending: false }))
    ]);

    const movementTotals = new Map();
    movementRows.forEach(row => movementTotals.set(row.item_id,
      (movementTotals.get(row.item_id) || 0) + Number(row.quantity_change || 0)
    ));
    const movementsByItem = new Set(movementRows.map(row => row.item_id));
    const inventory = itemRows.map(row => {
      const metadata = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
      return {
        ...metadata, id: row.id, name: row.name, category: row.category, unit: row.unit,
        reorderLevel: Number(row.reorder_level || 0), active: row.is_active,
        currentQuantity: metadata.currentQuantity != null
          ? Number(metadata.currentQuantity)
          : movementsByItem.has(row.id) ? movementTotals.get(row.id) : 0
      };
    });
    const expenses = transactionRows.map(row => ({
      id: row.id, date: row.transaction_date, category: row.category,
      amount: Number(row.amount), description: row.description,
      enterprise: row.enterprise_id || "farm", transactionType: row.transaction_type,
      paymentMethod: row.payment_method || "", reference: row.reference || "",
      notes: row.notes || ""
    }));
    return { inventory, expenses };
  }

  window.FratelCloud = Object.freeze({
    ready, getUser, ensureFarm, findFarm, ensureEnterprise, findEnterprise,
    select, insert, upsert, update, remove,
    loadLivestockBatches, saveLivestockBatch, deleteLivestockBatch,
    saveFeedState, loadFeedState,
    savePortfolioInventory, savePortfolioExpenses, loadPortfolioData,
    saveForecastRun, loadForecastRuns,
    loadBroilerWorkbookModel, saveBroilerWorkbookModel
  });

  client().auth.onAuthStateChange((_event, session) => {
    const nextUser = session?.user || null;
    if (currentUser?.id !== nextUser?.id) {
      feedSnapshotsByUser.clear();
      livestockBatchLoadPromises.clear();
    }
    currentUser = nextUser;
    farmPromise = null;
    enterprisePromises.clear();
  });
})();

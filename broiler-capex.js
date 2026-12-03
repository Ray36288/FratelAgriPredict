/* Broiler CAPEX register and asset-control workspace. */
(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const number = value => {
    const result = Number(value);
    return Number.isFinite(result) ? result : 0;
  };
  const money = value => "UGX " + Math.round(number(value)).toLocaleString("en-UG");
  const signedMoney = value => (number(value) > 0 ? "+" : number(value) < 0 ? "−" : "") + money(Math.abs(number(value)));
  const quantity = value => number(value).toLocaleString("en-UG", { maximumFractionDigits: 2 });
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[character]);
  const isoToday = () => {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
  };
  const parseDate = value => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(String(value).slice(0,10))) return null;
    const d = new Date(String(value).slice(0,10) + "T12:00:00");
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const dateText = value => {
    const d = parseDate(value);
    return d ? d.toLocaleDateString("en-UG", { day:"numeric", month:"short", year:"numeric" }) : "—";
  };
  const labels = {
    planned:"Planned", under_construction:"Under construction", in_service:"In service",
    under_repair:"Under repair", idle:"Temporarily idle", disposed:"Disposed", retired:"Retired",
    land:"Land", building:"Building / structure", machinery_equipment:"Machinery / equipment",
    vehicle:"Motor vehicle", water_infrastructure:"Water infrastructure", energy_system:"Energy system",
    biosecurity:"Biosecurity", cold_chain:"Cold chain", information_systems:"Information systems",
    tools_fittings:"Tools / fittings", other:"Other", straight_line:"Straight-line",
    reducing_balance:"Reducing balance", not_depreciated:"Not depreciated"
  };
  let assets = [];
  let loaded = false;
  let loadingPromise = null;
  let saving = false;

  function capitalizedCost(asset) {
    return Math.max(0,
      number(asset.purchasePrice) + number(asset.deliveryCost) +
      number(asset.sitePreparationCost) + number(asset.installationCost) +
      number(asset.nonrecoverableTaxCost) + number(asset.professionalFees) +
      number(asset.otherDirectCost) - number(asset.discountAmount)
    );
  }

  function addMonths(date, months) {
    const year = date.getFullYear();
    const month = date.getMonth() + months;
    const first = new Date(year, month, 1, 12);
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0, 12).getDate();
    return new Date(first.getFullYear(), first.getMonth(), Math.min(date.getDate(), lastDay), 12);
  }

  function monthsBetween(startValue, endValue) {
    const start = parseDate(startValue);
    const end = parseDate(endValue);
    if (!start || !end || end <= start) return 0;
    let months = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
    let anchor = addMonths(start, months);
    if (anchor > end) {
      months -= 1;
      anchor = addMonths(start, months);
    }
    const next = addMonths(start, months + 1);
    const fraction = Math.max(0, Math.min(1, (end.getTime() - anchor.getTime()) / Math.max(1, next.getTime() - anchor.getTime())));
    return Math.max(0, months + fraction);
  }

  function depreciation(asset, asAtValue = isoToday()) {
    const cost = capitalizedCost(asset);
    const residual = Math.min(cost, Math.max(0, number(asset.residualValue)));
    const openingDep = Math.min(cost, Math.max(0, number(asset.openingAccumulatedDepreciation)));
    const method = asset.depreciationMethod || "straight_line";
    const status = asset.status || "planned";
    const cutoff = status === "disposed" && asset.disposalDate ? asset.disposalDate : asAtValue;
    const available = asset.availableForUseOn;
    const life = Math.max(0, number(asset.usefulLifeMonths));
    let additionalDep = 0;
    let annualCharge = 0;
    let monthsAfterOpening = 0;

    const depreciatesInUse = ["in_service","under_repair","idle","disposed","retired"].includes(status);
    if (cost > 0 && depreciatesInUse && method !== "not_depreciated" && life > 0 && available && parseDate(available) && parseDate(cutoff) && cutoff > available) {
      const openingDate = openingDep > 0 && asset.openingBalanceAsAt ? parseDate(asset.openingBalanceAsAt) : null;
      const effectiveStart = openingDate && openingDate > parseDate(available) ? asset.openingBalanceAsAt : available;
      const monthsAtOpening = monthsBetween(available, effectiveStart);
      monthsAfterOpening = monthsBetween(effectiveStart, cutoff);
      const remainingLife = Math.max(0, life - monthsAtOpening);
      const openingCarrying = Math.max(residual, cost - openingDep);

      if (method === "straight_line") {
        const remainingBase = Math.max(0, openingCarrying - residual);
        const monthlyCharge = remainingLife > 0 ? remainingBase / remainingLife : 0;
        additionalDep = Math.min(remainingBase, monthlyCharge * monthsAfterOpening);
        annualCharge = remainingLife > 0 ? monthlyCharge * 12 : 0;
      } else if (method === "reducing_balance") {
        const rate = Math.max(0, Math.min(99.99, number(asset.reducingBalanceRate))) / 100;
        const monthlyRate = rate > 0 ? 1 - Math.pow(1 - rate, 1 / 12) : 0;
        const closingCarrying = Math.max(residual, openingCarrying * Math.pow(1 - monthlyRate, monthsAfterOpening));
        additionalDep = Math.max(0, openingCarrying - closingCarrying);
        annualCharge = Math.max(0, (closingCarrying - residual) * rate);
      }
    }

    const accumulated = Math.min(Math.max(0, cost - residual), openingDep + additionalDep);
    const carrying = Math.max(residual, cost - accumulated);
    const netBookValue = Math.max(0, cost - accumulated);
    const disposalNetProceeds = number(asset.disposalProceeds) - number(asset.disposalCosts);
    const disposalGainLoss = status === "disposed" ? disposalNetProceeds - carrying : null;

    return {
      cost, openingDep, additionalDep, accumulated, carrying, netBookValue,
      annualCharge: depreciatesInUse && status !== "disposed" ? annualCharge : 0,
      disposalGainLoss, monthsAfterOpening
    };
  }

  function renderCostPreview() {
    const form = $("#capexAssetForm");
    if (!form) return;
    const values = Object.fromEntries(new FormData(form).entries());
    const total = capitalizedCost(values);
    const output = $("#capexCapitalizedPreview");
    if (output) output.textContent = money(total);
    const discount = number(values.discountAmount);
    const costs = number(values.purchasePrice) + number(values.deliveryCost) +
      number(values.sitePreparationCost) + number(values.installationCost) +
      number(values.nonrecoverableTaxCost) + number(values.professionalFees) +
      number(values.otherDirectCost);
    const formula = $("#capexCostFormula");
    if (formula) formula.textContent = money(costs) + " directly attributable cost − " + money(discount) +
      " discounts. Recoverable tax (" + money(values.recoverableTaxAmount) + ") is excluded.";
    const invoiceEquivalent = $("#capexInvoiceAmountUGX");
    if (invoiceEquivalent) {
      invoiceEquivalent.textContent = values.invoiceAmount === ""
        ? "Not entered"
        : money(number(values.invoiceAmount) * number(values.exchangeRateToUgx || 1));
    }
  }

  function resetForm() {
    const form = $("#capexAssetForm");
    if (!form) return;
    form.reset();
    form.elements.namedItem("id").value = "";
    form.elements.invoiceCurrency.value = "UGX";
    form.elements.exchangeRateToUgx.value = "1";
    form.elements.assetCondition.value = "good";
    form.elements.depreciationMethod.value = "straight_line";
    form.elements.fundingSource.value = "owner_capital";
    ["budgetedCost","purchasePrice","deliveryCost","sitePreparationCost","installationCost",
      "nonrecoverableTaxCost","professionalFees","otherDirectCost","discountAmount","recoverableTaxAmount",
      "residualValue","openingAccumulatedDepreciation","disposalProceeds","disposalCosts"]
      .forEach(name => { if (form.elements[name]) form.elements[name].value = "0"; });
    $("#capexFormHeading").textContent = "Register a capital asset";
    $("#capexEditingCode").textContent = "New asset";
    $("#capexSaveAssetBtn").textContent = "Save asset register entry";
    $("#capexFormError").textContent = "";
    renderCostPreview();
  }

  function setFormValue(form, name, value) {
    const field = form.elements.namedItem(name);
    if (field) field.value = value == null ? "" : String(value);
  }

  function editAsset(assetId) {
    const asset = assets.find(item => item.id === assetId);
    if (!asset) return;
    const form = $("#capexAssetForm");
    if (!form) return;
    Object.keys(asset).forEach(key => setFormValue(form, key, asset[key]));
    $("#capexFormHeading").textContent = "Update asset register entry";
    $("#capexEditingCode").textContent = asset.assetCode || "Asset";
    $("#capexSaveAssetBtn").textContent = "Save asset changes";
    $("#capexFormError").textContent = "";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
    form.elements.assetName.focus();
    renderCostPreview();
  }

  function validateAsset(values) {
    const cost = capitalizedCost(values);
    const nonNegativeFields = [
      "invoiceAmount","budgetedCost","purchasePrice","deliveryCost","sitePreparationCost",
      "installationCost","nonrecoverableTaxCost","professionalFees","otherDirectCost",
      "discountAmount","recoverableTaxAmount","residualValue","openingAccumulatedDepreciation",
      "disposalProceeds","disposalCosts"
    ];
    for (const field of nonNegativeFields) {
      if (values[field] !== undefined && values[field] !== "" &&
        (!Number.isFinite(Number(values[field])) || Number(values[field]) < 0)) {
        return field + " must be a valid non-negative amount.";
      }
    }
    if (!/^[A-Z]{3}$/.test(String(values.invoiceCurrency || "").trim().toUpperCase())) {
      return "Enter a valid three-letter source invoice currency code, such as UGX or USD.";
    }
    if (values.usefulLifeMonths !== undefined && values.usefulLifeMonths !== "" &&
      (!Number.isInteger(Number(values.usefulLifeMonths)) || Number(values.usefulLifeMonths) <= 0)) {
      return "Useful life must be a positive whole number of months.";
    }
    if (!String(values.assetName || "").trim()) return "Enter the asset name.";
    if (!values.assetCategory || !values.assetClass) return "Select the asset category and asset class.";
    if (!values.status) return "Select the asset status.";
    if (values.status !== "planned" && !values.acquiredOn) return "Enter the acquisition or construction date for an acquired asset.";
    if (values.status !== "planned" && cost <= 0) return "Enter the actual acquisition or construction cost before registering the asset.";
    if (values.acquiredOn && values.availableForUseOn && values.availableForUseOn < values.acquiredOn) {
      return "The available-for-use date cannot be earlier than the acquisition date.";
    }
    if (["in_service","under_repair","idle","disposed","retired"].includes(values.status) && !values.availableForUseOn) {
      return "Enter the commissioning / available-for-use date for this asset status.";
    }
    if (values.assetClass === "land" && values.depreciationMethod !== "not_depreciated") {
      return "Land must be classified as not depreciated. Land improvements should be registered separately with their own useful lives.";
    }
    if (values.depreciationMethod !== "not_depreciated") {
      if (number(values.usefulLifeMonths) <= 0) return "Enter the estimated useful life in months for a depreciable asset.";
      if (!values.availableForUseOn && values.status !== "planned") return "A depreciable asset needs an available-for-use date before depreciation can be calculated.";
    }
    if (values.depreciationMethod === "reducing_balance" &&
      (number(values.reducingBalanceRate) <= 0 || number(values.reducingBalanceRate) >= 100)) {
      return "Enter a reducing-balance annual rate greater than 0% and less than 100%.";
    }
    if (number(values.residualValue) > cost) return "Residual value cannot exceed calculated capitalized cost.";
    if (number(values.openingAccumulatedDepreciation) > Math.max(0, cost - number(values.residualValue))) return "Opening accumulated depreciation cannot exceed the depreciable amount (capitalized cost less residual value).";
    if (number(values.openingAccumulatedDepreciation) > 0 && !values.openingBalanceAsAt) {
      return "Enter the date that the opening accumulated depreciation balance relates to.";
    }
    if (values.openingBalanceAsAt && values.availableForUseOn && values.openingBalanceAsAt < values.availableForUseOn) {
      return "The opening balance date cannot be before the available-for-use date.";
    }
    if (values.openingAccumulatedDepreciation && values.openingBalanceAsAt > isoToday()) {
      return "The opening accumulated depreciation date cannot be in the future.";
    }
    if (["in_service","under_repair","idle","disposed","retired"].includes(values.status) &&
      values.availableForUseOn && values.availableForUseOn > isoToday()) {
      return "An asset marked as commissioned, in service, idle, under repair, retired or disposed cannot have a future available-for-use date.";
    }
    if (values.status === "disposed" && values.disposalDate > isoToday()) {
      return "A disposal date cannot be in the future.";
    }
    if (values.status === "disposed") {
      if (!values.disposalDate) return "Enter the disposal date for a disposed asset.";
      if (values.acquiredOn && values.disposalDate < values.acquiredOn) return "Disposal date cannot be before acquisition.";
      if (values.openingBalanceAsAt && values.disposalDate < values.openingBalanceAsAt) return "Disposal date cannot be before the opening balance date.";
    } else if (values.disposalDate) {
      return "Clear the disposal date or change the status to Disposed.";
    }
    if (values.budgetedCost && number(values.budgetedCost) < 0) return "Budgeted cost cannot be negative.";
    if (number(values.exchangeRateToUgx) <= 0) return "Exchange rate to UGX must be greater than zero.";
    if (cost < 0) return "Capitalized cost cannot be negative. Check discounts against direct costs.";
    return "";
  }

  function assetFromForm(values) {
    return {
      id: values.id || undefined,
      assetName: String(values.assetName || "").trim(),
      assetCategory: values.assetCategory,
      assetClass: values.assetClass,
      acquisitionMethod: values.acquisitionMethod,
      acquiredOn: values.acquiredOn || null,
      availableForUseOn: values.availableForUseOn || null,
      status: values.status,
      location: values.location || "",
      houseReference: values.houseReference || "",
      manufacturer: values.manufacturer || "",
      model: values.model || "",
      serialNumber: values.serialNumber || "",
      supplierName: values.supplierName || "",
      invoiceReference: values.invoiceReference || "",
      invoiceCurrency: String(values.invoiceCurrency || "UGX").trim().toUpperCase(),
      invoiceAmount: values.invoiceAmount === "" ? null : number(values.invoiceAmount),
      exchangeRateToUgx: number(values.exchangeRateToUgx || 1),
      custodian: values.custodian || "",
      fundingSource: values.fundingSource || "owner_capital",
      fundingNotes: values.fundingNotes || "",
      budgetedCost: number(values.budgetedCost),
      purchasePrice: number(values.purchasePrice),
      deliveryCost: number(values.deliveryCost),
      sitePreparationCost: number(values.sitePreparationCost),
      installationCost: number(values.installationCost),
      nonrecoverableTaxCost: number(values.nonrecoverableTaxCost),
      professionalFees: number(values.professionalFees),
      otherDirectCost: number(values.otherDirectCost),
      discountAmount: number(values.discountAmount),
      recoverableTaxAmount: number(values.recoverableTaxAmount),
      depreciationMethod: values.assetClass === "land" ? "not_depreciated" : values.depreciationMethod,
      usefulLifeMonths: values.usefulLifeMonths === "" ? null : number(values.usefulLifeMonths),
      residualValue: number(values.residualValue),
      reducingBalanceRate: values.reducingBalanceRate === "" ? null : number(values.reducingBalanceRate),
      openingAccumulatedDepreciation: number(values.openingAccumulatedDepreciation),
      openingBalanceAsAt: values.openingBalanceAsAt || null,
      assetCondition: values.assetCondition || "good",
      warrantyExpiresOn: values.warrantyExpiresOn || null,
      lastInspectedOn: values.lastInspectedOn || null,
      nextMaintenanceDue: values.nextMaintenanceDue || null,
      disposalDate: values.status === "disposed" ? values.disposalDate || null : null,
      disposalProceeds: values.status === "disposed" ? number(values.disposalProceeds) : 0,
      disposalCosts: values.status === "disposed" ? number(values.disposalCosts) : 0,
      disposalNotes: values.status === "disposed" ? values.disposalNotes || "" : "",
      notes: values.notes || ""
    };
  }

  function renderAssetRows() {
    const body = $("#capexAssetRows");
    if (!body) return;
    const search = ($("#capexAssetSearch")?.value || "").trim().toLowerCase();
    const status = $("#capexStatusFilter")?.value || "";
    const showArchived = Boolean($("#capexShowArchived")?.checked);
    const rows = assets.filter(asset => {
      if (!showArchived && asset.isArchived) return false;
      if (status && asset.status !== status) return false;
      const text = [asset.assetCode,asset.assetName,asset.assetCategory,asset.assetClass,
        asset.location,asset.houseReference,asset.serialNumber,asset.supplierName]
        .join(" ").toLowerCase();
      return !search || text.includes(search);
    }).sort((a,b) => String(b.acquiredOn || b.createdAt || "").localeCompare(String(a.acquiredOn || a.createdAt || "")));

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="10" class="empty-message">No assets match these filters. Register acquired or planned capital assets above.</td></tr>';
      return;
    }
    body.innerHTML = rows.map(asset => {
      const result = depreciation(asset);
      const statusClass = asset.isArchived ? "archived" : asset.status;
      const location = [asset.location, asset.houseReference].filter(Boolean).join(" · ");
      const detail = [asset.manufacturer,asset.model,asset.serialNumber].filter(Boolean).join(" · ");
      const invoiceDetail = [
        asset.supplierName,
        asset.invoiceReference ? "Inv " + asset.invoiceReference : "",
        asset.invoiceAmount == null ? "" : number(asset.invoiceAmount).toLocaleString("en-UG") + " " + (asset.invoiceCurrency || "UGX") +
          (asset.invoiceAmountUgx == null ? "" : " ≈ " + money(asset.invoiceAmountUgx))
      ].filter(Boolean).join(" · ");
      const acquisition = [dateText(asset.acquiredOn), asset.availableForUseOn ? "Ready " + dateText(asset.availableForUseOn) : ""].filter(Boolean).join(" · ");
      const varianceApplicable = number(asset.budgetedCost) > 0 && !["planned","disposed"].includes(asset.status);
      const variance = varianceApplicable ? result.cost - number(asset.budgetedCost) : null;
      const varianceLabel = variance == null ? "—" : (Math.abs(variance) < 0.01 ? "On budget" :
        (variance > 0 ? "Over by " : "Under by ") + money(Math.abs(variance)));
      const varianceClass = variance == null ? "" : variance > 0.01 ? "capex-over-budget" : variance < -0.01 ? "capex-under-budget" : "capex-on-budget";
      const edit = asset.isArchived ? "" : '<button type="button" class="text-button" data-capex-edit="' + escapeHTML(asset.id) + '">Edit</button>';
      const archive = asset.isArchived ? "" : ' <button type="button" class="text-button danger-text" data-capex-archive="' + escapeHTML(asset.id) + '">Archive</button>';
      const code = asset.assetCode || "Pending code";
      return '<tr><td><strong>' + escapeHTML(code) + '</strong><span class="capex-asset-name">' +
        escapeHTML(asset.assetName) + '</span><small>' + escapeHTML([detail,invoiceDetail].filter(Boolean).join(" · ") || asset.assetCategory) + '</small></td>' +
        '<td>' + escapeHTML(labels[asset.assetClass] || asset.assetClass) + '<small>' +
        escapeHTML(location || "Location not recorded") + '</small></td>' +
        '<td><span class="capex-status capex-status-' + statusClass + '">' +
        escapeHTML(labels[asset.isArchived ? "archived" : asset.status] || asset.status) + '</span></td>' +
        '<td>' + escapeHTML(acquisition || dateText(asset.createdAt?.slice?.(0,10))) + '</td>' +
        '<td>' + (number(asset.budgetedCost) > 0 ? money(asset.budgetedCost) : "—") + '</td>' +
        '<td>' + money(result.cost) + '</td>' +
        '<td class="' + varianceClass + '">' + escapeHTML(varianceLabel) + '</td>' +
        '<td>' + money(result.accumulated) + '</td><td><strong>' +
        money(result.netBookValue) + '</strong>' + (result.disposalGainLoss == null ? "" : '<small>Disposal gain / (loss): ' + money(result.disposalGainLoss) + '</small>') +
        '</td><td class="capex-actions">' + edit + archive + '</td></tr>';
    }).join("");
  }

  function renderKPIs() {
    const visible = assets.filter(asset => !asset.isArchived);
    const activeCapital = visible.filter(asset => asset.status !== "planned" && asset.status !== "disposed");
    const gross = activeCapital.reduce((sum, asset) => sum + capitalizedCost(asset), 0);
    const book = activeCapital.reduce((sum, asset) => sum + depreciation(asset).netBookValue, 0);
    const annual = activeCapital.reduce((sum, asset) => sum + depreciation(asset).annualCharge, 0);
    const inService = visible.filter(asset => asset.status === "in_service").length;
    const budget = visible.filter(asset => asset.status !== "disposed")
      .reduce((sum, asset) => sum + number(asset.budgetedCost), 0);
    const variance = visible.filter(asset => number(asset.budgetedCost) > 0 && !["planned","disposed"].includes(asset.status))
      .reduce((sum, asset) => sum + capitalizedCost(asset) - number(asset.budgetedCost), 0);
    if ($("#capexGrossCost")) $("#capexGrossCost").textContent = money(gross);
    if ($("#capexNetBookValue")) $("#capexNetBookValue").textContent = money(book);
    if ($("#capexAnnualDepreciation")) $("#capexAnnualDepreciation").textContent = money(annual);
    if ($("#capexInServiceCount")) $("#capexInServiceCount").textContent = quantity(inService);
    if ($("#capexBudgetTotal")) $("#capexBudgetTotal").textContent = money(budget);
    if ($("#capexBudgetVarianceTotal")) {
      $("#capexBudgetVarianceTotal").textContent = signedMoney(variance);
      $("#capexBudgetVarianceTotal").classList.toggle("analytics-negative", variance > 0.01);
      $("#capexBudgetVarianceTotal").classList.toggle("capex-under-budget-value", variance < -0.01);
    }
  }

  function render() {
    renderKPIs();
    renderAssetRows();
    renderCostPreview();
  }

  async function refresh(force = false) {
    if (loadingPromise && !force) return loadingPromise;
    if (!window.FratelCloud?.loadBroilerCapexAssets) {
      const body = $("#capexAssetRows");
      if (body) body.innerHTML = '<tr><td colspan="10" class="empty-message">The cloud data service is unavailable. Check your connection and reload.</td></tr>';
      return [];
    }
    loadingPromise = (async () => {
      const { user } = await window.FratelCloud.ready();
      const loadedAssets = await window.FratelCloud.loadBroilerCapexAssets(false);
      assets = Array.isArray(loadedAssets) ? loadedAssets : [];
      loaded = true;
      render();
      return assets;
    })().catch(error => {
      const body = $("#capexAssetRows");
      if (body) body.innerHTML = '<tr><td colspan="10" class="empty-message">CAPEX assets could not be loaded: ' + escapeHTML(error.message || "Check your connection.") + '</td></tr>';
      throw error;
    }).finally(() => { loadingPromise = null; });
    return loadingPromise;
  }

  async function saveForm(event) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    const validation = validateAsset(values);
    if (validation) {
      $("#capexFormError").textContent = validation;
      return;
    }
    const submit = $("#capexSaveAssetBtn");
    saving = true;
    if (submit) { submit.disabled = true; submit.textContent = "Saving asset…"; }
    $("#capexFormError").textContent = "";
    try {
      const saved = await window.FratelCloud.saveBroilerCapexAsset(assetFromForm(values));
      const index = assets.findIndex(asset => asset.id === saved.id);
      if (index >= 0) assets[index] = saved;
      else assets.unshift(saved);
      resetForm();
      render();
      document.dispatchEvent(new CustomEvent("agripredict:capex-data-updated"));
      const code = saved.assetCode || "Asset";
      const notice = $("#appNotification");
      if (notice) {
        notice.textContent = code + " saved to the online asset register.";
        notice.hidden = false;
      }
    } catch (error) {
      $("#capexFormError").textContent = "The asset was not confirmed as saved: " + (error.message || "Check your connection and retry.");
    } finally {
      saving = false;
      if (submit) { submit.disabled = false; submit.textContent = $("#capexAssetForm")?.elements.namedItem("id")?.value ? "Save asset changes" : "Save asset register entry"; }
    }
  }

  async function archiveAsset(assetId) {
    const asset = assets.find(item => item.id === assetId);
    if (!asset || asset.isArchived) return;
    if (!window.confirm("Archive " + (asset.assetCode || asset.assetName) +
      "? The record will remain in the database for audit history and will be excluded from current asset totals. This is not a disposal transaction.")) return;
    const reason = window.prompt("Reason for archiving this entry (for example, duplicate or entered in error):", "Entered in error");
    if (reason === null) return;
    try {
      const updated = await window.FratelCloud.archiveBroilerCapexAsset(assetId, reason);
      assets = assets.map(item => item.id === assetId ? updated : item);
      render();
    } catch (error) {
      window.alert("The asset could not be archived: " + (error.message || "Check your connection."));
    }
  }

  function exportCsv() {
    const rows = assets.filter(asset => !asset.isArchived).map(asset => {
      const d = depreciation(asset);
      return [
        asset.assetCode,asset.assetName,asset.assetCategory,asset.assetClass,asset.status,
        asset.location,asset.houseReference,asset.acquiredOn,asset.availableForUseOn,
        number(asset.budgetedCost),d.cost,
        number(asset.budgetedCost) > 0 && !["planned","disposed"].includes(asset.status) ? d.cost - number(asset.budgetedCost) : "",
        d.accumulated,d.netBookValue,asset.depreciationMethod,
        asset.usefulLifeMonths,asset.residualValue,d.annualCharge,
        asset.supplierName,asset.invoiceReference,asset.invoiceCurrency,asset.invoiceAmount,
        asset.invoiceAmountUgx,asset.exchangeRateToUgx,asset.fundingSource,asset.assetCondition,
        asset.custodian,asset.warrantyExpiresOn,asset.nextMaintenanceDue,asset.serialNumber
      ];
    });
    const headers = ["Asset code","Asset name","Category","Class","Status","Location","House / unit",
      "Acquired on","Available for use on","Approved budget UGX","Capitalized cost UGX","Actual less budget UGX",
      "Accumulated depreciation UGX","Estimated net book value UGX","Depreciation method","Useful life months","Residual value UGX",
      "Indicative annual depreciation UGX","Supplier","Invoice reference","Invoice currency","Invoice amount source currency",
      "Invoice equivalent UGX","Historical FX rate to UGX","Funding source","Condition","Custodian","Warranty expires",
      "Next maintenance due","Serial number"];
    const csvCell = value => '"' + String(value ?? "").replace(/"/g,'""') + '"';
    const content = [headers,...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "broiler-capex-asset-register-" + isoToday() + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function bind() {
    const form = $("#capexAssetForm");
    if (form && !form.dataset.capexBound) {
      form.dataset.capexBound = "true";
      form.addEventListener("submit", saveForm);
      form.addEventListener("input", renderCostPreview);
      form.addEventListener("change", event => {
        renderCostPreview();
        if (event.target.name === "assetClass" && event.target.value === "land") {
          form.elements.namedItem("depreciationMethod").value = "not_depreciated";
        }
        if (event.target.name === "assetCategory") {
          if (event.target.value === "land") {
            form.elements.namedItem("assetClass").value = "land";
            form.elements.namedItem("depreciationMethod").value = "not_depreciated";
          } else if (event.target.value === "poultry_house" || event.target.value === "farm_infrastructure") {
            form.elements.namedItem("assetClass").value = "building";
          }
        }
      });
    }
    $("#capexNewAssetBtn")?.addEventListener("click", () => {
      resetForm();
      $("#capexAssetForm")?.scrollIntoView({ behavior:"smooth", block:"start" });
    });
    $("#capexCancelEditBtn")?.addEventListener("click", resetForm);
    $("#capexAssetSearch")?.addEventListener("input", renderAssetRows);
    $("#capexStatusFilter")?.addEventListener("change", renderAssetRows);
    $("#capexShowArchived")?.addEventListener("change", renderAssetRows);
    $("#capexExportCsvBtn")?.addEventListener("click", exportCsv);
    document.addEventListener("click", event => {
      const edit = event.target.closest("[data-capex-edit]");
      if (edit) { editAsset(edit.dataset.capexEdit); return; }
      const archive = event.target.closest("[data-capex-archive]");
      if (archive) archiveAsset(archive.dataset.capexArchive);
    });
  }

  bind();
  window.FratelBroilerCapex = {
    refresh, render, depreciation, capitalizedCost, validateAsset,
    getAssets:() => assets.slice()
  };
  document.addEventListener("agripredict:broiler-data-updated", () => { if (loaded) refresh(true); });
  refresh().catch(error => console.warn("Broiler CAPEX register failed to load:", error));
})();

/* Broiler enterprise overview analytics — recorded data only. */
(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const number = value => {
    const result = Number(value);
    return Number.isFinite(result) ? result : 0;
  };
  const money = value => "UGX " + Math.round(number(value)).toLocaleString("en-UG");
  const formatQty = value => number(value).toLocaleString("en-UG", { maximumFractionDigits: 2 });
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[character]);
  const isoLocal = date => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
  };
  const parseISO = value => {
    const text = String(value || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const date = new Date(text + "T12:00:00");
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const dayStart = date => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  const subtractDays = (date, days) => {
    const result = dayStart(date);
    result.setDate(result.getDate() - days);
    return result;
  };
  const shortMoney = value => {
    const n = Math.abs(number(value));
    if (n >= 1e9) return "UGX " + (number(value) / 1e9).toFixed(1) + "b";
    if (n >= 1e6) return "UGX " + (number(value) / 1e6).toFixed(1) + "m";
    if (n >= 1e3) return "UGX " + (number(value) / 1e3).toFixed(0) + "k";
    return "UGX " + Math.round(number(value)).toLocaleString("en-UG");
  };

  function readBatches() {
    const records = window.FratelAgriPredictDashboard?.getBatches?.();
    return Array.isArray(records) ? records : [];
  }
  function readFeedState() {
    return window.AgriPredictFeed?.state || {};
  }

  function canonicalFeedRows(batch) {
    const feedState = readFeedState();
    const consumption = Array.isArray(feedState.consumption) ? feedState.consumption : [];
    const allocations = Array.isArray(feedState.allocations) ? feedState.allocations : [];
    const formulas = Array.isArray(feedState.formulas) ? feedState.formulas : [];
    const canonicalById = new Map(
      consumption.filter(row => row?.type === "feed" && row.batchId === batch.id)
        .map(row => [String(row.id), row])
    );
    const saved = Array.isArray(batch.records) ? batch.records : [];
    const result = [];
    const savedIds = new Set();

    saved.forEach(record => {
      if (record?.type !== "feed") {
        result.push(record);
        return;
      }
      const id = String(record.id);
      const canonical = canonicalById.get(id);
      if (["feed-management", "feed-consumption"].includes(record.source) && !canonical) return;
      if (!canonical) {
        result.push(record);
        savedIds.add(id);
        return;
      }
      const allocation = allocations.find(item => item.id === canonical.allocationId);
      const formula = formulas.find(item => item.id === allocation?.formulaId);
      const unitCost = number(allocation?.costPerKg);
      result.push({
        ...record,
        date: canonical.date,
        quantity: number(canonical.quantity),
        feedType: formula?.name || record.feedType || "Allocated feed",
        unitPrice: unitCost,
        totalCost: number(canonical.quantity) * unitCost,
        source: "feed-consumption"
      });
      savedIds.add(id);
    });

    canonicalById.forEach((canonical, id) => {
      if (savedIds.has(id)) return;
      const allocation = allocations.find(item => item.id === canonical.allocationId);
      const formula = formulas.find(item => item.id === allocation?.formulaId);
      const unitCost = number(allocation?.costPerKg);
      result.push({
        id: canonical.id, type: "feed", date: canonical.date,
        quantity: number(canonical.quantity),
        feedType: formula?.name || "Allocated feed",
        unitPrice: unitCost,
        totalCost: number(canonical.quantity) * unitCost,
        source: "feed-consumption"
      });
    });
    return result;
  }

  function feedPurchasePaymentTransactions() {
    const feed = readFeedState();
    const ingredients = Array.isArray(feed.ingredients) ? feed.ingredients : [];
    const purchases = Array.isArray(feed.purchases) ? feed.purchases : [];
    const transactions = [];

    purchases.filter(purchase => purchase && !purchase.voidedAt).forEach(purchase => {
      const ingredient = ingredients.find(item => item.id === purchase.ingredientId);
      const description = "Feed Management · " +
        (ingredient?.name || "ingredient purchase") +
        (purchase.invoiceNumber ? " · " + purchase.invoiceNumber : "");
      const payments = Array.isArray(purchase.payments)
        ? purchase.payments.filter(payment => number(payment?.amount) > 0)
        : [];

      if (payments.length) {
        payments.forEach(payment => {
          const amount = number(payment.amount);
          const date = String(payment.date || purchase.date || "").slice(0, 10);
          if (amount > 0 && parseISO(date)) {
            transactions.push({ date, type: "expense", amount, description });
          }
        });
        return;
      }

      // Backward compatibility for older purchase records that kept the paid
      // total but did not preserve individual payment rows in the browser state.
      const paidAmount = number(purchase.paidAmount) > 0
        ? number(purchase.paidAmount)
        : String(purchase.paymentStatus || "").toLowerCase() === "paid"
          ? number(purchase.totalCost)
          : 0;
      const date = String(purchase.date || "").slice(0, 10);
      if (paidAmount > 0 && parseISO(date)) {
        transactions.push({ date, type: "expense", amount: paidAmount, description });
      }
    });

    return transactions;
  }

  function financialTransactions() {
    const transactions = [];
    readBatches().forEach(batch => {
      const records = canonicalFeedRows(batch);
      const chickCost = number(batch.initialBirds) * number(batch.chickCost);
      if (chickCost > 0 && batch.placementDate) {
        transactions.push({
          date: batch.placementDate, type: "expense", amount: chickCost,
          description: (batch.name || "Broiler batch") + " · Initial chicks"
        });
      }
      records.forEach(record => {
        const date = String(record?.date || "").slice(0, 10);
        if (!parseISO(date)) return;
        if (record.type === "sale") {
          const amount = number(record.amount);
          if (amount > 0) transactions.push({ date, type: "revenue", amount });
        } else if (record.type === "expense") {
          const amount = number(record.amount);
          if (amount > 0) transactions.push({ date, type: "expense", amount });
        } else if (record.type === "health") {
          const amount = number(record.cost);
          if (amount > 0) transactions.push({ date, type: "expense", amount });
        } else if (record.type === "feed" &&
          !["feed-management", "feed-consumption"].includes(String(record.source || ""))) {
          // Direct farm feed logs remain in the batch cash-cost series.
          // Feed Management-linked consumption is represented by the actual
          // purchase payments below, so the same feed is not counted twice.
          const amount = number(record.totalCost) || number(record.quantity) * number(record.unitPrice);
          if (amount > 0) transactions.push({ date, type: "expense", amount });
        }
      });
    });
    transactions.push(...feedPurchasePaymentTransactions());
    return transactions;
  }

  function rangeStart(range, dates, today) {
    if (range === "all") {
      const valid = dates.map(parseISO).filter(Boolean).sort((a, b) => a - b);
      return valid[0] ? dayStart(valid[0]) : subtractDays(today, 89);
    }
    return subtractDays(today, Math.max(1, number(range)) - 1);
  }

  function weekStart(date) {
    const result = dayStart(date);
    const offset = (result.getDay() + 6) % 7;
    result.setDate(result.getDate() - offset);
    return result;
  }

  function bucketStart(date, grouping) {
    if (grouping === "quarter") return new Date(date.getFullYear(), Math.floor(date.getMonth() / 3) * 3, 1, 12);
    if (grouping === "month") return new Date(date.getFullYear(), date.getMonth(), 1, 12);
    if (grouping === "week") return weekStart(date);
    return dayStart(date);
  }

  function advanceBucket(date, grouping) {
    const next = new Date(date);
    if (grouping === "quarter") next.setMonth(next.getMonth() + 3);
    else if (grouping === "month") next.setMonth(next.getMonth() + 1);
    else if (grouping === "week") next.setDate(next.getDate() + 7);
    else next.setDate(next.getDate() + 1);
    return next;
  }

  function bucketLabel(date, grouping) {
    if (grouping === "quarter") return "Q" + (Math.floor(date.getMonth() / 3) + 1) + " " + String(date.getFullYear()).slice(-2);
    if (grouping === "month") return date.toLocaleDateString("en-UG", { month: "short", year: "2-digit" });
    return date.toLocaleDateString("en-UG", { day: "numeric", month: "short" });
  }

  function financialSeries() {
    const all = financialTransactions();
    const range = $("#broilerFinanceRange")?.value || "90";
    const today = dayStart(new Date());
    const dates = all.map(item => item.date);
    const start = rangeStart(range, dates, today);
    const elapsedMonths = (today.getFullYear() - start.getFullYear()) * 12 + today.getMonth() - start.getMonth();
    const grouping = range === "30" || range === "90" ? "week" : (range === "all" && elapsedMonths > 48 ? "quarter" : "month");
    const buckets = new Map();
    let cursor = bucketStart(start, grouping);
    const end = bucketStart(today, grouping);
    let safety = 0;
    while (cursor <= end && safety++ < 1600) {
      const key = isoLocal(cursor);
      buckets.set(key, { key, label: bucketLabel(cursor, grouping), revenue: 0, expenses: 0 });
      cursor = advanceBucket(cursor, grouping);
    }
    all.forEach(item => {
      const date = parseISO(item.date);
      if (!date || date < start || date > today) return;
      const key = isoLocal(bucketStart(date, grouping));
      const bucket = buckets.get(key);
      if (!bucket) return;
      if (item.type === "revenue") bucket.revenue += item.amount;
      else bucket.expenses += item.amount;
    });
    return { rows: [...buckets.values()], start, all, grouping };
  }

  function svgFinancialChart(rows, grouping) {
    if (!rows.some(row => row.revenue || row.expenses)) {
      return '<p class="analytics-empty">There are no sales or running costs recorded for this period yet. Add sales, feed consumption and farm expenses to see the comparison.</p>';
    }
    const width = 900, height = 340;
    const m = { top: 24, right: 22, bottom: 54, left: 112 };
    const plotW = width - m.left - m.right;
    const plotH = height - m.top - m.bottom;
    const highest = Math.max(0, ...rows.flatMap(row => [row.revenue, row.expenses]));
    const max = highest > 0 ? highest * 1.16 : 1;
    const y = value => m.top + (max - value) / max * plotH;
    const baseline = y(0);
    const slot = plotW / rows.length;
    const barWidth = Math.min(25, Math.max(8, slot * 0.27));
    const barGap = Math.min(7, Math.max(3, slot * 0.07));
    const ticks = 4;
    const grid = Array.from({ length: ticks + 1 }, (_, i) => {
      const value = max * (ticks - i) / ticks;
      const yy = y(value);
      return '<line x1="' + m.left + '" y1="' + yy + '" x2="' + (width - m.right) + '" y2="' + yy + '" stroke="#e6ece8" stroke-width="1"/>' +
        '<text x="' + (m.left - 12) + '" y="' + (yy + 4) + '" text-anchor="end" font-size="11" fill="#52645a">' + escapeHTML(shortMoney(value)) + '</text>';
    }).join("");
    const labelStep = Math.max(1, Math.ceil(rows.length / 10));
    const labels = rows.map((row, index) => ({ row, index }))
      .filter(({ index }) => index === 0 || index === rows.length - 1 || index % labelStep === 0)
      .map(({ row, index }) => {
        const center = m.left + index * slot + slot / 2;
        return '<text x="' + center + '" y="' + (height - 20) + '" text-anchor="middle" font-size="11" fill="#52645a">' + escapeHTML(row.label) + '</text>';
      }).join("");
    const bars = rows.map((row, index) => {
      const center = m.left + index * slot + slot / 2;
      const salesX = center - barWidth - barGap / 2;
      const costsX = center + barGap / 2;
      const salesY = y(row.revenue);
      const costsY = y(row.expenses);
      const titlePrefix = grouping === "week" ? "Week beginning " : grouping === "month" ? "Month " : grouping === "quarter" ? "Period " : "";
      return '<rect x="' + salesX + '" y="' + salesY + '" width="' + barWidth + '" height="' + Math.max(0, baseline - salesY) + '" rx="3" fill="#159765"><title>' +
        escapeHTML(titlePrefix + row.label + " · Sales received: " + money(row.revenue)) + '</title></rect>' +
        '<rect x="' + costsX + '" y="' + costsY + '" width="' + barWidth + '" height="' + Math.max(0, baseline - costsY) + '" rx="3" fill="#e18a32"><title>' +
        escapeHTML(titlePrefix + row.label + " · Running costs: " + money(row.expenses)) + '</title></rect>';
    }).join("");
    return '<div class="broiler-chart-legend">' +
      '<span><i style="background:#159765"></i>Sales received (money in)</span>' +
      '<span><i style="background:#e18a32"></i>Running costs (money out)</span>' +
      '</div><svg class="broiler-financial-svg" viewBox="0 0 ' + width + ' ' + height +
      '" role="img" aria-label="Grouped bar chart comparing sales received and running costs in UGX by ' + escapeHTML(grouping) + '">' +
      '<text x="16" y="16" font-size="11" font-weight="700" fill="#52645a">Amount (UGX)</text>' +
      grid + '<line x1="' + m.left + '" y1="' + baseline + '" x2="' + (width - m.right) + '" y2="' + baseline + '" stroke="#9aa9a1" stroke-width="1.2"/>' +
      bars + labels + '</svg>';
  }

  function renderFinancialTrend() {
    const chart = $("#broilerFinancialTrendChart");
    if (!chart) return;
    const result = financialSeries();
    const totals = result.rows.reduce((sum, row) => ({
      revenue: sum.revenue + row.revenue,
      expenses: sum.expenses + row.expenses
    }), { revenue: 0, expenses: 0 });
    if ($("#broilerTrendRevenue")) $("#broilerTrendRevenue").textContent = money(totals.revenue);
    if ($("#broilerTrendExpenses")) $("#broilerTrendExpenses").textContent = money(totals.expenses);
    const net = totals.revenue - totals.expenses;
    if ($("#broilerTrendSurplus")) $("#broilerTrendSurplus").textContent = money(net);
    if ($("#broilerTrendSurplus")) $("#broilerTrendSurplus").classList.toggle("analytics-negative", net < 0);
    const insight = $("#broilerFinancialTrendInsight");
    if (insight) {
      if (!totals.revenue && !totals.expenses) {
        insight.textContent = "No money-in or money-out records were found in the selected period.";
      } else if (net > 0) {
        insight.textContent = "In this period, sales were " + money(net) + " higher than the recorded running costs.";
      } else if (net < 0) {
        insight.textContent = "In this period, recorded running costs were " + money(Math.abs(net)) + " higher than sales.";
      } else {
        insight.textContent = "In this period, recorded sales and running costs were equal.";
      }
    }
    chart.innerHTML = svgFinancialChart(result.rows, result.grouping);
  }

  function ingredientAnalysis() {
    const feed = readFeedState();
    const ingredients = Array.isArray(feed.ingredients) ? feed.ingredients : [];
    const purchases = Array.isArray(feed.purchases) ? feed.purchases : [];
    const range = $("#broilerIngredientRange")?.value || "90";
    const today = dayStart(new Date());
    const validDates = purchases.map(item => item.date).filter(Boolean);
    const start = rangeStart(range, validDates, today);
    const grouped = new Map();
    purchases.filter(item => !item.voidedAt).forEach(purchase => {
      const date = parseISO(purchase.date);
      if (!date || date < start || date > today) return;
      const ingredient = ingredients.find(item => item.id === purchase.ingredientId);
      const name = ingredient?.name || "Unlinked ingredient";
      const key = purchase.ingredientId || name.toLowerCase();
      if (!grouped.has(key)) grouped.set(key, { name, spend: 0, quantity: 0, purchases: 0 });
      const row = grouped.get(key);
      row.spend += number(purchase.totalCost);
      row.quantity += number(purchase.quantity);
      row.purchases += 1;
    });
    const rows = [...grouped.values()].map(row => ({
      ...row,
      averageLandedCost: row.quantity > 0 ? row.spend / row.quantity : 0
    })).sort((a, b) => b.spend - a.spend);
    return { rows, totalSpend: rows.reduce((sum, row) => sum + row.spend, 0),
      totalQuantity: rows.reduce((sum, row) => sum + row.quantity, 0) };
  }

  function renderIngredientSpend() {
    const chart = $("#broilerIngredientSpendChart");
    if (!chart) return;
    const result = ingredientAnalysis();
    const top = result.rows[0];
    if ($("#broilerIngredientSpend")) $("#broilerIngredientSpend").textContent = money(result.totalSpend);
    if ($("#broilerIngredientTop")) $("#broilerIngredientTop").textContent = top?.name || "—";
    if ($("#broilerIngredientQuantity")) $("#broilerIngredientQuantity").textContent = formatQty(result.totalQuantity) + " kg";
    const body = $("#broilerIngredientSpendRows");
    const insight = $("#broilerIngredientSpendInsight");
    if (!result.rows.length || result.totalSpend <= 0) {
      chart.innerHTML = '<p class="analytics-empty">No ingredient purchases were recorded in this period. Once purchases are entered, the bars will show where the ingredient money is going.</p>';
      if (insight) insight.textContent = "No ingredient spending is available for the selected period.";
      if (body) body.innerHTML = '<tr><td colspan="5" class="empty-message">No ingredient purchases in the selected period.</td></tr>';
      return;
    }
    if (insight) {
      const share = top.spend / result.totalSpend * 100;
      insight.textContent = "The highest ingredient spend is " + top.name + ": " + money(top.spend) + " (" + share.toFixed(1) + "% of ingredient spending).";
    }
    const max = Math.max(...result.rows.map(row => row.spend), 1);
    chart.innerHTML = result.rows.slice(0, 8).map((row, index) => {
      const share = row.spend / result.totalSpend * 100;
      const width = row.spend / max * 100;
      return '<div class="ingredient-spend-row"><div class="ingredient-spend-head"><span><b>' +
        (index + 1) + '. ' + escapeHTML(row.name) + '</b><small>' + share.toFixed(1) +
        '% of all ingredient spending</small></span><strong>' + money(row.spend) + '</strong></div><div class="ingredient-spend-track"><span style="width:' +
        Math.max(1, width).toFixed(2) + '%"></span></div></div>';
    }).join("");
    if (body) body.innerHTML = result.rows.map(row => {
      const share = result.totalSpend > 0 ? row.spend / result.totalSpend * 100 : 0;
      return '<tr><td><strong>' + escapeHTML(row.name) + '</strong></td><td>' + money(row.spend) +
        '</td><td>' + share.toFixed(1) + '%</td><td>' + formatQty(row.quantity) +
        ' kg</td><td>' + money(row.averageLandedCost) + '/kg</td></tr>';
    }).join("");
  }

  function render() {
    renderFinancialTrend();
    renderIngredientSpend();
  }

  function bind() {
    $("#broilerFinanceRange")?.addEventListener("change", renderFinancialTrend);
    $("#broilerIngredientRange")?.addEventListener("change", renderIngredientSpend);
    document.addEventListener("agripredict:broiler-data-updated", render);
    document.addEventListener("agripredict:feed-data-updated", render);
    window.addEventListener("focus", render);
  }

  bind();
  window.FratelBroilerOverviewAnalytics = { render, renderFinancialTrend, renderIngredientSpend };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render, { once: true });
  else render();
})();

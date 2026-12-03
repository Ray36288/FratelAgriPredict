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
        } else if (record.type === "feed") {
          const amount = number(record.totalCost) || number(record.quantity) * number(record.unitPrice);
          if (amount > 0) transactions.push({ date, type: "expense", amount });
        }
      });
    });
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
    if (grouping === "month") return new Date(date.getFullYear(), date.getMonth(), 1, 12);
    if (grouping === "week") return weekStart(date);
    return dayStart(date);
  }

  function advanceBucket(date, grouping) {
    const next = new Date(date);
    if (grouping === "month") next.setMonth(next.getMonth() + 1);
    else if (grouping === "week") next.setDate(next.getDate() + 7);
    else next.setDate(next.getDate() + 1);
    return next;
  }

  function bucketLabel(date, grouping) {
    if (grouping === "month") return date.toLocaleDateString("en-UG", { month: "short", year: "2-digit" });
    if (grouping === "week") return "Week of " + date.toLocaleDateString("en-UG", { day: "numeric", month: "short" });
    return date.toLocaleDateString("en-UG", { day: "numeric", month: "short" });
  }

  function financialSeries() {
    const all = financialTransactions();
    const range = $("#broilerFinanceRange")?.value || "90";
    const grouping = $("#broilerFinanceGrouping")?.value || "week";
    const today = dayStart(new Date());
    const start = rangeStart(range, all.map(item => item.date), today);
    const buckets = new Map();
    let cursor = bucketStart(start, grouping);
    const end = bucketStart(today, grouping);
    let safety = 0;
    while (cursor <= end && safety++ < 1600) {
      const key = isoLocal(cursor);
      buckets.set(key, { key, label: bucketLabel(cursor, grouping), revenue: 0, expenses: 0, net: 0 });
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
    const rows = [...buckets.values()];
    rows.forEach(item => { item.net = item.revenue - item.expenses; });
    return { rows, start, all };
  }

  function svgFinancialChart(rows) {
    if (!rows.some(row => row.revenue || row.expenses)) {
      return '<p class="analytics-empty">No sales or operating cost records fall within this period. Record actual sales, feed consumption, chick placement costs and expenses to build the trend.</p>';
    }
    const width = 780, height = 270;
    const m = { top: 18, right: 24, bottom: 44, left: 88 };
    const plotW = width - m.left - m.right;
    const plotH = height - m.top - m.bottom;
    const values = rows.flatMap(row => [row.revenue, row.expenses, row.net]);
    let min = Math.min(0, ...values);
    let max = Math.max(0, ...values);
    if (min === max) max = min + 1;
    const pad = (max - min) * 0.12;
    min -= pad;
    max += pad;
    const x = index => m.left + (rows.length <= 1 ? plotW / 2 : index / (rows.length - 1) * plotW);
    const y = value => m.top + (max - value) / (max - min) * plotH;
    const series = [
      { key: "revenue", color: "#0b9b68", name: "Revenue" },
      { key: "expenses", color: "#d97706", name: "Operating expenditure" },
      { key: "net", color: "#2563eb", name: "Operating surplus / deficit" }
    ];
    const ticks = 4;
    const grid = Array.from({ length: ticks + 1 }, (_, i) => {
      const value = max - (max - min) * i / ticks;
      const yy = y(value);
      return '<line x1="' + m.left + '" y1="' + yy + '" x2="' + (width - m.right) + '" y2="' + yy + '" stroke="#e6ece8" stroke-width="1"/>' +
        '<text x="' + (m.left - 10) + '" y="' + (yy + 4) + '" text-anchor="end" font-size="10" fill="#718078">' + escapeHTML(shortMoney(value).replace("UGX ", "")) + '</text>';
    }).join("");
    const xMarks = rows.map((row, index) => ({ row, index }))
      .filter(({ index }) => rows.length <= 6 || index === 0 || index === rows.length - 1 || index % Math.ceil(rows.length / 5) === 0)
      .map(({ row, index }) => '<text x="' + x(index) + '" y="' + (height - 15) + '" text-anchor="middle" font-size="10" fill="#718078">' + escapeHTML(row.label) + '</text>')
      .join("");
    const lines = series.map(line => {
      const points = rows.map((row, index) => x(index) + "," + y(row[line.key])).join(" ");
      const circles = rows.map((row, index) => '<circle cx="' + x(index) + '" cy="' + y(row[line.key]) + '" r="3" fill="' + line.color + '"><title>' +
        escapeHTML(row.label + " · " + line.name + ": " + money(row[line.key])) + '</title></circle>').join("");
      return '<polyline fill="none" stroke="' + line.color + '" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round" points="' + points + '"/>' + circles;
    }).join("");
    const zeroY = y(0);
    return '<div class="broiler-chart-legend">' + series.map(line =>
      '<span><i style="background:' + line.color + '"></i>' + line.name + '</span>'
    ).join("") + '</div><svg class="broiler-financial-svg" viewBox="0 0 ' + width + ' ' + height +
      '" role="img" aria-label="Line chart showing recorded revenue, operating expenditure and operating surplus by ' +
      escapeHTML($("#broilerFinanceGrouping")?.value || "week") + '">' +
      grid + '<line x1="' + m.left + '" y1="' + zeroY + '" x2="' + (width - m.right) +
      '" y2="' + zeroY + '" stroke="#9aa9a1" stroke-width="1.2" stroke-dasharray="4 4"/>' +
      lines + xMarks + '</svg>';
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
    chart.innerHTML = svgFinancialChart(result.rows);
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
    if (!result.rows.length || result.totalSpend <= 0) {
      chart.innerHTML = '<p class="analytics-empty">No valid ingredient purchase costs in the selected period. Record ingredient purchases to identify the main cost drivers.</p>';
      if (body) body.innerHTML = '<tr><td colspan="5" class="empty-message">No ingredient purchases in the selected period.</td></tr>';
      return;
    }
    const max = Math.max(...result.rows.map(row => row.spend), 1);
    chart.innerHTML = result.rows.slice(0, 12).map((row, index) => {
      const share = row.spend / result.totalSpend * 100;
      const width = row.spend / max * 100;
      return '<div class="ingredient-spend-row"><div class="ingredient-spend-head"><span><b>' +
        (index + 1) + '. ' + escapeHTML(row.name) + '</b><small>' + share.toFixed(1) +
        '% of purchases · ' + row.purchases + ' purchase' + (row.purchases === 1 ? "" : "s") +
        '</small></span><strong>' + money(row.spend) + '</strong></div><div class="ingredient-spend-track"><span style="width:' +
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
    ["broilerFinanceRange", "broilerFinanceGrouping"].forEach(id => {
      $("#" + id)?.addEventListener("change", renderFinancialTrend);
    });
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

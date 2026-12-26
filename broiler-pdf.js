/* FratelAgriPredict — client-side PDF exports for Broiler Management.
 * All report downloads use a real PDF file. Explicit CSV export buttons remain CSV.
 */
(() => {
  "use strict";

  const safeFilename = value => {
    const base = String(value || "FratelAgriPredict_Report")
      .replace(/\.pdf$/i, "")
      .replace(/[^a-z0-9_-]+/gi, "_")
      .replace(/^_+|_+$/g, "");
    return (base || "FratelAgriPredict_Report") + ".pdf";
  };

  function createStage(orientation = "portrait") {
    const width = orientation === "landscape" ? "297mm" : "210mm";
    const stage = document.createElement("div");
    stage.className = "fratel-pdf-staging";
    const pageBottom = Math.max(
      (window.scrollY || 0) + (window.innerHeight || 700),
      document.documentElement.scrollHeight || 0
    );
    stage.setAttribute("aria-hidden", "true");
    stage.inert = true;
    stage.style.cssText = [
      "position:absolute",
      "left:0",
      "top:" + (pageBottom + 32) + "px",
      "width:" + width,
      "box-sizing:border-box",
      "padding:12mm",
      "background:#ffffff",
      "color:#203329",
      "font-family:Arial,Helvetica,sans-serif",
      "z-index:0",
      "pointer-events:none"
    ].join(";");

    const style = document.createElement("style");
    style.textContent = `
      .fratel-pdf-staging, .fratel-pdf-staging * { box-sizing:border-box; }
      .fratel-pdf-staging { color:#203329; background:#fff; }
      .fratel-pdf-staging h1 { margin:0 0 5px; color:#176b43; font-size:25px; line-height:1.2; }
      .fratel-pdf-staging h2 { color:#176b43; }
      .fratel-pdf-staging p { line-height:1.45; }
      .fratel-pdf-staging table { width:100%; border-collapse:collapse; table-layout:auto; }
      .fratel-pdf-staging th { background:#eaf4ee; color:#183d2b; font-weight:700; text-align:left; }
      .fratel-pdf-staging th, .fratel-pdf-staging td { border:1px solid #d8e2dc; padding:7px 8px; font-size:10px; vertical-align:top; overflow-wrap:anywhere; }
      .fratel-pdf-staging tr { page-break-inside:avoid; break-inside:avoid; }
      .fratel-pdf-staging .pc-report-scroll { max-width:none!important; overflow:visible!important; }
      .fratel-pdf-staging .pc-daily-report,
      .fratel-pdf-staging .pc-batch-report-table { width:100%!important; min-width:0!important; }
      .fratel-pdf-staging svg, .fratel-pdf-staging canvas, .fratel-pdf-staging img { max-width:100%; }
      .fratel-pdf-staging .pc-summary-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
      .fratel-pdf-staging .pc-results { display:block!important; width:100%!important; background:#fff; }
      .fratel-pdf-staging .pc-results-heading .pc-actions,
      .fratel-pdf-staging button,
      .fratel-pdf-staging .pc-actions { display:none!important; }
      .fratel-pdf-staging details { display:block; }
      .fratel-pdf-staging details > * { display:block; }
    `;
    stage.appendChild(style);
    return stage;
  }

  function assertPDFEngine() {
    if (typeof window.html2pdf !== "function") {
      throw new Error("The PDF generator could not load. Check your internet connection and try again.");
    }
  }

  async function renderAndSave(stage, filename, orientation = "portrait") {
    assertPDFEngine();
    document.body.appendChild(stage);
    try {
      const options = {
        filename: safeFilename(filename),
        margin: 0,
        image: { type: "jpeg", quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          allowTaint: false,
          backgroundColor: "#ffffff",
          logging: false,
          windowWidth: Math.max(document.documentElement.clientWidth || 0, stage.scrollWidth || 0),
          windowHeight: Math.max(
            document.documentElement.clientHeight || 0,
            stage.offsetTop + stage.scrollHeight + 32
          ),
          scrollX: 0,
          scrollY: 0
        },
        jsPDF: {
          unit: "mm",
          format: "a4",
          orientation: orientation === "landscape" ? "landscape" : "portrait"
        },
        pagebreak: {
          mode: ["css", "legacy"],
          avoid: ["tr", ".pc-summary-card", ".pc-batch-report", ".pc-formula-report-card"]
        }
      };
      await window.html2pdf().set(options).from(stage).save();
    } finally {
      stage.remove();
    }
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  function svgElement(tag, attributes = {}, text = "") {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
    if (text !== "") node.textContent = String(text);
    return node;
  }
  function chartValue(value, unit) {
    const amount = Number(value) || 0;
    if (unit === "UGX") {
      const abs = Math.abs(amount);
      if (abs >= 1000000000) return "UGX " + (amount / 1000000000).toFixed(1) + "B";
      if (abs >= 1000000) return "UGX " + (amount / 1000000).toFixed(1) + "M";
      if (abs >= 1000) return "UGX " + (amount / 1000).toFixed(0) + "K";
      return "UGX " + Math.round(amount).toLocaleString("en-UG");
    }
    return amount.toFixed(2) + (unit ? " " + unit : "");
  }
  function appendVisualization(report, visualization) {
    if (!visualization || typeof visualization !== "object") return;
    const section = document.createElement("section");
    section.style.cssText = "margin:18px 0 20px;padding:12px 14px;border:1px solid #dce6df;border-radius:10px;break-inside:avoid;page-break-inside:avoid;";
    const heading = document.createElement("h2");
    heading.textContent = String(visualization.title || "Recorded trend");
    heading.style.cssText = "margin:0 0 6px;color:#176b43;font-size:15px;";
    section.appendChild(heading);
    if (visualization.note) {
      const note = document.createElement("p");
      note.textContent = String(visualization.note);
      note.style.cssText = "margin:0 0 9px;color:#617268;font-size:9px;line-height:1.5;";
      section.appendChild(note);
    }
    if (visualization.type === "empty") {
      const empty = document.createElement("p");
      empty.textContent = String(visualization.emptyText || "There are not enough dated records to draw this graph yet.");
      empty.style.cssText = "margin:6px 0;padding:15px;border:1px dashed #d7e2da;border-radius:8px;color:#617268;font-size:10px;";
      section.appendChild(empty);
      report.appendChild(section);
      return;
    }
    const svg = svgElement("svg", {
      viewBox: "0 0 900 310", role: "img",
      "aria-label": String(visualization.title || "Report graph"),
      width: "100%", height: "auto"
    });
    const width = 900, height = 310, left = visualization.type === "horizontal-bar" ? 250 : 92;
    const right = 24, top = 20, bottom = 52, plotWidth = width - left - right, plotHeight = height - top - bottom;
    const rows = Array.isArray(visualization.rows) ? visualization.rows : [];
    if (visualization.type === "line") {
      const points = Array.isArray(visualization.points) ? visualization.points.filter(point => Number.isFinite(Number(point.value))) : [];
      if (!points.length) {
        section.appendChild(document.createTextNode("No valid observations were available for this graph."));
        report.appendChild(section);
        return;
      }
      const values = points.map(point => Number(point.value));
      const minValue = Math.min(0, ...values), maxValue = Math.max(1, ...values);
      const range = Math.max(1, maxValue - minValue), low = minValue - range * .06, high = maxValue + range * .1;
      const x = index => left + (points.length === 1 ? plotWidth / 2 : index / (points.length - 1) * plotWidth);
      const y = value => top + (high - value) / (high - low) * plotHeight;
      for (let tick = 0; tick <= 4; tick++) {
        const value = low + (high - low) * tick / 4, yy = y(value);
        svg.appendChild(svgElement("line", { x1: left, y1: yy, x2: width - right, y2: yy, stroke: "#e5ece7", "stroke-width": 1 }));
        svg.appendChild(svgElement("text", { x: left - 10, y: yy + 4, "text-anchor": "end", fill: "#66776d", "font-size": 11 }, chartValue(value, visualization.unit)));
      }
      const stride = Math.max(1, Math.ceil(points.length / 8));
      points.forEach((point, index) => {
        if (index === 0 || index === points.length - 1 || index % stride === 0) {
          svg.appendChild(svgElement("text", { x: x(index), y: height - 19, "text-anchor": "middle", fill: "#66776d", "font-size": 11 }, point.label));
        }
      });
      if (points.length > 1) {
        const coordinates = points.map((point, index) => x(index).toFixed(1) + "," + y(Number(point.value)).toFixed(1)).join(" ");
        svg.appendChild(svgElement("polyline", { points: coordinates, fill: "none", stroke: "#176b43", "stroke-width": 3, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      }
      points.forEach((point, index) => {
        const circle = svgElement("circle", { cx: x(index), cy: y(Number(point.value)), r: 4, fill: "#176b43" });
        circle.appendChild(svgElement("title", {}, String(point.label) + ": " + chartValue(point.value, visualization.unit)));
        svg.appendChild(circle);
      });
    } else if (visualization.type === "grouped-bar") {
      const series = Array.isArray(visualization.series) ? visualization.series : [];
      const allValues = rows.flatMap(row => series.map(item => Number(row[item.key]) || 0));
      if (!rows.length || !series.length || !allValues.some(value => value > 0)) {
        section.appendChild(document.createTextNode("No dated sales or cost amounts are available for this period."));
        report.appendChild(section);
        return;
      }
      const maxValue = Math.max(1, ...allValues) * 1.12;
      const y = value => top + plotHeight - (Number(value) || 0) / maxValue * plotHeight;
      for (let tick = 0; tick <= 4; tick++) {
        const value = maxValue * tick / 4, yy = y(value);
        svg.appendChild(svgElement("line", { x1: left, y1: yy, x2: width - right, y2: yy, stroke: "#e5ece7", "stroke-width": 1 }));
        svg.appendChild(svgElement("text", { x: left - 10, y: yy + 4, "text-anchor": "end", fill: "#66776d", "font-size": 11 }, chartValue(value, visualization.unit)));
      }
      const slot = plotWidth / rows.length, barWidth = Math.min(24, slot / Math.max(3, series.length + 1));
      rows.forEach((row, index) => {
        const center = left + slot * (index + .5);
        series.forEach((item, seriesIndex) => {
          const value = Number(row[item.key]) || 0, x = center + (seriesIndex - (series.length - 1) / 2) * (barWidth + 3);
          const bar = svgElement("rect", { x, y: y(value), width: barWidth, height: Math.max(0, top + plotHeight - y(value)), rx: 2, fill: item.key === "sales" ? "#159765" : "#e18a32" });
          bar.appendChild(svgElement("title", {}, row.label + " · " + item.label + ": " + chartValue(value, visualization.unit)));
          svg.appendChild(bar);
        });
        const stride = Math.max(1, Math.ceil(rows.length / 9));
        if (index === 0 || index === rows.length - 1 || index % stride === 0) {
          svg.appendChild(svgElement("text", { x: center, y: height - 19, "text-anchor": "middle", fill: "#66776d", "font-size": 11 }, row.label));
        }
      });
      let legendX = left;
      series.forEach(item => {
        const color = item.key === "sales" ? "#159765" : "#e18a32";
        svg.appendChild(svgElement("rect", { x: legendX, y: height - 4, width: 15, height: 4, fill: color, rx: 2 }));
        svg.appendChild(svgElement("text", { x: legendX + 21, y: height, fill: "#52645a", "font-size": 10 }, item.label));
        legendX += 150;
      });
    } else if (visualization.type === "horizontal-bar") {
      if (!rows.length || !rows.some(row => Number(row.value) > 0)) {
        section.appendChild(document.createTextNode("No recorded cost categories are available for this graph."));
        report.appendChild(section);
        return;
      }
      const maxValue = Math.max(1, ...rows.map(row => Number(row.value) || 0));
      const rowHeight = 48, chartHeight = Math.max(210, 28 + rows.length * rowHeight);
      svg.setAttribute("viewBox", "0 0 900 " + chartHeight);
      svg.setAttribute("height", String(chartHeight));
      rows.forEach((row, index) => {
        const y = 18 + index * rowHeight, value = Math.max(0, Number(row.value) || 0), barWidth = value / maxValue * (plotWidth - 8);
        svg.appendChild(svgElement("text", { x: 8, y: y + 14, fill: "#203329", "font-size": 12 }, String(row.label || "")));
        svg.appendChild(svgElement("rect", { x: left, y, width: plotWidth - 8, height: 11, rx: 5, fill: "#edf2ee" }));
        svg.appendChild(svgElement("rect", { x: left, y, width: barWidth, height: 11, rx: 5, fill: "#27965c" }));
        svg.appendChild(svgElement("text", { x: left, y: y + 29, fill: "#617268", "font-size": 10 }, chartValue(value, visualization.unit)));
      });
    } else {
      section.remove();
      return;
    }
    svg.style.cssText = "display:block;width:100%;height:auto;max-width:100%;";
    section.appendChild(svg);
    report.appendChild(section);
  }

  async function downloadTable({ title, subtitle = "", headers = [], rows = [], filename, orientation, visualizations = [] } = {}) {
    assertPDFEngine();
    const safeHeaders = Array.isArray(headers) ? headers : [];
    const safeRows = Array.isArray(rows) ? rows : [];
    const pageOrientation = orientation || (safeHeaders.length >= 5 ? "landscape" : "portrait");
    const stage = createStage(pageOrientation);
    const report = document.createElement("section");
    report.style.cssText = "width:100%;background:#fff;color:#203329;";

    const brand = document.createElement("div");
    brand.textContent = "FRATELAGRIPREDICT";
    brand.style.cssText = "margin-bottom:5px;color:#176b43;font-size:10px;font-weight:700;letter-spacing:1.5px;";
    report.appendChild(brand);

    const heading = document.createElement("h1");
    heading.textContent = String(title || "Broiler report");
    report.appendChild(heading);

    if (subtitle) {
      const description = document.createElement("p");
      description.textContent = String(subtitle);
      description.style.cssText = "margin:0 0 18px;color:#5c6d63;font-size:10px;";
      report.appendChild(description);
    }

    (Array.isArray(visualizations) ? visualizations : []).forEach(visualization => appendVisualization(report, visualization));

    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    safeHeaders.forEach(value => {
      const th = document.createElement("th");
      th.textContent = String(value ?? "");
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    safeRows.forEach(row => {
      const tr = document.createElement("tr");
      (Array.isArray(row) ? row : [row]).forEach(value => {
        const td = document.createElement("td");
        td.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    if (!safeRows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = Math.max(1, safeHeaders.length);
      td.textContent = "No records are available for this report.";
      td.style.cssText = "padding:18px;text-align:center;color:#68786f;";
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    report.appendChild(table);

    const footer = document.createElement("p");
    footer.textContent = "Generated by FratelAgriPredict Broiler Management";
    footer.style.cssText = "margin:16px 0 0;color:#78867e;font-size:9px;text-align:right;";
    report.appendChild(footer);

    stage.appendChild(report);
    return renderAndSave(stage, filename, pageOrientation);
  }

  async function downloadElement(element, filename, { orientation = "landscape" } = {}) {
    assertPDFEngine();
    if (!(element instanceof Element)) {
      throw new Error("The report is not ready to export. Generate the report first.");
    }

    const stage = createStage(orientation);
    const clone = element.cloneNode(true);
    clone.hidden = false;
    clone.removeAttribute("hidden");
    clone.style.display = "block";
    clone.style.width = "100%";
    clone.style.maxWidth = "none";
    clone.style.background = "#ffffff";
    clone.style.color = "#203329";

    clone.querySelectorAll("button, .pc-actions, [data-pdf-exclude]").forEach(node => node.remove());
    clone.querySelectorAll("details").forEach(node => { node.open = true; });
    clone.querySelectorAll(".pc-report-scroll").forEach(node => {
      node.style.overflow = "visible";
      node.style.maxWidth = "none";
    });
    clone.querySelectorAll(".pc-daily-report, .pc-batch-report-table").forEach(node => {
      node.style.minWidth = "0";
      node.style.width = "100%";
      node.style.fontSize = "8px";
    });
    clone.querySelectorAll("table").forEach(table => {
      table.style.width = "100%";
      table.style.maxWidth = "100%";
      table.style.borderCollapse = "collapse";
    });

    stage.appendChild(clone);
    return renderAndSave(stage, filename, orientation);
  }

  window.FratelBroilerPDF = Object.freeze({
    isAvailable: () => typeof window.html2pdf === "function",
    downloadTable,
    downloadElement
  });
})();

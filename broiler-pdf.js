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
      "z-index:-1",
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

  async function downloadTable({ title, subtitle = "", headers = [], rows = [], filename, orientation } = {}) {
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

/** Client-side CSV and PDF 1.4 Blob report generator used when running on static hosting
 * without a backend server. Mirrors backend/pdf_export.py cleanly.
 */

function pdfEscape(text) {
  return String(text ?? "")
    .replace(/[^\x20-\x7E]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function buildPdfBytes(title, subtitle, columns, rows, banner) {
  const pageW = 612;
  const pageH = 792;
  const marginX = 40;
  const topY = 745;
  const bottomY = 54;
  const lineH = 15;

  const pages = [];
  let idx = 0;
  while (idx < rows.length || pages.length === 0) {
    const limit = pages.length === 0 ? 34 : 42;
    pages.push(rows.slice(idx, idx + limit));
    idx += limit;
  }

  const streams = pages.map((pageRows, pIdx) => {
    const cmds = [];
    let y = topY;
    if (pIdx === 0) {
      cmds.push("0.114 0.235 0.173 rg");
      cmds.push(`${marginX} ${y - 34} ${pageW - 2 * marginX} 46 re f`);
      cmds.push("1 1 1 rg");
      cmds.push(`BT /F2 15 Tf ${marginX + 12} ${y - 8} Td (${pdfEscape(title)}) Tj ET`);
      cmds.push(`BT /F1 9 Tf ${marginX + 12} ${y - 24} Td (${pdfEscape(subtitle)}) Tj ET`);
      y -= 48;

      cmds.push("0.98 0.96 0.90 rg");
      cmds.push(`${marginX} ${y - 18} ${pageW - 2 * marginX} 20 re f`);
      cmds.push("0.45 0.29 0.04 rg");
      cmds.push(`BT /F2 8.5 Tf ${marginX + 8} ${y - 11} Td (${pdfEscape(banner)}) Tj ET`);
      y -= 32;
    } else {
      cmds.push("0.114 0.235 0.173 rg");
      cmds.push(`BT /F2 11 Tf ${marginX} ${y} Td (${pdfEscape(title)} (continued)) Tj ET`);
      y -= 22;
    }

    cmds.push("0.91 0.94 0.91 rg");
    cmds.push(`${marginX} ${y - 14} ${pageW - 2 * marginX} 18 re f`);
    cmds.push("0.10 0.20 0.14 rg");
    let cx = marginX + 6;
    for (const [colLabel, colW] of columns) {
      cmds.push(`BT /F2 8.5 Tf ${cx} ${y - 9} Td (${pdfEscape(colLabel)}) Tj ET`);
      cx += colW;
    }
    y -= 22;

    pageRows.forEach((row, rIdx) => {
      if (y < bottomY) return;
      if (rIdx % 2 === 1) {
        cmds.push("0.975 0.97 0.955 rg");
        cmds.push(`${marginX} ${y - 4} ${pageW - 2 * marginX} ${lineH} re f`);
      }
      cmds.push("0.15 0.17 0.16 rg");
      let rx = marginX + 6;
      columns.forEach(([, colW], cIdx) => {
        const maxChars = Math.max(6, Math.floor(colW / 4.7));
        let txt = String(row[cIdx] ?? "");
        if (txt.length > maxChars) txt = txt.slice(0, maxChars - 1) + "~";
        cmds.push(`BT /F1 8 Tf ${rx} ${y} Td (${pdfEscape(txt)}) Tj ET`);
        rx += colW;
      });
      y -= lineH;
    });

    cmds.push("0.42 0.45 0.43 rg");
    const footer = `HerdGuard Cattle Monitoring | Page ${pIdx + 1} of ${pages.length} | Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`;
    cmds.push(`BT /F1 8 Tf ${marginX} 28 Td (${pdfEscape(footer)}) Tj ET`);
    return cmds.join("\n");
  });

  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };
  const f1 = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const f2 = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  const pagesId = addObj("");
  const pageIds = [];

  for (const stream of streams) {
    const cId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cId} 0 R >>`
    );
    pageIds.push(pId);
  }
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let out = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, idx2) => {
    offsets.push(out.length);
    out += `${idx2 + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

function buildReportTable(stateSnapshot, reportType) {
  const farm = stateSnapshot.activeFarm;
  const imperial = farm && farm.units === "imperial";
  const farmName = farm ? farm.name : "HerdGuard Farm";

  if (reportType === "herd") {
    const cols = [
      ["Ear Tag", 56], ["Name", 68], ["Breed", 72], ["Group", 88],
      ["Status", 58], [`Weight (${imperial ? "lb" : "kg"})`, 66], [`Milk (${imperial ? "gal" : "L"})`, 58], ["Zone", 110],
    ];
    const rows = stateSnapshot.cattle.map((c) => [
      c.earTag, c.name, c.breed, c.groupName, c.status,
      String(Math.round(imperial ? c.weightKg * 2.20462 : c.weightKg)),
      String((imperial ? c.milkYieldL * 0.264172 : c.milkYieldL).toFixed(1)),
      c.zoneName,
    ]);
    return { title: `Herd Inventory Report - ${farmName}`, cols, rows };
  }

  if (reportType === "health") {
    const cols = [
      ["Ear Tag", 54], ["Animal", 64], ["Type", 74], ["Title", 122],
      ["Medication", 92], ["Milk W/D", 60], ["Meat W/D", 60], ["Recorded By", 80],
    ];
    const rows = stateSnapshot.records.map((r) => [
      r.earTag, r.animalName, r.recordType, r.title, r.medication || "-",
      r.milkWithdrawalUntil || "Clear", r.meatWithdrawalUntil || "Clear", r.recordedBy,
    ]);
    return { title: `Health & Withdrawal Report - ${farmName}`, cols, rows };
  }

  if (reportType === "location") {
    const cols = [
      ["Ear Tag", 54], ["Name", 66], ["Collar", 62], ["Latitude", 64],
      ["Longitude", 68], [`Speed (${imperial ? "mph" : "km/h"})`, 58], ["Zone", 118], ["Status", 54],
    ];
    const rows = stateSnapshot.cattle.map((c) => [
      c.earTag, c.name, c.collarId, Number(c.lat).toFixed(5), Number(c.lng).toFixed(5),
      (imperial ? c.speedKmh * 0.621371 : c.speedKmh).toFixed(1), c.zoneName, c.status,
    ]);
    return { title: `Location & Security Activity - ${farmName}`, cols, rows };
  }

  const cols = [
    ["Ear Tag", 54], ["Name", 66], ["Group", 86], ["Grazing (h)", 64],
    ["Rumin. (h)", 64], ["Lying (h)", 58], ["Zone", 136], [`Est. ${imperial ? "ac" : "ha"}`, 46],
  ];
  const zoneMap = new Map(stateSnapshot.zones.map((z) => [z.name, z.areaHa]));
  const rows = stateSnapshot.cattle.map((c) => {
    const t = (c.activity && c.activity.today) || {};
    const area = zoneMap.get(c.zoneName) || 18.0;
    return [
      c.earTag, c.name, c.groupName, String(t.grazing ?? 0), String(t.rumination ?? 0),
      String(t.lying ?? 0), c.zoneName, (imperial ? area * 2.47105 : area).toFixed(1),
    ];
  });
  return { title: `Grazing & Pasture Utilization - ${farmName}`, cols, rows };
}

function csvCell(val) {
  const s = String(val ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function triggerClientReportDownload(stateSnapshot, reportType, format) {
  const farm = stateSnapshot.activeFarm;
  const slug = (farm ? farm.name : "herdguard").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const filename = `herdguard-${slug}-${reportType}.${format}`;
  const { title, cols, rows } = buildReportTable(stateSnapshot, reportType);

  let blob;
  if (format === "csv") {
    const lines = [
      csvCell(`# ${title}`),
      csvCell("# NOTICE: Simulated demo telemetry & farm data - not live collar hardware readings"),
      cols.map((c) => csvCell(c[0])).join(","),
      ...rows.map((r) => r.map(csvCell).join(",")),
    ];
    blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  } else {
    const subtitle = `Location: ${farm ? farm.location : ""} | Units: ${farm ? farm.units : "metric"} | Records: ${rows.length}`;
    const banner = "SIMULATED DEMO DATA - Telemetry, GPS trails, and alerts in this report are simulated for demonstration.";
    const bytes = buildPdfBytes(title, subtitle, cols, rows, banner);
    blob = new Blob([bytes], { type: "application/pdf" });
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

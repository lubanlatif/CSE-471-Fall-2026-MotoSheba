// lib/inspection-pdf-member-b.js — Member B: Multi-Page PDF Condition & History Report Generator
// Uses PDFKit to produce a standardized, downloadable PDF report covering:
//   Page 1: Vehicle Overview & Summary
//   Page 2: Category-Wise Inspection Results & Critical Findings
//   Page 3+: Detailed 150-Point Inspection Checklist
//   Final Section: Integrated Vehicle History, Metadata & Disclaimer

const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require('pdfkit');
const { REPORT_DISCLAIMER, computeInspectionSummary } = require('./inspection-member-b');

function fmtDate(d) {
  if (!d) return 'N/A';
  try {
    return new Date(d).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return String(d);
  }
}

function fmtDateTime(d) {
  if (!d) return 'N/A';
  try {
    return new Date(d).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(d);
  }
}

function fmtBdt(val) {
  const n = Math.round(Number(val) || 0);
  return `BDT ${n.toLocaleString('en-US')}`;
}

function resolveImageBuffer(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  try {
    if (imageUrl.startsWith('data:image/')) {
      const idx = imageUrl.indexOf('base64,');
      if (idx > 0) return Buffer.from(imageUrl.slice(idx + 7), 'base64');
    }
    if (imageUrl.startsWith('/images/')) {
      const safeRel = path.normalize(imageUrl).replace(/^(\.\.[/\\])+/, '');
      const absPath = path.join(process.cwd(), 'public', safeRel);
      if (fs.existsSync(absPath)) return fs.readFileSync(absPath);
    }
  } catch {
    return null;
  }
  return null;
}

function statusColor(status) {
  if (status === 'Passed') return '#166534';
  if (status === 'Minor Issue') return '#9a3412';
  if (status === 'Major Issue') return '#991b1b';
  if (status === 'Not Applicable') return '#475569';
  return '#64748b';
}

function drawPageHeader(doc, title, meta) {
  doc
    .save()
    .fillColor('#0f172a')
    .rect(40, 28, doc.page.width - 80, 44)
    .fill();
  doc
    .fillColor('#ffffff')
    .font('Helvetica-Bold')
    .fontSize(13)
    .text('MOTOSHEBA', 54, 40);
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#cbd5e1')
    .text('Standardized 150-Point Digital Inspection & Vehicle History Report', 54, 55);
  doc
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .fillColor('#ffffff')
    .text(`Report ID: ${meta.reportId}`, doc.page.width - 230, 40, { width: 176, align: 'right' });
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#cbd5e1')
    .text(`Ref: ${meta.verificationCode} | v${meta.reportVersion}`, doc.page.width - 230, 54, { width: 176, align: 'right' });
  doc.restore();

  doc
    .fillColor('#0f172a')
    .font('Helvetica-Bold')
    .fontSize(13)
    .text(title, 40, 86);
  doc
    .moveTo(40, 104)
    .lineTo(doc.page.width - 40, 104)
    .strokeColor('#cbd5e1')
    .lineWidth(0.75)
    .stroke();
  doc.y = 114;
}

function ensureSpace(doc, neededHeight, sectionTitle, meta) {
  if (doc.y + neededHeight > doc.page.height - 56) {
    doc.addPage();
    drawPageHeader(doc, sectionTitle, meta);
  }
}

/**
 * Generates a complete PDF Buffer for a 150-point inspection + vehicle history.
 */
async function generateInspectionPdfBuffer({ inspection, vehicle, history, reportMeta }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 40,
      bufferPages: true,
      info: {
        Title: `MotoSheba Inspection Report - ${reportMeta.reportId}`,
        Author: 'MotoSheba Platform',
        Subject: `150-Point Digital Vehicle Inspection (${inspection.vehicleLabel || ''})`,
      },
    });

    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const summary = inspection.summary || computeInspectionSummary(inspection.responses);
    const meta = {
      reportId: reportMeta.reportId,
      verificationCode: reportMeta.verificationCode || inspection.referenceCode || 'N/A',
      reportVersion: reportMeta.reportVersion || '1.0',
      generatedAt: reportMeta.generatedAt || new Date(),
    };

    // =========================================================================
    // PAGE 1 — VEHICLE OVERVIEW
    // =========================================================================
    drawPageHeader(doc, '1. Vehicle Overview & Inspection Summary', meta);

    // Optional Vehicle Image
    const vehicleImgBuf = resolveImageBuffer(
      inspection.vehicleImageUrl || (inspection.supportingImages && inspection.supportingImages[0])
    );
    const infoLeftX = 40;
    const infoWidth = vehicleImgBuf ? 330 : doc.page.width - 80;
    const topY = doc.y;

    doc.font('Helvetica-Bold').fontSize(14).fillColor('#0f172a')
      .text(`${vehicle.year || ''} ${vehicle.make || ''} ${vehicle.model || ''}`.trim() || inspection.vehicleLabel, infoLeftX, topY, { width: infoWidth });

    doc.moveDown(0.35);
    const overviewRows = [
      ['Registration No.', vehicle.registrationNumber || 'No recorded information available'],
      ['Chassis / VIN', vehicle.chassisNo || 'No recorded information available'],
      ['Recorded Mileage', `${Number(inspection.mileageKm ?? vehicle.mileageKm ?? 0).toLocaleString('en-US')} km`],
      ['Inspection Date', fmtDate(inspection.inspectionDate)],
      ['Inspection Status', (inspection.status || 'draft').toUpperCase()],
      ['Inspector', `${inspection.inspectorName || 'Certified Inspector'} (${inspection.inspectorRole || 'garage'})`],
      ['Workshop / Org', inspection.inspectorOrganization || 'MotoSheba Certified Partner'],
      ['Template Version', inspection.templateVersion || '2026.1-BD-150'],
    ];

    for (const [label, val] of overviewRows) {
      const rowY = doc.y;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#475569').text(label, infoLeftX, rowY, { width: 115 });
      doc.font('Helvetica').fontSize(8.5).fillColor('#0f172a').text(String(val), infoLeftX + 120, rowY, { width: infoWidth - 125 });
      doc.y = Math.max(doc.y, rowY + 14);
    }

    if (vehicleImgBuf) {
      try {
        doc.image(vehicleImgBuf, doc.page.width - 210, topY, { fit: [170, 125], align: 'center', valign: 'center' });
      } catch {
        // Ignore invalid image buffer gracefully
      }
    }

    doc.y = Math.max(doc.y + 14, topY + 140);

    // Overall Summary KPI Boxes
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#0f172a').text('Overall Inspection Metrics', 40, doc.y);
    doc.moveDown(0.4);

    const kpis = [
      { label: 'Total Points', value: String(summary.totalPoints), color: '#0f172a' },
      { label: 'Completion', value: `${summary.completionPercentage}%`, color: '#0369a1' },
      { label: 'Passed', value: String(summary.passedPoints), color: '#166534' },
      { label: 'Minor Issues', value: String(summary.minorIssues), color: '#9a3412' },
      { label: 'Major Issues', value: String(summary.majorIssues), color: '#991b1b' },
      { label: 'Not Inspected', value: String(summary.notInspectedPoints), color: '#64748b' },
    ];

    const boxW = (doc.page.width - 80 - 25) / 6;
    const boxY = doc.y;
    kpis.forEach((k, i) => {
      const x = 40 + i * (boxW + 5);
      doc.save().roundedRect(x, boxY, boxW, 46, 5).fillColor('#f8fafc').strokeColor('#cbd5e1').lineWidth(0.7).fillAndStroke().restore();
      doc.font('Helvetica').fontSize(7.2).fillColor('#64748b').text(k.label, x + 4, boxY + 8, { width: boxW - 8, align: 'center' });
      doc.font('Helvetica-Bold').fontSize(13).fillColor(k.color).text(k.value, x + 4, boxY + 22, { width: boxW - 8, align: 'center' });
    });

    doc.y = boxY + 60;

    // Completion vs Condition Assessment Box
    doc.save().roundedRect(40, doc.y, doc.page.width - 80, 92, 6).fillColor('#f8fafc').strokeColor('#cbd5e1').fillAndStroke().restore();
    const sumBoxY = doc.y + 10;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f172a').text('Inspection Completion vs. Observed Condition', 52, sumBoxY);
    doc.font('Helvetica').fontSize(8.5).fillColor('#334155')
      .text(`Completion Status: ${summary.completionLabel} (${summary.inspectedPoints} of ${summary.totalPoints} items inspected; ${summary.notApplicablePoints} N/A; ${summary.notInspectedPoints} Not Inspected).`, 52, doc.y + 4, { width: doc.page.width - 104 });
    doc.font('Helvetica').fontSize(8.5).fillColor('#334155')
      .text(`Condition Summary: ${summary.conditionObservation}`, 52, doc.y + 4, { width: doc.page.width - 104 });
    doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#64748b')
      .text(summary.assessmentNotice, 52, doc.y + 5, { width: doc.page.width - 104 });

    doc.y = sumBoxY + 96;

    // Inspector Comments
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Inspector Notes & Remarks', 40, doc.y);
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(8.8).fillColor('#334155')
      .text(inspection.notes || 'No general inspector comments recorded.', 40, doc.y, { width: doc.page.width - 80 });

    // BRTA Snapshot on Page 1
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('BRTA Document Compliance Snapshot', 40, doc.y);
    doc.moveDown(0.3);
    const brta = history?.registrationInfo || {};
    doc.font('Helvetica').fontSize(8.5).fillColor('#334155')
      .text(
        `Tax Token Expiry: ${brta.taxTokenExpiry || 'No recorded information available'}   |   Fitness Expiry: ${brta.fitnessExpiry || 'No recorded information available'}   |   Insurance Expiry: ${brta.insuranceExpiry || 'No recorded information available'}`,
        40,
        doc.y,
        { width: doc.page.width - 80 }
      );

    // =========================================================================
    // PAGE 2 — CATEGORY-WISE INSPECTION RESULTS & CRITICAL FINDINGS
    // =========================================================================
    doc.addPage();
    drawPageHeader(doc, '2. Category-Wise Inspection Results & Critical Findings', meta);

    // Table header
    const cols = [
      { label: 'Category', x: 40, w: 185, align: 'left' },
      { label: 'Total', x: 228, w: 38, align: 'right' },
      { label: 'Pass', x: 270, w: 38, align: 'right' },
      { label: 'Minor', x: 312, w: 38, align: 'right' },
      { label: 'Major', x: 354, w: 38, align: 'right' },
      { label: 'N/A', x: 396, w: 36, align: 'right' },
      { label: 'Uninsp.', x: 436, w: 46, align: 'right' },
      { label: 'Done %', x: 486, w: 65, align: 'right' },
    ];

    const tblHeaderY = doc.y;
    doc.save().rect(40, tblHeaderY, doc.page.width - 80, 20).fillColor('#e2e8f0').fill().restore();
    for (const c of cols) {
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#0f172a').text(c.label, c.x + 2, tblHeaderY + 6, { width: c.w - 4, align: c.align });
    }
    doc.y = tblHeaderY + 22;

    summary.categoryBreakdown.forEach((cat, idx) => {
      const y = doc.y;
      if (idx % 2 === 1) {
        doc.save().rect(40, y - 2, doc.page.width - 80, 18).fillColor('#f8fafc').fill().restore();
      }
      doc.font('Helvetica').fontSize(8.2).fillColor('#0f172a').text(cat.category, cols[0].x + 2, y + 2, { width: cols[0].w - 4 });
      doc.text(String(cat.total), cols[1].x, y + 2, { width: cols[1].w - 4, align: 'right' });
      doc.fillColor('#166534').text(String(cat.passed), cols[2].x, y + 2, { width: cols[2].w - 4, align: 'right' });
      doc.fillColor('#9a3412').text(String(cat.minorIssue), cols[3].x, y + 2, { width: cols[3].w - 4, align: 'right' });
      doc.fillColor('#991b1b').text(String(cat.majorIssue), cols[4].x, y + 2, { width: cols[4].w - 4, align: 'right' });
      doc.fillColor('#475569').text(String(cat.notApplicable), cols[5].x, y + 2, { width: cols[5].w - 4, align: 'right' });
      doc.fillColor('#64748b').text(String(cat.notInspected), cols[6].x, y + 2, { width: cols[6].w - 4, align: 'right' });
      doc.font('Helvetica-Bold').fillColor('#0f172a').text(`${cat.completionPct}%`, cols[7].x, y + 2, { width: cols[7].w - 4, align: 'right' });
      doc.y = y + 18;
    });

    doc.moveDown(1.2);
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#0f172a').text('Critical Findings & Major Issues', 40, doc.y);
    doc.moveDown(0.4);

    if (!summary.criticalFindings || summary.criticalFindings.length === 0) {
      doc.font('Helvetica').fontSize(8.8).fillColor('#166534')
        .text('No critical or major issues were recorded among the inspected items.', 40, doc.y);
    } else {
      for (const f of summary.criticalFindings) {
        ensureSpace(doc, 34, '2. Category-Wise Inspection Results & Critical Findings (cont.)', meta);
        const fy = doc.y;
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(statusColor(f.status))
          .text(`[${f.code}] ${f.name} — ${f.status.toUpperCase()}`, 44, fy, { width: doc.page.width - 88 });
        doc.font('Helvetica').fontSize(8).fillColor('#475569')
          .text(`${f.category} | Note: ${f.notes}`, 44, doc.y + 1, { width: doc.page.width - 88 });
        doc.moveDown(0.35);
      }
    }

    // =========================================================================
    // PAGE 3+ — DETAILED 150-POINT INSPECTION CHECKLIST
    // =========================================================================
    doc.addPage();
    drawPageHeader(doc, '3. Detailed 150-Point Inspection Checklist', meta);

    const responses = Array.isArray(inspection.responses) ? inspection.responses : [];
    let currentCat = '';

    for (const item of responses) {
      if (item.category !== currentCat) {
        currentCat = item.category;
        ensureSpace(doc, 38, '3. Detailed 150-Point Inspection Checklist (cont.)', meta);
        doc.moveDown(0.4);
        const catY = doc.y;
        doc.save().rect(40, catY, doc.page.width - 80, 17).fillColor('#e2e8f0').fill().restore();
        doc.font('Helvetica-Bold').fontSize(8.8).fillColor('#0f172a').text(currentCat, 46, catY + 4);
        doc.y = catY + 20;
      }

      const noteLine = item.notes ? `Note: ${item.notes}` : '';
      const imgLine = item.imageUrl ? ' [Supporting image attached]' : '';
      const rowHeight = noteLine || imgLine ? 24 : 14;
      ensureSpace(doc, rowHeight + 4, '3. Detailed 150-Point Inspection Checklist (cont.)', meta);

      const iy = doc.y;
      doc.font('Helvetica-Bold').fontSize(7.6).fillColor('#475569').text(item.code || item.itemId, 42, iy, { width: 46 });
      doc.font('Helvetica').fontSize(8).fillColor('#0f172a').text(item.name, 90, iy, { width: 350 });
      doc.font('Helvetica-Bold').fontSize(7.8).fillColor(statusColor(item.status))
        .text(item.status, 445, iy, { width: 108, align: 'right' });

      if (noteLine || imgLine) {
        doc.font('Helvetica-Oblique').fontSize(7.3).fillColor('#64748b')
          .text(`${noteLine}${imgLine}`.trim(), 90, iy + 10.5, { width: 455 });
        doc.y = iy + 22;
      } else {
        doc.y = iy + 13.5;
      }
    }

    // =========================================================================
    // FINAL SECTION — INTEGRATED VEHICLE HISTORY & METADATA
    // =========================================================================
    doc.addPage();
    drawPageHeader(doc, '4. Integrated Vehicle History & Verification Metadata', meta);

    const writeHistorySection = (heading, items, emptyNotice, renderFn) => {
      ensureSpace(doc, 46, '4. Integrated Vehicle History & Verification Metadata (cont.)', meta);
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text(heading, 40, doc.y);
      doc.moveDown(0.25);
      if (!items || items.length === 0) {
        doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#64748b')
          .text(emptyNotice || 'No recorded information available', 44, doc.y);
        doc.moveDown(0.7);
        return;
      }
      for (const it of items) {
        ensureSpace(doc, 26, '4. Integrated Vehicle History & Verification Metadata (cont.)', meta);
        renderFn(it);
        doc.moveDown(0.25);
      }
      doc.moveDown(0.5);
    };

    writeHistorySection(
      'Document Verification Milestones',
      history?.documentVerificationMilestones,
      history?.documentVerificationNotice,
      (m) => {
        doc.font('Helvetica-Bold').fontSize(8.2).fillColor('#0f172a')
          .text(`${fmtDate(m.date)} — ${m.documentType} (${m.status})`, 44, doc.y, { width: doc.page.width - 88 });
        doc.font('Helvetica').fontSize(7.8).fillColor('#475569')
          .text(`Source: ${m.source} | ${m.notes || ''}`, 44, doc.y, { width: doc.page.width - 88 });
      }
    );

    writeHistorySection(
      'Garage Service & Repair History',
      history?.garageServiceHistory,
      history?.garageServiceNotice,
      (s) => {
        doc.font('Helvetica-Bold').fontSize(8.2).fillColor('#0f172a')
          .text(`${fmtDate(s.date)} — ${s.workCompleted} [${s.provenanceStatus}]`, 44, doc.y, { width: doc.page.width - 88 });
        doc.font('Helvetica').fontSize(7.8).fillColor('#475569')
          .text(
            `${s.garageName}${s.partsUsed ? ` | Parts: ${s.partsUsed}` : ''}${s.invoiceTotal ? ` | ${fmtBdt(s.invoiceTotal)}` : ''}`,
            44,
            doc.y,
            { width: doc.page.width - 88 }
          );
      }
    );

    writeHistorySection(
      'Previous Inspection Records',
      history?.previousInspections,
      history?.previousInspectionsNotice,
      (p) => {
        const detail = p.completionPercentage != null
          ? `Completion: ${p.completionPercentage}% | Minor: ${p.minorIssues ?? 0} | Major: ${p.majorIssues ?? 0}`
          : (p.legacyScore != null ? `Legacy Score: ${p.legacyScore}/100` : p.notes || '');
        doc.font('Helvetica-Bold').fontSize(8.2).fillColor('#0f172a')
          .text(`${fmtDate(p.date)} — ${p.type} (${p.inspectorName})`, 44, doc.y, { width: doc.page.width - 88 });
        doc.font('Helvetica').fontSize(7.8).fillColor('#475569')
          .text(`${p.referenceCode ? `Ref: ${p.referenceCode} | ` : ''}${detail}`, 44, doc.y, { width: doc.page.width - 88 });
      }
    );

    writeHistorySection(
      'Recorded Mileage History',
      history?.mileageHistory,
      history?.mileageHistoryNotice,
      (m) => {
        doc.font('Helvetica').fontSize(8.2).fillColor('#0f172a')
          .text(`${fmtDate(m.date)} — ${Number(m.mileageKm || 0).toLocaleString('en-US')} km (${m.source})`, 44, doc.y);
      }
    );

    // Report Metadata & Disclaimer Box
    ensureSpace(doc, 118, '4. Integrated Vehicle History & Verification Metadata (cont.)', meta);
    const metaBoxY = doc.y + 6;
    doc.save().roundedRect(40, metaBoxY, doc.page.width - 80, 108, 6).fillColor('#f8fafc').strokeColor('#cbd5e1').fillAndStroke().restore();
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f172a').text('Report Verification Metadata & Disclaimer', 50, metaBoxY + 9);
    doc.font('Helvetica').fontSize(7.8).fillColor('#334155')
      .text(
        `Report ID: ${meta.reportId}   |   Verification Code: ${meta.verificationCode}   |   Version: ${meta.reportVersion}   |   Generated: ${fmtDateTime(meta.generatedAt)}`,
        50,
        metaBoxY + 24,
        { width: doc.page.width - 100 }
      );
    doc.font('Helvetica').fontSize(7.5).fillColor('#475569')
      .text(`Data Sources: ${(history?.dataSources || ['MotoSheba Platform Registry']).join('; ')}`, 50, metaBoxY + 38, { width: doc.page.width - 100 });
    doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#64748b')
      .text(REPORT_DISCLAIMER, 50, metaBoxY + 54, { width: doc.page.width - 100 });

    // Add page numbers to footer on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(7.5).fillColor('#94a3b8')
        .text(
          `MotoSheba Digital Inspection Report ${meta.reportId} · Page ${i + 1} of ${range.count}`,
          40,
          doc.page.height - 32,
          { width: doc.page.width - 80, align: 'center' }
        );
    }

    doc.end();
  });
}

module.exports = {
  generateInspectionPdfBuffer,
};

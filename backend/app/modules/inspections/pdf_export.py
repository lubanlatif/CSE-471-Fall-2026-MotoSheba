from __future__ import annotations

import io
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.modules.inspections.template_150 import REPORT_DISCLAIMER


def generate_inspection_pdf_bytes(
    *,
    inspection: dict[str, Any],
    vehicle: dict[str, Any],
    history: dict[str, Any] | None = None,
    report_meta: dict[str, Any] | None = None,
) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        title=f"MotoSheba 150-Point Inspection - {inspection.get('referenceCode', '')}",
    )
    styles = getSampleStyleSheet()
    story: list[Any] = []

    story.append(Paragraph("<b>MotoSheba — 150-Point Digital Vehicle Inspection Report</b>", styles["Title"]))
    story.append(
        Paragraph(
            f"Reference: <b>{inspection.get('referenceCode', 'N/A')}</b> &nbsp;|&nbsp; "
            f"Report ID: <b>{(report_meta or {}).get('reportId', 'N/A')}</b> &nbsp;|&nbsp; "
            f"Date: <b>{inspection.get('inspectionDate', 'N/A')}</b>",
            styles["Normal"],
        )
    )
    story.append(Spacer(1, 8))

    veh_rows = [
        ["Vehicle", f"{vehicle.get('year', '')} {vehicle.get('make', '')} {vehicle.get('model', '')}"],
        ["Registration No.", str(vehicle.get("registrationNumber") or "N/A")],
        ["Chassis No.", str(vehicle.get("chassisNo") or "N/A")],
        ["Odometer", f"{inspection.get('mileageKm', vehicle.get('mileageKm', 0)):,} km"],
        ["Inspector", f"{inspection.get('inspectorName', 'N/A')} ({inspection.get('inspectorOrganization', 'MotoSheba')})"],
    ]
    t_veh = Table(veh_rows, colWidths=[45 * mm, 130 * mm])
    t_veh.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
                ("PADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(t_veh)
    story.append(Spacer(1, 10))

    summary = inspection.get("summary") or {}
    kpi_rows = [
        ["Completion", "Pass Rate", "Passed", "Minor Issues", "Major Issues", "Not Inspected"],
        [
            f"{summary.get('completionPercentage', 0)}%",
            f"{summary.get('passRateAmongInspected', 0)}%",
            str(summary.get("passedCount", 0)),
            str(summary.get("minorIssueCount", 0)),
            str(summary.get("majorIssueCount", 0)),
            str(summary.get("notInspectedCount", 0)),
        ],
    ]
    t_kpi = Table(kpi_rows, colWidths=[29 * mm] * 6)
    t_kpi.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0f172a")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("PADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(t_kpi)
    story.append(Spacer(1, 10))

    story.append(Paragraph("<b>Category Breakdown (12 Categories / 150 Points)</b>", styles["Heading2"]))
    cat_rows = [["Category", "Total", "Passed", "Minor", "Major", "N/A", "Uninspected"]]
    for c in summary.get("categoryBreakdown") or []:
        cat_rows.append(
            [
                str(c.get("name", "")),
                str(c.get("total", 0)),
                str(c.get("passed", 0)),
                str(c.get("minor", 0)),
                str(c.get("major", 0)),
                str(c.get("na", 0)),
                str(c.get("notInspected", 0)),
            ]
        )
    t_cat = Table(cat_rows, colWidths=[65 * mm, 16 * mm, 18 * mm, 18 * mm, 18 * mm, 16 * mm, 24 * mm])
    t_cat.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1e293b")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
                ("ALIGN", (1, 1), (-1, -1), "CENTER"),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("PADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(t_cat)
    story.append(Spacer(1, 10))

    crit = summary.get("criticalFindings") or []
    story.append(Paragraph(f"<b>Critical & Major Findings ({len(crit)})</b>", styles["Heading2"]))
    if crit:
        for f in crit[:30]:
            story.append(
                Paragraph(
                    f"&bull; <b>[{f.get('itemId')}] {f.get('label')}</b> — {f.get('status')} "
                    f"{('(' + str(f.get('notes')) + ')') if f.get('notes') else ''}",
                    styles["Normal"],
                )
            )
    else:
        story.append(Paragraph("No critical or major issues recorded.", styles["Normal"]))
    story.append(Spacer(1, 10))

    story.append(Paragraph("<b>Full 150-Point Checklist Details</b>", styles["Heading2"]))
    chk_rows = [["ID", "Checkpoint", "Status", "Notes"]]
    for r in (inspection.get("responses") or [])[:150]:
        chk_rows.append(
            [
                str(r.get("itemId", "")),
                str(r.get("label", ""))[:48],
                str(r.get("status", "")),
                str(r.get("notes", ""))[:45],
            ]
        )
    t_chk = Table(chk_rows, colWidths=[18 * mm, 74 * mm, 28 * mm, 55 * mm], repeatRows=1)
    t_chk.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#334155")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#e2e8f0")),
                ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                ("PADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    story.append(t_chk)
    story.append(Spacer(1, 10))

    if history:
        story.append(Paragraph("<b>Integrated Vehicle History Summary</b>", styles["Heading2"]))
        sr_list = history.get("serviceRecords") or []
        story.append(
            Paragraph(
                f"Verified/Recorded Service Entries: {len(sr_list)} &nbsp;|&nbsp; "
                f"Previous Digital Inspections: {len(history.get('previousDigitalInspections') or [])}",
                styles["Normal"],
            )
        )
        story.append(Spacer(1, 6))

    story.append(Paragraph(f"<i>{REPORT_DISCLAIMER}</i>", styles["Normal"]))
    doc.build(story)
    return buf.getvalue()

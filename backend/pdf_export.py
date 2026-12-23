"""CSV and pure-Python PDF 1.4 report generation for HerdGuard."""

from __future__ import annotations

import csv
import io
import json
from datetime import datetime, timezone
from typing import Any


def _pdf_escape(text: str) -> str:
    safe = text.encode("latin-1", "replace").decode("latin-1")
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_simple_pdf(title: str, subtitle: str, columns: list[tuple[str, int]], rows: list[list[str]], banner: str) -> bytes:
    """Generate a valid, multi-page PDF 1.4 document with crisp Helvetica tables."""
    page_w, page_h = 612, 792  # US Letter portrait
    margin_x = 40
    top_y = 745
    bottom_y = 54
    line_h = 15

    # Split rows into pages
    max_first_page_rows = 34
    max_other_page_rows = 42
    pages_rows: list[list[list[str]]] = []
    idx = 0
    while idx < len(rows) or not pages_rows:
        limit = max_first_page_rows if not pages_rows else max_other_page_rows
        pages_rows.append(rows[idx: idx + limit])
        idx += limit

    content_streams: list[bytes] = []
    total_pages = len(pages_rows)

    for page_num, page_rows in enumerate(pages_rows, start=1):
        cmds: list[str] = []
        y = top_y

        # Header band on page 1
        if page_num == 1:
            cmds.append("0.114 0.235 0.173 rg")
            cmds.append(f"{margin_x} {y - 34} {page_w - 2 * margin_x} 46 re f")
            cmds.append("1 1 1 rg")
            cmds.append(f"BT /F2 15 Tf {margin_x + 12} {y - 8} Td ({_pdf_escape(title)}) Tj ET")
            cmds.append(f"BT /F1 9 Tf {margin_x + 12} {y - 24} Td ({_pdf_escape(subtitle)}) Tj ET")
            y -= 48

            # Honest demo-data notice box
            cmds.append("0.98 0.96 0.90 rg")
            cmds.append(f"{margin_x} {y - 18} {page_w - 2 * margin_x} 20 re f")
            cmds.append("0.45 0.29 0.04 rg")
            cmds.append(f"BT /F2 8.5 Tf {margin_x + 8} {y - 11} Td ({_pdf_escape(banner)}) Tj ET")
            y -= 32
        else:
            cmds.append("0.114 0.235 0.173 rg")
            cmds.append(f"BT /F2 11 Tf {margin_x} {y} Td ({_pdf_escape(title)} (continued)) Tj ET")
            y -= 22

        # Table header
        cmds.append("0.91 0.94 0.91 rg")
        cmds.append(f"{margin_x} {y - 14} {page_w - 2 * margin_x} 18 re f")
        cmds.append("0.10 0.20 0.14 rg")
        cx = margin_x + 6
        for col_label, col_w in columns:
            cmds.append(f"BT /F2 8.5 Tf {cx} {y - 9} Td ({_pdf_escape(col_label)}) Tj ET")
            cx += col_w
        y -= 22

        # Rows
        for r_idx, row in enumerate(page_rows):
            if r_idx % 2 == 1:
                cmds.append("0.975 0.97 0.955 rg")
                cmds.append(f"{margin_x} {y - 4} {page_w - 2 * margin_x} {line_h} re f")
            cmds.append("0.15 0.17 0.16 rg")
            cx = margin_x + 6
            for (col_label, col_w), val in zip(columns, row):
                max_chars = max(6, int(col_w / 4.7))
                text = str(val or "")
                if len(text) > max_chars:
                    text = text[: max_chars - 1] + "~"
                cmds.append(f"BT /F1 8 Tf {cx} {y} Td ({_pdf_escape(text)}) Tj ET")
                cx += col_w
            y -= line_h
            if y < bottom_y:
                break

        # Footer
        cmds.append("0.42 0.45 0.43 rg")
        footer = f"HerdGuard Cattle Monitoring  |  Page {page_num} of {total_pages}  |  Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}"
        cmds.append(f"BT /F1 8 Tf {margin_x} 28 Td ({_pdf_escape(footer)}) Tj ET")
        content_streams.append("\n".join(cmds).encode("latin-1", "replace"))

    # Assemble PDF objects
    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    font_regular_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    font_bold_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    page_ids: list[int] = []
    pages_placeholder_id = add_obj(b"")  # replaced below

    for stream in content_streams:
        stream_obj = (
            f"<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"\nendstream"
        )
        content_id = add_obj(stream_obj)
        page_obj = (
            f"<< /Type /Page /Parent {pages_placeholder_id} 0 R "
            f"/MediaBox [0 0 {page_w} {page_h}] "
            f"/Resources << /Font << /F1 {font_regular_id} 0 R /F2 {font_bold_id} 0 R >> >> "
            f"/Contents {content_id} 0 R >>"
        ).encode("ascii")
        page_ids.append(add_obj(page_obj))

    kids_str = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[pages_placeholder_id - 1] = f"<< /Type /Pages /Kids [{kids_str}] /Count {len(page_ids)} >>".encode("ascii")
    catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_placeholder_id} 0 R >>".encode("ascii"))

    # Write final binary with xref table
    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for obj_num, body in enumerate(objects, start=1):
        offsets.append(buf.tell())
        buf.write(f"{obj_num} 0 obj\n".encode("ascii"))
        buf.write(body)
        buf.write(b"\nendobj\n")

    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.write(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return buf.getvalue()


def generate_report_table(conn, farm: dict[str, Any], report_type: str) -> tuple[str, list[tuple[str, int]], list[list[str]]]:
    fid = farm["id"]
    imperial = farm["units"] == "imperial"

    if report_type == "herd":
        title = f"Herd Inventory Report — {farm['name']}"
        wt_unit = "lb" if imperial else "kg"
        milk_unit = "gal" if imperial else "L"
        cols = [
            ("Ear Tag", 56), ("Name", 68), ("Breed", 72), ("Group", 88),
            ("Status", 58), (f"Weight ({wt_unit})", 66), (f"Milk ({milk_unit})", 58), ("Zone", 110),
        ]
        cattle = conn.execute(
            "SELECT ear_tag, name, breed, group_name, status, weight_kg, milk_yield_l, zone_name FROM cattle WHERE farm_id = ? ORDER BY ear_tag",
            (fid,),
        ).fetchall()
        rows = []
        for c in cattle:
            wt = round(c["weight_kg"] * 2.20462, 0) if imperial else round(c["weight_kg"], 0)
            milk = round(c["milk_yield_l"] * 0.264172, 1) if imperial else round(c["milk_yield_l"], 1)
            rows.append([c["ear_tag"], c["name"], c["breed"], c["group_name"], c["status"], str(int(wt)), str(milk), c["zone_name"]])
        return title, cols, rows

    if report_type == "health":
        title = f"Health & Withdrawal Report — {farm['name']}"
        cols = [
            ("Ear Tag", 54), ("Animal", 64), ("Type", 74), ("Title", 122),
            ("Medication", 92), ("Milk W/D", 60), ("Meat W/D", 60), ("Recorded By", 80),
        ]
        recs = conn.execute(
            """
            SELECT ear_tag, animal_name, record_type, title, medication,
                   milk_withdrawal_until, meat_withdrawal_until, recorded_by
            FROM health_records WHERE farm_id = ? ORDER BY recorded_at DESC
            """,
            (fid,),
        ).fetchall()
        rows = [
            [r["ear_tag"], r["animal_name"], r["record_type"], r["title"], r["medication"] or "-",
             r["milk_withdrawal_until"] or "Clear", r["meat_withdrawal_until"] or "Clear", r["recorded_by"]]
            for r in recs
        ]
        return title, cols, rows

    if report_type == "location":
        title = f"Location & Security Activity — {farm['name']}"
        spd_unit = "mph" if imperial else "km/h"
        cols = [
            ("Ear Tag", 54), ("Name", 66), ("Collar", 62), ("Latitude", 64),
            ("Longitude", 68), (f"Speed ({spd_unit})", 58), ("Zone", 118), ("Status", 54),
        ]
        cattle = conn.execute(
            "SELECT ear_tag, name, collar_id, lat, lng, speed_kmh, zone_name, status FROM cattle WHERE farm_id = ? ORDER BY ear_tag",
            (fid,),
        ).fetchall()
        rows = []
        for c in cattle:
            spd = round(c["speed_kmh"] * 0.621371, 1) if imperial else round(c["speed_kmh"], 1)
            rows.append([c["ear_tag"], c["name"], c["collar_id"], f"{c['lat']:.5f}", f"{c['lng']:.5f}", str(spd), c["zone_name"], c["status"]])
        return title, cols, rows

    # grazing
    title = f"Grazing & Pasture Utilization — {farm['name']}"
    area_unit = "ac" if imperial else "ha"
    cols = [
        ("Ear Tag", 54), ("Name", 66), ("Group", 86), ("Grazing (h)", 64),
        ("Rumin. (h)", 64), ("Lying (h)", 58), ("Zone", 136), (f"Est. {area_unit}", 46),
    ]
    zones = {
        z["name"]: z["area_ha"]
        for z in conn.execute("SELECT name, area_ha FROM zones WHERE farm_id = ?", (fid,)).fetchall()
    }
    cattle = conn.execute(
        "SELECT ear_tag, name, group_name, activity_json, zone_name FROM cattle WHERE farm_id = ? ORDER BY ear_tag",
        (fid,),
    ).fetchall()
    rows = []
    for c in cattle:
        act = json.loads(c["activity_json"]).get("today", {})
        area = zones.get(c["zone_name"], 18.0)
        area_val = round(area * 2.47105, 1) if imperial else round(area, 1)
        rows.append([
            c["ear_tag"], c["name"], c["group_name"],
            str(act.get("grazing", 0)), str(act.get("rumination", 0)), str(act.get("lying", 0)),
            c["zone_name"], str(area_val),
        ])
    return title, cols, rows


def export_csv(conn, farm: dict[str, Any], report_type: str) -> bytes:
    title, cols, rows = generate_report_table(conn, farm, report_type)
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["# " + title])
    writer.writerow(["# NOTICE: Simulated demo telemetry & farm data — not live collar hardware readings"])
    writer.writerow([c[0] for c in cols])
    for r in rows:
        writer.writerow(r)
    return out.getvalue().encode("utf-8")


def export_pdf(conn, farm: dict[str, Any], report_type: str) -> bytes:
    title, cols, rows = generate_report_table(conn, farm, report_type)
    subtitle = f"Location: {farm['location']}  |  Units: {farm['units'].title()}  |  Records: {len(rows)}"
    banner = "SIMULATED DEMO DATA — Telemetry, GPS trails, and alerts in this report are simulated for demonstration."
    return build_simple_pdf(title, subtitle, cols, rows, banner)

import re
from datetime import date, datetime
from decimal import Decimal
from io import BytesIO
from django.db.models import Sum
from django.http import HttpResponse
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table, TableStyle
import xlrd
from hr.models import (
    Employee,
    LOPRecord,
    LeaveApplication,
    MonthlyHRStatement,
    MonthlyHRStatementRow,
)
from hr.services.leave_engine import build_monthly_attendance_report

DEFAULT_CAMPUS_HEADING = "NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS"
DEFAULT_DEPT_HEADING = "TORII"


def _fmt_num(val) -> str:
    if val is None or val == "":
        return "0"
    d = Decimal(str(val))
    if d == d.to_integral():
        return str(int(d))
    return f"{d:.2f}".rstrip("0").rstrip(".")


def _parse_dec(val) -> Decimal:
    if val is None or val == "":
        return Decimal("0.00")
    if isinstance(val, (int, float)):
        return Decimal(str(val)).quantize(Decimal("0.01"))
    m = re.search(r"-?\d+(?:\.\d+)?", str(val).strip())
    if m:
        return Decimal(m.group(0)).quantize(Decimal("0.01"))
    return Decimal("0.00")


def _cell_id_str(val, fmt: str = "") -> str:
    if val is None:
        return ""
    if isinstance(val, str):
        return val.strip()
    if isinstance(val, (int, float)):
        if float(val).is_integer():
            s = str(int(val))
            if fmt and re.fullmatch(r"0+", fmt.strip()):
                return s.zfill(len(fmt.strip()))
            return s
        return str(val).strip()
    return str(val).strip()


def load_any_workbook_to_openpyxl(uploaded_file_or_path, filename: str = "") -> Workbook:
    """Load either .xlsx or .xls into an openpyxl Workbook uniformly."""
    fname = (filename or getattr(uploaded_file_or_path, "name", "")).lower()
    if hasattr(uploaded_file_or_path, "read"):
        raw_bytes = uploaded_file_or_path.read()
    else:
        with open(uploaded_file_or_path, "rb") as f:
            raw_bytes = f.read()

    if fname.endswith(".xls") and not fname.endswith(".xlsx"):
        book = xlrd.open_workbook(file_contents=raw_bytes, formatting_info=False)
        out_wb = Workbook()
        out_wb.remove(out_wb.active)
        for sheet in book.sheets():
            ws = out_wb.create_sheet(title=sheet.name[:31])
            for r in range(sheet.nrows):
                for c in range(sheet.ncols):
                    cell = sheet.cell(r, c)
                    val = cell.value
                    if cell.ctype == xlrd.XL_CELL_DATE:
                        dt_tuple = xlrd.xldate_as_tuple(val, book.datemode)
                        val = date(dt_tuple[0], dt_tuple[1], dt_tuple[2]) if dt_tuple[0] else ""
                    elif cell.ctype == xlrd.XL_CELL_NUMBER and float(val).is_integer():
                        val = int(val)
                    ws.cell(row=r + 1, column=c + 1, value=val)
        return out_wb

    return load_workbook(BytesIO(raw_bytes), data_only=True)


def generate_statement_rows_from_db(year: int, month: int) -> list[dict]:
    """Generate Monthly HR Statement rows from existing Employee, Leave & LOP records."""
    report_rows = build_monthly_attendance_report(year, month)
    rows = []
    for r in report_rows:
        # CREDIT in statement = available CL (opening + new credits) so CREDIT - UTILISED = BALANCE
        cl_credit_total = r["cl_opening"] + r["cl_credited"]
        rows.append(
            {
                "sl_no": r["sl_no"],
                "employee_pk": r["employee"].pk if r["employee"] else "",
                "emp_id": r["employee_id"],
                "staff_name": r["employee_name"],
                "department_group": DEFAULT_DEPT_HEADING,
                "cl_credit": cl_credit_total,
                "cl_utilised": r["cl_utilised"],
                "cl_balance": r["cl_balance"],
                "lop_days": r["lop_days"],
                "remarks": r["remarks"],
                "discrepancy_note": "",
            }
        )
    return rows


def parse_monthly_statement_excel(uploaded_file, year: int, month: int) -> dict:
    """
    Parse an uploaded .xlsx or .xls Monthly HR Statement matching the reference template.
    Detects heading month conflicts, preserves leading zeros on EMP ID, validates balances,
    and checks discrepancies against existing DB CL Utilised and LOP records without
    treating uploaded summary balances as new leave credits.
    """
    wb = load_any_workbook_to_openpyxl(uploaded_file, uploaded_file.name)
    target_month_name = date(year, month, 1).strftime("%B").upper()

    # Pick matching month sheet if workbook has multiple sheets, else first sheet
    ws = wb[wb.sheetnames[0]]
    for sname in wb.sheetnames:
        sl = sname.strip().lower()
        if sl == target_month_name.lower() or sl.startswith(target_month_name[:3].lower()):
            ws = wb[sname]
            break

    campus_heading = DEFAULT_CAMPUS_HEADING
    title_heading = ""
    warnings = []

    # Scan top 6 rows for campus heading, attendance title, and header row
    header_row = None
    col_map = {}
    for r in range(1, min(10, ws.max_row or 1) + 1):
        vals = [str(ws.cell(r, c).value or "").strip() for c in range(1, min(12, ws.max_column or 1) + 1)]
        joined = " ".join(v for v in vals if v)
        upper_j = joined.upper()
        if "NAGARJUNA" in upper_j or "CAMPUS" in upper_j:
            campus_heading = joined
        if "ATTENDANCE FOR THE MONTH" in upper_j:
            title_heading = joined
            if target_month_name not in upper_j and date(year, month, 1).strftime("%b").upper() not in upper_j:
                warnings.append(
                    f"Heading '{joined}' does not match selected period {target_month_name} {year}."
                )
        if any(v.upper() in ("SL.NO", "SL NO", "EMP ID", "NAME OF THE STAFF") for v in vals):
            header_row = r
            for idx, v in enumerate(vals, start=1):
                vu = v.upper()
                if "SL" in vu and "NO" in vu:
                    col_map["sl_no"] = idx
                elif "EMP" in vu and "ID" in vu:
                    col_map["emp_id"] = idx
                elif "NAME" in vu:
                    col_map["staff_name"] = idx
                elif "LOP" in vu:
                    col_map["lop_days"] = idx
                elif "REMARK" in vu:
                    col_map["remarks"] = idx

    if not header_row:
        header_row = 5

    # Check sub-header row (header_row + 1) for CREDIT / UTILISED / BALANCE
    for sub_r in (header_row, header_row + 1):
        if sub_r > (ws.max_row or 1):
            continue
        for c in range(1, min(12, ws.max_column or 1) + 1):
            vu = str(ws.cell(sub_r, c).value or "").strip().upper()
            if vu == "CREDIT":
                col_map["cl_credit"] = c
            elif vu in ("UTILISED", "UTILIZED"):
                col_map["cl_utilised"] = c
            elif vu == "BALANCE":
                col_map["cl_balance"] = c
            elif "LOP" in vu and "lop_days" not in col_map:
                col_map["lop_days"] = c
            elif "REMARK" in vu and "remarks" not in col_map:
                col_map["remarks"] = c

    col_map.setdefault("sl_no", 1)
    col_map.setdefault("emp_id", 2)
    col_map.setdefault("staff_name", 3)
    col_map.setdefault("cl_credit", 4)
    col_map.setdefault("cl_utilised", 5)
    col_map.setdefault("cl_balance", 6)
    col_map.setdefault("lop_days", 7)
    col_map.setdefault("remarks", 8)

    data_start = header_row + 2 if str(ws.cell(header_row + 1, col_map["cl_credit"]).value or "").strip().upper() == "CREDIT" else header_row + 1

    emps_by_id = {e.employee_id: e for e in Employee.objects.all()}
    emps_by_name = {re.sub(r"\s+", " ", e.full_name.strip().upper()): e for e in Employee.objects.all()}

    dept_group = DEFAULT_DEPT_HEADING
    parsed_rows = []
    seen_names = set()
    auto_sl = 0

    for r in range(data_start, (ws.max_row or data_start) + 1):
        sl_raw = str(ws.cell(r, col_map["sl_no"]).value or "").strip()
        emp_id_cell = ws.cell(r, col_map["emp_id"])
        emp_id = _cell_id_str(emp_id_cell.value, emp_id_cell.number_format or "")
        staff_name = str(ws.cell(r, col_map["staff_name"]).value or "").strip()
        cred_val = ws.cell(r, col_map["cl_credit"]).value
        util_val = ws.cell(r, col_map["cl_utilised"]).value
        bal_val = ws.cell(r, col_map["cl_balance"]).value
        lop_val = ws.cell(r, col_map["lop_days"]).value
        remarks = str(ws.cell(r, col_map["remarks"]).value or "").strip()

        if not any([sl_raw, emp_id, staff_name, cred_val, util_val, bal_val, lop_val, remarks]):
            continue
        if "SIGNATURE" in (remarks.upper() + " " + staff_name.upper() + " " + sl_raw.upper()):
            continue

        # Department banner row (e.g., 'TORII' with no numeric credit/balance)
        if sl_raw and not sl_raw.isdigit() and not staff_name and cred_val is None:
            dept_group = sl_raw
            continue
        if staff_name.upper() in ("TORII", "NAME OF THE STAFF") and cred_val is None:
            dept_group = staff_name
            continue

        if not staff_name:
            warnings.append(f"Row {r}: Missing Staff Name; skipped.")
            continue

        auto_sl += 1
        sl_no = int(sl_raw) if sl_raw.isdigit() else auto_sl

        # Detect duplicate employee inside sheet
        name_key = re.sub(r"\s+", " ", staff_name.upper())
        if name_key in seen_names:
            warnings.append(f"Row {r}: Duplicate staff '{staff_name}' detected in uploaded sheet.")
        seen_names.add(name_key)

        # Match existing employee by ID or exact/token name
        emp_obj = emps_by_id.get(emp_id) if emp_id else None
        if not emp_obj:
            emp_obj = emps_by_name.get(name_key)
        if not emp_obj:
            tokens = set(t for t in name_key.split(" ") if len(t) > 1)
            for k, cand in emps_by_name.items():
                if tokens and tokens == set(t for t in k.split(" ") if len(t) > 1):
                    emp_obj = cand
                    break

        if not emp_id:
            if emp_obj:
                emp_id = emp_obj.employee_id
            else:
                warnings.append(f"Row {r}: Missing EMP ID for '{staff_name}'.")

        cl_credit = _parse_dec(cred_val)
        cl_utilised = _parse_dec(util_val)
        cl_balance = _parse_dec(bal_val) if bal_val not in (None, "") else (cl_credit - cl_utilised)
        lop_days = _parse_dec(lop_val)

        discrepancies = []
        if abs((cl_credit - cl_utilised) - cl_balance) > Decimal("0.01"):
            discrepancies.append(f"CL math mismatch: {cl_credit} - {cl_utilised} != {cl_balance}")

        if emp_obj:
            db_cl = (
                LeaveApplication.objects.filter(
                    employee=emp_obj,
                    leave_type="CL",
                    approval_status="Approved",
                    from_date__year=year,
                    from_date__month=month,
                ).aggregate(total=Sum("number_of_days"))["total"]
                or Decimal("0.00")
            )
            db_lop = (
                LOPRecord.objects.filter(employee=emp_obj, year=year, month=month).aggregate(total=Sum("days"))["total"]
                or Decimal("0.00")
            )
            if abs(cl_utilised - db_cl) > Decimal("0.01"):
                discrepancies.append(f"DB CL Utilised is {_fmt_num(db_cl)} vs uploaded {_fmt_num(cl_utilised)}")
            if abs(lop_days - db_lop) > Decimal("0.01"):
                discrepancies.append(f"DB LOP is {_fmt_num(db_lop)} vs uploaded {_fmt_num(lop_days)}")
        else:
            discrepancies.append("Employee not matched in Employee Master")

        parsed_rows.append(
            {
                "sl_no": sl_no,
                "employee_pk": emp_obj.pk if emp_obj else "",
                "emp_id": emp_id,
                "staff_name": staff_name,
                "department_group": dept_group,
                "cl_credit": cl_credit,
                "cl_utilised": cl_utilised,
                "cl_balance": cl_balance,
                "lop_days": lop_days,
                "remarks": remarks,
                "discrepancy_note": "; ".join(discrepancies),
            }
        )

    return {
        "sheet_name": ws.title,
        "campus_heading": campus_heading,
        "department_heading": dept_group,
        "title_heading": title_heading,
        "warnings": warnings,
        "rows": parsed_rows,
    }


def save_monthly_statement(
    year: int,
    month: int,
    rows_data: list[dict],
    source: str = "Generated",
    campus_heading: str = DEFAULT_CAMPUS_HEADING,
    department_heading: str = DEFAULT_DEPT_HEADING,
    is_finalized: bool = False,
    actor=None,
) -> MonthlyHRStatement:
    stmt, _ = MonthlyHRStatement.objects.update_or_create(
        year=year,
        month=month,
        defaults={
            "campus_heading": campus_heading or DEFAULT_CAMPUS_HEADING,
            "department_heading": department_heading or DEFAULT_DEPT_HEADING,
            "source": source,
            "is_finalized": is_finalized,
            "updated_by": actor if getattr(actor, "is_authenticated", False) else None,
        },
    )
    stmt.rows.all().delete()
    for idx, r in enumerate(rows_data, start=1):
        emp_obj = r.get("employee")
        if not emp_obj and r.get("employee_pk"):
            emp_obj = Employee.objects.filter(pk=r["employee_pk"]).first()
        if not emp_obj and r.get("emp_id"):
            emp_obj = Employee.objects.filter(employee_id=r["emp_id"]).first()

        MonthlyHRStatementRow.objects.create(
            statement=stmt,
            sl_no=int(r.get("sl_no") or idx),
            employee=emp_obj,
            emp_id=str(r.get("emp_id") or "").strip(),
            staff_name=str(r.get("staff_name") or "").strip(),
            department_group=str(r.get("department_group") or department_heading or DEFAULT_DEPT_HEADING),
            cl_credit=_parse_dec(r.get("cl_credit")),
            cl_utilised=_parse_dec(r.get("cl_utilised")),
            cl_balance=_parse_dec(r.get("cl_balance")),
            lop_days=_parse_dec(r.get("lop_days")),
            remarks=str(r.get("remarks") or "").strip(),
            discrepancy_note=str(r.get("discrepancy_note") or "").strip(),
        )
    return stmt


def export_monthly_statement_excel(
    rows: list[dict],
    year: int,
    month: int,
    campus_heading: str = DEFAULT_CAMPUS_HEADING,
    department_heading: str = DEFAULT_DEPT_HEADING,
) -> HttpResponse:
    """Export Monthly HR Statement matching exact Excel template layout & red LOP styling."""
    wb = Workbook()
    ws = wb.active
    month_upper = date(year, month, 1).strftime("%B").upper()
    month_short = date(year, month, 1).strftime("%b")
    ws.title = f"{month_short} {year}"[:31]

    thin = Side(border_style="thin", color="000000")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    bold_font = Font(name="Calibri", size=11, bold=True, color="000000")
    hdr_font = Font(name="Calibri", size=10, bold=True, color="000000")
    data_font = Font(name="Calibri", size=10, color="000000")
    red_bold_font = Font(name="Calibri", size=10, bold=True, color="CC0000")
    hdr_fill = PatternFill(start_color="E8EEF5", end_color="E8EEF5", fill_type="solid")
    dept_fill = PatternFill(start_color="F4F6F9", end_color="F4F6F9", fill_type="solid")

    # Row 2 & Row 3 merged titles
    ws.merge_cells("A2:H2")
    ws["A2"] = campus_heading or DEFAULT_CAMPUS_HEADING
    ws["A2"].font = Font(name="Calibri", size=12, bold=True, color="000000")
    ws["A2"].alignment = Alignment(horizontal="center", vertical="center")

    ws.merge_cells("A3:H3")
    ws["A3"] = f"ATTENDANCE FOR THE MONTH OF {month_upper} {year}"
    ws["A3"].font = bold_font
    ws["A3"].alignment = Alignment(horizontal="center", vertical="center")

    # Row 5 & 6 merged column headings
    ws.merge_cells("A5:A6")
    ws["A5"] = "SL.NO"
    ws.merge_cells("B5:B6")
    ws["B5"] = "EMP ID"
    ws.merge_cells("C5:C6")
    ws["C5"] = "NAME OF THE STAFF"
    ws.merge_cells("D5:F5")
    ws["D5"] = "CASUAL LEAVES"
    ws["D6"] = "CREDIT"
    ws["E6"] = "UTILISED"
    ws["F6"] = "BALANCE"
    ws.merge_cells("G5:G6")
    ws["G5"] = "LOP DAYS"
    ws.merge_cells("H5:H6")
    ws["H5"] = "REMARKS"

    for r in (5, 6):
        for c in range(1, 9):
            cell = ws.cell(row=r, column=c)
            cell.font = hdr_font
            cell.fill = hdr_fill
            cell.border = border
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    # Row 7 TORII department banner
    ws.merge_cells("A7:H7")
    ws["A7"] = department_heading or DEFAULT_DEPT_HEADING
    ws["A7"].font = bold_font
    ws["A7"].alignment = Alignment(horizontal="center", vertical="center")
    for c in range(1, 9):
        ws.cell(row=7, column=c).border = border
        ws.cell(row=7, column=c).fill = dept_fill

    # Data rows starting Row 8
    cur_r = 8
    for idx, item in enumerate(rows, start=1):
        sl_val = item["sl_no"] if isinstance(item, dict) else item.sl_no
        eid_val = item["emp_id"] if isinstance(item, dict) else item.emp_id
        name_val = item["staff_name"] if isinstance(item, dict) else item.staff_name
        cred_val = Decimal(str(item["cl_credit"] if isinstance(item, dict) else item.cl_credit))
        util_val = Decimal(str(item["cl_utilised"] if isinstance(item, dict) else item.cl_utilised))
        bal_val = Decimal(str(item["cl_balance"] if isinstance(item, dict) else item.cl_balance))
        lop_val = Decimal(str(item["lop_days"] if isinstance(item, dict) else item.lop_days))
        rem_val = (item["remarks"] if isinstance(item, dict) else item.remarks) or ""

        c_sl = ws.cell(cur_r, 1, sl_val or idx)
        c_id = ws.cell(cur_r, 2, str(eid_val or ""))
        c_id.number_format = "@"
        c_name = ws.cell(cur_r, 3, name_val)
        c_cred = ws.cell(cur_r, 4, float(cred_val))
        c_util = ws.cell(cur_r, 5, float(util_val))
        c_bal = ws.cell(cur_r, 6, float(bal_val))
        c_lop = ws.cell(cur_r, 7, float(lop_val) if lop_val > 0 else 0)
        c_rem = ws.cell(cur_r, 8, rem_val)

        for col_i, cell in enumerate((c_sl, c_id, c_name, c_cred, c_util, c_bal, c_lop, c_rem), start=1):
            cell.border = border
            cell.font = red_bold_font if (col_i == 7 and lop_val > 0) else data_font
            if col_i in (1, 2, 4, 5, 6, 7):
                cell.alignment = Alignment(horizontal="center", vertical="center")
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        cur_r += 1

    # Signature line
    ws.cell(cur_r + 1, 8, "Signature").font = bold_font
    ws.cell(cur_r + 1, 8).alignment = Alignment(horizontal="center")

    widths = {1: 8, 2: 14, 3: 30, 4: 11, 5: 11, 6: 11, 7: 12, 8: 28}
    for c_idx, w in widths.items():
        ws.column_dimensions[chr(64 + c_idx)].width = w

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    resp = HttpResponse(
        buf.getvalue(),
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    resp["Content-Disposition"] = f'attachment; filename="torii_monthly_hr_statement_{year}_{month:02d}.xlsx"'
    return resp


def export_monthly_statement_pdf(
    rows: list[dict],
    year: int,
    month: int,
    campus_heading: str = DEFAULT_CAMPUS_HEADING,
    department_heading: str = DEFAULT_DEPT_HEADING,
) -> HttpResponse:
    """Export Monthly HR Statement PDF preserving exact grouped header & red LOP numbers."""
    buf = BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=28, rightMargin=28, topMargin=24, bottomMargin=24)
    styles = getSampleStyleSheet()
    title_s = ParagraphStyle("StTitle", parent=styles["Heading2"], alignment=1, textColor=colors.black, spaceAfter=2)
    sub_s = ParagraphStyle("StSub", parent=styles["Heading4"], alignment=1, textColor=colors.black, spaceAfter=10)
    hdr_s = ParagraphStyle("StHdr", parent=styles["Normal"], fontSize=8.5, alignment=1, fontName="Helvetica-Bold")
    cell_c = ParagraphStyle("StCellC", parent=styles["Normal"], fontSize=8.5, alignment=1)
    cell_l = ParagraphStyle("StCellL", parent=styles["Normal"], fontSize=8.5, alignment=0)
    lop_red = ParagraphStyle("StLopRed", parent=styles["Normal"], fontSize=8.5, alignment=1, textColor=colors.HexColor("#CC0000"), fontName="Helvetica-Bold")

    month_upper = date(year, month, 1).strftime("%B").upper()
    elements = [
        Paragraph(campus_heading or DEFAULT_CAMPUS_HEADING, title_s),
        Paragraph(f"ATTENDANCE FOR THE MONTH OF {month_upper} {year}", sub_s),
    ]

    table_data = [
        [
            Paragraph("SL.NO", hdr_s),
            Paragraph("EMP ID", hdr_s),
            Paragraph("NAME OF THE STAFF", hdr_s),
            Paragraph("CASUAL LEAVES", hdr_s), "", "",
            Paragraph("LOP DAYS", hdr_s),
            Paragraph("REMARKS", hdr_s),
        ],
        [
            "", "", "",
            Paragraph("CREDIT", hdr_s),
            Paragraph("UTILISED", hdr_s),
            Paragraph("BALANCE", hdr_s),
            "", "",
        ],
        [Paragraph(f"<b>{department_heading or DEFAULT_DEPT_HEADING}</b>", hdr_s), "", "", "", "", "", "", ""],
    ]

    for idx, item in enumerate(rows, start=1):
        sl_val = item["sl_no"] if isinstance(item, dict) else item.sl_no
        eid_val = item["emp_id"] if isinstance(item, dict) else item.emp_id
        name_val = item["staff_name"] if isinstance(item, dict) else item.staff_name
        cred_val = item["cl_credit"] if isinstance(item, dict) else item.cl_credit
        util_val = item["cl_utilised"] if isinstance(item, dict) else item.cl_utilised
        bal_val = item["cl_balance"] if isinstance(item, dict) else item.cl_balance
        lop_val = Decimal(str(item["lop_days"] if isinstance(item, dict) else item.lop_days))
        rem_val = (item["remarks"] if isinstance(item, dict) else item.remarks) or ""

        table_data.append([
            Paragraph(str(sl_val or idx), cell_c),
            Paragraph(str(eid_val or "—"), cell_c),
            Paragraph(str(name_val), cell_l),
            Paragraph(_fmt_num(cred_val), cell_c),
            Paragraph(_fmt_num(util_val), cell_c),
            Paragraph(_fmt_num(bal_val), cell_c),
            Paragraph(_fmt_num(lop_val), lop_red if lop_val > 0 else cell_c),
            Paragraph(str(rem_val).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"), cell_l),
        ])

    col_widths = [42, 72, 185, 62, 62, 62, 68, 220]
    tbl = Table(table_data, colWidths=col_widths, repeatRows=2)
    tbl.setStyle(
        TableStyle(
            [
                ("SPAN", (0, 0), (0, 1)),
                ("SPAN", (1, 0), (1, 1)),
                ("SPAN", (2, 0), (2, 1)),
                ("SPAN", (3, 0), (5, 0)),
                ("SPAN", (6, 0), (6, 1)),
                ("SPAN", (7, 0), (7, 1)),
                ("SPAN", (0, 2), (7, 2)),
                ("BACKGROUND", (0, 0), (-1, 1), colors.HexColor("#E8EEF5")),
                ("BACKGROUND", (0, 2), (-1, 2), colors.HexColor("#F4F6F9")),
                ("GRID", (0, 0), (-1, -1), 0.6, colors.black),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    elements.append(tbl)
    doc.build(elements)
    buf.seek(0)
    resp = HttpResponse(buf.getvalue(), content_type="application/pdf")
    resp["Content-Disposition"] = f'attachment; filename="torii_monthly_hr_statement_{year}_{month:02d}.pdf"'
    return resp


def refresh_saved_monthly_statement_if_any(year: int, month: int = 1):
    """
    Automatically synchronize non-finalized Generated/Edited Monthly HR Statements
    from `month` onward in `year` whenever leave, credit, or LOP entries change.
    """
    stmts = MonthlyHRStatement.objects.filter(
        year=year, month__gte=month, is_finalized=False
    ).exclude(source="Uploaded")
    for stmt in stmts:
        fresh_rows = generate_statement_rows_from_db(stmt.year, stmt.month)
        by_emp_pk = {r["employee_pk"]: r for r in fresh_rows if r.get("employee_pk")}
        by_emp_id = {r["emp_id"]: r for r in fresh_rows if r.get("emp_id")}
        existing_emp_pks = set()
        for row_obj in stmt.rows.all():
            match = by_emp_pk.get(row_obj.employee_id) or by_emp_id.get(row_obj.emp_id)
            if match:
                existing_emp_pks.add(match["employee_pk"])
                row_obj.cl_credit = match["cl_credit"]
                row_obj.cl_utilised = match["cl_utilised"]
                row_obj.cl_balance = match["cl_balance"]
                row_obj.lop_days = match["lop_days"]
                row_obj.save(update_fields=["cl_credit", "cl_utilised", "cl_balance", "lop_days"])
        next_sl = (stmt.rows.count() or 0) + 1
        for fresh in fresh_rows:
            epk = fresh.get("employee_pk")
            if epk and epk not in existing_emp_pks:
                MonthlyHRStatementRow.objects.create(
                    statement=stmt,
                    sl_no=next_sl,
                    employee_id=epk,
                    emp_id=fresh["emp_id"],
                    staff_name=fresh["staff_name"],
                    department_group=fresh["department_group"],
                    cl_credit=fresh["cl_credit"],
                    cl_utilised=fresh["cl_utilised"],
                    cl_balance=fresh["cl_balance"],
                    lop_days=fresh["lop_days"],
                    remarks=fresh.get("remarks", ""),
                )
                next_sl += 1

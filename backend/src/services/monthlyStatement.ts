import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import * as XLSX from "xlsx";
import { getDb } from "../db/connection.js";
import { MONTH_NAMES, MONTH_SHORT_NAMES, fmtNum, nowIso, parseDec } from "../utils/format.js";
import { buildMonthlyAttendanceReport } from "./leaveEngine.js";

export const DEFAULT_CAMPUS_HEADING = "NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS";
export const DEFAULT_DEPT_HEADING = "TORII";

export interface StatementRowDto {
  sl_no: number;
  employee_pk: number | string | null;
  emp_id: string;
  staff_name: string;
  department_group: string;
  cl_credit: number;
  cl_utilised: number;
  cl_balance: number;
  lop_days: number;
  remarks: string;
  discrepancy_note: string;
}

export function generateStatementRowsFromDb(year: number, month: number): StatementRowDto[] {
  const reportRows = buildMonthlyAttendanceReport(year, month);
  return reportRows.map((r) => ({
    sl_no: r.sl_no,
    employee_pk: r.employee_pk,
    emp_id: r.employee_id,
    staff_name: r.employee_name,
    department_group: DEFAULT_DEPT_HEADING,
    cl_credit: Number((r.cl_opening + r.cl_credited).toFixed(2)),
    cl_utilised: r.cl_utilised,
    cl_balance: r.cl_balance,
    lop_days: r.lop_days,
    remarks: r.remarks || "",
    discrepancy_note: "",
  }));
}

function cellIdStr(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "number") {
    return Number.isInteger(val) ? String(val) : String(val).trim();
  }
  return String(val).trim();
}

export function parseMonthlyStatementBuffer(buffer: Buffer, filename: string, year: number, month: number) {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true, raw: false });
  const targetMonthName = MONTH_NAMES[month - 1].toUpperCase();
  const targetShort = MONTH_SHORT_NAMES[month - 1].toLowerCase();

  let sheetName = wb.SheetNames[0];
  for (const sname of wb.SheetNames) {
    const sl = sname.trim().toLowerCase();
    if (sl === targetMonthName.toLowerCase() || sl.startsWith(targetShort)) {
      sheetName = sname;
      break;
    }
  }
  const sheet = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<Array<unknown>>(sheet, { header: 1, raw: false, defval: "" });

  let campusHeading = DEFAULT_CAMPUS_HEADING;
  let titleHeading = "";
  const warnings: string[] = [];
  let headerRowIdx = -1;
  const colMap: Record<string, number> = {};

  for (let r = 0; r < Math.min(10, matrix.length); r++) {
    const vals = (matrix[r] || []).slice(0, 12).map((v) => String(v || "").trim());
    const joined = vals.filter(Boolean).join(" ");
    const upperJ = joined.toUpperCase();
    if (upperJ.includes("NAGARJUNA") || upperJ.includes("CAMPUS")) campusHeading = joined;
    if (upperJ.includes("ATTENDANCE FOR THE MONTH")) titleHeading = joined;

    for (let c = 0; c < vals.length; c++) {
      const h = vals[c].toUpperCase().replace(/\s+/g, " ");
      if (!h) continue;
      if (h.includes("SL") && h.includes("NO")) colMap.sl_no = c;
      else if (h === "EMP ID" || h === "EMP.ID" || h === "EMPLOYEE ID" || h === "ID") colMap.emp_id = c;
      else if (h.includes("NAME") && (h.includes("STAFF") || h.includes("EMPLOYEE"))) colMap.staff_name = c;
      else if (h === "CREDIT" || h === "CREDITED") colMap.cl_credit = c;
      else if (h === "UTILISED" || h === "UTILIZED" || h === "USED") colMap.cl_utilised = c;
      else if (h === "BALANCE" || h === "BAL") colMap.cl_balance = c;
      else if (h.includes("LOP")) colMap.lop_days = c;
      else if (h.includes("REMARK")) colMap.remarks = c;
    }
    if (colMap.staff_name !== undefined && (colMap.cl_credit !== undefined || colMap.cl_utilised !== undefined)) {
      headerRowIdx = r;
    }
  }

  if (titleHeading && !titleHeading.toUpperCase().includes(targetMonthName)) {
    warnings.push(`Uploaded sheet heading says '${titleHeading}', which differs from selected ${targetMonthName} ${year}.`);
  }

  if (headerRowIdx < 0) {
    headerRowIdx = 5;
  }
  const cSl = colMap.sl_no ?? 0;
  const cId = colMap.emp_id ?? 1;
  const cName = colMap.staff_name ?? 2;
  const cCred = colMap.cl_credit ?? 3;
  const cUtil = colMap.cl_utilised ?? 4;
  const cBal = colMap.cl_balance ?? 5;
  const cLop = colMap.lop_days ?? 6;
  const cRem = colMap.remarks ?? 7;

  const db = getDb();
  const emps = db.prepare("SELECT id, employee_id, full_name FROM hr_employee WHERE is_deleted = 0").all() as Array<{
    id: number;
    employee_id: string;
    full_name: string;
  }>;
  const byId = new Map<string, { id: number; employee_id: string; full_name: string }>();
  const byName = new Map<string, { id: number; employee_id: string; full_name: string }>();
  for (const e of emps) {
    byId.set(e.employee_id.trim().toLowerCase(), e);
    byId.set(e.employee_id.trim().replace(/^0+/, "").toLowerCase(), e);
    byName.set(e.full_name.trim().toLowerCase(), e);
  }

  let deptGroup = DEFAULT_DEPT_HEADING;
  const parsedRows: StatementRowDto[] = [];
  let idxSeq = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const nameRaw = String(row[cName] ?? "").trim();
    const idRaw = cellIdStr(row[cId]);
    const slRaw = String(row[cSl] ?? "").trim();

    if (!nameRaw && !idRaw && slRaw && slRaw.toUpperCase() === "TORII") {
      deptGroup = "TORII";
      continue;
    }
    if (!nameRaw && !idRaw) {
      if (slRaw && ["TORII", "CSE", "ECE", "MECH", "CIVIL", "MBA"].includes(slRaw.toUpperCase())) {
        deptGroup = slRaw;
      }
      continue;
    }
    if (nameRaw.toUpperCase().includes("SIGNATURE") || slRaw.toUpperCase().includes("SIGNATURE")) break;
    if (nameRaw.toUpperCase() === "NAME OF THE STAFF" || ["CREDIT", "UTILISED", "BALANCE"].includes(String(row[cCred] ?? "").trim().toUpperCase())) {
      continue;
    }

    idxSeq += 1;
    const slNo = /^\d+$/.test(slRaw) ? Number(slRaw) : idxSeq;
    const nameKey = nameRaw.toLowerCase();
    let empObj = (idRaw && (byId.get(idRaw.toLowerCase()) || byId.get(idRaw.replace(/^0+/, "").toLowerCase()))) || byName.get(nameKey);
    if (!empObj && nameKey) {
      const tokens = new Set(nameKey.split(/\s+/).filter((t) => t.length > 1));
      if (tokens.size > 0) {
        for (const [k, cand] of byName.entries()) {
          const cTokens = new Set(k.split(/\s+/).filter((t) => t.length > 1));
          if (tokens.size === cTokens.size && [...tokens].every((t) => cTokens.has(t))) {
            empObj = cand;
            break;
          }
        }
      }
    }

    let empId = idRaw;
    if (!empId) {
      if (empObj) empId = empObj.employee_id;
      else warnings.push(`Row ${r + 1}: Missing EMP ID for '${nameRaw}'.`);
    }

    const clCredit = parseDec(row[cCred]);
    const clUtilised = parseDec(row[cUtil]);
    const clBalance = String(row[cBal] ?? "").trim() !== "" ? parseDec(row[cBal]) : Number((clCredit - clUtilised).toFixed(2));
    const lopDays = parseDec(row[cLop]);
    const remarks = String(row[cRem] ?? "").trim();

    const discrepancies: string[] = [];
    if (Math.abs(clCredit - clUtilised - clBalance) > 0.01) {
      discrepancies.push(`CL math mismatch: ${clCredit} - ${clUtilised} != ${clBalance}`);
    }

    if (empObj) {
      const clSumRow = db
        .prepare(
          `SELECT COALESCE(SUM(number_of_days), 0) AS total FROM hr_leaveapplication
           WHERE employee_id = ? AND leave_type = 'CL' AND approval_status = 'Approved'
             AND CAST(substr(from_date,1,4) AS INTEGER) = ? AND CAST(substr(from_date,6,2) AS INTEGER) = ?`
        )
        .get(empObj.id, year, month) as { total: number };
      const dbCl = Number(clSumRow?.total || 0);
      const lopSumRow = db
        .prepare("SELECT COALESCE(SUM(days), 0) AS total FROM hr_loprecord WHERE employee_id = ? AND year = ? AND month = ?")
        .get(empObj.id, year, month) as { total: number };
      const dbLop = Number(lopSumRow?.total || 0);
      if (Math.abs(clUtilised - dbCl) > 0.01) discrepancies.push(`DB CL Utilised is ${fmtNum(dbCl)} vs uploaded ${fmtNum(clUtilised)}`);
      if (Math.abs(lopDays - dbLop) > 0.01) discrepancies.push(`DB LOP is ${fmtNum(dbLop)} vs uploaded ${fmtNum(lopDays)}`);
    } else {
      discrepancies.push("Employee not matched in Employee Master");
    }

    parsedRows.push({
      sl_no: slNo,
      employee_pk: empObj ? empObj.id : null,
      emp_id: empId,
      staff_name: nameRaw,
      department_group: deptGroup,
      cl_credit: clCredit,
      cl_utilised: clUtilised,
      cl_balance: clBalance,
      lop_days: lopDays,
      remarks,
      discrepancy_note: discrepancies.join("; "),
    });
  }

  return {
    sheet_name: sheetName,
    filename,
    campus_heading: campusHeading,
    department_heading: deptGroup,
    title_heading: titleHeading,
    warnings,
    rows: parsedRows,
  };
}

export function saveMonthlyStatement(
  year: number,
  month: number,
  rowsData: StatementRowDto[],
  source = "Generated",
  campusHeading = DEFAULT_CAMPUS_HEADING,
  departmentHeading = DEFAULT_DEPT_HEADING,
  isFinalized = false,
  actorId: number | null = null
) {
  const db = getDb();
  const now = nowIso();
  const existing = db.prepare("SELECT id FROM hr_monthlyhrstatement WHERE year = ? AND month = ?").get(year, month) as
    | { id: number }
    | undefined;

  let stmtId: number;
  const tx = db.transaction(() => {
    if (existing) {
      db.prepare(
        `UPDATE hr_monthlyhrstatement SET campus_heading = ?, department_heading = ?, source = ?, is_finalized = ?, updated_by_id = ?, updated_at = ? WHERE id = ?`
      ).run(campusHeading || DEFAULT_CAMPUS_HEADING, departmentHeading || DEFAULT_DEPT_HEADING, source, isFinalized ? 1 : 0, actorId, now, existing.id);
      stmtId = existing.id;
      db.prepare("DELETE FROM hr_monthlyhrstatementrow WHERE statement_id = ?").run(stmtId);
    } else {
      const res = db
        .prepare(
          `INSERT INTO hr_monthlyhrstatement (year, month, campus_heading, department_heading, source, is_finalized, updated_by_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(year, month, campusHeading || DEFAULT_CAMPUS_HEADING, departmentHeading || DEFAULT_DEPT_HEADING, source, isFinalized ? 1 : 0, actorId, now, now);
      stmtId = Number(res.lastInsertRowid);
    }

    const insertRow = db.prepare(
      `INSERT INTO hr_monthlyhrstatementrow (statement_id, sl_no, employee_id, emp_id, staff_name, department_group, cl_credit, cl_utilised, cl_balance, lop_days, remarks, discrepancy_note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const findByPk = db.prepare("SELECT id FROM hr_employee WHERE id = ?");
    const findByEmpId = db.prepare("SELECT id FROM hr_employee WHERE employee_id = ?");

    rowsData.forEach((r, idx) => {
      let empPk: number | null = null;
      if (r.employee_pk && findByPk.get(Number(r.employee_pk))) {
        empPk = Number(r.employee_pk);
      } else if (r.emp_id) {
        const hit = findByEmpId.get(String(r.emp_id).trim()) as { id: number } | undefined;
        if (hit) empPk = hit.id;
      }
      insertRow.run(
        stmtId,
        Number(r.sl_no || idx + 1),
        empPk,
        String(r.emp_id || "").trim(),
        String(r.staff_name || "").trim(),
        String(r.department_group || departmentHeading || DEFAULT_DEPT_HEADING),
        parseDec(r.cl_credit),
        parseDec(r.cl_utilised),
        parseDec(r.cl_balance),
        parseDec(r.lop_days),
        String(r.remarks || "").trim(),
        String(r.discrepancy_note || "").trim()
      );
    });
  });
  tx();
  return stmtId!;
}

export function refreshSavedMonthlyStatementIfAny(year: number, month = 1): void {
  const db = getDb();
  const stmts = db
    .prepare(
      `SELECT * FROM hr_monthlyhrstatement WHERE year = ? AND month >= ? AND is_finalized = 0 AND source != 'Uploaded'`
    )
    .all(year, month) as Array<Record<string, any>>;

  for (const stmt of stmts) {
    const freshRows = generateStatementRowsFromDb(stmt.year, stmt.month);
    const byEmpPk = new Map<number, StatementRowDto>();
    const byEmpId = new Map<string, StatementRowDto>();
    for (const r of freshRows) {
      if (r.employee_pk) byEmpPk.set(Number(r.employee_pk), r);
      if (r.emp_id) byEmpId.set(r.emp_id, r);
    }

    const existingRows = db
      .prepare("SELECT * FROM hr_monthlyhrstatementrow WHERE statement_id = ? ORDER BY sl_no, id")
      .all(stmt.id) as Array<Record<string, any>>;

    const matchedPks = new Set<number>();
    const updateStmt = db.prepare(
      `UPDATE hr_monthlyhrstatementrow SET cl_credit = ?, cl_utilised = ?, cl_balance = ?, lop_days = ? WHERE id = ?`
    );

    const tx = db.transaction(() => {
      for (const rowObj of existingRows) {
        const match = (rowObj.employee_id ? byEmpPk.get(rowObj.employee_id) : undefined) || byEmpId.get(rowObj.emp_id);
        if (match) {
          if (match.employee_pk) matchedPks.add(Number(match.employee_pk));
          updateStmt.run(match.cl_credit, match.cl_utilised, match.cl_balance, match.lop_days, rowObj.id);
        }
      }
      let nextSl = existingRows.length + 1;
      const insertStmt = db.prepare(
        `INSERT INTO hr_monthlyhrstatementrow (statement_id, sl_no, employee_id, emp_id, staff_name, department_group, cl_credit, cl_utilised, cl_balance, lop_days, remarks, discrepancy_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`
      );
      for (const fresh of freshRows) {
        const epk = fresh.employee_pk ? Number(fresh.employee_pk) : null;
        if (epk && !matchedPks.has(epk)) {
          insertStmt.run(
            stmt.id,
            nextSl,
            epk,
            fresh.emp_id,
            fresh.staff_name,
            fresh.department_group,
            fresh.cl_credit,
            fresh.cl_utilised,
            fresh.cl_balance,
            fresh.lop_days,
            fresh.remarks || ""
          );
          nextSl += 1;
        }
      }
    });
    tx();
  }
}

export async function exportMonthlyStatementExcelBuffer(
  rows: StatementRowDto[],
  year: number,
  month: number,
  campusHeading = DEFAULT_CAMPUS_HEADING,
  departmentHeading = DEFAULT_DEPT_HEADING
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const monthUpper = MONTH_NAMES[month - 1].toUpperCase();
  const monthShort = MONTH_SHORT_NAMES[month - 1];
  const ws = wb.addWorksheet(`${monthShort} ${year}`.slice(0, 31));

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: "FF000000" } },
    left: { style: "thin", color: { argb: "FF000000" } },
    bottom: { style: "thin", color: { argb: "FF000000" } },
    right: { style: "thin", color: { argb: "FF000000" } },
  };

  ws.mergeCells("A2:H2");
  ws.getCell("A2").value = campusHeading || DEFAULT_CAMPUS_HEADING;
  ws.getCell("A2").font = { name: "Calibri", size: 12, bold: true, color: { argb: "FF000000" } };
  ws.getCell("A2").alignment = { horizontal: "center", vertical: "middle" };

  ws.mergeCells("A3:H3");
  ws.getCell("A3").value = `ATTENDANCE FOR THE MONTH OF ${monthUpper} ${year}`;
  ws.getCell("A3").font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF000000" } };
  ws.getCell("A3").alignment = { horizontal: "center", vertical: "middle" };

  ws.mergeCells("A5:A6");
  ws.getCell("A5").value = "SL.NO";
  ws.mergeCells("B5:B6");
  ws.getCell("B5").value = "EMP ID";
  ws.mergeCells("C5:C6");
  ws.getCell("C5").value = "NAME OF THE STAFF";
  ws.mergeCells("D5:F5");
  ws.getCell("D5").value = "CASUAL LEAVES";
  ws.getCell("D6").value = "CREDIT";
  ws.getCell("E6").value = "UTILISED";
  ws.getCell("F6").value = "BALANCE";
  ws.mergeCells("G5:G6");
  ws.getCell("G5").value = "LOP DAYS";
  ws.mergeCells("H5:H6");
  ws.getCell("H5").value = "REMARKS";

  for (const r of [5, 6]) {
    for (let c = 1; c <= 8; c++) {
      const cell = ws.getCell(r, c);
      cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF000000" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF5" } };
      cell.border = thinBorder;
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    }
  }

  ws.mergeCells("A7:H7");
  ws.getCell("A7").value = departmentHeading || DEFAULT_DEPT_HEADING;
  ws.getCell("A7").font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF000000" } };
  ws.getCell("A7").alignment = { horizontal: "center", vertical: "middle" };
  for (let c = 1; c <= 8; c++) {
    const cell = ws.getCell(7, c);
    cell.border = thinBorder;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F6F9" } };
  }

  let curR = 8;
  rows.forEach((item, idx) => {
    const lopVal = Number(item.lop_days || 0);
    const vals = [
      item.sl_no || idx + 1,
      String(item.emp_id || ""),
      item.staff_name,
      Number(item.cl_credit || 0),
      Number(item.cl_utilised || 0),
      Number(item.cl_balance || 0),
      lopVal > 0 ? lopVal : 0,
      item.remarks || "",
    ];
    vals.forEach((val, i) => {
      const cell = ws.getCell(curR, i + 1);
      cell.value = val;
      if (i === 1) cell.numFmt = "@";
      cell.border = thinBorder;
      cell.font =
        i === 6 && lopVal > 0
          ? { name: "Calibri", size: 10, bold: true, color: { argb: "FFCC0000" } }
          : { name: "Calibri", size: 10, color: { argb: "FF000000" } };
      cell.alignment =
        i === 2 || i === 7 ? { horizontal: "left", vertical: "middle", wrapText: true } : { horizontal: "center", vertical: "middle" };
    });
    curR += 1;
  });

  const sigCell = ws.getCell(curR + 1, 8);
  sigCell.value = "Signature";
  sigCell.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF000000" } };
  sigCell.alignment = { horizontal: "center" };

  [8, 14, 30, 11, 11, 11, 12, 28].forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  const arrayBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuf);
}

export async function exportMonthlyStatementPdfBuffer(
  rows: StatementRowDto[],
  year: number,
  month: number,
  campusHeading = DEFAULT_CAMPUS_HEADING,
  departmentHeading = DEFAULT_DEPT_HEADING
): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ layout: "landscape", size: "A4", margin: 28 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    const monthUpper = MONTH_NAMES[month - 1].toUpperCase();
    doc.fillColor("#000000").font("Helvetica-Bold").fontSize(13).text(campusHeading || DEFAULT_CAMPUS_HEADING, { align: "center" });
    doc.fontSize(10.5).text(`ATTENDANCE FOR THE MONTH OF ${monthUpper} ${year}`, { align: "center" });
    doc.moveDown(0.7);

    const colWidths = [42, 72, 185, 62, 62, 62, 68, 225];
    const startX = 28;
    const totalW = colWidths.reduce((a, b) => a + b, 0);
    let y = doc.y;

    const drawHeader = () => {
      doc.rect(startX, y, totalW, 34).fillAndStroke("#E8EEF5", "#000000");
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#000000");
      // Vertical dividers
      let x = startX;
      for (let i = 0; i < colWidths.length; i++) {
        if (i === 4 || i === 5) {
          doc.moveTo(x, y + 17).lineTo(x, y + 34).stroke("#000000");
        } else if (i > 0) {
          doc.moveTo(x, y).lineTo(x, y + 34).stroke("#000000");
        }
        x += colWidths[i];
      }
      doc.moveTo(startX + colWidths[0] + colWidths[1] + colWidths[2], y + 17).lineTo(startX + colWidths[0] + colWidths[1] + colWidths[2] + 186, y + 17).stroke("#000000");

      doc.text("SL.NO", startX + 2, y + 12, { width: colWidths[0] - 4, align: "center" });
      doc.text("EMP ID", startX + colWidths[0] + 2, y + 12, { width: colWidths[1] - 4, align: "center" });
      doc.text("NAME OF THE STAFF", startX + colWidths[0] + colWidths[1] + 4, y + 12, { width: colWidths[2] - 8, align: "center" });
      const clX = startX + colWidths[0] + colWidths[1] + colWidths[2];
      doc.text("CASUAL LEAVES", clX, y + 4, { width: 186, align: "center" });
      doc.text("CREDIT", clX, y + 21, { width: 62, align: "center" });
      doc.text("UTILISED", clX + 62, y + 21, { width: 62, align: "center" });
      doc.text("BALANCE", clX + 124, y + 21, { width: 62, align: "center" });
      doc.text("LOP DAYS", clX + 186 + 2, y + 12, { width: colWidths[6] - 4, align: "center" });
      doc.text("REMARKS", clX + 186 + colWidths[6] + 4, y + 12, { width: colWidths[7] - 8, align: "center" });
      y += 34;

      doc.rect(startX, y, totalW, 20).fillAndStroke("#F4F6F9", "#000000");
      doc.fillColor("#000000").font("Helvetica-Bold").fontSize(9).text(departmentHeading || DEFAULT_DEPT_HEADING, startX, y + 5, {
        width: totalW,
        align: "center",
      });
      y += 20;
    };

    drawHeader();

    rows.forEach((item, idx) => {
      const rowH = 22;
      if (y + rowH > 550) {
        doc.addPage();
        y = 28;
        drawHeader();
      }
      doc.rect(startX, y, totalW, rowH).stroke("#000000");
      const lopVal = Number(item.lop_days || 0);
      const cells = [
        String(item.sl_no || idx + 1),
        String(item.emp_id || "—"),
        String(item.staff_name || ""),
        fmtNum(item.cl_credit),
        fmtNum(item.cl_utilised),
        fmtNum(item.cl_balance),
        fmtNum(lopVal),
        String(item.remarks || ""),
      ];
      let x = startX;
      cells.forEach((txt, i) => {
        if (i > 0) doc.moveTo(x, y).lineTo(x, y + rowH).stroke("#000000");
        if (i === 6 && lopVal > 0) doc.fillColor("#CC0000").font("Helvetica-Bold");
        else doc.fillColor("#000000").font("Helvetica");
        doc.fontSize(8.5).text(txt, x + 4, y + 6, {
          width: colWidths[i] - 8,
          align: i === 2 || i === 7 ? "left" : "center",
          ellipsis: true,
        });
        x += colWidths[i];
      });
      y += rowH;
    });

    doc.moveDown(1.5);
    doc.fillColor("#000000").font("Helvetica-Bold").fontSize(10).text("Signature", startX + totalW - 140, y + 18, {
      width: 140,
      align: "center",
    });
    doc.end();
  });
}

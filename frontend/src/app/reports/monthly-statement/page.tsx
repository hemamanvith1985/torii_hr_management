"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { ReportsTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { MONTHS, fmtDate, fmtNum } from "@/lib/format";

export default function MonthlyHRStatementPage() {
  const { user, refreshAuth } = useAuth();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [data, setData] = useState<any>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [editMode, setEditMode] = useState(false);
  const [isFinalized, setIsFinalized] = useState(false);
  const [needsOverwrite, setNeedsOverwrite] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [uploadWarnings, setUploadWarnings] = useState<string[]>([]);
  const [sourceLabel, setSourceLabel] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger" | "warning"; text: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/reports/monthly-statement?year=${year}&month=${month}`);
    setData(res);
    setRows(res.rows || []);
    setIsFinalized(Boolean(res.saved_stmt?.is_finalized));
    setSourceLabel(res.source_label || "");
    setNeedsOverwrite(Boolean(res.saved_stmt));
    setConfirmOverwrite(false);
  }, [year, month]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const handleGenerate = async () => {
    setMsg(null);
    try {
      await apiFetch("/api/reports/monthly-statement/generate", {
        method: "POST",
        body: JSON.stringify({ year, month }),
      });
      setMsg({ type: "success", text: `Generated Monthly HR Statement for ${MONTHS[month - 1]} ${year}.` });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to generate statement." });
    }
  };

  const handleUploadExcel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setMsg(null);
    const fd = new FormData();
    fd.append("year", String(year));
    fd.append("month", String(month));
    fd.append("statement_file", file);
    try {
      const parsed = await apiFetch("/api/reports/monthly-statement/upload", { method: "POST", body: fd });
      setRows(parsed.rows || []);
      setUploadWarnings(parsed.warnings || []);
      setSourceLabel("Uploaded from Excel (Preview — click Save Report to persist)");
      setEditMode(true);
      setUploadModalOpen(false);
      setMsg({ type: "success", text: `Read ${parsed.rows?.length || 0} row(s) from '${parsed.sheet_name}'. Review and Save Report.` });
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Upload failed." });
    }
  };

  const handleSave = async () => {
    setMsg(null);
    try {
      await apiFetch("/api/reports/monthly-statement/save", {
        method: "POST",
        body: JSON.stringify({
          year,
          month,
          rows,
          source: sourceLabel.includes("Uploaded") ? "Uploaded" : "Edited",
          campus_heading: data?.campus_heading,
          department_heading: data?.department_heading,
          is_finalized: isFinalized,
          confirm_overwrite: !data?.saved_stmt || confirmOverwrite,
        }),
      });
      setEditMode(false);
      setUploadWarnings([]);
      setMsg({ type: "success", text: "Monthly HR Statement saved permanently to local database." });
      await load();
    } catch (err: any) {
      if (err?.data?.needs_overwrite_confirm) {
        setNeedsOverwrite(true);
        setMsg({ type: "warning", text: err.message });
      } else {
        setMsg({ type: "danger", text: err?.message || "Save failed." });
      }
    }
  };

  const handleDeleteStmt = async () => {
    setConfirmDel(false);
    if (!data?.saved_stmt?.id) return;
    try {
      await apiFetch(`/api/reports/monthly-statement/${data.saved_stmt.id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Saved Monthly HR Statement moved to Recycle Bin." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  const updateRowField = (idx: number, field: string, value: string) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  };

  return (
    <AppShell pageTitle={`Monthly HR Statement — ${MONTHS[month - 1].toUpperCase()} ${year}`}>
      <ReportsTabs active="statement" />
      <div className="card no-print">
        <div className="card-header">
          <h2 className="card-title">Monthly HR Statement Controls</h2>
          <div className="action-group">
            <ModuleExcelTools
              moduleKey="monthly_reports"
              templateHref="/api/import-export/module/monthly_reports/template"
              excelHref={`/api/reports/monthly-statement?year=${year}&month=${month}&export=excel`}
              pdfHref={`/api/reports/monthly-statement?year=${year}&month=${month}&export=pdf`}
              onUploadExcel={() => setUploadModalOpen(true)}
            />
          </div>
        </div>

        <div className="grid-2">
          <div className="filter-bar" style={{ marginBottom: 0 }}>
            <div className="field" style={{ maxWidth: 165 }}>
              <label>Select Month</label>
              <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </div>
            <div className="field" style={{ maxWidth: 110 }}>
              <label>Select Year</label>
              <input type="number" value={year} min={2020} max={2035} onChange={(e) => setYear(Number(e.target.value) || year)} />
            </div>
            {user?.is_admin && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditMode((v) => !v)}>
                {editMode ? "Done Editing" : "Edit Report"}
              </button>
            )}
          </div>

          {user?.is_admin && (
            <div style={{ display: "flex", gap: 8, alignItems: "flex-end", justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-success btn-sm" onClick={() => void handleGenerate()}>
                <Plus size={13} /> Generate Report from HR Records
              </button>
              {data?.saved_stmt && (
                <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmDel(true)}>
                  <Trash2 size={13} /> Delete Saved Statement
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {msg && <div className={`alert alert-${msg.type} no-print`}>{msg.text}</div>}

      {uploadWarnings.length > 0 && (
        <div className="alert alert-warning no-print">
          <strong>Upload Validation Warnings:</strong>
          <ul style={{ margin: "4px 0 0 18px" }}>
            {uploadWarnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </div>
      )}

      <div className="card statement-card">
        <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 8 }}>
            <span className="badge badge-blue">Status: {sourceLabel}</span>
            {data?.saved_stmt && (
              <span className={`badge ${data.saved_stmt.is_finalized ? "badge-green" : "badge-amber"}`}>
                {data.saved_stmt.is_finalized ? "Finalized" : "Saved Draft"}
              </span>
            )}
          </div>
          {user?.is_admin && (
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ fontSize: 12.5, display: "flex", alignItems: "center", gap: 4 }}>
                <input type="checkbox" checked={isFinalized} onChange={(e) => setIsFinalized(e.target.checked)} /> Mark Finalized
              </label>
              {needsOverwrite && (
                <label style={{ fontSize: 12.5, display: "flex", alignItems: "center", gap: 4, color: "var(--danger)", fontWeight: 700 }}>
                  <input type="checkbox" checked={confirmOverwrite} onChange={(e) => setConfirmOverwrite(e.target.checked)} /> Confirm Overwrite Saved Month
                </label>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleSave()}>Save Report</button>
            </div>
          )}
        </div>

        <div className="statement-sheet">
          <div className="statement-title">{data?.campus_heading || "NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS"}</div>
          <div className="statement-subtitle">ATTENDANCE FOR THE MONTH OF {MONTHS[month - 1].toUpperCase()} {year}</div>

          <div className="table-responsive">
            <table className="statement-table">
              <thead>
                <tr>
                  <th rowSpan={2} style={{ width: 62 }}>SL.NO</th>
                  <th rowSpan={2} style={{ width: 105 }}>EMP ID</th>
                  <th rowSpan={2}>NAME OF THE STAFF</th>
                  <th colSpan={3}>CASUAL LEAVES</th>
                  <th rowSpan={2} style={{ width: 95 }}>LOP DAYS</th>
                  <th rowSpan={2} style={{ width: 220 }}>REMARKS</th>
                </tr>
                <tr>
                  <th style={{ width: 85 }}>CREDIT</th>
                  <th style={{ width: 85 }}>UTILISED</th>
                  <th style={{ width: 85 }}>BALANCE</th>
                </tr>
                <tr className="statement-dept-row">
                  <th colSpan={8}>{data?.department_heading || "TORII"}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => (
                  <tr key={idx}>
                    <td className="center">{r.sl_no || idx + 1}</td>
                    <td className="center"><strong>{r.emp_id || "—"}</strong></td>
                    <td><strong>{r.staff_name}</strong></td>
                    <td className="center">
                      {editMode ? (
                        <input type="number" step="0.5" value={r.cl_credit} onChange={(e) => updateRowField(idx, "cl_credit", e.target.value)} style={{ width: 65, textAlign: "center" }} />
                      ) : fmtNum(r.cl_credit)}
                    </td>
                    <td className="center">
                      {editMode ? (
                        <input type="number" step="0.5" value={r.cl_utilised} onChange={(e) => updateRowField(idx, "cl_utilised", e.target.value)} style={{ width: 65, textAlign: "center" }} />
                      ) : fmtNum(r.cl_utilised)}
                    </td>
                    <td className="center">
                      {editMode ? (
                        <input type="number" step="0.5" value={r.cl_balance} onChange={(e) => updateRowField(idx, "cl_balance", e.target.value)} style={{ width: 65, textAlign: "center" }} />
                      ) : <strong>{fmtNum(r.cl_balance)}</strong>}
                    </td>
                    <td className={`center${Number(r.lop_days) > 0 ? " lop-red-cell" : ""}`}>
                      {editMode ? (
                        <input type="number" step="0.5" value={r.lop_days} onChange={(e) => updateRowField(idx, "lop_days", e.target.value)} style={{ width: 65, textAlign: "center" }} />
                      ) : fmtNum(r.lop_days)}
                    </td>
                    <td>
                      {editMode ? (
                        <input type="text" value={r.remarks || ""} onChange={(e) => updateRowField(idx, "remarks", e.target.value)} />
                      ) : (
                        <>
                          {r.remarks || ""}
                          {r.discrepancy_note && <div className="discrepancy-note no-print">Note: {r.discrepancy_note}</div>}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={8} className="center">No staff rows for this month yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div style={{ textAlign: "right", fontWeight: 700, marginTop: 24, paddingRight: 32 }}>Signature</div>
        </div>
        <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
          <a href={`/api/reports/monthly-statement?year=${year}&month=${month}&export=excel`} className="btn btn-primary btn-sm">Download Excel</a>
          <a href={`/api/reports/monthly-statement?year=${year}&month=${month}&export=pdf`} className="btn btn-navy btn-sm">Download PDF</a>
        </div>
      </div>

      {(data?.saved_history || []).length > 0 && (
        <div className="card no-print">
          <div className="card-header"><h2 className="card-title">Saved Monthly Statements History</h2></div>
          <div className="table-responsive">
            <table>
              <thead><tr><th>Month / Year</th><th>Source</th><th>Status</th><th>Last Updated</th><th>Action</th></tr></thead>
              <tbody>
                {data.saved_history.map((s: any) => (
                  <tr key={s.id}>
                    <td><strong>{MONTHS[s.month - 1]} {s.year}</strong></td>
                    <td>{s.source}</td>
                    <td><span className={`badge ${s.is_finalized ? "badge-green" : "badge-amber"}`}>{s.is_finalized ? "Finalized" : "Draft"}</span></td>
                    <td>{fmtDate(s.updated_at)}</td>
                    <td>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => { setYear(s.year); setMonth(s.month); }}>
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && <ModuleRecycleBin items={data.deleted_items} moduleTitle="Monthly HR Statements" onChanged={() => void load()} />}

      <ConfirmActionModal
        open={confirmDel}
        title="Delete Saved Monthly HR Statement"
        message={`Move the saved Monthly HR Statement for ${MONTHS[month - 1]} ${year} to Recycle Bin?`}
        onConfirm={() => void handleDeleteStmt()}
        onCancel={() => setConfirmDel(false)}
      />

      {uploadModalOpen && (
        <div className="torii-modal-backdrop" onClick={() => setUploadModalOpen(false)}>
          <div className="torii-modal" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">Upload Monthly Excel Statement ({MONTHS[month - 1]} {year})</h3>
              <button type="button" className="torii-modal-close" onClick={() => setUploadModalOpen(false)}>&times;</button>
            </div>
            <form onSubmit={handleUploadExcel}>
              <p style={{ fontSize: 13, color: "var(--muted-text)", marginTop: 0 }}>
                Select a <code>.xlsx</code> or <code>.xls</code> Monthly HR Statement file to preview discrepancies, edit remarks, and save.
              </p>
              <div className="form-group" style={{ marginBottom: 14 }}>
                <input type="file" accept=".xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] || null)} required />
              </div>
              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setUploadModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Upload Excel</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}

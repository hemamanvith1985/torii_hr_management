"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { UploadCloud } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { SettingsTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

const MODULE_TO_SHEET_TYPE: Record<string, string> = {
  employees: "employee_master",
  daily_attendance: "daily_attendance",
  leave: "date_wise_leave",
  comp_off: "comp_off",
  lop: "lop",
  resigned: "resigned_employees",
  salary: "salary",
  monthly_reports: "monthly_summary",
  annual_reports: "date_wise_leave",
};

export default function ImportExportPage() {
  const { user } = useAuth();
  const [defaultYear, setDefaultYear] = useState(new Date().getFullYear());
  const [forcedType, setForcedType] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [staged, setStaged] = useState<any>(null);
  const [sheetTypes, setSheetTypes] = useState<Record<string, string>>({});
  const [sheetMappings, setSheetMappings] = useState<Record<string, Record<string, string>>>({});
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [batches, setBatches] = useState<any[]>([]);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadBatches = async () => {
    const res = await apiFetch("/api/import-export/batches");
    setBatches(res.batches || []);
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const mod = new URLSearchParams(window.location.search).get("module") || "";
      if (MODULE_TO_SHEET_TYPE[mod]) {
        setForcedType(MODULE_TO_SHEET_TYPE[mod]);
      }
    }
  }, []);

  useEffect(() => {
    if (user?.is_admin) void loadBatches();
  }, [user]);

  if (user && !user.is_admin) {
    return <AppShell pageTitle="Restricted"><div className="alert alert-danger">Import / Export is restricted to HR Administrators.</div></AppShell>;
  }

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setError("");
    setResult(null);
    setBusy(true);
    const fd = new FormData();
    fd.append("excel_file", file);
    fd.append("default_year", String(defaultYear));
    if (forcedType) fd.append("forced_type", forcedType);
    try {
      const meta = await apiFetch("/api/import-export/analyze", { method: "POST", body: fd });
      setStaged(meta);
      const tMap: Record<string, string> = {};
      const mMap: Record<string, Record<string, string>> = {};
      meta.sheets.forEach((s: any) => {
        tMap[s.sheet_name] = s.detected_type;
        mMap[s.sheet_name] = s.mapping || {};
      });
      setSheetTypes(tMap);
      setSheetMappings(mMap);
    } catch (err: any) {
      setError(err?.message || "Failed to read Excel file.");
    } finally {
      setBusy(false);
    }
  };

  const handleChangeSheetType = async (sheetName: string, newType: string) => {
    setSheetTypes((prev) => ({ ...prev, [sheetName]: newType }));
    if (!staged) return;
    try {
      const res = await apiFetch("/api/import-export/reanalyze-sheet", {
        method: "POST",
        body: JSON.stringify({
          stage_id: staged.stage_id,
          sheet_name: sheetName,
          import_type: newType,
        }),
      });
      if (res?.sheet) {
        setStaged((prev: any) => ({
          ...prev,
          sheets: prev.sheets.map((s: any) => (s.sheet_name === sheetName ? res.sheet : s)),
        }));
        setSheetMappings((prev) => ({
          ...prev,
          [sheetName]: res.sheet.mapping || {},
        }));
      }
    } catch (err: any) {
      setError(err?.message || "Failed to re-detect sheet columns.");
    }
  };

  const handleExecute = async () => {
    if (!staged) return;
    setBusy(true);
    setError("");
    try {
      const sheets = staged.sheets.map((s: any) => ({
        sheet_name: s.sheet_name,
        import_type: sheetTypes[s.sheet_name] || s.detected_type,
        mapping: sheetMappings[s.sheet_name] || s.mapping,
      }));
      const res = await apiFetch("/api/import-export/execute", {
        method: "POST",
        body: JSON.stringify({ stage_id: staged.stage_id, sheets, overwrite_existing: overwriteExisting }),
      });
      setResult(res);
      setStaged(null);
      await loadBatches();
    } catch (err: any) {
      setError(err?.message || "Import failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell pageTitle="Excel Import & Export">
      <SettingsTabs active="import" />
      {error && <div className="alert alert-danger">{error}</div>}
      {result && (
        <div className={`alert ${result.rows_imported > 0 ? "alert-success" : "alert-warning"}`}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div>
              <strong>Import Complete:</strong> {result.rows_imported} row(s) imported
              {(result.rows_added > 0 || result.rows_updated > 0) ? ` (${result.rows_added || 0} added, ${result.rows_updated || 0} updated)` : ""}, {result.rows_skipped} row(s) skipped.
            </div>
            <Link href="/employees" className="btn btn-outline btn-sm">
              Open Employee Directory
            </Link>
          </div>
          {(result.warnings || []).length > 0 && (
            <ul style={{ margin: "6px 0 0 18px" }}>
              {result.warnings.slice(0, 10).map((w: string, i: number) => <li key={i}>{w}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <div className="card-header"><h2 className="card-title">Step 1: Upload Multi-Sheet HR Excel Workbook (.xlsx / .xls)</h2></div>
        <form onSubmit={handleAnalyze}>
          <div
            className={`dropzone${dragOver ? " drag-over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files?.[0]) setFile(e.dataTransfer.files[0]);
            }}
          >
            <UploadCloud size={28} style={{ marginBottom: 6, color: "var(--accent)" }} />
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Drag &amp; Drop Excel Workbook Here</div>
            <div style={{ fontSize: 12.5, color: "var(--muted-text)", marginBottom: 12 }}>
              Preserves leading zeros on Employee IDs, validates conflicting sheet headings, detects duplicates &amp; previews before saving.
            </div>
            <div style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap", justifyContent: "center" }}>
              <input type="file" accept=".xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] || null)} required />
              <label style={{ fontSize: 12.5 }}>Import Mode:</label>
              <select value={forcedType} onChange={(e) => setForcedType(e.target.value)} style={{ width: 210 }}>
                <option value="">Auto-Detect Each Sheet</option>
                <option value="employee_master">Employee Master Info</option>
                <option value="daily_attendance">Daily Attendance</option>
                <option value="date_wise_leave">Date-Wise Leave Entries</option>
                <option value="comp_off">Comp Off Details</option>
                <option value="lop">LOP Records</option>
                <option value="resigned_employees">Resigned Employees</option>
                <option value="salary">Salary Details</option>
              </select>
              <label style={{ fontSize: 12.5 }}>Default Year:</label>
              <input type="number" value={defaultYear} min={2020} max={2035} onChange={(e) => setDefaultYear(Number(e.target.value) || defaultYear)} style={{ width: 90 }} />
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? "Analyzing..." : "Preview Workbook"}
              </button>
            </div>
          </div>
        </form>
      </div>

      {staged && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Step 2: Preview &amp; Column Mapping — {staged.original_name}</h2>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 6 }}>
                <input type="checkbox" checked={overwriteExisting} onChange={(e) => setOverwriteExisting(e.target.checked)} />
                Confirm Overwrite Existing Matches
              </label>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleExecute()} disabled={busy}>
                {busy ? "Importing..." : "Confirm & Import Selected Sheets"}
              </button>
            </div>
          </div>

          {staged.sheets.map((s: any) => (
            <div key={s.sheet_name} className="inner-panel" style={{ marginBottom: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
                <div>
                  <strong>Sheet: {s.sheet_name}</strong> ({s.row_count} rows)
                </div>
                <select
                  value={sheetTypes[s.sheet_name] || s.detected_type}
                  onChange={(e) => void handleChangeSheetType(s.sheet_name, e.target.value)}
                  style={{ width: 280 }}
                >
                  {(staged.sheet_type_choices || []).map((c: any) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              {s.warnings?.length > 0 && (
                <div className="alert alert-warning" style={{ marginBottom: 8 }}>
                  {s.warnings.map((w: string, i: number) => <div key={i}>{w}</div>)}
                </div>
              )}
              {s.headers?.length > 0 && (
                <div className="table-responsive">
                  <table>
                    <thead>
                      <tr>
                        {s.headers.map((h: string, i: number) => (
                          <th key={i} style={{ minWidth: 135 }}>
                            <div style={{ marginBottom: 4 }}>{h || `Col ${i + 1}`}</div>
                            {(s.field_options || []).length > 0 && (
                              <select
                                value={(sheetMappings[s.sheet_name] || s.mapping)?.[String(i)] || ""}
                                onChange={(e) =>
                                  setSheetMappings({
                                    ...sheetMappings,
                                    [s.sheet_name]: {
                                      ...(sheetMappings[s.sheet_name] || s.mapping),
                                      [String(i)]: e.target.value,
                                    },
                                  })
                                }
                                style={{ width: "100%", fontSize: 11.5, padding: "3px 6px" }}
                              >
                                {(s.field_options || []).map((opt: any) => (
                                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                              </select>
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(s.preview_rows || []).map((r: string[], ri: number) => (
                        <tr key={ri}>{r.map((val, ci) => <td key={ci}>{val}</td>)}</tr>
                      ))}
                      {(!s.preview_rows || s.preview_rows.length === 0) && (
                        <tr><td colSpan={s.headers.length}>No data rows detected below the header row.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="card-header"><h2 className="card-title">Recent Import History</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Filename</th><th>Imported</th><th>Skipped</th><th>Warnings</th><th>Date</th></tr></thead>
            <tbody>
              {batches.map((b: any) => (
                <tr key={b.id}>
                  <td><strong>{b.filename}</strong></td>
                  <td><span className="badge badge-green">{b.rows_imported}</span></td>
                  <td>{b.rows_skipped}</td>
                  <td>{b.warnings_count}</td>
                  <td>{fmtDate(b.created_at)}</td>
                </tr>
              ))}
              {batches.length === 0 && <tr><td colSpan={5}>No imports recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}

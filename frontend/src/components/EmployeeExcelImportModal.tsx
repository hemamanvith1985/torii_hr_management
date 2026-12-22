"use client";

import React, { useState } from "react";
import { UploadCloud } from "lucide-react";
import { apiFetch } from "@/lib/api";

export function EmployeeExcelImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (result: any) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [staged, setStaged] = useState<any>(null);
  const [sheetMappings, setSheetMappings] = useState<Record<string, Record<string, string>>>({});
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  const analyzeFile = async (selectedFile: File) => {
    setFile(selectedFile);
    setError("");
    setStaged(null);
    setBusy(true);
    const fd = new FormData();
    fd.append("excel_file", selectedFile);
    fd.append("default_year", String(new Date().getFullYear()));
    fd.append("forced_type", "employee_master");
    try {
      const meta = await apiFetch("/api/import-export/analyze", { method: "POST", body: fd });
      setStaged(meta);
      const mMap: Record<string, Record<string, string>> = {};
      (meta.sheets || []).forEach((s: any) => {
        mMap[s.sheet_name] = s.mapping || {};
      });
      setSheetMappings(mMap);
    } catch (err: any) {
      setError(err?.message || "Failed to read Excel file.");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!staged) return;
    setBusy(true);
    setError("");
    try {
      const sheets = (staged.sheets || []).map((s: any) => ({
        sheet_name: s.sheet_name,
        import_type: "employee_master",
        mapping: sheetMappings[s.sheet_name] || s.mapping,
      }));
      const res = await apiFetch("/api/import-export/execute", {
        method: "POST",
        body: JSON.stringify({
          stage_id: staged.stage_id,
          sheets,
          overwrite_existing: overwriteExisting,
        }),
      });
      setStaged(null);
      setFile(null);
      setOverwriteExisting(false);
      onImported(res);
    } catch (err: any) {
      setError(err?.message || "Employee import failed.");
    } finally {
      setBusy(false);
    }
  };

  const resetAndClose = () => {
    if (busy) return;
    setError("");
    setStaged(null);
    setFile(null);
    setOverwriteExisting(false);
    onClose();
  };

  return (
    <div className="torii-modal-backdrop" role="dialog" aria-modal="true" onClick={resetAndClose}>
      <div className="torii-modal" style={{ maxWidth: 920, width: "95vw", maxHeight: "90vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div className="torii-modal-header">
          <h3 className="torii-modal-title">Upload Employee Details (.xlsx / .xls)</h3>
          <button type="button" className="torii-modal-close" onClick={resetAndClose} aria-label="Close">
            &times;
          </button>
        </div>

        {error && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{error}</div>}

        <div
          className={`dropzone${dragOver ? " drag-over" : ""}`}
          style={{ marginBottom: 14 }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) void analyzeFile(dropped);
          }}
        >
          <UploadCloud size={26} style={{ marginBottom: 6, color: "var(--accent)" }} />
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            {file ? `Selected: ${file.name}` : "Drag & Drop Employee Excel File Here"}
          </div>
          <div style={{ fontSize: 12.5, color: "var(--muted-text)", marginBottom: 10 }}>
            Upload your employee spreadsheet or the downloaded template. Leading zeros on Employee IDs are preserved automatically.
          </div>
          <div style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap", justifyContent: "center" }}>
            <input
              type="file"
              accept=".xlsx,.xls"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void analyzeFile(f);
              }}
            />
            <a href="/api/import-export/module/employees/template" className="btn btn-outline btn-sm">
              Download Template
            </a>
          </div>
        </div>

        {busy && !staged && (
          <div style={{ textAlign: "center", padding: "12px 0", fontSize: 13.5 }}>Reading Excel sheets and auto-mapping columns...</div>
        )}

        {staged && (
          <div>
            {(staged.sheets || []).map((s: any) => (
              <div key={s.sheet_name} className="inner-panel" style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
                  <strong>Sheet: {s.sheet_name} ({s.row_count} row{s.row_count === 1 ? "" : "s"})</strong>
                  <span className="badge badge-blue">Mapped as Employee Master</span>
                </div>
                {s.warnings?.length > 0 && (
                  <div className="alert alert-warning" style={{ marginBottom: 8, fontSize: 12.5 }}>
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
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(s.preview_rows || []).map((r: string[], ri: number) => (
                          <tr key={ri}>{r.map((val, ci) => <td key={ci}>{val || "—"}</td>)}</tr>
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

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, marginBottom: 12, cursor: "pointer" }}>
              <input type="checkbox" checked={overwriteExisting} onChange={(e) => setOverwriteExisting(e.target.checked)} />
              <span>Update / overwrite existing employees (and restore if in Recycle Bin) when Employee ID matches</span>
            </label>
          </div>
        )}

        <div className="torii-modal-footer">
          <button type="button" className="btn btn-outline btn-sm" onClick={resetAndClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleImport()} disabled={!staged || busy}>
            {busy ? "Importing..." : "Confirm & Import Employees"}
          </button>
        </div>
      </div>
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ReportsTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtNum } from "@/lib/format";

export default function AnnualReportPage() {
  const { user, refreshAuth } = useAuth();
  const [year, setYear] = useState(new Date().getFullYear());
  const [department, setDepartment] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<any>(null);
  const [clearTarget, setClearTarget] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ year: String(year) });
    if (department) params.set("department", department);
    if (q) params.set("q", q);
    setData(await apiFetch(`/api/reports/annual?${params.toString()}`));
  }, [year, department, q]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const handleClearYear = async () => {
    if (!clearTarget) return;
    const target = clearTarget;
    setClearTarget(null);
    try {
      await apiFetch(`/api/leaves/employee/${target.employee_pk}/clear`, {
        method: "POST",
        body: JSON.stringify({ year, next: "annual" }),
      });
      setMsg({ type: "success", text: `Moved ${year} leave summary for ${target.employee_name} to Recycle Bin.` });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to clear annual leave." });
    }
  };

  return (
    <AppShell pageTitle={`Annual Leave Summary — ${year}`}>
      <ReportsTabs active="annual" />
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field" style={{ maxWidth: 110 }}>
          <label>Year</label>
          <input type="number" value={year} min={2020} max={2035} onChange={(e) => setYear(Number(e.target.value) || year)} />
        </div>
        <div className="field">
          <label>Search Employee</label>
          <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID..." />
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">12-Month Consolidated Leave Summary ({year})</h2>
          <ModuleExcelTools
            moduleKey="annual_reports"
            exportQuery={`year=${year}&department=${encodeURIComponent(department)}&q=${encodeURIComponent(q)}`}
          />
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Emp ID</th><th>Employee Name</th><th>Department</th>
                <th>CL Credited</th><th>CL Utilised</th><th>CL Bal</th>
                <th>EL Credited</th><th>EL Utilised</th><th>EL Bal</th>
                <th>Comp Off Earned</th><th>Comp Off Utilised</th><th>Comp Off Bal</th>
                <th>PL</th><th>RH</th><th>LOP</th><th>Overall</th>
                {user?.is_admin && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {(data?.rows || []).map((r: any) => (
                <tr key={r.employee_pk}>
                  <td><strong>{r.employee_id}</strong></td>
                  <td>{r.employee_name}</td>
                  <td>{r.department || "—"}</td>
                  <td>{fmtNum(r.total_cl_credited)}</td>
                  <td>{fmtNum(r.total_cl_utilised)}</td>
                  <td><strong>{fmtNum(r.cl_balance)}</strong></td>
                  <td>{fmtNum(r.total_el_credited)}</td>
                  <td>{fmtNum(r.total_el_utilised)}</td>
                  <td>{fmtNum(r.el_balance)}</td>
                  <td>{fmtNum(r.total_comp_off_earned)}</td>
                  <td>{fmtNum(r.total_comp_off_utilised)}</td>
                  <td>{fmtNum(r.comp_off_balance)}</td>
                  <td>{fmtNum(r.total_pl)}</td>
                  <td>{fmtNum(r.total_rh)}</td>
                  <td style={{ color: Number(r.total_lop) > 0 ? "var(--lop-red)" : undefined }}>{fmtNum(r.total_lop)}</td>
                  <td><strong>{fmtNum(r.overall_leave_days)}</strong></td>
                  {user?.is_admin && (
                    <td>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => setClearTarget(r)}>
                        <Trash2 size={13} /> Clear Year
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
          <a href={`/api/import-export/module/annual_reports/export?year=${year}&q=${encodeURIComponent(q)}&fmt=excel`} className="btn btn-primary btn-sm">Download Excel</a>
          <a href={`/api/import-export/module/annual_reports/export?year=${year}&q=${encodeURIComponent(q)}&fmt=pdf`} className="btn btn-navy btn-sm">Download PDF</a>
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(clearTarget)}
        title={`Clear ${year} Leave Bundle`}
        message={`Move ${year} leave records for ${clearTarget?.employee_name} to Recycle Bin?`}
        onConfirm={() => void handleClearYear()}
        onCancel={() => setClearTarget(null)}
      />
    </AppShell>
  );
}

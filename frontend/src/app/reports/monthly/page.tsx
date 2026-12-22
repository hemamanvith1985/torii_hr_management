"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ReportsTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { MONTHS, fmtNum } from "@/lib/format";

export default function MonthlyReportPage() {
  const { user } = useAuth();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [department, setDepartment] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ year: String(year), month: String(month) });
    if (department) params.set("department", department);
    if (q) params.set("q", q);
    setData(await apiFetch(`/api/reports/monthly?${params.toString()}`));
  }, [year, month, department, q]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  return (
    <AppShell pageTitle={`Monthly Attendance — ${MONTHS[month - 1]} ${year}`}>
      <ReportsTabs active="monthly" />
      <div className="filter-bar">
        <div className="field" style={{ maxWidth: 160 }}>
          <label>Month</label>
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </div>
        <div className="field" style={{ maxWidth: 110 }}>
          <label>Year</label>
          <input type="number" value={year} min={2020} max={2035} onChange={(e) => setYear(Number(e.target.value) || year)} />
        </div>
        <div className="field">
          <label>Search Employee</label>
          <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID..." />
        </div>
        <div className="action-group" style={{ marginLeft: "auto" }}>
          <ModuleExcelTools
            moduleKey="monthly_reports"
            exportQuery={`year=${year}&month=${month}&q=${encodeURIComponent(q)}`}
          />
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">{MONTHS[month - 1]} {year} Attendance &amp; Leave Summary</h2></div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Sl.No</th><th>Emp ID</th><th>Employee Name</th>
                <th>CL Credited</th><th>CL Utilised</th><th>CL Balance</th>
                <th>Comp Off Earned</th><th>Comp Off Utilised</th><th>Comp Off Bal</th>
                <th>EL Credited</th><th>EL Utilised</th><th>EL Balance</th>
                <th>PL</th><th>RH</th><th>LOP Days</th><th>Total Leave</th><th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {(data?.rows || []).map((r: any) => (
                <tr key={r.employee_pk}>
                  <td>{r.sl_no}</td>
                  <td><strong>{r.employee_id}</strong></td>
                  <td>{r.employee_name}</td>
                  <td>{fmtNum(r.cl_credited)}</td>
                  <td>{fmtNum(r.cl_utilised)}</td>
                  <td><strong>{fmtNum(r.cl_balance)}</strong></td>
                  <td>{fmtNum(r.comp_off_earned)}</td>
                  <td>{fmtNum(r.comp_off_utilised)}</td>
                  <td>{fmtNum(r.comp_off_balance)}</td>
                  <td>{fmtNum(r.el_credited)}</td>
                  <td>{fmtNum(r.el_utilised)}</td>
                  <td>{fmtNum(r.el_balance)}</td>
                  <td>{fmtNum(r.pl_taken)}</td>
                  <td>{fmtNum(r.rh_taken)}</td>
                  <td style={{ color: Number(r.lop_days) > 0 ? "var(--lop-red)" : undefined, fontWeight: Number(r.lop_days) > 0 ? 700 : 400 }}>
                    {fmtNum(r.lop_days)}
                  </td>
                  <td><strong>{fmtNum(r.total_leave_days)}</strong></td>
                  <td>{r.remarks || "—"}</td>
                </tr>
              ))}
              {(data?.rows || []).length === 0 && <tr><td colSpan={17}>No records for selected month.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
          <a href={`/api/import-export/module/monthly_reports/export?year=${year}&month=${month}&q=${encodeURIComponent(q)}&fmt=excel`} className="btn btn-primary btn-sm">Download Excel</a>
          <a href={`/api/import-export/module/monthly_reports/export?year=${year}&month=${month}&q=${encodeURIComponent(q)}&fmt=pdf`} className="btn btn-navy btn-sm">Download PDF</a>
        </div>
      </div>
    </AppShell>
  );
}

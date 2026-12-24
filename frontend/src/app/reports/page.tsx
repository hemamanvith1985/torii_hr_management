"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ReportsTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { MONTHS } from "@/lib/format";

export default function ReportsHubPage() {
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [reportKey, setReportKey] = useState("daily_attendance");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [month, setMonth] = useState("");
  const [department, setDepartment] = useState("");
  const [empName, setEmpName] = useState("");
  const [empId, setEmpId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const queryParams = () => {
    const p = new URLSearchParams({ report: reportKey, year });
    if (month) p.set("month", month);
    if (department) p.set("department", department);
    if (empName) p.set("employee_name", empName);
    if (empId) p.set("employee_id", empId);
    if (fromDate) p.set("from_date", fromDate);
    if (toDate) p.set("to_date", toDate);
    return p.toString();
  };

  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    setError("");
    apiFetch(`/api/reports/hub?${queryParams()}`)
      .then(setData)
      .catch((err) => setError(err?.message || "Failed to load report."));
  }, [user, reportKey, year, month, department, empName, empId, fromDate, toDate]);

  return (
    <AppShell pageTitle="Reports & Downloads">
      <ReportsTabs active="hub" />
      {error && <div className="alert alert-danger">{error}</div>}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Report Generator &amp; Exports</h2>
          <ModuleExcelTools
            moduleKey={reportKey}
            hideImport
            excelHref={`/api/reports/hub?${queryParams()}&fmt=excel`}
            pdfHref={`/api/reports/hub?${queryParams()}&fmt=pdf`}
          />
        </div>

        <div className="filter-bar" style={{ marginBottom: 0 }}>
          <div className="field">
            <label>Report Type</label>
            <select value={reportKey} onChange={(e) => setReportKey(e.target.value)}>
              {(data?.catalog || []).map((c: any) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field" style={{ maxWidth: 100 }}><label>Year</label><input type="number" value={year} onChange={(e) => setYear(e.target.value)} /></div>
          <div className="field" style={{ maxWidth: 150 }}>
            <label>Month</label>
            <select value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="">All Months</option>
              {MONTHS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
            </select>
          </div>
          <div className="field"><label>Search Employee</label><input value={empName} onChange={(e) => setEmpName(e.target.value)} placeholder="Employee Name..." /></div>
          <div className="field" style={{ maxWidth: 145 }}><label>From Date</label><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></div>
          <div className="field" style={{ maxWidth: 145 }}><label>To Date</label><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} /></div>
        </div>
      </div>

      {data?.preview && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{data.preview.title}</h2>
            <span className="badge badge-blue">{data.preview.rows.length} rows</span>
          </div>
          <div className="table-responsive">
            <table>
              <thead><tr>{data.preview.headers.map((h: string) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {data.preview.rows.map((r: string[], i: number) => (
                  <tr key={i}>{r.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
                ))}
                {data.preview.rows.length === 0 && <tr><td colSpan={data.preview.headers.length}>No matching records found.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
            <a href={`/api/reports/hub?${queryParams()}&fmt=excel`} className="btn btn-primary btn-sm">Download Excel</a>
            <a href={`/api/reports/hub?${queryParams()}&fmt=pdf`} className="btn btn-navy btn-sm">Download PDF</a>
          </div>
        </div>
      )}
    </AppShell>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtNum, todayIsoClient } from "@/lib/format";

export default function SalaryPage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [q, setQ] = useState("");
  const [form, setForm] = useState({ employee_pk: "", monthly_salary: "", annual_ctc: "", effective_date: todayIsoClient(), remarks: "" });
  const [delSal, setDelSal] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    setData(await apiFetch(`/api/hr-admin/salary${q ? `?q=${encodeURIComponent(q)}` : ""}`));
  }, [q]);

  useEffect(() => { if (user?.is_admin) void load(); }, [user, load]);

  if (user && !user.is_admin) {
    return (
      <AppShell pageTitle="Restricted">
        <div className="alert alert-danger">Salary Details are restricted to HR Administrators only.</div>
      </AppShell>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/hr-admin/salary", { method: "POST", body: JSON.stringify(form) });
      setMsg({ type: "success", text: "Salary details & revision history saved." });
      setForm({ employee_pk: "", monthly_salary: "", annual_ctc: "", effective_date: todayIsoClient(), remarks: "" });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save salary." });
    }
  };

  const handleDelete = async () => {
    const id = delSal.id;
    setDelSal(null);
    try {
      await apiFetch(`/api/hr-admin/salary/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Salary entry moved to Recycle Bin." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle="Salary Details (Admin Restricted)">
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field"><label>Search Employee</label><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID..." /></div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Add / Revise Employee Salary</h2></div>
        <form onSubmit={handleSave}>
          <div className="form-grid">
            <div className="form-group">
              <label>Employee *</label>
              <select value={form.employee_pk} onChange={(e) => setForm({ ...form, employee_pk: e.target.value })} required>
                <option value="">Select Employee...</option>
                {(data?.employees || []).map((e: any) => <option key={e.id} value={e.id}>{e.employee_id} - {e.full_name}</option>)}
              </select>
            </div>
            <div className="form-group"><label>Monthly Salary *</label><input type="number" step="0.01" value={form.monthly_salary} onChange={(e) => setForm({ ...form, monthly_salary: e.target.value })} required /></div>
            <div className="form-group"><label>Annual CTC</label><input type="number" step="0.01" value={form.annual_ctc} onChange={(e) => setForm({ ...form, annual_ctc: e.target.value })} placeholder="Auto = 12 x Monthly if blank" /></div>
            <div className="form-group"><label>Effective Date</label><input type="date" value={form.effective_date} onChange={(e) => setForm({ ...form, effective_date: e.target.value })} required /></div>
            <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Remarks</label><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
          </div>
          <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }}>Save / Revise Salary</button>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Employee Compensation Records</h2>
          <ModuleExcelTools moduleKey="salary" exportQuery={q ? `q=${encodeURIComponent(q)}` : ""} />
        </div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Emp ID</th><th>Name</th><th>Designation</th><th>Monthly Salary</th><th>Annual CTC</th><th>Effective</th><th>Monthly LOP</th><th>Remarks</th><th>Actions</th></tr></thead>
            <tbody>
              {(data?.salary_records || []).map((s: any) => (
                <tr key={s.id}>
                  <td><strong>{s.emp_code}</strong></td>
                  <td>{s.employee_name}</td>
                  <td>{s.designation || "—"}</td>
                  <td>{Number(s.monthly_salary).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
                  <td>{Number(s.annual_ctc).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
                  <td>{fmtDate(s.effective_date)}</td>
                  <td style={{ color: Number(s.monthly_lop_days) > 0 ? "var(--lop-red)" : undefined }}>{fmtNum(s.monthly_lop_days)}</td>
                  <td>{s.remarks || "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div className="action-group">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setForm({ employee_pk: String(s.employee_id), monthly_salary: String(s.monthly_salary), annual_ctc: String(s.annual_ctc), effective_date: s.effective_date, remarks: s.remarks || "" })}
                      >
                        <Pencil size={13} /> Revise
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => setDelSal(s)}><Trash2 size={13} /> Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {(data?.revisions || []).length > 0 && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Salary Revision History</h2></div>
          <div className="table-responsive">
            <table>
              <thead><tr><th>Employee</th><th>Previous Monthly</th><th>New Monthly</th><th>Effective Date</th><th>Remarks</th></tr></thead>
              <tbody>
                {data.revisions.map((rev: any) => (
                  <tr key={rev.id}>
                    <td>{rev.emp_code} - {rev.employee_name}</td>
                    <td>{Number(rev.previous_monthly_salary).toLocaleString("en-IN")}</td>
                    <td><strong>{Number(rev.new_monthly_salary).toLocaleString("en-IN")}</strong></td>
                    <td>{fmtDate(rev.effective_date)}</td>
                    <td>{rev.remarks || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && <ModuleRecycleBin items={data.deleted_items} moduleTitle="Salary Details" onChanged={() => void load()} />}
      <ConfirmActionModal open={Boolean(delSal)} title="Delete Salary Record" message={`Move salary details for '${delSal?.employee_name}' to Recycle Bin?`} onConfirm={() => void handleDelete()} onCancel={() => setDelSal(null)} />
    </AppShell>
  );
}

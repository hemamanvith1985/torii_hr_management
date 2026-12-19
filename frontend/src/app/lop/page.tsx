"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { apiFetch } from "@/lib/api";
import { MONTHS, fmtDate, fmtNum, todayIsoClient } from "@/lib/format";

export default function LOPManagementPage() {
  const { user, refreshAuth } = useAuth();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState("");
  const [empFilter, setEmpFilter] = useState("");
  const [data, setData] = useState<any>(null);
  const [form, setForm] = useState({ employee_pk: "", date: todayIsoClient(), days: "1", reason: "", remarks: "" });
  const [editRec, setEditRec] = useState<any>(null);
  const [delRec, setDelRec] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ year: String(year) });
    if (month) params.set("month", month);
    if (empFilter) params.set("employee", empFilter);
    setData(await apiFetch(`/api/time-off/lop?${params.toString()}`));
  }, [year, month, empFilter]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/time-off/lop", { method: "POST", body: JSON.stringify(form) });
      setMsg({ type: "success", text: "LOP entry recorded and statement synced." });
      setForm({ employee_pk: "", date: todayIsoClient(), days: "1", reason: "", remarks: "" });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save LOP." });
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/time-off/lop/${editRec.id}`, { method: "PUT", body: JSON.stringify(editRec) });
      setEditRec(null);
      setMsg({ type: "success", text: "LOP entry updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Update failed." });
    }
  };

  const handleDelete = async () => {
    const id = delRec.id;
    setDelRec(null);
    try {
      await apiFetch(`/api/time-off/lop/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "LOP entry moved to Recycle Bin." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle={`Loss of Pay (LOP) — ${year}`}>
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field" style={{ maxWidth: 110 }}>
          <label>Year</label>
          <input type="number" value={year} min={2020} max={2035} onChange={(e) => setYear(Number(e.target.value) || currentYear)} />
        </div>
        <div className="field" style={{ maxWidth: 160 }}>
          <label>Month</label>
          <select value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">All Months</option>
            {MONTHS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Search Employee</label>
          <input type="text" value={empFilter} onChange={(e) => setEmpFilter(e.target.value)} placeholder="Name or ID..." />
        </div>
      </div>

      {user?.is_admin && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Record LOP Entry (Full Day or Half Day)</h2></div>
          <form onSubmit={handleAdd}>
            <div className="form-grid">
              <div className="form-group">
                <label>Employee *</label>
                <select value={form.employee_pk} onChange={(e) => setForm({ ...form, employee_pk: e.target.value })} required>
                  <option value="">Select Employee...</option>
                  {(data?.employees || []).map((e: any) => <option key={e.id} value={e.id}>{e.employee_id} - {e.full_name}</option>)}
                </select>
              </div>
              <div className="form-group"><label>Date *</label><input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></div>
              <div className="form-group">
                <label>LOP Days</label>
                <select value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })}>
                  <option value="1">1 Day (Full Day)</option>
                  <option value="0.5">0.5 Day (Half Day)</option>
                </select>
              </div>
              <div className="form-group"><label>Reason</label><input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></div>
              <div className="form-group"><label>Remarks</label><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }}>Save LOP Entry</button>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Payroll LOP Summary</h2>
          <ModuleExcelTools moduleKey="lop" exportQuery={`year=${year}&month=${month}&employee=${encodeURIComponent(empFilter)}`} />
        </div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Emp ID</th><th>Employee Name</th><th>Period LOP Days</th><th>Overall LOP Days</th></tr></thead>
            <tbody>
              {(data?.summary_rows || []).map((s: any) => (
                <tr key={s.employee_pk}>
                  <td><strong>{s.employee_id}</strong></td>
                  <td>{s.full_name}</td>
                  <td><strong style={{ color: "var(--lop-red)" }}>{fmtNum(s.monthly_total)}</strong></td>
                  <td>{fmtNum(s.overall_total)}</td>
                </tr>
              ))}
              {(data?.summary_rows || []).length === 0 && <tr><td colSpan={4}>No LOP records for this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">LOP Entries</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Date</th><th>Employee</th><th>Days</th><th>Source</th><th>Reason</th><th>Remarks</th>{user?.is_admin && <th>Actions</th>}</tr></thead>
            <tbody>
              {(data?.records || []).map((r: any) => (
                <tr key={r.id}>
                  <td>{fmtDate(r.date)}</td>
                  <td><strong>{r.employee_name}</strong> ({r.emp_code})</td>
                  <td><strong style={{ color: "var(--lop-red)" }}>{fmtNum(r.days)}</strong></td>
                  <td><span className="badge">{r.source}</span></td>
                  <td>{r.reason || "—"}</td>
                  <td>{r.remarks || "—"}</td>
                  {user?.is_admin && (
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div className="action-group">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditRec({ ...r })}><Pencil size={13} /> Edit</button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => setDelRec(r)}><Trash2 size={13} /> Delete</button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {data && <ModuleRecycleBin items={data.deleted_items} moduleTitle="LOP Records" onChanged={() => void load()} />}

      {editRec && (
        <div className="torii-modal-backdrop" onClick={() => setEditRec(null)}>
          <div className="torii-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">Edit LOP — {editRec.employee_name}</h3>
              <button type="button" className="torii-modal-close" onClick={() => setEditRec(null)}>&times;</button>
            </div>
            <form onSubmit={handleEditSave}>
              <div className="form-grid">
                <div className="form-group"><label>Date</label><input type="date" value={editRec.date} onChange={(e) => setEditRec({ ...editRec, date: e.target.value })} /></div>
                <div className="form-group"><label>Days</label><input type="number" step="0.5" value={editRec.days} onChange={(e) => setEditRec({ ...editRec, days: e.target.value })} /></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Reason</label><input value={editRec.reason || ""} onChange={(e) => setEditRec({ ...editRec, reason: e.target.value })} /></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Remarks</label><input value={editRec.remarks || ""} onChange={(e) => setEditRec({ ...editRec, remarks: e.target.value })} /></div>
              </div>
              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditRec(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal open={Boolean(delRec)} title="Delete LOP Entry" message={`Move LOP entry for '${delRec?.employee_name}' to Recycle Bin?`} onConfirm={() => void handleDelete()} onCancel={() => setDelRec(null)} />
    </AppShell>
  );
}

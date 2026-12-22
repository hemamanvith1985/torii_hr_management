"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { LeaveTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtNum, todayIsoClient } from "@/lib/format";

export default function CompOffPage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [empFilter, setEmpFilter] = useState("");
  const [form, setForm] = useState({
    employee_pk: "",
    worked_date: todayIsoClient(),
    holiday_type: "Sunday / Weekly Off",
    purpose_of_work: "",
    comp_off_earned: "1",
    availed_date: "",
    comp_off_utilised: "0",
    expiry_date: "",
    approval_status: "Approved",
    remarks: "",
  });
  const [editRec, setEditRec] = useState<any>(null);
  const [delRec, setDelRec] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const q = empFilter ? `?employee=${encodeURIComponent(empFilter)}` : "";
    setData(await apiFetch(`/api/time-off/comp-off${q}`));
  }, [empFilter]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch("/api/time-off/comp-off", { method: "POST", body: JSON.stringify(form) });
      setMsg({ type: "success", text: "Comp Off record saved." });
      setForm({ employee_pk: "", worked_date: todayIsoClient(), holiday_type: "Sunday / Weekly Off", purpose_of_work: "", comp_off_earned: "1", availed_date: "", comp_off_utilised: "0", expiry_date: "", approval_status: "Approved", remarks: "" });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save Comp Off." });
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/time-off/comp-off/${editRec.id}`, { method: "PUT", body: JSON.stringify(editRec) });
      setEditRec(null);
      setMsg({ type: "success", text: "Comp Off record updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Update failed." });
    }
  };

  const handleDelete = async () => {
    const id = delRec.id;
    setDelRec(null);
    try {
      await apiFetch(`/api/time-off/comp-off/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Comp Off entry moved to Recycle Bin." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  const expiryDefaultNote = data?.comp_off_expiry_days ? `Auto: +${data.comp_off_expiry_days} days if blank` : "Optional";

  return (
    <AppShell pageTitle="Leave Management — Comp Off">
      <LeaveTabs active="comp_off" />
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field">
          <label>Search Employee</label>
          <input type="text" value={empFilter} onChange={(e) => setEmpFilter(e.target.value)} placeholder="Name or ID..." />
        </div>
      </div>

      {user?.is_admin && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Add Comp Off Entry (0.5 or 1 Day)</h2></div>
          <form onSubmit={handleAdd}>
            <div className="form-grid">
              <div className="form-group">
                <label>Employee Name *</label>
                <select value={form.employee_pk} onChange={(e) => setForm({ ...form, employee_pk: e.target.value })} required>
                  <option value="">Select Employee...</option>
                  {(data?.employees || []).map((e: any) => <option key={e.id} value={e.id}>{e.employee_id} - {e.full_name}</option>)}
                </select>
              </div>
              <div className="form-group"><label>Worked Date *</label><input type="date" value={form.worked_date} onChange={(e) => setForm({ ...form, worked_date: e.target.value })} required /></div>
              <div className="form-group">
                <label>Holiday Type</label>
                <select value={form.holiday_type} onChange={(e) => setForm({ ...form, holiday_type: e.target.value })}>
                  <option value="Sunday / Weekly Off">Sunday / Weekly Off</option>
                  <option value="Public Holiday">Public Holiday</option>
                  <option value="Company Holiday">Company Holiday</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className="form-group">
                <label>Purpose of Work</label>
                <input
                  list="purposeSuggestions"
                  value={form.purpose_of_work}
                  onChange={(e) => setForm({ ...form, purpose_of_work: e.target.value })}
                  placeholder="e.g. Student Training, Examination Duty..."
                />
                <datalist id="purposeSuggestions">
                  <option value="Student Training" />
                  <option value="Examination Duty" />
                  <option value="Official Meeting" />
                  <option value="Workshop" />
                  <option value="Official Event" />
                  <option value="Office Administration" />
                  <option value="Project Work" />
                </datalist>
              </div>
              <div className="form-group">
                <label>Comp Off Earned</label>
                <select value={form.comp_off_earned} onChange={(e) => setForm({ ...form, comp_off_earned: e.target.value })}>
                  <option value="1">1 Day</option>
                  <option value="0.5">0.5 Day</option>
                  <option value="0">0 Days</option>
                </select>
              </div>
              <div className="form-group"><label>Expiry Date</label><input type="date" value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} title={expiryDefaultNote} /></div>
              <div className="form-group"><label>Availed Date</label><input type="date" value={form.availed_date} onChange={(e) => setForm({ ...form, availed_date: e.target.value })} /></div>
              <div className="form-group">
                <label>Comp Off Utilised</label>
                <select value={form.comp_off_utilised} onChange={(e) => setForm({ ...form, comp_off_utilised: e.target.value })}>
                  <option value="0">0 Days</option>
                  <option value="0.5">0.5 Day</option>
                  <option value="1">1 Day</option>
                </select>
              </div>
              <div className="form-group">
                <label>Approval Status</label>
                <select value={form.approval_status} onChange={(e) => setForm({ ...form, approval_status: e.target.value })}>
                  <option value="Approved">Approved</option>
                  <option value="Pending">Pending</option>
                  <option value="Rejected">Rejected</option>
                </select>
              </div>
              <div className="form-group"><label>Remarks</label><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder={expiryDefaultNote} /></div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }}>Save Comp Off</button>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Employee Comp Off Balances</h2>
          <ModuleExcelTools moduleKey="comp_off" exportQuery={empFilter ? `employee=${encodeURIComponent(empFilter)}` : ""} />
        </div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Emp ID</th><th>Employee Name</th><th>Earned</th><th>Utilised</th><th>Expired</th><th>Available Balance</th></tr></thead>
            <tbody>
              {(data?.summaries || []).map((s: any) => (
                <tr key={s.employee_pk}>
                  <td><strong>{s.employee_id}</strong></td>
                  <td>{s.full_name}</td>
                  <td>{fmtNum(s.earned)}</td>
                  <td>{fmtNum(s.utilised)}</td>
                  <td>{fmtNum(s.expired)}</td>
                  <td><span className="badge badge-green">{fmtNum(s.balance)}</span></td>
                </tr>
              ))}
              {(data?.summaries || []).length === 0 && <tr><td colSpan={6}>No Comp Off balances recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Comp Off Transaction History</h2></div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Employee</th><th>Worked Date</th><th>Holiday Type</th><th>Purpose of Work</th>
                <th>Earned</th><th>Utilised</th><th>Expiry</th><th>Status</th><th>Remarks</th>
                {user?.is_admin && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {(data?.records || []).map((r: any) => (
                <tr key={r.id}>
                  <td><strong>{r.employee_name}</strong> ({r.emp_code})</td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(r.worked_date)} ({r.worked_day})</td>
                  <td>{r.holiday_type || "—"}</td>
                  <td>{r.purpose_of_work || "—"}</td>
                  <td>{fmtNum(r.comp_off_earned)}</td>
                  <td>{fmtNum(r.comp_off_utilised)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(r.expiry_date)}</td>
                  <td>
                    <span className={`badge ${r.computed_status === "Expired" ? "badge-red" : r.computed_status === "Utilised" ? "badge-blue" : "badge-green"}`}>
                      {r.computed_status || r.approval_status}
                    </span>
                  </td>
                  <td>{r.remarks || "—"}</td>
                  {user?.is_admin && (
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div className="action-group">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditRec({ ...r, correction_reason: "" })}><Pencil size={13} /> Edit</button>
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

      {editRec && (
        <div className="torii-modal-backdrop" onClick={() => setEditRec(null)}>
          <div className="torii-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">Edit Comp Off — {editRec.employee_name}</h3>
              <button type="button" className="torii-modal-close" onClick={() => setEditRec(null)}>&times;</button>
            </div>
            <form onSubmit={handleEditSave}>
              <div className="form-grid">
                <div className="form-group"><label>Earned</label><input type="number" step="0.5" value={editRec.comp_off_earned} onChange={(e) => setEditRec({ ...editRec, comp_off_earned: e.target.value })} /></div>
                <div className="form-group"><label>Utilised</label><input type="number" step="0.5" value={editRec.comp_off_utilised} onChange={(e) => setEditRec({ ...editRec, comp_off_utilised: e.target.value })} /></div>
                <div className="form-group"><label>Availed Date</label><input type="date" value={editRec.availed_date || ""} onChange={(e) => setEditRec({ ...editRec, availed_date: e.target.value })} /></div>
                <div className="form-group"><label>Expiry Date</label><input type="date" value={editRec.expiry_date || ""} onChange={(e) => setEditRec({ ...editRec, expiry_date: e.target.value })} /></div>
                <div className="form-group"><label>Purpose of Work</label><input value={editRec.purpose_of_work || ""} onChange={(e) => setEditRec({ ...editRec, purpose_of_work: e.target.value })} /></div>
                <div className="form-group">
                  <label>Approval Status</label>
                  <select value={editRec.approval_status} onChange={(e) => setEditRec({ ...editRec, approval_status: e.target.value })}>
                    <option value="Approved">Approved</option><option value="Pending">Pending</option><option value="Rejected">Rejected</option>
                  </select>
                </div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Remarks</label><input value={editRec.remarks || ""} onChange={(e) => setEditRec({ ...editRec, remarks: e.target.value })} /></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Reason for Correction</label><input value={editRec.correction_reason || ""} onChange={(e) => setEditRec({ ...editRec, correction_reason: e.target.value })} placeholder="Reason for update" /></div>
              </div>
              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditRec(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal open={Boolean(delRec)} title="Delete Comp Off" message={`Move Comp Off entry for '${delRec?.employee_name}' to Recycle Bin?`} onConfirm={() => void handleDelete()} onCancel={() => setDelRec(null)} />
    </AppShell>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function ResignedPage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [q, setQ] = useState("");
  const [form, setForm] = useState({
    employee_pk: "", resignation_date: "", last_working_date: "", notice_period_served: "",
    reason_for_resignation: "", handover_status: "Pending", assets_returned: "Pending",
    experience_letter_status: "Pending", relieving_letter_status: "Pending", fnf_settlement_status: "Pending", remarks: "",
  });
  const [editRec, setEditRec] = useState<any>(null);
  const [delRec, setDelRec] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    setData(await apiFetch(`/api/hr-admin/resigned${q ? `?q=${encodeURIComponent(q)}` : ""}`));
  }, [q]);

  useEffect(() => { if (user) void load(); }, [user, load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/hr-admin/resigned", { method: "POST", body: JSON.stringify(form) });
      setMsg({ type: "success", text: "Resigned employee moved with all historical records preserved." });
      setForm({ employee_pk: "", resignation_date: "", last_working_date: "", notice_period_served: "", reason_for_resignation: "", handover_status: "Pending", assets_returned: "Pending", experience_letter_status: "Pending", relieving_letter_status: "Pending", fnf_settlement_status: "Pending", remarks: "" });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save." });
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/hr-admin/resigned/${editRec.id}`, { method: "PUT", body: JSON.stringify(editRec) });
      setEditRec(null);
      setMsg({ type: "success", text: "Resigned employee record updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Update failed." });
    }
  };

  const handleDelete = async () => {
    const id = delRec.id;
    setDelRec(null);
    try {
      await apiFetch(`/api/hr-admin/resigned/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Resigned record moved to Recycle Bin and status reverted to Active." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle="Resigned Employees">
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field"><label>Search Employee</label><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID..." /></div>
      </div>

      {user?.is_admin && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Mark / Update Resigned Employee</h2></div>
          <form onSubmit={handleSave}>
            <div className="form-grid">
              <div className="form-group">
                <label>Employee *</label>
                <select value={form.employee_pk} onChange={(e) => setForm({ ...form, employee_pk: e.target.value })} required>
                  <option value="">Select Employee...</option>
                  {(data?.employees || []).map((e: any) => <option key={e.id} value={e.id}>{e.employee_id} - {e.full_name}</option>)}
                </select>
              </div>
              <div className="form-group"><label>Resignation Date</label><input type="date" value={form.resignation_date} onChange={(e) => setForm({ ...form, resignation_date: e.target.value })} /></div>
              <div className="form-group"><label>Last Working Date</label><input type="date" value={form.last_working_date} onChange={(e) => setForm({ ...form, last_working_date: e.target.value })} /></div>
              <div className="form-group"><label>Notice Period Served</label><input value={form.notice_period_served} onChange={(e) => setForm({ ...form, notice_period_served: e.target.value })} /></div>
              <div className="form-group"><label>Handover</label><select value={form.handover_status} onChange={(e) => setForm({ ...form, handover_status: e.target.value })}><option>Pending</option><option>In Progress</option><option>Completed</option><option>Not Applicable</option></select></div>
              <div className="form-group"><label>Assets Returned</label><select value={form.assets_returned} onChange={(e) => setForm({ ...form, assets_returned: e.target.value })}><option>Pending</option><option>Yes</option><option>No</option><option>Partial</option><option>Not Applicable</option></select></div>
              <div className="form-group"><label>Experience Letter</label><select value={form.experience_letter_status} onChange={(e) => setForm({ ...form, experience_letter_status: e.target.value })}><option>Pending</option><option>Issued</option><option>Not Applicable</option></select></div>
              <div className="form-group"><label>Relieving Letter</label><select value={form.relieving_letter_status} onChange={(e) => setForm({ ...form, relieving_letter_status: e.target.value })}><option>Pending</option><option>Issued</option><option>Not Applicable</option></select></div>
              <div className="form-group"><label>F&amp;F Settlement</label><select value={form.fnf_settlement_status} onChange={(e) => setForm({ ...form, fnf_settlement_status: e.target.value })}><option>Pending</option><option>In Progress</option><option>Completed</option><option>On Hold</option></select></div>
              <div className="form-group"><label>Remarks</label><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }}>Save Resignation Record</button>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Resigned Employees Exit Tracker</h2>
          <ModuleExcelTools moduleKey="resigned" exportQuery={q ? `q=${encodeURIComponent(q)}` : ""} />
        </div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Emp ID</th><th>Name</th><th>Dept / Desig</th><th>DOJ</th><th>LWD</th><th>Duration</th><th>Handover</th><th>F&amp;F</th><th>Remarks</th>{user?.is_admin && <th>Actions</th>}</tr></thead>
            <tbody>
              {(data?.resigned_records || []).map((r: any) => (
                <tr key={r.id}>
                  <td><strong>{r.emp_code}</strong></td>
                  <td>{r.employee_name}</td>
                  <td>{r.department || "—"} / {r.designation || "—"}</td>
                  <td>{fmtDate(r.date_of_joining)}</td>
                  <td>{fmtDate(r.last_working_date)}</td>
                  <td>{r.total_employment_duration}</td>
                  <td><span className="badge">{r.handover_status}</span></td>
                  <td><span className="badge">{r.fnf_settlement_status}</span></td>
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

      {data && <ModuleRecycleBin items={data.deleted_items} moduleTitle="Resigned Records" onChanged={() => void load()} />}

      {editRec && (
        <div className="torii-modal-backdrop" onClick={() => setEditRec(null)}>
          <div className="torii-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header"><h3 className="torii-modal-title">Edit Exit Checklist — {editRec.employee_name}</h3><button type="button" className="torii-modal-close" onClick={() => setEditRec(null)}>&times;</button></div>
            <form onSubmit={handleEditSave}>
              <div className="form-grid">
                <div className="form-group"><label>Last Working Date</label><input type="date" value={editRec.last_working_date || ""} onChange={(e) => setEditRec({ ...editRec, last_working_date: e.target.value })} /></div>
                <div className="form-group"><label>Handover</label><select value={editRec.handover_status} onChange={(e) => setEditRec({ ...editRec, handover_status: e.target.value })}><option>Pending</option><option>In Progress</option><option>Completed</option><option>Not Applicable</option></select></div>
                <div className="form-group"><label>Experience Letter</label><select value={editRec.experience_letter_status} onChange={(e) => setEditRec({ ...editRec, experience_letter_status: e.target.value })}><option>Pending</option><option>Issued</option><option>Not Applicable</option></select></div>
                <div className="form-group"><label>Relieving Letter</label><select value={editRec.relieving_letter_status} onChange={(e) => setEditRec({ ...editRec, relieving_letter_status: e.target.value })}><option>Pending</option><option>Issued</option><option>Not Applicable</option></select></div>
                <div className="form-group"><label>F&amp;F Settlement</label><select value={editRec.fnf_settlement_status} onChange={(e) => setEditRec({ ...editRec, fnf_settlement_status: e.target.value })}><option>Pending</option><option>In Progress</option><option>Completed</option><option>On Hold</option></select></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Remarks</label><textarea rows={2} value={editRec.remarks || ""} onChange={(e) => setEditRec({ ...editRec, remarks: e.target.value })} /></div>
              </div>
              <div className="torii-modal-footer"><button type="button" className="btn btn-outline btn-sm" onClick={() => setEditRec(null)}>Cancel</button><button type="submit" className="btn btn-primary btn-sm">Update</button></div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal open={Boolean(delRec)} title="Delete Resigned Entry" message={`Move resigned record for '${delRec?.employee_name}' to Recycle Bin?`} onConfirm={() => void handleDelete()} onCancel={() => setDelRec(null)} />
    </AppShell>
  );
}

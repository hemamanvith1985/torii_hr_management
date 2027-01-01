"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Download, Eye, Pencil, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { EmployeesTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function ResignedPage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [q, setQ] = useState("");
  const [department, setDepartment] = useState("");
  const [form, setForm] = useState({
    employee_pk: "", resignation_date: "", last_working_date: "", notice_period_served: "",
    reason_for_resignation: "", handover_status: "Pending", assets_returned: "Pending",
    experience_letter_status: "Pending", relieving_letter_status: "Pending", fnf_settlement_status: "Pending", remarks: "",
  });
  const [editRec, setEditRec] = useState<any>(null);
  const [editLetterFile, setEditLetterFile] = useState<File | null>(null);
  const [removeEditLetter, setRemoveEditLetter] = useState(false);
  const [viewLetterRec, setViewLetterRec] = useState<any>(null);
  const [delRec, setDelRec] = useState<any>(null);
  const [openActionId, setOpenActionId] = useState<number | null>(null);
  const [letterFile, setLetterFile] = useState<File | null>(null);
  const letterInputRef = useRef<HTMLInputElement | null>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  useEffect(() => {
    if (openActionId === null) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-row-action-menu]")) {
        setOpenActionId(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenActionId(null);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [openActionId]);

  const exportQueryParams = new URLSearchParams();
  if (q) exportQueryParams.set("q", q);
  if (department) exportQueryParams.set("department", department);
  const exportQuery = exportQueryParams.toString();

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (department) params.set("department", department);
    const qs = params.toString();
    setData(await apiFetch(`/api/hr-admin/resigned${qs ? `?${qs}` : ""}`));
  }, [q, department]);

  useEffect(() => { if (user) void load(); }, [user, load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, String(v ?? "")));
      if (letterFile) fd.append("resignation_letter", letterFile);
      await apiFetch("/api/hr-admin/resigned", { method: "POST", body: fd });
      setMsg({ type: "success", text: "Resigned employee moved with all historical records preserved." });
      setForm({ employee_pk: "", resignation_date: "", last_working_date: "", notice_period_served: "", reason_for_resignation: "", handover_status: "Pending", assets_returned: "Pending", experience_letter_status: "Pending", relieving_letter_status: "Pending", fnf_settlement_status: "Pending", remarks: "" });
      setLetterFile(null);
      if (letterInputRef.current) letterInputRef.current.value = "";
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save." });
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const fd = new FormData();
      for (const k of [
        "last_working_date", "handover_status", "experience_letter_status",
        "relieving_letter_status", "fnf_settlement_status", "remarks",
      ]) {
        fd.append(k, String(editRec[k] ?? ""));
      }
      if (removeEditLetter) fd.append("remove_resignation_letter", "true");
      if (editLetterFile) fd.append("resignation_letter", editLetterFile);
      await apiFetch(`/api/hr-admin/resigned/${editRec.id}`, { method: "PUT", body: fd });
      setEditRec(null);
      setEditLetterFile(null);
      setRemoveEditLetter(false);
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
    <AppShell pageTitle="Employees — Resigned & Exit">
      <EmployeesTabs active="resigned" />
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field"><label>Search Employee</label><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID..." /></div>
        <div className="field">
          <label>Department</label>
          <select value={department} onChange={(e) => setDepartment(e.target.value)} aria-label="Filter by Department">
            <option value="">All Departments</option>
            {(data?.departments || []).map((d: string) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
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
              <div className="form-group">
                <label>Resignation Letter (Image / PDF)</label>
                <input
                  ref={letterInputRef}
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => setLetterFile(e.target.files?.[0] || null)}
                />
                {letterFile && (
                  <small style={{ color: "var(--text-muted)", marginTop: 4, display: "block" }}>
                    Selected: {letterFile.name}
                  </small>
                )}
              </div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }}>Save Resignation Record</button>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Resigned Employees Exit Tracker</h2>
          <ModuleExcelTools moduleKey="resigned" exportQuery={exportQuery} />
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Employee ID</th>
                <th>Employee Name</th>
                <th>Department</th>
                <th>Designation</th>
                <th>Date of Joining</th>
                <th>Last Working Date</th>
                <th>Service Duration</th>
                <th>Handover</th>
                <th>F&amp;F Settlement</th>
                <th>Remarks</th>
                {user?.is_admin && <th style={{ textAlign: "center" }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {(data?.resigned_records || []).map((r: any) => {
                const menuOpen = openActionId === r.id;
                return (
                  <tr key={r.id}>
                    <td><strong>{r.emp_code}</strong></td>
                    <td>{r.employee_name}</td>
                    <td>{r.department || "—"}</td>
                    <td>{r.designation || "—"}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDate(r.date_of_joining)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDate(r.last_working_date)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{r.total_employment_duration}</td>
                    <td><span className="badge">{r.handover_status}</span></td>
                    <td><span className="badge">{r.fnf_settlement_status}</span></td>
                    <td>
                      <div>{r.remarks || "—"}</div>
                      {r.resignation_letter_filename && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ marginTop: 4, padding: "2px 8px", fontSize: 11.5 }}
                          onClick={() => setViewLetterRec(r)}
                        >
                          <Eye size={12} /> View Letter
                        </button>
                      )}
                    </td>
                    {user?.is_admin && (
                      <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                        <div
                          data-row-action-menu
                          className={`torii-dropdown-wrap${menuOpen ? " is-open" : ""}`}
                        >
                          <button
                            type="button"
                            className="btn btn-outline btn-sm torii-dropdown-btn"
                            aria-expanded={menuOpen}
                            aria-haspopup="menu"
                            onClick={() => setOpenActionId(menuOpen ? null : r.id)}
                          >
                            Actions <ChevronDown size={13} className="torii-dropdown-chevron" />
                          </button>
                          {menuOpen && (
                            <div className="torii-dropdown-menu is-compact" role="menu">
                              {r.resignation_letter_filename && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="torii-dropdown-item"
                                  onClick={() => {
                                    setOpenActionId(null);
                                    setViewLetterRec(r);
                                  }}
                                >
                                  <Eye size={13} /> View Letter
                                </button>
                              )}
                              <button
                                type="button"
                                role="menuitem"
                                className="torii-dropdown-item"
                                onClick={() => {
                                  setOpenActionId(null);
                                  setEditLetterFile(null);
                                  setRemoveEditLetter(false);
                                  setEditRec({ ...r });
                                }}
                              >
                                <Pencil size={13} /> Edit
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                className="torii-dropdown-item"
                                style={{ color: "var(--danger)" }}
                                onClick={() => {
                                  setOpenActionId(null);
                                  setDelRec(r);
                                }}
                              >
                                <Trash2 size={13} /> Delete
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {(data?.resigned_records || []).length === 0 && (
                <tr>
                  <td colSpan={user?.is_admin ? 11 : 10}>No resigned employee records found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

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
                <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                  <label>Resignation Letter (Image / PDF)</label>
                  {editRec.resignation_letter_filename && !removeEditLetter && (
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                        Current: <strong>{editRec.resignation_letter_original_name || "Resignation Letter"}</strong>
                      </span>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setViewLetterRec(editRec)}
                      >
                        <Eye size={12} /> View
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ color: "var(--danger)" }}
                        onClick={() => setRemoveEditLetter(true)}
                      >
                        Remove
                      </button>
                    </div>
                  )}
                  {removeEditLetter && (
                    <div style={{ fontSize: 12, color: "var(--danger)", marginBottom: 6 }}>
                      Existing letter will be removed on Update.{" "}
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setRemoveEditLetter(false)}>Undo</button>
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setEditLetterFile(e.target.files?.[0] || null)}
                  />
                </div>
              </div>
              <div className="torii-modal-footer"><button type="button" className="btn btn-outline btn-sm" onClick={() => setEditRec(null)}>Cancel</button><button type="submit" className="btn btn-primary btn-sm">Update</button></div>
            </form>
          </div>
        </div>
      )}

      {viewLetterRec && (
        <div className="torii-modal-backdrop" onClick={() => setViewLetterRec(null)}>
          <div className="torii-modal" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">Resignation Letter — {viewLetterRec.employee_name}</h3>
              <button type="button" className="torii-modal-close" onClick={() => setViewLetterRec(null)}>&times;</button>
            </div>
            <div style={{ padding: "8px 0" }}>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginBottom: 10 }}>
                File: <strong>{viewLetterRec.resignation_letter_original_name || viewLetterRec.resignation_letter_filename}</strong>
              </div>
              {String(viewLetterRec.resignation_letter_filename || "").toLowerCase().endsWith(".pdf") ? (
                <iframe
                  src={`/api/hr-admin/resigned/${viewLetterRec.id}/letter?v=${encodeURIComponent(viewLetterRec.updated_at || "")}`}
                  title="Resignation Letter PDF"
                  style={{ width: "100%", height: 440, border: "1px solid var(--border)", borderRadius: 8 }}
                />
              ) : (
                <div style={{ textAlign: "center", maxHeight: 480, overflow: "auto", border: "1px solid var(--border)", borderRadius: 8, padding: 8 }}>
                  <img
                    src={`/api/hr-admin/resigned/${viewLetterRec.id}/letter?v=${encodeURIComponent(viewLetterRec.updated_at || "")}`}
                    alt={`Resignation Letter - ${viewLetterRec.employee_name}`}
                    style={{ maxWidth: "100%", maxHeight: 450, objectFit: "contain", borderRadius: 4 }}
                  />
                </div>
              )}
            </div>
            <div className="torii-modal-footer">
              <a
                href={`/api/hr-admin/resigned/${viewLetterRec.id}/letter?v=${encodeURIComponent(viewLetterRec.updated_at || "")}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-outline btn-sm"
              >
                <Eye size={13} /> Open in New Tab
              </a>
              <a
                href={`/api/hr-admin/resigned/${viewLetterRec.id}/letter?download=1`}
                className="btn btn-primary btn-sm"
              >
                <Download size={13} /> Download
              </a>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setViewLetterRec(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmActionModal open={Boolean(delRec)} title="Delete Resigned Entry" message={`Move resigned record for '${delRec?.employee_name}' to Recycle Bin?`} onConfirm={() => void handleDelete()} onCancel={() => setDelRec(null)} />
    </AppShell>
  );
}

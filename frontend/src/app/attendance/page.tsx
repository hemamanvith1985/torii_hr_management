"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { apiFetch } from "@/lib/api";
import { fmtDate, todayIsoClient } from "@/lib/format";

export default function DailyAttendancePage() {
  const { user, refreshAuth } = useAuth();
  const [selectedDate, setSelectedDate] = useState(todayIsoClient());
  const [department, setDepartment] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<any>(null);
  const [drafts, setDrafts] = useState<Record<number, { attendance_status: string; leave_type: string; day_mode: string; remarks: string }>>({});
  const [reviewBanner, setReviewBanner] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);
  const [editItem, setEditItem] = useState<any>(null);
  const [delItem, setDelItem] = useState<any>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ date: selectedDate });
    if (department) params.set("department", department);
    if (q) params.set("q", q);
    const res = await apiFetch(`/api/attendance?${params.toString()}`);
    setData(res);
    const init: Record<number, any> = {};
    res.rows.forEach((r: any) => {
      init[r.employee_pk] = {
        attendance_status: r.record?.attendance_status || "UNRECORDED",
        leave_type: r.record?.leave_type || "",
        day_mode: r.record?.day_mode || "Full Day",
        remarks: r.record?.remarks || "",
      };
    });
    setDrafts(init);
    setReviewBanner(false);
  }, [selectedDate, department, q]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const markUnrecordedPresent = () => {
    setDrafts((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        const pk = Number(k);
        if (!next[pk].attendance_status || next[pk].attendance_status === "UNRECORDED") {
          next[pk] = { ...next[pk], attendance_status: "Present" };
        }
      });
      return next;
    });
    setReviewBanner(true);
  };

  const handleSaveBulk = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const entries = Object.entries(drafts).map(([pk, v]) => ({ employee_pk: Number(pk), ...v }));
    try {
      const res = await apiFetch<{ saved_count: number }>("/api/attendance", {
        method: "POST",
        body: JSON.stringify({ date: selectedDate, entries }),
      });
      setMsg({ type: "success", text: `Saved attendance for ${res.saved_count} employee(s) on ${fmtDate(selectedDate)}.` });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save attendance." });
    }
  };

  const handleSaveSingleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem) return;
    try {
      await apiFetch(`/api/attendance/${editItem.id}`, {
        method: "PUT",
        body: JSON.stringify(editItem),
      });
      setEditItem(null);
      setMsg({ type: "success", text: "Attendance record updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Update failed." });
    }
  };

  const handleDelete = async () => {
    if (!delItem) return;
    const id = delItem.id;
    setDelItem(null);
    try {
      await apiFetch(`/api/attendance/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Attendance entry moved to Recycle Bin." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle="Daily Staff Attendance">
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Attendance for {fmtDate(selectedDate)}</h2>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {data && (
              <>
                <span className="badge badge-green">Recorded: {data.recorded_count}</span>
                <span className="badge badge-amber">Unrecorded: {data.unrecorded_count}</span>
              </>
            )}
            <ModuleExcelTools
              moduleKey="daily_attendance"
              exportQuery={`date=${selectedDate}&department=${encodeURIComponent(department)}&q=${encodeURIComponent(q)}`}
            />
          </div>
        </div>

        <div className="filter-bar">
          <div className="field" style={{ maxWidth: 180 }}>
            <label>Select Date</label>
            <input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Department</label>
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">All Departments</option>
              {(data?.departments || []).map((d: string) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Search Employee</label>
            <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ID..." />
          </div>
          {user?.is_admin && (
            <button type="button" className="btn btn-outline btn-sm" onClick={markUnrecordedPresent}>
              Mark Unrecorded as Present (Review)
            </button>
          )}
        </div>

        {reviewBanner && (
          <div className="alert alert-warning">
            <strong>Review Required:</strong> Unrecorded rows were prefilled as Present. Review before clicking Save Attendance below.
          </div>
        )}

        <form onSubmit={handleSaveBulk}>
          <div className="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>Employee ID</th>
                  <th>Employee Name</th>
                  <th>Department</th>
                  <th>Attendance Status</th>
                  <th>Leave Type</th>
                  <th>Full / Half Day</th>
                  <th>Remarks</th>
                  {user?.is_admin && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {(data?.rows || []).map((row: any) => {
                  const d = drafts[row.employee_pk] || { attendance_status: "UNRECORDED", leave_type: "", day_mode: "Full Day", remarks: "" };
                  return (
                    <tr key={row.employee_pk}>
                      <td><strong>{row.employee_id}</strong></td>
                      <td><strong>{row.full_name}</strong></td>
                      <td>{row.department || "—"}</td>
                      <td>
                        <select
                          disabled={!user?.is_admin}
                          value={d.attendance_status}
                          onChange={(e) => setDrafts((p) => ({ ...p, [row.employee_pk]: { ...d, attendance_status: e.target.value } }))}
                        >
                          <option value="UNRECORDED">— Unrecorded —</option>
                          {(data?.status_choices || []).map((st: string) => (
                            <option key={st} value={st}>{st}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          disabled={!user?.is_admin}
                          value={d.leave_type}
                          onChange={(e) => setDrafts((p) => ({ ...p, [row.employee_pk]: { ...d, leave_type: e.target.value } }))}
                        >
                          {(data?.leave_type_choices || []).map((lt: string) => (
                            <option key={lt || "none"} value={lt}>{lt || "None"}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          disabled={!user?.is_admin}
                          value={d.day_mode}
                          onChange={(e) => setDrafts((p) => ({ ...p, [row.employee_pk]: { ...d, day_mode: e.target.value } }))}
                        >
                          <option value="Full Day">Full Day</option>
                          <option value="Half Day">Half Day</option>
                        </select>
                      </td>
                      <td>
                        <input
                          type="text"
                          disabled={!user?.is_admin}
                          value={d.remarks}
                          onChange={(e) => setDrafts((p) => ({ ...p, [row.employee_pk]: { ...d, remarks: e.target.value } }))}
                          placeholder="Optional remarks"
                        />
                      </td>
                      {user?.is_admin && (
                        <td style={{ whiteSpace: "nowrap" }}>
                          {row.record ? (
                            <div className="action-group">
                              <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditItem({ ...row.record, full_name: row.full_name })}>
                                <Pencil size={13} /> Edit
                              </button>
                              <button type="button" className="btn btn-danger btn-sm" onClick={() => setDelItem({ id: row.record.id, name: row.full_name })}>
                                <Trash2 size={13} /> Delete
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: 12, color: "var(--muted-text)" }}>New</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {user?.is_admin && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
              <span style={{ fontSize: 12.5, color: "var(--muted-text)" }}>Unrecorded rows stay unrecorded and are never treated as Present or Absent.</span>
              <button type="submit" className="btn btn-primary">Save Attendance for {fmtDate(selectedDate)}</button>
            </div>
          )}
        </form>
      </div>

      {data && <ModuleRecycleBin items={data.deleted_items} moduleTitle="Attendance Records" onChanged={() => void load()} />}

      {editItem && (
        <div className="torii-modal-backdrop" onClick={() => setEditItem(null)}>
          <div className="torii-modal" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">Edit Attendance — {editItem.full_name}</h3>
              <button type="button" className="torii-modal-close" onClick={() => setEditItem(null)}>&times;</button>
            </div>
            <form onSubmit={handleSaveSingleEdit}>
              <div className="form-group" style={{ marginBottom: 12 }}>
                <label>Attendance Status</label>
                <select value={editItem.attendance_status} onChange={(e) => setEditItem({ ...editItem, attendance_status: e.target.value })}>
                  {(data?.status_choices || []).map((st: string) => <option key={st} value={st}>{st}</option>)}
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 12 }}>
                <label>Day Mode</label>
                <select value={editItem.day_mode} onChange={(e) => setEditItem({ ...editItem, day_mode: e.target.value })}>
                  <option value="Full Day">Full Day</option>
                  <option value="Half Day">Half Day</option>
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 12 }}>
                <label>Remarks</label>
                <textarea rows={2} value={editItem.remarks || ""} onChange={(e) => setEditItem({ ...editItem, remarks: e.target.value })} />
              </div>
              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditItem(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(delItem)}
        title="Delete Attendance Entry"
        message={`Move attendance entry for '${delItem?.name}' to Recycle Bin?`}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDelItem(null)}
      />
    </AppShell>
  );
}

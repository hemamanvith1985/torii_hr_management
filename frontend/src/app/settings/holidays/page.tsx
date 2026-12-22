"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { SettingsTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

const WEEKDAYS = [
  { idx: 0, label: "Sunday" },
  { idx: 1, label: "Monday" },
  { idx: 2, label: "Tuesday" },
  { idx: 3, label: "Wednesday" },
  { idx: 4, label: "Thursday" },
  { idx: 5, label: "Friday" },
  { idx: 6, label: "Saturday" },
];

export default function HolidaysSettingsPage() {
  const { user } = useAuth();
  const now = new Date();
  const [data, setData] = useState<any>(null);
  const [weeklyOffs, setWeeklyOffs] = useState<number[]>([0]);
  const [form, setForm] = useState({ date: "", title: "", holiday_type: "Company Holiday", remarks: "" });
  const [editItem, setEditItem] = useState<any>(null);
  const [delDate, setDelDate] = useState<string>("");
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/attendance/calendar?year=${now.getFullYear()}&month=${now.getMonth() + 1}`);
    setData(res);
    setWeeklyOffs(res.weekly_off_days || [0]);
  }, []);

  useEffect(() => {
    if (user?.is_admin) void load();
  }, [user, load]);

  if (user && !user.is_admin) {
    return <AppShell pageTitle="Restricted"><div className="alert alert-danger">Holiday Settings are restricted to HR Administrators.</div></AppShell>;
  }

  const toggleWeekday = (idx: number) => {
    setWeeklyOffs((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]));
  };

  const saveWeeklyOffs = async () => {
    try {
      await apiFetch("/api/attendance/weekly-offs", { method: "PUT", body: JSON.stringify({ weekly_off_days: weeklyOffs }) });
      setMsg({ type: "success", text: "Weekly off configuration saved." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to update weekly offs." });
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/attendance/calendar", {
        method: "POST",
        body: JSON.stringify({ date: form.date, day_type: "Holiday", holiday_type: form.holiday_type, title: form.title, remarks: form.remarks }),
      });
      setMsg({ type: "success", text: `Added holiday '${form.title}' on ${fmtDate(form.date)}.` });
      setForm({ date: "", title: "", holiday_type: "Company Holiday", remarks: "" });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to add holiday." });
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem) return;
    try {
      await apiFetch("/api/attendance/calendar", {
        method: "POST",
        body: JSON.stringify({
          date: editItem.date,
          day_type: editItem.day_type || "Holiday",
          holiday_type: editItem.holiday_type || "Company Holiday",
          title: editItem.title,
          remarks: editItem.remarks || "",
        }),
      });
      setEditItem(null);
      setMsg({ type: "success", text: "Holiday updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Update failed." });
    }
  };

  const handleDelete = async () => {
    const dt = delDate;
    setDelDate("");
    try {
      await apiFetch(`/api/attendance/calendar/${dt}`, { method: "DELETE" });
      setMsg({ type: "success", text: `Removed holiday override for ${fmtDate(dt)}.` });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle="Settings — Holiday Calendar">
      <SettingsTabs active="holidays" />
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">Add Company Holiday</h2></div>
          <form onSubmit={handleAddHoliday}>
            <div className="form-grid">
              <div className="form-group"><label>Holiday Name *</label><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required placeholder="e.g. Independence Day" /></div>
              <div className="form-group"><label>Holiday Date *</label><input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></div>
              <div className="form-group">
                <label>Holiday Type</label>
                <select value={form.holiday_type} onChange={(e) => setForm({ ...form, holiday_type: e.target.value })}>
                  <option value="Company Holiday">Company Holiday</option>
                  <option value="Public Holiday">Public Holiday</option>
                  <option value="Restricted Holiday">Restricted Holiday</option>
                </select>
              </div>
              <div className="form-group"><label>Remarks</label><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }}>Add Holiday</button>
          </form>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Weekly Off Days Configuration</h2></div>
          <p style={{ fontSize: 12.5, color: "var(--muted-text)", marginTop: 0 }}>
            Sunday is marked Weekly Off by default. Holidays falling on Weekly Off days are never deducted twice.
          </p>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
            {WEEKDAYS.map((w) => (
              <label key={w.idx} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                <input type="checkbox" checked={weeklyOffs.includes(w.idx)} onChange={() => toggleWeekday(w.idx)} />
                {w.label}
              </label>
            ))}
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveWeeklyOffs()}>Save Weekly Offs</button>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Configured Holidays &amp; Custom Weekly Offs</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Holiday Date</th><th>Holiday Name</th><th>Holiday Type</th><th>Remarks</th><th>Actions</th></tr></thead>
            <tbody>
              {(data?.holiday_entries || []).map((h: any) => (
                <tr key={h.date}>
                  <td style={{ whiteSpace: "nowrap" }}><strong>{fmtDate(h.date)}</strong></td>
                  <td>{h.title || "—"}</td>
                  <td><span className={`badge ${h.day_type === "Holiday" ? "badge-red" : "badge-blue"}`}>{h.holiday_type || h.day_type}</span></td>
                  <td>{h.remarks || "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div className="action-group">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditItem({ ...h })}><Pencil size={13} /> Edit</button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => setDelDate(h.date)}><Trash2 size={13} /> Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
              {(data?.holiday_entries || []).length === 0 && <tr><td colSpan={5}>No custom holidays added yet. Sundays are automatically marked as Weekly Offs.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {editItem && (
        <div className="torii-modal-backdrop" onClick={() => setEditItem(null)}>
          <div className="torii-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">Edit Holiday — {fmtDate(editItem.date)}</h3>
              <button type="button" className="torii-modal-close" onClick={() => setEditItem(null)}>&times;</button>
            </div>
            <form onSubmit={handleEditSave}>
              <div className="form-group" style={{ marginBottom: 10 }}><label>Holiday Name</label><input value={editItem.title || ""} onChange={(e) => setEditItem({ ...editItem, title: e.target.value })} required /></div>
              <div className="form-group" style={{ marginBottom: 10 }}>
                <label>Holiday Type</label>
                <select value={editItem.holiday_type || "Company Holiday"} onChange={(e) => setEditItem({ ...editItem, holiday_type: e.target.value })}>
                  <option value="Company Holiday">Company Holiday</option><option value="Public Holiday">Public Holiday</option><option value="Restricted Holiday">Restricted Holiday</option>
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 14 }}><label>Remarks</label><input value={editItem.remarks || ""} onChange={(e) => setEditItem({ ...editItem, remarks: e.target.value })} /></div>
              <div className="torii-modal-footer"><button type="button" className="btn btn-outline btn-sm" onClick={() => setEditItem(null)}>Cancel</button><button type="submit" className="btn btn-primary btn-sm">Save Changes</button></div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(delDate)}
        title="Delete Holiday"
        message={`Delete holiday entry on ${fmtDate(delDate)}?`}
        confirmLabel="Delete"
        onConfirm={() => void handleDelete()}
        onCancel={() => setDelDate("")}
      />
    </AppShell>
  );
}

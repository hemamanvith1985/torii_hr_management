"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { LeaveTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { MONTHS, fmtDate, fmtNum, todayIsoClient } from "@/lib/format";

function calcMinutesDiff(fromT: string, toT: string): number {
  const fm = /^(\d{1,2}):(\d{2})$/.exec(fromT);
  const tm = /^(\d{1,2}):(\d{2})$/.exec(toT);
  if (!fm || !tm) return 0;
  const f = Number(fm[1]) * 60 + Number(fm[2]);
  const t = Number(tm[1]) * 60 + Number(tm[2]);
  return t > f ? t - f : 0;
}

function addMinutesToTime(fromT: string, mins: number): string {
  const fm = /^(\d{1,2}):(\d{2})$/.exec(fromT);
  if (!fm) return "10:00";
  const tot = Math.min(23 * 60 + 59, Number(fm[1]) * 60 + Number(fm[2]) + mins);
  return `${String(Math.floor(tot / 60)).padStart(2, "0")}:${String(tot % 60).padStart(2, "0")}`;
}

export default function LeaveManagementPage() {
  const { user, refreshAuth } = useAuth();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState("");
  const [empFilter, setEmpFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger" | "warning"; text: string } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    employee_pk: "",
    leave_date: todayIsoClient(),
    leave_type: "CL",
    day_unit: "Full Day",
    remarks: "",
    hr_confirmed_lop: false,
    allow_negative_override: false,
    permission_type: "Personal Permission",
    from_time: "09:30",
    to_time: "10:30",
    duration_preset: "60",
    reason: "",
  });
  const [shortfallWarn, setShortfallWarn] = useState<any>(null);

  const [editApp, setEditApp] = useState<any>(null);
  const [delApp, setDelApp] = useState<any>(null);
  const [editPerm, setEditPerm] = useState<any>(null);
  const [delPerm, setDelPerm] = useState<any>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ year: String(year) });
    if (month) params.set("month", month);
    if (empFilter) params.set("employee", empFilter);
    if (typeFilter) params.set("leave_type", typeFilter);
    const res = await apiFetch(`/api/leaves?${params.toString()}`);
    setData(res);
  }, [year, month, empFilter, typeFilter]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const selectedBalanceRow = data?.balance_rows?.find((r: any) => String(r.employee_pk) === String(form.employee_pk));
  const requestedDays = form.day_unit === "Half Day" ? 0.5 : 1.0;
  const isClInsufficient =
    form.leave_type === "CL" && selectedBalanceRow && requestedDays > Number(selectedBalanceRow.cl_balance || 0);
  const isHourly = form.leave_type === "Hourly Permission";
  const permMinutes = calcMinutesDiff(form.from_time, form.to_time);

  const handlePresetChange = (preset: string) => {
    if (preset === "custom") {
      setForm((p) => ({ ...p, duration_preset: "custom" }));
      return;
    }
    const mins = Number(preset);
    setForm((p) => ({ ...p, duration_preset: preset, to_time: addMinutesToTime(p.from_time, mins) }));
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setShortfallWarn(null);
    setMsg(null);
    try {
      if (isHourly) {
        await apiFetch("/api/leaves/permissions", {
          method: "POST",
          body: JSON.stringify({
            employee_pk: Number(form.employee_pk),
            permission_date: form.leave_date,
            permission_type: form.permission_type,
            from_time: form.from_time,
            to_time: form.to_time,
            duration_minutes: permMinutes,
            reason: form.reason,
            remarks: form.remarks,
          }),
        });
        setAddOpen(false);
        setMsg({ type: "success", text: `Hourly Permission (${permMinutes} mins) saved without deducting CL.` });
        await load();
        return;
      }

      await apiFetch("/api/leaves/apply", {
        method: "POST",
        body: JSON.stringify({
          employee_pk: Number(form.employee_pk),
          leave_date: form.leave_date,
          from_date: form.leave_date,
          to_date: form.leave_date,
          leave_type: form.leave_type,
          day_unit: form.day_unit,
          number_of_days: requestedDays,
          approval_status: "Approved",
          remarks: form.remarks,
          hr_confirmed_lop: form.hr_confirmed_lop,
          allow_negative_override: form.allow_negative_override,
        }),
      });
      setAddOpen(false);
      setForm((p) => ({ ...p, employee_pk: "", leave_type: "CL", day_unit: "Full Day", remarks: "", reason: "", hr_confirmed_lop: false, allow_negative_override: false }));
      setMsg({ type: "success", text: "Leave entry saved and balances updated." });
      await load();
    } catch (err: any) {
      if (err?.data?.shortfall_warning) {
        setShortfallWarn(err.data.shortfall_warning);
      } else {
        setMsg({ type: "danger", text: err?.message || "Failed to record leave." });
      }
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editApp) return;
    try {
      await apiFetch(`/api/leaves/application/${editApp.id}`, {
        method: "PUT",
        body: JSON.stringify(editApp),
      });
      setEditApp(null);
      setMsg({ type: "success", text: "Leave record corrected and balances updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to update leave." });
    }
  };

  const handleDelete = async () => {
    if (!delApp) return;
    const id = delApp.id;
    setDelApp(null);
    try {
      await apiFetch(`/api/leaves/application/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Leave entry moved to Recycle Bin and balances updated." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  const handleSavePermEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPerm) return;
    try {
      await apiFetch(`/api/leaves/permissions/${editPerm.id}`, {
        method: "PUT",
        body: JSON.stringify(editPerm),
      });
      setEditPerm(null);
      setMsg({ type: "success", text: "Hourly Permission updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to update permission." });
    }
  };

  const handleDeletePerm = async () => {
    if (!delPerm) return;
    const id = delPerm.id;
    setDelPerm(null);
    try {
      await apiFetch(`/api/leaves/permissions/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Hourly Permission deleted." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle={`Leave Management (${year})`}>
      <LeaveTabs active="leaves" />
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field" style={{ maxWidth: 100 }}>
          <label>Year</label>
          <input type="number" min={2020} max={2035} value={year} onChange={(e) => setYear(Number(e.target.value) || currentYear)} />
        </div>
        <div className="field" style={{ maxWidth: 155 }}>
          <label>Month</label>
          <select value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">All Months</option>
            {MONTHS.map((mName, i) => (
              <option key={mName} value={String(i + 1)}>{mName}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Search Employee</label>
          <input type="text" value={empFilter} onChange={(e) => setEmpFilter(e.target.value)} placeholder="Employee name or ID..." />
        </div>
        <div className="field" style={{ maxWidth: 175 }}>
          <label>Leave Type</label>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All Types</option>
            <option value="CL">CL – Casual Leave</option>
            <option value="SCL">SCL – Special Casual Leave</option>
            <option value="OD">OD – On Duty</option>
            <option value="EL">EL – Earned Leave</option>
            <option value="PL">PL – Privilege Leave</option>
            <option value="RH">RH – Restricted Holiday</option>
            <option value="Other">Other Leave</option>
          </select>
        </div>
        <div className="action-group" style={{ marginLeft: "auto" }}>
          <ModuleExcelTools
            moduleKey="leave"
            exportQuery={`year=${year}&month=${month}&employee=${encodeURIComponent(empFilter)}`}
          />
          {user?.is_admin && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => { setShortfallWarn(null); setAddOpen(true); }}>
              <Plus size={14} /> Add Leave
            </button>
          )}
        </div>
      </div>

      {/* Employee Leave Summary */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Employee Leave Summary ({year})</h2>
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Employee Name</th>
                <th>CL Credited</th>
                <th>CL Utilised</th>
                <th>CL Balance</th>
                <th>Next Credit Date</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {(data?.balance_rows || []).map((row: any) => (
                <tr key={row.employee_pk}>
                  <td>
                    <Link href={`/employees/${row.employee_pk}`}><strong>{row.full_name}</strong></Link>
                    <div style={{ fontSize: 11.5, color: "var(--muted-text)" }}>ID: {row.employee_id} • DOJ: {fmtDate(row.date_of_joining)}</div>
                  </td>
                  <td><strong>{fmtNum(row.cl_total_credited)}</strong></td>
                  <td>{fmtNum(row.cl_utilised)}</td>
                  <td>
                    {Number(row.cl_balance) > 0 ? (
                      <span className="badge badge-green">{fmtNum(row.cl_balance)}</span>
                    ) : (
                      <span className="badge badge-red">{fmtNum(row.cl_balance)}</span>
                    )}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>{row.next_cl_credit_date ? fmtDate(row.next_cl_credit_date) : "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <Link href={`/leaves/employee/${row.employee_pk}?year=${year}`} className="btn btn-outline btn-sm">
                      View / Edit
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Date-wise Leave History */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Date-wise Leave History ({year})</h2>
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Employee Name</th>
                <th>Leave Type</th>
                <th>Days</th>
                <th>Remarks</th>
                {user?.is_admin && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {(data?.applications || []).map((a: any) => (
                <tr key={a.id}>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {fmtDate(a.from_date)}{a.to_date !== a.from_date ? ` → ${fmtDate(a.to_date)}` : ""}
                  </td>
                  <td><strong>{a.employee_name}</strong> ({a.emp_code})</td>
                  <td><span className="badge badge-blue">{a.leave_type}</span></td>
                  <td><strong>{fmtNum(a.number_of_days)}</strong></td>
                  <td>{a.remarks || a.reason || "—"}</td>
                  {user?.is_admin && (
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div className="action-group">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditApp({ ...a, correction_reason: "" })}>
                          <Pencil size={13} /> Edit
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => setDelApp(a)}>
                          <Trash2 size={13} /> Delete
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {(data?.applications || []).length === 0 && (
                <tr><td colSpan={user?.is_admin ? 6 : 5}>No leave entries recorded for the selected filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Hourly Permission Summary & History */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Hourly Permission Leave ({month ? MONTHS[Number(month) - 1] : "All Months"} {year})</h2>
        </div>
        {(data?.permission_summaries || []).length > 0 && (
          <div className="table-responsive" style={{ marginBottom: 14 }}>
            <table>
              <thead><tr><th>Employee Name</th><th>Permissions Taken</th><th>Total Minutes</th><th>Total Permission Hours</th></tr></thead>
              <tbody>
                {data.permission_summaries.map((s: any) => (
                  <tr key={s.employee_pk}>
                    <td><strong>{s.employee_name}</strong> ({s.employee_id})</td>
                    <td>{s.count}</td>
                    <td>{s.total_minutes} mins</td>
                    <td><span className="badge badge-blue">{fmtNum(s.total_hours)} hrs</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Date</th><th>Employee Name</th><th>Permission Type</th><th>Time</th><th>Duration</th><th>Reason / Remarks</th>
                {user?.is_admin && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {(data?.permissions || []).map((p: any) => (
                <tr key={p.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(p.permission_date)}</td>
                  <td><strong>{p.employee_name}</strong> ({p.emp_code})</td>
                  <td><span className="badge">{p.permission_type}</span></td>
                  <td style={{ whiteSpace: "nowrap" }}>{p.from_time} – {p.to_time}</td>
                  <td><strong>{p.duration_minutes} mins</strong> ({fmtNum(p.duration_minutes / 60)}h)</td>
                  <td>{p.reason || p.remarks || "—"}</td>
                  {user?.is_admin && (
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div className="action-group">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditPerm({ ...p, correction_reason: "" })}><Pencil size={13} /> Edit</button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => setDelPerm(p)}><Trash2 size={13} /> Delete</button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {(data?.permissions || []).length === 0 && (
                <tr><td colSpan={user?.is_admin ? 7 : 6}>No hourly permissions recorded for this period.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Previous-Date Correction History */}
      {(data?.corrections || []).length > 0 && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Recent Correction History</h2></div>
          <div className="table-responsive">
            <table>
              <thead><tr><th>Module</th><th>Employee</th><th>Date</th><th>Previous Value</th><th>Updated Value</th><th>Reason</th><th>Updated By</th><th>Updated At</th></tr></thead>
              <tbody>
                {data.corrections.slice(0, 15).map((c: any) => (
                  <tr key={c.id}>
                    <td><span className="badge">{c.module_name}</span></td>
                    <td>{c.employee_name ? `${c.emp_code} - ${c.employee_name}` : "—"}</td>
                    <td>{fmtDate(c.target_date)}</td>
                    <td>{c.previous_value}</td>
                    <td><strong>{c.updated_value}</strong></td>
                    <td>{c.reason}</td>
                    <td>{c.updated_by_name}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDate(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Leave / Hourly Permission Modal */}
      {addOpen && (
        <div className="torii-modal-backdrop" onClick={() => setAddOpen(false)}>
          <div className="torii-modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <h3 className="torii-modal-title">{isHourly ? "Record Hourly Permission" : "Record Leave"}</h3>
                {!isHourly && selectedBalanceRow && (
                  <span className={`badge ${Number(selectedBalanceRow.cl_balance) > 0 ? "badge-green" : "badge-red"}`}>
                    CL Balance: {fmtNum(selectedBalanceRow.cl_balance)}
                  </span>
                )}
              </div>
              <button type="button" className="torii-modal-close" onClick={() => setAddOpen(false)}>&times;</button>
            </div>

            {!isHourly && (shortfallWarn || isClInsufficient) && (
              <div className="alert alert-danger">
                <strong>Insufficient CL Balance:</strong> Available CL is{" "}
                {fmtNum(shortfallWarn ? shortfallWarn.balance : selectedBalanceRow?.cl_balance)}, requested {fmtNum(requestedDays)}.
              </div>
            )}

            <form onSubmit={handleApply}>
              <div className="form-grid">
                <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                  <label>Employee Name *</label>
                  <select value={form.employee_pk} onChange={(e) => setForm({ ...form, employee_pk: e.target.value })} required>
                    <option value="">Select Employee...</option>
                    {(data?.all_employees || []).map((emp: any) => (
                      <option key={emp.id} value={emp.id}>{emp.employee_id} - {emp.full_name}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label>{isHourly ? "Permission Date *" : "Leave Date *"}</label>
                  <input type="date" value={form.leave_date} onChange={(e) => setForm({ ...form, leave_date: e.target.value })} required />
                </div>

                <div className="form-group">
                  <label>Leave Type *</label>
                  <select value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })}>
                    <option value="CL">CL – Casual Leave</option>
                    <option value="SCL">SCL – Special Casual Leave</option>
                    <option value="OD">OD – On Duty</option>
                    <option value="EL">EL – Earned Leave</option>
                    <option value="PL">PL – Privilege Leave</option>
                    <option value="RH">RH – Restricted Holiday</option>
                    <option value="Hourly Permission">Hourly Permission</option>
                    <option value="Other">Other Leave</option>
                  </select>
                </div>

                {isHourly ? (
                  <>
                    <div className="form-group">
                      <label>Permission Type</label>
                      <select value={form.permission_type} onChange={(e) => setForm({ ...form, permission_type: e.target.value })}>
                        <option value="Late Coming">Late Coming</option>
                        <option value="Early Leaving">Early Leaving</option>
                        <option value="Personal Permission">Personal Permission</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Preset Duration</label>
                      <select value={form.duration_preset} onChange={(e) => handlePresetChange(e.target.value)}>
                        <option value="30">30 Minutes</option>
                        <option value="60">1 Hour</option>
                        <option value="90">1.5 Hours</option>
                        <option value="120">2 Hours</option>
                        <option value="custom">Custom Duration</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>From Time *</label>
                      <input
                        type="time"
                        value={form.from_time}
                        onChange={(e) => {
                          const ft = e.target.value;
                          setForm((p) => ({
                            ...p,
                            from_time: ft,
                            to_time: p.duration_preset !== "custom" ? addMinutesToTime(ft, Number(p.duration_preset)) : p.to_time,
                          }));
                        }}
                        required
                      />
                    </div>
                    <div className="form-group">
                      <label>To Time *</label>
                      <input
                        type="time"
                        value={form.to_time}
                        onChange={(e) => setForm({ ...form, duration_preset: "custom", to_time: e.target.value })}
                        required
                      />
                    </div>
                    <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                      <label>Total Permission Duration</label>
                      <div className="inner-panel" style={{ marginBottom: 0, padding: "8px 12px" }}>
                        <strong>{permMinutes} Minutes</strong> ({fmtNum(permMinutes / 60)} Hours) — does not deduct CL or create LOP
                      </div>
                    </div>
                    <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                      <label>Reason</label>
                      <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Reason for permission..." />
                    </div>
                  </>
                ) : (
                  <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                    <label>Duration</label>
                    <select value={form.day_unit} onChange={(e) => setForm({ ...form, day_unit: e.target.value })}>
                      <option value="Full Day">Full Day (1)</option>
                      <option value="Half Day">Half Day (0.5)</option>
                    </select>
                  </div>
                )}

                <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                  <label>Remarks</label>
                  <textarea rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Optional remarks..." />
                </div>
              </div>

              {!isHourly && (shortfallWarn || isClInsufficient) && (
                <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={form.hr_confirmed_lop} onChange={(e) => setForm({ ...form, hr_confirmed_lop: e.target.checked })} />
                    Confirm converting excess leave days to LOP
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={form.allow_negative_override} onChange={(e) => setForm({ ...form, allow_negative_override: e.target.checked })} />
                    Allow negative leave balance
                  </label>
                </div>
              )}

              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setAddOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Save</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Leave Modal (with Previous-Date Correction reason) */}
      {editApp && (
        <div className="torii-modal-backdrop" onClick={() => setEditApp(null)}>
          <div className="torii-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">Edit Leave — {editApp.employee_name}</h3>
              <button type="button" className="torii-modal-close" onClick={() => setEditApp(null)}>&times;</button>
            </div>
            <form onSubmit={handleSaveEdit}>
              <div className="form-grid">
                <div className="form-group">
                  <label>Leave Type</label>
                  <select value={editApp.leave_type} onChange={(e) => setEditApp({ ...editApp, leave_type: e.target.value })}>
                    <option value="CL">CL – Casual Leave</option>
                    <option value="SCL">SCL – Special Casual Leave</option>
                    <option value="OD">OD – On Duty</option>
                    <option value="EL">EL – Earned Leave</option>
                    <option value="PL">PL – Privilege Leave</option>
                    <option value="RH">RH – Restricted Holiday</option>
                    <option value="Comp Off">Comp Off</option>
                    <option value="LOP">LOP</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Days</label>
                  <input type="number" step="0.5" min="0.5" value={editApp.number_of_days} onChange={(e) => setEditApp({ ...editApp, number_of_days: e.target.value })} />
                </div>
                <div className="form-group"><label>From Date</label><input type="date" value={editApp.from_date} onChange={(e) => setEditApp({ ...editApp, from_date: e.target.value })} /></div>
                <div className="form-group"><label>To Date</label><input type="date" value={editApp.to_date} onChange={(e) => setEditApp({ ...editApp, to_date: e.target.value })} /></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Remarks</label><input value={editApp.remarks || ""} onChange={(e) => setEditApp({ ...editApp, remarks: e.target.value })} /></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Reason for Correction</label><input value={editApp.correction_reason || ""} onChange={(e) => setEditApp({ ...editApp, correction_reason: e.target.value })} placeholder="e.g. Changed CL to Comp Off per approved request" /></div>
              </div>
              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditApp(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Permission Modal */}
      {editPerm && (
        <div className="torii-modal-backdrop" onClick={() => setEditPerm(null)}>
          <div className="torii-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">Edit Permission — {editPerm.employee_name}</h3>
              <button type="button" className="torii-modal-close" onClick={() => setEditPerm(null)}>&times;</button>
            </div>
            <form onSubmit={handleSavePermEdit}>
              <div className="form-grid">
                <div className="form-group"><label>Permission Date</label><input type="date" value={editPerm.permission_date} onChange={(e) => setEditPerm({ ...editPerm, permission_date: e.target.value })} /></div>
                <div className="form-group">
                  <label>Type</label>
                  <select value={editPerm.permission_type} onChange={(e) => setEditPerm({ ...editPerm, permission_type: e.target.value })}>
                    <option value="Late Coming">Late Coming</option><option value="Early Leaving">Early Leaving</option><option value="Personal Permission">Personal Permission</option><option value="Other">Other</option>
                  </select>
                </div>
                <div className="form-group"><label>From Time</label><input type="time" value={editPerm.from_time} onChange={(e) => setEditPerm({ ...editPerm, from_time: e.target.value })} /></div>
                <div className="form-group"><label>To Time</label><input type="time" value={editPerm.to_time} onChange={(e) => setEditPerm({ ...editPerm, to_time: e.target.value })} /></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Reason</label><input value={editPerm.reason || ""} onChange={(e) => setEditPerm({ ...editPerm, reason: e.target.value })} /></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Reason for Correction</label><input value={editPerm.correction_reason || ""} onChange={(e) => setEditPerm({ ...editPerm, correction_reason: e.target.value })} placeholder="e.g. Updated permission duration" /></div>
              </div>
              <div className="torii-modal-footer"><button type="button" className="btn btn-outline btn-sm" onClick={() => setEditPerm(null)}>Cancel</button><button type="submit" className="btn btn-primary btn-sm">Save Changes</button></div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(delApp)}
        title="Delete Leave Entry"
        message={`Delete ${fmtNum(delApp?.number_of_days)}d ${delApp?.leave_type} on ${fmtDate(delApp?.from_date)} for ${delApp?.employee_name}? Balances and reports will update automatically.`}
        confirmLabel="Delete"
        onConfirm={() => void handleDelete()}
        onCancel={() => setDelApp(null)}
      />

      <ConfirmActionModal
        open={Boolean(delPerm)}
        title="Delete Permission Entry"
        message={`Delete Hourly Permission (${delPerm?.from_time}–${delPerm?.to_time}) on ${fmtDate(delPerm?.permission_date)} for ${delPerm?.employee_name}?`}
        confirmLabel="Delete"
        onConfirm={() => void handleDeletePerm()}
        onCancel={() => setDelPerm(null)}
      />
    </AppShell>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { apiFetch } from "@/lib/api";
import { MONTHS, fmtDate, fmtNum, todayIsoClient } from "@/lib/format";

export default function LeaveManagementPage() {
  const { user, refreshAuth } = useAuth();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState("");
  const [empFilter, setEmpFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger" | "warning"; text: string } | null>(null);

  // Add Leave Modal state
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    employee_pk: "",
    leave_date: todayIsoClient(),
    leave_type: "CL",
    day_unit: "Full Day",
    remarks: "",
    hr_confirmed_lop: false,
    allow_negative_override: false,
  });
  const [shortfallWarn, setShortfallWarn] = useState<any>(null);

  // Edit Application Modal state
  const [editApp, setEditApp] = useState<any>(null);
  const [delApp, setDelApp] = useState<any>(null);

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

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setShortfallWarn(null);
    setMsg(null);
    try {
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
      setForm({ employee_pk: "", leave_date: todayIsoClient(), leave_type: "CL", day_unit: "Full Day", remarks: "", hr_confirmed_lop: false, allow_negative_override: false });
      setMsg({ type: "success", text: "Leave entry saved, balance and Monthly HR Statement updated." });
      await load();
    } catch (err: any) {
      if (err?.data?.shortfall_warning) {
        setShortfallWarn(err.data.shortfall_warning);
      } else {
        setMsg({ type: "danger", text: err?.message || "Failed to record leave." });
      }
    }
  };

  const handleAutoClAction = async (action: "confirm_activate" | "sync") => {
    try {
      const sys = data?.sys_settings || {};
      const res = await apiFetch("/api/leaves/auto-cl", {
        method: "POST",
        body: JSON.stringify({
          action,
          cl_first_month_rule: sys.cl_first_month_rule || "after_first_month",
          cl_unused_rule: data?.cl_policy?.allow_carry_forward === 0 ? "lapse" : "carry_forward",
          cl_max_carry_forward: data?.cl_policy?.max_carry_forward || 0,
          cl_auto_effective_from: todayIsoClient(),
        }),
      });
      setMsg({ type: "success", text: `Auto CL sync complete (${res.created || 0} credited, ${res.skipped || 0} skipped).` });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Auto CL sync failed." });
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
      setMsg({ type: "success", text: "Leave transaction updated and balance recalculated." });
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
      setMsg({ type: "success", text: "Leave transaction moved to Recycle Bin (balances & statement updated)." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle={`Leave Management (${year})`}>
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="card">
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className={`badge ${data?.sys_settings?.cl_auto_credit_enabled ? "badge-green" : "badge-amber"}`}>
              {data?.sys_settings?.cl_auto_credit_enabled
                ? "Auto CL Active: 1 CL/month (< 1 Yr) • 12 CL/year (1+ Yr)"
                : "Auto CL Policy: Needs Confirmation"}
            </span>
            {user?.is_admin && (
              <>
                {data?.sys_settings?.cl_auto_credit_enabled ? (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => void handleAutoClAction("sync")}>
                    Sync CL Credits
                  </button>
                ) : (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => void handleAutoClAction("confirm_activate")}>
                    Enable Auto CL Policy
                  </button>
                )}
                <Link href="/settings/leave-configuration" className="btn btn-outline btn-sm">
                  Policy Settings
                </Link>
              </>
            )}
          </div>
          <div className="action-group">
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
      </div>

      <div className="filter-bar">
        <div className="field" style={{ maxWidth: 110 }}>
          <label>Year</label>
          <input type="number" min={2020} max={2035} value={year} onChange={(e) => setYear(Number(e.target.value) || currentYear)} />
        </div>
        <div className="field" style={{ maxWidth: 170 }}>
          <label>Month (History)</label>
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
        <div className="field" style={{ maxWidth: 170 }}>
          <label>Leave Type</label>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All Types</option>
            <option value="CL">Casual Leave (CL)</option>
            <option value="SCL">Special Casual Leave (SCL)</option>
            <option value="OD">On Duty (OD)</option>
          </select>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Employee Leave Summary ({year})</h2>
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Employee Name</th>
                <th>Date of Joining</th>
                <th>CL Credited</th>
                <th>CL Utilised</th>
                <th>CL Balance</th>
                <th>Next CL Credit Date</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(data?.balance_rows || []).map((row: any) => (
                <tr key={row.employee_pk}>
                  <td>
                    <Link href={`/employees/${row.employee_pk}`}><strong>{row.full_name}</strong></Link>
                    <div style={{ fontSize: 11.5, color: "var(--muted-text)" }}>ID: {row.employee_id}</div>
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(row.date_of_joining)}</td>
                  <td><strong>{fmtNum(row.cl_total_credited)}</strong></td>
                  <td>{fmtNum(row.cl_utilised)}</td>
                  <td>
                    {Number(row.cl_balance) > 0 ? (
                      <span className="badge badge-green">{fmtNum(row.cl_balance)} Available</span>
                    ) : (
                      <span className="badge badge-red">{fmtNum(row.cl_balance)} Insufficient</span>
                    )}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>{row.next_cl_credit_date ? fmtDate(row.next_cl_credit_date) : "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div className="action-group">
                      {user?.is_admin && (
                        <Link href={`/leaves/employee/${row.employee_pk}?year=${year}`} className="btn btn-outline btn-sm">
                          <Pencil size={13} /> Edit
                        </Link>
                      )}
                      <Link href={`/leaves/employee/${row.employee_pk}?year=${year}`} className="btn btn-navy btn-sm">
                        <Eye size={13} /> View History
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Date-wise Leave History ({year})</h2>
          <Link href={`/reports/monthly-statement?year=${year}`} className="btn btn-outline btn-sm">
            Monthly HR Statement
          </Link>
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Employee Name</th>
                <th>Leave Type</th>
                <th>Number of Days</th>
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
                  <td>
                    <strong>{a.employee_name}</strong> <span style={{ fontSize: 11.5, color: "var(--muted-text)" }}>({a.emp_code})</span>
                  </td>
                  <td>
                    {a.leave_type === "CL" ? (
                      <span className="badge badge-green">Casual Leave (CL)</span>
                    ) : a.leave_type === "SCL" ? (
                      <span className="badge badge-blue">SCL</span>
                    ) : a.leave_type === "OD" ? (
                      <span className="badge">On Duty (OD)</span>
                    ) : (
                      <span className="badge">{a.leave_type}</span>
                    )}
                  </td>
                  <td><strong>{fmtNum(a.number_of_days)}</strong></td>
                  <td>{a.remarks || a.reason || "—"}</td>
                  {user?.is_admin && (
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div className="action-group">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditApp({ ...a })}>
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

      {data && <ModuleRecycleBin items={data.deleted_items} moduleTitle="Leave Records" onChanged={() => void load()} />}

      {/* Add Leave Modal */}
      {addOpen && (
        <div className="torii-modal-backdrop" onClick={() => setAddOpen(false)}>
          <div className="torii-modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <h3 className="torii-modal-title">Record Leave</h3>
                {selectedBalanceRow && (
                  <span className={`badge ${Number(selectedBalanceRow.cl_balance) > 0 ? "badge-green" : "badge-red"}`}>
                    CL Balance: {fmtNum(selectedBalanceRow.cl_balance)}
                  </span>
                )}
              </div>
              <button type="button" className="torii-modal-close" onClick={() => setAddOpen(false)}>&times;</button>
            </div>

            {(shortfallWarn || isClInsufficient) && (
              <div className="alert alert-danger">
                <strong>Insufficient CL Balance:</strong> Available CL is{" "}
                {fmtNum(shortfallWarn ? shortfallWarn.balance : selectedBalanceRow?.cl_balance)}, requested {fmtNum(requestedDays)}.
                Check LOP conversion or override below.
              </div>
            )}

            <form onSubmit={handleApply}>
              <div className="form-grid">
                <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                  <label>Employee Name</label>
                  <select value={form.employee_pk} onChange={(e) => setForm({ ...form, employee_pk: e.target.value })} required>
                    <option value="">Select Employee...</option>
                    {(data?.all_employees || []).map((emp: any) => (
                      <option key={emp.id} value={emp.id}>{emp.employee_id} - {emp.full_name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label>Leave Date</label>
                  <input type="date" value={form.leave_date} onChange={(e) => setForm({ ...form, leave_date: e.target.value })} required />
                </div>
                <div className="form-group">
                  <label>Leave Type</label>
                  <select value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })}>
                    <option value="CL">Casual Leave (CL)</option>
                    <option value="SCL">Special Casual Leave (SCL)</option>
                    <option value="OD">On Duty (OD)</option>
                  </select>
                </div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                  <label>Full Day or Half Day</label>
                  <select value={form.day_unit} onChange={(e) => setForm({ ...form, day_unit: e.target.value })}>
                    <option value="Full Day">Full Day (1 day)</option>
                    <option value="Half Day">Half Day (0.5 day)</option>
                  </select>
                </div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                  <label>Remarks</label>
                  <textarea rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Optional remarks..." />
                </div>
              </div>

              {(shortfallWarn || isClInsufficient) && (
                <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={form.hr_confirmed_lop} onChange={(e) => setForm({ ...form, hr_confirmed_lop: e.target.checked })} />
                    Confirm converting excess leave days to LOP
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={form.allow_negative_override} onChange={(e) => setForm({ ...form, allow_negative_override: e.target.checked })} />
                    HR Override: allow negative leave balance
                  </label>
                </div>
              )}

              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setAddOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Save Leave Entry</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Leave Modal */}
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
                    <option value="CL">Casual Leave (CL)</option>
                    <option value="SCL">Special Casual Leave (SCL)</option>
                    <option value="OD">On Duty (OD)</option>
                    <option value="EL">EL</option>
                    <option value="PL">PL</option>
                    <option value="RH">RH</option>
                    <option value="LOP">LOP</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Days</label>
                  <input type="number" step="0.5" min="0.5" value={editApp.number_of_days} onChange={(e) => setEditApp({ ...editApp, number_of_days: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>From Date</label>
                  <input type="date" value={editApp.from_date} onChange={(e) => setEditApp({ ...editApp, from_date: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>To Date</label>
                  <input type="date" value={editApp.to_date} onChange={(e) => setEditApp({ ...editApp, to_date: e.target.value })} />
                </div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                  <label>Remarks</label>
                  <textarea rows={2} value={editApp.remarks || ""} onChange={(e) => setEditApp({ ...editApp, remarks: e.target.value })} />
                </div>
              </div>
              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditApp(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Update Leave Entry</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(delApp)}
        title="Delete Leave Entry"
        message={`Delete ${fmtNum(delApp?.number_of_days)}d ${delApp?.leave_type} on ${fmtDate(delApp?.from_date)} for ${delApp?.employee_name}? Balances and Monthly HR Statement will update automatically.`}
        confirmLabel="Delete"
        onConfirm={() => void handleDelete()}
        onCancel={() => setDelApp(null)}
      />
    </AppShell>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Archive } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtNum } from "@/lib/format";

export default function EmployeeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (user && id) {
      setData(await apiFetch(`/api/employees/${id}`));
    }
  }, [user, id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) {
    return (
      <AppShell pageTitle="Employee Profile">
        <div className="card">Loading employee profile...</div>
      </AppShell>
    );
  }

  const emp = data.employee;
  const toggleReveal = (k: string) => setRevealed((p) => ({ ...p, [k]: !p[k] }));

  const handleArchiveToggle = async () => {
    try {
      await apiFetch(`/api/employees/${emp.id}/archive`, { method: "POST" });
      setMsg({ type: "success", text: emp.is_archived ? "Employee restored from archive." : "Employee archived (historical data preserved)." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to update archive status." });
    }
  };

  return (
    <AppShell pageTitle={`Employee Profile — ${emp.full_name}`}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <Link href="/employees" className="btn btn-outline btn-sm">&larr; Back to Employee Directory</Link>
        {user?.is_admin && (
          <div className="action-group">
            <Link href={`/leaves/employee/${emp.id}`} className="btn btn-navy btn-sm">Leave Ledger &amp; History</Link>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => void handleArchiveToggle()}>
              <Archive size={13} /> {emp.is_archived ? "Unarchive" : "Archive"}
            </button>
            <Link href={`/employees/${emp.id}/edit`} className="btn btn-primary btn-sm">Edit Employee</Link>
          </div>
        )}
      </div>

      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="card">
        <div className="profile-header">
          {emp.photo_filename ? (
            <img src={`/api/employees/${emp.id}/photo`} alt={emp.full_name} className="profile-photo" />
          ) : (
            <div className="profile-photo-placeholder">{emp.full_name?.[0] || "E"}</div>
          )}
          <div>
            <h2 style={{ margin: 0 }}>{emp.full_name}</h2>
            <div style={{ color: "var(--muted-text)", fontSize: 13.5, marginTop: 4 }}>
              ID: <strong>{emp.employee_id}</strong> {emp.faculty_id ? `• Faculty ID: ${emp.faculty_id}` : ""} • {emp.department || "—"} • {emp.designation || "—"}
            </div>
            <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span className={`badge ${emp.employee_status === "Active" ? "badge-green" : "badge-red"}`}>{emp.employee_status}</span>
              {Boolean(emp.is_archived) && <span className="badge badge-amber">Archived</span>}
              <span className="badge badge-blue">CL Balance: {fmtNum(data.balances.cl.balance)}</span>
              <span className="badge badge-green">EL Balance: {fmtNum(data.balances.el.balance)}</span>
              <span className="badge badge-amber">Comp Off Balance: {fmtNum(data.balances.comp_off.balance)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">Personal &amp; Contact Information</h2></div>
          <div className="torii-view-grid">
            <div className="torii-view-item"><div className="torii-view-label">First / Last Name</div><div className="torii-view-val">{emp.first_name || "—"} / {emp.last_name || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Date of Birth</div><div className="torii-view-val">{fmtDate(emp.date_of_birth)}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Gender / Marital Status</div><div className="torii-view-val">{emp.gender || "—"} / {emp.marital_status || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Mobile / Emergency Contact</div><div className="torii-view-val">{emp.mobile_number || "—"} / {emp.emergency_contact_number || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Torii Email ID</div><div className="torii-view-val">{emp.torii_email || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">College / Personal Email</div><div className="torii-view-val">{emp.college_email || "—"} / {emp.personal_email || "—"}</div></div>
            <div className="torii-view-item" style={{ gridColumn: "1 / -1" }}><div className="torii-view-label">Address</div><div className="torii-view-val">{emp.address || "—"}</div></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Employment &amp; Experience Details</h2></div>
          <div className="torii-view-grid">
            <div className="torii-view-item"><div className="torii-view-label">Department / Designation</div><div className="torii-view-val">{emp.department || "—"} / {emp.designation || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Date of Joining</div><div className="torii-view-val">{fmtDate(emp.date_of_joining)}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Employment Type / Location</div><div className="torii-view-val">{emp.employment_type || "—"} / {emp.working_location || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Previous / Total Experience</div><div className="torii-view-val">{emp.previous_experience || "—"} / {emp.total_experience || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Reporting Manager</div><div className="torii-view-val">{emp.reporting_manager || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Faculty ID</div><div className="torii-view-val">{emp.faculty_id || "—"}</div></div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">Educational Qualifications</h2></div>
          <div className="torii-view-grid">
            <div className="torii-view-item"><div className="torii-view-label">UG Qualification</div><div className="torii-view-val">{emp.ug_qualification || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">UG University / Year</div><div className="torii-view-val">{emp.ug_university || "—"} ({emp.ug_passing_year || "—"})</div></div>
            <div className="torii-view-item"><div className="torii-view-label">PG Qualification</div><div className="torii-view-val">{emp.pg_qualification || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">PG University / Year</div><div className="torii-view-val">{emp.pg_university || "—"} ({emp.pg_passing_year || "—"})</div></div>
            <div className="torii-view-item" style={{ gridColumn: "1 / -1" }}><div className="torii-view-label">Additional Qualifications</div><div className="torii-view-val">{emp.additional_qualifications || "—"}</div></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Restricted &amp; Banking Information</h2></div>
          {user?.is_admin ? (
            <div className="torii-view-grid">
              <div className="torii-view-item">
                <div className="torii-view-label">PAN / Aadhaar</div>
                <div className="torii-view-val">
                  {revealed.pan ? `${emp.pan_number || "—"} / ${emp.aadhaar_number || "—"}` : `${emp.masked?.pan_number || "—"} / ${emp.masked?.aadhaar_number || "—"}`}
                  <button type="button" className="reveal-btn" style={{ marginLeft: 8 }} onClick={() => toggleReveal("pan")}>
                    {revealed.pan ? "Hide" : "Reveal"}
                  </button>
                </div>
              </div>
              <div className="torii-view-item">
                <div className="torii-view-label">PF / NPS Number</div>
                <div className="torii-view-val">
                  {revealed.pf ? (emp.pf_nps_number || "—") : (emp.masked?.pf_nps_number || "—")}
                  <button type="button" className="reveal-btn" style={{ marginLeft: 8 }} onClick={() => toggleReveal("pf")}>
                    {revealed.pf ? "Hide" : "Reveal"}
                  </button>
                </div>
              </div>
              <div className="torii-view-item">
                <div className="torii-view-label">Bank Account ({emp.bank_name || "—"})</div>
                <div className="torii-view-val">
                  {revealed.bank ? `${emp.bank_account_details || "—"} (${emp.ifsc_code || "—"})` : emp.masked?.bank_account_details || "—"}
                  <button type="button" className="reveal-btn" style={{ marginLeft: 8 }} onClick={() => toggleReveal("bank")}>
                    {revealed.bank ? "Hide" : "Reveal"}
                  </button>
                </div>
              </div>
              <div className="torii-view-item">
                <div className="torii-view-label">Branch / Pay Scale Note</div>
                <div className="torii-view-val">{emp.bank_branch || "—"} / {emp.salary_notes || "—"}</div>
              </div>
            </div>
          ) : (
            <p style={{ color: "var(--muted-text)", fontSize: 13 }}>Restricted banking and statutory details are visible to HR Administrators only.</p>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Recent Leave History</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>From</th><th>To</th><th>Type</th><th>Days</th><th>Status</th><th>Remarks</th></tr></thead>
            <tbody>
              {data.leave_history.map((l: any) => (
                <tr key={l.id}>
                  <td>{fmtDate(l.from_date)}</td>
                  <td>{fmtDate(l.to_date)}</td>
                  <td>{l.leave_type}</td>
                  <td>{fmtNum(l.number_of_days)}</td>
                  <td>{l.approval_status}</td>
                  <td>{l.remarks || l.reason || "—"}</td>
                </tr>
              ))}
              {data.leave_history.length === 0 && <tr><td colSpan={6}>No leave history yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}

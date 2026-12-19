"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtNum } from "@/lib/format";

export default function EmployeeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (user && id) {
      apiFetch(`/api/employees/${id}`).then(setData);
    }
  }, [user, id]);

  if (!data) {
    return (
      <AppShell pageTitle="Employee Profile">
        <div className="card">Loading employee profile...</div>
      </AppShell>
    );
  }

  const emp = data.employee;
  const toggleReveal = (k: string) => setRevealed((p) => ({ ...p, [k]: !p[k] }));

  return (
    <AppShell pageTitle={`Employee: ${emp.full_name}`}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <Link href="/employees" className="btn btn-outline btn-sm">&larr; Back to Employees</Link>
        {user?.is_admin && (
          <div className="action-group">
            <Link href={`/leaves/employee/${emp.id}`} className="btn btn-navy btn-sm">Leave Ledger &amp; History</Link>
            <Link href={`/employees/${emp.id}/edit`} className="btn btn-primary btn-sm">Edit Employee</Link>
          </div>
        )}
      </div>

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
              <span className="badge badge-blue">CL Balance: {fmtNum(data.balances.cl.balance)}</span>
              <span className="badge badge-green">EL Balance: {fmtNum(data.balances.el.balance)}</span>
              <span className="badge badge-amber">Comp Off Balance: {fmtNum(data.balances.comp_off.balance)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">Personal &amp; Contact Info</h2></div>
          <div className="torii-view-grid">
            <div className="torii-view-item"><div className="torii-view-label">Date of Birth</div><div className="torii-view-val">{fmtDate(emp.date_of_birth)}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Gender / Marital</div><div className="torii-view-val">{emp.gender || "—"} / {emp.marital_status || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Mobile / Emergency</div><div className="torii-view-val">{emp.mobile_number || "—"} / {emp.emergency_contact_number || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Torii Email</div><div className="torii-view-val">{emp.torii_email || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">College / Personal Email</div><div className="torii-view-val">{emp.college_email || "—"} / {emp.personal_email || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Address</div><div className="torii-view-val">{emp.address || "—"}</div></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Employment &amp; Restricted Details</h2></div>
          <div className="torii-view-grid">
            <div className="torii-view-item"><div className="torii-view-label">Date of Joining</div><div className="torii-view-val">{fmtDate(emp.date_of_joining)}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Type / Location</div><div className="torii-view-val">{emp.employment_type || "—"} / {emp.working_location || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">UG / PG</div><div className="torii-view-val">{emp.ug_qualification || "—"} / {emp.pg_qualification || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Reporting Manager</div><div className="torii-view-val">{emp.reporting_manager || "—"}</div></div>
            {user?.is_admin && (
              <>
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
                  <div className="torii-view-label">Bank A/C ({emp.bank_name || "—"})</div>
                  <div className="torii-view-val">
                    {revealed.bank ? `${emp.bank_account_details || "—"} (${emp.ifsc_code || "—"})` : emp.masked?.bank_account_details || "—"}
                    <button type="button" className="reveal-btn" style={{ marginLeft: 8 }} onClick={() => toggleReveal("bank")}>
                      {revealed.bank ? "Hide" : "Reveal"}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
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

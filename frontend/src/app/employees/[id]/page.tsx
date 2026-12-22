"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Archive } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtNum } from "@/lib/format";

type ProfileTab =
  | "personal"
  | "employment"
  | "education"
  | "confidential"
  | "attendance"
  | "leaves"
  | "documents"
  | "salary"
  | "timeline";

function computeTenure(dojStr?: string | null, lwdStr?: string | null): string {
  if (!dojStr) return "—";
  const doj = new Date(dojStr.slice(0, 10));
  const end = lwdStr ? new Date(lwdStr.slice(0, 10)) : new Date();
  if (Number.isNaN(doj.getTime()) || Number.isNaN(end.getTime()) || end < doj) return "—";
  let months = (end.getFullYear() - doj.getFullYear()) * 12 + (end.getMonth() - doj.getMonth());
  if (end.getDate() < doj.getDate()) months = Math.max(0, months - 1);
  const yrs = Math.floor(months / 12);
  const rem = months % 12;
  return `${yrs} Year${yrs !== 1 ? "s" : ""} ${rem} Month${rem !== 1 ? "s" : ""}`;
}

export default function EmployeeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<ProfileTab>("personal");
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
  const employmentDuration = computeTenure(emp.date_of_joining, data.resigned_detail?.last_working_date);

  const handleArchiveToggle = async () => {
    try {
      await apiFetch(`/api/employees/${emp.id}/archive`, { method: "POST" });
      setMsg({ type: "success", text: emp.is_archived ? "Employee restored from archive." : "Employee archived (historical data preserved)." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to update archive status." });
    }
  };

  const tabs: Array<{ key: ProfileTab; label: string; adminOnly?: boolean }> = [
    { key: "personal", label: "Personal Information" },
    { key: "employment", label: "Employment Information" },
    { key: "education", label: "Education" },
    { key: "confidential", label: "Confidential Information", adminOnly: true },
    { key: "attendance", label: "Attendance History" },
    { key: "leaves", label: "Leave History" },
    { key: "documents", label: "Documents" },
    { key: "salary", label: "Salary History", adminOnly: true },
    { key: "timeline", label: "Employment Timeline" },
  ];

  const timelineEvents: Array<{ date: string; title: string; detail: string; badge: string }> = [];
  if (emp.date_of_joining) {
    timelineEvents.push({
      date: emp.date_of_joining,
      title: "Joined Torii Minds LLP",
      detail: `${emp.designation || "Staff"} • ${emp.department || "General"}`,
      badge: "Joined",
    });
    const doj = new Date(emp.date_of_joining.slice(0, 10));
    if (!Number.isNaN(doj.getTime())) {
      const firstAnniv = new Date(doj.getFullYear() + 1, doj.getMonth(), doj.getDate());
      const annivIso = `${firstAnniv.getFullYear()}-${String(firstAnniv.getMonth() + 1).padStart(2, "0")}-${String(firstAnniv.getDate()).padStart(2, "0")}`;
      timelineEvents.push({
        date: annivIso,
        title: "First Service Anniversary (Annual 12 CL Eligible)",
        detail: "1 Year milestone",
        badge: "Anniversary",
      });
    }
  }
  if (data.resigned_detail?.resignation_date) {
    timelineEvents.push({
      date: data.resigned_detail.resignation_date,
      title: "Resignation Submitted",
      detail: data.resigned_detail.reason_for_resignation || "Resignation recorded",
      badge: "Resigned",
    });
  }
  if (data.resigned_detail?.last_working_date) {
    timelineEvents.push({
      date: data.resigned_detail.last_working_date,
      title: "Last Working Date",
      detail: `F&F Status: ${data.resigned_detail.fnf_settlement_status || "Pending"}`,
      badge: "Exit",
    });
  }
  timelineEvents.sort((a, b) => a.date.localeCompare(b.date));

  return (
    <AppShell pageTitle={`Employee Profile — ${emp.full_name}`}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <Link href="/employees" className="btn btn-outline btn-sm">&larr; Back to Employee Directory</Link>
        {user?.is_admin && (
          <div className="action-group">
            <Link href={`/leaves/employee/${emp.id}`} className="btn btn-navy btn-sm">Leave Ledger</Link>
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
              ID: <strong>{emp.employee_id}</strong> {emp.faculty_id ? `• Faculty ID: ${emp.faculty_id}` : ""} • {emp.department || "—"} • {emp.designation || "—"} • Tenure: <strong>{employmentDuration}</strong>
            </div>
            <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span className={`badge ${emp.employee_status === "Active" ? "badge-green" : "badge-red"}`}>{emp.employee_status}</span>
              {Boolean(emp.is_archived) && <span className="badge badge-amber">Archived</span>}
              <span className="badge badge-blue">CL Balance: {fmtNum(data.balances.cl.balance)}</span>
              <span className="badge badge-green">EL Balance: {fmtNum(data.balances.el.balance)}</span>
              <span className="badge">Comp Off: {fmtNum(data.balances.comp_off.balance)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="profile-tabs" role="tablist">
          {tabs
            .filter((t) => !t.adminOnly || user?.is_admin)
            .map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                className={`profile-tab-btn${tab === t.key ? " active" : ""}`}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
        </div>

        {tab === "personal" && (
          <div className="torii-view-grid">
            <div className="torii-view-item"><div className="torii-view-label">Full Name</div><div className="torii-view-val">{emp.full_name}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">First / Last Name</div><div className="torii-view-val">{emp.first_name || "—"} / {emp.last_name || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Date of Birth</div><div className="torii-view-val">{fmtDate(emp.date_of_birth)}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Gender / Marital Status</div><div className="torii-view-val">{emp.gender || "—"} / {emp.marital_status || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Mobile Number</div><div className="torii-view-val">{emp.mobile_number || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Emergency Contact</div><div className="torii-view-val">{emp.emergency_contact_number || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Torii Email</div><div className="torii-view-val">{emp.torii_email || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">College / Personal Email</div><div className="torii-view-val">{emp.college_email || "—"} / {emp.personal_email || "—"}</div></div>
            <div className="torii-view-item" style={{ gridColumn: "1 / -1" }}><div className="torii-view-label">Address</div><div className="torii-view-val">{emp.address || "—"}</div></div>
          </div>
        )}

        {tab === "employment" && (
          <div className="torii-view-grid">
            <div className="torii-view-item"><div className="torii-view-label">Employee ID</div><div className="torii-view-val">{emp.employee_id}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Faculty ID</div><div className="torii-view-val">{emp.faculty_id || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Department</div><div className="torii-view-val">{emp.department || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Designation</div><div className="torii-view-val">{emp.designation || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Employment Type</div><div className="torii-view-val">{emp.employment_type || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Date of Joining</div><div className="torii-view-val">{fmtDate(emp.date_of_joining)}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Working Location</div><div className="torii-view-val">{emp.working_location || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Reporting Manager</div><div className="torii-view-val">{emp.reporting_manager || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Previous Experience</div><div className="torii-view-val">{emp.previous_experience || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Total Experience (Computed Tenure)</div><div className="torii-view-val">{emp.total_experience || employmentDuration}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">Status</div><div className="torii-view-val">{emp.employee_status}</div></div>
          </div>
        )}

        {tab === "education" && (
          <div className="torii-view-grid">
            <div className="torii-view-item"><div className="torii-view-label">UG Qualification</div><div className="torii-view-val">{emp.ug_qualification || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">UG University / Passing Year</div><div className="torii-view-val">{emp.ug_university || "—"} ({emp.ug_passing_year || "—"})</div></div>
            <div className="torii-view-item"><div className="torii-view-label">PG Qualification</div><div className="torii-view-val">{emp.pg_qualification || "—"}</div></div>
            <div className="torii-view-item"><div className="torii-view-label">PG University / Passing Year</div><div className="torii-view-val">{emp.pg_university || "—"} ({emp.pg_passing_year || "—"})</div></div>
            <div className="torii-view-item" style={{ gridColumn: "1 / -1" }}><div className="torii-view-label">Additional Qualifications</div><div className="torii-view-val">{emp.additional_qualifications || "—"}</div></div>
          </div>
        )}

        {tab === "confidential" && user?.is_admin && (
          <div className="torii-view-grid">
            <div className="torii-view-item">
              <div className="torii-view-label">Aadhaar Number</div>
              <div className="torii-view-val">
                {revealed.aadhaar ? emp.aadhaar_number || "—" : emp.masked?.aadhaar_number || "—"}
                <button type="button" className="reveal-btn" style={{ marginLeft: 8 }} onClick={() => toggleReveal("aadhaar")}>
                  {revealed.aadhaar ? "Hide" : "Reveal"}
                </button>
              </div>
            </div>
            <div className="torii-view-item">
              <div className="torii-view-label">PAN Number</div>
              <div className="torii-view-val">
                {revealed.pan ? emp.pan_number || "—" : emp.masked?.pan_number || "—"}
                <button type="button" className="reveal-btn" style={{ marginLeft: 8 }} onClick={() => toggleReveal("pan")}>
                  {revealed.pan ? "Hide" : "Reveal"}
                </button>
              </div>
            </div>
            <div className="torii-view-item">
              <div className="torii-view-label">PF / NPS Number</div>
              <div className="torii-view-val">
                {revealed.pf ? emp.pf_nps_number || "—" : emp.masked?.pf_nps_number || "—"}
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
              <div className="torii-view-label">Bank Branch / IFSC</div>
              <div className="torii-view-val">{emp.bank_branch || "—"} / {emp.ifsc_code || "—"}</div>
            </div>
            <div className="torii-view-item">
              <div className="torii-view-label">Salary Note / Pay Scale</div>
              <div className="torii-view-val">{emp.salary_notes || "—"}</div>
            </div>
          </div>
        )}

        {tab === "attendance" && (
          <div className="table-responsive">
            <table>
              <thead><tr><th>Date</th><th>Status</th><th>Day Mode</th><th>Leave Type</th><th>Remarks</th></tr></thead>
              <tbody>
                {(data.attendance_history || []).map((a: any) => (
                  <tr key={a.id}>
                    <td>{fmtDate(a.date)}</td>
                    <td><span className="badge">{a.attendance_status}</span></td>
                    <td>{a.day_mode || "Full Day"}</td>
                    <td>{a.leave_type || "—"}</td>
                    <td>{a.remarks || "—"}</td>
                  </tr>
                ))}
                {(data.attendance_history || []).length === 0 && <tr><td colSpan={5}>No attendance entries recorded yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {tab === "leaves" && (
          <div className="table-responsive">
            <table>
              <thead><tr><th>From</th><th>To</th><th>Type</th><th>Days</th><th>Status</th><th>Remarks</th></tr></thead>
              <tbody>
                {(data.leave_history || []).map((l: any) => (
                  <tr key={l.id}>
                    <td>{fmtDate(l.from_date)}</td>
                    <td>{fmtDate(l.to_date)}</td>
                    <td>{l.leave_type}</td>
                    <td>{fmtNum(l.number_of_days)}</td>
                    <td>{l.approval_status}</td>
                    <td>{l.remarks || l.reason || "—"}</td>
                  </tr>
                ))}
                {(data.leave_history || []).length === 0 && <tr><td colSpan={6}>No leave history yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {tab === "documents" && (
          <div className="table-responsive">
            <table>
              <thead><tr><th>Category</th><th>Status</th><th>File</th><th>Remarks</th></tr></thead>
              <tbody>
                {(data.documents || []).map((d: any) => (
                  <tr key={d.id}>
                    <td><strong>{d.category}</strong></td>
                    <td><span className={`badge ${d.status === "Verified" || d.status === "Issued" ? "badge-green" : d.status === "Pending" ? "badge-amber" : "badge-blue"}`}>{d.status}</span></td>
                    <td>{d.original_filename || "Not uploaded"}</td>
                    <td>{d.remarks || "—"}</td>
                  </tr>
                ))}
                {(data.documents || []).length === 0 && <tr><td colSpan={4}>No employee document records yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {tab === "salary" && user?.is_admin && (
          <div>
            {data.salary_detail ? (
              <div className="torii-view-grid" style={{ marginBottom: 14 }}>
                <div className="torii-view-item"><div className="torii-view-label">Monthly Salary</div><div className="torii-view-val">&#8377; {fmtNum(data.salary_detail.monthly_salary)}</div></div>
                <div className="torii-view-item"><div className="torii-view-label">Annual CTC</div><div className="torii-view-val">&#8377; {fmtNum(data.salary_detail.annual_ctc)}</div></div>
                <div className="torii-view-item"><div className="torii-view-label">Effective Date</div><div className="torii-view-val">{fmtDate(data.salary_detail.effective_date)}</div></div>
                <div className="torii-view-item"><div className="torii-view-label">Remarks</div><div className="torii-view-val">{data.salary_detail.remarks || "—"}</div></div>
              </div>
            ) : (
              <p style={{ color: "var(--muted-text)", fontSize: 13 }}>No salary record saved yet. Manage salary under Salary Details.</p>
            )}
            <div className="table-responsive">
              <table>
                <thead><tr><th>Effective Date</th><th>Previous Monthly</th><th>Revised Monthly</th><th>Revised CTC</th><th>Remarks</th></tr></thead>
                <tbody>
                  {(data.salary_revisions || []).map((r: any) => (
                    <tr key={r.id}>
                      <td>{fmtDate(r.effective_date)}</td>
                      <td>&#8377; {fmtNum(r.previous_monthly)}</td>
                      <td><strong>&#8377; {fmtNum(r.revised_monthly)}</strong></td>
                      <td>&#8377; {fmtNum(r.revised_annual_ctc)}</td>
                      <td>{r.remarks || "—"}</td>
                    </tr>
                  ))}
                  {(data.salary_revisions || []).length === 0 && <tr><td colSpan={5}>No salary revisions recorded.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "timeline" && (
          <div>
            <div className="inner-panel" style={{ marginBottom: 12 }}>
              <strong>Calculated Employment Duration:</strong> {employmentDuration}
              {data.resigned_detail?.last_working_date && ` (Through ${fmtDate(data.resigned_detail.last_working_date)})`}
            </div>
            {timelineEvents.length ? (
              <ul className="event-list">
                {timelineEvents.map((ev, i) => (
                  <li key={i}>
                    <div>
                      <strong>{ev.title}</strong>
                      <div style={{ fontSize: 12, color: "var(--muted-text)" }}>{ev.detail}</div>
                    </div>
                    <span className="badge badge-blue">{fmtDate(ev.date)} • {ev.badge}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p style={{ color: "var(--muted-text)", fontSize: 13 }}>Add Date of Joining to generate the employment timeline.</p>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}

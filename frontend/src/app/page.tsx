"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { UserPlus, CalendarCheck, CalendarPlus, FileSpreadsheet } from "lucide-react";
import { AppShell, useToriiTheme } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { DonutChart, GroupedBarChart } from "@/components/Charts";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtNum } from "@/lib/format";

export default function DashboardPage() {
  const { user } = useAuth();
  const { theme } = useToriiTheme();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [data, setData] = useState<any>(null);
  const [eventTab, setEventTab] = useState<"birthdays" | "anniversaries">("birthdays");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    apiFetch(`/api/dashboard?year=${year}`)
      .then(setData)
      .catch((err) => setError(err?.message || "Failed to load dashboard."));
  }, [user, year]);

  return (
    <AppShell pageTitle="Dashboard">
      <div className="filter-bar" style={{ justifyContent: "space-between", alignItems: "center", padding: "10px 14px" }}>
        <div style={{ fontSize: 13 }}>
          <strong>As of {data ? fmtDate(data.today) : fmtDate(new Date().toISOString())}</strong>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <label style={{ fontSize: 12.5, fontWeight: 600 }}>Year:</label>
          <input
            type="number"
            min={2020}
            max={2035}
            value={year}
            onChange={(e) => setYear(Number(e.target.value) || currentYear)}
            style={{ width: 88, padding: "5px 8px" }}
          />
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      {data && (
        <>
          {/* 8 Essential Compact Summary Cards */}
          <section className="kpi-grid kpi-grid-4" aria-label="HR Summary">
            <Link href="/employees" className="kpi-card">
              <div className="kpi-label">Total Employees</div>
              <div className="kpi-value">{data.kpis.total_employees}</div>
            </Link>
            <Link href="/employees" className="kpi-card green">
              <div className="kpi-label">Active Employees</div>
              <div className="kpi-value">{data.kpis.active_employees}</div>
            </Link>
            <Link href="/resigned" className="kpi-card red">
              <div className="kpi-label">Resigned Employees</div>
              <div className="kpi-value">{data.kpis.resigned_employees}</div>
            </Link>
            <Link href="/attendance" className="kpi-card green">
              <div className="kpi-label">Present Today</div>
              <div className="kpi-value">{data.kpis.present_today}</div>
            </Link>
            <Link href="/attendance" className="kpi-card amber">
              <div className="kpi-label">On Leave Today</div>
              <div className="kpi-value">{data.kpis.on_leave_today}</div>
            </Link>
            <Link href="/leaves" className="kpi-card">
              <div className="kpi-label">Permission Leave Today</div>
              <div className="kpi-value">{data.kpis.permission_today || 0}</div>
            </Link>
            <Link href="/lop" className="kpi-card red">
              <div className="kpi-label">LOP Days ({year})</div>
              <div className="kpi-value">{fmtNum(data.kpis.lop_days)}</div>
            </Link>
            <Link href="/documents" className="kpi-card amber">
              <div className="kpi-label">Pending Documents</div>
              <div className="kpi-value">{data.kpis.pending_docs}</div>
            </Link>
          </section>

          {/* Quick Actions */}
          <div className="quick-actions-bar no-print">
            <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--muted-text)", textTransform: "uppercase" }}>
              Quick Actions
            </span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {user?.is_admin && (
                <Link href="/employees/add" className="btn btn-primary btn-sm">
                  <UserPlus size={14} /> Add Employee
                </Link>
              )}
              <Link href="/attendance" className="btn btn-outline btn-sm">
                <CalendarCheck size={14} /> Record Attendance
              </Link>
              <Link href="/leaves" className="btn btn-outline btn-sm">
                <CalendarPlus size={14} /> Record Leave
              </Link>
              <Link href="/reports/monthly-statement" className="btn btn-outline btn-sm">
                <FileSpreadsheet size={14} /> Generate Monthly Report
              </Link>
            </div>
          </div>

          <div className="grid-2" style={{ marginBottom: 16 }}>
            <div className="card" style={{ marginBottom: 0 }}>
              <div className="card-header">
                <h2 className="card-title">Monthly Attendance &amp; Leave ({year})</h2>
              </div>
              <div className="chart-box" style={{ height: 220 }}>
                <GroupedBarChart
                  labels={data.charts.monthLabels}
                  theme={theme}
                  series={[
                    { label: "Present", data: data.charts.monthlyPresent, lightColor: "#37517E", darkColor: "#FF7900" },
                    { label: "Leave", data: data.charts.monthlyLeave, lightColor: "#2E6F40", darkColor: "#4ADE80" },
                    { label: "LOP", data: data.charts.monthlyLop, lightColor: "#B91C1C", darkColor: "#D84315" },
                  ]}
                />
              </div>
            </div>

            <div className="card" style={{ marginBottom: 0 }}>
              <div className="card-header">
                <h2 className="card-title">Leave Utilisation &amp; Status</h2>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div className="chart-box" style={{ height: 220 }}>
                  <DonutChart items={data.charts.leaveBreakdown} theme={theme} />
                </div>
                <div className="chart-box" style={{ height: 220 }}>
                  <DonutChart items={data.charts.statusBreakdown} theme={theme} />
                </div>
              </div>
            </div>
          </div>

          {/* One compact Upcoming Events Card (Two Tabs: Upcoming Birthdays | Work Anniversaries) + Notifications */}
          <div className="grid-2">
            <div className="card" style={{ marginBottom: 0 }}>
              <div className="card-header">
                <h2 className="card-title">Upcoming Events</h2>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className={`profile-tab-btn${eventTab === "birthdays" ? " active" : ""}`}
                    onClick={() => setEventTab("birthdays")}
                  >
                    Upcoming Birthdays ({data.upcoming_birthdays?.length || 0})
                  </button>
                  <button
                    type="button"
                    className={`profile-tab-btn${eventTab === "anniversaries" ? " active" : ""}`}
                    onClick={() => setEventTab("anniversaries")}
                  >
                    Work Anniversaries ({data.upcoming_anniversaries?.length || 0})
                  </button>
                </div>
              </div>

              {eventTab === "birthdays" && (
                (data.upcoming_birthdays || []).length ? (
                  <ul className="event-list">
                    {data.upcoming_birthdays.slice(0, 6).map((ev: any) => (
                      <li key={ev.employee_pk}>
                        <Link href={`/employees/${ev.employee_pk}`}><strong>{ev.full_name}</strong></Link>
                        <span className="badge badge-green">{fmtDate(ev.event_date)} {ev.days_left === 0 ? "(Today)" : `(${ev.days_left}d)`}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ color: "var(--muted-text)", fontSize: 13, margin: 0 }}>No upcoming birthdays in the next 45 days.</p>
                )
              )}

              {eventTab === "anniversaries" && (
                (data.upcoming_anniversaries || []).length ? (
                  <ul className="event-list">
                    {data.upcoming_anniversaries.slice(0, 6).map((ev: any) => (
                      <li key={ev.employee_pk}>
                        <div>
                          <Link href={`/employees/${ev.employee_pk}`}><strong>{ev.full_name}</strong></Link>
                          <div style={{ fontSize: 11.5, color: "var(--muted-text)" }}>
                            {ev.years_count} Year{ev.years_count === 1 ? " (Completing 1 Year — 12 Annual CL Date)" : "s"} • Annual CL: {fmtDate(ev.annual_cl_credit_date)}
                          </div>
                        </div>
                        <span className="badge badge-blue">{fmtDate(ev.event_date)} ({ev.days_left === 0 ? "Today" : `${ev.days_left}d`})</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ color: "var(--muted-text)", fontSize: 13, margin: 0 }}>No work anniversaries in the next 45 days.</p>
                )
              )}
            </div>

            <div className="card" style={{ marginBottom: 0 }}>
              <div className="card-header">
                <h2 className="card-title">Notifications &amp; Expiry Alerts</h2>
              </div>

              {(data.upcoming_comp_off_expiries || []).length > 0 && (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--danger)", marginBottom: 6 }}>
                    Comp Off Expiring Soon (Next 14 Days)
                  </div>
                  <ul className="event-list">
                    {data.upcoming_comp_off_expiries.slice(0, 4).map((c: any) => (
                      <li key={c.id}>
                        <Link href="/comp-off"><strong>{c.full_name}</strong> ({fmtNum(c.remaining_days)}d)</Link>
                        <span className="badge badge-red">Expires {fmtDate(c.expiry_date)} ({c.days_left}d)</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(data.upcoming_cl_credits || []).length > 0 ? (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted-text)", marginBottom: 6 }}>
                    Upcoming CL Credits
                  </div>
                  <ul className="event-list">
                    {data.upcoming_cl_credits.slice(0, 4).map((ev: any) => (
                      <li key={ev.employee_pk}>
                        <Link href={`/leaves/employee/${ev.employee_pk}`}><strong>{ev.full_name}</strong> ({ev.credit_method})</Link>
                        <span className="badge badge-blue">{fmtDate(ev.credit_date)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (data.upcoming_comp_off_expiries || []).length === 0 ? (
                <p style={{ color: "var(--muted-text)", fontSize: 13, margin: 0 }}>
                  {data.kpis.pending_attendance_today > 0
                    ? `${data.kpis.pending_attendance_today} employee(s) pending daily attendance today.`
                    : "No upcoming Comp Off expiries or urgent alerts."}
                </p>
              ) : null}
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}

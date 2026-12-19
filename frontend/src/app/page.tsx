"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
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
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    apiFetch(`/api/dashboard?year=${year}`)
      .then(setData)
      .catch((err) => setError(err?.message || "Failed to load dashboard."));
  }, [user, year]);

  return (
    <AppShell pageTitle="HR Executive Dashboard">
      <div className="filter-bar" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <strong>As of {data ? fmtDate(data.today) : fmtDate(new Date().toISOString())}</strong>
          <span style={{ color: "var(--muted-text)", fontSize: 12.5, marginLeft: 8 }}>
            All KPIs and charts reflect live database records.
          </span>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <label style={{ fontSize: 12.5, fontWeight: 600 }}>Year:</label>
          <input
            type="number"
            min={2020}
            max={2035}
            value={year}
            onChange={(e) => setYear(Number(e.target.value) || currentYear)}
            style={{ width: 92, padding: "6px 10px", borderRadius: 8, border: "1px solid var(--input-border)" }}
          />
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      {data && (
        <>
          <section className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Total Employees</div>
              <div className="kpi-value">{data.kpis.total_employees}</div>
              <div className="kpi-sub">All non-archived records</div>
            </div>
            <div className="kpi-card green">
              <div className="kpi-label">Active Employees</div>
              <div className="kpi-value">{data.kpis.active_employees}</div>
              <div className="kpi-sub">Currently on active roll</div>
            </div>
            <div className="kpi-card red">
              <div className="kpi-label">Resigned Employees</div>
              <div className="kpi-value">{data.kpis.resigned_employees}</div>
              <div className="kpi-sub">Historical data preserved</div>
            </div>
            <div className="kpi-card blue">
              <div className="kpi-label">New Joiners (30d)</div>
              <div className="kpi-value">{data.kpis.new_joiners}</div>
              <div className="kpi-sub">Joined in past 30 days</div>
            </div>
            <div className="kpi-card green">
              <div className="kpi-label">Present Today</div>
              <div className="kpi-value">{data.kpis.present_today}</div>
              <div className="kpi-sub">Present / WFH / OOD today</div>
            </div>
            <div className="kpi-card amber">
              <div className="kpi-label">On Leave Today</div>
              <div className="kpi-value">{data.kpis.on_leave_today}</div>
              <div className="kpi-sub">Attendance or leave entry</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Casual Leaves ({year})</div>
              <div className="kpi-value">{fmtNum(data.kpis.cl_taken)}</div>
              <div className="kpi-sub">Approved CL days taken</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Comp Off Availed ({year})</div>
              <div className="kpi-value">{fmtNum(data.kpis.comp_off_availed)}</div>
              <div className="kpi-sub">Utilised compensatory days</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Earned Leaves ({year})</div>
              <div className="kpi-value">{fmtNum(data.kpis.el_taken)}</div>
              <div className="kpi-sub">Approved EL days taken</div>
            </div>
            <div className="kpi-card red">
              <div className="kpi-label">Total LOP Days ({year})</div>
              <div className="kpi-value">{fmtNum(data.kpis.lop_days)}</div>
              <div className="kpi-sub">Payroll loss-of-pay days</div>
            </div>
            <div className="kpi-card amber">
              <div className="kpi-label">Pending Documents</div>
              <div className="kpi-value">{data.kpis.pending_docs}</div>
              <div className="kpi-sub">Awaiting submission/verification</div>
            </div>
          </section>

          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Monthly Attendance &amp; Leave Trend ({year})</h2>
              </div>
              <div className="chart-box">
                <GroupedBarChart
                  labels={data.charts.monthLabels}
                  theme={theme}
                  series={[
                    { label: "Present Days", data: data.charts.monthlyPresent, lightColor: "#37517E", darkColor: "#FF7900" },
                    { label: "Leave Days", data: data.charts.monthlyLeave, lightColor: "#2E6F40", darkColor: "#2E6F40" },
                    { label: "LOP Days", data: data.charts.monthlyLop, lightColor: "#B91C1C", darkColor: "#D84315" },
                  ]}
                />
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Leave Utilisation Breakdown ({year})</h2>
              </div>
              <div className="chart-box">
                <DonutChart items={data.charts.leaveBreakdown} theme={theme} />
              </div>
            </div>
          </div>

          <div className="grid-3">
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Employee Status</h2>
              </div>
              <div className="chart-box" style={{ height: 220 }}>
                <DonutChart items={data.charts.statusBreakdown} theme={theme} />
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Upcoming Birthdays</h2>
                <span className="badge badge-blue">Next 45 Days</span>
              </div>
              {data.upcoming_birthdays.length ? (
                <ul className="event-list">
                  {data.upcoming_birthdays.map((ev: any) => (
                    <li key={ev.employee_pk}>
                      <div>
                        <Link href={`/employees/${ev.employee_pk}`}>
                          <strong>{ev.full_name}</strong>
                        </Link>
                        <div style={{ fontSize: 12, color: "var(--muted-text)" }}>{ev.department || ev.employee_id}</div>
                      </div>
                      <span className="badge badge-green">
                        {fmtDate(ev.event_date)} {ev.days_left === 0 ? "(Today!)" : `(${ev.days_left}d)`}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p style={{ color: "var(--muted-text)", fontSize: 13 }}>No upcoming birthdays in the next 45 days.</p>
              )}
            </div>

            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Work Anniversaries</h2>
                <span className="badge badge-amber">Next 45 Days</span>
              </div>
              {data.upcoming_anniversaries.length ? (
                <ul className="event-list">
                  {data.upcoming_anniversaries.map((ev: any) => (
                    <li key={ev.employee_pk}>
                      <div>
                        <Link href={`/employees/${ev.employee_pk}`}>
                          <strong>{ev.full_name}</strong>
                        </Link>
                        <div style={{ fontSize: 12, color: "var(--muted-text)" }}>{ev.years_count} Year(s)</div>
                      </div>
                      <span className="badge badge-blue">
                        {fmtDate(ev.event_date)} {ev.days_left === 0 ? "(Today!)" : `(${ev.days_left}d)`}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p style={{ color: "var(--muted-text)", fontSize: 13 }}>No upcoming work anniversaries in the next 45 days.</p>
              )}
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}

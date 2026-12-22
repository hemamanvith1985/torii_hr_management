"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { AttendanceTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { MONTHS, fmtDate } from "@/lib/format";

export default function AttendanceCalendarPage() {
  const { user } = useAuth();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [data, setData] = useState<any>(null);
  const [selectedDay, setSelectedDay] = useState<any>(null);
  const [dayType, setDayType] = useState("Holiday");
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    setData(await apiFetch(`/api/attendance/calendar?year=${year}&month=${month}`));
  }, [year, month]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const openDay = (d: any) => {
    if (!user?.is_admin) return;
    setSelectedDay(d);
    setDayType(d.day_type || "Working Day");
    setTitle(d.title || "");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDay) return;
    try {
      await apiFetch("/api/attendance/calendar", {
        method: "POST",
        body: JSON.stringify({ date: selectedDay.date, day_type: dayType, title }),
      });
      setMsg({ type: "success", text: `Saved ${fmtDate(selectedDay.date)} as ${dayType}.` });
      setSelectedDay(null);
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save calendar day." });
    }
  };

  const blanks = Array.from({ length: data?.first_weekday || 0 });

  return (
    <AppShell pageTitle={`Attendance Calendar — ${MONTHS[month - 1]} ${year}`}>
      <AttendanceTabs active="calendar" />
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field" style={{ maxWidth: 160 }}>
          <label>Month</label>
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </div>
        <div className="field" style={{ maxWidth: 110 }}>
          <label>Year</label>
          <input type="number" min={2020} max={2035} value={year} onChange={(e) => setYear(Number(e.target.value) || year)} />
        </div>
        {data?.summary && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginLeft: "auto" }}>
            <span className="badge badge-green">Working Days: {data.summary.working_days}</span>
            <span className="badge badge-red">Holidays: {data.summary.holidays}</span>
            <span className="badge badge-blue">Weekly Offs: {data.summary.weekly_offs}</span>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{MONTHS[month - 1]} {year} — Holidays &amp; Working Days</h2>
          {user?.is_admin && (
            <span style={{ fontSize: 12.5, color: "var(--muted-text)" }}>Click any date to mark Working Day, Holiday, or Weekly Off</span>
          )}
        </div>

        <div className="cal-grid" style={{ marginBottom: 6 }}>
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} className="cal-head">{d}</div>
          ))}
        </div>

        <div className="cal-grid">
          {blanks.map((_, i) => (
            <div key={`b-${i}`} className="cal-cell is-empty" />
          ))}
          {(data?.days || []).map((d: any) => (
            <button
              key={d.date}
              type="button"
              onClick={() => openDay(d)}
              className={`cal-cell${d.day_type === "Holiday" ? " is-holiday" : d.day_type === "Weekly Off" ? " is-off" : ""}`}
            >
              <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center" }}>
                <span className="cal-day-num">{d.day}</span>
                {d.recorded_count > 0 && <span className="badge badge-green">{d.recorded_count}</span>}
              </div>
              <div className="cal-day-label">
                {d.day_type === "Holiday" ? (d.title || "Holiday") : d.day_type === "Weekly Off" ? (d.title || "Weekly Off") : "Working"}
              </div>
            </button>
          ))}
        </div>
      </div>

      {selectedDay && (
        <div className="torii-modal-backdrop" onClick={() => setSelectedDay(null)}>
          <div className="torii-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header">
              <h3 className="torii-modal-title">{fmtDate(selectedDay.date)}</h3>
              <button type="button" className="torii-modal-close" onClick={() => setSelectedDay(null)}>&times;</button>
            </div>
            <form onSubmit={handleSave}>
              <div className="form-group" style={{ marginBottom: 12 }}>
                <label>Day Type</label>
                <select value={dayType} onChange={(e) => setDayType(e.target.value)}>
                  <option value="Working Day">Working Day</option>
                  <option value="Holiday">Holiday</option>
                  <option value="Weekly Off">Weekly Off</option>
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 14 }}>
                <label>Holiday / Note (Optional)</label>
                <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Republic Day" />
              </div>
              <div className="torii-modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelectedDay(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm">Save Day</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}

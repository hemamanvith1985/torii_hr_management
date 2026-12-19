"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { apiFetch } from "@/lib/api";
import { fmtDate, fmtNum } from "@/lib/format";

export default function LeaveEmployeeManagePage() {
  const { id } = useParams<{ id: string }>();
  const { user, refreshAuth } = useAuth();
  const [year, setYear] = useState(new Date().getFullYear());
  const [data, setData] = useState<any>(null);
  const [openings, setOpenings] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/leaves/employee/${id}?year=${year}`);
    setData(res);
    const nextOpen: Record<string, string> = {};
    ["CL", "EL", "PL", "RH", "SCL"].forEach((c) => {
      nextOpen[c] = String(res.openings?.[c] ?? 0);
    });
    setOpenings(nextOpen);
  }, [id, year]);

  useEffect(() => {
    if (user && id) void load();
  }, [user, id, load]);

  const saveOpenings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/leaves/employee/${id}/openings`, {
        method: "POST",
        body: JSON.stringify({ year, openings }),
      });
      setMsg({ type: "success", text: `Opening balances saved for ${year}.` });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save openings." });
    }
  };

  const handleClearYear = async () => {
    setConfirmClear(false);
    try {
      await apiFetch(`/api/leaves/employee/${id}/clear`, {
        method: "POST",
        body: JSON.stringify({ year, next: "leave" }),
      });
      setMsg({ type: "success", text: `Moved ${year} leave records to Recycle Bin.` });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Clear failed." });
    }
  };

  if (!data) return <AppShell pageTitle="Employee Leave Ledger"><div className="card">Loading...</div></AppShell>;

  return (
    <AppShell pageTitle={`Leave Ledger — ${data.employee.full_name} (${year})`}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <Link href={`/leaves?year=${year}`} className="btn btn-outline btn-sm">&larr; Back to Leave Management</Link>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="number" value={year} min={2020} max={2035} onChange={(e) => setYear(Number(e.target.value) || year)} style={{ width: 90, padding: "6px 8px" }} />
          {user?.is_admin && (
            <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmClear(true)}>
              <Trash2 size={13} /> Clear {year} Leave Bundle
            </button>
          )}
        </div>
      </div>

      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Service Eligibility &amp; Balances ({year})</h2>
          <span className="badge badge-blue">{data.service.eligibility_label}</span>
        </div>
        <div className="torii-view-grid">
          <div className="torii-view-item"><div className="torii-view-label">Date of Joining</div><div className="torii-view-val">{fmtDate(data.employee.date_of_joining)}</div></div>
          <div className="torii-view-item"><div className="torii-view-label">Completed Service</div><div className="torii-view-val">{data.service.duration_label}</div></div>
          <div className="torii-view-item"><div className="torii-view-label">CL Credit Method</div><div className="torii-view-val">{data.service.credit_method}</div></div>
          <div className="torii-view-item"><div className="torii-view-label">Next CL Credit Date</div><div className="torii-view-val">{fmtDate(data.service.next_cl_credit_date)} (+{fmtNum(data.service.next_cl_credit_amount)})</div></div>
        </div>
      </div>

      {user?.is_admin && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Edit Opening Balances ({year})</h2></div>
          <form onSubmit={saveOpenings} className="filter-bar" style={{ marginBottom: 0 }}>
            {["CL", "EL", "PL", "RH", "SCL"].map((code) => (
              <div key={code} className="field" style={{ maxWidth: 120 }}>
                <label>{code} Opening</label>
                <input type="number" step="0.5" value={openings[code] ?? "0"} onChange={(e) => setOpenings({ ...openings, [code]: e.target.value })} />
              </div>
            ))}
            <button type="submit" className="btn btn-primary btn-sm">Save Openings</button>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-header"><h2 className="card-title">12-Month Casual Leave Ledger ({year})</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Month</th><th>Opening</th><th>Credited</th><th>Available</th><th>Utilised</th><th>Closing Balance</th></tr></thead>
            <tbody>
              {data.cl_ledger.map((r: any) => (
                <tr key={r.month}>
                  <td><strong>{r.month_name}</strong></td>
                  <td>{fmtNum(r.opening_balance)}</td>
                  <td>{fmtNum(r.credited)}</td>
                  <td>{fmtNum(r.available)}</td>
                  <td>{fmtNum(r.utilised)}</td>
                  <td><strong>{fmtNum(r.closing_balance)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmActionModal
        open={confirmClear}
        title={`Clear ${year} Leave Bundle`}
        message={`Move all ${year} opening balances, credits, and leave entries for ${data.employee.full_name} to Recycle Bin?`}
        onConfirm={() => void handleClearYear()}
        onCancel={() => setConfirmClear(false)}
      />
    </AppShell>
  );
}

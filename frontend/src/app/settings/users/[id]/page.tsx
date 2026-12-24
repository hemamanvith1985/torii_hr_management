"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/lib/api";

export default function EditUserPermissionsPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [form, setForm] = useState<any>(null);
  const [newPassword, setNewPassword] = useState("");
  const [showPw, setShowPw] = useState(true);
  const [error, setError] = useState("");
  const [pwMsg, setPwMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  useEffect(() => {
    apiFetch(`/api/settings/users/${id}`)
      .then((res) => setForm(res.user))
      .catch((err) => setError(err?.message || "Failed to load user details."));
  }, [id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await apiFetch(`/api/settings/users/${id}`, { method: "PUT", body: JSON.stringify(form) });
      router.push("/settings");
    } catch (err: any) {
      setError(err?.message || "Failed to update permissions.");
    }
  };

  const generateUserPassword = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#$%!";
    const arr = new Uint32Array(12);
    window.crypto.getRandomValues(arr);
    setNewPassword(Array.from(arr, (n) => chars[n % chars.length]).join(""));
    setShowPw(true);
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPassword.length < 6) {
      setPwMsg({ type: "danger", text: "New password must be at least 6 characters long." });
      return;
    }
    try {
      const res = await apiFetch<{ message: string }>(`/api/settings/users/${id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ new_password: newPassword }),
      });
      setPwMsg({ type: "success", text: res.message || "User password regenerated successfully." });
    } catch (err: any) {
      setPwMsg({ type: "danger", text: err?.message || "Failed to reset user password." });
    }
  };

  if (!form && !error) return <AppShell pageTitle="User Permissions"><div className="card">Loading...</div></AppShell>;
  if (!form) return <AppShell pageTitle="User Permissions"><div className="alert alert-danger">{error}</div></AppShell>;

  const permFields = [
    ["can_view_dashboard", "Dashboard"],
    ["can_view_employees", "Employees"],
    ["can_view_attendance", "Daily Attendance"],
    ["can_view_leave", "Leave Management"],
    ["can_view_comp_off", "Comp Off"],
    ["can_view_lop", "LOP Management"],
    ["can_view_reports", "Reports"],
    ["can_view_resigned", "Resigned Employees"],
    ["can_view_documents", "Employee Documents"],
  ];

  return (
    <AppShell pageTitle={`User Permissions — ${form.email}`}>
      <div style={{ marginBottom: 14 }}><Link href="/settings" className="btn btn-outline btn-sm">&larr; Back to Settings</Link></div>
      {error && <div className="alert alert-danger">{error}</div>}
      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">{form.full_name} ({form.email})</h2></div>
          <form onSubmit={handleSave}>
            <div className="form-grid" style={{ marginBottom: 14 }}>
              <div className="form-group">
                <label>Role</label>
                <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  <option value="NORMAL">Normal User (Read-Only)</option>
                  <option value="ADMIN">Admin (Full HR Access)</option>
                </select>
              </div>
              <div className="form-group">
                <label>Account Active</label>
                <select value={form.is_active ? "1" : "0"} onChange={(e) => setForm({ ...form, is_active: e.target.value === "1" })}>
                  <option value="1">Active</option>
                  <option value="0">Disabled</option>
                </select>
              </div>
            </div>
            <div className="policy-modal-checks">
              {permFields.map(([k, lbl]) => (
                <label key={k} className="policy-check-item">
                  <input type="checkbox" checked={Boolean(form[k])} onChange={(e) => setForm({ ...form, [k]: e.target.checked })} />
                  <span>{lbl}</span>
                </label>
              ))}
            </div>
            <button type="submit" className="btn btn-primary" style={{ marginTop: 16 }}>Save Permissions</button>
          </form>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Reset / Regenerate Password</h2></div>
          {pwMsg && <div className={`alert alert-${pwMsg.type}`}>{pwMsg.text}</div>}
          <form onSubmit={handleResetPassword}>
            <div className="form-group" style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <label style={{ marginBottom: 0 }}>New Password</label>
                <button type="button" className="btn btn-outline btn-sm" onClick={generateUserPassword}>
                  Generate Strong Password
                </button>
              </div>
              <div className="pw-wrap">
                <input
                  type={showPw ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  minLength={6}
                  required
                  placeholder="Enter new password or click Generate"
                />
                <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)}>
                  {showPw ? "Hide" : "Show"}
                </button>
              </div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm">Save New Password</button>
          </form>
        </div>
      </div>
    </AppShell>
  );
}

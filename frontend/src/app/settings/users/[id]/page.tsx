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
  const [error, setError] = useState("");

  useEffect(() => {
    apiFetch(`/api/settings/users/${id}`).then((res) => setForm(res.user));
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

  if (!form) return <AppShell pageTitle="User Permissions"><div className="card">Loading...</div></AppShell>;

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
      <div className="card" style={{ maxWidth: 640 }}>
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
    </AppShell>
  );
}

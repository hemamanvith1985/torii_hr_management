"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function SettingsPage() {
  const { user, recycleBinCount } = useAuth();
  const [data, setData] = useState<any>(null);
  const [sysForm, setSysForm] = useState({ company_name: "Torii Minds LLP", session_timeout_minutes: 30, auto_backup_enabled: true, custom_backup_dir: "" });
  const [newUser, setNewUser] = useState({ email: "", full_name: "", password: "", role: "NORMAL" });
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = async () => {
    const res = await apiFetch("/api/settings");
    setData(res);
    if (res.sys_settings) {
      setSysForm({
        company_name: res.sys_settings.company_name || "Torii Minds LLP",
        session_timeout_minutes: res.sys_settings.session_timeout_minutes || 30,
        auto_backup_enabled: Boolean(res.sys_settings.auto_backup_enabled),
        custom_backup_dir: res.sys_settings.custom_backup_dir || "",
      });
    }
  };

  useEffect(() => { if (user?.is_admin) void load(); }, [user]);

  if (user && !user.is_admin) {
    return <AppShell pageTitle="Restricted"><div className="alert alert-danger">Settings &amp; Admin controls are restricted to HR Administrators.</div></AppShell>;
  }

  const saveSys = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/settings/system", { method: "PUT", body: JSON.stringify(sysForm) });
      setMsg({ type: "success", text: "System settings updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save settings." });
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/settings/users", { method: "POST", body: JSON.stringify(newUser) });
      setMsg({ type: "success", text: `User account created for ${newUser.email}.` });
      setNewUser({ email: "", full_name: "", password: "", role: "NORMAL" });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "User creation failed." });
    }
  };

  return (
    <AppShell pageTitle="Settings & Admin Controls">
      <div className="settings-subnav">
        <Link href="/settings" className="settings-tab active">System &amp; User Permissions</Link>
        <Link href="/settings/leave-configuration" className="settings-tab">Leave Configuration</Link>
        <Link href="/settings/recycle-bin" className="settings-tab">Recycle Bin{recycleBinCount ? ` (${recycleBinCount})` : ""}</Link>
      </div>

      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">System &amp; Security Settings</h2></div>
          <form onSubmit={saveSys}>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Company Name</label>
              <input value={sysForm.company_name} onChange={(e) => setSysForm({ ...sysForm, company_name: e.target.value })} />
            </div>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Session Idle Timeout (Minutes)</label>
              <input type="number" min={5} value={sysForm.session_timeout_minutes} onChange={(e) => setSysForm({ ...sysForm, session_timeout_minutes: Number(e.target.value) })} />
            </div>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Custom Backup Folder (Optional)</label>
              <input value={sysForm.custom_backup_dir} onChange={(e) => setSysForm({ ...sysForm, custom_backup_dir: e.target.value })} placeholder="Default: %LOCALAPPDATA%\ToriiHRMS\backups" />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, marginBottom: 12 }}>
              <input type="checkbox" checked={sysForm.auto_backup_enabled} onChange={(e) => setSysForm({ ...sysForm, auto_backup_enabled: e.target.checked })} />
              Enable Automatic Daily Backup
            </label>
            <button type="submit" className="btn btn-primary btn-sm">Save System Settings</button>
          </form>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">Create User Account</h2></div>
          <form onSubmit={createUser}>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Full Name *</label>
              <input value={newUser.full_name} onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })} required />
            </div>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Email *</label>
              <input type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} required />
            </div>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Password (min 6 chars) *</label>
              <input type="password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} required minLength={6} />
            </div>
            <div className="form-group" style={{ marginBottom: 12 }}>
              <label>Role</label>
              <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
                <option value="NORMAL">Normal User (Read-Only Permitted Modules)</option>
                <option value="ADMIN">Admin (Full HR Access)</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary btn-sm">Create User</button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">User Accounts &amp; Module Permissions</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Active</th><th>Actions</th></tr></thead>
            <tbody>
              {(data?.users || []).map((u: any) => (
                <tr key={u.id}>
                  <td><strong>{u.full_name}</strong></td>
                  <td>{u.email}</td>
                  <td><span className={`badge ${u.role === "ADMIN" ? "badge-blue" : ""}`}>{u.role}</span></td>
                  <td><span className={`badge ${u.is_active ? "badge-green" : "badge-red"}`}>{u.is_active ? "Active" : "Inactive"}</span></td>
                  <td><Link href={`/settings/users/${u.id}`} className="btn btn-outline btn-sm">Manage Permissions</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Recent Security &amp; Activity Audit Log</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>User</th><th>Action</th><th>Module / Model</th><th>Summary</th><th>Date</th></tr></thead>
            <tbody>
              {(data?.recent_logs || []).map((l: any) => (
                <tr key={l.id}>
                  <td><strong>{l.username_snapshot || "System"}</strong></td>
                  <td><span className="badge">{l.action}</span></td>
                  <td>{l.model_name || "—"}</td>
                  <td>{l.summary}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}

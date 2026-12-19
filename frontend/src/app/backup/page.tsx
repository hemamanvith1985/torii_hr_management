"use client";

import React, { useEffect, useState } from "react";
import { Database, Download, RotateCcw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function BackupRestorePage() {
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [password, setPassword] = useState("");
  const [includeDocs, setIncludeDocs] = useState(true);
  const [notes, setNotes] = useState("");
  const [restoreId, setRestoreId] = useState("");
  const [restorePw, setRestorePw] = useState("");
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = async () => {
    setData(await apiFetch("/api/backup"));
  };

  useEffect(() => { if (user?.is_admin) void load(); }, [user]);

  if (user && !user.is_admin) {
    return <AppShell pageTitle="Restricted"><div className="alert alert-danger">Backup &amp; Restore is restricted to HR Administrators.</div></AppShell>;
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await apiFetch<{ backup: any }>("/api/backup/create", {
        method: "POST",
        body: JSON.stringify({ password, include_documents: includeDocs, notes }),
      });
      setMsg({ type: "success", text: `Backup created: ${res.backup.filename}` });
      setPassword("");
      setNotes("");
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Backup failed." });
    }
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const fd = new FormData();
    if (restoreFile) fd.append("backup_file", restoreFile);
    if (restoreId) fd.append("backup_id", restoreId);
    fd.append("restore_password", restorePw);
    fd.append("confirm_restore", confirmRestore ? "true" : "false");
    try {
      const res = await apiFetch<{ safety_backup: string }>("/api/backup/restore", { method: "POST", body: fd });
      setMsg({ type: "success", text: `Backup restored! Pre-restore safety snapshot saved as ${res.safety_backup}.` });
      setConfirmRestore(false);
      setRestorePw("");
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Restore failed." });
    }
  };

  return (
    <AppShell pageTitle="Backup & Restore">
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title"><Database size={16} /> Create Manual Backup</h2></div>
          <p style={{ fontSize: 12.5, color: "var(--muted-text)", marginTop: 0 }}>
            Saves local SQLite database + employee documents &amp; photos outside the workspace ({data?.backups_dir || "ToriiHRMS/backups"}).
          </p>
          <form onSubmit={handleCreate}>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Optional Encryption Password (AES-256-GCM)</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leave blank for standard ZIP" />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, marginBottom: 10 }}>
              <input type="checkbox" checked={includeDocs} onChange={(e) => setIncludeDocs(e.target.checked)} />
              Include uploaded Employee Documents &amp; Photos
            </label>
            <div className="form-group" style={{ marginBottom: 12 }}>
              <label>Backup Notes</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Monthly payroll backup" />
            </div>
            <button type="submit" className="btn btn-primary btn-sm">Create Backup Now</button>
          </form>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title"><RotateCcw size={16} /> Restore from Backup</h2></div>
          <p style={{ fontSize: 12.5, color: "var(--muted-text)", marginTop: 0 }}>
            Automatically takes a Pre-Restore Safety Snapshot and verifies SQLite integrity before overwriting.
          </p>
          <form onSubmit={handleRestore}>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Select From History</label>
              <select value={restoreId} onChange={(e) => setRestoreId(e.target.value)}>
                <option value="">— Or upload a ZIP file below —</option>
                {(data?.history || []).map((h: any) => (
                  <option key={h.id} value={h.id}>{h.filename} ({h.backup_type})</option>
                ))}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Or Upload Backup Archive (.zip / .enc.zip)</label>
              <input type="file" accept=".zip" onChange={(e) => setRestoreFile(e.target.files?.[0] || null)} />
            </div>
            <div className="form-group" style={{ marginBottom: 10 }}>
              <label>Decryption Password (if encrypted)</label>
              <input type="password" value={restorePw} onChange={(e) => setRestorePw(e.target.value)} />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700, color: "var(--danger)", marginBottom: 12 }}>
              <input type="checkbox" checked={confirmRestore} onChange={(e) => setConfirmRestore(e.target.checked)} required />
              I confirm restoring this backup (overwrites current live data after safety snapshot)
            </label>
            <button type="submit" className="btn btn-danger btn-sm">Restore Selected Backup</button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Backup History ({data?.history?.length || 0})</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Filename</th><th>Type</th><th>Encrypted</th><th>Docs Included</th><th>Size</th><th>Date</th><th>Download</th></tr></thead>
            <tbody>
              {(data?.history || []).map((h: any) => (
                <tr key={h.id}>
                  <td><strong>{h.filename}</strong></td>
                  <td><span className="badge">{h.backup_type}</span></td>
                  <td>{h.is_encrypted ? "AES Encrypted" : "Standard ZIP"}</td>
                  <td>{h.includes_documents ? "Yes" : "DB Only"}</td>
                  <td>{(Number(h.size_bytes || 0) / 1024).toFixed(1)} KB</td>
                  <td>{fmtDate(h.created_at)}</td>
                  <td><a href={`/api/backup/${h.id}/download`} className="btn btn-outline btn-sm"><Download size={13} /> Download</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}

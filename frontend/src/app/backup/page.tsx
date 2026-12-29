"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Database, Download, RotateCcw, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { SettingsTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import type { RecycleBinItem } from "@/types/hrms";

export default function BackupRestorePage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [password, setPassword] = useState("");
  const [includeDocs, setIncludeDocs] = useState(true);
  const [notes, setNotes] = useState("");
  const [restoreId, setRestoreId] = useState("");
  const [restorePw, setRestorePw] = useState("");
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);
  const [binConfirm, setBinConfirm] = useState<{
    open: boolean;
    itemId: number;
    mode: "restore" | "purge" | "bulk-restore" | "bulk-delete" | "delete-all";
    title: string;
    msg: string;
  }>({
    open: false,
    itemId: 0,
    mode: "restore",
    title: "",
    msg: "",
  });

  const load = async () => {
    setData(await apiFetch("/api/backup"));
    setSelectedIds([]);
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

  const handleBinAction = async (security?: { password: string; confirmText: string }) => {
    const { itemId, mode } = binConfirm;
    setBinConfirm((s) => ({ ...s, open: false }));
    try {
      let res: { message: string };
      if (mode === "bulk-restore") {
        res = await apiFetch<{ message: string }>("/api/settings/recycle-bin/bulk-restore", {
          method: "POST",
          body: JSON.stringify({ ids: selectedIds }),
        });
      } else if (mode === "bulk-delete") {
        res = await apiFetch<{ message: string }>("/api/settings/recycle-bin/bulk-delete", {
          method: "POST",
          body: JSON.stringify({ ids: selectedIds, force: true, admin_password: security?.password || "" }),
        });
      } else if (mode === "delete-all") {
        res = await apiFetch<{ message: string }>("/api/settings/recycle-bin/bulk-delete", {
          method: "POST",
          body: JSON.stringify({ delete_all: true, force: true, admin_password: security?.password || "" }),
        });
      } else {
        const url = mode === "restore" ? `/api/settings/recycle-bin/${itemId}/restore` : `/api/settings/recycle-bin/${itemId}/permanent-delete`;
        res = await apiFetch<{ message: string }>(url, { method: "POST" });
      }
      setMsg({ type: "success", text: res.message });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Action failed." });
    }
  };

  const deletedItems: RecycleBinItem[] = data?.deleted_items || [];
  const allSelected = deletedItems.length > 0 && selectedIds.length === deletedItems.length;
  const toggleAll = () => setSelectedIds(allSelected ? [] : deletedItems.map((it) => it.id));
  const toggleOne = (id: number) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <AppShell pageTitle="Backup & Restore">
      <SettingsTabs active="backup" />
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

      {/* Deleted Employees & Records Restore Panel */}
      <div className="card">
        <div className="card-header" style={{ flexWrap: "wrap", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h2 className="card-title">Deleted Records &amp; Restore (Recycle Bin)</h2>
            <span className="badge badge-amber">{deletedItems.length}</span>
          </div>
          <div className="action-group" style={{ flexWrap: "wrap" }}>
            {deletedItems.length > 0 && (
              <>
                <button type="button" className="btn btn-outline btn-sm" onClick={toggleAll}>
                  {allSelected ? "Deselect All" : "Select All"}
                </button>
                {selectedIds.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn btn-success btn-sm"
                      onClick={() =>
                        setBinConfirm({
                          open: true,
                          itemId: 0,
                          mode: "bulk-restore",
                          title: "Restore Selected Records",
                          msg: `Restore ${selectedIds.length} selected record(s) from the Recycle Bin?`,
                        })
                      }
                    >
                      <RotateCcw size={13} /> Restore Selected ({selectedIds.length})
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        setBinConfirm({
                          open: true,
                          itemId: 0,
                          mode: "bulk-delete",
                          title: "Permanently Delete Selected",
                          msg: `Permanently delete ${selectedIds.length} selected record(s) including any linked history? This cannot be undone.`,
                        })
                      }
                    >
                      <Trash2 size={13} /> Delete Selected ({selectedIds.length})
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() =>
                    setBinConfirm({
                      open: true,
                      itemId: 0,
                      mode: "delete-all",
                      title: "Delete All Recycle Bin Records",
                      msg: `Permanently delete ALL ${deletedItems.length} record(s) in the Recycle Bin (including any linked history)? This cannot be undone.`,
                    })
                  }
                >
                  <Trash2 size={13} /> Delete All
                </button>
              </>
            )}
            <Link href="/settings/recycle-bin" className="btn btn-outline btn-sm">
              Open Full Recycle Bin
            </Link>
          </div>
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th style={{ width: 38, textAlign: "center" }}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    disabled={deletedItems.length === 0}
                    aria-label="Select All Deleted Records"
                  />
                </th>
                <th>Module</th>
                <th>Deleted Record</th>
                <th>Details</th>
                <th>Deleted By</th>
                <th>Deleted On</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {deletedItems.map((it) => {
                const blocked = (it.blockers || []).length > 0;
                const checked = selectedIds.includes(it.id);
                return (
                  <tr key={it.id}>
                    <td style={{ textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOne(it.id)}
                        aria-label={`Select ${it.display_title}`}
                      />
                    </td>
                    <td><span className="badge">{it.module_label}</span></td>
                    <td><strong>{it.display_title}</strong></td>
                    <td style={{ fontSize: 12.5 }}>{it.details_summary}</td>
                    <td>{it.username_snapshot || "System"}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDate(it.deleted_at)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div className="action-group">
                        <button
                          type="button"
                          className="btn btn-success btn-sm"
                          onClick={() =>
                            setBinConfirm({
                              open: true,
                              itemId: it.id,
                              mode: "restore",
                              title: "Restore Deleted Record",
                              msg: `Restore '${it.display_title}' back to ${it.module_label}?`,
                            })
                          }
                        >
                          <RotateCcw size={13} /> Restore
                        </button>
                        {blocked ? (
                          <span className="badge badge-amber" title={(it.blockers || []).join(" ")}>
                            Linked History Protected
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() =>
                              setBinConfirm({
                                open: true,
                                itemId: it.id,
                                mode: "purge",
                                title: "Permanently Delete Record",
                                msg: `Permanently delete '${it.display_title}'? This cannot be undone.`,
                              })
                            }
                          >
                            <Trash2 size={13} /> Delete Forever
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {deletedItems.length === 0 && (
                <tr>
                  <td colSpan={7}>No deleted employees or records awaiting restore.</td>
                </tr>
              )}
            </tbody>
          </table>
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

      <ConfirmActionModal
        open={binConfirm.open}
        title={binConfirm.title}
        message={binConfirm.msg}
        confirmLabel={binConfirm.mode === "restore" || binConfirm.mode === "bulk-restore" ? "Restore" : "Permanently Delete"}
        confirmClass={binConfirm.mode === "restore" || binConfirm.mode === "bulk-restore" ? "btn-success" : "btn-danger"}
        requireConfirmText={binConfirm.mode === "bulk-delete" || binConfirm.mode === "delete-all" ? "DELETE" : undefined}
        requirePassword={binConfirm.mode === "bulk-delete" || binConfirm.mode === "delete-all"}
        onConfirm={(sec) => void handleBinAction(sec)}
        onCancel={() => setBinConfirm((s) => ({ ...s, open: false }))}
      />
    </AppShell>
  );
}

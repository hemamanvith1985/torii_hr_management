"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RotateCcw, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function RecycleBinPage() {
  const { user, recycleBinCount, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [moduleFilter, setModuleFilter] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [confirmState, setConfirmState] = useState<any>({ open: false });
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (moduleFilter) params.set("module", moduleFilter);
    if (showHistory) params.set("history", "1");
    setData(await apiFetch(`/api/settings/recycle-bin?${params.toString()}`));
  }, [moduleFilter, showHistory]);

  useEffect(() => { if (user?.is_admin) void load(); }, [user, load]);

  if (user && !user.is_admin) {
    return <AppShell pageTitle="Restricted"><div className="alert alert-danger">Recycle Bin is restricted to HR Administrators.</div></AppShell>;
  }

  const handleConfirm = async () => {
    const { id, mode } = confirmState;
    setConfirmState({ open: false });
    try {
      const url = mode === "restore" ? `/api/settings/recycle-bin/${id}/restore` : `/api/settings/recycle-bin/${id}/permanent-delete`;
      const res = await apiFetch<{ message: string }>(url, { method: "POST" });
      setMsg({ type: "success", text: res.message });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Action failed." });
    }
  };

  return (
    <AppShell pageTitle="Settings → Recycle Bin">
      <div className="settings-subnav">
        <Link href="/settings" className="settings-tab">System &amp; User Permissions</Link>
        <Link href="/settings/leave-configuration" className="settings-tab">Leave Configuration</Link>
        <Link href="/settings/recycle-bin" className="settings-tab active">Recycle Bin{recycleBinCount ? ` (${recycleBinCount})` : ""}</Link>
      </div>

      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field">
          <label>Filter Module</label>
          <select value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)}>
            <option value="">All Modules</option>
            {(data?.module_choices || []).map((m: any) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
          <input type="checkbox" checked={showHistory} onChange={(e) => setShowHistory(e.target.checked)} />
          Include Restored / Purged History
        </label>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Central Recycle Bin</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Module</th><th>Record</th><th>Details</th><th>Deleted By</th><th>Deleted On</th><th>Status / Actions</th></tr></thead>
            <tbody>
              {(data?.items || []).map((it: any) => {
                const blocked = (it.blockers || []).length > 0;
                return (
                  <tr key={it.id}>
                    <td><span className="badge">{it.module_label}</span></td>
                    <td><strong>{it.display_title}</strong></td>
                    <td style={{ fontSize: 12.5 }}>{it.details_summary}</td>
                    <td>{it.username_snapshot || "System"}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDate(it.deleted_at)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {it.is_restored ? (
                        <span className="badge badge-green">Restored</span>
                      ) : it.is_permanently_deleted ? (
                        <span className="badge badge-red">Permanently Deleted</span>
                      ) : (
                        <div className="action-group">
                          <button
                            type="button"
                            className="btn btn-success btn-sm"
                            onClick={() => setConfirmState({ open: true, id: it.id, mode: "restore", title: "Restore Record", msg: `Restore '${it.display_title}'?` })}
                          >
                            <RotateCcw size={13} /> Restore
                          </button>
                          {blocked ? (
                            <span className="badge badge-amber" title={(it.blockers || []).join(" ")}>Linked History Protected</span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => setConfirmState({ open: true, id: it.id, mode: "purge", title: "Permanent Delete", msg: `Permanently delete '${it.display_title}'? This cannot be undone.` })}
                            >
                              <Trash2 size={13} /> Permanent Delete
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {(data?.items || []).length === 0 && <tr><td colSpan={6}>Recycle Bin is empty.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(confirmState.open)}
        title={confirmState.title || "Confirm"}
        message={confirmState.msg || ""}
        confirmLabel={confirmState.mode === "restore" ? "Restore" : "Permanent Delete"}
        confirmClass={confirmState.mode === "restore" ? "btn-success" : "btn-danger"}
        onConfirm={() => void handleConfirm()}
        onCancel={() => setConfirmState({ open: false })}
      />
    </AppShell>
  );
}

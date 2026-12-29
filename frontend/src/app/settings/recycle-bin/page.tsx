"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RotateCcw, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { SettingsTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function RecycleBinPage() {
  const { user, recycleBinCount, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [moduleFilter, setModuleFilter] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [confirmState, setConfirmState] = useState<any>({ open: false });
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (moduleFilter) params.set("module", moduleFilter);
    if (showHistory) params.set("history", "1");
    setData(await apiFetch(`/api/settings/recycle-bin?${params.toString()}`));
    setSelectedIds([]);
  }, [moduleFilter, showHistory]);

  useEffect(() => { if (user?.is_admin) void load(); }, [user, load]);

  if (user && !user.is_admin) {
    return <AppShell pageTitle="Restricted"><div className="alert alert-danger">Recycle Bin is restricted to HR Administrators.</div></AppShell>;
  }

  const handleConfirm = async (security?: { password: string; confirmText: string }) => {
    const { id, mode } = confirmState;
    setConfirmState({ open: false });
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
          body: JSON.stringify({ delete_all: true, module_key: moduleFilter || undefined, force: true, admin_password: security?.password || "" }),
        });
      } else {
        const url = mode === "restore" ? `/api/settings/recycle-bin/${id}/restore` : `/api/settings/recycle-bin/${id}/permanent-delete`;
        res = await apiFetch<{ message: string }>(url, { method: "POST" });
      }
      setMsg({ type: "success", text: res.message });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Action failed." });
    }
  };

  const items: any[] = data?.items || [];
  const activeItems = items.filter((it) => !it.is_restored && !it.is_permanently_deleted);
  const allSelected = activeItems.length > 0 && selectedIds.length === activeItems.length;
  const toggleAll = () => setSelectedIds(allSelected ? [] : activeItems.map((it) => it.id));
  const toggleOne = (id: number) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <AppShell pageTitle="Settings — Recycle Bin">
      <SettingsTabs active="recycle" />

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
        <div className="card-header" style={{ flexWrap: "wrap", gap: 10 }}>
          <h2 className="card-title">Central Recycle Bin ({activeItems.length})</h2>
          {activeItems.length > 0 && (
            <div className="action-group" style={{ flexWrap: "wrap" }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={toggleAll}>
                {allSelected ? "Deselect All" : "Select All"}
              </button>
              {selectedIds.length > 0 && (
                <>
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    onClick={() =>
                      setConfirmState({
                        open: true,
                        mode: "bulk-restore",
                        title: "Restore Selected Records",
                        msg: `Restore ${selectedIds.length} selected record(s)?`,
                      })
                    }
                  >
                    <RotateCcw size={13} /> Restore Selected ({selectedIds.length})
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() =>
                      setConfirmState({
                        open: true,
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
                  setConfirmState({
                    open: true,
                    mode: "delete-all",
                    title: "Delete All Recycle Bin Records",
                    msg: `Permanently delete ALL ${activeItems.length} active record(s) in this view (including any linked history)? This cannot be undone.`,
                  })
                }
              >
                <Trash2 size={13} /> Delete All
              </button>
            </div>
          )}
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
                    disabled={activeItems.length === 0}
                    aria-label="Select All Recycle Bin Items"
                  />
                </th>
                <th>Module</th><th>Record</th><th>Details</th><th>Deleted By</th><th>Deleted On</th><th>Status / Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it: any) => {
                const blocked = (it.blockers || []).length > 0;
                const isActiveItem = !it.is_restored && !it.is_permanently_deleted;
                return (
                  <tr key={it.id}>
                    <td style={{ textAlign: "center" }}>
                      {isActiveItem ? (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(it.id)}
                          onChange={() => toggleOne(it.id)}
                          aria-label={`Select ${it.display_title}`}
                        />
                      ) : (
                        "—"
                      )}
                    </td>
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
              {items.length === 0 && <tr><td colSpan={7}>Recycle Bin is empty.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(confirmState.open)}
        title={confirmState.title || "Confirm"}
        message={confirmState.msg || ""}
        confirmLabel={confirmState.mode === "restore" || confirmState.mode === "bulk-restore" ? "Restore" : "Permanent Delete"}
        confirmClass={confirmState.mode === "restore" || confirmState.mode === "bulk-restore" ? "btn-success" : "btn-danger"}
        requireConfirmText={confirmState.mode === "bulk-delete" || confirmState.mode === "delete-all" ? "DELETE" : undefined}
        requirePassword={confirmState.mode === "bulk-delete" || confirmState.mode === "delete-all"}
        onConfirm={(sec) => void handleConfirm(sec)}
        onCancel={() => setConfirmState({ open: false })}
      />
    </AppShell>
  );
}

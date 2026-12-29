"use client";

import React, { useState } from "react";
import Link from "next/link";
import { RotateCcw, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import type { RecycleBinItem } from "@/types/hrms";
import { useAuth } from "./AuthContext";
import { ConfirmActionModal } from "./Modal";

export function ModuleRecycleBin({
  items,
  moduleTitle,
  onChanged,
}: {
  items: RecycleBinItem[];
  moduleTitle: string;
  onChanged: () => void;
}) {
  const { user, refreshAuth } = useAuth();
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [confirmState, setConfirmState] = useState<{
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
  const [feedback, setFeedback] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  if (!user?.is_admin || !items || items.length === 0) return null;

  const allSelected = selectedIds.length === items.length;
  const toggleAll = () => setSelectedIds(allSelected ? [] : items.map((it) => it.id));
  const toggleOne = (id: number) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const handleConfirm = async (security?: { password: string; confirmText: string }) => {
    const { itemId, mode } = confirmState;
    setConfirmState((s) => ({ ...s, open: false }));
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
          body: JSON.stringify({ ids: items.map((it) => it.id), force: true, admin_password: security?.password || "" }),
        });
      } else {
        const endpoint = mode === "restore" ? `/api/settings/recycle-bin/${itemId}/restore` : `/api/settings/recycle-bin/${itemId}/permanent-delete`;
        res = await apiFetch<{ message: string }>(endpoint, { method: "POST" });
      }
      setSelectedIds([]);
      setFeedback({ type: "success", text: res.message });
      await refreshAuth();
      onChanged();
    } catch (err: any) {
      setFeedback({ type: "danger", text: err?.message || "Action failed." });
    }
  };

  return (
    <div className="card no-print">
      <div className="card-header" style={{ flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <h2 className="card-title">Deleted {moduleTitle} (Recycle Bin)</h2>
          <span className="badge badge-amber">{items.length}</span>
        </div>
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
                    itemId: 0,
                    mode: "bulk-restore",
                    title: "Restore Selected",
                    msg: `Restore ${selectedIds.length} selected record(s) back to ${moduleTitle}?`,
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
                    itemId: 0,
                    mode: "bulk-delete",
                    title: "Delete Selected Permanently",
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
                itemId: 0,
                mode: "delete-all",
                title: "Delete All Permanently",
                msg: `Permanently delete ALL ${items.length} deleted ${moduleTitle} record(s) (including any linked history)? This cannot be undone.`,
              })
            }
          >
            <Trash2 size={13} /> Delete All
          </button>
          <Link href="/settings/recycle-bin" className="btn btn-outline btn-sm">
            Open Full Recycle Bin
          </Link>
        </div>
      </div>

      {feedback && <div className={`alert alert-${feedback.type}`}>{feedback.text}</div>}

      <div className="table-responsive">
        <table>
          <thead>
            <tr>
              <th style={{ width: 38, textAlign: "center" }}>
                <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select All" />
              </th>
              <th>Deleted Record</th>
              <th>Details</th>
              <th>Deleted By</th>
              <th>Deleted On</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const blocked = (it.blockers || []).length > 0;
              return (
                <tr key={it.id}>
                  <td style={{ textAlign: "center" }}>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(it.id)}
                      onChange={() => toggleOne(it.id)}
                      aria-label={`Select ${it.display_title}`}
                    />
                  </td>
                  <td>
                    <strong>{it.display_title}</strong>
                  </td>
                  <td style={{ fontSize: 12.5 }}>{it.details_summary}</td>
                  <td>{it.username_snapshot || "System"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(it.deleted_at)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div className="action-group">
                      <button
                        type="button"
                        className="btn btn-success btn-sm"
                        onClick={() =>
                          setConfirmState({
                            open: true,
                            itemId: it.id,
                            mode: "restore",
                            title: "Restore Record",
                            msg: `Restore '${it.display_title}' back to ${moduleTitle}?`,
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
                            setConfirmState({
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
          </tbody>
        </table>
      </div>

      <ConfirmActionModal
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.msg}
        confirmLabel={confirmState.mode === "restore" || confirmState.mode === "bulk-restore" ? "Restore" : "Permanently Delete"}
        confirmClass={confirmState.mode === "restore" || confirmState.mode === "bulk-restore" ? "btn-success" : "btn-danger"}
        requireConfirmText={confirmState.mode === "bulk-delete" || confirmState.mode === "delete-all" ? "DELETE" : undefined}
        requirePassword={confirmState.mode === "bulk-delete" || confirmState.mode === "delete-all"}
        onConfirm={(sec) => void handleConfirm(sec)}
        onCancel={() => setConfirmState((s) => ({ ...s, open: false }))}
      />
    </div>
  );
}

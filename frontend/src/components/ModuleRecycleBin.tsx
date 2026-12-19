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
  const [confirmState, setConfirmState] = useState<{ open: boolean; itemId: number; mode: "restore" | "purge"; title: string; msg: string }>({
    open: false,
    itemId: 0,
    mode: "restore",
    title: "",
    msg: "",
  });
  const [feedback, setFeedback] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  if (!user?.is_admin || !items || items.length === 0) return null;

  const handleConfirm = async () => {
    const { itemId, mode } = confirmState;
    setConfirmState((s) => ({ ...s, open: false }));
    try {
      const endpoint = mode === "restore" ? `/api/settings/recycle-bin/${itemId}/restore` : `/api/settings/recycle-bin/${itemId}/permanent-delete`;
      const res = await apiFetch<{ message: string }>(endpoint, { method: "POST" });
      setFeedback({ type: "success", text: res.message });
      await refreshAuth();
      onChanged();
    } catch (err: any) {
      setFeedback({ type: "danger", text: err?.message || "Action failed." });
    }
  };

  return (
    <div className="card no-print">
      <div className="card-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <h2 className="card-title">Deleted {moduleTitle} (Recycle Bin)</h2>
          <span className="badge badge-amber">{items.length}</span>
        </div>
        <Link href="/settings/recycle-bin" className="btn btn-outline btn-sm">
          Open Full Recycle Bin
        </Link>
      </div>

      {feedback && <div className={`alert alert-${feedback.type}`}>{feedback.text}</div>}

      <div className="table-responsive">
        <table>
          <thead>
            <tr>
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
        confirmLabel={confirmState.mode === "restore" ? "Restore" : "Permanently Delete"}
        confirmClass={confirmState.mode === "restore" ? "btn-success" : "btn-danger"}
        onConfirm={() => void handleConfirm()}
        onCancel={() => setConfirmState((s) => ({ ...s, open: false }))}
      />
    </div>
  );
}

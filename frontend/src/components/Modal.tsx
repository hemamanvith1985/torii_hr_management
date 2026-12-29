"use client";

import React, { useEffect, useState } from "react";

export function RecordViewModal({
  open,
  title,
  fields,
  onClose,
}: {
  open: boolean;
  title: string;
  fields: Array<[string, string]>;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="torii-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="torii-modal" onClick={(e) => e.stopPropagation()}>
        <div className="torii-modal-header">
          <h3 className="torii-modal-title">{title}</h3>
          <button type="button" className="torii-modal-close" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </div>
        <div className="torii-view-grid">
          {fields.map(([label, val], idx) => (
            <div key={idx} className="torii-view-item">
              <div className="torii-view-label">{label}</div>
              <div className="torii-view-val">{val || "—"}</div>
            </div>
          ))}
        </div>
        <div className="torii-modal-footer">
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export function ConfirmActionModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  confirmClass = "btn-danger",
  requireConfirmText,
  requirePassword = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  confirmClass?: string;
  requireConfirmText?: string;
  requirePassword?: boolean;
  onConfirm: (security?: { password: string; confirmText: string }) => void;
  onCancel: () => void;
}) {
  const [typedText, setTypedText] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    if (open) {
      setTypedText("");
      setPassword("");
    }
  }, [open, title]);

  if (!open) return null;

  const phraseOk = !requireConfirmText || typedText.trim().toUpperCase() === requireConfirmText.toUpperCase();
  const pwOk = !requirePassword || password.length > 0;
  const canConfirm = phraseOk && pwOk;

  return (
    <div className="torii-modal-backdrop" role="dialog" aria-modal="true" onClick={onCancel}>
      <div className="torii-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="torii-modal-header">
          <h3 className="torii-modal-title">{title}</h3>
          <button type="button" className="torii-modal-close" onClick={onCancel} aria-label="Close">
            &times;
          </button>
        </div>
        <p style={{ margin: "0 0 12px", fontSize: 13.5, lineHeight: 1.55 }}>{message}</p>

        {(requireConfirmText || requirePassword) && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
            <div className="alert alert-info" style={{ fontSize: 12, margin: 0 }}>
              Security protection active: an automatic Safety Backup Snapshot will be saved before deleting.
            </div>
            {requireConfirmText && (
              <div className="form-group">
                <label>
                  Type <strong>{requireConfirmText}</strong> to confirm
                </label>
                <input
                  type="text"
                  value={typedText}
                  onChange={(e) => setTypedText(e.target.value)}
                  placeholder={`Type ${requireConfirmText}`}
                  autoFocus
                />
              </div>
            )}
            {requirePassword && (
              <div className="form-group">
                <label>Enter HR Admin Password to authorize</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your current Admin password"
                  autoFocus={!requireConfirmText}
                />
              </div>
            )}
          </div>
        )}

        <div className="torii-modal-footer">
          <button type="button" className="btn btn-outline btn-sm" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${confirmClass} btn-sm`}
            disabled={!canConfirm}
            onClick={() => onConfirm({ password, confirmText: typedText.trim() })}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

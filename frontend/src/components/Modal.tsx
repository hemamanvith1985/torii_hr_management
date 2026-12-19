"use client";

import React from "react";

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
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  confirmClass?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="torii-modal-backdrop" role="dialog" aria-modal="true" onClick={onCancel}>
      <div className="torii-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="torii-modal-header">
          <h3 className="torii-modal-title">{title}</h3>
          <button type="button" className="torii-modal-close" onClick={onCancel} aria-label="Close">
            &times;
          </button>
        </div>
        <p style={{ margin: "0 0 12px", fontSize: 13.5, lineHeight: 1.55 }}>{message}</p>
        <div className="torii-modal-footer">
          <button type="button" className="btn btn-outline btn-sm" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={`btn ${confirmClass} btn-sm`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

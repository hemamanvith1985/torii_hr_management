"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, Pencil, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { apiFetch } from "@/lib/api";

export default function DocumentsPage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [q, setQ] = useState("");
  const [statusF, setStatusF] = useState("");
  const [form, setForm] = useState({ employee_pk: "", category: "Offer Letter", document_title: "", status: "Pending", remarks: "" });
  const [file, setFile] = useState<File | null>(null);
  const [editDoc, setEditDoc] = useState<any>(null);
  const [delDoc, setDelDoc] = useState<any>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (statusF) params.set("status", statusF);
    setData(await apiFetch(`/api/hr-admin/documents?${params.toString()}`));
  }, [q, statusF]);

  useEffect(() => { if (user) void load(); }, [user, load]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData();
    Object.entries(form).forEach(([k, v]) => fd.append(k, v));
    if (file) fd.append("file", file);
    try {
      await apiFetch("/api/hr-admin/documents", { method: "POST", body: fd });
      setMsg({ type: "success", text: "Document saved." });
      setForm({ employee_pk: "", category: "Offer Letter", document_title: "", status: "Pending", remarks: "" });
      setFile(null);
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Upload failed." });
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/hr-admin/documents/${editDoc.id}`, { method: "PUT", body: JSON.stringify(editDoc) });
      setEditDoc(null);
      setMsg({ type: "success", text: "Document updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Update failed." });
    }
  };

  const handleDelete = async () => {
    const id = delDoc.id;
    setDelDoc(null);
    try {
      await apiFetch(`/api/hr-admin/documents/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Document moved to Recycle Bin." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle="Employee Documents">
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field"><label>Search</label><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Employee or Document Title..." /></div>
        <div className="field" style={{ maxWidth: 180 }}>
          <label>Status</label>
          <select value={statusF} onChange={(e) => setStatusF(e.target.value)}>
            <option value="">All</option><option>Pending</option><option>Submitted</option><option>Issued</option><option>Verified</option>
          </select>
        </div>
      </div>

      {user?.is_admin && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Upload / Track Employee Document</h2></div>
          <form onSubmit={handleUpload}>
            <div className="form-grid">
              <div className="form-group">
                <label>Employee *</label>
                <select value={form.employee_pk} onChange={(e) => setForm({ ...form, employee_pk: e.target.value })} required>
                  <option value="">Select Employee...</option>
                  {(data?.employees || []).map((e: any) => <option key={e.id} value={e.id}>{e.employee_id} - {e.full_name}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Category</label>
                <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  <option>Offer Letter</option><option>Appointment Letter</option><option>Joining Documents</option>
                  <option>Educational Certificates</option><option>Experience Certificates</option><option>Relieving Letter</option><option>Other Documents</option>
                </select>
              </div>
              <div className="form-group"><label>Document Title *</label><input value={form.document_title} onChange={(e) => setForm({ ...form, document_title: e.target.value })} required /></div>
              <div className="form-group">
                <label>Status</label>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  <option>Pending</option><option>Submitted</option><option>Issued</option><option>Verified</option>
                </select>
              </div>
              <div className="form-group"><label>Local File (PDF / Image / Doc)</label><input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} /></div>
              <div className="form-group"><label>Remarks</label><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }}>Save Document</button>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-header"><h2 className="card-title">Document Status List</h2></div>
        <div className="table-responsive">
          <table>
            <thead><tr><th>Emp ID</th><th>Employee</th><th>Category</th><th>Title</th><th>Status</th><th>File</th>{user?.is_admin && <th>Actions</th>}</tr></thead>
            <tbody>
              {(data?.documents || []).map((d: any) => (
                <tr key={d.id}>
                  <td><strong>{d.emp_code}</strong></td>
                  <td>{d.employee_name}</td>
                  <td>{d.category}</td>
                  <td>{d.document_title}</td>
                  <td><span className={`badge ${d.status === "Verified" ? "badge-green" : d.status === "Pending" ? "badge-amber" : "badge-blue"}`}>{d.status}</span></td>
                  <td>
                    {d.stored_filename ? (
                      <a href={`/api/hr-admin/documents/${d.id}/download`} className="btn btn-outline btn-sm"><Download size={13} /> {d.original_filename || "Download"}</a>
                    ) : "Tracker Only"}
                  </td>
                  {user?.is_admin && (
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div className="action-group">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditDoc({ ...d })}><Pencil size={13} /> Edit</button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => setDelDoc(d)}><Trash2 size={13} /> Delete</button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {data && <ModuleRecycleBin items={data.deleted_items} moduleTitle="Documents" onChanged={() => void load()} />}

      {editDoc && (
        <div className="torii-modal-backdrop" onClick={() => setEditDoc(null)}>
          <div className="torii-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header"><h3 className="torii-modal-title">Edit Document</h3><button type="button" className="torii-modal-close" onClick={() => setEditDoc(null)}>&times;</button></div>
            <form onSubmit={handleEditSave}>
              <div className="form-grid">
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Title</label><input value={editDoc.document_title} onChange={(e) => setEditDoc({ ...editDoc, document_title: e.target.value })} /></div>
                <div className="form-group"><label>Status</label><select value={editDoc.status} onChange={(e) => setEditDoc({ ...editDoc, status: e.target.value })}><option>Pending</option><option>Submitted</option><option>Issued</option><option>Verified</option></select></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Remarks</label><input value={editDoc.remarks || ""} onChange={(e) => setEditDoc({ ...editDoc, remarks: e.target.value })} /></div>
              </div>
              <div className="torii-modal-footer"><button type="button" className="btn btn-outline btn-sm" onClick={() => setEditDoc(null)}>Cancel</button><button type="submit" className="btn btn-primary btn-sm">Update</button></div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal open={Boolean(delDoc)} title="Delete Document" message={`Move document '${delDoc?.document_title}' to Recycle Bin?`} onConfirm={() => void handleDelete()} onCancel={() => setDelDoc(null)} />
    </AppShell>
  );
}

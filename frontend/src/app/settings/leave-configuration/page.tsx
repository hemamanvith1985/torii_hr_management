"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarCheck, Clock, Eye, Pencil, Plus, ShieldCheck, Star, Sun, Trash2, TrendingUp, AlertCircle, Layers } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal, RecordViewModal } from "@/components/Modal";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { apiFetch } from "@/lib/api";
import { fmtNum, todayIsoClient } from "@/lib/format";

function PolicyIcon({ code }: { code: string }) {
  switch (code) {
    case "CL": return <CalendarCheck size={21} />;
    case "EL": return <TrendingUp size={21} />;
    case "Comp Off": return <Clock size={21} />;
    case "PL": return <Star size={21} />;
    case "RH": return <Sun size={21} />;
    case "SCL": return <ShieldCheck size={21} />;
    case "LOP": return <AlertCircle size={21} />;
    default: return <Layers size={21} />;
  }
}

export default function LeaveConfigurationPage() {
  const { user, recycleBinCount, refreshAuth } = useAuth();
  const [data, setData] = useState<any>(null);
  const [viewPolicy, setViewPolicy] = useState<any>(null);
  const [editPolicy, setEditPolicy] = useState<any>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newPol, setNewPol] = useState({ code: "", name: "", annual_credit: "0", monthly_credit: "0", allow_carry_forward: false, max_carry_forward: "0", expiry_days: "", allow_half_day: true, requires_balance_check: true, is_active: true, description: "" });
  const [delPol, setDelPol] = useState<any>(null);
  const [clRule, setClRule] = useState("after_first_month");
  const [clUnused, setClUnused] = useState("carry_forward");
  const [clEff, setClEff] = useState(todayIsoClient());
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch("/api/leaves/configuration");
    setData(res);
    setClRule(res.sys_settings?.cl_first_month_rule || "after_first_month");
    setClEff(res.sys_settings?.cl_auto_effective_from || todayIsoClient());
  }, []);

  useEffect(() => { if (user?.is_admin) void load(); }, [user, load]);

  if (user && !user.is_admin) {
    return <AppShell pageTitle="Restricted"><div className="alert alert-danger">Leave Configuration is restricted to HR Administrators.</div></AppShell>;
  }

  const saveEditPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/leaves/policies/${editPolicy.id}`, { method: "PUT", body: JSON.stringify(editPolicy) });
      setEditPolicy(null);
      setMsg({ type: "success", text: "Leave policy updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Update failed." });
    }
  };

  const handleAddPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/leaves/policies", { method: "POST", body: JSON.stringify(newPol) });
      setAddOpen(false);
      setMsg({ type: "success", text: `Policy '${newPol.code}' created.` });
      setNewPol({ code: "", name: "", annual_credit: "0", monthly_credit: "0", allow_carry_forward: false, max_carry_forward: "0", expiry_days: "", allow_half_day: true, requires_balance_check: true, is_active: true, description: "" });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to create policy." });
    }
  };

  const handleDeletePolicy = async () => {
    const id = delPol.id;
    setDelPol(null);
    try {
      await apiFetch(`/api/leaves/policies/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Leave policy moved to Recycle Bin." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  const handleAutoCl = async (action: "confirm_activate" | "pause" | "sync" | "carry_forward") => {
    try {
      const res = await apiFetch("/api/leaves/auto-cl", {
        method: "POST",
        body: JSON.stringify({ action, cl_first_month_rule: clRule, cl_unused_rule: clUnused, cl_auto_effective_from: clEff }),
      });
      setMsg({ type: "success", text: action === "pause" ? "Automatic CL policy paused." : `Done! Credited: ${res.created ?? res.updated_records ?? 0}` });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Operation failed." });
    }
  };

  const activeCount = (data?.policies || []).filter((p: any) => p.is_active).length;

  return (
    <AppShell pageTitle="Settings → Leave Configuration">
      <div className="settings-subnav">
        <Link href="/settings" className="settings-tab">System &amp; User Permissions</Link>
        <Link href="/settings/leave-configuration" className="settings-tab active">Leave Configuration</Link>
        <Link href="/settings/recycle-bin" className="settings-tab">Recycle Bin{recycleBinCount ? ` (${recycleBinCount})` : ""}</Link>
      </div>

      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Leave Policy Settings</h2>
            <p className="policy-section-sub">Configure rules, credits, carry-forward limits, expiry, and availability for each company leave category.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className="badge badge-green">Active: {activeCount}</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setAddOpen(true)}><Plus size={13} /> Add Policy</button>
          </div>
        </div>

        <div className="policy-card-grid">
          {(data?.policies || []).map((p: any, idx: number) => (
            <article key={p.id} className={`policy-card policy-pastel-${idx % 8}${!p.is_active ? " is-inactive" : ""}`}>
              <div className="policy-card-top">
                <div className="policy-icon-box"><PolicyIcon code={p.code} /></div>
                <span className={`policy-status-pill ${p.is_active ? "is-active" : "is-inactive"}`}>{p.is_active ? "Active" : "Inactive"}</span>
              </div>
              <div className="policy-card-body">
                <div className="policy-code-tag">{p.code}</div>
                <h3 className="policy-card-name">{p.name}</h3>
              </div>
              <div className="policy-card-footer">
                <div className="action-group" style={{ width: "100%" }}>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setViewPolicy(p)}><Eye size={13} /> View</button>
                  <button type="button" className="btn policy-config-btn" style={{ flex: 1 }} onClick={() => setEditPolicy({ ...p })}><Pencil size={13} /> Configure Policy</button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setDelPol(p)}><Trash2 size={13} /></button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>

      {data && <ModuleRecycleBin items={data.deleted_policies} moduleTitle="Leave Policies" onChanged={() => void load()} />}

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Automatic Casual Leave (CL) Accrual &amp; Anniversary Rules</h2>
            <p className="policy-section-sub">Before 1 year: <strong>1 CL / month</strong>. After 1 year: <strong>12 CL annually</strong> on joining anniversary.</p>
          </div>
          <span className={`badge ${data?.sys_settings?.cl_auto_credit_enabled ? "badge-green" : "badge-amber"}`}>
            {data?.sys_settings?.cl_auto_credit_enabled ? "Active & Confirmed" : "Confirmation Required"}
          </span>
        </div>
        <div className="form-grid" style={{ marginBottom: 14 }}>
          <div className="form-group">
            <label>First-Year Monthly Credit Timing</label>
            <select value={clRule} onChange={(e) => setClRule(e.target.value)}>
              <option value="after_first_month">Credit After Completing 1st Month</option>
              <option value="joining_month">Credit in Joining Month</option>
            </select>
          </div>
          <div className="form-group">
            <label>Unused CL Year-End Policy</label>
            <select value={clUnused} onChange={(e) => setClUnused(e.target.value)}>
              <option value="carry_forward">Carry Forward Unused CL</option>
              <option value="lapse">Expire / Lapse Unused CL</option>
            </select>
          </div>
          <div className="form-group">
            <label>Auto Accrual Effective From</label>
            <input type="date" value={clEff} onChange={(e) => setClEff(e.target.value)} />
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleAutoCl("confirm_activate")}>Confirm &amp; Activate / Sync CL Credits</button>
          {data?.sys_settings?.cl_auto_credit_enabled && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => void handleAutoCl("pause")}>Pause Auto CL</button>
          )}
          <button type="button" className="btn btn-navy btn-sm" onClick={() => void handleAutoCl("carry_forward")}>Run Year-End Carry Forward</button>
        </div>
      </div>

      <RecordViewModal
        open={Boolean(viewPolicy)}
        title={`Leave Policy — ${viewPolicy?.code || ""}`}
        fields={viewPolicy ? [
          ["Code", viewPolicy.code],
          ["Name", viewPolicy.name],
          ["Annual Credit", fmtNum(viewPolicy.annual_credit)],
          ["Monthly Credit", fmtNum(viewPolicy.monthly_credit)],
          ["Carry Forward", viewPolicy.allow_carry_forward ? "Allowed" : "No Carry Forward"],
          ["Max Carry Forward", fmtNum(viewPolicy.max_carry_forward)],
          ["Status", viewPolicy.is_active ? "Active" : "Inactive"],
          ["Description", viewPolicy.description || "—"],
        ] : []}
        onClose={() => setViewPolicy(null)}
      />

      {editPolicy && (
        <div className="torii-modal-backdrop" onClick={() => setEditPolicy(null)}>
          <div className="torii-modal" onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header"><h3 className="torii-modal-title">Configure {editPolicy.code} Policy</h3><button type="button" className="torii-modal-close" onClick={() => setEditPolicy(null)}>&times;</button></div>
            <form onSubmit={saveEditPolicy}>
              <div className="form-grid">
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Leave Name</label><input value={editPolicy.name} onChange={(e) => setEditPolicy({ ...editPolicy, name: e.target.value })} /></div>
                <div className="form-group"><label>Annual Credit</label><input type="number" step="0.5" value={editPolicy.annual_credit} onChange={(e) => setEditPolicy({ ...editPolicy, annual_credit: e.target.value })} /></div>
                <div className="form-group"><label>Monthly Credit</label><input type="number" step="0.5" value={editPolicy.monthly_credit} onChange={(e) => setEditPolicy({ ...editPolicy, monthly_credit: e.target.value })} /></div>
                <div className="form-group"><label>Max Carry Forward</label><input type="number" step="0.5" value={editPolicy.max_carry_forward} onChange={(e) => setEditPolicy({ ...editPolicy, max_carry_forward: e.target.value })} /></div>
                <div className="form-group"><label>Expiry Days</label><input type="number" value={editPolicy.expiry_days ?? ""} onChange={(e) => setEditPolicy({ ...editPolicy, expiry_days: e.target.value })} /></div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Description</label><textarea rows={2} value={editPolicy.description || ""} onChange={(e) => setEditPolicy({ ...editPolicy, description: e.target.value })} /></div>
              </div>
              <div className="policy-modal-checks">
                <label className="policy-check-item"><input type="checkbox" checked={Boolean(editPolicy.allow_carry_forward)} onChange={(e) => setEditPolicy({ ...editPolicy, allow_carry_forward: e.target.checked })} /> Allow Carry Forward</label>
                <label className="policy-check-item"><input type="checkbox" checked={Boolean(editPolicy.allow_half_day)} onChange={(e) => setEditPolicy({ ...editPolicy, allow_half_day: e.target.checked })} /> Allow Half Day</label>
                <label className="policy-check-item"><input type="checkbox" checked={Boolean(editPolicy.requires_balance_check)} onChange={(e) => setEditPolicy({ ...editPolicy, requires_balance_check: e.target.checked })} /> Enforce Balance Check</label>
                <label className="policy-check-item"><input type="checkbox" checked={Boolean(editPolicy.is_active)} onChange={(e) => setEditPolicy({ ...editPolicy, is_active: e.target.checked })} /> Active Policy</label>
              </div>
              <div className="torii-modal-footer"><button type="button" className="btn btn-outline btn-sm" onClick={() => setEditPolicy(null)}>Cancel</button><button type="submit" className="btn btn-primary btn-sm">Save Policy</button></div>
            </form>
          </div>
        </div>
      )}

      {addOpen && (
        <div className="torii-modal-backdrop" onClick={() => setAddOpen(false)}>
          <div className="torii-modal" onClick={(e) => e.stopPropagation()}>
            <div className="torii-modal-header"><h3 className="torii-modal-title">Add New Leave Policy</h3><button type="button" className="torii-modal-close" onClick={() => setAddOpen(false)}>&times;</button></div>
            <form onSubmit={handleAddPolicy}>
              <div className="form-grid">
                <div className="form-group"><label>Code *</label><input value={newPol.code} onChange={(e) => setNewPol({ ...newPol, code: e.target.value })} required placeholder="e.g. ML" /></div>
                <div className="form-group"><label>Name *</label><input value={newPol.name} onChange={(e) => setNewPol({ ...newPol, name: e.target.value })} required placeholder="e.g. Maternity Leave" /></div>
                <div className="form-group"><label>Annual Credit</label><input type="number" step="0.5" value={newPol.annual_credit} onChange={(e) => setNewPol({ ...newPol, annual_credit: e.target.value })} /></div>
                <div className="form-group"><label>Monthly Credit</label><input type="number" step="0.5" value={newPol.monthly_credit} onChange={(e) => setNewPol({ ...newPol, monthly_credit: e.target.value })} /></div>
              </div>
              <div className="torii-modal-footer"><button type="button" className="btn btn-outline btn-sm" onClick={() => setAddOpen(false)}>Cancel</button><button type="submit" className="btn btn-primary btn-sm">Create Policy</button></div>
            </form>
          </div>
        </div>
      )}

      <ConfirmActionModal open={Boolean(delPol)} title="Delete Leave Policy" message={`Move Leave Policy '${delPol?.code} - ${delPol?.name}' to Recycle Bin?`} onConfirm={() => void handleDeletePolicy()} onCancel={() => setDelPol(null)} />
    </AppShell>
  );
}

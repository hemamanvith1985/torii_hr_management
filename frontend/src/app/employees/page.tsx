"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Eye, Pencil, Plus, Trash2, Archive } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { ModuleRecycleBin } from "@/components/ModuleRecycleBin";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function EmployeesListPage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>({ employees: [], departments: [], designations: [], deleted_items: [] });
  const [q, setQ] = useState("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");
  const [status, setStatus] = useState("");
  const [archived, setArchived] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "danger"; text: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<{ open: boolean; id: number; name: string }>({ open: false, id: 0, name: "" });

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (department) params.set("department", department);
    if (designation) params.set("designation", designation);
    if (status) params.set("status", status);
    if (archived) params.set("archived", "1");
    const res = await apiFetch(`/api/employees?${params.toString()}`);
    setData(res);
  }, [q, department, designation, status, archived]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const handleArchive = async (id: number) => {
    try {
      await apiFetch(`/api/employees/${id}/archive`, { method: "POST" });
      setMsg({ type: "success", text: "Employee archive status updated." });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to update archive status." });
    }
  };

  const handleDelete = async () => {
    const { id } = confirmDel;
    setConfirmDel({ open: false, id: 0, name: "" });
    try {
      await apiFetch(`/api/employees/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Employee moved to Recycle Bin (historical data preserved)." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  return (
    <AppShell pageTitle="Employees">
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="filter-bar">
        <div className="field">
          <label>Search Employee</label>
          <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ID, Faculty ID, Name, Email, Mobile..." />
        </div>
        <div className="field">
          <label>Department</label>
          <select value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">All Departments</option>
            {data.departments.map((d: string) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Designation</label>
          <select value={designation} onChange={(e) => setDesignation(e.target.value)}>
            <option value="">All Designations</option>
            {data.designations.map((d: string) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>
        <div className="field" style={{ maxWidth: 160 }}>
          <label>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="Active">Active</option>
            <option value="On Notice">On Notice</option>
            <option value="Resigned">Resigned</option>
            <option value="Inactive">Inactive</option>
          </select>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
          Archived Only
        </label>
        <div className="action-group" style={{ marginLeft: "auto" }}>
          <ModuleExcelTools moduleKey="employees" exportQuery={`q=${encodeURIComponent(q)}&department=${encodeURIComponent(department)}`} />
          {user?.is_admin && (
            <Link href="/employees/add" className="btn btn-primary btn-sm">
              <Plus size={14} /> Add Employee
            </Link>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Employee Directory ({data.employees.length})</h2>
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Employee ID</th>
                <th>Full Name</th>
                <th>Department &amp; Designation</th>
                <th>Date of Joining</th>
                <th>Contact</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.employees.map((e: any) => (
                <tr key={e.id}>
                  <td><strong>{e.employee_id}</strong>{e.faculty_id ? <div style={{ fontSize: 11.5, color: "var(--muted-text)" }}>{e.faculty_id}</div> : null}</td>
                  <td><Link href={`/employees/${e.id}`}><strong>{e.full_name}</strong></Link></td>
                  <td>{e.department || "—"}<div style={{ fontSize: 11.5, color: "var(--muted-text)" }}>{e.designation || "—"}</div></td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(e.date_of_joining)}</td>
                  <td style={{ fontSize: 12.5 }}>{e.mobile_number || "—"}<div style={{ color: "var(--muted-text)" }}>{e.torii_email || e.college_email || "—"}</div></td>
                  <td>
                    <span className={`badge ${e.employee_status === "Active" ? "badge-green" : e.employee_status === "Resigned" ? "badge-red" : "badge-amber"}`}>
                      {e.employee_status}
                    </span>
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div className="action-group">
                      <Link href={`/employees/${e.id}`} className="btn btn-outline btn-sm"><Eye size={13} /> View</Link>
                      {user?.is_admin && (
                        <>
                          <Link href={`/employees/${e.id}/edit`} className="btn btn-outline btn-sm"><Pencil size={13} /> Edit</Link>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => void handleArchive(e.id)}>
                            <Archive size={13} /> {e.is_archived ? "Unarchive" : "Archive"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setConfirmDel({ open: true, id: e.id, name: `${e.employee_id} - ${e.full_name}` })}
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {data.employees.length === 0 && (
                <tr>
                  <td colSpan={7}>No employees match the selected filters.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ModuleRecycleBin items={data.deleted_items} moduleTitle="Employees" onChanged={() => void load()} />

      <ConfirmActionModal
        open={confirmDel.open}
        title="Delete Employee"
        message={`Move employee '${confirmDel.name}' to Recycle Bin?`}
        confirmLabel="Move to Recycle Bin"
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmDel({ open: false, id: 0, name: "" })}
      />
    </AppShell>
  );
}

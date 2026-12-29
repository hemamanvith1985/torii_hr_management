"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Eye, Pencil, Plus, Search, Trash2, UserCheck, UserMinus, Users } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmployeeExcelImportModal } from "@/components/EmployeeExcelImportModal";
import { ConfirmActionModal } from "@/components/Modal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { EmployeesTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function EmployeesListPage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>({
    employees: [],
    summary: { total: 0, active: 0, resigned: 0 },
  });
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("name_asc");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [msg, setMsg] = useState<{ type: "success" | "danger" | "warning"; text: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<{
    open: boolean;
    mode: "single" | "selected" | "all";
    id: number;
    name: string;
  }>({ open: false, mode: "single", id: 0, name: "" });
  const [uploadOpen, setUploadOpen] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    if (sort) params.set("sort", sort);
    const res = await apiFetch(`/api/employees?${params.toString()}`);
    setData(res);
    setSelectedIds([]);
  }, [q, status, sort]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const initQ = new URLSearchParams(window.location.search).get("q");
      if (initQ) setQ(initQ);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const handleDelete = async () => {
    const { mode, id } = confirmDel;
    setConfirmDel({ open: false, mode: "single", id: 0, name: "" });
    try {
      if (mode === "single") {
        await apiFetch(`/api/employees/${id}`, { method: "DELETE" });
        setMsg({ type: "success", text: "Employee moved to Backup & Restore (Recycle Bin). Historical data preserved." });
      } else if (mode === "selected") {
        const res = await apiFetch<{ deleted: number }>("/api/employees/bulk-delete", {
          method: "POST",
          body: JSON.stringify({ ids: selectedIds }),
        });
        setMsg({ type: "success", text: `Moved ${res.deleted} selected employee(s) to Backup & Restore (Recycle Bin). Historical data preserved.` });
      } else {
        const res = await apiFetch<{ deleted: number }>("/api/employees/bulk-delete", {
          method: "POST",
          body: JSON.stringify({ delete_all: true, q, status }),
        });
        setMsg({ type: "success", text: `Moved ${res.deleted} employee(s) to Backup & Restore (Recycle Bin). Historical data preserved.` });
      }
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  const summary = data.summary || { total: data.employees.length, active: 0, resigned: 0 };
  const allSelected = data.employees.length > 0 && selectedIds.length === data.employees.length;
  const toggleAll = () => setSelectedIds(allSelected ? [] : data.employees.map((e: any) => e.id));
  const toggleOne = (id: number) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <AppShell pageTitle="Employees">
      <EmployeesTabs active="directory" />
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <section className="emp-summary-grid" aria-label="Employee Summary">
        <div className="emp-summary-card">
          <div>
            <div className="emp-summary-label">Total Employees</div>
            <div className="emp-summary-num">{summary.total}</div>
          </div>
          <span className="emp-summary-icon" aria-hidden="true"><Users size={18} /></span>
        </div>

        <div className="emp-summary-card">
          <div>
            <div className="emp-summary-label">Active Employees</div>
            <div className="emp-summary-num">{summary.active}</div>
          </div>
          <span className="emp-summary-icon is-active" aria-hidden="true"><UserCheck size={18} /></span>
        </div>

        <div className="emp-summary-card">
          <div>
            <div className="emp-summary-label">Resigned Employees</div>
            <div className="emp-summary-num">{summary.resigned}</div>
          </div>
          <span className="emp-summary-icon is-resigned" aria-hidden="true"><UserMinus size={18} /></span>
        </div>
      </section>

      <div className="dir-toolbar no-print">
        <div className="dir-search-wrap">
          <Search size={15} className="dir-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="dir-search-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by ID, Name, Department, Designation or Email..."
            aria-label="Search Employee"
          />
        </div>

        <div className="dir-actions">
          <div className="action-group" role="group" aria-label="Status Filter">
            <button type="button" className={`btn btn-sm ${status === "" ? "btn-primary" : "btn-outline"}`} onClick={() => setStatus("")}>
              All
            </button>
            <button type="button" className={`btn btn-sm ${status === "Active" ? "btn-primary" : "btn-outline"}`} onClick={() => setStatus("Active")}>
              Active
            </button>
            <button type="button" className={`btn btn-sm ${status === "Resigned" ? "btn-primary" : "btn-outline"}`} onClick={() => setStatus("Resigned")}>
              Resigned
            </button>
          </div>

          <select
            aria-label="Sort Employees"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            style={{ padding: "6px 10px", minWidth: 185 }}
          >
            <option value="name_asc">Sort: Name (A → Z)</option>
            <option value="junior_to_senior">Sort: Junior → Senior</option>
            <option value="senior_to_junior">Sort: Senior → Junior</option>
            <option value="id_asc">Sort: ID (Low → High)</option>
            <option value="id_desc">Sort: ID (High → Low)</option>
          </select>

          <ModuleExcelTools
            moduleKey="employees"
            exportQuery={`q=${encodeURIComponent(q)}`}
            onUploadExcel={() => setUploadOpen(true)}
          />

          {user?.is_admin && (
            <>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() =>
                    setConfirmDel({
                      open: true,
                      mode: "selected",
                      id: 0,
                      name: `${selectedIds.length} selected employee(s)`,
                    })
                  }
                >
                  <Trash2 size={14} /> Delete Selected ({selectedIds.length})
                </button>
              )}
              {data.employees.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() =>
                    setConfirmDel({
                      open: true,
                      mode: "all",
                      id: 0,
                      name: `all ${data.employees.length} shown employee(s)`,
                    })
                  }
                >
                  <Trash2 size={14} /> Delete All
                </button>
              )}
              <Link href="/employees/add" className="btn btn-primary btn-sm">
                <Plus size={14} /> Add Employee
              </Link>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Employee Directory</h2>
          <span className="badge">{data.employees.length} shown</span>
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                {user?.is_admin && (
                  <th style={{ width: 38, textAlign: "center" }}>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                      disabled={data.employees.length === 0}
                      aria-label="Select All Employees"
                    />
                  </th>
                )}
                <th>Faculty ID</th>
                <th>Employee Name</th>
                <th>Designation</th>
                <th>Department</th>
                <th>Date of Joining</th>
                <th>Status</th>
                <th style={{ width: 140, textAlign: "center" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.employees.map((e: any) => (
                <tr key={e.id}>
                  {user?.is_admin && (
                    <td style={{ textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(e.id)}
                        onChange={() => toggleOne(e.id)}
                        aria-label={`Select ${e.full_name}`}
                      />
                    </td>
                  )}
                  <td><strong>{e.faculty_id || e.employee_id}</strong></td>
                  <td>
                    <Link href={`/employees/${e.id}`} style={{ fontWeight: 600 }}>
                      {e.full_name}
                    </Link>
                  </td>
                  <td>{e.designation || "—"}</td>
                  <td>{e.department || "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(e.date_of_joining)}</td>
                  <td>
                    <span className={`badge ${e.employee_status === "Active" ? "badge-green" : e.employee_status === "Resigned" ? "badge-red" : "badge-amber"}`}>
                      {e.employee_status}
                    </span>
                  </td>
                  <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                    <div className="action-group" style={{ justifyContent: "center" }}>
                      <Link href={`/employees/${e.id}`} className="btn btn-outline btn-icon" title="View Employee Profile" aria-label={`View ${e.full_name}`}>
                        <Eye size={14} />
                      </Link>
                      {user?.is_admin && (
                        <>
                          <Link href={`/employees/${e.id}/edit`} className="btn btn-outline btn-icon" title="Edit Employee" aria-label={`Edit ${e.full_name}`}>
                            <Pencil size={14} />
                          </Link>
                          <button type="button" className="btn btn-danger btn-icon" title="Delete Employee" aria-label={`Delete ${e.full_name}`} onClick={() => setConfirmDel({ open: true, mode: "single", id: e.id, name: `${e.employee_id} - ${e.full_name}` })}>
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {data.employees.length === 0 && (
                <tr>
                  <td colSpan={user?.is_admin ? 8 : 7}>No employees match the selected search or status.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmActionModal
        open={confirmDel.open}
        title={confirmDel.mode === "all" ? "Delete All Employees" : confirmDel.mode === "selected" ? "Delete Selected Employees" : "Delete Employee"}
        message={`Move ${confirmDel.name} to Backup & Restore (Recycle Bin)? Historical attendance and leave records will remain preserved.`}
        confirmLabel="Move to Recycle Bin"
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmDel({ open: false, mode: "single", id: 0, name: "" })}
      />

      <EmployeeExcelImportModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onImported={(res) => {
          setUploadOpen(false);
          const imported = res?.rows_imported || 0;
          const added = res?.rows_added ?? imported;
          const updated = res?.rows_updated ?? 0;
          const skipped = res?.rows_skipped || 0;
          const warnNote = (res?.warnings || [])[0] ? ` Note: ${res.warnings[0]}` : "";
          setMsg({
            type: imported > 0 ? "success" : "warning",
            text:
              imported > 0
                ? `Imported ${imported} employee(s) (${added} added, ${updated} updated)${skipped ? `, ${skipped} skipped` : ""}.${warnNote}`
                : `No new employees imported (${skipped} row(s) skipped).${warnNote}`,
          });
          void refreshAuth();
          void load();
        }}
      />
    </AppShell>
  );
}

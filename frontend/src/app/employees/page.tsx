"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, Eye, Filter, Pencil, Plus, Search, Trash2, UserCheck, UserMinus, Users } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConfirmActionModal } from "@/components/Modal";
import { EmployeeExcelImportModal } from "@/components/EmployeeExcelImportModal";
import { ModuleExcelTools } from "@/components/ModuleExcelTools";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

export default function EmployeesListPage() {
  const { user, refreshAuth } = useAuth();
  const [data, setData] = useState<any>({
    employees: [],
    departments: [],
    designations: [],
    summary: { total: 0, active: 0, resigned: 0 },
    deleted_items: [],
  });
  const [q, setQ] = useState("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");
  const [status, setStatus] = useState("");
  const [archived, setArchived] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);
  const [msg, setMsg] = useState<{ type: "success" | "danger" | "warning"; text: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<{ open: boolean; id: number; name: string }>({ open: false, id: 0, name: "" });
  const [uploadOpen, setUploadOpen] = useState(false);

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
    if (typeof window !== "undefined") {
      const initQ = new URLSearchParams(window.location.search).get("q");
      if (initQ) setQ(initQ);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFiltersOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const handleDelete = async () => {
    const { id } = confirmDel;
    setConfirmDel({ open: false, id: 0, name: "" });
    try {
      await apiFetch(`/api/employees/${id}`, { method: "DELETE" });
      setMsg({ type: "success", text: "Employee moved to Backup & Restore (Recycle Bin). Historical data preserved." });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  const activeFilterCount =
    (department ? 1 : 0) + (designation ? 1 : 0) + (status ? 1 : 0) + (archived ? 1 : 0);

  const resetFilters = () => {
    setDepartment("");
    setDesignation("");
    setStatus("");
    setArchived(false);
  };

  const summary = data.summary || { total: data.employees.length, active: 0, resigned: 0 };

  return (
    <AppShell pageTitle="Employee Directory">
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      {/* Three compact corporate summary cards */}
      <section className="emp-summary-grid" aria-label="Employee Summary">
        <div className="emp-summary-card">
          <div>
            <div className="emp-summary-label">Total Employees</div>
            <div className="emp-summary-num">{summary.total}</div>
          </div>
          <span className="emp-summary-icon" aria-hidden="true">
            <Users size={18} />
          </span>
        </div>

        <div className="emp-summary-card">
          <div>
            <div className="emp-summary-label">Active Employees</div>
            <div className="emp-summary-num">{summary.active}</div>
          </div>
          <span className="emp-summary-icon is-active" aria-hidden="true">
            <UserCheck size={18} />
          </span>
        </div>

        <div className="emp-summary-card">
          <div>
            <div className="emp-summary-label">Resigned Employees</div>
            <div className="emp-summary-num">{summary.resigned}</div>
          </div>
          <span className="emp-summary-icon is-resigned" aria-hidden="true">
            <UserMinus size={18} />
          </span>
        </div>
      </section>

      {/* Simple Top Toolbar */}
      <div className="dir-toolbar no-print">
        <div className="dir-search-wrap">
          <Search size={15} className="dir-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="dir-search-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search Employee by ID, Name, Email or Mobile..."
            aria-label="Search Employee"
          />
        </div>

        <div className="dir-actions">
          {/* Combined Filters Dropdown */}
          <div ref={filterRef} className={`torii-dropdown-wrap${filtersOpen ? " is-open" : ""}`}>
            <button
              type="button"
              className="btn btn-outline btn-sm torii-dropdown-btn"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <Filter size={13} />
              <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}</span>
              <ChevronDown size={13} className="torii-dropdown-chevron" />
            </button>

            {filtersOpen && (
              <div className="torii-filter-popover" role="dialog" aria-label="Employee Filters">
                <div className="form-group">
                  <label>Department</label>
                  <select value={department} onChange={(e) => setDepartment(e.target.value)}>
                    <option value="">All Departments</option>
                    {data.departments.map((d: string) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label>Designation</label>
                  <select value={designation} onChange={(e) => setDesignation(e.target.value)}>
                    <option value="">All Designations</option>
                    {data.designations.map((d: string) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label>Status</label>
                  <select value={status} onChange={(e) => setStatus(e.target.value)}>
                    <option value="">All Statuses</option>
                    <option value="Active">Active</option>
                    <option value="On Notice">On Notice</option>
                    <option value="Resigned">Resigned</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>

                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                  <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
                  <span>Show Archived Records Only</span>
                </label>

                <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                  <button type="button" className="btn btn-outline btn-sm" onClick={resetFilters}>
                    Reset
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setFiltersOpen(false)}>
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Compact Import & Export Dropdowns */}
          <ModuleExcelTools
            moduleKey="employees"
            exportQuery={`q=${encodeURIComponent(q)}&department=${encodeURIComponent(department)}`}
            onUploadExcel={() => setUploadOpen(true)}
          />

          {status === "Resigned" && (
            <Link href="/resigned" className="btn btn-outline btn-sm">
              Exit Checklist
            </Link>
          )}

          {/* Add Employee Button */}
          {user?.is_admin && (
            <Link href="/employees/add" className="btn btn-primary btn-sm">
              <Plus size={14} /> Add Employee
            </Link>
          )}
        </div>
      </div>

      {/* Clean Employee Directory Table */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Employee Directory</h2>
          <span className="badge">{data.employees.length} shown</span>
        </div>
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Employee ID</th>
                <th>Employee Name</th>
                <th>Designation</th>
                <th>Date of Joining</th>
                <th>Status</th>
                <th style={{ width: 120, textAlign: "center" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.employees.map((e: any) => (
                <tr key={e.id}>
                  <td><strong>{e.employee_id}</strong></td>
                  <td>
                    <Link href={`/employees/${e.id}`} style={{ fontWeight: 600 }}>
                      {e.full_name}
                    </Link>
                  </td>
                  <td>{e.designation || "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDate(e.date_of_joining)}</td>
                  <td>
                    <span
                      className={`badge ${
                        e.employee_status === "Active"
                          ? "badge-green"
                          : e.employee_status === "Resigned"
                          ? "badge-red"
                          : "badge-amber"
                      }`}
                    >
                      {e.employee_status}
                    </span>
                  </td>
                  <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                    <div className="action-group" style={{ justifyContent: "center" }}>
                      <Link
                        href={`/employees/${e.id}`}
                        className="btn btn-outline btn-icon"
                        title="View Employee Profile"
                        aria-label={`View ${e.full_name}`}
                      >
                        <Eye size={14} />
                      </Link>
                      {user?.is_admin && (
                        <>
                          <Link
                            href={`/employees/${e.id}/edit`}
                            className="btn btn-outline btn-icon"
                            title="Edit Employee"
                            aria-label={`Edit ${e.full_name}`}
                          >
                            <Pencil size={14} />
                          </Link>
                          <button
                            type="button"
                            className="btn btn-danger btn-icon"
                            title="Delete Employee"
                            aria-label={`Delete ${e.full_name}`}
                            onClick={() => setConfirmDel({ open: true, id: e.id, name: `${e.employee_id} - ${e.full_name}` })}
                          >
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
                  <td colSpan={6}>No employees match the selected criteria.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmActionModal
        open={confirmDel.open}
        title="Delete Employee"
        message={`Move employee '${confirmDel.name}' to Recycle Bin?`}
        confirmLabel="Move to Recycle Bin"
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmDel({ open: false, id: 0, name: "" })}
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

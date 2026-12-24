"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Download, Eye, FileSpreadsheet, FileText, Pencil, Plus, Search, Shield, Trash2, Upload } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmployeeExcelImportModal } from "@/components/EmployeeExcelImportModal";
import { ConfirmActionModal } from "@/components/Modal";
import { EmployeesTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

type MasterSection =
  | "personal"
  | "employment"
  | "education"
  | "experience"
  | "contact"
  | "confidential";

interface FieldDef {
  key: string;
  label: string;
  type?: "text" | "date" | "email" | "textarea" | "select" | "readonly";
  options?: string[];
  sensitive?: boolean;
  fullWidth?: boolean;
}

const SECTION_DEFS: Array<{ key: MasterSection; label: string; adminOnly?: boolean; fields: FieldDef[] }> = [
  {
    key: "personal",
    label: "Personal Details",
    fields: [
      { key: "sl_no", label: "Sl. No.", type: "readonly" },
      { key: "faculty_id", label: "Faculty ID" },
      { key: "staff_full_name", label: "Staff Full Name" },
      { key: "title", label: "Title", type: "select", options: ["", "Mr.", "Ms.", "Mrs.", "Dr.", "Prof."] },
      { key: "first_name", label: "First Name" },
      { key: "last_name", label: "Surname" },
      { key: "date_of_birth", label: "Date of Birth", type: "date" },
      { key: "father_name", label: "Father Name" },
      { key: "gender", label: "Gender", type: "select", options: ["", "Male", "Female", "Other"] },
      { key: "religion", label: "Religion", sensitive: true },
      { key: "caste", label: "Caste", sensitive: true },
      { key: "category", label: "Category", sensitive: true },
    ],
  },
  {
    key: "employment",
    label: "Employment Details",
    fields: [
      { key: "employee_id", label: "Unique Employee ID" },
      { key: "designation", label: "Designation" },
      { key: "department", label: "Department Name" },
      { key: "date_of_joining", label: "Date of Joining", type: "date" },
      { key: "employee_status", label: "Employee Status", type: "select", options: ["Active", "On Notice", "Resigned", "Inactive"] },
      { key: "employment_type", label: "Employment Type", type: "select", options: ["", "Full-Time", "Part-Time", "Contract", "Consultant"] },
      { key: "working_location", label: "Working Location" },
      { key: "reporting_manager", label: "Reporting Manager" },
    ],
  },
  {
    key: "education",
    label: "Educational Qualifications",
    fields: [
      { key: "pg_stream", label: "PG Stream" },
      { key: "pg_qualification", label: "PG Course" },
      { key: "pg_university", label: "PG University" },
      { key: "pg_passing_year", label: "PG Year of Passing" },
      { key: "ug_stream", label: "UG Stream" },
      { key: "ug_qualification", label: "UG Course/Branch/Combination" },
      { key: "ug_university", label: "UG University" },
      { key: "ug_passing_year", label: "UG Year of Passing" },
      { key: "additional_qualifications", label: "Others", type: "textarea", fullWidth: true },
    ],
  },
  {
    key: "experience",
    label: "Experience Details",
    fields: [
      { key: "teaching_experience_years", label: "Teaching Experience as Lecturer/Assistant Professor (Years)" },
      { key: "industry_experience_years", label: "Industry Experience (Years)" },
      { key: "research_experience_years", label: "Research Experience (Years)" },
      { key: "other_experience_years", label: "Any Other Experience (Years)" },
      { key: "previous_experience", label: "Previous Experience" },
      { key: "total_experience", label: "Total Experience" },
    ],
  },
  {
    key: "contact",
    label: "Contact Details",
    fields: [
      { key: "mobile_number", label: "Mobile Number" },
      { key: "college_email", label: "E-Mail (NCET Mail ID)", type: "email" },
      { key: "personal_email", label: "E-Mail (Gmail ID)", type: "email" },
      { key: "torii_email", label: "E-Mail (Torii Mail ID)", type: "email" },
      { key: "linkedin_url", label: "LinkedIn Profile Link" },
      { key: "address", label: "Address", type: "textarea", fullWidth: true },
    ],
  },
  {
    key: "confidential",
    label: "Confidential and Bank Details",
    adminOnly: true,
    fields: [
      { key: "pan_number", label: "PAN Number", sensitive: true },
      { key: "pf_nps_number", label: "Latest PF/NPS Number", sensitive: true },
      { key: "aadhaar_number", label: "Aadhaar Number", sensitive: true },
      { key: "salary_notes", label: "Pay Scale", sensitive: true },
      { key: "bank_account_details", label: "Bank A/C Number", sensitive: true },
      { key: "bank_name", label: "Bank Name", sensitive: true },
      { key: "bank_branch", label: "Bank Branch Name", sensitive: true },
      { key: "ifsc_code", label: "IFSC Code", sensitive: true },
    ],
  },
];

function maskValue(val: string): string {
  if (!val) return "—";
  if (val.length <= 4) return "*".repeat(val.length);
  return `${"*".repeat(val.length - 4)}${val.slice(-4)}`;
}

export default function EmployeeMasterDetailsPage() {
  const { user, refreshAuth } = useAuth();
  const [employees, setEmployees] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<number>(0);
  const [activeSection, setActiveSection] = useState<MasterSection>("personal");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [confirmDel, setConfirmDel] = useState<{ open: boolean; id: number; name: string }>({ open: false, id: 0, name: "" });
  const [msg, setMsg] = useState<{ type: "success" | "danger" | "warning"; text: string } | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    const res = await apiFetch<{ employees: any[] }>(`/api/employees?${params.toString()}`);
    const list = res.employees || [];
    setEmployees(list);
    setSelectedId((prev) => {
      if (prev && list.some((e) => e.id === prev)) return prev;
      return list[0]?.id || 0;
    });
  }, [q]);

  useEffect(() => {
    if (user) {
      load().catch((err) => setMsg({ type: "danger", text: err?.message || "Failed to load employees." }));
    }
  }, [user, load]);

  const selectedIndex = useMemo(() => employees.findIndex((e) => e.id === selectedId), [employees, selectedId]);
  const selectedEmp = selectedIndex >= 0 ? employees[selectedIndex] : null;

  const populateDraft = useCallback((emp: any) => {
    if (!emp) {
      setDraft({});
      return;
    }
    const next: Record<string, string> = {};
    SECTION_DEFS.forEach((sec) => {
      sec.fields.forEach((f) => {
        if (f.key === "sl_no") return;
        const dbKey = f.key === "staff_full_name" ? "full_name" : f.key;
        next[f.key] = emp[dbKey] ?? "";
      });
    });
    setDraft(next);
  }, []);

  useEffect(() => {
    if (!editing && selectedEmp) {
      populateDraft(selectedEmp);
    }
  }, [selectedEmp, editing, populateDraft]);

  const selectEmployee = (emp: any, startEditing = false) => {
    setSelectedId(emp.id);
    populateDraft(emp);
    setEditing(startEditing && Boolean(user?.is_admin));
    setRevealSensitive(false);
    setMsg(null);
    setTimeout(() => profileRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmp || !user?.is_admin) return;
    setSaving(true);
    setMsg(null);
    try {
      const payload: Record<string, string> = {};
      Object.entries(draft).forEach(([k, v]) => {
        const dbKey = k === "staff_full_name" ? "full_name" : k;
        payload[dbKey] = v;
      });
      await apiFetch(`/api/employees/${selectedEmp.id}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setEditing(false);
      setMsg({ type: "success", text: `Updated master details for ${payload.full_name || selectedEmp.full_name}.` });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save master details." });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const { id, name } = confirmDel;
    setConfirmDel({ open: false, id: 0, name: "" });
    try {
      await apiFetch(`/api/employees/${id}`, { method: "DELETE" });
      setEditing(false);
      setMsg({ type: "success", text: `'${name}' moved to Recycle Bin. Historical attendance and leave records preserved.` });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  const visibleSections = SECTION_DEFS.filter((s) => !s.adminOnly || user?.is_admin);
  const currentSection = visibleSections.find((s) => s.key === activeSection) || visibleSections[0];
  const exportQuery = q ? `q=${encodeURIComponent(q)}&` : "";

  const displayFieldValue = (f: FieldDef, emp: any, slNo: number): string => {
    if (f.key === "sl_no") return String(slNo);
    const dbKey = f.key === "staff_full_name" ? "full_name" : f.key;
    const raw = String(emp[dbKey] ?? "").trim();
    if (!raw) return "—";
    if (f.type === "date") return fmtDate(raw);
    if (f.sensitive && !user?.is_admin) return "Restricted (HR Admin Only)";
    if (f.sensitive && !revealSensitive && activeSection === "confidential") return maskValue(raw);
    return raw;
  };

  return (
    <AppShell pageTitle="Employees — Master Details">
      <EmployeesTabs active="master" />
      {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

      <div className="dir-toolbar no-print">
        <div className="dir-search-wrap">
          <Search size={15} className="dir-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="dir-search-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search Employee by ID, Faculty ID, Name, Department or Designation..."
            aria-label="Search Employee"
          />
        </div>

        <div className="dir-actions" style={{ flexWrap: "wrap" }}>
          {user?.is_admin && (
            <>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setUploadOpen(true)}>
                <Upload size={13} /> Upload Excel
              </button>
              <a href="/api/import-export/module/employees/template" className="btn btn-outline btn-sm">
                <FileSpreadsheet size={13} /> Download Excel Template
              </a>
            </>
          )}
          <a href={`/api/import-export/module/employees/export?${exportQuery}fmt=excel`} className="btn btn-navy btn-sm">
            <Download size={13} /> Download Excel
          </a>
          <a href={`/api/import-export/module/employees/export?${exportQuery}fmt=pdf`} className="btn btn-outline btn-sm">
            <FileText size={13} /> Download PDF
          </a>
          {user?.is_admin && (
            <Link href="/employees/add" className="btn btn-primary btn-sm">
              <Plus size={14} /> Add Employee
            </Link>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Select Employee ({employees.length})</h2>
          {employees.length > 0 && (
            <select
              aria-label="Quick Select Employee"
              value={selectedId || ""}
              onChange={(e) => {
                const found = employees.find((emp) => emp.id === Number(e.target.value));
                if (found) selectEmployee(found, false);
              }}
              style={{ maxWidth: 280, padding: "5px 10px" }}
            >
              {employees.map((e, i) => (
                <option key={e.id} value={e.id}>
                  {i + 1}. {e.faculty_id || e.employee_id} — {e.full_name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="table-responsive" style={{ maxHeight: 280, overflowY: "auto" }}>
          <table>
            <thead>
              <tr>
                <th style={{ width: 64 }}>Sl. No.</th>
                <th>Faculty ID</th>
                <th>Employee ID</th>
                <th>Staff Full Name</th>
                <th>Designation</th>
                <th>Department Name</th>
                <th>Status</th>
                <th style={{ width: 170, textAlign: "center" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((e, idx) => {
                const isSelected = e.id === selectedId;
                return (
                  <tr
                    key={e.id}
                    onClick={() => selectEmployee(e, false)}
                    style={{ cursor: "pointer", background: isSelected ? "rgba(55, 81, 126, 0.08)" : undefined }}
                  >
                    <td><strong>{idx + 1}</strong></td>
                    <td>{e.faculty_id || "—"}</td>
                    <td><strong>{e.employee_id}</strong></td>
                    <td><strong>{e.full_name}</strong></td>
                    <td>{e.designation || "—"}</td>
                    <td>{e.department || "—"}</td>
                    <td>
                      <span className={`badge ${e.employee_status === "Active" ? "badge-green" : e.employee_status === "Resigned" ? "badge-red" : "badge-amber"}`}>
                        {e.employee_status}
                      </span>
                    </td>
                    <td style={{ textAlign: "center", whiteSpace: "nowrap" }} onClick={(ev) => ev.stopPropagation()}>
                      <div className="action-group" style={{ justifyContent: "center" }}>
                        <Link
                          href={`/employees/${e.id}`}
                          className="btn btn-outline btn-icon"
                          title="View Complete Details"
                          aria-label={`View Complete Details for ${e.full_name}`}
                        >
                          <Eye size={14} />
                        </Link>
                        {user?.is_admin && (
                          <>
                            <button
                              type="button"
                              className="btn btn-outline btn-icon"
                              title="Edit Employee Master Details"
                              aria-label={`Edit ${e.full_name}`}
                              onClick={() => selectEmployee(e, true)}
                            >
                              <Pencil size={14} />
                            </button>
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
                );
              })}
              {employees.length === 0 && (
                <tr>
                  <td colSpan={8}>No employees match your search.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedEmp && (
        <div className="card" ref={profileRef}>
          <div className="card-header" style={{ flexWrap: "wrap", gap: 10 }}>
            <div>
              <h2 className="card-title" style={{ marginBottom: 2 }}>
                Sl. No. {selectedIndex + 1} — {selectedEmp.full_name}
              </h2>
              <div style={{ fontSize: 12.5, opacity: 0.8 }}>
                Employee ID: <strong>{selectedEmp.employee_id}</strong> &bull; Faculty ID:{" "}
                <strong>{selectedEmp.faculty_id || "—"}</strong> &bull; {selectedEmp.designation || "—"} ({selectedEmp.department || "—"})
              </div>
            </div>

            <div className="action-group no-print" style={{ flexWrap: "wrap" }}>
              <Link href={`/employees/${selectedEmp.id}`} className="btn btn-outline btn-sm">
                <Eye size={13} /> View Complete Details
              </Link>
              {user?.is_admin && !editing && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing(true)}>
                  <Pencil size={13} /> Edit
                </button>
              )}
              {user?.is_admin && editing && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setEditing(false);
                    populateDraft(selectedEmp);
                  }}
                >
                  Cancel Edit
                </button>
              )}
              {user?.is_admin && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => setConfirmDel({ open: true, id: selectedEmp.id, name: `${selectedEmp.employee_id} - ${selectedEmp.full_name}` })}
                >
                  <Trash2 size={13} /> Delete
                </button>
              )}
            </div>
          </div>

          <div className="profile-tabs" role="tablist" aria-label="Employee Master Sections">
            {visibleSections.map((sec, idx) => (
              <button
                key={sec.key}
                type="button"
                role="tab"
                className={`profile-tab-btn${activeSection === sec.key ? " active" : ""}`}
                onClick={() => setActiveSection(sec.key)}
              >
                {idx + 1}. {sec.label}
              </button>
            ))}
          </div>

          {activeSection === "confidential" && user?.is_admin && !editing && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <span style={{ fontSize: 12.5, opacity: 0.85, display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Shield size={14} /> Restricted to authorized HR administrators
              </span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setRevealSensitive((v) => !v)}>
                {revealSensitive ? "Mask Sensitive Values" : "Show Unmasked Values"}
              </button>
            </div>
          )}

          {editing && user?.is_admin ? (
            <form onSubmit={handleSave}>
              <div className="form-grid">
                {currentSection.fields.map((f) => {
                  const style = f.fullWidth ? { gridColumn: "1 / -1" } : undefined;
                  if (f.type === "readonly") {
                    return (
                      <div key={f.key} className="form-group" style={style}>
                        <label>{f.label}</label>
                        <input value={String(selectedIndex + 1)} readOnly />
                      </div>
                    );
                  }
                  if (f.type === "select") {
                    return (
                      <div key={f.key} className="form-group" style={style}>
                        <label>{f.label}</label>
                        <select
                          value={draft[f.key] ?? ""}
                          onChange={(e) => setDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                        >
                          {(f.options || []).map((opt) => (
                            <option key={opt} value={opt}>{opt || "Select"}</option>
                          ))}
                        </select>
                      </div>
                    );
                  }
                  if (f.type === "textarea") {
                    return (
                      <div key={f.key} className="form-group" style={style}>
                        <label>{f.label}</label>
                        <textarea
                          rows={2}
                          value={draft[f.key] ?? ""}
                          onChange={(e) => setDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                        />
                      </div>
                    );
                  }
                  return (
                    <div key={f.key} className="form-group" style={style}>
                      <label>{f.label}</label>
                      <input
                        type={f.type || "text"}
                        value={draft[f.key] ?? ""}
                        onChange={(e) => setDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                        required={f.key === "employee_id" || f.key === "staff_full_name"}
                      />
                    </div>
                  );
                })}
              </div>
              <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--border)", display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setEditing(false);
                    populateDraft(selectedEmp);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                  {saving ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          ) : (
            <div className="detail-grid">
              {currentSection.fields.map((f) => {
                const val = displayFieldValue(f, selectedEmp, selectedIndex + 1);
                return (
                  <div
                    key={f.key}
                    className="detail-item"
                    style={f.fullWidth ? { gridColumn: "1 / -1" } : undefined}
                  >
                    <label>{f.label}</label>
                    <span>
                      {f.key === "linkedin_url" && val !== "—" ? (
                        <a href={val.startsWith("http") ? val : `https://${val}`} target="_blank" rel="noreferrer">
                          {val}
                        </a>
                      ) : (
                        val
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <ConfirmActionModal
        open={confirmDel.open}
        title="Delete Employee"
        message={`Move employee '${confirmDel.name}' to Recycle Bin?`}
        confirmLabel="Move to Recycle Bin"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDel({ open: false, id: 0, name: "" })}
      />

      <EmployeeExcelImportModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onImported={() => {
          setMsg({ type: "success", text: "Employee Master Excel imported successfully." });
          void load();
        }}
      />
    </AppShell>
  );
}

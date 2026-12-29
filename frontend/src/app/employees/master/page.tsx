"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, Eye, FileSpreadsheet, FileText, Pencil, Plus, Printer, Search, Shield, Trash2, Upload } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmployeeExcelImportModal } from "@/components/EmployeeExcelImportModal";
import { ConfirmActionModal } from "@/components/Modal";
import { EmployeesTabs } from "@/components/SectionTabs";
import { apiFetch } from "@/lib/api";
import { fmtDate } from "@/lib/format";

interface FieldDef {
  key: string;
  label: string;
  type?: "text" | "date" | "email" | "textarea" | "select" | "readonly";
  options?: string[];
  sensitive?: boolean;
  fullWidth?: boolean;
}

interface SectionDef {
  title: string;
  adminOnly?: boolean;
  fields: FieldDef[];
}

const SHEET_SECTIONS: SectionDef[] = [
  {
    title: "Personal Details",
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
    title: "Employment Details",
    fields: [
      { key: "employee_id", label: "Unique Employee ID" },
      { key: "seniority_order", label: "Seniority Rank (1 = Senior)" },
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
    title: "Educational Qualifications",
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
    title: "Experience Details",
    fields: [
      { key: "teaching_experience_years", label: "Teaching Experience as Lecturer/Assistant Professor (Years)" },
      { key: "industry_experience_years", label: "Industry Experience (Years)" },
      { key: "research_experience_years", label: "Research Experience (Years)" },
      { key: "other_experience_years", label: "Any Other Experience (Years)" },
    ],
  },
  {
    title: "Contact Details",
    fields: [
      { key: "mobile_number", label: "Mobile Number" },
      { key: "college_email", label: "E-Mail (NCET Mail ID)", type: "email" },
      { key: "personal_email", label: "E-Mail (Gmail ID)", type: "email" },
      { key: "torii_email", label: "E-Mail (Torii Mail ID)", type: "email" },
      { key: "linkedin_url", label: "LinkedIn Profile Link", fullWidth: true },
      { key: "address", label: "Address", type: "textarea", fullWidth: true },
    ],
  },
  {
    title: "Confidential and Bank Details",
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

type RowChunk =
  | { full: true; field: FieldDef }
  | { full?: false; left: FieldDef; right?: FieldDef };

function groupFieldsIntoRows(fields: FieldDef[]): RowChunk[] {
  const rows: RowChunk[] = [];
  let buffer: FieldDef | null = null;
  for (const f of fields) {
    if (f.fullWidth) {
      if (buffer) {
        rows.push({ left: buffer });
        buffer = null;
      }
      rows.push({ full: true, field: f });
    } else if (!buffer) {
      buffer = f;
    } else {
      rows.push({ left: buffer, right: f });
      buffer = null;
    }
  }
  if (buffer) rows.push({ left: buffer });
  return rows;
}

function maskVal(val: string): string {
  if (!val) return "—";
  if (val.length <= 4) return "*".repeat(val.length);
  return `${"*".repeat(val.length - 4)}${val.slice(-4)}`;
}

export default function EmployeeInformationSheetPage() {
  const { user, refreshAuth } = useAuth();
  const [employees, setEmployees] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("senior_to_junior");
  const [selectedId, setSelectedId] = useState<number>(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [desigReason, setDesigReason] = useState("");
  const [desigEffDate, setDesigEffDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [confirmDesig, setConfirmDesig] = useState(false);
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [confirmDel, setConfirmDel] = useState<{ open: boolean; id: number; name: string }>({ open: false, id: 0, name: "" });
  const [msg, setMsg] = useState<{ type: "success" | "danger" | "warning"; text: string } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (sort) params.set("sort", sort);
    const res = await apiFetch<{ employees: any[]; active_sort?: string }>(`/api/employees?${params.toString()}`);
    if (res.active_sort) setSort(res.active_sort);
    const list = res.employees || [];
    setEmployees(list);
    setSelectedId((prev) => {
      if (prev && list.some((e) => e.id === prev)) return prev;
      return list[0]?.id || 0;
    });
  }, [q, sort]);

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
    SHEET_SECTIONS.forEach((sec) => {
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

  const handleSelectEmployee = (empId: number) => {
    setSelectedId(empId);
    const found = employees.find((e) => e.id === empId);
    if (found) populateDraft(found);
    setEditing(false);
    setRevealSensitive(false);
    setMsg(null);
  };

  const executeSave = async () => {
    if (!selectedEmp || !user?.is_admin) return;
    setSaving(true);
    setMsg(null);
    try {
      const payload: Record<string, string> = {};
      Object.entries(draft).forEach(([k, v]) => {
        const dbKey = k === "staff_full_name" ? "full_name" : k;
        payload[dbKey] = v;
      });
      if ((draft.designation || "").trim() !== (selectedEmp.designation || "").trim()) {
        payload.designation_change_reason = desigReason || "Designation updated by HR";
        payload.designation_effective_date = desigEffDate;
      }
      await apiFetch(`/api/employees/${selectedEmp.id}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setEditing(false);
      setDesigReason("");
      setMsg({ type: "success", text: `Saved Employee Information Sheet for ${payload.full_name || selectedEmp.full_name}.` });
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Failed to save changes." });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmp || !user?.is_admin) return;
    if ((draft.designation || "").trim() !== (selectedEmp.designation || "").trim()) {
      setConfirmDesig(true);
      return;
    }
    await executeSave();
  };

  const handleDelete = async () => {
    const { id, name } = confirmDel;
    setConfirmDel({ open: false, id: 0, name: "" });
    try {
      await apiFetch(`/api/employees/${id}`, { method: "DELETE" });
      setEditing(false);
      setMsg({ type: "success", text: `'${name}' moved to Recycle Bin. Historical records preserved.` });
      await refreshAuth();
      await load();
    } catch (err: any) {
      setMsg({ type: "danger", text: err?.message || "Delete failed." });
    }
  };

  const visibleSections = SHEET_SECTIONS.filter((sec) => !sec.adminOnly || user?.is_admin).map((sec) => ({
    ...sec,
    fields: sec.fields.filter((f) => !(f.sensitive && !user?.is_admin)),
  }));

  const exportAllQuery = q ? `q=${encodeURIComponent(q)}&` : "";

  const formatCellValue = (f: FieldDef, emp: any, slNo: number, sectionAdminOnly?: boolean) => {
    if (f.key === "sl_no") return String(slNo);
    const dbKey = f.key === "staff_full_name" ? "full_name" : f.key;
    const raw = String(emp[dbKey] ?? "").trim();
    if (!raw) return "—";
    if (f.type === "date") return fmtDate(raw);
    if (sectionAdminOnly && f.sensitive && !revealSensitive) return maskVal(raw);
    return raw;
  };

  const renderEditControl = (f: FieldDef) => {
    if (f.type === "readonly") {
      return <input value={String(selectedIndex + 1)} readOnly />;
    }
    if (f.type === "select") {
      return (
        <select value={draft[f.key] ?? ""} onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.value }))}>
          {(f.options || []).map((opt) => (
            <option key={opt} value={opt}>{opt || "Select"}</option>
          ))}
        </select>
      );
    }
    if (f.type === "textarea") {
      return (
        <textarea
          rows={2}
          value={draft[f.key] ?? ""}
          onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.value }))}
        />
      );
    }
    return (
      <input
        type={f.type || "text"}
        value={draft[f.key] ?? ""}
        onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.value }))}
        required={f.key === "employee_id" || f.key === "staff_full_name"}
      />
    );
  };

  return (
    <AppShell pageTitle="Employee Information Sheet">
      <EmployeesTabs active="master" />
      {msg && <div className={`alert alert-${msg.type} no-print`}>{msg.text}</div>}

      {/* Top Search, Employee Selector & Complete Master Tools */}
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
          <select
            aria-label="Sort Employees"
            value={sort}
            onChange={(e) => {
              const next = e.target.value;
              setSort(next);
              void apiFetch("/api/employees/sort-preference", { method: "PUT", body: JSON.stringify({ sort: next }) }).catch(() => {});
            }}
            style={{ padding: "6px 10px", minWidth: 175 }}
          >
            <option value="senior_to_junior">Sort: Senior → Junior</option>
            <option value="junior_to_senior">Sort: Junior → Senior</option>
            <option value="name_asc">Sort: Name (A → Z)</option>
            <option value="id_asc">Sort: ID (Low → High)</option>
            <option value="id_desc">Sort: ID (High → Low)</option>
          </select>

          <select
            aria-label="Select Employee"
            value={selectedId || ""}
            onChange={(e) => handleSelectEmployee(Number(e.target.value))}
            style={{ minWidth: 230, padding: "6px 10px" }}
          >
            {employees.length === 0 && <option value="">No matching employees</option>}
            {employees.map((e, i) => (
              <option key={e.id} value={e.id}>
                {i + 1}. {e.faculty_id || e.employee_id} — {e.full_name}
              </option>
            ))}
          </select>

          {user?.is_admin && (
            <>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setUploadOpen(true)}>
                <Upload size={13} /> Upload Excel
              </button>
              <a href="/api/import-export/module/employees/template" className="btn btn-outline btn-sm">
                <FileSpreadsheet size={13} /> Excel Template
              </a>
            </>
          )}

          <a
            href={`/api/import-export/module/employees/export?${exportAllQuery}fmt=excel`}
            className="btn btn-outline btn-sm"
            title="Download Complete Employee Master Excel (All 42 Columns)"
          >
            <Download size={13} /> Complete Master Excel
          </a>
          <a
            href={`/api/import-export/module/employees/export?${exportAllQuery}fmt=pdf`}
            className="btn btn-outline btn-sm"
            title="Download Complete Employee Master PDF Sheets"
          >
            <FileText size={13} /> Complete Master PDF
          </a>

          {user?.is_admin && (
            <Link href="/employees/add" className="btn btn-primary btn-sm">
              <Plus size={14} /> Add Employee
            </Link>
          )}
        </div>
      </div>

      {!selectedEmp ? (
        <div className="card">No employee records match your search.</div>
      ) : (
        <form onSubmit={handleSave} className="card info-sheet-card">
          {/* Official Header Banner */}
          <div className="info-sheet-letterhead">
            <div className="info-sheet-brand">
              <img src="/img/torii_logo.png" alt="TORII Logo" className="info-sheet-logo" />
              <div>
                <div className="info-sheet-company">TORII MINDS LLP</div>
                <div className="info-sheet-title">EMPLOYEE INFORMATION SHEET</div>
              </div>
            </div>

            <div className="action-group no-print" style={{ flexWrap: "wrap" }}>
              {user?.is_admin && !editing && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing(true)}>
                  <Pencil size={13} /> Edit Details
                </button>
              )}
              {user?.is_admin && editing && (
                <>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                    {saving ? "Saving..." : "Save Changes"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ color: "#FFFFFF", borderColor: "rgba(255,255,255,0.45)" }}
                    onClick={() => {
                      setEditing(false);
                      populateDraft(selectedEmp);
                    }}
                  >
                    Cancel
                  </button>
                </>
              )}
              <Link
                href={`/employees/${selectedEmp.id}`}
                className="btn btn-outline btn-sm"
                style={{ color: "#FFFFFF", borderColor: "rgba(255,255,255,0.45)" }}
              >
                <Eye size={13} /> Full Profile
              </Link>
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

          {/* Employee Summary Strip */}
          <div className="info-sheet-meta">
            <div>
              <strong>Sl. No.:</strong> {selectedIndex + 1} &nbsp;|&nbsp;
              <strong>Employee ID:</strong> {selectedEmp.employee_id} &nbsp;|&nbsp;
              <strong>Faculty ID:</strong> {selectedEmp.faculty_id || "—"} &nbsp;|&nbsp;
              <strong>Staff Name:</strong> {selectedEmp.full_name}
            </div>
            <div>
              <span className={`badge ${selectedEmp.employee_status === "Active" ? "badge-green" : selectedEmp.employee_status === "Resigned" ? "badge-red" : "badge-amber"}`}>
                {selectedEmp.employee_status}
              </span>
            </div>
          </div>

          {/* All Six Sections in Official Label-Value Tables */}
          <div className="info-sheet-body">
            {editing && user?.is_admin && (draft.designation || "").trim() !== (selectedEmp.designation || "").trim() && (
              <div className="alert alert-info" style={{ marginBottom: 0 }}>
                <strong>Designation Change Detected:</strong>{" "}
                <code>{selectedEmp.designation || "—"}</code> &rarr; <code>{draft.designation || "—"}</code>
                <div className="form-grid" style={{ marginTop: 10 }}>
                  <div className="form-group">
                    <label>Effective Date</label>
                    <input type="date" value={desigEffDate} onChange={(e) => setDesigEffDate(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label>Reason / Promotion Notes</label>
                    <input
                      value={desigReason}
                      onChange={(e) => setDesigReason(e.target.value)}
                      placeholder="e.g. Promotion / Role change"
                    />
                  </div>
                </div>
              </div>
            )}
            {visibleSections.map((sec) => {
              const rows = groupFieldsIntoRows(sec.fields);
              return (
                <section key={sec.title} className="info-sheet-section">
                  <div className="info-sheet-section-head">
                    <span>{sec.title}</span>
                    {sec.adminOnly && !editing && (
                      <div className="no-print" style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 500, textTransform: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <Shield size={13} /> Restricted to HR Administrators
                        </span>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ padding: "2px 8px", fontSize: 11.5, textTransform: "none" }}
                          onClick={() => setRevealSensitive((v) => !v)}
                        >
                          {revealSensitive ? "Hide Values" : "Show Values"}
                        </button>
                      </div>
                    )}
                  </div>

                  <table className="info-sheet-table">
                    <tbody>
                      {rows.map((r, rIdx) =>
                        "full" in r && r.full ? (
                          <tr key={`${sec.title}-full-${rIdx}`}>
                            <th className="sheet-lbl">{r.field.label}</th>
                            <td className="sheet-val" colSpan={3}>
                              {editing && user?.is_admin
                                ? renderEditControl(r.field)
                                : r.field.key === "linkedin_url" && selectedEmp.linkedin_url
                                ? (
                                  <a
                                    href={String(selectedEmp.linkedin_url).startsWith("http") ? selectedEmp.linkedin_url : `https://${selectedEmp.linkedin_url}`}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {selectedEmp.linkedin_url}
                                  </a>
                                )
                                : formatCellValue(r.field, selectedEmp, selectedIndex + 1, sec.adminOnly)}
                            </td>
                          </tr>
                        ) : (
                          <tr key={`${sec.title}-pair-${rIdx}`}>
                            <th className="sheet-lbl">{r.left.label}</th>
                            <td className="sheet-val">
                              {editing && user?.is_admin
                                ? renderEditControl(r.left)
                                : formatCellValue(r.left, selectedEmp, selectedIndex + 1, sec.adminOnly)}
                            </td>
                            {r.right ? (
                              <>
                                <th className="sheet-lbl">{r.right.label}</th>
                                <td className="sheet-val">
                                  {editing && user?.is_admin
                                    ? renderEditControl(r.right)
                                    : formatCellValue(r.right, selectedEmp, selectedIndex + 1, sec.adminOnly)}
                                </td>
                              </>
                            ) : (
                              <>
                                <th className="sheet-lbl"></th>
                                <td className="sheet-val"></td>
                              </>
                            )}
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </section>
              );
            })}
          </div>

          {/* Bottom Export & Print Action Bar */}
          <div className="info-sheet-footer no-print">
            <div style={{ fontSize: 12.5, color: "var(--muted-text)" }}>
              Individual Sheet: <strong>{selectedEmp.full_name}</strong> ({selectedEmp.faculty_id || selectedEmp.employee_id})
            </div>

            <div className="action-group" style={{ flexWrap: "wrap" }}>
              <a
                href={`/api/import-export/module/employees/export?employee_pk=${selectedEmp.id}&fmt=excel`}
                className="btn btn-navy btn-sm"
                title="Download Individual Employee Excel (All 42 Columns)"
              >
                <Download size={14} /> Download Excel
              </a>
              <a
                href={`/api/import-export/module/employees/export?employee_pk=${selectedEmp.id}&fmt=pdf`}
                className="btn btn-primary btn-sm"
                title="Download Individual Employee A4 PDF"
              >
                <FileText size={14} /> Download PDF
              </a>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => window.print()}>
                <Printer size={14} /> Print
              </button>
            </div>
          </div>
        </form>
      )}

      <ConfirmActionModal
        open={confirmDesig}
        title="Confirm Designation Change"
        message={`Change designation for '${selectedEmp?.full_name}' from '${selectedEmp?.designation || "—"}' to '${draft.designation || "—"}'? A revision history entry will be saved.`}
        confirmLabel="Confirm & Save Designation"
        confirmClass="btn-primary"
        onConfirm={() => {
          setConfirmDesig(false);
          void executeSave();
        }}
        onCancel={() => setConfirmDesig(false)}
      />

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
          setMsg({ type: "success", text: "Employee Excel imported successfully." });
          void load();
        }}
      />
    </AppShell>
  );
}

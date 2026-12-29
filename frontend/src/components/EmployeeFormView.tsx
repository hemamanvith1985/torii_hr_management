"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { ConfirmActionModal } from "@/components/Modal";
import { apiFetch } from "@/lib/api";

const INITIAL: Record<string, string> = {
  employee_id: "", faculty_id: "", full_name: "", title: "", first_name: "", last_name: "",
  date_of_birth: "", gender: "", father_name: "", religion: "", caste: "", category: "", marital_status: "",
  mobile_number: "", emergency_contact_number: "", college_email: "", personal_email: "", torii_email: "",
  address: "", linkedin_url: "",
  department: "", designation: "", date_of_joining: "", employment_type: "", working_location: "",
  employee_status: "Active", reporting_manager: "", seniority_order: "",
  previous_experience: "", total_experience: "", teaching_experience_years: "", industry_experience_years: "",
  research_experience_years: "", other_experience_years: "",
  ug_stream: "", ug_qualification: "", ug_university: "", ug_passing_year: "",
  pg_stream: "", pg_qualification: "", pg_university: "", pg_passing_year: "", additional_qualifications: "",
  pan_number: "", aadhaar_number: "", pf_nps_number: "", bank_account_details: "",
  bank_name: "", bank_branch: "", ifsc_code: "", salary_notes: "",
};

type FormTab = "personal" | "employment" | "education" | "experience" | "contact" | "confidential";

export function EmployeeFormView({ mode, empId }: { mode: "Add" | "Edit"; empId?: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<FormTab>("personal");
  const [form, setForm] = useState<Record<string, string>>(INITIAL);
  const [originalDesignation, setOriginalDesignation] = useState("");
  const [desigReason, setDesigReason] = useState("");
  const [desigEffDate, setDesigEffDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [confirmDesig, setConfirmDesig] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (mode === "Edit" && empId) {
      apiFetch(`/api/employees/${empId}`).then((res) => {
        const emp = res.employee || {};
        const next: Record<string, string> = {};
        Object.keys(INITIAL).forEach((k) => {
          next[k] = emp[k] === null || emp[k] === undefined ? "" : String(emp[k]);
        });
        setForm(next);
        setOriginalDesignation(String(emp.designation || ""));
      });
    }
  }, [mode, empId]);

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const designationChanged = mode === "Edit" && form.designation.trim() !== originalDesignation.trim();

  const submitForm = async () => {
    setError("");
    setSaving(true);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, v));
      if (designationChanged) {
        fd.append("designation_change_reason", desigReason || "Designation updated by HR");
        fd.append("designation_effective_date", desigEffDate);
      }
      if (photoFile) fd.append("photo_file", photoFile);

      if (mode === "Add") {
        const res = await apiFetch<{ id: number }>("/api/employees", { method: "POST", body: fd });
        router.push(`/employees/${res.id}`);
      } else {
        await apiFetch(`/api/employees/${empId}`, { method: "PUT", body: fd });
        router.push(`/employees/${empId}`);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to save employee.");
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (designationChanged) {
      setConfirmDesig(true);
      return;
    }
    await submitForm();
  };

  const tabs: Array<{ key: FormTab; label: string }> = [
    { key: "personal", label: "1. Personal Details" },
    { key: "employment", label: "2. Employment Details" },
    { key: "education", label: "3. Educational Qualifications" },
    { key: "experience", label: "4. Experience Details" },
    { key: "contact", label: "5. Contact Details" },
    { key: "confidential", label: "6. Confidential & Bank Details" },
  ];

  return (
    <AppShell pageTitle={`${mode} Employee`}>
      <div style={{ marginBottom: 14 }}>
        <Link href="/employees" className="btn btn-outline btn-sm">&larr; Back to Employees</Link>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}

      <form onSubmit={handleSubmit}>
        <div className="card">
          <div className="profile-tabs" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                className={`profile-tab-btn${tab === t.key ? " active" : ""}`}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === "personal" && (
            <div className="form-grid">
              <div className="form-group"><label>Internal Employee ID *</label><input value={form.employee_id} onChange={set("employee_id")} required placeholder="e.g. 001 or FAC001" /></div>
              <div className="form-group"><label>Faculty ID</label><input value={form.faculty_id} onChange={set("faculty_id")} /></div>
              <div className="form-group"><label>Staff Full Name *</label><input value={form.full_name} onChange={set("full_name")} required /></div>
              <div className="form-group">
                <label>Title</label>
                <select value={form.title} onChange={set("title")}>
                  <option value="">Select Title</option>
                  <option value="Mr.">Mr.</option><option value="Ms.">Ms.</option><option value="Mrs.">Mrs.</option>
                  <option value="Dr.">Dr.</option><option value="Prof.">Prof.</option>
                </select>
              </div>
              <div className="form-group"><label>First Name</label><input value={form.first_name} onChange={set("first_name")} /></div>
              <div className="form-group"><label>Surname</label><input value={form.last_name} onChange={set("last_name")} /></div>
              <div className="form-group"><label>Date of Birth</label><input type="date" value={form.date_of_birth} onChange={set("date_of_birth")} /></div>
              <div className="form-group">
                <label>Gender</label>
                <select value={form.gender} onChange={set("gender")}>
                  <option value="">Select Gender</option>
                  <option value="Male">Male</option><option value="Female">Female</option><option value="Other">Other</option>
                </select>
              </div>
              <div className="form-group"><label>Father Name</label><input value={form.father_name} onChange={set("father_name")} /></div>
              <div className="form-group"><label>Religion</label><input value={form.religion} onChange={set("religion")} /></div>
              <div className="form-group"><label>Caste</label><input value={form.caste} onChange={set("caste")} /></div>
              <div className="form-group"><label>Category</label><input value={form.category} onChange={set("category")} /></div>
              <div className="form-group">
                <label>Marital Status</label>
                <select value={form.marital_status} onChange={set("marital_status")}>
                  <option value="">Select</option>
                  <option value="Single">Single</option><option value="Married">Married</option><option value="Other">Other</option>
                </select>
              </div>
              <div className="form-group"><label>Employee Photo</label><input type="file" accept="image/*" onChange={(e) => setPhotoFile(e.target.files?.[0] || null)} /></div>
            </div>
          )}

          {tab === "employment" && (
            <div className="form-grid">
              <div className="form-group"><label>Designation</label><input value={form.designation} onChange={set("designation")} /></div>
              <div className="form-group"><label>Department Name</label><input value={form.department} onChange={set("department")} /></div>
              <div className="form-group"><label>Date of Joining</label><input type="date" value={form.date_of_joining} onChange={set("date_of_joining")} /></div>
              <div className="form-group">
                <label>Employee Status</label>
                <select value={form.employee_status} onChange={set("employee_status")}>
                  <option value="Active">Active</option>
                  <option value="On Notice">On Notice</option>
                  <option value="Resigned">Resigned</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
              <div className="form-group">
                <label>Employment Type</label>
                <select value={form.employment_type} onChange={set("employment_type")}>
                  <option value="">Select Type</option>
                  <option value="Full-Time">Full-Time</option><option value="Part-Time">Part-Time</option>
                  <option value="Contract">Contract</option><option value="Consultant">Consultant</option>
                </select>
              </div>
              <div className="form-group"><label>Working Location</label><input value={form.working_location} onChange={set("working_location")} /></div>
              <div className="form-group"><label>Reporting Manager</label><input value={form.reporting_manager} onChange={set("reporting_manager")} /></div>
              <div className="form-group"><label>Seniority Rank (1 = Senior)</label><input type="number" min={1} value={form.seniority_order} onChange={set("seniority_order")} placeholder="e.g. 1, 2, 3..." /></div>

              {designationChanged && (
                <div className="alert alert-info" style={{ gridColumn: "1 / -1", marginTop: 6 }}>
                  <strong>Designation Change Confirmation:</strong>{" "}
                  <code>{originalDesignation || "—"}</code> &rarr; <code>{form.designation || "—"}</code>
                  <div className="form-grid" style={{ marginTop: 10 }}>
                    <div className="form-group">
                      <label>Effective Date</label>
                      <input type="date" value={desigEffDate} onChange={(e) => setDesigEffDate(e.target.value)} />
                    </div>
                    <div className="form-group">
                      <label>Reason / Promotion Notes</label>
                      <input value={desigReason} onChange={(e) => setDesigReason(e.target.value)} placeholder="e.g. Promotion or role update" />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "education" && (
            <div className="form-grid">
              <div className="form-group"><label>PG Stream</label><input value={form.pg_stream} onChange={set("pg_stream")} /></div>
              <div className="form-group"><label>PG Course</label><input value={form.pg_qualification} onChange={set("pg_qualification")} /></div>
              <div className="form-group"><label>PG University</label><input value={form.pg_university} onChange={set("pg_university")} /></div>
              <div className="form-group"><label>PG Year of Passing</label><input value={form.pg_passing_year} onChange={set("pg_passing_year")} /></div>
              <div className="form-group"><label>UG Stream</label><input value={form.ug_stream} onChange={set("ug_stream")} /></div>
              <div className="form-group"><label>UG Course/Branch/Combination</label><input value={form.ug_qualification} onChange={set("ug_qualification")} /></div>
              <div className="form-group"><label>UG University</label><input value={form.ug_university} onChange={set("ug_university")} /></div>
              <div className="form-group"><label>UG Year of Passing</label><input value={form.ug_passing_year} onChange={set("ug_passing_year")} /></div>
              <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Others</label><textarea rows={2} value={form.additional_qualifications} onChange={set("additional_qualifications")} /></div>
            </div>
          )}

          {tab === "experience" && (
            <div className="form-grid">
              <div className="form-group"><label>Teaching Experience as Lecturer/Assistant Professor (Years)</label><input value={form.teaching_experience_years} onChange={set("teaching_experience_years")} /></div>
              <div className="form-group"><label>Industry Experience (Years)</label><input value={form.industry_experience_years} onChange={set("industry_experience_years")} /></div>
              <div className="form-group"><label>Research Experience (Years)</label><input value={form.research_experience_years} onChange={set("research_experience_years")} /></div>
              <div className="form-group"><label>Any Other Experience (Years)</label><input value={form.other_experience_years} onChange={set("other_experience_years")} /></div>
              <div className="form-group"><label>Previous Experience Summary</label><input value={form.previous_experience} onChange={set("previous_experience")} /></div>
              <div className="form-group"><label>Total Experience</label><input value={form.total_experience} onChange={set("total_experience")} /></div>
            </div>
          )}

          {tab === "contact" && (
            <div className="form-grid">
              <div className="form-group"><label>Mobile Number</label><input value={form.mobile_number} onChange={set("mobile_number")} /></div>
              <div className="form-group"><label>Emergency Contact</label><input value={form.emergency_contact_number} onChange={set("emergency_contact_number")} /></div>
              <div className="form-group"><label>E-Mail (NCET Mail ID)</label><input type="email" value={form.college_email} onChange={set("college_email")} /></div>
              <div className="form-group"><label>E-Mail (Gmail ID)</label><input type="email" value={form.personal_email} onChange={set("personal_email")} /></div>
              <div className="form-group"><label>E-Mail (Torii Mail ID)</label><input type="email" value={form.torii_email} onChange={set("torii_email")} /></div>
              <div className="form-group"><label>LinkedIn Profile Link</label><input value={form.linkedin_url} onChange={set("linkedin_url")} /></div>
              <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Address</label><textarea rows={2} value={form.address} onChange={set("address")} /></div>
            </div>
          )}

          {tab === "confidential" && (
            <div className="form-grid">
              <div className="form-group"><label>PAN Number</label><input value={form.pan_number} onChange={set("pan_number")} /></div>
              <div className="form-group"><label>Latest PF/NPS Number</label><input value={form.pf_nps_number} onChange={set("pf_nps_number")} /></div>
              <div className="form-group"><label>Aadhaar Number</label><input value={form.aadhaar_number} onChange={set("aadhaar_number")} /></div>
              <div className="form-group"><label>Pay Scale</label><input value={form.salary_notes} onChange={set("salary_notes")} /></div>
              <div className="form-group"><label>Bank A/C Number</label><input value={form.bank_account_details} onChange={set("bank_account_details")} /></div>
              <div className="form-group"><label>Bank Name</label><input value={form.bank_name} onChange={set("bank_name")} /></div>
              <div className="form-group"><label>Bank Branch Name</label><input value={form.bank_branch} onChange={set("bank_branch")} /></div>
              <div className="form-group"><label>IFSC Code</label><input value={form.ifsc_code} onChange={set("ifsc_code")} /></div>
            </div>
          )}

          <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border)", display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <Link href="/employees" className="btn btn-outline">Cancel</Link>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : mode === "Add" ? "Save Employee" : "Update Employee"}
            </button>
          </div>
        </div>
      </form>

      <ConfirmActionModal
        open={confirmDesig}
        title="Confirm Designation Change"
        message={`Change designation from '${originalDesignation || "—"}' to '${form.designation || "—"}'? A designation history entry will be recorded.`}
        confirmLabel="Confirm & Update Designation"
        confirmClass="btn-primary"
        onConfirm={() => {
          setConfirmDesig(false);
          void submitForm();
        }}
        onCancel={() => setConfirmDesig(false)}
      />
    </AppShell>
  );
}

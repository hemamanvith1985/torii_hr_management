"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/lib/api";

const INITIAL = {
  employee_id: "", faculty_id: "", full_name: "", first_name: "", last_name: "",
  date_of_birth: "", gender: "", marital_status: "", mobile_number: "", emergency_contact_number: "",
  personal_email: "", college_email: "", torii_email: "", address: "",
  department: "", designation: "", date_of_joining: "", employment_type: "", working_location: "",
  previous_experience: "", total_experience: "", employee_status: "Active", reporting_manager: "",
  ug_qualification: "", ug_university: "", ug_passing_year: "",
  pg_qualification: "", pg_university: "", pg_passing_year: "", additional_qualifications: "",
  pan_number: "", aadhaar_number: "", pf_nps_number: "", bank_account_details: "",
  bank_name: "", bank_branch: "", ifsc_code: "", salary_notes: "",
};

export function EmployeeFormView({ mode, empId }: { mode: "Add" | "Edit"; empId?: string }) {
  const router = useRouter();
  const [form, setForm] = useState<Record<string, string>>(INITIAL);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (mode === "Edit" && empId) {
      apiFetch(`/api/employees/${empId}`).then((res) => {
        const emp = res.employee || {};
        const next: Record<string, string> = {};
        Object.keys(INITIAL).forEach((k) => {
          next[k] = emp[k] ?? "";
        });
        setForm(next);
      });
    }
  }, [mode, empId]);

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, v));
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

  return (
    <AppShell pageTitle={`${mode} Employee`}>
      <div style={{ marginBottom: 14 }}>
        <Link href="/employees" className="btn btn-outline btn-sm">&larr; Back to Employees</Link>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}

      <form onSubmit={handleSubmit}>
        <div className="card">
          <div className="card-header"><h2 className="card-title">1. Personal Information</h2></div>
          <div className="form-grid">
            <div className="form-group"><label>Employee ID *</label><input value={form.employee_id} onChange={set("employee_id")} required /></div>
            <div className="form-group"><label>Faculty ID</label><input value={form.faculty_id} onChange={set("faculty_id")} /></div>
            <div className="form-group"><label>Employee Full Name *</label><input value={form.full_name} onChange={set("full_name")} required /></div>
            <div className="form-group"><label>First Name</label><input value={form.first_name} onChange={set("first_name")} /></div>
            <div className="form-group"><label>Last Name</label><input value={form.last_name} onChange={set("last_name")} /></div>
            <div className="form-group"><label>Date of Birth</label><input type="date" value={form.date_of_birth} onChange={set("date_of_birth")} /></div>
            <div className="form-group">
              <label>Gender</label>
              <select value={form.gender} onChange={set("gender")}>
                <option value="">Select Gender</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
                <option value="Prefer not to say">Prefer not to say</option>
              </select>
            </div>
            <div className="form-group">
              <label>Marital Status</label>
              <select value={form.marital_status} onChange={set("marital_status")}>
                <option value="">Select Marital Status</option>
                <option value="Single">Single</option>
                <option value="Married">Married</option>
                <option value="Divorced">Divorced</option>
                <option value="Widowed">Widowed</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div className="form-group"><label>Mobile Number</label><input value={form.mobile_number} onChange={set("mobile_number")} /></div>
            <div className="form-group"><label>Emergency Contact</label><input value={form.emergency_contact_number} onChange={set("emergency_contact_number")} /></div>
            <div className="form-group"><label>Personal Email ID</label><input type="email" value={form.personal_email} onChange={set("personal_email")} /></div>
            <div className="form-group"><label>College Email ID</label><input type="email" value={form.college_email} onChange={set("college_email")} /></div>
            <div className="form-group"><label>Torii Email ID</label><input type="email" value={form.torii_email} onChange={set("torii_email")} /></div>
            <div className="form-group"><label>Employee Photo</label><input type="file" accept="image/*" onChange={(e) => setPhotoFile(e.target.files?.[0] || null)} /></div>
            <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Address</label><textarea rows={2} value={form.address} onChange={set("address")} /></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">2. Employment Information</h2></div>
          <div className="form-grid">
            <div className="form-group"><label>Department</label><input value={form.department} onChange={set("department")} /></div>
            <div className="form-group"><label>Designation</label><input value={form.designation} onChange={set("designation")} /></div>
            <div className="form-group"><label>Date of Joining</label><input type="date" value={form.date_of_joining} onChange={set("date_of_joining")} /></div>
            <div className="form-group">
              <label>Employment Type</label>
              <select value={form.employment_type} onChange={set("employment_type")}>
                <option value="">Select Employment Type</option>
                <option value="Full-Time">Full-Time</option>
                <option value="Part-Time">Part-Time</option>
                <option value="Contract">Contract</option>
                <option value="Intern">Intern</option>
                <option value="Consultant">Consultant</option>
              </select>
            </div>
            <div className="form-group"><label>Working Location</label><input value={form.working_location} onChange={set("working_location")} /></div>
            <div className="form-group"><label>Previous Experience</label><input value={form.previous_experience} onChange={set("previous_experience")} /></div>
            <div className="form-group"><label>Total Experience</label><input value={form.total_experience} onChange={set("total_experience")} /></div>
            <div className="form-group">
              <label>Employee Status</label>
              <select value={form.employee_status} onChange={set("employee_status")}>
                <option value="Active">Active</option>
                <option value="On Notice">On Notice</option>
                <option value="Resigned">Resigned</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
            <div className="form-group"><label>Reporting Manager</label><input value={form.reporting_manager} onChange={set("reporting_manager")} /></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">3. Educational Information</h2></div>
          <div className="form-grid">
            <div className="form-group"><label>UG Qualification</label><input value={form.ug_qualification} onChange={set("ug_qualification")} /></div>
            <div className="form-group"><label>UG University</label><input value={form.ug_university} onChange={set("ug_university")} /></div>
            <div className="form-group"><label>UG Passing Year</label><input value={form.ug_passing_year} onChange={set("ug_passing_year")} /></div>
            <div className="form-group"><label>PG Qualification</label><input value={form.pg_qualification} onChange={set("pg_qualification")} /></div>
            <div className="form-group"><label>PG University</label><input value={form.pg_university} onChange={set("pg_university")} /></div>
            <div className="form-group"><label>PG Passing Year</label><input value={form.pg_passing_year} onChange={set("pg_passing_year")} /></div>
            <div className="form-group" style={{ gridColumn: "1 / -1" }}><label>Additional Qualifications</label><textarea rows={2} value={form.additional_qualifications} onChange={set("additional_qualifications")} /></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2 className="card-title">4. Restricted &amp; Banking Information (Optional / Admin-Only)</h2></div>
          <div className="form-grid">
            <div className="form-group"><label>PAN Number</label><input value={form.pan_number} onChange={set("pan_number")} /></div>
            <div className="form-group"><label>Aadhaar Number</label><input value={form.aadhaar_number} onChange={set("aadhaar_number")} /></div>
            <div className="form-group"><label>PF / NPS Number</label><input value={form.pf_nps_number} onChange={set("pf_nps_number")} /></div>
            <div className="form-group"><label>Bank Account Number</label><input value={form.bank_account_details} onChange={set("bank_account_details")} /></div>
            <div className="form-group"><label>Bank Name</label><input value={form.bank_name} onChange={set("bank_name")} /></div>
            <div className="form-group"><label>Branch</label><input value={form.bank_branch} onChange={set("bank_branch")} /></div>
            <div className="form-group"><label>IFSC Code</label><input value={form.ifsc_code} onChange={set("ifsc_code")} /></div>
            <div className="form-group"><label>Salary / Pay Scale Note</label><input value={form.salary_notes} onChange={set("salary_notes")} /></div>
          </div>
        </div>

        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? "Saving..." : mode === "Add" ? "Save Employee Record" : "Update Employee Record"}
        </button>
      </form>
    </AppShell>
  );
}

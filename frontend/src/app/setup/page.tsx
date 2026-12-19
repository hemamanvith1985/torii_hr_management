"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthContext";
import { apiFetch } from "@/lib/api";

export default function SetupPage() {
  const { refreshAuth, companyName } = useAuth();
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password !== confirmPw) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch("/api/auth/setup", {
        method: "POST",
        body: JSON.stringify({ full_name: fullName, email, password }),
      });
      await refreshAuth();
      router.replace("/");
    } catch (err: any) {
      setError(err?.message || "Setup failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-brand">
          <img src="/img/torii_logo.png" alt="TORII Logo" />
          <div className="brand-subtitle">HR Management System</div>
          <p className="brand-company">{companyName} — Initial Admin Setup</p>
        </div>

        <p style={{ fontSize: 13, color: "var(--muted-text)", marginBottom: 14 }}>
          Create your primary HR Administrator login. No default passwords are stored in code.
        </p>

        {error && <div className="alert alert-danger">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group" style={{ marginBottom: 12 }}>
            <label>Administrator Full Name</label>
            <input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} required placeholder="Hemavathi" />
          </div>
          <div className="form-group" style={{ marginBottom: 12 }}>
            <label>Email Address</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="hr@toriiminds.com" />
          </div>
          <div className="form-group" style={{ marginBottom: 12 }}>
            <label>Password (min 6 characters)</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
          </div>
          <div className="form-group" style={{ marginBottom: 18 }}>
            <label>Confirm Password</label>
            <input type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} required minLength={6} />
          </div>
          <button type="submit" className="btn btn-primary" style={{ width: "100%", justifyContent: "center" }} disabled={submitting}>
            {submitting ? "Creating Admin..." : "Create Administrator Account"}
          </button>
        </form>
      </div>
    </div>
  );
}

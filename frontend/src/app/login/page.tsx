"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthContext";
import { apiFetch } from "@/lib/api";

function makeClientStrongPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "@#$%!";
  const all = upper + lower + digits + symbols;
  const pick = (pool: string) => {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return pool[arr[0] % pool.length];
  };
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < 12) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    const j = arr[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export default function LoginPage() {
  const { refreshAuth, companyName } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "forgot">("signin");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);

  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPw, setShowNewPw] = useState(true);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password }),
      });
      await refreshAuth();
      router.replace("/");
    } catch (err: any) {
      setError(err?.message || "Invalid User ID / Email or password.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    if (newPassword.length < 6) {
      setError("New password must be at least 6 characters long (or click Generate Strong Password).");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New password and Confirm password do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; username: string; message: string }>("/api/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({
          email: email.trim(),
          recovery_code: recoveryCode.trim(),
          new_password: newPassword,
          confirm_password: confirmPassword,
        }),
      });
      setEmail(res.username || email.trim());
      setPassword(newPassword);
      setRecoveryCode("");
      setNewPassword("");
      setConfirmPassword("");
      setMode("signin");
      setNotice("Password updated! Your new password is ready below — click Sign In.");
    } catch (err: any) {
      setError(err?.message || "Could not regenerate password.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerate = () => {
    const gen = makeClientStrongPassword();
    setNewPassword(gen);
    setConfirmPassword(gen);
    setShowNewPw(true);
    setError("");
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-brand">
          <img src="/img/torii_logo.png" alt="TORII Logo" />
          <div className="brand-subtitle">HR Management System</div>
          <p className="brand-company">{companyName} — Local Portal</p>
        </div>

        {error && <div className="alert alert-danger">{error}</div>}
        {notice && <div className="alert alert-success">{notice}</div>}

        {mode === "signin" ? (
          <form onSubmit={handleSubmit}>
            <div className="form-group" style={{ marginBottom: 14 }}>
              <label htmlFor="loginEmail">User ID or Email Address</label>
              <input
                id="loginEmail"
                type="text"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="username"
                placeholder="Enter User ID or Email Address"
              />
            </div>

            <div className="form-group" style={{ marginBottom: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <label htmlFor="loginPassword">Password</label>
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setNotice("");
                    setMode("forgot");
                  }}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--accent)",
                    cursor: "pointer",
                    fontSize: 12.5,
                    fontWeight: 600,
                    padding: 0,
                  }}
                >
                  Forgot Password?
                </button>
              </div>
              <div className="pw-wrap">
                <input
                  id="loginPassword"
                  type={showPw ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
                <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)}>
                  {showPw ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: "100%", justifyContent: "center", marginTop: 8 }}
              disabled={submitting}
            >
              {submitting ? "Signing In..." : "Sign In"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleForgotSubmit}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <strong style={{ fontSize: 14 }}>Regenerate / Reset Password</strong>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setError("");
                  setMode("signin");
                }}
              >
                &larr; Back to Sign In
              </button>
            </div>

            <div className="alert alert-info" style={{ fontSize: 12, marginBottom: 12, lineHeight: 1.45 }}>
              Double-click <strong>Show Recovery Code.bat</strong> in your <code>HR Website</code> folder (or open{" "}
              <code>%LOCALAPPDATA%\ToriiHRMS\RECOVERY_CODE.txt</code>) to get your local recovery code.
            </div>

            <div className="form-group" style={{ marginBottom: 12 }}>
              <label htmlFor="forgotId">User ID or Email Address</label>
              <input
                id="forgotId"
                type="text"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="Enter User ID or Email Address"
              />
            </div>

            <div className="form-group" style={{ marginBottom: 12 }}>
              <label htmlFor="recoveryCodeInput">Local Recovery Code</label>
              <input
                id="recoveryCodeInput"
                type="text"
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                required
                placeholder="TORII-XXXX-XXXX-XXXX"
              />
            </div>

            <div className="form-group" style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <label htmlFor="newPwInput" style={{ marginBottom: 0 }}>New Password</label>
                <button
                  type="button"
                  onClick={handleGenerate}
                  className="btn btn-outline btn-sm"
                  style={{ padding: "3px 8px", fontSize: 11.5 }}
                >
                  Generate Strong Password
                </button>
              </div>
              <div className="pw-wrap">
                <input
                  id="newPwInput"
                  type={showNewPw ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={6}
                  placeholder="Min 6 characters or click Generate"
                />
                <button type="button" className="pw-toggle" onClick={() => setShowNewPw((v) => !v)}>
                  {showNewPw ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 14 }}>
              <label htmlFor="confirmPwInput">Confirm New Password</label>
              <input
                id="confirmPwInput"
                type={showNewPw ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={6}
                placeholder="Re-enter new password"
              />
            </div>

            <button type="submit" className="btn btn-primary" style={{ width: "100%", justifyContent: "center" }} disabled={submitting}>
              {submitting ? "Updating Password..." : "Save New Password"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutGrid,
  Users,
  CalendarCheck,
  CalendarDays,
  Clock,
  AlertTriangle,
  BarChart3,
  ClipboardList,
  TrendingUp,
  FileText,
  UserMinus,
  FolderOpen,
  CreditCard,
  UploadCloud,
  Database,
  Settings,
  Sliders,
  Trash2,
  LogOut,
} from "lucide-react";
import { useAuth } from "./AuthContext";

export function useToriiTheme() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("torii_hrms_theme") === "dark" ? "dark" : "light";
      setTheme(saved);
      document.documentElement.setAttribute("data-theme", saved);
    } catch {
      document.documentElement.setAttribute("data-theme", "light");
    }
  }, []);

  const changeTheme = (nextTheme: "light" | "dark") => {
    setTheme(nextTheme);
    document.documentElement.setAttribute("data-theme", nextTheme);
    try {
      localStorage.setItem("torii_hrms_theme", nextTheme);
    } catch {
      // ignore
    }
  };

  return { theme, changeTheme };
}

export function AppShell({ pageTitle, children }: { pageTitle: string; children: React.ReactNode }) {
  const { user, recycleBinCount, logout } = useAuth();
  const pathname = usePathname();
  const { theme, changeTheme } = useToriiTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isActive = (prefix: string, exact = false) => {
    if (exact) return pathname === prefix;
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  };

  const perms = user?.permissions;

  return (
    <div className="app-shell">
      <aside className={`sidebar${mobileOpen ? " open" : ""}`} id="appSidebar">
        <div className="sidebar-brand">
          <img src="/img/torii_logo.png" alt="TORII Logo" />
          <div className="brand-subtitle">HR Management System</div>
        </div>

        <nav className="sidebar-nav" onClick={() => setMobileOpen(false)}>
          <div className="nav-section-label">Core</div>
          {perms?.dashboard && (
            <Link href="/" className={`nav-item${isActive("/", true) ? " active" : ""}`}>
              <span className="nav-icon"><LayoutGrid size={17} /></span> Dashboard
            </Link>
          )}
          {perms?.employees && (
            <Link href="/employees" className={`nav-item${isActive("/employees") ? " active" : ""}`}>
              <span className="nav-icon"><Users size={17} /></span> Employees
            </Link>
          )}
          {perms?.attendance && (
            <Link href="/attendance" className={`nav-item${isActive("/attendance") ? " active" : ""}`}>
              <span className="nav-icon"><CalendarCheck size={17} /></span> Daily Attendance
            </Link>
          )}

          <div className="nav-section-label">Leave &amp; Pay</div>
          {perms?.leave && (
            <Link href="/leaves" className={`nav-item${isActive("/leaves") ? " active" : ""}`}>
              <span className="nav-icon"><CalendarDays size={17} /></span> Leave Management
            </Link>
          )}
          {perms?.comp_off && (
            <Link href="/comp-off" className={`nav-item${isActive("/comp-off") ? " active" : ""}`}>
              <span className="nav-icon"><Clock size={17} /></span> Comp Off
            </Link>
          )}
          {perms?.lop && (
            <Link href="/lop" className={`nav-item${isActive("/lop") ? " active" : ""}`}>
              <span className="nav-icon"><AlertTriangle size={17} /></span> LOP Management
            </Link>
          )}

          <div className="nav-section-label">Analytics</div>
          {perms?.reports && (
            <>
              <Link href="/reports/monthly" className={`nav-item${isActive("/reports/monthly", true) ? " active" : ""}`}>
                <span className="nav-icon"><BarChart3 size={17} /></span> Monthly Reports
              </Link>
              <Link href="/reports/monthly-statement" className={`nav-item nav-subitem${isActive("/reports/monthly-statement") ? " active" : ""}`}>
                <span className="nav-icon"><ClipboardList size={17} /></span> Monthly HR Statement
              </Link>
              <Link href="/reports/annual" className={`nav-item${isActive("/reports/annual") ? " active" : ""}`}>
                <span className="nav-icon"><TrendingUp size={17} /></span> Annual Reports
              </Link>
              <Link href="/reports" className={`nav-item${isActive("/reports", true) ? " active" : ""}`}>
                <span className="nav-icon"><FileText size={17} /></span> Reports &amp; Downloads
              </Link>
            </>
          )}

          <div className="nav-section-label">HR Administration</div>
          {perms?.resigned && (
            <Link href="/resigned" className={`nav-item${isActive("/resigned") ? " active" : ""}`}>
              <span className="nav-icon"><UserMinus size={17} /></span> Resigned Employees
            </Link>
          )}
          {perms?.documents && (
            <Link href="/documents" className={`nav-item${isActive("/documents") ? " active" : ""}`}>
              <span className="nav-icon"><FolderOpen size={17} /></span> Employee Documents
            </Link>
          )}
          {user?.is_admin && (
            <>
              <Link href="/salary" className={`nav-item${isActive("/salary") ? " active" : ""}`}>
                <span className="nav-icon"><CreditCard size={17} /></span> Salary Details
              </Link>
              <Link href="/import-export" className={`nav-item${isActive("/import-export") ? " active" : ""}`}>
                <span className="nav-icon"><UploadCloud size={17} /></span> Import / Export
              </Link>
              <Link href="/backup" className={`nav-item${isActive("/backup") ? " active" : ""}`}>
                <span className="nav-icon"><Database size={17} /></span> Backup &amp; Restore
              </Link>
              <Link href="/settings" className={`nav-item${isActive("/settings", true) || isActive("/settings/users") ? " active" : ""}`}>
                <span className="nav-icon"><Settings size={17} /></span> Settings
              </Link>
              <Link href="/settings/leave-configuration" className={`nav-item nav-subitem${isActive("/settings/leave-configuration") ? " active" : ""}`}>
                <span className="nav-icon"><Sliders size={17} /></span> Leave Configuration
              </Link>
              <Link href="/settings/recycle-bin" className={`nav-item nav-subitem${isActive("/settings/recycle-bin") ? " active" : ""}`}>
                <span className="nav-icon"><Trash2 size={17} /></span>
                <span>Recycle Bin</span>
                {recycleBinCount > 0 && <span className="nav-pill-count">{recycleBinCount}</span>}
              </Link>
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="nav-item"
            style={{ width: "100%", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}
            onClick={() => void logout()}
          >
            <span className="nav-icon"><LogOut size={17} /></span> Logout
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="mobile-menu-btn" onClick={() => setMobileOpen((v) => !v)}>
              &#9776;
            </button>
            <h1 className="page-title">{pageTitle}</h1>
          </div>
          <div className="topbar-right">
            <div className="theme-select-wrap" title="Select Theme Mode">
              <select
                id="themeSelect"
                className="theme-select"
                aria-label="Select Theme Mode"
                value={theme}
                onChange={(e) => changeTheme(e.target.value === "dark" ? "dark" : "light")}
              >
                <option value="light">Light Mode &#9728;</option>
                <option value="dark">Dark Mode &#9790;</option>
              </select>
            </div>
            <span className="badge badge-blue">Local Mode (127.0.0.1)</span>
            {user && (
              <div className="user-pill">
                <span>{user.full_name || user.email}</span>
                <span className={`role-badge${user.is_admin ? "" : " normal"}`}>
                  {user.is_admin ? "Admin" : "Read-Only"}
                </span>
              </div>
            )}
            <Link href="/change-password" className="btn btn-outline btn-sm">
              Change Password
            </Link>
          </div>
        </header>

        <main className="content-wrap">{children}</main>
      </div>
    </div>
  );
}

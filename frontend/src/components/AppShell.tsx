"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutGrid,
  Users,
  CalendarCheck,
  CalendarDays,
  BarChart3,
  FolderOpen,
  CreditCard,
  Settings,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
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
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const { theme, changeTheme } = useToriiTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} | Toriiminds HRM System` : "Toriiminds HRM System";
  }, [pageTitle]);

  const isActive = (prefix: string, exact = false) => {
    if (exact) return pathname === prefix;
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  };

  useEffect(() => {
    try {
      if (localStorage.getItem("torii_sidebar_collapsed") === "1") {
        setCollapsed(true);
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("torii_sidebar_collapsed", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  };

  const perms = user?.permissions;
  const employeesActive = isActive("/employees") || isActive("/resigned");
  const attendanceActive = isActive("/attendance");
  const leaveActive = isActive("/leaves") || isActive("/comp-off") || isActive("/lop");
  const reportsActive = isActive("/reports");
  const settingsActive = isActive("/settings") || isActive("/backup") || isActive("/import-export");

  return (
    <div className={`app-shell${collapsed ? " sidebar-collapsed" : ""}`}>
      <aside className={`sidebar${mobileOpen ? " open" : ""}`} id="appSidebar">
        <div className="sidebar-brand">
          <img src="/img/torii_logo.png" alt="TORII Logo" />
          {!collapsed && <div className="brand-subtitle">HR Management System</div>}
        </div>

        <nav className="sidebar-nav" onClick={() => setMobileOpen(false)}>
          {perms?.dashboard && (
            <Link href="/" className={`nav-item${isActive("/", true) ? " active" : ""}`} title="Dashboard">
              <span className="nav-icon"><LayoutGrid size={17} /></span>
              <span className="nav-label">Dashboard</span>
            </Link>
          )}

          {(perms?.employees || perms?.resigned) && (
            <Link href="/employees" className={`nav-item${employeesActive ? " active" : ""}`} title="Employees">
              <span className="nav-icon"><Users size={17} /></span>
              <span className="nav-label">Employees</span>
            </Link>
          )}

          {perms?.attendance && (
            <Link href="/attendance" className={`nav-item${attendanceActive ? " active" : ""}`} title="Daily Attendance">
              <span className="nav-icon"><CalendarCheck size={17} /></span>
              <span className="nav-label">Daily Attendance</span>
            </Link>
          )}

          {(perms?.leave || perms?.comp_off || perms?.lop) && (
            <Link href="/leaves" className={`nav-item${leaveActive ? " active" : ""}`} title="Leave Management">
              <span className="nav-icon"><CalendarDays size={17} /></span>
              <span className="nav-label">Leave Management</span>
            </Link>
          )}

          {perms?.reports && (
            <Link href="/reports/monthly-statement" className={`nav-item${reportsActive ? " active" : ""}`} title="Reports">
              <span className="nav-icon"><BarChart3 size={17} /></span>
              <span className="nav-label">Reports</span>
            </Link>
          )}

          {perms?.documents && (
            <Link href="/documents" className={`nav-item${isActive("/documents") ? " active" : ""}`} title="Employee Documents">
              <span className="nav-icon"><FolderOpen size={17} /></span>
              <span className="nav-label">Employee Documents</span>
            </Link>
          )}

          {user?.is_admin && (
            <>
              <Link href="/salary" className={`nav-item${isActive("/salary") ? " active" : ""}`} title="Salary Details">
                <span className="nav-icon"><CreditCard size={17} /></span>
                <span className="nav-label">Salary Details</span>
              </Link>

              <Link href="/settings" className={`nav-item${settingsActive ? " active" : ""}`} title="Settings">
                <span className="nav-icon"><Settings size={17} /></span>
                <span className="nav-label">Settings</span>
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
            title="Logout"
          >
            <span className="nav-icon"><LogOut size={17} /></span>
            <span className="nav-label">Logout</span>
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="mobile-menu-btn" onClick={() => setMobileOpen((v) => !v)} aria-label="Open Navigation">
              &#9776;
            </button>
            <button type="button" className="sidebar-collapse-btn" onClick={toggleCollapsed} title={collapsed ? "Expand Sidebar" : "Collapse Sidebar"} aria-label="Toggle Sidebar">
              {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
            <h1 className="page-title">{pageTitle}</h1>
          </div>

          <div className="topbar-right">
            <select
              id="themeSelect"
              className="theme-select"
              aria-label="Theme Mode"
              value={theme}
              onChange={(e) => changeTheme(e.target.value === "dark" ? "dark" : "light")}
            >
              <option value="light">Light Mode &#9728;</option>
              <option value="dark">Dark Mode &#9790;</option>
            </select>

            {user && (
              <div className="user-pill">
                <span>{user.full_name || user.email}</span>
                <span className={`role-badge${user.is_admin ? "" : " normal"}`}>
                  {user.is_admin ? "Admin" : "User"}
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

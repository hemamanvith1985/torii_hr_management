"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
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
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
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
  const router = useRouter();
  const { theme, changeTheme } = useToriiTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [quickSearch, setQuickSearch] = useState("");
  const [openMenu, setOpenMenu] = useState<"leave" | "reports" | "settings" | null>(null);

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

  useEffect(() => {
    if (isActive("/leaves") || isActive("/comp-off") || isActive("/lop")) {
      setOpenMenu("leave");
    } else if (isActive("/reports")) {
      setOpenMenu("reports");
    } else if (isActive("/settings") || isActive("/backup")) {
      setOpenMenu("settings");
    }
  }, [pathname]);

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

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickSearch.trim();
    if (!q) return;
    router.push(`/employees?q=${encodeURIComponent(q)}`);
  };

  const perms = user?.permissions;
  const leaveSectionActive = isActive("/leaves") || isActive("/comp-off") || isActive("/lop");
  const reportsSectionActive = isActive("/reports");
  const settingsSectionActive = isActive("/settings") || isActive("/backup");

  return (
    <div className={`app-shell${collapsed ? " sidebar-collapsed" : ""}`}>
      <aside className={`sidebar${mobileOpen ? " open" : ""}`} id="appSidebar">
        <div className="sidebar-brand">
          <img src="/img/torii_logo.png" alt="TORII Logo" />
          {!collapsed && <div className="brand-subtitle">HR Management System</div>}
        </div>

        <nav className="sidebar-nav">
          {perms?.dashboard && (
            <Link href="/" className={`nav-item${isActive("/", true) ? " active" : ""}`} onClick={() => setMobileOpen(false)} title="Dashboard">
              <span className="nav-icon"><LayoutGrid size={17} /></span>
              <span className="nav-label">Dashboard</span>
            </Link>
          )}

          {perms?.employees && (
            <Link href="/employees" className={`nav-item${isActive("/employees") || isActive("/resigned") ? " active" : ""}`} onClick={() => setMobileOpen(false)} title="Employees">
              <span className="nav-icon"><Users size={17} /></span>
              <span className="nav-label">Employees</span>
            </Link>
          )}

          {perms?.attendance && (
            <Link href="/attendance" className={`nav-item${isActive("/attendance") ? " active" : ""}`} onClick={() => setMobileOpen(false)} title="Daily Attendance">
              <span className="nav-icon"><CalendarCheck size={17} /></span>
              <span className="nav-label">Daily Attendance</span>
            </Link>
          )}

          {(perms?.leave || perms?.comp_off || perms?.lop) && (
            <div className="nav-group">
              <button
                type="button"
                className={`nav-item nav-group-btn${leaveSectionActive ? " active-parent" : ""}`}
                onClick={() => setOpenMenu((m) => (m === "leave" ? null : "leave"))}
                title="Leave Management"
              >
                <span className="nav-icon"><CalendarDays size={17} /></span>
                <span className="nav-label">Leave Management</span>
                <span className="nav-chevron">
                  {openMenu === "leave" ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </span>
              </button>
              {openMenu === "leave" && !collapsed && (
                <div className="nav-submenu" onClick={() => setMobileOpen(false)}>
                  {perms?.leave && (
                    <Link href="/leaves" className={`nav-sublink${isActive("/leaves") ? " active" : ""}`}>
                      Leave Records
                    </Link>
                  )}
                  {perms?.comp_off && (
                    <Link href="/comp-off" className={`nav-sublink${isActive("/comp-off") ? " active" : ""}`}>
                      Comp Off
                    </Link>
                  )}
                  {perms?.lop && (
                    <Link href="/lop" className={`nav-sublink${isActive("/lop") ? " active" : ""}`}>
                      Loss of Pay
                    </Link>
                  )}
                </div>
              )}
            </div>
          )}

          {perms?.reports && (
            <div className="nav-group">
              <button
                type="button"
                className={`nav-item nav-group-btn${reportsSectionActive ? " active-parent" : ""}`}
                onClick={() => setOpenMenu((m) => (m === "reports" ? null : "reports"))}
                title="Reports"
              >
                <span className="nav-icon"><BarChart3 size={17} /></span>
                <span className="nav-label">Reports</span>
                <span className="nav-chevron">
                  {openMenu === "reports" ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </span>
              </button>
              {openMenu === "reports" && !collapsed && (
                <div className="nav-submenu" onClick={() => setMobileOpen(false)}>
                  <Link href="/reports/monthly" className={`nav-sublink${isActive("/reports/monthly", true) ? " active" : ""}`}>
                    Monthly Attendance
                  </Link>
                  <Link href="/reports/monthly-statement" className={`nav-sublink${isActive("/reports/monthly-statement") ? " active" : ""}`}>
                    Monthly HR Statement
                  </Link>
                  <Link href="/reports/annual" className={`nav-sublink${isActive("/reports/annual") ? " active" : ""}`}>
                    Annual Reports
                  </Link>
                  <Link href="/reports" className={`nav-sublink${isActive("/reports", true) ? " active" : ""}`}>
                    Reports &amp; Downloads
                  </Link>
                </div>
              )}
            </div>
          )}

          {perms?.documents && (
            <Link href="/documents" className={`nav-item${isActive("/documents") ? " active" : ""}`} onClick={() => setMobileOpen(false)} title="Employee Documents">
              <span className="nav-icon"><FolderOpen size={17} /></span>
              <span className="nav-label">Employee Documents</span>
            </Link>
          )}

          {user?.is_admin && (
            <>
              <Link href="/salary" className={`nav-item${isActive("/salary") ? " active" : ""}`} onClick={() => setMobileOpen(false)} title="Salary Details">
                <span className="nav-icon"><CreditCard size={17} /></span>
                <span className="nav-label">Salary Details</span>
              </Link>

              <div className="nav-group">
                <button
                  type="button"
                  className={`nav-item nav-group-btn${settingsSectionActive ? " active-parent" : ""}`}
                  onClick={() => setOpenMenu((m) => (m === "settings" ? null : "settings"))}
                  title="Settings"
                >
                  <span className="nav-icon"><Settings size={17} /></span>
                  <span className="nav-label">Settings</span>
                  <span className="nav-chevron">
                    {openMenu === "settings" ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </span>
                </button>
                {openMenu === "settings" && !collapsed && (
                  <div className="nav-submenu" onClick={() => setMobileOpen(false)}>
                    <Link href="/settings/leave-configuration" className={`nav-sublink${isActive("/settings/leave-configuration") ? " active" : ""}`}>
                      Leave Configuration
                    </Link>
                    <Link href="/settings" className={`nav-sublink${isActive("/settings", true) || isActive("/settings/users") ? " active" : ""}`}>
                      User Management
                    </Link>
                    <Link href="/settings/recycle-bin" className={`nav-sublink${isActive("/settings/recycle-bin") ? " active" : ""}`}>
                      <span>Recycle Bin</span>
                      {recycleBinCount > 0 && <span className="nav-pill-count">{recycleBinCount}</span>}
                    </Link>
                    <Link href="/settings?tab=audit" className="nav-sublink">
                      Activity Log
                    </Link>
                    <Link href="/backup" className={`nav-sublink${isActive("/backup") ? " active" : ""}`}>
                      Backup &amp; Restore
                    </Link>
                  </div>
                )}
              </div>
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
            {perms?.employees && (
              <form onSubmit={handleQuickSearch} className="topbar-search">
                <Search size={13} className="topbar-search-icon" />
                <input
                  type="text"
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  placeholder="Quick search staff..."
                  aria-label="Quick employee search"
                />
              </form>
            )}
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
            {user && (
              <div className="user-pill">
                <span>{user.full_name || user.email}</span>
                <span className={`role-badge${user.is_admin ? "" : " normal"}`}>
                  {user.is_admin ? "Admin" : "Authorized User"}
                </span>
              </div>
            )}
            <Link href="/change-password" className="btn btn-outline btn-sm">
              Password
            </Link>
          </div>
        </header>

        <main className="content-wrap">{children}</main>
      </div>
    </div>
  );
}

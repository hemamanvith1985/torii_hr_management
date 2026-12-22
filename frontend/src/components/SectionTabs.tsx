"use client";

import React from "react";
import Link from "next/link";
import { useAuth } from "./AuthContext";

export function SectionTabs({
  tabs,
}: {
  tabs: Array<{ label: string; href: string; active: boolean; show?: boolean }>;
}) {
  const visible = tabs.filter((t) => t.show !== false);
  return (
    <nav className="settings-subnav no-print" aria-label="Section Tabs">
      {visible.map((t) => (
        <Link key={t.href} href={t.href} className={`settings-tab${t.active ? " active" : ""}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function EmployeesTabs({ active }: { active: "directory" | "resigned" | "documents" | "salary" }) {
  const { user } = useAuth();
  const p = user?.permissions;
  return (
    <SectionTabs
      tabs={[
        { label: "Employee Directory", href: "/employees", active: active === "directory", show: Boolean(p?.employees) },
        { label: "Resigned & Exit", href: "/resigned", active: active === "resigned", show: Boolean(p?.resigned) },
        { label: "Employee Documents", href: "/documents", active: active === "documents", show: Boolean(p?.documents) },
        { label: "Salary Details", href: "/salary", active: active === "salary", show: Boolean(user?.is_admin) },
      ]}
    />
  );
}

export function AttendanceTabs({ active }: { active: "daily" | "calendar" }) {
  return (
    <SectionTabs
      tabs={[
        { label: "Daily Attendance", href: "/attendance", active: active === "daily" },
        { label: "Holidays & Working Days", href: "/attendance/calendar", active: active === "calendar" },
      ]}
    />
  );
}

export function LeaveTabs({ active }: { active: "leaves" | "comp_off" | "lop" }) {
  const { user } = useAuth();
  const p = user?.permissions;
  return (
    <SectionTabs
      tabs={[
        { label: "Leave Records", href: "/leaves", active: active === "leaves", show: Boolean(p?.leave) },
        { label: "Comp Off", href: "/comp-off", active: active === "comp_off", show: Boolean(p?.comp_off) },
        { label: "Loss of Pay (LOP)", href: "/lop", active: active === "lop", show: Boolean(p?.lop) },
      ]}
    />
  );
}

export function ReportsTabs({ active }: { active: "statement" | "monthly" | "annual" | "hub" }) {
  return (
    <SectionTabs
      tabs={[
        { label: "Monthly HR Statement", href: "/reports/monthly-statement", active: active === "statement" },
        { label: "Monthly Attendance", href: "/reports/monthly", active: active === "monthly" },
        { label: "Annual Summary", href: "/reports/annual", active: active === "annual" },
        { label: "Reports & Downloads", href: "/reports", active: active === "hub" },
      ]}
    />
  );
}

export function SettingsTabs({
  active,
}: {
  active: "users" | "leave_config" | "backup" | "recycle" | "import";
}) {
  const { recycleBinCount } = useAuth();
  return (
    <SectionTabs
      tabs={[
        { label: "Users & System", href: "/settings", active: active === "users" },
        { label: "Leave Configuration", href: "/settings/leave-configuration", active: active === "leave_config" },
        { label: "Backup & Restore", href: "/backup", active: active === "backup" },
        { label: `Recycle Bin${recycleBinCount ? ` (${recycleBinCount})` : ""}`, href: "/settings/recycle-bin", active: active === "recycle" },
        { label: "Excel Import", href: "/import-export", active: active === "import" },
      ]}
    />
  );
}

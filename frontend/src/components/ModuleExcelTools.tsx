"use client";

import React from "react";
import Link from "next/link";
import { Upload, Download, FileSpreadsheet, Printer } from "lucide-react";
import { useAuth } from "./AuthContext";

export function ModuleExcelTools({
  moduleKey,
  exportQuery = "",
  showStatementLink = false,
}: {
  moduleKey: string;
  exportQuery?: string;
  showStatementLink?: boolean;
}) {
  const { user } = useAuth();
  const qs = exportQuery ? `${exportQuery}&` : "";
  return (
    <div className="card no-print" style={{ padding: "12px 18px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 13 }}>Excel &amp; Print Tools:</strong>
          {user?.is_admin && (
            <Link href={`/import-export?module=${moduleKey}`} className="btn btn-primary btn-sm">
              <Upload size={13} /> Upload Excel (.xlsx / .xls)
            </Link>
          )}
          <a href={`/api/import-export/module/${moduleKey}/template`} className="btn btn-outline btn-sm">
            <FileSpreadsheet size={13} /> Download Template
          </a>
          <a href={`/api/import-export/module/${moduleKey}/export?${qs}fmt=excel`} className="btn btn-outline btn-sm">
            <Download size={13} /> Download Excel
          </a>
          <a href={`/api/import-export/module/${moduleKey}/export?${qs}fmt=pdf`} className="btn btn-navy btn-sm">
            <Download size={13} /> Download PDF
          </a>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={13} /> Print Report
          </button>
          {showStatementLink && (
            <Link href="/reports/monthly-statement" className="btn btn-outline btn-sm">
              Monthly HR Statement
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

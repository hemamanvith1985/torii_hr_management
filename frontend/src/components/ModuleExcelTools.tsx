"use client";

import React from "react";
import Link from "next/link";
import { Download, FileSpreadsheet, FileText, Printer, Upload } from "lucide-react";
import { useAuth } from "./AuthContext";

export function ModuleExcelTools({
  moduleKey,
  exportQuery = "",
  excelHref,
  pdfHref,
  templateHref,
  onUploadExcel,
  hideImport = false,
}: {
  moduleKey: string;
  exportQuery?: string;
  excelHref?: string;
  pdfHref?: string;
  templateHref?: string;
  onUploadExcel?: () => void;
  hideImport?: boolean;
  combined?: boolean;
}) {
  const { user } = useAuth();
  const qs = exportQuery ? `${exportQuery}&` : "";
  const resolvedExcelHref = excelHref || `/api/import-export/module/${moduleKey}/export?${qs}fmt=excel`;
  const resolvedPdfHref = pdfHref || `/api/import-export/module/${moduleKey}/export?${qs}fmt=pdf`;
  const resolvedTemplateHref = templateHref || `/api/import-export/module/${moduleKey}/template`;

  return (
    <div className="action-group no-print" style={{ flexWrap: "wrap" }}>
      {!hideImport && user?.is_admin && (
        <>
          {onUploadExcel ? (
            <button type="button" className="btn btn-outline btn-sm" onClick={onUploadExcel}>
              <Upload size={13} /> Import
            </button>
          ) : (
            <Link href={`/import-export?module=${moduleKey}`} className="btn btn-outline btn-sm">
              <Upload size={13} /> Import
            </Link>
          )}
          <a href={resolvedTemplateHref} className="btn btn-outline btn-sm" title="Download Excel Template">
            <FileSpreadsheet size={13} /> Template
          </a>
        </>
      )}

      <a href={resolvedExcelHref} className="btn btn-navy btn-sm" title="Export Excel">
        <Download size={13} /> Export
      </a>
      <a href={resolvedPdfHref} className="btn btn-outline btn-sm" title="Export PDF">
        <FileText size={13} /> PDF
      </a>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => window.print()} title="Print Report">
        <Printer size={13} /> Print
      </button>
    </div>
  );
}

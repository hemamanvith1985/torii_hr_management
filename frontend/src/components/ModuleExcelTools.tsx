"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, Download, FileSpreadsheet, FileText, Printer, Upload } from "lucide-react";
import { useAuth } from "./AuthContext";

export function ModuleExcelTools({
  moduleKey,
  exportQuery = "",
  excelHref,
  pdfHref,
  templateHref,
  onUploadExcel,
  hideImport = false,
  combined = false,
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
  const [openMenu, setOpenMenu] = useState<"import" | "export" | "combined" | null>(null);
  const groupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (groupRef.current && !groupRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const qs = exportQuery ? `${exportQuery}&` : "";
  const resolvedExcelHref = excelHref || `/api/import-export/module/${moduleKey}/export?${qs}fmt=excel`;
  const resolvedPdfHref = pdfHref || `/api/import-export/module/${moduleKey}/export?${qs}fmt=pdf`;
  const resolvedTemplateHref = templateHref || `/api/import-export/module/${moduleKey}/template`;

  const renderImportItems = () => (
    <>
      {user?.is_admin &&
        (onUploadExcel ? (
          <button
            type="button"
            className="torii-dropdown-item"
            role="menuitem"
            onClick={() => {
              setOpenMenu(null);
              onUploadExcel();
            }}
          >
            <Upload size={14} />
            <span>Upload Excel</span>
          </button>
        ) : (
          <Link
            href={`/import-export?module=${moduleKey}`}
            className="torii-dropdown-item"
            role="menuitem"
            onClick={() => setOpenMenu(null)}
          >
            <Upload size={14} />
            <span>Upload Excel</span>
          </Link>
        ))}
      <a
        href={resolvedTemplateHref}
        className="torii-dropdown-item"
        role="menuitem"
        onClick={() => setOpenMenu(null)}
      >
        <FileSpreadsheet size={14} />
        <span>Download Excel Template</span>
      </a>
    </>
  );

  const renderExportItems = () => (
    <>
      <a
        href={resolvedExcelHref}
        className="torii-dropdown-item"
        role="menuitem"
        onClick={() => setOpenMenu(null)}
      >
        <FileSpreadsheet size={14} />
        <span>Download Excel Records</span>
      </a>
      <a
        href={resolvedPdfHref}
        className="torii-dropdown-item"
        role="menuitem"
        onClick={() => setOpenMenu(null)}
      >
        <FileText size={14} />
        <span>Download PDF</span>
      </a>
      <button
        type="button"
        className="torii-dropdown-item"
        role="menuitem"
        onClick={() => {
          setOpenMenu(null);
          window.print();
        }}
      >
        <Printer size={14} />
        <span>Print Report</span>
      </button>
    </>
  );

  if (combined) {
    return (
      <div ref={groupRef} className="torii-dropdown-group no-print">
        <div className={`torii-dropdown-wrap${openMenu === "combined" ? " is-open" : ""}`}>
          <button
            type="button"
            className="btn btn-outline btn-sm torii-dropdown-btn"
            aria-haspopup="menu"
            aria-expanded={openMenu === "combined"}
            onClick={() => setOpenMenu((m) => (m === "combined" ? null : "combined"))}
          >
            <FileSpreadsheet size={14} />
            <span>Import / Export</span>
            <ChevronDown size={13} className="torii-dropdown-chevron" />
          </button>
          {openMenu === "combined" && (
            <div className="torii-dropdown-menu" role="menu">
              {!hideImport && (
                <>
                  <div className="torii-dropdown-heading">Import</div>
                  {renderImportItems()}
                  <div className="torii-dropdown-divider" />
                </>
              )}
              <div className="torii-dropdown-heading">Export</div>
              {renderExportItems()}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div ref={groupRef} className="torii-dropdown-group no-print">
      {!hideImport && (
        <div className={`torii-dropdown-wrap${openMenu === "import" ? " is-open" : ""}`}>
          <button
            type="button"
            className="btn btn-outline btn-sm torii-dropdown-btn"
            aria-haspopup="menu"
            aria-expanded={openMenu === "import"}
            onClick={() => setOpenMenu((m) => (m === "import" ? null : "import"))}
          >
            <Upload size={13} />
            <span>Import</span>
            <ChevronDown size={13} className="torii-dropdown-chevron" />
          </button>
          {openMenu === "import" && (
            <div className="torii-dropdown-menu" role="menu">
              {renderImportItems()}
            </div>
          )}
        </div>
      )}

      <div className={`torii-dropdown-wrap${openMenu === "export" ? " is-open" : ""}`}>
        <button
          type="button"
          className="btn btn-navy btn-sm torii-dropdown-btn"
          aria-haspopup="menu"
          aria-expanded={openMenu === "export"}
          onClick={() => setOpenMenu((m) => (m === "export" ? null : "export"))}
        >
          <Download size={13} />
          <span>Export</span>
          <ChevronDown size={13} className="torii-dropdown-chevron" />
        </button>
        {openMenu === "export" && (
          <div className="torii-dropdown-menu" role="menu">
            {renderExportItems()}
          </div>
        )}
      </div>
    </div>
  );
}

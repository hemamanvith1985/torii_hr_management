document.addEventListener("DOMContentLoaded", function () {
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Light / Dark Mode Dropdown Switcher (persists across refreshes & restarts via localStorage)
  function applyTheme(theme) {
    const mode = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", mode);
    try { localStorage.setItem("torii_hrms_theme", mode); } catch (e) {}
    const sel = document.getElementById("themeSelect");
    if (sel && sel.value !== mode) {
      sel.value = mode;
    }
    window.dispatchEvent(new CustomEvent("torii:themechange", { detail: { theme: mode } }));
  }

  let initialTheme = "light";
  try { initialTheme = localStorage.getItem("torii_hrms_theme") || "light"; } catch (e) {}
  applyTheme(initialTheme);

  const themeSelect = document.getElementById("themeSelect");
  if (themeSelect) {
    themeSelect.addEventListener("change", function () {
      applyTheme(themeSelect.value);
    });
  }

  // Top loading bar for smooth navigation and form submission feedback
  const loadingBar = document.createElement("div");
  loadingBar.className = "torii-loading-bar";
  document.body.appendChild(loadingBar);

  window.addEventListener("pageshow", function () {
    loadingBar.classList.remove("active", "done");
  });

  // Staggered entrance animation for KPI cards and content cards
  if (!reducedMotion) {
    document.querySelectorAll(".kpi-card").forEach(function (card, idx) {
      card.style.animationDelay = Math.min(idx * 32, 360) + "ms";
    });
    document.querySelectorAll(".card").forEach(function (card, idx) {
      card.style.animationDelay = Math.min(idx * 45, 320) + "ms";
    });

    // Subtle click ripple effect on buttons
    document.querySelectorAll(".btn").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        const rect = btn.getBoundingClientRect();
        const size = Math.max(rect.width, rect.height);
        const ripple = document.createElement("span");
        ripple.className = "torii-ripple";
        ripple.style.width = ripple.style.height = size + "px";
        ripple.style.left = (e.clientX - rect.left - size / 2) + "px";
        ripple.style.top = (e.clientY - rect.top - size / 2) + "px";
        btn.appendChild(ripple);
        setTimeout(function () { ripple.remove(); }, 520);
      });
    });
  }

  document.querySelectorAll("a[href]").forEach(function (link) {
    link.addEventListener("click", function (e) {
      const href = link.getAttribute("href") || "";
      if (
        e.metaKey || e.ctrlKey || e.shiftKey || e.altKey ||
        link.target === "_blank" ||
        href.startsWith("#") ||
        href.includes("export=") ||
        href.includes("download")
      ) {
        return;
      }
      if (!reducedMotion) {
        loadingBar.classList.add("active");
      }
    });
  });

  document.querySelectorAll("form").forEach(function (form) {
    form.addEventListener("submit", function () {
      if (!reducedMotion) {
        loadingBar.classList.add("active");
      }
    });
  });

  // Animate numerical KPI counters smoothly on load
  if (!reducedMotion) {
    document.querySelectorAll(".kpi-value").forEach(function (el) {
      const raw = (el.textContent || "").trim();
      if (!/^\d+(\.\d+)?$/.test(raw)) return;
      const target = parseFloat(raw);
      if (isNaN(target) || target === 0) return;
      const decimals = raw.includes(".") ? (raw.split(".")[1] || "").length : 0;
      const duration = 520;
      const startTs = performance.now();

      function tick(now) {
        const t = Math.min(1, (now - startTs) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        const cur = target * eased;
        el.textContent = decimals > 0 ? cur.toFixed(decimals) : String(Math.round(cur));
        if (t < 1) {
          requestAnimationFrame(tick);
        } else {
          el.textContent = raw;
        }
      }
      requestAnimationFrame(tick);
    });
  }

  // Mobile sidebar toggle
  const menuBtn = document.getElementById("mobileMenuBtn");
  const sidebar = document.getElementById("appSidebar");
  if (menuBtn && sidebar) {
    menuBtn.addEventListener("click", function () {
      sidebar.classList.toggle("open");
    });
  }

  // Show/Hide password buttons
  document.querySelectorAll(".pw-toggle").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const targetId = btn.getAttribute("data-target");
      const input = document.getElementById(targetId);
      if (!input) return;
      if (input.type === "password") {
        input.type = "text";
        btn.textContent = "Hide";
      } else {
        input.type = "password";
        btn.textContent = "Show";
      }
    });
  });

  // Sensitive field mask/unmask buttons (Admin profile view)
  document.querySelectorAll(".reveal-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const spanId = btn.getAttribute("data-target");
      const el = document.getElementById(spanId);
      if (!el) return;
      const masked = el.getAttribute("data-masked");
      const raw = el.getAttribute("data-raw");
      if (el.getAttribute("data-shown") === "1") {
        el.textContent = masked;
        el.setAttribute("data-shown", "0");
        btn.textContent = "Reveal";
      } else {
        el.textContent = raw || "—";
        el.setAttribute("data-shown", "1");
        btn.textContent = "Hide";
      }
    });
  });

  // Daily Attendance: Mark All Present (requires HR review before saving)
  const markAllBtn = document.getElementById("markAllPresentBtn");
  const reviewBanner = document.getElementById("bulkReviewBanner");
  if (markAllBtn) {
    markAllBtn.addEventListener("click", function () {
      document.querySelectorAll("select.att-status-select").forEach(function (sel) {
        if (!sel.value || sel.value === "UNRECORDED") {
          sel.value = "Present";
          sel.dispatchEvent(new Event("change"));
        }
      });
      if (reviewBanner) {
        reviewBanner.classList.remove("hidden");
        reviewBanner.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "nearest" });
      }
    });
  }

  // Drag-and-drop Excel file upload helper
  const dropzone = document.getElementById("excelDropzone");
  const fileInput = document.getElementById("excelFileInput");
  const fileLabel = document.getElementById("selectedFileName");
  if (dropzone && fileInput) {
    const showName = function () {
      if (fileLabel && fileInput.files && fileInput.files.length > 0) {
        fileLabel.textContent = "Selected: " + fileInput.files[0].name;
      }
    };
    fileInput.addEventListener("change", showName);
    ["dragenter", "dragover"].forEach(function (ev) {
      dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        dropzone.classList.add("drag-over");
      });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        dropzone.classList.remove("drag-over");
      });
    });
    dropzone.addEventListener("drop", function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        fileInput.files = e.dataTransfer.files;
        showName();
      }
    });
  }

  // Daily Attendance row status auto-helper
  document.querySelectorAll("select.att-status-select").forEach(function (sel) {
    sel.addEventListener("change", function () {
      const pk = sel.getAttribute("data-pk");
      const lt = document.getElementById("leave_type_" + pk);
      const dm = document.getElementById("day_mode_" + pk);
      if (!lt || !dm) return;
      const v = sel.value;
      const map = {
        "Casual Leave (CL)": ["CL", "Full Day"],
        "Half Day CL": ["CL", "Half Day"],
        "Earned Leave (EL)": ["EL", "Full Day"],
        "Comp Off": ["Comp Off", "Full Day"],
        "Loss of Pay (LOP)": ["LOP", "Full Day"],
        "Half Day LOP": ["LOP", "Half Day"],
        "PL": ["PL", "Full Day"],
        "RH": ["RH", "Full Day"],
        "SCL": ["SCL", "Full Day"],
        "OOD": ["OOD", "Full Day"],
      };
      if (map[v]) {
        lt.value = map[v][0];
        dm.value = map[v][1];
      } else if (v === "Present" || v === "Absent" || v === "Work From Home" || v === "Holiday" || v === "Weekly Off" || v === "UNRECORDED") {
        lt.value = "";
        dm.value = "Full Day";
      }
    });
  });

  // Universal Record View Modal (.js-view-record)
  const viewModal = document.getElementById("toriiRecordViewModal");
  const viewTitle = document.getElementById("toriiViewTitle");
  const viewBody = document.getElementById("toriiViewBody");
  function closeViewModal() {
    if (viewModal) viewModal.classList.add("hidden");
  }
  if (viewModal) {
    const closeBtn = document.getElementById("toriiViewCloseBtn");
    const doneBtn = document.getElementById("toriiViewDoneBtn");
    if (closeBtn) closeBtn.addEventListener("click", closeViewModal);
    if (doneBtn) doneBtn.addEventListener("click", closeViewModal);
    viewModal.addEventListener("click", function (e) {
      if (e.target === viewModal) closeViewModal();
    });
    document.addEventListener("click", function (e) {
      const btn = e.target.closest(".js-view-record");
      if (!btn) return;
      e.preventDefault();
      if (viewTitle) viewTitle.textContent = btn.getAttribute("data-title") || "Record Details";
      if (viewBody) {
        viewBody.innerHTML = "";
        let rows = [];
        try {
          rows = JSON.parse(btn.getAttribute("data-fields") || "[]");
        } catch (err) {
          rows = [];
        }
        rows.forEach(function (pair) {
          const item = document.createElement("div");
          item.className = "torii-view-item";
          const lbl = document.createElement("div");
          lbl.className = "torii-view-label";
          lbl.textContent = pair[0] || "";
          const val = document.createElement("div");
          val.className = "torii-view-val";
          val.textContent = pair[1] !== undefined && pair[1] !== null && pair[1] !== "" ? String(pair[1]) : "—";
          item.appendChild(lbl);
          item.appendChild(val);
          viewBody.appendChild(item);
        });
      }
      viewModal.classList.remove("hidden");
    });
  }

  // Universal Confirmation Popup Modal (data-confirm-title / data-confirm-msg on buttons or forms)
  const confirmModal = document.getElementById("toriiConfirmModal");
  const confirmTitle = document.getElementById("toriiConfirmTitle");
  const confirmMsg = document.getElementById("toriiConfirmMessage");
  const confirmProceedBtn = document.getElementById("toriiConfirmProceedBtn");
  let pendingSubmitForm = null;
  let pendingTriggerBtn = null;

  function closeConfirmModal() {
    if (confirmModal) confirmModal.classList.add("hidden");
    pendingSubmitForm = null;
    pendingTriggerBtn = null;
  }

  if (confirmModal && confirmProceedBtn) {
    const cCancelBtn = document.getElementById("toriiConfirmCancelBtn");
    const cCancelX = document.getElementById("toriiConfirmCancelX");
    if (cCancelBtn) cCancelBtn.addEventListener("click", closeConfirmModal);
    if (cCancelX) cCancelX.addEventListener("click", closeConfirmModal);
    confirmModal.addEventListener("click", function (e) {
      if (e.target === confirmModal) closeConfirmModal();
    });

    confirmProceedBtn.addEventListener("click", function () {
      const formToSubmit = pendingSubmitForm;
      const btnToUse = pendingTriggerBtn;
      closeConfirmModal();
      if (formToSubmit) {
        formToSubmit.setAttribute("data-confirmed", "1");
        if (btnToUse && btnToUse.name) {
          const hid = document.createElement("input");
          hid.type = "hidden";
          hid.name = btnToUse.name;
          hid.value = btnToUse.value || "1";
          formToSubmit.appendChild(hid);
        }
        formToSubmit.submit();
      }
    });

    document.addEventListener("click", function (e) {
      const btn = e.target.closest("button[data-confirm-msg], input[data-confirm-msg]");
      if (!btn) return;
      const targetFormId = btn.getAttribute("form");
      const form = targetFormId ? document.getElementById(targetFormId) : btn.closest("form");
      if (!form) return;
      if (form.getAttribute("data-confirmed") === "1") {
        form.removeAttribute("data-confirmed");
        return;
      }
      e.preventDefault();
      pendingSubmitForm = form;
      pendingTriggerBtn = btn;
      if (confirmTitle) confirmTitle.textContent = btn.getAttribute("data-confirm-title") || "Confirm Delete";
      if (confirmMsg) confirmMsg.textContent = btn.getAttribute("data-confirm-msg") || "Are you sure you want to proceed?";
      confirmProceedBtn.textContent = btn.getAttribute("data-confirm-btn") || "Confirm";
      confirmProceedBtn.className = "btn btn-sm " + (btn.getAttribute("data-confirm-class") || "btn-danger");
      confirmModal.classList.remove("hidden");
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        closeViewModal();
        closeConfirmModal();
      }
    });
  }
});

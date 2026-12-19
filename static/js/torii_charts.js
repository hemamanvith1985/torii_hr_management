/**
 * Lightweight 100% offline Canvas charts (Bar, Grouped Bar, Doughnut) with
 * smooth ease-out animations, hover tooltips, Light/Dark mode awareness, and reduced-motion support.
 */
(function () {
  const LIGHT_PALETTE = ["#37517E", "#2E6F40", "#5C7FA8", "#1E293B", "#3B82F6", "#B91C1C", "#64748B"];
  const DARK_PALETTE = ["#FF7900", "#2E6F40", "#D84315", "#450D06", "#3B82F6", "#B91C1C", "#8B5CF6"];
  const chartRegistry = [];

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function themeColors() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    return {
      isDark: isDark,
      text: isDark ? "#FFFFFF" : "#000000",
      grid: isDark ? "#3A3A3A" : "#D2DCE8",
      cutout: isDark ? "#242424" : "#FFFFFF",
      emptyRing: isDark ? "#3F3F3F" : "#D2DCE8",
      palette: isDark ? DARK_PALETTE : LIGHT_PALETTE,
    };
  }

  function setupCanvas(canvas) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(280, Math.floor(rect.width));
    const h = Math.max(220, Math.floor(rect.height));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function ensureTooltip(container) {
    let tip = container.querySelector(".torii-chart-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "torii-chart-tip";
      tip.style.cssText =
        "position:absolute;pointer-events:none;background:#000000;color:#FFFFFF;padding:6px 10px;border-radius:7px;font-size:11.5px;opacity:0;transition:opacity 0.15s ease, left 0.08s ease, top 0.08s ease;z-index:10;box-shadow:0 6px 14px rgba(0,0,0,0.32);border:1px solid var(--accent);white-space:nowrap;";
      container.appendChild(tip);
    }
    return tip;
  }

  function drawGroupedBar(canvasId, labels, seriesList, animate) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const { ctx, w, h } = setupCanvas(canvas);
    const tip = ensureTooltip(canvas.parentElement);

    const pad = { top: 28, right: 16, bottom: 34, left: 38 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;

    let maxVal = 1;
    seriesList.forEach((s) => s.data.forEach((v) => { if (v > maxVal) maxVal = v; }));
    maxVal = Math.ceil(maxVal * 1.15);

    const groupW = cw / Math.max(1, labels.length);
    const barW = Math.max(4, Math.min(18, (groupW - 8) / seriesList.length));
    const hitBoxes = [];

    function drawFrame(progress) {
      const tc = themeColors();
      ctx.clearRect(0, 0, w, h);
      ctx.font = "11px Segoe UI, sans-serif";

      ctx.strokeStyle = tc.grid;
      ctx.fillStyle = tc.text;
      for (let i = 0; i <= 4; i++) {
        const y = pad.top + (ch * i) / 4;
        const val = Math.round(maxVal * (1 - i / 4));
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(w - pad.right, y);
        ctx.stroke();
        ctx.fillText(String(val), 6, y + 4);
      }

      let lx = pad.left;
      seriesList.forEach((s, idx) => {
        ctx.fillStyle = (tc.isDark ? s.darkColor : s.lightColor) || s.color || tc.palette[idx % tc.palette.length];
        ctx.fillRect(lx, 6, 10, 10);
        ctx.fillStyle = tc.text;
        ctx.fillText(s.label, lx + 14, 15);
        lx += ctx.measureText(s.label).width + 32;
      });

      hitBoxes.length = 0;
      labels.forEach((lbl, gi) => {
        const gx = pad.left + gi * groupW + (groupW - barW * seriesList.length) / 2;
        seriesList.forEach((s, si) => {
          const val = s.data[gi] || 0;
          const bh = ((val / maxVal) * ch) * progress;
          const bx = gx + si * barW;
          const by = pad.top + ch - bh;
          ctx.fillStyle = (tc.isDark ? s.darkColor : s.lightColor) || s.color || tc.palette[si % tc.palette.length];
          ctx.fillRect(bx, by, barW - 1, bh);
          hitBoxes.push({ x: bx, y: pad.top, w: barW, h: ch, label: `${lbl} — ${s.label}: ${val}` });
        });
        ctx.fillStyle = tc.text;
        ctx.textAlign = "center";
        ctx.fillText(lbl, pad.left + gi * groupW + groupW / 2, h - 12);
      });
      ctx.textAlign = "left";
    }

    if (!animate || prefersReducedMotion()) {
      drawFrame(1);
    } else {
      const startTs = performance.now();
      const duration = 560;
      function step(now) {
        const t = Math.min(1, (now - startTs) / duration);
        drawFrame(1 - Math.pow(1 - t, 3));
        if (t < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }

    canvas.onmousemove = function (e) {
      const r = canvas.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      const hit = hitBoxes.find((b) => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h);
      if (hit) {
        tip.style.opacity = "1";
        tip.textContent = hit.label;
        tip.style.left = Math.min(w - 140, mx + 10) + "px";
        tip.style.top = Math.max(8, my - 26) + "px";
      } else {
        tip.style.opacity = "0";
      }
    };
    canvas.onmouseleave = () => { tip.style.opacity = "0"; };
  }

  function drawDonut(canvasId, items, animate) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const { ctx, w, h } = setupCanvas(canvas);
    const tip = ensureTooltip(canvas.parentElement);

    const total = items.reduce((acc, it) => acc + (it.value || 0), 0);
    const cx = Math.min(w * 0.34, 120);
    const cy = h / 2;
    const radius = Math.min(cx - 14, cy - 14, 86);
    const inner = radius * 0.56;
    const slices = [];

    function drawFrame(progress) {
      const tc = themeColors();
      ctx.clearRect(0, 0, w, h);
      ctx.font = "11.5px Segoe UI, sans-serif";

      if (total <= 0) {
        ctx.strokeStyle = tc.emptyRing;
        ctx.lineWidth = 18;
        ctx.beginPath();
        ctx.arc(cx, cy, radius - 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = tc.text;
        ctx.textAlign = "center";
        ctx.fillText("No data yet", cx, cy + 4);
        ctx.textAlign = "left";
        return;
      }

      slices.length = 0;
      let start = -Math.PI / 2;
      const sweepMax = Math.PI * 2 * progress;
      let drawnAngle = 0;

      items.forEach((it, idx) => {
        const val = it.value || 0;
        const fullAngle = (val / total) * Math.PI * 2;
        const remainingSweep = Math.max(0, sweepMax - drawnAngle);
        const angle = Math.min(fullAngle, remainingSweep);
        const end = start + angle;
        const color = tc.palette[idx % tc.palette.length];
        if (val > 0 && angle > 0.001) {
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, radius, start, end);
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
        }
        slices.push({ start, end: start + fullAngle, label: `${it.label}: ${val}` });
        start += fullAngle;
        drawnAngle += fullAngle;
      });

      ctx.beginPath();
      ctx.arc(cx, cy, inner, 0, Math.PI * 2);
      ctx.fillStyle = tc.cutout;
      ctx.fill();

      ctx.fillStyle = tc.text;
      ctx.font = "bold 16px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(String(Math.round(total * progress * 10) / 10), cx, cy + 6);
      ctx.textAlign = "left";

      ctx.font = "11.5px Segoe UI, sans-serif";
      let ly = 24;
      const lx = cx + radius + 24;
      items.forEach((it, idx) => {
        if (ly > h - 14) return;
        ctx.fillStyle = tc.palette[idx % tc.palette.length];
        ctx.fillRect(lx, ly - 9, 10, 10);
        ctx.fillStyle = tc.text;
        ctx.fillText(`${it.label} (${it.value})`, lx + 16, ly);
        ly += 22;
      });
    }

    if (!animate || prefersReducedMotion()) {
      drawFrame(1);
    } else {
      const startTs = performance.now();
      const duration = 600;
      function step(now) {
        const t = Math.min(1, (now - startTs) / duration);
        drawFrame(1 - Math.pow(1 - t, 3));
        if (t < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }

    canvas.onmousemove = function (e) {
      const r = canvas.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      const dx = mx - cx;
      const dy = my - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist >= inner && dist <= radius) {
        let ang = Math.atan2(dy, dx);
        if (ang < -Math.PI / 2) ang += Math.PI * 2;
        const found = slices.find((s) => ang >= s.start && ang <= s.end);
        if (found) {
          tip.style.opacity = "1";
          tip.textContent = found.label;
          tip.style.left = (mx + 10) + "px";
          tip.style.top = Math.max(8, my - 26) + "px";
          return;
        }
      }
      tip.style.opacity = "0";
    };
    canvas.onmouseleave = () => { tip.style.opacity = "0"; };
  }

  window.renderGroupedBarChart = function (canvasId, labels, seriesList) {
    chartRegistry.push(() => drawGroupedBar(canvasId, labels, seriesList, false));
    drawGroupedBar(canvasId, labels, seriesList, true);
  };

  window.renderDonutChart = function (canvasId, items) {
    chartRegistry.push(() => drawDonut(canvasId, items, false));
    drawDonut(canvasId, items, true);
  };

  window.addEventListener("torii:themechange", function () {
    chartRegistry.forEach((redraw) => redraw());
  });
})();

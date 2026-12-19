"use client";

import React, { useState } from "react";

const LIGHT_PALETTE = ["#37517E", "#2E6F40", "#5C7FA8", "#1E293B", "#3B82F6", "#B91C1C", "#64748B"];
const DARK_PALETTE = ["#FF7900", "#2E6F40", "#D84315", "#7C2D12", "#3B82F6", "#B91C1C", "#8B5CF6"];

export function GroupedBarChart({
  labels,
  series,
  theme,
}: {
  labels: string[];
  series: Array<{ label: string; data: number[]; lightColor: string; darkColor: string }>;
  theme: "light" | "dark";
}) {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const w = 640;
  const h = 250;
  const pad = { top: 28, right: 16, bottom: 30, left: 36 };
  const cw = w - pad.left - pad.right;
  const ch = h - pad.top - pad.bottom;

  let maxVal = 1;
  series.forEach((s) => s.data.forEach((v) => { if (v > maxVal) maxVal = v; }));
  maxVal = Math.ceil(maxVal * 1.15);

  const groupW = cw / Math.max(1, labels.length);
  const barW = Math.max(5, Math.min(14, (groupW - 8) / Math.max(1, series.length)));

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "100%", overflow: "visible" }}>
        {[0, 1, 2, 3, 4].map((i) => {
          const y = pad.top + (ch * i) / 4;
          const val = Math.round(maxVal * (1 - i / 4));
          return (
            <g key={i}>
              <line x1={pad.left} y1={y} x2={w - pad.right} y2={y} stroke="var(--border)" strokeWidth={1} />
              <text x={6} y={y + 4} fontSize={10.5} fill="var(--text-main)">
                {val}
              </text>
            </g>
          );
        })}

        {series.map((s, idx) => {
          const color = theme === "dark" ? s.darkColor : s.lightColor;
          const x = pad.left + idx * 120;
          return (
            <g key={s.label}>
              <rect x={x} y={6} width={10} height={10} rx={2} fill={color} />
              <text x={x + 14} y={15} fontSize={11} fill="var(--text-main)">
                {s.label}
              </text>
            </g>
          );
        })}

        {labels.map((lbl, gi) => {
          const gx = pad.left + gi * groupW + (groupW - barW * series.length) / 2;
          return (
            <g key={lbl}>
              {series.map((s, si) => {
                const val = s.data[gi] || 0;
                const bh = (val / maxVal) * ch;
                const bx = gx + si * barW;
                const by = pad.top + ch - bh;
                const color = theme === "dark" ? s.darkColor : s.lightColor;
                return (
                  <rect
                    key={s.label}
                    x={bx}
                    y={by}
                    width={Math.max(2, barW - 1)}
                    height={Math.max(0, bh)}
                    rx={2}
                    fill={color}
                    style={{ transition: "height 0.4s ease, y 0.4s ease", cursor: "pointer" }}
                    onMouseEnter={() => setTip({ text: `${lbl} — ${s.label}: ${val}`, x: bx, y: Math.max(8, by - 26) })}
                    onMouseLeave={() => setTip(null)}
                  />
                );
              })}
              <text x={pad.left + gi * groupW + groupW / 2} y={h - 10} fontSize={10.5} textAnchor="middle" fill="var(--text-main)">
                {lbl}
              </text>
            </g>
          );
        })}
      </svg>
      {tip && (
        <div
          style={{
            position: "absolute",
            left: `${(tip.x / w) * 100}%`,
            top: tip.y,
            background: "#000",
            color: "#fff",
            padding: "4px 9px",
            borderRadius: 6,
            fontSize: 11.5,
            border: "1px solid var(--accent)",
            pointerEvents: "none",
            whiteSpace: "nowrap",
            zIndex: 10,
          }}
        >
          {tip.text}
        </div>
      )}
    </div>
  );
}

export function DonutChart({
  items,
  theme,
}: {
  items: Array<{ label: string; value: number }>;
  theme: "light" | "dark";
}) {
  const palette = theme === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  const total = items.reduce((s, i) => s + (Number(i.value) || 0), 0);
  const cx = 86;
  const cy = 110;
  const r = 68;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, width: "100%", height: "100%" }}>
      <svg viewBox="0 0 180 220" style={{ width: 170, height: 210, flexShrink: 0 }}>
        {total <= 0 ? (
          <>
            <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--border)" strokeWidth={24} />
            <text x={cx} y={cy + 4} textAnchor="middle" fontSize={11.5} fill="var(--muted-text)">
              No data
            </text>
          </>
        ) : (
          items.map((it, idx) => {
            const val = Number(it.value) || 0;
            const dash = (val / total) * circ;
            const curOffset = offset;
            offset += dash;
            if (val <= 0) return null;
            return (
              <circle
                key={it.label}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={palette[idx % palette.length]}
                strokeWidth={26}
                strokeDasharray={`${dash} ${circ - dash}`}
                strokeDashoffset={-curOffset}
                transform={`rotate(-90 ${cx} ${cy})`}
              >
                <title>{`${it.label}: ${val}`}</title>
              </circle>
            );
          })
        )}
      </svg>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
        {items.map((it, idx) => (
          <div key={it.label} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 3,
                background: palette[idx % palette.length],
                flexShrink: 0,
              }}
            />
            <span style={{ color: "var(--text-main)", fontWeight: 600 }}>{it.label}:</span>
            <span style={{ color: "var(--muted-text)", fontWeight: 700 }}>{it.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

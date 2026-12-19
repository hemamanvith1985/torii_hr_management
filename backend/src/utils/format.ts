export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export const MONTH_SHORT_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseIsoDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const s = String(value).trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function fmtDateDisplay(val: string | Date | null | undefined): string {
  if (!val) return "—";
  const d = parseIsoDate(val);
  if (!d) return String(val);
  return `${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtDateShort(val: string | Date | null | undefined): string {
  if (!val) return "—";
  const d = parseIsoDate(val);
  if (!d) return String(val);
  return `${String(d.getDate()).padStart(2, "0")} ${MONTH_SHORT_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function fmtNum(val: number | string | null | undefined): string {
  if (val === null || val === undefined || val === "") return "0";
  const n = Number(val);
  if (Number.isNaN(n)) return "0";
  const r = round2(n);
  if (Math.abs(r - Math.round(r)) < 0.005) return String(Math.round(r));
  return r.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function parseDec(val: unknown): number {
  if (val === null || val === undefined || val === "") return 0;
  if (typeof val === "number") return Number.isFinite(val) ? round2(val) : 0;
  const m = String(val).trim().match(/-?\d+(?:\.\d+)?/);
  return m ? round2(Number(m[0])) : 0;
}

export function maskSensitiveText(value: string | null | undefined, visibleTail = 4): string {
  if (!value) return "—";
  const cleaned = String(value).trim();
  if (!cleaned) return "—";
  if (cleaned.length <= visibleTail) return "•".repeat(cleaned.length);
  return "•".repeat(cleaned.length - visibleTail) + cleaned.slice(-visibleTail);
}

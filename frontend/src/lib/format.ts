const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function fmtDate(val: string | null | undefined): string {
  if (!val) return "—";
  const m = String(val).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(val);
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11) return String(val);
  return `${day} ${MONTHS[monthIdx]} ${year}`;
}

export function fmtNum(val: number | string | null | undefined): string {
  if (val === null || val === undefined || val === "") return "0";
  const n = Number(val);
  if (Number.isNaN(n)) return "0";
  const r = Math.round((n + Number.EPSILON) * 100) / 100;
  if (Math.abs(r - Math.round(r)) < 0.005) return String(Math.round(r));
  return r.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function todayIsoClient(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export { MONTHS };

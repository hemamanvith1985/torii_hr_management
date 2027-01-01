import { getDb } from "../db/connection.js";

export type EmployeeSortMode =
  | "senior_to_junior"
  | "junior_to_senior"
  | "name_asc"
  | "id_asc"
  | "id_desc";

export const VALID_EMPLOYEE_SORTS: EmployeeSortMode[] = [
  "senior_to_junior",
  "junior_to_senior",
  "name_asc",
  "id_asc",
  "id_desc",
];

export function normalizeEmployeeSort(sortParam: unknown): EmployeeSortMode | null {
  const s = String(sortParam || "").trim() as EmployeeSortMode;
  return VALID_EMPLOYEE_SORTS.includes(s) ? s : null;
}

export function getDefaultEmployeeSort(): EmployeeSortMode {
  try {
    const db = getDb();
    const row = db.prepare("SELECT default_employee_sort FROM hr_systemsetting WHERE id = 1").get() as
      | { default_employee_sort?: string }
      | undefined;
    return normalizeEmployeeSort(row?.default_employee_sort) || "senior_to_junior";
  } catch {
    return "senior_to_junior";
  }
}

export function resolveEmployeeOrderClause(sortParam?: unknown, alias = ""): string {
  const sort = normalizeEmployeeSort(sortParam) || getDefaultEmployeeSort();
  const col = (name: string) => (alias ? `${alias}.${name}` : name);
  const idExpr = `CASE WHEN COALESCE(${col("faculty_id")}, '') != '' THEN ${col("faculty_id")} ELSE ${col("employee_id")} END`;
  const rankFirst = `CASE WHEN ${col("seniority_order")} IS NULL THEN 1 ELSE 0 END ASC, ${col("seniority_order")} ASC`;
  const rankReverse = `CASE WHEN ${col("seniority_order")} IS NULL THEN 0 ELSE 1 END ASC, ${col("seniority_order")} DESC`;
  const dojAsc = `CASE WHEN COALESCE(${col("date_of_joining")}, '') = '' THEN 1 ELSE 0 END ASC, ${col("date_of_joining")} ASC`;
  const dojDesc = `CASE WHEN COALESCE(${col("date_of_joining")}, '') = '' THEN 1 ELSE 0 END ASC, ${col("date_of_joining")} DESC`;

  if (sort === "junior_to_senior") {
    return `ORDER BY ${rankReverse}, ${dojDesc}, CAST(${idExpr} AS INTEGER) DESC, ${idExpr} DESC, ${col("full_name")} ASC`;
  }
  if (sort === "senior_to_junior") {
    return `ORDER BY ${rankFirst}, ${dojAsc}, CAST(${idExpr} AS INTEGER) ASC, ${idExpr} ASC, ${col("full_name")} ASC`;
  }
  if (sort === "id_asc") {
    return `ORDER BY CAST(${idExpr} AS INTEGER) ASC, ${idExpr} ASC, ${col("full_name")} ASC`;
  }
  if (sort === "id_desc") {
    return `ORDER BY CAST(${idExpr} AS INTEGER) DESC, ${idExpr} DESC, ${col("full_name")} ASC`;
  }
  return `ORDER BY ${col("full_name")} ASC, ${col("employee_id")} ASC`;
}

/** SQL predicate restricting results to active, non-deleted, non-archived, non-resigned employees. */
export function activeEmployeeCondition(alias = ""): string {
  const col = (name: string) => (alias ? `${alias}.${name}` : name);
  return `${col("is_deleted")} = 0 AND ${col("is_archived")} = 0 AND ${col("employee_status")} = 'Active' AND NOT EXISTS (SELECT 1 FROM hr_resignedemployee res_chk WHERE res_chk.employee_id = ${col("id")})`;
}

/** Orders resigned records chronologically by earliest Last Working Date, then Resignation Date, with blanks last. */
export function resolveResignedOrderClause(resAlias = "r", empAlias = "e"): string {
  const rc = (name: string) => (resAlias ? `${resAlias}.${name}` : name);
  const ec = (name: string) => (empAlias ? `${empAlias}.${name}` : name);
  const lwd = rc("last_working_date");
  const rdt = rc("resignation_date");
  return `ORDER BY CASE WHEN COALESCE(TRIM(${lwd}), '') = '' THEN 1 ELSE 0 END ASC, ${lwd} ASC, CASE WHEN COALESCE(TRIM(${rdt}), '') = '' THEN 1 ELSE 0 END ASC, ${rdt} ASC, ${ec("full_name")} ASC`;
}

export interface UserPermissions {
  dashboard: boolean;
  employees: boolean;
  attendance: boolean;
  leave: boolean;
  comp_off: boolean;
  lop: boolean;
  reports: boolean;
  resigned: boolean;
  documents: boolean;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  is_superuser: boolean;
  is_staff: boolean;
  is_active: boolean;
  role: "ADMIN" | "NORMAL";
  is_admin: boolean;
  permissions: UserPermissions;
}

export interface RecycleBinItem {
  id: number;
  module_key: string;
  module_label: string;
  model_name: string;
  object_pk: string;
  display_title: string;
  details_summary: string;
  username_snapshot: string;
  deleted_at: string;
  is_restored: number;
  restored_at: string | null;
  is_permanently_deleted: number;
  permanently_deleted_at: string | null;
  blockers?: string[];
}

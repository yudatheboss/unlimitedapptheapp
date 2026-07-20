/** admin = full control · partner = view-only · worker = scanner only */
export type Role = "admin" | "partner" | "worker";
export type Station = "tester" | "cleaner" | "fulfiller" | "returns";
export type Track = "main" | "returns";
export type Language = "en" | "es";

/** Every position a unit can be in. LABELED = stickered but not yet added to Untested. */
export type UnitState =
  | "LABELED"
  | "UNTESTED"
  | "REPAIRED"
  | "CLEANED"
  | "TRASH"
  | "FULFILLED"
  | "BUYER";

export interface Employee {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  username: string;
  password_hash: string;
  role: Role;
  station: Station | null;
  language: Language;
  hourly_wage: number;
  active: number;
  is_demo: number;
  created_at: string;
}

export interface CatalogModel {
  model_number: string;
  item_name: string;
  avg_price: number;
  skip_testing: number;
  is_demo: number;
}

export interface Source {
  id: number;
  name: string;
  track: Track;
  excel_filename: string | null;
  is_demo: number;
  created_at: string;
}

export interface Unit {
  serial: string;
  model_number: string;
  source_id: number;
  track: Track;
  state: UnitState;
  buyer_id: number | null;
  untested_at: string | null;
  created_at: string;
}

export interface Scan {
  id: number;
  serial: string;
  model_number: string | null;
  employee_id: number;
  scanned_at: string;
  from_state: string | null;
  to_state: string | null;
  trash_reason_id: number | null;
  accepted: number;
  message: string | null;
}

export interface TrashReason {
  id: number;
  label: string;
  active: number;
}

export interface Buyer {
  id: number;
  name: string;
  notes: string | null;
  is_demo: number;
  created_at: string;
}

export interface BulkMove {
  id: number;
  buyer_id: number;
  model_number: string;
  quantity: number;
  performed_by: number;
  performed_at: string;
}

export const EXPENSE_CATEGORIES = [
  "Rent",
  "Utilities",
  "Supplies",
  "Payroll",
  "Shipping",
  "Equipment",
  "Other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export interface Expense {
  id: number;
  description: string;
  category: string;
  amount: number;
  date: string; // YYYY-MM-DD
  entered_by: number;
  is_demo: number;
  created_at: string;
}

export type ScanResultCode =
  | "MOVED"
  | "TRASHED"
  | "UNKNOWN_CODE"
  | "NOT_ADDED"
  | "ALREADY_PAST"
  | "NEEDS_TESTING"
  | "NOT_READY"
  | "WRONG_TRACK"
  | "TRASH_REASON_REQUIRED"
  | "TRASH_NOT_ALLOWED"
  | "NO_STATION";

export interface ScanResult {
  accepted: boolean;
  code: ScanResultCode;
  serial: string;
  itemName?: string;
  modelNumber?: string;
  fromState?: UnitState;
  toState?: UnitState;
  /** current state of the unit (for rejections) */
  state?: UnitState;
  message: string; // english message, also stored in the log
}

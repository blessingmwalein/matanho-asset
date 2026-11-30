/** Column of the permission matrix: view, create / edit, approve, or other (fits none of the three). */
export type CapabilityAction = 'view' | 'edit' | 'approve' | 'other';

export interface AccessCapability {
  code: string;
  label: string;
  module: string;
  action: CapabilityAction;
}

/** A segregation-of-duties rule: a role trips it when it holds at least one permission from EVERY group. */
export interface SodRule {
  id: string;
  title: string;
  severity: 'blocking' | 'controlled';
  description: string;
  groups: string[][];
  mitigation: string | null;
}

export interface SodFinding {
  id: string;
  rule: string;
  title: string;
  severity: 'blocking' | 'controlled';
  roleKey: string;
  roleName: string;
  permissions: string[];
  description: string;
  mitigation: string | null;
}

export interface PolicyControl {
  key: string;
  label: string;
  enforced: boolean;
  value: string;
  detail: string;
}

export interface AccessInsight {
  asOf: string;
  kpis: { activeUsers: number; internalRoles: number; customRoles: number; sodBlocking: number; sodControlled: number; policyEnforced: number; policyTotal: number };
  capabilities: AccessCapability[];
  lockedByRole: Record<string, string[]>;
  sod: { scannedAt: string; rulesChecked: number; rolesScanned: number; findings: SodFinding[]; rules: SodRule[] };
  policy: PolicyControl[];
  sessionLength: string;
}

export interface RoleRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  orgType: string;
  permissions: string[];
  userCount: number;
  /** false for roles an administrator created */
  isSystem: boolean;
}

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  status: 'ACTIVE' | 'DISABLED' | 'INVITED';
  lastLoginAt: string | null;
  organisation: { id: string; name: string; type: string } | null;
  role: { id: string; key: string; name: string } | null;
}

/** Short names for the five original internal roles; every other role (system or custom) shows its own name. */
export const ROLE_SHORT: Record<string, string> = {
  ADMIN: 'Administrator',
  ASSET_MANAGER: 'Asset Manager',
  OPERATIONS: 'Operations',
  COMPLIANCE: 'Compliance',
  READ_ONLY: 'Read-only',
};

export const roleShort = (key: string, name: string): string => ROLE_SHORT[key] ?? name;

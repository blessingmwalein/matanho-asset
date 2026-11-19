export interface AccessCapability {
  code: string;
  label: string;
  module: string;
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
  kpis: { activeUsers: number; internalRoles: number; sodBlocking: number; sodControlled: number; policyEnforced: number; policyTotal: number };
  capabilities: AccessCapability[];
  lockedByRole: Record<string, string[]>;
  sod: { scannedAt: string; rulesChecked: number; rolesScanned: number; findings: SodFinding[] };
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

/** Short column headings for the five internal roles. */
export const ROLE_SHORT: Record<string, string> = {
  ADMIN: 'Administrator',
  ASSET_MANAGER: 'Asset Manager',
  OPERATIONS: 'Operations',
  COMPLIANCE: 'Compliance',
  READ_ONLY: 'Read-only',
};

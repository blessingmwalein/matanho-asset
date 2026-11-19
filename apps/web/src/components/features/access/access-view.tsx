'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { P, ROLE_DEFINITIONS } from '@nexus/shared';
import { api, type Paged } from '@/lib/api';
import { useCan, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';
import { ErrorState } from '@/components/nx/layout';
import { OsButton, OsCard, OsPageHeader } from '@/components/os/os-ui';
import { downloadCsv } from '@/components/features/operations/csv';
import { PermissionMatrix } from './permission-matrix';
import { PolicyCard } from './policy-card';
import { SodPanel } from './sod-panel';
import { STAFF_USERS_QUERY, UserAssignments, accessChip, lastSeen } from './user-assignments';
import { ROLE_SHORT, type AccessInsight, type RoleRow, type StaffUser } from './types';

/** Internal roles in their canonical order (Administrator first). */
const INTERNAL_ORDER = ROLE_DEFINITIONS.filter((d) => d.orgType === 'ASSET_MANAGER').map((d) => d.key as string);

function Kpi({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub: string; tone?: 'good' | 'bad' }) {
  return (
    <OsCard className="relative overflow-hidden px-5 pb-4 pt-[18px]">
      <span className="absolute inset-x-0 top-0 h-[3px] bg-[#2864ff]" aria-hidden />
      <div className="text-[14px] font-extrabold text-[#111827]">{label}</div>
      <div className={cn('num mt-2.5 text-[28px] font-extrabold leading-none tracking-[-0.03em]', tone === 'good' && 'text-[#087f5b]', tone === 'bad' && 'text-[#c0344b]')}>{value}</div>
      <div className="mt-2 text-[13.5px] text-[#4a5568]">{sub}</div>
    </OsCard>
  );
}

export function AccessView() {
  const can = useCan();
  const { data: me } = useSession();
  const insight = useQuery({ queryKey: ['insights', 'access'], queryFn: () => api<AccessInsight>('/insights/access') });
  const rolesQ = useQuery({ queryKey: ['admin-roles'], queryFn: () => api<RoleRow[]>('/admin/roles') });
  const [preview, setPreview] = React.useState(false);
  const [newRole, setNewRole] = React.useState(false);
  const [scanning, setScanning] = React.useState(false);

  const roles = React.useMemo(() => {
    const internal = (rolesQ.data ?? []).filter((r) => r.orgType === 'ASSET_MANAGER');
    return [...internal].sort((a, b) => (INTERNAL_ORDER.indexOf(a.key) + 1 || 99) - (INTERNAL_ORDER.indexOf(b.key) + 1 || 99));
  }, [rolesQ.data]);

  const d = insight.data;
  const k = d?.kpis;

  const runScan = async () => {
    setScanning(true);
    try {
      const r = await insight.refetch();
      if (r.data) {
        const blocking = r.data.kpis.sodBlocking;
        toast.success('Segregation-of-duties scan complete', { description: blocking ? `${blocking} blocking conflict${blocking === 1 ? '' : 's'} and ${r.data.kpis.sodControlled} controlled combination${r.data.kpis.sodControlled === 1 ? '' : 's'} found.` : `No blocking conflicts. ${r.data.kpis.sodControlled} controlled combination${r.data.kpis.sodControlled === 1 ? '' : 's'}.` });
      } else toast.error('The scan could not be completed');
    } finally {
      setScanning(false);
    }
  };

  const [exporting, setExporting] = React.useState(false);
  const exportReview = async () => {
    if (!d || roles.length === 0) return;
    setExporting(true);
    try {
      let users: StaffUser[] = [];
      if (can(P.ADMIN_USERS)) users = (await api<Paged<StaffUser>>('/admin/users', { query: STAFF_USERS_QUERY })).data;
      const today = new Date().toISOString().slice(0, 10);
      downloadCsv(`access-review-${today}.csv`, [
        ['Role permission matrix'],
        ['Capability', 'Module', 'Code', ...roles.map((r) => ROLE_SHORT[r.key] ?? r.name)],
        ...d.capabilities.map((c) => [c.label, c.module, c.code, ...roles.map((r) => (r.permissions.includes(c.code) ? 'Yes' : 'No'))]),
        [],
        ['User role assignments'],
        ['User', 'Email', 'Role', 'Access', 'Status', 'Last sign-in (UTC)'],
        ...users.map((u) => [u.name, u.email, u.role ? (ROLE_SHORT[u.role.key] ?? u.role.name) : '', accessChip(u).label, u.status, u.lastLoginAt ?? 'Never']),
        [],
        ['Segregation of duties'],
        ['Finding', 'Role', 'Severity', 'Permissions', 'Mitigation'],
        ...d.sod.findings.map((f) => [f.title, ROLE_SHORT[f.roleKey] ?? f.roleName, f.severity, f.permissions.join(' + '), f.mitigation ?? '']),
      ]);
      toast.success('Access review exported', { description: users.length ? undefined : 'User assignments were skipped because you do not have the user administration permission.' });
    } catch (e) {
      toast.error((e as Error).message || 'Could not export the access review');
    } finally {
      setExporting(false);
    }
  };

  const myPerms = new Set(me?.permissions ?? []);
  const groups = new Map<string, Array<{ code: string; label: string }>>();
  for (const c of d?.capabilities ?? []) if (myPerms.has(c.code)) groups.set(c.module, [...(groups.get(c.module) ?? []), { code: c.code, label: c.label }]);
  const known = new Set((d?.capabilities ?? []).map((c) => c.code));
  const other = [...myPerms].filter((p) => !known.has(p));

  return (
    <div>
      <OsPageHeader
        eyebrow="Dynamic RBAC · user access · segregation of duties"
        title="RBAC & Controls"
        actions={
          <>
            <OsButton onClick={() => setPreview(true)}>Preview current role</OsButton>
            <OsButton onClick={() => void exportReview()} loading={exporting} disabled={!d || roles.length === 0}>
              Export access review
            </OsButton>
            <OsButton tone="primary" onClick={() => setNewRole(true)}>
              <Plus /> New role
            </OsButton>
          </>
        }
      />

      {insight.error ? (
        <OsCard>
          <ErrorState message={(insight.error as Error).message} onRetry={() => void insight.refetch()} />
        </OsCard>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {insight.isLoading || !k ? (
              Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[124px] rounded-[14px]" />)
            ) : (
              <>
                <Kpi label="Active users" value={k.activeUsers} sub="Role assignments are editable below" />
                <Kpi label="Roles" value={k.internalRoles} sub="System roles; custom roles are deferred" />
                <Kpi label="SoD findings" value={k.sodBlocking} tone={k.sodBlocking ? 'bad' : 'good'} sub={k.sodBlocking ? `${k.sodBlocking} blocking · ${k.sodControlled} controlled` : `No blocking conflicts${k.sodControlled ? ` · ${k.sodControlled} controlled` : ''}`} />
                <Kpi label="Access policy" value={k.policyEnforced === k.policyTotal ? 'Enforced' : 'Partial'} sub={`${k.policyEnforced} of ${k.policyTotal} controls enforced`} />
              </>
            )}
          </div>

          <div className="mt-4">
            {rolesQ.isLoading || !d ? (
              <Skeleton className="h-[520px] rounded-[14px]" />
            ) : rolesQ.error ? (
              <OsCard>
                <ErrorState message={(rolesQ.error as Error).message} onRetry={() => void rolesQ.refetch()} />
              </OsCard>
            ) : (
              <PermissionMatrix roles={roles} capabilities={d.capabilities} locked={d.lockedByRole} />
            )}
          </div>

          <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,2.3fr)_minmax(0,1fr)]">
            <UserAssignments roles={roles} />
            <SodPanel data={d} scanning={scanning} onScan={() => void runScan()} />
          </div>

          <div className="mt-4">
            <PolicyCard policy={d?.policy} />
          </div>
        </>
      )}

      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent title="Preview current role" description={me ? `${me.name} · ${me.role.name}. These are the permissions the API checks on every request for your account.` : undefined} size="lg">
          {groups.size === 0 && other.length === 0 ? (
            <p className="text-[13.5px] text-muted-foreground">No permissions to show.</p>
          ) : (
            <div className="grid gap-4">
              {[...groups.entries()].map(([module, items]) => (
                <section key={module}>
                  <h3 className="mb-1.5 text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-[#6d7a8f]">{module}</h3>
                  <ul className="grid gap-1.5 sm:grid-cols-2">
                    {items.map((i) => (
                      <li key={i.code} className="flex items-baseline justify-between gap-2 rounded-[8px] border border-[#e3e9f1] bg-[#fafbfd] px-2.5 py-1.5 text-[13px]">
                        <span className="font-semibold">{i.label}</span>
                        <span className="font-mono text-[11.5px] text-[#6d7a8f]">{i.code}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {other.length > 0 && (
                <section>
                  <h3 className="mb-1.5 text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-[#6d7a8f]">Other</h3>
                  <p className="font-mono text-[12px] text-[#4a5568]">{other.join(', ')}</p>
                </section>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setPreview(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={newRole} onOpenChange={setNewRole}>
        <DialogContent title="New role" description="Custom roles are deferred in this release." size="sm">
          <div className="grid gap-3 text-[13.5px] leading-relaxed text-ink-2">
            <p>The MVP ships five system roles for Matanho staff (Administrator, Asset Manager, Operations, Compliance and Read-only). Their permissions can be edited in the matrix above and every change is audited.</p>
            <p>Creating additional roles is not available yet. To give someone different access, change their role in the user assignments table or adjust the permissions of an existing role.</p>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setNewRole(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

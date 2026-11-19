'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { ROLE_DEFINITIONS } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/dialog';
import { OsButton, OsCard } from '@/components/os/os-ui';
import { ROLE_SHORT, type AccessCapability, type RoleRow } from './types';

function PermCell({ checked, disabled, label, onToggle }: { checked: boolean; disabled?: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'mx-auto grid size-[22px] place-items-center rounded-[6px] border outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-primary/25',
        checked ? 'border-[#a9bff5] bg-[#eaf0ff] text-[#2358ee]' : 'border-[#d5deea] bg-white hover:border-[#9fb4e8]',
        disabled && 'cursor-not-allowed opacity-55 hover:border-[#d5deea]',
      )}
    >
      {checked && <Check className="size-3.5" strokeWidth={2.75} />}
    </button>
  );
}

/**
 * Role x capability matrix. Every cell edits the real role through PATCH /admin/roles/:id (audited, effective on the
 * user's next request). The Administrator keeps the permissions the server locks; those cells are disabled.
 */
export function PermissionMatrix({ roles, capabilities, locked }: { roles: RoleRow[]; capabilities: AccessCapability[]; locked: Record<string, string[]> }) {
  const qc = useQueryClient();
  const [confirmReset, setConfirmReset] = React.useState(false);

  const afterChange = () => {
    void qc.invalidateQueries({ queryKey: ['admin-roles'] });
    void qc.invalidateQueries({ queryKey: ['insights', 'access'] });
  };

  const patch = useMutation({
    mutationFn: ({ roleId, permissions }: { roleId: string; permissions: string[]; what: string }) => api(`/admin/roles/${roleId}`, { method: 'PATCH', body: { permissions } }),
    onMutate: async ({ roleId, permissions }) => {
      await qc.cancelQueries({ queryKey: ['admin-roles'] });
      const prev = qc.getQueryData<RoleRow[]>(['admin-roles']);
      qc.setQueryData<RoleRow[]>(['admin-roles'], (cur) => cur?.map((r) => (r.id === roleId ? { ...r, permissions } : r)));
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(['admin-roles'], ctx.prev);
      toast.error((e as Error).message || 'Could not update the role');
    },
    onSuccess: (_d, v) => toast.success('Permission updated', { description: `${v.what}. Takes effect on the next request and is recorded in the audit trail.` }),
    onSettled: afterChange,
  });
  const pendingRole = patch.isPending ? patch.variables?.roleId : undefined;

  const reset = useMutation({
    mutationFn: async () => {
      let changed = 0;
      for (const role of roles) {
        const def = ROLE_DEFINITIONS.find((d) => d.key === role.key);
        if (!def) continue;
        const target = [...def.permissions].sort();
        if (JSON.stringify([...role.permissions].sort()) === JSON.stringify(target)) continue;
        await api(`/admin/roles/${role.id}`, { method: 'PATCH', body: { permissions: target } });
        changed += 1;
      }
      return changed;
    },
    onSuccess: (n) => {
      toast.success(n ? `Defaults restored for ${n} role${n === 1 ? '' : 's'}` : 'Roles already match the defaults', { description: n ? 'Recorded in the audit trail.' : undefined });
      setConfirmReset(false);
    },
    onError: (e) => toast.error((e as Error).message || 'Could not restore the defaults'),
    onSettled: afterChange,
  });

  const toggle = (role: RoleRow, cap: AccessCapability) => {
    const has = role.permissions.includes(cap.code);
    const permissions = has ? role.permissions.filter((p) => p !== cap.code) : [...role.permissions, cap.code];
    patch.mutate({ roleId: role.id, permissions, what: `${has ? 'Removed' : 'Granted'} "${cap.label}" ${has ? 'from' : 'to'} ${ROLE_SHORT[role.key] ?? role.name}` });
  };

  let lastModule = '';
  return (
    <OsCard className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eceff4] px-[22px] py-[16px]">
        <h2 className="flex items-center gap-2.5 text-[18px] font-extrabold tracking-[-0.02em]">
          <i className="size-[7px] rounded-full bg-[#2e3a4d]" aria-hidden />
          Role permission matrix
        </h2>
        <OsButton asChild className="h-[40px] rounded-[10px] px-4 text-[13.5px]">
          <Link href="/internal/admin/settings">
            <Lock /> System admin configuration
          </Link>
        </OsButton>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eceff4] bg-[#fafbfd] px-[22px] py-3.5">
        <p className="text-[13.5px] text-[#6d7a8f]">
          <b className="font-extrabold text-foreground">Protected rule:</b> the Administrator role always keeps user, role, settings and audit permissions so the platform can never be locked out. Changes apply on the next request and are audited.
        </p>
        <OsButton className="h-[40px] rounded-[10px] px-4 text-[13.5px]" onClick={() => setConfirmReset(true)} disabled={roles.length === 0}>
          Reset defaults
        </OsButton>
      </div>

      <div className="nx-scroll overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse text-[14px]">
          <thead>
            <tr className="border-b border-[#e3e9f1] bg-[#f9fbfd] text-left">
              <th scope="col" className="h-[46px] px-[22px] text-[13px] font-bold text-[#111827]">
                Capability
              </th>
              {roles.map((r) => (
                <th key={r.id} scope="col" className="h-[46px] min-w-[104px] px-2 text-center text-[13px] font-bold text-[#111827]">
                  {ROLE_SHORT[r.key] ?? r.name}
                  <div className="num text-[11px] font-semibold text-[#8794a8]">
                    {r.userCount} user{r.userCount === 1 ? '' : 's'}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {capabilities.map((cap) => {
              const header = cap.module !== lastModule;
              lastModule = cap.module;
              return (
                <React.Fragment key={cap.code}>
                  {header && (
                    <tr className="bg-[#f6f8fc]">
                      <td colSpan={roles.length + 1} className="px-[22px] py-1.5 text-[11px] font-extrabold uppercase tracking-[0.1em] text-[#6d7a8f]">
                        {cap.module}
                      </td>
                    </tr>
                  )}
                  <tr className="border-b border-[#eceff2] last:border-b-0">
                    <th scope="row" className="h-[46px] px-[22px] text-left font-normal">
                      <span className="font-extrabold text-foreground">{cap.label}</span>
                      <span className="ml-2.5 text-[13px] text-[#6d7a8f]">
                        {cap.module} · <span className="font-mono text-[12px]">{cap.code}</span>
                      </span>
                    </th>
                    {roles.map((r) => {
                      const isLocked = (locked[r.key] ?? []).includes(cap.code);
                      return (
                        <td key={r.id} className="px-2 text-center">
                          <PermCell checked={r.permissions.includes(cap.code)} disabled={isLocked || pendingRole === r.id} label={`${cap.label} for ${ROLE_SHORT[r.key] ?? r.name}${isLocked ? ' (locked)' : ''}`} onToggle={() => toggle(r, cap)} />
                        </td>
                      );
                    })}
                  </tr>
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Reset roles to their defaults?"
        description="Every internal role is set back to its original permissions. Any customisation made here is replaced. The change is recorded in the audit trail for each role."
        confirmLabel="Reset defaults"
        loading={reset.isPending}
        onConfirm={() => reset.mutate()}
      />
    </OsCard>
  );
}

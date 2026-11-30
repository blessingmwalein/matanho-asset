'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { P } from '@nexus/shared';
import { api, type Paged } from '@/lib/api';
import { useCan, useSession } from '@/lib/session';
import { Skeleton } from '@/components/ui/controls';
import { OsCard, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { CreateUserDialog } from '@/components/features/admin/create-user-dialog';
import { roleShort, type RoleRow, type StaffUser } from './types';

const CAT = 'Africa/Harare';
/** "15:08" for activity today (CAT), otherwise "16 Nov, 14:20". */
export function lastSeen(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  const same = d.toLocaleDateString('en-CA', { timeZone: CAT }) === new Date().toLocaleDateString('en-CA', { timeZone: CAT });
  if (same) return d.toLocaleTimeString('en-GB', { timeZone: CAT, hour: '2-digit', minute: '2-digit', hour12: false });
  return `${d.toLocaleDateString('en-GB', { timeZone: CAT, day: '2-digit', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { timeZone: CAT, hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

export function accessChip(u: StaffUser): { tone: ChipTone; label: string } {
  if (u.status === 'DISABLED') return { tone: 'grey', label: 'Disabled' };
  if (u.status === 'INVITED') return { tone: 'blue', label: 'Invited' };
  if (u.role?.key === 'ADMIN') return { tone: 'blue', label: 'Privileged' };
  if (u.role?.key === 'READ_ONLY' || u.role?.key === 'READ_ONLY_AUDITOR') return { tone: 'amber', label: 'Read only' };
  return { tone: 'green', label: 'Active' };
}

export const STAFF_USERS_QUERY = { orgType: 'ASSET_MANAGER', pageSize: 200, sort: 'name', order: 'asc' } as const;
export const useStaffUsers = (enabled: boolean) => useQuery({ queryKey: ['admin-users', 'access', STAFF_USERS_QUERY], queryFn: () => api<Paged<StaffUser>>('/admin/users', { query: STAFF_USERS_QUERY }), enabled });

/** One row per internal user: role select (PATCH /admin/users/:id), access chip and last sign-in. */
export function UserAssignments({ roles }: { roles: RoleRow[] }) {
  const qc = useQueryClient();
  const can = useCan();
  const { data: me } = useSession();
  const canUsers = can(P.ADMIN_USERS);
  const users = useStaffUsers(canUsers);
  const [adding, setAdding] = React.useState(false);

  const assign = useMutation({
    mutationFn: ({ id, roleKey }: { id: string; roleKey: string }) => api(`/admin/users/${id}`, { method: 'PATCH', body: { roleKey } }),
    onSuccess: () => toast.success('Role updated', { description: 'The new permissions apply on the user\'s next request and the change is audited.' }),
    onError: (e) => toast.error((e as Error).message || 'Could not change the role'),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      void qc.invalidateQueries({ queryKey: ['admin-roles'] });
      void qc.invalidateQueries({ queryKey: ['insights', 'access'] });
    },
  });

  const rows = users.data?.data ?? [];
  return (
    <OsCard className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-[#eceff4] px-[22px] py-[16px]">
        <h2 className="flex items-center gap-2.5 text-[18px] font-extrabold tracking-[-0.02em]">
          <i className="size-[7px] rounded-full bg-[#2e3a4d]" aria-hidden />
          User role assignments
        </h2>
        {canUsers && (
          <button type="button" onClick={() => setAdding(true)} className="text-[14px] font-bold text-[#4b5870] hover:text-[#245cff]">
            + Add user
          </button>
        )}
      </div>
      {!canUsers ? (
        <p className="px-[22px] py-8 text-[14px] text-[#6d7a8f]">Managing user assignments needs the user administration permission (admin.users).</p>
      ) : (
        <div className="nx-scroll overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[14px]">
            <thead>
              <tr className="border-b border-[#e3e9f1] bg-[#f9fbfd] text-left text-[13px] font-bold text-[#111827]">
                <th className="h-[44px] px-[22px]">User</th>
                <th className="h-[44px] px-3">Role</th>
                <th className="h-[44px] px-3">Access</th>
                <th className="h-[44px] px-3">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {users.isLoading &&
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={4} className="px-[22px] py-3">
                      <Skeleton className="h-9 w-full" />
                    </td>
                  </tr>
                ))}
              {users.error && (
                <tr>
                  <td colSpan={4} className="px-[22px] py-8 text-center text-[13.5px] text-danger">
                    {(users.error as Error).message}
                  </td>
                </tr>
              )}
              {rows.map((u) => {
                const chip = accessChip(u);
                const self = u.id === me?.id;
                return (
                  <tr key={u.id} className="border-b border-[#eceff2] last:border-b-0">
                    <td className="px-[22px] py-3">
                      <div className="font-extrabold">
                        {u.name}
                        {self && <span className="ml-2 text-[10.5px] font-extrabold uppercase text-[#245cff]">You</span>}
                      </div>
                      <div className="text-[13px] text-[#6d7a8f]">{u.email}</div>
                    </td>
                    <td className="px-3 py-3">
                      <select
                        value={u.role?.key ?? ''}
                        disabled={self || assign.isPending}
                        title={self ? 'You cannot change the role of your own account' : undefined}
                        aria-label={`Role for ${u.name}`}
                        onChange={(e) => assign.mutate({ id: u.id, roleKey: e.target.value })}
                        className="h-[44px] w-full min-w-[180px] max-w-[220px] rounded-[10px] border border-[#d5deea] bg-white px-3 text-[14px] outline-none hover:border-[#bccade] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12 disabled:cursor-not-allowed disabled:bg-[#f4f6fa] disabled:text-[#6d7a8f]"
                      >
                        {!u.role && <option value="">No role</option>}
                        <optgroup label="System roles">
                          {roles
                            .filter((r) => r.isSystem)
                            .map((r) => (
                              <option key={r.id} value={r.key}>
                                {r.name}
                              </option>
                            ))}
                        </optgroup>
                        {roles.some((r) => !r.isSystem) && (
                          <optgroup label="Custom roles">
                            {roles
                              .filter((r) => !r.isSystem)
                              .map((r) => (
                                <option key={r.id} value={r.key}>
                                  {r.name}
                                </option>
                              ))}
                          </optgroup>
                        )}
                        {u.role && !roles.some((r) => r.key === u.role?.key) && <option value={u.role.key}>{roleShort(u.role.key, u.role.name)}</option>}
                      </select>
                    </td>
                    <td className="px-3 py-3">
                      <StatusChip tone={chip.tone} className="rounded-full">
                        {chip.label}
                      </StatusChip>
                    </td>
                    <td className="num px-3 py-3 text-[#2e3a4d]" title={u.lastLoginAt ?? undefined}>
                      {lastSeen(u.lastLoginAt)}
                    </td>
                  </tr>
                );
              })}
              {!users.isLoading && !users.error && rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-[22px] py-8 text-center text-[13.5px] text-[#6d7a8f]">
                    No internal users yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <CreateUserDialog open={adding} onOpenChange={setAdding} />
    </OsCard>
  );
}

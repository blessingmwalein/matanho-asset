'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Lock, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ROLE_DEFINITIONS } from '@nexus/shared';
import { api } from '@/lib/api';
import { SESSION_KEY, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/dialog';
import { OsButton, OsCard, StatusChip } from '@/components/os/os-ui';
import { PermissionMatrix, SodWarnings, sameSet } from './permission-matrix';
import { RoleFormDialog, type RoleDialogMode } from './role-dialogs';
import { roleShort, type AccessCapability, type RoleRow, type SodRule } from './types';

const SELECT_CLS =
  'h-[44px] w-full rounded-[10px] border border-[#d5deea] bg-white px-3 text-[14px] outline-none hover:border-[#bccade] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12';

function RoleList({ roles, selectedId, dirtyId, onSelect }: { roles: RoleRow[]; selectedId: string; dirtyId: string | null; onSelect: (id: string) => void }) {
  const system = roles.filter((r) => r.isSystem);
  const custom = roles.filter((r) => !r.isSystem);
  const group = (title: string, list: RoleRow[]) =>
    list.length > 0 && (
      <div>
        <div className="px-4 pb-1 pt-3 text-[11px] font-extrabold uppercase tracking-[0.1em] text-[#6d7a8f]">{title}</div>
        <ul>
          {list.map((r) => {
            const on = r.id === selectedId;
            return (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onSelect(r.id)}
                  aria-current={on ? 'true' : undefined}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 border-l-[3px] px-[13px] py-2.5 text-left outline-none transition-colors focus-visible:bg-[#f4f7fc]',
                    on ? 'border-[#2864ff] bg-[#eef3ff]' : 'border-transparent hover:bg-[#f7f9fc]',
                  )}
                >
                  <span className="min-w-0">
                    <span className={cn('block truncate text-[14px]', on ? 'font-extrabold text-[#1a47c8]' : 'font-bold text-foreground')}>{roleShort(r.key, r.name)}</span>
                    <span className="num block text-[12px] text-[#6d7a8f]">
                      {r.userCount} user{r.userCount === 1 ? '' : 's'} · {r.permissions.length} permission{r.permissions.length === 1 ? '' : 's'}
                    </span>
                  </span>
                  {dirtyId === r.id && <span className="size-2 shrink-0 rounded-full bg-[#e49719]" title="Unsaved changes" aria-label="Unsaved changes" />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  return (
    <OsCard className="hidden overflow-hidden xl:block">
      <div className="border-b border-[#eceff4] px-[22px] py-[16px]">
        <h2 className="flex items-center gap-2.5 text-[18px] font-extrabold tracking-[-0.02em]">
          <i className="size-[7px] rounded-full bg-[#2e3a4d]" aria-hidden />
          Roles
        </h2>
      </div>
      <div className="nx-scroll max-h-[760px] overflow-y-auto pb-2">
        {group('System roles', system)}
        {group('Custom roles', custom)}
        {custom.length === 0 && <p className="px-4 pb-2 pt-3 text-[12.5px] leading-snug text-[#6d7a8f]">No custom roles yet. Use New role or Clone to make one.</p>}
      </div>
    </OsCard>
  );
}

/**
 * Roles on the left, the selected role's permission matrix on the right. Edits are a draft until "Save changes" writes
 * them with PATCH /admin/roles/:id (audited; the API reads permissions on every request, so it applies to the role's
 * users on their next request). Create, clone, rename and delete (custom roles only) are all real endpoints.
 */
export function RolesWorkspace({
  roles,
  capabilities,
  rules,
  locked,
  newRoleOpen,
  onNewRoleOpenChange,
}: {
  roles: RoleRow[];
  capabilities: AccessCapability[];
  rules: SodRule[];
  locked: Record<string, string[]>;
  newRoleOpen: boolean;
  onNewRoleOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const { data: me } = useSession();
  const [selectedId, setSelectedId] = React.useState<string>('');
  const [draft, setDraft] = React.useState<{ roleId: string; permissions: string[] } | null>(null);
  const [pendingSwitch, setPendingSwitch] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<RoleDialogMode | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  const role = roles.find((r) => r.id === selectedId) ?? roles[0];
  const knownCodes = React.useMemo(() => new Set(capabilities.map((c) => c.code)), [capabilities]);
  const current = role ? (draft && draft.roleId === role.id ? draft.permissions : role.permissions) : [];
  const dirty = !!role && !!draft && draft.roleId === role.id && !sameSet(draft.permissions, role.permissions);
  // the role (not necessarily the selected one) that has unsaved edits, for the marker in the list
  const draftOwner = draft ? roles.find((r) => r.id === draft.roleId) : undefined;
  const dirtyId = draftOwner && draft && !sameSet(draft.permissions, draftOwner.permissions) ? draftOwner.id : null;
  const added = role ? current.filter((p) => !role.permissions.includes(p)) : [];
  const removed = role ? role.permissions.filter((p) => !current.includes(p)) : [];
  const lockedHere = role ? (locked[role.key] ?? []) : [];
  const def = role ? ROLE_DEFINITIONS.find((d) => d.key === role.key) : undefined;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-roles'] });
    void qc.invalidateQueries({ queryKey: ['insights', 'access'] });
  };

  const select = (id: string) => {
    if (id === role?.id) return;
    if (dirty) setPendingSwitch(id);
    else {
      setDraft(null);
      setSelectedId(id);
    }
  };

  const toggle = (code: string) => {
    if (!role || lockedHere.includes(code)) return;
    const next = current.includes(code) ? current.filter((p) => p !== code) : [...current, code];
    setDraft({ roleId: role.id, permissions: next });
  };

  const save = useMutation({
    mutationFn: ({ roleId, permissions }: { roleId: string; permissions: string[] }) => api(`/admin/roles/${roleId}`, { method: 'PATCH', body: { permissions } }),
    onSuccess: (_d, v) => {
      // show the saved state straight away; the refetch below confirms it from the server
      qc.setQueryData<RoleRow[]>(['admin-roles'], (cur) => cur?.map((r) => (r.id === v.roleId ? { ...r, permissions: [...v.permissions].sort() } : r)));
      setDraft(null);
      toast.success('Permissions saved', { description: `${added.length} granted, ${removed.length} removed${role && role.userCount ? ` for ${role.userCount} user${role.userCount === 1 ? '' : 's'}` : ''}. Takes effect on their next request and is recorded in the audit trail.` });
      if (role && me?.role.key === role.key) void qc.invalidateQueries({ queryKey: SESSION_KEY });
    },
    onError: (e) => toast.error((e as Error).message || 'Could not save the permissions'),
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/admin/roles/${id}`, { method: 'DELETE' }),
    onSuccess: (_d, id) => {
      qc.setQueryData<RoleRow[]>(['admin-roles'], (cur) => cur?.filter((r) => r.id !== id));
      setConfirmDelete(false);
      setDraft(null);
      setSelectedId('');
      toast.success('Role deleted', { description: 'Recorded in the audit trail.' });
    },
    onError: (e) => {
      setConfirmDelete(false);
      toast.error((e as Error).message || 'Could not delete the role');
    },
    onSettled: refresh,
  });

  if (!role) return null;

  const canDelete = !role.isSystem && role.userCount === 0;
  const deleteHint = role.isSystem ? 'System roles cannot be deleted; remove their permissions instead' : role.userCount > 0 ? `${role.userCount} user${role.userCount === 1 ? '' : 's'} hold this role; move them to another role first` : 'Delete this custom role';
  const unknownHeld = current.filter((p) => !knownCodes.has(p) && !p.startsWith('portal.'));

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
      <RoleList roles={roles} selectedId={role.id} dirtyId={dirtyId} onSelect={select} />

      <OsCard>
        {/* small screens: pick the role from a list */}
        <div className="border-b border-[#eceff4] px-[22px] py-3 xl:hidden">
          <label htmlFor="role-picker" className="mb-1 block text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-[#6d7a8f]">
            Role
          </label>
          <select id="role-picker" value={role.id} onChange={(e) => select(e.target.value)} className={SELECT_CLS}>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {r.isSystem ? '' : ' (custom)'}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#eceff4] px-[22px] py-[16px]">
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2.5 text-[20px] font-extrabold tracking-[-0.02em]">
              <i className="size-[7px] rounded-full bg-[#2e3a4d]" aria-hidden />
              {role.name}
              <StatusChip tone={role.isSystem ? 'grey' : 'violet'} className="h-[24px] text-[11.5px]">
                {role.isSystem ? 'System role' : 'Custom role'}
              </StatusChip>
            </h2>
            <p className="mt-1.5 text-[12.5px] text-[#6d7a8f]">
              Key <span className="font-mono">{role.key}</span> · <span className="num">{role.userCount}</span> user{role.userCount === 1 ? '' : 's'}
            </p>
            {role.description && <p className="mt-1.5 max-w-[720px] text-[13.5px] leading-snug text-[#4a5568]">{role.description}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <OsButton className="h-[40px] rounded-[10px] px-3.5 text-[13.5px]" onClick={() => setDialog('clone')}>
              <Copy /> Clone
            </OsButton>
            <OsButton className="h-[40px] rounded-[10px] px-3.5 text-[13.5px]" onClick={() => setDialog('edit')}>
              <Pencil /> Rename
            </OsButton>
            {def && (
              <OsButton
                className="h-[40px] rounded-[10px] px-3.5 text-[13.5px]"
                disabled={sameSet(current, def.permissions)}
                title="Load this role's original permissions into the matrix (nothing is saved until you press Save changes)"
                onClick={() => {
                  setDraft({ roleId: role.id, permissions: [...def.permissions] });
                  toast.info('Default permissions loaded', { description: 'Review the highlighted cells, then press Save changes.' });
                }}
              >
                <RotateCcw /> Restore defaults
              </OsButton>
            )}
            <OsButton className="h-[40px] rounded-[10px] px-3.5 text-[13.5px] text-[#b32b43]" disabled={!canDelete} title={deleteHint} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete
            </OsButton>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eceff4] bg-[#fafbfd] px-[22px] py-3.5">
          <p className="max-w-[860px] text-[13.5px] leading-snug text-[#6d7a8f]">
            {role.key === 'ADMIN' ? (
              <>
                <b className="font-extrabold text-foreground">Protected rule:</b> the Administrator always keeps user, role, settings and audit permissions so the platform can never be locked out. It holds no approval authority by default.
              </>
            ) : (
              <>
                <b className="font-extrabold text-foreground">Tick what this role may do.</b> View is read access, Create / edit is maker rights, Approve is checker rights. A role should not hold both maker and approve rights over the same work.
              </>
            )}
          </p>
          <OsButton asChild className="h-[40px] rounded-[10px] px-4 text-[13.5px]">
            <Link href="/internal/admin/settings">
              <Lock /> System admin configuration
            </Link>
          </OsButton>
        </div>

        <SodWarnings rules={rules} permissions={current} saved={role.permissions} />

        <PermissionMatrix capabilities={capabilities} permissions={current} saved={role.permissions} locked={lockedHere} onToggle={toggle} />

        {unknownHeld.length > 0 && (
          <p className="border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] text-[#6d7a8f]">
            Also holds permissions that are not in the matrix (kept as they are): <span className="font-mono">{unknownHeld.join(', ')}</span>
          </p>
        )}

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-b-[14px] border-t border-[#e3e9f1] bg-white px-[22px] py-3 shadow-[0_-8px_14px_-12px_rgba(16,32,64,0.25)]">
          <p className="text-[13.5px] text-[#4a5568]" aria-live="polite">
            {dirty ? (
              <>
                <b className="num font-extrabold text-foreground">
                  {added.length + removed.length} unsaved change{added.length + removed.length === 1 ? '' : 's'}
                </b>
                : {added.length} to grant, {removed.length} to remove.
              </>
            ) : (
              <>
                Saved. {role.userCount > 0 ? `Edits apply to the ${role.userCount} user${role.userCount === 1 ? '' : 's'} with this role` : 'Edits apply'} on their next request and are audited.
              </>
            )}
          </p>
          <div className="flex items-center gap-2">
            <OsButton disabled={!dirty || save.isPending} onClick={() => setDraft(null)}>
              Discard
            </OsButton>
            <OsButton tone="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate({ roleId: role.id, permissions: current })}>
              Save changes
            </OsButton>
          </div>
        </div>
      </OsCard>

      <RoleFormDialog
        mode="new"
        open={newRoleOpen}
        onOpenChange={onNewRoleOpenChange}
        roles={roles}
        onDone={(r) => {
          qc.setQueryData<RoleRow[]>(['admin-roles'], (cur) => (cur && !cur.some((x) => x.id === r.id) ? [...cur, r] : cur));
          setSelectedId(r.id);
        }}
      />
      <RoleFormDialog
        mode="clone"
        open={dialog === 'clone'}
        onOpenChange={(o) => !o && setDialog(null)}
        roles={roles}
        source={role}
        permissions={current}
        onDone={(r) => {
          qc.setQueryData<RoleRow[]>(['admin-roles'], (cur) => (cur && !cur.some((x) => x.id === r.id) ? [...cur, r] : cur));
          setSelectedId(r.id);
        }}
      />
      <RoleFormDialog mode="edit" open={dialog === 'edit'} onOpenChange={(o) => !o && setDialog(null)} roles={roles} source={role} onDone={() => undefined} />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        tone="destructive"
        title={`Delete the ${role.name} role?`}
        description="No user holds this custom role. The role and its permission list are removed; the deletion is recorded in the audit trail. This cannot be undone."
        confirmLabel="Delete role"
        loading={remove.isPending}
        onConfirm={() => remove.mutate(role.id)}
      />
      <ConfirmDialog
        open={pendingSwitch !== null}
        onOpenChange={(o) => !o && setPendingSwitch(null)}
        title="Discard unsaved changes?"
        description={`You changed the permissions of ${role.name} but have not saved them. Switching role discards those edits.`}
        confirmLabel="Discard and switch"
        onConfirm={() => {
          setDraft(null);
          if (pendingSwitch) setSelectedId(pendingSwitch);
          setPendingSwitch(null);
        }}
      />
    </div>
  );
}

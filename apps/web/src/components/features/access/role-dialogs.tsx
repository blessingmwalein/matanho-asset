'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { z } from 'zod';
import { createRoleSchema, roleKeyFromName } from '@nexus/shared';
import { api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { SelectField, TextField, TextareaField } from '@/components/form/fields';
import type { RoleRow } from './types';

const formSchema = z.object({
  name: createRoleSchema.shape.name,
  description: z.string().trim().max(300, 'Use at most 300 characters').optional(),
  startFrom: z.string().optional(),
});
type FormValues = z.infer<typeof formSchema>;

const BLANK = 'blank';

export type RoleDialogMode = 'new' | 'clone' | 'edit';

/**
 * One dialog for the three role forms. `new`: name, description and an optional role to start from. `clone`: a copy of
 * the role on screen (with `permissions`, which can include its unsaved edits). `edit`: rename / re-describe; the key
 * never changes. Server errors (duplicate name, reserved key) are shown under the name field.
 */
export function RoleFormDialog({
  mode,
  open,
  onOpenChange,
  roles,
  source,
  permissions,
  onDone,
}: {
  mode: RoleDialogMode;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** every staff role, for the "Start from" list */
  roles: RoleRow[];
  /** the role being cloned or edited */
  source?: RoleRow;
  /** clone only: the permissions to start with (what the matrix shows) */
  permissions?: string[];
  onDone: (role: RoleRow) => void;
}) {
  const qc = useQueryClient();
  const idem = useIdempotencyKey();
  // primitives, not the `source` object: a background refetch of the role list must not reset what the user is typing
  const sourceName = source?.name ?? '';
  const sourceDescription = source?.description ?? '';
  const defaults = React.useMemo<FormValues>(
    () => ({ name: mode === 'clone' ? `Copy of ${sourceName}`.slice(0, 60) : mode === 'edit' ? sourceName : '', description: mode === 'new' ? '' : sourceDescription, startFrom: BLANK }),
    [mode, sourceName, sourceDescription],
  );
  const form = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: defaults });
  React.useEffect(() => {
    if (open) form.reset(defaults);
  }, [open, defaults, form]);
  const name = form.watch('name');
  const key = roleKeyFromName(name ?? '');

  const save = useMutation({
    mutationFn: async (v: FormValues) => {
      const description = v.description?.trim() || undefined;
      if (mode === 'edit') {
        const r = await api<{ role: RoleRow }>(`/admin/roles/${source!.id}`, { method: 'PATCH', body: { name: v.name, description: description ?? '' } });
        return r.role;
      }
      const body =
        mode === 'clone'
          ? { name: v.name, description, permissions: permissions ?? source?.permissions, cloneFromId: source?.id }
          : { name: v.name, description, ...(v.startFrom && v.startFrom !== BLANK ? { cloneFromId: v.startFrom } : {}) };
      return api<RoleRow>('/admin/roles', { method: 'POST', body, idempotencyKey: idem.get() });
    },
    onSuccess: (role) => {
      idem.reset();
      toast.success(mode === 'edit' ? 'Role updated' : 'Role created', { description: mode === 'edit' ? 'The change is recorded in the audit trail.' : `${role.name} is ready. Tick its permissions and save, then assign it to users. Recorded in the audit trail.` });
      void qc.invalidateQueries({ queryKey: ['admin-roles'] });
      void qc.invalidateQueries({ queryKey: ['insights', 'access'] });
      onOpenChange(false);
      onDone(role);
    },
    onError: (e) => {
      idem.reset();
      if (!applyFieldErrors(e, form.setError)) {
        const message = (e as Error).message || 'Could not save the role';
        // duplicate / reserved name: show it under the field it belongs to
        if ((e as { status?: number }).status === 409) form.setError('name', { message });
        else toast.error(message);
      }
    },
  });

  const title = mode === 'new' ? 'New role' : mode === 'clone' ? 'Clone role' : 'Role details';
  const description =
    mode === 'new'
      ? 'Custom roles are for Matanho staff. Start blank or copy an existing role, then adjust the permissions in the matrix.'
      : mode === 'clone'
        ? `Starts with the permissions currently shown for ${source?.name ?? 'this role'}${permissions && source && !sameList(permissions, source.permissions) ? ', including your unsaved edits' : ''}.`
        : 'Rename the role or change its description. The role key cannot change.';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description} size="md">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-3.5">
            <TextField<FormValues> name="name" label="Role name" required autoFocus placeholder="e.g. Head of Risk" help={mode === 'edit' ? `Key: ${source?.key}` : key ? `Key: ${key}` : 'The key is generated from the name.'} />
            <TextareaField<FormValues> name="description" label="Description" optional rows={3} placeholder="What this role is for" />
            {mode === 'new' && (
              <SelectField<FormValues>
                name="startFrom"
                label="Start from"
                help="Copies that role's permissions once; the two roles are independent afterwards."
                options={[{ value: BLANK, label: 'Blank (no permissions)' }, ...roles.map((r) => ({ value: r.id, label: `Copy of ${r.name}` }))]}
              />
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={save.isPending}>
                {mode === 'edit' ? 'Save details' : mode === 'clone' ? 'Create copy' : 'Create role'}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((p) => b.includes(p));

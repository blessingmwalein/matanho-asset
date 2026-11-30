'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { z } from 'zod';
import { createUserSchema } from '@nexus/shared';
import { api, applyFieldErrors } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/form/fields';

interface Org { id: string; name: string; type: string }
interface RoleRow { id: string; key: string; name: string; orgType: string; isSystem: boolean }

type CreateForm = z.infer<typeof createUserSchema>;

export function CreateUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const orgs = useQuery({ queryKey: ['admin-orgs'], queryFn: () => api<Org[]>('/admin/organisations'), enabled: open });
  const roles = useQuery({ queryKey: ['admin-roles'], queryFn: () => api<RoleRow[]>('/admin/roles'), enabled: open });
  const form = useForm<CreateForm>({ resolver: zodResolver(createUserSchema), defaultValues: { email: '', name: '', organisationId: '', roleKey: undefined, password: '' } });
  const orgId = form.watch('organisationId');
  const orgType = orgs.data?.find((o) => o.id === orgId)?.type;
  // system and custom roles of the organisation's type (custom roles are staff-only, so they appear for Matanho staff)
  const roleOptions = (roles.data ?? []).filter((r) => !orgType || r.orgType === orgType).map((r) => ({ value: r.key, label: r.isSystem ? r.name : `${r.name} (custom)` }));

  const create = useMutation({
    mutationFn: (v: CreateForm) => api('/admin/users', { method: 'POST', body: v }),
    onSuccess: () => { toast.success('User created'); void qc.invalidateQueries({ queryKey: ['admin-users'] }); form.reset(); onOpenChange(false); },
    onError: (e) => { if (!applyFieldErrors(e, form.setError)) toast.error((e as Error).message); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Create user" description="Choose the organisation first; the available roles follow its type." size="md">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit((v) => create.mutate(v))} className="grid gap-3.5">
            <TextField<CreateForm> name="name" label="Full name" required />
            <TextField<CreateForm> name="email" label="Email" type="email" required />
            <SelectField<CreateForm> name="organisationId" label="Organisation" required options={(orgs.data ?? []).map((o) => ({ value: o.id, label: o.name }))} />
            <SelectField<CreateForm> name="roleKey" label="Role" required options={roleOptions} placeholder={orgId ? 'Select role' : 'Choose an organisation first'} />
            <TextField<CreateForm> name="password" label="Temporary password" type="password" required help="At least 10 characters. Share it securely; the user can be reset at any time." />
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={create.isPending}>Create user</Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

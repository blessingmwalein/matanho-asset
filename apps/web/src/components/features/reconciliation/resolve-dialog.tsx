'use client';

import * as React from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { resolveExceptionSchema } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { EXCEPTION_LABELS, type ReconException } from './types';

const ALL = '__all__';

/**
 * Resolution dialog: a note of at least 10 characters is mandatory and is stored with the user's name and the time.
 * Source values and internal data are never edited. With several open exceptions the user picks one, or applies the
 * same note to every open exception of the item.
 */
export function ResolveDialog({ exceptions, open, onClose, onDone }: { exceptions: ReconException[]; open: boolean; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = React.useState('');
  const [target, setTarget] = React.useState<string>(ALL);
  const [error, setError] = React.useState<string | null>(null);

  const firstId = exceptions[0]?.id;
  React.useEffect(() => {
    if (!open) return;
    setNote('');
    setError(null);
    setTarget(exceptions.length > 1 ? ALL : (firstId ?? ALL));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, firstId, exceptions.length]);

  const targets = target === ALL ? exceptions : exceptions.filter((x) => x.id === target);

  const resolve = useMutation({
    mutationFn: async () => {
      for (const x of targets) await api(`/reconciliation/exceptions/${x.id}/resolve`, { method: 'POST', body: { note: note.trim() } });
      return targets.length;
    },
    onSuccess: (n) => {
      toast.success(n > 1 ? `${n} exceptions resolved` : 'Exception resolved', { description: 'Your decision, name and the time have been recorded.' });
      onDone();
      onClose();
    },
    onError: (e) => {
      setError(e instanceof ApiError ? (e.errors?.note ?? e.message) : 'Could not record the resolution');
      onDone(); // a partial batch may already have been saved
    },
  });

  const submit = () => {
    const parsed = resolveExceptionSchema.safeParse({ note });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Add a resolution note');
      return;
    }
    setError(null);
    resolve.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {open && (
        <DialogContent title="Submit resolution" description="Record why this difference is accepted or explained. Source values are preserved: internal records and the counterparty's submitted values stay unchanged.">
          {exceptions.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">There are no open exceptions on this item.</p>
          ) : (
            <>
              {exceptions.length > 1 ? (
                <div className="mb-3">
                  <label htmlFor="resolution-target" className="mb-1.5 block text-[11.5px] font-semibold text-ink-2">
                    Resolve
                  </label>
                  <select id="resolution-target" value={target} onChange={(e) => setTarget(e.target.value)} className="h-10 w-full rounded-[10px] border border-input bg-white px-3 text-[13.5px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12">
                    <option value={ALL}>All open exceptions ({exceptions.length}) with the same note</option>
                    {exceptions.map((x) => (
                      <option key={x.id} value={x.id}>
                        {EXCEPTION_LABELS[x.type]}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <ul className="grid gap-2">
                {targets.map((x) => (
                  <li key={x.id} className="rounded-[10px] border border-border bg-surface-2 px-3 py-2.5 text-[12.5px]">
                    <div className="font-semibold">{EXCEPTION_LABELS[x.type]}</div>
                    <div className="mt-0.5 text-muted-foreground">{x.description}</div>
                  </li>
                ))}
              </ul>
              <label htmlFor="resolution-note" className="mb-1.5 mt-4 block text-[11.5px] font-semibold text-ink-2">
                Resolution note <span className="text-danger">*</span>
              </label>
              <Textarea id="resolution-note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={!!error} placeholder="e.g. Confirmed with the custodian by phone: partial fill; the balance settles tomorrow." />
              <div className="mt-1 flex items-center justify-between text-[11px]">
                {error ? (
                  <span role="alert" className="font-medium text-danger">
                    {error}
                  </span>
                ) : (
                  <span className="text-muted-foreground">At least 10 characters. This is stored with your name and the time.</span>
                )}
                <span className="num text-ink-3">{note.trim().length}</span>
              </div>
            </>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={resolve.isPending} disabled={exceptions.length === 0} onClick={submit}>
              Record resolution
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

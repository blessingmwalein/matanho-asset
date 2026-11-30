'use client';

import * as React from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RECON_RESOLUTION_CODES, RECON_RESOLUTION_LABELS, proposeResolutionSchema, resolveExceptionSchema, type ReconResolutionCode } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { EXCEPTION_LABELS, type ReconException } from './types';

const ALL = '__all__';
const selectCls = 'h-10 w-full rounded-[10px] border border-input bg-white px-3 text-[13.5px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12';

/**
 * Resolution dialog. A note of at least 10 characters is mandatory and is stored with the user's name and the time.
 * Source values and internal data are never edited.
 *
 * Cash and holdings breaks (`requiresChecker`) are NOT closed here: this dialog only PROPOSES a resolution (a code, the note and, where one
 * exists, the posted evidence reference). The break stays open until a different user confirms it. Other exceptions keep the single-step note.
 * With several open exceptions the user picks one, or applies the same note to every open exception of the item.
 */
export function ResolveDialog({ exceptions, open, onClose, onDone }: { exceptions: ReconException[]; open: boolean; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = React.useState('');
  const [code, setCode] = React.useState<ReconResolutionCode>('INTERNAL_ADJUSTMENT_BOOKED');
  const [evidenceRef, setEvidenceRef] = React.useState('');
  const [target, setTarget] = React.useState<string>(ALL);
  const [error, setError] = React.useState<string | null>(null);

  const firstId = exceptions[0]?.id;
  React.useEffect(() => {
    if (!open) return;
    setNote('');
    setCode('INTERNAL_ADJUSTMENT_BOOKED');
    setEvidenceRef('');
    setError(null);
    setTarget(exceptions.length > 1 ? ALL : (firstId ?? ALL));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, firstId, exceptions.length]);

  const targets = target === ALL ? exceptions : exceptions.filter((x) => x.id === target);
  const proposing = targets.filter((x) => x.requiresChecker);
  const needsChecker = proposing.length > 0;

  const resolve = useMutation({
    mutationFn: async () => {
      let proposed = 0;
      let resolved = 0;
      for (const x of targets) {
        if (x.requiresChecker) {
          await api(`/reconciliation/exceptions/${x.id}/propose-resolution`, { method: 'POST', body: { code, note: note.trim(), ...(evidenceRef.trim() ? { evidenceRef: evidenceRef.trim() } : {}) } });
          proposed += 1;
        } else {
          await api(`/reconciliation/exceptions/${x.id}/resolve`, { method: 'POST', body: { note: note.trim() } });
          resolved += 1;
        }
      }
      return { proposed, resolved };
    },
    onSuccess: ({ proposed, resolved }) => {
      if (proposed) toast.success(proposed > 1 ? `${proposed} resolutions proposed` : 'Resolution proposed', { description: 'It stays open until a different person with the resolve permission confirms it.' });
      if (resolved) toast.success(resolved > 1 ? `${resolved} exceptions resolved` : 'Exception resolved', { description: 'Your decision, name and the time have been recorded.' });
      onDone();
      onClose();
    },
    onError: (e) => {
      setError(e instanceof ApiError ? (e.errors?.note ?? e.errors?.evidenceRef ?? e.message) : 'Could not record the resolution');
      onDone(); // a partial batch may already have been saved
    },
  });

  const submit = () => {
    const parsed = needsChecker ? proposeResolutionSchema.safeParse({ code, note, evidenceRef: evidenceRef.trim() || undefined }) : resolveExceptionSchema.safeParse({ note });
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
        <DialogContent
          title={needsChecker ? 'Propose resolution' : 'Submit resolution'}
          description={
            needsChecker
              ? 'A cash or holdings break is closed in two steps. You propose how it was resolved; a different person with the resolve permission confirms it. Source values are preserved.'
              : "Record why this difference is accepted or explained. Source values are preserved: internal records and the counterparty's submitted values stay unchanged."
          }
        >
          {exceptions.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">There are no open exceptions on this item without a proposal already waiting.</p>
          ) : (
            <>
              {exceptions.length > 1 ? (
                <div className="mb-3">
                  <label htmlFor="resolution-target" className="mb-1.5 block text-[11.5px] font-semibold text-ink-2">
                    Resolve
                  </label>
                  <select id="resolution-target" value={target} onChange={(e) => setTarget(e.target.value)} className={selectCls}>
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
                    <div className="font-semibold">
                      {EXCEPTION_LABELS[x.type]}
                      {x.requiresChecker ? <span className="ml-2 text-[11px] font-bold text-[#8c5a0b]">Needs an independent checker</span> : null}
                    </div>
                    <div className="mt-0.5 text-muted-foreground">{x.description}</div>
                  </li>
                ))}
              </ul>
              {needsChecker && (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="resolution-code" className="mb-1.5 block text-[11.5px] font-semibold text-ink-2">
                      How was it resolved? <span className="text-danger">*</span>
                    </label>
                    <select id="resolution-code" value={code} onChange={(e) => setCode(e.target.value as ReconResolutionCode)} className={selectCls}>
                      {RECON_RESOLUTION_CODES.map((c) => (
                        <option key={c} value={c}>
                          {RECON_RESOLUTION_LABELS[c]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="resolution-evidence" className="mb-1.5 block text-[11.5px] font-semibold text-ink-2">
                      Posted evidence reference {code === 'INTERNAL_ADJUSTMENT_BOOKED' ? <span className="text-danger">*</span> : <span className="text-[10.5px] font-normal text-ink-3">when one exists</span>}
                    </label>
                    <Input id="resolution-evidence" value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} placeholder="e.g. TXN-000123 or the journal reference" />
                  </div>
                </div>
              )}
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
              {needsChecker ? 'Propose resolution' : 'Record resolution'}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

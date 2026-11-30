'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Label, Textarea } from '@/components/ui/input';
import { invalidateCash } from './cash-model';
import { Notice, ServerError } from './cash-ui';

export interface ReasonAction {
  title: string;
  description: string;
  label: string;
  placeholder?: string;
  confirmLabel: string;
  tone?: 'primary' | 'destructive';
  /** minimum characters (the same limits as the shared zod schemas); 0 = the note is optional */
  minLength: number;
  /** POST path under /cash, e.g. `journals/<id>/reject` */
  path: string;
  /** body field the API reads the text from */
  bodyKey: 'note' | 'reason';
  successMessage: string;
  /** a posting changes the book cash: refresh the portfolio views too */
  booked?: boolean;
  /** shown above the field (e.g. the maker-checker rule) */
  notice?: React.ReactNode;
}

/**
 * One dialog for every "act with a reason" mutation of the cash module (reject / reverse / release / cancel / approve with note).
 * Uses an idempotency key per submission, refreshes the cash queries, and shows the server message and field errors.
 */
export function ReasonDialog({ open, onOpenChange, action, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; action: ReasonAction | null; onDone?: () => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [text, setText] = React.useState('');
  const [touched, setTouched] = React.useState(false);
  React.useEffect(() => {
    if (open) {
      setText('');
      setTouched(false);
      key.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, action?.path]);

  const mutation = useMutation({
    mutationFn: () => api(`/cash/${action!.path}`, { method: 'POST', idempotencyKey: key.get(), body: text.trim() ? { [action!.bodyKey]: text.trim() } : {} }),
    onSuccess: () => {
      toast.success(action!.successMessage);
      key.reset();
      invalidateCash(qc, { booked: action!.booked });
      onOpenChange(false);
      onDone?.();
    },
    onError: (e) => {
      if (!(e instanceof ApiError)) toast.error('Something went wrong. Please try again.');
    },
  });

  if (!action) return null;
  const tooShort = action.minLength > 0 && text.trim().length < action.minLength;
  const fieldError = mutation.error instanceof ApiError ? mutation.error.errors?.[action.bodyKey] : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={action.title} description={action.description} size="md">
        <form
          noValidate
          className="grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!tooShort) mutation.mutate();
          }}
        >
          {action.notice && <Notice tone="blue">{action.notice}</Notice>}
          <div className="grid gap-1.5">
            <Label htmlFor="cash-reason">
              {action.label} {action.minLength > 0 ? <span className="text-danger">*</span> : <span className="text-[10.5px] font-normal text-ink-3">optional</span>}
            </Label>
            <Textarea id="cash-reason" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={action.placeholder} aria-invalid={(touched && tooShort) || !!fieldError} />
            {touched && tooShort && (
              <p role="alert" className="text-[11px] font-medium text-danger">
                Enter at least {action.minLength} characters.
              </p>
            )}
            {fieldError && (
              <p role="alert" className="text-[11px] font-medium text-danger">
                {fieldError}
              </p>
            )}
          </div>
          {mutation.error instanceof ApiError && <ServerError error={mutation.error} />}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={action.tone === 'destructive' ? 'destructive' : 'primary'} loading={mutation.isPending}>
              {action.confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

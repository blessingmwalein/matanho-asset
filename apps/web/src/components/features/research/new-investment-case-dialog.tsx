'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import type { IssuerWorkspace } from './types';

const PROPOSED_ACTIONS = [
  'Initiate coverage',
  'Increase position',
  'Reduce position',
  'Exit position',
  'Review / maintain',
  'Rebalance',
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  issuer: IssuerWorkspace | null;
  onCreated: () => void;
}

export function NewInvestmentCaseDialog({ open, onOpenChange, issuer, onCreated }: Props) {
  const qc = useQueryClient();
  const [reason, setReason] = React.useState('');
  const [action, setAction] = React.useState(PROPOSED_ACTIONS[0]!);

  // Reset fields whenever the dialog opens
  React.useEffect(() => {
    if (open) { setReason(''); setAction(PROPOSED_ACTIONS[0]!); }
  }, [open]);

  const create = useMutation({
    mutationFn: () =>
      issuer
        ? api(`/research/issuers/${issuer.id}/investment-case`, {
            method: 'PUT',
            body: { thesis: reason.trim() || `New case: ${action}` },
          })
        : Promise.reject(new Error('No issuer selected')),
    onSuccess: () => {
      toast.success('New draft investment case created');
      void qc.invalidateQueries({ queryKey: ['research'] });
      onOpenChange(false);
      onCreated();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not create the investment case'),
  });

  if (!open) return null;

  const currentCaseRef = issuer?.icCase?.ref ?? 'NX-IC-0235';
  const currentStatus  = issuer?.icCase?.status ?? 'Approved';

  return (
    /* Backdrop */
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={() => onOpenChange(false)}
    >
      {/* Dialog card — matches screenshot width/padding exactly */}
      <div
        className="relative w-full max-w-[480px] rounded-[20px] border border-[#e3e9f4] bg-white shadow-[0_20px_80px_rgba(10,20,60,0.22)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-case-title"
      >
        {/* ── Header ── */}
        <div className="px-7 pt-7 pb-5">
          {/* Close button */}
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close"
            className="absolute right-5 top-5 flex size-8 items-center justify-center rounded-full text-[#8a98aa] transition-colors hover:bg-[#f4f6fa]"
          >
            <X className="size-[18px]" />
          </button>

          <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.1em] text-[#8a98aa]">NEW INVESTMENT CASE</p>
          <h2 id="new-case-title" className="text-[22px] font-extrabold leading-tight tracking-[-0.02em]">
            Create or amend investment case
          </h2>
        </div>

        {/* ── Body ── */}
        <div className="border-t border-[#eceff4] px-7 py-6 space-y-5">
          {/* Description */}
          <p className="text-[14px] leading-relaxed text-[#4a5568]">
            Create a controlled case for{' '}
            <strong className="font-extrabold text-[#1a2744]">
              {issuer?.name ?? 'the selected security'}
            </strong>
            . Existing cases remain linked to their research, evidence and model versions.
          </p>

          {/* Info row: current case + lifecycle state */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-[12px] border border-[#e3e9f4] bg-[#f7f9fc] px-4 py-3.5">
              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">Current case</p>
              <p className="num mt-1.5 text-[15px] font-extrabold text-[#1a2744]">{currentCaseRef}</p>
            </div>
            <div className="rounded-[12px] border border-[#e3e9f4] bg-[#f7f9fc] px-4 py-3.5">
              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">Lifecycle state</p>
              <p className="mt-1.5 text-[15px] font-extrabold text-[#1a2744]">{currentStatus}</p>
            </div>
          </div>

          {/* Reason for research */}
          <div>
            <label htmlFor="nc-reason" className="mb-2 block text-[13.5px] font-semibold text-[#1a2744]">
              Reason for research
            </label>
            <input
              id="nc-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="E.g. earnings update, new coverage, rebalance"
              className="h-[48px] w-full rounded-[12px] border border-[#dde4ed] bg-white px-4 text-[14px] outline-none transition-shadow placeholder:text-[#9ba8bb] focus-visible:border-[#2052dc] focus-visible:ring-[3px] focus-visible:ring-[#2052dc]/12"
            />
          </div>

          {/* Proposed action */}
          <div>
            <label htmlFor="nc-action" className="mb-2 block text-[13.5px] font-semibold text-[#1a2744]">
              Proposed action
            </label>
            <div className="relative">
              <select
                id="nc-action"
                value={action}
                onChange={(e) => setAction(e.target.value)}
                className="h-[48px] w-full appearance-none rounded-[12px] border border-[#dde4ed] bg-white px-4 pr-10 text-[14px] outline-none transition-shadow focus-visible:border-[#2052dc] focus-visible:ring-[3px] focus-visible:ring-[#2052dc]/12"
              >
                {PROPOSED_ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              {/* Chevron icon */}
              <svg
                className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[#8a98aa]"
                width="16" height="16" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </div>
          </div>
        </div>

        {/* ── Footer ── */}
        <div className="flex items-center justify-end gap-3 border-t border-[#eceff4] px-7 py-5">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="inline-flex h-[44px] items-center rounded-[12px] border border-[#dde4ed] bg-white px-6 text-[14px] font-bold text-[#374151] transition-colors hover:bg-[#f4f6fa]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => create.mutate()}
            className="inline-flex h-[44px] items-center rounded-[12px] bg-[#1d3fce] px-6 text-[14px] font-bold text-white transition-colors hover:bg-[#1a38ba] disabled:opacity-60"
          >
            {create.isPending ? 'Creating…' : 'Create new draft'}
          </button>
        </div>
      </div>
    </div>
  );
}

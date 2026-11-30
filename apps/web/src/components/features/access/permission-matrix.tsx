'use client';

import * as React from 'react';
import { Check, Lock, ShieldCheck, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { StatusChip } from '@/components/os/os-ui';
import type { AccessCapability, CapabilityAction, SodRule } from './types';

const COLUMNS: Array<{ action: CapabilityAction; title: string; hint: string }> = [
  { action: 'view', title: 'View', hint: 'Read access' },
  { action: 'edit', title: 'Create / edit', hint: 'Maker rights' },
  { action: 'approve', title: 'Approve', hint: 'Checker rights' },
  { action: 'other', title: 'Other', hint: 'Fits none of the three' },
];

export const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((p) => b.includes(p));

/** One permission as a labelled checkbox. The permission code is the real string the API checks. */
function PermToggle({ cap, on, changed, locked, readOnly, onToggle }: { cap: AccessCapability; on: boolean; changed: boolean; locked: boolean; readOnly?: boolean; onToggle: () => void }) {
  const disabled = locked || readOnly;
  const approve = cap.action === 'approve';
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={`${cap.label} (${cap.code})${locked ? ', locked' : ''}`}
      disabled={disabled}
      title={locked ? `${cap.code}: the Administrator role always keeps this permission so the platform cannot be locked out` : cap.code}
      onClick={onToggle}
      className={cn(
        'group flex w-full items-start gap-2 rounded-[8px] px-1.5 py-1.5 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-primary/25',
        disabled ? 'cursor-not-allowed' : 'hover:bg-[#f4f7fc]',
      )}
    >
      <span
        className={cn(
          'mt-px grid size-[20px] shrink-0 place-items-center rounded-[6px] border transition-colors',
          on ? (approve ? 'border-[#cfc5f7] bg-[#f1edff] text-[#5b3fd6]' : 'border-[#a9bff5] bg-[#eaf0ff] text-[#2358ee]') : 'border-[#d5deea] bg-white group-hover:border-[#9fb4e8]',
          changed && 'ring-2 ring-[#f0cf84]',
          disabled && 'opacity-60',
        )}
      >
        {on && <Check className="size-3.5" strokeWidth={2.75} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[13.5px] leading-snug', on ? 'font-bold text-foreground' : 'font-semibold text-[#4a5568]')}>
          {cap.label}
          {locked && <Lock className="ml-1.5 inline size-3 align-[-1px] text-[#8794a8]" aria-hidden />}
        </span>
        <span className="block break-all font-mono text-[11px] text-[#8794a8]">{cap.code}</span>
      </span>
    </button>
  );
}

/**
 * The simple permission matrix for ONE role: a row per module, a column per action (View, Create / edit, Approve, Other).
 * Every checkbox is one real permission string; nothing here is stored until the parent saves the draft.
 */
export function PermissionMatrix({
  capabilities,
  permissions,
  saved,
  locked,
  readOnly,
  onToggle,
}: {
  capabilities: AccessCapability[];
  /** the draft (what the checkboxes show) */
  permissions: string[];
  /** what is stored, to mark unsaved cells */
  saved: string[];
  /** permissions that cannot be removed from this role */
  locked: string[];
  readOnly?: boolean;
  onToggle: (code: string) => void;
}) {
  const modules = React.useMemo(() => {
    const map = new Map<string, Record<CapabilityAction, AccessCapability[]>>();
    for (const c of capabilities) {
      const row = map.get(c.module) ?? { view: [], edit: [], approve: [], other: [] };
      row[c.action].push(c);
      map.set(c.module, row);
    }
    return Array.from(map, ([module, cells]) => ({ module, cells }));
  }, [capabilities]);
  const held = new Set(permissions);
  const stored = new Set(saved);

  return (
    <div className="nx-scroll overflow-x-auto">
      <table className="w-full min-w-[900px] border-collapse text-[14px]">
        <thead>
          <tr className="border-b border-[#e3e9f1] bg-[#f9fbfd] text-left">
            <th scope="col" className="h-[50px] w-[150px] px-[22px] text-[13px] font-bold text-[#111827]">
              Module
            </th>
            {COLUMNS.map((c) => (
              <th key={c.action} scope="col" className="h-[50px] px-3 text-[13px] font-bold text-[#111827]">
                {c.title}
                <div className="text-[11px] font-semibold text-[#8794a8]">{c.hint}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {modules.map(({ module, cells }) => (
            <tr key={module} className="border-b border-[#eceff2] align-top last:border-b-0">
              <th scope="row" className="px-[22px] py-3 text-left text-[14px] font-extrabold text-foreground">
                {module}
              </th>
              {COLUMNS.map((col) => (
                <td key={col.action} className="px-2 py-2">
                  {cells[col.action].length === 0 ? (
                    <span className="block px-1.5 py-1.5 text-[13px] text-[#c0c9d6]" aria-hidden>
                      -
                    </span>
                  ) : (
                    cells[col.action].map((cap) => (
                      <PermToggle key={cap.code} cap={cap} on={held.has(cap.code)} changed={held.has(cap.code) !== stored.has(cap.code)} locked={locked.includes(cap.code)} readOnly={readOnly} onToggle={() => onToggle(cap.code)} />
                    ))
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface SodHit {
  rule: SodRule;
  /** the permissions that make the role trip the rule */
  held: string[];
}

/** Which rules a permission set trips (every group needs at least one held permission), the same test the API scan runs. */
export function evaluateSod(rules: SodRule[], permissions: string[]): SodHit[] {
  const has = new Set(permissions);
  const hits: SodHit[] = [];
  for (const rule of rules) {
    const heldByGroup = rule.groups.map((g) => g.filter((p) => has.has(p)));
    if (heldByGroup.every((h) => h.length > 0)) hits.push({ rule, held: heldByGroup.flat() });
  }
  return hits.sort((a, b) => (a.rule.severity === b.rule.severity ? 0 : a.rule.severity === 'blocking' ? -1 : 1));
}

/**
 * Live warning for the unsaved selection: lists every segregation-of-duties rule the role would trip, and marks the ones
 * this edit introduces. The server-side scan (right-hand panel) runs again as soon as the change is saved.
 */
export function SodWarnings({ rules, permissions, saved }: { rules: SodRule[]; permissions: string[]; saved: string[] }) {
  const hits = React.useMemo(() => evaluateSod(rules, permissions), [rules, permissions]);
  const before = React.useMemo(() => new Set(evaluateSod(rules, saved).map((h) => h.rule.id)), [rules, saved]);
  if (rules.length === 0) return null;

  if (hits.length === 0) {
    return (
      <div className="flex items-center gap-2.5 border-b border-[#eceff4] bg-[#f7fcfa] px-[22px] py-3 text-[13.5px] text-[#087a61]">
        <ShieldCheck className="size-4 shrink-0" />
        <span className="font-semibold">No segregation-of-duties conflict in this selection: the role holds no maker and approve rights over the same work.</span>
      </div>
    );
  }
  const blocking = hits.some((h) => h.rule.severity === 'blocking');
  return (
    <div className={cn('border-b px-[22px] py-3.5', blocking ? 'border-[#f2b8c2] bg-[#fff6f7]' : 'border-[#ecd49a] bg-[#fffaf0]')} role="status">
      <div className={cn('flex items-center gap-2 text-[14px] font-extrabold', blocking ? 'text-[#b32b43]' : 'text-[#8c5a0b]')}>
        <TriangleAlert className="size-4 shrink-0" />
        {hits.length === 1 ? 'This role would hold conflicting rights' : `This role would hold ${hits.length} conflicting combinations of rights`}
      </div>
      <ul className="mt-2 grid gap-2">
        {hits.map(({ rule, held }) => (
          <li key={rule.id} className="rounded-[10px] border border-white/70 bg-white/70 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13.5px] font-extrabold text-foreground">{rule.title}</span>
              <StatusChip tone={rule.severity === 'blocking' ? 'red' : 'amber'} className="h-[22px] text-[11px]">
                {rule.severity === 'blocking' ? 'Blocking' : 'Controlled'}
              </StatusChip>
              {!before.has(rule.id) && (
                <StatusChip tone="blue" className="h-[22px] text-[11px]">
                  New with this edit
                </StatusChip>
              )}
            </div>
            <p className="mt-1 text-[13px] leading-snug text-[#4a5568]">{rule.description}</p>
            <p className="mt-1 break-words font-mono text-[11.5px] text-[#6d7a8f]">{held.join(' + ')}</p>
            {rule.mitigation && <p className="mt-1 text-[12.5px] font-semibold leading-snug text-[#8c5a0b]">{rule.mitigation}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

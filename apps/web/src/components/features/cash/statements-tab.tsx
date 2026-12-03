'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, CircleCheck, FileUp } from 'lucide-react';
import { formatDate, type CashAccountView, type CashPosition, type StatementImportView, type StatementLineMatch, type StatementLineView } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { ExportMenu } from '@/components/os/export-menu';
import { OsButton, OsCard, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { CASH_KEYS, catDateTime, codeAmount, fromCents, invalidateCash, money, rowsOf, signedMoney, toCents } from './cash-model';
import { DotTitle, Hint, Notice, SimpleTable, TableBox, Td } from './cash-ui';
import { MatchDialog } from './statement-dialogs';

const MATCH_TONE: Record<StatementLineMatch, ChipTone> = { MATCHED: 'green', SUGGESTED: 'amber', UNMATCHED: 'red', IGNORED: 'grey' };
const MATCH_LABEL: Record<StatementLineMatch, string> = { MATCHED: 'Matched', SUGGESTED: 'Suggested', UNMATCHED: 'Unmatched', IGNORED: 'Ignored' };

export function MatchChip({ line }: { line: Pick<StatementLineView, 'matchStatus' | 'suggestionScore'> }) {
  return (
    <StatusChip tone={MATCH_TONE[line.matchStatus]} className="h-[24px] px-2 text-[11.5px] font-extrabold">
      {MATCH_LABEL[line.matchStatus]}
      {line.matchStatus === 'SUGGESTED' && line.suggestionScore !== null ? ` ${line.suggestionScore.toFixed(2)}` : ''}
    </StatusChip>
  );
}

/**
 * Statement Imports tab: the external bank / custodian statements imported for the account and how their lines were matched to posted journals.
 * An import never changes the ledger; it is evidence the ledger is compared with.
 */
export function StatementsTab({ account, canManage, onImport, openId, onOpen }: { account: CashAccountView; canManage: boolean; onImport: () => void; openId: string | null; onOpen: (id: string | null) => void }) {
  const res = useQuery({ queryKey: CASH_KEYS.statements(account.id), queryFn: () => api<unknown>(`/cash/accounts/${account.id}/statements`, { query: { pageSize: 100 } }) });
  const rows = rowsOf<StatementImportView>(res.data);
  const ccy = account.currency;

  return (
    <OsCard className="p-[18px]">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4">
        <div className="min-w-0">
          <DotTitle>Statement imports</DotTitle>
          <p className="mt-1.5 max-w-[760px] text-[13.5px] leading-snug text-[#5a677c]">External evidence: each imported statement is compared with the ledger. Lines are matched to posted journals by amount to the cent and value date within three days; you confirm or ignore each suggestion.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <ExportMenu dataset="cash-statements" compact params={{ accountId: account.id }} />
          <Hint text={canManage ? undefined : 'Needs the cash.manage permission'}>
            <OsButton disabled={!canManage} onClick={onImport}>
              <FileUp /> Import statement
            </OsButton>
          </Hint>
        </div>
      </div>
      <TableBox>
        {res.isLoading ? (
          <PanelSkeleton rows={4} />
        ) : res.error ? (
          <ErrorState message={(res.error as Error).message} onRetry={() => res.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No statement imported yet" description="Import the bank or custodian statement (CSV) to compare it with the ledger and match its lines to journals." />
        ) : (
          <SimpleTable minWidth={900} head={[{ label: 'Import' }, { label: 'File' }, { label: 'Statement date' }, { label: 'Opening', align: 'right' }, { label: 'Closing', align: 'right' }, { label: 'Lines', align: 'right' }, { label: 'Matched', align: 'right' }, { label: 'Unmatched', align: 'right' }, { label: 'Imported (CAT)' }]}>
            {rows.map((s) => (
              <tr key={s.id} tabIndex={0} onClick={() => onOpen(s.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(s.id)} className="cursor-pointer outline-none hover:bg-surface-2 focus-visible:bg-primary-soft">
                <Td className="num font-extrabold">{s.ref}</Td>
                <Td className="max-w-[220px] truncate">{s.fileName}</Td>
                <Td className="num whitespace-nowrap">{formatDate(s.asOf)}</Td>
                <Td align="right">{s.openingBalance !== null ? money(s.openingBalance, ccy) : '—'}</Td>
                <Td align="right">{s.closingBalance !== null ? money(s.closingBalance, ccy) : '—'}</Td>
                <Td align="right">{s.lineCount}</Td>
                <Td align="right" className="font-bold text-[#087a61]">
                  {s.matchedCount}
                </Td>
                <Td align="right" className={s.unmatchedCount > 0 ? 'font-bold text-[#b32b43]' : ''}>
                  {s.unmatchedCount}
                </Td>
                <Td className="whitespace-nowrap">
                  <div className="num">{catDateTime(s.createdAt)}</div>
                  <div className="text-[11.5px] text-[#6d7a8f]">{s.importedBy.name ?? '—'}</div>
                </Td>
              </tr>
            ))}
          </SimpleTable>
        )}
      </TableBox>
      <StatementSheet statementId={openId} account={account} canManage={canManage} onClose={() => onOpen(null)} />
    </OsCard>
  );
}

/** GET /cash/statements/:id: the import figures flattened with its lines and, when the statement carries a closing balance, the ledger balance and the difference computed by the API. */
interface StatementDetail {
  import?: StatementImportView;
  lines?: StatementLineView[];
  ledgerBalance?: string | null;
  difference?: string | null;
}

function LineActions({ line, statementId, canManage, onMatch }: { line: StatementLineView; statementId: string; canManage: boolean; onMatch: (l: StatementLineView) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const done = () => {
    key.reset();
    invalidateCash(qc);
    void qc.invalidateQueries({ queryKey: CASH_KEYS.statement(statementId) });
  };
  const confirm = useMutation({
    mutationFn: () => api(`/cash/statement-lines/${line.id}/match`, { method: 'POST', body: { journalId: line.matchedJournal!.id }, idempotencyKey: key.get() }),
    onSuccess: () => {
      toast.success('Suggestion confirmed');
      done();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not confirm the match'),
  });
  const ignore = useMutation({
    mutationFn: () => api(`/cash/statement-lines/${line.id}/ignore`, { method: 'POST', body: {}, idempotencyKey: key.get() }),
    onSuccess: () => {
      toast.success('Statement line ignored');
      done();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not ignore the line'),
  });
  const open = line.matchStatus === 'SUGGESTED' || line.matchStatus === 'UNMATCHED';
  if (!open) return null;
  const hint = canManage ? undefined : 'Needs the cash.manage permission';
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {line.matchStatus === 'SUGGESTED' && line.matchedJournal && (
        <Hint text={hint}>
          <Button size="sm" variant="primary" disabled={!canManage} loading={confirm.isPending} onClick={() => confirm.mutate()}>
            Confirm
          </Button>
        </Hint>
      )}
      {(line.matchStatus === 'UNMATCHED' || (line.matchStatus === 'SUGGESTED' && !line.matchedJournal)) && (
        <Hint text={hint}>
          <Button size="sm" variant="secondary" disabled={!canManage} onClick={() => onMatch(line)}>
            Match…
          </Button>
        </Hint>
      )}
      <Hint text={hint}>
        <Button size="sm" variant="tertiary" disabled={!canManage} loading={ignore.isPending} onClick={() => ignore.mutate()}>
          Ignore
        </Button>
      </Hint>
    </div>
  );
}

/** One import: its figures, the difference between the statement balance and the ledger, and every line with its match status. */
function StatementSheet({ statementId, account, canManage, onClose }: { statementId: string | null; account: CashAccountView; canManage: boolean; onClose: () => void }) {
  const res = useQuery({ queryKey: CASH_KEYS.statement(statementId ?? ''), queryFn: () => api<StatementDetail & StatementImportView>(`/cash/statements/${statementId}`), enabled: !!statementId });
  const imp: StatementImportView | undefined = res.data?.import ?? (res.data as StatementImportView | undefined);
  const lines: StatementLineView[] = res.data?.lines ?? [];
  const asOfDay = imp?.asOf?.slice(0, 10);
  // the API computes the difference; the position at the statement date is the fallback when it does not
  const serverDiff = res.data?.difference !== undefined;
  const pos = useQuery({ queryKey: CASH_KEYS.position(account.id, asOfDay), queryFn: () => api<CashPosition>(`/cash/accounts/${account.id}/position`, { query: { asOf: asOfDay } }), enabled: !!statementId && !!asOfDay && !!res.data && !serverDiff });
  const [matching, setMatching] = React.useState<StatementLineView | null>(null);
  const ccy = account.currency;

  const counts = lines.reduce<Record<StatementLineMatch, number>>((a, l) => ({ ...a, [l.matchStatus]: a[l.matchStatus] + 1 }), { MATCHED: 0, SUGGESTED: 0, UNMATCHED: 0, IGNORED: 0 });
  const closing = imp?.closingBalance ?? null;
  const ledgerBalance = serverDiff ? (res.data?.ledgerBalance ?? null) : (pos.data?.postedSettled ?? null);
  const diff = serverDiff ? (res.data?.difference ?? null) : closing !== null && pos.data ? fromCents(toCents(closing) - toCents(pos.data.postedSettled)) : null;

  return (
    <>
      <Sheet open={!!statementId} onOpenChange={(o) => !o && onClose()}>
        {statementId && (
          <SheetContent eyebrow={`Statement import · ${account.ref}`} title={imp?.ref ?? 'Statement'} description={imp ? `${imp.fileName} · statement date ${formatDate(imp.asOf)}` : undefined} width="xl">
            {res.isLoading ? (
              <PanelSkeleton rows={6} />
            ) : res.error || !imp ? (
              <ErrorState message={(res.error as Error | null)?.message ?? 'The statement could not be loaded.'} onRetry={() => res.refetch()} />
            ) : (
              <div className="space-y-4 px-5 py-4">
                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[12px] border border-[#e3e9f1] bg-[#e3e9f1] sm:grid-cols-4">
                  {[
                    ['Opening balance', imp.openingBalance !== null ? money(imp.openingBalance, ccy) : '—'],
                    ['Closing balance', closing !== null ? money(closing, ccy) : '—'],
                    ['Ledger cash at statement date', ledgerBalance !== null ? money(ledgerBalance, ccy) : pos.isLoading ? '…' : '—'],
                    ['Difference', diff !== null ? signedMoney(diff, ccy) : '—'],
                  ].map(([k, v]) => (
                    <div key={k} className="bg-white px-3.5 py-2.5">
                      <div className="text-[12.5px] text-[#4b5870]">{k}</div>
                      <div className="num mt-1 text-[14px] font-extrabold">{v}</div>
                    </div>
                  ))}
                </div>
                {closing === null ? (
                  <Notice tone="amber">This statement carried no closing balance, so it cannot be compared with the ledger. Lines can still be matched.</Notice>
                ) : diff !== null ? (
                  toCents(diff) === 0n ? (
                    <Notice tone="green" className="flex items-center gap-2">
                      <CircleCheck className="size-4 shrink-0" /> The statement closing balance equals the ledger posted cash at {formatDate(imp.asOf)}.
                    </Notice>
                  ) : (
                    <Notice tone="red" className="flex items-start gap-2">
                      <CircleAlert className="mt-0.5 size-4 shrink-0" />
                      <span>
                        The statement closing balance differs from the ledger posted cash at {formatDate(imp.asOf)} by {signedMoney(diff, ccy)}. Match or explain the unmatched lines below before relying on the ledger.
                      </span>
                    </Notice>
                  )
                ) : null}

                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <StatusChip tone="green">{counts.MATCHED} matched</StatusChip>
                  <StatusChip tone="amber">{counts.SUGGESTED} suggested</StatusChip>
                  <StatusChip tone="red">{counts.UNMATCHED} unmatched</StatusChip>
                  {counts.IGNORED > 0 && <StatusChip tone="grey">{counts.IGNORED} ignored</StatusChip>}
                </div>

                <TableBox>
                  {lines.length === 0 ? (
                    <EmptyState title="No lines" description="This import carried no statement lines." />
                  ) : (
                    <SimpleTable minWidth={720} head={[{ label: 'Date' }, { label: 'Description' }, { label: 'Amount', align: 'right' }, { label: 'Match' }, { label: '' }]}>
                      {lines.map((l) => (
                        <tr key={l.id}>
                          <Td className="num whitespace-nowrap">{formatDate(l.valueDate)}</Td>
                          <Td className="max-w-[240px] [overflow-wrap:anywhere]">
                            <div>{l.description}</div>
                            <div className="num text-[11.5px] text-[#6d7a8f]">{l.reference ?? 'No reference'}</div>
                          </Td>
                          <Td align="right" className={toCents(l.amount) < 0n ? 'font-bold text-[#b32b43]' : 'font-bold'}>
                            {codeAmount(l.amount, ccy, true)}
                          </Td>
                          <Td>
                            <MatchChip line={l} />
                            {l.matchedJournal && <div className="num mt-1 text-[11.5px] font-semibold text-[#4b5870]">{l.matchedJournal.ref}</div>}
                          </Td>
                          <Td align="right">
                            <LineActions line={l} statementId={statementId} canManage={canManage} onMatch={setMatching} />
                          </Td>
                        </tr>
                      ))}
                    </SimpleTable>
                  )}
                </TableBox>
              </div>
            )}
          </SheetContent>
        )}
      </Sheet>
      {statementId && <MatchDialog open={!!matching} onOpenChange={(o) => !o && setMatching(null)} account={account} line={matching} statementId={statementId} />}
    </>
  );
}


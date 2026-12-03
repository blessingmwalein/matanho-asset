import { z } from 'zod';
import { JOURNAL_SOURCE_LABELS, JOURNAL_STATUS_LABELS, P, WITHDRAWAL_STATUS_LABELS, titleCase } from '@nexus/shared';
import { ledgerQuerySchema, reservationListSchema, statementListSchema, withdrawalListSchema, type CashAccountListQuery } from '../../cash/cash.dto';
import type { ExportDataset, QueryOf } from '../export.types';
import type { ExportDeps } from './deps';
import { col, label, pagedSource, perKeySource, wide } from './source';

/** One cash account: the key of the per-account tabs. */
interface AccountKey {
  id: string;
  ref: string;
  currency: string;
}

const accountFilter = { accountId: z.string().optional() };
const RESERVATION_LABELS: Record<string, string> = { ACTIVE: 'Active', CONSUMED: 'Consumed', RELEASED: 'Released' };

/**
 * Cash & ledgers. The ledger, reservations and statement tabs belong to one account: with `accountId` the export is that account's tab,
 * without it every account's rows are exported (each row carries its account and currency; money is always in the account's own currency).
 *
 * LAYOUT HOOK (NX-016): the client's own cash report templates live in a Google Drive folder Claude cannot open
 * (https://drive.google.com/drive/folders/1pMpKVO7-cYentujADT5z5ihLd2juBrto). These are the generic exports. To apply a template, add a
 * `layout` function to the dataset below (reorder / rename the columns, add its header block); the registry and the writers do not change.
 */
export function cashDatasets(d: ExportDeps): ExportDataset<any>[] {
  const accountsFor = (accountId: string | undefined) => async (): Promise<AccountKey[]> => {
    if (accountId) {
      const a = await d.cashAccounts.detail(accountId); // 404 for an unknown account, before a byte is sent
      return [{ id: a.id, ref: a.ref, currency: a.currency }];
    }
    const out: AccountKey[] = [];
    for (let page = 1; ; page += 1) {
      const res = await d.cashAccounts.list({ page, pageSize: 200, order: 'asc' } as CashAccountListQuery);
      out.push(...res.data.map((a) => ({ id: a.id, ref: a.ref, currency: a.currency })));
      if (res.data.length < 200 || page * 200 >= res.meta.total) return out;
    }
  };

  const ledgerSchema = ledgerQuerySchema.extend(accountFilter);
  const ledger: ExportDataset<QueryOf<typeof ledgerSchema>> = {
    key: 'cash-ledger',
    title: 'Cash ledger',
    description: 'Journals of the immutable cash ledger: value date, source, status, debit, credit and net cash movement in the account currency.',
    permission: P.CASH_READ,
    query: ledgerSchema,
    columns: [
      col('account', 'Account', 'text', 13),
      col('journal', 'Journal', 'text', 17),
      col('valueDate', 'Value date', 'date', 12),
      wide('postedAt', 'Posted', 'datetime', 20),
      col('status', 'Status', 'text', 16),
      col('source', 'Source', 'text', 18),
      col('description', 'Description', 'text', 40),
      wide('sourceRef', 'Source ref', 'text', 18),
      col('debit', 'Debit', 'money', 16),
      col('credit', 'Credit', 'money', 16),
      col('net', 'Net cash', 'money', 16),
      col('currency', 'Currency', 'text', 9),
      col('maker', 'Maker', 'text', 18),
      col('checker', 'Checker', 'text', 18),
      wide('reconStatus', 'Bank match', 'text', 12),
      wide('evidenceRef', 'Evidence', 'text', 18),
      wide('reversalOf', 'Reverses', 'text', 17),
      wide('reversedBy', 'Reversed by', 'text', 17),
      wide('decisionNote', 'Decision note', 'text', 30),
    ],
    rows: (ctx, q) =>
      perKeySource({
        keys: accountsFor(q.accountId),
        fetch: (acc, page, pageSize) => d.ledger.ledger(ctx, acc.id, { ...q, page, pageSize }),
        map: (j, acc) => ({
          account: acc.ref,
          journal: j.ref,
          valueDate: j.valueDate,
          postedAt: j.postedAt,
          status: label(JOURNAL_STATUS_LABELS, j.status),
          source: label(JOURNAL_SOURCE_LABELS, j.source),
          description: j.description,
          sourceRef: j.sourceRef,
          debit: j.cashLine?.debit ?? null,
          credit: j.cashLine?.credit ?? null,
          net: j.cashLine?.signed ?? null,
          currency: j.cashLine?.currency ?? acc.currency,
          maker: j.maker.name,
          checker: j.checker?.name ?? null,
          reconStatus: titleCase(j.reconStatus),
          evidenceRef: j.evidenceRef,
          reversalOf: j.reversalOf?.ref ?? null,
          reversedBy: j.reversedBy?.ref ?? null,
          decisionNote: j.decisionNote,
        }),
      }),
  };

  const reservationSchema = reservationListSchema.extend(accountFilter);
  const reservations: ExportDataset<QueryOf<typeof reservationSchema>> = {
    key: 'cash-reservations',
    title: 'Cash reservations',
    description: 'Cash reserved for submitted buy orders: amount, status, the order it belongs to and when it was released.',
    permission: P.CASH_READ,
    query: reservationSchema,
    columns: [
      col('account', 'Account', 'text', 13),
      col('ref', 'Reservation', 'text', 14),
      col('amount', 'Amount', 'money', 16),
      col('currency', 'Currency', 'text', 9),
      col('status', 'Status', 'text', 12),
      col('order', 'Order', 'text', 14),
      wide('orderStatus', 'Order status', 'text', 16),
      col('reason', 'Reason', 'text', 40),
      col('createdAt', 'Reserved', 'datetime', 20),
      col('releasedAt', 'Released', 'datetime', 20),
      wide('releaseReason', 'Release reason', 'text', 30),
    ],
    rows: (_ctx, q) =>
      perKeySource({
        keys: accountsFor(q.accountId),
        fetch: (acc, page, pageSize) => d.reservations.list(acc.id, { ...q, page, pageSize }),
        map: (r, acc) => ({
          account: acc.ref,
          ref: r.ref,
          amount: r.amount,
          currency: r.currency || acc.currency,
          status: label(RESERVATION_LABELS, r.status),
          order: r.order?.ref ?? null,
          orderStatus: r.order ? titleCase(r.order.status) : null,
          reason: r.reason,
          createdAt: r.createdAt,
          releasedAt: r.releasedAt,
          releaseReason: r.releaseReason,
        }),
      }),
  };

  const withdrawals: ExportDataset<QueryOf<typeof withdrawalListSchema>> = {
    key: 'cash-withdrawals',
    title: 'Cash withdrawals',
    description: 'Client withdrawal requests: beneficiary, amount, value date, status, who requested and who decided.',
    permission: P.CASH_READ,
    query: withdrawalListSchema,
    columns: [
      col('ref', 'Withdrawal', 'text', 14),
      col('account', 'Account', 'text', 13),
      col('portfolio', 'Portfolio', 'text', 14),
      col('amount', 'Amount', 'money', 16),
      col('currency', 'Currency', 'text', 9),
      col('valueDate', 'Value date', 'date', 12),
      col('status', 'Status', 'text', 16),
      col('beneficiary', 'Beneficiary', 'text', 26),
      wide('bank', 'Bank', 'text', 22),
      wide('accountMasked', 'Beneficiary account', 'text', 20),
      col('requestedBy', 'Requested by', 'text', 18),
      col('approvedBy', 'Decided by', 'text', 18),
      wide('decidedAt', 'Decided', 'datetime', 20),
      wide('journal', 'Journal', 'text', 17),
      wide('reason', 'Reason', 'text', 34),
      wide('decisionNote', 'Decision note', 'text', 30),
      wide('createdAt', 'Requested', 'datetime', 20),
    ],
    rows: (ctx, q) =>
      pagedSource({
        fetch: (page, pageSize) => d.withdrawals.list(ctx, { ...q, page, pageSize }),
        map: (w) => ({
          ref: w.ref,
          account: w.cashAccount.ref,
          portfolio: w.portfolio.ref,
          amount: w.amount,
          currency: w.currency,
          valueDate: w.valueDate,
          status: label(WITHDRAWAL_STATUS_LABELS, w.status),
          beneficiary: w.beneficiaryName,
          bank: w.beneficiaryBank,
          accountMasked: w.beneficiaryAccountMasked,
          requestedBy: w.requestedBy.name,
          approvedBy: w.approvedBy?.name ?? null,
          decidedAt: w.decidedAt,
          journal: w.journal?.ref ?? null,
          reason: w.reason,
          decisionNote: w.decisionNote,
          createdAt: w.createdAt,
        }),
      }),
  };

  const statementSchema = statementListSchema.extend(accountFilter);
  const statements: ExportDataset<QueryOf<typeof statementSchema>> = {
    key: 'cash-statements',
    title: 'Bank statement imports',
    description: 'Statement imports per account: as-of date, opening and closing balance, and how many lines are matched, suggested, unmatched or ignored.',
    permission: P.CASH_READ,
    query: statementSchema,
    columns: [
      col('account', 'Account', 'text', 13),
      col('ref', 'Import', 'text', 14),
      col('fileName', 'File', 'text', 30),
      col('asOf', 'As of', 'date', 12),
      col('openingBalance', 'Opening balance', 'money', 18),
      col('closingBalance', 'Closing balance', 'money', 18),
      col('currency', 'Currency', 'text', 9),
      col('lineCount', 'Lines', 'number', 8),
      col('matchedCount', 'Matched', 'number', 9),
      col('suggestedCount', 'Suggested', 'number', 10),
      col('unmatchedCount', 'Unmatched', 'number', 10),
      col('ignoredCount', 'Ignored', 'number', 9),
      col('importedBy', 'Imported by', 'text', 18),
      col('createdAt', 'Imported', 'datetime', 20),
    ],
    rows: (_ctx, q) =>
      perKeySource({
        keys: accountsFor(q.accountId),
        fetch: (acc, page, pageSize) => d.statements.list(acc.id, { ...q, page, pageSize }),
        map: (s, acc) => ({
          account: acc.ref,
          ref: s.ref,
          fileName: s.fileName,
          asOf: s.asOf,
          openingBalance: s.openingBalance,
          closingBalance: s.closingBalance,
          currency: acc.currency,
          lineCount: s.lineCount,
          matchedCount: s.matchedCount,
          suggestedCount: s.suggestedCount ?? 0,
          unmatchedCount: s.unmatchedCount,
          ignoredCount: s.ignoredCount ?? 0,
          importedBy: s.importedBy.name,
          createdAt: s.createdAt,
        }),
      }),
  };

  return [ledger, reservations, withdrawals, statements];
}

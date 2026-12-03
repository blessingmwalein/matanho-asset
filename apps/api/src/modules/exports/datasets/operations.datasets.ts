import { z } from 'zod';
import { EXPORT_LIMITS, OPS_CATEGORY_LABELS, OPS_PRIORITY_LABELS, OPS_TASK_STATUS_LABELS, P, RECON_STATUS_LABELS, SETTLEMENT_STATUS_LABELS, titleCase } from '@nexus/shared';
import { internalListSchema } from '../../custodian/custodian.controller';
import { settlementListSchema } from '../../operations/settlements.service';
import { taskListSchema } from '../../operations/tasks.service';
import { itemListSchema } from '../../reconciliation/reconciliation.controller';
import type { ExportDataset, QueryOf } from '../export.types';
import type { ExportDeps } from './deps';
import { col, dec, label, pagedSource, wholeSource, wide, yesNo } from './source';

const RECON_KIND_LABELS: Record<string, string> = { EXECUTION: 'Execution', DAY_END: 'Day-end package', INTERNAL_ORPHAN: 'Internal record, no custodian record' };
const RUN_STATE_LABELS: Record<string, string> = { due: 'Due', blocked: 'Blocked', scheduled: 'Scheduled' };

/** Reconciliation, custodian submissions and the operations registers (tasks, settlements, runbook). */
export function operationsDatasets(d: ExportDeps): ExportDataset<any>[] {
  const reconciliation: ExportDataset<QueryOf<typeof itemListSchema>> = {
    key: 'reconciliation-exceptions',
    title: 'Reconciliation exceptions',
    description: 'Reconciliation items with the break (custodian against internal value), open exceptions and the custodian record behind each.',
    permission: P.RECON_READ,
    query: itemListSchema,
    columns: [
      col('batch', 'Run', 'text', 14),
      col('businessDate', 'Business date', 'date', 13),
      col('kind', 'Kind', 'text', 22),
      col('status', 'Status', 'text', 14),
      col('portfolio', 'Portfolio', 'text', 14),
      col('tradeReference', 'Trade reference', 'text', 18),
      col('ticker', 'Security', 'text', 12),
      col('quantity', 'Quantity', 'number', 14),
      col('price', 'Price', 'number', 12),
      col('amount', 'Amount', 'money', 16),
      col('currency', 'Currency', 'text', 9),
      col('differenceLabel', 'Difference in', 'text', 18),
      col('custodianValue', 'Custodian', 'number', 14),
      col('internalValue', 'Internal', 'number', 14),
      col('delta', 'Delta', 'number', 14),
      col('openExceptions', 'Open exceptions', 'number', 11),
      wide('exceptionTypes', 'Exception types', 'text', 30),
      col('custodian', 'Custodian', 'text', 20),
      wide('accountNumber', 'Account', 'text', 16),
      wide('custodianRef', 'Custodian ref', 'text', 16),
      wide('transactionRef', 'Transaction', 'text', 16),
      wide('date', 'Record date', 'date', 12),
      wide('superseded', 'Superseded', 'text', 11),
      wide('updatedAt', 'Updated', 'datetime', 20),
    ],
    rows: (_ctx, q) =>
      pagedSource({
        fetch: (page, pageSize) => d.reconciliation.list({ ...q, page, pageSize }),
        map: (i) => ({
          batch: i.batch.ref,
          businessDate: i.batch.businessDate,
          kind: label(RECON_KIND_LABELS, i.kind),
          status: label(RECON_STATUS_LABELS, i.status),
          portfolio: i.portfolio?.ref ?? null,
          tradeReference: i.tradeReference,
          ticker: i.ticker,
          quantity: dec(i.quantity),
          price: dec(i.price),
          amount: i.amount,
          currency: i.currency,
          differenceLabel: i.difference?.label ?? null,
          custodianValue: i.difference?.custodian ?? null,
          internalValue: i.difference?.internal ?? null,
          delta: i.difference?.delta ?? null,
          openExceptions: i.openExceptions,
          exceptionTypes: i.openExceptionTypes.map((t) => titleCase(String(t))).join('; ') || null,
          custodian: i.custodian,
          accountNumber: i.accountNumber,
          custodianRef: i.custodianRef,
          transactionRef: i.transactionRef,
          date: i.date,
          superseded: yesNo(i.superseded),
          updatedAt: i.updatedAt,
        }),
      }),
  };

  const custodian: ExportDataset<QueryOf<typeof internalListSchema>> = {
    key: 'custodian-submissions',
    title: 'Custodian submissions',
    description: 'Executions and day-end packages submitted by custodians, with version, reconciliation status and the figures submitted.',
    permission: P.CUSTODIAN_READ,
    query: internalListSchema,
    columns: [
      col('kind', 'Kind', 'text', 14),
      col('ref', 'Reference', 'text', 16),
      col('version', 'Version', 'number', 9),
      col('status', 'Record', 'text', 12),
      col('custodian', 'Custodian', 'text', 20),
      col('account', 'Account', 'text', 16),
      col('portfolio', 'Portfolio', 'text', 14),
      col('executedAt', 'Executed', 'datetime', 20),
      col('statementDate', 'Statement date', 'date', 13),
      col('ticker', 'Security', 'text', 12),
      col('side', 'Side', 'text', 8),
      col('quantity', 'Quantity', 'number', 14),
      col('price', 'Price', 'number', 12),
      col('closingCash', 'Closing cash', 'money', 16),
      col('holdingsMarketValue', 'Holdings value', 'money', 16),
      col('currency', 'Currency', 'text', 9),
      col('reconStatus', 'Reconciliation', 'text', 14),
      wide('tradeReference', 'Trade reference', 'text', 18),
      wide('settlementDate', 'Settlement date', 'date', 13),
      wide('broker', 'Broker', 'text', 18),
      wide('tradeCount', 'Trades', 'number', 9),
      wide('fileName', 'File', 'text', 26),
      col('submittedBy', 'Submitted by', 'text', 20),
      col('createdAt', 'Received', 'datetime', 20),
      wide('note', 'Note', 'text', 34),
    ],
    // the register merges two tables and re-reads `page x pageSize` rows from both on every page: a large page keeps the page count (and that cost) low
    rows: (_ctx, q) =>
      pagedSource({
        pageSize: 2000,
        fetch: (page, pageSize) => d.custodian.list(undefined, { ...q, page, pageSize }),
        map: (s) => ({
          kind: s.kind === 'EXECUTION' ? 'Execution' : 'Day-end package',
          ref: s.ref,
          version: s.version,
          status: s.isCurrent ? 'Current' : 'Superseded',
          custodian: s.custodian.name,
          account: s.account.accountNumber,
          portfolio: s.portfolio?.ref ?? null,
          executedAt: s.kind === 'EXECUTION' ? s.date : null,
          statementDate: s.kind === 'DAY_END' ? s.date : null,
          ticker: s.ticker,
          side: s.side ? titleCase(s.side) : null,
          quantity: dec(s.quantity),
          price: dec(s.price),
          closingCash: dec(s.closingCash),
          holdingsMarketValue: dec(s.holdingsMarketValue),
          currency: s.currency,
          reconStatus: label(RECON_STATUS_LABELS, s.reconStatus),
          tradeReference: s.tradeReference,
          settlementDate: s.settlementDate,
          broker: s.broker,
          tradeCount: s.tradeCount,
          fileName: s.fileName,
          submittedBy: s.submittedByName,
          createdAt: s.createdAt,
          note: s.note,
        }),
      }),
  };

  const tasks: ExportDataset<QueryOf<typeof taskListSchema>> = {
    key: 'operations-tasks',
    title: 'Operations tasks',
    description: 'Manual and generated operations tasks with owner, due date, priority, status, dependency and the reason a task is blocked.',
    permission: P.OPERATIONS_READ,
    query: taskListSchema,
    columns: [
      col('ref', 'Task', 'text', 12),
      col('title', 'Title', 'text', 40),
      col('category', 'Category', 'text', 18),
      col('priority', 'Priority', 'text', 10),
      col('status', 'Status', 'text', 13),
      col('dueAt', 'Due', 'date', 12),
      col('overdue', 'Overdue', 'text', 9),
      col('owner', 'Owner', 'text', 20),
      col('origin', 'Origin', 'text', 11),
      wide('blockedReason', 'Blocked because', 'text', 34),
      wide('dependsOn', 'Depends on', 'text', 12),
      wide('completedAt', 'Completed', 'datetime', 20),
      wide('createdBy', 'Created by', 'text', 20),
      wide('createdAt', 'Created', 'datetime', 20),
      wide('description', 'Description', 'text', 44),
    ],
    rows: (ctx, q) =>
      wholeSource(
        // the page lists at most 500 tasks; an export asks for the whole filtered result (one row over the cap tells the runner it is too large)
        async () => (await d.tasks.list(ctx, q, { limit: EXPORT_LIMITS.maxRows + 1 })).data,
        (t) => ({
          ref: t.ref,
          title: t.title,
          category: label(OPS_CATEGORY_LABELS, t.category),
          priority: label(OPS_PRIORITY_LABELS, t.priority),
          status: label(OPS_TASK_STATUS_LABELS, t.status),
          dueAt: t.dueAt,
          overdue: yesNo(t.overdue),
          owner: t.ownerName,
          origin: t.generated ? 'Generated' : 'Manual',
          blockedReason: t.blockedReason,
          dependsOn: t.dependsOn?.ref ?? null,
          completedAt: t.completedAt,
          createdBy: t.createdBy,
          createdAt: t.createdAt,
          description: t.description,
        }),
      ),
  };

  const settlements: ExportDataset<QueryOf<typeof settlementListSchema>> = {
    key: 'operations-settlements',
    title: 'Settlements',
    description: 'Trades booked and their settlement status, counterparty, instruction and settlement dates and amount in the trade currency.',
    permission: P.OPERATIONS_READ,
    query: settlementListSchema,
    columns: [
      col('tradeReference', 'Trade', 'text', 18),
      wide('transactionRef', 'Record', 'text', 16),
      col('portfolio', 'Portfolio', 'text', 14),
      col('security', 'Security', 'text', 12),
      col('side', 'Side', 'text', 8),
      col('tradeDate', 'Trade date', 'date', 12),
      col('settlementDate', 'Settlement date', 'date', 13),
      col('amount', 'Amount', 'money', 16),
      col('currency', 'Currency', 'text', 9),
      col('status', 'Status', 'text', 12),
      col('overdue', 'Overdue', 'text', 9),
      col('daysToSettle', 'Days to settle', 'number', 11),
      col('counterparty', 'Counterparty', 'text', 22),
      wide('failReason', 'Failure reason', 'text', 34),
      wide('instructedAt', 'Instructed', 'datetime', 20),
      wide('settledAt', 'Settled', 'datetime', 20),
    ],
    rows: (_ctx, q) =>
      wholeSource(
        async () => (await d.settlements.list(q, { limit: EXPORT_LIMITS.maxRows + 1 })).data,
        (s) => ({
          tradeReference: s.tradeReference ?? s.transactionRef,
          transactionRef: s.transactionRef,
          portfolio: s.portfolio.ref,
          security: s.security?.ticker ?? null,
          side: s.side ? titleCase(s.side) : null,
          tradeDate: s.tradeDate,
          settlementDate: s.settlementDate,
          amount: s.amount,
          currency: s.currency,
          status: label(SETTLEMENT_STATUS_LABELS, s.status),
          overdue: yesNo(s.overdue),
          daysToSettle: s.daysToSettle,
          counterparty: s.counterparty,
          failReason: s.failReason,
          instructedAt: s.instructedAt,
          settledAt: s.settledAt,
        }),
      ),
  };

  const runbook: ExportDataset<Record<string, never>> = {
    key: 'operations-runbook',
    title: 'Operations runbook',
    description: "Today's runbook from the control tower: what is due, blocked or scheduled, by area, with its reference and link.",
    permission: P.CUSTODIAN_READ,
    query: z.object({}) as unknown as z.ZodType<Record<string, never>>,
    columns: [
      col('at', 'Time', 'datetime', 20),
      col('state', 'State', 'text', 11),
      col('area', 'Area', 'text', 18),
      col('title', 'Task', 'text', 40),
      col('detail', 'Detail', 'text', 50),
      col('ref', 'Reference', 'text', 16),
      wide('href', 'Link', 'text', 36),
    ],
    rows: () =>
      wholeSource(
        async () => (await d.operationsInsights.operations()).runbook,
        (r) => ({ at: r.at, state: label(RUN_STATE_LABELS, r.state), area: r.area, title: r.title, detail: r.detail, ref: r.ref, href: r.href }),
      ),
  };

  return [reconciliation, custodian, tasks, settlements, runbook];
}

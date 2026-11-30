import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { STATEMENT_CSV_COLUMNS, matchStatementLineSchema, type ImportStatementInput, type StatementImportDetail, type StatementImportView, type StatementLineView } from '@nexus/shared';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, money, toISODate } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { CashAccountsService } from './cash-accounts.service';
import type { StatementListQuery } from './cash.dto';
import { CASH_TX, cashConflict, cashFail, person, userNames } from './cash.util';

// ── CSV parsing (pure) ──────────────────────────────────────────────────────
export interface ParsedLine {
  line: number;
  valueDate: Date;
  description: string;
  reference: string | null;
  amount: Prisma.Decimal;
}
export interface LineError {
  line: number;
  message: string;
}

/** RFC 4180 style records: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF. Each record keeps its 1-based file line number. */
function records(text: string): Array<{ line: number; cells: string[] }> {
  const out: Array<{ line: number; cells: string[] }> = [];
  const src = text.replace(/^﻿/, '');
  let cells: string[] = [];
  let cur = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const endRecord = () => {
    cells.push(cur);
    if (cells.some((c) => c.trim() !== '')) out.push({ line: startLine, cells: cells.map((c) => c.trim()) });
    cells = [];
    cur = '';
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cur += ch;
      }
      continue;
    }
    if (ch === '"' && cur.trim() === '') {
      quoted = true;
      cur = '';
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
      line++;
      startLine = line;
    } else cur += ch;
  }
  if (cur !== '' || cells.length) endRecord();
  return out;
}

/** ISO (`2026-08-26`, optionally followed by a time) or `dd/mm/yyyy`; a real calendar date only. */
export function parseStatementDate(raw: string): Date | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(raw);
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  const [y, m, d] = iso ? [+iso[1]!, +iso[2]!, +iso[3]!] : dmy ? [+dmy[3]!, +dmy[2]!, +dmy[1]!] : [0, 0, 0];
  if (!y) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date : null;
}

/** Signed amount with optional thousands separators and at most two decimals (`-3,005.00`, `480`, `(25.10)` for a negative). */
export function parseStatementAmount(raw: string): Prisma.Decimal | null {
  let s = raw.replace(/\s+/g, '');
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  const m = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/.exec(s);
  if (!m) return null;
  const value = D(`${m[2]!.replace(/,/g, '')}${m[3] ?? ''}`);
  return negative || m[1] === '-' ? value.neg() : value;
}

/** Parse a statement CSV: header row optional (any column order when present; otherwise date, description, reference, amount). Every error carries its line number. */
export function parseStatementCsv(csv: string): { lines: ParsedLine[]; errors: LineError[] } {
  const recs = records(csv);
  const errors: LineError[] = [];
  const lines: ParsedLine[] = [];
  if (!recs.length) return { lines, errors: [{ line: 1, message: 'The file has no rows.' }] };
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
  const first = recs[0]!.cells.map(norm);
  const hasHeader = first.includes('date') && first.includes('amount');
  const idx = { date: 0, description: 1, reference: 2, amount: 3 };
  const width = hasHeader ? first.length : STATEMENT_CSV_COLUMNS.length;
  if (hasHeader) {
    for (const c of STATEMENT_CSV_COLUMNS) {
      const at = first.indexOf(c);
      if (at < 0 && c !== 'reference' && c !== 'description') errors.push({ line: recs[0]!.line, message: `The header has no "${c}" column.` });
      idx[c] = at;
    }
  }
  for (const r of hasHeader ? recs.slice(1) : recs) {
    const cell = (i: number) => (i >= 0 ? (r.cells[i] ?? '') : '');
    const rowErrors: string[] = [];
    // extra cells almost always mean an unquoted comma inside the description, which would shift the amount into the wrong column
    if (r.cells.length > width && r.cells.slice(width).some((c) => c !== '')) rowErrors.push(`the row has ${r.cells.length} columns but the file has ${width} (put text that contains a comma in double quotes)`);
    const date = parseStatementDate(cell(idx.date));
    if (!date) rowErrors.push(`"${cell(idx.date)}" is not a valid date (use YYYY-MM-DD or dd/mm/yyyy)`);
    const amount = parseStatementAmount(cell(idx.amount));
    if (!amount) rowErrors.push(`"${cell(idx.amount)}" is not a valid amount (a signed number with at most two decimals, e.g. -3,005.00)`);
    else if (amount.isZero()) rowErrors.push('the amount is zero');
    const description = cell(idx.description);
    if (!description) rowErrors.push('the description is empty');
    if (description.length > 300) rowErrors.push('the description is longer than 300 characters');
    if (rowErrors.length) errors.push({ line: r.line, message: `${rowErrors.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()) });
    else lines.push({ line: r.line, valueDate: date!, description, reference: cell(idx.reference) || null, amount: amount! });
  }
  if (!errors.length && !lines.length) errors.push({ line: 1, message: 'The file has no statement lines.' });
  return { lines, errors };
}

// ── suggestions ─────────────────────────────────────────────────────────────
const DAY = 86400000;
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

interface Candidate {
  id: string;
  ref: string;
  valueDate: Date;
  signed: Prisma.Decimal;
  haystack: string[];
}

/** 0..1 score of a journal for a statement line: amount to the cent (required) 0.55, value date proximity up to 0.30 (0 days 0.30 to 3 days 0.075), a shared reference 0.15. */
export function scoreMatch(line: { valueDate: Date; amount: Prisma.Decimal; reference: string | null }, j: Candidate): number | null {
  if (!line.amount.equals(j.signed)) return null;
  const days = Math.abs(Math.round((line.valueDate.getTime() - j.valueDate.getTime()) / DAY));
  if (days > 3) return null;
  const ref = norm(line.reference);
  const refHit = ref.length >= 3 && j.haystack.some((h) => h.length >= 3 && (h.includes(ref) || ref.includes(h)));
  return Math.round((0.55 + 0.3 * (1 - days / 4) + (refHit ? 0.15 : 0)) * 100) / 100;
}

const LINE_INCLUDE = { journal: { select: { id: true, ref: true } }, statementImport: { select: { id: true, ref: true } } } satisfies Prisma.BankStatementLineInclude;
type LineRow = Prisma.BankStatementLineGetPayload<{ include: typeof LINE_INCLUDE }>;

const lineView = (l: LineRow): StatementLineView => ({
  id: l.id,
  valueDate: toISODate(l.valueDate),
  description: l.description,
  reference: l.reference,
  amount: l.amount.toFixed(2),
  matchStatus: l.matchStatus,
  matchedJournal: l.journal ? { id: l.journal.id, ref: l.journal.ref } : null,
  suggestionScore: l.suggestionScore ? Number(l.suggestionScore.toFixed(2)) : null,
  importId: l.statementImport.id,
  importRef: l.statementImport.ref,
});

/**
 * Bank statement imports (external evidence). The CSV (date, description, reference, amount; signed amounts, positive = money in) is
 * parsed on the server: any error rejects the whole file with line-numbered messages and nothing is imported. Lines that exactly
 * duplicate a line already imported for the account (same date, amount and reference) are skipped. Each new line is matched against the
 * account's POSTED journals by amount to the cent and value date within 3 days (best score first, a journal is suggested to one line
 * only): the result is a suggestion a person confirms or ignores; the journal's `reconStatus` follows.
 */
@Injectable()
export class StatementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly accounts: CashAccountsService,
  ) {}

  // ── reads ─────────────────────────────────────────────────────────────────
  private async importViews(rows: Array<Prisma.BankStatementImportGetPayload<object>>): Promise<StatementImportView[]> {
    if (!rows.length) return [];
    const [names, counts] = await Promise.all([
      userNames(this.prisma, rows.map((r) => r.importedById)),
      this.prisma.bankStatementLine.groupBy({ by: ['importId', 'matchStatus'], where: { importId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }),
    ]);
    const n = (importId: string, status: string) => counts.find((c) => c.importId === importId && c.matchStatus === status)?._count._all ?? 0;
    return rows.map((r) => ({
      id: r.id,
      ref: r.ref,
      fileName: r.fileName,
      asOf: toISODate(r.asOf),
      openingBalance: r.openingBalance ? r.openingBalance.toFixed(2) : null,
      closingBalance: r.closingBalance ? r.closingBalance.toFixed(2) : null,
      lineCount: r.lineCount,
      matchedCount: n(r.id, 'MATCHED'),
      unmatchedCount: n(r.id, 'UNMATCHED'),
      suggestedCount: n(r.id, 'SUGGESTED'),
      ignoredCount: n(r.id, 'IGNORED'),
      cashAccountId: r.cashAccountId,
      importedBy: person(names, r.importedById),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async list(accountId: string, q: StatementListQuery) {
    await this.accounts.require(accountId);
    const where: Prisma.BankStatementImportWhereInput = {
      cashAccountId: accountId,
      ...(q.q ? { OR: [{ ref: { contains: q.q, mode: 'insensitive' } }, { fileName: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const orderBy = buildOrderBy<Prisma.BankStatementImportOrderByWithRelationInput[]>(q, { createdAt: (d) => [{ createdAt: d }], asOf: (d) => [{ asOf: d }, { createdAt: 'desc' }], ref: (d) => [{ ref: d }] }, [{ createdAt: 'desc' }]);
    const [rows, total] = await Promise.all([this.prisma.bankStatementImport.findMany({ where, orderBy, ...pageArgs(q) }), this.prisma.bankStatementImport.count({ where })]);
    return paged(await this.importViews(rows), total, q);
  }

  /** The import with its lines and the difference between the statement's closing balance and the ledger cash at the statement date. */
  async detail(id: string, extra: { skippedDuplicates?: number } = {}, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<StatementImportDetail> {
    const imp = await db.bankStatementImport.findUnique({ where: { id } });
    if (!imp) throw new NotFoundException('Statement import not found');
    const [views, lines, ledger] = await Promise.all([
      this.importViews([imp]),
      db.bankStatementLine.findMany({ where: { importId: id }, include: LINE_INCLUDE, orderBy: [{ valueDate: 'asc' }, { id: 'asc' }], take: 5000 }),
      db.$queryRaw<Array<{ book: string }>>(Prisma.sql`
        SELECT COALESCE(SUM(l.debit - l.credit), 0)::text AS book
        FROM "LedgerLine" l JOIN "LedgerJournal" j ON j.id = l."journalId"
        WHERE l."cashAccountId" = ${imp.cashAccountId} AND l."isCashLine" AND j.status IN ('POSTED', 'REVERSED') AND j."valueDate" <= ${toISODate(imp.asOf)}::date
      `),
    ]);
    const ledgerBalance = imp.closingBalance ? D(ledger[0]?.book ?? 0) : null;
    return {
      ...views[0]!,
      ledgerBalance: ledgerBalance ? ledgerBalance.toFixed(2) : null,
      difference: ledgerBalance && imp.closingBalance ? imp.closingBalance.sub(ledgerBalance).toFixed(2) : null,
      ...(extra.skippedDuplicates !== undefined ? { skippedDuplicates: extra.skippedDuplicates } : {}),
      lines: lines.map(lineView),
    };
  }

  // ── import (maker) ────────────────────────────────────────────────────────
  async import(ctx: RequestContext, input: ImportStatementInput): Promise<StatementImportDetail> {
    const account = await this.accounts.require(input.cashAccountId);
    if (account.status === 'CLOSED') throw cashConflict(`Cash account ${account.ref} is closed: a statement cannot be imported for it.`);
    const { lines, errors } = parseStatementCsv(input.csv);
    if (errors.length) {
      const shown = errors.slice(0, 50);
      throw cashFail(`Nothing was imported: ${errors.length} line${errors.length === 1 ? '' : 's'} of the file ${errors.length === 1 ? 'has' : 'have'} errors. ${shown.slice(0, 3).map((e) => `Line ${e.line}: ${e.message}`).join(' ')}${errors.length > 3 ? ` (and ${errors.length - 3} more)` : ''}`, {
        csv: shown.map((e) => `Line ${e.line}: ${e.message}`).join('\n'),
        ...Object.fromEntries(shown.map((e) => [`line.${e.line}`, e.message])),
      });
    }

    const id = await this.prisma.$transaction(async (tx) => {
      const minDate = new Date(Math.min(...lines.map((l) => l.valueDate.getTime())));
      const maxDate = new Date(Math.max(...lines.map((l) => l.valueDate.getTime())));
      const [existing, journals] = await Promise.all([
        tx.bankStatementLine.findMany({ where: { statementImport: { cashAccountId: account.id }, valueDate: { gte: minDate, lte: maxDate } }, select: { valueDate: true, amount: true, reference: true } }),
        tx.ledgerJournal.findMany({
          where: { cashAccountId: account.id, status: 'POSTED', reconStatus: { not: 'MATCHED' }, valueDate: { gte: new Date(minDate.getTime() - 3 * DAY), lte: new Date(maxDate.getTime() + 3 * DAY) } },
          select: { id: true, ref: true, valueDate: true, sourceRef: true, evidenceRef: true, lines: { where: { isCashLine: true }, select: { debit: true, credit: true } } },
        }),
      ]);
      const key = (d: Date, a: Prisma.Decimal, ref: string | null) => `${toISODate(d)}|${a.toFixed(2)}|${(ref ?? '').trim().toLowerCase()}`;
      const known = new Set(existing.map((e) => key(e.valueDate, e.amount, e.reference)));
      const fresh: ParsedLine[] = [];
      let skipped = 0;
      for (const l of lines) {
        const k = key(l.valueDate, l.amount, l.reference);
        if (known.has(k)) {
          skipped++;
          continue;
        }
        // a repeated reference inside one file is a duplicate; identical lines without a reference may be genuine repeats
        if (l.reference) known.add(k);
        fresh.push(l);
      }
      if (!fresh.length) throw cashConflict(`Nothing new to import: all ${lines.length} line${lines.length === 1 ? '' : 's'} of ${input.fileName} were already imported for ${account.ref}.`);

      // suggestions: best score first, one journal per line
      const candidates: Candidate[] = journals.map((j) => ({
        id: j.id,
        ref: j.ref,
        valueDate: j.valueDate,
        signed: j.lines.reduce((a, l) => a.add(l.debit).sub(l.credit), D(0)),
        haystack: [norm(j.sourceRef), norm(j.evidenceRef), norm(j.ref), norm(j.sourceRef?.split(/\s+/)[0])].filter(Boolean),
      }));
      const pairs: Array<{ line: number; journalId: string; score: number }> = [];
      fresh.forEach((l, i) => {
        for (const c of candidates) {
          const score = scoreMatch(l, c);
          if (score !== null) pairs.push({ line: i, journalId: c.id, score });
        }
      });
      pairs.sort((a, b) => b.score - a.score || a.line - b.line);
      const lineTaken = new Set<number>();
      const journalTaken = new Set<string>();
      const suggestion = new Map<number, { journalId: string; score: number }>();
      for (const p of pairs) {
        if (lineTaken.has(p.line) || journalTaken.has(p.journalId)) continue;
        lineTaken.add(p.line);
        journalTaken.add(p.journalId);
        suggestion.set(p.line, { journalId: p.journalId, score: p.score });
      }

      const asOf = input.asOf ? dateOnly(input.asOf) : maxDate;
      const ref = await this.refs.generic('STM', 6, tx);
      const imp = await tx.bankStatementImport.create({
        data: {
          ref,
          cashAccountId: account.id,
          fileName: input.fileName,
          asOf,
          openingBalance: input.openingBalance !== undefined ? money(input.openingBalance) : null,
          closingBalance: input.closingBalance !== undefined ? money(input.closingBalance) : null,
          lineCount: fresh.length,
          matchedCount: 0,
          importedById: ctx.userId,
        },
      });
      await tx.bankStatementLine.createMany({
        data: fresh.map((l, i) => {
          const s = suggestion.get(i);
          return {
            importId: imp.id,
            valueDate: l.valueDate,
            description: l.description,
            reference: l.reference,
            amount: l.amount,
            matchStatus: s ? ('SUGGESTED' as const) : ('UNMATCHED' as const),
            matchedJournalId: s?.journalId ?? null,
            suggestionScore: s ? D(s.score) : null,
          };
        }),
      });
      if (suggestion.size) await tx.ledgerJournal.updateMany({ where: { id: { in: Array.from(suggestion.values()).map((s) => s.journalId) }, reconStatus: 'UNMATCHED' }, data: { reconStatus: 'SUGGESTED' } });
      await this.audit.record(
        {
          ctx,
          entityType: 'BankStatementImport',
          entityId: imp.id,
          action: 'STATEMENT_IMPORTED',
          after: { ref, account: account.ref, fileName: input.fileName, lines: fresh.length, skippedDuplicates: skipped, suggested: suggestion.size, asOf: toISODate(asOf), openingBalance: imp.openingBalance?.toFixed(2) ?? null, closingBalance: imp.closingBalance?.toFixed(2) ?? null },
        },
        tx,
      );
      return { id: imp.id, skipped };
    }, CASH_TX);
    return this.detail(id.id, { skippedDuplicates: id.skipped });
  }

  // ── match / ignore (maker) ────────────────────────────────────────────────
  private async lockLine(tx: Prisma.TransactionClient, lineId: string) {
    await tx.$queryRaw`SELECT id FROM "BankStatementLine" WHERE id = ${lineId} FOR UPDATE`;
    const line = await tx.bankStatementLine.findUnique({ where: { id: lineId }, include: { statementImport: { select: { id: true, ref: true, cashAccountId: true } } } });
    if (!line) throw new NotFoundException('Statement line not found');
    return line;
  }

  /** Put the journal's reconStatus back to UNMATCHED unless another line still suggests or matches it. */
  private async releaseJournal(tx: Prisma.TransactionClient, journalId: string, exceptLineId: string) {
    const other = await tx.bankStatementLine.count({ where: { matchedJournalId: journalId, id: { not: exceptLineId }, matchStatus: { in: ['SUGGESTED', 'MATCHED'] } } });
    if (!other) await tx.ledgerJournal.updateMany({ where: { id: journalId, reconStatus: { not: 'UNMATCHED' } }, data: { reconStatus: 'UNMATCHED' } });
  }

  /** Confirm a match (the suggested journal, or another journal of the same account with the same amount to the cent). */
  async match(ctx: RequestContext, lineId: string, input: z.infer<typeof matchStatementLineSchema>): Promise<StatementLineView> {
    await this.prisma.$transaction(async (tx) => {
      const line = await this.lockLine(tx, lineId);
      if (line.matchStatus === 'MATCHED') throw cashConflict('This statement line is already matched.');
      if (line.matchStatus === 'IGNORED') throw cashConflict('This statement line was ignored. Imports are not edited; ignore is final.');
      const journal = await tx.ledgerJournal.findUnique({ where: { id: input.journalId }, include: { lines: { where: { isCashLine: true } } } });
      if (!journal) throw new NotFoundException('Journal not found');
      if (journal.cashAccountId !== line.statementImport.cashAccountId) throw cashConflict(`${journal.ref} belongs to another cash account than the statement.`);
      if (journal.status !== 'POSTED') throw cashConflict(`${journal.ref} is ${journal.status.toLowerCase().replace('_', ' ')}: only a posted journal can be matched to a statement line.`);
      const signed = journal.lines.reduce((a, l) => a.add(l.debit).sub(l.credit), D(0));
      if (!signed.equals(line.amount)) throw cashFail(`${journal.ref} moves ${signed.toFixed(2)} but the statement line is ${line.amount.toFixed(2)}: a match needs the same amount to the cent.`, { journalId: 'The amount differs from the statement line' });
      const taken = await tx.bankStatementLine.findFirst({ where: { matchedJournalId: journal.id, id: { not: lineId }, matchStatus: 'MATCHED' }, select: { id: true } });
      if (taken) throw cashConflict(`${journal.ref} is already matched to another statement line.`);

      const previous = line.matchedJournalId && line.matchedJournalId !== journal.id ? line.matchedJournalId : null;
      await tx.bankStatementLine.update({ where: { id: lineId }, data: { matchStatus: 'MATCHED', matchedJournalId: journal.id } });
      await tx.ledgerJournal.update({ where: { id: journal.id }, data: { reconStatus: 'MATCHED' } });
      if (previous) await this.releaseJournal(tx, previous, lineId);
      await tx.bankStatementImport.update({ where: { id: line.importId }, data: { matchedCount: await tx.bankStatementLine.count({ where: { importId: line.importId, matchStatus: 'MATCHED' } }) } });
      await this.audit.record(
        { ctx, entityType: 'BankStatementLine', entityId: lineId, action: 'STATEMENT_LINE_MATCHED', before: { matchStatus: line.matchStatus, journalId: line.matchedJournalId }, after: { matchStatus: 'MATCHED', journal: journal.ref, import: line.statementImport.ref, amount: line.amount.toFixed(2) } },
        tx,
      );
      await this.audit.record({ ctx, entityType: 'LedgerJournal', entityId: journal.id, action: 'JOURNAL_RECONCILED', before: { reconStatus: journal.reconStatus }, after: { reconStatus: 'MATCHED', statementLine: lineId, import: line.statementImport.ref } }, tx);
    }, CASH_TX);
    return this.lineOne(lineId);
  }

  /** Ignore a statement line (no journal corresponds to it). A suggested journal goes back to unmatched. */
  async ignore(ctx: RequestContext, lineId: string): Promise<StatementLineView> {
    await this.prisma.$transaction(async (tx) => {
      const line = await this.lockLine(tx, lineId);
      if (line.matchStatus === 'MATCHED') throw cashConflict('This statement line is matched; it cannot be ignored.');
      if (line.matchStatus === 'IGNORED') throw cashConflict('This statement line is already ignored.');
      await tx.bankStatementLine.update({ where: { id: lineId }, data: { matchStatus: 'IGNORED', matchedJournalId: null, suggestionScore: null } });
      if (line.matchedJournalId) await this.releaseJournal(tx, line.matchedJournalId, lineId);
      await this.audit.record(
        { ctx, entityType: 'BankStatementLine', entityId: lineId, action: 'STATEMENT_LINE_IGNORED', before: { matchStatus: line.matchStatus, journalId: line.matchedJournalId }, after: { matchStatus: 'IGNORED', import: line.statementImport.ref, amount: line.amount.toFixed(2), description: line.description } },
        tx,
      );
    }, CASH_TX);
    return this.lineOne(lineId);
  }

  private async lineOne(id: string): Promise<StatementLineView> {
    const l = await this.prisma.bankStatementLine.findUnique({ where: { id }, include: LINE_INCLUDE });
    if (!l) throw new NotFoundException('Statement line not found');
    return lineView(l);
  }
}

import { BadRequestException, ForbiddenException, Injectable, Logger, PayloadTooLargeException } from '@nestjs/common';
import type { Response } from 'express';
import {
  EXPORT_FORMAT_EXTENSIONS,
  EXPORT_FORMAT_MIME,
  EXPORT_LIMITS,
  type ExportDatasetKey,
  type ExportDatasetsResponse,
  type ExportFormat,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import { isStaff, type RequestContext } from '../../common/auth/request-context';
import { PrismaService } from '../../common/prisma/prisma.service';
import { flattenZodError } from '../../common/zod/zod.pipe';
import { AdminService } from '../admin/admin.service';
import { ApplicationsService } from '../applications/applications.service';
import { CashAccountsService } from '../cash/cash-accounts.service';
import { LedgerService } from '../cash/ledger.service';
import { ReservationsService } from '../cash/reservations.service';
import { StatementService } from '../cash/statement.service';
import { WithdrawalsService } from '../cash/withdrawals.service';
import { CustodianService } from '../custodian/custodian.service';
import { DocumentsService } from '../documents/documents.service';
import { OperationsInsightsService } from '../insights/operations.service';
import { PerformanceInsightsService } from '../insights/performance.service';
import { ReportsBiInsightsService } from '../insights/reports-bi.service';
import { InvestorsService } from '../investors/investors.service';
import { LimitsService } from '../limits/limits.service';
import { NavService } from '../nav/nav.service';
import { SettlementsService } from '../operations/settlements.service';
import { TasksService } from '../operations/tasks.service';
import { OrdersService } from '../orders/orders.service';
import { BenchmarksService } from '../performance/benchmarks.service';
import { HoldingsService } from '../portfolios/holdings.service';
import { PortfoliosService } from '../portfolios/portfolios.service';
import { TransactionsService } from '../portfolios/transactions.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import { buildRegistry } from './datasets/registry';
import type { ExportDeps } from './datasets/deps';
import { catDateTime, fileStamp } from './export.format';
import { describeFilters, rawFilters } from './export.filters';
import type { ExportChunk, ExportColumn, ExportDataset, ExportLayout, ExportRow } from './export.types';
import { writeCsv } from './writers/csv.writer';
import { ClientGoneError, type WriteJob } from './writers/sink';
import { writePdf } from './writers/pdf.writer';
import { writeXlsx } from './writers/xlsx.writer';

const WRITERS = { csv: writeCsv, xlsx: writeXlsx, pdf: writePdf } as const;
const nf = (n: number) => n.toLocaleString('en-US');

/**
 * At most this many exports are produced at once; the others wait their turn. A 100,000-row Excel file peaks at roughly 150 MB above the idle
 * process (measured), and the production server has 512 MB, so a few large exports in parallel must not be able to take the API down.
 */
const MAX_CONCURRENT_EXPORTS = 2;

/**
 * Exports: one registry of datasets, three writers (CSV, Excel, PDF). The file is always the FULL filtered result, produced by the module's
 * own list logic, in native currency, capped at 100,000 rows (PDF 5,000). CSV and Excel stream: the rows go to the response as the pages
 * arrive, so memory does not grow with the row count.
 *
 * Order of work: permission (403), filters (400), the first page of rows (so the size is known), the caps (413), then the file. Nothing
 * is written to the response before those checks pass, so a refusal is always a clean JSON error. Every export is audited
 * (`EXPORT_GENERATED`) before the file is closed: an export that cannot be audited is cut off, never ended as if it were whole.
 */
@Injectable()
export class ExportsService {
  private readonly log = new Logger('Exports');
  private readonly registry: Map<ExportDatasetKey, ExportDataset<any>>;
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    transactions: TransactionsService,
    portfolios: PortfoliosService,
    holdings: HoldingsService,
    orders: OrdersService,
    investors: InvestorsService,
    applications: ApplicationsService,
    reconciliation: ReconciliationService,
    custodian: CustodianService,
    cashAccounts: CashAccountsService,
    ledger: LedgerService,
    reservations: ReservationsService,
    withdrawals: WithdrawalsService,
    statements: StatementService,
    limits: LimitsService,
    performanceInsights: PerformanceInsightsService,
    benchmarks: BenchmarksService,
    nav: NavService,
    admin: AdminService,
    documents: DocumentsService,
    tasks: TasksService,
    settlements: SettlementsService,
    operationsInsights: OperationsInsightsService,
    reportsBi: ReportsBiInsightsService,
  ) {
    const deps: ExportDeps = {
      prisma,
      transactions,
      portfolios,
      holdings,
      orders,
      investors,
      applications,
      reconciliation,
      custodian,
      cashAccounts,
      ledger,
      reservations,
      withdrawals,
      statements,
      limits,
      performanceInsights,
      benchmarks,
      nav,
      admin,
      documents,
      tasks,
      settlements,
      operationsInsights,
      reportsBi,
    };
    this.registry = buildRegistry(deps);
  }

  private allowed(ctx: RequestContext, ds: ExportDataset<any>): boolean {
    if (!isStaff(ctx)) return false;
    const needed = Array.isArray(ds.permission) ? ds.permission : [ds.permission];
    return needed.some((p) => ctx.permissions.includes(p));
  }

  /** The datasets this caller may export (the web hides the menu for anything not listed). */
  list(ctx: RequestContext): ExportDatasetsResponse {
    return {
      data: [...this.registry.values()]
        .filter((ds) => this.allowed(ctx, ds))
        .map((ds) => ({ key: ds.key, title: ds.title, description: ds.description, formats: ['csv', 'xlsx', 'pdf'] as ExportFormat[], maxRows: EXPORT_LIMITS.maxRows, maxPdfRows: EXPORT_LIMITS.maxPdfRows })),
    };
  }

  async export(ctx: RequestContext, datasetKey: string, format: ExportFormat, query: Record<string, unknown>, res: Response): Promise<void> {
    const ds = (this.registry as Map<string, ExportDataset<any>>).get(datasetKey);
    if (!ds) throw new BadRequestException(`Unknown dataset "${datasetKey}".`);
    if (!this.allowed(ctx, ds)) throw new ForbiddenException(`You do not have access to export ${ds.title.toLowerCase()}.`);

    const parsed = ds.query.safeParse(query);
    if (!parsed.success) throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors: flattenZodError(parsed.error) });
    const q = parsed.data;
    const filters = rawFilters(query);

    await this.acquireSlot();
    let source: AsyncGenerator<ExportChunk, void, void> | undefined;
    try {
      const columns: ExportColumn[] = typeof ds.columns === 'function' ? await ds.columns(ctx, q) : ds.columns;
      source = ds.rows(ctx, q);
      // the first page tells the size of the whole result, before any byte is sent
      const first = await source.next();
      const firstChunk: ExportChunk = first.done ? { rows: [], total: 0 } : first.value;
      const total = firstChunk.total ?? firstChunk.rows.length;

      if (total > EXPORT_LIMITS.maxRows) {
        throw new PayloadTooLargeException(`This export has ${nf(total)} rows and the limit is ${nf(EXPORT_LIMITS.maxRows)}. Narrow the filters (date range, portfolio, status) and try again.`);
      }
      if (format === 'pdf' && total > EXPORT_LIMITS.maxPdfRows) {
        throw new PayloadTooLargeException(`A PDF holds at most ${nf(EXPORT_LIMITS.maxPdfRows)} rows and this export has ${nf(total)}. Download it as Excel or CSV for the full result, or narrow the filters.`);
      }

      const record = (rows: number) => this.audit.record({ ctx, entityType: 'Export', entityId: ds.key, action: 'EXPORT_GENERATED', metadata: { dataset: ds.key, format, rows, filters } });

      if (total === 0) {
        await record(0);
        res.status(204).end();
        return;
      }

      const generatedAt = new Date();
      const base: ExportLayout = {
        columns,
        headerBlock: [
          { label: 'Generated', value: `${catDateTime(generatedAt)} by ${ctx.name}` },
          { label: 'Filters', value: '' },
          { label: 'Rows', value: nf(total) },
          ...(columns.some((c) => c.type === 'money') ? [{ label: 'Amounts', value: 'In the currency of each record (see the Currency column). Nothing is converted.' }] : []),
        ],
      };
      // filter names are looked up only for the formats that print them
      const filterLines = format === 'csv' ? [] : await describeFilters(this.prisma, filters);
      base.headerBlock[1]!.value = filterLines.length ? filterLines.map((l) => `${l.label}: ${l.value}`).join('; ') : 'None (all records)';
      const layout = ds.layout ? ds.layout(base, { dataset: { key: ds.key, title: ds.title }, filters: filterLines, generatedAt, generatedBy: ctx.name }) : base;

      const name = `${ds.key}-${fileStamp(generatedAt)}.${EXPORT_FORMAT_EXTENSIONS[format]}`;
      res.status(200);
      res.setHeader('Content-Type', EXPORT_FORMAT_MIME[format]);
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      res.setHeader('Cache-Control', 'private, no-store');

      const job: WriteJob = { title: ds.title, layout, rows: this.rowStream(firstChunk.rows, source), beforeEnd: record };
      const written = await WRITERS[format](res, job);
      this.log.log(`${ds.key} ${format}: ${written} rows for ${ctx.email}`);
    } catch (e) {
      if (e instanceof ClientGoneError) return; // the user closed the tab: nothing to send, nothing to report
      throw e;
    } finally {
      await source?.return();
      this.releaseSlot();
    }
  }

  private async acquireSlot(): Promise<void> {
    if (this.running < MAX_CONCURRENT_EXPORTS) {
      this.running += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve)); // the slot is handed over by releaseSlot, `running` stays as it is
  }

  private releaseSlot(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.running -= 1;
  }

  /** The rows of every page after the first, behind the first page's rows; a runaway source is cut at the cap. */
  private async *rowStream(first: ExportRow[], source: AsyncGenerator<ExportChunk, void, void>): AsyncGenerator<ExportRow[], void, void> {
    let count = first.length;
    yield first;
    for await (const chunk of source) {
      count += chunk.rows.length;
      if (count > EXPORT_LIMITS.maxRows) throw new PayloadTooLargeException(`The export grew past ${nf(EXPORT_LIMITS.maxRows)} rows while it was being written. Narrow the filters and try again.`);
      yield chunk.rows;
    }
  }
}

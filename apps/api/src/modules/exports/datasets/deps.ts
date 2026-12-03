import type { PrismaService } from '../../../common/prisma/prisma.service';
import type { AdminService } from '../../admin/admin.service';
import type { ApplicationsService } from '../../applications/applications.service';
import type { CashAccountsService } from '../../cash/cash-accounts.service';
import type { LedgerService } from '../../cash/ledger.service';
import type { ReservationsService } from '../../cash/reservations.service';
import type { StatementService } from '../../cash/statement.service';
import type { WithdrawalsService } from '../../cash/withdrawals.service';
import type { CustodianService } from '../../custodian/custodian.service';
import type { DocumentsService } from '../../documents/documents.service';
import type { OperationsInsightsService } from '../../insights/operations.service';
import type { PerformanceInsightsService } from '../../insights/performance.service';
import type { ReportsBiInsightsService } from '../../insights/reports-bi.service';
import type { InvestorsService } from '../../investors/investors.service';
import type { LimitsService } from '../../limits/limits.service';
import type { NavService } from '../../nav/nav.service';
import type { OrdersService } from '../../orders/orders.service';
import type { SettlementsService } from '../../operations/settlements.service';
import type { TasksService } from '../../operations/tasks.service';
import type { BenchmarksService } from '../../performance/benchmarks.service';
import type { HoldingsService } from '../../portfolios/holdings.service';
import type { PortfoliosService } from '../../portfolios/portfolios.service';
import type { TransactionsService } from '../../portfolios/transactions.service';
import type { ReconciliationService } from '../../reconciliation/reconciliation.service';

/**
 * The services the datasets read through. Each dataset calls the module's own list or query method, the same one the page calls, so a
 * filter means the same thing in the page and in its export and the permission rules of the module stay where they are.
 */
export interface ExportDeps {
  prisma: PrismaService;
  transactions: TransactionsService;
  portfolios: PortfoliosService;
  holdings: HoldingsService;
  orders: OrdersService;
  investors: InvestorsService;
  applications: ApplicationsService;
  reconciliation: ReconciliationService;
  custodian: CustodianService;
  cashAccounts: CashAccountsService;
  ledger: LedgerService;
  reservations: ReservationsService;
  withdrawals: WithdrawalsService;
  statements: StatementService;
  limits: LimitsService;
  performanceInsights: PerformanceInsightsService;
  benchmarks: BenchmarksService;
  nav: NavService;
  admin: AdminService;
  documents: DocumentsService;
  tasks: TasksService;
  settlements: SettlementsService;
  operationsInsights: OperationsInsightsService;
  reportsBi: ReportsBiInsightsService;
}

import { Logger } from '@nestjs/common';
import { titleCase } from '@nexus/shared';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { ExportHeaderLine } from './export.types';

/** Query parameters that are not filters (the file format and the page's own paging and ordering). */
const NOT_FILTERS = new Set(['format', 'page', 'pageSize', 'sort', 'order']);

const LABELS: Record<string, string> = {
  q: 'Search',
  status: 'Status',
  from: 'From',
  to: 'To',
  portfolioId: 'Portfolio',
  investorId: 'Investor',
  securityId: 'Security',
  accountId: 'Cash account',
  cashAccountId: 'Cash account',
  custodianId: 'Custodian',
  companyId: 'Company',
  actorId: 'Actor',
  ownerId: 'Owner',
  kycStatus: 'KYC status',
  investorType: 'Investor type',
  reconStatus: 'Reconciliation status',
  entityType: 'Record type',
  orgType: 'Organisation type',
  includeSuperseded: 'Include superseded',
  assetClass: 'Asset class',
  sleeve: 'Sleeve',
  factor: 'Factor',
  period: 'Period',
};

/** The filters of a request exactly as the page sent them (what the audit row stores). */
export function rawFilters(query: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) {
    if (NOT_FILTERS.has(k) || v === undefined || v === null || v === '') continue;
    out[k] = Array.isArray(v) ? v.join(',') : String(v);
  }
  return out;
}

const humanLabel = (key: string): string => LABELS[key] ?? titleCase(key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());

/** An enum-looking value (`PENDING_APPROVAL,APPROVED`) in plain words; anything else unchanged. */
const humanValue = (v: string): string => (/^[A-Z][A-Z0-9_]*(,[A-Z][A-Z0-9_]*)*$/.test(v) ? v.split(',').map((p) => titleCase(p)).join(', ') : v);

/**
 * The applied filters as `Label: value` lines for the Excel title block and the PDF. An id (portfolio, investor, account...) is shown by its
 * reference and name. A failed lookup is never an export failure: the raw value is printed instead.
 */
export async function describeFilters(prisma: PrismaService, filters: Record<string, string>): Promise<ExportHeaderLine[]> {
  const log = new Logger('Exports');
  const named = async (key: string, value: string): Promise<string> => {
    try {
      switch (key) {
        case 'portfolioId': {
          const p = await prisma.portfolio.findUnique({ where: { id: value }, select: { ref: true, name: true } });
          return p ? `${p.ref} · ${p.name}` : value;
        }
        case 'investorId': {
          const i = await prisma.investor.findUnique({ where: { id: value }, select: { ref: true, legalName: true } });
          return i ? `${i.ref} · ${i.legalName}` : value;
        }
        case 'accountId':
        case 'cashAccountId': {
          const a = await prisma.cashAccount.findUnique({ where: { id: value }, select: { ref: true, name: true } });
          return a ? `${a.ref} · ${a.name}` : value;
        }
        case 'securityId': {
          const s = await prisma.security.findUnique({ where: { id: value }, select: { ticker: true, name: true } });
          return s ? `${s.ticker} · ${s.name}` : value;
        }
        case 'custodianId':
        case 'companyId': {
          const o = key === 'custodianId' ? await prisma.organisation.findUnique({ where: { id: value }, select: { name: true } }) : await prisma.portfolioCompany.findUnique({ where: { id: value }, select: { name: true } });
          return o?.name ?? value;
        }
        case 'actorId':
        case 'ownerId': {
          if (value === 'me' || value === 'none') return value === 'me' ? 'Me' : 'Unassigned';
          const u = await prisma.user.findUnique({ where: { id: value }, select: { name: true } });
          return u?.name ?? value;
        }
        default:
          return humanValue(value);
      }
    } catch (e) {
      log.warn(`filter label lookup failed for ${key}: ${(e as Error).message}`);
      return value;
    }
  };
  const entries = Object.entries(filters);
  const values = await Promise.all(entries.map(([k, v]) => named(k, v)));
  return entries.map(([k], i) => ({ label: humanLabel(k), value: values[i]! }));
}

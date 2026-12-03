import { z } from 'zod';
import { DOCUMENT_CATEGORY_LABELS, NAV_RUN_STATUS_LABELS, P, titleCase } from '@nexus/shared';
import { catDateTime } from '../export.format';
import { auditQuery, usersQuery } from '../../admin/admin.controller';
import { listSchema as documentListSchema } from '../../documents/documents.controller';
import { navRunListQuerySchema } from '../../nav/nav.dto';
import type { ExportDataset, QueryOf } from '../export.types';
import type { ExportDeps } from './deps';
import { col, label, pagedSource, wholeSource, wide } from './source';

const rolesFilter = z.object({});
const registerFilter = z.object({
  q: z.string().trim().optional(),
  type: z.string().trim().optional(),
  status: z.string().trim().optional(),
  owner: z.string().trim().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date').optional(),
});

/** The recorded detail of an audit event (metadata, before, after) as one JSON text; null when the event recorded none. */
function auditDetail(e: { metadata: unknown; before: unknown; after: unknown }): string | null {
  const parts = Object.fromEntries(Object.entries({ metadata: e.metadata, before: e.before, after: e.after }).filter(([, v]) => v !== null && v !== undefined));
  return Object.keys(parts).length ? JSON.stringify(parts) : null;
}

/** NAV runs, the audit trail, users, roles, documents and the report register. */
export function controlDatasets(d: ExportDeps): ExportDataset<any>[] {
  const navRuns: ExportDataset<QueryOf<typeof navRunListQuerySchema>> = {
    key: 'nav-runs',
    title: 'NAV runs',
    description: 'Valuation runs per portfolio and date: version, status, NAV, gross assets, accrued fees, units, NAV per unit, price coverage and release.',
    permission: P.NAV_READ,
    query: navRunListQuerySchema,
    columns: [
      col('ref', 'Run', 'text', 14),
      col('portfolio', 'Portfolio', 'text', 14),
      wide('portfolioName', 'Portfolio name', 'text', 28),
      col('valuationDate', 'Valuation date', 'date', 13),
      col('version', 'Version', 'number', 9),
      col('status', 'Status', 'text', 13),
      col('mode', 'Mode', 'text', 10),
      col('nav', 'NAV', 'money', 18),
      col('grossAssets', 'Gross assets', 'money', 18),
      col('accruedFees', 'Accrued fees', 'money', 14),
      col('currency', 'Currency', 'text', 9),
      col('unitsOutstanding', 'Units', 'number', 14),
      col('navPerUnit', 'NAV per unit', 'number', 13),
      col('priceCoverage', 'Price coverage', 'percent', 12),
      col('materialExceptions', 'Material exceptions', 'number', 11),
      col('warnExceptions', 'Warnings', 'number', 9),
      col('preparedBy', 'Prepared by', 'text', 18),
      wide('preparedAt', 'Prepared', 'datetime', 20),
      wide('submittedBy', 'Submitted by', 'text', 18),
      col('releasedBy', 'Released by', 'text', 18),
      col('releasedAt', 'Released', 'datetime', 20),
      wide('supersedes', 'Restates', 'text', 14),
      wide('supersededBy', 'Replaced by', 'text', 14),
      wide('correctionReason', 'Correction reason', 'text', 34),
      wide('invalidatedReason', 'Invalidated because', 'text', 34),
    ],
    // the service builds the whole filtered list in memory and slices it: a large page makes that one pass
    rows: (_ctx, q) =>
      pagedSource({
        pageSize: 5000,
        fetch: (page, pageSize) => d.nav.runs({ ...q, page, pageSize }),
        map: (r) => ({
          ref: r.ref,
          portfolio: r.portfolio.ref,
          portfolioName: r.portfolio.name,
          valuationDate: r.valuationDate,
          version: r.version,
          status: label(NAV_RUN_STATUS_LABELS, r.status),
          mode: titleCase(r.mode),
          nav: r.nav,
          grossAssets: r.grossAssets,
          accruedFees: r.accruedFees,
          currency: r.currency,
          unitsOutstanding: r.unitsOutstanding,
          navPerUnit: r.navPerUnit,
          priceCoverage: r.priceCoveragePct,
          materialExceptions: r.openMaterialExceptions,
          warnExceptions: r.openWarnExceptions,
          preparedBy: r.preparedBy.name,
          preparedAt: r.preparedAt,
          submittedBy: r.submittedBy?.name ?? null,
          releasedBy: r.releasedBy?.name ?? null,
          releasedAt: r.releasedAt,
          supersedes: r.supersedes?.ref ?? null,
          supersededBy: r.supersededBy?.ref ?? null,
          correctionReason: r.correctionReason,
          invalidatedReason: r.invalidatedReason,
        }),
      }),
  };

  const audit: ExportDataset<QueryOf<typeof auditQuery>> = {
    key: 'audit-trail',
    title: 'Audit trail',
    description: 'The append-only audit trail: when, who, which action on which record, from which address, with the recorded detail.',
    permission: P.AUDIT_READ,
    query: auditQuery,
    columns: [
      col('createdAt', 'When', 'datetime', 20),
      col('actorEmail', 'Actor', 'text', 28),
      col('actorRole', 'Role', 'text', 20),
      col('action', 'Action', 'text', 30),
      col('entityType', 'Record type', 'text', 20),
      col('entityId', 'Record id', 'text', 28),
      wide('ip', 'Address', 'text', 16),
      wide('detail', 'Detail (JSON)', 'text', 60),
    ],
    rows: (_ctx, q) =>
      pagedSource({
        fetch: (page, pageSize) => d.admin.listAudit({ ...q, page, pageSize }),
        map: (e) => ({
          createdAt: e.createdAt,
          actorEmail: e.actorEmail,
          actorRole: e.actorRole,
          action: e.action,
          entityType: e.entityType,
          entityId: e.entityId,
          ip: e.ip,
          detail: auditDetail(e),
        }),
      }),
  };

  const users: ExportDataset<QueryOf<typeof usersQuery>> = {
    key: 'users',
    title: 'Users',
    description: 'User accounts with organisation, role, status and last sign-in.',
    permission: P.ADMIN_USERS,
    query: usersQuery,
    columns: [
      col('name', 'Name', 'text', 26),
      col('email', 'Email', 'text', 32),
      col('organisation', 'Organisation', 'text', 26),
      col('orgType', 'Organisation type', 'text', 18),
      col('role', 'Role', 'text', 26),
      col('status', 'Status', 'text', 11),
      col('lastLoginAt', 'Last sign-in', 'datetime', 20),
      col('createdAt', 'Created', 'datetime', 20),
    ],
    rows: (_ctx, q) =>
      pagedSource({
        fetch: (page, pageSize) => d.admin.listUsers({ ...q, page, pageSize }),
        map: (u) => ({
          name: u.name,
          email: u.email,
          organisation: u.organisation?.name ?? null,
          orgType: u.organisation ? titleCase(u.organisation.type) : null,
          role: u.role?.name ?? null,
          status: titleCase(u.status),
          lastLoginAt: u.lastLoginAt,
          createdAt: u.createdAt,
        }),
      }),
  };

  const roles: ExportDataset<QueryOf<typeof rolesFilter>> = {
    key: 'roles-access',
    title: 'Roles and access',
    description: 'The access review: every staff role with the permissions it holds, one row per role and permission (pivot it in Excel for a matrix).',
    permission: P.ADMIN_ROLES,
    query: rolesFilter,
    columns: [
      col('role', 'Role', 'text', 28),
      col('roleKey', 'Role key', 'text', 26),
      col('type', 'Type', 'text', 9),
      col('users', 'Users', 'number', 8),
      col('module', 'Module', 'text', 16),
      col('action', 'Permission', 'text', 22),
      col('code', 'Code', 'text', 28),
      wide('description', 'Role description', 'text', 44),
    ],
    rows: () =>
      wholeSource(
        async () => (await d.admin.listRoles()).filter((r) => r.orgType === 'ASSET_MANAGER').sort((a, b) => a.name.localeCompare(b.name)),
        (r) => {
          const base = { role: r.name, roleKey: r.key, type: r.isSystem ? 'System' : 'Custom', users: r.userCount, description: r.description };
          if (!r.permissions.length) return [{ ...base, module: null, action: null, code: null }];
          return [...r.permissions].sort().map((code) => {
            const [module = code, ...rest] = code.split('.');
            return { ...base, module: titleCase(module), action: rest.join('.') || module, code };
          });
        },
      ),
  };

  const documents: ExportDataset<QueryOf<typeof documentListSchema>> = {
    key: 'documents',
    title: 'Document register',
    description: 'Documents with category, status, audience, owner, report date, current version, file and who approved and published them.',
    permission: P.DOCUMENTS_READ,
    query: documentListSchema,
    columns: [
      col('ref', 'Reference', 'text', 14),
      col('title', 'Title', 'text', 40),
      col('category', 'Category', 'text', 22),
      col('status', 'Status', 'text', 14),
      col('audience', 'Audience', 'text', 12),
      col('owner', 'Investor / company', 'text', 28),
      wide('portfolio', 'Portfolio', 'text', 14),
      col('reportDate', 'Report date', 'date', 12),
      col('version', 'Version', 'number', 9),
      wide('fileName', 'File', 'text', 30),
      wide('sizeBytes', 'Size (bytes)', 'number', 13),
      wide('approvedAt', 'Approved', 'datetime', 20),
      wide('publishedAt', 'Published', 'datetime', 20),
      col('createdAt', 'Created', 'datetime', 20),
    ],
    rows: (_ctx, q) =>
      pagedSource({
        fetch: (page, pageSize) => d.documents.list({ ...q, page, pageSize }),
        map: (doc) => {
          const current = doc.versions.find((v) => v.versionNo === doc.currentVersionNo) ?? doc.versions[0];
          return {
            ref: doc.ref,
            title: doc.title,
            category: label(DOCUMENT_CATEGORY_LABELS, doc.category),
            status: titleCase(doc.status),
            audience: titleCase(doc.audience),
            owner: doc.investor?.legalName ?? doc.company?.name ?? null,
            portfolio: doc.portfolio?.ref ?? null,
            reportDate: doc.reportDate,
            version: doc.currentVersionNo,
            fileName: current?.fileName ?? null,
            sizeBytes: current?.sizeBytes ?? null,
            approvedAt: doc.approvedAt,
            publishedAt: doc.publishedAt,
            createdAt: doc.createdAt,
          };
        },
      }),
  };

  const reportRegister: ExportDataset<QueryOf<typeof registerFilter>> = {
    key: 'report-register',
    title: 'Report register',
    description: 'The report library: reports and statements with type, audience, owner, status and last update, filtered as on the page.',
    permission: P.REPORTS_READ,
    query: registerFilter,
    columns: [
      col('ref', 'Reference', 'text', 14),
      col('title', 'Report', 'text', 44),
      col('type', 'Type', 'text', 20),
      col('audience', 'Audience', 'text', 28),
      col('owner', 'Owner', 'text', 24),
      col('status', 'Status', 'text', 12),
      col('updatedAt', 'Updated', 'datetime', 20),
    ],
    // the library page filters its rows in the browser: the same rule here, over the same rows (its latest 500), so the file is what the page shows filtered
    rows: (_ctx, q) =>
      wholeSource(
        async () => {
          const needle = q.q?.toLowerCase();
          return (await d.reportsBi.library()).reports.filter((r) => {
            const day = catDateTime(r.updatedAt).slice(0, 10);
            return (
              (!needle || `${r.title} ${r.ref} ${r.audience} ${r.owner} ${r.type}`.toLowerCase().includes(needle)) &&
              (!q.type || r.type === q.type) &&
              (!q.status || r.status === q.status) &&
              (!q.owner || r.owner === q.owner) &&
              (!q.from || day >= q.from) &&
              (!q.to || day <= q.to)
            );
          });
        },
        (r) => ({ ref: r.ref, title: r.title, type: r.type, audience: r.audience, owner: r.owner, status: r.status, updatedAt: r.updatedAt }),
      ),
  };

  return [navRuns, audit, users, roles, documents, reportRegister];
}

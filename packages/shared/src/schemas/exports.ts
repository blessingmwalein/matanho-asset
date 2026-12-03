import { z } from 'zod';

/**
 * Exports (QA wave Q1): one registry on the API (`apps/api/src/modules/exports`), one menu on the web (`components/os/export-menu.tsx`).
 *
 *   GET /exports/datasets                       the datasets the caller may export        ExportDatasetsResponse
 *   GET /exports/:dataset?format=csv|xlsx|pdf   the FULL filtered result as a file (the dataset's own filters: q, status, from, to, ...)
 *                                               200 file | 204 nothing matches | 400 unknown dataset / format / filter | 403 | 413 too many rows
 */

export const EXPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = { csv: 'CSV', xlsx: 'Excel (.xlsx)', pdf: 'PDF' };
export const EXPORT_FORMAT_EXTENSIONS: Record<ExportFormat, string> = { csv: 'csv', xlsx: 'xlsx', pdf: 'pdf' };
export const EXPORT_FORMAT_MIME: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** Hard limits. A file is always the full filtered result, never the visible page, so beyond these the caller must narrow the filters. */
export const EXPORT_LIMITS = { maxRows: 100_000, maxPdfRows: 5_000 } as const;

export const EXPORT_COLUMN_TYPES = ['text', 'number', 'money', 'percent', 'date', 'datetime'] as const;
export type ExportColumnType = (typeof EXPORT_COLUMN_TYPES)[number];

/** Dataset keys (the `dataset` prop of the web menu is checked against this list). */
export const EXPORT_DATASET_KEYS = [
  'trades',
  'orders',
  'holdings',
  'portfolios',
  'investors',
  'onboarding',
  'reconciliation-exceptions',
  'custodian-submissions',
  'cash-ledger',
  'cash-reservations',
  'cash-withdrawals',
  'cash-statements',
  'limit-book',
  'risk-contributors',
  'performance-attribution',
  'benchmark-register',
  'nav-runs',
  'audit-trail',
  'users',
  'roles-access',
  'documents',
  'report-register',
  'private-markets',
  'operations-tasks',
  'operations-settlements',
  'operations-runbook',
] as const;
export type ExportDatasetKey = (typeof EXPORT_DATASET_KEYS)[number];

export interface ExportDatasetInfo {
  key: ExportDatasetKey;
  title: string;
  description: string;
  /** Formats offered for this dataset (all three today). */
  formats: ExportFormat[];
  maxRows: number;
  maxPdfRows: number;
}

export interface ExportDatasetsResponse {
  data: ExportDatasetInfo[];
}

/** The only query parameter the export route owns; every other parameter is a filter of the dataset. */
export const exportFormatQuerySchema = z.object({ format: z.enum(EXPORT_FORMATS, { error: 'Choose a format: csv, xlsx or pdf' }).default('csv') });

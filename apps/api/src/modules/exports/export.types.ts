import type { z } from 'zod';
import type { ExportColumnType, ExportDatasetKey, Permission } from '@nexus/shared';
import type { RequestContext } from '../../common/auth/request-context';

/**
 * One cell as a dataset produces it. Dates are `YYYY-MM-DD` strings (or a Date), datetimes an ISO string (or a Date), money and
 * numbers a decimal string straight from the service (never a float that was rounded on the way) or a number.
 */
export type ExportCell = string | number | boolean | Date | null | undefined;
export type ExportRow = Record<string, ExportCell>;

export interface ExportColumn {
  /** Key of the value in the row the dataset yields. */
  key: string;
  header: string;
  type: ExportColumnType;
  /** Excel column width in characters; also the relative width of the column in the PDF. Defaults by type. */
  width?: number;
  /** `false` keeps the column out of the PDF only (a wide dataset prints its key columns; CSV and Excel carry all of them). */
  pdf?: boolean;
}

/** A page of source rows. `total` is the size of the whole filtered result and must be set on the first chunk (the caps are checked before a byte is sent). */
export interface ExportChunk {
  rows: ExportRow[];
  total?: number;
}

/** One `Label: value` line of the header block (the title area of the Excel sheet and the PDF). */
export interface ExportHeaderLine {
  label: string;
  value: string;
}

/**
 * What a writer prints: the columns and the block of lines above the table. Every dataset gets the default (its own columns; the report
 * title, generation stamp, applied filters and row count) and may reshape it through `ExportDataset.layout`.
 */
export interface ExportLayout {
  columns: ExportColumn[];
  headerBlock: ExportHeaderLine[];
  /** Print the header block above the table in the CSV as well. Off by default: a CSV stays a clean table for import. */
  csvHeaderBlock?: boolean;
}

export interface ExportLayoutContext {
  dataset: { key: ExportDatasetKey; title: string };
  filters: ExportHeaderLine[];
  generatedAt: Date;
  generatedBy: string;
}

/** The parsed filters of a dataset: the output type of its query schema. */
export type QueryOf<S extends z.ZodType> = z.output<S>;

export interface ExportDataset<Q = Record<string, unknown>> {
  key: ExportDatasetKey;
  title: string;
  description: string;
  /** Holding ANY of these permissions lets the caller export it: the same permission(s) that let them read the page (403 otherwise). */
  permission: Permission | Permission[];
  /** The filters the page sends: the module's own list schema, so a filter means the same thing in the page and in its export. */
  query: z.ZodType<Q>;
  columns: ExportColumn[] | ((ctx: RequestContext, q: Q) => ExportColumn[] | Promise<ExportColumn[]>);
  /**
   * The rows, a page at a time, from the module's own list / query logic. The first chunk carries `total`. A source that has no paging
   * (the service returns everything) yields one chunk.
   */
  rows(ctx: RequestContext, q: Q): AsyncGenerator<ExportChunk, void, void>;
  /**
   * Optional reshaping of the output: reorder, rename or drop columns, add lines to the header block. It cannot invent values (columns
   * point at keys of the rows). Hook for the client's own report templates (cash, NX-016) so one can be applied without touching the registry.
   */
  layout?: (base: ExportLayout, info: ExportLayoutContext) => ExportLayout;
}

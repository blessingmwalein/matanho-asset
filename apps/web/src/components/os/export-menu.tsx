'use client';

import * as React from 'react';
import { ChevronDown, Download, FileSpreadsheet, FileText, FileType } from 'lucide-react';
import { toast } from 'sonner';
import { EXPORT_FORMATS, EXPORT_FORMAT_LABELS, type ExportDatasetKey, type ExportFormat } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { exportErrorMessage, formatBytes, runExport, useExportDataset, type ExportParams } from '@/lib/export';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/menus';
import { OsButton } from '@/components/os/os-ui';

const ICONS: Record<ExportFormat, React.ComponentType<{ className?: string }>> = { csv: FileText, xlsx: FileSpreadsheet, pdf: FileType };
const HINTS: Record<ExportFormat, string> = { csv: 'Plain table, opens anywhere', xlsx: 'Formatted workbook, real numbers', pdf: 'Print-ready report' };

export interface ExportMenuProps {
  /** Which registered dataset to export (`@nexus/shared` EXPORT_DATASET_KEYS). The menu hides itself when the signed-in user may not export it. */
  dataset: ExportDatasetKey;
  /** The page's current filters (search, status, dates, ids, sort). The file is the whole filtered result: paging is dropped. */
  params?: ExportParams;
  /** Button text. Default "Export". */
  label?: string;
  /** A smaller button for toolbars inside a card; page headers use the default size. */
  compact?: boolean;
  /** Greys the button out (for instance while the page's own data is still loading). */
  disabled?: boolean;
  /** Where the menu opens relative to the button. Default `end` (right edge). */
  align?: 'start' | 'end';
  className?: string;
}

/**
 * Export button with a CSV / Excel / PDF menu, used on every register and report page. It fetches the file through the same-origin API
 * layer (cookie auth), shows progress in the button and a toast, maps 400, 403 and 413 to plain sentences, never opens a window, and
 * does not render when the dataset is not in `/exports/datasets` for this user. Amounts in the file are in each record's own currency
 * (the display-currency switch does not apply to files). Keyboard: Enter or Space opens the menu, arrows move, Enter picks, Escape closes.
 */
export function ExportMenu({ dataset, params, label = 'Export', compact, disabled, align = 'end', className }: ExportMenuProps) {
  const { info, loading } = useExportDataset(dataset);
  const [busy, setBusy] = React.useState<ExportFormat | null>(null);
  const [bytes, setBytes] = React.useState(0);
  const abort = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => abort.current?.abort(), []);

  // not allowed (or the list could not be loaded): no button at all
  if (!loading && !info) return null;
  const title = info?.title ?? 'data';

  const start = async (format: ExportFormat) => {
    if (busy) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy(format);
    setBytes(0);
    const id = toast.loading(`Preparing ${EXPORT_FORMAT_LABELS[format]} export of ${title.toLowerCase()}…`);
    try {
      const out = await runExport({ dataset, format, params, signal: ctl.signal, onProgress: setBytes });
      if (out.kind === 'empty') toast.info('Nothing to export', { id, description: 'No rows match the current filters.' });
      else toast.success(`${EXPORT_FORMAT_LABELS[format]} file ready`, { id, description: `${out.filename} · ${formatBytes(out.bytes)}` });
    } catch (e) {
      if ((e as Error).name === 'AbortError') toast.dismiss(id);
      else toast.error(`${title} export failed`, { id, description: exportErrorMessage(e, title) });
    } finally {
      abort.current = null;
      setBusy(null);
    }
  };

  const progress = busy ? `Exporting${bytes ? ` · ${formatBytes(bytes)}` : '…'}` : null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled || loading || !!busy}>
          <OsButton aria-label={`Export ${title}`} loading={!!busy} disabled={disabled || loading} className={cn(compact && 'h-9 gap-1.5 rounded-[10px] px-3.5 text-[13px] [&_svg]:size-[15px]', className)}>
            {!busy && <Download aria-hidden />}
            {progress ?? label}
            {!busy && <ChevronDown aria-hidden className="opacity-60" />}
          </OsButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="min-w-[250px]">
          <DropdownMenuLabel>Export {title.toLowerCase()}</DropdownMenuLabel>
          {EXPORT_FORMATS.map((f) => {
            const Icon = ICONS[f];
            return (
              <DropdownMenuItem key={f} disabled={!!busy} onSelect={() => void start(f)} className="items-start gap-2.5 py-2">
                <Icon className="mt-0.5" />
                <span className="flex flex-col">
                  <span className="text-[13px] font-semibold text-foreground">{EXPORT_FORMAT_LABELS[f]}</span>
                  <span className="text-[11.5px] text-muted-foreground">{HINTS[f]}</span>
                </span>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <div className="px-2.5 pb-1.5 pt-1 text-[11.5px] leading-snug text-muted-foreground">The whole filtered result, not just this page, in each record&apos;s own currency.</div>
        </DropdownMenuContent>
      </DropdownMenu>
      <span role="status" aria-live="polite" className="sr-only">
        {busy ? `Preparing ${EXPORT_FORMAT_LABELS[busy]} export of ${title}` : ''}
      </span>
    </>
  );
}

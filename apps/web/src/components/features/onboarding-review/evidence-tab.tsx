'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import { formatBytes, formatDate } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { DocumentPreviewPanel } from '@/components/nx/blocks';
import { OsButton } from '@/components/os/os-ui';
import { buildEvidence, evidenceCounts, fileTag, plural, type EvidenceItem } from './case-model';
import { CardHead, Pill, softButton } from './case-ui';
import type { ApplicationDetail, ApplicationDoc } from './types';

/** Wizard step the applicant is sent back to for evidence (index into ONBOARDING_STEPS: "Evidence"). */
export const EVIDENCE_STEP = 4;

interface PreviewSel {
  docId: string;
  versionNo: number;
}

/** The version row of a document (current one by default). */
const versionOf = (doc: ApplicationDoc, versionNo?: number) => doc.versions.find((v) => v.versionNo === (versionNo ?? doc.currentVersionNo)) ?? doc.versions[0];

const requestText = (it: EvidenceItem) =>
  it.rejected && !it.doc
    ? `Please upload a replacement for ${it.title}. The previous file could not be accepted.`
    : `Please upload ${it.title}${it.help ? ` (${it.help.replace(/\.$/, '')})` : ''}.`;

/**
 * Evidence & previews: one card per evidence slot (and any extra upload) with the received / missing status,
 * an in-place preview of the ORIGINAL stored file (access is enforced by the API) and a request that goes through
 * the existing "request information" action.
 */
export function EvidenceTab({ app, canRequest, requestTitle, onRequest }: { app: ApplicationDetail; canRequest: boolean; requestTitle: string; onRequest: (text: string) => void }) {
  const items = React.useMemo(() => buildEvidence(app), [app]);
  const counts = evidenceCounts(items);
  const [sel, setSel] = React.useState<PreviewSel | null>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);

  const previewDoc = sel ? (app.documents.find((d) => d.id === sel.docId) ?? null) : null;
  React.useEffect(() => {
    if (sel) panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [sel?.docId]); // eslint-disable-line react-hooks/exhaustive-deps

  const requestAll = () =>
    onRequest(counts.missingRequired.length ? `Please upload the following required evidence:\n${counts.missingRequired.map((m) => `- ${m.title}`).join('\n')}` : '');

  return (
    <div className="grid gap-4 rounded-[18px] border border-[#e1e7f0] bg-white p-[18px]">
      <CardHead
        eyebrow="Supporting documents"
        title="Applicant evidence with in-place preview"
        sub={`Preview opens the exact file the applicant uploaded. Request sends an information request for that item. ${counts.requiredReceived}/${counts.requiredTotal} required items received, ${plural(counts.receivedTotal, 'file')} on record.`}
        right={
          <OsButton tone="secondary" disabled={!canRequest} title={canRequest ? undefined : requestTitle} onClick={requestAll}>
            Request evidence
          </OsButton>
        }
      />

      {sel && previewDoc && (
        <div ref={panelRef} className="rounded-[14px] border border-[#cfdcfb] bg-[#f6f9ff] p-3.5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="os-eyebrow">Preview</div>
              <div className="mt-1 truncate text-[14px] font-extrabold text-black">{previewDoc.title}</div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {previewDoc.versions.length > 1 &&
                previewDoc.versions
                  .slice()
                  .sort((a, b) => a.versionNo - b.versionNo)
                  .map((v) => (
                    <button
                      key={v.versionNo}
                      type="button"
                      aria-pressed={sel.versionNo === v.versionNo}
                      onClick={() => setSel({ docId: previewDoc.id, versionNo: v.versionNo })}
                      className={cn('num h-8 rounded-[9px] border px-2.5 text-[12.5px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-primary/40', sel.versionNo === v.versionNo ? 'border-[#245cff] bg-[#245cff] text-white' : 'border-[#dde4ed] bg-white text-[#2e3a4d] hover:bg-[#f9fbfd]')}
                    >
                      v{v.versionNo}
                    </button>
                  ))}
              <button type="button" onClick={() => setSel(null)} className={cn(softButton, 'h-8 px-3 text-[12.5px]')}>
                <X className="size-3.5" /> Close preview
              </button>
            </div>
          </div>
          <DocumentPreviewPanel
            key={`${previewDoc.id}-${sel.versionNo}`}
            doc={{ id: previewDoc.id, title: previewDoc.title, mimeType: versionOf(previewDoc, sel.versionNo)?.mimeType, fileName: versionOf(previewDoc, sel.versionNo)?.fileName, version: sel.versionNo }}
            height={560}
          />
          <p className="mt-2 text-[12px] text-[#6d7a8f]">
            {previewDoc.ref} · version {sel.versionNo} of {previewDoc.versions.length} · {formatBytes(versionOf(previewDoc, sel.versionNo)?.sizeBytes)}. Replacements keep every earlier version.
          </p>
        </div>
      )}

      <ul className="grid gap-3 @[760px]:grid-cols-2">
        {items.map((it) => {
          const v = it.doc ? versionOf(it.doc) : undefined;
          const received = !!it.doc;
          const line = received
            ? `Received ${formatDate(v?.createdAt ?? it.doc!.createdAt)} · ${v?.fileName ?? it.doc!.title}${it.doc!.currentVersionNo > 1 ? ` · v${it.doc!.currentVersionNo}` : ''}`
            : it.rejected
              ? 'Rejected · a replacement is needed'
              : `${it.required ? 'Required' : 'Optional'} · Not received`;
          const tag = received ? <Pill tone="green">Received</Pill> : it.rejected ? <Pill tone="red">Rejected</Pill> : it.required ? <Pill tone="red">Missing</Pill> : <Pill tone="grey">Optional</Pill>;
          return (
            <li key={it.key} className="flex min-w-0 items-center gap-3 rounded-[14px] border border-[#e1e7f0] bg-white p-3.5">
              <div className="grid size-[46px] shrink-0 place-items-center rounded-[12px] bg-[#eef3ff] text-[12.5px] font-extrabold text-[#2052dc]">{fileTag(it.doc)}</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-extrabold text-black" title={it.title}>
                  {it.title}
                </div>
                <div className="mt-0.5 truncate text-[13px] text-[#6d7a8f]" title={line}>
                  {line}
                </div>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={softButton}
                    disabled={!received}
                    title={received ? 'Preview the uploaded file' : 'No file has been received for this item yet'}
                    onClick={() => it.doc && setSel({ docId: it.doc.id, versionNo: it.doc.currentVersionNo })}
                  >
                    Preview
                  </button>
                  <button type="button" className={softButton} disabled={!canRequest} title={canRequest ? `Ask the applicant for: ${it.title}` : requestTitle} onClick={() => onRequest(requestText(it))}>
                    Request
                  </button>
                </div>
              </div>
              <div className="shrink-0 self-start sm:self-center">{tag}</div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

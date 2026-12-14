'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ClipboardX, Lock } from 'lucide-react';
import { P } from '@nexus/shared';
import { useCan } from '@/lib/session';
import { EmptyState } from '@/components/nx/layout';
import { OsButton, OsCard, OsCardBody, OsPageHeader } from '@/components/os/os-ui';
import { PageImportPanel } from '@/components/features/market-data/page-import-dialog';
import { type CapturePayload } from '@/components/features/market-data/types';

const MAX_CAPTURE_CHARS = 400_000;

/** Reads the capture the bookmarklet put in the address fragment. Anything that is not the expected shape is refused; the page never renders the captured markup, only the server's reading of it. */
function readFragment(hash: string): CapturePayload | 'none' | 'invalid' {
  const raw = hash.replace(/^#/, '');
  if (!raw) return 'none';
  try {
    const p = JSON.parse(decodeURIComponent(raw)) as Partial<CapturePayload>;
    if (p.v !== 1 || typeof p.html !== 'string' || !p.html || p.html.length > MAX_CAPTURE_CHARS || typeof p.url !== 'string' || typeof p.capturedAt !== 'string') return 'invalid';
    return { v: 1, html: p.html, url: p.url.slice(0, 500), title: typeof p.title === 'string' ? p.title.slice(0, 300) : '', capturedAt: p.capturedAt };
  } catch {
    return 'invalid';
  }
}

/**
 * Where the "Capture African Financials page" bookmark lands: the price tables the person's own browser read from the page they were looking
 * at, previewed and imported with the same checks as an uploaded page. The address fragment is removed from the address bar as soon as it
 * is read, so the data does not stay in the history.
 */
export default function Page() {
  const router = useRouter();
  const can = useCan();
  const [state, setState] = React.useState<CapturePayload | 'none' | 'invalid' | null>(null);

  // read once: the effect runs twice in development (Strict Mode) and the fragment is already gone the second time
  const read = React.useRef<CapturePayload | 'none' | 'invalid' | undefined>(undefined);
  React.useEffect(() => {
    if (read.current === undefined) {
      read.current = readFragment(window.location.hash);
      if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    }
    setState(read.current);
  }, []);

  const back = () => router.push('/internal/admin/settings');

  return (
    <>
      <OsPageHeader eyebrow="Market data" title="Import from your browser capture" description="The prices you captured from African Financials in your own browser. Check the preview, then import." />
      {!can(P.MARKET_IMPORT) ? (
        <OsCard>
          <EmptyState icon={<Lock />} title="You need the Market Import permission" description="Ask an administrator to give your role the Market Import permission, then capture the page again." />
        </OsCard>
      ) : state === null ? null : state === 'none' || state === 'invalid' ? (
        <OsCard>
          <EmptyState
            icon={<ClipboardX />}
            title={state === 'none' ? 'No capture received' : 'That capture could not be read'}
            description={
              state === 'none'
                ? 'Open the African Financials ZSE or VFEX share-prices page and click the "Capture African Financials page" bookmark there. If you were signed out, sign in and click the bookmark again.'
                : 'The captured data was incomplete or too large. Click the bookmark again on the share-prices page, or use Import page with a saved copy of the page.'
            }
            action={
              <OsButton asChild>
                <Link href="/internal/admin/settings">Back to Settings</Link>
              </OsButton>
            }
          />
        </OsCard>
      ) : (
        <OsCard>
          <OsCardBody>
            <PageImportPanel mode={{ kind: 'capture', payload: state }} onClose={back} footerClassName="!mx-0 !mb-0 rounded-b-[12px]" />
          </OsCardBody>
        </OsCard>
      )}
    </>
  );
}

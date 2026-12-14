'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { Bookmark, Copy } from 'lucide-react';
import { OsButton } from '@/components/os/os-ui';

/** The page that receives a capture (the payload travels in the URL fragment, which the browser never sends to any server). */
export const CAPTURE_PATH = '/internal/admin/settings/market-capture';

/**
 * The bookmarklet: a one-line script the person keeps in their own browser. When THEY click it on an African Financials share-prices page it
 * reads the price table and the small rate/index tables from that page and opens `CAPTURE_PATH` of this app in a new tab, where the person
 * sees the same preview as for an uploaded page and confirms the import. It carries no token and no secret, it never runs by itself, and it
 * refuses to run on any other site. (No `#` or `%` characters in the code: both break a `javascript:` address.)
 */
export function bookmarkletSource(origin: string): string {
  const code =
    `(function(){var A=${JSON.stringify(origin)};` +
    `if(!/(^|\\.)africanfinancials\\.com$/.test(location.hostname)){alert('Open the African Financials ZSE or VFEX share prices page first, then click this bookmark.');return}` +
    `var t=[].slice.call(document.querySelectorAll('table')).filter(function(x){return x.querySelector('tbody.wpv-loop')});` +
    `if(!t.length){alert('No price table was found on this page. Wait for the page to finish loading and click the bookmark again.');return}` +
    `var p={v:1,title:document.title,url:location.origin+location.pathname,capturedAt:new Date().toISOString(),html:t.map(function(x){return x.outerHTML}).join(String.fromCharCode(10))};` +
    `var w=window.open(A+${JSON.stringify(CAPTURE_PATH)}+String.fromCharCode(35)+encodeURIComponent(JSON.stringify(p)),'_blank');` +
    `if(!w){alert('Your browser blocked the new tab. Allow pop-ups for this site and click the bookmark again.')}})();`;
  return `javascript:${code}`;
}

/** The draggable "Capture African Financials page" bookmark and its instructions. Built for the address this app is opened from. */
export function CaptureBookmarklet() {
  const ref = React.useRef<HTMLAnchorElement>(null);
  const [origin, setOrigin] = React.useState('');
  React.useEffect(() => setOrigin(window.location.origin), []);
  const code = origin ? bookmarkletSource(origin) : '';
  // React refuses a javascript: address in an href prop, so the bookmark address is set on the element itself
  React.useEffect(() => {
    if (ref.current && code) ref.current.setAttribute('href', code);
  }, [code]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success('Bookmark code copied', { description: 'Create a new bookmark and paste it as the address (URL).' });
    } catch {
      toast.error('Could not copy. Drag the button to your bookmarks bar instead.');
    }
  };

  return (
    <details className="rounded-[12px] border border-[#e1e7f0] px-4 py-3 text-[12.5px] leading-relaxed text-[#44516b]" data-testid="capture-bookmarklet">
      <summary className="cursor-pointer text-[13px] font-bold text-foreground">Capture from your own browser (one click, no file)</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          Drag this button onto your bookmarks bar (or copy the code and make a bookmark with it as the address):
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <a
              ref={ref}
              draggable
              onClick={(e) => {
                e.preventDefault();
                toast.message('Drag this button to your bookmarks bar', { description: 'Then open the African Financials page and click the bookmark there.' });
              }}
              className="inline-flex h-9 cursor-grab items-center gap-1.5 rounded-md border border-[#245cff] bg-[#eef3ff] px-3 text-[12.5px] font-bold text-[#245cff] hover:bg-[#e2ebff]"
            >
              <Bookmark className="size-3.5" /> Capture African Financials page
            </a>
            <OsButton onClick={copy} disabled={!code}>
              <Copy /> Copy bookmark code
            </OsButton>
          </div>
        </li>
        <li>Open the African Financials ZSE or VFEX share-prices page, then click the bookmark.</li>
        <li>A new tab opens here with a preview of the prices. Check it and press Import. Nothing is saved before you do.</li>
      </ol>
      <p className="mt-2 text-[11.5px] text-[#6d7a8f]">
        The bookmark only runs when you click it, on africanfinancials.com. It reads the price table and the rate and index tables on that page and sends nothing anywhere except this app (the data travels in the address of the new tab). Made for {origin || 'this address'}. If the site&apos;s security settings stop bookmarks from running, use Import page instead.
      </p>
    </details>
  );
}

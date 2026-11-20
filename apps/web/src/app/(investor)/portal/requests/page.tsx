'use client';

import * as React from 'react';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/nx/layout';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/controls';
import { RequestsTab, SignaturesTab, usePortalSignatures } from '@/components/features/portal/requests-view';

function RequestsInner() {
  const params = useSearchParams();
  const [tab, setTab] = React.useState(params.get('tab') === 'signatures' ? 'signatures' : 'requests');
  const sig = usePortalSignatures();
  const pending = sig.data?.pending ?? 0;

  // notification deep links: ?tab=signatures&signature=<id> or ?request=<id>
  React.useEffect(() => {
    if (params.get('tab') === 'signatures') setTab('signatures');
    else if (params.get('request')) setTab('requests');
  }, [params]);

  return (
    <div>
      <PageHeader eyebrow="Investor relations" title="Requests & signatures" description="Ask your Matanho relationship team a question and follow the conversation, and acknowledge documents they ask you to sign." />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="requests">My requests</TabsTrigger>
          <TabsTrigger value="signatures">
            Signatures
            {pending > 0 && <span className="num rounded-full bg-warning-soft px-1.5 text-[11px] font-bold text-warning">{pending}</span>}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="requests">
          <RequestsTab initialId={params.get('request')} />
        </TabsContent>
        <TabsContent value="signatures">
          <SignaturesTab highlightId={params.get('signature')} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function RequestsPage() {
  return (
    <Suspense fallback={null}>
      <RequestsInner />
    </Suspense>
  );
}

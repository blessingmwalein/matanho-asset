import { OsPageHeader } from '@/components/os/os-ui';
import { AuditTrail } from '@/components/features/audit/audit-trail';

export const metadata = { title: 'Audit' };

export default function Page() {
  return (
    <>
      <OsPageHeader eyebrow="Immutable audit trail" title="Audit" description="Every business event, access denial and document access is recorded with who, what and when. The trail is append-only: a database rule rejects edits and deletes." />
      <AuditTrail />
    </>
  );
}

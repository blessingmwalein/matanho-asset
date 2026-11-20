import type { OpsPriority, ServiceRequestStatus, SignatureStatus } from '@nexus/shared';
import { SettingsService } from '../modules/settings/settings.service';
import { computeNextRun } from '../modules/schedules/schedule-calc';
import type { SeedContext } from './seed-context';

const HOUR = 3_600_000;
const ROLE: Record<string, string> = {
  'admin@matanho.example': 'ADMIN',
  'am@matanho.example': 'ASSET_MANAGER',
  'compliance@matanho.example': 'COMPLIANCE',
  'ops@matanho.example': 'OPERATIONS',
};
const ROLE_OF = (email: string) => ROLE[email] ?? 'INVESTOR_USER';

interface Msg {
  /** the author's email (an investor user for investor messages, staff otherwise) */
  by: string;
  /** hours after the request was opened */
  at: number;
  body: string;
  internal?: boolean;
}
interface RequestSeed {
  investorUser: string; // an email whose organisation is the investor (also the opener)
  subject: string;
  category: string;
  priority: OpsPriority;
  status: ServiceRequestStatus;
  owner?: string;
  /** hours ago the request was opened */
  ago: number;
  /** hours after opening that it was resolved / closed */
  resolvedAfter?: number;
  msgs: Msg[];
}

const REQUESTS: RequestSeed[] = [
  {
    investorUser: 'finance@horizon.example',
    subject: 'Update bank instructions for distributions',
    category: 'Account details',
    priority: 'HIGH',
    status: 'WAITING_CLIENT',
    owner: 'am@matanho.example',
    ago: 72,
    msgs: [
      { by: 'finance@horizon.example', at: 0, body: 'Our custodian bank has changed. Please update the bank account used for distributions to the Horizon Pension Fund. The new details will follow once you confirm what you need.' },
      { by: 'am@matanho.example', at: 2, internal: true, body: 'Bank change request. Verify by call-back to the registered contact before changing anything (policy: never act on an email alone).' },
      { by: 'am@matanho.example', at: 3, body: 'Thank you, Chipo. Before we change payment instructions we need a signed letter on company letterhead from two authorised signatories, and we will call your registered contact to verify. Please reply here once the letter is ready.' },
    ],
  },
  {
    investorUser: 'trustee@horizon.example',
    subject: 'Question on the management fee line in the latest statement',
    category: 'Statement or report',
    priority: 'NORMAL',
    status: 'IN_PROGRESS',
    owner: 'am@matanho.example',
    ago: 50,
    msgs: [
      { by: 'trustee@horizon.example', at: 0, body: 'The management fee on the latest statement looks higher than the previous period. Could you explain how it was calculated?' },
      { by: 'am@matanho.example', at: 5, body: 'Thanks Blessing. We are checking the calculation against the fee schedule and will confirm shortly.' },
      { by: 'trustee@horizon.example', at: 20, body: 'Thanks. Could you also confirm whether the fee is charged on average or closing value?' },
      { by: 'ops@matanho.example', at: 22, internal: true, body: 'Confirm the fee basis against the investment management agreement before replying, and check the valuation points used for the period.' },
    ],
  },
  {
    investorUser: 'investments@horizon.example',
    subject: 'Funding date for the capital call',
    category: 'Capital call',
    priority: 'URGENT',
    status: 'RESOLVED',
    owner: 'ops@matanho.example',
    ago: 216,
    resolvedAfter: 6,
    msgs: [
      { by: 'investments@horizon.example', at: 0, body: 'Can you confirm the funding date and where to send the wire for the latest capital call?' },
      { by: 'ops@matanho.example', at: 1, body: 'Funding is due by the date on the notice, and the wire details are on the notice in your Capital page. Please quote the call reference on the payment.' },
      { by: 'investments@horizon.example', at: 4, body: 'Thanks, we have sent the wire today.' },
      { by: 'ops@matanho.example', at: 6, body: 'Received and matched. Marking this as resolved.' },
    ],
  },
  {
    investorUser: 'treasury@cedar.example',
    subject: 'Copy of the latest audited financials',
    category: 'Documents',
    priority: 'NORMAL',
    status: 'OPEN',
    ago: 5,
    msgs: [{ by: 'treasury@cedar.example', at: 0, body: 'Please send us a copy of the most recent audited financial statements for the fund we are invested in.' }],
  },
  {
    investorUser: 'treasury@cedar.example',
    subject: 'Add a treasury analyst to the portal',
    category: 'Account details',
    priority: 'HIGH',
    status: 'OPEN',
    ago: 60,
    msgs: [{ by: 'treasury@cedar.example', at: 0, body: 'We would like to add a member of our treasury team as a portal user with read access. We will send the authority letter separately.' }],
  },
  {
    investorUser: 'finance@horizon.example',
    subject: 'Preferred format for statements',
    category: 'General',
    priority: 'LOW',
    status: 'CLOSED',
    owner: 'am@matanho.example',
    ago: 528,
    resolvedAfter: 72,
    msgs: [
      { by: 'finance@horizon.example', at: 0, body: 'Can statements be delivered as PDF rather than a web page?' },
      { by: 'am@matanho.example', at: 30, body: 'You can print any statement to PDF from the portal viewer. A PDF download option is on our list.' },
      { by: 'finance@horizon.example', at: 50, body: 'Thanks, printing to PDF is fine for now.' },
    ],
  },
];

interface SignatureSeed {
  investorUser: string;
  title: string;
  instructions: string;
  status: SignatureStatus;
  /** link a published document of this investor (title becomes "Acknowledge receipt: <document title>") */
  linkDocument?: boolean;
  /** days from today (negative = past) */
  dueIn?: number;
  requestedBy: string;
  /** days ago it was requested */
  ago: number;
  signedBy?: string;
  declinedReason?: string;
}

const SIGNATURES: SignatureSeed[] = [
  { investorUser: 'finance@horizon.example', title: 'Acknowledge receipt', instructions: 'Please read the linked document and acknowledge that you have received it.', status: 'PENDING', linkDocument: true, dueIn: 7, requestedBy: 'am@matanho.example', ago: 2 },
  { investorUser: 'finance@horizon.example', title: 'Annual authorised signatory declaration', instructions: 'Confirm that the authorised signatories on file for the pension fund are unchanged.', status: 'SIGNED', requestedBy: 'am@matanho.example', ago: 9, signedBy: 'finance@horizon.example' },
  { investorUser: 'finance@horizon.example', title: 'Subscription form refresh', instructions: 'Please confirm the details on the refreshed subscription form.', status: 'EXPIRED', dueIn: -3, requestedBy: 'am@matanho.example', ago: 14 },
  { investorUser: 'treasury@cedar.example', title: 'Fee notice acknowledgement', instructions: 'Please confirm that you have received the fee notice for the coming year.', status: 'PENDING', dueIn: 5, requestedBy: 'ops@matanho.example', ago: 1 },
  { investorUser: 'treasury@cedar.example', title: 'Reporting preferences side letter', instructions: 'Please acknowledge the reporting preferences agreed with your relationship manager.', status: 'DECLINED', requestedBy: 'am@matanho.example', ago: 6, declinedReason: 'Our compliance team needs to review this first.' },
];

/**
 * Service desk demo data (Phase 3 · Wave D2). Each section is idempotent and skipped when its table already has rows:
 * service requests with two-way threads (one internal note, mixed status and priority, one SLA breach that is real because
 * nobody answered), signature requests (pending, signed, declined, expired) and two report schedules whose next run is in
 * the future. No report runs are invented. Dates are relative to the day the seed runs.
 */
export async function seedServiceDesk(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  const settings = ctx.app.get(SettingsService, { strict: false });
  const sla = await settings.get('servicedesk.sla');

  const users = new Map<string, { id: string; name: string }>();
  const user = async (email: string) => {
    const hit = users.get(email);
    if (hit) return hit;
    const u = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true } });
    if (!u) throw new Error(`Seed user ${email} not found (run the core demo seed first)`);
    users.set(email, u);
    return u;
  };
  const investors = new Map<string, { id: string; organisationId: string }>();
  const investorOf = async (email: string) => {
    const hit = investors.get(email);
    if (hit) return hit;
    const inv = await prisma.investor.findFirst({ where: { isHouse: false, organisation: { memberships: { some: { user: { email } } } } }, select: { id: true, organisationId: true } });
    if (!inv) throw new Error(`No investor found for ${email}`);
    investors.set(email, inv);
    return inv;
  };
  const am = await prisma.organisation.findFirst({ where: { type: 'ASSET_MANAGER' }, select: { id: true } });
  const event = async (email: string, entityType: string, entityId: string, action: string, createdAt: Date, after: unknown, before?: unknown, metadata?: Record<string, unknown>) =>
    prisma.auditEvent.create({ data: { actorId: email ? (await user(email)).id : null, actorEmail: email || null, actorRole: email ? ROLE_OF(email) : null, entityType, entityId, action, before: before as never, after: after as never, metadata: metadata as never, createdAt } });

  // ── service requests ──────────────────────────────────────────────────────
  if ((await prisma.serviceRequest.count()) > 0) {
    ctx.log('service requests already present: skipped');
  } else {
    const now = Date.now();
    let made = 0;
    let messages = 0;
    for (const s of REQUESTS) {
      const investor = await investorOf(s.investorUser);
      const opener = await user(s.investorUser);
      const owner = s.owner ? await user(s.owner) : null;
      const createdAt = new Date(now - s.ago * HOUR);
      const at = (h: number) => new Date(createdAt.getTime() + h * HOUR);
      const resolvedAt = s.resolvedAfter !== undefined ? at(s.resolvedAfter) : null;
      const ref = await ctx.refs.generic('SR', 4);
      const req = await prisma.serviceRequest.create({
        data: {
          ref,
          investorId: investor.id,
          subject: s.subject,
          category: s.category,
          priority: s.priority,
          status: s.status,
          ownerId: owner?.id ?? null,
          slaDueAt: new Date(createdAt.getTime() + sla[s.priority] * HOUR),
          resolvedAt,
          createdByUserId: opener.id,
          createdAt,
          updatedAt: at(Math.max(...s.msgs.map((m) => m.at), s.resolvedAfter ?? 0)),
        },
      });
      await event(s.investorUser, 'ServiceRequest', req.id, 'SERVICE_REQUEST_CREATED', createdAt, { ref, subject: s.subject, category: s.category, priority: s.priority, slaDueAt: req.slaDueAt }, undefined, { investorId: investor.id, onBehalf: false });
      for (const m of s.msgs) {
        const author = await user(m.by);
        const isStaff = m.by.endsWith('@matanho.example');
        await prisma.serviceMessage.create({ data: { requestId: req.id, authorUserId: author.id, authorType: isStaff ? 'STAFF' : 'INVESTOR', body: m.body, internal: !!m.internal, createdAt: at(m.at) } });
        await event(m.by, 'ServiceRequest', req.id, !isStaff ? 'SERVICE_INVESTOR_REPLY' : m.internal ? 'SERVICE_NOTE_ADDED' : 'SERVICE_REPLY_SENT', at(m.at), { internal: !!m.internal }, undefined, { ref, investorId: investor.id });
        messages++;
      }
      if (s.owner || s.status !== 'OPEN') {
        await event(s.owner ?? 'am@matanho.example', 'ServiceRequest', req.id, 'SERVICE_REQUEST_UPDATED', at(s.resolvedAfter ?? 1), { status: s.status, ownerId: owner?.id ?? null }, { status: 'OPEN' }, { ref });
      }
      // unread bell notifications for what is genuinely waiting on someone
      if (s.status === 'OPEN' && am) {
        await prisma.notification.create({ data: { organisationId: am.id, type: 'SERVICE_REQUEST', title: `New service request: ${s.subject}`, body: s.msgs[0]!.body.slice(0, 200), link: `/internal/service?tab=requests&request=${req.id}`, entityType: 'ServiceRequest', entityId: req.id, createdAt } });
      }
      if (s.status === 'WAITING_CLIENT') {
        await prisma.notification.create({ data: { organisationId: investor.organisationId, type: 'SERVICE_REPLY', title: `Reply to your request ${ref}`, body: s.subject, link: `/portal/requests?request=${req.id}`, entityType: 'ServiceRequest', entityId: req.id, createdAt: at(3) } });
      }
      made++;
    }
    ctx.log(`${made} service requests with ${messages} messages`);
  }

  // ── signature requests ────────────────────────────────────────────────────
  if ((await prisma.signatureRequest.count()) > 0) {
    ctx.log('signature requests already present: skipped');
  } else {
    let made = 0;
    for (const s of SIGNATURES) {
      const investor = await investorOf(s.investorUser);
      const requester = await user(s.requestedBy);
      const createdAt = new Date(Date.now() - s.ago * 24 * HOUR);
      const doc = s.linkDocument ? await prisma.document.findFirst({ where: { investorId: investor.id, status: 'PUBLISHED', audience: 'INVESTOR' }, orderBy: { publishedAt: 'desc' }, select: { id: true, title: true } }) : null;
      const title = doc ? `${s.title}: ${doc.title}` : s.title;
      const dueAt = s.dueIn !== undefined ? new Date(ctx.daysFromNow(s.dueIn).getTime() + 86_400_000 - 1) : null;
      const signer = s.signedBy ? await user(s.signedBy) : null;
      const signedAt = signer ? new Date(createdAt.getTime() + 2 * 24 * HOUR) : null;
      const ref = await ctx.refs.generic('SIG', 4);
      const row = await prisma.signatureRequest.create({
        data: {
          ref,
          investorId: investor.id,
          documentId: doc?.id ?? null,
          title,
          instructions: s.instructions,
          status: s.status,
          requestedById: requester.id,
          dueAt,
          signedByUserId: signer?.id ?? null,
          signedName: signer?.name ?? null,
          signedAt,
          declinedReason: s.declinedReason ?? null,
          createdAt,
        },
      });
      await event(s.requestedBy, 'SignatureRequest', row.id, 'SIGNATURE_REQUESTED', createdAt, { ref, title, dueAt }, undefined, { investorId: investor.id });
      if (s.status === 'SIGNED' && signedAt) await event(s.signedBy!, 'SignatureRequest', row.id, 'SIGNATURE_SIGNED', signedAt, { status: 'SIGNED', signedName: signer!.name, signedAt }, { status: 'PENDING' }, { ref, kind: 'typed-name acknowledgement' });
      if (s.status === 'DECLINED') await event(s.investorUser, 'SignatureRequest', row.id, 'SIGNATURE_DECLINED', new Date(createdAt.getTime() + 24 * HOUR), { status: 'DECLINED', reason: s.declinedReason }, { status: 'PENDING' }, { ref });
      if (s.status === 'EXPIRED' && dueAt) await event('', 'SignatureRequest', row.id, 'SIGNATURE_EXPIRED', new Date(dueAt.getTime() + 1000), { status: 'EXPIRED' }, { status: 'PENDING' }, { ref, lazy: true });
      if (s.status === 'PENDING' && am) {
        await prisma.notification.create({ data: { organisationId: investor.organisationId, type: 'SIGNATURE_REQUESTED', title: `Signature requested: ${title}`, body: s.instructions, link: `/portal/requests?tab=signatures&signature=${row.id}`, entityType: 'SignatureRequest', entityId: row.id, createdAt } });
      }
      made++;
    }
    ctx.log(`${made} signature requests (typed-name acknowledgements)`);
  }

  // ── report schedules ──────────────────────────────────────────────────────
  if ((await prisma.reportSchedule.count()) > 0) {
    ctx.log('report schedules already present: skipped');
  } else {
    const bgf = await prisma.portfolio.findUnique({ where: { ref: 'BGF-001' }, select: { id: true, investorId: true } });
    const admin = await user('admin@matanho.example');
    const rudo = await user('am@matanho.example');
    const defs = [
      { name: 'Monthly statement: BGF-001', kind: 'investor-statement', frequency: 'MONTHLY' as const, dayOfWeek: null, dayOfMonth: 5, portfolioId: bgf?.id ?? null, investorId: bgf?.investorId ?? null, createdById: rudo.id },
      { name: 'Quarterly holdings export', kind: 'portfolio-holdings', frequency: 'QUARTERLY' as const, dayOfWeek: null, dayOfMonth: 10, portfolioId: null, investorId: null, createdById: admin.id },
    ].filter((d) => d.kind !== 'investor-statement' || d.portfolioId);
    for (const d of defs) {
      // nextRunAt is always strictly in the future, so nothing runs when the API boots
      const nextRunAt = computeNextRun(d, new Date());
      const row = await prisma.reportSchedule.create({ data: { ...d, isActive: true, nextRunAt } });
      await prisma.auditEvent.create({
        data: { actorId: d.createdById, actorEmail: d.createdById === admin.id ? 'admin@matanho.example' : 'am@matanho.example', actorRole: d.createdById === admin.id ? 'ADMIN' : 'ASSET_MANAGER', orgId: am?.id ?? null, entityType: 'ReportSchedule', entityId: row.id, action: 'REPORT_SCHEDULE_CREATED', after: { name: d.name, kind: d.kind, nextRunAt } as never },
      });
    }
    ctx.log(`${defs.length} report schedules (next runs in the future; draft documents only, no email delivery)`);
  }
}

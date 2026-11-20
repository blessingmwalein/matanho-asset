import { toISODate } from '../common/decimal';
import { CaseGenerator } from '../modules/cases/case-generator.service';
import { CasesService } from '../modules/cases/cases.service';
import { staffContext } from './operations';
import type { SeedContext } from './seed-context';

/**
 * Compliance cases seed (idempotent, additive): one run of the case generator (opens a case for every limit currently in breach and every
 * overdue KYC review) plus a few manual cases at different stages. Needs the limit book (`--only=limits`) and holdings to exist.
 */
export async function seedCases(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  const generated = await ctx.app.get(CaseGenerator).sync();
  ctx.log(`case generator: ${generated.created} opened, ${generated.reopened} reopened, ${generated.closed} cleared${generated.limitsEvaluated ? '' : ' (limit book could not be evaluated)'}`);

  if ((await prisma.complianceCase.count({ where: { sourceKey: null } })) > 0) {
    ctx.log('manual compliance cases already present: skipped');
    return;
  }
  const compliance = await staffContext(prisma, 'compliance@matanho.example');
  if (!compliance) {
    ctx.log('compliance@matanho.example not found: manual cases skipped');
    return;
  }
  const cases = ctx.app.get(CasesService);

  const aml = await cases.create(compliance, {
    type: 'AML_ALERT',
    severity: 'HIGH',
    subject: 'Source-of-funds review: large cash-in on INC-001',
    detail: 'A cash-in well above the usual monthly pattern was booked on the Income Mandate. Obtain the remittance advice and confirm the source before further trading.',
    ownerId: compliance.userId,
    dueAt: toISODate(ctx.daysFromNow(5)),
  });
  await cases.update(compliance, aml.id, { status: 'IN_REVIEW', note: 'Requested remittance advice from the client treasury team.' });

  await cases.create(compliance, {
    type: 'COMPLAINT',
    severity: 'MEDIUM',
    subject: 'Client complaint: statement delivered after the agreed date',
    detail: 'The investor reports that the last quarterly statement reached the portal two days late. Confirm the cause with Operations and reply within the service standard.',
    dueAt: toISODate(ctx.daysFromNow(3)),
  });

  const done = await cases.create(compliance, { type: 'OTHER', severity: 'LOW', subject: 'Annual staff policy attestation', detail: 'Collect the annual attestation of the conflicts-of-interest and personal-dealing policies.' });
  await cases.close(compliance, done.id, 'All staff attested; the signed list is filed with the compliance records.');
  ctx.log('3 manual compliance cases (in review, open, closed)');
}

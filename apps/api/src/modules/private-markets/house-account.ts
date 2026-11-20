import type { Prisma } from '@prisma/client';

export const HOUSE_INVESTOR_REF = 'INV-HOUSE';
export const HOUSE_ORG_SLUG = 'matanho-house-account';
export const HOUSE_NAME = 'Matanho House Account';

type Db = Prisma.TransactionClient;

/**
 * The firm's own account: it holds the private vehicles the firm invests in itself. It is an INVESTOR organisation with no users and
 * `isHouse = true`, so every client-facing investor query excludes it, while its commitments still count in firm-wide private NAV and
 * in the firm-wide illiquid limit. Idempotent: returns the existing row when there is one. The reference is fixed (it does not consume
 * the client INV counter).
 */
export async function ensureHouseInvestor(db: Db): Promise<{ id: string; created: boolean }> {
  const existing = await db.investor.findFirst({ where: { isHouse: true }, select: { id: true } });
  if (existing) return { id: existing.id, created: false };
  const org =
    (await db.organisation.findUnique({ where: { slug: HOUSE_ORG_SLUG }, select: { id: true } })) ??
    (await db.organisation.create({
      data: { type: 'INVESTOR', name: HOUSE_NAME, slug: HOUSE_ORG_SLUG, legalName: 'Matanho Asset Management (own account)', country: 'Zimbabwe', email: 'treasury@matanho.example', status: 'ACTIVE' },
      select: { id: true },
    }));
  const investor = await db.investor.create({
    data: {
      ref: HOUSE_INVESTOR_REF,
      organisationId: org.id,
      legalName: HOUSE_NAME,
      investorType: 'INSTITUTIONAL',
      registrationNumber: 'HOUSE-ACCOUNT',
      country: 'Zimbabwe',
      registeredAddress: 'Matanho Asset Management, Harare, Zimbabwe',
      contactName: 'Treasury',
      email: 'treasury@matanho.example',
      baseCurrency: 'USD',
      kycStatus: 'VERIFIED',
      status: 'ACTIVE',
      isHouse: true,
    },
    select: { id: true },
  });
  return { id: investor.id, created: true };
}

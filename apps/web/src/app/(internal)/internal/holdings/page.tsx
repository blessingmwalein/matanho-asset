import { ASSET_CLASSES } from '@nexus/shared';
import { HoldingsRegister } from '@/components/features/portfolios/holdings-register';

export const metadata = { title: 'Holdings' };

const one = (v: string | string[] | undefined) => (typeof v === 'string' && v ? v : undefined);

/** Deep links: `?portfolioId=<id>`, `?assetClass=EQUITY` (a valid class only) and `?q=<ticker or text>` open the register already filtered. */
export default async function HoldingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const assetClass = one(sp.assetClass);
  return <HoldingsRegister initialPortfolioId={one(sp.portfolioId)} initialAssetClass={assetClass && (ASSET_CLASSES as readonly string[]).includes(assetClass) ? assetClass : undefined} initialQ={one(sp.q)} />;
}

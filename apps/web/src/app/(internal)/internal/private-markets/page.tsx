import { PrivateMarketsView } from '@/components/features/private-markets/private-markets-view';

export const metadata = { title: 'Private Markets' };

/** Deep link: `?investment=<fund reference or key>` (from the risk drill-through) opens that vehicle and highlights its row in the inventory. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const investment = typeof sp.investment === 'string' && sp.investment ? sp.investment : undefined;
  return <PrivateMarketsView focusInvestment={investment} />;
}

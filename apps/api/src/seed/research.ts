import { Prisma } from '@prisma/client';
import { formatCompactMoney } from '@nexus/shared';
import { toISODate } from '../common/decimal';
import type { SeedContext } from './seed-context';

/**
 * Research & IC demo data (QA wave Q2, NX-012). Idempotent and additive: it only ADDS rows that do not exist yet (checked per security and
 * title / body), never updates or deletes anything, so it is safe to run on the shared database with `--only=research`.
 *
 * For the ZSE and VFEX equities that exist (at most 12: the ones held in a portfolio first, then the longest stored price history, then
 * ticker) it creates
 *   - an InvestmentCase (thesis, conviction, internal target),
 *   - one or two ResearchFiling rows with `facts`,
 *   - a few ResearchNote rows of mixed kinds (journal, catalyst, risk, read-through on a filing),
 * and one DRAFT InvestmentCommitteePack for the current month.
 * Everything is labelled "Demo:". No company number is invented: the only figures are derived from the stored price of the security
 * (last close, its date, and an internal target a fixed percentage away from it, which the thesis says is illustrative). No ValuationModel is
 * seeded: its assumptions (growth, margin, discount rate) would be invented, so the Valuation tab stays an empty form for the analyst.
 */
const MAX_ISSUERS = 12;
/** Illustrative distance of the demo target from the stored price, percent; fixed per position so every run is identical. */
const DEMO_UPSIDE_PCT = [12, 8, 15, 5, -4, 10, 18, 7, 0, 14, 9, 11];
const DEMO_CONVICTION = ['A-', 'B+', 'B', 'B-', 'A', 'B', 'B+', 'C', 'B-', 'B+', 'A-', 'B'];
const DEMO_SOURCE = 'Demo seed (no external source)';

const priceText = (cur: string, p: Prisma.Decimal) => `${cur} ${p.gte(1) ? p.toFixed(2) : p.toDecimalPlaces(4).toString()}`;

export async function seedResearch(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;

  const universe = await prisma.security.findMany({
    where: { isActive: true, assetClass: 'EQUITY', exchange: { in: ['ZSE', 'VFEX'] }, lastPrice: { gt: 0 } },
    select: { id: true, ticker: true, name: true, sector: true, exchange: true, currency: true, lastPrice: true, priceDate: true },
    orderBy: { ticker: 'asc' },
  });
  if (!universe.length) {
    ctx.log('research: no ZSE or VFEX equity in the database, nothing to seed (run the market seed first)');
    return;
  }
  const ids = universe.map((s) => s.id);
  const [held, history] = await Promise.all([
    prisma.holding.groupBy({ by: ['securityId'], where: { securityId: { in: ids }, portfolio: { status: { not: 'CLOSED' } } }, _count: { _all: true } }),
    prisma.securityPrice.groupBy({ by: ['securityId'], where: { securityId: { in: ids } }, _count: { _all: true } }),
  ]);
  const heldSet = new Set(held.map((h) => h.securityId));
  const bars = new Map(history.map((h) => [h.securityId, h._count._all]));
  // stable selection: the securities this seed covered before keep their place (so a re-run, even after prices moved, adds nothing); free
  // places (up to the cap) go to the best-ranked securities that have no investment case yet
  const caseRows = await prisma.investmentCase.findMany({ where: { securityId: { in: ids } }, select: { securityId: true, thesis: true } });
  const hasCase = new Set(caseRows.map((c) => c.securityId));
  const demoCovered = new Set(caseRows.filter((c) => (c.thesis ?? '').startsWith('Demo:')).map((c) => c.securityId));
  const free = Math.max(0, MAX_ISSUERS - demoCovered.size);
  const ranked = [...universe].filter((s) => !hasCase.has(s.id)).sort((a, b) => Number(heldSet.has(b.id)) - Number(heldSet.has(a.id)) || (bars.get(b.id) ?? 0) - (bars.get(a.id) ?? 0) || a.ticker.localeCompare(b.ticker));
  const chosen = [...universe.filter((s) => demoCovered.has(s.id)), ...ranked.slice(0, free)];

  let cases = 0;
  let filings = 0;
  let notes = 0;
  for (const s of chosen) {
    // variety (target, conviction, which notes) is a function of the ticker alone, so it never depends on the order of this run
    const i = [...s.ticker].reduce((a, c) => a + c.charCodeAt(0), 0);
    const price = priceText(s.currency, s.lastPrice);
    const priceDate = toISODate(s.priceDate);

    // 1. investment case (one per security: skipped when an analyst has already captured one)
    if (!(await prisma.investmentCase.findUnique({ where: { securityId: s.id }, select: { id: true } }))) {
      const up = DEMO_UPSIDE_PCT[i % DEMO_UPSIDE_PCT.length]!;
      const target = s.lastPrice.mul(1 + up / 100).toDecimalPlaces(s.lastPrice.gte(1) ? 2 : 4);
      await prisma.investmentCase.create({
        data: {
          securityId: s.id,
          thesis: `Demo: placeholder investment case for ${s.name}. The target and conviction are illustrative: the target is ${up >= 0 ? '+' : ''}${up}% from the stored price of ${price} (${priceDate}) and is not an analyst valuation. Replace this text with the house view before relying on it.`,
          internalTarget: target,
          upsidePct: new Prisma.Decimal(up).toDecimalPlaces(2),
          conviction: DEMO_CONVICTION[i % DEMO_CONVICTION.length]!,
        },
      });
      cases++;
    }

    // 2. filings (one for every issuer, a second for every other one), each skipped when its title already exists for the security
    const planned = [
      { title: 'Demo: Annual report (placeholder record)', period: 'FY2025', daysAgo: 120 + (i % 20) },
      ...(i % 2 === 0 ? [{ title: 'Demo: Trading update (placeholder record)', period: 'Latest update', daysAgo: 30 + (i % 20) }] : []),
    ];
    const filingIds: string[] = [];
    for (const f of planned) {
      const existing = await prisma.researchFiling.findFirst({ where: { securityId: s.id, title: f.title }, select: { id: true } });
      if (existing) {
        filingIds.push(existing.id);
        continue;
      }
      const row = await prisma.researchFiling.create({
        data: {
          securityId: s.id,
          title: f.title,
          source: DEMO_SOURCE,
          period: f.period,
          filedAt: ctx.daysAgo(f.daysAgo),
          facts: { 'Last stored close': price, 'Price date': priceDate, 'Reported figures': 'Not captured: demo record' },
        },
        select: { id: true },
      });
      filingIds.push(row.id);
      filings++;
    }

    // 3. notes of mixed kinds, each skipped when the same body already exists for the security and kind
    const plannedNotes: Array<{ kind: 'JOURNAL' | 'CATALYST' | 'RISK' | 'READTHROUGH'; body: string; filingId?: string }> = [];
    if (i % 3 === 0 || i % 3 === 2) plannedNotes.push({ kind: 'JOURNAL', body: 'Demo: coverage opened from the stored price record. No analyst view has been recorded yet.' });
    if (i % 3 === 0) plannedNotes.push({ kind: 'CATALYST', body: 'Demo catalyst placeholder: next results announcement or trading update (date to be confirmed by the analyst).' });
    if (i % 3 === 1) plannedNotes.push({ kind: 'RISK', body: 'Demo risk placeholder: check the position size against the single-issuer limit and the currency of the listing before adding.' });
    if (i % 3 === 2 && filingIds[0]) plannedNotes.push({ kind: 'READTHROUGH', body: 'Demo read-through placeholder: no figures have been extracted from this record; the analyst adds the read-through here.', filingId: filingIds[0] });
    for (const n of plannedNotes) {
      if (await prisma.researchNote.findFirst({ where: { securityId: s.id, kind: n.kind, body: n.body }, select: { id: true } })) continue;
      await prisma.researchNote.create({ data: { securityId: s.id, kind: n.kind, body: n.body, filingId: n.filingId ?? null } });
      notes++;
    }
  }

  // 4. one DRAFT Investment Committee pack for the current month (Africa/Harare calendar month)
  const harare = new Date(Date.now() + 2 * 3_600_000);
  const period = `${harare.getUTCFullYear()}-${String(harare.getUTCMonth() + 1).padStart(2, '0')}`;
  let packs = 0;
  const hasDemoPack = await prisma.investmentCommitteePack.findFirst({ where: { reportingPeriod: period, title: { startsWith: 'Demo:' } }, select: { id: true } });
  if (!hasDemoPack) {
    const orders = await prisma.order.findMany({
      where: { status: 'PENDING_APPROVAL' },
      orderBy: { createdAt: 'asc' },
      take: 10,
      select: { ref: true, side: true, quantity: true, estPrice: true, security: { select: { ticker: true } } },
    });
    const agenda = orders.map((o) => ({
      ref: o.ref,
      proposal: `${o.side === 'BUY' ? 'Buy' : 'Sell'} ${o.security.ticker}`,
      amount: formatCompactMoney(o.quantity.mul(o.estPrice ?? 0).toFixed(2)),
      portfolioImpact: '—',
      decision: 'Pending',
    }));
    await prisma.investmentCommitteePack.create({
      data: {
        ref: await ctx.refs.generic('IC', 4),
        title: `Demo: Investment Committee Pack ${period}`,
        reportingPeriod: period,
        currency: 'USD',
        classification: 'INTERNAL',
        status: 'DRAFT',
        sections: {
          cover: `Demo: placeholder pack for ${period}. Every section below is a template line to be replaced by the committee secretary.`,
          'executive-summary': 'Demo: no summary written yet.',
          'portfolio-position': 'Demo: position figures come from the live data bindings beside this editor, not from this text.',
          performance: 'Demo: no narrative written yet.',
          'risk-compliance': 'Demo: no narrative written yet.',
          transactions: 'Demo: pending orders are listed in the decision agenda at the time the pack was drafted.',
          disclosures: 'Demo: sample content for demonstration only; not investment advice.',
        },
        agenda,
      },
    });
    packs++;
  }

  const [caseCount, filingCount, noteCount, packCount] = await Promise.all([prisma.investmentCase.count(), prisma.researchFiling.count(), prisma.researchNote.count(), prisma.investmentCommitteePack.count()]);
  ctx.log(`research: ${chosen.length} issuer(s) considered (${chosen.map((s) => s.ticker).join(', ')}); created ${cases} case(s), ${filings} filing(s), ${notes} note(s), ${packs} IC pack(s); totals now ${caseCount} cases, ${filingCount} filings, ${noteCount} notes, ${packCount} IC packs`);
}

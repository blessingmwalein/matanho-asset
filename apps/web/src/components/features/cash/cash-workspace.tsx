'use client';

import * as React from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Download, Eye, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { P, type CashAccountView, type CashPosition, type StatementImportView } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { ErrorState } from '@/components/nx/layout';
import { EmptyState } from '@/components/nx/layout';
import { OsButton, OsCard, OsPageHeader, UnderlineTabs } from '@/components/os/os-ui';
import { BalanceTiles, type ExplainTopic } from './balance-tiles';
import { SelectorCard } from './cash-selectors';
import { CASH_KEYS, CASH_TABS, isCashTab, rowsOf, type CashTab } from './cash-model';
import { Hint } from './cash-ui';
import { ExpectedTab } from './expected-tab';
import { ExplainDrawer } from './explain-drawer';
import { HoldsTab } from './holds-tab';
import { JournalSheet } from './journal-sheet';
import { NewJournalDialog, TraceDialog } from './journal-dialogs';
import { ProofCard } from './proof-card';
import { ReservationsTab } from './reservations-tab';
import { ImportStatementDialog } from './statement-dialogs';
import { StatementsTab } from './statements-tab';
import { LedgerTab } from './ledger-tab';
import { WithdrawalsTab } from './withdrawals-tab';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Cash & Ledgers (reference: docs/reference/ui/cash-ledgers.png): selector card, six balance tiles with Explain, the Available cash proof, and the
 * Cash Ledger / Reservations / Expected Cash / Statement Imports / Holds / Withdrawals tabs. The account, tab, as-of date and any open journal or
 * statement live in the URL, so a link reproduces the view. All money is shown in the account currency, never converted.
 */
export function CashWorkspace() {
  const pathname = usePathname();
  const sp = useSearchParams();
  const can = useCan();
  const canManage = can(P.CASH_MANAGE);

  // The URL is mirrored with the History API (as the onboarding workspace does): Next keeps useSearchParams in step without a server round trip,
  // so a pick repaints at once and the address stays shareable.
  const setParams = React.useCallback(
    (patch: Record<string, string | null>) => {
      const p = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) p.delete(k);
        else p.set(k, v);
      }
      const qs = p.toString();
      window.history.replaceState(null, '', qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname],
  );

  const list = useQuery({ queryKey: CASH_KEYS.accounts, queryFn: () => api<unknown>('/cash/accounts', { query: { pageSize: 200 } }), staleTime: 30_000 });
  const listed = React.useMemo(() => rowsOf<CashAccountView>(list.data), [list.data]);
  const urlAccount = sp.get('account');
  // a deep link to an account beyond the first page of the list
  const missing = !!urlAccount && list.isSuccess && !listed.some((a) => a.id === urlAccount);
  const extra = useQuery({ queryKey: ['cash', 'account', urlAccount], queryFn: () => api<CashAccountView>(`/cash/accounts/${urlAccount}`), enabled: missing, retry: false });
  const accounts = React.useMemo(() => (extra.data && !listed.some((a) => a.id === extra.data!.id) ? [...listed, extra.data] : listed), [listed, extra.data]);
  const account = accounts.find((a) => a.id === urlAccount) ?? (urlAccount ? undefined : accounts[0]);

  // ?portfolio=<id>[&currency=USD] (from the risk drill-through): open that portfolio's cash account
  const urlPortfolio = sp.get('portfolio');
  const urlCurrency = sp.get('currency');
  const byPortfolio = useQuery({
    queryKey: ['cash', 'accounts-of-portfolio', urlPortfolio],
    queryFn: () => api<unknown>('/cash/accounts', { query: { portfolioId: urlPortfolio, pageSize: 20 } }),
    enabled: !!urlPortfolio && !urlAccount,
    retry: false,
  });
  React.useEffect(() => {
    if (!urlPortfolio || urlAccount || byPortfolio.isLoading) return;
    const own = rowsOf<CashAccountView>(byPortfolio.data);
    const pick = own.find((a) => !urlCurrency || a.currency === urlCurrency) ?? own[0];
    if (pick) setParams({ account: pick.id, portfolio: null, currency: null });
    else {
      toast.info('That portfolio has no cash account yet', { description: 'Showing the default account instead.' });
      setParams({ portfolio: null, currency: null });
    }
  }, [urlPortfolio, urlAccount, urlCurrency, byPortfolio.isLoading, byPortfolio.data, setParams]);

  // no account in the URL: keep the default one in the address so a copied link reproduces the view
  React.useEffect(() => {
    if (!urlAccount && !urlPortfolio && accounts[0]) setParams({ account: accounts[0].id });
  }, [urlAccount, urlPortfolio, accounts, setParams]);

  const tab: CashTab = isCashTab(sp.get('tab')) ? (sp.get('tab') as CashTab) : 'ledger';
  const asOfParam = sp.get('asOf');
  const asOf = asOfParam && ISO_DAY.test(asOfParam) ? asOfParam : undefined;
  const journalId = sp.get('journal');
  const statementId = sp.get('statement');

  const position = useQuery({
    queryKey: CASH_KEYS.position(account?.id ?? '', asOf),
    queryFn: () => api<CashPosition>(`/cash/accounts/${account!.id}/position`, { query: { asOf } }),
    enabled: !!account,
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  const statements = useQuery({ queryKey: CASH_KEYS.statements(account?.id ?? ''), queryFn: () => api<unknown>(`/cash/accounts/${account!.id}/statements`, { query: { pageSize: 100 } }), enabled: !!account, staleTime: 30_000 });
  const latestStatement = React.useMemo(() => rowsOf<StatementImportView>(statements.data).reduce<StatementImportView | null>((a, s) => (!a || s.createdAt > a.createdAt ? s : a), null), [statements.data]);

  const [explain, setExplain] = React.useState<ExplainTopic | null>(null);
  const [newJournal, setNewJournal] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [trace, setTrace] = React.useState(false);

  const pos = position.data;
  const ledgerOk = pos ? pos.integrity.balanced && pos.integrity.matchesHolding : true;
  const pickAccount = (id: string) => setParams({ account: id, journal: null, statement: null });
  const openJournal = (id: string) => setParams({ journal: id });
  const openTab = (t: CashTab) => {
    setExplain(null);
    setParams({ tab: t === 'ledger' ? null : t });
  };

  const tabs = CASH_TABS.map((t) => ({ ...t, count: t.key === 'reservations' ? pos?.reservationCount : t.key === 'expected' ? pos?.expectedMovements : t.key === 'holds' ? pos?.holdCount : undefined }));
  const noManage = canManage ? undefined : 'Needs the cash.manage permission';

  return (
    <>
      <OsPageHeader
        eyebrow="Client cash · immutable subledger · reservations · external evidence"
        title="Cash & Ledgers"
        actions={
          <>
            <OsButton disabled={!account} onClick={() => setExplain('BALANCE')}>
              <Eye /> Explain balance
            </OsButton>
            <Hint text={noManage}>
              <OsButton disabled={!canManage || !account} onClick={() => setImporting(true)}>
                <Download /> Import statement
              </OsButton>
            </Hint>
            <Hint text={noManage}>
              <OsButton tone="primary" disabled={!canManage || !account} onClick={() => setNewJournal(true)}>
                <Plus /> New journal
              </OsButton>
            </Hint>
          </>
        }
      />

      <div className="grid gap-3.5">
        <SelectorCard accounts={accounts} loading={list.isLoading} account={account} asOf={asOf} onAccount={pickAccount} onAsOf={(d) => setParams({ asOf: d ?? null })} latestStatement={latestStatement} statementsLoading={statements.isLoading && !!account} ledgerOk={ledgerOk} />

        {list.error ? (
          <OsCard>
            <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
          </OsCard>
        ) : !list.isLoading && accounts.length === 0 ? (
          <OsCard>
            <EmptyState title="No cash accounts yet" description="A cash account is opened for every portfolio, in its base currency. Create a portfolio, or ask an administrator to run the cash seed for existing portfolios." />
          </OsCard>
        ) : !list.isLoading && !account && !extra.isLoading ? (
          <OsCard>
            <EmptyState title="Cash account not found" description="The account in the link does not exist or you cannot see it." />
          </OsCard>
        ) : (
          <>
            <BalanceTiles position={pos} loading={position.isLoading || !account} onExplain={setExplain} />
            <ProofCard position={pos} loading={position.isLoading || !account} error={position.error ? (position.error as Error).message : undefined} />

            <UnderlineTabs tabs={tabs} value={tab} onChange={openTab} />
            {account && tab === 'ledger' && <LedgerTab account={account} canManage={canManage} onNewJournal={() => setNewJournal(true)} onTrace={() => setTrace(true)} onOpenJournal={openJournal} />}
            {account && tab === 'reservations' && <ReservationsTab account={account} canManage={canManage} />}
            {account && tab === 'expected' && <ExpectedTab account={account} onOpenJournal={openJournal} onOpenTab={openTab} />}
            {account && tab === 'statements' && <StatementsTab account={account} canManage={canManage} onImport={() => setImporting(true)} openId={statementId} onOpen={(id) => setParams({ statement: id })} />}
            {account && tab === 'holds' && <HoldsTab account={account} canManage={canManage} />}
            {account && tab === 'withdrawals' && <WithdrawalsTab account={account} canManage={canManage} withdrawable={pos?.withdrawable} onOpenJournal={openJournal} />}
          </>
        )}
      </div>

      {account && (
        <>
          <ExplainDrawer topic={explain} onTopic={setExplain} onClose={() => setExplain(null)} account={account} position={pos} asOf={asOf} onOpenJournal={openJournal} onOpenTab={openTab} />
          <JournalSheet journalId={journalId} account={account} onClose={() => setParams({ journal: null })} onOpenJournal={openJournal} onOpenTab={openTab} />
          <NewJournalDialog open={newJournal} onOpenChange={setNewJournal} account={account} onCreated={openJournal} />
          <TraceDialog open={trace} onOpenChange={setTrace} account={account} onOpenJournal={openJournal} />
          <ImportStatementDialog open={importing} onOpenChange={setImporting} account={account} onImported={(id) => setParams({ tab: 'statements', statement: id })} />
        </>
      )}
    </>
  );
}

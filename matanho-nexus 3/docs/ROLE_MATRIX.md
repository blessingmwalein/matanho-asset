# Dynamic RBAC Role Matrix

Permissions are persisted in the database. This matrix shows the seeded baseline; administrators can create/customise roles through governed RBAC endpoints.

| Role | Baseline permissions |
|---|---|
| Investment Director | dashboard.view<br>portfolio.view<br>orders.view<br>orders.approve<br>research.view<br>recon.view<br>reports.view<br>documents.view<br>templates.view<br>lp.view<br>audit.view |
| Portfolio Manager | dashboard.view<br>portfolio.view<br>orders.view<br>orders.create<br>research.view<br>research.refresh<br>reports.view<br>lp.view |
| Dealer | dashboard.view<br>portfolio.view<br>orders.view<br>orders.create<br>orders.route<br>orders.execute<br>recon.view |
| Analyst | dashboard.view<br>portfolio.view<br>research.view<br>research.refresh<br>research.manage_sources<br>orders.view<br>templates.view |
| Compliance | dashboard.view<br>kyc.view<br>kyc.review<br>kyc.activate<br>research.view<br>reports.view<br>reports.approve<br>documents.view<br>templates.view<br>audit.view |
| Operations | dashboard.view<br>portfolio.view<br>orders.view<br>recon.view<br>recon.ingest<br>recon.resolve<br>recon.approve<br>documents.view<br>integrations.view |
| Fund Accountant | dashboard.view<br>portfolio.view<br>recon.view<br>accounting.view<br>accounting.journal.create<br>accounting.journal.approve<br>accounting.close<br>reports.view<br>reports.create<br>templates.view<br>templates.generate |
| Client Services | dashboard.view<br>portfolio.view<br>kyc.view<br>documents.view<br>documents.upload<br>reports.view<br>reports.deliver<br>lp.view |
| Auditor | dashboard.view<br>portfolio.view<br>orders.view<br>recon.view<br>accounting.view<br>reports.view<br>documents.view<br>audit.view<br>templates.view |
| System Administrator | dashboard.view<br>portfolio.view<br>portfolio.manage<br>orders.view<br>orders.create<br>orders.approve<br>orders.route<br>orders.execute<br>research.view<br>research.refresh<br>research.manage_sources<br>recon.view<br>recon.ingest<br>recon.resolve<br>recon.approve<br>accounting.view<br>accounting.journal.create<br>accounting.journal.approve<br>accounting.close<br>kyc.view<br>kyc.review<br>kyc.activate<br>documents.view<br>documents.upload<br>templates.view<br>templates.generate<br>reports.view<br>reports.create<br>reports.approve<br>reports.deliver<br>investor.view<br>lp.view<br>lp.manage<br>integrations.view<br>integrations.manage<br>audit.view<br>rbac.view<br>rbac.manage<br>security.manage |
| Investor | investor.view<br>reports.view<br>documents.view<br>lp.view |

## Segregation of duties

- Order maker cannot approve own order.
- Reconciliation run maker/resolver cannot independently checker-close/sign off own control.
- Journal maker cannot approve own journal.
- Report maker cannot approve own report.
- Investor users are client-row-scoped.
- Navigation visibility is not the security boundary; API permission checks are authoritative.
from __future__ import annotations
from copy import deepcopy

TEMPLATES={
 'client-portfolio-report':{
  'name':'Client Portfolio Report','category':'Client reporting','regulator':'SECZim-aligned','frequency':'At least quarterly / as mandate requires',
  'basis':['Securities (Investment Managers Code of Practice) Rules, 2022 — rule 24','Asset Management Act [Chapter 24:26]'],
  'required_fields':['client_name','account_number','period_start','period_end','portfolio_composition','cash_balance','aggregate_value','transactions','beneficial_interests','management_expenses'],
  'sections':['Cover & mandate','Portfolio composition: security description, quantity and value','Cash balance and aggregate portfolio value','Purchases and sales with dates','Interest, dividends, bonus shares, rights and debenture benefits','Management expenses','Performance and agreed mandate metrics','Risk disclosures and methodology','Approvals and delivery evidence'],
  'controls':['Reporting period must not exceed three months unless a shorter contract period applies','Client assets must be accurate, complete and understandable','Separate client account number required','Checker approval required before delivery']
 },
 'investment-mandate':{
  'name':'Investment Management Mandate','category':'Client governance','regulator':'SECZim-aligned','frequency':'Onboarding / amendment',
  'basis':['Securities (Investment Managers Code of Practice) Rules, 2022 — rule 17'],
  'required_fields':['client_name','service_type','discretion_level','permitted_assets','objectives','risk_tolerance','time_horizon','liquidity_needs','constraints','fees','termination_clause','signatories'],
  'sections':['Parties','Service and discretion','Investment objective','Permitted assets','Risk tolerance','Liquidity and time horizon','Financial and unique constraints','Fees and charges','Reporting','Custody','Termination','Signatures'],
  'controls':['Mandate must be finalised before accepting/investing client money','Material changes require controlled amendment and client acceptance']
 },
 'research-report':{
  'name':'Investment Research Report','category':'Research','regulator':'SECZim-aligned','frequency':'Per recommendation',
  'basis':['Securities (Investment Managers Code of Practice) Rules, 2022 — rule 13','Code rules on conflicts and inside information'],
  'required_fields':['instrument','exchange','analyst','date','instrument_characteristics','facts','opinions','recommendation','valuation_basis','risks','sources','conflicts','investment_process_reference'],
  'sections':['Instrument characteristics','Investment thesis','Facts','Analyst opinions','Financial and valuation analysis','Catalysts','Risks and limitations','Portfolio fit','Sources and source dates','Conflicts declaration','Analyst certification','Approval'],
  'controls':['Facts and opinions must be distinguishable','Third-party material must identify its source','Inside information must not be used','Conflicts must be disclosed']
 },
 'best-execution-allocation':{
  'name':'Best Execution & Allocation Record','category':'Dealing','regulator':'SECZim-aligned','frequency':'Per order / aggregated order',
  'basis':['Securities (Investment Managers Code of Practice) Rules, 2022 — rules 11, 12 and 19'],
  'required_fields':['order_reference','client_allocations','broker','execution_time','execution_price','market_price_reference','fees','allocation_method','settlement_status'],
  'sections':['Order instruction','Pre-determined client allocation','Broker/venue rationale','Execution evidence','Weighted average price','Partial-fill pro-rata allocation','Fees','Settlement','Checker approval'],
  'controls':['Client transactions have priority','Aggregated fills must allocate pro rata at weighted average price','Settlement market rules must be followed']
 },
 'reconciliation-certificate':{
  'name':'Three-Party Reconciliation Certificate','category':'Operations','regulator':'Control evidence','frequency':'Daily / close',
  'basis':['Client asset segregation and safekeeping obligations','Internal control and accurate recordkeeping obligations'],
  'required_fields':['business_date','asset_manager_book','broker_source','custodian_source','matched_items','breaks','materiality','maker','checker'],
  'sections':['Authoritative internal book','Broker execution source','Custodian settlement/position source','Three-way match results','Break investigation','Resolution evidence','Independent sign-off'],
  'controls':['Every matched value must retain source IDs and hashes','Maker cannot checker-close own break','Missing broker/custodian record is a break, never an assumed match']
 },
 'quarterly-compliance-report':{
  'name':'Quarterly Compliance & Code Report','category':'Compliance','regulator':'SECZim-aligned','frequency':'Quarterly',
  'basis':['Securities (Investment Managers Code of Practice) Rules, 2022 — rule 7(2)(g)'],
  'required_fields':['quarter_end','violations','remediation','aml_cft_pf_review','risk_assessment_updates','training','board_recipient','compliance_officer'],
  'sections':['Executive summary','Code violations','AML/CFT/PF matters','Risk and control issues','Client complaints','Conflicts and personal account dealing','Remediation','Board/senior-management reporting evidence'],
  'controls':['Compliance officer reporting must be independent','Open breaches require named owner and target date']
 },
 'annual-regulatory-accounts-pack':{
  'name':'Annual Accounts & Trust Account Submission Pack','category':'Regulatory','regulator':'SECZim-aligned','frequency':'Annual',
  'basis':['Securities (Investment Managers Code of Practice) Rules, 2022 — rule 9'],
  'required_fields':['accounting_period_end','audited_financial_statements','auditor','submission_due_date','trust_account_certificate','management_letter_actions'],
  'sections':['Audited financial statements','Auditor details','Trust account audit certificate','Submission checklist','Management-letter deficiencies and remediation','Submission evidence'],
  'controls':['Audited accounts and trust-account certificate due within three months of accounting period close under the Code','Use authoritative gazetted requirements and current SECZim directives at filing date']
 },
 'advertising-performance-approval':{
  'name':'Advertising & Performance Approval Checklist','category':'Compliance','regulator':'SECZim-aligned','frequency':'Per publication',
  'basis':['Securities (Investment Managers Code of Practice) Rules, 2022 — rules 14 and 15'],
  'required_fields':['material_title','issue_date','performance_basis','risk_disclosures','approver','approval_date','seczim_filing_date','supporting_calculations'],
  'sections':['Material','Accuracy and balance','Performance methodology','Risk disclosures','Approver','SECZim filing evidence','Issue control'],
  'controls':['Performance claims must be verifiable','Marketing must be clear, fair and not misleading','Record SECZim filing evidence before issue where applicable']
 }
}

def template_list():
    return [{'key':k,**{x:v[x] for x in ['name','category','regulator','frequency','basis']}} for k,v in TEMPLATES.items()]

def validate_template(key:str,data:dict)->dict:
    t=TEMPLATES[key];missing=[f for f in t['required_fields'] if data.get(f) in (None,'',[],{})]
    errors=[]
    if key=='client-portfolio-report':
        from .report_release import fee_error
        fee_issue=fee_error(data)
        if fee_issue:errors.append(fee_issue)
        from datetime import date
        from calendar import monthrange
        from .financial_controls import money, number
        try:
            start=date.fromisoformat(data['period_start']);end=date.fromisoformat(data['period_end'])
            month=start.month+3;year=start.year+(month-1)//12;month=(month-1)%12+1
            limit=date(year,month,min(start.day,monthrange(year,month)[1]))
            if end<start or end>=limit:errors.append('Reporting period must be no longer than three calendar months')
            total=sum((number(x['value']) for x in data.get('portfolio_composition',[])),number(0))+number(data.get('cash_balance',0))
            if money(total)!=money(data['aggregate_value']):errors.append('Portfolio values plus cash do not reconcile to aggregate value')
        except (ValueError,KeyError,TypeError):errors.append('Valid dates and numeric portfolio totals required')
        if not data.get('source_evidence_ref'):errors.append('Approved valuation, cash and transaction evidence reference required')
        if data.get('source_verified') is not True:errors.append('Maker must verify the source snapshot')
        if 'Populate from approved fee engine' in str(data):errors.append('Replace placeholder fee data with verified values')
    missing+=errors
    return {'valid':not missing,'missing':missing,'controls':deepcopy(t['controls']),'basis':deepcopy(t['basis'])}

REGULATORY_SOURCE_REGISTER = {
 'code_2022': 'https://seczim.co.zw/wp-content/uploads/wp-content/2022-SECURITIES-INVESTMENT-MANAGERS-CODE-OF-PRACTICE-RULES.pdf',
 'capital_2025': 'https://seczim.co.zw/wp-content/uploads/2025/12/Capital-Adequacy-Directive-for-Securities-Market-Intermediaries-2025.pdf'
}

TEMPLATES['capital-adequacy-evidence']={
 'name':'Capital Adequacy Evidence Schedule','category':'Regulatory','regulator':'SECZim source-mapped; compliance review required','frequency':'Quarterly',
 'basis':['SECZ-SS1225, December 2025: sections 5–8'],
 'required_fields':['licence_category','quarter_end','reporting_currency','capital_resources','deductions','adjusted_liquid_capital','operating_expenditure_requirement','counterparty_risk_requirement','total_capital_requirement','capital_adequacy_ratio','insurance_evidence','preparer','reviewer','submission_due_date','source_evidence'],
 'sections':['Entity and licence','Capital resources and deductions','Operational expenditure','Counterparty exposure','Capital reconciliation','Insurance','Approvals and submission evidence'],
 'controls':['Use the current Commission submission form and calendar','Retain supporting calculations and independent review','Do not substitute this evidence schedule for a prescribed filing']
}

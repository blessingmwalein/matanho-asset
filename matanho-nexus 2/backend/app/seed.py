from __future__ import annotations
from datetime import datetime, timezone
from sqlalchemy import select
from sqlalchemy.orm import Session
from .models import *
from .security import hash_password

PERMISSIONS={
 'dashboard.view':'View institutional dashboard','portfolio.view':'View portfolios and holdings','portfolio.manage':'Manage portfolio reference data',
 'orders.view':'View orders','orders.create':'Create orders','orders.approve':'Independently approve orders','orders.route':'Route approved orders','orders.execute':'Record broker executions',
 'research.view':'View research','research.refresh':'Fetch public research sources','research.manage_sources':'Manage company IR/source URLs',
 'recon.view':'View reconciliations','recon.ingest':'Ingest broker/custodian evidence','recon.resolve':'Prepare break resolutions','recon.approve':'Independently close reconciliations',
 'accounting.view':'View accounting','accounting.journal.create':'Create journals','accounting.journal.approve':'Approve journals','accounting.close':'Close accounting periods',
 'kyc.view':'View onboarding cases','kyc.review':'Review KYC/AML cases','kyc.activate':'Activate approved clients',
 'documents.view':'View documents','documents.upload':'Upload controlled documents','templates.view':'View controlled templates','templates.generate':'Generate controlled documents',
 'reports.view':'View reports','reports.create':'Create reports','reports.approve':'Approve reports','reports.deliver':'Deliver approved reports',
 'investor.view':'View scoped investor portal','lp.view':'View private-market/LP data','lp.manage':'Manage LP commitments and activities',
 'integrations.view':'View integrations','integrations.manage':'Manage/test integrations','audit.view':'View audit history','rbac.view':'View access control','rbac.manage':'Manage roles and permissions','security.manage':'Manage users/MFA/security settings',
 'risk.view':'View portfolio risk','risk.run':'Run controlled risk analytics','risk.approve':'Independently approve risk runs',
 'marketdata.view':'View security master and market data','marketdata.manage':'Manage security master identifiers','marketdata.ingest':'Ingest market observations','marketdata.approve':'Approve market data and security master changes',
 'research.fundamentals.approve':'Approve issuer fundamental records',
 'portfolio.optimize':'Generate portfolio construction proposals','performance.calculate':'Calculate portfolio performance','performance.approve':'Approve official performance runs','lp.approve':'Approve private-market records',
 'compliance.manage':'Manage compliance rules','compliance.approve':'Approve compliance rule versions','compliance.evaluate':'Evaluate active compliance rules',
 'data.governance.view':'View governed data lineage','data.governance.manage':'Manage data lineage and quality controls',
 'platform.governance.view':'View platform governance records','platform.governance.manage':'Manage API, identity and resilience governance','platform.governance.approve':'Approve platform governance changes'
}
ROLE_MAP={
 'Investment Director':['dashboard.view','portfolio.view','orders.view','orders.approve','research.view','recon.view','reports.view','documents.view','templates.view','lp.view','audit.view','risk.view','risk.approve','marketdata.view','marketdata.manage','marketdata.approve','research.fundamentals.approve','portfolio.optimize','performance.calculate','performance.approve','lp.approve','data.governance.view','platform.governance.view'],
 'Portfolio Manager':['dashboard.view','portfolio.view','orders.view','orders.create','research.view','research.refresh','reports.view','reports.deliver','lp.view','risk.view','risk.run','marketdata.view','portfolio.optimize','performance.calculate'],
 'Dealer':['dashboard.view','portfolio.view','orders.view','orders.create','orders.route','orders.execute','recon.view','marketdata.view'],
 'Analyst':['dashboard.view','portfolio.view','research.view','research.refresh','research.manage_sources','orders.view','templates.view','marketdata.view'],
 'Compliance':['dashboard.view','kyc.view','kyc.review','kyc.activate','research.view','reports.view','reports.approve','documents.view','templates.view','audit.view','risk.view','compliance.manage','compliance.approve','compliance.evaluate','platform.governance.view'],
 'Operations':['dashboard.view','portfolio.view','orders.view','recon.view','recon.ingest','recon.resolve','recon.approve','documents.view','integrations.view','marketdata.view','marketdata.manage','marketdata.ingest','marketdata.approve','data.governance.view','data.governance.manage'],
 'Fund Accountant':['dashboard.view','portfolio.view','recon.view','accounting.view','accounting.journal.create','accounting.journal.approve','accounting.close','reports.view','reports.create','templates.view','templates.generate','performance.calculate','performance.approve','marketdata.view'],
 'Client Services':['dashboard.view','portfolio.view','kyc.view','documents.view','documents.upload','reports.view','reports.deliver','lp.view'],
 'Auditor':['dashboard.view','portfolio.view','orders.view','recon.view','accounting.view','reports.view','documents.view','audit.view','templates.view'],
 'System Administrator':list(PERMISSIONS.keys()),
 'Investor':['investor.view','reports.view','documents.view','lp.view']
}

ZSE=[
('AFDS','African Distillers Limited','Consumer Staples'),('ARTD','ART Holdings Limited','Materials'),('ARIS','Ariston Holdings Limited','Consumer Staples'),('BAT','British American Tobacco Zimbabwe Limited','Consumer Staples'),('CAFCA','CAFCA Limited','Industrials'),('CBZ','CBZ Holdings Limited','Financials'),('CFI','CFI Holdings Limited','Consumer Staples'),('COTT','Cottco Holdings Limited','Materials'),('DZL','Dairibord Holdings Limited','Consumer Staples'),('DLTA','Delta Corporation Limited','Consumer Staples'),('FBC','FBC Holdings Limited','Financials'),('FIDL','Fidelity Life Assurance Limited','Financials'),('FML','First Mutual Holdings Limited','Financials'),('FMP','First Mutual Properties','Real Estate'),('GBH','General Beltings Holdings Limited','Industrials'),('HIPO','Hippo Valley Estates Limited','Consumer Staples'),('HCCL','Hwange Colliery Company Limited','Materials'),('MASH','Mashonaland Holdings Limited','Real Estate'),('MSHL','Masimba Holdings Limited','Industrials'),('MMDZ','Medtech Holdings Limited','Consumer Staples'),('MEIK','Meikles Limited','Consumer Staples'),('NPKZ','Nampak Zimbabwe Limited','Industrials'),('NTS','National Tyre Services Limited','Consumer Discretionary'),('NMB','NMBZ Holdings Limited','Financials'),('OKZ','OK Zimbabwe Limited','Consumer Staples'),('PROL','Proplastics Limited','Materials'),('RTG','Rainbow Tourism Group Limited','Consumer Discretionary'),('RIOZ','RioZim Limited','Materials'),('SACL','starafricacorporation Limited','Consumer Staples'),('TANG','Tanganda Tea Company Limited','Consumer Staples'),('TRUW','Truworths Limited','Consumer Discretionary'),('TSL','TSL Limited','Industrials'),('TURN','Turnall Holdings Limited','Materials'),('UNIF','Unifreight Africa Limited','Industrials'),('WILD','Willdale Limited','Materials'),('ZBFH','ZB Financial Holdings Limited','Financials'),('ZECO','Zeco Holdings Limited','Industrials'),('ZSEH','Zimbabwe Stock Exchange Holdings Limited','Investment'),('ZIMP','Zimbabwe Newspapers (1980) Limited','ICT'),('ZIMR','Zimre Holdings Limited','Financials'),('CSAG','Cass Saddle Agriculture ETF','ETF'),('DMCS','Datvest Modified Consumer Staples ETF','ETF'),('MIZ','Morgan & Co Made in Zimbabwe ETF','ETF'),('MCMS','Morgan & Co Multi-Sector ETF','ETF'),('REV','Revitus Property Opportunities REIT','REIT'),('TIG','Tigere Property REIT','REIT')]
VFEX=[
('ASUN','African Sun Limited','Tourism'),('AXIA','Axia Corporation Limited','Retail'),('BIND','Bindura Nickel Corporation Limited','Materials'),('CMCL','Caledonia Mining Corporation Plc','Mining'),('EDGR','Edgars Stores Limited','Retail'),('FCA','First Capital Bank Limited','Banking'),('INN','Innscor Africa Limited','Industrial Holding'),('NED','Nedbank Group Limited ZDR','Banking'),('PHL','Padenga Holdings Limited','Consumer Discretionary'),('SCIL','Seed Co International Limited','Consumer Staples'),('SIM','Simbisa Brands Limited','Food'),('WESTP','WestProp Holdings Limited','Real Estate'),('ZIMW','Zimplow Holdings Limited','Industrials'),('INV','Invictus Energy Limited ZDR','Energy'),('KAV','Kavango Resources Plc','Mining'),('INFR','Econet Infrastructure Company Limited','Infrastructure'),('OMU','Old Mutual Limited','Financials'),('EAGLE','Eagle Real Estate Investment Trust','REIT'),('PFUMA','Pfuma Real Estate Investment Trust','REIT'),('FMWG','First Mutual Wealth Growth ETF','ETF'),('KMH','Karo Mining Holdings Bond','Bond')]


def seed(db:Session, password='Matanho!UAT2026#'):
    org=db.scalar(select(Organization).limit(1))
    if not org:
        org=Organization(name='Matanho Asset Management UAT');db.add(org);db.flush()
    pmap={}
    for code,desc in PERMISSIONS.items():
        p=db.scalar(select(Permission).where(Permission.code==code))
        if not p:p=Permission(code=code,description=desc);db.add(p);db.flush()
        pmap[code]=p
    roles={}
    for name,codes in ROLE_MAP.items():
        role=db.scalar(select(Role).where(Role.organization_id==org.id,Role.name==name))
        if not role:role=Role(organization_id=org.id,name=name,description=name,is_system=True);db.add(role);db.flush()
        roles[name]=role
        existing={x.permission_id for x in db.scalars(select(RolePermission).where(RolePermission.role_id==role.id)).all()}
        for c in codes:
            if pmap[c].id not in existing:db.add(RolePermission(role_id=role.id,permission_id=pmap[c].id))
    db.flush()
    users=[('director@matanho.local','Tendai Moyo','Investment Director'),('pm@matanho.local','Rutendo Ncube','Portfolio Manager'),('dealer@matanho.local','Sean Dube','Dealer'),('analyst@matanho.local','Anesu Chari','Analyst'),('compliance@matanho.local','Lindiwe Chuma','Compliance'),('ops@matanho.local','Tariro Moyo','Operations'),('opschecker@matanho.local','Ruvimbo Dube','Operations'),('accounting@matanho.local','Farai Ncube','Fund Accountant'),('accountingchecker@matanho.local','Nyasha Chari','Fund Accountant'),('clientservices@matanho.local','Sasha Moyo','Client Services'),('auditor@matanho.local','Rudo Marufu','Auditor'),('admin@matanho.local','System Admin','System Administrator')]
    usermap={}
    for email,name,role_name in users:
        u=db.scalar(select(User).where(User.email==email))
        if not u:u=User(organization_id=org.id,email=email,name=name,password_hash=hash_password(password));db.add(u);db.flush()
        usermap[email]=u
        if not db.get(UserRole,{'user_id':u.id,'role_id':roles[role_name].id}):db.add(UserRole(user_id=u.id,role_id=roles[role_name].id))
    client=db.scalar(select(Client).where(Client.organization_id==org.id,Client.code=='HZN'))
    if not client:
        client=Client(organization_id=org.id,code='HZN',name='Horizon Pension Fund',client_type='Pension Fund',reporting_frequency='Monthly',mandate_json={'risk_profile':'Moderate','permitted_exchanges':['ZSE','VFEX'],'issuer_limit_pct':10,'liquidity':'Quarterly'});db.add(client);db.flush()
    inv=db.scalar(select(User).where(User.email=='investor.horizon@matanho.local'))
    if not inv:
        inv=User(organization_id=org.id,email='investor.horizon@matanho.local',name='Horizon Investor',password_hash=hash_password(password),client_id=client.id);db.add(inv);db.flush();db.add(UserRole(user_id=inv.id,role_id=roles['Investor'].id))
    instmap={}
    for exch,rows,curr in [('ZSE',ZSE,'ZWG'),('VFEX',VFEX,'USD')]:
        for sym,name,sector in rows:
            ticker=f'{sym}.{"ZW" if exch=="ZSE" else "VX"}'
            inst=db.scalar(select(Instrument).where(Instrument.ticker==ticker))
            if not inst:
                base=(1+(sum(ord(c) for c in sym)%8000)/100) if exch=='ZSE' else (0.08+(sum(ord(c) for c in sym)%1800)/100);inst=Instrument(ticker=ticker,symbol=sym,name=name,exchange=exch,currency=curr,sector=sector,status='Active',source_name='Reference universe',last_price=round(base,2),price_date='Reference only');db.add(inst);db.flush()
            instmap[ticker]=inst
    portfolio=db.scalar(select(Portfolio).where(Portfolio.organization_id==org.id,Portfolio.code=='HZN-GROWTH'))
    if not portfolio:
        portfolio=Portfolio(organization_id=org.id,client_id=client.id,code='HZN-GROWTH',name='Horizon Growth Mandate',base_currency='USD',nav=8452000,cash=1240000,manager_user_id=usermap['pm@matanho.local'].id);db.add(portfolio);db.flush()
        for ticker,qty,cost in [('DLTA.ZW',125000,28.4),('CBZ.ZW',84000,33.1),('SIM.VX',750000,0.30),('INN.VX',420000,0.74),('FCA.VX',300000,0.12)]:
            if ticker in instmap:db.add(Holding(portfolio_id=portfolio.id,instrument_id=instmap[ticker].id,quantity=qty,available_quantity=qty,average_cost=cost))
        db.add(CashAccount(portfolio_id=portfolio.id,bank_name='Stanbic Bank',account_ref='••••0042',currency='USD',balance=1240000,reserved=0))
        db.add(CashAccount(portfolio_id=portfolio.id,bank_name='Stanbic Bank',account_ref='••••1188',currency='ZWG',balance=8500000,reserved=0))
    if not db.scalar(select(CounterpartySource).where(CounterpartySource.organization_id==org.id,CounterpartySource.name=='ABC Securities')):
        import hashlib
        db.add(CounterpartySource(organization_id=org.id,name='ABC Securities',party_type='BROKER',channel='API',config_json={'protocol':'REST/FIX','evidence':'execution confirmation'},api_key_hash=hashlib.sha256(b'uat-broker-key-2026').hexdigest()))
        db.add(CounterpartySource(organization_id=org.id,name='Custodian A',party_type='CUSTODIAN',channel='SFTP',config_json={'protocol':'SFTP/API','evidence':'trade/settlement file'},api_key_hash=hashlib.sha256(b'uat-custodian-key-2026').hexdigest()))
    period=db.scalar(select(AccountingPeriod).where(AccountingPeriod.organization_id==org.id,AccountingPeriod.period_end=='2026-11-30'))
    if not period:db.add(AccountingPeriod(organization_id=org.id,period_end='2026-11-30',status='Open'))
    if not db.scalar(select(LPCommitment).where(LPCommitment.organization_id==org.id,LPCommitment.client_id==client.id)):
        c=LPCommitment(organization_id=org.id,client_id=client.id,fund_name='Matanho Africa Private Markets Fund I',vintage=2024,commitment=5000000,contributed=3100000,distributed=620000,nav=3480000,irr=0.142);db.add(c);db.flush()
        db.add(CapitalActivity(commitment_id=c.id,activity_type='Capital Call',notice_date='2026-10-28',due_date='2026-11-20',amount=350000,status='Due',reference='CALL-2026-07'))
        db.add(CapitalActivity(commitment_id=c.id,activity_type='Distribution',notice_date='2026-09-15',due_date='2026-09-20',amount=180000,status='Paid',reference='DIST-2026-03'))
    db.commit();return org

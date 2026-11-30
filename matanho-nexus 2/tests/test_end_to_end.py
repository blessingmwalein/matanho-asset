import os
from pathlib import Path

TEST_DB=Path('/tmp/matanho_nexus_pytest.db')
TEST_DB.unlink(missing_ok=True)
os.environ['DATABASE_URL']=os.getenv('NEXUS_TEST_DATABASE_URL',f'sqlite:///{TEST_DB}')
os.environ['APP_ENV']='test'
os.environ['BOOTSTRAP_SEED']='true'
os.environ['SECURE_COOKIES']='false'
os.environ['REQUIRE_MFA_PRIVILEGED']='false'

from fastapi.testclient import TestClient
from backend.app.main import app

PASSWORD='Matanho!UAT2026#'

def login(email,password=PASSWORD):
    c=TestClient(app)
    r=c.post('/api/auth/login',json={'email':email,'password':password})
    assert r.status_code==200,r.text
    return c

def mutate(c,method,path,**kwargs):
    headers=kwargs.pop('headers',{})
    csrf=c.cookies.get('matanho_csrf')
    if csrf: headers={**headers,'x-csrf-token':csrf}
    return c.request(method,path,headers=headers,**kwargs)

def test_controlled_end_to_end():
    with TestClient(app): pass
    pm=login('pm@matanho.local');director=login('director@matanho.local');dealer=login('dealer@matanho.local')
    ops=login('ops@matanho.local');opsc=login('opschecker@matanho.local')
    acct=login('accounting@matanho.local');acctc=login('accountingchecker@matanho.local')
    compliance=login('compliance@matanho.local');cs=login('clientservices@matanho.local')
    admin=login('admin@matanho.local');investor=login('investor.horizon@matanho.local')

    portfolio=pm.get('/api/portfolios').json()[0]
    inst=pm.get('/api/research/instruments',params={'q':'DLTA','exchange':'ZSE'}).json()[0]
    order=mutate(pm,'POST','/api/orders',json={'portfolio_id':portfolio['id'],'instrument_id':inst['id'],'side':'Buy','quantity':100,'order_type':'Limit','limit_price':float(inst['last_price']),'tif':'Day','broker':'ABC Securities','rationale':'Controlled UAT purchase inside approved mandate.'})
    assert order.status_code==200 and order.json()['pretrade']['pass']
    oid=order.json()['id']
    assert mutate(pm,'POST',f'/api/orders/{oid}/submit').status_code==200
    assert mutate(pm,'POST',f'/api/orders/{oid}/approve').status_code==403
    assert mutate(director,'POST',f'/api/orders/{oid}/approve').status_code==200
    assert mutate(dealer,'POST',f'/api/orders/{oid}/route').status_code==200
    fill=mutate(dealer,'POST',f'/api/orders/{oid}/fill',json={'quantity':100,'price':float(inst['last_price']),'fees':2.5,'broker_execution_ref':'BRK-PYTEST-001','trade_date':'2026-11-11','settlement_date':'2026-11-14'})
    assert fill.status_code==200
    execution=fill.json()['execution']

    sources=ops.get('/api/reconciliations/sources').json()
    broker=next(x for x in sources if x['party_type']=='BROKER');cust=next(x for x in sources if x['party_type']=='CUSTODIAN')
    payload={'execution_ref':execution['execution_ref'],'ticker':inst['ticker'],'currency':inst['currency'],'side':'Buy','quantity':100,'price':float(inst['last_price']),'trade_date':'2026-11-11','settlement_date':'2026-11-14','gross_amount':100*float(inst['last_price']),'fees':2.5}
    ext=TestClient(app)
    assert ext.post(f"/api/external/counterparty/{broker['id']}/records",headers={'X-Counterparty-Key':'uat-broker-key-2026'},json={'records':[{'external_ref':'BRK-PYTEST-001','record_type':'TRADE','payload':payload}]}).status_code==200
    assert ext.post(f"/api/external/counterparty/{cust['id']}/records",headers={'X-Counterparty-Key':'uat-custodian-key-2026'},json={'records':[{'external_ref':'CUST-PYTEST-001','record_type':'TRADE','payload':payload}]}).status_code==200
    run=mutate(ops,'POST','/api/reconciliations/runs',json={'business_date':'2026-11-11','control_family':'Trades'}).json()
    detail=ops.get(f"/api/reconciliations/runs/{run['id']}").json()
    assert len(detail['matches'])==1
    match=detail['matches'][0]
    assert match['status']=='Matched' and match['confidence']==1.0
    assert match['broker_record']['content_hash'] and match['custodian_record']['content_hash']
    assert mutate(ops,'POST',f"/api/reconciliations/runs/{run['id']}/signoff").status_code==409
    assert mutate(opsc,'POST',f"/api/reconciliations/runs/{run['id']}/signoff").status_code==200

    period=acct.get('/api/accounting/periods').json()[0]
    journal=mutate(acct,'POST','/api/accounting/journals',json={'period_id':period['id'],'portfolio_id':portfolio['id'],'amount':150,'currency':'USD','debit_account':'Bank fees','credit_account':'Cash','evidence_ref':'BANK-PYTEST-001','rationale':'Verified bank charge supported by controlled evidence.'}).json()
    assert mutate(acct,'POST',f"/api/accounting/journals/{journal['id']}/submit").status_code==200
    assert mutate(acct,'POST',f"/api/accounting/journals/{journal['id']}/approve",json={'note':'Self approval attempt'}).status_code==409
    assert mutate(acctc,'POST',f"/api/accounting/journals/{journal['id']}/approve",json={'note':'Evidence independently checked and approved.'}).status_code==200
    assert acct.get(f"/api/accounting/periods/{period['id']}/precheck").json()['ready']
    assert mutate(acctc,'POST',f"/api/accounting/periods/{period['id']}/close",json={'note':'All close evidence reviewed.'}).status_code==200

    public=TestClient(app)
    app_resp=public.post('/api/public/onboarding',json={'legal_name':'Pytest Institutional Investor','applicant_type':'Institutional','email':'pytest@example.com','country':'Zimbabwe','expected_investment':500000,'registration_ref':'PYTEST-REG','source_of_funds':'Operating revenue','source_of_wealth':'Business operations','beneficial_owners':[{'name':'Controller','ownership':100}],'investment_objective':'Long-term capital growth.','risk_profile':'Moderate','liquidity_need':'Quarterly','consent':True})
    assert app_resp.status_code==200
    ref=app_resp.json()['reference'];case=next(x for x in compliance.get('/api/kyc').json() if x['reference']==ref)
    assert mutate(compliance,'POST',f"/api/kyc/{case['id']}/review",json={'identity':'Pass','aml_screening':'Pass','ownership':'Pass','source_of_funds':'Pass','mandate':'Pass','risk_rating':'Medium','decision':'Approved','note':'Independent compliance review completed.'}).status_code==200
    assert mutate(compliance,'POST',f"/api/kyc/{case['id']}/activate").status_code==200

    report=mutate(acct,'POST','/api/reports/client-portfolio',json={'client_id':portfolio['client_id'],'portfolio_id':portfolio['id'],'period_start':'2026-09-01','period_end':'2026-11-11'})
    assert report.status_code==200 and not report.json()['validation']['valid']
    rid=report.json()['id']
    report_data=report.json()['data']
    report_data['management_expenses']=[{'type':'Management fee','amount':0,'evidence':'UAT approved fee statement'}]
    report_data['aggregate_value']=sum(float(h['value']) for h in report_data['portfolio_composition'])+float(report_data['cash_balance'])
    report_data.update(source_verified=True,source_evidence_ref='UAT valuation/cash/fee snapshot')
    assert mutate(acct,'PUT',f'/api/reports/{rid}/data',json={'data':report_data}).status_code==200
    assert mutate(compliance,'POST',f'/api/reports/{rid}/approve',json={'note':'Regulatory fields and source lineage reviewed.'}).status_code==200
    assert mutate(cs,'POST',f'/api/reports/{rid}/deliver',json={'verified':True,'review_note':'Client services attempted release'}).status_code==403
    manager=login('pm@matanho.local')
    assert mutate(manager,'POST',f'/api/reports/{rid}/deliver',json={'verified':True,'review_note':'Holdings, cash and fee evidence verified'}).status_code==200

    overview=investor.get('/api/investor/overview')
    assert overview.status_code==200 and overview.json()['client']['name']=='Horizon Pension Fund'
    assert investor.get('/api/portfolios').status_code==403
    assert all(x['client_id']==overview.json()['client']['id'] for x in investor.get('/api/reports').json())

    role=mutate(admin,'POST','/api/admin/roles',json={'name':'Pytest Research Reader','description':'Dynamic RBAC test','permissions':['research.view']})
    assert role.status_code==200
    user=mutate(admin,'POST','/api/admin/users',json={'email':'pytest.reader@matanho.local','name':'Pytest Reader','password':'Matanho!Reader2026#','role_names':['Pytest Research Reader']})
    assert user.status_code==200
    reader=login('pytest.reader@matanho.local','Matanho!Reader2026#')
    assert reader.get('/api/research/instruments').status_code==200
    assert reader.get('/api/dashboard').status_code==403

    keys={x['key'] for x in acct.get('/api/templates').json()}
    assert {'client-portfolio-report','investment-mandate','research-report','best-execution-allocation','reconciliation-certificate','quarterly-compliance-report','annual-regulatory-accounts-pack','advertising-performance-approval'} <= keys
    assert admin.get('/api/admin/audit/verify').json()['valid'] is True

def test_integration_secrets_must_be_references():
    from backend.app.main import _rate
    _rate.clear()
    with TestClient(app): pass
    admin=login('admin@matanho.local')
    raw=mutate(admin,'POST','/api/integrations',json={'name':'Unsafe raw secret','connection_type':'Broker REST','endpoint':'https://example.com/health','auth_type':'API Key','config':{'api_key':'plaintext-secret'}})
    assert raw.status_code==422
    safe=mutate(admin,'POST','/api/integrations',json={'name':'Secret-manager reference','connection_type':'Broker REST','endpoint':'https://example.com/health','auth_type':'API Key','config':{'api_key':'secret://nexus/broker/api-key','environment':'Sandbox'}})
    assert safe.status_code==200

def test_dealer_market_data_and_api_credential_controls():
    with TestClient(app): pass
    dealer=login('dealer@matanho.local')
    assert dealer.get('/api/institutional/research/fundamentals').status_code==200
    admin=login('admin@matanho.local')
    issued=mutate(admin,'POST','/api/institutional/platform/records',json={'record_type':'API_CLIENT','reference':'regression-scoped-client','config':{'scopes':['marketdata.view']}})
    assert issued.status_code==200,issued.text
    key=issued.json(); client=TestClient(app)
    headers={'Authorization':'Bearer '+key['api_secret']}
    assert client.get('/api/institutional/market-data/observations',headers=headers).status_code==200
    assert client.get('/api/dashboard',headers=headers).status_code==403
    assert mutate(admin,'POST',f"/api/institutional/platform/records/{key['id']}/revoke").status_code==200
    assert client.get('/api/institutional/market-data/observations',headers=headers).status_code==401

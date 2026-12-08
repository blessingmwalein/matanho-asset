"""End-to-end controls for synthetic local backend. Does not certify production deployment."""
import importlib,os
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

@pytest.fixture
def client(tmp_path,monkeypatch):
 monkeypatch.setenv('NEXUS_DEMO_DB',str(tmp_path/'test.sqlite3'))
 import backend.app as mod
 importlib.reload(mod)
 mod.seed()
 with TestClient(mod.app) as c:yield c

def auth(client,who):
 r=client.post('/api/auth/login',json={'username':who,'password':'nexus-demo-only'})
 assert r.status_code==200,r.text
 return {'Authorization':'Bearer '+r.json()['token']}

def model(client,h,key='DLTA',target=3.8):
 return client.post(f'/api/cases/{key}/model',json={'target_price':36.1,'rationale':'Revised assumptions based on scenario review','target_weight':target,'portfolio_id':'bgf'},headers=h)

def test_authenticated_permissions_and_workflow(client):
 a,risk,chair,pm=[auth(client,u) for u in ['analyst','risk','chair','pm']]
 assert client.get('/api/cases/DLTA').status_code==401
 assert client.post('/api/auth/login',json={'username':'analyst','password':'wrong'}).status_code==401
 assert model(client,risk).status_code==403
 assert client.post('/api/cases/DLTA/submit',headers=a).status_code==409
 assert client.post('/api/cases/DLTA/evidence/D-001',headers=a).status_code==200
 assert model(client,a).status_code==200
 assert client.post('/api/cases/DLTA/risk-clear',headers=a).status_code==403
 assert client.post('/api/cases/DLTA/submit',headers=a).json()['case']['status']=='Submitted'
 assert model(client,a).status_code==409
 assert client.post('/api/cases/DLTA/approve',headers=chair).status_code==409
 assert client.post('/api/cases/DLTA/risk-clear',headers=risk).json()['case']['status']=='RiskCleared'
 assert client.post('/api/cases/DLTA/approve',headers=chair).json()['case']['status']=='Approved'
 assert client.post('/api/cases/DLTA/order-proposal',json={'idempotency_key':'fixture-key-2026'},headers=a).status_code==403
 resp=client.post('/api/cases/DLTA/order-proposal',json={'idempotency_key':'fixture-key-2026'},headers=pm)
 assert resp.status_code==200,resp.text
 assert resp.json()['proposal']['status']=='DRAFT_NOT_TRANSMITTED'
 assert resp.json()['proposal']['notional_usd']==200200.0
 repeated=client.post('/api/cases/DLTA/order-proposal',json={'idempotency_key':'fixture-key-2026'},headers=pm)
 assert repeated.status_code==200
 assert repeated.json()['proposal']['id']==resp.json()['proposal']['id']
 assert client.post('/api/cases/DLTA/new-revision',headers=a).json()['case']['status']=='Draft'
 assert client.get('/api/audit',headers=a).json()['entries']


def test_concentration_block_and_independent_source(client):
 a,risk=[auth(client,u) for u in ['analyst','risk']]
 assert model(client,a,target=8.0).status_code==200
 assert client.post('/api/cases/DLTA/evidence/D-002',headers=a).status_code==200
 assert client.post('/api/cases/DLTA/submit',headers=a).status_code==200
 fail=client.post('/api/cases/DLTA/risk-clear',headers=risk)
 assert fail.status_code==409 and 'Concentration' in fail.text
 assert client.post('/api/cases/DLTA/evidence/D-004',headers=a).status_code==409


def test_search_and_verified_upload(client):
 a,risk=[auth(client,u) for u in ['analyst','risk']]
 found=client.get('/api/search?q=capital+expenditure&security=DLTA',headers=a)
 assert found.status_code==200 and found.json()['answer_kind']=='extractive_not_generated'
 raw=b'Working capital assumptions vary with seasonal volume and supplier payments. This document is a test fixture.'
 r=client.post('/api/documents/upload?security=DLTA',files={'file':('notes.txt',raw,'text/plain')},headers=a)
 assert r.status_code==200,r.text
 doc=r.json()['id'];assert r.json()['status']=='UNVERIFIED'
 assert client.post(f'/api/cases/DLTA/evidence/{doc}',headers=a).status_code==409
 assert client.post(f'/api/documents/{doc}/verify',headers=a).status_code==403
 assert client.post(f'/api/documents/{doc}/verify',headers=risk).status_code==200
 assert client.post(f'/api/cases/DLTA/evidence/{doc}',headers=a).status_code==200
 found=client.get('/api/search?q=seasonal+volume&security=DLTA',headers=a).json()
 assert any(x['doc_id']==doc and x['page']==1 for x in found['results'])
 assert client.post('/api/documents/upload?security=DLTA',files={'file':('bad.pdf',b'invalid','application/pdf')},headers=a).status_code==415


def test_case_validation_and_comments(client):
 a,risk=[auth(client,u) for u in ['analyst','risk']]
 bad=client.post('/api/cases/DLTA/model',json={'target_price':-3,'rationale':'short','target_weight':101,'portfolio_id':'bad'},headers=a)
 assert bad.status_code==422
 assert client.post('/api/cases/DLTA/evidence/D-005',headers=a).status_code==422
 assert client.post('/api/cases/DLTA/comments',headers=risk,json={'anchor':'Valuation model','body':'Please validate the source of the earnings estimate.'}).status_code==200
 r=client.get('/api/cases/DLTA',headers=a)
 assert len(r.json()['comments'])==1
 assert r.json()['comments'][0]['actor']=='risk'
 assert client.get('/api/auth/me',headers=a).json()['role']=='Analyst'
 assert client.post('/api/auth/logout',headers=a).status_code==200
 assert client.get('/api/auth/me',headers=a).status_code==401


def test_modular_assets_served(client):
    page=client.get('/')
    assert page.status_code==200 and b'intelligence.js' in page.content
    css=client.get('/assets/intelligence.css')
    js=client.get('/assets/intelligence.js')
    assert css.status_code==200 and b'nx5' in css.content
    assert js.status_code==200 and b'nx5' in js.content

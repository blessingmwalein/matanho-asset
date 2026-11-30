"""Staging integration checks. Requires full backend dependencies and seeded test DB."""
from test_end_to_end import app,TestClient,login,mutate
import uuid

def test_calculation_saved_review_and_no_replay():
 with TestClient(app):pass
 maker=login('accounting@matanho.local');checker=login('accountingchecker@matanho.local');investor=login('investor.horizon@matanho.local')
 payload={'reference':'TEST-'+uuid.uuid4().hex,'inputs':{'start':'2026-01-01','end':'2026-01-02','principal':'36500','annual_rate':'.1'}}
 path='/api/calculations/accrual/runs'
 assert mutate(investor,'POST',path,json=payload).status_code==403
 created=mutate(maker,'POST',path,json=payload)
 assert created.status_code==200,created.text
 row=created.json();assert row['result']['amount']=='10.00'
 assert mutate(maker,'POST',path,json=payload).status_code==409
 review={'note':'Independently checked the principal, rate and date basis.','evidence_hash':row['evidence_hash']}
 assert mutate(maker,'POST',path+f"/{row['id']}/review",json=review).status_code in [403,409]
 assert mutate(checker,'POST',path+f"/{row['id']}/review",json={**review,'evidence_hash':'0'*64}).status_code==409
 assert mutate(checker,'POST',path+f"/{row['id']}/review",json=review).status_code==200
 assert mutate(checker,'POST',path+f"/{row['id']}/review",json=review).status_code==409
 assert mutate(maker,'PUT',path+f"/{row['id']}",json=payload).status_code in [404,405]

import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from app.services.form_validation import validate_details,SCHEMAS

def example(kind):
 out={}
 for f in SCHEMAS[kind]['fields']:
  if not f['required']:continue
  out[f['key']]={'email':'test@example.com','date':'2026-11-01','datetime-local':'2026-11-01T10:00','number':'0','select':f.get('options',[''])[0]}.get(f['type'],'Verified reference')
 if kind=='facility':out['maturity_date']='2027-11-01'
 return out
class FormValidation(unittest.TestCase):
 def test_complete_domain_forms(self):
  for kind in SCHEMAS:
   with self.subTest(kind=kind):validate_details(kind,example(kind))
 def test_missing_required(self):
  x=example('order');del x['decision_ref']
  with self.assertRaises(ValueError):validate_details('order',x)
 def test_unknown_rejected(self):
  with self.assertRaises(ValueError):validate_details('order',{'discard_me':'value'})
 def test_settlement_before_trade(self):
  x=example('order');x['settlement_date']='2026-10-31'
  with self.assertRaises(ValueError):validate_details('order',x)
 def test_zero_fee_allowed(self):validate_details('order',example('order'))
 def test_nonfinite_fee_rejected(self):
  x=example('order');x['estimated_fees']='NaN'
  with self.assertRaises(ValueError):validate_details('order',x)
 def test_floating_benchmark(self):
  x=example('facility');x['rate_basis']='Floating'
  with self.assertRaises(ValueError):validate_details('facility',x)
 def test_maturity(self):
  x=example('facility');x['maturity_date']=x['start_date']
  with self.assertRaises(ValueError):validate_details('facility',x)
 def test_percentage(self):
  x=example('facility');x['haircut_pct']='101'
  with self.assertRaises(ValueError):validate_details('facility',x)
 def test_email(self):
  x=example('client');x['email']='invalid'
  with self.assertRaises(ValueError):validate_details('client',x)
 def test_reversal(self):
  x=example('journal');x['reversal_date']='2026-10-01'
  with self.assertRaises(ValueError):validate_details('journal',x)
 def test_legacy_compatible(self):validate_details('order',{})
if __name__=='__main__':unittest.main(verbosity=2)

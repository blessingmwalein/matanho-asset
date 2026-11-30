"""Independent snapshot comparisons; never infer a match from fuzzy names."""
from collections import defaultdict
from datetime import date
from .accounting import num,cash
KEYS={
 'CASH':['account','currency','asof'],
 'POSITION':['account','currency','asof','instrument'],
 'INCOME':['account','currency','date','instrument','event_ref'],
 'FEE':['account','currency','date','reference'],
 'CORPORATE_ACTION':['account','currency','date','instrument','event_ref'],
 'BANK':['account','currency','date','reference'],
 'CUSTODIAN':['account','currency','date','reference','instrument']}

def reconcile(p):
 kind=p['type']
 if kind not in KEYS:raise ValueError('Unsupported reconciliation family')
 a=p['internal'];b=p['external'];tolerance=num(p.get('amount_tolerance',0));qt=num(p.get('quantity_tolerance',0))
 if not a or not b or len(a)>10000 or len(b)>10000:raise ValueError('Non-empty bounded independent snapshots required')
 if p['internal_source']==p['external_source'] or not p['internal_source'].strip() or not p['external_source'].strip():raise ValueError('Distinct identified sources required')
 if tolerance<0 or qt<0 or (tolerance>0 or qt>0) and not p.get('tolerance_policy_ref'):raise ValueError('Non-negative tolerances with policy reference required')
 buckets=[]
 for rows in [a,b]:
  d=defaultdict(list);ids=set()
  for row in rows:
   if not row.get('id') or row['id'] in ids:raise ValueError('Missing or duplicate source row identifier')
   ids.add(row['id']);key=[]
   for k in KEYS[kind]:
    v=str(row[k]).strip()
    if not v:raise ValueError('Empty matching key '+k)
    if k in ['date','asof']:date.fromisoformat(v)
    key.append(v)
   num(row['amount'])
   if kind in ['POSITION','CORPORATE_ACTION','CUSTODIAN']:num(row['quantity'])
   d[tuple(key)].append(row)
  buckets.append(d)
 results=[];left,right=buckets
 for key in sorted(set(left)|set(right)):
  x=left.get(key,[]);y=right.get(key,[]);result={'key':dict(zip(KEYS[kind],key)),'internal_ids':[r['id'] for r in x],'external_ids':[r['id'] for r in y]}
  if len(x)>1 or len(y)>1:result['status']='Ambiguous'
  elif not x or not y:result['status']='Missing internal' if not x else 'Missing external'
  else:
   delta=num(x[0]['amount'])-num(y[0]['amount']);qd=num(x[0].get('quantity',0))-num(y[0].get('quantity',0));result.update(amount_difference=cash(delta),quantity_difference=str(qd));result['status']='Matched' if abs(delta)<=tolerance and abs(qd)<=qt else 'Break'
  results.append(result)
 breaks=sum(x['status']!='Matched' for x in results)
 return {'type':kind,'results':results,'break_count':breaks,'matched_count':len(results)-breaks,'eligible_for_review':breaks==0,'status':'Pending review' if not breaks else 'Unresolved breaks','coverage':'Only supplied snapshots; completeness and source sequences require upstream certification'}

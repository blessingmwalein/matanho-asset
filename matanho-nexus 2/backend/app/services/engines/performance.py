from datetime import date
from .accounting import num

def twr(p):
 rows=p['periods'];linked=num(1);last_end=None;last_value=None;out=[]
 if not rows:raise ValueError('At least one valuation interval required')
 for x in rows:
  start=date.fromisoformat(x['start']);end=date.fromisoformat(x['end']);opening=num(x['opening']);closing=num(x['closing']);flow=num(x['end_flow']);fee=num(x.get('fee',0))
  if start>=end or opening<=0 or closing<0 or fee<0 or last_end is not None and (start!=last_end or opening!=last_value):raise ValueError('Positive opening NAV and contiguous reconciled intervals required')
  if not x.get('valuation_ref') or not x.get('flow_ref'):raise ValueError('Valuation and flow evidence required, including nil-flow confirmation')
  net=(closing-flow)/opening-1
  if net < -1:raise ValueError('Invalid NAV/flow combination')
  linked*=1+net;out.append({'start':x['start'],'end':x['end'],'net_return':str(net),'gross_return':str(net+fee/opening)});last_end=end;last_value=closing
 return {'net_twr':str(linked-1),'intervals':out,'method':'End-of-interval external flows; fee already deducted from closing NAV','limitation':'Requires valuation at every external flow. No GIPS compliance assertion.'}

from decimal import Decimal, ROUND_HALF_UP
from datetime import date
D=lambda v:Decimal(str(v))
def num(v):
 x=D(v)
 if not x.is_finite():raise ValueError('Finite decimal required')
 return x
def cash(x):return str(num(x).quantize(D('.01'),rounding=ROUND_HALF_UP))
def fifo(payload):
 lots=sorted(payload['lots'],key=lambda x:(x['date'],x['id']));qty=num(payload['quantity']);price=num(payload['price']);fees=num(payload.get('fees',0))
 if any(l.get('instrument',payload.get('instrument'))!=payload.get('instrument') or l.get('currency',payload.get('currency'))!=payload.get('currency') for l in lots):raise ValueError('Mixed instrument or currency lots are not permitted')
 if qty<=0 or price<0 or fees<0:raise ValueError('Invalid sale quantity, price or fees')
 if len({l['id'] for l in lots})!=len(lots):raise ValueError('Duplicate lot IDs')
 sale_date=date.fromisoformat(payload['sale_date']);remaining=qty;cost=D(0);used=[];residual=[]
 for lot in lots:
  q=num(lot['quantity']);c=num(lot['cost'])
  if q<=0 or c<0 or date.fromisoformat(lot['date'])>sale_date:raise ValueError('Invalid or future acquisition lot')
  take=min(remaining,q);basis=c if take==q else (c*take/q).quantize(D('.01'),rounding=ROUND_HALF_UP)
  if take:used.append({'lot_id':lot['id'],'quantity':str(take),'cost':cash(basis)})
  if q>take:residual.append({**lot,'quantity':str(q-take),'cost':cash(c-basis)})
  remaining-=take;cost+=basis
 if remaining:raise ValueError('Insufficient settled lot quantity; short sales unsupported')
 proceeds=qty*price-fees
 return {'method':'FIFO','consumed':used,'remaining_lots':residual,'net_proceeds':cash(proceeds),'released_cost':cash(cost),'realised_pnl':cash(proceeds-cost),'posting_status':'Proposal only'}
def accrual(p):
 start=date.fromisoformat(p['start']);end=date.fromisoformat(p['end']);days=(end-start).days;basis=p.get('basis','ACT/365F')
 if days<0 or basis not in ['ACT/365F','ACT/360']:raise ValueError('Invalid dates or day-count basis')
 principal=num(p['principal']);rate=num(p['annual_rate'])
 if principal<0:raise ValueError('Principal must be non-negative')
 return {'days':days,'basis':basis,'amount':cash(principal*rate*days/(365 if basis=='ACT/365F' else 360)),'convention':'Start inclusive, end exclusive; simple accrual'}
def amortisation(p):
 carrying=num(p['carrying_value']);rate=num(p['effective_period_rate']);coupons=p['cash_flows'];rows=[]
 if carrying<0 or rate<=-1 or not 1<=len(coupons)<=1200:raise ValueError('Invalid carrying value/rate/schedule')
 for n,flow in enumerate(coupons,1):
  flow=num(flow)
  if flow<0:raise ValueError('Cash receipt must be non-negative')
  interest=num(cash(carrying*rate));close=carrying+interest-flow
  if close<D('-.01'):raise ValueError('Cash flow exceeds amortised carrying value; verify effective yield')
  rows.append({'period':n,'opening':cash(carrying),'interest_income':cash(interest),'cash_received':cash(flow),'amortisation':cash(interest-flow),'closing':cash(close)});carrying=close
 return {'schedule':rows,'terminal_residual':cash(carrying),'convention':'Effective rate per supplied period; final redemption must be included in cash flows'}
def fx_revaluation(p):
 amount=num(p['foreign_balance']);old=num(p['book_functional_value']);rate=num(p['closing_rate'])
 if rate<=0 or p['account_type'] not in ['ASSET','LIABILITY']:raise ValueError('Positive rate and asset/liability classification required')
 new=num(cash(amount*rate));delta=new-old;gain=delta if p['account_type']=='ASSET' else -delta
 return {'closing_functional_value':cash(new),'balance_adjustment':cash(delta),'fx_gain_loss':cash(gain),'rate_convention':'Functional currency per one foreign currency unit'}
def corporate_action(p):
 q=num(p['quantity']);cost=num(p['cost'])
 if q<0 or cost<0:raise ValueError('Non-negative holding required')
 if p['type']=='SPLIT':
  ratio=num(p['new_per_old'])
  if ratio<=0:raise ValueError('Positive split ratio required')
  return {'new_quantity':str(q*ratio),'total_cost':cash(cost),'cost_per_unit':str(cost/(q*ratio)) if q else None,'cash_effect':'0.00'}
 if p['type']=='CASH_DIVIDEND':
  rate=num(p['per_share']);tax=num(p.get('withholding_rate',0))
  if rate<0 or not 0<=tax<=1:raise ValueError('Invalid dividend/tax rate')
  gross=num(cash(q*rate));withheld=num(cash(gross*tax))
  return {'gross_income':cash(gross),'withholding_tax':cash(withheld),'receivable':cash(gross-withheld),'recognition':'Entitlement-date proposal; payment requires separate cash reconciliation'}
 raise ValueError('Only SPLIT and CASH_DIVIDEND supported')
def attribution(p):
 rows=p['segments'];wp=[float(x['portfolio_weight']) for x in rows];wb=[float(x['benchmark_weight']) for x in rows]
 import math
 values=[*wp,*wb,*[float(x[k]) for x in rows for k in ['portfolio_return','benchmark_return']]]
 if not rows or not all(math.isfinite(x) for x in values) or any(x<0 for x in wp+wb) or abs(sum(wp)-1)>1e-8 or abs(sum(wb)-1)>1e-8:raise ValueError('Finite returns and non-negative fully invested segment weights required')
 rb=sum(w*float(x['benchmark_return']) for w,x in zip(wb,rows));rp=sum(w*float(x['portfolio_return']) for w,x in zip(wp,rows));out=[]
 for x,a,b in zip(rows,wp,wb):
  br=float(x['benchmark_return']);pr=float(x['portfolio_return'])
  out.append({'segment':x['name'],'allocation':(a-b)*(br-rb),'selection':b*(pr-br),'interaction':(a-b)*(pr-br)})
 total=sum(x[k] for x in out for k in ['allocation','selection','interaction'])
 return {'method':'Single-period Brinson-Fachler; same-currency total returns','segments':out,'portfolio_return':rp,'benchmark_return':rb,'active_return':rp-rb,'attributed_return':total,'residual':rp-rb-total}

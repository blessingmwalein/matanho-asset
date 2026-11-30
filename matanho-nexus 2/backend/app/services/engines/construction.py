import math
import numpy as np
from scipy.optimize import minimize
from .risk import array,covariance

def optimise(p):
 keys=p['asset_keys'];n=len(keys)
 if not 2<=n<=100 or len(set(keys))!=n:raise ValueError('2–100 unique asset identifiers required')
 mu=array(p['expected_returns']);current=array(p['current_weights']);lo=array(p['lower_bounds']);hi=array(p['upper_bounds']);cov=covariance(p['covariance'],n);cost=array(p.get('cost_rates',[0]*n))
 if any(len(v)!=n for v in [mu,current,lo,hi,cost]) or np.any(lo<0) or np.any(hi>1) or np.any(lo>hi) or np.any(current<0) or abs(current.sum()-1)>1e-8 or np.any(cost<0) or lo.sum()>1+1e-10 or hi.sum()<1-1e-10:raise ValueError('Invalid fully-invested long-only constraints or dimensions')
 turnover=float(p.get('max_turnover',.25));aversion=float(p.get('risk_aversion',3));mode=p.get('objective','mean_variance')
 if not math.isfinite(turnover+aversion) or not 0<=turnover<=2 or aversion<=0 or mode not in ['mean_variance','risk_budget']:raise ValueError('Invalid objective/turnover/risk aversion')
 constraints=[{'type':'eq','fun':lambda w:w.sum()-1},{'type':'ineq','fun':lambda w:turnover-np.abs(w-current).sum()}]
 for g in p.get('groups',[]):
  ids=[keys.index(k) for k in g['assets']];a=float(g['minimum']);b=float(g['maximum'])
  if not ids or len(set(ids))!=len(ids) or not 0<=a<=b<=1:raise ValueError('Invalid group exposure bounds')
  constraints.extend([{'type':'ineq','fun':lambda w,ids=ids,a=a:w[ids].sum()-a},{'type':'ineq','fun':lambda w,ids=ids,b=b:b-w[ids].sum()}])
 budget=array(p.get('risk_budgets',[1/n]*n))
 if len(budget)!=n or np.any(budget<0) or abs(budget.sum()-1)>1e-8:raise ValueError('Risk budgets must sum to one')
 def objective(w):
  variance=float(w@cov@w);transaction=float(cost@np.abs(w-current))
  if mode=='mean_variance':return aversion*.5*variance-float(mu@w)+transaction
  if variance<=1e-16:return 1e6
  rc=w*(cov@w)/variance
  return float(np.sum((rc-budget)**2))+transaction
 result=minimize(objective,current,method='SLSQP',bounds=list(zip(lo,hi)),constraints=constraints,options={'maxiter':1000,'ftol':1e-11})
 w=result.x;residual=max(abs(w.sum()-1),float(np.maximum(lo-w,0).max()),float(np.maximum(w-hi,0).max()),*[max(0,-float(c['fun'](w))) for c in constraints if c['type']=='ineq'])
 if not result.success or residual>1e-7:raise ValueError('No converged feasible solution: '+result.message)
 variance=float(w@cov@w)
 return {'weights':w.tolist(),'expected_return':float(mu@w),'volatility':math.sqrt(max(0,variance)),'two_way_turnover':float(np.abs(w-current).sum()),'estimated_cost_fraction':float(cost@np.abs(w-current)),'risk_contributions':(w*(cov@w)/variance).tolist() if variance>1e-16 else None,'max_constraint_violation':residual,'iterations':result.nit,'objective':mode,'model':'SLSQP long-only v1','status':'Proposal; constraints must be rechecked after lot rounding'}

def rebalance(p):
 # Exact-decimal sizing; proposed orders only. No automatic execution.
 from decimal import Decimal,ROUND_FLOOR
 from .accounting import num,cash
 nav=num(p['nav']);available=num(p['cash']);rows=p['assets'];orders=[];fees_total=num(0);value=num(0);weights=num(0)
 if nav<=0 or available<0 or not rows or len({r['asset'] for r in rows})!=len(rows):raise ValueError('Positive NAV, non-negative cash and unique assets required')
 for x in rows:
  price=num(x['price']);qty=num(x['quantity']);lot=num(x['lot_size']);weight=num(x['target_weight']);fee=num(x.get('fee_rate',0))
  if price<=0 or qty<0 or lot<=0 or lot!=lot.to_integral_value() or not 0<=weight<=1 or not 0<=fee<1:raise ValueError('Invalid price/holding/lot/weight/fee')
  if x['currency']!=p['currency']:raise ValueError('Cross-currency sizing requires an approved FX and funding workflow')
  target=(nav*weight/price/lot).to_integral_value(rounding=ROUND_FLOOR)*lot
  delta=target-qty
  # Trade only whole lots, leaving any existing odd lot untouched.
  trade=(abs(delta)/lot).to_integral_value(rounding=ROUND_FLOOR)*lot
  if delta<0:trade=-trade
  consideration=trade*price;fee_amount=num(cash(abs(consideration)*fee));fees_total+=fee_amount;value+=qty*price;weights+=weight
  if trade:orders.append({'asset':x['asset'],'side':'BUY' if trade>0 else 'SELL','quantity':str(abs(trade)),'limit_price':str(price),'estimated_fees':cash(fee_amount),'currency':p['currency']})
  available-=consideration+fee_amount
 if weights>1 or abs(value+num(p['cash'])-nav)>num('.01'):raise ValueError('Target weights exceed one or NAV does not reconcile to positions plus cash')
 if available<0:raise ValueError('Rebalance cannot fund costs; reduce target weights or supply more cash')
 return {'orders':sorted(orders,key=lambda x:x['side']=='BUY'),'cash_after_settlement':cash(available),'estimated_fees':cash(fees_total),'status':'Proposed only; sell proceeds are not available until settled','requirements':['Recheck mandate and rounded weights','Check liquidity, settlement funding and current prices','Maker/checker and broker acceptance required']}

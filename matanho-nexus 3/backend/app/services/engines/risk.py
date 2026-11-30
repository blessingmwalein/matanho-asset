"""Transparent reference analytics. Inputs must use consistent currencies and horizons."""
import math
import numpy as np
from scipy.stats import norm, chi2

def array(x,ndim=1):
 a=np.asarray(x,dtype=float)
 if a.ndim!=ndim or a.size==0 or not np.isfinite(a).all():raise ValueError('Non-empty finite array with correct dimensions required')
 return a

def covariance(x,n):
 a=array(x,2)
 if a.shape!=(n,n) or not np.allclose(a,a.T,atol=1e-12,rtol=0):raise ValueError('Covariance must be square and symmetric')
 if np.linalg.eigvalsh(a).min() < -1e-12:raise ValueError('Covariance must be positive semidefinite')
 return a

def var(p):
 r=array(p['returns']);c=float(p.get('confidence',.95));nav=float(p['nav']);method=p.get('method','historical')
 if not .5<c<1 or not math.isfinite(nav) or nav<=0 or not 20<=len(r)<=10000 or np.any(r < -1):raise ValueError('Valid confidence, positive NAV and 20–10000 simple daily returns required')
 mu=float(r.mean());sd=float(r.std(ddof=1));warning=[]
 if method=='historical':losses=np.sort(-r*nav)
 elif method=='monte_carlo':
  draws=int(p.get('draws',10000));seed=int(p.get('seed',42))
  if not 1000<=draws<=100000 or not 0<=seed<2**32:raise ValueError('Invalid simulation size or seed')
  losses=np.sort(-np.random.default_rng(seed).normal(mu,sd,draws)*nav);warning.append('IID normal one-day return simulation; not a full-revaluation multi-asset model')
 elif method=='parametric':
  z=norm.ppf(c);return {'method':method,'var':max(0,float((-mu+sd*z)*nav)),'expected_shortfall':max(0,float((-mu+sd*norm.pdf(z)/(1-c))*nav)),'horizon_days':1,'observations':len(r),'assumption':'Normal one-day arithmetic returns; no nonlinear repricing'}
 else:raise ValueError('Unsupported VaR method')
 # Exact empirical tail mass, with a fractional boundary observation, avoids tie bias.
 n=len(losses);tail=n*(1-c);whole=int(math.floor(tail));fraction=tail-whole
 es=(float(losses[n-whole:].sum()) if whole else 0)+(fraction*float(losses[n-whole-1]) if fraction else 0)
 return {'method':method,'var':max(0,float(losses[math.ceil(c*n)-1])),'expected_shortfall':max(0,es/tail),'horizon_days':1,'observations':len(r),'seed':int(p.get('seed',42)) if method=='monte_carlo' else None,'warnings':warning}

def factor(p):
 w=array(p['weights']);b=array(p['loadings'],2);n=len(w)
 if b.shape[0]!=n or b.shape[1]>100:raise ValueError('Factor loading dimensions do not match assets')
 f=covariance(p['factor_covariance'],b.shape[1]);specific=array(p['specific_variances'])
 if len(specific)!=n or np.any(specific<0):raise ValueError('Non-negative asset-specific variances required')
 cov=b@f@b.T+np.diag(specific);m=cov@w;variance=float(w@m)
 return {'variance':variance,'volatility':math.sqrt(max(0,variance)),'factor_exposures':(b.T@w).tolist(),'variance_contributions':(w*m).tolist(),'assumption':'Supplied calibrated factor loadings/covariance; residual risks independent'}

def bond(p):
 t=array(p['times']);cf=array(p['cash_flows']);y=float(p['yield']);freq=int(p.get('frequency',2))
 if len(t)!=len(cf) or np.any(t<=0) or np.any(cf<0) or cf.sum()<=0 or freq not in [1,2,4,12] or not math.isfinite(y) or y<=-freq:raise ValueError('Valid future times, cash flows and nominal compounded yield required')
 base=1+y/freq;pv=cf/base**(freq*t);price=float(pv.sum());duration=float((t*pv).sum()/price/base);conv=float((t*(t+1/freq)*pv).sum()/price/base**2)
 return {'dirty_price':price,'modified_duration':duration,'dv01':price*duration*.0001,'convexity':conv,'units':'Cash flows per held position; yield decimal; times years; DV01 positive loss for +1bp approximation'}

def greeks(p):
 s,k,t,v,r,q=[float(p.get(key,0)) for key in ['spot','strike','years','volatility','rate','dividend_yield']];kind=p['type']
 if not all(math.isfinite(x) for x in [s,k,t,v,r,q]) or min(s,k,t,v)<=0 or kind not in ['CALL','PUT']:raise ValueError('Positive spot/strike/time/volatility and CALL/PUT required')
 d1=(math.log(s/k)+(r-q+v*v/2)*t)/(v*math.sqrt(t));d2=d1-v*math.sqrt(t);dq=math.exp(-q*t);dr=math.exp(-r*t);sign=1 if kind=='CALL' else -1
 return {'price':sign*(s*dq*norm.cdf(sign*d1)-k*dr*norm.cdf(sign*d2)),'delta':sign*dq*norm.cdf(sign*d1),'gamma':dq*norm.pdf(d1)/(s*v*math.sqrt(t)),'vega_per_1pct':s*dq*norm.pdf(d1)*math.sqrt(t)*.01,'rho_per_1pct':sign*k*t*dr*norm.cdf(sign*d2)*.01,'model':'European Black-Scholes with continuous dividend yield; per unit, no American exercise'}

def liquidity(p):
 rows=[]
 for x in p['positions']:
  qty,adv,participation=[float(x[k]) for k in ['quantity','average_daily_volume','participation']]
  if not all(math.isfinite(v) for v in [qty,adv,participation]) or qty<0 or adv<0 or not 0<participation<=1:raise ValueError('Invalid position liquidity inputs')
  rows.append({'asset':x['asset'],'days':math.ceil(qty/(adv*participation)) if adv else (0 if qty==0 else None),'blocked':adv==0 and qty>0})
 return {'positions':rows,'assumption':'Constant daily volume and participation; no market impact or settlement delay'}

def backtest(p):
 losses=array(p['losses']);forecasts=array(p['var_forecasts']);c=float(p['confidence']);dates=p['dates']
 if len(losses)!=len(forecasts) or len(dates)!=len(losses) or len(set(dates))!=len(dates) or dates!=sorted(dates) or np.any(forecasts<0) or not .5<c<1:raise ValueError('Aligned ordered unique dates and non-negative ex-ante forecasts required')
 n=len(losses);x=int((losses>forecasts).sum());prob=1-c;rate=x/n
 def ll(a):return (x*math.log(a) if x else 0)+((n-x)*math.log1p(-a) if n>x else 0)
 lr=max(0,2*(ll(rate)-ll(prob)))
 return {'observations':n,'exceptions':x,'exception_rate':rate,'kupiec_lr':lr,'kupiec_p_value':float(chi2.sf(lr,1)),'exception_dates':[d for d,l,v in zip(dates,losses,forecasts) if l>v],'warning':'Unconditional coverage only; does not establish independence, calibration or regulatory approval'}

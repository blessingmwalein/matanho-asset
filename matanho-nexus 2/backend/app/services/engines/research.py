from datetime import datetime
from .accounting import num

def timestamp(s):
 d=datetime.fromisoformat(s.replace('Z','+00:00'))
 if d.tzinfo is None:raise ValueError('Timezone-aware timestamp required')
 return d

def normalise(p):
 """Structured filing facts only. No unverified OCR or name-based issuer assignment."""
 issuer=p['issuer_id'];known=timestamp(p['known_at']);published=timestamp(p['published_at']);units={'units':1,'thousands':1000,'millions':1000000};out=[];seen=set()
 if issuer!=p['source_issuer_id'] or not issuer:raise ValueError('Issuer identifier mismatch; manual mapping review required')
 if known<published:raise ValueError('Knowledge timestamp precedes publication')
 if len(p['content_hash'])!=64 or any(c not in '0123456789abcdef' for c in p['content_hash']):raise ValueError('SHA256 document digest required')
 for f in p['facts']:
  key=(f['metric'],f['period_end'],f['currency'])
  from datetime import date
  date.fromisoformat(f['period_end'])
  if key in seen or f['unit'] not in units or not f.get('source_page'):raise ValueError('Duplicate metric, unsupported unit or missing source page')
  seen.add(key);out.append({**f,'value':str(num(f['value'])*units[f['unit']]),'unit':'units','issuer_id':issuer,'published_at':p['published_at'],'known_at':p['known_at'],'content_hash':p['content_hash'],'status':'Pending review'})
 if not out:raise ValueError('Filing contains no structured facts')
 checks=[]
 for period,currency in {(x['period_end'],x['currency']) for x in out}:
  values={x['metric']:num(x['value']) for x in out if x['period_end']==period and x['currency']==currency}
  if all(k in values for k in ['assets','liabilities','equity']):
   delta=values['assets']-values['liabilities']-values['equity'];checks.append({'period_end':period,'currency':currency,'identity':'assets = liabilities + equity','difference':str(delta),'passed':abs(delta)<=num('.01')})
 return {'facts':out,'checks':checks,'eligible_for_review':all(c['passed'] for c in checks),'status':'Structured import proposal; source authenticity and accounting mapping require review'}

def point_in_time(p):
 asof=timestamp(p['asof']);selected={}
 for x in p['facts']:
  # Both source publication and system knowledge must pre-date the query.
  published=timestamp(x['published_at']);known=timestamp(x['known_at']);approved=timestamp(x['approved_at']) if x.get('approved_at') else None
  if x['issuer_id']!=p['issuer_id'] or x['status']!='Approved' or approved is None or max(published,known,approved)>asof:continue
  key=(x['metric'],x['period_end'],x['currency']);old=selected.get(key)
  if old is None or (published,known)>(timestamp(old['published_at']),timestamp(old['known_at'])):selected[key]=x
 return {'asof':p['asof'],'facts':list(selected.values()),'lookahead_policy':'Publication, first-known and approval times all at or before as-of'}

def valuations(p):
 """Point-in-time market-cap and P/E series from supplied governed snapshots."""
 output=[]
 for observation in p['prices']:
  at=timestamp(observation['asof']);price=num(observation['price'])
  if observation['issuer_id']!=p['issuer_id'] or price<=0 or observation['status']!='Approved' or timestamp(observation['known_at'])>at or timestamp(observation['approved_at'])>at:raise ValueError('Price must be positive, issuer matched and known/approved by valuation time')
  facts=point_in_time({'issuer_id':p['issuer_id'],'asof':observation['asof'],'facts':p['facts']})['facts']
  same=[x for x in facts if x['currency']==observation['currency']]
  latest={}
  for x in same:
   if x['period_end']>at.date().isoformat():raise ValueError('Financial period cannot end after valuation date')
   if x['metric'] not in latest or x['period_end']>latest[x['metric']]['period_end']:latest[x['metric']]=x
  shares=latest.get('shares_outstanding');eps=latest.get('eps_ttm');share_value=num(shares['value']) if shares else None;eps_value=num(eps['value']) if eps else None
  output.append({'asof':observation['asof'],'price':str(price),'currency':observation['currency'],'market_cap':str(price*share_value) if share_value is not None and share_value>0 else None,'pe_ttm':str(price/eps_value) if eps_value is not None and eps_value>0 else None,'share_period':shares['period_end'] if shares else None,'eps_period':eps['period_end'] if eps else None,'missing_or_nonpositive_inputs':[name for name,value in [('shares_outstanding',share_value),('eps_ttm',eps_value)] if value is None or value<=0]})
 return {'series':output,'assumption':'Same-currency unadjusted price, per-share earnings and share count; caller must apply consistent split basis; no fabricated missing ratios'}

"""Nexus Research Pro v5: local integration reference. DEMO DATA ONLY.
Run: uvicorn backend.app:app --reload from project root.
Auth/audit gates are real server-side demonstration controls, not production security accreditation.
"""
from __future__ import annotations
import hashlib, json, math, os, re, secrets, sqlite3, time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from fastapi import FastAPI, HTTPException, UploadFile, File, Depends, Header, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent.parent
DB = Path(os.environ.get('NEXUS_DEMO_DB', str(ROOT / 'nexus_demo.sqlite3')))
WEB = ROOT / 'web'
app = FastAPI(title='Nexus Research Pro v5 local integration reference', version='5.0.0')
app.mount('/assets', StaticFiles(directory=str(WEB/'assets')), name='assets')
USERS = {'analyst': 'Analyst', 'risk': 'Risk Officer', 'chair': 'IC Chair', 'pm': 'Portfolio Manager'}
PASS = os.environ.get('NEXUS_DEMO_PASSWORD', 'nexus-demo-only')
PORTFOLIOS = {
 'bgf': {'name':'Balanced Growth Fund','nav_usd':28600000,'cash_pct':11.4,'limit_pct':5.0,'weights':{'DLTA':3.1,'INN':4.4,'ECO':2.1,'SIM':1.7,'PDL':.8,'ZB':1.4,'TB28':3.6}},
 'uef': {'name':'USD Equity Fund','nav_usd':15800000,'cash_pct':8.2,'limit_pct':7.0,'weights':{'DLTA':0,'INN':0,'ECO':0,'SIM':4.9,'PDL':3.8,'ZB':0,'TB28':0}},
 'pension': {'name':'Pension Mandate 04','nav_usd':9400000,'cash_pct':6.3,'limit_pct':6.0,'weights':{'DLTA':4.5,'INN':5.2,'ECO':1.5,'SIM':.9,'PDL':.5,'ZB':1.8,'TB28':5.4}}
}
SECURITIES = {'DLTA':'Delta Corporation','INN':'Innscor Africa','ECO':'Econet Wireless','SIM':'Simbisa Brands','PDL':'Padenga Holdings','ZB':'ZB Financial Holdings','TB28':'Sovereign note 2028'}

def utc(): return datetime.now(timezone.utc).isoformat(timespec='seconds')

def pwd_hash(p,salt): return hashlib.pbkdf2_hmac('sha256',p.encode(),bytes.fromhex(salt),140000).hex()

@contextmanager
def db():
 DB.parent.mkdir(parents=True,exist_ok=True)
 c=sqlite3.connect(DB,timeout=5.0,isolation_level=None)
 c.row_factory=sqlite3.Row
 c.execute('PRAGMA foreign_keys=ON')
 c.execute('PRAGMA busy_timeout=5000')
 try: yield c
 finally: c.close()

def audit(c, who, action, resource, payload=None):
 raw=json.dumps(payload or {},sort_keys=True,separators=(',',':'))
 c.execute('INSERT INTO audit(ts,actor,action,resource,detail) VALUES(?,?,?,?,?)',(utc(),who,action,resource,raw))

def seed():
 with db() as c:
  c.executescript('''
  CREATE TABLE IF NOT EXISTS users(username TEXT PRIMARY KEY, role TEXT NOT NULL, salt TEXT NOT NULL, pwd TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,username TEXT NOT NULL REFERENCES users(username),expiry INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY,security TEXT NOT NULL,title TEXT NOT NULL,source TEXT NOT NULL,document_date TEXT NOT NULL,verified INTEGER NOT NULL DEFAULT 0,uploaded_by TEXT NOT NULL,sha256 TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS passages(id INTEGER PRIMARY KEY AUTOINCREMENT,doc_id TEXT NOT NULL REFERENCES docs(id),page INTEGER NOT NULL,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS cases(id INTEGER PRIMARY KEY AUTOINCREMENT,security TEXT NOT NULL,author TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Draft',model_price REAL,model_rationale TEXT,model_version INTEGER NOT NULL DEFAULT 0,target_weight REAL NOT NULL DEFAULT 3.8,portfolio_id TEXT NOT NULL DEFAULT 'bgf',revision_of INTEGER,reviewer TEXT,chair TEXT,decision_hash TEXT,created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS case_evidence(case_id INTEGER NOT NULL REFERENCES cases(id),doc_id TEXT NOT NULL REFERENCES docs(id),PRIMARY KEY(case_id,doc_id));
  CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY AUTOINCREMENT,security TEXT NOT NULL,case_id INTEGER NOT NULL REFERENCES cases(id),actor TEXT NOT NULL,anchor TEXT NOT NULL,body TEXT NOT NULL,ts TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS proposals(id INTEGER PRIMARY KEY AUTOINCREMENT,case_id INTEGER NOT NULL REFERENCES cases(id),actor TEXT NOT NULL,idempotency_key TEXT NOT NULL UNIQUE,status TEXT NOT NULL,notional_usd REAL NOT NULL,target_weight REAL NOT NULL,created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,ts TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,resource TEXT NOT NULL,detail TEXT NOT NULL);
  ''')
  if not c.execute('SELECT COUNT(*) n FROM users').fetchone()['n']:
   for name,role in USERS.items():
    salt=secrets.token_hex(16)
    c.execute('INSERT INTO users VALUES(?,?,?,?)',(name,role,salt,pwd_hash(PASS,salt)))
  if not c.execute('SELECT COUNT(*) n FROM docs').fetchone()['n']:
   demo=[
    ('D-001','DLTA','FY2026 fictional financial observations','Synthetic financial fixture','2026-11-29',1,'Revenue 142.0 million units, EBITDA 32.8 million units, operating cash flow 27.1 million units and capex 13.4 million units. Values are synthetic and must not be presented as issuer disclosures.'),
    ('D-002','DLTA','Consumer demand and distribution analysis','Synthetic analyst fixture','2026-11-30',1,'A 5% reduction in forecast volumes would weaken earnings. Higher working-capital needs may reduce free cash flow. This research is a generated test scenario, not a management statement.'),
    ('D-003','DLTA','Portfolio controls snapshot','Synthetic IBOR fixture','2026-12-01',1,'Balanced Growth Fund holds 3.10 percent of NAV in Delta Corporation; issuer concentration limit is 5 percent. Portfolio NAV is USD 28.6 million. These are fabricated test values.'),
    ('D-004','SIM','Regional restaurant expansion scenario','Synthetic issuer fixture','2026-12-01',1,'Simbisa sample growth assumption is 14 percent and selected price USD 0.56. No official financial filings or verified market prices are connected.'),
    ('D-005','ZB','Bank credit and funding review','Synthetic bank fixture','2026-12-01',1,'For a banking investment, tangible book value, sustainable return on equity and cost of equity should be used together. Credit loss assumptions must be independently validated.'),
    ('D-006','TB28','Fixed-income scenario assumptions','Synthetic bond fixture','2026-12-01',1,'Discount contractual coupon cash flows and face value using a yield consistent with cash-flow frequency. Price duration and spread sensitivity using a repeatable valuation schedule.')
   ]
   for ident,s,title,src,d,v,body in demo:
    digest=hashlib.sha256(body.encode()).hexdigest()
    c.execute('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?)',(ident,s,title,src,d,v,'seed',digest))
    c.execute('INSERT INTO passages(doc_id,page,body) VALUES(?,?,?)',(ident,1,body))
  for security in SECURITIES:
   if not c.execute('SELECT id FROM cases WHERE security=?',(security,)).fetchone():
    c.execute('INSERT INTO cases(security,author,created_at) VALUES(?,?,?)',(security,'analyst',utc()))

@app.on_event('startup')
def start(): seed()

@app.get('/')
def home(): return FileResponse(WEB/'index.html')

@app.get('/api/health')
def health(): return {'status':'ok','mode':'synthetic-reference','data_provider':'none','ibor':'seeded','order_execution':False,'live_data':False,'version':'5.0'}

class Login(BaseModel):
 username:str; password:str

@app.post('/api/auth/login')
def login(p: Login):
 with db() as c:
  user=c.execute('SELECT * FROM users WHERE username=?',(p.username,)).fetchone()
  if not user or not secrets.compare_digest(pwd_hash(p.password,user['salt']) if user else '0'*64,user['pwd'] if user else '1'*64):
   raise HTTPException(401,'Invalid credentials')
  token=secrets.token_urlsafe(32)
  c.execute('INSERT INTO sessions VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),p.username,int(time.time())+14400))
  audit(c,p.username,'auth.login','session',{})
  return {'token':token,'username':p.username,'role':user['role'],'expires_in':14400,'mode':'demo'}

def actor(authorization:Optional[str]=Header(default=None)):
 if not authorization or not authorization.startswith('Bearer '): raise HTTPException(401,'Sign in required')
 token=authorization.split(' ',1)[1]
 h=hashlib.sha256(token.encode()).hexdigest()
 with db() as c:
  u=c.execute('SELECT u.username,u.role,s.expiry FROM users u JOIN sessions s ON u.username=s.username WHERE s.token_hash=?',(h,)).fetchone()
  if not u or u['expiry']<time.time():raise HTTPException(401,'Session expired')
  return {'username':u['username'],'role':u['role']}

def role(u, allowed):
 if u['role'] not in allowed: raise HTTPException(403,'Independent role required: '+', '.join(allowed))

def case_row(c, security):
 if security not in SECURITIES:raise HTTPException(404,'Unknown security')
 row=c.execute('SELECT * FROM cases WHERE security=? ORDER BY id DESC LIMIT 1',(security,)).fetchone()
 if row is None:raise HTTPException(404,'Case missing')
 return row

def snapshot(row, evidence):
 return hashlib.sha256(json.dumps({'security':row['security'],'model_version':row['model_version'],'model_price':row['model_price'],'model_rationale':row['model_rationale'],'portfolio_id':row['portfolio_id'],'target_weight':row['target_weight'],'evidence':sorted(evidence)},sort_keys=True).encode()).hexdigest()

def case_evidence(c,row):
 return [x['doc_id'] for x in c.execute('SELECT doc_id FROM case_evidence WHERE case_id=?',(row['id'],)).fetchall()]

def controls(row):
 p=PORTFOLIOS.get(row['portfolio_id'])
 if not p:return {'ok':False,'reason':'Portfolio not available'}
 w=float(p['weights'].get(row['security'],0))
 t=float(row['target_weight'])
 delta=t-w
 if delta<0: return {'ok':False,'reason':'Sell scenario requires separate execution workflow','current':w,'target':t}
 if t>p['limit_pct']+1e-9: return {'ok':False,'reason':'Concentration limit breached','current':w,'target':t,'limit':p['limit_pct']}
 notional = p['nav_usd']*delta/100
 fee_bps=35.0  # Demo trading-cost assumption, not a broker quotation.
 fees=notional*fee_bps/10000
 cash_after=p['nav_usd']*p['cash_pct']/100-notional-fees
 if cash_after< -0.005:return {'ok':False,'reason':'Insufficient cash after estimated transaction charges','current':w,'target':t,'cash_pct':p['cash_pct'],'fee_bps':fee_bps,'cash_after_usd':round(cash_after,2)}
 if row['model_price'] is None or row['model_price']<=0:return {'ok':False,'reason':'Valuation missing'}
 return {'ok':True,'reason':'Pre-trade demo limits passed','current':w,'target':t,'limit':p['limit_pct'],'cash_pct':p['cash_pct'],'notional_usd':round(notional,2),'estimated_fees_usd':round(fees,2),'fee_bps':fee_bps,'cash_after_usd':round(cash_after,2)}

def response_case(c,row):
 evidence=case_evidence(c,row)
 comments=[dict(x) for x in c.execute('SELECT * FROM comments WHERE case_id=? ORDER BY id DESC',(row['id'],))]
 props=[dict(x) for x in c.execute('SELECT * FROM proposals WHERE case_id=? ORDER BY id DESC',(row['id'],))]
 audits=[dict(a) for a in c.execute('SELECT * FROM audit WHERE resource=? ORDER BY id DESC LIMIT 70',(f"case:{row['id']}",))]
 return {'case':dict(row),'evidence':evidence,'comments':comments,'proposals':props,'audits':audits,'snapshot':snapshot(row,evidence),'controls':controls(row)}

@app.get('/api/auth/me')
def me(u=Depends(actor)):return u

@app.post('/api/auth/logout')
def logout(authorization:Optional[str]=Header(None),u=Depends(actor)):
 h=hashlib.sha256(authorization.split(' ',1)[1].encode()).hexdigest()
 with db() as c:
  c.execute('DELETE FROM sessions WHERE token_hash=?',(h,))
  audit(c,u['username'],'auth.logout','session')
 return {'ok':True}

@app.get('/api/portfolios')
def portfolios(u=Depends(actor)):
 return {'as_of':'2026-12-01','source':'synthetic IBOR fixture','base_currency':'USD','portfolios':PORTFOLIOS}

@app.get('/api/cases/{security}')
def get_case(security:str,u=Depends(actor)):
 with db() as c:return response_case(c,case_row(c,security))

class ModelPatch(BaseModel):
 target_price:float=Field(gt=0,le=1e9)
 rationale:str=Field(min_length=10,max_length=1000)
 target_weight:float=Field(ge=0,le=100)
 portfolio_id:str

@app.post('/api/cases/{security}/model')
def update_model(security:str, p:ModelPatch, u=Depends(actor)):
 role(u,['Analyst'])
 if not math.isfinite(p.target_price) or not math.isfinite(p.target_weight):raise HTTPException(422,'Non-finite inputs rejected')
 if p.portfolio_id not in PORTFOLIOS:raise HTTPException(422,'Invalid portfolio')
 with db() as c:
  row=case_row(c,security)
  if row['status']!='Draft':raise HTTPException(409,'Only Draft cases may change; create an amendment')
  c.execute('UPDATE cases SET model_price=?,model_rationale=?,model_version=model_version+1,target_weight=?,portfolio_id=? WHERE id=?',(p.target_price,p.rationale,p.target_weight,p.portfolio_id,row['id']))
  audit(c,u['username'],'model.version.saved',f'case:{row["id"]}',p.model_dump())
  return response_case(c,case_row(c,security))

@app.post('/api/cases/{security}/evidence/{doc_id}')
def link_evidence(security:str,doc_id:str,u=Depends(actor)):
 role(u,['Analyst'])
 with db() as c:
  row=case_row(c,security)
  d=c.execute('SELECT * FROM docs WHERE id=?',(doc_id,)).fetchone()
  if row['status']!='Draft':raise HTTPException(409,'Case must be Draft')
  if not d or d['security']!=security:raise HTTPException(422,'Evidence must match security')
  if not d['verified']:raise HTTPException(409,'Evidence must be independently verified')
  c.execute('INSERT OR IGNORE INTO case_evidence VALUES(?,?)',(row['id'],doc_id))
  audit(c,u['username'],'evidence.linked',f'case:{row["id"]}',{'doc_id':doc_id})
  return response_case(c,row)

@app.post('/api/cases/{security}/submit')
def submit(security:str,u=Depends(actor)):
 role(u,['Analyst'])
 with db() as c:
  row=case_row(c,security)
  if row['status']!='Draft' or row['model_version']<1 or not case_evidence(c,row):raise HTTPException(409,'Draft model and independently verified evidence required')
  if row['author']!=u['username']:raise HTTPException(403,'Case belongs to a different analyst')
  evidence=case_evidence(c,row)
  h=snapshot(row,evidence)
  c.execute('UPDATE cases SET status=?,decision_hash=? WHERE id=?',('Submitted',h,row['id']))
  audit(c,u['username'],'case.submitted',f'case:{row["id"]}',{'snapshot_hash':h})
  return response_case(c,case_row(c,security))

@app.post('/api/cases/{security}/risk-clear')
def risk_clear(security:str,u=Depends(actor)):
 role(u,['Risk Officer'])
 with db() as c:
  row=case_row(c,security)
  if row['status']!='Submitted':raise HTTPException(409,'Submitted case required')
  if u['username']==row['author']:raise HTTPException(403,'Risk checker must be independent')
  if row['decision_hash']!=snapshot(row,case_evidence(c,row)):raise HTTPException(409,'Research snapshot changed')
  pre=controls(row)
  if not pre['ok']:raise HTTPException(409,pre['reason'])
  c.execute('UPDATE cases SET status=?,reviewer=? WHERE id=?',('RiskCleared',u['username'],row['id']))
  audit(c,u['username'],'risk.cleared',f'case:{row["id"]}',pre)
  return response_case(c,case_row(c,security))

@app.post('/api/cases/{security}/approve')
def approve(security:str,u=Depends(actor)):
 role(u,['IC Chair'])
 with db() as c:
  row=case_row(c,security)
  if row['status']!='RiskCleared':raise HTTPException(409,'Independent risk clearance required')
  if u['username'] in [row['author'],row['reviewer']]:raise HTTPException(403,'Independent chair required')
  if row['decision_hash']!=snapshot(row,case_evidence(c,row)):raise HTTPException(409,'Stale snapshot')
  c.execute('UPDATE cases SET status=?,chair=? WHERE id=?',('Approved',u['username'],row['id']))
  audit(c,u['username'],'case.approved',f'case:{row["id"]}',{'snapshot_hash':row['decision_hash']})
  return response_case(c,case_row(c,security))

class OrderRequest(BaseModel):
 idempotency_key:str=Field(min_length=8,max_length=128)

@app.post('/api/cases/{security}/order-proposal')
def order_proposal(security:str,p:OrderRequest,u=Depends(actor)):
 role(u,['Portfolio Manager'])
 with db() as c:
  row=case_row(c,security)
  if row['status'] not in ['Approved','OrderProposed']:raise HTTPException(409,'Approved case required')
  if row['decision_hash']!=snapshot(row,case_evidence(c,row)):raise HTTPException(409,'Approved research snapshot changed')
  pre=controls(row)
  if not pre['ok']:raise HTTPException(409,'Recheck failed: '+pre['reason'])
  existing=c.execute('SELECT * FROM proposals WHERE idempotency_key=?',(p.idempotency_key,)).fetchone()
  if existing:
   if existing['case_id']!=row['id']:raise HTTPException(409,'Idempotency key collision')
   return {'proposal':dict(existing),'case':response_case(c,row)}
  c.execute('INSERT INTO proposals(case_id,actor,idempotency_key,status,notional_usd,target_weight,created_at) VALUES(?,?,?,?,?,?,?)',(row['id'],u['username'],p.idempotency_key,'DRAFT_NOT_TRANSMITTED',pre['notional_usd'],row['target_weight'],utc()))
  c.execute('UPDATE cases SET status=? WHERE id=?',('OrderProposed',row['id']))
  audit(c,u['username'],'order.proposal.created',f'case:{row["id"]}',{'notional_usd':pre['notional_usd'],'idempotency_key':p.idempotency_key})
  return {'proposal':dict(c.execute('SELECT * FROM proposals WHERE idempotency_key=?',(p.idempotency_key,)).fetchone()),'case':response_case(c,case_row(c,security))}

@app.post('/api/cases/{security}/new-revision')
def new_revision(security:str,u=Depends(actor)):
 role(u,['Analyst'])
 with db() as c:
  row=case_row(c,security)
  if row['status']=='Draft':raise HTTPException(409,'A draft already exists')
  c.execute('INSERT INTO cases(security,author,revision_of,model_price,model_rationale,model_version,target_weight,portfolio_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)',(security,u['username'],row['id'],row['model_price'],row['model_rationale'],row['model_version'],row['target_weight'],row['portfolio_id'],utc()))
  new=c.execute('SELECT * FROM cases WHERE security=? ORDER BY id DESC LIMIT 1',(security,)).fetchone()
  audit(c,u['username'],'case.revision.created',f'case:{new["id"]}',{'supersedes':row['id']})
  return response_case(c,new)

class Comment(BaseModel):
 anchor:str=Field(min_length=2,max_length=60)
 body:str=Field(min_length=2,max_length=2000)

@app.post('/api/cases/{security}/comments')
def add_comment(security:str,p:Comment,u=Depends(actor)):
 with db() as c:
  row=case_row(c,security)
  c.execute('INSERT INTO comments(security,case_id,actor,anchor,body,ts) VALUES(?,?,?,?,?,?)',(security,row['id'],u['username'],p.anchor,p.body,utc()))
  audit(c,u['username'],'comment.created',f'case:{row["id"]}',{'anchor':p.anchor,'length':len(p.body)})
  return response_case(c,row)

@app.get('/api/audit')
def get_audit(security:str='DLTA',u=Depends(actor)):
 if security not in SECURITIES: raise HTTPException(404,'Unknown security')
 with db() as c:
  rows=c.execute("SELECT a.* FROM audit a JOIN cases k ON a.resource='case:'||k.id WHERE k.security=? ORDER BY a.id DESC LIMIT 100",(security,)).fetchall()
  return {'entries':[dict(r) for r in rows],'kind':'append-only reference log'}

@app.get('/api/documents')
def get_docs(security:str='DLTA',u=Depends(actor)):
 with db() as c:return {'documents':[dict(d) for d in c.execute('SELECT * FROM docs WHERE security=? ORDER BY id',(security,))]}

@app.get('/api/search')
def search(q:str='',security:str='DLTA',u=Depends(actor)):
 tokens=[w.lower() for w in re.findall(r'[a-zA-Z0-9]{3,}',q)][:12]
 with db() as c:
  rows=c.execute('SELECT p.page,p.body,p.doc_id,d.title,d.verified,d.document_date,d.source FROM passages p JOIN docs d ON p.doc_id=d.id WHERE d.security=?',(security,)).fetchall()
  scored=[]
  for r in rows:
   body=r['body'].lower()
   score=sum(body.count(t) for t in tokens)
   if tokens and not score:continue
   data=dict(r);data['score']=score;scored.append(data)
  scored.sort(key=lambda x:(-x['score'],x['doc_id']))
  return {'query':q,'results':scored[:12],'answer_kind':'extractive_not_generated','data_mode':'synthetic fixtures / imported documents'}

@app.post('/api/documents/upload')
async def upload_document(security:str, file:UploadFile=File(...),u=Depends(actor)):
 role(u,['Analyst'])
 if security not in SECURITIES:raise HTTPException(422,'Unknown security')
 name=(file.filename or '')[:180]
 if not name.lower().endswith(('.pdf','.txt')):raise HTTPException(415,'Only PDF and plain text accepted in reference server')
 data=await file.read(5_000_001)
 if len(data)>5_000_000:raise HTTPException(413,'File exceeds 5MB')
 if name.lower().endswith('.pdf'):
  if not data.startswith(b'%PDF'):raise HTTPException(415,'Invalid PDF signature')
  try:
   import fitz
   doc=fitz.open(stream=data,filetype='pdf')
   if len(doc)>50:raise ValueError('PDF exceeds 50 pages')
   pages=[(i+1,p.get_text('text')[:15000]) for i,p in enumerate(doc)]
  except Exception as e:raise HTTPException(422,'PDF text extraction failed: '+str(e)[:100])
 else:
  try:pages=[(1,data.decode('utf-8',errors='strict'))]
  except UnicodeDecodeError:raise HTTPException(415,'Text must be UTF-8')
 if not any(t.strip() for _,t in pages):raise HTTPException(422,'No extractable text; scanned PDFs need separate OCR')
 ident='U-'+secrets.token_hex(5).upper()
 with db() as c:
  c.execute('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?)',(ident,security,name,'User uploaded - unverified',utc()[:10],0,u['username'],hashlib.sha256(data).hexdigest()))
  for page,body in pages:c.execute('INSERT INTO passages(doc_id,page,body) VALUES(?,?,?)',(ident,page,body))
  audit(c,u['username'],'document.uploaded',f'doc:{ident}',{'name':name,'pages':len(pages),'sha256':hashlib.sha256(data).hexdigest()})
 return {'id':ident,'status':'UNVERIFIED','pages':len(pages),'note':'Must be verified by independent reviewer before linking to case'}

@app.post('/api/documents/{doc_id}/verify')
def verify_document(doc_id:str,u=Depends(actor)):
 role(u,['Risk Officer'])
 with db() as c:
  row=c.execute('SELECT * FROM docs WHERE id=?',(doc_id,)).fetchone()
  if not row:raise HTTPException(404,'Document missing')
  if row['uploaded_by']==u['username']:raise HTTPException(403,'Independent verification required')
  c.execute('UPDATE docs SET verified=1 WHERE id=?',(doc_id,))
  audit(c,u['username'],'document.verified',f'doc:{doc_id}',{'sha256':row['sha256']})
 return {'id':doc_id,'status':'VERIFIED'}

# No broker, OMS or market-data execution endpoint is provided intentionally.

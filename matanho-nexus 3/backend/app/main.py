from __future__ import annotations
import os, time, uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, Request, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from .config import settings, validate_production
from .db import Base, engine, SessionLocal
from .seed import seed
from .security import enforce_csrf
from .routers import auth, core, orders, research, reconciliation, accounting, kyc, documents, investor, admin
from . import models_v3
from .routers import institutional, calculations

@asynccontextmanager
async def lifespan(app:FastAPI):
    validate_production()
    if not settings.production:
        Base.metadata.create_all(bind=engine)
        if settings.bootstrap_seed:
            with SessionLocal() as db: seed(db)
    Path(settings.document_root).mkdir(parents=True,exist_ok=True)
    yield

app=FastAPI(title='Matanho Nexus API',version='3.2.0',docs_url='/api/docs',openapi_url='/api/openapi.json',redoc_url=None,lifespan=lifespan)

if settings.cors_origins:
    app.add_middleware(CORSMiddleware,allow_origins=list(settings.cors_origins),allow_credentials=True,allow_methods=['GET','POST','PUT','PATCH','DELETE','OPTIONS'],allow_headers=['Authorization','Content-Type','X-CSRF-Token','X-Request-ID'])

_rate=defaultdict(deque)
def _rate_check(key:str,limit:int,window:int=60)->bool:
    now=time.time();q=_rate[key]
    while q and q[0]<now-window:q.popleft()
    if len(q)>=limit:return False
    q.append(now);return True

@app.middleware('http')
async def security_middleware(request:Request,call_next):
    request.state.request_id=request.headers.get('x-request-id') or uuid.uuid4().hex
    length=request.headers.get('content-length')
    if length and int(length)>30*1024*1024:return JSONResponse({'detail':'Request too large'},status_code=413)
    ip=request.client.host if request.client else 'unknown'
    if request.url.path=='/api/auth/login' and not _rate_check('login:'+ip,12,60):return JSONResponse({'detail':'Too many requests; retry later'},status_code=429)
    if request.url.path.startswith('/api/public/onboarding') and not _rate_check('onboard:'+ip,20,3600):return JSONResponse({'detail':'Too many requests; retry later'},status_code=429)
    if request.url.path.startswith('/api/external/counterparty/') and not _rate_check('counterparty:'+ip,300,60):return JSONResponse({'detail':'Too many requests; retry later'},status_code=429)
    if request.url.path.startswith('/api/') and request.method not in {'GET','HEAD','OPTIONS'} and not request.url.path.startswith(('/api/auth/login','/api/public/','/api/external/')):
        try:enforce_csrf(request)
        except HTTPException as e:return JSONResponse({'detail':e.detail},status_code=e.status_code)
    response=await call_next(request)
    response.headers['X-Request-ID']=request.state.request_id
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['X-Frame-Options']='DENY'
    response.headers['Referrer-Policy']='strict-origin-when-cross-origin'
    response.headers['Permissions-Policy']='camera=(), microphone=(), geolocation=(), payment=()'
    response.headers['Cross-Origin-Opener-Policy']='same-origin'
    response.headers['Cross-Origin-Resource-Policy']='same-origin'
    response.headers['Content-Security-Policy']="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    if settings.secure_cookies:response.headers['Strict-Transport-Security']='max-age=31536000; includeSubDomains'
    if request.url.path.startswith('/api/') and request.url.path not in {'/api/health','/api/ready'}:response.headers['Cache-Control']='no-store'
    return response

@app.get('/api/health',tags=['health'])
def health():return {'status':'ok','service':'matanho-nexus','version':'3.0.0'}

@app.get('/api/ready',tags=['health'])
def ready():
    try:
        with engine.connect() as c:c.exec_driver_sql('SELECT 1')
        return {'status':'ready','database':'ok'}
    except Exception as e:raise HTTPException(503,'Database unavailable')

app.include_router(auth.router);app.include_router(core.router);app.include_router(orders.router);app.include_router(research.router);app.include_router(reconciliation.router);app.include_router(reconciliation.external);app.include_router(accounting.router);app.include_router(kyc.public);app.include_router(kyc.router);app.include_router(documents.router);app.include_router(investor.router);app.include_router(admin.router);app.include_router(admin.integrations);app.include_router(institutional.router);app.include_router(calculations.router)

frontend=Path(__file__).resolve().parents[2]/'frontend'
app.mount('/',StaticFiles(directory=frontend,html=True),name='frontend')

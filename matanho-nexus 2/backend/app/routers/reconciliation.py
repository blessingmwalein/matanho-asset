from __future__ import annotations
import csv, hashlib, io, secrets
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File, Header
from pydantic import BaseModel, Field, model_validator
from ..services.financial_controls import validate_trade
from sqlalchemy import select, func
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, CounterpartySource, CounterpartyRecord, ReconciliationRun, ReconciliationMatch, Execution
from ..rbac import require
from ..services.audit import audit
from ..services.reconciliation import create_run

router=APIRouter(prefix='/api/reconciliations',tags=['reconciliations'])
external=APIRouter(prefix='/api/external/counterparty',tags=['counterparty-external'])

class RecordIn(BaseModel):
    external_ref:str
    record_type:str='TRADE'
    payload:dict
    @model_validator(mode='after')
    def validate_payload(self):
        if self.record_type!='TRADE':raise ValueError('Only TRADE evidence is supported')
        validate_trade(self.payload)
        return self
class RunIn(BaseModel): business_date:str; control_family:str=Field(default='Trades',pattern='^Trades$')
class ResolutionIn(BaseModel): root_cause:str; resolution_note:str
class ExternalBatch(BaseModel): records:list[RecordIn]=__import__('pydantic').Field(min_length=1,max_length=1000)

def _hash(payload:dict)->str:
    import json
    return hashlib.sha256(json.dumps(payload,sort_keys=True,separators=(',',':')).encode()).hexdigest()

def _source(db,sid,org):
    s=db.get(CounterpartySource,sid)
    if not s or s.organization_id!=org:raise HTTPException(404,'Counterparty source not found')
    return s

def _record_dict(db,r):
    if not r:return None
    s=db.get(CounterpartySource,r.source_id)
    return {'id':r.id,'source_id':r.source_id,'source_name':s.name if s else '', 'party_type':s.party_type if s else '', 'external_ref':r.external_ref,'record_type':r.record_type,'payload':r.payload,'content_hash':r.content_hash,'received_at':r.received_at,'channel':s.channel if s else ''}

def _match_dict(db,m):
    e=db.get(Execution,m.execution_id) if m.execution_id else None
    br=db.get(CounterpartyRecord,m.broker_record_id) if m.broker_record_id else None
    cr=db.get(CounterpartyRecord,m.custodian_record_id) if m.custodian_record_id else None
    return {'id':m.id,'run_id':m.run_id,'status':m.status,'confidence':m.confidence,'differences':m.differences,'root_cause':m.root_cause,'resolution_note':m.resolution_note,'execution':{'id':e.id,'execution_ref':e.execution_ref,'broker_execution_ref':e.broker_execution_ref,'quantity':e.quantity,'price':e.price,'trade_date':e.trade_date,'settlement_date':e.settlement_date} if e else None,'broker_record':_record_dict(db,br),'custodian_record':_record_dict(db,cr),'maker_user_id':m.maker_user_id,'checker_user_id':m.checker_user_id,'closed_at':m.closed_at}

@router.get('/sources')
def sources(user:User=Depends(require('recon.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(CounterpartySource).where(CounterpartySource.organization_id==user.organization_id).order_by(CounterpartySource.party_type,CounterpartySource.name)).all()
    return [{'id':s.id,'name':s.name,'party_type':s.party_type,'channel':s.channel,'status':s.status,'config':s.config_json} for s in rows]

@router.post('/sources/{source_id}/rotate-key')
def rotate_key(source_id:int,request:Request,user:User=Depends(require('integrations.manage')),db:Session=Depends(get_db)):
    s=_source(db,source_id,user.organization_id);raw=secrets.token_urlsafe(32);s.api_key_hash=hashlib.sha256(raw.encode()).hexdigest();audit(db,user.organization_id,user,'counterparty.api_key_rotated','counterparty_source',str(s.id),{'name':s.name},getattr(request.state,'request_id',''));db.commit();return {'source_id':s.id,'api_key':raw,'warning':'Store this key now. It is returned only once.'}

@router.post('/sources/{source_id}/records')
def ingest_record(source_id:int,body:RecordIn,request:Request,user:User=Depends(require('recon.ingest')),db:Session=Depends(get_db)):
    s=_source(db,source_id,user.organization_id);h=_hash(body.payload)
    existing=db.scalar(select(CounterpartyRecord).where(CounterpartyRecord.source_id==s.id,CounterpartyRecord.external_ref==body.external_ref,CounterpartyRecord.content_hash==h))
    if existing:return _record_dict(db,existing)
    r=CounterpartyRecord(source_id=s.id,external_ref=body.external_ref,record_type=body.record_type,payload=body.payload,content_hash=h,received_by_user_id=user.id);db.add(r);db.flush();audit(db,user.organization_id,user,'counterparty.record_ingested','counterparty_record',str(r.id),{'source':s.name,'external_ref':r.external_ref,'sha256':h},getattr(request.state,'request_id',''));db.commit();return _record_dict(db,r)

@router.post('/sources/{source_id}/csv')
async def ingest_csv(source_id:int,request:Request,file:UploadFile=File(...),user:User=Depends(require('recon.ingest')),db:Session=Depends(get_db)):
    s=_source(db,source_id,user.organization_id);raw=await file.read()
    if len(raw)>5_000_000:raise HTTPException(413,'CSV file too large')
    try: text=raw.decode('utf-8-sig');rows=list(csv.DictReader(io.StringIO(text)))
    except Exception:raise HTTPException(422,'Unable to parse CSV')
    required={'external_ref','execution_ref','ticker','side','currency','quantity','price','trade_date','settlement_date','gross_amount','fees'}
    if not rows or not required.issubset(rows[0].keys()):raise HTTPException(422,'CSV must contain '+', '.join(sorted(required)))
    created=0;duplicates=0
    for row in rows:
        ext=row.pop('external_ref');payload={k:v for k,v in row.items()};
        for f in ['quantity','price','fees','gross_amount']:
            if f in payload and payload[f] not in ('',None):
                try:payload[f]=float(str(payload[f]).replace(',',''))
                except:pass
        try:validate_trade(payload)
        except ValueError as exc:raise HTTPException(422,f'Invalid CSV row: {exc}')
        h=_hash(payload)
        if db.scalar(select(CounterpartyRecord.id).where(CounterpartyRecord.source_id==s.id,CounterpartyRecord.external_ref==ext,CounterpartyRecord.content_hash==h)):duplicates+=1;continue
        db.add(CounterpartyRecord(source_id=s.id,external_ref=ext,record_type='TRADE',payload=payload,content_hash=h,received_by_user_id=user.id));created+=1
    audit(db,user.organization_id,user,'counterparty.csv_ingested','counterparty_source',str(s.id),{'source':s.name,'filename':file.filename,'created':created,'duplicates':duplicates},getattr(request.state,'request_id',''));db.commit();return {'created':created,'duplicates':duplicates,'source':s.name}

@router.post('/runs')
def new_run(body:RunIn,request:Request,user:User=Depends(require('recon.resolve')),db:Session=Depends(get_db)):
    run=create_run(db,user.organization_id,body.business_date,user.id,body.control_family);audit(db,user.organization_id,user,'reconciliation.run_created','reconciliation_run',str(run.id),{'reference':run.reference,'business_date':run.business_date},getattr(request.state,'request_id',''));db.commit();return {'id':run.id,'reference':run.reference,'business_date':run.business_date,'status':run.status}

@router.get('/runs')
def runs(user:User=Depends(require('recon.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(ReconciliationRun).where(ReconciliationRun.organization_id==user.organization_id).order_by(ReconciliationRun.id.desc())).all();out=[]
    for r in rows:
        total=db.scalar(select(func.count()).select_from(ReconciliationMatch).where(ReconciliationMatch.run_id==r.id)) or 0;breaks=db.scalar(select(func.count()).select_from(ReconciliationMatch).where(ReconciliationMatch.run_id==r.id,ReconciliationMatch.status=='Break')) or 0
        out.append({'id':r.id,'reference':r.reference,'business_date':r.business_date,'control_family':r.control_family,'status':r.status,'total':total,'open_breaks':breaks,'match_rate':round((total-breaks)/total*100,2) if total else 100,'maker_user_id':r.maker_user_id,'checker_user_id':r.checker_user_id})
    return out

@router.get('/runs/{run_id}')
def run_detail(run_id:int,user:User=Depends(require('recon.view')),db:Session=Depends(get_db)):
    r=db.get(ReconciliationRun,run_id)
    if not r or r.organization_id!=user.organization_id:raise HTTPException(404,'Run not found')
    matches=db.scalars(select(ReconciliationMatch).where(ReconciliationMatch.run_id==r.id).order_by(ReconciliationMatch.status.desc(),ReconciliationMatch.id)).all()
    return {'run':{'id':r.id,'reference':r.reference,'business_date':r.business_date,'control_family':r.control_family,'status':r.status,'maker_user_id':r.maker_user_id,'checker_user_id':r.checker_user_id,'signed_off_at':r.signed_off_at},'matches':[_match_dict(db,m) for m in matches]}

@router.post('/matches/{match_id}/resolve')
def resolve_match(match_id:int,body:ResolutionIn,request:Request,user:User=Depends(require('recon.resolve')),db:Session=Depends(get_db)):
    m=db.get(ReconciliationMatch,match_id)
    if not m:raise HTTPException(404,'Match not found')
    run=db.get(ReconciliationRun,m.run_id)
    if run.organization_id!=user.organization_id:raise HTTPException(404,'Match not found')
    if m.status!='Break':raise HTTPException(409,'Only open breaks can be resolved')
    m.root_cause=body.root_cause;m.resolution_note=body.resolution_note;m.maker_user_id=user.id;m.status='Pending Checker';audit(db,user.organization_id,user,'reconciliation.resolution_submitted','reconciliation_match',str(m.id),{'root_cause':m.root_cause,'note':m.resolution_note},getattr(request.state,'request_id',''));db.commit();return _match_dict(db,m)

@router.post('/matches/{match_id}/approve')
def approve_match(match_id:int,request:Request,user:User=Depends(require('recon.approve')),db:Session=Depends(get_db)):
    m=db.get(ReconciliationMatch,match_id)
    if not m:raise HTTPException(404,'Match not found')
    run=db.get(ReconciliationRun,m.run_id)
    if run.organization_id!=user.organization_id:raise HTTPException(404,'Match not found')
    if m.status!='Pending Checker':raise HTTPException(409,'Break is not pending checker approval')
    if m.maker_user_id==user.id:raise HTTPException(409,'Maker/checker conflict')
    m.status='Resolved';m.checker_user_id=user.id;m.closed_at=datetime.now(timezone.utc);audit(db,user.organization_id,user,'reconciliation.break_closed','reconciliation_match',str(m.id),{'root_cause':m.root_cause},getattr(request.state,'request_id',''));db.commit();return _match_dict(db,m)

@router.post('/runs/{run_id}/signoff')
def signoff(run_id:int,request:Request,user:User=Depends(require('recon.approve')),db:Session=Depends(get_db)):
    r=db.get(ReconciliationRun,run_id)
    if not r or r.organization_id!=user.organization_id:raise HTTPException(404,'Run not found')
    if r.maker_user_id==user.id:raise HTTPException(409,'Maker/checker conflict')
    open_count=db.scalar(select(func.count()).select_from(ReconciliationMatch).where(ReconciliationMatch.run_id==r.id,ReconciliationMatch.status.in_(['Break','Pending Checker']))) or 0
    if open_count:raise HTTPException(409,f'{open_count} reconciliation items remain open')
    if r.status=='Signed Off':raise HTTPException(409,'Run already signed off')
    if not db.scalar(select(func.count()).select_from(ReconciliationMatch).where(ReconciliationMatch.run_id==r.id)):raise HTTPException(409,'Empty run requires external no-activity evidence; cannot auto-sign off')
    r.status='Signed Off';r.checker_user_id=user.id;r.signed_off_at=datetime.now(timezone.utc);audit(db,user.organization_id,user,'reconciliation.run_signed_off','reconciliation_run',str(r.id),{'reference':r.reference},getattr(request.state,'request_id',''));db.commit();return {'ok':True,'status':r.status}

@external.post('/{source_id}/records')
def external_records(source_id:int,body:ExternalBatch,x_counterparty_key:str=Header(default=''),db:Session=Depends(get_db)):
    s=db.get(CounterpartySource,source_id)
    if not s or s.status!='Active' or not s.api_key_hash or not secrets.compare_digest(hashlib.sha256(x_counterparty_key.encode()).hexdigest(),s.api_key_hash):raise HTTPException(401,'Invalid counterparty credential')
    created=0;duplicates=0
    for item in body.records:
        h=_hash(item.payload)
        if db.scalar(select(CounterpartyRecord.id).where(CounterpartyRecord.source_id==s.id,CounterpartyRecord.external_ref==item.external_ref,CounterpartyRecord.content_hash==h)):duplicates+=1;continue
        db.add(CounterpartyRecord(source_id=s.id,external_ref=item.external_ref,record_type=item.record_type,payload=item.payload,content_hash=h));created+=1
    audit(db,s.organization_id,None,'counterparty.external_batch','counterparty_source',str(s.id),{'source':s.name,'created':created,'duplicates':duplicates});db.commit();return {'accepted':created,'duplicates':duplicates,'source':s.name,'received_at':datetime.now(timezone.utc)}

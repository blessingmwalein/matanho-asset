from __future__ import annotations
import hashlib, os, re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File, Form
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..config import settings
from ..db import get_db
from ..models import User, Document, Client, Portfolio, Holding, Instrument, Order, Execution, Report
from ..rbac import require, assert_client_scope
from ..services.audit import audit
from ..services.templates import TEMPLATES, template_list, validate_template

router=APIRouter(prefix='/api',tags=['documents-reports-templates'])
ALLOWED_TYPES={'application/pdf','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg','text/plain'}

class TemplateValidate(BaseModel): data:dict
class ClientReportIn(BaseModel): client_id:int; portfolio_id:int; period_start:str; period_end:str
class ReportDecision(BaseModel): note:str=Field(min_length=5)

def _safe_filename(name:str)->str:
    base=re.sub(r'[^A-Za-z0-9._-]+','_',name or 'document')[:180]
    return base or 'document'

@router.get('/templates')
def templates(user:User=Depends(require('templates.view'))): return template_list()

@router.get('/templates/{key}')
def template_detail(key:str,user:User=Depends(require('templates.view'))):
    if key not in TEMPLATES:raise HTTPException(404,'Template not found')
    return {'key':key,**TEMPLATES[key]}

@router.post('/templates/{key}/validate')
def template_validate(key:str,body:TemplateValidate,user:User=Depends(require('templates.generate'))):
    if key not in TEMPLATES:raise HTTPException(404,'Template not found')
    return validate_template(key,body.data)

@router.get('/documents')
def documents(client_id:int|None=None,user:User=Depends(require('documents.view')),db:Session=Depends(get_db)):
    stmt=select(Document).where(Document.organization_id==user.organization_id)
    if user.client_id:stmt=stmt.where(Document.client_id==user.client_id)
    elif client_id:stmt=stmt.where(Document.client_id==client_id)
    rows=db.scalars(stmt.order_by(Document.id.desc())).all()
    return [{'id':d.id,'client_id':d.client_id,'name':d.name,'doc_type':d.doc_type,'content_type':d.content_type,'size_bytes':d.size_bytes,'sha256':d.sha256,'status':d.status,'retention_until':d.retention_until,'created_at':d.created_at} for d in rows]

@router.post('/documents')
async def upload_document(request:Request,file:UploadFile=File(...),client_id:int|None=Form(None),doc_type:str=Form('Evidence'),user:User=Depends(require('documents.upload')),db:Session=Depends(get_db)):
    if client_id:
        c=db.get(Client,client_id)
        if not c or c.organization_id!=user.organization_id:raise HTTPException(404,'Client not found')
    ctype=(file.content_type or 'application/octet-stream').lower()
    if ctype not in ALLOWED_TYPES:raise HTTPException(415,'Document type is not permitted')
    raw=await file.read(settings.max_upload_mb*1024*1024+1)
    if len(raw)>settings.max_upload_mb*1024*1024:raise HTTPException(413,'Document exceeds upload limit')
    sha=hashlib.sha256(raw).hexdigest();root=Path(settings.document_root);root.mkdir(parents=True,exist_ok=True);orgdir=root/str(user.organization_id);orgdir.mkdir(parents=True,exist_ok=True)
    key=f'{sha[:20]}_{_safe_filename(file.filename or "document")}';path=orgdir/key
    if not path.exists():path.write_bytes(raw)
    retention=(date.today()+timedelta(days=3650)).isoformat()
    d=Document(organization_id=user.organization_id,client_id=client_id,name=file.filename or key,doc_type=doc_type,storage_key=str(path),content_type=ctype,size_bytes=len(raw),sha256=sha,status='Current',retention_until=retention,created_by_user_id=user.id);db.add(d);db.flush();audit(db,user.organization_id,user,'document.uploaded','document',str(d.id),{'name':d.name,'sha256':sha,'client_id':client_id,'retention_until':retention},getattr(request.state,'request_id',''));db.commit();return {'id':d.id,'name':d.name,'sha256':sha,'retention_until':retention}

@router.get('/documents/{document_id}/download')
def download_document(document_id:int,user:User=Depends(require('documents.view')),db:Session=Depends(get_db)):
    d=db.get(Document,document_id)
    if not d or d.organization_id!=user.organization_id:raise HTTPException(404,'Document not found')
    if d.client_id:assert_client_scope(user,d.client_id)
    path=Path(d.storage_key)
    if not path.exists():raise HTTPException(410,'Stored document is unavailable')
    return FileResponse(path,media_type=d.content_type,filename=d.name)

def _report_dict(r:Report):return {'id':r.id,'client_id':r.client_id,'portfolio_id':r.portfolio_id,'report_type':r.report_type,'period_start':r.period_start,'period_end':r.period_end,'status':r.status,'template_key':r.template_key,'data':r.data_json,'validation':r.validation_json,'maker_user_id':r.maker_user_id,'checker_user_id':r.checker_user_id,'approved_at':r.approved_at,'delivered_at':r.delivered_at}

@router.get('/reports')
def reports(client_id:int|None=None,user:User=Depends(require('reports.view')),db:Session=Depends(get_db)):
    stmt=select(Report).where(Report.organization_id==user.organization_id)
    if user.client_id:stmt=stmt.where(Report.client_id==user.client_id,Report.status.in_(['Approved','Delivered']))
    elif client_id:stmt=stmt.where(Report.client_id==client_id)
    return [_report_dict(r) for r in db.scalars(stmt.order_by(Report.period_end.desc(),Report.id.desc())).all()]

@router.post('/reports/client-portfolio')
def create_client_report(body:ClientReportIn,request:Request,user:User=Depends(require('reports.create')),db:Session=Depends(get_db)):
    c=db.get(Client,body.client_id);p=db.get(Portfolio,body.portfolio_id)
    if not c or c.organization_id!=user.organization_id or not p or p.organization_id!=user.organization_id or p.client_id!=c.id:raise HTTPException(404,'Client/portfolio not found')
    try:
        start=date.fromisoformat(body.period_start);end=date.fromisoformat(body.period_end)
    except:raise HTTPException(422,'Dates must be YYYY-MM-DD')
    if end<start or (end-start).days>93:raise HTTPException(422,'Client report period may not exceed three months under the built-in SECZim-aligned control')
    composition=[]
    for h in db.scalars(select(Holding).where(Holding.portfolio_id==p.id)).all():
        i=db.get(Instrument,h.instrument_id);price=i.last_price or h.average_cost;composition.append({'instrument':i.ticker,'description':i.name,'quantity':h.quantity,'price':price,'value':h.quantity*price,'currency':i.currency,'price_source':i.source_name,'price_date':i.price_date})
    tx=[]
    for o in db.scalars(select(Order).where(Order.portfolio_id==p.id)).all():
        for e in db.scalars(select(Execution).where(Execution.order_id==o.id)).all():
            if body.period_start<=e.trade_date<=body.period_end:
                i=db.get(Instrument,o.instrument_id);tx.append({'date':e.trade_date,'instrument':i.ticker,'side':o.side,'quantity':e.quantity,'price':e.price,'gross':e.quantity*e.price,'fees':e.fees,'execution_ref':e.execution_ref})
    data={'client_name':c.name,'account_number':c.code,'period_start':body.period_start,'period_end':body.period_end,'portfolio_composition':composition or [{'instrument':'None','description':'No holdings','quantity':0,'value':0}],'cash_balance':p.cash,'aggregate_value':p.nav,'transactions':tx or [{'date':'—','instrument':'—','side':'None','quantity':0,'price':0,'gross':0,'fees':0}],'beneficial_interests':[{'type':'None recorded in period','amount':0}],'management_expenses':[{'type':'Management fee','amount':0,'note':'Populate from approved fee engine before release'}],'agreed_metrics':{'base_currency':p.base_currency,'reporting_frequency':c.reporting_frequency},'source_lineage':['Holdings/IBOR','Cash ledger','Execution book','Approved price sources']}
    validation=validate_template('client-portfolio-report',data);r=Report(organization_id=user.organization_id,client_id=c.id,portfolio_id=p.id,report_type='Client Portfolio Report',period_start=body.period_start,period_end=body.period_end,status='Draft',template_key='client-portfolio-report',data_json=data,validation_json=validation,maker_user_id=user.id);db.add(r);db.flush();audit(db,user.organization_id,user,'report.created','report',str(r.id),{'client':c.name,'period_end':body.period_end,'validation':validation},getattr(request.state,'request_id',''));db.commit();return _report_dict(r)

@router.post('/reports/{report_id}/approve')
def approve_report(report_id:int,body:ReportDecision,request:Request,user:User=Depends(require('reports.approve')),db:Session=Depends(get_db)):
    r=db.get(Report,report_id)
    if not r or r.organization_id!=user.organization_id:raise HTTPException(404,'Report not found')
    if r.status!='Draft':raise HTTPException(409,'Report is not in Draft state')
    if r.maker_user_id==user.id:raise HTTPException(409,'Maker/checker conflict')
    validation=validate_template(r.template_key,r.data_json or {})
    if not validation['valid']:raise HTTPException(409,detail={'message':'Template validation failed','missing':validation['missing']})
    r.status='Approved';r.checker_user_id=user.id;r.approved_at=datetime.now(timezone.utc);r.validation_json=validation;audit(db,user.organization_id,user,'report.approved','report',str(r.id),{'note':body.note,'template':r.template_key},getattr(request.state,'request_id',''));db.commit();return _report_dict(r)

class ReportReleaseIn(BaseModel):
    verified:bool
    review_note:str=Field(min_length=10,max_length=2000)

@router.post('/reports/{report_id}/deliver')
def deliver_report(report_id:int,body:ReportReleaseIn,request:Request,user:User=Depends(require('reports.deliver')),db:Session=Depends(get_db)):
    from ..rbac import role_names
    from ..services.report_release import release_error
    r=db.scalar(select(Report).where(Report.id==report_id,Report.organization_id==user.organization_id).with_for_update())
    if not r:raise HTTPException(404,'Report not found')
    roles=role_names(db,user.id)
    error=release_error(roles,r.status,body.verified,body.review_note)
    if error:raise HTTPException(403 if not {'Portfolio Manager','Investment Director','Fund Manager'}.intersection(roles) else 409,error)
    validation=validate_template(r.template_key,r.data_json or {})
    if not validation['valid']:raise HTTPException(409,detail={'message':'Report validation failed','missing':validation['missing']})
    r.status='Delivered';r.delivered_at=datetime.now(timezone.utc)
    audit(db,user.organization_id,user,'report.manager_released','report',str(r.id),{'client_id':r.client_id,'review_note':body.review_note,'verified':True,'channel':'client portal'},getattr(request.state,'request_id',''));db.commit();return _report_dict(r)


class ReportEvidenceIn(BaseModel):
    data:dict

@router.put('/reports/{report_id}/data')
def complete_report(report_id:int,body:ReportEvidenceIn,request:Request,user:User=Depends(require('reports.create')),db:Session=Depends(get_db)):
    r=db.get(Report,report_id)
    if not r or r.organization_id!=user.organization_id:raise HTTPException(404,'Report not found')
    if r.status!='Draft' or r.maker_user_id!=user.id:raise HTTPException(409,'Only the draft report maker may complete its evidence')
    data=dict(body.data)
    # Client and period identifiers cannot be replaced through evidence editing.
    for key in ('client_name','account_number','period_start','period_end'):
        data[key]=r.data_json.get(key)
    r.data_json=data;r.validation_json=validate_template(r.template_key,data)
    audit(db,user.organization_id,user,'report.evidence_completed','report',str(r.id),{'validation':r.validation_json,'source_evidence_ref':data.get('source_evidence_ref','')},getattr(request.state,'request_id',''))
    db.commit();return _report_dict(r)

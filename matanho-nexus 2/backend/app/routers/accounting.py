from __future__ import annotations
from decimal import Decimal
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select, func
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, AccountingPeriod, Journal, Portfolio, ReconciliationRun, ReconciliationMatch
from ..models_v3 import InvestmentLedgerEntry
from ..rbac import require
from ..services.audit import audit
from ..services.form_validation import validate_details
from ..services.financial_controls import money, number
from datetime import date

router=APIRouter(prefix='/api/accounting',tags=['accounting'])
class PeriodIn(BaseModel): period_end:date
class JournalIn(BaseModel):
    form_details:dict=Field(default_factory=dict)
    period_id:int; portfolio_id:int; amount:Decimal=Field(gt=0,max_digits=24,decimal_places=2); currency:str='USD'; debit_account:str; credit_account:str; evidence_ref:str; rationale:str=Field(min_length=10)
class DecisionIn(BaseModel): note:str=Field(min_length=5)

def journal_dict(db,j):
    p=db.get(Portfolio,j.portfolio_id)
    return {'id':j.id,'reference':j.reference,'period_id':j.period_id,'portfolio_id':j.portfolio_id,'portfolio':p.name if p else '', 'form_details':j.form_details,'amount':j.amount,'currency':j.currency,'debit_account':j.debit_account,'credit_account':j.credit_account,'evidence_ref':j.evidence_ref,'rationale':j.rationale,'status':j.status,'maker_user_id':j.maker_user_id,'checker_user_id':j.checker_user_id,'created_at':j.created_at,'approved_at':j.approved_at}

@router.get('/periods')
def periods(user:User=Depends(require('accounting.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(AccountingPeriod).where(AccountingPeriod.organization_id==user.organization_id).order_by(AccountingPeriod.period_end.desc())).all()
    return [{'id':p.id,'period_end':p.period_end,'status':p.status,'closed_at':p.closed_at,'closed_by_user_id':p.closed_by_user_id} for p in rows]

@router.post('/periods')
def create_period(body:PeriodIn,request:Request,user:User=Depends(require('accounting.close')),db:Session=Depends(get_db)):
    if db.scalar(select(AccountingPeriod.id).where(AccountingPeriod.organization_id==user.organization_id,AccountingPeriod.period_end==body.period_end.isoformat())):raise HTTPException(409,'Period already exists')
    p=AccountingPeriod(organization_id=user.organization_id,period_end=body.period_end.isoformat(),status='Open');db.add(p);db.flush();audit(db,user.organization_id,user,'accounting.period_created','accounting_period',str(p.id),{'period_end':p.period_end},getattr(request.state,'request_id',''));db.commit();return {'id':p.id,'period_end':p.period_end,'status':p.status}

@router.get('/journals')
def journals(user:User=Depends(require('accounting.view')),db:Session=Depends(get_db)):
    return [journal_dict(db,j) for j in db.scalars(select(Journal).where(Journal.organization_id==user.organization_id).order_by(Journal.id.desc())).all()]

@router.post('/journals')
def create_journal(body:JournalIn,request:Request,user:User=Depends(require('accounting.journal.create')),db:Session=Depends(get_db)):
    try:validate_details('journal',body.form_details)
    except ValueError as e:raise HTTPException(422,str(e))
    period=db.get(AccountingPeriod,body.period_id);p=db.get(Portfolio,body.portfolio_id)
    if not period or period.organization_id!=user.organization_id or not p or p.organization_id!=user.organization_id:raise HTTPException(404,'Period or portfolio not found')
    period=db.scalar(select(AccountingPeriod).where(AccountingPeriod.id==period.id).with_for_update())
    if period.status!='Open':raise HTTPException(409,'Accounting period is locked')
    if body.form_details.get('effective_date') and body.form_details['effective_date']>period.period_end:raise HTTPException(422,'Effective date exceeds the selected period end')
    if not body.debit_account.strip() or not body.credit_account.strip() or body.debit_account.strip().casefold()==body.credit_account.strip().casefold():raise HTTPException(422,'Distinct debit and credit accounts are required')
    if number(body.amount)!=money(body.amount):raise HTTPException(422,'Journal amount must have at most two decimal places')
    if not body.evidence_ref.strip():raise HTTPException(422,'Evidence reference is required')
    ref='JRN-'+datetime.now(timezone.utc).strftime('%y%m%d%H%M%S%f')[-14:]
    j=Journal(form_details=body.form_details,organization_id=user.organization_id,reference=ref,period_id=period.id,portfolio_id=p.id,amount=body.amount,currency=body.currency,debit_account=body.debit_account,credit_account=body.credit_account,evidence_ref=body.evidence_ref,rationale=body.rationale,status='Draft',maker_user_id=user.id);db.add(j);db.flush();audit(db,user.organization_id,user,'journal.created','journal',str(j.id),{'reference':ref,'amount':j.amount,'evidence_ref':j.evidence_ref},getattr(request.state,'request_id',''));db.commit();return journal_dict(db,j)

@router.post('/journals/{journal_id}/submit')
def submit(journal_id:int,request:Request,user:User=Depends(require('accounting.journal.create')),db:Session=Depends(get_db)):
    j=db.get(Journal,journal_id)
    if not j or j.organization_id!=user.organization_id:raise HTTPException(404,'Journal not found')
    if j.maker_user_id!=user.id:raise HTTPException(403,'Only maker may submit')
    if j.status not in {'Draft','Returned'}:raise HTTPException(409,'Journal cannot be submitted from current state')
    j.status='Pending Approval';audit(db,user.organization_id,user,'journal.submitted','journal',str(j.id),{},getattr(request.state,'request_id',''));db.commit();return journal_dict(db,j)

@router.post('/journals/{journal_id}/approve')
def approve(journal_id:int,body:DecisionIn,request:Request,user:User=Depends(require('accounting.journal.approve')),db:Session=Depends(get_db)):
    j=db.get(Journal,journal_id)
    if not j or j.organization_id!=user.organization_id:raise HTTPException(404,'Journal not found')
    if j.status!='Pending Approval':raise HTTPException(409,'Journal is not pending approval')
    if j.maker_user_id==user.id:raise HTTPException(409,'Maker/checker conflict')
    period=db.scalar(select(AccountingPeriod).where(AccountingPeriod.id==j.period_id).with_for_update())
    if not period or period.status!='Open':raise HTTPException(409,'Accounting period is locked')
    j.status='Approved';j.checker_user_id=user.id;j.approved_at=datetime.now(timezone.utc);audit(db,user.organization_id,user,'journal.approved','journal',str(j.id),{'note':body.note},getattr(request.state,'request_id',''));db.commit();return journal_dict(db,j)

@router.post('/journals/{journal_id}/return')
def return_journal(journal_id:int,body:DecisionIn,request:Request,user:User=Depends(require('accounting.journal.approve')),db:Session=Depends(get_db)):
    j=db.get(Journal,journal_id)
    if not j or j.organization_id!=user.organization_id:raise HTTPException(404,'Journal not found')
    if j.status!='Pending Approval':raise HTTPException(409,'Journal is not pending approval')
    if j.maker_user_id==user.id:raise HTTPException(409,'Maker/checker conflict')
    j.status='Returned';j.checker_user_id=user.id;audit(db,user.organization_id,user,'journal.returned','journal',str(j.id),{'note':body.note},getattr(request.state,'request_id',''));db.commit();return journal_dict(db,j)

def precheck(db,org,period):
    pending=db.scalar(select(func.count()).select_from(Journal).where(Journal.organization_id==org,Journal.period_id==period.id,Journal.status.in_(['Draft','Returned','Pending Approval']))) or 0
    open_runs=list(db.scalars(select(ReconciliationRun).where(ReconciliationRun.organization_id==org,ReconciliationRun.status!='Signed Off',ReconciliationRun.business_date<=period.period_end)).all())
    open_breaks=0
    for r in open_runs:open_breaks+=db.scalar(select(func.count()).select_from(ReconciliationMatch).where(ReconciliationMatch.run_id==r.id,ReconciliationMatch.status.in_(['Break','Pending Checker']))) or 0
    blockers=[]
    if pending:blockers.append({'control':'Journal approvals','detail':f'{pending} journal(s) not approved'})
    if open_runs:blockers.append({'control':'Independent reconciliation sign-off','detail':f'{len(open_runs)} run(s) require sign-off'})
    if open_breaks:blockers.append({'control':'Reconciliations','detail':f'{open_breaks} break(s) remain open'})
    ledger_pending=db.scalar(select(func.count()).select_from(InvestmentLedgerEntry).where(InvestmentLedgerEntry.organization_id==org,InvestmentLedgerEntry.period_id==period.id,InvestmentLedgerEntry.status!='Posted')) or 0
    if ledger_pending:blockers.append({'control':'Investment subledger','detail':f'{ledger_pending} ledger line(s) not checker-approved and posted'})
    return {'ready':not blockers,'blockers':blockers,'journal_pending':pending,'reconciliation_breaks':open_breaks,'investment_ledger_pending':ledger_pending}

@router.get('/periods/{period_id}/precheck')
def close_precheck(period_id:int,user:User=Depends(require('accounting.view')),db:Session=Depends(get_db)):
    p=db.get(AccountingPeriod,period_id)
    if not p or p.organization_id!=user.organization_id:raise HTTPException(404,'Period not found')
    return precheck(db,user.organization_id,p)

@router.post('/periods/{period_id}/close')
def close_period(period_id:int,body:DecisionIn,request:Request,user:User=Depends(require('accounting.close')),db:Session=Depends(get_db)):
    p=db.get(AccountingPeriod,period_id)
    if not p or p.organization_id!=user.organization_id:raise HTTPException(404,'Period not found')
    p=db.scalar(select(AccountingPeriod).where(AccountingPeriod.id==p.id).with_for_update())
    if p.status!='Open':raise HTTPException(409,'Period already closed')
    pc=precheck(db,user.organization_id,p)
    if not pc['ready']:raise HTTPException(409,detail={'message':'Period close blocked','blockers':pc['blockers']})
    for j in db.scalars(select(Journal).where(Journal.period_id==p.id,Journal.status=='Approved')).all():j.status='Posted'
    p.status='Closed';p.closed_by_user_id=user.id;p.closed_at=datetime.now(timezone.utc);audit(db,user.organization_id,user,'accounting.period_closed','accounting_period',str(p.id),{'period_end':p.period_end,'note':body.note},getattr(request.state,'request_id',''));db.commit();return {'id':p.id,'period_end':p.period_end,'status':p.status,'closed_at':p.closed_at}

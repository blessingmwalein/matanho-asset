from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select, func
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import Client, Portfolio, Holding, CashAccount, Instrument, Order, ReconciliationRun, ReconciliationMatch, KycApplication, Report, User
from ..rbac import require, assert_client_scope

router=APIRouter(prefix='/api',tags=['core'])

@router.get('/dashboard')
def dashboard(user:User=Depends(require('dashboard.view')),db:Session=Depends(get_db)):
    org=user.organization_id
    portfolios=list(db.scalars(select(Portfolio).where(Portfolio.organization_id==org)).all())
    orders=list(db.scalars(select(Order).where(Order.organization_id==org)).all())
    runs=list(db.scalars(select(ReconciliationRun).where(ReconciliationRun.organization_id==org).order_by(ReconciliationRun.id.desc()).limit(5)).all())
    open_breaks=0
    for r in runs:open_breaks+=db.scalar(select(func.count()).select_from(ReconciliationMatch).where(ReconciliationMatch.run_id==r.id,ReconciliationMatch.status=='Break')) or 0
    apps=db.scalar(select(func.count()).select_from(KycApplication).where(KycApplication.organization_id==org,KycApplication.status.not_in(['Activated','Declined']))) or 0
    return {'aum':sum(p.nav for p in portfolios),'cash':sum(p.cash for p in portfolios),'portfolios':len(portfolios),'orders_open':sum(1 for o in orders if o.status not in ['Filled','Cancelled','Rejected']),'orders_awaiting_approval':sum(1 for o in orders if o.status=='Awaiting Approval'),'open_reconciliation_breaks':open_breaks,'open_kyc_cases':apps,'portfolio_cards':[{'id':p.id,'code':p.code,'name':p.name,'nav':p.nav,'cash':p.cash,'currency':p.base_currency,'status':p.status} for p in portfolios]}

@router.get('/clients')
def clients(user:User=Depends(require('portfolio.view')),db:Session=Depends(get_db)):
    stmt=select(Client).where(Client.organization_id==user.organization_id)
    if user.client_id:stmt=stmt.where(Client.id==user.client_id)
    return [{'id':c.id,'code':c.code,'name':c.name,'type':c.client_type,'status':c.status,'reporting_frequency':c.reporting_frequency,'base_currency':c.base_currency} for c in db.scalars(stmt).all()]

@router.get('/portfolios')
def portfolios(user:User=Depends(require('portfolio.view')),db:Session=Depends(get_db)):
    stmt=select(Portfolio).where(Portfolio.organization_id==user.organization_id)
    if user.client_id:stmt=stmt.where(Portfolio.client_id==user.client_id)
    return [{'id':p.id,'client_id':p.client_id,'code':p.code,'name':p.name,'currency':p.base_currency,'nav':p.nav,'cash':p.cash,'status':p.status} for p in db.scalars(stmt).all()]

@router.get('/portfolios/{portfolio_id}')
def portfolio_detail(portfolio_id:int,user:User=Depends(require('portfolio.view')),db:Session=Depends(get_db)):
    p=db.get(Portfolio,portfolio_id)
    if not p or p.organization_id!=user.organization_id:raise __import__('fastapi').HTTPException(404,'Portfolio not found')
    assert_client_scope(user,p.client_id)
    hs=list(db.scalars(select(Holding).where(Holding.portfolio_id==p.id)).all())
    holdings=[]
    for h in hs:
        i=db.get(Instrument,h.instrument_id);price=i.last_price or h.average_cost
        holdings.append({'id':h.id,'ticker':i.ticker,'symbol':i.symbol,'name':i.name,'exchange':i.exchange,'currency':i.currency,'quantity':h.quantity,'available_quantity':h.available_quantity,'average_cost':h.average_cost,'last_price':i.last_price,'market_value':h.quantity*price,'source':i.source_name,'source_timestamp':i.source_timestamp})
    cash=[{'id':c.id,'bank':c.bank_name,'account_ref':c.account_ref,'currency':c.currency,'balance':c.balance,'reserved':c.reserved,'available':c.balance-c.reserved,'source_timestamp':c.source_timestamp} for c in db.scalars(select(CashAccount).where(CashAccount.portfolio_id==p.id)).all()]
    return {'id':p.id,'client_id':p.client_id,'code':p.code,'name':p.name,'nav':p.nav,'currency':p.base_currency,'status':p.status,'holdings':holdings,'cash_accounts':cash}

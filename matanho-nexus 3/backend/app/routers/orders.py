from __future__ import annotations
from datetime import date, timedelta, datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, Order, Portfolio, Instrument, CashAccount, Holding, Execution
from ..rbac import require
from ..services.audit import audit
from ..services.form_validation import validate_details

router=APIRouter(prefix='/api/orders',tags=['orders'])

class OrderIn(BaseModel):
    form_details:dict=Field(default_factory=dict)
    portfolio_id:int
    instrument_id:int
    side:str
    quantity:float=Field(gt=0)
    order_type:str='Limit'
    limit_price:float|None=None
    tif:str='Day'
    broker:str='ABC Securities'
    rationale:str=Field(min_length=10)

class FillIn(BaseModel):
    quantity:float=Field(gt=0)
    price:float=Field(gt=0)
    fees:float=Field(ge=0,default=0)
    broker_execution_ref:str
    trade_date:str|None=None
    settlement_date:str|None=None


def serialize(db:Session,o:Order):
    p=db.get(Portfolio,o.portfolio_id);i=db.get(Instrument,o.instrument_id)
    return {'id':o.id,'reference':o.reference,'portfolio_id':o.portfolio_id,'portfolio':p.name if p else '', 'instrument_id':o.instrument_id,'ticker':i.ticker if i else '', 'name':i.name if i else '', 'exchange':i.exchange if i else '', 'currency':i.currency if i else '', 'side':o.side,'quantity':o.quantity,'order_type':o.order_type,'limit_price':o.limit_price,'tif':o.tif,'broker':o.broker,'status':o.status,'rationale':o.rationale,'form_details':o.form_details,'pretrade':o.pretrade_json,'maker_user_id':o.maker_user_id,'checker_user_id':o.checker_user_id,'created_at':o.created_at}

def pretrade(db:Session,p:Portfolio,i:Instrument,side:str,quantity:float,price:float):
    consideration=quantity*price
    cash=db.scalar(select(CashAccount).where(CashAccount.portfolio_id==p.id,CashAccount.currency==i.currency))
    holding=db.scalar(select(Holding).where(Holding.portfolio_id==p.id,Holding.instrument_id==i.id))
    cash_available=(cash.balance-cash.reserved) if cash else 0
    qty_available=holding.available_quantity if holding else 0
    checks=[
      {'name':'Security eligible','pass':i.status=='Active','detail':f'{i.exchange} · {i.status}'},
      {'name':'Cash available','pass':side.upper()!='BUY' or cash_available>=consideration,'detail':f'Available {i.currency} {cash_available:,.2f}; required {consideration:,.2f}'},
      {'name':'Position available','pass':side.upper()!='SELL' or qty_available>=quantity,'detail':f'Available {qty_available:,.0f}; sell {quantity:,.0f}'},
      {'name':'Rationale','pass':True,'detail':'Investment decision evidence captured'}]
    return {'consideration':consideration,'cash_before':cash.balance if cash else 0,'cash_reserved':cash.reserved if cash else 0,'cash_available_before':cash_available,'cash_after_if_filled':cash_available-consideration if side.upper()=='BUY' else cash_available+consideration,'position_available':qty_available,'checks':checks,'pass':all(c['pass'] for c in checks)}

@router.get('')
def list_orders(user:User=Depends(require('orders.view')),db:Session=Depends(get_db)):
    return [serialize(db,o) for o in db.scalars(select(Order).where(Order.organization_id==user.organization_id).order_by(Order.id.desc())).all()]

@router.post('')
def create_order(body:OrderIn,request:Request,user:User=Depends(require('orders.create')),db:Session=Depends(get_db)):
    try:validate_details('order',body.form_details)
    except ValueError as e:raise HTTPException(422,str(e))
    p=db.get(Portfolio,body.portfolio_id);i=db.get(Instrument,body.instrument_id)
    if not p or p.organization_id!=user.organization_id or not i:raise HTTPException(404,'Portfolio or instrument not found')
    side=body.side.title();
    if side not in {'Buy','Sell'}:raise HTTPException(422,'Side must be Buy or Sell')
    price=body.limit_price or i.last_price or 0
    if price<=0:raise HTTPException(422,'A valid price is required before pre-trade checks can run')
    checks=pretrade(db,p,i,side,body.quantity,price)
    ref='ORD-'+datetime.now(timezone.utc).strftime('%y%m%d%H%M%S%f')[-14:]
    o=Order(form_details=body.form_details,organization_id=user.organization_id,reference=ref,portfolio_id=p.id,instrument_id=i.id,side=side,quantity=body.quantity,order_type=body.order_type,limit_price=body.limit_price,tif=body.tif,broker=body.broker,status='Draft',rationale=body.rationale,pretrade_json=checks,maker_user_id=user.id)
    db.add(o);db.flush();audit(db,user.organization_id,user,'order.created','order',str(o.id),{'reference':ref,'ticker':i.ticker,'pretrade':checks},getattr(request.state,'request_id',''));db.commit();return serialize(db,o)

@router.post('/{order_id}/pretrade')
def rerun_pretrade(order_id:int,request:Request,user:User=Depends(require('orders.create')),db:Session=Depends(get_db)):
    o=db.get(Order,order_id)
    if not o or o.organization_id!=user.organization_id:raise HTTPException(404,'Order not found')
    if o.status not in {'Draft','Returned'}:raise HTTPException(409,'Pre-trade can only be rerun on draft/returned orders')
    p=db.get(Portfolio,o.portfolio_id);i=db.get(Instrument,o.instrument_id);price=o.limit_price or i.last_price or 0
    o.pretrade_json=pretrade(db,p,i,o.side,o.quantity,price);audit(db,user.organization_id,user,'order.pretrade','order',str(o.id),o.pretrade_json,getattr(request.state,'request_id',''));db.commit();return serialize(db,o)

@router.post('/{order_id}/submit')
def submit(order_id:int,request:Request,user:User=Depends(require('orders.create')),db:Session=Depends(get_db)):
    o=db.get(Order,order_id)
    if not o or o.organization_id!=user.organization_id:raise HTTPException(404,'Order not found')
    if o.maker_user_id!=user.id:raise HTTPException(403,'Only the maker can submit this order')
    if not (o.pretrade_json or {}).get('pass'):raise HTTPException(409,'Pre-trade controls have not passed')
    o.status='Awaiting Approval';o.submitted_at=datetime.now(timezone.utc);audit(db,user.organization_id,user,'order.submitted','order',str(o.id),{'reference':o.reference},getattr(request.state,'request_id',''));db.commit();return serialize(db,o)

@router.post('/{order_id}/approve')
def approve(order_id:int,request:Request,user:User=Depends(require('orders.approve')),db:Session=Depends(get_db)):
    o=db.get(Order,order_id)
    if not o or o.organization_id!=user.organization_id:raise HTTPException(404,'Order not found')
    if o.status!='Awaiting Approval':raise HTTPException(409,'Order is not awaiting approval')
    if o.maker_user_id==user.id:raise HTTPException(409,'Maker/checker conflict: maker cannot approve own order')
    p=db.get(Portfolio,o.portfolio_id);i=db.get(Instrument,o.instrument_id);price=o.limit_price or i.last_price or 0
    checks=pretrade(db,p,i,o.side,o.quantity,price)
    if not checks['pass']:raise HTTPException(409,'Pre-trade controls no longer pass; maker must review again')
    if o.side=='Buy':
        cash=db.scalar(select(CashAccount).where(CashAccount.portfolio_id==p.id,CashAccount.currency==i.currency));cash.reserved+=checks['consideration']
    else:
        h=db.scalar(select(Holding).where(Holding.portfolio_id==p.id,Holding.instrument_id==i.id));h.available_quantity-=o.quantity
    o.checker_user_id=user.id;o.status='Approved';o.approved_at=datetime.now(timezone.utc);o.pretrade_json=checks;audit(db,user.organization_id,user,'order.approved','order',str(o.id),{'reference':o.reference},getattr(request.state,'request_id',''));db.commit();return serialize(db,o)

@router.post('/{order_id}/route')
def route(order_id:int,request:Request,user:User=Depends(require('orders.route')),db:Session=Depends(get_db)):
    o=db.get(Order,order_id)
    if not o or o.organization_id!=user.organization_id:raise HTTPException(404,'Order not found')
    if o.status!='Approved':raise HTTPException(409,'Only approved orders can be routed')
    o.status='Routed';o.routed_at=datetime.now(timezone.utc);audit(db,user.organization_id,user,'order.routed','order',str(o.id),{'broker':o.broker},getattr(request.state,'request_id',''));db.commit();return serialize(db,o)

@router.post('/{order_id}/fill')
def fill(order_id:int,body:FillIn,request:Request,user:User=Depends(require('orders.execute')),db:Session=Depends(get_db)):
    o=db.get(Order,order_id)
    if not o or o.organization_id!=user.organization_id:raise HTTPException(404,'Order not found')
    if o.status not in {'Routed','Partially Filled'}:raise HTTPException(409,'Order must be routed before fills are recorded')
    existing=list(db.scalars(select(Execution).where(Execution.order_id==o.id)).all());filled=sum(e.quantity for e in existing)
    if filled+body.quantity>o.quantity+1e-9:raise HTTPException(422,'Fill exceeds remaining order quantity')
    trade=body.trade_date or date.today().isoformat();settle=body.settlement_date or (date.today()+timedelta(days=3)).isoformat()
    e=Execution(order_id=o.id,execution_ref='EXE-'+datetime.now(timezone.utc).strftime('%y%m%d%H%M%S%f')[-14:],broker_execution_ref=body.broker_execution_ref,quantity=body.quantity,price=body.price,fees=body.fees,trade_date=trade,settlement_date=settle);db.add(e)
    p=db.get(Portfolio,o.portfolio_id);i=db.get(Instrument,o.instrument_id);cash=db.scalar(select(CashAccount).where(CashAccount.portfolio_id==p.id,CashAccount.currency==i.currency));h=db.scalar(select(Holding).where(Holding.portfolio_id==p.id,Holding.instrument_id==i.id))
    gross=body.quantity*body.price
    if o.side=='Buy':
        reserve_piece=body.quantity*(o.limit_price or body.price);cash.reserved=max(0,cash.reserved-reserve_piece);cash.balance-=gross+body.fees
        if not h:h=Holding(portfolio_id=p.id,instrument_id=i.id,quantity=0,available_quantity=0,average_cost=0);db.add(h);db.flush()
        total_cost=h.quantity*h.average_cost+gross+body.fees;h.quantity+=body.quantity;h.available_quantity+=body.quantity;h.average_cost=total_cost/h.quantity if h.quantity else 0
    else:
        h.quantity-=body.quantity;cash.balance+=gross-body.fees
    newfilled=filled+body.quantity;o.status='Filled' if abs(newfilled-o.quantity)<1e-9 else 'Partially Filled'
    audit(db,user.organization_id,user,'order.fill_recorded','order',str(o.id),{'execution_ref':e.execution_ref,'broker_execution_ref':body.broker_execution_ref,'quantity':body.quantity,'price':body.price,'trade_date':trade,'settlement_date':settle},getattr(request.state,'request_id',''));db.commit();return {'order':serialize(db,o),'execution':{'id':e.id,'execution_ref':e.execution_ref,'broker_execution_ref':e.broker_execution_ref,'quantity':e.quantity,'price':e.price,'trade_date':e.trade_date,'settlement_date':e.settlement_date}}

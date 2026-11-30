from __future__ import annotations
from datetime import datetime, timezone
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..models import Execution, Order, Instrument, CounterpartySource, CounterpartyRecord, ReconciliationRun, ReconciliationMatch

def norm(s): return str(s or '').strip().upper()

def _record_fields(r: CounterpartyRecord) -> dict:
    p=r.payload or {}
    return {
        'execution_ref':norm(p.get('execution_ref') or p.get('order_ref') or p.get('trade_ref')),
        'ticker':norm(p.get('ticker') or p.get('symbol')),
        'side':norm(p.get('side')),
        'currency':norm(p.get('currency')),
        'quantity':p.get('quantity'),
        'price':p.get('price'),
        'trade_date':str(p.get('trade_date') or ''),
        'settlement_date':str(p.get('settlement_date') or ''),
        'gross_amount':p.get('gross_amount'),
        'fees':p.get('fees'),
    }

from .financial_controls import compare_trade, number

def _score(internal, ext):
    return compare_trade(internal, ext)

def execution_fields(db:Session,e:Execution)->dict:
    o=db.get(Order,e.order_id); inst=db.get(Instrument,o.instrument_id)
    return {'execution_ref':norm(e.execution_ref),'ticker':norm(inst.ticker),'side':norm(o.side),'currency':norm(inst.currency),'quantity':e.quantity,'price':e.price,'trade_date':e.trade_date,'settlement_date':e.settlement_date,'gross_amount':str(number(e.quantity)*number(e.price)),'fees':e.fees}

def create_run(db:Session,org_id:int,business_date:str,maker_id:int,control_family='Trades')->ReconciliationRun:
    if control_family!='Trades':raise ValueError('Only trade reconciliation is implemented')
    ref='REC-'+datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S%f')[-16:]
    run=ReconciliationRun(organization_id=org_id,reference=ref,business_date=business_date,control_family=control_family,maker_user_id=maker_id,status='Open')
    db.add(run);db.flush()
    executions=list(db.scalars(select(Execution).join(Order,Order.id==Execution.order_id).where(Order.organization_id==org_id,Execution.trade_date==business_date)).all())
    broker_sources=list(db.scalars(select(CounterpartySource).where(CounterpartySource.organization_id==org_id,CounterpartySource.party_type=='BROKER',CounterpartySource.status=='Active')).all())
    cust_sources=list(db.scalars(select(CounterpartySource).where(CounterpartySource.organization_id==org_id,CounterpartySource.party_type=='CUSTODIAN',CounterpartySource.status=='Active')).all())
    broker_records=[r for r in db.scalars(select(CounterpartyRecord).where(CounterpartyRecord.source_id.in_([s.id for s in broker_sources] or [-1]))).all() if r.record_type=='TRADE' and _record_fields(r)['trade_date']==business_date]
    cust_records=[r for r in db.scalars(select(CounterpartyRecord).where(CounterpartyRecord.source_id.in_([s.id for s in cust_sources] or [-1]))).all() if r.record_type=='TRADE' and _record_fields(r)['trade_date']==business_date]
    used_b=set();used_c=set()
    for e in executions:
        internal=execution_fields(db,e)
        best_b=(0,None,{})
        for r in broker_records:
            if r.id in used_b or _record_fields(r)['execution_ref']!=internal['execution_ref']:continue
            score,diff=_score(internal,_record_fields(r))
            if score>best_b[0]:best_b=(score,r,diff)
        best_c=(0,None,{})
        for r in cust_records:
            if r.id in used_c or _record_fields(r)['execution_ref']!=internal['execution_ref']:continue
            score,diff=_score(internal,_record_fields(r))
            if score>best_c[0]:best_c=(score,r,diff)
        if best_b[1]:used_b.add(best_b[1].id)
        if best_c[1]:used_c.add(best_c[1].id)
        combined=min(best_b[0] if best_b[1] else 0,best_c[0] if best_c[1] else 0)
        diffs={'asset_manager':internal,'broker':_record_fields(best_b[1]) if best_b[1] else None,'custodian':_record_fields(best_c[1]) if best_c[1] else None,'broker_differences':best_b[2] if best_b[1] else {'record':'missing'},'custodian_differences':best_c[2] if best_c[1] else {'record':'missing'}}
        status='Matched' if best_b[1] and best_c[1] and best_b[0]>=.999 and best_c[0]>=.999 else 'Break'
        db.add(ReconciliationMatch(run_id=run.id,execution_id=e.id,broker_record_id=best_b[1].id if best_b[1] else None,custodian_record_id=best_c[1].id if best_c[1] else None,status=status,confidence=round(combined,4),differences=diffs))
    # Orphan broker/custodian records become explicit source breaks.
    for r,kind in [(r,'broker') for r in broker_records if r.id not in used_b]+[(r,'custodian') for r in cust_records if r.id not in used_c]:
        db.add(ReconciliationMatch(run_id=run.id,broker_record_id=r.id if kind=='broker' else None,custodian_record_id=r.id if kind=='custodian' else None,status='Break',confidence=0,differences={'asset_manager':None,kind:_record_fields(r),'reason':'Counterparty record has no internal execution candidate'}))
    db.commit();return run

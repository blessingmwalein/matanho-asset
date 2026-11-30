from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy import select, or_
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, Instrument, ResearchDocument
from ..rbac import require
from ..services.research import refresh_instrument_research, sync_instrument_universe
from ..services.audit import audit

router=APIRouter(prefix='/api/research',tags=['research'])
class SourceUpdate(BaseModel): ir_url:str=''

@router.post('/universe/sync')
def sync_universe(request:Request,user:User=Depends(require('research.refresh')),db:Session=Depends(get_db)):
    result=sync_instrument_universe(db);audit(db,user.organization_id,user,'research.universe_synced','instrument_master','ZSE-VFEX',result,getattr(request.state,'request_id',''));db.commit();return result

@router.get('/instruments')
def instruments(q:str='',exchange:str='All',user:User=Depends(require('research.view','marketdata.view',any_of=True)),db:Session=Depends(get_db)):
    stmt=select(Instrument)
    if exchange!='All':stmt=stmt.where(Instrument.exchange==exchange)
    if q:
        like=f'%{q}%';stmt=stmt.where(or_(Instrument.ticker.ilike(like),Instrument.symbol.ilike(like),Instrument.name.ilike(like),Instrument.sector.ilike(like)))
    rows=list(db.scalars(stmt.order_by(Instrument.exchange,Instrument.symbol)).all())
    return [{'id':i.id,'ticker':i.ticker,'symbol':i.symbol,'name':i.name,'exchange':i.exchange,'currency':i.currency,'sector':i.sector,'status':i.status,'isin':i.isin,'last_price':i.last_price,'price_date':i.price_date,'source_name':i.source_name,'source_timestamp':i.source_timestamp,'ir_url':i.ir_url} for i in rows]

@router.get('/instruments/{instrument_id}')
def instrument_detail(instrument_id:int,user:User=Depends(require('research.view')),db:Session=Depends(get_db)):
    i=db.get(Instrument,instrument_id)
    if not i:raise HTTPException(404,'Instrument not found')
    docs=list(db.scalars(select(ResearchDocument).where(ResearchDocument.instrument_id==i.id).order_by(ResearchDocument.fetched_at.desc())).all())
    return {'instrument':{'id':i.id,'ticker':i.ticker,'symbol':i.symbol,'name':i.name,'exchange':i.exchange,'currency':i.currency,'sector':i.sector,'status':i.status,'isin':i.isin,'last_price':i.last_price,'price_date':i.price_date,'source_name':i.source_name,'source_timestamp':i.source_timestamp,'ir_url':i.ir_url},'documents':[{'id':d.id,'source':d.source,'title':d.title,'url':d.source_url,'published_date':d.published_date,'document_type':d.document_type,'summary':d.summary,'fetched_at':d.fetched_at} for d in docs]}

@router.post('/instruments/{instrument_id}/refresh')
def refresh(instrument_id:int,request:Request,user:User=Depends(require('research.refresh')),db:Session=Depends(get_db)):
    i=db.get(Instrument,instrument_id)
    if not i:raise HTTPException(404,'Instrument not found')
    result=refresh_instrument_research(db,i);audit(db,user.organization_id,user,'research.refreshed','instrument',str(i.id),{'ticker':i.ticker,**result},getattr(request.state,'request_id',''));db.commit();return result

@router.patch('/instruments/{instrument_id}/source')
def update_source(instrument_id:int,body:SourceUpdate,request:Request,user:User=Depends(require('research.manage_sources')),db:Session=Depends(get_db)):
    i=db.get(Instrument,instrument_id)
    if not i:raise HTTPException(404,'Instrument not found')
    if body.ir_url and not body.ir_url.startswith(('https://','http://')):raise HTTPException(422,'Investor-relations URL must be HTTP(S)')
    i.ir_url=body.ir_url.strip();audit(db,user.organization_id,user,'research.source_updated','instrument',str(i.id),{'ticker':i.ticker,'ir_url':i.ir_url},getattr(request.state,'request_id',''));db.commit();return {'ok':True,'ir_url':i.ir_url}

@router.get('/instruments/{instrument_id}/source-directory')
def source_directory(instrument_id:int,user:User=Depends(require('research.view')),db:Session=Depends(get_db)):
    from urllib.parse import quote_plus
    i=db.get(Instrument,instrument_id)
    if not i:raise HTTPException(404,'Instrument not found')
    return {'instrument_id':i.id,'ticker':i.ticker,'ir_status':'Configured; review required' if i.ir_url else 'Missing issuer IR mapping','sources':[
      {'name':'Issuer investor relations','url':i.ir_url or None,'kind':'issuer'},
      {'name':'African Financials','url':'https://africanfinancials.com/?s='+quote_plus(i.name),'kind':'research search'},
      {'name':'Financial Gazette','url':'https://fingaz.co.zw/?s='+quote_plus(i.name),'kind':'news search'},
      {'name':'African Markets','url':'https://www.african-markets.com/en/stock-markets/zse/listed-companies','kind':'directory; verify issuer and exchange'}],
      'price_status':'Reference only; no licensed streaming connection verified',
      'price_as_of':i.source_timestamp,'price_source':i.source_name}

from fastapi import UploadFile, File
@router.post('/securities/import')
async def import_securities(request:Request,file:UploadFile=File(...),commit:bool=False,user:User=Depends(require('research.manage_sources')),db:Session=Depends(get_db)):
    from ..services.security_import import parse_security_import
    try:rows=parse_security_import(await file.read(2_000_001),file.filename or '')
    except (ValueError,UnicodeError) as exc:raise HTTPException(422,str(exc))
    existing=set(db.scalars(select(Instrument.ticker).where(Instrument.ticker.in_([x['ticker'] for x in rows]))).all())
    if existing:raise HTTPException(409,{'message':'Existing tickers require governed update, not duplicate import','tickers':sorted(existing)})
    if not commit:return {'status':'Validated only','rows':rows,'count':len(rows),'instruction':'Review rows, then resubmit the same file with commit=true. No prices or active trading status are imported.'}
    for row in rows:db.add(Instrument(**row,sector='Unclassified',status='Pending Review',source_name='Controlled bulk import',price_date='No authoritative price loaded'))
    audit(db,user.organization_id,user,'research.securities_imported','instrument_master','ZSE-VFEX',{'count':len(rows),'tickers':[x['ticker'] for x in rows]},getattr(request.state,'request_id',''));db.commit()
    return {'status':'Imported pending review','count':len(rows)}

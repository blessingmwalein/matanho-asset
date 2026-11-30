from __future__ import annotations
from decimal import Decimal
import hashlib, json, math, secrets
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel as PydanticBaseModel, Field, ConfigDict
from sqlalchemy import select, func
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, Instrument, Portfolio, Order, CounterpartySource, AccountingPeriod, IntegrationConnection, Execution, LPCommitment, ResearchDocument
from ..models_v3 import (SecurityMasterIdentifier, MarketObservation, IssuerFundamental, CorporateActionRecord, RiskModelRun,
    PortfolioConstructionRun, BrokerExecutionReport, InvestmentLedgerEntry, PerformanceCalculationRun,
    PrivateAssetRecord, ComplianceRuleRecord, ComplianceEvaluation, IntegrationJob, DataLineageRecord,
    GovernedPlatformRecord)
from ..rbac import require
from ..services.audit import audit
from ..services.financial_controls import balanced_lines, money, number
from datetime import date

class BaseModel(PydanticBaseModel):
    model_config=ConfigDict(allow_inf_nan=False)

router=APIRouter(prefix='/api/institutional',tags=['institutional-investment-controls'])

def _hash(x):return hashlib.sha256(json.dumps(x,sort_keys=True,separators=(',',':'),default=str).encode()).hexdigest()
def _owned(db,model,obj_id,org,label):
    row=db.get(model,obj_id)
    if not row or getattr(row,'organization_id',None)!=org:raise HTTPException(404,f'{label} not found')
    return row
def _maker_checker(row,user):
    if row.maker_user_id==user.id:raise HTTPException(409,'Maker/checker conflict')

class IdentifierIn(BaseModel):
    instrument_id:int; identifier_type:str=Field(min_length=2,max_length=30); identifier_value:str=Field(min_length=2,max_length=120)
    valid_from:str=Field(min_length=10,max_length=20); valid_to:str=''; source_name:str=Field(min_length=2,max_length=140); source_ref:str=''
class MarketObservationIn(BaseModel):
    observation_type:str=Field(pattern='^(PRICE|FX|YIELD|CURVE)$'); instrument_id:int|None=None; instrument_key:str=Field(min_length=2,max_length=100)
    value:float=Field(gt=0); currency:str=Field(min_length=3,max_length=10); unit:str=''; source_name:str=Field(min_length=2,max_length=140)
    provider_ref:str=Field(min_length=1,max_length=180); market_asof:datetime
class FundamentalIn(BaseModel):
    instrument_id:int; metric_code:str=Field(min_length=2,max_length=80); period_end:str=Field(min_length=10,max_length=20)
    published_at:datetime; value:float; currency:str='USD'; source_document_id:int|None=None; source_page:str=''; content_hash:str=Field(min_length=64,max_length=64)
class CorporateActionIn(BaseModel):
    instrument_id:int; action_ref:str=Field(min_length=3,max_length=100); action_type:str=Field(min_length=3,max_length=40)
    announce_date:str=''; ex_date:str=Field(min_length=10,max_length=20); record_date:str=''; payment_date:str=''
    cash_amount:float|None=Field(default=None,ge=0); ratio:float|None=Field(default=None,gt=0); currency:str=''; source_name:str=Field(min_length=2,max_length=140); source_ref:str=''; evidence_hash:str=''
class RiskRunIn(BaseModel):
    portfolio_id:int; reference:str=Field(min_length=3,max_length=60); confidence:float=Field(default=.95,gt=.5,lt=1)
    nav:float=Field(gt=0); daily_returns:list[float]=Field(min_length=20,max_length=5000); scenarios:dict[str,float]=Field(default_factory=dict)
class OptimiseIn(BaseModel):
    portfolio_id:int; reference:str=Field(min_length=3,max_length=60); asset_keys:list[str]=Field(min_length=2,max_length=100)
    expected_returns:list[float]; covariance:list[list[float]]; current_weights:list[float]; lower_bounds:list[float]; upper_bounds:list[float]
    risk_aversion:float=Field(default=3,gt=0); max_turnover:float=Field(default=.25,gt=0,le=2); model_version:str='slsqp-long-only-v1'
    cost_rates:list[float]|None=None; groups:list[dict]=Field(default_factory=list); objective:str='mean_variance'; risk_budgets:list[float]|None=None
class ExecutionReportIn(BaseModel):
    order_id:int; counterparty_source_id:int; provider_execution_ref:str=Field(min_length=1,max_length=120)
    quantity:float=Field(gt=0); price:float=Field(gt=0); fees:float=Field(default=0,ge=0); trade_date:str; settlement_date:str; venue:str=''
class LedgerLineIn(BaseModel): account_code:str=Field(min_length=2,max_length=80); side:str=Field(pattern='^(DEBIT|CREDIT)$'); amount:Decimal=Field(gt=0,max_digits=24,decimal_places=2)
class LedgerBatchIn(BaseModel):
    period_id:int; portfolio_id:int; reference:str=Field(min_length=3,max_length=60); transaction_key:str=Field(min_length=3,max_length=120)
    effective_date:str; currency:str=Field(min_length=3,max_length=10); functional_currency:str=Field(min_length=3,max_length=10)
    functional_rate:float=Field(gt=0); basis:str='IFRS'; source_type:str; source_ref:str; evidence_hash:str=''; lines:list[LedgerLineIn]=Field(min_length=2,max_length=40)
class PerformanceIn(BaseModel):
    portfolio_id:int; reference:str=Field(min_length=3,max_length=60); methodology_version:str=Field(min_length=1,max_length=80)
    benchmark_code:str=''; periods:list[dict]=Field(min_length=1,max_length=120)
class PrivateAssetIn(BaseModel):
    commitment_id:int|None=None; reference:str=Field(min_length=3,max_length=80); asset_name:str=Field(min_length=2,max_length=180)
    record_type:str=Field(pattern='^(COMMITMENT|CALL|DISTRIBUTION|VALUATION|WATERFALL)$'); amount:float=Field(ge=0); currency:str='USD'
    effective_date:str; method:str=''; evidence_ref:str=Field(min_length=1,max_length=180); evidence_hash:str=''; details:dict=Field(default_factory=dict)
class ComplianceRuleIn(BaseModel):
    rule_code:str=Field(min_length=2,max_length=80); name:str=Field(min_length=3,max_length=180); scope:dict=Field(default_factory=dict)
    condition:dict; effective_from:str; note:str=Field(min_length=5,max_length=500)
class ComplianceEvaluateIn(BaseModel): portfolio_id:int|None=None; subject_ref:str=Field(min_length=2,max_length=120); inputs:dict
class JobIn(BaseModel): connection_id:int|None=None; job_type:str=Field(min_length=2,max_length=50); idempotency_key:str=Field(min_length=3,max_length=120); schema_version:str='1'; payload:dict
class LineageIn(BaseModel): output_type:str; output_ref:str; source_type:str; source_ref:str; transformation:str=''; schema_version:str='1'; source_hash:str=''
class GovernedRecordIn(BaseModel): record_type:str=Field(pattern='^(IDP|API_CLIENT|AI_USE|RESILIENCE|SECURITY_EVENT)$'); reference:str; status:str='Draft'; config:dict=Field(default_factory=dict); evidence_ref:str=''

@router.get('/overview')
def overview(user:User=Depends(require('dashboard.view')),db:Session=Depends(get_db)):
    org=user.organization_id
    def count(m,*criteria):return db.scalar(select(func.count()).select_from(m).where(m.organization_id==org,*criteria)) or 0
    return {'security_identifiers':count(SecurityMasterIdentifier),'market_observations_pending':count(MarketObservation,MarketObservation.status=='Pending Checker'),
        'risk_runs':count(RiskModelRun),'construction_proposals':count(PortfolioConstructionRun),'execution_reports_unmatched':count(BrokerExecutionReport,BrokerExecutionReport.status!='Matched'),
        'ledger_entries_unposted':count(InvestmentLedgerEntry,InvestmentLedgerEntry.status!='Posted'),'performance_runs':count(PerformanceCalculationRun),
        'private_records_pending':count(PrivateAssetRecord,PrivateAssetRecord.status=='Pending Checker'),'compliance_rules_active':count(ComplianceRuleRecord,ComplianceRuleRecord.status=='Active'),
        'integration_jobs_open':count(IntegrationJob,IntegrationJob.status.in_(['Queued','Retrying','Running'])),'data_lineage_records':count(DataLineageRecord)}

@router.get('/security-master/identifiers')
def identifiers(user:User=Depends(require('marketdata.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(SecurityMasterIdentifier).where(SecurityMasterIdentifier.organization_id==user.organization_id).order_by(SecurityMasterIdentifier.id.desc()).limit(1000)).all()
    return [{'id':x.id,'instrument_id':x.instrument_id,'identifier_type':x.identifier_type,'identifier_value':x.identifier_value,'valid_from':x.valid_from,'valid_to':x.valid_to,'source_name':x.source_name,'source_ref':x.source_ref,'status':x.status,'maker_user_id':x.maker_user_id,'checker_user_id':x.checker_user_id} for x in rows]
@router.post('/security-master/identifiers')
def create_identifier(body:IdentifierIn,request:Request,user:User=Depends(require('marketdata.manage')),db:Session=Depends(get_db)):
    if not db.get(Instrument,body.instrument_id):raise HTTPException(404,'Instrument not found')
    x=SecurityMasterIdentifier(organization_id=user.organization_id,instrument_id=body.instrument_id,identifier_type=body.identifier_type.upper(),identifier_value=body.identifier_value.strip(),valid_from=body.valid_from,valid_to=body.valid_to,source_name=body.source_name,source_ref=body.source_ref,status='Pending Checker',maker_user_id=user.id)
    db.add(x)
    try:db.flush()
    except Exception:db.rollback();raise HTTPException(409,'Identifier and effective date already exist')
    audit(db,user.organization_id,user,'security_master.identifier_created','security_master_identifier',str(x.id),{'type':x.identifier_type,'value':x.identifier_value},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status,'instrument_id':x.instrument_id,'identifier_type':x.identifier_type,'identifier_value':x.identifier_value}
@router.post('/security-master/identifiers/{record_id}/approve')
def approve_identifier(record_id:int,request:Request,user:User=Depends(require('marketdata.approve')),db:Session=Depends(get_db)):
    x=_owned(db,SecurityMasterIdentifier,record_id,user.organization_id,'Identifier')
    if x.status!='Pending Checker':raise HTTPException(409,'Identifier is not pending checker review')
    _maker_checker(x,user);x.status='Approved';x.checker_user_id=user.id
    audit(db,user.organization_id,user,'security_master.identifier_approved','security_master_identifier',str(x.id),{},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}

@router.post('/market-data/observations')
def create_observation(body:MarketObservationIn,request:Request,user:User=Depends(require('marketdata.ingest')),db:Session=Depends(get_db)):
    now=datetime.now(timezone.utc);asof=body.market_asof
    if asof.tzinfo is None:raise HTTPException(422,'market_asof must include a timezone')
    if asof>now.replace(microsecond=0):raise HTTPException(422,'Future market timestamps are not accepted')
    if (now-asof.astimezone(timezone.utc)).days>10:raise HTTPException(422,'Observation is stale; use an authorised stale-price override workflow')
    if body.instrument_id and not db.get(Instrument,body.instrument_id):raise HTTPException(404,'Instrument not found')
    h=_hash(body.model_dump(mode='json'))
    existing=db.scalar(select(MarketObservation).where(MarketObservation.organization_id==user.organization_id,MarketObservation.source_name==body.source_name,MarketObservation.provider_ref==body.provider_ref,MarketObservation.content_hash==h))
    if existing:return {'id':existing.id,'status':existing.status,'duplicate':True,'content_hash':existing.content_hash}
    x=MarketObservation(organization_id=user.organization_id,observation_type=body.observation_type,instrument_id=body.instrument_id,instrument_key=body.instrument_key.upper(),value=body.value,currency=body.currency.upper(),unit=body.unit,source_name=body.source_name,provider_ref=body.provider_ref,market_asof=asof.astimezone(timezone.utc),content_hash=h,maker_user_id=user.id)
    db.add(x);db.flush();audit(db,user.organization_id,user,'market_data.observation_staged','market_observation',str(x.id),{'type':x.observation_type,'key':x.instrument_key,'source':x.source_name,'hash':h},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status,'duplicate':False,'content_hash':h}
@router.get('/market-data/observations')
def observations(user:User=Depends(require('marketdata.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(MarketObservation).where(MarketObservation.organization_id==user.organization_id).order_by(MarketObservation.id.desc()).limit(1000)).all()
    return [{'id':x.id,'type':x.observation_type,'instrument_key':x.instrument_key,'value':x.value,'currency':x.currency,'source_name':x.source_name,'provider_ref':x.provider_ref,'market_asof':x.market_asof,'received_at':x.received_at,'status':x.status,'content_hash':x.content_hash} for x in rows]
@router.post('/market-data/observations/{record_id}/approve')
def approve_observation(record_id:int,request:Request,user:User=Depends(require('marketdata.approve')),db:Session=Depends(get_db)):
    x=_owned(db,MarketObservation,record_id,user.organization_id,'Market observation')
    if x.status!='Pending Checker':raise HTTPException(409,'Observation is not pending checker review')
    _maker_checker(x,user);x.status='Approved';x.checker_user_id=user.id
    audit(db,user.organization_id,user,'market_data.observation_approved','market_observation',str(x.id),{'hash':x.content_hash},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}

@router.post('/research/fundamentals')
def create_fundamental(body:FundamentalIn,request:Request,user:User=Depends(require('research.manage_sources')),db:Session=Depends(get_db)):
    if not db.get(Instrument,body.instrument_id):raise HTTPException(404,'Instrument not found')
    if body.published_at.tzinfo is None:raise HTTPException(422,'published_at must include a timezone for point-in-time governance')
    if body.source_document_id and not db.get(ResearchDocument,body.source_document_id):raise HTTPException(404,'Research source document not found')
    x=IssuerFundamental(organization_id=user.organization_id,**body.model_dump(),status='Pending Checker',maker_user_id=user.id);db.add(x);db.flush();audit(db,user.organization_id,user,'research.fundamental_staged','issuer_fundamental',str(x.id),{'instrument_id':x.instrument_id,'metric':x.metric_code,'period_end':x.period_end,'published_at':x.published_at,'content_hash':x.content_hash},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status,'published_at':x.published_at}
@router.get('/research/fundamentals')
def fundamentals(instrument_id:int|None=None,user:User=Depends(require('research.view','marketdata.view',any_of=True)),db:Session=Depends(get_db)):
    stmt=select(IssuerFundamental).where(IssuerFundamental.organization_id==user.organization_id)
    if instrument_id is not None:stmt=stmt.where(IssuerFundamental.instrument_id==instrument_id)
    rows=db.scalars(stmt.order_by(IssuerFundamental.published_at.desc()).limit(2000)).all()
    return [{'id':x.id,'instrument_id':x.instrument_id,'metric_code':x.metric_code,'period_end':x.period_end,'published_at':x.published_at,'value':x.value,'currency':x.currency,'source_document_id':x.source_document_id,'source_page':x.source_page,'content_hash':x.content_hash,'status':x.status} for x in rows]
@router.post('/corporate-actions')
def create_corporate_action(body:CorporateActionIn,request:Request,user:User=Depends(require('marketdata.manage')),db:Session=Depends(get_db)):
    if not db.get(Instrument,body.instrument_id):raise HTTPException(404,'Instrument not found')
    if db.scalar(select(CorporateActionRecord.id).where(CorporateActionRecord.organization_id==user.organization_id,CorporateActionRecord.action_ref==body.action_ref)):raise HTTPException(409,'Corporate-action reference already exists')
    x=CorporateActionRecord(organization_id=user.organization_id,**body.model_dump(),status='Pending Checker',maker_user_id=user.id);db.add(x);db.flush();audit(db,user.organization_id,user,'corporate_action.staged','corporate_action_record',str(x.id),{'reference':x.action_ref,'type':x.action_type,'instrument_id':x.instrument_id,'ex_date':x.ex_date,'source':x.source_name},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'action_ref':x.action_ref,'status':x.status}
@router.post('/research/fundamentals/{record_id}/approve')
def approve_fundamental(record_id:int,request:Request,user:User=Depends(require('research.fundamentals.approve')),db:Session=Depends(get_db)):
    x=_owned(db,IssuerFundamental,record_id,user.organization_id,'Issuer fundamental')
    if x.status!='Pending Checker':raise HTTPException(409,'Issuer fundamental is not pending checker review')
    _maker_checker(x,user);x.status='Approved';x.checker_user_id=user.id
    audit(db,user.organization_id,user,'research.fundamental_approved','issuer_fundamental',str(x.id),{'instrument_id':x.instrument_id,'metric':x.metric_code,'period_end':x.period_end,'content_hash':x.content_hash},getattr(request.state,'request_id',''))
    db.commit();return {'id':x.id,'status':x.status}

@router.get('/corporate-actions')
def corporate_actions(user:User=Depends(require('marketdata.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(CorporateActionRecord).where(CorporateActionRecord.organization_id==user.organization_id).order_by(CorporateActionRecord.ex_date.desc()).limit(2000)).all()
    return [{'id':x.id,'instrument_id':x.instrument_id,'action_ref':x.action_ref,'action_type':x.action_type,'announce_date':x.announce_date,'ex_date':x.ex_date,'record_date':x.record_date,'payment_date':x.payment_date,'cash_amount':x.cash_amount,'ratio':x.ratio,'currency':x.currency,'source_name':x.source_name,'source_ref':x.source_ref,'evidence_hash':x.evidence_hash,'status':x.status} for x in rows]
@router.post('/corporate-actions/{record_id}/approve')
def approve_corporate_action(record_id:int,request:Request,user:User=Depends(require('marketdata.approve')),db:Session=Depends(get_db)):
    x=_owned(db,CorporateActionRecord,record_id,user.organization_id,'Corporate action')
    if x.status!='Pending Checker':raise HTTPException(409,'Corporate action is not pending review')
    _maker_checker(x,user);x.status='Approved';x.checker_user_id=user.id;audit(db,user.organization_id,user,'corporate_action.approved','corporate_action_record',str(x.id),{'action_ref':x.action_ref},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}

@router.post('/risk/runs')
def create_risk_run(body:RiskRunIn,request:Request,user:User=Depends(require('risk.run')),db:Session=Depends(get_db)):
    _owned(db,Portfolio,body.portfolio_id,user.organization_id,'Portfolio')
    from ..services.engines.risk import var as calculate_var
    try:calculated=calculate_var({'returns':body.daily_returns,'nav':body.nav,'confidence':body.confidence,'method':'historical'})
    except ValueError as e:raise HTTPException(422,str(e))
    losses=body.daily_returns;var=calculated['var'];es=calculated['expected_shortfall']
    scenarios={k:round(max(0,float(v))*body.nav,2) for k,v in body.scenarios.items()}
    ref=body.reference.strip()
    if db.scalar(select(RiskModelRun.id).where(RiskModelRun.organization_id==user.organization_id,RiskModelRun.reference==ref)):raise HTTPException(409,'Risk run reference already exists')
    snap=body.model_dump(mode='json');result={'observations':len(losses),'confidence':body.confidence,'nav':body.nav,'var_amount':round(var,2),'var_pct_nav':round(var/body.nav*100,6),'expected_shortfall_amount':round(es,2),'stress_loss_amounts':scenarios,'quantile_convention':'nearest-rank loss quantile; ES uses exact fractional empirical tail mass'}
    x=RiskModelRun(organization_id=user.organization_id,portfolio_id=body.portfolio_id,reference=ref,method='Historical VaR + supplied scenarios',confidence=body.confidence,model_version='hist-var-2.0-fractional-es',input_snapshot=snap,result_json=result,status='Pending Checker',maker_user_id=user.id)
    db.add(x);db.flush();audit(db,user.organization_id,user,'risk.run_created','risk_model_run',str(x.id),{'reference':ref,'method':x.method,'observations':len(losses),'result':result},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'reference':x.reference,'status':x.status,'model_version':x.model_version,'result':result}
@router.get('/risk/runs')
def risk_runs(user:User=Depends(require('risk.view')),db:Session=Depends(get_db)):
    return [{'id':x.id,'portfolio_id':x.portfolio_id,'reference':x.reference,'method':x.method,'confidence':x.confidence,'model_version':x.model_version,'status':x.status,'result':x.result_json,'created_at':x.created_at} for x in db.scalars(select(RiskModelRun).where(RiskModelRun.organization_id==user.organization_id).order_by(RiskModelRun.id.desc()).limit(500)).all()]
@router.post('/risk/runs/{run_id}/approve')
def approve_risk_run(run_id:int,request:Request,user:User=Depends(require('risk.approve')),db:Session=Depends(get_db)):
    x=_owned(db,RiskModelRun,run_id,user.organization_id,'Risk run')
    if x.status!='Pending Checker':raise HTTPException(409,'Risk run is not pending checker review')
    _maker_checker(x,user);x.status='Approved';x.checker_user_id=user.id;x.approved_at=datetime.now(timezone.utc)
    audit(db,user.organization_id,user,'risk.run_approved','risk_model_run',str(x.id),{'reference':x.reference,'model_version':x.model_version},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}

def _project_box(v,lo,hi):
    left=min(v[i]-hi[i] for i in range(len(v)))-1;right=max(v[i]-lo[i] for i in range(len(v)))+1
    for _ in range(90):
        mid=(left+right)/2;w=[min(hi[i],max(lo[i],v[i]-mid)) for i in range(len(v))]
        if sum(w)>1:left=mid
        else:right=mid
    w=[min(hi[i],max(lo[i],v[i]-(left+right)/2)) for i in range(len(v))]
    return w
@router.post('/portfolio-construction/runs')
def optimise(body:OptimiseIn,request:Request,user:User=Depends(require('portfolio.optimize')),db:Session=Depends(get_db)):
    from ..services.engines.construction import optimise as calculate_optimum
    _owned(db,Portfolio,body.portfolio_id,user.organization_id,'Portfolio')
    inputs=body.model_dump(mode='json',exclude_none=True)
    # Preserve existing endpoint's one-way turnover convention; engine is two-way.
    inputs['max_turnover']=min(2,body.max_turnover*2)
    try:result=calculate_optimum(inputs)
    except ValueError as e:raise HTTPException(422,str(e))
    if db.scalar(select(PortfolioConstructionRun.id).where(PortfolioConstructionRun.organization_id==user.organization_id,PortfolioConstructionRun.reference==body.reference)):raise HTTPException(409,'Construction run reference already exists')
    weights=dict(zip(body.asset_keys,result['weights']));diag={**result,'turnover':result['two_way_turnover']/2,'max_turnover':body.max_turnover,'turnover_convention':'One-way for this legacy endpoint; engine uses sum of absolute changes'}
    x=PortfolioConstructionRun(organization_id=user.organization_id,portfolio_id=body.portfolio_id,reference=body.reference,model_version='slsqp-long-only-v1',input_snapshot=body.model_dump(mode='json'),target_weights=weights,diagnostics=diag,status='Pending Review',maker_user_id=user.id)
    db.add(x);db.flush();audit(db,user.organization_id,user,'portfolio.optimisation_created','portfolio_construction_run',str(x.id),{'reference':x.reference,'model_version':x.model_version,'diagnostics':diag},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'reference':x.reference,'status':x.status,'target_weights':weights,'diagnostics':diag,'warning':'Research proposal only. Review model assumptions, liquidity, costs, taxes and mandate constraints before order generation.'}
@router.get('/portfolio-construction/runs')
def construction_runs(user:User=Depends(require('portfolio.view')),db:Session=Depends(get_db)):
    return [{'id':x.id,'portfolio_id':x.portfolio_id,'reference':x.reference,'model_version':x.model_version,'target_weights':x.target_weights,'diagnostics':x.diagnostics,'status':x.status,'created_at':x.created_at} for x in db.scalars(select(PortfolioConstructionRun).where(PortfolioConstructionRun.organization_id==user.organization_id).order_by(PortfolioConstructionRun.id.desc()).limit(500)).all()]

@router.post('/execution-reports')
def ingest_execution(body:ExecutionReportIn,request:Request,user:User=Depends(require('orders.execute')),db:Session=Depends(get_db)):
    order=_owned(db,Order,body.order_id,user.organization_id,'Order');source=_owned(db,CounterpartySource,body.counterparty_source_id,user.organization_id,'Counterparty source')
    order=db.scalar(select(Order).where(Order.id==order.id).with_for_update())
    if source.party_type!='BROKER' or source.status!='Active':raise HTTPException(409,'Execution source must be an active broker')
    if order.status not in {'Approved','Routed','Partially Filled'}:raise HTTPException(409,'Order is not approved for execution')
    payload=body.model_dump(mode='json');h=_hash(payload);old=db.scalar(select(BrokerExecutionReport).where(BrokerExecutionReport.counterparty_source_id==source.id,BrokerExecutionReport.provider_execution_ref==body.provider_execution_ref))
    if old:
        if old.payload_hash!=h:raise HTTPException(409,'Provider execution reference was replayed with different content')
        return {'id':old.id,'status':old.status,'duplicate':True}
    existing=db.scalar(select(func.coalesce(func.sum(Execution.quantity),0)).where(Execution.order_id==order.id)) or 0
    if existing+body.quantity>order.quantity+1e-8:raise HTTPException(422,'Cumulative fills exceed approved order quantity')
    x=BrokerExecutionReport(organization_id=user.organization_id,order_id=order.id,counterparty_source_id=source.id,provider_execution_ref=body.provider_execution_ref,payload_hash=h,quantity=body.quantity,price=body.price,fees=body.fees,trade_date=body.trade_date,settlement_date=body.settlement_date,venue=body.venue,status='Received')
    e=Execution(order_id=order.id,execution_ref='EXEC-'+secrets.token_hex(8).upper(),broker_execution_ref=body.provider_execution_ref,quantity=body.quantity,price=body.price,fees=body.fees,trade_date=body.trade_date,settlement_date=body.settlement_date)
    db.add_all([x,e]);db.flush();total=existing+body.quantity;order.status='Filled' if total+1e-8>=order.quantity else 'Partially Filled';x.status='Matched'
    audit(db,user.organization_id,user,'execution.report_ingested','broker_execution_report',str(x.id),{'order':order.reference,'provider_ref':body.provider_execution_ref,'quantity':body.quantity,'cumulative_quantity':total,'hash':h},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'execution_id':e.id,'order_reference':order.reference,'cumulative_quantity':total,'status':order.status,'duplicate':False}

@router.post('/accounting/ledger-batches')
def create_ledger_batch(body:LedgerBatchIn,request:Request,user:User=Depends(require('accounting.journal.create')),db:Session=Depends(get_db)):
    period=_owned(db,AccountingPeriod,body.period_id,user.organization_id,'Accounting period');portfolio=_owned(db,Portfolio,body.portfolio_id,user.organization_id,'Portfolio')
    period=db.scalar(select(AccountingPeriod).where(AccountingPeriod.id==period.id).with_for_update())
    if period.status!='Open':raise HTTPException(409,'Accounting period is locked')
    try:
        balanced_lines([x.model_dump() for x in body.lines],body.functional_rate)
        effective=date.fromisoformat(body.effective_date);end=date.fromisoformat(period.period_end)
        if effective.year!=end.year or effective.month!=end.month:raise ValueError('Effective date must fall within the accounting month')
    except ValueError as exc:raise HTTPException(422,str(exc))
    totals={'DEBIT':sum((number(x.amount) for x in body.lines if x.side=='DEBIT'),number(0)), 'CREDIT':sum((number(x.amount) for x in body.lines if x.side=='CREDIT'),number(0))}
    existing=db.scalars(select(InvestmentLedgerEntry).where(InvestmentLedgerEntry.organization_id==user.organization_id,InvestmentLedgerEntry.reference==body.reference)).all()
    if existing:raise HTTPException(409,'Ledger batch reference already exists')
    rows=[]
    for line in body.lines:
        rows.append(InvestmentLedgerEntry(organization_id=user.organization_id,portfolio_id=portfolio.id,period_id=period.id,reference=body.reference,transaction_key=body.transaction_key,effective_date=body.effective_date,account_code=line.account_code,side=line.side,amount=line.amount,currency=body.currency.upper(),functional_amount=money(number(line.amount)*number(body.functional_rate)),functional_currency=body.functional_currency.upper(),basis=body.basis,source_type=body.source_type,source_ref=body.source_ref,evidence_hash=body.evidence_hash,status='Pending Approval',maker_user_id=user.id))
    db.add_all(rows);db.flush();audit(db,user.organization_id,user,'accounting.ledger_batch_staged','investment_ledger_batch',body.reference,{'period_id':period.id,'lines':len(rows),'debit':str(totals['DEBIT']),'credit':str(totals['CREDIT']),'currency':body.currency,'basis':body.basis},getattr(request.state,'request_id',''));db.commit();return {'reference':body.reference,'status':'Pending Approval','line_count':len(rows),'debit_total':totals['DEBIT'],'credit_total':totals['CREDIT'],'functional_rate':body.functional_rate}
@router.post('/accounting/ledger-batches/{reference}/approve')
def approve_ledger_batch(reference:str,request:Request,user:User=Depends(require('accounting.journal.approve')),db:Session=Depends(get_db)):
    rows=db.scalars(select(InvestmentLedgerEntry).where(InvestmentLedgerEntry.organization_id==user.organization_id,InvestmentLedgerEntry.reference==reference)).all()
    if not rows:raise HTTPException(404,'Ledger batch not found')
    if any(x.status!='Pending Approval' for x in rows):raise HTTPException(409,'Ledger batch is not pending approval')
    if any(x.maker_user_id==user.id for x in rows):raise HTTPException(409,'Maker/checker conflict')
    p=db.scalar(select(AccountingPeriod).where(AccountingPeriod.id==rows[0].period_id).with_for_update())
    if not p or p.status!='Open':raise HTTPException(409,'Accounting period is not open')
    for x in rows:x.status='Posted';x.checker_user_id=user.id
    audit(db,user.organization_id,user,'accounting.ledger_batch_posted','investment_ledger_batch',reference,{'line_count':len(rows),'period_id':p.id},getattr(request.state,'request_id',''));db.commit();return {'reference':reference,'status':'Posted','line_count':len(rows)}
@router.get('/accounting/ledger-batches')
def ledger_batches(user:User=Depends(require('accounting.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(InvestmentLedgerEntry).where(InvestmentLedgerEntry.organization_id==user.organization_id).order_by(InvestmentLedgerEntry.id.desc()).limit(3000)).all();groups={}
    for x in rows:
        g=groups.setdefault(x.reference,{'reference':x.reference,'period_id':x.period_id,'portfolio_id':x.portfolio_id,'effective_date':x.effective_date,'currency':x.currency,'functional_currency':x.functional_currency,'basis':x.basis,'status':x.status,'lines':0,'debits':number(0),'credits':number(0),'maker_user_id':x.maker_user_id,'checker_user_id':x.checker_user_id})
        g['lines']+=1;g['debits']+=x.amount if x.side=='DEBIT' else 0;g['credits']+=x.amount if x.side=='CREDIT' else 0
        if x.status!='Posted':g['status']=x.status
    return list(groups.values())

@router.post('/performance/runs')
def create_performance_run(body:PerformanceIn,request:Request,user:User=Depends(require('performance.calculate')),db:Session=Depends(get_db)):
    _owned(db,Portfolio,body.portfolio_id,user.organization_id,'Portfolio')
    if db.scalar(select(PerformanceCalculationRun.id).where(PerformanceCalculationRun.organization_id==user.organization_id,PerformanceCalculationRun.reference==body.reference)):raise HTTPException(409,'Performance reference already exists')
    growth=1.0;period_results=[]
    for i,p in enumerate(body.periods):
        try:start=float(p['begin_nav']);end=float(p['end_nav']);flow=float(p.get('external_flow_at_end',0))
        except Exception:raise HTTPException(422,f'Period {i+1} must include numeric begin_nav and end_nav')
        if start<=0 or end<0:raise HTTPException(422,'NAV inputs are outside valid bounds')
        r=(end-flow)/start-1
        if r<=-1:raise HTTPException(422,'Subperiod return cannot be -100% or lower')
        growth*=1+r;period_results.append({'period_end':str(p.get('period_end','')),'begin_nav':start,'end_nav':end,'external_flow_at_end':flow,'return':r})
    result={'time_weighted_return':growth-1,'time_weighted_return_pct':(growth-1)*100,'subperiods':period_results,'calculation_basis':'geometrically linked subperiod returns; external flows assumed at period end'}
    x=PerformanceCalculationRun(organization_id=user.organization_id,portfolio_id=body.portfolio_id,reference=body.reference,method='TWR geometric linking',methodology_version=body.methodology_version,benchmark_code=body.benchmark_code,input_snapshot=body.model_dump(mode='json'),result_json=result,status='Pending Checker',maker_user_id=user.id)
    db.add(x);db.flush();audit(db,user.organization_id,user,'performance.run_created','performance_calculation_run',str(x.id),{'reference':x.reference,'methodology_version':x.methodology_version,'result':result},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'reference':x.reference,'status':x.status,'result':result,'warning':'Draft calculation only; official return release requires frozen approved valuations, dated flows, benchmark history and methodology sign-off.'}
@router.get('/performance/runs')
def performance_runs(user:User=Depends(require('reports.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(PerformanceCalculationRun).where(PerformanceCalculationRun.organization_id==user.organization_id).order_by(PerformanceCalculationRun.id.desc()).limit(500)).all()
    return [{'id':x.id,'portfolio_id':x.portfolio_id,'reference':x.reference,'method':x.method,'methodology_version':x.methodology_version,'benchmark_code':x.benchmark_code,'result':x.result_json,'status':x.status,'maker_user_id':x.maker_user_id,'checker_user_id':x.checker_user_id,'created_at':x.created_at,'approved_at':x.approved_at} for x in rows]
@router.post('/performance/runs/{run_id}/approve')
def approve_performance(run_id:int,request:Request,user:User=Depends(require('performance.approve')),db:Session=Depends(get_db)):
    x=_owned(db,PerformanceCalculationRun,run_id,user.organization_id,'Performance run')
    if x.status!='Pending Checker':raise HTTPException(409,'Performance run is not pending checker review')
    _maker_checker(x,user);x.status='Approved';x.checker_user_id=user.id;x.approved_at=datetime.now(timezone.utc)
    audit(db,user.organization_id,user,'performance.run_approved','performance_calculation_run',str(x.id),{'reference':x.reference,'methodology_version':x.methodology_version},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}

@router.post('/private-assets/records')
def create_private_record(body:PrivateAssetIn,request:Request,user:User=Depends(require('lp.manage')),db:Session=Depends(get_db)):
    if body.commitment_id:_owned(db,LPCommitment,body.commitment_id,user.organization_id,'LP commitment')
    if db.scalar(select(PrivateAssetRecord.id).where(PrivateAssetRecord.organization_id==user.organization_id,PrivateAssetRecord.reference==body.reference)):raise HTTPException(409,'Private-market reference already exists')
    x=PrivateAssetRecord(organization_id=user.organization_id,**body.model_dump(),status='Pending Checker',maker_user_id=user.id);db.add(x);db.flush();audit(db,user.organization_id,user,'private_asset.record_staged','private_asset_record',str(x.id),{'type':x.record_type,'reference':x.reference,'evidence_hash':x.evidence_hash},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'reference':x.reference,'status':x.status}
@router.get('/private-assets/records')
def private_records(user:User=Depends(require('lp.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(PrivateAssetRecord).where(PrivateAssetRecord.organization_id==user.organization_id).order_by(PrivateAssetRecord.id.desc()).limit(1000)).all()
    return [{'id':x.id,'commitment_id':x.commitment_id,'reference':x.reference,'asset_name':x.asset_name,'record_type':x.record_type,'amount':x.amount,'currency':x.currency,'effective_date':x.effective_date,'method':x.method,'evidence_ref':x.evidence_ref,'status':x.status} for x in rows]
@router.post('/private-assets/records/{record_id}/approve')
def approve_private_record(record_id:int,request:Request,user:User=Depends(require('lp.approve')),db:Session=Depends(get_db)):
    x=_owned(db,PrivateAssetRecord,record_id,user.organization_id,'Private-market record')
    if x.status!='Pending Checker':raise HTTPException(409,'Record is not pending checker review')
    _maker_checker(x,user);x.status='Approved';x.checker_user_id=user.id;audit(db,user.organization_id,user,'private_asset.record_approved','private_asset_record',str(x.id),{'reference':x.reference,'type':x.record_type},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}

@router.post('/compliance/rules')
def create_rule(body:ComplianceRuleIn,request:Request,user:User=Depends(require('compliance.manage')),db:Session=Depends(get_db)):
    if not {'metric','operator','threshold'}<=set(body.condition):raise HTTPException(422,'Condition needs metric, operator and threshold')
    if body.condition['operator'] not in {'<','<=','>','>=','=='} or not isinstance(body.condition['threshold'],(int,float)):raise HTTPException(422,'Unsupported compliance operator or threshold')
    last=db.scalar(select(func.max(ComplianceRuleRecord.version)).where(ComplianceRuleRecord.organization_id==user.organization_id,ComplianceRuleRecord.rule_code==body.rule_code)) or 0
    x=ComplianceRuleRecord(organization_id=user.organization_id,rule_code=body.rule_code,version=last+1,name=body.name,scope_json=body.scope,condition_json=body.condition,effective_from=body.effective_from,status='Pending Checker',maker_user_id=user.id)
    db.add(x);db.flush();audit(db,user.organization_id,user,'compliance.rule_created','compliance_rule',str(x.id),{'code':x.rule_code,'version':x.version,'condition':x.condition_json,'note':body.note},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'rule_code':x.rule_code,'version':x.version,'status':x.status}
@router.get('/compliance/rules')
def compliance_rules(user:User=Depends(require('compliance.evaluate','compliance.manage',any_of=True)),db:Session=Depends(get_db)):
    rows=db.scalars(select(ComplianceRuleRecord).where(ComplianceRuleRecord.organization_id==user.organization_id).order_by(ComplianceRuleRecord.rule_code,ComplianceRuleRecord.version.desc()).limit(1000)).all()
    return [{'id':x.id,'rule_code':x.rule_code,'version':x.version,'name':x.name,'scope':x.scope_json,'condition':x.condition_json,'effective_from':x.effective_from,'status':x.status,'maker_user_id':x.maker_user_id,'checker_user_id':x.checker_user_id,'created_at':x.created_at} for x in rows]
@router.post('/compliance/rules/{rule_id}/approve')
def approve_rule(rule_id:int,request:Request,user:User=Depends(require('compliance.approve')),db:Session=Depends(get_db)):
    x=_owned(db,ComplianceRuleRecord,rule_id,user.organization_id,'Compliance rule')
    if x.status!='Pending Checker':raise HTTPException(409,'Rule is not pending checker review')
    _maker_checker(x,user);x.status='Active';x.checker_user_id=user.id;audit(db,user.organization_id,user,'compliance.rule_activated','compliance_rule',str(x.id),{'code':x.rule_code,'version':x.version},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}
@router.post('/compliance/rules/{rule_id}/evaluate')
def evaluate_rule(rule_id:int,body:ComplianceEvaluateIn,request:Request,user:User=Depends(require('compliance.evaluate')),db:Session=Depends(get_db)):
    rule=_owned(db,ComplianceRuleRecord,rule_id,user.organization_id,'Compliance rule')
    if rule.status!='Active':raise HTTPException(409,'Only an active rule version can be evaluated')
    portfolio=_owned(db,Portfolio,body.portfolio_id,user.organization_id,'Portfolio') if body.portfolio_id else None
    cond=rule.condition_json;metric=cond['metric'];actual=body.inputs.get(metric)
    if not isinstance(actual,(int,float)):raise HTTPException(422,f'Input is missing numeric metric: {metric}')
    op=cond['operator'];limit=float(cond['threshold']);passed={'<':actual<limit,'<=':actual<=limit,'>':actual>limit,'>=':actual>=limit,'==':actual==limit}[op]
    result={'metric':metric,'actual':actual,'operator':op,'threshold':limit,'passed':passed,'rule_code':rule.rule_code,'version':rule.version}
    x=ComplianceEvaluation(organization_id=user.organization_id,rule_id=rule.id,portfolio_id=portfolio.id if portfolio else None,subject_ref=body.subject_ref,inputs=body.inputs,result=result,status='Pass' if passed else 'Breach',evaluated_by_user_id=user.id);db.add(x);db.flush();audit(db,user.organization_id,user,'compliance.rule_evaluated','compliance_evaluation',str(x.id),result,getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status,'result':result}

@router.post('/integration-jobs')
def create_job(body:JobIn,request:Request,user:User=Depends(require('integrations.manage')),db:Session=Depends(get_db)):
    if body.connection_id:_owned(db,IntegrationConnection,body.connection_id,user.organization_id,'Integration connection')
    h=_hash(body.payload);old=db.scalar(select(IntegrationJob).where(IntegrationJob.organization_id==user.organization_id,IntegrationJob.job_type==body.job_type,IntegrationJob.idempotency_key==body.idempotency_key))
    if old:
        if old.payload_hash!=h:raise HTTPException(409,'Idempotency key reused with different payload')
        return {'id':old.id,'status':old.status,'duplicate':True}
    x=IntegrationJob(organization_id=user.organization_id,connection_id=body.connection_id,job_type=body.job_type,idempotency_key=body.idempotency_key,schema_version=body.schema_version,payload_hash=h,payload=body.payload,created_by_user_id=user.id);db.add(x);db.flush();audit(db,user.organization_id,user,'integration.job_queued','integration_job',str(x.id),{'type':x.job_type,'idempotency_key':x.idempotency_key,'payload_hash':h},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status,'duplicate':False}
@router.get('/integration-jobs')
def jobs(user:User=Depends(require('integrations.view','data.governance.view',any_of=True)),db:Session=Depends(get_db)):
    rows=db.scalars(select(IntegrationJob).where(IntegrationJob.organization_id==user.organization_id).order_by(IntegrationJob.id.desc()).limit(500)).all()
    return [{'id':x.id,'connection_id':x.connection_id,'job_type':x.job_type,'idempotency_key':x.idempotency_key,'schema_version':x.schema_version,'payload_hash':x.payload_hash,'status':x.status,'attempt_count':x.attempt_count,'last_error':x.last_error,'created_at':x.created_at,'completed_at':x.completed_at} for x in rows]
@router.post('/integration-jobs/{job_id}/retry')
def retry_job(job_id:int,request:Request,user:User=Depends(require('integrations.manage')),db:Session=Depends(get_db)):
    x=_owned(db,IntegrationJob,job_id,user.organization_id,'Integration job')
    if x.status not in {'Failed','Retryable'}:raise HTTPException(409,'Only failed or retryable jobs can be replayed')
    x.status='Queued';x.attempt_count+=1;x.next_attempt_at=datetime.now(timezone.utc);x.last_error='';audit(db,user.organization_id,user,'integration.job_requeued','integration_job',str(x.id),{'attempt_count':x.attempt_count,'payload_hash':x.payload_hash},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status,'attempt_count':x.attempt_count}

@router.post('/data-lineage')
def create_lineage(body:LineageIn,request:Request,user:User=Depends(require('data.governance.manage')),db:Session=Depends(get_db)):
    x=DataLineageRecord(organization_id=user.organization_id,**body.model_dump(),created_by_user_id=user.id);db.add(x);db.flush();audit(db,user.organization_id,user,'data.lineage_recorded','data_lineage',str(x.id),{'output':body.output_type+':'+body.output_ref,'source':body.source_type+':'+body.source_ref,'hash':body.source_hash},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'output_type':x.output_type,'output_ref':x.output_ref,'source_type':x.source_type,'source_ref':x.source_ref,'created_at':x.created_at}
@router.get('/data-lineage')
def lineage(user:User=Depends(require('data.governance.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(DataLineageRecord).where(DataLineageRecord.organization_id==user.organization_id).order_by(DataLineageRecord.id.desc()).limit(2000)).all()
    return [{'id':x.id,'output_type':x.output_type,'output_ref':x.output_ref,'source_type':x.source_type,'source_ref':x.source_ref,'transformation':x.transformation,'schema_version':x.schema_version,'source_hash':x.source_hash,'created_at':x.created_at} for x in rows]

@router.post('/platform/records')
def create_platform_record(body:GovernedRecordIn,request:Request,user:User=Depends(require('platform.governance.manage')),db:Session=Depends(get_db)):
    if any(k.lower() in {'secret','client_secret','token','password','private_key'} for k in body.config):raise HTTPException(422,'Credentials must be written to the server secret store, not governance metadata')
    if body.record_type=='API_CLIENT':
        from ..rbac import permission_codes
        from datetime import timedelta
        scopes=body.config.get('scopes',[])
        if not isinstance(scopes,list) or not scopes or not all(isinstance(v,str) for v in scopes):raise HTTPException(422,'API client requires a non-empty list of permission scopes')
        if not set(scopes)<=permission_codes(db,user.id):raise HTTPException(403,'Cannot grant scopes beyond your permissions')
        body.config['expires_at']=(datetime.now(timezone.utc)+timedelta(days=90)).isoformat()
        raw='nx_'+secrets.token_urlsafe(32);x=GovernedPlatformRecord(organization_id=user.organization_id,record_type=body.record_type,reference=body.reference,status='Active',config=body.config,secret_hash=hashlib.sha256(raw.encode()).hexdigest(),maker_user_id=user.id)
        db.add(x);db.flush();audit(db,user.organization_id,user,'platform.api_client_created','governed_platform_record',str(x.id),{'reference':x.reference,'scopes':body.config.get('scopes',[])},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'reference':x.reference,'status':x.status,'api_secret':raw,'warning':'Secret shown once. Store it in the institution secret manager.'}
    if body.record_type=='AI_USE' and not body.config.get('citation_refs'):raise HTTPException(422,'Governed AI event requires citation_refs')
    x=GovernedPlatformRecord(organization_id=user.organization_id,record_type=body.record_type,reference=body.reference,status='Draft',config=body.config,evidence_ref=body.evidence_ref,maker_user_id=user.id)
    db.add(x);db.flush();audit(db,user.organization_id,user,'platform.governed_record_created','governed_platform_record',str(x.id),{'record_type':x.record_type,'reference':x.reference,'status':x.status},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'record_type':x.record_type,'reference':x.reference,'status':x.status}
@router.get('/platform/records')
def platform_records(user:User=Depends(require('platform.governance.view','data.governance.view',any_of=True)),db:Session=Depends(get_db)):
    rows=db.scalars(select(GovernedPlatformRecord).where(GovernedPlatformRecord.organization_id==user.organization_id).order_by(GovernedPlatformRecord.id.desc()).limit(1000)).all()
    return [{'id':x.id,'record_type':x.record_type,'reference':x.reference,'status':x.status,'config':{k:v for k,v in (x.config or {}).items() if k.lower() not in {'secret','client_secret','token'}},'evidence_ref':x.evidence_ref,'maker_user_id':x.maker_user_id,'checker_user_id':x.checker_user_id,'created_at':x.created_at} for x in rows]
@router.post('/platform/records/{record_id}/approve')
def approve_platform_record(record_id:int,request:Request,user:User=Depends(require('platform.governance.approve')),db:Session=Depends(get_db)):
    x=_owned(db,GovernedPlatformRecord,record_id,user.organization_id,'Governance record')
    if x.status not in {'Draft','Pending Checker'}:raise HTTPException(409,'Record is not awaiting approval')
    _maker_checker(x,user);x.status='Approved';x.checker_user_id=user.id;audit(db,user.organization_id,user,'platform.governed_record_approved','governed_platform_record',str(x.id),{'record_type':x.record_type,'reference':x.reference},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}

@router.post('/platform/records/{record_id}/revoke')
def revoke_api_client(record_id:int,request:Request,user:User=Depends(require('platform.governance.manage')),db:Session=Depends(get_db)):
    x=_owned(db,GovernedPlatformRecord,record_id,user.organization_id,'API client')
    if x.record_type!='API_CLIENT':raise HTTPException(422,'Only API clients support revocation')
    x.status='Revoked';x.secret_hash=''
    audit(db,user.organization_id,user,'platform.api_client_revoked','governed_platform_record',str(x.id),{},getattr(request.state,'request_id',''))
    db.commit();return {'id':x.id,'status':x.status}

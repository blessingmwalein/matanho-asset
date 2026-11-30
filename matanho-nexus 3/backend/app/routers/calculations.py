"""Saved computational evidence, not posting, execution or official-return authority."""
import hashlib,json
from datetime import datetime,timezone
from decimal import DecimalException
from fastapi import APIRouter,Depends,HTTPException,Request
from pydantic import BaseModel,Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User
from ..models_v3 import CalculationEvidence
from ..security import current_user
from ..rbac import permission_codes
from ..services.audit import audit
from ..services.engines import VERSION
from ..services.engines.registry import calculate

router=APIRouter(prefix='/api/calculations',tags=['calculation-evidence'])
RIGHTS={**{k:('accounting.journal.create','accounting.journal.approve','accounting.view') for k in ['fifo','accrual','amortisation','fx_revaluation','corporate_action']},**{k:('risk.run','risk.approve','risk.view') for k in ['var','factor','bond','greeks','liquidity','backtest']},**{k:('portfolio.optimize','orders.approve','portfolio.view') for k in ['optimise','rebalance']},**{k:('performance.calculate','performance.approve','reports.view') for k in ['attribution','twr']},**{k:('research.manage_sources','research.fundamentals.approve','research.view') for k in ['normalise_filing','point_in_time','valuation_history']},'reconcile':('recon.ingest','recon.approve','recon.view')}

def rights(request,db,user,kind,index):
 codes=permission_codes(db,user.id)
 if hasattr(request.state,'api_scopes'):codes &= request.state.api_scopes
 if user.client_id is not None or kind not in RIGHTS or RIGHTS[kind][index] not in codes:raise HTTPException(403,'Permission denied')

def digest(kind,payload,result,version=VERSION):return hashlib.sha256(json.dumps({'kind':kind,'input':payload,'result':result,'version':version},sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
class RunIn(BaseModel):
 reference:str=Field(min_length=3,max_length=100)
 inputs:dict
class ReviewIn(BaseModel):
 note:str=Field(min_length=20,max_length=2000)
 evidence_hash:str=Field(min_length=64,max_length=64)

def view(x):return {'id':x.id,'kind':x.kind,'reference':x.reference,'model_version':x.model_version,'inputs':x.input_snapshot,'result':x.result_json,'evidence_hash':x.evidence_hash,'status':x.status,'maker_user_id':x.maker_user_id,'checker_user_id':x.checker_user_id,'created_at':x.created_at,'approved_at':x.approved_at,'review_note':x.review_note}

@router.post('/{kind}/runs')
def run(kind:str,body:RunIn,request:Request,user:User=Depends(current_user),db:Session=Depends(get_db)):
 rights(request,db,user,kind,0)
 try:
  encoded=json.dumps(body.inputs,allow_nan=False)
  if len(encoded)>2000000:raise ValueError('Calculation input exceeds 2MB')
  result=calculate(kind,body.inputs);hash_value=digest(kind,body.inputs,result)
 except (ValueError,KeyError,TypeError,IndexError,OverflowError,DecimalException) as e:raise HTTPException(422,'Invalid calculation input: '+str(e))
 row=CalculationEvidence(organization_id=user.organization_id,kind=kind,reference=body.reference.strip(),model_version=VERSION,input_snapshot=body.inputs,result_json=result,evidence_hash=hash_value,maker_user_id=user.id)
 if not row.reference:raise HTTPException(422,'Reference required')
 db.add(row)
 try:
  db.flush();audit(db,user.organization_id,user,'calculation.created','calculation_evidence',str(row.id),{'kind':kind,'hash':hash_value},getattr(request.state,'request_id',''));db.commit()
 except IntegrityError:db.rollback();raise HTTPException(409,'Calculation reference already exists')
 return view(row)

@router.get('/{kind}/runs')
def runs(kind:str,request:Request,user:User=Depends(current_user),db:Session=Depends(get_db)):
 rights(request,db,user,kind,2)
 return [view(x) for x in db.scalars(select(CalculationEvidence).where(CalculationEvidence.organization_id==user.organization_id,CalculationEvidence.kind==kind).order_by(CalculationEvidence.id.desc()).limit(100))]

@router.post('/{kind}/runs/{run_id}/review')
def review(kind:str,run_id:int,body:ReviewIn,request:Request,user:User=Depends(current_user),db:Session=Depends(get_db)):
 rights(request,db,user,kind,1)
 row=db.scalar(select(CalculationEvidence).where(CalculationEvidence.id==run_id,CalculationEvidence.organization_id==user.organization_id,CalculationEvidence.kind==kind).with_for_update())
 if not row:raise HTTPException(404,'Calculation not found')
 if row.status!='Pending review' or row.maker_user_id==user.id:raise HTTPException(409,'Independent checker and pending run required')
 if row.evidence_hash!=body.evidence_hash or row.evidence_hash!=digest(kind,row.input_snapshot,row.result_json,row.model_version):raise HTTPException(409,'Evidence digest mismatch')
 if row.result_json.get('eligible_for_review') is False:raise HTTPException(409,'Resolve failed checks before review')
 row.status='Reviewed';row.checker_user_id=user.id;row.review_note=body.note;row.approved_at=datetime.now(timezone.utc)
 audit(db,user.organization_id,user,'calculation.reviewed','calculation_evidence',str(row.id),{'hash':row.evidence_hash,'note':body.note},getattr(request.state,'request_id',''));db.commit()
 return {**view(row),'authority':'Reviewed calculation only; no automatic posting, trade release or official performance publication'}

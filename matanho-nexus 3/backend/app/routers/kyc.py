from __future__ import annotations
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, Organization, KycApplication, Client
from ..rbac import require
from ..services.crypto import encrypt_json, decrypt_json
from ..services.audit import audit
from ..services.form_validation import validate_details

public=APIRouter(prefix='/api/public/onboarding',tags=['public-onboarding'])
router=APIRouter(prefix='/api/kyc',tags=['kyc'])

class PublicApplication(BaseModel):
    form_details:dict=Field(default_factory=dict)
    legal_name:str=Field(min_length=2,max_length=180)
    applicant_type:str
    email:str
    country:str='Zimbabwe'
    expected_investment:float=Field(ge=0)
    registration_ref:str=''
    source_of_funds:str=''
    source_of_wealth:str=''
    beneficial_owners:list[dict]=[]
    investment_objective:str=''
    risk_profile:str='Moderate'
    liquidity_need:str='Quarterly'
    pep_declaration:str=''
    pep_details:str=''
    evidence_references:str=''
    consent:bool

class ReviewIn(BaseModel):
    identity:str
    aml_screening:str
    ownership:str
    source_of_funds:str
    mandate:str
    risk_rating:str
    decision:str='Pending'
    note:str=''

@public.post('')
def submit_public(body:PublicApplication,request:Request,db:Session=Depends(get_db)):
    try:validate_details('client',body.form_details)
    except ValueError as e:raise HTTPException(422,str(e))
    if not body.consent:raise HTTPException(422,'Applicant consent is required')
    if body.form_details:
        if body.pep_declaration not in ['No','Yes','Unsure – review required']:raise HTTPException(422,'PEP declaration required')
        if body.pep_declaration!='No' and not body.pep_details.strip():raise HTTPException(422,'PEP details required')
        if not body.evidence_references.strip():raise HTTPException(422,'Evidence references required')
        if not body.beneficial_owners or len(body.beneficial_owners)>100:raise HTTPException(422,'One to 100 owner/controller records required')
        try:
            shares=[float(x.get('ownership','')) for x in body.beneficial_owners]
            if any(not x.get('name','').strip() or not x.get('reference','').strip() for x in body.beneficial_owners) or any(not 0<=v<=100 for v in shares) or sum(shares)>100:raise ValueError()
        except (ValueError,TypeError):raise HTTPException(422,'Invalid owner/controller identity or ownership percentages')
    org=db.scalar(select(Organization).order_by(Organization.id).limit(1))
    if not org:raise HTTPException(503,'Onboarding service is not configured')
    ref='KYC-'+datetime.now(timezone.utc).strftime('%y%m%d%H%M%S%f')[-14:]
    sensitive={'pep_declaration':body.pep_declaration,'pep_details':body.pep_details,'evidence_references':body.evidence_references,'form_details':body.form_details,'registration_ref':body.registration_ref,'source_of_funds':body.source_of_funds,'source_of_wealth':body.source_of_wealth,'beneficial_owners':body.beneficial_owners,'investment_objective':body.investment_objective,'risk_profile':body.risk_profile,'liquidity_need':body.liquidity_need}
    a=KycApplication(organization_id=org.id,reference=ref,legal_name=body.legal_name,applicant_type=body.applicant_type,email=body.email,country=body.country,expected_investment=body.expected_investment,risk_rating='Pending',status='Submitted',stage='Application',checks_json={'identity':'Not run','aml_screening':'Not run','ownership':'Not run','source_of_funds':'Not run','mandate':'Not run','decision':'Pending'},encrypted_payload=encrypt_json(sensitive));db.add(a);db.flush();audit(db,org.id,None,'kyc.application_submitted','kyc_application',str(a.id),{'reference':ref,'legal_name':a.legal_name},getattr(request.state,'request_id',''));db.commit();return {'reference':ref,'status':'Submitted','next':'Compliance review and evidence checks'}

@router.get('')
def applications(user:User=Depends(require('kyc.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(KycApplication).where(KycApplication.organization_id==user.organization_id).order_by(KycApplication.id.desc())).all()
    return [{'id':a.id,'reference':a.reference,'legal_name':a.legal_name,'applicant_type':a.applicant_type,'email':a.email,'country':a.country,'expected_investment':a.expected_investment,'risk_rating':a.risk_rating,'status':a.status,'stage':a.stage,'checks':a.checks_json,'submitted_at':a.submitted_at,'reviewer_user_id':a.reviewer_user_id,'activated_client_id':a.activated_client_id} for a in rows]

@router.get('/{application_id}')
def detail(application_id:int,user:User=Depends(require('kyc.view')),db:Session=Depends(get_db)):
    a=db.get(KycApplication,application_id)
    if not a or a.organization_id!=user.organization_id:raise HTTPException(404,'Application not found')
    return {'id':a.id,'reference':a.reference,'legal_name':a.legal_name,'applicant_type':a.applicant_type,'email':a.email,'country':a.country,'expected_investment':a.expected_investment,'risk_rating':a.risk_rating,'status':a.status,'stage':a.stage,'checks':a.checks_json,'sensitive':decrypt_json(a.encrypted_payload),'submitted_at':a.submitted_at,'reviewer_user_id':a.reviewer_user_id,'activated_client_id':a.activated_client_id}

@router.post('/{application_id}/review')
def review(application_id:int,body:ReviewIn,request:Request,user:User=Depends(require('kyc.review')),db:Session=Depends(get_db)):
    a=db.get(KycApplication,application_id)
    if not a or a.organization_id!=user.organization_id:raise HTTPException(404,'Application not found')
    checks={'identity':body.identity,'aml_screening':body.aml_screening,'ownership':body.ownership,'source_of_funds':body.source_of_funds,'mandate':body.mandate,'decision':body.decision,'note':body.note}
    a.checks_json=checks;a.risk_rating=body.risk_rating;a.reviewer_user_id=user.id;a.stage='Approval' if all(checks[k]=='Pass' for k in ['identity','aml_screening','ownership','source_of_funds','mandate']) else 'Compliance Review';a.status='Approved' if body.decision=='Approved' and a.stage=='Approval' else ('Declined' if body.decision=='Declined' else 'Under Review')
    audit(db,user.organization_id,user,'kyc.review_recorded','kyc_application',str(a.id),{'reference':a.reference,'checks':checks,'status':a.status},getattr(request.state,'request_id',''));db.commit();return {'id':a.id,'reference':a.reference,'status':a.status,'stage':a.stage,'checks':a.checks_json}

@router.post('/{application_id}/activate')
def activate(application_id:int,request:Request,user:User=Depends(require('kyc.activate')),db:Session=Depends(get_db)):
    a=db.get(KycApplication,application_id)
    if not a or a.organization_id!=user.organization_id:raise HTTPException(404,'Application not found')
    if a.status!='Approved':raise HTTPException(409,'Application must have an authorised Approved decision before activation')
    if any((a.checks_json or {}).get(k)!='Pass' for k in ['identity','aml_screening','ownership','source_of_funds','mandate']):raise HTTPException(409,'Mandatory KYC/AML/mandate gates have not all passed')
    if a.activated_client_id:return {'client_id':a.activated_client_id,'status':'Activated'}
    code='CL-'+str(a.id).zfill(5);c=Client(organization_id=user.organization_id,code=code,name=a.legal_name,client_type=a.applicant_type,status='Active',base_currency='USD',reporting_frequency='Quarterly',mandate_json={'source_application':a.reference});db.add(c);db.flush();a.activated_client_id=c.id;a.status='Activated';a.stage='Active';audit(db,user.organization_id,user,'kyc.client_activated','client',str(c.id),{'application_reference':a.reference,'client_code':c.code},getattr(request.state,'request_id',''));db.commit();return {'client_id':c.id,'client_code':c.code,'status':'Activated'}

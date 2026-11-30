from __future__ import annotations
import hashlib, secrets
from datetime import datetime, timezone
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select, delete
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, Role, Permission, RolePermission, UserRole, IntegrationConnection, AuditEvent
from ..rbac import require, permission_codes, role_names
from ..security import hash_password, password_policy, make_totp_secret
from ..services.audit import audit
from ..services.form_validation import validate_details, verify_chain
from ..services.research import _public_url, ResearchFetchError

router=APIRouter(prefix='/api/admin',tags=['admin-security'])
integrations=APIRouter(prefix='/api/integrations',tags=['integrations'])

class RoleIn(BaseModel): name:str=Field(min_length=2,max_length=100); description:str=''; permissions:list[str]=[]
class UserIn(BaseModel): email:str; name:str; password:str; role_names:list[str]
class UserRolesIn(BaseModel): role_names:list[str]
class IntegrationIn(BaseModel): name:str; connection_type:str; endpoint:str=''; auth_type:str='None'; config:dict={}

SENSITIVE_CONFIG_TERMS=('secret','token','password','api_key','apikey','private_key','client_secret')
def _validate_secret_references(config:dict) -> None:
    for key,value in (config or {}).items():
        k=str(key).lower()
        if any(term in k for term in SENSITIVE_CONFIG_TERMS):
            if not isinstance(value,str) or not value.startswith(('secret://','vault://','aws-sm://','azure-kv://','gcp-sm://')):
                raise HTTPException(422,detail={'field':str(key),'message':'Sensitive integration values must be stored in an external secret manager and supplied as a secret reference (for example secret://broker/prod/api-key).'})

@router.get('/rbac')
def rbac(user:User=Depends(require('rbac.view')),db:Session=Depends(get_db)):
    roles=[]
    for r in db.scalars(select(Role).where(Role.organization_id==user.organization_id).order_by(Role.name)).all():
        perms=list(db.scalars(select(Permission.code).join(RolePermission,RolePermission.permission_id==Permission.id).where(RolePermission.role_id==r.id)).all())
        roles.append({'id':r.id,'name':r.name,'description':r.description,'is_system':r.is_system,'permissions':perms})
    users=[]
    for u in db.scalars(select(User).where(User.organization_id==user.organization_id).order_by(User.name)).all():users.append({'id':u.id,'email':u.email,'name':u.name,'active':u.active,'roles':role_names(db,u.id),'client_id':u.client_id,'mfa_enabled':bool(u.mfa_secret),'locked_until':u.locked_until})
    return {'permissions':[{'code':p.code,'description':p.description} for p in db.scalars(select(Permission).order_by(Permission.code)).all()],'roles':roles,'users':users,'segregation_rules':['Order maker cannot approve own order','Reconciliation resolver cannot checker-close own break','Journal maker cannot approve own journal','Report maker cannot approve own report','Investor users are row-scoped to one client']}

@router.post('/roles')
def create_role(body:RoleIn,request:Request,user:User=Depends(require('rbac.manage')),db:Session=Depends(get_db)):
    if db.scalar(select(Role.id).where(Role.organization_id==user.organization_id,Role.name==body.name)):raise HTTPException(409,'Role already exists')
    role=Role(organization_id=user.organization_id,name=body.name,description=body.description,is_system=False);db.add(role);db.flush();_set_permissions(db,role,body.permissions);audit(db,user.organization_id,user,'rbac.role_created','role',str(role.id),{'name':role.name,'permissions':body.permissions},getattr(request.state,'request_id',''));db.commit();return {'id':role.id,'name':role.name,'permissions':body.permissions}

def _set_permissions(db,role,codes):
    valid={p.code:p for p in db.scalars(select(Permission).where(Permission.code.in_(codes or ['__none__']))).all()}
    missing=[c for c in codes if c not in valid]
    if missing:raise HTTPException(422,detail={'unknown_permissions':missing})
    db.execute(delete(RolePermission).where(RolePermission.role_id==role.id))
    for c in codes:db.add(RolePermission(role_id=role.id,permission_id=valid[c].id))

@router.put('/roles/{role_id}')
def update_role(role_id:int,body:RoleIn,request:Request,user:User=Depends(require('rbac.manage')),db:Session=Depends(get_db)):
    role=db.get(Role,role_id)
    if not role or role.organization_id!=user.organization_id:raise HTTPException(404,'Role not found')
    role.description=body.description;_set_permissions(db,role,body.permissions);audit(db,user.organization_id,user,'rbac.role_updated','role',str(role.id),{'name':role.name,'permissions':body.permissions},getattr(request.state,'request_id',''));db.commit();return {'id':role.id,'name':role.name,'permissions':body.permissions}

@router.post('/users')
def create_user(body:UserIn,request:Request,user:User=Depends(require('security.manage')),db:Session=Depends(get_db)):
    password_policy(body.password)
    if db.scalar(select(User.id).where(User.email==body.email.lower())):raise HTTPException(409,'User already exists')
    roles=list(db.scalars(select(Role).where(Role.organization_id==user.organization_id,Role.name.in_(body.role_names))).all())
    if len(roles)!=len(set(body.role_names)):raise HTTPException(422,'One or more roles do not exist')
    u=User(organization_id=user.organization_id,email=body.email.lower(),name=body.name,password_hash=hash_password(body.password));db.add(u);db.flush()
    for r in roles:db.add(UserRole(user_id=u.id,role_id=r.id))
    audit(db,user.organization_id,user,'security.user_created','user',str(u.id),{'email':u.email,'roles':body.role_names},getattr(request.state,'request_id',''));db.commit();return {'id':u.id,'email':u.email,'roles':body.role_names}

@router.put('/users/{user_id}/roles')
def update_user_roles(user_id:int,body:UserRolesIn,request:Request,user:User=Depends(require('rbac.manage')),db:Session=Depends(get_db)):
    target=db.get(User,user_id)
    if not target or target.organization_id!=user.organization_id:raise HTTPException(404,'User not found')
    roles=list(db.scalars(select(Role).where(Role.organization_id==user.organization_id,Role.name.in_(body.role_names))).all())
    if len(roles)!=len(set(body.role_names)):raise HTTPException(422,'One or more roles do not exist')
    db.execute(delete(UserRole).where(UserRole.user_id==target.id))
    for r in roles:db.add(UserRole(user_id=target.id,role_id=r.id))
    audit(db,user.organization_id,user,'rbac.user_roles_updated','user',str(target.id),{'roles':body.role_names},getattr(request.state,'request_id',''));db.commit();return {'id':target.id,'roles':body.role_names}

@router.post('/users/{user_id}/mfa/reset')
def reset_mfa(user_id:int,request:Request,user:User=Depends(require('security.manage')),db:Session=Depends(get_db)):
    target=db.get(User,user_id)
    if not target or target.organization_id!=user.organization_id:raise HTTPException(404,'User not found')
    secret=make_totp_secret();target.mfa_secret=secret;audit(db,user.organization_id,user,'security.mfa_reset','user',str(target.id),{},getattr(request.state,'request_id',''));db.commit();return {'secret':secret,'otpauth_uri':f'otpauth://totp/Matanho%20Nexus:{target.email}?secret={secret}&issuer=Matanho%20Nexus','warning':'Display this enrolment secret only to the intended user over an approved secure channel.'}


@router.get('/audit')
def audit_events(limit:int=200,user:User=Depends(require('audit.view')),db:Session=Depends(get_db)):
    limit=max(1,min(limit,500))
    rows=db.scalars(select(AuditEvent).where(AuditEvent.organization_id==user.organization_id).order_by(AuditEvent.id.desc()).limit(limit)).all()
    return [{'id':e.id,'actor_user_id':e.actor_user_id,'action':e.action,'resource_type':e.resource_type,'resource_id':e.resource_id,'detail':e.detail,'request_id':e.request_id,'previous_hash':e.previous_hash,'event_hash':e.event_hash,'created_at':e.created_at} for e in rows]

@router.get('/audit/verify')
def audit_verify(user:User=Depends(require('audit.view')),db:Session=Depends(get_db)):
    ok,bad=verify_chain(db,user.organization_id);return {'valid':ok,'first_invalid_event_id':bad}

@integrations.get('')
def list_integrations(user:User=Depends(require('integrations.view')),db:Session=Depends(get_db)):
    rows=db.scalars(select(IntegrationConnection).where(IntegrationConnection.organization_id==user.organization_id).order_by(IntegrationConnection.name)).all()
    return [{'id':x.id,'name':x.name,'connection_type':x.connection_type,'endpoint':x.endpoint,'auth_type':x.auth_type,'status':x.status,'last_tested_at':x.last_tested_at,'last_test_result':x.last_test_result,'config':{k:v for k,v in (x.config_json or {}).items() if 'secret' not in k.lower() and 'token' not in k.lower() and 'password' not in k.lower()}} for x in rows]

@integrations.post('')
def create_integration(body:IntegrationIn,request:Request,user:User=Depends(require('integrations.manage')),db:Session=Depends(get_db)):
    _validate_secret_references(body.config)
    try:validate_details('integration',body.config.get('form_details',{}))
    except ValueError as e:raise HTTPException(422,str(e))
    x=IntegrationConnection(organization_id=user.organization_id,name=body.name,connection_type=body.connection_type,endpoint=body.endpoint,auth_type=body.auth_type,config_json=body.config,owner_user_id=user.id,status='Draft');db.add(x);db.flush();audit(db,user.organization_id,user,'integration.created','integration',str(x.id),{'name':x.name,'type':x.connection_type,'endpoint':x.endpoint},getattr(request.state,'request_id',''));db.commit();return {'id':x.id,'status':x.status}

@integrations.post('/{connection_id}/test')
def test_integration(connection_id:int,request:Request,user:User=Depends(require('integrations.manage')),db:Session=Depends(get_db)):
    x=db.get(IntegrationConnection,connection_id)
    if not x or x.organization_id!=user.organization_id:raise HTTPException(404,'Connection not found')
    ok=False;msg='';
    try:
        if x.endpoint.startswith('https://'):
            _public_url(x.endpoint)
            r=httpx.get(x.endpoint,timeout=8,follow_redirects=False,headers={'User-Agent':'MatanhoNexusIntegrationTest/2.0'});ok=r.status_code<500;msg=f'HTTP {r.status_code}'
        else:msg='Endpoint must use HTTPS for live integration testing'
    except Exception as e:msg=str(e)[:180]
    x.last_tested_at=datetime.now(timezone.utc);x.last_test_result=msg;x.status='Live' if ok else 'Failed';audit(db,user.organization_id,user,'integration.tested','integration',str(x.id),{'result':msg,'ok':ok},getattr(request.state,'request_id',''));db.commit();return {'ok':ok,'status':x.status,'result':msg}

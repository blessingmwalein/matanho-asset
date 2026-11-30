from __future__ import annotations
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, UserSession
from ..security import verify_password, create_session, clear_session_cookies, current_user, verify_totp, _as_utc
from ..rbac import permission_codes, role_names
from ..services.audit import audit
from ..config import settings

router=APIRouter(prefix='/api/auth',tags=['auth'])
class LoginBody(BaseModel):
    email:str
    password:str
    mfa_code:str|None=None

@router.post('/login')
def login(body:LoginBody,request:Request,response:Response,db:Session=Depends(get_db)):
    u=db.scalar(select(User).where(User.email==body.email.lower().strip()))
    now=datetime.now(timezone.utc)
    if not u or not u.active:
        raise HTTPException(status_code=401,detail='Invalid credentials')
    if u.locked_until and _as_utc(u.locked_until)>now: raise HTTPException(status_code=423,detail='Account temporarily locked')
    if not verify_password(body.password,u.password_hash):
        u.failed_logins+=1
        if u.failed_logins>=5:u.locked_until=now+timedelta(minutes=15);u.failed_logins=0
        db.commit();raise HTTPException(status_code=401,detail='Invalid credentials')
    if u.mfa_secret and (not body.mfa_code or not verify_totp(u.mfa_secret,body.mfa_code)):
        raise HTTPException(status_code=401,detail='Valid MFA code required')
    roles=role_names(db,u.id)
    if settings.require_mfa_privileged and any(r in {'System Administrator','Compliance','Fund Accountant','Operations','Dealer'} for r in roles) and not u.mfa_secret:
        raise HTTPException(status_code=403,detail='MFA enrolment required for privileged role')
    u.failed_logins=0;u.locked_until=None;u.last_login_at=now
    create_session(db,u,request,response);audit(db,u.organization_id,u,'auth.login','user',str(u.id),{'roles':roles},getattr(request.state,'request_id',''));db.commit()
    return {'user':{'id':u.id,'name':u.name,'email':u.email,'roles':roles,'permissions':sorted(permission_codes(db,u.id)),'client_id':u.client_id}}

@router.post('/logout')
def logout(request:Request,response:Response,user:User=Depends(current_user),db:Session=Depends(get_db)):
    sess=getattr(request.state,'session',None)
    if sess:sess.revoked=True
    audit(db,user.organization_id,user,'auth.logout','user',str(user.id),{},getattr(request.state,'request_id',''));db.commit();clear_session_cookies(response)
    return {'ok':True}

@router.get('/me')
def me(user:User=Depends(current_user),db:Session=Depends(get_db)):
    return {'id':user.id,'name':user.name,'email':user.email,'roles':role_names(db,user.id),'permissions':sorted(permission_codes(db,user.id)),'client_id':user.client_id}

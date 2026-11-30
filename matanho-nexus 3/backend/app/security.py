from __future__ import annotations
import base64, hashlib, hmac, os, secrets, struct, time
from datetime import datetime, timedelta, timezone
import jwt
from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session
from sqlalchemy import select
from .config import settings
from .db import get_db
from .models import User, UserSession

PBKDF2_ITERATIONS=600_000

def hash_password(password: str) -> str:
    if len(password) < 12:
        raise ValueError('Password must contain at least 12 characters')
    salt=os.urandom(16)
    digest=hashlib.pbkdf2_hmac('sha256', password.encode(), salt, PBKDF2_ITERATIONS)
    return f'pbkdf2_sha256${PBKDF2_ITERATIONS}${base64.urlsafe_b64encode(salt).decode()}${base64.urlsafe_b64encode(digest).decode()}'

def verify_password(password: str, encoded: str) -> bool:
    try:
        scheme,it,salt,digest=encoded.split('$',3)
        if scheme!='pbkdf2_sha256': return False
        calc=hashlib.pbkdf2_hmac('sha256',password.encode(),base64.urlsafe_b64decode(salt),int(it))
        return hmac.compare_digest(calc,base64.urlsafe_b64decode(digest))
    except Exception:
        return False

def make_totp_secret() -> str:
    return base64.b32encode(os.urandom(20)).decode().rstrip('=')

def totp(secret: str, when: int|None=None, interval: int=30, digits: int=6) -> str:
    when=when or int(time.time()); counter=when//interval
    padding='='*((8-len(secret)%8)%8)
    key=base64.b32decode(secret+padding)
    msg=struct.pack('>Q',counter)
    digest=hmac.new(key,msg,hashlib.sha1).digest(); off=digest[-1]&15
    code=(struct.unpack('>I',digest[off:off+4])[0]&0x7fffffff)%(10**digits)
    return str(code).zfill(digits)

def verify_totp(secret: str, code: str) -> bool:
    now=int(time.time())
    return any(hmac.compare_digest(totp(secret,now+d),str(code)) for d in (-30,0,30))

def _fingerprint(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()

def create_session(db: Session, user: User, request: Request, response: Response) -> tuple[str,str]:
    sid=secrets.token_urlsafe(24)
    now=datetime.now(timezone.utc); exp=now+timedelta(hours=settings.session_hours)
    session=UserSession(id=sid,user_id=user.id,expires_at=exp,ip_hash=_fingerprint(request.client.host if request.client else ''),user_agent_hash=_fingerprint(request.headers.get('user-agent','')))
    db.add(session); db.commit()
    payload={'sub':str(user.id),'sid':sid,'org':user.organization_id,'iat':int(now.timestamp()),'exp':int((now+timedelta(minutes=settings.access_minutes)).timestamp()),'iss':settings.jwt_issuer,'aud':settings.jwt_audience}
    token=jwt.encode(payload,settings.jwt_secret,algorithm='HS256')
    csrf=secrets.token_urlsafe(24)
    common={'secure':settings.secure_cookies,'samesite':'strict','path':'/'}
    response.set_cookie('matanho_access',token,httponly=True,max_age=settings.access_minutes*60,**common)
    response.set_cookie('matanho_csrf',csrf,httponly=False,max_age=settings.session_hours*3600,**common)
    return token,csrf

def clear_session_cookies(response: Response):
    response.delete_cookie('matanho_access',path='/')
    response.delete_cookie('matanho_csrf',path='/')

def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token,settings.jwt_secret,algorithms=['HS256'],audience=settings.jwt_audience,issuer=settings.jwt_issuer,options={'require':['exp','iat','sub','sid']})
    except jwt.PyJWTError:
        raise HTTPException(status_code=401,detail='Invalid or expired session')

def _as_utc(value):
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)

def current_user(request: Request, db: Session=Depends(get_db)) -> User:
    token=request.cookies.get('matanho_access')
    if not token:
        auth=request.headers.get('authorization','')
        if auth.lower().startswith('bearer '): token=auth[7:].strip()
    if not token: raise HTTPException(status_code=401,detail='Authentication required')
    if token.startswith('nx_'):
        from .models_v3 import GovernedPlatformRecord
        key=db.scalar(select(GovernedPlatformRecord).where(GovernedPlatformRecord.record_type=='API_CLIENT',GovernedPlatformRecord.secret_hash==hashlib.sha256(token.encode()).hexdigest()))
        if not key or key.status!='Active': raise HTTPException(401,'Invalid or revoked API credential')
        try: expiry=datetime.fromisoformat(key.config['expires_at'])
        except (KeyError,ValueError,TypeError): raise HTTPException(401,'API credential requires expiry')
        if expiry.tzinfo is None or expiry<=datetime.now(timezone.utc): raise HTTPException(401,'API credential expired')
        user=db.get(User,key.maker_user_id)
        if not user or not user.active or user.organization_id!=key.organization_id: raise HTTPException(401,'API principal unavailable')
        request.state.api_scopes=set(key.config.get('scopes',[]))
        request.state.api_client_id=key.id
        request.state.user=user
        return user
    data=decode_token(token)
    sess=db.get(UserSession,data['sid'])
    now=datetime.now(timezone.utc)
    if not sess or sess.revoked or _as_utc(sess.expires_at) < now: raise HTTPException(status_code=401,detail='Session revoked or expired')
    user=db.get(User,int(data['sub']))
    if not user or not user.active: raise HTTPException(status_code=401,detail='User unavailable')
    request.state.user=user; request.state.session=sess
    return user

SAFE_METHODS={'GET','HEAD','OPTIONS'}
def enforce_csrf(request: Request):
    if request.method in SAFE_METHODS: return
    cookie=request.cookies.get('matanho_csrf',''); header=request.headers.get('x-csrf-token','')
    # Bearer-token API clients do not use browser cookies and are exempt.
    if not request.cookies.get('matanho_access') and request.headers.get('authorization','').lower().startswith('bearer '): return
    if not cookie or not header or not hmac.compare_digest(cookie,header):
        raise HTTPException(status_code=403,detail='CSRF validation failed')

def password_policy(password: str):
    reasons=[]
    if len(password)<14: reasons.append('at least 14 characters')
    if not any(c.isupper() for c in password): reasons.append('one uppercase character')
    if not any(c.islower() for c in password): reasons.append('one lowercase character')
    if not any(c.isdigit() for c in password): reasons.append('one number')
    if not any(not c.isalnum() for c in password): reasons.append('one symbol')
    if reasons: raise HTTPException(status_code=422,detail='Password must contain '+', '.join(reasons))

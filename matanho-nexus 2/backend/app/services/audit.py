from __future__ import annotations
import hashlib, json
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..models import AuditEvent, User

def audit(db: Session, organization_id: int, actor: User|None, action: str, resource_type: str, resource_id: str='', detail: dict|None=None, request_id: str=''):
    detail=json.loads(json.dumps(detail or {},default=str))
    prev=db.scalar(select(AuditEvent).where(AuditEvent.organization_id==organization_id).order_by(AuditEvent.id.desc()).limit(1))
    previous_hash=prev.event_hash if prev else 'GENESIS'
    payload={'org':organization_id,'actor':actor.id if actor else None,'action':action,'resource_type':resource_type,'resource_id':resource_id,'detail':detail or {},'request_id':request_id,'previous_hash':previous_hash}
    event_hash=hashlib.sha256((previous_hash+'|'+json.dumps(payload,sort_keys=True,separators=(',',':'))).encode()).hexdigest()
    ev=AuditEvent(organization_id=organization_id,actor_user_id=actor.id if actor else None,action=action,resource_type=resource_type,resource_id=str(resource_id),detail=detail or {},request_id=request_id,previous_hash=previous_hash,event_hash=event_hash)
    db.add(ev); db.flush(); return ev

def verify_chain(db: Session, organization_id: int) -> tuple[bool,int|None]:
    events=list(db.scalars(select(AuditEvent).where(AuditEvent.organization_id==organization_id).order_by(AuditEvent.id.asc())).all())
    prev='GENESIS'
    for ev in events:
        payload={'org':ev.organization_id,'actor':ev.actor_user_id,'action':ev.action,'resource_type':ev.resource_type,'resource_id':ev.resource_id,'detail':ev.detail or {},'request_id':ev.request_id,'previous_hash':prev}
        expected=hashlib.sha256((prev+'|'+json.dumps(payload,sort_keys=True,separators=(',',':'))).encode()).hexdigest()
        if ev.previous_hash!=prev or ev.event_hash!=expected: return False,ev.id
        prev=ev.event_hash
    return True,None

from __future__ import annotations
from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session
from .db import get_db
from .models import User, UserRole, RolePermission, Permission, Role
from .security import current_user

def permission_codes(db: Session, user_id: int) -> set[str]:
    stmt=(select(Permission.code)
          .join(RolePermission,RolePermission.permission_id==Permission.id)
          .join(UserRole,UserRole.role_id==RolePermission.role_id)
          .where(UserRole.user_id==user_id))
    return set(db.scalars(stmt).all())

def role_names(db: Session, user_id: int) -> list[str]:
    stmt=select(Role.name).join(UserRole,UserRole.role_id==Role.id).where(UserRole.user_id==user_id)
    return list(db.scalars(stmt).all())

def require(*permissions: str, any_of: bool=False):
    def dep(request: Request, user: User=Depends(current_user), db: Session=Depends(get_db)):
        codes=permission_codes(db,user.id)
        if hasattr(request.state,'api_scopes'): codes &= request.state.api_scopes
        ok=any(p in codes for p in permissions) if any_of else all(p in codes for p in permissions)
        if not ok:
            raise HTTPException(status_code=403,detail='Permission denied')
        request.state.permissions=codes
        return user
    return dep

def assert_client_scope(user: User, client_id: int):
    if user.client_id is not None and user.client_id != client_id:
        raise HTTPException(status_code=403,detail='Client scope denied')

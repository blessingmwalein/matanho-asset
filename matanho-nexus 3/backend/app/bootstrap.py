from __future__ import annotations
import os, sys
from sqlalchemy import select
from .db import SessionLocal
from .models import Organization, Permission, Role, RolePermission, User, UserRole
from .seed import PERMISSIONS, ROLE_MAP
from .security import hash_password, password_policy, make_totp_secret

def main():
    org_name=os.getenv('BOOTSTRAP_ORG_NAME','').strip();email=os.getenv('BOOTSTRAP_ADMIN_EMAIL','').strip().lower();name=os.getenv('BOOTSTRAP_ADMIN_NAME','System Administrator').strip();password=os.getenv('BOOTSTRAP_ADMIN_PASSWORD','')
    if not org_name or not email or not password:raise SystemExit('BOOTSTRAP_ORG_NAME, BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD are required')
    password_policy(password)
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.email==email)):raise SystemExit('Bootstrap administrator already exists')
        org=db.scalar(select(Organization).where(Organization.name==org_name))
        if not org:org=Organization(name=org_name);db.add(org);db.flush()
        pmap={}
        for code,desc in PERMISSIONS.items():
            p=db.scalar(select(Permission).where(Permission.code==code)) or Permission(code=code,description=desc)
            db.add(p);db.flush();pmap[code]=p
        roles={}
        for rname,codes in ROLE_MAP.items():
            role=db.scalar(select(Role).where(Role.organization_id==org.id,Role.name==rname)) or Role(organization_id=org.id,name=rname,description=rname,is_system=True)
            db.add(role);db.flush();roles[rname]=role
            existing={rp.permission_id for rp in db.scalars(select(RolePermission).where(RolePermission.role_id==role.id)).all()}
            for c in codes:
                if pmap[c].id not in existing:db.add(RolePermission(role_id=role.id,permission_id=pmap[c].id))
        secret=make_totp_secret() if os.getenv('BOOTSTRAP_ADMIN_MFA','true').lower() in {'1','true','yes'} else None
        u=User(organization_id=org.id,email=email,name=name,password_hash=hash_password(password),mfa_secret=secret);db.add(u);db.flush();db.add(UserRole(user_id=u.id,role_id=roles['System Administrator'].id));db.commit()
        print(f'Bootstrap administrator created: {email}')
        if secret:print(f'MFA secret (show once): {secret}\notpauth://totp/Matanho%20Nexus:{email}?secret={secret}&issuer=Matanho%20Nexus')
if __name__=='__main__':main()

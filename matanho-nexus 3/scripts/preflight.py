#!/usr/bin/env python3
import argparse, os, re, sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
REQUIRED=['index.html','frontend/index.html','frontend/styles.css','frontend/app.js','frontend/public-onboarding.html','frontend/investor-portal.html','frontend/counterparty-portal.html','backend/app/main.py','backend/alembic.ini','Dockerfile']

def fail(msg): print('FAIL:',msg); return False

def static_check():
    ok=True
    for r in REQUIRED:
        if not (ROOT/r).exists(): ok=fail('missing '+r) and ok
    root_index=ROOT/'index.html'
    if root_index.exists():
        text=root_index.read_text(errors='ignore')
        if len(text)<2000: ok=fail('root index.html is unexpectedly small') and ok
        for ref in re.findall(r'(?:src|href)="([^"]+)"',text):
            if ref.startswith(('http:','https:','data:','#','/api/')): continue
            if not (ROOT/ref).exists(): ok=fail(f'root index.html references missing {ref}') and ok
    for page in (ROOT/'frontend').glob('*.html'):
        text=page.read_text(errors='ignore')
        if page.name=='index.html' and len(text)<2000: ok=fail('index.html is unexpectedly small') and ok
        for ref in re.findall(r'(?:src|href)="([^"]+)"',text):
            if ref.startswith(('http:','https:','data:','#','/api/')): continue
            if not (page.parent/ref).exists(): ok=fail(f'{page.name} references missing {ref}') and ok
    return ok

def production_env_check():
    problems=[]
    if os.getenv('APP_ENV')!='production': problems.append('APP_ENV=production')
    if os.getenv('BOOTSTRAP_SEED','').lower() not in {'false','0','no'}: problems.append('BOOTSTRAP_SEED=false')
    if os.getenv('SECURE_COOKIES','').lower() not in {'true','1','yes'}: problems.append('SECURE_COOKIES=true')
    if os.getenv('REQUIRE_MFA_PRIVILEGED','').lower() not in {'true','1','yes'}: problems.append('REQUIRE_MFA_PRIVILEGED=true')
    if len(os.getenv('JWT_SECRET',''))<48: problems.append('strong JWT_SECRET')
    if len(os.getenv('FIELD_ENCRYPTION_KEY',''))<24: problems.append('strong FIELD_ENCRYPTION_KEY')
    if os.getenv('DATABASE_URL','').startswith('sqlite') or not os.getenv('DATABASE_URL'): problems.append('PostgreSQL DATABASE_URL')
    if len(os.getenv('DB_PASSWORD',''))<16: problems.append('DB_PASSWORD of at least 16 characters')
    if problems:
        print('FAIL: production environment missing/rejected:',', '.join(problems));return False
    return True

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--mode',choices=['package','production'],default='package');a=ap.parse_args()
    ok=static_check()
    if a.mode=='production':ok=production_env_check() and ok
    print('PASS: preflight checks complete' if ok else 'Preflight failed')
    raise SystemExit(0 if ok else 1)
if __name__=='__main__':main()

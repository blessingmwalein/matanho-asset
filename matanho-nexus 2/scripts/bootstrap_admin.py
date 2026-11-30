"""Run from repository root; secrets are passed in environment, never command arguments."""
import json, os, subprocess, sys
from pathlib import Path
p=Path(sys.argv[1]); values=json.loads(p.read_text())
names=['BOOTSTRAP_ORG_NAME','BOOTSTRAP_ADMIN_EMAIL','BOOTSTRAP_ADMIN_NAME','BOOTSTRAP_ADMIN_PASSWORD','BOOTSTRAP_ADMIN_MFA']
if set(values)!=set(names): raise SystemExit('Bootstrap JSON must contain exactly the documented fields')
if os.name=='posix' and p.stat().st_mode & 0o077: raise SystemExit('Run chmod 600 on the bootstrap file first')
env=os.environ.copy(); env.update({k:str(v) for k,v in values.items()})
cmd=['docker','compose','--env-file','.env.production','-f','compose.production.yml','run','--rm']
for k in names: cmd+=['-e',k]
subprocess.run(cmd+['app','python','-m','app.bootstrap'],env=env,check=True)

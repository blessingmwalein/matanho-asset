"""Run local regressions and record unmet integration prerequisites; never infer live readiness."""
from pathlib import Path
import subprocess,sys,ast,runpy,json,datetime,shutil
ROOT=Path(__file__).resolve().parents[1]
checks=[]
def run(name,command):
 r=subprocess.run(command,cwd=ROOT,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
 checks.append({'name':name,'status':'PASS' if r.returncode==0 else 'FAIL','command':command,'output':r.stdout})
run('Control and form regressions',[sys.executable,'-m','unittest','discover','-s','tests','-p','test_*stdlib.py','-v'])
run('Financial engine benchmarks',[sys.executable,'tests/test_engines.py'])
run('Charts, forms and TypeScript integration client',['node','--test','tests/test_chart_controls.cjs','tests/test_forms.cjs','integrations/typescript/client.test.mjs'])
try:
 for p in (ROOT/'backend').rglob('*.py'):ast.parse(p.read_text())
 for k,v in runpy.run_path(str(ROOT/'tests/test_static_release.py')).items():
  if k.startswith('test_'):v()
 checks.append({'name':'Python parsing and three release-asset checks','status':'PASS'})
except Exception as e:checks.append({'name':'Static source checks','status':'FAIL','output':str(e)})
for p in (ROOT/'frontend').glob('*.js'):run('JavaScript syntax: '+p.name,['node','--check',str(p)])
probe=subprocess.run([sys.executable,'-c','import pytest,sqlalchemy,fastapi,httpx'],capture_output=True,text=True)
if probe.returncode:checks.append({'name':'API/database integration','status':'BLOCKED','output':probe.stderr})
else:run('API/database integration',[sys.executable,'-m','pytest','tests/test_end_to_end.py','tests/test_calculation_api.py','-q'])
for name in ['PostgreSQL migration/concurrent transactions','Browser visual and interaction UAT','Independent financial-model validation','Security penetration and load testing','Backup restore and disaster recovery','Role-based business sign-off','Licensed live-feed/broker certification','SECZim report compliance sign-off']:
 checks.append({'name':name,'status':'NOT VERIFIED','output':'Requires staging evidence and responsible owner sign-off.'})
report={'run_at_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'release_decision':'NO-GO for live portfolios','checks':checks}
(ROOT/'docs/FINAL_TEST_RESULTS.json').write_text(json.dumps(report,indent=2))
(ROOT/'docs/FINAL_TEST_RESULTS.txt').write_text('\n\n'.join(c['name']+' — '+c['status']+'\n'+c.get('output','') for c in checks)+'\n\nLIVE DEPLOYMENT: NO-GO until outstanding gates are closed.\n')
for c in checks:print(c['status'],c['name'])
# Exit 2 makes unverified launch gates visible to CI instead of reporting green deployment readiness.
sys.exit(1 if any(c['status']=='FAIL' for c in checks) else 2 if any(c['status'] in ['BLOCKED','NOT VERIFIED'] for c in checks) else 0)

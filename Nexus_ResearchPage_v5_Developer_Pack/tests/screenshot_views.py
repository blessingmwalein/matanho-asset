from pathlib import Path
from playwright.sync_api import sync_playwright
html=(Path(__file__).resolve().parents[1]/'web'/'standalone.html').read_text()
out=(Path(__file__).resolve().parents[1]/'screenshots');out.mkdir(exist_ok=True)
with sync_playwright() as p:
 br=p.chromium.launch(headless=True,**({'executable_path':'/usr/bin/chromium'} if Path('/usr/bin/chromium').exists() else {}),args=['--no-sandbox'])
 for width,height,label in [(1500,980,'desktop'),(390,844,'mobile')]:
  page=br.new_page(viewport={'width':width,'height':height},device_scale_factor=1)
  page.set_content(html,wait_until='load');page.wait_for_timeout(350)
  page.screenshot(path=str(out/f'{label}_full.png'),full_page=True)
  for v in ['cockpit','evidence','screener','portfolio','review']:
   page.locator('.nx5-subnav [data-nx5-view-target="'+v+'"]').click()
   page.wait_for_timeout(110)
   page.locator('.nx5-page[data-nx5-view="'+v+'"]').screenshot(path=str(out/f'{label}_{v}_panel.png'))
  page.close()
 br.close()

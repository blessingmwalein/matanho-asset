from playwright.sync_api import sync_playwright
from pathlib import Path
import time
base=(Path(__file__).resolve().parents[1]/'web'/'standalone.html').as_uri()
out=(Path(__file__).resolve().parents[1]/'screenshots');out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,**({'executable_path':'/usr/bin/chromium'} if Path('/usr/bin/chromium').exists() else {}),args=['--no-sandbox'])
 for width,height,label in [(1500,1000,'desktop'),(1024,1000,'tablet'),(390,844,'mobile')]:
  page=browser.new_page(viewport={'width':width,'height':height},device_scale_factor=1)
  errors=[]
  page.on('pageerror',lambda e:errors.append(str(e)))
  page.set_content((Path(__file__).resolve().parents[1]/'web'/'standalone.html').read_text(),wait_until='load',timeout=30000)
  page.wait_for_timeout(1100)
  print(label,'title',page.title(),'active',page.locator('#tab-intelligence').get_attribute('class'),'errors',errors)
  print('layout',page.evaluate('({w:document.documentElement.scrollWidth,v:window.innerWidth,h:document.documentElement.scrollHeight})'))
  if width>700:
   page.locator('[data-nx5-view-target="cockpit"]').first.click()
   page.screenshot(path=str(out/f'{label}_cockpit.png'),full_page=True)
  else:
   page.screenshot(path=str(out/f'{label}_cockpit.png'),full_page=True)
  for view in ['evidence','screener','portfolio','review']:
   # call inner nav directly, may be clipped offscreen on mobile
   btn=page.locator('.nx5-subnav [data-nx5-view-target="'+view+'"]')
   btn.click()
   page.wait_for_timeout(100)
   page.screenshot(path=str(out/f'{label}_{view}.png'),full_page=width<600)
   print(label,view,'visible',page.locator('.nx5-page[data-nx5-view="'+view+'"]').is_visible(),'errors',errors[-3:])
  page.close()
 browser.close()

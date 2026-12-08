from playwright.sync_api import sync_playwright
from pathlib import Path
html=(Path(__file__).resolve().parents[1]/'web'/'standalone.html').read_text()
with sync_playwright() as p:
 br=p.chromium.launch(headless=True,**({'executable_path':'/usr/bin/chromium'} if Path('/usr/bin/chromium').exists() else {}),args=['--no-sandbox'])
 for width in [320,360,390,430,480,600,680,768,940,1024,1200,1280,1440,1600,1920]:
  page=br.new_page(viewport={'width':width,'height':900})
  errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
  page.set_content(html,wait_until='load');page.wait_for_timeout(100)
  metrics=page.evaluate('''() => ({scroll:document.documentElement.scrollWidth, viewport:innerWidth, active:!!document.querySelector('#tab-intelligence.active')})''')
  print(width,metrics,errors)
  assert metrics['scroll']<=width+2, 'Horizontal overflow at '+str(width)
  assert metrics['active'] and not errors
  page.close()
 br.close()

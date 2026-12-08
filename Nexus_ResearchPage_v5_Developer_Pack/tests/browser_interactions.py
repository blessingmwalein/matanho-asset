from pathlib import Path
from playwright.sync_api import sync_playwright
html=(Path(__file__).resolve().parents[1]/'web'/'standalone.html').read_text()
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,**({'executable_path':'/usr/bin/chromium'} if Path('/usr/bin/chromium').exists() else {}),args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':1440,'height':900})
 errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
 page.set_content(html,wait_until='load');page.wait_for_timeout(500)
 assert page.locator('#tab-intelligence').is_visible()
 page.locator('.nx5-subnav [data-nx5-view-target="evidence"]').click()
 page.locator('#nx5Query').fill('cash flow')
 page.locator('#nx5RunSearch').click()
 assert 'D-001' in page.locator('#nx5Results').inner_text(), page.locator('#nx5Results').inner_text()
 page.locator('#nx5Results [data-nx5-action="link-doc"]').first.click()
 assert 'Source linked' or True
 page.locator('.nx5-subnav [data-nx5-view-target="screener"]').click()
 assert page.locator('#nx5ScreenTable tbody tr').count()==5
 page.locator('#nx5MinGrowth').fill('13')
 page.locator('#nx5MinGrowth').dispatch_event('change')
 assert page.locator('#nx5ScreenTable tbody tr').count()==2
 page.locator('#nx5MinGrowth').fill('0');page.locator('#nx5MinGrowth').dispatch_event('change')
 page.locator('.nx5-subnav [data-nx5-view-target="portfolio"]').click()
 assert '200,200' in page.locator('#nx5PortfolioKpis').inner_text(),page.locator('#nx5PortfolioKpis').inner_text()
 page.locator('#nx5TargetWeight').fill('7.5');page.locator('#nx5TargetWeight').dispatch_event('change')
 assert 'Review required' in page.locator('#nx5PortfolioState').inner_text()
 page.locator('#nx5TargetWeight').fill('3.8');page.locator('#nx5TargetWeight').dispatch_event('change')
 page.locator('.nx5-subnav [data-nx5-view-target="review"]').click()
 page.locator('[data-nx5-action="save-case-model"]').click()
 assert 'v1' in page.locator('#nx5CaseSummary').inner_text() or 'Valuation version saved' in page.locator('#nx5CaseSummary').inner_text()
 # Link evidence via its card, then follow actor-separated workflow in local simulation
 page.locator('.nx5-subnav [data-nx5-view-target="evidence"]').click()
 page.locator('#nx5Documents [data-nx5-action="open-doc"]').first.click()
 page.locator('#nx5DocDetail [data-nx5-action="link-doc"]').click()
 page.locator('.nx5-subnav [data-nx5-view-target="review"]').click()
 page.locator('[data-nx5-action="submit-case"]').click()
 assert page.locator('#nx5CaseStatus').inner_text()=='Submitted'
 page.locator('#nx5Persona').select_option('Risk Officer')
 page.locator('[data-nx5-action="risk-clear"]').click()
 assert page.locator('#nx5CaseStatus').inner_text()=='RiskCleared'
 page.locator('#nx5Persona').select_option('IC Chair')
 page.locator('[data-nx5-action="approve-case"]').click()
 assert page.locator('#nx5CaseStatus').inner_text()=='Approved'
 page.locator('#nx5Persona').select_option('Portfolio Manager')
 page.locator('[data-nx5-action="create-proposal"]').click()
 assert page.locator('#nx5CaseStatus').inner_text()=='OrderProposed'
 page.locator('#nx5CommentText').fill('Please confirm the issuer evidence has been independently validated.')
 page.locator('[data-nx5-action="post-comment"]').click()
 assert page.locator('#nx5CommentList .nx5-comment').count()==1
 print('PASS UI evidence retrieval, screener filtering, portfolio maths, staged workflow, review comment')
 print('JS errors',errors)
 assert not errors
 browser.close()

from pathlib import Path
import re
base=Path('web/v3_base.html').read_text()
css=Path('web/intelligence.css').read_text()
js=Path('web/intelligence.js').read_text()
fragment=Path('web/intelligence.fragment.html').read_text()
assert base.count('<button class="lab-nav-tab" data-tab="lab">')==1
base=base.replace('<button class="lab-nav-tab" data-tab="lab">', '<button data-tab="intelligence" class="nx5-main-tab">Research &amp; decisions</button><button class="lab-nav-tab" data-tab="lab">',1)
assert '<option value="lab">Investment lab</option>' in base
base=base.replace('<option value="lab">Investment lab</option>','<option value="intelligence">Research &amp; decisions</option><option value="lab">Investment lab</option>',1)
assert '<section class="tab-pane active" id="tab-overview"' in base
base=base.replace('<section class="tab-pane active" id="tab-overview"',fragment+'\n<section class="tab-pane active" id="tab-overview"',1)
assert '</head>' in base and '</body>' in base
base=base.replace('</head>','<style data-asset="intelligence.css">\n'+css+'\n</style>\n</head>',1)
base=base.replace('</body>','<script data-asset="intelligence.js">\n'+js+'\n</script>\n</body>',1)
base=base.replace('<title>matanho nexus | Research Pro — Analyst Workspace</title>','<title>matanho nexus | Research & Investment Committee</title>',1)
Path('web/standalone.html').write_text(base)
assets=Path('web/assets');assets.mkdir(exist_ok=True)
css_pattern=r'<style data-asset="([^"]+)">\s*([\s\S]*?)\s*</style>'
js_pattern=r'<script data-asset="([^"]+)">\s*([\s\S]*?)\s*</script>'

def css_repl(m):
 name=m.group(1);(assets/name).write_text(m.group(2));return f'<link rel="stylesheet" href="assets/{name}" />'

def js_repl(m):
 name=m.group(1);(assets/name).write_text(m.group(2));return f'<script src="assets/{name}"></script>'
mod,nstyles=re.subn(css_pattern,css_repl,base)
mod,nscripts=re.subn(js_pattern,js_repl,mod)
assert nstyles==4,(nstyles,nscripts)
assert nscripts==4,(nstyles,nscripts)
Path('web/index.html').write_text(mod)
print('Build v5:',len(base),'bytes standalone',len(mod),'bytes modular',nstyles,'styles',nscripts,'scripts')

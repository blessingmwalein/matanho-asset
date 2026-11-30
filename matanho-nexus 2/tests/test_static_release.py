from pathlib import Path
import re
ROOT=Path(__file__).resolve().parents[1]

def test_frontend_entrypoints_and_references_exist():
    for page in ['index.html','public-onboarding.html','investor-portal.html','counterparty-portal.html']:
        p=ROOT/'frontend'/page
        assert p.exists() and p.stat().st_size>500
        text=p.read_text(errors='ignore')
        for ref in re.findall(r'(?:src|href)="([^"]+)"',text):
            if ref.startswith(('http:','https:','data:','#','/api/')): continue
            assert (p.parent/ref).exists(), f'{page}: missing {ref}'

def test_index_is_not_blank_shell():
    text=(ROOT/'frontend'/'index.html').read_text(errors='ignore')
    assert 'app.js' in text and 'styles.css' in text and 'Matanho Nexus' in text
    assert len(text)>2000


def test_root_index_is_not_blank_and_assets_exist():
    p=ROOT/'index.html'
    text=p.read_text(errors='ignore')
    assert p.exists() and len(text)>2000
    assert 'frontend/styles.css' in text and 'frontend/app.js' in text
    for ref in re.findall(r'(?:src|href)="([^"]+)"',text):
        if ref.startswith(('http:','https:','data:','#','/api/')): continue
        assert (ROOT/ref).exists(), f'root index: missing {ref}'

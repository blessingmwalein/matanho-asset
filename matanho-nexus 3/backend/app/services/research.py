from __future__ import annotations
import hashlib, ipaddress, re, socket
from datetime import datetime, timezone
from urllib.parse import quote_plus, urlparse, urljoin
import httpx
from bs4 import BeautifulSoup
from sqlalchemy.orm import Session
from sqlalchemy import select
from ..config import settings
from ..models import Instrument, ResearchDocument

BASE_SOURCES={
 'African Financials': {'ZSE':'https://africanfinancials.com/zimbabwe-listed-company-documents/','VFEX':'https://africanfinancials.com/vfex-listed-company-documents/'},
 'African Markets': {'ZSE':'https://www.african-markets.com/en/stock-markets/zse/listed-companies','VFEX':'https://www.african-markets.com/en/stock-markets/zse'},
}

class ResearchFetchError(Exception): pass

def _public_url(url: str, allow_host: str|None=None) -> str:
    u=urlparse(url)
    if u.scheme not in {'https','http'} or not u.hostname or u.username or u.password: raise ResearchFetchError('Unsafe source URL')
    if allow_host and u.hostname.lower()!=allow_host.lower() and not u.hostname.lower().endswith('.'+allow_host.lower()): raise ResearchFetchError('Source host mismatch')
    try:
        infos=socket.getaddrinfo(u.hostname,443 if u.scheme=='https' else 80,proto=socket.IPPROTO_TCP)
        for x in infos:
            ip=ipaddress.ip_address(x[4][0]);
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved: raise ResearchFetchError('Private/internal network target blocked')
    except socket.gaierror as e: raise ResearchFetchError('Source DNS resolution failed') from e
    return url

def _get(url: str) -> str:
    headers={'User-Agent':settings.research_user_agent,'Accept':'text/html,application/xhtml+xml'}
    with httpx.Client(timeout=settings.research_timeout,follow_redirects=False,headers=headers,trust_env=False) as c:
        for _ in range(6):
            _public_url(url)
            with c.stream('GET',url) as response:
                if response.is_redirect:
                    location=response.headers.get('location')
                    if not location:raise ResearchFetchError('Redirect without destination')
                    url=urljoin(url,location);continue
                response.raise_for_status()
                chunks=[];size=0
                for chunk in response.iter_bytes():
                    size+=len(chunk)
                    if size>5_000_000:raise ResearchFetchError('Source exceeds 5 MB limit')
                    chunks.append(chunk)
                return b''.join(chunks).decode(response.encoding or 'utf-8',errors='replace')
        raise ResearchFetchError('Source redirect limit exceeded')

def _clean(text: str) -> str:
    return re.sub(r'\s+',' ',text or '').strip()

def _extract_date(text: str) -> str:
    patterns=[r'\b(20\d{2}-\d{2}-\d{2})\b',r'\b(\w{3,9}\s+\d{1,2},\s+20\d{2})\b',r'\b(\d{1,2}\s+\w{3,9}\s+20\d{2})\b']
    for p in patterns:
        m=re.search(p,text); 
        if m:return m.group(1)
    return ''

def _doc_type(text: str, href: str='') -> str:
    t=(text+' '+href).lower()
    for needle,label in [('annual report','Annual Report'),('interim','Interim Report'),('circular','Circular'),('presentation','Presentation'),('prospectus','Prospectus'),('results','Results'),('dividend','Dividend'),('cautionary','Cautionary')]:
        if needle in t:return label
    if href.lower().endswith('.pdf'):return 'PDF'
    return 'News'

def _candidate(doc_url: str,title: str,source: str,context: str='') -> dict:
    return {'source':source,'source_url':doc_url,'title':_clean(title)[:300],'published_date':_extract_date(context+' '+title),'document_type':_doc_type(title,doc_url),'summary':_clean(context)[:500]}

def _matches(inst: Instrument,text: str) -> bool:
    hay=text.lower(); sym=inst.symbol.lower(); name=inst.name.lower()
    tokens=[sym,inst.ticker.lower(),name]
    if any(x and x in hay for x in tokens): return True
    words=[w for w in re.split(r'\W+',name) if len(w)>4]
    return len(words)>=2 and sum(w in hay for w in words[:4])>=2

def fetch_african_financials(inst: Instrument) -> list[dict]:
    url=BASE_SOURCES['African Financials'][inst.exchange]
    soup=BeautifulSoup(_get(url),'html.parser'); out=[]
    for a in soup.find_all('a',href=True):
        title=_clean(a.get_text(' ',strip=True)); parent=_clean(a.parent.get_text(' ',strip=True) if a.parent else '')
        if title and _matches(inst,title+' '+parent):
            href=urljoin(url,a['href'])
            if href.startswith('http'):out.append(_candidate(href,title,'African Financials',parent))
    return _dedupe(out)[:24]

def fetch_african_markets(inst: Instrument) -> list[dict]:
    url=BASE_SOURCES['African Markets'][inst.exchange]
    soup=BeautifulSoup(_get(url),'html.parser'); out=[]
    # capture links/news related to issuer; the page also carries market/listing context.
    for a in soup.find_all('a',href=True):
        title=_clean(a.get_text(' ',strip=True)); context=_clean(a.parent.get_text(' ',strip=True) if a.parent else '')
        if title and _matches(inst,title+' '+context):
            href=urljoin(url,a['href']); out.append(_candidate(href,title,'African Markets',context))
    # Public research pages are deliberately not promoted into the authoritative order price field.
    # Production pricing must arrive through an entitled exchange/broker market-data integration.
    return _dedupe(out)[:20]

def fetch_fingaz(inst: Instrument) -> list[dict]:
    url='https://fingaz.co.zw/?s='+quote_plus(inst.name)
    soup=BeautifulSoup(_get(url),'html.parser'); out=[]
    for a in soup.find_all('a',href=True):
        title=_clean(a.get_text(' ',strip=True)); href=urljoin(url,a['href'])
        if title and _matches(inst,title):
            context=_clean(a.parent.get_text(' ',strip=True) if a.parent else '')
            out.append(_candidate(href,title,'Financial Gazette Zimbabwe',context))
    return _dedupe(out)[:15]

def fetch_company_ir(inst: Instrument) -> list[dict]:
    if not inst.ir_url:return []
    _public_url(inst.ir_url)
    soup=BeautifulSoup(_get(inst.ir_url),'html.parser'); out=[]
    base=inst.ir_url
    for a in soup.find_all('a',href=True):
        title=_clean(a.get_text(' ',strip=True)); href=urljoin(base,a['href'])
        lower=(title+' '+href).lower()
        if href.startswith('http') and (href.lower().endswith('.pdf') or any(k in lower for k in ['annual','interim','results','investor','circular','presentation','financial'])):
            out.append(_candidate(href,title or href.rsplit('/',1)[-1],'Company Investor Relations',_clean(a.parent.get_text(' ',strip=True) if a.parent else '')))
    return _dedupe(out)[:24]

def _dedupe(items: list[dict]) -> list[dict]:
    seen=set();out=[]
    for x in items:
        u=x['source_url'].split('#')[0]
        if u in seen:continue
        seen.add(u);out.append(x)
    return out


def discover_african_financials_universe(exchange: str) -> list[dict]:
    """Discover visible ZSE/VFEX issuer symbols from African Financials.

    This supplements the controlled instrument master; it does not supply authoritative trading prices.
    """
    if exchange not in {'ZSE','VFEX'}:
        raise ResearchFetchError('Unsupported exchange')
    url=BASE_SOURCES['African Financials'][exchange]
    soup=BeautifulSoup(_get(url),'html.parser')
    suffix='zw' if exchange=='ZSE' else 'vx'
    pat=re.compile(r'(?P<name>[A-Za-z0-9&.,’\' /-]{3,180}?)\s*\((?P<symbol>[A-Z0-9]+)\.'+suffix+r'\)',re.I)
    found={}
    for text in soup.stripped_strings:
        for m in pat.finditer(_clean(text)):
            symbol=m.group('symbol').upper();name=_clean(m.group('name')).strip(' -–—:')
            # Headings can contain a document suffix after the company name; keep a clean issuer label.
            for marker in [' Annual Report',' Interim Report',' Circular',' Results',' Presentation',' Q1',' Q2',' Q3',' Q4',' HY20',' FY20']:
                if marker in name:name=name.split(marker,1)[0]
            if symbol and name and len(name)>2:found[symbol]={'symbol':symbol,'name':name,'exchange':exchange}
    return list(found.values())

def sync_instrument_universe(db: Session) -> dict:
    created=[];updated=[];errors=[]
    for exchange in ('ZSE','VFEX'):
        try:
            rows=discover_african_financials_universe(exchange)
            for row in rows:
                ticker=f"{row['symbol']}.{'ZW' if exchange=='ZSE' else 'VX'}"
                inst=db.scalar(select(Instrument).where(Instrument.ticker==ticker))
                if not inst:
                    inst=Instrument(ticker=ticker,symbol=row['symbol'],name=row['name'],exchange=exchange,currency='ZWG' if exchange=='ZSE' else 'USD',sector='Listed Security',status='Active',source_name='Instrument master · African Financials discovery',price_date='No authoritative price loaded')
                    db.add(inst);db.flush();created.append(ticker)
                elif row['name'] and inst.name!=row['name']:
                    # Do not overwrite richer manually governed names with obvious document labels.
                    if len(row['name'])>=5 and 'Report' not in row['name']:
                        inst.name=row['name'];updated.append(ticker)
        except Exception as e:
            errors.append({'exchange':exchange,'error':str(e)[:180]})
    db.commit()
    return {'created':created,'updated':updated,'errors':errors,'discovered':len(created)+len(updated)}

def refresh_instrument_research(db: Session, inst: Instrument) -> dict:
    results=[];errors=[]
    for label,fn in [('African Financials',fetch_african_financials),('African Markets',fetch_african_markets),('Financial Gazette Zimbabwe',fetch_fingaz),('Company Investor Relations',fetch_company_ir)]:
        try: results.extend(fn(inst))
        except Exception as e: errors.append({'source':label,'error':str(e)[:180]})
    saved=0
    for item in _dedupe(results):
        existing=db.scalar(select(ResearchDocument).where(ResearchDocument.instrument_id==inst.id,ResearchDocument.source_url==item['source_url']))
        h=hashlib.sha256((item['title']+'|'+item['source_url']+'|'+item.get('summary','')).encode()).hexdigest()
        if existing:
            existing.title=item['title'];existing.published_date=item.get('published_date','');existing.document_type=item['document_type'];existing.summary=item.get('summary','');existing.fetched_at=datetime.now(timezone.utc);existing.content_hash=h
        else:
            db.add(ResearchDocument(instrument_id=inst.id,content_hash=h,**item));saved+=1
    db.commit()
    return {'found':len(results),'new':saved,'errors':errors,'price':inst.last_price,'price_date':inst.price_date,'price_source':inst.source_name}

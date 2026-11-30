"""Bounded CSV/XLSX reference-security onboarding; no price import."""
import csv,io,zipfile
REQUIRED={'ticker','symbol','name','exchange','currency'}
def parse_security_import(raw,filename):
    if len(raw)>2_000_000:raise ValueError('Maximum file size is 2 MB')
    if filename.lower().endswith('.csv'):
        reader=csv.DictReader(io.StringIO(raw.decode('utf-8-sig')))
        headers=reader.fieldnames or [];rows=list(reader)
    elif filename.lower().endswith('.xlsx'):
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            if sum(i.file_size for i in z.infolist())>20_000_000:raise ValueError('Workbook expanded size exceeds 20 MB')
        from openpyxl import load_workbook
        book=load_workbook(io.BytesIO(raw),read_only=True,data_only=False)
        sheet=book.active;iterator=sheet.iter_rows(values_only=True)
        headers=list(next(iterator,[]));rows=[]
        for values in iterator:
            if len(rows)>=5000:raise ValueError('Maximum 5000 rows')
            if any(v is not None for v in values):rows.append(dict(zip(headers,values)))
        book.close()
    else:raise ValueError('Use CSV or XLSX')
    if not REQUIRED.issubset(headers):raise ValueError('Required columns: '+', '.join(sorted(REQUIRED)))
    if len(headers)!=len(set(headers)):raise ValueError('Duplicate column headings')
    if not rows or len(rows)>5000:raise ValueError('Supply 1–5000 rows')
    clean=[];seen=set()
    for n,row in enumerate(rows,2):
        item={k:str(row.get(k) or '').strip() for k in REQUIRED}
        if any(not v or v.startswith(('=','+','@')) for v in item.values()):raise ValueError(f'Row {n}: required text missing or formula found')
        for k in ['ticker','symbol','exchange','currency']:item[k]=item[k].upper()
        if item['exchange'] not in {'ZSE','VFEX'} or item['currency'] not in {'USD','ZWG'}:raise ValueError(f'Row {n}: unsupported exchange/currency')
        if item['ticker'] in seen:raise ValueError(f'Row {n}: duplicate ticker')
        if any(len(v)>120 for v in item.values()):raise ValueError(f'Row {n}: field exceeds 120 characters')
        seen.add(item['ticker']);clean.append(item)
    return clean

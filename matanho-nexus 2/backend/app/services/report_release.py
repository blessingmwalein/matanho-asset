from .financial_controls import number, money
MANAGERS={'Portfolio Manager','Investment Director','Fund Manager'}
def fee_error(data):
    rows=data.get('management_expenses',[])
    if not isinstance(rows,list):return 'Management fee line is required'
    fees=[x for x in rows if isinstance(x,dict) and x.get('type','').strip().lower()=='management fee']
    if len(fees)!=1:return 'Exactly one explicit Management fee line is required'
    try:
        amount=number(fees[0]['amount'])
        if amount<0 or amount!=money(amount):return 'Management fee must be non-negative and stated to cents'
    except (ValueError,KeyError):return 'Management fee amount is invalid'
    if not fees[0].get('evidence'):return 'Management fee evidence is required, including zero-fee periods'
    return None

def release_error(roles,status,verified,note):
    if not MANAGERS.intersection(roles):return 'Only a fund manager or investment director may release a report'
    if status!='Approved':return 'Only an approved, unreleased report may be released'
    if verified is not True or len(note.strip())<10:return 'Verify the report and record a review note before release'
    return None

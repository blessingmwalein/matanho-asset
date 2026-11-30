"""Shared completeness rules for extended form submissions; legacy bodies remain accepted."""
import json,re
from pathlib import Path
from datetime import date,datetime
from decimal import Decimal,InvalidOperation
SCHEMAS=json.loads(Path(__file__).with_name('form_schemas.json').read_text())
def validate_details(kind,details):
 if not details:return  # Existing integrations remain backwards compatible.
 if not isinstance(details,dict):raise ValueError('Form details must be an object')
 fields={x['key']:x for x in SCHEMAS[kind]['fields']}
 if set(details)-set(fields):raise ValueError('Unexpected form fields: '+', '.join(sorted(set(details)-set(fields))))
 for key,f in fields.items():
  value=details.get(key,'')
  if not isinstance(value,str):raise ValueError(f['label']+': send text or decimal string')
  value=value.strip()
  if f['required'] and not value:raise ValueError(f['label']+' is required')
  if len(value)>(2000 if f['type']=='textarea' else 250):raise ValueError(f['label']+' is too long')
  if not value:continue
  if f['type']=='date':date.fromisoformat(value)
  if f['type']=='datetime-local':datetime.fromisoformat(value)
  if f['type']=='email' and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',value):raise ValueError('Invalid email address')
  if f['type']=='select' and value not in f['options']:raise ValueError('Invalid option for '+f['label'])
  if f['type']=='number':
   try:n=Decimal(value)
   except InvalidOperation:raise ValueError('Invalid number for '+f['label'])
   if not n.is_finite() or n<0:raise ValueError('Non-negative finite number required for '+f['label'])
   if key.endswith('_pct') and n>100:raise ValueError('Percentage cannot exceed 100')
   if key in ['notice_days','timeout_seconds','retry_limit','retention_days'] and n!=n.to_integral_value():raise ValueError('Whole number required for '+f['label'])
 for earlier,later,strict in [('start_date','maturity_date',True),('agreement_date','start_date',False),('trade_date','settlement_date',False),('effective_date','reversal_date',True)]:
  if details.get(earlier) and details.get(later) and (details[later]<=details[earlier] if strict else details[later]<details[earlier]):raise ValueError(later.replace('_',' ')+' must follow '+earlier.replace('_',' '))
 if details.get('rate_basis')=='Floating' and not details.get('benchmark','').strip():raise ValueError('Floating-rate benchmark required')

"""Deterministic financial controls. No network or database dependencies."""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from datetime import date


def number(value):
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError('A valid decimal number is required')
    if not result.is_finite():
        raise ValueError('Non-finite amounts are prohibited')
    return result


def money(value):
    return number(value).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)


def balanced_lines(lines, fx_rate=1):
    if len(lines) < 2:
        raise ValueError('At least two journal lines are required')
    rate = number(fx_rate)
    if rate <= 0:
        raise ValueError('FX rate must be positive')
    debit = credit = fdebit = fcredit = Decimal('0')
    seen = set()
    for line in lines:
        account = str(line['account_code']).strip()
        side = line['side']
        amount = number(line['amount'])
        if not account or side not in {'DEBIT', 'CREDIT'} or amount <= 0:
            raise ValueError('Account, debit/credit side and positive amount required')
        if amount != money(amount):
            raise ValueError('Ledger amounts must have at most two decimal places')
        if (account, side) in seen:
            raise ValueError('Combine repeated account/side lines before submission')
        seen.add((account, side))
        functional = money(amount * rate)
        if side == 'DEBIT':
            debit += amount; fdebit += functional
        else:
            credit += amount; fcredit += functional
    if debit != credit:
        raise ValueError('Debit and credit totals must balance exactly')
    if fdebit != fcredit:
        raise ValueError('Functional-currency rounding is unbalanced; revise or add an explicit rounding entry')
    return {'debit': str(debit), 'credit': str(credit), 'functional_debit': str(fdebit), 'functional_credit': str(fcredit)}


def validate_trade(payload):
    required = ('execution_ref','ticker','side','currency','quantity','price','trade_date','settlement_date','gross_amount','fees')
    if any(payload.get(k) in (None, '') for k in required):
        raise ValueError('Trade evidence requires: '+', '.join(required))
    if str(payload['side']).upper() not in {'BUY','SELL'}:
        raise ValueError('Trade side must be BUY or SELL')
    if len(str(payload['currency'])) != 3:
        raise ValueError('Three-letter currency required')
    q, p, fees = (number(payload[k]) for k in ('quantity','price','fees'))
    if q<=0 or p<=0 or fees<0:
        raise ValueError('Positive quantity/price and non-negative fees required')
    if money(q*p)!=money(payload['gross_amount']):
        raise ValueError('Gross amount must equal quantity multiplied by price, rounded to cents')
    if date.fromisoformat(payload['settlement_date']) < date.fromisoformat(payload['trade_date']):
        raise ValueError('Settlement cannot precede trade date')
    return payload


def compare_trade(internal, external):
    differences={}
    for k in ('execution_ref','ticker','side','currency','trade_date','settlement_date'):
        a=str(internal.get(k,'')).strip().upper(); b=str(external.get(k,'')).strip().upper()
        if not a or not b or a!=b: differences[k]={'internal':a,'external':b}
    for k in ('quantity','price','gross_amount','fees'):
        try:
            a=number(internal[k]);b=number(external[k])
            same=(money(a)==money(b)) if k in {'gross_amount','fees'} else a==b
        except (ValueError,KeyError): same=False
        if not same: differences[k]={'internal':str(internal.get(k,'')),'external':str(external.get(k,''))}
    return (10-len(differences))/10,differences

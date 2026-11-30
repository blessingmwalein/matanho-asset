import unittest
from copy import deepcopy
from backend.app.services.financial_controls import money, number, balanced_lines, validate_trade, compare_trade
from backend.app.services.templates import validate_template

class FinancialControls(unittest.TestCase):
    def setUp(self):
        self.trade=dict(execution_ref='EXEC-001',ticker='DLTA.ZW',side='BUY',currency='ZWG',quantity='100',price='2.50',gross_amount='250.00',fees='2.00',trade_date='2026-11-11',settlement_date='2026-11-13')
        self.lines=[dict(account_code='CASH',side='DEBIT',amount='0.30'),dict(account_code='CAPITAL',side='CREDIT',amount='0.30')]
    def test_decimal_sum(self):self.assertEqual(number('0.1')+number('0.2'),number('0.3'))
    def test_half_up(self):self.assertEqual(str(money('1.005')),'1.01')
    def test_balanced(self):self.assertEqual(balanced_lines(self.lines)['debit'],'0.30')
    def test_unbalanced(self):
        self.lines[1]['amount']='0.29'
        with self.assertRaises(ValueError):balanced_lines(self.lines)
    def test_subcent_rejected(self):
        self.lines[0]['amount']='0.301'
        with self.assertRaises(ValueError):balanced_lines(self.lines)
    def test_duplicate_lines(self):
        with self.assertRaises(ValueError):balanced_lines(self.lines+self.lines)
    def test_fx_rounding_break(self):
        lines=[dict(account_code='A',side='DEBIT',amount='.01'),dict(account_code='B',side='DEBIT',amount='.01'),dict(account_code='C',side='CREDIT',amount='.02')]
        with self.assertRaises(ValueError):balanced_lines(lines,'0.5')
    def test_bad_side(self):
        self.lines[0]['side']='DR'
        with self.assertRaises(ValueError):balanced_lines(self.lines)
    def test_nonfinite(self):
        for x in ('NaN','Infinity','-Infinity'):
            with self.subTest(x=x):
                with self.assertRaises(ValueError):number(x)
    def test_negative_fx(self):
        with self.assertRaises(ValueError):balanced_lines(self.lines,-1)
    def test_trade_valid(self):self.assertEqual(validate_trade(self.trade),self.trade)
    def test_trade_gross(self):
        self.trade['gross_amount']='249.99'
        with self.assertRaises(ValueError):validate_trade(self.trade)
    def test_trade_missing_currency(self):
        del self.trade['currency']
        with self.assertRaises(ValueError):validate_trade(self.trade)
    def test_negative_fee(self):
        self.trade['fees']='-1'
        with self.assertRaises(ValueError):validate_trade(self.trade)
    def test_settlement_before_trade(self):
        self.trade['settlement_date']='2026-11-10'
        with self.assertRaises(ValueError):validate_trade(self.trade)
    def test_exact_match(self):self.assertEqual(compare_trade(self.trade,self.trade),(1.0,{}))
    def test_currency_break(self):
        other={**self.trade,'currency':'USD'}
        self.assertIn('currency',compare_trade(self.trade,other)[1])
    def test_reference_break(self):self.assertIn('execution_ref',compare_trade(self.trade,{**self.trade,'execution_ref':'EXEC-002'})[1])
    def test_small_fee_break(self):self.assertIn('fees',compare_trade(self.trade,{**self.trade,'fees':'2.01'})[1])
    def test_quantity_break(self):self.assertIn('quantity',compare_trade(self.trade,{**self.trade,'quantity':'100.00001'})[1])
    def test_missing_fee_not_zero(self):
        other=deepcopy(self.trade);del other['fees']
        self.assertIn('fees',compare_trade({**self.trade,'fees':0},other)[1])
    def test_report_placeholder_blocked(self):
        result=validate_template('client-portfolio-report',{'period_start':'2026-10-01','period_end':'2026-12-31','portfolio_composition':[{'value':100}],'cash_balance':10,'aggregate_value':111})
        self.assertFalse(result['valid']);self.assertTrue(any('reconcile' in x for x in result['missing']))
    def test_report_verified_complete(self):
        data=dict(client_name='Client',account_number='A001',period_start='2026-10-01',period_end='2026-12-31',portfolio_composition=[{'value':100}],cash_balance=10,aggregate_value=110,transactions=[{'type':'No activity','evidence':'Statement 1'}],beneficial_interests=[{'amount':0}],management_expenses=[{'type':'Management fee','amount':0,'evidence':'Approved zero fee'}],source_evidence_ref='DOC-001',source_verified=True)
        self.assertTrue(validate_template('client-portfolio-report',data)['valid'])
    def test_report_long_period(self):
        result=validate_template('client-portfolio-report',{'period_start':'2026-01-01','period_end':'2026-12-31'})
        self.assertTrue(any('three calendar' in x for x in result['missing']))
if __name__=='__main__':unittest.main(verbosity=2)

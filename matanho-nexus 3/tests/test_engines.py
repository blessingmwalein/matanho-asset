"""Known-answer and rejection cases; not independent model validation."""
import sys,unittest,math
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from app.services.engines import accounting as a,risk as r,construction as c,reconciliation as rec,research as research,performance as perf
class Accounting(unittest.TestCase):
 def test_fifo_partial_conserves(self):
  x=a.fifo({'lots':[{'id':'a','date':'2026-01-01','quantity':100,'cost':1000},{'id':'b','date':'2026-02-01','quantity':100,'cost':1200}],'sale_date':'2026-03-01','quantity':150,'price':15,'fees':10})
  self.assertEqual(x['released_cost'],'1600.00');self.assertEqual(x['realised_pnl'],'640.00');self.assertEqual(x['remaining_lots'][0]['cost'],'600.00')
 def test_fifo_short_block(self):
  with self.assertRaises(ValueError):a.fifo({'lots':[],'sale_date':'2026-01-01','quantity':1,'price':10})
 def test_fifo_future_block(self):
  with self.assertRaises(ValueError):a.fifo({'lots':[{'id':'a','date':'2027-01-01','quantity':10,'cost':20}],'sale_date':'2026-01-01','quantity':1,'price':10})
 def test_act365_leap(self):self.assertEqual(a.accrual({'start':'2024-02-28','end':'2024-03-01','principal':36500,'annual_rate':.1})['amount'],'20.00')
 def test_effective_interest(self):
  x=a.amortisation({'carrying_value':1000,'effective_period_rate':.1,'cash_flows':[100,1100]});self.assertEqual(x['terminal_residual'],'0.00')
 def test_over_redemption(self):
  with self.assertRaises(ValueError):a.amortisation({'carrying_value':100,'effective_period_rate':0,'cash_flows':[101]})
 def test_fx_signs(self):
  p={'foreign_balance':100,'book_functional_value':100,'closing_rate':1.2,'account_type':'ASSET'};self.assertEqual(a.fx_revaluation(p)['fx_gain_loss'],'20.00');p['account_type']='LIABILITY';self.assertEqual(a.fx_revaluation(p)['fx_gain_loss'],'-20.00')
 def test_split(self):
  x=a.corporate_action({'quantity':100,'cost':1000,'type':'SPLIT','new_per_old':2});self.assertEqual(x['new_quantity'],'200');self.assertEqual(x['total_cost'],'1000.00')
 def test_dividend(self):
  x=a.corporate_action({'quantity':100,'cost':1000,'type':'CASH_DIVIDEND','per_share':.5,'withholding_rate':.1});self.assertEqual(x['receivable'],'45.00')
 def test_attribution(self):
  x=a.attribution({'segments':[{'name':'A','portfolio_weight':.6,'benchmark_weight':.5,'portfolio_return':.1,'benchmark_return':.08},{'name':'B','portfolio_weight':.4,'benchmark_weight':.5,'portfolio_return':.03,'benchmark_return':.04}]});self.assertAlmostEqual(x['active_return'],.012);self.assertAlmostEqual(x['residual'],0)
 def test_nonfinite(self):
  with self.assertRaises(ValueError):a.accrual({'start':'2024-01-01','end':'2024-02-01','principal':'NaN','annual_rate':.1})
class Risk(unittest.TestCase):
 def test_historical_exact_tail(self):
  x=r.var({'returns':[-i/1000 for i in range(1,21)],'nav':1000,'confidence':.9});self.assertAlmostEqual(x['var'],18);self.assertAlmostEqual(x['expected_shortfall'],19.5)
 def test_parametric_constant(self):self.assertEqual(r.var({'returns':[0]*20,'nav':100,'method':'parametric'})['var'],0)
 def test_simulation_reproducible(self):
  p={'returns':[.01,-.02]*20,'nav':1000,'method':'monte_carlo','seed':123};self.assertEqual(r.var(p),r.var(p))
 def test_factor_contributions(self):
  x=r.factor({'weights':[.5,.5],'loadings':[[1],[1]],'factor_covariance':[[.04]],'specific_variances':[.01,.01]});self.assertAlmostEqual(x['variance'],.045);self.assertAlmostEqual(sum(x['variance_contributions']),x['variance'])
 def test_bad_covariance(self):
  with self.assertRaises(ValueError):r.covariance([[1,2],[2,1]],2)
 def test_zero_coupon(self):
  x=r.bond({'times':[2],'cash_flows':[100],'yield':.1,'frequency':1});self.assertAlmostEqual(x['dirty_price'],100/1.1**2);self.assertAlmostEqual(x['modified_duration'],2/1.1)
 def test_bond_dv01_finite_difference(self):
  p={'times':[1,2],'cash_flows':[5,105],'yield':.05,'frequency':1};x=r.bond(p);up=r.bond({**p,'yield':.050001});down=r.bond({**p,'yield':.049999});self.assertAlmostEqual(x['dv01'],(down['dirty_price']-up['dirty_price'])/2e-6*1e-4,places=8)
 def test_option_known_price_parity(self):
  p={'spot':100,'strike':100,'years':1,'volatility':.2,'rate':.05,'type':'CALL'};call=r.greeks(p);put=r.greeks({**p,'type':'PUT'});self.assertAlmostEqual(call['price'],10.45058357,places=7);self.assertAlmostEqual(call['price']-put['price'],100-100*math.exp(-.05))
 def test_liquidity_zero_volume(self):self.assertTrue(r.liquidity({'positions':[{'asset':'A','quantity':10,'average_daily_volume':0,'participation':.1}]})['positions'][0]['blocked'])
 def test_backtest_zero_exceptions(self):
  x=r.backtest({'dates':['2026-01-01','2026-01-02'],'losses':[0,1],'var_forecasts':[1,1],'confidence':.95});self.assertEqual(x['exceptions'],0);self.assertTrue(math.isfinite(x['kupiec_lr']))
 def test_backtest_all_exceptions(self):self.assertEqual(r.backtest({'dates':['2026-01-01'],'losses':[2],'var_forecasts':[1],'confidence':.95})['exceptions'],1)
class Construction(unittest.TestCase):
 def p(self):return {'asset_keys':['A','B'],'expected_returns':[.1,.1],'covariance':[[.04,0],[0,.04]],'current_weights':[.5,.5],'lower_bounds':[0,0],'upper_bounds':[1,1],'max_turnover':1}
 def test_equal_solution(self):self.assertAlmostEqual(c.optimise(self.p())['weights'][0],.5,places=6)
 def test_group_constraint(self):
  p=self.p();p['expected_returns']=[.3,.01];p['groups']=[{'assets':['A'],'minimum':0,'maximum':.6}];self.assertLessEqual(c.optimise(p)['weights'][0],.6000001)
 def test_infeasible(self):
  p=self.p();p['groups']=[{'assets':['A'],'minimum':.9,'maximum':1}];p['max_turnover']=.1
  with self.assertRaises(ValueError):c.optimise(p)
 def test_risk_budget(self):
  p=self.p();p['objective']='risk_budget';p['risk_budgets']=[.8,.2];x=c.optimise(p);self.assertAlmostEqual(x['risk_contributions'][0],.8,places=4)
 def test_cost_suppresses_trading(self):
  p=self.p();p['expected_returns']=[.11,.1];p['cost_rates']=[.1,.1];self.assertAlmostEqual(c.optimise(p)['weights'][0],.5,places=5)
 def test_rebalance_lots(self):
  x=c.rebalance({'nav':1000,'cash':500,'currency':'USD','assets':[{'asset':'A','price':10,'quantity':50,'lot_size':10,'target_weight':.8,'fee_rate':.01,'currency':'USD'}]});self.assertEqual(x['orders'][0]['quantity'],'30');self.assertEqual(x['cash_after_settlement'],'197.00')
 def test_unfunded_orders_block(self):
  with self.assertRaises(ValueError):c.rebalance({'nav':1000,'cash':1000,'currency':'USD','assets':[{'asset':'A','price':10,'quantity':0,'lot_size':1,'target_weight':1,'fee_rate':.01,'currency':'USD'}]})
class Reconciliation(unittest.TestCase):
 def p(self):return {'type':'CASH','internal_source':'ledger','external_source':'bank','internal':[{'id':'a','account':'X','currency':'USD','asof':'2026-01-01','amount':'100'}],'external':[{'id':'b','account':'X','currency':'USD','asof':'2026-01-01','amount':'100'}]}
 def test_exact(self):self.assertTrue(rec.reconcile(self.p())['eligible_for_review'])
 def test_break(self):
  p=self.p();p['external'][0]['amount']='101';self.assertEqual(rec.reconcile(p)['break_count'],1)
 def test_duplicate_ambiguous(self):
  p=self.p();p['external'].append({**p['external'][0],'id':'c'});self.assertEqual(rec.reconcile(p)['results'][0]['status'],'Ambiguous')
 def test_currency_never_net(self):
  p=self.p();p['external'][0]['currency']='ZWG';self.assertEqual(rec.reconcile(p)['break_count'],2)
 def test_empty_block(self):
  p=self.p();p['internal']=[]
  with self.assertRaises(ValueError):rec.reconcile(p)
 def test_tolerance_policy(self):
  p=self.p();p['amount_tolerance']=1
  with self.assertRaises(ValueError):rec.reconcile(p)
class Research(unittest.TestCase):
 def p(self):return {'issuer_id':'ID1','source_issuer_id':'ID1','published_at':'2026-01-01T00:00:00Z','known_at':'2026-01-02T00:00:00Z','content_hash':'a'*64,'facts':[{'metric':'assets','period_end':'2025-12-31','currency':'USD','unit':'thousands','value':10,'source_page':'12'}]}
 def test_units(self):self.assertEqual(research.normalise(self.p())['facts'][0]['value'],'10000')
 def test_issuer_reject(self):
  p=self.p();p['source_issuer_id']='ID2'
  with self.assertRaises(ValueError):research.normalise(p)
 def test_pit_no_lookahead(self):
  f=research.normalise(self.p())['facts'][0];f.update(status='Approved',approved_at='2026-01-03T00:00:00Z');p={'issuer_id':'ID1','asof':'2026-01-02T12:00:00Z','facts':[f]};self.assertEqual(research.point_in_time(p)['facts'],[]);p['asof']='2026-01-04T00:00:00Z';self.assertEqual(len(research.point_in_time(p)['facts']),1)
 def test_twr_flow(self):
  x=perf.twr({'periods':[{'start':'2026-01-01','end':'2026-01-02','opening':100,'closing':160,'end_flow':50,'fee':1,'valuation_ref':'v1','flow_ref':'f1'},{'start':'2026-01-02','end':'2026-01-03','opening':160,'closing':176,'end_flow':0,'valuation_ref':'v2','flow_ref':'nil'}]});self.assertEqual(x['net_twr'],'0.21')
 def test_twr_discontinuity(self):
  with self.assertRaises(ValueError):perf.twr({'periods':[{'start':'2026-01-01','end':'2026-01-01','opening':100,'closing':100,'end_flow':0}]})
class AdditionalCoverage(unittest.TestCase):
 def test_all_reconciliation_families(self):
  for family,keys in rec.KEYS.items():
   with self.subTest(family=family):
    row={k:('2026-01-01' if k in ['date','asof'] else 'KEY') for k in keys};row.update(id='a',amount='10',quantity='5')
    p={'type':family,'internal_source':'internal','external_source':'external','internal':[row],'external':[{**row,'id':'b'}]}
    self.assertEqual(rec.reconcile(p)['matched_count'],1)
    p['external'][0]['amount']='11';self.assertEqual(rec.reconcile(p)['break_count'],1)
 def test_valuation_known_result(self):
  import json
  p=json.loads((Path(__file__).resolve().parents[1]/'docs/CALCULATION_EXAMPLES.json').read_text())['valuation_history']
  x=research.valuations(p)['series'][0];self.assertEqual(x['market_cap'],'10000');self.assertEqual(x['pe_ttm'],'5')
  p['facts'][1]['value']='-2';self.assertIsNone(research.valuations(p)['series'][0]['pe_ttm'])
 def test_restatement_cutoff(self):
  f={'issuer_id':'ID1','metric':'assets','period_end':'2025-12-31','currency':'USD','value':'100','published_at':'2026-01-01T00:00:00Z','known_at':'2026-01-02T00:00:00Z','approved_at':'2026-01-03T00:00:00Z','status':'Approved'}
  revised={**f,'value':'120','published_at':'2026-01-10T00:00:00Z','known_at':'2026-01-10T00:00:00Z','approved_at':'2026-01-11T00:00:00Z'}
  p={'issuer_id':'ID1','asof':'2026-01-04T00:00:00Z','facts':[f,revised]};self.assertEqual(research.point_in_time(p)['facts'][0]['value'],'100');p['asof']='2026-01-12T00:00:00Z';self.assertEqual(research.point_in_time(p)['facts'][0]['value'],'120')
 def test_filing_identity_break(self):
  p=Research().p();p['facts']=[{**p['facts'][0],'metric':m,'value':v,'unit':'units'} for m,v in [('assets','100'),('liabilities','60'),('equity','30')]]
  self.assertFalse(research.normalise(p)['eligible_for_review'])
if __name__=='__main__':unittest.main(verbosity=2)

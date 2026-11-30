from . import accounting,risk,construction,reconciliation,research,performance
ENGINES={
 'fifo':accounting.fifo,'accrual':accounting.accrual,'amortisation':accounting.amortisation,'fx_revaluation':accounting.fx_revaluation,'corporate_action':accounting.corporate_action,'attribution':accounting.attribution,
 'var':risk.var,'factor':risk.factor,'bond':risk.bond,'greeks':risk.greeks,'liquidity':risk.liquidity,'backtest':risk.backtest,
 'optimise':construction.optimise,'rebalance':construction.rebalance,'reconcile':reconciliation.reconcile,'normalise_filing':research.normalise,'valuation_history':research.valuations,'point_in_time':research.point_in_time,'twr':performance.twr}
def calculate(kind,payload):
 if kind not in ENGINES:raise ValueError('Unsupported calculation')
 return ENGINES[kind](payload)

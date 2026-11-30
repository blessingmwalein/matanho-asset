from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, Client, Portfolio, Report, Document, LPCommitment, CapitalActivity
from ..rbac import require, assert_client_scope

router=APIRouter(prefix='/api/investor',tags=['investor'])

def _client_for(user,db,client_id=None):
    cid=user.client_id or client_id
    if not cid:raise HTTPException(422,'Client context required')
    assert_client_scope(user,cid);c=db.get(Client,cid)
    if not c or c.organization_id!=user.organization_id:raise HTTPException(404,'Client not found')
    return c

@router.get('/overview')
def overview(client_id:int|None=None,user:User=Depends(require('lp.view')),db:Session=Depends(get_db)):
    c=_client_for(user,db,client_id)
    portfolios=list(db.scalars(select(Portfolio).where(Portfolio.client_id==c.id)).all())
    commits=list(db.scalars(select(LPCommitment).where(LPCommitment.client_id==c.id)).all())
    activities=[]
    for x in commits:
        activities.extend(db.scalars(select(CapitalActivity).where(CapitalActivity.commitment_id==x.id).order_by(CapitalActivity.due_date.desc())).all())
    commitment=sum(x.commitment for x in commits);contributed=sum(x.contributed for x in commits);distributed=sum(x.distributed for x in commits);private_nav=sum(x.nav for x in commits);unfunded=max(0,commitment-contributed);tvpi=(private_nav+distributed)/contributed if contributed else 0;dpi=distributed/contributed if contributed else 0
    reports=list(db.scalars(select(Report).where(Report.client_id==c.id,Report.status.in_(['Approved','Delivered'])).order_by(Report.period_end.desc()).limit(6)).all())
    docs=list(db.scalars(select(Document).where(Document.client_id==c.id).order_by(Document.id.desc()).limit(6)).all())
    return {'client':{'id':c.id,'code':c.code,'name':c.name,'type':c.client_type,'reporting_frequency':c.reporting_frequency},'metrics':{'listed_portfolio_nav':sum(p.nav for p in portfolios),'commitment':commitment,'contributed':contributed,'unfunded':unfunded,'distributed':distributed,'private_nav':private_nav,'tvpi':tvpi,'dpi':dpi,'weighted_irr':(sum(x.irr*x.nav for x in commits)/private_nav if private_nav else 0)},'portfolios':[{'id':p.id,'name':p.name,'nav':p.nav,'cash':p.cash,'currency':p.base_currency} for p in portfolios],'commitments':[{'id':x.id,'fund_name':x.fund_name,'vintage':x.vintage,'commitment':x.commitment,'contributed':x.contributed,'unfunded':max(0,x.commitment-x.contributed),'distributed':x.distributed,'nav':x.nav,'irr':x.irr,'tvpi':(x.nav+x.distributed)/x.contributed if x.contributed else 0,'dpi':x.distributed/x.contributed if x.contributed else 0,'status':x.status} for x in commits],'capital_activity':[{'reference':a.reference,'type':a.activity_type,'notice_date':a.notice_date,'due_date':a.due_date,'amount':a.amount,'status':a.status} for a in activities[:10]],'reports':[{'id':r.id,'type':r.report_type,'period_end':r.period_end,'status':r.status} for r in reports],'documents':[{'id':d.id,'name':d.name,'type':d.doc_type,'status':d.status,'created_at':d.created_at} for d in docs]}

from __future__ import annotations
from datetime import datetime, timezone
from decimal import Decimal
from sqlalchemy import Numeric, String, Integer, Float, Boolean, DateTime, ForeignKey, Text, UniqueConstraint, Index
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON
from .db import Base

def now(): return datetime.now(timezone.utc)

class Organization(Base):
    __tablename__='organizations'
    id: Mapped[int]=mapped_column(primary_key=True)
    name: Mapped[str]=mapped_column(String(180), unique=True)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)

class Permission(Base):
    __tablename__='permissions'
    id: Mapped[int]=mapped_column(primary_key=True)
    code: Mapped[str]=mapped_column(String(120), unique=True, index=True)
    description: Mapped[str]=mapped_column(String(300), default='')

class Role(Base):
    __tablename__='roles'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    name: Mapped[str]=mapped_column(String(100))
    description: Mapped[str]=mapped_column(String(300), default='')
    is_system: Mapped[bool]=mapped_column(Boolean, default=False)
    __table_args__=(UniqueConstraint('organization_id','name',name='uq_role_org_name'),)

class RolePermission(Base):
    __tablename__='role_permissions'
    role_id: Mapped[int]=mapped_column(ForeignKey('roles.id',ondelete='CASCADE'), primary_key=True)
    permission_id: Mapped[int]=mapped_column(ForeignKey('permissions.id',ondelete='CASCADE'), primary_key=True)

class User(Base):
    __tablename__='users'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    email: Mapped[str]=mapped_column(String(200), unique=True, index=True)
    name: Mapped[str]=mapped_column(String(160))
    password_hash: Mapped[str]=mapped_column(String(300))
    active: Mapped[bool]=mapped_column(Boolean, default=True)
    failed_logins: Mapped[int]=mapped_column(Integer, default=0)
    locked_until: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)
    mfa_secret: Mapped[str|None]=mapped_column(String(100), nullable=True)
    client_id: Mapped[int|None]=mapped_column(ForeignKey('clients.id'), nullable=True)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)
    last_login_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)

class UserRole(Base):
    __tablename__='user_roles'
    user_id: Mapped[int]=mapped_column(ForeignKey('users.id',ondelete='CASCADE'), primary_key=True)
    role_id: Mapped[int]=mapped_column(ForeignKey('roles.id',ondelete='CASCADE'), primary_key=True)

class UserSession(Base):
    __tablename__='user_sessions'
    id: Mapped[str]=mapped_column(String(64), primary_key=True)
    user_id: Mapped[int]=mapped_column(ForeignKey('users.id'), index=True)
    expires_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), index=True)
    revoked: Mapped[bool]=mapped_column(Boolean, default=False)
    ip_hash: Mapped[str]=mapped_column(String(64), default='')
    user_agent_hash: Mapped[str]=mapped_column(String(64), default='')
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)

class AuditEvent(Base):
    __tablename__='audit_events'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    actor_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    action: Mapped[str]=mapped_column(String(160), index=True)
    resource_type: Mapped[str]=mapped_column(String(100), index=True)
    resource_id: Mapped[str]=mapped_column(String(100), default='')
    detail: Mapped[dict]=mapped_column(JSON, default=dict)
    request_id: Mapped[str]=mapped_column(String(64), default='')
    previous_hash: Mapped[str]=mapped_column(String(64), default='')
    event_hash: Mapped[str]=mapped_column(String(64), index=True)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now, index=True)

class Client(Base):
    __tablename__='clients'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    code: Mapped[str]=mapped_column(String(40), index=True)
    name: Mapped[str]=mapped_column(String(180))
    client_type: Mapped[str]=mapped_column(String(80), default='Institutional')
    status: Mapped[str]=mapped_column(String(40), default='Active')
    reporting_frequency: Mapped[str]=mapped_column(String(30), default='Monthly')
    base_currency: Mapped[str]=mapped_column(String(10), default='USD')
    mandate_json: Mapped[dict]=mapped_column(JSON, default=dict)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)
    __table_args__=(UniqueConstraint('organization_id','code',name='uq_client_org_code'),)

class Portfolio(Base):
    __tablename__='portfolios'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    client_id: Mapped[int]=mapped_column(ForeignKey('clients.id'), index=True)
    code: Mapped[str]=mapped_column(String(40), index=True)
    name: Mapped[str]=mapped_column(String(180))
    base_currency: Mapped[str]=mapped_column(String(10), default='USD')
    nav: Mapped[float]=mapped_column(Float, default=0)
    cash: Mapped[float]=mapped_column(Float, default=0)
    status: Mapped[str]=mapped_column(String(40), default='Active')
    manager_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)
    __table_args__=(UniqueConstraint('organization_id','code',name='uq_portfolio_org_code'),)

class Instrument(Base):
    __tablename__='instruments'
    id: Mapped[int]=mapped_column(primary_key=True)
    ticker: Mapped[str]=mapped_column(String(32), unique=True, index=True)
    symbol: Mapped[str]=mapped_column(String(24), index=True)
    name: Mapped[str]=mapped_column(String(180), index=True)
    exchange: Mapped[str]=mapped_column(String(20), index=True)
    currency: Mapped[str]=mapped_column(String(10), default='ZWG')
    sector: Mapped[str]=mapped_column(String(100), default='')
    status: Mapped[str]=mapped_column(String(40), default='Active')
    isin: Mapped[str]=mapped_column(String(40), default='')
    ir_url: Mapped[str]=mapped_column(String(500), default='')
    source_url: Mapped[str]=mapped_column(String(500), default='')
    last_price: Mapped[float|None]=mapped_column(Float, nullable=True)
    price_date: Mapped[str]=mapped_column(String(40), default='')
    source_name: Mapped[str]=mapped_column(String(80), default='Reference master')
    source_timestamp: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)

class Holding(Base):
    __tablename__='holdings'
    id: Mapped[int]=mapped_column(primary_key=True)
    portfolio_id: Mapped[int]=mapped_column(ForeignKey('portfolios.id'), index=True)
    instrument_id: Mapped[int]=mapped_column(ForeignKey('instruments.id'), index=True)
    quantity: Mapped[float]=mapped_column(Float, default=0)
    average_cost: Mapped[float]=mapped_column(Float, default=0)
    available_quantity: Mapped[float]=mapped_column(Float, default=0)
    updated_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    __table_args__=(UniqueConstraint('portfolio_id','instrument_id',name='uq_holding_portfolio_instrument'),)

class CashAccount(Base):
    __tablename__='cash_accounts'
    id: Mapped[int]=mapped_column(primary_key=True)
    portfolio_id: Mapped[int]=mapped_column(ForeignKey('portfolios.id'), index=True)
    bank_name: Mapped[str]=mapped_column(String(120))
    account_ref: Mapped[str]=mapped_column(String(80))
    currency: Mapped[str]=mapped_column(String(10), default='USD')
    balance: Mapped[float]=mapped_column(Float, default=0)
    reserved: Mapped[float]=mapped_column(Float, default=0)
    source_timestamp: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)

class Order(Base):
    __tablename__='orders'
    form_details: Mapped[dict]=mapped_column(JSON,default=dict)
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    reference: Mapped[str]=mapped_column(String(40), unique=True, index=True)
    portfolio_id: Mapped[int]=mapped_column(ForeignKey('portfolios.id'), index=True)
    instrument_id: Mapped[int]=mapped_column(ForeignKey('instruments.id'), index=True)
    side: Mapped[str]=mapped_column(String(10))
    quantity: Mapped[float]=mapped_column(Float)
    order_type: Mapped[str]=mapped_column(String(20), default='Limit')
    limit_price: Mapped[float|None]=mapped_column(Float, nullable=True)
    tif: Mapped[str]=mapped_column(String(20), default='Day')
    broker: Mapped[str]=mapped_column(String(120), default='')
    status: Mapped[str]=mapped_column(String(40), default='Draft', index=True)
    rationale: Mapped[str]=mapped_column(Text, default='')
    pretrade_json: Mapped[dict]=mapped_column(JSON, default=dict)
    maker_user_id: Mapped[int]=mapped_column(ForeignKey('users.id'))
    checker_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)
    submitted_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)
    approved_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)
    routed_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)

class Execution(Base):
    __tablename__='executions'
    id: Mapped[int]=mapped_column(primary_key=True)
    order_id: Mapped[int]=mapped_column(ForeignKey('orders.id'), index=True)
    execution_ref: Mapped[str]=mapped_column(String(80), unique=True, index=True)
    broker_execution_ref: Mapped[str]=mapped_column(String(80), default='')
    quantity: Mapped[float]=mapped_column(Float)
    price: Mapped[float]=mapped_column(Float)
    fees: Mapped[float]=mapped_column(Float, default=0)
    trade_date: Mapped[str]=mapped_column(String(20))
    settlement_date: Mapped[str]=mapped_column(String(20))
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)

class CounterpartySource(Base):
    __tablename__='counterparty_sources'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    name: Mapped[str]=mapped_column(String(140))
    party_type: Mapped[str]=mapped_column(String(30))  # BROKER/CUSTODIAN
    channel: Mapped[str]=mapped_column(String(30), default='PORTAL')
    status: Mapped[str]=mapped_column(String(30), default='Active')
    config_json: Mapped[dict]=mapped_column(JSON, default=dict)
    api_key_hash: Mapped[str]=mapped_column(String(64), default='')
    __table_args__=(UniqueConstraint('organization_id','name','party_type',name='uq_cp_source'),)

class CounterpartyRecord(Base):
    __tablename__='counterparty_records'
    id: Mapped[int]=mapped_column(primary_key=True)
    source_id: Mapped[int]=mapped_column(ForeignKey('counterparty_sources.id'), index=True)
    external_ref: Mapped[str]=mapped_column(String(100), index=True)
    record_type: Mapped[str]=mapped_column(String(30), default='TRADE')
    payload: Mapped[dict]=mapped_column(JSON, default=dict)
    content_hash: Mapped[str]=mapped_column(String(64), index=True)
    received_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now, index=True)
    received_by_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    __table_args__=(UniqueConstraint('source_id','external_ref','content_hash',name='uq_cp_record'),)

class ReconciliationRun(Base):
    __tablename__='reconciliation_runs'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    reference: Mapped[str]=mapped_column(String(50), unique=True, index=True)
    business_date: Mapped[str]=mapped_column(String(20), index=True)
    control_family: Mapped[str]=mapped_column(String(40), default='Trades')
    status: Mapped[str]=mapped_column(String(40), default='Open')
    maker_user_id: Mapped[int]=mapped_column(ForeignKey('users.id'))
    checker_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)
    signed_off_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)

class ReconciliationMatch(Base):
    __tablename__='reconciliation_matches'
    id: Mapped[int]=mapped_column(primary_key=True)
    run_id: Mapped[int]=mapped_column(ForeignKey('reconciliation_runs.id'), index=True)
    execution_id: Mapped[int|None]=mapped_column(ForeignKey('executions.id'), nullable=True)
    broker_record_id: Mapped[int|None]=mapped_column(ForeignKey('counterparty_records.id'), nullable=True)
    custodian_record_id: Mapped[int|None]=mapped_column(ForeignKey('counterparty_records.id'), nullable=True)
    status: Mapped[str]=mapped_column(String(40), default='Break', index=True)
    confidence: Mapped[float]=mapped_column(Float, default=0)
    differences: Mapped[dict]=mapped_column(JSON, default=dict)
    root_cause: Mapped[str]=mapped_column(String(140), default='')
    resolution_note: Mapped[str]=mapped_column(Text, default='')
    maker_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    checker_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    closed_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)

class AccountingPeriod(Base):
    __tablename__='accounting_periods'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    period_end: Mapped[str]=mapped_column(String(20), index=True)
    status: Mapped[str]=mapped_column(String(30), default='Open')
    closed_by_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    closed_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)
    __table_args__=(UniqueConstraint('organization_id','period_end',name='uq_period'),)

class Journal(Base):
    __tablename__='journals'
    form_details: Mapped[dict]=mapped_column(JSON,default=dict)
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    reference: Mapped[str]=mapped_column(String(50), unique=True, index=True)
    period_id: Mapped[int]=mapped_column(ForeignKey('accounting_periods.id'), index=True)
    portfolio_id: Mapped[int]=mapped_column(ForeignKey('portfolios.id'), index=True)
    amount: Mapped[Decimal]=mapped_column(Numeric(24,2))
    currency: Mapped[str]=mapped_column(String(10), default='USD')
    debit_account: Mapped[str]=mapped_column(String(100))
    credit_account: Mapped[str]=mapped_column(String(100))
    evidence_ref: Mapped[str]=mapped_column(String(180))
    rationale: Mapped[str]=mapped_column(Text)
    status: Mapped[str]=mapped_column(String(40), default='Draft')
    maker_user_id: Mapped[int]=mapped_column(ForeignKey('users.id'))
    checker_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)
    approved_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)

class KycApplication(Base):
    __tablename__='kyc_applications'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    reference: Mapped[str]=mapped_column(String(50), unique=True, index=True)
    legal_name: Mapped[str]=mapped_column(String(180))
    applicant_type: Mapped[str]=mapped_column(String(80))
    email: Mapped[str]=mapped_column(String(180))
    country: Mapped[str]=mapped_column(String(80), default='Zimbabwe')
    expected_investment: Mapped[float]=mapped_column(Float, default=0)
    risk_rating: Mapped[str]=mapped_column(String(20), default='Pending')
    status: Mapped[str]=mapped_column(String(40), default='Submitted')
    stage: Mapped[str]=mapped_column(String(40), default='Application')
    checks_json: Mapped[dict]=mapped_column(JSON, default=dict)
    encrypted_payload: Mapped[str]=mapped_column(Text, default='')
    submitted_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)
    reviewer_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    activated_client_id: Mapped[int|None]=mapped_column(ForeignKey('clients.id'), nullable=True)

class Document(Base):
    __tablename__='documents'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    client_id: Mapped[int|None]=mapped_column(ForeignKey('clients.id'), nullable=True, index=True)
    name: Mapped[str]=mapped_column(String(220))
    doc_type: Mapped[str]=mapped_column(String(80), default='Evidence')
    storage_key: Mapped[str]=mapped_column(String(400))
    content_type: Mapped[str]=mapped_column(String(120))
    size_bytes: Mapped[int]=mapped_column(Integer)
    sha256: Mapped[str]=mapped_column(String(64), index=True)
    status: Mapped[str]=mapped_column(String(40), default='Current')
    retention_until: Mapped[str]=mapped_column(String(20), default='')
    created_by_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    created_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now)

class Report(Base):
    __tablename__='reports'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    client_id: Mapped[int]=mapped_column(ForeignKey('clients.id'), index=True)
    portfolio_id: Mapped[int|None]=mapped_column(ForeignKey('portfolios.id'), nullable=True)
    report_type: Mapped[str]=mapped_column(String(100))
    period_start: Mapped[str]=mapped_column(String(20))
    period_end: Mapped[str]=mapped_column(String(20))
    status: Mapped[str]=mapped_column(String(40), default='Draft')
    template_key: Mapped[str]=mapped_column(String(80), default='client-portfolio-report')
    data_json: Mapped[dict]=mapped_column(JSON, default=dict)
    validation_json: Mapped[dict]=mapped_column(JSON, default=dict)
    maker_user_id: Mapped[int]=mapped_column(ForeignKey('users.id'))
    checker_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    approved_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)
    delivered_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)

class ResearchDocument(Base):
    __tablename__='research_documents'
    id: Mapped[int]=mapped_column(primary_key=True)
    instrument_id: Mapped[int]=mapped_column(ForeignKey('instruments.id'), index=True)
    source: Mapped[str]=mapped_column(String(80), index=True)
    source_url: Mapped[str]=mapped_column(String(600))
    title: Mapped[str]=mapped_column(String(300))
    published_date: Mapped[str]=mapped_column(String(30), default='')
    document_type: Mapped[str]=mapped_column(String(80), default='News')
    summary: Mapped[str]=mapped_column(Text, default='')
    fetched_at: Mapped[datetime]=mapped_column(DateTime(timezone=True), default=now, index=True)
    content_hash: Mapped[str]=mapped_column(String(64), index=True)
    __table_args__=(UniqueConstraint('instrument_id','source_url',name='uq_research_source_url'),)

class IntegrationConnection(Base):
    __tablename__='integration_connections'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    name: Mapped[str]=mapped_column(String(140))
    connection_type: Mapped[str]=mapped_column(String(50))
    endpoint: Mapped[str]=mapped_column(String(500), default='')
    auth_type: Mapped[str]=mapped_column(String(50), default='None')
    config_json: Mapped[dict]=mapped_column(JSON, default=dict)
    status: Mapped[str]=mapped_column(String(30), default='Draft')
    owner_user_id: Mapped[int|None]=mapped_column(ForeignKey('users.id'), nullable=True)
    last_tested_at: Mapped[datetime|None]=mapped_column(DateTime(timezone=True), nullable=True)
    last_test_result: Mapped[str]=mapped_column(String(300), default='')

class LPCommitment(Base):
    __tablename__='lp_commitments'
    id: Mapped[int]=mapped_column(primary_key=True)
    organization_id: Mapped[int]=mapped_column(ForeignKey('organizations.id'), index=True)
    client_id: Mapped[int]=mapped_column(ForeignKey('clients.id'), index=True)
    fund_name: Mapped[str]=mapped_column(String(180))
    vintage: Mapped[int]=mapped_column(Integer)
    commitment: Mapped[float]=mapped_column(Float)
    contributed: Mapped[float]=mapped_column(Float, default=0)
    distributed: Mapped[float]=mapped_column(Float, default=0)
    nav: Mapped[float]=mapped_column(Float, default=0)
    irr: Mapped[float]=mapped_column(Float, default=0)
    status: Mapped[str]=mapped_column(String(40), default='Active')

class CapitalActivity(Base):
    __tablename__='capital_activities'
    id: Mapped[int]=mapped_column(primary_key=True)
    commitment_id: Mapped[int]=mapped_column(ForeignKey('lp_commitments.id'), index=True)
    activity_type: Mapped[str]=mapped_column(String(30))
    notice_date: Mapped[str]=mapped_column(String(20))
    due_date: Mapped[str]=mapped_column(String(20))
    amount: Mapped[float]=mapped_column(Float)
    status: Mapped[str]=mapped_column(String(30), default='Due')
    reference: Mapped[str]=mapped_column(String(60), unique=True)

Index('ix_recon_run_status_date', ReconciliationRun.organization_id, ReconciliationRun.business_date, ReconciliationRun.status)
Index('ix_order_org_status', Order.organization_id, Order.status)

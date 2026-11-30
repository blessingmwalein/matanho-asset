"""Persist versioned calculation evidence and independent reviews."""
from alembic import op
import sqlalchemy as sa
revision='20261112calc'
down_revision='20261112reports'
branch_labels=None
depends_on=None

def upgrade():
 op.create_table('calculation_evidence',
  sa.Column('id',sa.Integer(),primary_key=True),
  sa.Column('organization_id',sa.Integer(),sa.ForeignKey('organizations.id'),nullable=False),
  sa.Column('kind',sa.String(40),nullable=False),sa.Column('reference',sa.String(100),nullable=False),
  sa.Column('model_version',sa.String(60),nullable=False),sa.Column('input_snapshot',sa.JSON(),nullable=False),sa.Column('result_json',sa.JSON(),nullable=False),
  sa.Column('evidence_hash',sa.String(64),nullable=False),sa.Column('status',sa.String(30),nullable=False),
  sa.Column('maker_user_id',sa.Integer(),sa.ForeignKey('users.id'),nullable=False),sa.Column('checker_user_id',sa.Integer(),sa.ForeignKey('users.id'),nullable=True),
  sa.Column('review_note',sa.Text(),nullable=False),sa.Column('created_at',sa.DateTime(timezone=True),nullable=False),sa.Column('approved_at',sa.DateTime(timezone=True),nullable=True),
  sa.UniqueConstraint('organization_id','reference',name='uq_calculation_reference'))
 op.create_index('ix_calculation_evidence_organization_id','calculation_evidence',['organization_id'])

def downgrade():
 op.drop_index('ix_calculation_evidence_organization_id',table_name='calculation_evidence');op.drop_table('calculation_evidence')

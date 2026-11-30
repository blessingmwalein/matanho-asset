"""Retain extended order and journal form data with the originating record."""
from alembic import op
import sqlalchemy as sa
revision='20261112forms'
down_revision='20261112calc'
branch_labels=None
depends_on=None

def upgrade():
 for table in ['orders','journals']:
  op.add_column(table,sa.Column('form_details',sa.JSON(),nullable=False,server_default=sa.text("'{}'")))

def downgrade():
 for table in ['journals','orders']:op.drop_column(table,'form_details')

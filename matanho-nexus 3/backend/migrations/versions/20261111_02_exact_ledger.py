"""Use fixed decimal storage for journal and investment ledger amounts."""
from alembic import op
import sqlalchemy as sa
from decimal import Decimal
revision='20261111v32'
down_revision='20261111v3'
branch_labels=None
depends_on=None

def upgrade():
    for table,columns in [('journals',['amount']),('investment_ledger_entries',['amount','functional_amount'])]:
        bind=op.get_bind()
        for column in columns:
            for value in bind.execute(sa.text(f'SELECT {column} FROM {table}')).scalars():
                n=Decimal(str(value))
                if abs(n-n.quantize(Decimal("0.01")))>Decimal("0.00000001"):
                    raise RuntimeError(f'{table}.{column} contains sub-cent legacy amounts; reconcile before migration')
        with op.batch_alter_table(table) as batch:
            for column in columns:
                batch.alter_column(column,existing_type=sa.Float(),type_=sa.Numeric(24,2),existing_nullable=False)

def downgrade():
    raise RuntimeError('Restore the verified pre-migration backup; automatic downgrade would lose decimal precision')

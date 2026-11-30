"""Grant explicit report-release permission to manager roles; route also enforces role."""
from alembic import op
import sqlalchemy as sa
revision='20261112reports'
down_revision='20261111v32'
branch_labels=None
depends_on=None
def upgrade():
    op.execute(sa.text("""INSERT INTO role_permissions (role_id,permission_id)
      SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
      WHERE r.name IN ('Portfolio Manager','Fund Manager','Investment Director') AND p.code='reports.deliver'
      AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id=r.id AND rp.permission_id=p.id)"""))
def downgrade():
    # Permission may predate this migration; never remove an existing institutional grant blindly.
    pass

"""Store official EGR lists of decisions on liquidation and termination."""
from alembic import op
import sqlalchemy as sa


revision = "egrliq1"
down_revision = "egrapi3"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "egr_liquidation_decisions",
        sa.Column("unp", sa.BigInteger(), nullable=False),
        sa.Column("subject_kind", sa.String(3), nullable=False),
        sa.Column("decision_date", sa.Date(), nullable=False),
        sa.Column("authority_code", sa.Integer(), nullable=False),
        sa.Column("authority_name", sa.Text(), nullable=False),
        sa.Column("snapshot_date", sa.Date(), nullable=False),
        sa.PrimaryKeyConstraint("unp", "subject_kind", "decision_date", "authority_code"),
        sa.CheckConstraint("subject_kind IN ('jur', 'ip')", name="ck_egr_liquidation_decision_kind"),
    )


def downgrade():
    op.drop_table("egr_liquidation_decisions")

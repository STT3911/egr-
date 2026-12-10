"""Index pending GRP rows without a payload in reconciliation order."""
from alembic import op


revision = "grpraw1"
down_revision = "egrliq1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute(
            "CREATE INDEX CONCURRENTLY ix_grp_raw_preserved_pending "
            "ON grp_raw_data (updated_at, unp) WHERE parsed IS FALSE AND "
            "(raw_json IS NULL OR raw_json IN ('null'::jsonb, '{}', '[]', '\"\"', 'false', '0'))"
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("DROP INDEX CONCURRENTLY ix_grp_raw_preserved_pending")

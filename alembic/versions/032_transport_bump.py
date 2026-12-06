"""Optional owner-bump timestamp; legacy listings keep NULL with no backfill.

Revision ID: 032; Revises: 031.
"""
from alembic import op

revision = "032"
down_revision = "031"
branch_labels = None
depends_on = None


def upgrade():
    from app.services.transport_bump_schema import prepare_transport_bump
    return prepare_transport_bump(op.get_bind())


def downgrade():
    # Preserve timestamps through an application rollback; do not rewrite rows.
    pass

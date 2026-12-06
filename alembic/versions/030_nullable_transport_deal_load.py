"""Allow the existing transport-deal source without rewriting cargo history.

Revision ID: 030; Revises: 029.
"""
from alembic import op

revision = "030"
down_revision = "029"
branch_labels = None
depends_on = None


def upgrade():
    from app.services.transport_deal_schema import prepare_source
    return prepare_source(op.get_bind())


def downgrade():
    # Transport deals can now legitimately have no load_id. A code rollback must
    # not delete them or restore a constraint which would invalidate history.
    pass

"""Add participant conversations and private on-platform messages only.

Revision ID: 031; Revises: 030. Existing history is never backfilled.
"""
from alembic import op

revision = "031"
down_revision = "030"
branch_labels = None
depends_on = None


def upgrade():
    from app.services.platform_messages_schema import prepare_platform_messages
    return prepare_platform_messages(op.get_bind())


def downgrade():
    # A code rollback must retain participants' correspondence. Deleting the
    # stores requires a separate reviewed retention/export decision.
    pass

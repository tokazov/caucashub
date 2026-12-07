"""Versioned legal evidence only; historical deals retain the false flag.

Revision ID: 033; Revises: 032. No historical consent or order backfill.
"""
from alembic import op

revision = "033"
down_revision = "032"
branch_labels = None
depends_on = None


def upgrade():
    from app.services.legal_workflow_schema import prepare_legal_workflow
    return prepare_legal_workflow(op.get_bind())


def downgrade():
    # An application rollback cannot erase contractual evidence or change which
    # existing deals require the new workflow. Retention is reviewed separately.
    pass

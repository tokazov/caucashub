"""Add nullable per-account external notification preferences. No backfill."""
from alembic import op
import sqlalchemy as sa

revision = "034"
down_revision = "033"
branch_labels = None
depends_on = None


def upgrade():
    columns = sa.inspect(op.get_bind()).get_columns("users")
    for column in columns:
        if column["name"] == "notification_preferences":
            if not isinstance(column["type"], sa.JSON) or not column["nullable"]:
                raise RuntimeError("Incompatible users.notification_preferences")
            return
    op.add_column("users", sa.Column("notification_preferences", sa.JSON(), nullable=True))


def downgrade():
    # Revert the application first. Preserve private settings across rollbacks.
    pass

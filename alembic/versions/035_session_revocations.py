"""Per-session revocation. Preserve markers even on application rollback."""
from alembic import op
import sqlalchemy as sa

revision = "035"
down_revision = "034"
branch_labels = None
depends_on = None


def upgrade():
    db = op.get_bind()
    if not sa.inspect(db).has_table("session_revocations"):
        op.create_table("session_revocations",
                        sa.Column("digest", sa.String(64), primary_key=True),
                        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False))
        op.create_index("ix_session_revocations_expires_at", "session_revocations", ["expires_at"])
    inspector = sa.inspect(db)
    columns = {c["name"]: c for c in inspector.get_columns("session_revocations")}
    digest, expiry = columns.get("digest"), columns.get("expires_at")
    if (not digest or not isinstance(digest["type"], sa.String) or digest["type"].length != 64
            or digest["nullable"] or not expiry or not isinstance(expiry["type"], sa.DateTime)
            or expiry["nullable"] or (db.dialect.name == "postgresql" and not expiry["type"].timezone)
            or inspector.get_pk_constraint("session_revocations")["constrained_columns"] != ["digest"]
            or not any(i["column_names"] == ["expires_at"] and not i["unique"]
                       for i in inspector.get_indexes("session_revocations"))):
        raise RuntimeError("Incompatible session revocation store")


def downgrade():
    # Dropping the table would restore access to still-valid logged-out sessions.
    pass

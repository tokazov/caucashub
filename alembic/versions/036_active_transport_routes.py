"""One active transport subscription per owner and route. Retain all saved rows."""
from alembic import op
import sqlalchemy as sa

revision = "036"
down_revision = "035"
branch_labels = None
depends_on = None

TABLE = "transport_subscriptions"
INDEX = "uq_transport_subscriptions_active_route"
journal = sa.Table(
    "transport_subscription_pauses_036", sa.MetaData(),
    sa.Column("id", sa.Integer, primary_key=True),
    sa.Column("paused_id", sa.Integer, nullable=False),
    sa.Column("retained_id", sa.Integer, nullable=False),
    sa.Column("recorded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
)


def upgrade():
    from app.models.transport_subscription import same_transport_route

    connection = op.get_bind()
    inspector = sa.inspect(connection)
    indexed = any(i["name"] == INDEX for i in inspector.get_indexes(TABLE))
    if indexed and inspector.has_table(journal.name):
        return
    if connection.dialect.name == "postgresql":
        # Keep reads available. Exclude writers until reconciliation and DDL commit together.
        connection.execute(sa.text("LOCK TABLE transport_subscriptions IN SHARE ROW EXCLUSIVE MODE"))
    journal.create(connection, checkfirst=True)
    rows = connection.execute(sa.text(
        "SELECT id, user_id, from_city, to_city FROM transport_subscriptions "
        "WHERE is_active IS TRUE ORDER BY user_id, created_at DESC NULLS LAST, id DESC"
    ))
    # At most 50 routes per owner in the application. Keep the latest settings
    # as-is, never combine channels or re-enable a previously paused subscription.
    owner, kept, pauses = None, [], []
    for row_id, user_id, origin, destination in rows:
        if user_id != owner:
            owner, kept = user_id, []
        match = next((key for key, a, b in kept if same_transport_route(a, b, origin, destination)), None)
        if match is None:
            kept.append((row_id, origin, destination))
        else:
            pauses.append({"paused_id": row_id, "retained_id": match})
    if pauses:
        connection.execute(journal.insert(), pauses)
        connection.execute(sa.text(
            "UPDATE transport_subscriptions SET is_active = FALSE WHERE id = :paused_id"
        ), [{"paused_id": p["paused_id"]} for p in pauses])
    if not indexed:
        active = sa.text("is_active IS TRUE")
        op.create_index(INDEX, TABLE, ["user_id", "from_city", "to_city"], unique=True,
                        postgresql_where=active, sqlite_where=active)


def downgrade():
    # Prefer rolling the app back with the additive index still in place.
    # A manual schema downgrade never restarts alerts or discards the audit log.
    op.drop_index(INDEX, table_name=TABLE, if_exists=True)

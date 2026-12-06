"""Add an optional explicit owner-bump timestamp without rewriting listings."""
import re

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import Column, DateTime, Integer, inspect, text


class TransportBumpSchemaError(RuntimeError):
    pass


def _schema(connection):
    if connection.dialect.name == "postgresql":
        value = connection.execute(text("SELECT current_schema()")).scalar_one()
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", value):
            raise TransportBumpSchemaError("Transport bump schema has an unsafe namespace")
        kind = connection.execute(text(
            "SELECT c.relkind::text,c.relispartition,EXISTS(SELECT 1 FROM pg_inherits i "
            "WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) FROM pg_class c "
            "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=:schema "
            "AND c.relname='transport_offers'"), {"schema": value}).one_or_none()
        if kind is None or kind[0] != "r" or kind[1] or kind[2]:
            raise TransportBumpSchemaError("Transport bump requires an ordinary existing catalogue")
        return value
    if connection.dialect.name != "sqlite":
        raise TransportBumpSchemaError("Transport bump schema requires a supported store")
    return None


def _columns(connection, schema):
    inspector = inspect(connection)
    if (not inspector.has_table("transport_offers", schema=schema)
            or (schema is None and "transport_offers" in inspector.get_view_names())):
        raise TransportBumpSchemaError("Transport bump requires an existing catalogue")
    columns = {item["name"]: item for item in inspector.get_columns("transport_offers", schema=schema)}
    if not {"id", "user_id", "from_city", "to_city", "created_at"}.issubset(columns):
        raise TransportBumpSchemaError("Transport bump catalogue is incomplete")
    if (any(not isinstance(columns[name]["type"], Integer) or str(columns[name]["type"]).upper() != "INTEGER"
            for name in ("id", "user_id"))
            or inspector.get_pk_constraint("transport_offers", schema=schema).get("constrained_columns") != ["id"]):
        raise TransportBumpSchemaError("Transport bump catalogue identifiers are incompatible")
    return columns


def verify_transport_bump(connection):
    """Catalog inspection only; never invent a timestamp or alter stored rows."""
    schema = _schema(connection)
    column = _columns(connection, schema).get("bumped_at")
    if (column is None or not isinstance(column["type"], DateTime) or not column["nullable"]
            or column.get("default") is not None or column.get("identity") or column.get("computed")
            or (connection.dialect.name == "postgresql" and not column["type"].timezone)):
        raise TransportBumpSchemaError("Transport bump timestamp is missing or incompatible")


def prepare_transport_bump(connection):
    if not connection.in_transaction():
        raise TransportBumpSchemaError("Transport bump preparation requires a transaction")
    schema = _schema(connection)
    columns = _columns(connection, schema)
    created = "bumped_at" not in columns
    if created:
        if connection.dialect.name == "postgresql":
            connection.execute(text("SET LOCAL lock_timeout = '10s'"))
            connection.execute(text("SET LOCAL statement_timeout = '60s'"))
        Operations(MigrationContext.configure(connection)).add_column("transport_offers",
            Column("bumped_at", DateTime(timezone=True), nullable=True), schema=schema)
    verify_transport_bump(connection)
    return {"created": created}

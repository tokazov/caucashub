"""Guarded repair of the legacy cargo-only deals.load_id NOT NULL constraint.

Only predeploy/Alembic may call prepare_source. Startup and health call verify_source,
which is read-only. No historical source, price, status or sequence is rewritten.
"""
import json
import re

from sqlalchemy import Integer, inspect, text


class TransportDealSchemaError(RuntimeError):
    pass


def _quoted_schema(value):
    # The name comes from current_schema(), never from a user/CLI argument.
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", value):
        raise TransportDealSchemaError("Transport deal schema has an unsafe namespace")
    return '"' + value + '"'


def _preflight(connection):
    dialect = connection.dialect.name
    if dialect not in ("postgresql", "sqlite"):
        raise TransportDealSchemaError("Transport deal schema requires a supported store")
    schema = connection.execute(text("SELECT current_schema()")).scalar_one() if dialect == "postgresql" else None
    if schema is not None:
        _quoted_schema(schema)
        relation = connection.execute(text(
            "SELECT c.relkind::text AS relkind,c.relispartition,EXISTS (SELECT 1 FROM pg_inherits i "
            "WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) AS inherited "
            "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
            "WHERE n.nspname=:schema AND c.relname='deals'"), {"schema": schema}).one_or_none()
        if relation is None or relation.relkind != "r" or relation.relispartition or relation.inherited:
            raise TransportDealSchemaError("Transport deal schema requires an ordinary deals table")
    inspector = inspect(connection)
    columns = {item["name"]: item for item in inspector.get_columns("deals", schema=schema)}
    for name in ("id", "load_id", "transport_offer_id", "transport_request_id", "response_id"):
        column = columns.get(name)
        if (column is None or not isinstance(column["type"], Integer)
                or str(column["type"]).upper() != "INTEGER"):
            raise TransportDealSchemaError("Transport deal schema has an incompatible source column: " + name)
        if name not in ("id", "load_id") and not column["nullable"]:
            raise TransportDealSchemaError("Transport deal schema has a required alternate source: " + name)
    load = columns["load_id"]
    if load.get("default") is not None or load.get("identity") or load.get("computed"):
        raise TransportDealSchemaError("Transport deal schema has a generated load source")
    if inspector.get_pk_constraint("deals", schema=schema).get("constrained_columns") != ["id"]:
        raise TransportDealSchemaError("Transport deal schema requires the existing deal primary key")
    references = [item for item in inspector.get_foreign_keys("deals", schema=schema)
                  if "load_id" in item["constrained_columns"]]
    if (len(references) != 1 or references[0]["constrained_columns"] != ["load_id"]
            or references[0]["referred_table"] != "loads"
            or references[0]["referred_columns"] != ["id"]
            or references[0].get("referred_schema") not in (None, schema)):
        raise TransportDealSchemaError("Transport deal schema requires the existing load foreign key")
    return schema, columns


def verify_source(connection):
    """Reject a cargo-only legacy schema without applying DDL or reading rows."""
    if connection.dialect.name == "postgresql":
        row = connection.execute(text(
            "SELECT a.atttypid::regtype::text AS data_type,a.attnotnull AS required "
            "FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid "
            "JOIN pg_namespace n ON n.oid=c.relnamespace "
            "WHERE n.nspname=current_schema() AND c.relname='deals' AND c.relkind='r' "
            "AND a.attname='load_id' AND a.attnum>0 AND NOT a.attisdropped")).one_or_none()
    elif connection.dialect.name == "sqlite":
        # Table-valued catalog inspection stays a SELECT, including in health.
        row = connection.execute(text(
            'SELECT lower(type) AS data_type,"notnull" AS required '
            "FROM pragma_table_info('deals') WHERE name='load_id'")).one_or_none()
    else:
        raise TransportDealSchemaError("Transport deal schema requires a supported store")
    if row is None or row.data_type != "integer" or row.required:
        raise TransportDealSchemaError("Transport deal schema still requires deals.load_id")


def _counts(connection, table):
    row = connection.execute(text(
        "SELECT count(*) AS total, "
        "count(CASE WHEN load_id IS NOT NULL THEN 1 END) AS cargo, "
        "count(CASE WHEN transport_offer_id IS NOT NULL THEN 1 END) AS transport "
        "FROM " + table)).one()
    return dict(row._mapping)


def _structure(connection, schema, columns):
    inspector = inspect(connection)
    # PostgreSQL 18 represents NOT NULL in pg_constraint. SQLAlchemy's reflected
    # FK/check/unique/PK/index metadata excludes that one intended change.
    result = {"columns": {name: {key: str(value) if key == "type" else value
                                 for key, value in item.items()
                                 if not (name == "load_id" and key == "nullable")}
                          for name, item in columns.items()}}
    for name, method in (("pk", "get_pk_constraint"), ("fk", "get_foreign_keys"),
                         ("unique", "get_unique_constraints"), ("checks", "get_check_constraints"),
                         ("indexes", "get_indexes")):
        result[name] = getattr(inspector, method)("deals", schema=schema)
    return json.dumps(result, sort_keys=True, default=str)


def prepare_source(connection):
    """Change just nullability inside the caller's bounded release transaction."""
    if not connection.in_transaction():
        raise TransportDealSchemaError("Transport deal repair requires a transaction")
    schema, columns = _preflight(connection)
    table = _quoted_schema(schema) + '."deals"' if schema is not None else '"deals"'
    if columns["load_id"]["nullable"]:
        verify_source(connection)
        return {"changed": False, "observed_counts": _counts(connection, table)}
    if connection.dialect.name == "postgresql":
        connection.execute(text("SET LOCAL lock_timeout = '10s'"))
        connection.execute(text("SET LOCAL statement_timeout = '60s'"))
        connection.execute(text("LOCK TABLE " + table + " IN ACCESS EXCLUSIVE MODE"))
        # Inspect again under the same lock used by the one allowed ALTER.
        schema, columns = _preflight(connection)
    elif not columns["load_id"]["nullable"]:
        # SQLite needs a table rebuild. Never risk a historic-table copy here.
        raise TransportDealSchemaError("Transport deal legacy repair requires PostgreSQL")
    if columns["load_id"]["nullable"]:
        verify_source(connection)
        return {"changed": False, "observed_counts": _counts(connection, table)}
    before, structure = _counts(connection, table), _structure(connection, schema, columns)
    changed = not columns["load_id"]["nullable"]
    if changed:
        connection.execute(text("ALTER TABLE " + table + " ALTER COLUMN load_id DROP NOT NULL"))
    verify_source(connection)
    _, after_columns = _preflight(connection)
    after = _counts(connection, table)
    if before != after or structure != _structure(connection, schema, after_columns):
        raise TransportDealSchemaError("Transport deal repair changed unrelated state")
    return {"changed": changed, "before": before, "after": after}

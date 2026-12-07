"""Add empty explicit legal evidence stores; never infer historic consent."""
import re

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import Boolean, Column, DateTime, Integer, JSON, String, inspect, text


class LegalWorkflowSchemaError(RuntimeError):
    pass


TABLES = ("platform_legal_acceptances", "order_agreement_versions", "order_agreement_confirmations")
FLAG = "legal_workflow_required"


def _namespace(connection):
    if connection.dialect.name == "postgresql":
        schema = connection.execute(text("SELECT current_schema()")).scalar_one()
        if not isinstance(schema, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", schema):
            raise LegalWorkflowSchemaError("Legal workflow has an unsafe namespace")
        return schema
    if connection.dialect.name != "sqlite":
        raise LegalWorkflowSchemaError("Legal workflow requires a supported store")
    return None


def _normal(value):
    # Reflection may add casts, but literal values are case-sensitive data.
    # Never turn an incompatible 'TERMS' or 'terms::text' into 'terms'.
    parts = re.split(r"('(?:''|[^'])*')", str(value))
    return "".join(part if index % 2 else re.sub(r'[\s()"]', "", re.sub(
        r"::(?:character varying|text|boolean)(?:\[\])?", "", part.lower()))
        for index, part in enumerate(parts))


def _ordinary(connection, inspector, schema, table):
    if not inspector.has_table(table, schema=schema):
        raise LegalWorkflowSchemaError("Legal workflow requires an existing table: " + table)
    if connection.dialect.name == "postgresql":
        kind = connection.execute(text(
            "SELECT c.relkind::text,c.relispartition,EXISTS(SELECT 1 FROM pg_inherits i "
            "WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) FROM pg_class c "
            "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=:schema AND c.relname=:table"),
            {"schema": schema, "table": table}).one()
        if kind[0] != "r" or kind[1] or kind[2]:
            raise LegalWorkflowSchemaError("Legal workflow requires ordinary tables")
    elif table in inspector.get_view_names():
        raise LegalWorkflowSchemaError("Legal workflow cannot use a view")


def _integer(column):
    return isinstance(column["type"], Integer) and str(column["type"]).upper() == "INTEGER"


def _source_columns(connection, schema):
    inspector = inspect(connection)
    result = {}
    for table in ("users", "deals"):
        _ordinary(connection, inspector, schema, table)
        columns = {item["name"]: item for item in inspector.get_columns(table, schema=schema)}
        if ("id" not in columns or not _integer(columns["id"])
                or inspector.get_pk_constraint(table, schema=schema).get("constrained_columns") != ["id"]):
            raise LegalWorkflowSchemaError("Legal workflow requires compatible source identifiers")
        result[table] = columns
    return result


def verify_legal_workflow(connection):
    """Catalog-only validation; no client records, repairs or inferred consents."""
    schema, inspector = _namespace(connection), inspect(connection)
    flag = _source_columns(connection, schema)["deals"].get(FLAG)
    if (flag is None or not isinstance(flag["type"], Boolean) or flag["nullable"]
            or _normal(flag.get("default")) not in ("false", "0")
            or flag.get("computed") or flag.get("identity")):
        raise LegalWorkflowSchemaError("Legal workflow flag is missing or incompatible")
    expected = {
        TABLES[0]: {"id": Integer, "user_id": Integer, "document_type": String, "version": String,
                    "content_sha256": String, "locale": String, "accepted_at": DateTime, "snapshot": JSON},
        TABLES[1]: {"id": Integer, "deal_id": Integer, "version": Integer, "snapshot": JSON,
                    "snapshot_sha256": String, "created_by": Integer, "created_at": DateTime},
        TABLES[2]: {"id": Integer, "agreement_id": Integer, "user_id": Integer,
                    "authority_confirmed": Boolean, "confirmed_at": DateTime},
    }
    lengths = {"document_type": 16, "version": 80, "content_sha256": 64, "locale": 2, "snapshot_sha256": 64}
    uniques = {
        TABLES[0]: {"uq_platform_legal_acceptance_user_document_hash": ("user_id", "document_type", "content_sha256")},
        TABLES[1]: {"uq_order_agreement_deal_version": ("deal_id", "version")},
        TABLES[2]: {"uq_order_agreement_confirmation_user": ("agreement_id", "user_id")},
    }
    checks = {
        TABLES[0]: {"ck_platform_legal_acceptance_type": {"document_typein'terms','privacy'", "document_type=anyarray['terms','privacy']"},
            "ck_platform_legal_acceptance_locale": {"localein'ru','ge'", "locale=anyarray['ru','ge']"},
            "ck_platform_legal_acceptance_sha": {"lengthcontent_sha256=64"}},
        TABLES[1]: {"ck_order_agreement_version_positive": {"version>0"},
                   "ck_order_agreement_snapshot_sha": {"lengthsnapshot_sha256=64"}},
        TABLES[2]: {"ck_order_agreement_authority_confirmed": {"authority_confirmed=true"}},
    }
    references = {
        TABLES[0]: {("user_id",): ("users", "id")},
        TABLES[1]: {("deal_id",): ("deals", "id"), ("created_by",): ("users", "id")},
        TABLES[2]: {("agreement_id",): (TABLES[1], "id"), ("user_id",): ("users", "id")},
    }
    for table, fields in expected.items():
        _ordinary(connection, inspector, schema, table)
        if connection.dialect.name == "postgresql":
            constraints = connection.execute(text(
                "SELECT c.convalidated,c.conenforced,c.condeferrable,c.condeferred FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid "
                "JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=:schema AND t.relname=:table"),
                {"schema": schema, "table": table}).all()
            if any(not row[0] or not row[1] for row in constraints):
                raise LegalWorkflowSchemaError("Legal workflow requires validated, enforced constraints")
            if any(row[2] or row[3] for row in constraints):
                raise LegalWorkflowSchemaError("Legal workflow requires non-deferred constraints")
        columns = {item["name"]: item for item in inspector.get_columns(table, schema=schema)}
        if set(columns) != set(fields):
            raise LegalWorkflowSchemaError("Legal workflow has incompatible columns: " + table)
        for name, kind in fields.items():
            column = columns[name]
            compatible = isinstance(column["type"], kind) and not column["nullable"] and not column.get("computed")
            if kind is Integer:
                compatible = compatible and _integer(column)
            elif kind is String:
                compatible = compatible and str(column["type"]).upper().startswith("VARCHAR") and column["type"].length == lengths[name]
            elif kind is DateTime and connection.dialect.name == "postgresql":
                compatible = compatible and column["type"].timezone
            elif kind is JSON:
                compatible = compatible and str(column["type"]).upper() == "JSON"
            if not compatible:
                raise LegalWorkflowSchemaError("Legal workflow has an incompatible column: " + table + "." + name)
            if kind is DateTime:
                if _normal(column.get("default")) not in ("now", "current_timestamp"):
                    raise LegalWorkflowSchemaError("Legal workflow requires timestamp defaults")
            elif name != "id" and (column.get("default") is not None or column.get("identity")):
                raise LegalWorkflowSchemaError("Legal workflow has an unexpected column default")
        if inspector.get_pk_constraint(table, schema=schema).get("constrained_columns") != ["id"]:
            raise LegalWorkflowSchemaError("Legal workflow requires id primary keys")
        identifier = columns["id"]
        if (connection.dialect.name == "postgresql" and not identifier.get("identity")
                and not (identifier.get("default") or "").lower().startswith("nextval(")):
            raise LegalWorkflowSchemaError("Legal workflow requires generated ids")
        actual_unique = {item["name"]: tuple(item["column_names"])
                         for item in inspector.get_unique_constraints(table, schema=schema)}
        if actual_unique != uniques[table]:
            raise LegalWorkflowSchemaError("Legal workflow has incompatible unique constraints")
        actual_checks = {item["name"]: _normal(item["sqltext"])
                         for item in inspector.get_check_constraints(table, schema=schema)}
        if set(actual_checks) != set(checks[table]) or any(actual_checks[name] not in values for name, values in checks[table].items()):
            raise LegalWorkflowSchemaError("Legal workflow has incompatible validation constraints")
        fks = inspector.get_foreign_keys(table, schema=schema)
        if len(fks) != len(references[table]):
            raise LegalWorkflowSchemaError("Legal workflow has incompatible foreign keys")
        for item in fks:
            target = references[table].get(tuple(item["constrained_columns"]))
            options = item.get("options", {})
            if (target is None or item["referred_table"] != target[0] or item["referred_columns"] != [target[1]]
                    or item.get("referred_schema") not in (None, schema) or options.get("deferrable")
                    or str(options.get("ondelete", "NO ACTION")).upper() not in ("NO ACTION", "RESTRICT")
                    or str(options.get("onupdate", "NO ACTION")).upper() not in ("NO ACTION", "RESTRICT")):
                raise LegalWorkflowSchemaError("Legal workflow requires non-destructive foreign keys")
        if any(item.get("unique") and item.get("duplicates_constraint") not in uniques[table]
               for item in inspector.get_indexes(table, schema=schema)):
            raise LegalWorkflowSchemaError("Legal workflow has an unexpected unique index")


def prepare_legal_workflow(connection):
    if not connection.in_transaction():
        raise LegalWorkflowSchemaError("Legal workflow preparation requires a transaction")
    schema, inspector = _namespace(connection), inspect(connection)
    columns = _source_columns(connection, schema)
    present = [FLAG in columns["deals"], *(inspector.has_table(name, schema=schema) for name in TABLES)]
    if any(present) and not all(present):
        raise LegalWorkflowSchemaError("Partial legal workflow schema must be reviewed; nothing was changed")
    created = not any(present)
    if created:
        # SQLite's legacy transaction mode does not BEGIN for DDL. Ensure the
        # caller's rollback really covers this migration's flag and all stores.
        if (connection.dialect.name == "sqlite"
                and not connection.connection.driver_connection.in_transaction):
            connection.exec_driver_sql("BEGIN")
        if connection.dialect.name == "postgresql":
            connection.execute(text("SET LOCAL lock_timeout = '10s'"))
            connection.execute(text("SET LOCAL statement_timeout = '60s'"))
        Operations(MigrationContext.configure(connection)).add_column("deals",
            Column(FLAG, Boolean, nullable=False, server_default=text("false")), schema=schema)
        from app.models.legal import PlatformLegalAcceptance, OrderAgreementVersion, OrderAgreementConfirmation
        for model in (PlatformLegalAcceptance, OrderAgreementVersion, OrderAgreementConfirmation):
            model.__table__.create(connection)
    verify_legal_workflow(connection)
    return {"created": created}

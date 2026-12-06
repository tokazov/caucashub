"""Create the two absent chat stores atomically; never repair existing tables."""
import re

from sqlalchemy import DateTime, Integer, String, Text, inspect, text


class PlatformMessagesSchemaError(RuntimeError):
    pass


TABLES = ("conversations", "chat_messages")


def _namespace(connection):
    if connection.dialect.name == "postgresql":
        schema = connection.execute(text("SELECT current_schema()")).scalar_one()
        if not isinstance(schema, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", schema):
            raise PlatformMessagesSchemaError("Chat schema has an unsafe namespace")
        return schema
    if connection.dialect.name != "sqlite":
        raise PlatformMessagesSchemaError("Chat schema requires a supported store")
    return None


def _integer(column):
    return isinstance(column["type"], Integer) and str(column["type"]).upper() == "INTEGER"


def _normal(value):
    return re.sub(r"[\s()\"']", "", str(value).lower()).removesuffix("::integer")


def verify_platform_messages(connection):
    """Catalog-only strict validation; contains no DDL or customer-row queries."""
    schema, inspector = _namespace(connection), inspect(connection)
    expected = {
        "conversations": {"id": (Integer, False), "transport_request_id": (Integer, True),
            "response_id": (Integer, True), "legacy_deal_id": (Integer, True),
            "shipper_id": (Integer, False), "carrier_id": (Integer, False),
            "shipper_last_read_message_id": (Integer, False), "carrier_last_read_message_id": (Integer, False),
            "created_at": (DateTime, False)},
        "chat_messages": {"id": (Integer, False), "conversation_id": (Integer, False),
            "sender_id": (Integer, False), "text": (Text, False),
            "client_message_id": (String, False), "created_at": (DateTime, False)},
    }
    for table, fields in expected.items():
        if not inspector.has_table(table, schema=schema):
            raise PlatformMessagesSchemaError("Chat schema is missing: " + table)
        if connection.dialect.name == "postgresql":
            kind = connection.execute(text(
                "SELECT c.relkind::text,c.relispartition,EXISTS(SELECT 1 FROM pg_inherits i "
                "WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) AS inherited "
                "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                "WHERE n.nspname=:schema AND c.relname=:table"), {"schema": schema, "table": table}).one()
            if kind[0] != "r" or kind[1] or kind[2]:
                raise PlatformMessagesSchemaError("Chat schema requires ordinary tables")
            constraints = connection.execute(text(
                "SELECT c.convalidated,c.conenforced FROM pg_constraint c "
                "JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace "
                "WHERE n.nspname=:schema AND t.relname=:table"), {"schema": schema, "table": table}).all()
            if any(not row[0] or not row[1] for row in constraints):
                raise PlatformMessagesSchemaError("Chat schema requires validated, enforced constraints")
        elif table in inspector.get_view_names():
            raise PlatformMessagesSchemaError("Chat schema cannot use a view")
        columns = {item["name"]: item for item in inspector.get_columns(table, schema=schema)}
        if set(columns) != set(fields):
            raise PlatformMessagesSchemaError("Chat schema has incompatible columns: " + table)
        for name, (kind, nullable) in fields.items():
            column = columns[name]
            valid = isinstance(column["type"], kind) and column["nullable"] == nullable
            if kind is Integer:
                valid = valid and _integer(column)
            elif kind is Text:
                valid = valid and str(column["type"]).upper() == "TEXT"
            elif kind is String:
                valid = valid and not isinstance(column["type"], Text) and column["type"].length == 36
            elif connection.dialect.name == "postgresql":
                valid = valid and column["type"].timezone
            if not valid or column.get("computed"):
                raise PlatformMessagesSchemaError("Chat schema has an incompatible column: " + table + "." + name)
            if name.endswith("_last_read_message_id"):
                if _normal(column.get("default")) != "0":
                    raise PlatformMessagesSchemaError("Chat schema requires zero read watermarks")
            elif name == "created_at":
                if _normal(column.get("default")) not in ("now", "current_timestamp"):
                    raise PlatformMessagesSchemaError("Chat schema requires an issue timestamp default")
            elif name != "id" and (column.get("default") is not None or column.get("identity")):
                raise PlatformMessagesSchemaError("Chat schema has an unexpected column default")
        if inspector.get_pk_constraint(table, schema=schema).get("constrained_columns") != ["id"]:
            raise PlatformMessagesSchemaError("Chat schema requires generated id primary keys")
        identity = columns["id"]
        if (connection.dialect.name == "postgresql" and not identity.get("identity")
                and not (identity.get("default") or "").lower().startswith("nextval(")):
            raise PlatformMessagesSchemaError("Chat schema requires generated ids")
    unique = {
        "conversations": {("transport_request_id",), ("response_id",), ("legacy_deal_id",)},
        "chat_messages": {("conversation_id", "sender_id", "client_message_id")},
    }
    fks = {
        "conversations": {("transport_request_id",): ("transport_requests", "id"),
            ("response_id",): ("responses", "id"), ("legacy_deal_id",): ("deals", "id"),
            ("shipper_id",): ("users", "id"), ("carrier_id",): ("users", "id")},
        "chat_messages": {("conversation_id",): ("conversations", "id"), ("sender_id",): ("users", "id")},
    }
    checks = {
        "conversations": {
            "ck_conversations_source_one": "casewhentransport_request_idisnotnullthen1else0end+casewhenresponse_idisnotnullthen1else0end+casewhenlegacy_deal_idisnotnullthen1else0end=1",
            "ck_conversations_people": "shipper_id<>carrier_id",
            "ck_conversations_shipper_read": "shipper_last_read_message_id>=0",
            "ck_conversations_carrier_read": "carrier_last_read_message_id>=0"},
        "chat_messages": {"ck_chat_messages_text_length": "lengthtext>=1andlengthtext<=3000"},
    }
    for table in TABLES:
        actual_unique = {tuple(item["column_names"]) for item in inspector.get_unique_constraints(table, schema=schema)}
        if actual_unique != unique[table]:
            raise PlatformMessagesSchemaError("Chat schema has incompatible unique constraints: " + table)
        references = inspector.get_foreign_keys(table, schema=schema)
        if len(references) != len(fks[table]):
            raise PlatformMessagesSchemaError("Chat schema has incompatible foreign keys: " + table)
        for item in references:
            target = fks[table].get(tuple(item["constrained_columns"]))
            options = item.get("options", {})
            if (target is None or item["referred_table"] != target[0] or item["referred_columns"] != [target[1]]
                    or item.get("referred_schema") not in (None, schema)
                    or str(options.get("ondelete", "NO ACTION")).upper() not in ("NO ACTION", "RESTRICT")
                    or str(options.get("onupdate", "NO ACTION")).upper() not in ("NO ACTION", "RESTRICT")
                    or options.get("deferrable")):
                raise PlatformMessagesSchemaError("Chat schema requires non-destructive foreign keys")
        actual_checks = {item["name"]: _normal(item["sqltext"]) for item in inspector.get_check_constraints(table, schema=schema)}
        if actual_checks != checks[table]:
            raise PlatformMessagesSchemaError("Chat schema has incompatible validation constraints: " + table)
    required_indexes = {
        "conversations": {"ix_conversations_shipper_id_id": ["shipper_id", "id"],
                          "ix_conversations_carrier_id_id": ["carrier_id", "id"]},
        "chat_messages": {"ix_chat_messages_conversation_id_id": ["conversation_id", "id"],
                          "ix_chat_messages_sender_created_at": ["sender_id", "created_at"]}}
    for table, definitions in required_indexes.items():
        indexes = {item["name"]: item for item in inspector.get_indexes(table, schema=schema)}
        for name, columns in definitions.items():
            item = indexes.get(name)
            if item is None or item["column_names"] != columns or item.get("unique"):
                raise PlatformMessagesSchemaError("Chat schema is missing a participant/message index")


def prepare_platform_messages(connection):
    if not connection.in_transaction():
        raise PlatformMessagesSchemaError("Chat schema preparation requires a transaction")
    schema, inspector = _namespace(connection), inspect(connection)
    present = [inspector.has_table(name, schema=schema) for name in TABLES]
    if any(present) and not all(present):
        raise PlatformMessagesSchemaError("Partial chat schema must be reviewed; nothing was changed")
    if not any(present):
        for table in ("users", "transport_requests", "responses", "deals"):
            if not inspector.has_table(table, schema=schema):
                raise PlatformMessagesSchemaError("Chat schema requires an existing source table")
            columns = {item["name"]: item for item in inspector.get_columns(table, schema=schema)}
            if ("id" not in columns or not _integer(columns["id"])
                    or inspector.get_pk_constraint(table, schema=schema).get("constrained_columns") != ["id"]):
                raise PlatformMessagesSchemaError("Chat schema requires compatible source identifiers")
        from app.models.conversation import Conversation
        from app.models.chat_message import ChatMessage
        Conversation.__table__.create(connection)
        ChatMessage.__table__.create(connection)
    verify_platform_messages(connection)
    return {"created": not any(present)}

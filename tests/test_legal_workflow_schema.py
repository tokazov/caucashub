"""033 never invents old consent or rewrites historical order/PDF evidence."""
from copy import deepcopy
from datetime import datetime, timezone
import os
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import event, inspect, select, text
from sqlalchemy.schema import CreateTable

from app.database import Base
from app.models.chat_message import ChatMessage
from app.models.conversation import Conversation
from app.models.deal import Deal, DealStatus
from app.models.deal_act_archive import DealActArchive
from app.models.legal import PlatformLegalAcceptance, OrderAgreementVersion, OrderAgreementConfirmation
from app.models.load import Load
from app.services import schema_readiness
from app.services.legal_workflow_schema import (
    FLAG, TABLES, LegalWorkflowSchemaError, prepare_legal_workflow, verify_legal_workflow,
)
from scripts import prepare_loading_period as release
from tests.test_notification_inbox import notification_db  # noqa:F401


MODELS = (PlatformLegalAcceptance, OrderAgreementVersion, OrderAgreementConfirmation)


async def history(ctx):
    async with ctx["engine"].connect() as connection:
        return {table.name: deepcopy((await connection.execute(select(*[
            column for column in table.columns if not (table.name == "deals" and column.name == FLAG)
        ]).order_by(*table.primary_key.columns))).all())
            for table in Base.metadata.sorted_tables if table.name not in TABLES}


async def structure(ctx):
    def catalog(connection):
        inspector = inspect(connection)
        result = {}
        for table in Base.metadata.sorted_tables:
            if table.name in TABLES:
                continue
            indexes = inspector.get_indexes(table.name)
            # SQLite reflects a partial index predicate as a TextClause.
            # Compare the complete SQL, not the object's allocation address.
            for index in indexes:
                options = index.get("dialect_options", {})
                if options.get("sqlite_where") is not None:
                    options["sqlite_where"] = str(options["sqlite_where"])
            result[table.name] = {
                "columns": [column for column in inspector.get_columns(table.name)
                            if not (table.name == "deals" and column["name"] == FLAG)],
                "pk": inspector.get_pk_constraint(table.name), "fk": inspector.get_foreign_keys(table.name),
                "unique": inspector.get_unique_constraints(table.name), "checks": inspector.get_check_constraints(table.name),
                "indexes": indexes}
        return repr(result)
    async with ctx["engine"].connect() as connection:
        return await connection.run_sync(catalog)


async def artifacts(ctx):
    async with ctx["engine"].connect() as connection:
        def present(sync):
            inspector = inspect(sync)
            return [FLAG in {item["name"] for item in inspector.get_columns("deals")},
                    *(inspector.has_table(table) for table in TABLES)]
        return await connection.run_sync(present)


@pytest_asyncio.fixture
async def legacy(notification_db):
    ctx = dict(notification_db)
    shipper, carrier = [ctx["profiles"][key]["id"] for key in ("shipper", "carrier")]
    async with ctx["sessions"]() as db:
        for index, status in enumerate((DealStatus.completed, DealStatus.confirmed)):
            load = Load(user_id=shipper, from_city="Тбилиси", to_city="Батуми", truck_type="tent",
                        weight_kg=1000+index, load_date=datetime.now(timezone.utc), cargo_desc="SYNTHETIC original cargo")
            db.add(load)
            await db.flush()
            deal = Deal(load_id=load.id, shipper_id=shipper, carrier_id=carrier, status=status,
                        agreed_price=123.45+index, currency="GEL", shipper_confirmed=index == 0, carrier_confirmed=index == 0)
            db.add(deal)
            await db.flush()
            if index == 0:
                ctx["deal_id"] = deal.id
                db.add(DealActArchive(deal_id=deal.id, schema_version=1,
                    payload={"synthetic": ["ქართული", "русский"], "nested": {"retain": True}},
                    payload_sha256="a"*64, ru_pdf=b"%PDF-synthetic-RU\x00\xff\n%%EOF", ge_pdf=b"%PDF-synthetic-GE\x01\xfe\n%%EOF",
                    ru_sha256="b"*64, ge_sha256="c"*64))
                conversation = Conversation(legacy_deal_id=deal.id, shipper_id=shipper, carrier_id=carrier)
                db.add(conversation)
                await db.flush()
                db.add(ChatMessage(conversation_id=conversation.id, sender_id=shipper,
                    text="SYNTHETIC retained private history", client_message_id=str(uuid4())))
        await db.commit()
    async with ctx["engine"].begin() as connection:
        for model in reversed(MODELS):
            await connection.run_sync(lambda sync, table=model.__table__: table.drop(sync))
        await connection.execute(text("ALTER TABLE deals DROP COLUMN " + FLAG))
    return ctx


@pytest.mark.asyncio
async def test_real_predeploy_adds_only_empty_legal_stores_and_false_flags_preserving_all_history(legacy):
    ctx = legacy
    before, old_structure = await history(ctx), await structure(ctx)
    await release.prepare_schema(ctx["engine"], verify_application=True)
    assert await history(ctx) == before
    assert await structure(ctx) == old_structure
    async with ctx["engine"].connect() as connection:
        await connection.run_sync(verify_legal_workflow)
        assert (await connection.execute(text("SELECT count(*) FROM deals WHERE legal_workflow_required IS NOT FALSE"))).scalar_one() == 0
        for table in TABLES:
            assert (await connection.execute(text("SELECT count(*) FROM " + table))).scalar_one() == 0


@pytest.mark.asyncio
async def test_repeat_has_no_ddl_or_writes_and_retains_explicit_new_legal_evidence(legacy):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        assert await connection.run_sync(prepare_legal_workflow) == {"created": True}
    async with ctx["sessions"]() as db:
        version = OrderAgreementVersion(deal_id=ctx["deal_id"], version=1,
            snapshot={"synthetic": "explicit evidence"}, snapshot_sha256="d"*64, created_by=ctx["profiles"]["shipper"]["id"])
        db.add_all([version, PlatformLegalAcceptance(user_id=ctx["profiles"]["shipper"]["id"],
            document_type="terms", version="synthetic-v1", content_sha256="e"*64, locale="ge", snapshot={"text": "ქართული"})])
        await db.flush()
        db.add(OrderAgreementConfirmation(agreement_id=version.id, user_id=ctx["profiles"]["shipper"]["id"], authority_confirmed=True))
        await db.commit()
    async with ctx["engine"].connect() as connection:
        before = {model.__tablename__: deepcopy((await connection.execute(model.__table__.select().order_by(model.id))).all()) for model in MODELS}
    old, statements = await history(ctx), []
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute", lambda conn, cursor, statement, *args: statements.append(statement))
    for _ in range(2):
        async with ctx["engine"].begin() as connection:
            assert await connection.run_sync(prepare_legal_workflow) == {"created": False}
    assert not any(sql.lstrip().upper().startswith(("CREATE", "ALTER", "DROP", "UPDATE", "INSERT", "DELETE", "LOCK")) for sql in statements)
    assert await history(ctx) == old
    async with ctx["engine"].connect() as connection:
        assert {model.__tablename__: (await connection.execute(model.__table__.select().order_by(model.id))).all() for model in MODELS} == before


@pytest.mark.asyncio
@pytest.mark.parametrize("partial", ["flag", *TABLES, "all-tables"])
async def test_any_partial_schema_is_rejected_before_any_ddl_or_data_changes(legacy, partial):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        if partial == "flag":
            await connection.execute(text("ALTER TABLE deals ADD COLUMN legal_workflow_required BOOLEAN NOT NULL DEFAULT false"))
        elif partial == "all-tables":
            for model in MODELS:
                await connection.run_sync(lambda sync, table=model.__table__: table.create(sync))
        else:
            await connection.execute(text("CREATE TABLE " + partial + " (id INTEGER PRIMARY KEY)"))
    before, present, statements = await history(ctx), await artifacts(ctx), []
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute", lambda conn, cursor, statement, *args: statements.append(statement))
    with pytest.raises(LegalWorkflowSchemaError, match="Partial"):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_legal_workflow)
    assert not any(sql.lstrip().upper().startswith(("ALTER", "CREATE", "DROP", "UPDATE", "DELETE", "INSERT")) for sql in statements)
    assert await artifacts(ctx) == present and await history(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("definition", ["TEXT NOT NULL DEFAULT 'false'", "BOOLEAN DEFAULT false", "BOOLEAN NOT NULL DEFAULT true"])
async def test_wrong_existing_flag_is_rejected_without_repair(legacy, definition):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(prepare_legal_workflow)
        await connection.execute(text("ALTER TABLE deals DROP COLUMN legal_workflow_required"))
        await connection.execute(text("ALTER TABLE deals ADD COLUMN legal_workflow_required " + definition))
    before = await history(ctx)
    with pytest.raises(LegalWorkflowSchemaError, match="flag"):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_legal_workflow)
    assert await history(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("drift", ["short_version", "hash_width", "json_type", "version_check", "unique", "cascade", "nullable_authority", "timestamp_default", "type_case", "type_cast_literal"])
async def test_existing_incompatible_evidence_store_is_not_repaired(legacy, drift):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.execute(text("ALTER TABLE deals ADD COLUMN legal_workflow_required BOOLEAN NOT NULL DEFAULT false"))
        for model in MODELS:
            ddl = str(CreateTable(model.__table__).compile(dialect=connection.dialect))
            replacements = {
                "short_version": (PlatformLegalAcceptance, "VARCHAR(80)", "VARCHAR(79)"),
                "hash_width": (PlatformLegalAcceptance, "content_sha256 VARCHAR(64)", "content_sha256 VARCHAR(63)"),
                "json_type": (OrderAgreementVersion, "snapshot JSON", "snapshot TEXT"),
                "version_check": (OrderAgreementVersion, "version > 0", "version >= 0"),
                "unique": (OrderAgreementVersion, "UNIQUE (deal_id, version)", "UNIQUE (deal_id, created_by)"),
                "cascade": (OrderAgreementVersion, "REFERENCES deals (id)", "REFERENCES deals (id) ON DELETE CASCADE"),
                "nullable_authority": (OrderAgreementConfirmation, "authority_confirmed BOOLEAN NOT NULL", "authority_confirmed BOOLEAN"),
                "type_case": (PlatformLegalAcceptance, "'terms','privacy'", "'TERMS','privacy'"),
                "type_cast_literal": (PlatformLegalAcceptance, "'terms','privacy'", "'terms::text','privacy'"),
                "timestamp_default": (OrderAgreementConfirmation, "DEFAULT now()" if connection.dialect.name == "postgresql" else "DEFAULT (CURRENT_TIMESTAMP)", "DEFAULT '2000-01-01'")}
            target, original, changed = replacements[drift]
            if model is target:
                assert original in ddl
                ddl = ddl.replace(original, changed)
            await connection.execute(text(ddl))
    before = await history(ctx)
    with pytest.raises(LegalWorkflowSchemaError):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_legal_workflow)
    assert await history(ctx) == before


@pytest.mark.asyncio
async def test_late_real_predeploy_failure_rolls_back_all033ddl_and_synthetic_write(legacy, monkeypatch):
    ctx, original = legacy, schema_readiness.verify_connection
    before = await history(ctx)
    def fail_late(connection):
        original(connection)
        verify_legal_workflow(connection)
        connection.execute(text("UPDATE users SET company_name='SYNTHETIC must roll back' WHERE id=:id"), {"id": ctx["profiles"]["shipper"]["id"]})
        raise schema_readiness.SchemaNotReady("Injected final legal workflow failure")
    monkeypatch.setattr(schema_readiness, "verify_connection", fail_late)
    with pytest.raises(schema_readiness.SchemaNotReady, match="Injected final"):
        await release.prepare_schema(ctx["engine"], verify_application=True)
    assert await artifacts(ctx) == [False]*4
    assert await history(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("missing", ["flag", *TABLES])
async def test_startup_read_only_refuses_missing_legal_schema_without_repair(legacy, missing):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(prepare_legal_workflow)
        # Drop children too when necessary, without CASCADE.
        if missing == "flag":
            await connection.execute(text("ALTER TABLE deals DROP COLUMN legal_workflow_required"))
        else:
            if missing == TABLES[1]:
                await connection.run_sync(lambda sync: OrderAgreementConfirmation.__table__.drop(sync))
            await connection.execute(text("DROP TABLE " + missing))
    before, statements = await history(ctx), []
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute", lambda conn, cursor, statement, *args: statements.append(statement))
    with pytest.raises(schema_readiness.SchemaNotReady):
        async with ctx["engine"].connect() as connection:
            await connection.run_sync(schema_readiness.verify_connection)
    assert statements and all(sql.lstrip().upper().startswith("SELECT") for sql in statements)
    assert await history(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("notification_db", [pytest.param("postgresql", marks=pytest.mark.skipif(not os.environ.get("TEST_POSTGRES_URL"), reason="requires isolated test PostgreSQL"))], indirect=True)
@pytest.mark.parametrize("unsafe_state", ["NOT VALID", "NOT ENFORCED"])
async def test_postgres_untrusted_constraint_is_rejected_not_silently_repaired(legacy, unsafe_state):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(prepare_legal_workflow)
        await connection.execute(text("ALTER TABLE order_agreement_versions DROP CONSTRAINT ck_order_agreement_version_positive"))
        await connection.execute(text("ALTER TABLE order_agreement_versions ADD CONSTRAINT ck_order_agreement_version_positive CHECK(version>0) " + unsafe_state))
    before = await history(ctx)
    with pytest.raises(LegalWorkflowSchemaError, match="validated"):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_legal_workflow)
    assert await history(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("notification_db", [pytest.param("postgresql", marks=pytest.mark.skipif(not os.environ.get("TEST_POSTGRES_URL"), reason="requires isolated test PostgreSQL"))], indirect=True)
async def test_postgres_deferred_uniqueness_is_rejected_not_replaced(legacy):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(prepare_legal_workflow)
        await connection.execute(text("ALTER TABLE platform_legal_acceptances DROP CONSTRAINT uq_platform_legal_acceptance_user_document_hash"))
        await connection.execute(text("ALTER TABLE platform_legal_acceptances ADD CONSTRAINT uq_platform_legal_acceptance_user_document_hash "
            "UNIQUE(user_id,document_type,content_sha256) DEFERRABLE INITIALLY IMMEDIATE"))
    before = await history(ctx)
    with pytest.raises(LegalWorkflowSchemaError, match="non-deferred"):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_legal_workflow)
    assert await history(ctx) == before

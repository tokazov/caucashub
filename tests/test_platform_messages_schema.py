"""Guarded additive chat stores on disposable SQLite and PostgreSQL only."""
from copy import deepcopy
from datetime import datetime, timezone
import os
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import event, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.schema import CreateTable, CreateIndex

from app.database import Base
from app.models.chat_message import ChatMessage
from app.models.conversation import Conversation
from app.models.deal import Deal, DealStatus
from app.models.deal_act_archive import DealActArchive
from app.models.deal_review import DealReview
from app.models.load import Load
from app.models.response import Response
from app.services import schema_readiness
from app.services.notifications import enqueue_event
from app.services.platform_messages_schema import (
    PlatformMessagesSchemaError, prepare_platform_messages, verify_platform_messages,
)
from scripts import prepare_loading_period as release
from tests.test_notification_inbox import notification_db  # noqa: F401


async def history(context):
    async with context["engine"].connect() as connection:
        return {table.name: deepcopy((await connection.execute(table.select().order_by(*table.primary_key.columns))).all())
                for table in Base.metadata.sorted_tables if table.name not in {"conversations", "chat_messages"}}


@pytest_asyncio.fixture
async def legacy(notification_db):
    ctx = dict(notification_db)
    shipper, carrier = [ctx["profiles"][role]["id"] for role in ("shipper", "carrier")]
    async with ctx["sessions"]() as db:
        load = Load(user_id=shipper, from_city="Тбилиси", to_city="Батуми", weight_kg=1500,
                    truck_type="tent", load_date=datetime.now(timezone.utc), cargo_desc="SYNTHETIC retained history")
        db.add(load)
        await db.flush()
        response = Response(load_id=load.id, user_id=carrier, message="SYNTHETIC original response")
        deal = Deal(load_id=load.id, shipper_id=shipper, carrier_id=carrier, status=DealStatus.completed,
                    agreed_price=500, shipper_confirmed=True, carrier_confirmed=True)
        db.add_all([response, deal])
        await db.flush()
        db.add_all([DealReview(deal_id=deal.id, rater_id=shipper, recipient_id=carrier, score=4,
                              comment="SYNTHETIC private review", public_comment=False),
            DealActArchive(deal_id=deal.id, schema_version=1, payload={"synthetic": "keep"},
                payload_sha256="a"*64, ru_pdf=b"%PDF-synthetic-RU", ge_pdf=b"%PDF-synthetic-GE",
                ru_sha256="b"*64, ge_sha256="c"*64)])
        await enqueue_event(db, event_key="synthetic:old:notice", kind="deal_created",
                            recipient_ids=[shipper], actor_id=carrier, data={"deal_id": deal.id})
        await db.commit()
        ctx["response_id"], ctx["deal_id"] = response.id, deal.id
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(lambda sync: ChatMessage.__table__.drop(sync))
        await connection.run_sync(lambda sync: Conversation.__table__.drop(sync))
    return ctx


@pytest.mark.asyncio
async def test_real_predeploy_adds_only_two_empty_stores_and_repeat_preserves_history(legacy):
    ctx = legacy
    before = await history(ctx)
    await release.prepare_schema(ctx["engine"], verify_application=True)
    async with ctx["engine"].connect() as connection:
        await connection.run_sync(verify_platform_messages)
        for table in ("conversations", "chat_messages"):
            assert (await connection.execute(text("SELECT count(*) FROM " + table))).scalar_one() == 0
    statements = []
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute",
                 lambda conn, cursor, statement, *args: statements.append(statement))
    async with ctx["engine"].begin() as connection:
        assert await connection.run_sync(prepare_platform_messages) == {"created": False}
    assert not any(s.lstrip().upper().startswith(("CREATE", "ALTER", "DROP", "INSERT", "UPDATE", "DELETE")) for s in statements)
    assert await history(ctx) == before


@pytest.mark.asyncio
async def test_partial_store_is_rejected_before_any_ddl_or_backfill(legacy):
    ctx, statements = legacy, []
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(lambda sync: Conversation.__table__.create(sync))
    before = await history(ctx)
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute",
                 lambda conn, cursor, statement, *args: statements.append(statement))
    with pytest.raises(PlatformMessagesSchemaError, match="Partial"):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_platform_messages)
    assert not any(s.lstrip().upper().startswith(("CREATE", "ALTER", "DROP", "INSERT", "UPDATE", "DELETE")) for s in statements)
    async with ctx["engine"].connect() as connection:
        assert not await connection.run_sync(lambda sync: inspect(sync).has_table("chat_messages"))
    assert await history(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("drift", ["uuid_width", "text_check", "sender_fk", "missing_index"])
async def test_existing_incompatible_chat_store_is_not_repaired(legacy, drift):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(lambda sync: Conversation.__table__.create(sync))
        ddl = str(CreateTable(ChatMessage.__table__).compile(dialect=connection.dialect))
        if drift == "uuid_width":
            assert "VARCHAR(36)" in ddl
            ddl = ddl.replace("VARCHAR(36)", "VARCHAR(35)")
        elif drift == "text_check":
            assert "length(text) <= 3000" in ddl
            ddl = ddl.replace("length(text) <= 3000", "length(text) <= 2999")
        elif drift == "sender_fk":
            assert "REFERENCES users (id)" in ddl
            ddl = ddl.replace("REFERENCES users (id)", "REFERENCES deals (id)")
        await connection.execute(text(ddl))
        for index in ChatMessage.__table__.indexes:
            if not (drift == "missing_index" and index.name == "ix_chat_messages_conversation_id_id"):
                await connection.execute(CreateIndex(index))
    before = await history(ctx)
    with pytest.raises(PlatformMessagesSchemaError):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_platform_messages)
    assert await history(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("notification_db", [pytest.param("postgresql", marks=pytest.mark.skipif(
    not os.environ.get("TEST_POSTGRES_URL"), reason="requires isolated test PostgreSQL"))], indirect=True)
async def test_unvalidated_postgresql_constraint_is_rejected_without_repair(legacy):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(prepare_platform_messages)
        await connection.execute(text("ALTER TABLE chat_messages DROP CONSTRAINT ck_chat_messages_text_length"))
        await connection.execute(text("ALTER TABLE chat_messages ADD CONSTRAINT ck_chat_messages_text_length "
            "CHECK (length(text) >= 1 AND length(text) <= 3000) NOT VALID"))
    before = await history(ctx)
    with pytest.raises(PlatformMessagesSchemaError, match="validated, enforced"):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_platform_messages)
    async with ctx["engine"].connect() as connection:
        assert (await connection.execute(text("SELECT convalidated FROM pg_constraint "
            "WHERE conrelid='chat_messages'::regclass AND conname='ck_chat_messages_text_length'"))).scalar_one() is False
    assert await history(ctx) == before


@pytest.mark.asyncio
async def test_late_full_predeploy_failure_rolls_back_both_tables_and_keeps_history(legacy, monkeypatch):
    ctx, original = legacy, schema_readiness.verify_connection
    before = await history(ctx)
    def late_failure(connection):
        original(connection)
        verify_platform_messages(connection)
        raise schema_readiness.SchemaNotReady("Injected final chat verification failure")
    monkeypatch.setattr(schema_readiness, "verify_connection", late_failure)
    with pytest.raises(schema_readiness.SchemaNotReady, match="Injected final chat"):
        await release.prepare_schema(ctx["engine"], verify_application=True)
    if ctx["engine"].dialect.name == "postgresql":
        async with ctx["engine"].connect() as connection:
            assert not await connection.run_sync(lambda sync: any(inspect(sync).has_table(name)
                for name in ("conversations", "chat_messages")))
    assert await history(ctx) == before


@pytest.mark.asyncio
async def test_missing_tables_block_read_only_readiness_without_creating_them(legacy):
    ctx, statements = legacy, []
    before = await history(ctx)
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute",
                 lambda conn, cursor, statement, *args: statements.append(statement))
    with pytest.raises(schema_readiness.SchemaNotReady, match="conversations"):
        async with ctx["engine"].connect() as connection:
            await connection.run_sync(schema_readiness.verify_connection)
    assert statements and all(s.lstrip().upper().startswith("SELECT") for s in statements)
    assert await history(ctx) == before


@pytest.mark.asyncio
async def test_sources_text_length_and_retry_uniqueness_are_database_constraints(legacy):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.run_sync(prepare_platform_messages)
    shipper, carrier = [ctx["profiles"][role]["id"] for role in ("shipper", "carrier")]
    async with ctx["sessions"]() as db:
        conversation = Conversation(response_id=ctx["response_id"], shipper_id=shipper, carrier_id=carrier)
        db.add(conversation)
        await db.commit()
        identifier = conversation.id
    for changes in ({}, {"response_id": ctx["response_id"], "legacy_deal_id": ctx["deal_id"]},
                    {"legacy_deal_id": ctx["deal_id"], "carrier_id": shipper},
                    {"legacy_deal_id": ctx["deal_id"], "shipper_last_read_message_id": -1}):
        values = {"shipper_id": shipper, "carrier_id": carrier, **changes}
        with pytest.raises(IntegrityError):
            async with ctx["sessions"]() as db:
                db.add(Conversation(**values))
                await db.commit()
    client_id = str(uuid4())
    async with ctx["sessions"]() as db:
        db.add(ChatMessage(conversation_id=identifier, sender_id=carrier, text="SYNTHETIC original", client_message_id=client_id))
        await db.commit()
    for content, retry_id in (("duplicate", client_id), ("", str(uuid4())), ("x"*3001, str(uuid4()))):
        with pytest.raises(IntegrityError):
            async with ctx["sessions"]() as db:
                db.add(ChatMessage(conversation_id=identifier, sender_id=carrier, text=content, client_message_id=retry_id))
                await db.commit()
    async with ctx["sessions"]() as db:
        rows = list((await db.execute(select(ChatMessage))).scalars())
        assert len(rows) == 1 and rows[0].text == "SYNTHETIC original"

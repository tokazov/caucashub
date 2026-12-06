"""Optional bump timestamps never rewrite synthetic legacy marketplace history."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import os

import pytest
import pytest_asyncio
from sqlalchemy import event, inspect, select, text
from sqlalchemy.ext.asyncio import create_async_engine

from app.database import Base
from app.models.transport_offer import TransportOffer
from app.models.transport_request import TransportRequest
from app.services import schema_readiness
from app.services.transport_bump_schema import (
    TransportBumpSchemaError, prepare_transport_bump, verify_transport_bump,
)
from scripts import prepare_loading_period as release
from tests.test_notification_inbox import notification_db  # noqa: F401


async def snapshots(context):
    async with context["engine"].connect() as connection:
        return {table.name: deepcopy((await connection.execute(select(*[
            column for column in table.columns if not (table.name == "transport_offers" and column.name == "bumped_at")
        ]).order_by(*table.primary_key.columns))).all()) for table in Base.metadata.sorted_tables}


async def catalogue_structure(engine):
    def inspect_structure(connection):
        inspector = inspect(connection)
        return {"columns": [column for column in inspector.get_columns("transport_offers") if column["name"] != "bumped_at"],
            "fk": inspector.get_foreign_keys("transport_offers"), "pk": inspector.get_pk_constraint("transport_offers"),
            "checks": inspector.get_check_constraints("transport_offers"), "unique": inspector.get_unique_constraints("transport_offers"),
            "indexes": inspector.get_indexes("transport_offers")}
    async with engine.connect() as connection:
        # Reflected type objects compare by identity; stable strings compare the definitions.
        return repr(await connection.run_sync(inspect_structure))


@pytest_asyncio.fixture
async def legacy(notification_db):
    ctx = dict(notification_db)
    now = datetime(2026, 12, 6, 10, tzinfo=timezone.utc)
    async with ctx["sessions"]() as db:
        offers = [TransportOffer(user_id=ctx["profiles"]["carrier"]["id"], from_city="Тбилиси", to_city="Батуми",
            truck_type="tent", capacity_kg=10000, available_from=now+timedelta(days=index),
            created_at=now-timedelta(days=5+index), last_confirmed_at=None if index else now,
            price=None if index == 2 else 500, status="canceled" if index == 1 else "active",
            urgent=index == 2, notes="SYNTHETIC preserved " + str(index), is_demo=False) for index in range(3)]
        db.add_all(offers)
        await db.flush()
        db.add(TransportRequest(transport_offer_id=offers[0].id, user_id=ctx["profiles"]["shipper"]["id"], status="pending"))
        await db.commit()
        ctx["offer_id"] = offers[0].id
    async with ctx["engine"].begin() as connection:
        await connection.execute(text("ALTER TABLE transport_offers DROP COLUMN bumped_at"))
    return ctx


@pytest.mark.asyncio
async def test_real_release_adds_only_nullable_timestamp_without_backfill_or_other_changes(legacy):
    ctx = legacy
    before, structure = await snapshots(ctx), await catalogue_structure(ctx["engine"])
    await release.prepare_schema(ctx["engine"], verify_application=True)
    assert await snapshots(ctx) == before
    assert await catalogue_structure(ctx["engine"]) == structure
    async with ctx["engine"].connect() as connection:
        await connection.run_sync(verify_transport_bump)
        column = await connection.run_sync(lambda sync: next(item for item in inspect(sync).get_columns("transport_offers") if item["name"] == "bumped_at"))
        assert column["nullable"] is True and column.get("default") is None
        if connection.dialect.name == "postgresql":
            assert column["type"].timezone is True
        assert (await connection.execute(text("SELECT count(*) FROM transport_offers WHERE bumped_at IS NOT NULL"))).scalar_one() == 0


@pytest.mark.asyncio
async def test_repeat_is_noop_and_retains_a_previously_explicit_bump(legacy):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        assert await connection.run_sync(prepare_transport_bump) == {"created": True}
        await connection.execute(text("UPDATE transport_offers SET bumped_at='2026-12-06 12:30:00+00:00' WHERE id=:id"), {"id": ctx["offer_id"]})
    before, statements = await snapshots(ctx), []
    async with ctx["engine"].connect() as connection:
        expected = (await connection.execute(text("SELECT bumped_at FROM transport_offers WHERE id=:id"), {"id": ctx["offer_id"]})).scalar_one()
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute", lambda conn, cursor, statement, *args: statements.append(statement))
    for _ in range(2):
        async with ctx["engine"].begin() as connection:
            assert await connection.run_sync(prepare_transport_bump) == {"created": False}
    assert not any(statement.lstrip().upper().startswith(("CREATE", "ALTER", "DROP", "UPDATE", "INSERT", "DELETE", "LOCK")) for statement in statements)
    async with ctx["engine"].connect() as connection:
        assert (await connection.execute(text("SELECT bumped_at FROM transport_offers WHERE id=:id"), {"id": ctx["offer_id"]})).scalar_one() == expected
    assert await snapshots(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("definition", ["TEXT", "TIMESTAMP NOT NULL DEFAULT '2000-01-01'", "TIMESTAMP DEFAULT '2000-01-01'"])
async def test_incompatible_existing_column_is_rejected_without_repair(legacy, definition):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.execute(text("ALTER TABLE transport_offers ADD COLUMN bumped_at " + definition))
    before, statements = await snapshots(ctx), []
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute", lambda conn, cursor, statement, *args: statements.append(statement))
    with pytest.raises(TransportBumpSchemaError, match="missing or incompatible"):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_transport_bump)
    assert not any(statement.lstrip().upper().startswith(("ALTER", "CREATE", "DROP", "UPDATE", "DELETE")) for statement in statements)
    assert await snapshots(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("notification_db", [pytest.param("postgresql", marks=pytest.mark.skipif(
    not os.environ.get("TEST_POSTGRES_URL"), reason="requires isolated test PostgreSQL"))], indirect=True)
async def test_postgresql_timestamp_without_timezone_is_not_silently_converted(legacy):
    ctx = legacy
    async with ctx["engine"].begin() as connection:
        await connection.execute(text("ALTER TABLE transport_offers ADD COLUMN bumped_at TIMESTAMP WITHOUT TIME ZONE"))
    before = await snapshots(ctx)
    with pytest.raises(TransportBumpSchemaError):
        async with ctx["engine"].begin() as connection:
            await connection.run_sync(prepare_transport_bump)
    assert await snapshots(ctx) == before


@pytest.mark.asyncio
async def test_late_full_predeploy_failure_rolls_back_addition_and_preserves_rows(legacy, monkeypatch):
    ctx, original = legacy, schema_readiness.verify_connection
    before = await snapshots(ctx)
    def fail_late(connection):
        original(connection)
        verify_transport_bump(connection)
        raise schema_readiness.SchemaNotReady("Injected final bump schema failure")
    monkeypatch.setattr(schema_readiness, "verify_connection", fail_late)
    with pytest.raises(schema_readiness.SchemaNotReady, match="Injected final bump"):
        await release.prepare_schema(ctx["engine"], verify_application=True)
    if ctx["engine"].dialect.name == "postgresql":
        async with ctx["engine"].connect() as connection:
            assert "bumped_at" not in await connection.run_sync(lambda sync: {item["name"] for item in inspect(sync).get_columns("transport_offers")})
    assert await snapshots(ctx) == before


@pytest.mark.asyncio
async def test_read_only_startup_check_rejects_missing_bump_without_creating_it(legacy):
    ctx, statements = legacy, []
    before = await snapshots(ctx)
    event.listen(ctx["engine"].sync_engine, "before_cursor_execute", lambda conn, cursor, statement, *args: statements.append(statement))
    with pytest.raises(schema_readiness.SchemaNotReady, match="transport_offers"):
        async with ctx["engine"].connect() as connection:
            await connection.run_sync(schema_readiness.verify_connection)
    assert statements and all(statement.lstrip().upper().startswith("SELECT") for statement in statements)
    assert await snapshots(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("partial", [False, True])
async def test_absent_or_partial_catalogue_is_not_silently_created_or_repaired(partial):
    engine, statements = create_async_engine("sqlite+aiosqlite:///:memory:"), []
    try:
        if partial:
            async with engine.begin() as connection:
                await connection.execute(text("CREATE TABLE transport_offers (id INTEGER PRIMARY KEY)"))
        event.listen(engine.sync_engine, "before_cursor_execute", lambda conn, cursor, statement, *args: statements.append(statement))
        with pytest.raises(TransportBumpSchemaError, match="existing catalogue|incomplete"):
            async with engine.begin() as connection:
                await connection.run_sync(prepare_transport_bump)
        assert not any(statement.lstrip().upper().startswith(("ALTER", "CREATE", "DROP", "INSERT", "UPDATE", "DELETE")) for statement in statements)
        async with engine.connect() as connection:
            assert await connection.run_sync(lambda sync: inspect(sync).has_table("transport_offers")) is partial
            if partial:
                assert await connection.run_sync(lambda sync: [item["name"] for item in inspect(sync).get_columns("transport_offers")]) == ["id"]
    finally:
        await engine.dispose()

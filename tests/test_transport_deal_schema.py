"""Reproduce the cargo-only production constraint using disposable PostgreSQL.

No production connection, account, request or delivery provider is used.
"""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import os

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import create_async_engine

from app import database
from app.database import Base, get_db
from app.models.deal import Deal, DealStatus
from app.models.deal_act_archive import DealActArchive
from app.models.deal_review import DealReview
from app.models.load import Load
from app.models.transport_offer import TransportOffer
from app.models.transport_request import TransportRequest
from app.routers import transport_requests
from app.services import schema_readiness
from app.services.transport_deal_schema import TransportDealSchemaError, prepare_source, verify_source
from scripts import prepare_loading_period as release
from tests.test_notification_inbox import notification_db  # noqa: F401


PG = pytest.mark.parametrize("notification_db", [pytest.param("postgresql", marks=pytest.mark.skipif(
    not os.environ.get("TEST_POSTGRES_URL"), reason="requires isolated test PostgreSQL"))], indirect=True)
pytestmark = pytest.mark.asyncio


async def rows(engine):
    async with engine.connect() as connection:
        return {table.name: deepcopy((await connection.execute(
            table.select().order_by(*table.primary_key.columns))).all())
                for table in Base.metadata.sorted_tables}


async def nullable(engine):
    async with engine.connect() as connection:
        return await connection.run_sync(lambda sync: next(
            column["nullable"] for column in inspect(sync).get_columns("deals")
            if column["name"] == "load_id"))


@pytest_asyncio.fixture
async def legacy(notification_db):
    context = dict(notification_db)
    ids = {role: profile["id"] for role, profile in context["profiles"].items()}
    now = datetime.now(timezone.utc)
    async with context["sessions"]() as db:
        load = Load(user_id=ids["shipper"], from_city="Тбилиси", to_city="Батуми",
                    weight_kg=3000, truck_type="tent", load_date=now, cargo_desc="Existing cargo history")
        offer = TransportOffer(user_id=ids["carrier"], from_city="Владикавказ", to_city="Тбилиси",
            truck_type="tent", capacity_kg=10000, available_from=now-timedelta(days=30),
            price=Decimal("4000.00"), price_usd=None, status="active", is_demo=False)
        db.add_all([load, offer])
        await db.flush()
        old = Deal(load_id=load.id, shipper_id=ids["shipper"], carrier_id=ids["carrier"],
            status=DealStatus.completed, agreed_price=Decimal("500.00"), currency="GEL",
            act_number="SYNTHETIC-CARGO-HISTORY", notes="Keep historical accounting",
            shipper_confirmed=True, carrier_confirmed=True, completed_at=now)
        request = TransportRequest(transport_offer_id=offer.id, user_id=ids["shipper"], status="pending")
        db.add_all([old, request])
        await db.flush()
        db.add_all([
            DealReview(deal_id=old.id, rater_id=ids["shipper"], recipient_id=ids["carrier"], score=5,
                       comment="Existing private review", public_comment=False),
            DealActArchive(deal_id=old.id, schema_version=1, payload={"synthetic": "old issued payload"},
                payload_sha256="a"*64, ru_pdf=b"%PDF-old-synthetic-RU", ge_pdf=b"%PDF-old-synthetic-GE",
                ru_sha256="b"*64, ge_sha256="c"*64),
        ])
        await db.commit()
        context.update(offer_id=offer.id, request_id=request.id, old_deal_id=old.id)
    async with context["engine"].begin() as connection:
        await connection.execute(text("ALTER TABLE deals ALTER COLUMN load_id SET NOT NULL"))
    app = FastAPI()
    app.include_router(transport_requests.router)

    async def isolated_db():
        async with context["sessions"]() as db:
            yield db

    app.dependency_overrides[get_db] = isolated_db
    async with AsyncClient(transport=ASGITransport(app=app, raise_app_exceptions=False),
                           base_url="http://testserver") as client:
        context["client"] = client
        yield context


@PG
async def test_legacy_accept_rolls_back_then_actual_release_run_repairs_empty_request(legacy, monkeypatch):
    engine, client = legacy["engine"], legacy["client"]
    before = await rows(engine)
    assert await nullable(engine) is False
    with pytest.raises(schema_readiness.SchemaNotReady, match="deals.load_id"):
        async with engine.connect() as connection:
            await connection.run_sync(schema_readiness.verify_connection)
    path = f'/api/transport-requests/{legacy["request_id"]}/accept'
    failed = await client.post(path, headers=legacy["headers"]["carrier"])
    assert failed.status_code == 500
    assert await rows(engine) == before, "Failed insert must roll back pending/taken and the outbox"
    # The same run() called by python -m scripts.prepare_loading_period uses
    # verify_application=True. Only bind its database to this owned fixture.
    monkeypatch.setattr(database, "engine", engine)
    await release.run()
    assert await nullable(engine) is True
    assert await rows(engine) == before
    accepted = await client.post(path, headers=legacy["headers"]["carrier"])
    assert accepted.status_code == 200, accepted.text
    async with legacy["sessions"]() as db:
        deal = await db.get(Deal, accepted.json()["deal_id"])
        request = await db.get(TransportRequest, legacy["request_id"])
        offer = await db.get(TransportOffer, legacy["offer_id"])
        assert deal.load_id is None and deal.transport_offer_id == offer.id
        assert deal.transport_request_id == request.id and deal.status == DealStatus.confirmed
        assert deal.agreed_price == Decimal("4000.00") and deal.currency == "GEL"
        assert request.price is request.weight_kg is request.cargo_description is None
        assert request.status == "accepted" and offer.status == "taken"
    after = await rows(engine)
    for table in before:
        if table not in {"deals", "transport_offers", "transport_requests", "notifications", "notification_deliveries"}:
            assert after[table] == before[table], table
    assert after["deals"][0] == before["deals"][0]
    assert len(after["deals"]) == 2 and len(after["notifications"]) == 2
    assert len(after["notification_deliveries"]) == 4


@PG
async def test_repair_is_repeatable_and_preserves_records_constraints_and_indexes(legacy):
    engine = legacy["engine"]
    before, statements = await rows(engine), []
    async with engine.begin() as connection:
        result = await connection.run_sync(prepare_source)
        assert result == {"changed": True, "before": {"total": 1, "cargo": 1, "transport": 0},
                          "after": {"total": 1, "cargo": 1, "transport": 0}}
    event.listen(engine.sync_engine, "before_cursor_execute",
                 lambda conn, cursor, statement, *args: statements.append(statement))
    for _ in range(2):
        async with engine.begin() as connection:
            result = await connection.run_sync(prepare_source)
        assert result == {"changed": False, "observed_counts": {"total": 1, "cargo": 1, "transport": 0}}
    assert not any(statement.lstrip().upper().startswith(("ALTER TABLE", "LOCK TABLE"))
                   for statement in statements)
    assert await rows(engine) == before
    # The original FK still prevents a cargo deal pointing at a nonexistent load.
    with pytest.raises(IntegrityError):
        async with engine.begin() as connection:
            await connection.execute(text("UPDATE deals SET load_id=999999 WHERE id=:id"),
                                     {"id": legacy["old_deal_id"]})
    assert await rows(engine) == before


@PG
async def test_late_full_release_failure_rolls_back_nullability_and_history(legacy, monkeypatch):
    engine, original = legacy["engine"], schema_readiness.verify_connection
    before = await rows(engine)

    def fail_after_repair(connection):
        original(connection)
        verify_source(connection)
        raise schema_readiness.SchemaNotReady("Injected final verification failure")

    monkeypatch.setattr(schema_readiness, "verify_connection", fail_after_repair)
    with pytest.raises(schema_readiness.SchemaNotReady, match="Injected final"):
        await release.prepare_schema(engine, verify_application=True)
    assert await nullable(engine) is False and await rows(engine) == before


@PG
async def test_noop_release_repair_is_rejected_by_read_only_readiness(legacy, monkeypatch):
    engine, statements = legacy["engine"], []
    before = await rows(engine)
    monkeypatch.setattr(release, "prepare_transport_deal_source", lambda connection: None)
    with pytest.raises(schema_readiness.SchemaNotReady, match="deals.load_id"):
        await release.prepare_schema(engine, verify_application=True)
    event.listen(engine.sync_engine, "before_cursor_execute",
                 lambda conn, cursor, statement, *args: statements.append(statement))
    with pytest.raises(schema_readiness.SchemaNotReady, match="deals.load_id"):
        async with engine.connect() as connection:
            await connection.run_sync(schema_readiness.verify_connection)
    assert statements and all(statement.lstrip().upper().startswith("SELECT") for statement in statements)
    assert await nullable(engine) is False and await rows(engine) == before


@PG
@pytest.mark.parametrize("drift", ["missing_fk", "wrong_type"])
async def test_incompatible_source_is_rejected_before_repair(legacy, drift):
    engine = legacy["engine"]
    async with engine.begin() as connection:
        if drift == "wrong_type":
            await connection.execute(text("ALTER TABLE deals ALTER COLUMN load_id TYPE BIGINT"))
        else:
            name = await connection.run_sync(lambda sync: next(item["name"] for item in
                inspect(sync).get_foreign_keys("deals") if item["constrained_columns"] == ["load_id"]))
            assert name and name.replace("_", "").isalnum()
            await connection.execute(text('ALTER TABLE deals DROP CONSTRAINT "' + name + '"'))
    before = await rows(engine)
    with pytest.raises(TransportDealSchemaError, match="source column|foreign key"):
        async with engine.begin() as connection:
            await connection.run_sync(prepare_source)
    assert await nullable(engine) is False and await rows(engine) == before


async def test_sqlite_current_schema_is_noop_but_legacy_rebuild_is_refused():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
            result = await connection.run_sync(prepare_source)
            assert result["changed"] is False and result["observed_counts"]["total"] == 0
    finally:
        await engine.dispose()
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as connection:
            await connection.execute(text("CREATE TABLE loads (id INTEGER PRIMARY KEY)"))
            await connection.execute(text("CREATE TABLE deals (id INTEGER PRIMARY KEY, load_id INTEGER NOT NULL "
                "REFERENCES loads(id), transport_offer_id INTEGER, transport_request_id INTEGER, response_id INTEGER)"))
        with pytest.raises(TransportDealSchemaError, match="requires PostgreSQL"):
            async with engine.begin() as connection:
                await connection.run_sync(prepare_source)
        assert await nullable(engine) is False
    finally:
        await engine.dispose()

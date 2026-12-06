"""Public HTTP ordering on isolated SQLite/PostgreSQL, without provider I/O."""
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, update

from app.database import get_db
from app.models.transport_offer import TransportOffer
from app.routers import transport
from app.services import listing_freshness
from tests.test_notification_inbox import notification_db  # noqa: F401


# It is already December 6 in Georgia, but still December 5 in UTC.
NOW = datetime(2026, 12, 5, 20, 30, tzinfo=timezone.utc)
CUTOFF = datetime(2026, 12, 5, 20, tzinfo=timezone.utc)
DAY = timedelta(days=1)


@pytest_asyncio.fixture
async def catalog(notification_db, monkeypatch):
    class FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return NOW.astimezone(tz) if tz else NOW.replace(tzinfo=None)

    monkeypatch.setattr(listing_freshness, "datetime", FixedDatetime)
    context = dict(notification_db)
    app = FastAPI()
    app.include_router(transport.router)

    async def isolated_db():
        async with context["sessions"]() as db:
            yield db

    app.dependency_overrides[get_db] = isolated_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        context["client"] = client
        yield context


async def seed(context, *specifications):
    ids = []
    async with context["sessions"]() as db:
        for index, specification in enumerate(specifications):
            values = dict(user_id=context["profiles"]["carrier"]["id"],
                from_city="Тбилиси", to_city="Батуми", truck_type="tent",
                capacity_kg=10000+index, available_from=CUTOFF + DAY, created_at=NOW,
                status="active", is_demo=False, urgent=False)
            values.update(specification)
            row = TransportOffer(**values)
            db.add(row)
            await db.flush()
            # ORM server/Python defaults would replace explicit None on INSERT.
            legacy_nulls = {key: None for key in ("created_at", "urgent")
                            if key in specification and specification[key] is None}
            if legacy_nulls:
                await db.execute(update(TransportOffer).where(TransportOffer.id == row.id)
                                 .values(**legacy_nulls))
            ids.append(row.id)
        await db.commit()
    return ids


async def listing(context, **params):
    response = await context["client"].get("/api/transport/", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def row_ids(result):
    return [row["id"] for row in result["offers"]]


@pytest.mark.asyncio
async def test_current_then_newest_overrides_urgent_without_hiding_history(catalog):
    expired_urgent, current_urgent, newest, expired_newer = await seed(catalog,
        {"available_from": CUTOFF - 10 * DAY, "created_at": NOW - 20 * DAY, "urgent": True},
        {"created_at": NOW - DAY, "urgent": True},
        {"created_at": NOW, "urgent": False},
        {"available_from": CUTOFF - DAY, "created_at": NOW + DAY, "urgent": True})
    async with catalog["sessions"]() as db:
        before = (await db.execute(select(TransportOffer.id, TransportOffer.status,
            TransportOffer.urgent, TransportOffer.available_from, TransportOffer.created_at)
            .order_by(TransportOffer.id))).all()
    result = await listing(catalog)
    assert row_ids(result) == [newest, current_urgent, expired_newer, expired_urgent]
    assert result["total"] == 4
    assert [row["dates_expired"] for row in result["offers"]] == [False, False, True, True]
    assert next(row for row in result["offers"] if row["id"] == current_urgent)["urgent"] is True
    async with catalog["sessions"]() as db:
        after = (await db.execute(select(TransportOffer.id, TransportOffer.status,
            TransportOffer.urgent, TransportOffer.available_from, TransportOffer.created_at)
            .order_by(TransportOffer.id))).all()
    assert after == before


@pytest.mark.asyncio
async def test_legacy_null_creation_and_urgency_are_last_within_their_date_group(catalog):
    legacy, older, newer, expired_legacy, expired_dated = await seed(catalog,
        {"created_at": None, "urgent": None},
        {"created_at": NOW - DAY, "urgent": True},
        {"created_at": NOW, "urgent": None},
        {"created_at": None, "urgent": True, "available_from": CUTOFF - DAY},
        {"created_at": NOW - 30 * DAY, "available_from": CUTOFF - DAY})
    result = await listing(catalog)
    assert row_ids(result) == [newer, older, legacy, expired_dated, expired_legacy]
    assert result["offers"][2]["created_at"] is None


@pytest.mark.asyncio
async def test_availability_interval_end_decides_current_group_and_available_only(catalog):
    interval, future, expired = await seed(catalog,
        {"available_from": CUTOFF - 5 * DAY, "available_to": CUTOFF + DAY,
         "created_at": NOW - DAY},
        {"created_at": NOW},
        {"available_from": CUTOFF - 5 * DAY,
         "available_to": CUTOFF - timedelta(microseconds=1), "created_at": NOW + DAY})
    assert row_ids(await listing(catalog)) == [future, interval, expired]
    current = await listing(catalog, available_only="true")
    assert row_ids(current) == [future, interval] and current["total"] == 2


@pytest.mark.asyncio
async def test_georgian_midnight_includes_exact_cutoff_and_excludes_previous_instant(catalog):
    expired, exact_midnight = await seed(catalog,
        {"available_from": CUTOFF - timedelta(microseconds=1), "created_at": NOW},
        {"available_from": CUTOFF, "created_at": NOW - DAY})
    result = await listing(catalog)
    assert row_ids(result) == [exact_midnight, expired]
    assert [row["dates_expired"] for row in result["offers"]] == [False, True]
    assert row_ids(await listing(catalog, available_only="true")) == [exact_midnight]


@pytest.mark.asyncio
async def test_equal_creation_dates_paginate_by_descending_id_before_limit(catalog):
    ids = await seed(catalog, *({"created_at": NOW} for _ in range(5)),
                     {"created_at": NOW + DAY, "available_from": CUTOFF - DAY})
    expected = list(reversed(ids[:5])) + [ids[5]]
    first = await listing(catalog, limit=2, offset=0)
    second = await listing(catalog, limit=2, offset=2)
    third = await listing(catalog, limit=2, offset=4)
    repeated = await listing(catalog, limit=2, offset=2)
    assert row_ids(first) + row_ids(second) + row_ids(third) == expected
    assert row_ids(repeated) == row_ids(second)
    assert all(page["total"] == 6 for page in (first, second, third))


@pytest.mark.asyncio
async def test_scope_filters_and_active_nondemo_boundary_remain_before_pagination(catalog):
    local, newer_local, international, *_ = await seed(catalog,
        {"created_at": NOW - DAY},
        {"created_at": NOW},
        {"to_city": "Ереван", "created_at": NOW + DAY},
        {"to_city": "Поти", "created_at": NOW + DAY},
        {"truck_type": "ref", "created_at": NOW + DAY},
        {"capacity_kg": 1000, "created_at": NOW + DAY},
        {"status": "canceled", "created_at": NOW + DAY},
        {"status": "taken", "created_at": NOW + DAY},
        {"is_demo": True, "created_at": NOW + DAY})
    params = dict(scope="local", from_city="თბილისი", to_city="Batumi",
                  truck_type="tent", min_cap_kg=5000, limit=1)
    first = await listing(catalog, **params)
    second = await listing(catalog, **params, offset=1)
    assert row_ids(first) == [newer_local] and row_ids(second) == [local]
    assert first["total"] == second["total"] == 2
    abroad = await listing(catalog, scope="intl", from_city="Tbilisi", truck_type="tent")
    assert row_ids(abroad) == [international] and abroad["total"] == 1

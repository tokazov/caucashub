"""Exercise the real routes on isolated DBs with fake delivery channels only."""
import asyncio
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.exc import IntegrityError

from app.models.transport_subscription import ACTIVE_ROUTE_INDEX, TransportSubscription
from app.routers.transport_subscriptions import router
from app.services import notification_channels as ch, transport_matcher
from tests.test_notification_inbox import notification_db  # noqa: F401
from tests.test_notification_preferences import listing

URL = "/api/transport-subscriptions/"
ROUTE = dict(from_city="Тбилиси", to_city="Батуми", notify_email=True, notify_tg=False)
ALIAS = dict(ROUTE, from_city=" თბილისი ", to_city="Batumi")
pytestmark = pytest.mark.asyncio


@pytest_asyncio.fixture
async def routes(notification_db, monkeypatch):
    client = notification_db["client"]
    client._transport.app.include_router(router)
    sent = ch.DeliveryResult("sent", provider_id="fixture")
    mail, tg = AsyncMock(return_value=sent), AsyncMock(return_value=sent)
    monkeypatch.setattr(ch, "send_email", mail)
    monkeypatch.setattr(ch, "send_telegram", tg)
    monkeypatch.setattr(transport_matcher, "_debounce_cache", {})

    async def request(method, row="", data=None, role="shipper"):
        return await client.request(method, URL + str(row), json=data,
                                    headers=notification_db["headers"][role])

    async def delivery(oid, expected):
        mail.reset_mock()
        async with notification_db["sessions"]() as db:
            count = await transport_matcher.notify_transport_subscribers(listing(1, oid), db)
        assert count == expected
        assert [c.args[0] for c in mail.await_args_list] == ["shipper@example.test"] * expected
        tg.assert_not_called()

    return request, delivery


@pytest.mark.parametrize("second", [ROUTE, ALIAS])
async def test_parallel_create_notifies_only_owner_once(routes, second):
    request, delivery = routes
    replies = await asyncio.wait_for(asyncio.gather(
        request("POST", data=ROUTE), request("POST", data=second)), timeout=15)
    assert sorted(r.status_code for r in replies) == [201, 409]
    assert (await request("GET")).json()["total"] == 1
    assert (await request("GET", role="outsider")).json()["total"] == 0
    await delivery(101, 1)
    # The route is still available to other owners and in the reverse direction.
    assert (await request("POST", data=ROUTE, role="outsider")).status_code == 201
    assert (await request("POST", data=dict(ROUTE, from_city="Батуми", to_city="Тбилиси"))).status_code == 201


async def paused(request, data):
    created = await request("POST", data=data)
    assert created.status_code == 201
    key = created.json()["subscription"]["id"]
    assert (await request("PATCH", key, {"is_active": False})).status_code == 200
    return key


@pytest.mark.parametrize("competing", ["create", "resume"])
async def test_parallel_resume_cannot_enable_two_routes(routes, competing):
    request, delivery = routes
    a = await paused(request, ROUTE)
    b = await paused(request, ALIAS) if competing == "resume" else None
    await delivery(102, 0)
    replies = await asyncio.wait_for(asyncio.gather(
        request("PATCH", a, {"is_active": True}),
        request("PATCH", b, {"is_active": True}) if b else request("POST", data=ALIAS)), timeout=15)
    assert sorted(r.status_code for r in replies) in ([200, 409], [201, 409])
    assert sum(r["is_active"] for r in (await request("GET")).json()["subscriptions"]) == 1
    await delivery(103, 1)


async def test_conflict_and_foreign_changes_leave_settings_intact(routes):
    request, delivery = routes
    older = await paused(request, ROUTE)
    latest = (await request("POST", data=ALIAS)).json()["subscription"]["id"]
    before = (await request("GET")).json()
    change = {"is_active": True, "notify_tg": True, "max_weight_t": 3}
    assert (await request("PATCH", older, change)).status_code == 409
    assert (await request("PATCH", latest, {"is_active": False}, "outsider")).status_code == 404
    assert (await request("PATCH", older, change, "outsider")).status_code == 404
    assert (await request("DELETE", latest, role="outsider")).status_code == 404
    assert (await request("GET")).json() == before
    await delivery(104, 1)
    assert (await request("PATCH", latest, {"is_active": False})).status_code == 200
    await delivery(105, 0)
    assert (await request("PATCH", older, {"is_active": True})).status_code == 200
    await delivery(106, 1)


async def test_036_preserves_rows_and_does_not_reactivate_on_rollback(notification_db):
    table = TransportSubscription.__table__
    engine = notification_db["engine"]

    def migrate(connection):
        from importlib.util import module_from_spec, spec_from_file_location
        from pathlib import Path
        path = Path(__file__).resolve().parents[1] / "alembic/versions/036_active_transport_routes.py"
        spec = spec_from_file_location("migration_036", path)
        migration = module_from_spec(spec)
        spec.loader.exec_module(migration)
        migration.op = Operations(MigrationContext.configure(connection))
        migration.op.drop_index(ACTIVE_ROUTE_INDEX, table_name=table.name)
        # Same timestamp, exact and multilingual historical duplicates, an existing pause, a separate owner.
        connection.execute(table.insert(), [
            dict(data, user_id=owner, id=i, is_active=active)
            for i, data, owner, active in [(11, ROUTE, 1, True), (12, ROUTE, 1, True),
                                         (13, ALIAS, 1, True), (14, ROUTE, 1, False), (15, ROUTE, 2, True)]
        ])
        def snapshot():
            return [dict(r) for r in connection.execute(sa.select(table).order_by(table.c.id)).mappings()]

        expected = snapshot()
        for row in expected[:2]:
            row["is_active"] = False
        for action in (migration.upgrade, migration.upgrade, migration.downgrade, migration.upgrade):
            action()
            assert snapshot() == expected
            journal = migration.journal.c
            assert set(connection.execute(sa.select(journal.paused_id, journal.retained_id))) == {(11, 13), (12, 13)}

    async with engine.begin() as connection:
        await connection.run_sync(migrate)
    with pytest.raises(IntegrityError):
        async with engine.begin() as connection:
            await connection.execute(table.insert().values(id=16, user_id=1, is_active=True, **ALIAS))

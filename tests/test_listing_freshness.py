"""Regression tests for expired listings, free pilot, tariff slots and Georgian midnight."""
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker

from app.database import Base, get_db
from app.models.load import Load
from app.models.transport_offer import TransportOffer
from app.models.payment import Payment
from app.models.user import User, UserPlan
from app.routers import admin, loads, payments, responses, subscriptions, users
from app.routers.loads import LoadCreate, LoadUpdate, get_loads
from app.routers.transport import list_transport_offers
from app.routers.stats import get_counters, invalidate_counters_cache
from app.services.listing_freshness import (
    current_load_conditions, listing_day_start, date_is_current,
)
from app.services import exchange_rate, legal_catalog, plan_check, subscription_matcher
from app.services.plan_check import check_loads_limit
from tests.test_legal_workflow import synthetic_bundle
from tests.test_notification_inbox import notification_db  # noqa: F401


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine('sqlite+aiosqlite:///:memory:')
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with async_sessionmaker(engine, expire_on_commit=False)() as session:
        session.add(User(id=1, email='freshness@example.test', hashed_password='unused', role='both'))
        await session.commit()
        yield session
    invalidate_counters_cache()
    await engine.dispose()


def test_georgian_midnight():
    before = datetime(2026, 10, 26, 19, 59, tzinfo=timezone.utc)
    after = before + timedelta(minutes=1)
    assert listing_day_start(before) == datetime(2026, 10, 25, 20, tzinfo=timezone.utc)
    assert listing_day_start(after) == datetime(2026, 10, 26, 20, tzinfo=timezone.utc)
    assert date_is_current(listing_day_start(after), after)
    assert not date_is_current(listing_day_start(after) - timedelta(microseconds=1), after)


@pytest.mark.asyncio
async def test_feed_counter_and_tariff_use_same_current_loads(db):
    cutoff = listing_day_start()
    for i in range(5):
        db.add(Load(user_id=1, from_city='Tbilisi', to_city='Batumi',
                    weight_kg=1000, truck_type='tent',
                    load_date=cutoff - timedelta(days=i+1)))
    today = Load(user_id=1, from_city='Tbilisi', to_city='Batumi',
                 weight_kg=1000, truck_type='tent', load_date=cutoff)
    demo = Load(user_id=1, from_city='Tbilisi', to_city='Batumi',
                weight_kg=1000, truck_type='tent', load_date=cutoff, is_demo=True)
    db.add_all([today, demo])
    await db.commit()
    result = await get_loads(scope=None, from_city=None, to_city=None,
                            truck_type=None, limit=50, offset=0, db=db)
    assert [row['id'] for row in result['loads']] == [today.id]
    count = (await db.execute(select(func.count()).select_from(Load).where(
        Load.user_id == 1, *current_load_conditions()))).scalar_one()
    assert count == 1
    assert check_loads_limit(SimpleNamespace(plan='free'), count)[0]
    invalidate_counters_cache()
    assert (await get_counters(db))['active_loads'] == count
    # Owners keep their history; the filter does not delete or mutate records.
    assert (await db.execute(select(func.count()).select_from(Load))).scalar_one() == 7


@pytest.mark.asyncio
@pytest.mark.parametrize("available_only", [False, True])
async def test_transport_directory_preserves_carriers_with_expired_dates(db, available_only):
    cutoff = listing_day_start()
    def offer(start, end=None, demo=False, status="active"):
        return TransportOffer(user_id=1, from_city='Tbilisi', to_city='Batumi',
            truck_type='tent', capacity_kg=1000, available_from=start,
            available_to=end, is_demo=demo, status=status)
    expired = offer(cutoff-timedelta(days=2), cutoff-timedelta(seconds=1))
    interval = offer(cutoff-timedelta(days=2), cutoff+timedelta(days=1))
    today = offer(cutoff)
    old_single = offer(cutoff-timedelta(days=1))
    future = offer(cutoff+timedelta(days=2))
    demo = offer(cutoff, demo=True)
    canceled = offer(cutoff, status="canceled")
    taken = offer(cutoff, status="taken")
    db.add_all([expired, interval, today, old_single, future, demo, canceled, taken])
    await db.commit()
    # Omit the option to exercise the default used by the Machines tab.
    options = {"available_only": True} if available_only else {}
    result = await list_transport_offers(from_city=None, to_city=None, truck_type=None,
        min_cap_kg=None, limit=50, offset=0, db=db, authorization=None, **options)
    expected = {interval.id, today.id, future.id}
    if not available_only:
        expected |= {expired.id, old_single.id}
    assert result['total'] == len(expected)
    assert {o['id'] for o in result['offers']} == expected
    for row in result['offers']:
        assert row['dates_expired'] == (row['id'] in {expired.id, old_single.id})
        assert row['owner_phone'] is None
        assert row['owner_email'] is None
    # Visibility must never renew dates, delete history, or change user accounts.
    assert (await db.execute(select(func.count()).select_from(TransportOffer))).scalar_one() == 8
    assert (await db.execute(select(func.count()).select_from(User))).scalar_one() == 1
    await db.refresh(expired)
    assert not date_is_current(expired.available_to)


@pytest.mark.parametrize('schema', [LoadCreate, LoadUpdate])
@pytest.mark.parametrize('value', ['', '   ', 'x'*101])
def test_empty_or_overlong_city_rejected(schema, value):
    with pytest.raises(ValidationError):
        schema(from_city=value, to_city='Batumi', weight_kg=1000)

@pytest.mark.asyncio
async def test_can_publish_after_five_expired_loads(db, monkeypatch):
    from fastapi import BackgroundTasks, HTTPException
    from starlette.requests import Request
    from app.routers.loads import create_load
    from app.services import exchange_rate, idempotency, plan_check

    # This boundary belongs to the future metered mode, independent of the free pilot.
    monkeypatch.setattr(plan_check, "platform_fee_mode", lambda: plan_check.PAID_MODE)

    async def rate():
        return 2.7
    async def check(*args, **kwargs):
        return None, False
    async def save(*args, **kwargs):
        return None
    monkeypatch.setattr(exchange_rate, 'get_usd_gel_rate', rate)
    monkeypatch.setattr(idempotency, 'check_idempotency', check)
    monkeypatch.setattr(idempotency, 'save_idempotency', save)
    cutoff = listing_day_start()
    for _ in range(5):
        db.add(Load(user_id=1, from_city='Tbilisi', to_city='Batumi',
            weight_kg=1000, truck_type='tent', load_date=cutoff-timedelta(days=1)))
    await db.commit()
    user = await db.get(User, 1)
    request = Request({'type': 'http', 'headers': []})
    data = LoadCreate(from_city='Tbilisi', to_city='Batumi', weight_kg=1000,
                      price_gel=500, load_date=datetime.now(timezone.utc))
    for _ in range(5):
        await create_load(data, request, BackgroundTasks(), db, user)
    with pytest.raises(HTTPException) as error:
        await create_load(data, request, BackgroundTasks(), db, user)
    assert error.value.status_code == 403
    assert error.value.detail['current'] == 5


# Paid quotas are dormant during the free pilot. Payment providers are mocked.
@pytest.fixture
def pilot_catalog(tmp_path, monkeypatch):
    monkeypatch.delenv("PAYMENTS_ENABLED", raising=False)
    path = tmp_path / "pilot.json"
    path.write_text(json.dumps(synthetic_bundle()), encoding="utf-8")
    monkeypatch.setattr(legal_catalog, "BUNDLE_PATH", path)


def enable_metering(monkeypatch, *, status="published", mode="price_shown_before_order", day="2020-01-01"):
    bundle = synthetic_bundle(status)
    bundle["payment_model"]["platform_fee_mode"] = mode
    bundle["effective_at"] = day
    legal_catalog.BUNDLE_PATH.write_text(json.dumps(bundle), encoding="utf-8")
    monkeypatch.setenv("PAYMENTS_ENABLED", "true")


@pytest.mark.parametrize("config", [
    {"status": "draft"}, {"mode": "free_pilot"}, {"day": "2999-01-01"},
])
def test_historical_payment_flag_cannot_override_free_or_future_terms(pilot_catalog, monkeypatch, config):
    enable_metering(monkeypatch, **config)
    assert plan_check.platform_fee_mode() == "free_pilot"


@pytest.mark.parametrize("flag", [None, "", "false", "typo", "0"])
def test_published_terms_alone_do_not_enable_payments(pilot_catalog, monkeypatch, flag):
    enable_metering(monkeypatch)
    if flag is None:
        monkeypatch.delenv("PAYMENTS_ENABLED")
    else:
        monkeypatch.setenv("PAYMENTS_ENABLED", flag)
    assert plan_check.platform_fee_mode() == "free_pilot"


@pytest.mark.parametrize("plan", [*UserPlan, "unknown"])
def test_pilot_ignores_legacy_limits_without_mutating_entitlements(pilot_catalog, plan):
    user = SimpleNamespace(plan=plan, responses_this_month=101)
    assert plan_check.check_loads_limit(user, 51) == (True, None)
    assert plan_check.check_responses_limit(user) == (True, None)
    assert plan_check.check_subscriptions_limit(user, 21) == (True, None)
    assert plan_check.get_responses_limit(user) == "∞"
    assert (user.plan, user.responses_this_month) == (plan, 101)


@pytest.mark.parametrize("plan,loads_max,reply_max,routes_max", [
    ("free", 5, 10, 1), ("standard", 20, 50, 10), ("pro", 50, 100, 20),
])
def test_explicit_metering_enforces_legacy_boundaries(pilot_catalog, monkeypatch, plan, loads_max, reply_max, routes_max):
    enable_metering(monkeypatch)
    user = SimpleNamespace(plan=plan, responses_this_month=reply_max - 1)
    assert plan_check.check_loads_limit(user, loads_max - 1)[0]
    assert plan_check.check_responses_limit(user)[0]
    assert plan_check.check_subscriptions_limit(user, routes_max - 1)[0]
    user.responses_this_month += 1
    for (ok, error), maximum in [
        (plan_check.check_loads_limit(user, loads_max), loads_max),
        (plan_check.check_responses_limit(user), reply_max),
        (plan_check.check_subscriptions_limit(user, routes_max), routes_max),
    ]:
        assert not ok and error["error"] == "limit_exceeded"
        assert error["limit"] == error["current"] == maximum


@pytest_asyncio.fixture
async def pilot(notification_db, monkeypatch, pilot_catalog):
    ctx = notification_db
    app = FastAPI()
    for module, prefix in ((loads, "/api/loads"), (users, "/api/users"), (subscriptions, ""),
                           (responses, ""), (payments, ""), (admin, "")):
        app.include_router(module.router, prefix=prefix)

    async def isolated_db():
        async with ctx["sessions"]() as db:
            yield db

    app.dependency_overrides[get_db] = isolated_db
    monkeypatch.setattr(exchange_rate, "get_usd_gel_rate", AsyncMock(return_value=2.7))
    monkeypatch.setattr(subscription_matcher, "notify_subscribers", AsyncMock(return_value=0))
    for name in ("_create_tbc_payment", "_create_bog_payment", "_send_payment_email"):
        monkeypatch.setattr(payments, name, AsyncMock(return_value=None))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client, ctx["headers"], ctx["sessions"], ctx["profiles"]


def cargo(day):
    return dict(from_city="Тбилиси", to_city="Батуми", truck_type="tent", weight_kg=1500,
                price_gel=800, load_date=day)


@pytest.mark.asyncio
async def test_sixth_load_renewal_and_eleventh_response_preserve_role_and_duplicate_checks(pilot):
    client, headers, sessions, profiles = pilot
    now = datetime.now(timezone.utc)
    tomorrow = now + timedelta(days=1)
    shipper_id = profiles["shipper"]["id"]
    async with sessions() as db:
        old = Load(user_id=shipper_id, **cargo(now - timedelta(days=2)))
        db.add(old)
        db.add_all(Load(user_id=shipper_id, **cargo(tomorrow)) for _ in range(5))
        carrier = await db.get(User, profiles["carrier"]["id"])
        carrier.responses_this_month = 10
        await db.commit()
        old_id = old.id
    result = await client.post("/api/loads/", headers=headers["shipper"], json=cargo(tomorrow.isoformat()))
    assert result.status_code == 200, result.text
    renewed = await client.put(f"/api/loads/{old_id}", headers=headers["shipper"],
                               json={"load_date": tomorrow.isoformat()})
    assert renewed.status_code == 200, renewed.text
    path = f"/api/responses/load/{old_id}"
    assert (await client.post(path, headers=headers["outsider"], json={})).status_code == 403
    reply = await client.post(path, headers=headers["carrier"], json={"price": 700})
    assert reply.status_code == 200, reply.text
    assert (await client.post(path, headers=headers["carrier"], json={})).status_code == 400
    me = (await client.get("/api/users/me", headers=headers["carrier"])).json()
    assert me["plan"] == "free" and me["platform_fee_mode"] == "free_pilot"
    assert me["responses_limit"] == 0 and me["responses_this_month"] == 10


@pytest.mark.asyncio
async def test_more_than_one_route_but_no_duplicates_or_51st_route(pilot):
    client, headers, _, _ = pilot
    url = "/api/subscriptions/"
    async def create(origin, destination):
        return await client.post(url, headers=headers["carrier"],
                                 json={"from_city": origin, "to_city": destination})

    first = await create("Тбилиси", "Батуми")
    assert first.status_code == 201
    assert first.json()["subscription"]["from_city"] == "Тбилиси"
    assert (await create("Батуми", "Тбилиси")).status_code == 201
    assert (await create("ТБИЛИСИ", "батуми")).status_code == 409
    first_path = url + str(first.json()["subscription"]["id"])
    async def toggle(state):
        return await client.patch(first_path, headers=headers["carrier"], json={"is_active": state})

    assert (await toggle(False)).status_code == 200
    assert (await create("თბილისი", "ბათუმი")).status_code == 201
    assert (await toggle(True)).status_code == 409
    for index in range(47):
        assert (await create(f"Origin {index}", "Batumi")).status_code == 201
    last = await create("Overflow", "Batumi")
    assert last.status_code == 400 and "50" in last.json()["detail"]


@pytest.mark.asyncio
async def test_no_purchase_direct_promotion_or_plan_change_but_legacy_payment_survives(pilot, monkeypatch):
    client, headers, sessions, profiles = pilot
    monkeypatch.setenv("ADMIN_SECRET", "synthetic-pilot-test")
    monkeypatch.setenv("PAYMENTS_ENABLED", "true")
    uid = profiles["shipper"]["id"]
    async with sessions() as db:
        order = Payment(user_id=uid, amount_gel=49, type="plan_pro", status="pending")
        load = Load(user_id=uid, **cargo(datetime.now(timezone.utc)))
        db.add_all([load, order])
        await db.commit()
        load_id, order_id = load.id, order.id
    for kind in payments.PRICES:
        for provider in ("tbc", "bog"):
            payload = {"type": kind, "provider": provider, "payload": {"load_id": load_id}}
            response = await client.post("/api/payments/create", headers=headers["shipper"], json=payload)
            denied = response.json()
            assert denied["enabled"] is False and denied["ok"] is False and denied["code"] == "free_pilot"
            assert "pay_url" not in denied and "payment_id" not in denied
    payments._create_tbc_payment.assert_not_awaited()
    payments._create_bog_payment.assert_not_awaited()
    assert (await client.post(f"/api/loads/{load_id}/promote", headers=headers["shipper"])).status_code == 403
    admin_headers = {"X-Admin-Secret": "synthetic-pilot-test"}
    assert (await client.patch(f"/api/admin/users/{uid}/plan", headers=admin_headers,
                               json={"plan": "pro"})).status_code == 403
    assert (await client.post("/api/users/me/plan", headers=headers["shipper"],
                              json={"plan": "pro", "secret": "synthetic-pilot-test"})).status_code == 403
    async with sessions() as db:
        assert (await db.scalar(select(func.count()).select_from(Payment))) == 1
        assert not (await db.get(Load, load_id)).is_boosted
        assert (await db.get(User, uid)).plan == UserPlan.free
        assert await payments.activate_payment(order_id, db)
        assert not await payments.activate_payment(order_id, db)
    me = (await client.get("/api/users/me", headers=headers["shipper"])).json()
    assert me["plan"] == "pro" and me["responses_limit"] == 0
    history = (await client.get("/api/payments/my", headers=headers["shipper"])).json()
    assert [row["status"] for row in history["payments"]] == ["paid"]
    assert (await client.get("/api/payments/my", headers=headers["outsider"])).json()["payments"] == []


@pytest.mark.asyncio
async def test_paid_mode_still_requires_acceptance_and_supported_plan(pilot, monkeypatch):
    client, headers, _, _ = pilot
    enable_metering(monkeypatch)
    async def purchase(plan):
        return await client.post("/api/payments/create", headers=headers["shipper"], json={"type": plan})

    response = await purchase("plan_pro")
    assert response.status_code == 409 and response.json()["detail"]["code"] == "platform_legal_acceptance_required"
    unsupported = await purchase("plan_business")
    assert unsupported.status_code == 409 and unsupported.json()["detail"]["code"] == "plan_unavailable"
    payments._create_tbc_payment.assert_not_awaited()

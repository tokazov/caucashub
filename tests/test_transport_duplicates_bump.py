"""Owner-scoped deduplication and explicit promotion on disposable SQLite/PG."""
import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock
from types import SimpleNamespace

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
import pytest
import pytest_asyncio
from sqlalchemy import func, select, update

from app.database import get_db
from app.models.transport_offer import TransportOffer
from app.models.transport_request import TransportRequest
from app.routers import transport, transport_requests
from app.services import listing_freshness, transport_matcher, transport_offer_policy as policy
from app.services.route_locations import resolution_token
from app.services.city_identity import CityRegistry
from tests.test_notification_inbox import notification_db  # noqa: F401

pytestmark = pytest.mark.asyncio
NOW = datetime(2026, 12, 6, 8, tzinfo=timezone.utc)
DAY = timedelta(days=1)


@pytest_asyncio.fixture
async def directory(notification_db, monkeypatch):
    context, clock = dict(notification_db), [NOW]
    # Another eligible carrier is needed to prove owner-scoped duplicate detection.
    from app.models.user import User, UserRole
    async with context["sessions"]() as db:
        other = await db.get(User, context["profiles"]["outsider"]["id"])
        other.role = UserRole.both
        await db.commit()
    class FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock[0].astimezone(tz) if tz else clock[0].replace(tzinfo=None)
    monkeypatch.setattr(listing_freshness, "datetime", FixedDatetime)
    monkeypatch.setattr(policy, "now_utc", lambda: clock[0])
    notifications = AsyncMock(return_value=0)
    monkeypatch.setattr(transport_matcher, "notify_transport_subscribers", notifications)
    app = FastAPI()
    app.include_router(transport.router)
    app.include_router(transport_requests.router)
    async def isolated_db():
        async with context["sessions"]() as db:
            yield db
    app.dependency_overrides[get_db] = isolated_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        context.update(client=client, clock=clock, notifications=notifications)
        yield context


def payload(**changes):
    value = {"from_city": "Тбилиси", "to_city": "Батуми", "truck_type": "tent",
             "capacity_kg": 10000, "available_from": (NOW+DAY).isoformat(), "price": 500,
             "notes": "Original offer", "urgent": False}
    value.update(changes)
    return value


async def create(context, role="carrier", **changes):
    return await context["client"].post("/api/transport/", json=payload(**changes), headers=context["headers"][role])


async def seed(context, **changes):
    values = dict(user_id=context["profiles"]["carrier"]["id"], from_city="Тбилиси", to_city="Батуми",
        truck_type="tent", capacity_kg=10000, available_from=NOW+DAY, price=500,
        notes="Legacy business row", status="active", is_demo=False, created_at=NOW-DAY,
        last_confirmed_at=NOW-30*DAY)
    values.update(changes)
    async with context["sessions"]() as db:
        row = TransportOffer(**values)
        db.add(row)
        await db.commit()
        return row.id


async def rows(context):
    async with context["sessions"]() as db:
        return (await db.execute(TransportOffer.__table__.select().order_by(TransportOffer.id))).all()


@pytest.mark.parametrize("origin,destination,body", [("Tbilisi", "Batumi", "tent"),
    ("თბილისი", "ბათუმი", "ტენტი"), ("Тбилиси", "Батуми", "Тент")])
async def test_same_owner_aliases_and_display_differences_cannot_create_duplicates(directory, origin, destination, body):
    first = await create(directory)
    assert first.status_code == 201, first.text
    before = await rows(directory)
    repeated = await create(directory, from_city=origin, to_city=destination, truck_type=body,
                            price=999, notes="Different private note", urgent=True)
    assert repeated.status_code == 409
    assert repeated.json()["detail"] == {"code": "duplicate_transport_offer", "offer_id": first.json()["offer"]["id"]}
    assert "private" not in repeated.text and await rows(directory) == before
    assert directory["notifications"].await_count == 1


async def test_different_owner_route_body_capacity_or_nonoverlap_remain_legitimate(directory):
    assert (await create(directory)).status_code == 201
    for changes in ({"role": "outsider"}, {"to_city": "Кутаиси"}, {"truck_type": "ref"},
                    {"capacity_kg": 9000}, {"available_from": (NOW+3*DAY).isoformat()}):
        response = await create(directory, **changes)
        assert response.status_code == 201, response.text
    public = await directory["client"].get("/api/transport/")
    assert public.json()["total"] == 6


async def test_inclusive_georgian_calendar_ranges_not_raw_timestamps_define_overlap(directory):
    first = await create(directory, available_from="2026-12-07T20:30:00+00:00",
                         available_to="2026-12-10T00:00:00+04:00")
    assert first.status_code == 201
    for start in ("2026-12-08T23:00:00+04:00", "2026-12-10T23:30:00+04:00"):
        duplicate = await create(directory, available_from=start)
        assert duplicate.status_code == 409
    assert (await create(directory, available_from="2026-12-11T00:00:00+04:00")).status_code == 201


async def test_precise_points_are_not_reduced_to_their_city_and_same_pin_deduplicates(directory):
    def point(lat, label):
        return {"kind": "point", "label": label, "label_mode": "custom", "country_iso": "GE",
                "lat": lat, "lon": 44.8, "address": label,
                "resolution_token": resolution_token(lat, 44.8, "GE")}
    assert (await create(directory, from_location=point(41.7, "Склад у ворот"))).status_code == 201
    same = await create(directory, from_location=point(41.7, "საწყობი"), to_city="ბათუმი")
    assert same.status_code == 409
    assert (await create(directory, from_location=point(41.701, "Другой склад"))).status_code == 201
    assert (await create(directory)).status_code == 201, "City-only and a precise pin are different endpoints"


async def test_concurrent_creation_and_identity_edits_are_serialized_by_owner(directory):
    created = await asyncio.wait_for(asyncio.gather(create(directory),
        create(directory, from_city="თბილისი", to_city="Batumi", price=999)), timeout=15)
    assert sorted(response.status_code for response in created) == [201, 409]
    async with directory["sessions"]() as db:
        assert (await db.execute(select(func.count()).select_from(TransportOffer))).scalar_one() == 1
    a = (await create(directory, capacity_kg=9000)).json()["offer"]["id"]
    b = (await create(directory, capacity_kg=11000)).json()["offer"]["id"]
    responses = await asyncio.wait_for(asyncio.gather(*[
        directory["client"].patch(f"/api/transport/{identifier}", json={"capacity_kg": 12000},
            headers=directory["headers"]["carrier"]) for identifier in (a, b)]), timeout=15)
    assert sorted(response.status_code for response in responses) == [200, 409]


async def test_same_offer_cross_field_edits_rebuild_candidate_after_writer_lock(directory, monkeypatch):
    identifier = (await create(directory, capacity_kg=9000)).json()["offer"]["id"]
    conflict = await create(directory, to_city="Кутаиси", capacity_kg=11000)
    assert conflict.status_code == 201
    if directory["engine"].dialect.name == "sqlite":
        original, both_read = policy.lock_owner, asyncio.Event()
        entered = 0
        async def after_both_initial_reads(db, user_id):
            nonlocal entered
            entered += 1
            if entered == 2:
                both_read.set()
            await asyncio.wait_for(both_read.wait(), timeout=5)
            await original(db, user_id)
        monkeypatch.setattr(policy, "lock_owner", after_both_initial_reads)
    responses = await asyncio.wait_for(asyncio.gather(*[
        directory["client"].patch(f"/api/transport/{identifier}", json=changes,
            headers=directory["headers"]["carrier"])
        for changes in ({"to_city": "Kutaisi"}, {"capacity_kg": 11000})]), timeout=15)
    assert sorted(response.status_code for response in responses) == [200, 409]
    async with directory["sessions"]() as db:
        actual = await db.get(TransportOffer, identifier)
        assert (actual.to_city, actual.capacity_kg) in (("Кутаиси", 9000), ("Батуми", 11000))
        assert not (actual.to_city == "Кутаиси" and actual.capacity_kg == 11000)


async def test_public_collapse_precedes_pages_but_owner_and_requests_keep_all_business_rows(directory):
    older = await seed(directory, created_at=NOW-3*DAY, bumped_at=NOW,
                       available_from=datetime(2026, 12, 7, 1, tzinfo=timezone.utc))
    newer = await seed(directory, from_city="თბილისი", to_city="ბათუმი", truck_type="ტენტი",
                       created_at=NOW-DAY, price=900, urgent=True,
                       available_from=datetime(2026, 12, 7, 18, tzinfo=timezone.utc))
    distinct = await seed(directory, truck_type="ref", created_at=NOW-DAY)
    async with directory["sessions"]() as db:
        db.add_all([TransportRequest(transport_offer_id=identifier,
            user_id=directory["profiles"]["shipper"]["id"], status="pending") for identifier in (older, newer)])
        await db.commit()
    before = await rows(directory)
    first = (await directory["client"].get("/api/transport/?limit=1&offset=0")).json()
    second = (await directory["client"].get("/api/transport/?limit=1&offset=1")).json()
    assert first["total"] == second["total"] == 2
    assert first["offers"][0]["id"] == older and first["offers"][0]["duplicate_count"] == 1
    assert second["offers"][0]["id"] == distinct
    mine = (await directory["client"].get("/api/transport/my", headers=directory["headers"]["carrier"])).json()
    assert mine["total"] == 3 and {row["id"] for row in mine["offers"]} == {older, newer, distinct}
    assert next(row for row in mine["offers"] if row["id"] == newer)["duplicate_of_offer_id"] == older
    for identifier in (older, newer):
        requests = await directory["client"].get(f"/api/transport/{identifier}/requests", headers=directory["headers"]["carrier"])
        assert requests.status_code == 200 and requests.json()["total"] == 1
    assert await rows(directory) == before


async def test_legacy_duplicate_metadata_edit_is_allowed_but_new_identity_collision_is_not(directory):
    first, second = await seed(directory), await seed(directory)
    third = await seed(directory, capacity_kg=9000)
    edit = await directory["client"].patch(f"/api/transport/{second}", json={"price": 700, "notes": "Owner edit", "urgent": True},
                                           headers=directory["headers"]["carrier"])
    assert edit.status_code == 200 and edit.json()["offer"]["price"] == 700
    conflict = await directory["client"].patch(f"/api/transport/{second}", json={"capacity_kg": 9000},
                                               headers=directory["headers"]["carrier"])
    assert conflict.status_code == 409 and conflict.json()["detail"]["offer_id"] == third
    assert len(await rows(directory)) == 3


async def test_bump_changes_only_promotion_timestamp_and_reorders_until_24_hour_cooldown(directory):
    older = await seed(directory, created_at=NOW-3*DAY, updated_at=NOW-2*DAY)
    newer = await seed(directory, capacity_kg=9000, created_at=NOW-DAY)
    before = await rows(directory)
    initial = (await directory["client"].get("/api/transport/")).json()["offers"]
    assert [row["id"] for row in initial] == [newer, older] and initial[0]["next_bump_at"] is None
    response = await directory["client"].post(f"/api/transport/{older}/bump", headers=directory["headers"]["carrier"])
    assert response.status_code == 200, response.text
    offer = response.json()["offer"]
    assert offer["bumped_at"] == NOW.isoformat() and offer["next_bump_at"] == (NOW+DAY).isoformat()
    assert offer["can_bump"] is False and offer["availability_status"] == "stale"
    public = (await directory["client"].get("/api/transport/")).json()["offers"]
    assert [row["id"] for row in public] == [older, newer]
    after = await rows(directory)
    assert before[1] == after[1]
    assert {key: value for key, value in before[0]._mapping.items() if key != "bumped_at"} == {
        key: value for key, value in after[0]._mapping.items() if key != "bumped_at"}
    for instant in (NOW, NOW+DAY-timedelta(seconds=1)):
        directory["clock"][0] = instant
        denied = await directory["client"].post(f"/api/transport/{older}/bump", headers=directory["headers"]["carrier"])
        assert denied.status_code == 429 and denied.json()["detail"] == {
            "code": "bump_cooldown", "next_bump_at": (NOW+DAY).isoformat()}
    directory["clock"][0] = NOW+DAY
    assert (await directory["client"].post(f"/api/transport/{older}/bump", headers=directory["headers"]["carrier"])).status_code == 200
    assert directory["notifications"].await_count == 0


@pytest.mark.parametrize("changes", [{"status": "canceled"}, {"status": "taken"}, {"status": "completed"},
    {"is_demo": True}, {"available_from": NOW-2*DAY}])
async def test_bump_requires_owned_current_active_nondemo_offer(directory, changes):
    identifier = await seed(directory, **changes)
    before = await rows(directory)
    foreign = await directory["client"].post(f"/api/transport/{identifier}/bump", headers=directory["headers"]["outsider"])
    assert foreign.status_code == 403
    denied = await directory["client"].post(f"/api/transport/{identifier}/bump", headers=directory["headers"]["carrier"])
    assert denied.status_code == 409 and denied.json()["detail"]["code"] == "transport_offer_not_bumpable"
    assert await rows(directory) == before


async def test_concurrent_bumps_succeed_once_and_expired_rows_never_outrank_current(directory):
    current = await seed(directory)
    expired = await seed(directory, available_from=NOW-2*DAY, bumped_at=NOW+10*DAY, capacity_kg=9000)
    responses = await asyncio.wait_for(asyncio.gather(*[
        directory["client"].post(f"/api/transport/{current}/bump", headers=directory["headers"]["carrier"])
        for _ in range(2)]), timeout=15)
    assert sorted(response.status_code for response in responses) == [200, 429]
    public = (await directory["client"].get("/api/transport/")).json()["offers"]
    assert [row["id"] for row in public] == [current, expired]
    assert public[1]["dates_expired"] is True


@pytest.mark.parametrize("invalid", [0, -1, 201])
async def test_public_and_owner_pagination_rejects_invalid_limits(directory, invalid):
    await seed(directory)
    await seed(directory, capacity_kg=9000)
    for path, headers in (("/api/transport/", {}), ("/api/transport/my", directory["headers"]["carrier"])):
        denied = await directory["client"].get(path, params={"limit": invalid}, headers=headers)
        assert denied.status_code == 422
    valid = (await directory["client"].get("/api/transport/", params={"limit": 1})).json()
    assert len(valid["offers"]) == 1 and valid["total"] == 2


@pytest.mark.parametrize("location", [{"kind": "settlement", "settlement_id": []},
    {"kind": "settlement", "key": {"bad": "value"}}, {"kind": "border_checkpoint", "key": []},
    {"kind": "point", "lat": "unknown", "lon": None}, [],
    {"kind": "settlement", "settlement_id": 42, "key": "ge:batumi"},
    {"kind": "point", "lat": 999, "lon": 44.8, "country_iso": "GE"},
    {"kind": "point", "lat": 41.7, "lon": 44.8, "country_iso": {}},
    {"kind": "border_checkpoint", "key": "unknown-catalog-key"}])
async def test_malformed_or_unresolved_legacy_locations_stay_individually_visible(location):
    registry = CityRegistry()
    registry.by_id[42] = registry.resolve("Тбилиси")
    rows = [SimpleNamespace(id=identifier, user_id=1, from_city="Тбилиси", to_city="Батуми",
        from_city_id=None, to_city_id=None, from_location=location, to_location=None,
        truck_type="tent", capacity_kg=10000, available_from=NOW+DAY, available_to=None)
        for identifier in (1, 2)]
    assert policy.identity(rows[0], registry) is None
    result, hints = policy.collapse(rows, registry)
    assert result == rows and all(hint["duplicate_count"] == 0 for hint in hints.values())



async def confirm_today(context, offer_id, role="carrier", **extra):
    return await context["client"].patch(f"/api/transport/{offer_id}",
        json={"confirm_today": True, **extra}, headers=context["headers"][role])


async def test_confirm_today_uses_tbilisi_day_and_keeps_bump_cooldown(directory):
    # It is 00:05 in Georgia, the previous day in UTC.
    now = directory["clock"][0] = datetime(2026, 12, 6, 20, 5, tzinfo=timezone.utc)
    bumped = now - timedelta(minutes=10)
    identifier = await seed(directory, available_from=NOW-4*DAY, available_to=NOW, bumped_at=bumped)
    client = directory["client"]
    public = "/api/transport/?available_only=true"
    assert (await client.get(public)).json()["total"] == 0
    assert (await client.get("/api/transport/?available_only=false")).json()["total"] == 1
    response = await confirm_today(directory, identifier)
    assert response.status_code == 200, response.text
    offer = response.json()["offer"]
    assert offer["id"] == identifier and offer["status"] == "active"
    assert offer["available_from"].startswith("2026-12-07") and offer["available_to"] is None
    assert offer["availability_status"] == "confirmed" and not offer["dates_expired"]
    assert offer["last_confirmed_at"] == now.isoformat()
    assert offer["bumped_at"] == bumped.isoformat() and not offer["can_bump"]
    assert offer["created_at"].startswith("2026-12-05") and offer["price"] == 500
    assert (await client.get(public)).json()["total"] == 1
    unchanged = await rows(directory)
    assert (await confirm_today(directory, identifier)).status_code == 409
    assert (await client.post(f"/api/transport/{identifier}/bump", headers=directory["headers"]["carrier"])).status_code == 429
    assert await rows(directory) == unchanged and len(unchanged) == 1
    assert directory["notifications"].await_count == 0
    directory["clock"][0] = now + DAY
    assert (await client.get(public)).json()["total"] == 0


async def test_confirm_today_never_overwrites_future_or_ineligible_offers(directory):
    foreign = await seed(directory, available_from=NOW-DAY)
    shipper = await seed(directory, available_from=NOW-DAY, user_id=directory["profiles"]["shipper"]["id"])
    blocked = [await seed(directory, **changes) for changes in (
        {"available_from": NOW+DAY}, {"available_from": NOW-DAY, "available_to": NOW+DAY},
        {"available_from": NOW-DAY, "is_demo": True}, {"available_from": NOW-DAY, "status": "canceled"},
        {"available_from": NOW-DAY, "status": "taken"}, {"available_from": NOW-DAY, "status": "completed"},
        {"available_from": NOW-DAY, "capacity_kg": 100000, "truck_type": "gazel"})]
    before = await rows(directory)
    assert (await confirm_today(directory, foreign, "outsider")).status_code == 403
    assert (await confirm_today(directory, shipper, "shipper")).status_code == 403
    assert (await confirm_today(directory, foreign, price=123)).status_code == 422
    for identifier in blocked:
        assert (await confirm_today(directory, identifier)).status_code in (400, 409, 422)
    assert await rows(directory) == before


async def test_confirm_today_concurrent_legacy_offers_cannot_duplicate(directory):
    ids = [await seed(directory, available_from=NOW-DAY),
           await seed(directory, available_from=NOW-2*DAY, from_city="Tbilisi", to_city="ბათუმი")]
    results = await asyncio.wait_for(asyncio.gather(*(confirm_today(directory, i) for i in ids)), timeout=15)
    assert sorted(r.status_code for r in results) == [200, 409]
    active = next(r.json()["offer"]["id"] for r in results if r.status_code == 200)
    conflict = next(r.json()["detail"] for r in results if r.status_code == 409)
    assert conflict == {"code": "duplicate_transport_offer", "offer_id": active}
    assert len(await rows(directory)) == 2
    assert (await directory["client"].get("/api/transport/?available_only=true")).json()["total"] == 1


async def test_recheck_availability_keeps_dates_and_moderation(directory):
    identifier = await seed(directory, available_from=NOW-3*DAY, available_to=NOW+2*DAY, bumped_at=NOW-DAY)
    path = f"/api/transport/{identifier}"
    client = directory["client"]
    body = {"confirm_availability": True}
    assert (await client.patch(path, json=body, headers=directory["headers"]["outsider"])).status_code == 403
    before = (await rows(directory))[0]
    r = await client.patch(path, json=body, headers=directory["headers"]["carrier"])
    assert r.status_code == 200
    assert r.json()["offer"]["availability_status"] == "confirmed"
    after = (await rows(directory))[0]
    for key in ("id", "user_id", "price", "available_from", "available_to", "created_at", "bumped_at"):
        assert getattr(after, key) == getattr(before, key)
    assert after.last_confirmed_at != before.last_confirmed_at
    owner = directory["headers"]["carrier"]
    for changes in ({"status": "canceled"}, {"is_demo": True}):
        blocked = await seed(directory, **changes)
        assert (await client.patch(f"/api/transport/{blocked}", json=body, headers=owner)).status_code == 409


@pytest.mark.parametrize("renewal", [{"confirm_today": True}, {"available_from": (NOW+DAY).isoformat()}])
async def test_renewal_rechecks_role_and_consent_but_allows_withdrawal(directory, monkeypatch, renewal):
    from app.models.user import User, UserRole
    from app.services import legal_workflow

    identifier = await seed(directory, available_from=NOW-2*DAY)
    path = f"/api/transport/{identifier}"
    headers = directory["headers"]["carrier"]
    client = directory["client"]
    owner = directory["profiles"]["carrier"]["id"]
    before = await rows(directory)
    legal_status = AsyncMock(return_value={"required": True})
    monkeypatch.setattr(legal_workflow, "legal_status", legal_status)

    denied = await client.patch(path, json=renewal, headers=headers)
    assert denied.status_code == 409 and denied.json()["detail"]["code"] == "platform_legal_acceptance_required"
    assert await rows(directory) == before
    legal_status.return_value = {"required": False}
    async with directory["sessions"]() as db:
        user = await db.get(User, owner)
        user.role = UserRole.shipper
        await db.commit()
    denied = await client.patch(path, json=renewal, headers=headers)
    assert denied.status_code == 403 and denied.json()["detail"]["code"] == "carrier_role_required"
    assert await rows(directory) == before
    legal_status.return_value = {"required": True}
    withdrawn = await client.patch(path, json={"status": "canceled"}, headers=headers)
    assert withdrawn.status_code == 200
    row, = await rows(directory)
    assert row.status == "canceled" and row.last_confirmed_at == before[0].last_confirmed_at
    directory["notifications"].assert_not_awaited()

"""Creation capabilities and validated cargo on disposable databases only."""
from datetime import datetime, timedelta, timezone
import asyncio
import json
import os
from unittest.mock import AsyncMock
from uuid import uuid4

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
import pytest
import pytest_asyncio
from sqlalchemy import func, select, text

from app.database import get_db
from app.models.chat_message import ChatMessage
from app.models.deal import Deal
from app.models.load import Load
from app.models.notification import Notification
from app.models.response import Response
from app.models.transport_offer import TransportOffer
from app.models.transport_request import TransportRequest
from app.models.user import User, UserRole
from app.routers import auth, conversations, loads, responses, transport, transport_requests, users
from app.services import exchange_rate, subscription_matcher, telegram_notify, transport_matcher
from tests.test_notification_inbox import notification_db  # noqa: F401


@pytest_asyncio.fixture
async def business(notification_db, monkeypatch):
    ctx = dict(notification_db)
    app = FastAPI()
    for router, prefix in ((auth.router, "/api/auth"), (users.router, "/api/users"),
            (loads.router, "/api/loads"), (responses.router, ""), (transport.router, ""),
            (transport_requests.router, ""), (conversations.router, "")):
        app.include_router(router, prefix=prefix)
    async def isolated_db():
        async with ctx["sessions"]() as db:
            yield db
    app.dependency_overrides[get_db] = isolated_db
    for name in ("_check_brute_force", "_check_brute_force_generic"):
        monkeypatch.setattr(auth, name, lambda *args, **kwargs: None)
    monkeypatch.setattr(exchange_rate, "get_usd_gel_rate", AsyncMock(return_value=2.7))
    monkeypatch.setattr(subscription_matcher, "notify_subscribers", AsyncMock(return_value=0))
    monkeypatch.setattr(transport_matcher, "notify_transport_subscribers", AsyncMock(return_value=0))
    monkeypatch.setattr(telegram_notify, "notify_owner_new_user", AsyncMock())
    monkeypatch.setattr(telegram_notify, "send_tg_message", AsyncMock(return_value=True))
    monkeypatch.setattr(responses, "send_email", AsyncMock())
    async with ctx["sessions"]() as db:
        owner = await db.get(User, ctx["profiles"]["shipper"]["id"])
        owner.role = UserRole.both
        load = Load(user_id=owner.id, from_city="Тбилиси", to_city="Батуми", truck_type="tent",
                    weight_kg=1500, load_date=datetime.now(timezone.utc)+timedelta(days=2), cargo_desc="Synthetic existing cargo")
        offer = TransportOffer(user_id=owner.id, from_city="Тбилиси", to_city="Батуми", truck_type="tent",
                    capacity_kg=3500, available_from=datetime.now(timezone.utc)+timedelta(days=2), status="active", is_demo=False)
        db.add_all([load, offer])
        await db.commit()
        ctx["load_id"], ctx["offer_id"] = load.id, offer.id
    async with AsyncClient(transport=ASGITransport(app=app, raise_app_exceptions=False), base_url="http://testserver") as client:
        ctx["client"] = client
        yield ctx


def cargo():
    return {"from_city": "Тбилиси", "to_city": "Кутаиси", "truck_type": "tent", "weight_kg": 1200,
            "load_date": (datetime.now(timezone.utc)+timedelta(days=2)).isoformat(), "cargo_desc": "Synthetic shipment", "price_gel": 500}


def offer():
    return {"from_city": "Тбилиси", "to_city": "Кутаиси", "truck_type": "tent", "capacity_kg": 10000,
            "available_from": (datetime.now(timezone.utc)+timedelta(days=2)).isoformat()}


def request_data(**changes):
    return {"cargo_description": "Строительные материалы", "weight_kg": 1500, **changes}


async def set_role(ctx, role, party="carrier"):
    async with ctx["sessions"]() as db:
        user = await db.get(User, ctx["profiles"][party]["id"])
        user.role = UserRole(role)
        await db.commit()


async def totals(ctx):
    async with ctx["sessions"]() as db:
        return {model.__tablename__: (await db.execute(select(func.count()).select_from(model))).scalar_one()
                for model in (Load, TransportOffer, Response, TransportRequest, Deal, Notification)}


@pytest.mark.asyncio
@pytest.mark.parametrize("role", ["shipper", "carrier", "both"])
@pytest.mark.parametrize("action,required,success", [("load", "shipper", 200), ("request", "shipper", 201),
                                                    ("offer", "carrier", 201), ("response", "carrier", 200)])
async def test_three_roles_by_four_creation_capabilities_use_current_database_role(business, role, action, required, success):
    ctx = business
    # The JWT was created before this change: role authorization must read DB state.
    await set_role(ctx, role)
    before = await totals(ctx)
    path, body = {"load": ("/api/loads/", cargo()), "offer": ("/api/transport/", offer()),
                  "request": (f"/api/transport/{ctx['offer_id']}/request", request_data()),
                  "response": (f"/api/responses/load/{ctx['load_id']}", {"price_usd": 100, "message": "Ready"})}[action]
    response = await ctx["client"].post(path, json=body, headers=ctx["headers"]["carrier"])
    if role in (required, "both"):
        assert response.status_code == success, response.text
    else:
        assert response.status_code == 403, response.text
        assert response.json()["detail"]["code"] == required + "_role_required"
        assert await totals(ctx) == before, "Denied creation must not leave a listing/request/notice"


@pytest.mark.asyncio
async def test_profile_role_persists_with_same_token_and_after_real_login_and_omission_preserves_it(business):
    ctx, headers = business, business["headers"]["carrier"]
    async with ctx["sessions"]() as db:
        user = await db.get(User, ctx["profiles"]["carrier"]["id"])
        user.hashed_password = auth.hash_password("RoleValidation39!")
        await db.commit()
    for role in ("shipper", "both", "carrier"):
        changed = await ctx["client"].put("/api/users/me", json={"role": role}, headers=headers)
        assert changed.status_code == 200 and changed.json()["role"] == role, changed.text
        profile = await ctx["client"].get("/api/users/me", headers=headers)
        assert profile.json()["role"] == role
    omitted = await ctx["client"].put("/api/users/me", json={"company_name": "New synthetic label"}, headers=headers)
    assert omitted.status_code == 200 and omitted.json()["role"] == "carrier"
    login = await ctx["client"].post("/api/auth/login", json={"email": ctx["profiles"]["carrier"]["email"], "password": "RoleValidation39!"})
    assert login.status_code == 200, login.text
    refreshed = await ctx["client"].get("/api/users/me", headers={"Authorization": "Bearer " + login.json()["token"]})
    assert refreshed.status_code == 200 and refreshed.json()["role"] == "carrier"


@pytest.mark.asyncio
@pytest.mark.parametrize("invalid", [None, "admin", "Carrier", True, 12, {}, []])
async def test_invalid_profile_role_is_atomic_with_other_fields(business, invalid):
    ctx, headers = business, business["headers"]["carrier"]
    before = (await ctx["client"].get("/api/users/me", headers=headers)).json()
    response = await ctx["client"].put("/api/users/me", json={"role": invalid, "company_name": "MUST NOT SAVE"}, headers=headers)
    assert response.status_code == 422, response.text
    after = (await ctx["client"].get("/api/users/me", headers=headers)).json()
    assert after["role"] == before["role"] and after["company_name"] == before["company_name"]


@pytest.mark.asyncio
@pytest.mark.parametrize("invalid", [
    {}, {"cargo_description": ""}, {"cargo_description": "   "}, {"cargo_description": None},
    {"cargo_description": "x"*2001}, {"weight_kg": None}, {"weight_kg": 0}, {"weight_kg": -1},
    {"weight_kg": True}, {"weight_kg": "NaN"}, {"weight_kg": "Infinity"}, {"weight_kg": 3500.01},
    {"price": -1}, {"price": "Infinity"}, {"price": "NaN"}, {"message": "x"*2001},
])
async def test_new_transport_request_requires_valid_cargo_and_weight_without_partial_writes(business, invalid):
    ctx = business
    await set_role(ctx, "shipper")
    before = await totals(ctx)
    body = invalid if invalid == {} else request_data(**invalid)
    response = await ctx["client"].post(f"/api/transport/{ctx['offer_id']}/request", json=body, headers=ctx["headers"]["carrier"])
    assert response.status_code == 422, response.text
    assert await totals(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("alias,canonical", [
    ("shipper_person", "shipper"), ("shipper_company", "shipper"), ("shipper", "shipper"),
    ("carrier", "carrier"), ("both", "both"), (None, "carrier"),
])
async def test_registration_returns_canonical_role_and_immediate_creation_works_without_relogin(business, alias, canonical):
    ctx = business
    credentials = {"email": f"registration-role-{alias or 'default'}@example.test", "password": "SyntheticRoleRegistration42!"}
    payload = {**credentials, "company_name": "Synthetic registered account", "phone": "+995599776600"}
    if alias is not None:
        payload["role"] = alias
    registered = await ctx["client"].post("/api/auth/register", json=payload)
    assert registered.status_code == 200, registered.text
    account = registered.json()
    assert account["role"] == canonical
    headers = {"Authorization": "Bearer " + account["token"]}
    # This action must succeed using the original registration token before
    # login/profile refresh; the response supplies the frontend's initial role.
    created = await ctx["client"].post("/api/loads/" if canonical in ("shipper", "both") else "/api/transport/",
        json=cargo() if canonical in ("shipper", "both") else offer(), headers=headers)
    assert created.status_code == (200 if canonical in ("shipper", "both") else 201), created.text
    me = await ctx["client"].get("/api/users/me", headers=headers)
    assert me.status_code == 200 and me.json()["role"] == canonical
    logged_in = await ctx["client"].post("/api/auth/login", json=credentials)
    assert logged_in.status_code == 200 and logged_in.json()["role"] == canonical, logged_in.text
    me_after_login = await ctx["client"].get("/api/users/me",
        headers={"Authorization": "Bearer " + logged_in.json()["token"]})
    assert me_after_login.json()["role"] == canonical
    async with ctx["sessions"]() as db:
        assert (await db.get(User, account["user_id"])).role.value == canonical


@pytest.mark.asyncio
@pytest.mark.parametrize("field,value", [("weight_kg", float("nan")), ("weight_kg", float("inf")), ("price", float("nan"))])
async def test_nonfinite_raw_json_is_rejected_safely_without_server_error_or_rows(business, field, value):
    ctx = business
    await set_role(ctx, "shipper")
    before = await totals(ctx)
    response = await ctx["client"].post(f"/api/transport/{ctx['offer_id']}/request", headers={**ctx["headers"]["carrier"], "Content-Type": "application/json"},
        content=json.dumps(request_data(**{field: value})))
    assert response.status_code == 422, response.text
    assert await totals(ctx) == before


@pytest.mark.asyncio
async def test_vehicle_is_legitimate_cargo_description_is_trimmed_and_zero_price_allowed(business):
    ctx = business
    await set_role(ctx, "both")
    response = await ctx["client"].post(f"/api/transport/{ctx['offer_id']}/request", headers=ctx["headers"]["carrier"],
        json=request_data(cargo_description="  Автомобиль Mitsubishi для перевозки  ", weight_kg=3500, price=0, message="x"*2000))
    assert response.status_code == 201, response.text
    data = response.json()["request"]
    assert data["cargo_description"] == "Автомобиль Mitsubishi для перевозки" and data["weight_kg"] == 3500
    assert data["price"] == 0
    async with ctx["sessions"]() as db:
        stored = await db.get(TransportRequest, data["id"])
        assert stored.cargo_description == data["cargo_description"] and len(stored.message) == 2000


@pytest.mark.asyncio
async def test_new_cargo_description_accepts_exact_trimmed_2000_character_limit(business):
    ctx = business
    await set_role(ctx, "shipper")
    response = await ctx["client"].post(f"/api/transport/{ctx['offer_id']}/request", headers=ctx["headers"]["carrier"],
        json=request_data(cargo_description=" " + "ა"*2000 + " "))
    assert response.status_code == 201 and response.json()["request"]["cargo_description"] == "ა"*2000, response.text


@pytest.mark.asyncio
async def test_legacy_pending_request_without_cargo_still_reads_and_cancels_after_role_change(business):
    ctx = business
    async with ctx["sessions"]() as db:
        old = TransportRequest(transport_offer_id=ctx["offer_id"], user_id=ctx["profiles"]["carrier"]["id"], status="pending")
        db.add(old)
        await db.commit()
        identifier = old.id
    # The original requester now chooses carrier-only; this must not hide history.
    await set_role(ctx, "carrier")
    own = await ctx["client"].get("/api/transport-requests/my", headers=ctx["headers"]["carrier"])
    assert own.status_code == 200 and own.json()["requests"][0]["cargo_description"] is None
    canceled = await ctx["client"].delete(f"/api/transport-requests/{identifier}", headers=ctx["headers"]["carrier"])
    assert canceled.status_code == 200 and canceled.json()["status"] == "canceled"


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ["transport", "cargo"])
async def test_existing_acceptance_and_chat_remain_available_after_both_roles_change(business, source):
    ctx = business
    owner, peer = ctx["profiles"]["shipper"]["id"], ctx["profiles"]["carrier"]["id"]
    async with ctx["sessions"]() as db:
        row = (TransportRequest(transport_offer_id=ctx["offer_id"], user_id=peer, status="pending") if source == "transport"
               else Response(load_id=ctx["load_id"], user_id=peer, status="pending", message="Legacy response"))
        db.add(row)
        await db.commit()
        identifier = row.id
    # Owner switches away from the role that originally published this source.
    await set_role(ctx, "shipper" if source == "transport" else "carrier", "shipper")
    await set_role(ctx, "carrier" if source == "transport" else "shipper", "carrier")
    path = f"/api/transport-requests/{identifier}/accept" if source == "transport" else f"/api/responses/accept/{identifier}"
    accepted = await ctx["client"].post(path, headers=ctx["headers"]["shipper"])
    assert accepted.status_code == 200, accepted.text
    opened = await ctx["client"].post("/api/conversations", json={"deal_id": accepted.json()["deal_id"]}, headers=ctx["headers"]["carrier"])
    assert opened.status_code == 200 and opened.json()["conversation"]["can_send"] is True, opened.text
    conversation_id = opened.json()["conversation"]["id"]
    sent = await ctx["client"].post(f"/api/conversations/{conversation_id}/messages", headers=ctx["headers"]["carrier"],
        json={"text": "Уточнение по прежней сделке", "client_message_id": str(uuid4())})
    assert sent.status_code == 201, sent.text
    history = await ctx["client"].get(f"/api/conversations/{conversation_id}/messages", headers=ctx["headers"]["shipper"])
    assert history.status_code == 200 and len(history.json()["messages"]) == 1


@pytest.mark.asyncio
async def test_creation_rechecks_role_after_authenticated_snapshot_before_write(business, monkeypatch):
    ctx, entered, release = business, asyncio.Event(), asyncio.Event()
    await set_role(ctx, "both")
    original = loads.lock_active_user
    async def held_role_check(db, identifier):
        entered.set()
        await release.wait()
        return await original(db, identifier)
    monkeypatch.setattr(loads, "lock_active_user", held_role_check)
    before = await totals(ctx)
    creating = asyncio.create_task(ctx["client"].post("/api/loads/", json=cargo(), headers=ctx["headers"]["carrier"]))
    try:
        await asyncio.wait_for(entered.wait(), timeout=10)
        changed = await ctx["client"].put("/api/users/me", json={"role": "carrier"}, headers=ctx["headers"]["carrier"])
        assert changed.status_code == 200 and changed.json()["role"] == "carrier", changed.text
    finally:
        release.set()
    response = await asyncio.wait_for(creating, timeout=15)
    assert response.status_code == 403 and response.json()["detail"]["code"] == "shipper_role_required"
    assert await totals(ctx) == before


@pytest.mark.asyncio
@pytest.mark.parametrize("notification_db", [pytest.param("postgresql", marks=pytest.mark.skipif(
    not os.environ.get("TEST_POSTGRES_URL"), reason="requires isolated test PostgreSQL"))], indirect=True)
async def test_two_both_role_owners_can_cross_request_without_user_fk_deadlock(business, monkeypatch):
    ctx = business
    await set_role(ctx, "both")
    async with ctx["sessions"]() as db:
        other_offer = TransportOffer(user_id=ctx["profiles"]["carrier"]["id"], from_city="Тбилиси", to_city="Батуми",
            truck_type="tent", capacity_kg=3500, available_from=datetime.now(timezone.utc)+timedelta(days=2), status="active", is_demo=False)
        db.add(other_offer)
        await db.commit()
        other_offer_id = other_offer.id
    # Pair locks intentionally serialize these operations. Align the real
    # lock attempts, rather than waiting for two transactions inside that lock.
    original, arrived, gate = transport_requests.lock_active_user, 0, asyncio.Event()
    async def align_participant_locks(*args, **kwargs):
        nonlocal arrived
        arrived += 1
        if arrived == 2:
            gate.set()
        await asyncio.wait_for(gate.wait(), timeout=10)
        return await original(*args, **kwargs)
    monkeypatch.setattr(transport_requests, "lock_active_user", align_participant_locks)
    replies = await asyncio.wait_for(asyncio.gather(
        ctx["client"].post(f"/api/transport/{ctx['offer_id']}/request", json=request_data(), headers=ctx["headers"]["carrier"]),
        ctx["client"].post(f"/api/transport/{other_offer_id}/request", json=request_data(), headers=ctx["headers"]["shipper"])), timeout=25)
    assert [response.status_code for response in replies] == [201, 201], [response.text for response in replies]
    assert arrived == 2
    counts = await totals(ctx)
    assert counts["transport_requests"] == counts["notifications"] == 2 and counts["deals"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("notification_db", [pytest.param("postgresql", marks=pytest.mark.skipif(
    not os.environ.get("TEST_POSTGRES_URL"), reason="requires isolated test PostgreSQL"))], indirect=True)
@pytest.mark.parametrize("new_source", ["transport", "cargo"])
async def test_new_request_or_response_and_existing_chat_commit_without_user_lock_deadlock(business, monkeypatch, new_source):
    ctx = business
    await set_role(ctx, "both")
    async with ctx["sessions"]() as db:
        # The historical conversation uses a different source from the new
        # business operation, but the same lower/higher-id participants.
        old = (Response(load_id=ctx["load_id"], user_id=ctx["profiles"]["carrier"]["id"], status="pending")
               if new_source == "transport" else TransportRequest(transport_offer_id=ctx["offer_id"],
                    user_id=ctx["profiles"]["carrier"]["id"], status="pending"))
        db.add(old)
        await db.commit()
        old_id = old.id
    opened = await ctx["client"].post("/api/conversations",
        json={"response_id" if new_source == "transport" else "transport_request_id": old_id},
        headers=ctx["headers"]["carrier"])
    assert opened.status_code == 200, opened.text
    conversation_id = opened.json()["conversation"]["id"]
    request_at_notification, release_request = asyncio.Event(), asyncio.Event()
    module = transport_requests if new_source == "transport" else responses
    original = module.enqueue_event

    async def pause_before_recipient_fk(*args, **kwargs):
        request_at_notification.set()
        await asyncio.wait_for(release_request.wait(), 20)
        return await original(*args, **kwargs)
    monkeypatch.setattr(module, "enqueue_event", pause_before_recipient_fk)
    path = (f"/api/transport/{ctx['offer_id']}/request" if new_source == "transport"
            else f"/api/responses/load/{ctx['load_id']}")
    body = request_data() if new_source == "transport" else {"message": "Synthetic new response"}
    creating = asyncio.create_task(ctx["client"].post(path, json=body, headers=ctx["headers"]["carrier"]))
    sending, lock_wait = None, False
    try:
        await asyncio.wait_for(request_at_notification.wait(), 10)
        sending = asyncio.create_task(ctx["client"].post(f"/api/conversations/{conversation_id}/messages",
            json={"text": "Synthetic concurrency check", "client_message_id": str(uuid4())},
            headers=ctx["headers"]["shipper"]))
        for _ in range(500):
            async with ctx["sessions"]() as db:
                lock_wait = bool((await db.execute(text("""
                    SELECT EXISTS(SELECT 1 FROM pg_stat_activity
                    WHERE pid <> pg_backend_pid() AND datname=current_database()
                      AND usename=current_user AND state='active' AND wait_event_type='Lock'
                      AND query LIKE '%users%' AND query LIKE '%FOR UPDATE%')
                """))).scalar_one())
            if lock_wait:
                break
            await asyncio.sleep(.02)
    finally:
        release_request.set()
        if sending is None:
            creating.cancel()
            await asyncio.gather(creating, return_exceptions=True)
    replies = await asyncio.wait_for(asyncio.gather(creating, sending), 25)
    assert lock_wait, "Chat must genuinely contend with the new operation's user locks"
    assert [reply.status_code for reply in replies] == [201 if new_source == "transport" else 200, 201], [reply.text for reply in replies]
    counts = await totals(ctx)
    assert counts["responses"] == counts["transport_requests"] == 1 and counts["notifications"] == 2
    async with ctx["sessions"]() as db:
        assert (await db.execute(select(func.count()).select_from(ChatMessage))).scalar_one() == 1

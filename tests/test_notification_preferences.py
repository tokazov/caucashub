"""Two synthetic accounts, no authentication endpoints, in-memory DB and fake senders."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
import pytest
import pytest_asyncio
from pydantic import ValidationError
from sqlalchemy import select, update
from tests.test_notification_inbox import notification_db  # noqa: F401
from app.models.notification import Notification, NotificationDelivery
from app.models.user import User, UserRole
from app.models.subscription import RouteSubscription
from app.models.transport_subscription import TransportSubscription
from app.routers.users import UpdateProfileRequest, get_me, update_me
from app.services import notification_channels as ch, subscription_matcher as loads, transport_matcher as trucks
from app.services.notification_delivery import dispatch_once
from app.services.notifications import enqueue_event

DEFAULT = dict(new_responses=True, routes=True, status=True)
OFF = dict.fromkeys(DEFAULT, False)
SENT = ch.DeliveryResult("sent", provider_id="fixture")
BOTH = [(loads, loads.notify_subscribers, RouteSubscription, 2),
        (trucks, trucks.notify_transport_subscribers, TransportSubscription, 1)]


@pytest_asyncio.fixture
async def pair(monkeypatch, notification_db):
    sessions = notification_db["sessions"]
    for module in (loads, trucks):
        monkeypatch.setattr(module, "_debounce_cache", {})
    email, telegram = AsyncMock(return_value=SENT), AsyncMock(return_value=SENT)
    monkeypatch.setattr(ch, "send_email", email)
    monkeypatch.setattr(ch, "send_telegram", telegram)
    async with sessions() as db:
        for uid in (1, 2):
            user = await db.get(User, uid)
            user.role = UserRole.both
            user.email = f"fixture{uid}@example.invalid"
            user.lang = "ru" if uid == 1 else "ka"
            user.telegram_id = None
        await db.flush()
        for _, _, model, recipient in BOTH:
            db.add(model(id=1, user_id=recipient, from_city="Тбилиси", to_city="Батуми",
                         notify_email=True, notify_tg=False))
        await db.commit()
    yield sessions, email, telegram


def listing(recipient, number=10):
    return SimpleNamespace(id=number, user_id=3-recipient, from_city="Тбилиси", to_city="Батуми",
        weight_kg=1000, capacity_kg=1500, truck_type="tent", notes="fixture", cargo_desc="fixture",
        price=800, price_gel=800, price_usd=None, scope="local")


async def change(sessions, uid, **values):
    async with sessions() as db:
        request = UpdateProfileRequest.model_validate(dict(notification_preferences=values))
        return await update_me(request, db, await db.get(User, uid))


async def read(sessions, uid):
    async with sessions() as db:
        return (await get_me(db, await db.get(User, uid))).get("notification_preferences")


@pytest.mark.asyncio
async def test_preferences_survive_reopen_and_are_private(pair):
    sessions, _, _ = pair
    result = await change(sessions, 1, **OFF)
    assert await read(sessions, 1) == OFF
    assert result["notification_preferences"] == OFF
    assert await read(sessions, 2) == DEFAULT
    await change(sessions, 2, status=False)
    await change(sessions, 1, routes=True)
    async with sessions() as db:
        await update_me(UpdateProfileRequest(city="Test"), db, await db.get(User, 1))
    assert await read(sessions, 1) == dict(OFF, routes=True)
    assert await read(sessions, 2) == dict(DEFAULT, status=False)


@pytest.mark.asyncio
@pytest.mark.parametrize("module,notify,model,recipient", BOTH)
async def test_email_match_and_duplicate(pair, module, notify, model, recipient):
    sessions, email, telegram = pair
    async with sessions() as db:
        item = listing(recipient)
        count = await notify(item, db)
        assert (count, email.await_count) == (1, 1)
        assert email.await_args.args[0] == f"fixture{recipient}@example.invalid"
        assert await notify(item, db) == 0
        assert email.await_count == 1 and not telegram.called


async def event(sessions, key, uid, kind):
    async with sessions() as db:
        await enqueue_event(db, event_key=key, kind=kind, recipient_ids=[uid], actor_id=3-uid,
                            data={"deal_id": 1, "load_id": 1})
        await db.commit()


@pytest.mark.asyncio
async def test_existing_and_new_jobs_respect_opt_out_without_losing_inbox(pair):
    sessions, email, telegram = pair
    await event(sessions, "first", 1, "new_response")
    await change(sessions, 1, **OFF)
    await event(sessions, "second", 1, "deal_completed")
    await event(sessions, "third", 2, "new_transport_request")
    stats = await dispatch_once(sessions=sessions)
    assert [call.args[0] for call in email.await_args_list] == ["fixture2@example.invalid"]
    assert not telegram.called and stats["sent"] == 1
    async with sessions() as db:
        assert len((await db.scalars(select(Notification))).all()) == 3
        states = (await db.scalars(select(NotificationDelivery.status))).all()
        assert sorted(states) == ["sent", "skipped", "skipped", "skipped"]


@pytest.mark.parametrize("invalid", [None, {"routes": 1}, {"routes": "true"}, {"status": None},
                                    {"user_id": True}, {"rate_changes": True}])
def test_only_known_boolean_preferences(invalid):
    with pytest.raises(ValidationError):
        UpdateProfileRequest.model_validate({"notification_preferences": invalid})


@pytest.mark.asyncio
@pytest.mark.parametrize("module,notify,model,recipient", BOTH)
@pytest.mark.parametrize("linked,tg,mail,tg_result,mail_result,expected", [
    (None, True, False, "sent", "sent", (0, 0, 0)),
    ("pending:fixture", True, True, "sent", "sent", (0, 1, 1)),
    ("70001", False, False, "sent", "sent", (0, 0, 0)),
    ("70001", False, True, "sent", "skipped", (0, 1, 0)),
    ("70001", False, True, "sent", "failed", (0, 1, 0)),
    ("70001", False, True, "sent", "retry", (0, 1, 0)),
    ("70001", False, True, "sent", "unknown", (0, 1, 0)),
    ("70001", True, True, "sent", "sent", (1, 0, 1)),
    ("70001", True, True, "skipped", "sent", (1, 1, 1)),
    ("70001", True, True, "failed", "failed", (1, 1, 0)),
    ("70001", True, True, "unknown", "sent", (1, 0, 0)),
    ("70001", True, True, "exception", "sent", (1, 0, 0)),
])
async def test_route_channel_policy(pair, module, notify, model, recipient,
                                    linked, tg, mail, tg_result, mail_result, expected):
    sessions, email, telegram = pair
    telegram.return_value = ch.DeliveryResult(tg_result)
    if tg_result == "exception":
        telegram.side_effect = RuntimeError("simulated")
    email.return_value = ch.DeliveryResult(mail_result)
    async with sessions() as db:
        user = await db.get(User, recipient)
        user.telegram_id = linked
        sub = await db.get(model, 1)
        sub.notify_tg, sub.notify_email = tg, mail
        await db.commit()
        count = await notify(listing(recipient), db)
        assert (telegram.await_count, email.await_count, count) == expected
        if tg_result in {"exception", "unknown"} or mail_result == "unknown":
            assert await notify(listing(recipient), db) == 0
            assert (telegram.await_count, email.await_count) == expected[:2]
        assert not (await db.scalars(select(NotificationDelivery))).all()
    await change(sessions, recipient, routes=False)
    async with sessions() as db:
        assert await notify(listing(recipient, 11), db) == 0
        assert (telegram.await_count, email.await_count) == expected[:2]


async def due(sessions):
    async with sessions() as db:
        await db.execute(update(NotificationDelivery).where(NotificationDelivery.status == "pending")
                         .values(next_attempt_at=datetime.now(timezone.utc) - timedelta(minutes=1)))
        await db.commit()


@pytest.mark.asyncio
@pytest.mark.parametrize("outcome,error,expected", [
    ("failed", "brevo_http_401", "failed"),
    ("unknown", "brevo_transport_uncertain", "unknown"),
    ("skipped", "email_not_configured", "skipped"),
    ("retry", "brevo_connection_unavailable", "sent"),
])
async def test_queue_isolates_channels_and_reuses_key(pair, outcome, error, expected):
    sessions, email, telegram = pair
    async with sessions() as db:
        (await db.get(User, 1)).telegram_id = "70001"
        await db.commit()
    email.side_effect = [ch.DeliveryResult(outcome, error=error), SENT]
    await event(sessions, "response", 1, "new_response")
    await event(sessions, "response", 1, "new_response")
    first = await dispatch_once(sessions=sessions)
    assert first["claimed"] == 2 and first[outcome] == 1 and first["sent"] == 1
    assert (await dispatch_once(sessions=sessions))["claimed"] == 0
    await due(sessions)
    count = 2 if outcome == "retry" else 1
    assert (await dispatch_once(sessions=sessions))["claimed"] == count - 1
    assert email.await_count == count and telegram.await_count == 1
    keys = {call.kwargs["idempotency_key"] for call in email.await_args_list}
    assert len(keys) == 1 and None not in keys
    async with sessions() as db:
        row = await db.scalar(select(NotificationDelivery).where(NotificationDelivery.channel == "email"))
        assert (row.status, row.attempts) == (expected, count)
        assert row.last_error == (None if outcome == "retry" else error)


@pytest.mark.asyncio
@pytest.mark.parametrize("opt_out", [True, False])
async def test_queue_stop_after_opt_out_or_four_failures(pair, opt_out):
    sessions, email, telegram = pair
    email.return_value = ch.DeliveryResult("retry", error="brevo_connection_unavailable")
    await event(sessions, "deal", 2, "deal_completed")
    assert (await dispatch_once(sessions=sessions))["retry"] == 1
    if opt_out:
        await change(sessions, 2, status=False)
    for _ in range(5):
        await due(sessions)
        await dispatch_once(sessions=sessions)
    assert not telegram.called and email.await_count == (1 if opt_out else 4)
    async with sessions() as db:
        row = await db.scalar(select(NotificationDelivery).where(NotificationDelivery.channel == "email"))
        assert row.status == ("skipped" if opt_out else "failed")


@pytest.mark.asyncio
async def test_external_categories_do_not_affect_other_events_or_chat(pair):
    sessions, email, telegram = pair
    await change(sessions, 1, new_responses=False)
    await change(sessions, 2, status=False)
    async with sessions() as db:
        for kind in ("new_response", "new_transport_request", "response_rejected", "deal_created",
                     "transport_request_rejected", "delivery_confirmation_required", "deal_completed",
                     "delivery_waiting", "new_message"):
            await enqueue_event(db, event_key=kind, kind=kind, recipient_ids=[1, 2], data={"conversation_id": 1})
        await db.commit()
        external = (await db.execute(select(Notification.recipient_id, Notification.kind)
            .join(NotificationDelivery).where(NotificationDelivery.channel=="email"))).all()
        assert set(external) == {(1, "response_rejected"), (1, "transport_request_rejected"),
            (1, "deal_created"), (1, "deal_completed"), (1, "delivery_confirmation_required"),
            (2, "new_response"), (2, "new_transport_request")}
        assert len((await db.scalars(select(Notification))).all()) == 18
    assert not telegram.called and not email.called


def test_additive_upgrade_twice_in_memory():
    from scripts.prepare_loading_period import prepare_notification_preferences
    from sqlalchemy import create_engine
    with create_engine("sqlite:///:memory:").begin() as db:
        db.exec_driver_sql("CREATE TABLE users(id INTEGER PRIMARY KEY)")
        db.exec_driver_sql("INSERT INTO users(id) VALUES (1), (2)")
        prepare_notification_preferences(db)
        assert db.exec_driver_sql("SELECT id, notification_preferences FROM users ORDER BY id").all() == [(1,None),(2,None)]
        db.exec_driver_sql("""UPDATE users SET notification_preferences='{"routes": false}' WHERE id=1""")
        prepare_notification_preferences(db)
        assert db.exec_driver_sql("SELECT notification_preferences FROM users WHERE id=1").scalar_one() == '{"routes": false}'


@pytest.mark.asyncio
async def test_preferences_not_in_public_profile(pair):
    from app.routers.users import get_public_profile, get_user
    sessions, _, _ = pair
    await change(sessions, 1, **OFF)
    async with sessions() as db:
        assert "notification_preferences" not in await get_user(1, db)
        assert "notification_preferences" not in (await get_public_profile(1, 10, 0, db))["profile"]


@pytest.mark.asyncio
@pytest.mark.parametrize("module,notify,model,recipient", BOTH)
async def test_cached_recipient_and_subscription_cannot_override_later_opt_out(pair, module, notify, model, recipient):
    sessions, email, telegram = pair
    async with sessions() as db:
        old_user = await db.get(User, recipient)
        old_sub = await db.get(model, 1)
        await db.commit()
        assert old_sub.is_active and old_user.is_active
        await change(sessions, recipient, routes=False)
        assert await notify(listing(recipient), db) == 0
        await db.commit()
        await change(sessions, recipient, routes=True)
        async with sessions() as other:
            (await other.get(model, 1)).notify_email = False
            await other.commit()
        assert await notify(listing(recipient, 11), db) == 0
    assert not email.called and not telegram.called


@pytest.mark.asyncio
@pytest.mark.parametrize("module,notify,model,recipient", BOTH)
async def test_fresh_process_does_not_skip_first_real_match(pair, monkeypatch, module, notify, model, recipient):
    sessions, email, _ = pair
    monkeypatch.setattr(module, "time", SimpleNamespace(monotonic=lambda: 1.0))
    async with sessions() as db:
        assert await notify(listing(recipient), db) == 1
        assert await notify(listing(recipient), db) == 0
    assert email.await_count == 1
